'use strict';
// 左右拖动换页 / 翻月，在真实页面上的样子（电脑和手机各跑一遍，隔离浏览器里的合成数据，不读本机数据、不联网）：
// · 日历上左右拖动先翻月：往前总是上一个月；往后，还没到本月是下一个月，已经是本月就换到下一个页面（日记）；
// · 拖动途中旁边那一页（或那个月）先显示出来，位置和切换之后一模一样——滑到位那一刻不会再跳一下；
// · 滑到位之后不再播切换页面时原有的淡入，也不留任何临时的类名和样式。
// 手势识别本身（方向、快慢、哪些地方不抢等）在 tools/pane-swipe.test.js 的合成页面上测。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('./playwright-i18n.cjs');
const Model = require('../shared/sync-model');
const Native = require('../shared/diary-native');
const root = path.resolve(__dirname, '..');
let server, browser, origin;
const near = (actual, expected, message, slack = 1.5) => assert.ok(Math.abs(actual - expected) <= slack, `${message}：${actual}，应为 ${expected}`);

// 合成数据：“今天”是 2026-10-01。十月、九月、八月各写了几格（有长有短、有颜色、有标签、有当天待办），日记若干篇。
function makeData() {
    const task = (id, done, extra = {}) => ({ id, text: id, done, urgent: false, important: false, createdAt: 1, ...extra });
    const data = {};
    for (let day = 1; day <= 28; day++) {
        if (day % 3 === 0) data['2026-10-' + day] = { text: '十月第 ' + day + ' 天的记录，写得长一点，看看格子里的文字怎么截断', color: day % 2 ? 'blue' : '' };
        if (day % 4 === 0) data['2026-9-' + day] = { text: '九月第 ' + day + ' 天的记录，同样写得长一点，看看临时画出来的月历里文字怎么截断', tags: ['出行'] };
        if (day % 5 === 0) data['2026-8-' + day] = { text: '八月 ' + day };
    }
    const tables = { main: { name: '主页', data, todos: [task('普通待办', false)], todoData: { '2026-10-1': [task('当天待办甲', false)], '2026-9-8': [task('九月的待办', false)] } }, second: { name: '第二页', data: {}, todos: [], todoData: {} } };
    const doc = Model.docFromLegacy(tables, ['出行']);
    for (let index = 0; index < 12; index++) Model.saveDiaryEntry(doc, { id: 'entry-' + index, date: '2026-9-' + (index + 1), title: '合成日记 ' + index, content: '合成正文 '.repeat(20), category: '', tags: [], images: [], mood: '', createdAt: 1000 + index,
        details: Native.createDetails({ now: Date.parse('2026-09-01T12:00:00+08:00') + index * 86400000, timeZone: 'Asia/Shanghai' }) });
    Model.applyLegacyChanges(doc, tables, ['出行']);
    return { tables, doc, customTags: ['出行'] };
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

/** 页面上几个元素现在画在哪（包含滑动的位移）；没显示的是 null。 */
const rects = (page, selectors) => page.evaluate(selectors => Object.fromEntries(Object.entries(selectors).map(([name, selector]) => { const node = document.querySelector(selector); if (!node || !node.getClientRects().length) return [name, null]; const r = node.getBoundingClientRect(); return [name, { left: r.left, top: r.top, width: r.width, height: r.height }]; })), selectors);
const sameBox = (actual, expected, message, shift = 0) => { assert.ok(actual && expected, message + '：应当显示着'); near(actual.left, expected.left + shift, message + '（左）'); near(actual.top, expected.top, message + '（上）'); near(actual.width, expected.width, message + '（宽）'); near(actual.height, expected.height, message + '（高）'); };

// ---------- 电脑 ----------
async function desktop(t, { width = 1250, height = 1050, manualHeight = false } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Shanghai', locale: 'zh-CN' });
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
    await page.waitForFunction(() => window.activeWorkspace === 'calendar' && window.ChronicleCalendarDesktop && window.ChronicleDesktopPaneSwipe);
    // 手动窗口高度：页面占满窗口，各工作区随窗口高度伸缩（真实程序里由主进程在调整窗口高度后加上这个类）。
    if (manualHeight) await page.evaluate(() => document.body.classList.add('window-height-manual'));
    // 时间照常走（滑到位的动画、定时器要跑）；“今天”仍是 2026-10-01。
    await page.clock.resume();
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
    const settled = () => page.waitForFunction(() => !window.ChronicleDesktopPaneSwipe.sliding(), null, { timeout: 5000 });
    /** 按住鼠标从 from 横着拖 dx；hold 为 true 时不松开。 */
    async function drag(from, dx, { hold = false, steps = 8 } = {}) {
        await page.mouse.move(from.x, from.y); await page.mouse.down();
        for (let i = 1; i <= steps; i++) { await page.mouse.move(from.x + dx * i / steps, from.y + (i % 2)); await page.waitForTimeout(14); }
        if (hold) await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 40))));
        else { await page.mouse.up(); await settled(); }
    }
    const drop = async () => { await page.mouse.up(); await settled(); };
    const state = () => page.evaluate(() => ({ workspace: window.activeWorkspace, month: currentDate.getFullYear() + '-' + (currentDate.getMonth() + 1), title: document.getElementById('monthYear').textContent }));
    const leftovers = () => page.evaluate(() => [
        ...[...document.querySelectorAll('.app-shell, .workspace-contextbar, [data-workspace-panel], #daysContainer')].filter(node => /transform|will-change|transition|left|top|width|height/.test(node.getAttribute('style') || '')).map(node => (node.id || node.className) + ' style=' + node.getAttribute('style')),
        ...[...document.querySelectorAll('.pane-swipe-peer, .pane-swipe-host, .calendar-month-peer, .is-month-sliding')].map(node => (node.id || node.className) + ' 还带着临时的类'),
        ...['pane-sliding', 'pane-dragging'].filter(name => document.documentElement.classList.contains(name)).map(name => 'html 还带着 ' + name),
        ...(document.body.classList.contains('pane-swiping') ? ['body 还带着 pane-swiping'] : []),
    ]);
    /** 月历中间偏右的一个格子里：往两边拖都留有余地。 */
    const cellPoint = date => page.evaluate(date => { const r = document.querySelector('#daysContainer [data-date="' + date + '"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, date);
    return { page, drag, drop, settled, state, leftovers, cellPoint };
}
const DESKTOP_PARTS = { bar: '.app-shell .workspace-contextbar', weekdays: '#calendarWorkspace .weekdays', grid: '#daysContainer', ghost: '#calendarWorkspace > .calendar-month-peer', journal: '#diaryOverlay', journalList: '#diaryList' };

test('电脑：日历上按住鼠标往右拖是上一个月，往左拖——还没到本月是下一个月，已经是本月就换到日记；途中旁边那个月盖在原位跟着走，格子的比例和文字都和翻过去之后一样', async t => {
    const { page, drag, drop, state, leftovers, cellPoint } = await desktop(t);
    assert.deepEqual(await state(), { workspace: 'calendar', month: '2026-10', title: '2026年 10月' });
    const start = await rects(page, DESKTOP_PARTS), from = await cellPoint('2026-10-15');
    // 往右拖：九月从左边跟进来。
    await drag(from, 300, { hold: true });
    let mid = await rects(page, DESKTOP_PARTS);
    const slide = await page.evaluate(() => document.getElementById('calendarWorkspace').clientWidth + 24);
    sameBox(mid.grid, start.grid, '眼前的月历跟着鼠标向右', 300);
    assert.ok(mid.ghost, '上一个月先画出来'); near(mid.ghost.left, start.grid.left + 300 - slide, '上一个月在左边，隔着一点空'); near(mid.ghost.top, start.grid.top, '和月历同一高度'); near(mid.ghost.width, start.grid.width, '一样宽');
    sameBox(mid.bar, start.bar, '页头行不动'); sameBox(mid.weekdays, start.weekdays, '星期栏不动');
    const ghost = await page.evaluate(() => { const node = document.querySelector('.calendar-month-peer'); return { hidden: node.getAttribute('aria-hidden'), dates: [...node.querySelectorAll('.day[data-date]')].map(cell => cell.dataset.date), cell: (() => { const r = node.querySelector('[data-date="2026-9-8"]').getBoundingClientRect(); return [r.width, r.height]; })(), text: node.querySelector('[data-date="2026-9-8"] .day-text').textContent, todo: node.querySelector('[data-date="2026-9-8"]').textContent.includes('九月的待办'), tag: node.querySelector('[data-date="2026-9-8"] .day-tag')?.textContent }; });
    assert.equal(ghost.hidden, 'true', '临时的那份不念给读屏');
    assert.equal(ghost.dates.length, 30); assert.equal(ghost.dates[0], '2026-9-1');
    assert.match(ghost.text, /^九月第 8 天的记录/); assert.equal(ghost.todo, true, '当天待办也画出来'); assert.equal(ghost.tag, '出行');
    assert.deepEqual(await state(), { workspace: 'calendar', month: '2026-10', title: '2026年 10月' }, '还没松手：没有翻月');
    await page.evaluate(()=>{window.previewDay=document.querySelector('.calendar-month-peer [data-date="2026-9-8"]');});
    await drop();
    assert.equal(await page.evaluate(()=>window.previewDay===document.querySelector('#daysContainer [data-date="2026-9-8"]')),true,'直接沿用已渲染的预览格');
    assert.deepEqual(await state(), { workspace: 'calendar', month: '2026-9', title: '2026年 9月' });
    const september = await rects(page, DESKTOP_PARTS);
    sameBox(september.grid, { ...start.grid, height: september.grid.height }, '翻过去之后月历回到原位');
    const real = await page.evaluate(() => { const r = document.querySelector('#daysContainer [data-date="2026-9-8"]').getBoundingClientRect(); return [r.width, r.height]; });
    near(ghost.cell[0], real[0], '临时月历的格子和真的一样宽'); near(ghost.cell[1], real[1], '一样高（格子比例相同）');
    near(mid.ghost.height, september.grid.height, '临时月历和翻过去之后的月历一样高');
    assert.deepEqual(await leftovers(), [], '翻月之后不留临时的东西');
    // 九月（还没到本月）往左拖：十月从右边跟进来，是翻月，不是换工作区。
    const fromSeptember = await cellPoint('2026-9-16');
    await drag(fromSeptember, -300, { hold: true });
    mid = await rects(page, DESKTOP_PARTS);
    near(mid.ghost.left, september.grid.left - 300 + slide, '下一个月在右边'); assert.equal(mid.journal, null, '日记没有出来');
    await drop();
    assert.deepEqual(await state(), { workspace: 'calendar', month: '2026-10', title: '2026年 10月' });
    // 十月就是本月：再往左拖，换到日记（月份不变）。
    await drag(await cellPoint('2026-10-15'), -300);
    assert.deepEqual(await state(), { workspace: 'journal', month: '2026-10', title: '2026年 10月' });
    assert.deepEqual(await leftovers(), []);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('.calendar-reader.show')) || getComputedStyle(document.getElementById('editOverlay')).display !== 'none'), false, '在格子上拖动不会顺手把格子点开');
});

test('电脑：慢慢拖一小段不翻月，两个月一起滑回去；翻到以后的月份时往左拖同样是换到日记；在全局搜索结果上拖动不翻月；点“上个月 / 下个月”照旧', async t => {
    const { page, drag, state, leftovers, cellPoint } = await desktop(t);
    const from = await cellPoint('2026-10-15');
    await drag(from, 44, { steps: 10 });
    assert.equal((await state()).month, '2026-10', '慢慢拖 44px 不翻月'); assert.deepEqual(await leftovers(), []);
    // 点箭头翻到十一月（以后的月份）：往左拖是换到日记，往右拖回十月。
    await page.locator('.month-navigation .nav-btn[aria-label="下个月"]').click();
    assert.equal((await state()).month, '2026-11');
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await drag(await cellPoint('2026-11-18'), 300);
    assert.deepEqual(await state(), { workspace: 'calendar', month: '2026-10', title: '2026年 10月' }, '以后的月份往右拖：上一个月');
    await page.locator('.month-navigation .nav-btn[aria-label="下个月"]').click();
    await drag(await cellPoint('2026-11-18'), -300);
    assert.deepEqual(await state(), { workspace: 'journal', month: '2026-11', title: '2026年 11月' }, '以后的月份往左拖：换到日记');
    // 回到日历打开搜索，往右拖动一条结果不影响下面的月历，也不触发跳转。
    await page.locator('.primary-navigation [data-workspace="calendar"]').click();
    await page.locator('#quickOpen').click();
    const dialog = page.locator('dialog.ss-quick[open]');
    await dialog.locator('.ss-quick-scopes [data-scope="calendar"]').click();
    await dialog.locator('.ss-quick-query').fill('九月');
    const first = dialog.locator('.ss-quick-item[data-kind="calendar"]').first();
    await first.waitFor({ timeout: 6000 });
    const hit = await first.boundingBox();
    await drag({ x: hit.x + 25, y: hit.y + hit.height / 2 }, Math.min(300, hit.width - 50));
    assert.equal(await dialog.isVisible(), true, '拖动后搜索仍然打开');
    assert.equal((await state()).month, '2026-11', '看搜索结果时不翻月');
    assert.equal(await page.locator('.calendar-reader.show').count(), 0, '在结果上拖动不会把结果点开');
    assert.deepEqual(await leftovers(), []);
});

test('电脑（手动窗口高度）：月历占满剩下的高度、格子随之伸缩时，拖动翻月临时画出来的那个月和它一样高，格子一样大', async t => {
    const { page, drag, drop, state, leftovers, cellPoint } = await desktop(t, { width: 1250, height: 760, manualHeight: true });
    const start = await rects(page, DESKTOP_PARTS), from = await cellPoint('2026-10-14');
    const slide = await page.evaluate(() => document.getElementById('calendarWorkspace').clientWidth + 24);
    await drag(from, 300, { hold: true });
    const mid = await rects(page, DESKTOP_PARTS);
    sameBox(mid.grid, start.grid, '眼前的月历跟着鼠标', 300);
    sameBox(mid.ghost, start.grid, '上一个月盖在原位、一样大，在左边', 300 - slide);
    const ghostCell = await page.evaluate(() => { const r = document.querySelector('.calendar-month-peer [data-date="2026-9-8"]').getBoundingClientRect(); return [r.width, r.height]; });
    await drop();
    assert.equal((await state()).month, '2026-9');
    sameBox((await rects(page, DESKTOP_PARTS)).grid, start.grid, '翻过去之后月历还是占满原来那一块');
    const realCell = await page.evaluate(() => { const r = document.querySelector('#daysContainer [data-date="2026-9-8"]').getBoundingClientRect(); return [r.width, r.height]; });
    near(ghostCell[0], realCell[0], '格子一样宽'); near(ghostCell[1], realCell[1], '格子一样高');
    assert.deepEqual(await leftovers(), []);
});

for (const [label, size] of [['宽窗口', { width: 1250, height: 1050 }], ['窄窗口（页签换到第二行）', { width: 760, height: 900 }], ['手动窗口高度', { width: 1250, height: 820, manualHeight: true }]]) {
    test('电脑（' + label + '）：日历和日记之间拖动，旁边那一页在途中的位置就是切换之后的位置（页头行、星期栏、月历、日记逐一对得上）；滑到位后不再播淡入', async t => {
        const { page, drag, drop, state, leftovers, cellPoint } = await desktop(t, size);
        const calendar = await rects(page, DESKTOP_PARTS), shell = await page.evaluate(() => document.querySelector('.app-shell').clientWidth);
        const from = await cellPoint('2026-10-14');
        // 日历 → 日记。
        await drag(from, -280, { hold: true });
        let mid = await rects(page, DESKTOP_PARTS);
        sameBox(mid.bar, calendar.bar, '页头行跟着月历一起走', -280); sameBox(mid.grid, calendar.grid, '月历跟着鼠标', -280);
        assert.ok(mid.journal, '日记先显示出来');
        await drop();
        assert.equal((await state()).workspace, 'journal');
        const journal = await rects(page, DESKTOP_PARTS);
        sameBox(mid.journal, journal.journal, '日记在途中的位置就是切换之后的位置（只差还没滑完的那一段）', shell - 280);
        sameBox(mid.journalList, journal.journalList, '里面的列表也对得上', shell - 280);
        assert.deepEqual(await page.evaluate(() => document.getElementById('diaryOverlay').getAnimations().filter(animation => /^chroniclePage/.test(animation.animationName || '') && animation.playState === 'running').length), 0, '拖过来的日记不再播淡入');
        assert.deepEqual(await leftovers(), []);
        // 日记 → 日历：页头行和月历一起先显示出来。
        const back = await page.evaluate(() => { const r = document.getElementById('diaryList').getBoundingClientRect(); return { x: r.left + Math.min(220, r.width / 3), y: r.top + Math.min(200, r.height / 2) }; });
        await drag(back, 280, { hold: true });
        mid = await rects(page, DESKTOP_PARTS);
        sameBox(mid.journal, journal.journal, '日记跟着鼠标', 280);
        await drop();
        assert.equal((await state()).workspace, 'calendar');
        const again = await rects(page, DESKTOP_PARTS);
        for (const part of ['bar', 'weekdays', 'grid']) sameBox(mid[part], again[part], '日历的' + part + '在途中的位置就是切换之后的位置', 280 - shell);
        for (const part of ['bar', 'weekdays', 'grid']) sameBox(again[part], calendar[part], '回到日历后和一开始一样：' + part);
        assert.deepEqual(await page.evaluate(() => ['monthYear', 'quickOpen', 'calendarTableControls'].map(id => Boolean(document.getElementById(id)?.getClientRects().length))), [true, true, true], '月份、全局搜索、日历页签都在');
        assert.equal(await page.locator('#calendarSearchInput').isVisible(), false, '翻页后不再出现重复的搜索框');
        assert.deepEqual(await leftovers(), []);
        // 日记 → 日历拖到一半放弃：页头行里的东西摆回日记的样子（它本来就不显示），日历收起来。
        await page.locator('.primary-navigation [data-workspace="journal"]').click();
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
        await drag(back, 40, { steps: 10 });
        assert.equal((await state()).workspace, 'journal');
        assert.deepEqual(await page.evaluate(() => [document.getElementById('calendarWorkspace').hidden, getComputedStyle(document.querySelector('.workspace-contextbar')).display, document.getElementById('monthYear').hidden]), [true, 'none', true], '没换成：日历和页头行收起来');
        assert.deepEqual(await leftovers(), []);
    });
}

// ---------- 手机 ----------
async function mobile(t, viewport = { width: 390, height: 844 }, zoom = 100) {
    const context = await browser.newContext({ viewport, timezoneId: 'Asia/Shanghai', locale: 'zh-CN', hasTouch: true, isMobile: true });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.clock.install({ time: new Date('2026-10-01T04:00:00Z') });
    await page.addInitScript(data => {
        if (!localStorage.getItem('legacyData')) {
            localStorage.setItem('legacyData', JSON.stringify({ tables: data.tables, customTags: data.customTags })); localStorage.setItem('currentTableId', 'main');
            localStorage.setItem('syncDoc', JSON.stringify(data.doc)); localStorage.setItem('syncConfig', JSON.stringify({ enabled: false, username: 'fixture', password: 'fixture' }));
        }
        window.Capacitor = { isNativePlatform: () => false, Plugins: {
            JournalContext: { async getDevice() { return { name: '测试手机', platform: 'Android', osVersion: '14', appVersion: '0.0.0' }; }, async locate() { return { status: 'denied' }; }, async getPreferences() { return { privacyLock: false, reminderEnabled: false, reminderHour: 21, reminderMinute: 0 }; }, async authenticate() { return { status: 'ok' }; }, async setPrivacyLock() { return { status: 'ok' }; }, async setReminder() { return { status: 'ok' }; }, async saveDocument() { return { status: 'ok' }; }, async requestMicrophone() { return { status: 'denied' }; }, async openMap() { return { status: 'ok' }; } },
            App: { addListener() { return Promise.resolve({ remove() { return Promise.resolve(); } }); } }
        } };
    }, makeData());
    await page.goto(origin + '/mobile/index.html');
    await page.waitForFunction(() => window.MobileChronicle && window.MobilePaneSwipe && window.MobileDiary.getDoc()?.diary && document.querySelector('#daysGrid .day[data-date]'));
    if (zoom !== 100) await page.addStyleTag({ content: 'html{-webkit-text-size-adjust:' + zoom + '%;text-size-adjust:' + zoom + '%}' });
    await page.clock.resume();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
    const cdp = await context.newCDPSession(page);
    const settled = () => page.waitForFunction(() => !window.MobilePaneSwipe.sliding(), null, { timeout: 5000 });
    let clock = Date.now() / 1000;
    /** 手指从 from 横着滑 dx（约 0.2 秒）；hold 为 true 时不抬手。 */
    async function swipe(from, dx, { hold = false, steps = 8, duration = 200 } = {}) {
        clock += 1; const begin = clock;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', timestamp: begin, touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
        for (let i = 1; i <= steps; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: begin + duration / 1000 * i / steps, touchPoints: [{ x: from.x + dx * i / steps, y: from.y + (i % 2), id: 1 }] }); await page.waitForTimeout(14); }
        clock = begin + duration / 1000 + 0.005;
        if (hold) await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 40))));
        else { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: clock, touchPoints: [] }); await settled(); }
    }
    const lift = async () => { clock += 0.01; await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: clock, touchPoints: [] }); await settled(); };
    const state = () => page.evaluate(() => ({ pane: document.body.dataset.activePane, title: document.getElementById('monthTitle').textContent }));
    const leftovers = () => page.evaluate(() => [
        ...[...document.querySelectorAll('#appBody, #tableTabs, .pane, #daysGrid')].filter(node => /transform|will-change|transition|top|height|overflow|clip-path/.test((node.getAttribute('style') || '').replace(/--calendar-rows:[^;]*;?/, ''))).map(node => (node.id || node.className) + ' style=' + node.getAttribute('style')),
        ...[...document.querySelectorAll('.pane-swipe-peer, .calendar-month-peer')].map(node => (node.id || node.className) + ' 还带着临时的类'),
        ...(document.documentElement.classList.contains('pane-sliding') ? ['html 还带着 pane-sliding'] : []),
        ...(document.body.classList.contains('pane-swiping') ? ['body 还带着 pane-swiping'] : []),
    ]);
    return { page, swipe, lift, settled, state, leftovers, width: viewport.width };
}
const MOBILE_PARTS = { bar: '.app-bar', tabs: '#tableTabs', weekdays: '#paneCalendar .weekdays', grid: '#daysGrid', ghost: '#paneCalendar > .calendar-month-peer', diary: '#paneDiary', nav: '#bottomNav' };
/** 月历里每个格子的文字被截到第几行（没截的是空字符串）。 */
const clamps = (page, selector) => page.evaluate(selector => Object.fromEntries([...document.querySelectorAll(selector + ' .day[data-date] > .day-text')].map(text => [text.parentElement.dataset.date, text.style.webkitLineClamp || ''])), selector);

for (const [label, viewport, zoom] of [['外屏', { width: 390, height: 844 }, 113], ['内屏', { width: 860, height: 940 }, 113]]) {
    test('手机（' + label + '，字体放大 113%）：日历页左右滑先翻月——往前总是上一个月，往后还没到本月是下一个月、已经是本月换到日记；途中旁边那个月盖在原位、一样大，文字已经按格子截好', async t => {
        const { page, swipe, lift, state, leftovers, width } = await mobile(t, viewport, zoom);
        assert.deepEqual(await state(), { pane: 'calendar', title: '2026年10月' });
        const start = await rects(page, MOBILE_PARTS), from = { x: Math.round(width * 0.35), y: Math.round(start.grid.top + start.grid.height * 0.55) }, far = Math.round(width * 0.45);
        // 往右滑：九月从左边跟进来。
        await swipe(from, far, { hold: true });
        let mid = await rects(page, MOBILE_PARTS);
        const slide = await page.evaluate(() => document.getElementById('paneCalendar').clientWidth);
        sameBox(mid.grid, start.grid, '眼前的月历跟着手', far);
        assert.ok(mid.ghost, '上一个月先画出来'); sameBox(mid.ghost, start.grid, '上一个月盖在原位、一样大，在左边', far - slide);
        for (const part of ['bar', 'tabs', 'weekdays', 'nav']) sameBox(mid[part], start[part], part + ' 不动');
        const ghostClamp = await clamps(page, '.calendar-month-peer');
        assert.ok(Object.keys(ghostClamp).length >= 5 && Object.values(ghostClamp).some(Boolean), '临时月历里的长文字已经按格子高度截到整行：' + JSON.stringify(ghostClamp));
        assert.equal(await page.evaluate(() => document.querySelectorAll('.calendar-month-peer .day[data-date]').length), 30);
        await page.evaluate(()=>{window.previewDay=document.querySelector('.calendar-month-peer [data-date="2026-9-8"]');});
        await lift();
        assert.equal(await page.evaluate(()=>window.previewDay===document.querySelector('#daysGrid [data-date="2026-9-8"]')),true,'沿用已排好版的手机预览格');
        assert.deepEqual(await state(), { pane: 'calendar', title: '2026年9月' });
        sameBox((await rects(page, MOBILE_PARTS)).grid, start.grid, '翻过去之后月历在原位');
        // 翻过去之后真的月历里，文字截的行数和临时那份一样（没有“先多露半行再缩回去”）。
        assert.deepEqual(await clamps(page, '#daysGrid'), ghostClamp, '临时月历和翻过去之后的月历截得一样');
        assert.deepEqual(await leftovers(), []);
        // 九月往左滑：十月（翻月，不换页）。
        await swipe({ x: Math.round(width * 0.65), y: from.y }, -far, { hold: true });
        mid = await rects(page, MOBILE_PARTS);
        sameBox(mid.ghost, start.grid, '下一个月在右边', slide - far); assert.equal(mid.diary, null, '日记页没有出来');
        await lift();
        assert.deepEqual(await state(), { pane: 'calendar', title: '2026年10月' });
        // 十月就是本月：再往左滑，换到日记。
        await swipe({ x: Math.round(width * 0.65), y: from.y }, -far);
        assert.deepEqual(await state(), { pane: 'diary', title: '2026年10月' });
        assert.deepEqual(await leftovers(), []);
        assert.equal(await page.evaluate(() => Boolean(document.querySelector('.calendar-reader.show, .sheet-mask.show'))), false, '在格子上滑动不会顺手把格子点开');
    });

    test('手机（' + label + '，字体放大 113%）：日历和日记之间滑动，旁边那一页在途中的位置就是切换之后的位置；滑到位后不再播淡入，不留临时样式', async t => {
        const { page, swipe, lift, state, leftovers, width } = await mobile(t, viewport, zoom);
        const calendar = await rects(page, MOBILE_PARTS), far = Math.round(width * 0.4), y = Math.round(calendar.grid.top + calendar.grid.height * 0.5);
        // 日历 → 日记：页签行跟着月历一起滑走，日记占到页签行那一块。
        await swipe({ x: Math.round(width * 0.7), y }, -far, { hold: true });
        let mid = await rects(page, MOBILE_PARTS);
        sameBox(mid.tabs, calendar.tabs, '页签行跟着月历一起滑走', -far); sameBox(mid.grid, calendar.grid, '月历跟着手', -far);
        assert.ok(mid.diary, '日记页先显示出来');
        const previewList=await rects(page,{list:'#diaryList',dates:'#diaryDateNavigation'});
        assert.equal(await page.locator('#paneDiary').evaluate(el=>getComputedStyle(el).display),'grid');
        await lift();
        assert.equal((await state()).pane, 'diary');
        const diary = await rects(page, MOBILE_PARTS);
        sameBox(mid.diary, diary.diary, '日记页在途中的位置就是切换之后的位置', width - far);
        const actualList=await rects(page,{list:'#diaryList',dates:'#diaryDateNavigation'});
        for(const key of ['list','dates'])sameBox(previewList[key],actualList[key],'手机日记预览和进入后的'+key,width-far);
        assert.equal(await page.evaluate(() => document.getElementById('paneDiary').getAnimations().filter(animation => /^chroniclePage/.test(animation.animationName || '') && animation.playState === 'running').length), 0, '滑过来的日记页不再播淡入');
        assert.deepEqual(await leftovers(), []);
        // 日记 → 日历：页签行和月历先显示出来。
        await swipe({ x: Math.round(width * 0.3), y }, far, { hold: true });
        mid = await rects(page, MOBILE_PARTS);
        sameBox(mid.diary, diary.diary, '日记页跟着手', far);
        await lift();
        assert.equal((await state()).pane, 'calendar');
        const again = await rects(page, MOBILE_PARTS);
        for (const part of ['tabs', 'weekdays', 'grid']) sameBox(mid[part], again[part], '日历的' + part + '在途中的位置就是切换之后的位置', far - width);
        for (const part of ['bar', 'tabs', 'weekdays', 'grid', 'nav']) sameBox(again[part], calendar[part], '回到日历后和一开始一样：' + part);
        assert.deepEqual(await leftovers(), []);
        // 点底部导航切换的照常有淡入（确认上面那条不是因为样式没加载）。
        await page.locator('#bottomNav .nav-item[data-pane="todo"]').click();
        assert.ok((await page.evaluate(() => document.getElementById('paneTodo').getAnimations().map(animation => animation.animationName))).some(name => /^chroniclePage/.test(name || '')), '点导航切换时照常淡入');
    });
}

// 在真实外壳里走「日记 → 待办 → 笔记」。笔记由内存提供，预览和取消手势都不应写入。
for (const [label, phone, width, height, manualHeight] of [
    ['桌面', false, 1288, 826, false], ['桌面手动高度', false, 1060, 760, true],
    ['折叠屏展开', true, 840, 950], ['折叠屏合起', true, 390, 844]
]) test(label + '：横滑预览笔记、取消与滑入滑出时，列表与正文保持原有分栏', async t => {
    const context = phone ? await mobile(t, { width, height }) : await desktop(t, { width, height, manualHeight });
    const { page, leftovers } = context;
    const swipe = phone ? context.swipe : context.drag, lift = phone ? context.lift : context.drop;
    const taskPane = phone ? 'todo' : 'tasks', body = phone ? '#mobileMemoContent' : '#memoWorkspace';
    const parts = { page: body, sidebar: body+' .memo-sidebar', editor: body+' .memo-editor' };
    const state = async () => { const s = await context.state(); return phone ? s.pane : s.workspace; };
    await page.evaluate(async phone => {
        const notes = [
            ['秋日散步','公园里的桂花开了。\n\n午后沿着湖边散步，路上拍了几张照片。'],
            ['读书笔记','周六的读书会，准备好书摘和讨论问题。'],
            ['旅行计划','出发之前记得带上相机、充电器和雨伞。']
        ].map(([title,body],i)=>({
            id:'test'+i,title,body,tags:[],category:'',format:'markdown',revision:'v1',
            createdAt:Date.now()-(i+1)*86400000,updatedAt:Date.now()-i*86400000
        }));
        window.__memoSwipeWrites=0;
        Object.assign(window.ChronicleMemoAdapter,{
            async list(){return {notes,directory:{folders:[],locations:{}}};},
            async status(){return {sync:{status:'disabled'}};}, async listDrafts(){return [];},
            async get(id){return notes.find(note=>note.id===id);}, async getDraft(){return null;},
            async save(){window.__memoSwipeWrites++;throw Error('必须只读');}
        });
        if(phone)await MobileChronicle.switchPane('diary');else await switchWorkspace('journal');
        await Promise.allSettled(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished));
    }, phone);
    const y = Math.round(height * .53), from = { x: Math.round(width * .86), y };
    const far = Math.round(width * .68), short = 30;
    await swipe(from, -far);
    assert.equal(await state(), taskPane);
    const stable = async () => {
        const layout = await rects(page, parts);
        assert.ok(layout.sidebar && layout.page, '笔记侧栏已出现');
        if (width > 720) {
            assert.ok(layout.editor, '宽屏显示正文');
            near(layout.sidebar.top,layout.editor.top,'列表和正文同一行');
            near(layout.sidebar.height,layout.editor.height,'列表和正文等高');
            near(layout.sidebar.left+layout.sidebar.width,layout.editor.left,'正文在列表右侧');
        } else {
            assert.equal(layout.editor,null,'窄屏仅显示列表');
        }
        return layout;
    };
    // 首次进入也要有内容，取消手势不能提前写入工作区状态。
    await swipe(from,-short,{hold:true,steps:12,duration:350});
    await page.locator(parts.sidebar+' .memo-note-card').first().waitFor({timeout:4000});
    await stable();
    await lift();
    assert.equal(await state(),taskPane);
    assert.equal(await page.locator(body).isVisible(),false);
    assert.deepEqual(await leftovers(),[]);
    await swipe(from,-far,{hold:true});
    const moving=await stable();
    if(process.env.SUISHI_SWIPE_CAPTURE){
        await page.screenshot({path:path.join(root,'.mac-build','ui-preview','swipe-016',width+'-moving.png')});
    }
    await lift();
    assert.equal(await state(),'memos');
    const final=await stable();
    for(const key of Object.keys(parts))if(final[key])sameBox(moving[key],final[key],key+' 在滑入途中和落位后尺寸一致',moving.page.left-final.page.left);
    if(process.env.SUISHI_SWIPE_CAPTURE){
        await page.screenshot({path:path.join(root,'.mac-build','ui-preview','swipe-016',width+'-settled.png')});
    }
    await swipe({x:Math.round(width*.18),y},far,{hold:true});
    const leaving=await stable();
    for(const key of Object.keys(parts))if(final[key])sameBox(leaving[key],final[key],key+' 滑出途中保持布局',leaving.page.left-final.page.left);
    await lift();
    assert.equal(await state(),taskPane);
    assert.deepEqual(await leftovers(),[]);
    assert.equal(await page.evaluate(()=>window.__memoSwipeWrites),0);
});

for (const phone of [false,true]) test((phone?'触屏':'桌面')+'：日记跨页滑动复用列表并保留阅读位置，拖动期间的更新仍然生效',async t=>{
    const handle=phone?await mobile(t):await desktop(t,{height:820,manualHeight:true});
    const {page}=handle, lift=phone?handle.lift:handle.drop;
    const slide=(direction,hold=false)=> phone
        ?handle.swipe({x:direction>0?95:300,y:475},direction*200,{hold})
        :handle.drag({x:direction>0?485:834,y:448},direction*315,{hold});
    const tick=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.evaluate(phone=>{
        const doc=phone?MobileDiary.getDoc():loadDiaryDoc();
        for(let n=0;n<70;n++) CalendarSyncModel.saveDiaryEntry(doc,{
            id:'swipe'+n,date:'2026-9-'+(n%28+1),title:'长列表 '+n,content:'测试阅读位置。'.repeat(n%8+2)
        });
        if(phone)MobileDiary.setDoc(doc,{render:false});else setDiaryDoc(doc,{render:false,prefetch:false});
    },phone);
    const visibleCard=()=>page.evaluate(()=>{
        const list=document.querySelector('#diaryList'),top=list.getBoundingClientRect().top;
        const card=[...list.querySelectorAll('.diary-card')].find(n=>n.getBoundingClientRect().bottom>top);
        return {id:card.dataset.entryId,y:card.getBoundingClientRect().top-top};
    });
    await slide(-1,true);
    await page.evaluate(()=>{window.firstCard=document.querySelector('#diaryList .diary-card');});
    await lift();await tick();
    assert.ok(await page.evaluate(()=>window.firstCard && window.firstCard===document.querySelector('#diaryList .diary-card')));
    await page.evaluate(()=>{document.querySelector('#diaryList').scrollTop=1900;});
    await tick();const saved=await visibleCard();
    assert.ok(await page.evaluate(()=>document.querySelector('#diaryList').scrollTop>1000));
    await slide(1);await slide(-1);await tick();
    assert.ok(await page.evaluate(()=>window.firstCard===document.querySelector('#diaryList .diary-card')));
    const back=await visibleCard();assert.equal(back.id,saved.id);near(back.y,saved.y,'阅读位置');
    await slide(1);await slide(-1,true);
    await page.evaluate(phone=>{
        const doc=phone?MobileDiary.getDoc():loadDiaryDoc();
        CalendarSyncModel.saveDiaryEntry(doc,{id:'during',date:'2026-10-1',title:'滑动时收到的新日记',content:'已更新'});
        if(phone)MobileDiary.setDoc(doc,{render:false});else setDiaryDoc(doc,{render:false,prefetch:false});
    },phone);
    await lift();
    assert.equal(await page.locator('#diaryList .diary-card-title',{hasText:'滑动时收到的新日记'}).count(),1);
    assert.deepEqual(await handle.leftovers(),[]);
});

test('翻月时当前日历因数据更新而重绘，松手不再沿用旧的格子',async t=>{
    const {page,drag,drop,cellPoint}=await desktop(t);
    await drag(await cellPoint('2026-10-15'),305,{hold:true});
    await page.evaluate(()=>{dayData['2026-9-8'].text='滑动中的合成更新';renderCalendar();});
    await drop();
    assert.equal(await page.locator('#daysContainer [data-date="2026-9-8"] .day-text').innerText(),'滑动中的合成更新');
});
