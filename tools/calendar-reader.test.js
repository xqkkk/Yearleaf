'use strict';
// 日历里“这一天”的展示页，以及全局搜索中的日历结果。
// · 点写了内容的格子先看展示页，点“编辑”才进编辑框；空格子（包括只有颜色、只有当天待办的）直接编辑；
// · 从全局搜索点结果，直接切到目标页面的月份并打开展示页；
// · 回顾里的日历记录也先看展示页。
// 电脑和手机各在真实页面上跑一遍，全部使用隔离浏览器里的合成数据，不读本机数据、不联网。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('./playwright-i18n.cjs');
const Model = require('../shared/sync-model');
const Native = require('../shared/diary-native');
const Reader = require('../shared/calendar-reader');
const root = path.resolve(__dirname, '..');
let server, browser, origin;

// ---------- 只做整理、不碰页面的部分 ----------
test('哪些格子算“有内容”：写了文字或标了标签；只有颜色、空白、只有空格都不算', () => {
    assert.equal(Reader.hasContent({ text: '记了一句' }), true);
    assert.equal(Reader.hasContent({ text: '', tags: ['重要'] }), true);
    assert.equal(Reader.hasContent({ text: '  \n ', color: 'blue' }), false);
    assert.equal(Reader.hasContent({ color: 'red' }), false);
    assert.equal(Reader.hasContent({ tags: ['', ' '] }), false);
    assert.equal(Reader.hasContent({}), false);
    assert.equal(Reader.hasContent(null), false);
    assert.equal(Reader.hasContent(undefined), false);
});

test('整理一格要显示的内容：日期、页面名、标签、颜色、待办、日记、备忘录；不修改原数据', () => {
    const tables = {
        a: { name: '主页', data: { '2026-11-8': { text: '第一行\n第二行', color: 'blue', tags: ['重要', ' '] }, '2026-11-9': { color: 'red' }, '2026-11-10': { text: '颜色名不认识', color: 'teal' } },
            todoData: { '2026-11-8': [{ id: 't1', text: '甲', done: false, urgent: true }, { id: 't2', text: '乙', done: true, important: true }, null, { text: '没有编号的不要' }] } },
        b: { name: '第二页', data: {} },
        z: { name: '归档', archived: true, data: { '2026-11-8': { text: '归档的' } } }
    };
    const frozen = JSON.stringify(tables);
    const view = Reader.describe({ tableId: 'a', dateKey: '2026-11-08' }, { tables, journals: [{ id: 'j1', title: '当天日记' }], memos: [{ id: 'm1', title: '备忘', preview: '摘要' }], jump: true });
    assert.equal(view.date, '2026年11月8日 周日');
    assert.equal(view.dateKey, '2026-11-8', '日期写成补零的也找得到，交回的是数据里实际的写法');
    assert.deepEqual(view.meta, ['主页'], '有两页以上时写出页面名');
    assert.deepEqual(view.tags, ['重要']);
    assert.equal(view.body, '第一行\n第二行');
    assert.equal(view.format, 'markdown'); assert.equal(view.breaks, true);
    assert.equal(view.colorName, 'blue');
    assert.deepEqual(view.todos, [{ id: 't1', text: '甲', done: false, urgent: true, important: false }, { id: 't2', text: '乙', done: true, urgent: false, important: true }]);
    assert.deepEqual(view.journals, [{ id: 'j1', title: '当天日记', linked: false }]);
    assert.deepEqual(view.memos, [{ id: 'm1', title: '备忘', preview: '摘要' }]);
    assert.equal(view.jump, true);
    assert.doesNotThrow(() => JSON.stringify(view));
    assert.equal(JSON.stringify(tables), frozen, '只读');
    // 只有一页时不写页面名；不认识的颜色名不当颜色。
    assert.deepEqual(Reader.describe({ tableId: 'a', dateKey: '2026-11-10' }, { tables: { a: tables.a } }).meta, []);
    assert.equal(Reader.describe({ tableId: 'a', dateKey: '2026-11-10' }, { tables }).colorName, '');
    // 日记上锁：不列日记。
    const locked = Reader.describe({ tableId: 'a', dateKey: '2026-11-8' }, { tables, journals: [{ id: 'j1', title: '不该出现' }], journalsLocked: true });
    assert.equal(locked.journalsLocked, true); assert.deepEqual(locked.journals, []);
    // 没有可看的内容、页面不存在、已归档、日期不合法：都返回 null。
    for (const target of [{ tableId: 'a', dateKey: '2026-11-9' }, { tableId: 'a', dateKey: '2026-11-11' }, { tableId: 'missing', dateKey: '2026-11-8' }, { tableId: 'z', dateKey: '2026-11-8' }, { tableId: 'a', dateKey: 'bad' }, { tableId: '__proto__', dateKey: '2026-11-8' }])
        assert.equal(Reader.describe(target, { tables }), null, JSON.stringify(target));
    assert.deepEqual(Reader.parseKey(Reader.keyOf('a', '2026-11-08')), { tableId: 'a', dateKey: '2026-11-8' });
    assert.equal(Reader.parseKey('不是标识'), null);
});

// ---------- 真实页面 ----------
function makeData() {
    const task = (id, done, extra = {}) => ({ id, text: id, done, urgent: false, important: false, createdAt: 1, ...extra });
    const tables = {
        main: { name: '主页', data: {
            '2026-10-1': { text: '今天的记录\n第二行 **加粗** [链接](https://example.invalid/a)', color: 'blue', tags: ['重要'] },
            '2026-10-5': { text: '', color: 'green' },
            '2026-10-6': { text: '', tags: ['只有标签'] },
            '2026-10-8': { text: '只有文字的一格' },
            '2026-10-10': { text: '## 周末安排\n\n约**好**开会\n[地点](https://example.invalid/meeting)', color: 'orange' },
            '2026-8-15': { text: '八月的关键词记录' }
        }, todos: [], todoData: { '2026-10-1': [task('当天待办甲', false), task('当天待办乙', true, { important: true })], '2026-10-7': [task('只有待办', false)] } },
        second: { name: '第二页', data: { '2026-9-9': { text: '第二页的关键词', tags: ['出行'] } }, todos: [], todoData: {} },
        archived: { name: '已归档', archived: true, data: { '2026-10-2': { text: '归档的关键词不该被搜到' } }, todos: [], todoData: {} }
    };
    const doc = Model.docFromLegacy(tables, ['重要', '只有标签', '出行']);
    Model.saveDiaryEntry(doc, { id: 'day-entry', date: '2026-10-1', title: '当天的合成日记', content: '合成正文', category: '', tags: [], images: [], mood: '', createdAt: 1000,
        details: Native.createDetails({ now: Date.parse('2026-10-01T12:00:00+08:00'), timeZone: 'Asia/Shanghai' }) });
    Model.applyLegacyChanges(doc, tables, ['重要', '只有标签', '出行']);
    return { tables, doc, customTags: ['重要', '只有标签', '出行'] };
}

before(async () => {
    server = http.createServer((request, response) => {
        const pathname = new URL(request.url, 'http://localhost').pathname;
        if (pathname.endsWith('/sync-account.js')) { response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(); return; }
        let file = null;
        if (pathname === '/index.html') file = path.join(root, 'index.html');
        else if (/^\/(styles|scripts|shared|vendor)\/[a-zA-Z0-9._/-]+\.(css|js)$/.test(pathname) && !pathname.includes('..')) file = path.join(root, pathname);
        else if (pathname === '/mobile/index.html') file = path.join(root, 'mobile/www/index.html');
        else if (/^\/mobile\/(js|css|vendor|styles)\/[a-zA-Z0-9_./-]+$/.test(pathname) && !pathname.includes('..')) {
            const inner = pathname.slice('/mobile'.length), shared = path.join(root, 'shared', path.basename(inner));
            file = inner.startsWith('/vendor/') ? path.join(root, inner) :
                inner.startsWith('/js/shared/') ? shared : inner.startsWith('/css/') && fs.existsSync(shared) ? shared : path.join(root, 'mobile/www', inner);
        }
        if (!file) { response.writeHead(404); response.end(); return; }
        try {
            const data = fs.readFileSync(file);
            response.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream');
            response.end(data);
        } catch (_) { response.writeHead(404); response.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHRONICLE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
});
after(async () => { if (browser) await browser.close(); if (server) await new Promise(resolve => server.close(resolve)); });

async function desktop(t) {
    const context = await browser.newContext({ viewport: { width: 1250, height: 1050 }, timezoneId: 'Asia/Shanghai', locale: 'zh-CN' });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.clock.install({ time: new Date('2026-10-01T04:00:00Z') });
    await page.addInitScript(data => {
        if (localStorage.getItem('syncDoc')) return;
        localStorage.setItem('calendarTables', JSON.stringify(data.tables)); localStorage.setItem('currentTableId', 'main');
        localStorage.setItem('customTags', JSON.stringify(data.customTags)); localStorage.setItem('syncDoc', JSON.stringify(data.doc));
        localStorage.setItem('globalFontSize', '13'); localStorage.setItem('cellAspectRatio', '2.25'); localStorage.setItem('activeWorkspace', 'calendar');
    }, makeData());
    await page.goto(origin + '/index.html');
    await page.waitForFunction(() => window.activeWorkspace === 'calendar' && window.ChronicleCalendarDesktop);
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
    return page;
}
async function mobile(t, viewport = { width: 390, height: 900 }) {
    const context = await browser.newContext({ viewport, timezoneId: 'Asia/Shanghai', locale: 'zh-CN', hasTouch: true });
    const external = [];
    await context.route('**/*', route => { const url = route.request().url(); if (url.startsWith(origin + '/')) return route.continue(); external.push(url); return route.abort(); });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.clock.install({ time: new Date('2026-10-01T04:00:00Z') });
    await page.addInitScript(data => {
        if (!localStorage.getItem('legacyData')) {
            localStorage.setItem('legacyData', JSON.stringify({ tables: data.tables, customTags: data.customTags })); localStorage.setItem('currentTableId', 'main');
            localStorage.setItem('syncDoc', JSON.stringify(data.doc)); localStorage.setItem('syncConfig', JSON.stringify({ enabled: false, username: 'fixture', password: 'fixture' }));
        }
        // 返回键：记下页面登记的监听，测试里按登记的先后逐个调用（和真机一次返回键的效果相同）。
        window.testBack = [];
        window.Capacitor = { isNativePlatform: () => false, Plugins: {
            JournalContext: { async getDevice() { return { name: '测试手机', platform: 'Android', osVersion: '14', appVersion: '0.0.0' }; }, async locate() { return { status: 'denied' }; }, async getPreferences() { return { privacyLock: false, reminderEnabled: false, reminderHour: 21, reminderMinute: 0 }; }, async authenticate() { return { status: 'ok' }; }, async setPrivacyLock() { return { status: 'ok' }; }, async setReminder() { return { status: 'ok' }; }, async saveDocument() { return { status: 'ok' }; }, async requestMicrophone() { return { status: 'denied' }; }, async openMap() { return { status: 'ok' }; } },
            App: { addListener(name, handler) { const entry = { name, handler }; window.testBack.push(entry); return Promise.resolve({ remove() { const index = window.testBack.indexOf(entry); if (index >= 0) window.testBack.splice(index, 1); return Promise.resolve(); } }); } }
        } };
    }, makeData());
    await page.goto(origin + '/mobile/index.html');
    await page.waitForFunction(() => window.MobileChronicle && window.MobileDiary.getDoc()?.diary && document.querySelector('#daysGrid .day[data-date]'));
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); assert.deepEqual(external, [], '没有访问外部地址'); });
    return page;
}
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
/** 按一次返回键：页面上登记的监听按先后各调用一次。 */
const pressBack = async page => { await page.evaluate(() => { for (const entry of window.testBack.slice()) if (entry.name === 'backButton') entry.handler(); }); await settle(page); };
const readerOpen = page => page.evaluate(() => Boolean(document.querySelector('.calendar-reader.show')));
const readerGone = page => page.waitForFunction(() => !document.querySelector('.calendar-reader.show') && !document.querySelector('.calendar-reader.is-leaving'), null, { timeout: 5000 });
const reader = page => page.locator('.calendar-reader.show');
for (const [platform, fixture, selector, key] of [
    ['电脑', desktop, '#daysContainer .day-number', 'Enter'],
    ['手机', mobile, '#daysGrid .day-num', 'Space']
]) test(platform + '：月历只有一个日期可用 Tab 到达，方向键按天或周移动，确认打开当天', async t => {
    const page = await fixture(t), entry = page.locator(selector + '[tabindex="0"]');
    assert.equal(await entry.count(), 1);
    const label = page.locator('.day[data-date="2026-10-1"] .calendar-festival');
    assert.equal(await label.textContent(), '国庆节');
    assert.equal(await label.isVisible(), true);
    assert.equal(await entry.getAttribute('aria-label'), '2026年10月1日 周四 · 国庆节');
    await entry.focus();
    for (const [arrow, date] of [['ArrowLeft', '1'], ['ArrowRight', '2'], ['ArrowDown', '9'], ['ArrowUp', '2'], ['ArrowLeft', '1']]) {
        await page.keyboard.press(arrow);
        assert.equal(await entry.textContent(), date);
        assert.equal(await entry.evaluate(node => node === document.activeElement), true);
    }
    await page.keyboard.press(key);
    assert.equal(await reader(page).locator('.diary-reader-date').textContent(), '2026年10月1日 周四 · 国庆节');
});
// 整屏页、弹层进场有一小段动画：量位置和大小之前先等它播完。
const animated = locator => locator.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {}))));

async function checkSavedCellColor(locator, color) {
    const result = await locator.evaluate(node => {
        const cellStyle = getComputedStyle(node), textStyle = getComputedStyle(node.querySelector('.day-text'));
        return {
            classes: [...node.classList], background: cellStyle.backgroundColor,
            tint: 'rgb(' + cellStyle.getPropertyValue('--day-tint').split(',').map(Number).join(', ') + ')',
            textBackground: textStyle.backgroundColor, stripe: textStyle.boxShadow
        };
    });
    assert.ok(result.classes.includes(color));
    assert.equal(result.background, result.tint, '编辑保存后，整格显示选中的颜色');
    assert.equal(result.textBackground, 'rgba(0, 0, 0, 0)');
    assert.equal(result.stripe, 'none');
}

// ---------------- 电脑 ----------------
const desktopState = page => page.evaluate(() => JSON.stringify([localStorage.getItem('calendarTables'), localStorage.getItem('syncDoc')]));
const editorOpen = page => page.evaluate(() => { const node = document.getElementById('editOverlay'); return getComputedStyle(node).display !== 'none' && !node.classList.contains('is-leaving'); });
const editorGone = page => page.waitForFunction(() => { const node = document.getElementById('editOverlay'); return getComputedStyle(node).display === 'none' && !node.classList.contains('is-leaving'); }, null, { timeout: 5000 });
const cell = (page, key) => page.locator('#daysContainer [data-date="' + key + '"]');

test('电脑：点写了内容的格子先看展示页（文字排好版、标签、颜色、当天待办和日记），不进编辑框；只看不改数据', async t => {
    const page = await desktop(t), before = await desktopState(page);
    await cell(page, '2026-10-1').locator('.day-number').click();
    assert.equal(await readerOpen(page), true, '展示页打开');
    assert.equal(await editorOpen(page), false, '没有直接进编辑框');
    const view = reader(page);
    assert.equal(await view.getAttribute('aria-label'), '查看这一天');
    assert.equal(await view.locator('.diary-reader-heading').textContent(), '日历');
    assert.equal(await view.locator('.diary-reader-date').textContent(), '2026年10月1日 周四 · 国庆节');
    assert.deepEqual(await view.locator('.diary-reader-note').allTextContents(), ['主页'], '有两页时写出页面名');
    assert.equal(await view.locator('.calendar-reader-color').getAttribute('class'), 'calendar-color calendar-reader-color blue');
    assert.deepEqual(await view.locator('.diary-reader-tag').allTextContents(), ['#重要']);
    const text = view.locator('.diary-reader-text');
    assert.equal(await text.locator('strong').textContent(), '加粗', 'Markdown 排出来');
    assert.equal(await text.locator('a').getAttribute('href'), 'https://example.invalid/a');
    assert.equal(await text.locator('br').count(), 1, '一行一件事：单个换行也换行');
    assert.equal((await text.innerText()).replace(/\s+/g, ' ').trim(), '今天的记录 第二行 加粗 链接');
    assert.deepEqual(await view.locator('.calendar-reader-todo-text').allTextContents(), ['当天待办甲', '当天待办乙']);
    assert.deepEqual(await view.locator('.calendar-reader-todo input').evaluateAll(nodes => nodes.map(node => node.checked)), [false, true]);
    assert.deepEqual(await view.locator('.calendar-reader-flag').allTextContents(), ['重要']);
    assert.equal(await view.locator('.calendar-reader-journals .calendar-reader-heading').textContent(), '当天日记 · 1 篇');
    assert.deepEqual(await view.locator('.calendar-reader-journals .calendar-reader-row-title').allTextContents(), ['当天的合成日记']);
    assert.equal(await view.locator('.calendar-reader-jump').count(), 0, '这一天就在眼前的月历里，不用“跳到这一天”');
    assert.ok(Number(await view.evaluate(node => getComputedStyle(node).zIndex)) < Number(await page.locator('#editOverlay').evaluate(node => getComputedStyle(node).zIndex)), '展示页在编辑框下面一层');
    assert.equal(await desktopState(page), before, '打开展示页不写任何数据');
    // 点当天日记：日记阅读页盖在上面，关掉后回到这一天。
    await view.locator('.calendar-reader-journals .calendar-reader-row').click();
    await page.locator('.diary-reader.show:not(.calendar-reader) .diary-reader-title').waitFor();
    assert.equal(await page.locator('.diary-reader.show:not(.calendar-reader) .diary-reader-title').textContent(), '当天的合成日记');
    await page.locator('.diary-reader.show:not(.calendar-reader) .diary-reader-close').click();
    await page.waitForFunction(() => !document.querySelector('.diary-reader.show:not(.calendar-reader)'));
    assert.equal(await readerOpen(page), true);
    // Esc 关掉；数据没有变。
    await page.keyboard.press('Escape');
    await readerGone(page);
    assert.equal(await desktopState(page), before);
});

test('电脑：展示页点“编辑”才进编辑框；保存后回到展示页并显示新内容；取消也回到展示页', async t => {
    const page = await desktop(t);
    await cell(page, '2026-10-8').click();
    assert.equal(await readerOpen(page), true);
    await reader(page).locator('.diary-reader-edit').click();
    assert.equal(await editorOpen(page), true, '点“编辑”进编辑框');
    assert.equal(await page.locator('#textInput').inputValue(), '只有文字的一格');
    assert.equal(await readerOpen(page), true, '展示页留在编辑框下面');
    // 取消：回到展示页，内容不变。
    await page.locator('#textInput').fill('改了又取消');
    await page.locator('#editOverlay .modal-buttons .cancel').click();
    await editorGone(page);
    assert.equal(await reader(page).locator('.diary-reader-text').textContent().then(value => value.trim()), '只有文字的一格');
    // 再编辑并保存：展示页显示新内容，月历里那一格也是新内容。
    await reader(page).locator('.diary-reader-edit').click();
    await page.locator('#textInput').fill('改过的一格\n加了一行');
    await page.locator('#editOverlay .color-option.orange').click();
    await page.locator('#editOverlay .modal-buttons .confirm').click();
    await editorGone(page);
    assert.equal(await readerOpen(page), true, '保存后回到展示页');
    await page.waitForFunction(() => document.querySelector('.calendar-reader.show .diary-reader-text')?.innerText.replace(/\s+/g, ' ').trim() === '改过的一格 加了一行');
    assert.equal(await page.evaluate(() => tables.main.data['2026-10-8'].text), '改过的一格\n加了一行');
    assert.equal(await page.evaluate(() => document.querySelector('.calendar-reader.show').contains(document.activeElement)), true, '键盘焦点回到展示页');
    await page.keyboard.press('Escape');
    await readerGone(page);
    assert.match(await cell(page, '2026-10-8').locator('.day-text').textContent(), /改过的一格/);
    await checkSavedCellColor(cell(page, '2026-10-8'), 'orange');
    // 在编辑框里把这一格清空并保存：没有可看的内容了，展示页自己关掉。
    await cell(page, '2026-10-8').click();
    await reader(page).locator('.diary-reader-edit').click();
    await page.locator('#textInput').fill('');
    await page.locator('#editOverlay .modal-buttons .confirm').click();
    await editorGone(page);
    await readerGone(page);
    assert.equal(await cell(page, '2026-10-8').locator('.day-text').count(), 0);
});

test('电脑：空格子、只有颜色、只有当天待办的格子直接进编辑框；只标了标签的格子先看', async t => {
    const page = await desktop(t);
    for (const key of ['2026-10-2', '2026-10-5', '2026-10-7']) {
        await cell(page, key).locator('.day-number').click();
        assert.equal(await editorOpen(page), true, key + ' 直接编辑');
        assert.equal(await readerOpen(page), false, key + ' 不出展示页');
        await page.evaluate(() => closeEditor());
        await editorGone(page);
    }
    await cell(page, '2026-10-6').locator('.day-number').click();
    assert.equal(await readerOpen(page), true, '只标了标签也算有内容');
    assert.equal(await editorOpen(page), false);
    assert.deepEqual(await reader(page).locator('.diary-reader-tag').allTextContents(), ['#只有标签']);
    assert.equal(await reader(page).locator('.diary-reader-empty').textContent(), '这一天只标了标签，没有写文字。');
    // 右键菜单里的“编辑这一天”仍然直接进编辑框。
    await reader(page).locator('.diary-reader-close').click();
    await readerGone(page);
    await cell(page, '2026-10-1').click({ button: 'right' });
    await page.locator('.chronicle-context-menu').getByRole('menuitem', { name: '编辑这一天', exact: true }).click();
    assert.equal(await editorOpen(page), true);
    assert.equal(await readerOpen(page), false);
});

test('电脑：展示页里勾选当天待办会保存，展示页留着；“更多”里是和右键菜单同一组操作', async t => {
    const page = await desktop(t);
    await cell(page, '2026-10-1').locator('.day-number').click();
    await reader(page).locator('.calendar-reader-todo input').first().check();
    await page.waitForFunction(() => tables.main.todoData['2026-10-1'][0].done === true);
    assert.equal(await readerOpen(page), true);
    assert.deepEqual(await reader(page).locator('.calendar-reader-todo input').evaluateAll(nodes => nodes.map(node => node.checked)), [true, true]);
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('calendarTables'))).main.todoData['2026-10-1'][0].done, true, '已写进本机数据');
    await reader(page).locator('.diary-reader-more').click();
    assert.deepEqual(await page.locator('.chronicle-context-menu [role=menuitem]').allTextContents().then(list => list.map(value => value.trim().replace(/\s+/g, ' '))), ['添加当天待办', '写当天日记', '查看当天日记1 篇', '复制文字', '清空这一天…']);
    // 清空这一天（确认框自动点“确定”）：这一格没有内容了，展示页关掉。
    await page.locator('.chronicle-context-menu').getByRole('menuitem', { name: '清空这一天…', exact: true }).click();
    await readerGone(page);
    assert.equal(await page.evaluate(() => Boolean(tables.main.data['2026-10-1']?.text)), false);
    assert.equal(await editorOpen(page), false);
});

test('电脑：回顾里的日历记录先看展示页，人还在回顾；点“跳到这一天”才去日历；去别的工作区时展示页关掉', async t => {
    const page = await desktop(t);
    await page.evaluate(() => switchWorkspace('review'));
    const row = page.locator('#reviewWorkspace .review-entry', { hasText: '今天的记录' });
    await row.first().click();
    assert.equal(await readerOpen(page), true);
    assert.equal(await page.evaluate(() => activeWorkspace), 'review', '没有离开回顾');
    assert.equal(await reader(page).locator('.calendar-reader-jump').count(), 1, '月历不在眼前：可以跳过去');
    await reader(page).locator('.diary-reader-close').click();
    await readerGone(page);
    assert.equal(await page.evaluate(() => activeWorkspace), 'review');
    await row.first().click();
    await reader(page).locator('.calendar-reader-jump').click();
    await readerGone(page);
    assert.equal(await page.evaluate(() => activeWorkspace), 'calendar');
    assert.equal(await cell(page, '2026-10-1').evaluate(node => node.classList.contains('review-highlight')), true);
    // 展示页开着时去别的工作区（比如从“更多”里写当天日记）：展示页关掉，不盖在别的工作区上。
    await cell(page, '2026-10-1').locator('.day-number').click();
    assert.equal(await readerOpen(page), true);
    await page.evaluate(() => switchWorkspace('tasks'));
    await readerGone(page);
});

test('电脑：日记上锁时这一天照常能看，“当天日记”那一块改成解锁入口，不列日记', async t => {
    const page = await desktop(t);
    await page.evaluate(() => { window.ChronicleJournalSettings.isLocked = () => true; document.body.classList.add('journal-locked'); });
    await cell(page, '2026-10-1').locator('.day-number').click();
    assert.equal(await readerOpen(page), true);
    assert.equal(await reader(page).evaluate(node => getComputedStyle(node).visibility), 'visible', '日历不上锁');
    assert.equal(await reader(page).locator('.calendar-reader-journals .calendar-reader-row').textContent(), '解锁后查看当天日记');
    assert.equal((await reader(page).textContent()).includes('当天的合成日记'), false);
});

// ---------------- 手机 ----------------
const day = (page, key) => page.locator('#daysGrid .day[data-date="' + key + '"]');
const sheetOpen = page => page.evaluate(() => document.getElementById('editorMask').classList.contains('show'));
const sheetGone = page => page.waitForFunction(() => { const node = document.getElementById('editorMask'); return !node.classList.contains('show') && !node.classList.contains('is-leaving'); }, null, { timeout: 5000 });
const mobileState = page => page.evaluate(() => JSON.stringify([localStorage.getItem('legacyData'), JSON.stringify(window.MobileChronicle.getTables())]));
const where = page => page.evaluate(() => [window.MobileChronicle.getCurrentTableId(), document.getElementById('monthTitle').textContent, document.body.dataset.activePane]);

test('手机：点写了内容的格子先看展示页（整屏页，和日记阅读页同一个样子）；“编辑”升起原来的编辑面板，保存后回到展示页', async t => {
    const page = await mobile(t), before = await mobileState(page);
    await day(page, '2026-10-1').click();
    assert.equal(await readerOpen(page), true, '展示页打开');
    assert.equal(await sheetOpen(page), false, '没有直接进编辑面板');
    const view = reader(page);
    assert.equal(await view.evaluate(node => node.classList.contains('full-sheet') && node.classList.contains('is-mobile')), true);
    assert.equal(await view.locator('.diary-reader-heading').textContent(), '日历');
    assert.equal(await view.locator('.diary-reader-date').textContent(), '2026年10月1日 周四 · 国庆节');
    assert.deepEqual(await view.locator('.diary-reader-tag').allTextContents(), ['#重要']);
    assert.equal(await view.locator('.diary-reader-text strong').textContent(), '加粗');
    assert.equal(await view.locator('.diary-reader-text br').count(), 1, '手机上单个换行同样换行');
    assert.deepEqual(await view.locator('.calendar-reader-todo-text').allTextContents(), ['当天待办甲', '当天待办乙']);
    assert.deepEqual(await view.locator('.calendar-reader-journals .calendar-reader-row-title').allTextContents(), ['当天的合成日记']);
    assert.equal(await view.locator('.calendar-reader-jump').count(), 0);
    assert.ok(Number(await view.evaluate(node => getComputedStyle(node).zIndex)) < Number(await page.locator('#editorMask').evaluate(node => getComputedStyle(node).zIndex)), '展示页在编辑面板下面一层');
    await animated(view);
    assert.equal(await view.evaluate(node => { const box = node.getBoundingClientRect(); return box.left === 0 && Math.abs(box.width - innerWidth) < 1 && box.top === 0; }), true, '整屏');
    assert.ok(await view.locator('.diary-reader-edit').evaluate(node => node.getBoundingClientRect().height >= 39.5), '“编辑”够大好点');
    assert.equal(await mobileState(page), before, '打开展示页不写任何数据');
    // 编辑 → 保存 → 回到展示页。
    await view.locator('.diary-reader-edit').click();
    assert.equal(await sheetOpen(page), true);
    assert.equal(await page.locator('#editorText').inputValue(), '今天的记录\n第二行 **加粗** [链接](https://example.invalid/a)');
    const live = page.locator('#editorSheet .cmd-live .cm-content');
    await live.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('手机上改过\n第二行');
    assert.equal(await page.locator('#editorText').inputValue(), '手机上改过\n第二行');
    await page.locator('#colorRow .color-dot.purple').tap();
    await page.locator('#editorSaveBtn').click();
    await sheetGone(page);
    assert.equal(await readerOpen(page), true, '保存后回到展示页');
    await page.waitForFunction(() => document.querySelector('.calendar-reader.show .diary-reader-text')?.innerText.replace(/\s+/g, ' ').trim() === '手机上改过 第二行');
    assert.equal(await page.evaluate(() => window.MobileChronicle.getTables().main.data['2026-10-1'].text), '手机上改过\n第二行');
    // 勾选当天待办：保存，展示页留着。
    await view.locator('.calendar-reader-todo input').first().check();
    await page.waitForFunction(() => window.MobileChronicle.getTables().main.todoData['2026-10-1'][0].done === true);
    assert.equal(await readerOpen(page), true);
    // 返回键：编辑面板开着时先关编辑面板，再按一次才关展示页。
    await view.locator('.diary-reader-edit').click();
    assert.equal(await sheetOpen(page), true);
    await pressBack(page);
    await sheetGone(page);
    assert.equal(await readerOpen(page), true, '一次返回键只关最上面一层');
    await pressBack(page);
    await readerGone(page);
    await checkSavedCellColor(day(page, '2026-10-1'), 'purple');
    assert.equal(await page.evaluate(() => window.testBack.filter(entry => entry.name === 'backButton').length), 0, '都关掉后不再接管返回键');
});

test('手机：空格子、只有颜色、只有当天待办的格子直接进编辑面板；只标了标签的格子先看；长按菜单的“编辑这一天”直接编辑', async t => {
    const page = await mobile(t);
    for (const key of ['2026-10-2', '2026-10-5', '2026-10-7']) {
        await day(page, key).click();
        assert.equal(await sheetOpen(page), true, key + ' 直接编辑');
        assert.equal(await readerOpen(page), false, key + ' 不出展示页');
        await page.locator('#editorCancelBtn').click();
        await sheetGone(page);
    }
    await day(page, '2026-10-6').click();
    assert.equal(await readerOpen(page), true);
    assert.equal(await sheetOpen(page), false);
    assert.equal(await reader(page).locator('.diary-reader-empty').textContent(), '这一天只标了标签，没有写文字。');
    await reader(page).locator('.diary-reader-close').click();
    await readerGone(page);
    assert.equal(await page.evaluate(() => { window.MobileChronicle.openJournalDay('2026-10-1'); return document.getElementById('editorMask').classList.contains('show'); }), true, '别处要求“编辑这一天”时仍直接进编辑面板');
});

test('手机：展示页的“更多”是和长按菜单同一组操作；当天待办的面板盖在展示页上面；清空这一天后展示页自己关掉', async t => {
    const page = await mobile(t);
    await day(page, '2026-10-1').click();
    assert.equal(await readerOpen(page), true);
    await reader(page).locator('.diary-reader-more').click();
    const menu = page.locator('.chronicle-context-menu');
    assert.deepEqual(await menu.locator('[role=menuitem]:not(.chronicle-context-cancel)').allTextContents().then(list => list.map(value => value.trim().replace(/\s+/g, ''))), ['当天待办2项', '写当天日记', '查看当天日记1篇', '复制文字', '清空这一天…']);
    // 当天待办：面板升起在展示页上面；返回键只关面板。
    await menu.getByRole('menuitem', { name: /当天待办/ }).click();
    await page.waitForFunction(() => document.getElementById('dayTodoMask').classList.contains('show'));
    assert.ok(Number(await page.locator('#dayTodoMask').evaluate(node => getComputedStyle(node).zIndex)) > Number(await reader(page).evaluate(node => getComputedStyle(node).zIndex)));
    await pressBack(page);
    await page.waitForFunction(() => !document.getElementById('dayTodoMask').classList.contains('show'));
    assert.equal(await readerOpen(page), true, '返回键只关当天待办的面板');
    // 清空这一天（确认框自动点“确定”）：格子没有内容了，展示页关掉，编辑面板也不留着。
    await reader(page).locator('.diary-reader-more').click();
    await menu.getByRole('menuitem', { name: '清空这一天…', exact: true }).click();
    await readerGone(page);
    await sheetGone(page);
    assert.equal(await page.evaluate(() => Boolean(window.MobileChronicle.getTables().main.data['2026-10-1'])), false);
    assert.equal(await page.evaluate(() => window.MobileChronicle.getTables().main.todoData['2026-10-1'].length), 2, '当天待办不受“清空文字、颜色和标签”影响');
    // 只剩当天待办的格子：再点就是直接编辑。
    await day(page, '2026-10-1').click();
    assert.equal(await sheetOpen(page), true);
    assert.equal(await readerOpen(page), false);
});

test('手机：回顾里的日历记录先看展示页，人还在回顾；折叠屏内屏上展示页同样整屏、不溢出', async t => {
    const page = await mobile(t, { width: 840, height: 950 });
    await page.evaluate(() => window.MobileChronicle.switchPane('review'));
    await page.evaluate(() => window.MobileJournalReview.show('recent'));
    const row = page.locator('#paneReview .review-entry', { hasText: '今天的记录' });
    await row.first().click();
    assert.equal(await readerOpen(page), true);
    assert.equal(await page.evaluate(() => document.body.dataset.activePane), 'review', '没有离开回顾');
    assert.equal(await reader(page).locator('.calendar-reader-jump').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await animated(reader(page));
    assert.equal(await reader(page).evaluate(node => { const box = node.getBoundingClientRect(); return Math.abs(box.width - innerWidth) < 1 && Math.abs(box.height - innerHeight) < 1; }), true);
    await reader(page).locator('.calendar-reader-jump').click();
    await readerGone(page);
    assert.deepEqual(await where(page), ['main', '2026年10月', 'calendar']);
    assert.equal(await day(page, '2026-10-1').evaluate(node => node.classList.contains('review-highlight')), true);
});

// ---------------- 统一搜索 → 日历 ----------------
for (const [platform, fixture] of [['电脑', desktop], ['手机', mobile]]) {
    test(platform + '：日期格原位排版、跨格式检索和原文保存，切换日期不混用内容', async t => {
        const phone = fixture === mobile, page = await fixture(t);
        page.setDefaultTimeout(6000);
        const raw = '## 周末安排\n\n约**好**开会\n[地点](https://example.invalid/meeting)';
        const target = (phone ? day : cell)(page, '2026-10-10');
        const editor = page.locator(phone ? '#editorSheet' : '#editOverlay');
        const field = editor.locator(phone ? '#editorText' : '#textInput');
        const close = () => (phone ? sheetGone : editorGone)(page);
        const stored = () => page.evaluate(phone => (phone ? MobileChronicle.getTables() : tables).main.data['2026-10-10'].text, phone);
        const matches = () => page.evaluate(phone => ChronicleCalendarSearch.search(phone ? MobileChronicle.getTables() : tables, '约好开会'), phone);
        assert.equal(await target.locator('.day-text strong').textContent(), '好');
        assert.doesNotMatch(await target.locator('.day-text').innerText(), /##|\*\*|example\.invalid/);
        if (!phone) assert.equal(await target.locator('.day-text a').getAttribute('data-link-preview'), 'https://example.invalid/meeting');
        const result = await matches();
        assert.equal(result.total, 1);
        assert.equal(result.hits[0].snippet.match, '约好开会');
        assert.doesNotMatch(result.hits[0].snippet.before + result.hits[0].snippet.after, /##|\*\*|example\.invalid/);
        await target.locator(phone ? '.day-num' : '.day-number').click();
        assert.equal(await reader(page).locator('h2').textContent(), '周末安排');
        await reader(page).locator('.diary-reader-edit').click();
        await editor.locator('.cmd-live .cm-content[contenteditable=true]').waitFor();
        assert.equal(await editor.locator('.cmd-toolbar').count(), 1, '只显示一份工具栏');
        assert.equal(await editor.locator('.cmd-modes:visible,.cmd-preview:visible,.format-toolbar:visible').count(), 0);
        assert.equal(await field.inputValue(), raw);
        await editor.locator(phone ? '#editorSaveBtn' : '.modal-buttons .confirm').click();
        await close();
        assert.equal(await stored(), raw, '未改正文时逐字符保留原来的 Markdown');
        await reader(page).locator('.diary-reader-close').click();
        await readerGone(page);
        await (phone ? day : cell)(page, '2026-10-2').click();
        assert.equal(await field.inputValue(), '');
        await field.fill('确认时间');
        await field.evaluate(node => { node.focus(); node.setSelectionRange(0,2); });
        await page.keyboard.press('Control+b');
        await editor.locator('.cmd-live .cm-content[contenteditable=true]').waitFor();
        assert.equal(await field.inputValue(), '**确认**时间');
        await page.keyboard.press('Control+Enter');
        await close();
        assert.equal(await (phone ? day : cell)(page, '2026-10-2').locator('.day-text strong').textContent(), '确认');
        assert.equal(await stored(), raw);
    });

    test(platform + '：全局搜索按日历筛选，跨页跨月打开当天，编辑后重搜有新结果，取消不改变页面', async t => {
        const phone = fixture === mobile, page = await fixture(t);
        page.setDefaultTimeout(6000);
        const state = phone ? mobileState : desktopState, before = await state(page);
        const trigger = page.locator(phone ? '.app-bar .app-brand' : '#quickOpen');
        const dialog = page.locator('dialog.ss-quick[open]'), input = dialog.locator('.ss-quick-query');
        const hits = dialog.locator('.ss-quick-item[data-kind="calendar"]');
        const position = () => phone ? where(page) : page.evaluate(() => [
            currentTableId, currentDate.getFullYear() + '年' + (currentDate.getMonth() + 1) + '月', activeWorkspace
        ]);
        const click = target => phone ? target.tap() : target.click();
        const openSearch = async () => {
            await click(trigger);
            await dialog.waitFor();
            assert.equal(await input.evaluate(node => node === document.activeElement), true, '打开即可输入');
            await click(dialog.locator('.ss-quick-scopes [data-scope="calendar"]'));
            await input.fill('关键词');
            await hits.filter({ hasText: '第二页的关键词' }).waitFor();
        };
        const grid = page.locator(phone ? '#daysGrid' : '#daysContainer');
        const gridHeight = await grid.evaluate(node => node.offsetHeight);
        assert.equal(await page.locator(phone ? '#calendarSearchBtn' : '#calendarSearchInput').isVisible(), false, '没有重复的日历搜索入口');
        await openSearch();
        assert.equal(await grid.isVisible(), true, '搜索面板覆盖在日历上');
        assert.equal(await grid.evaluate(node => node.offsetHeight), gridHeight, '当前日历布局保持不变');
        assert.equal(await hits.count(), 2, '所有页面一起搜，不含归档页面');
        const [recent, older] = await hits.allTextContents();
        assert.match(recent, /第二页/);
        assert.match(recent, /9月9日/);
        assert.match(older, /主页/);
        assert.match(older, /8月15日/);
        assert.deepEqual(await hits.locator('mark').allTextContents(), ['关键词', '关键词']);
        assert.equal(await dialog.evaluate(node => {
            const box = node.getBoundingClientRect();
            return box.left >= -1 && box.right <= innerWidth + 1 && node.scrollWidth <= node.clientWidth + 1;
        }), true, '搜索弹窗在屏内，内容没有横向溢出');
        assert.deepEqual(await position(), ['main', '2026年10月', 'calendar'], '输入关键词还没有跳转');
        assert.equal(await state(page), before, '搜索没有改动内容');

        // 也能通过标签找到跨日历的内容。选中后直接进入九月、打开当天。
        await input.fill('出行');
        await hits.locator('mark').filter({ hasText: '出行' }).first().waitFor();
        assert.equal(await hits.count(), 1);
        await click(hits.first());
        await reader(page).waitFor();
        assert.equal(await dialog.isVisible(), false);
        assert.equal(await reader(page).locator('.diary-reader-date').textContent(), '2026年9月9日 周三');
        assert.deepEqual(await reader(page).locator('.diary-reader-tag').allTextContents(), ['#出行']);
        assert.equal(await reader(page).locator('.calendar-reader-jump').count(), 0, '已经在目标月份，不必二次点击跳转');
        assert.deepEqual(await position(), ['second', '2026年9月', 'calendar']);
        assert.equal(await (phone ? day : cell)(page, '2026-9-9').evaluate(node => node.classList.contains('review-highlight')), true);
        assert.equal(await state(page), before, '阅读没有改动内容');
        if (phone) await pressBack(page); else await page.keyboard.press('Escape');
        await readerGone(page);
        assert.equal(await dialog.isVisible(), false, '关闭当天回到月历，不重新弹出搜索面板');
        assert.deepEqual(await position(), ['second', '2026年9月', 'calendar']);

        // 从日记发起，再回到主页的八月，保存只影响搜索结果指定的页面和日期。
        await page.evaluate(phone => phone ? MobileChronicle.switchPane('diary') : switchWorkspace('journal'), phone);
        assert.equal(await page.locator('#diarySearch').isVisible(), false);
        await openSearch();
        await click(hits.filter({ hasText: '八月的' }));
        await reader(page).waitFor();
        assert.deepEqual(await position(), ['main', '2026年8月', 'calendar']);
        await click(reader(page).locator('.diary-reader-edit'));
        assert.equal(await (phone ? sheetOpen : editorOpen)(page), true);
        const text = page.locator(phone ? '#editorText' : '#textInput');
        assert.equal(await text.inputValue(), '八月的关键词记录');
        await text.fill('八月的关键词记录（改）');
        await click(page.locator(phone ? '#editorSaveBtn' : '#editOverlay .modal-buttons .confirm'));
        await (phone ? sheetGone : editorGone)(page);
        await page.waitForFunction(() => document.querySelector('.calendar-reader.show .diary-reader-text')?.textContent.trim() === '八月的关键词记录（改）');
        const updated = await page.evaluate(phone => (phone ? MobileChronicle.getTables() : tables).main.data['2026-8-15'].text, phone);
        assert.equal(updated, '八月的关键词记录（改）');
        if (phone) await pressBack(page); else await reader(page).locator('.diary-reader-close').click();
        await readerGone(page);
        assert.deepEqual(await position(), ['main', '2026年8月', 'calendar']);
        await openSearch();
        await hits.filter({ hasText: '八月的关键词记录（改）' }).waitFor();
        await input.fill('不存在的词');
        await dialog.locator('.ss-quick-empty').waitFor();
        assert.equal(await hits.count(), 0);
        if (phone) await pressBack(page); else await input.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.deepEqual(await position(), ['main', '2026年8月', 'calendar'], '取消搜索不改变当前月份');
        assert.equal(await grid.isVisible(), true);
    });
}
