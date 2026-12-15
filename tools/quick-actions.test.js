'use strict';
// 从内存返回实际页面和源码。每个场景独立存储，没有生产配置或同步连接。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { chromium } = require('./playwright-i18n.cjs');
const { docFromLegacy } = require('../shared/sync-model');
const root = path.resolve(__dirname, '..'), origin = 'https://quick.invalid';
let browser;
before(async () => {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHRONICLE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
});
after(() => browser?.close());

async function localSource(route) {
    const url = new URL(route.request().url()), file = url.pathname.slice(1);
    if (url.origin !== origin || file.endsWith('sync-account.js') || file.includes('..') ||
        !/^(mobile\/www\/)?(index\.html|(scripts|shared|styles|vendor|js|css)\/[\w./-]+\.(js|css))$/.test(file)) return route.abort();
    const shared = path.join(root, 'shared', path.basename(file));
    const useShared = file.startsWith('mobile/www/js/shared/') || (file.startsWith('mobile/www/css/') && fs.existsSync(shared));
    const local = useShared ? shared : path.join(root, file === 'mobile/www/vendor/codemirror.min.js' ? 'vendor/codemirror.min.js' : file);
    return fs.existsSync(local) ? route.fulfill({ path: local }) : route.fulfill({ status: 404 });
}

function seedPage({ tables, doc, lang, device }) {
    const mobile = device === 'android', win = device === 'win32';
    Object.defineProperty(navigator, 'platform', { value: mobile ? 'Linux armv8l' : win ? 'Win32' : 'MacIntel' });
    const initial = { calendarTables: tables, legacyData: { tables, customTags: [] }, syncDoc: doc, activeWorkspace: 'calendar',
        customTags: [], currentTableId: 'a', syncConfig: { enabled: false }, journalAutoContext: 'off', chronicleLanguage: lang };
    for (const [key, value] of Object.entries(initial)) localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    if (mobile) return;
    const ipcRenderer = {
        on() {}, send() {}, once() {}, removeListener() {},
        sendSync(channel) {
            if (channel === 'get-window-mode') return { mode: win ? 'app' : 'desktop', platform: device };
            if (channel === 'get-window-opacity') return 1;
            if (channel === 'get-cloud-sync-enabled') return false;
            return '';
        },
        async invoke(channel) {
            if (channel === 'usage-devices' || channel === 'memo-listDrafts') return [];
            if (channel === 'memo-list') return { notes: [], directory: { folders: [], locations: {} } };
            if (channel === 'memo-getDraft') return null;
            if (channel === 'desktop-sync-get-settings') return { enabled: false, baseUrl: 'https://test.invalid/dav/', folder: 'test' };
            if (channel === 'journal-device-info') return { name: '合成设备', platform: device };
            if (channel === 'usage-query') return { segments: [] };
            return { status: 'disabled' };
        }
    };
    window.require = name => {
        if (name === 'electron') return { ipcRenderer };
        if (name === 'fs') return { existsSync: () => false, mkdirSync() {}, readdirSync: () => [] };
        if (name === 'path') return { join: (...parts) => parts.join('/') };
        throw Error('浏览器夹具不访问本机 ' + name);
    };
}

async function fixture(t, device, lang = 'zh', width) {
    const mobile = device === 'android';
    const context = await browser.newContext({
        viewport: { width: width || (mobile ? 390 : 1200), height: 880 },
        locale: lang === 'en' ? 'en-US' : 'zh-CN', timezoneId: 'Asia/Shanghai',
        reducedMotion: 'reduce', hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block'
    });
    const page = await context.newPage(), errors = [];
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await context.route('**/*', localSource);
    const tables = { a: { name: '合成记录', todos: [], todoData: {}, data: {} } };
    await page.addInitScript(seedPage, { tables, doc: docFromLegacy(tables, []), lang, device });
    await page.goto(origin + (mobile ? '/mobile/www/' : '/') + 'index.html');
    await page.waitForFunction(m => document.querySelector('dialog.ss-quick') && (m ?
        window.MobileChronicle?.getTables()?.a && document.body.dataset.activePane === 'calendar' : document.body.dataset.workspace === 'calendar'), mobile);
    return page;
}

const tabs = mobile => mobile ? '#bottomNav [data-pane]' : '.primary-navigation [data-workspace]';
const trigger = mobile => mobile ? '.app-bar .app-brand' : '#quickOpen';
const quick = '.ss-quick[open]', query = '.ss-quick-query';
test('安卓返回键只关闭快速操作，关闭后到达的监听也会释放', async t => {
    const p = await fixture(t, 'android');
    await p.evaluate(() => {
        window.backEvents = [];
        window.Capacitor = { Plugins: { App: {
            addListener(name, listener) {
                if (name !== 'backButton') throw Error('unexpected listener');
                const event = { listener, removed: 0 };
                backEvents.push(event);
                return new Promise(done => {
                    event.bind = () => done({ remove: async () => { event.removed++; } });
                });
            }
        } } };
    });
    await p.locator(trigger(true)).tap();
    await p.waitForFunction(() => window.backEvents.length === 1);
    await p.evaluate(() => { backEvents[0].bind(); backEvents[0].listener(); });
    await p.waitForFunction(() => backEvents[0].removed === 1);
    assert.equal(await p.locator(quick).count(), 0);
    assert.equal(await p.evaluate(() => document.body.dataset.activePane), 'calendar');
    await p.locator(trigger(true)).tap();
    await p.locator('.ss-quick-close').tap();
    await p.waitForFunction(() => document.querySelector('.app-brand').getAttribute('aria-expanded') === 'false');
    await p.evaluate(() => backEvents[1].bind());
    await p.waitForFunction(() => backEvents[1].removed === 1);
    assert.deepEqual(await p.evaluate(() => backEvents.map(e => e.removed)), [1, 1]);
});
const active = (page, name, mobile) => page.waitForFunction(({ name, mobile }) =>
    (mobile ? document.body.dataset.activePane : document.body.dataset.workspace) === name, { name, mobile });
const scopeTab = (page, scope) => page.locator('.ss-quick-scopes [data-scope="'+scope+'"]');
async function choose(page, mobile, label) {
    await page.locator(trigger(mobile)).click();
    await scopeTab(page,'actions').click();
    await page.locator(query).fill(label);
    await page.locator(query).press('Enter');
    await page.locator(quick).waitFor({ state: 'hidden' });
}

function geometry(mobile) {
    const select = mobile ? '#bottomNav [data-pane]' : '.primary-navigation [data-workspace]';
    const controls = mobile ? '.app-bar .app-brand,#syncChip,#settingsBtn,#prevMonthBtn,#monthTitle,#nextMonthBtn' :
        '.app-topbar .app-brand,#quickOpen,#syncStatus,#menuToggleBtn,.window-control-btn';
    const buttons = [...document.querySelectorAll(select)], problems = [];
    const visible = [...buttons, ...document.querySelectorAll(controls)].filter(el => el.getClientRects().length);
    const name = el => el.id || el.dataset.pane || el.dataset.workspace || el.className;
    const metrics = [];
    for (const el of visible) {
        const r = el.getBoundingClientRect(), key = name(el);
        metrics.push([key, Math.round(r.left), Math.round(r.top), Math.round(r.width)]);
        if (r.width <= 0 || r.height <= 0 || r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) problems.push(key + ' 超出视口');
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) problems.push(key + ' 文字截断');
        const range = document.createRange();
        for (const child of el.childNodes) if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) {
            range.selectNodeContents(child);
            const rect = range.getBoundingClientRect();
            if (rect.left < r.left - 1 || rect.right > r.right + 1 || rect.top < r.top - 1 || rect.bottom > r.bottom + 1) problems.push(key + ' 文本越界');
        }
        for (const other of visible.slice(0, visible.indexOf(el))) {
            const b = other.getBoundingClientRect();
            if (Math.min(b.right, r.right) - Math.max(b.left, r.left) > 1 &&
                Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top) > 1) problems.push(key + ' 与 ' + name(other) + ' 重叠');
        }
    }
    return { problems, metrics, tabCount: buttons.filter(el => el.getClientRects().length).length };
}
for (const device of ['darwin', 'win32', 'android']) for (const lang of ['zh', 'en']) {
    test(device + ' ' + lang + ' 六个标签和顶栏控件均可见，互不遮挡', async t => {
        const mobile = device === 'android', page = await fixture(t, device, lang);
        const failures = [];
        const controls = mobile ? '.app-bar .app-brand,#settingsBtn,#syncChip' : '#quickOpen,#menuToggleBtn,#syncStatus';
        for (const selector of controls.split(',')) await page.locator(selector).waitFor();
        if (!mobile) assert.equal(await page.locator('.window-control-btn:visible').count(), device === 'win32' ? 2 : 0);
        for (const width of [320, 390, 760, 840, 940, 1200]) {
            await page.setViewportSize({ width, height: 880 });
            await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
            const values = await page.evaluate(geometry, mobile);
            if (values.tabCount !== 6 || values.problems.length) failures.push({ width, ...values });
        }
        assert.deepEqual(failures, [], JSON.stringify(failures));
    });
}

for (const device of ['darwin', 'win32', 'android']) {
    const mobile = device === 'android';
    const names = mobile ? ['calendar', 'diary', 'todo', 'memos', 'usage', 'review'] : ['calendar', 'journal', 'tasks', 'memos', 'usage', 'review'];
    const modifier = device === 'darwin' ? 'Meta' : 'Control';
    test(device + ' 快速操作入口、筛选、方向键和回车，取消后留在原处', async t => {
        const p = await fixture(t, device);
        const input = p.locator(query), dialog = p.locator(quick), triggerButton = p.locator(trigger(mobile));
        if (mobile) await triggerButton.tap();
        else await p.keyboard.press(modifier + '+k');
        await dialog.waitFor();
        assert.equal(await input.evaluate(el => el === document.activeElement), true);
        assert.equal(await dialog.getByRole('option').count(), 11);
        const selected = () => dialog.locator('[role=option][aria-selected=true] span').textContent();
        assert.equal(await selected(), '新建待办');
        await input.press('ArrowUp');
        assert.equal(await selected(), '回顾');
        await input.press('ArrowDown');
        assert.equal(await selected(), '新建待办');
        await input.fill('无此选项');
        assert.equal(await dialog.getByRole('option').count(), 0);
        assert.equal(await input.getAttribute('aria-activedescendant'), null);
        await input.press('Enter');
        assert.ok(await dialog.isVisible());
        await scopeTab(p,'actions').click();
        await input.fill('日记');
        assert.equal(await dialog.getByRole('option').count(), 2);
        assert.equal(await selected(), '写日记');
        await input.press('ArrowDown');
        assert.equal(await selected(), '日记');
        assert.equal(await input.getAttribute('aria-activedescendant'), await dialog.locator('[aria-selected=true]').getAttribute('id'));
        await input.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await active(p, 'calendar', mobile);
        await triggerButton.click();
        assert.equal(await input.inputValue(), '');
        const box = await dialog.boundingBox();
        if (mobile) await p.touchscreen.tap(3, box.y + 40);
        else await p.mouse.click(3, box.y + 40);
        await dialog.waitFor({ state: 'hidden' });
        await active(p, 'calendar', mobile);
        await triggerButton.focus();
        await p.keyboard.press('Enter');
        await scopeTab(p,'actions').click();
        await input.fill('日记');
        await input.press('ArrowDown');
        await input.press('Enter');
        await active(p, names[1], mobile);
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await p.locator(mobile ? '#diaryEditor' : '#diaryEditorOverlay').isVisible(), false);
    });

    test(device + ' 翻月后快速回到今天，日期回跳仍可用', async t => {
        const p = await fixture(t, device);
        const title = p.locator(mobile ? '#monthTitle' : '#monthYear');
        const today = await title.textContent();
        await p.locator(mobile ? '#prevMonthBtn' : '.calendar-period .nav-btn').first().click();
        const previous = await title.textContent();
        assert.notEqual(previous, today);
        await choose(p, mobile, '回到今天');
        assert.equal(await title.textContent(), today);
        if (!mobile) {
            await p.locator('#calendarReturnBtn').click();
            assert.equal(await title.textContent(), previous);
            await p.locator('#daysContainer [data-date]').first().click();
            const field = p.locator('#textInput');
            await field.fill('合成链接');
            await field.selectText();
            await field.press(modifier + '+k');
            const link = p.locator('#editOverlay .cmd-link-form');
            await link.waitFor();
            assert.equal(await link.getByLabel('链接文字',{exact:true}).inputValue(), '合成链接');
            await link.getByLabel('链接地址',{exact:true}).fill('https://example.invalid/');
            await link.getByRole('button',{name:'插入链接',exact:true}).click();
            assert.equal(await field.inputValue(), '[合成链接](https://example.invalid/)');
            assert.equal(await p.locator(quick).count(), 0);
        }
    });

    test(device + ' 六个工作区的导航、快速操作和数字快捷键指向同一页面', async t => {
        const p = await fixture(t, device, 'en'), buttons = p.locator(tabs(mobile));
        const check = async index => {
            await active(p, names[index], mobile);
            const state = mobile ? 'aria-current' : 'aria-selected';
            assert.equal(await buttons.nth(index).getAttribute(state), mobile ? 'page' : 'true');
            const panel = mobile ? '#pane' + names[index][0].toUpperCase() + names[index].slice(1) :
                '#' + await buttons.nth(index).getAttribute('aria-controls');
            await p.locator(panel).waitFor();
        };
        const titles = await buttons.allTextContents();
        assert.deepEqual(titles.map(title => title.trim()), ['Calendar', 'Diary', 'To-dos', 'Notes', 'Timeline', 'Review']);
        for (const i of [1, 2, 3, 4, 5, 0]) {
            await buttons.nth(i).click();
            await check(i);
        }
        for (const i of [5, 4, 3, 2, 1, 0]) {
            await p.locator(trigger(mobile)).click();
            await p.locator('.ss-quick-item span').filter({ hasText: new RegExp('^' + titles[i] + '$') }).click();
            await check(i);
        }
        if (!mobile) for (const i of [1, 2, 3, 4, 5, 0]) {
            await p.locator('#quickOpen').focus();
            await p.keyboard.press(modifier + '+' + (i + 1));
            await check(i);
        }
    });

    test(device + ' 新建待办、打开设置和日记，编辑框与输入法保留自己的快捷键', async t => {
        const p = await fixture(t, device);
        await choose(p, mobile, '新建待办');
        await active(p, names[2], mobile);
        const draft = p.locator(mobile ? '#todoInput' : '#taskDraftText');
        assert.equal(await draft.evaluate(el => el === document.activeElement), true);
        await draft.fill('临时输入');
        await draft.press(modifier + '+k');
        assert.equal(await p.locator(quick).count(), 0);
        await draft.press(modifier + '+2');
        await active(p, names[2], mobile);
        assert.equal(await draft.inputValue(), '临时输入');
        const composing = await p.evaluate(() => [{ isComposing: true }, { keyCode: 229 }].map(extra =>
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true, bubbles: true, ...extra }))));
        assert.deepEqual(composing, [true, true]);
        assert.equal(await p.locator(quick).count(), 0);
        await p.locator(trigger(mobile)).click();
        const input = p.locator(query);
        await scopeTab(p,'actions').click();
        await input.fill('写日记');
        await input.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })));
        assert.equal(await p.locator(quick).count(), 1);
        await input.press('Enter');
        await active(p, names[1], mobile);
        const editor = p.locator(mobile ? '#diaryEditor' : '#diaryEditorOverlay');
        await editor.waitFor();
        assert.equal(await p.locator('#journalFormat').count(),0);
        await p.locator('#diaryContent').press('Control+k');
        await editor.locator('.cmd-link-form').waitFor();
        assert.equal(await p.locator(quick).count(), 0);
        await p.keyboard.press('Escape');
        await editor.locator('.cmd-link-form').waitFor({ state: 'detached' });
        await editor.locator(mobile ? '#diaryCancelBtn' : '.diary-header-actions .ghost-btn:not(.danger)').click();
        await editor.waitFor({ state: 'hidden' });
        await choose(p, mobile, '偏好与工具');
        await p.locator(mobile ? '#settingsMask.show' : '#menuDropdown.show').waitFor();
        await p.keyboard.press(modifier + '+k');
        assert.equal(await p.locator(quick).count(), 0);
    });

    test(device + ' 新建备忘录后若保存失败，快速操作不能跳转或在后台打开日记', async t => {
        // 手机用折叠屏内屏，便于编辑时点到顶栏。外屏编辑页是覆盖整个窗口的原生式整屏页。
        const p = await fixture(t, device, 'zh', mobile ? 840 : 1200);
        await choose(p, mobile, '新建笔记');
        await active(p, 'memos', mobile);
        const body = p.locator('textarea.memo-body:visible');
        await body.waitFor();
        await p.evaluate(() => {
            window.failedWrites = 0;
            window.ChronicleMemoAdapter.save = async () => { window.failedWrites++; throw Error('合成写入失败'); };
        });
        await body.fill('未提交的合成正文');
        await choose(p, mobile, '写日记');
        await p.locator('.memo-error:visible').waitFor();
        assert.ok(await p.evaluate(() => window.failedWrites > 0));
        await active(p, 'memos', mobile);
        assert.equal(await body.inputValue(), '未提交的合成正文');
        assert.equal(await p.locator(mobile ? '#diaryEditor' : '#diaryEditorOverlay').isVisible(), false);
    });
}

function menuGeometry(menu) {
    const issues = [], rect = menu.getBoundingClientRect();
    if (rect.left < -1 || rect.right > innerWidth + 1 || rect.top < -1 || rect.bottom > innerHeight + 1) issues.push('设置框越界');
    for (const node of menu.querySelectorAll('.menu-header,.menu-tabs,.menu-tab,.menu-panel:not([hidden]),.menu-settings-footer,.menu-close')) {
        if (!node.getClientRects().length) continue;
        const box = node.getBoundingClientRect(), id = node.id || node.className;
        if (box.left < rect.left - 1 || box.right > rect.right + 1 || box.top < rect.top - 1 || box.bottom > rect.bottom + 1) issues.push(id + ' 越界');
        if (node.scrollWidth > node.clientWidth + 1) issues.push(id + ' 超宽 ' + (node.scrollWidth - node.clientWidth));
    }
    const panel = menu.querySelector('.menu-panel:not([hidden])'), footer = menu.querySelector('.menu-settings-footer');
    const box = panel.getBoundingClientRect();
    if (box.height <= 0 || (footer.getClientRects().length && box.bottom > footer.getBoundingClientRect().top + 1)) issues.push('当前页被页脚遮挡');
    return issues;
}
for (const device of ['darwin', 'win32']) for (const lang of ['zh', 'en']) {
    test(device + ' ' + lang + ' 设置分组可点击、键盘切换，窄窗仍显示全部标签和当前页', async t => {
        const p = await fixture(t, device, lang);
        const menu = p.locator('#menuDropdown.show'), buttons = menu.locator('[data-menu-tab]');
        const problems = [];
        for (const width of [1200, 760, 390]) {
            await p.setViewportSize({ width, height: width === 760 ? 600 : 880 });
            await p.locator('#menuToggleBtn').click();
            await menu.waitFor();
            assert.equal(await buttons.count(), 6);
            const check = async i => {
                const id = await buttons.nth(i).getAttribute('aria-controls');
                assert.equal(await buttons.nth(i).getAttribute('aria-selected'), 'true');
                assert.equal(await menu.locator('[data-menu-panel]:visible').count(), 1);
                assert.equal(await menu.locator('[data-menu-panel]:visible').getAttribute('id'), id);
                const errors = await menu.evaluate(menuGeometry);
                if (errors.length) problems.push([width, id, ...errors]);
            };
            for (let i = 0; i < 6; i++) {
                await buttons.nth(i).click();
                await check(i);
            }
            for (const [key, expected] of [['ArrowDown', 0], ['ArrowRight', 1], ['End', 5], ['ArrowUp', 4], ['Home', 0], ['ArrowLeft', 5]]) {
                await p.keyboard.press(key);
                assert.ok(await buttons.nth(expected).evaluate(el => document.activeElement === el), key);
                await check(expected);
            }
            await p.keyboard.press('Escape');
            await menu.waitFor({ state: 'hidden' });
            assert.equal(await p.evaluate(() => document.activeElement.id), 'menuToggleBtn');
        }
        assert.deepEqual(problems, [], JSON.stringify(problems));
    });
}

async function searchData(p, mobile) {
    await p.evaluate(mobile=>{
        const doc=mobile?MobileDiary.getDoc():loadDiaryDoc();
        const tables=mobile?MobileChronicle.getTables():ChronicleCalendarDesktop.getTables();
        tables.a.todos=[{id:'same',text:'原表',done:false}];
        tables.other={name:'合成项目',data:{'2025-12-17':{text:'星云日程'}},todos:[],
            todoData:{'2025-12-17':[{id:'same',text:'完成排版',notes:'星云 <img src="offline">',done:true}]}};
        tables.gone={...tables.other,name:'档案',archived:true};
        for(const [i,hidden] of [false,true].entries()){
            CalendarSyncModel.saveDiaryEntry(doc,{id:'entry'+i,title:hidden?'保密标题':'合成日记',date:'2025-12-17',content:'星云日志',tags:['夜晚'],images:[]});
            if(hidden)doc.diary.entries['entry'+i].details={...doc.diary.entries['entry'+i].details,hidden:true};
        }
        window.__sampleCalls=[];
        ChronicleMemoWorkspace.searchNotes=async term=>{
            window.__sampleCalls.push(term);
            if(term==='延迟')return new Promise(resolve=>{window.delayedSearch=()=>resolve([{title:'过时摘要',id:'late'}]);});
            if(term==='失败')throw Error('synthetic');
            return [{id:'mem',title:'星云笔记',snippet:'每周记录',context:'项目 / 个人'}].filter(n=>n.title.includes(term));
        };
        const usage=mobile?window.MobileUsageWorkspace:window.ChronicleUsageWorkspace;
        usage.searchLocal=async term=>term==='星云'?[{date:'2025-12-17',deviceId:'ondisk',deviceName:'测试机',
            timeZone:'Asia/Shanghai',start:Date.parse('2025-12-17T02:00Z'),appName:'编辑器',title:'星云项目'}]:[];
    },mobile);
}
for(const device of ['darwin','android']){
    const mobile=device==='android';
    test(device+' 全局检索分组、限定范围，归档和隐藏条目不泄漏，按日历和日期精确打开同 ID 已完成待办',async t=>{
        const p=await fixture(t,device);
        await searchData(p,mobile);
        await p.locator(trigger(mobile)).click();
        const field=p.locator(query);
        await scopeTab(p,'all').click();
        await field.fill('星云');
        const matches=p.locator('.ss-quick-item[data-kind]');
        await p.waitForFunction(()=>document.querySelector('.ss-quick-list[aria-busy=false]')&&document.querySelector('.ss-quick-item[data-kind]'));
        assert.deepEqual(await matches.evaluateAll(els=>els.map(e=>e.dataset.kind)),['calendar','journal','tasks','memos','usage']);
        assert.equal(await matches.locator('mark').count(),5);
        assert.equal(await p.locator('.ss-quick-list img').count(),0);
        assert.doesNotMatch(await p.locator(quick).innerText(),/保密标题|档案/);
        await p.locator('.ss-quick-scopes [data-scope=tasks]').click();
        assert.equal(await matches.count(),1);
        await matches.first().click();
        await p.locator('#taskEditorDialog[open]').waitFor();
        assert.equal(await p.locator('#taskEditorTitle').inputValue(),'完成排版');
        assert.equal(await p.locator('#taskEditorDate').inputValue(),'2025-12-17');
        assert.equal(await p.locator('#taskEditorDone').isChecked(),true);
        await p.locator('#taskEditorCancel').click();
        await p.locator('#taskEditorDialog[open]').waitFor({state:'hidden'});
        await p.locator(trigger(mobile)).click();
        await scopeTab(p,'journal').click();
        await field.fill('夜晚');
        await p.locator('.ss-quick-item[data-kind=journal]').click();
        await p.locator('.diary-reader.show .diary-reader-title',{hasText:'合成日记'}).waitFor();
    });
    test(device+' 取消旧查询、单个来源失败、重试、锁屏时关闭并清除结果',async t=>{
        const p=await fixture(t,device);
        await searchData(p,mobile);
        await p.locator(trigger(mobile)).click();
        const field=p.locator(query);
        await scopeTab(p,'memos').click();
        await field.fill('延迟');await p.waitForFunction(()=>window.delayedSearch);
        await field.fill('失败');await p.getByText(/暂时无法搜索笔记/).waitFor();
        await field.fill('星云');
        await p.locator('.ss-quick-item[data-kind=memos]').waitFor();
        await p.evaluate(()=>delayedSearch());
        assert.doesNotMatch(await p.locator(quick).innerText(),/过时摘要|暂时无法/);
        await p.evaluate(m=>(m?document.documentElement:document.body).classList.add('journal-locked'),mobile);
        await p.locator(quick).waitFor({state:'hidden'});
        assert.equal(await field.inputValue(),'');
        assert.equal(await p.locator('.ss-quick-list').textContent(),'');
    });
}
test('备忘录菜单重复点开与关闭、切换菜单、按 Esc、点外部',async t=>{
    const p=await fixture(t,'darwin');
    await p.locator('[data-workspace=memos]').first().click();
    const view=p.locator('.memo-view-button'), labels=p.locator('.memo-label-button');
    const visible=p.locator('.chronicle-context-menu:not(.is-leaving)');
    for(let i=0;i<4;i++){
        await view.click();
        assert.equal(await visible.count(),1);
        assert.equal(await view.getAttribute('aria-expanded'),'true');
        await view.locator('.memo-view-label').click();
        assert.equal(await visible.count(),0);
        assert.equal(await view.getAttribute('aria-expanded'),'false');
    }
    await view.click();await labels.click();
    assert.equal(await visible.count(),1);
    assert.equal(await labels.getAttribute('aria-expanded'),'true');
    await p.keyboard.press('Escape');
    assert.equal(await visible.count(),0);
    await labels.focus();await p.keyboard.press('Enter');await p.mouse.click(10,10);
    assert.equal(await visible.count(),0);
});

test('阅读页打开时保护阅读，退出动画期间已能再次搜索',async t=>{
    const p=await fixture(t,'darwin');
    await searchData(p,false);
    const result=await p.evaluate(async()=>{
        await ChronicleSearch.goTo('journal',{id:'entry0'});
        ChronicleSearch.open();
        const before=document.querySelector('.ss-quick').open;
        closeDiaryReader();
        const old=document.querySelector('.diary-reader-overlay');
        old.classList.add('is-leaving');old.style.display='flex';
        ChronicleSearch.open();
        return [before,document.querySelector('.ss-quick').open];
    });
    assert.deepEqual(result,[false,true]);
});
test('按日历名称、补零日期和关键词查找，列表继续筛选，可一次清除',async t=>{
    const p=await fixture(t,'darwin');
    await searchData(p,false);
    await p.locator(trigger(false)).click();
    await p.locator(query).fill('合成项目');
    await p.locator('.ss-quick-item[data-kind=calendar]').click();
    assert.equal(await p.evaluate(()=>currentTableId),'other');
    await p.locator(trigger(false)).click();
    await scopeTab(p,'all').click();
    await p.locator(query).fill('2025/12/17');
    await p.locator('.ss-quick-item[data-kind=tasks]').waitFor();
    await p.locator('.ss-quick-item[data-kind=journal]').waitFor();
    await p.locator('.ss-quick-item[data-kind=calendar]').waitFor();
    await p.locator('.ss-quick-scopes [data-scope=journal]').click();
    await p.locator(query).fill('星云');
    await p.locator('.ss-scope-filter').click();
    await p.locator('#diaryQueryChip').waitFor();
    await p.locator('#diaryQueryChip').click();
    await p.locator('#diaryQueryChip').waitFor({state:'hidden'});
});

test('深浅主题中全局搜索、回顾、文件夹与待办弹层使用同一遮罩，变量缺失仍有底色',async t=>{
    const p=await fixture(t,'android');
    const colors=await p.evaluate(()=>{
        function sample(){
            return ['ss-quick','review-detail','memo-folder-dialog','task-editor-dialog'].map(name=>{
                const dialog=document.createElement('dialog');dialog.className=name;
                document.body.append(dialog);dialog.showModal();
                const color=getComputedStyle(dialog,'::backdrop').backgroundColor;
                dialog.close();dialog.remove();return color;
            });
        }
        const light=sample();
        const style=document.createElement('style');style.textContent='dialog::backdrop { --ui-scrim:initial; }';
        document.head.append(style);const fallback=sample();style.remove();
        ChronicleTheme.select('ink');return [light,fallback,sample()];
    });
    for(const [i,color] of ['rgba(16, 32, 32, 0.3)','rgba(16, 32, 32, 0.3)','rgba(0, 0, 0, 0.56)'].entries())assert.deepEqual(colors[i],Array(4).fill(color));
});

for(const device of ['darwin','win32','android']){
    test(device+' 正文内数字键设置标题、0 恢复，输入法与工作区导航互不干扰',async t=>{
        const mobile=device==='android',p=await fixture(t,device,'zh',mobile?840:1200);
        const modifier=device==='darwin'?'Meta':'Control';
        await choose(p,mobile,'新建笔记');
        const source=p.locator('textarea.memo-body:visible');
        await source.waitFor();
        const area=p.locator('textarea.memo-body').first();
        const text='第一段\n第二段\n原文 **不动**';
        await source.fill('第一段\n第二段\n原文');
        await area.evaluate(el=>el.setSelectionRange(0,8));
        for(const i of [1,2,3,4,5,6,6,1,0]){
            await p.keyboard.press(modifier+'+'+i);
            const mark=i?'#'.repeat(i)+' ':'';
            assert.equal(await area.inputValue(),mark+'第一段\n'+mark+'第二段\n原文');
            assert.equal(await p.evaluate(m=>m?document.body.dataset.activePane:document.body.dataset.workspace,mobile),'memos');
            assert.equal(await p.locator('.memo-body-area .cm-line.cmd-h'+i).count(),i?2:0);
        }
        for(const i of [1,2,3]){
            const button=p.locator('.memo-body-area [data-command=h'+i+']');
            assert.equal(await button.getAttribute('aria-keyshortcuts'),modifier+'+'+i);
            assert.ok((await button.getAttribute('title')).includes((device==='darwin'?'⌘':'Ctrl+')+i));
        }
        const value=await area.inputValue();
        await p.evaluate(m=>{
            for(const extra of [{isComposing:true},{keyCode:229},{altKey:true}]){
                document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit2',key:'2',metaKey:m,ctrlKey:!m,cancelable:true,bubbles:true,...extra}));
            }
        },device==='darwin');
        assert.equal(await area.inputValue(),value);
        await p.locator('.memo-body-area .cmd-live .cm-content').press(modifier+'+Shift+4');
        assert.match(await area.inputValue(),/^- \[ \] 第一段/);
        await area.evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();el.setSelectionRange(value.length,value.length);},text);
        await p.keyboard.press(modifier+'+5');
        assert.match(await area.inputValue(),/##### 原文 \*\*不动\*\*$/);
        await p.keyboard.press(modifier+'+0');
        assert.equal(await area.inputValue(),text);
    });
}

for(const device of ['darwin','win32','android']){
    test(device+' 当前工作区默认范围，切换和重开不沿用上次范围，回顾尊重日期并保留全部待办', async t=>{
        const mobile=device==='android',p=await fixture(t,device,'zh',mobile?390:1200);
        await searchData(p,mobile);
        const pageKeys=mobile?['calendar','diary','todo','memos','usage','review']:['calendar','journal','tasks','memos','usage','review'];
        const expected=['calendar','journal','tasks','memos','usage','review'];
        const activeScope=()=>p.locator('.ss-quick-scopes button[aria-pressed=true]').getAttribute('data-scope');
        const shownKinds=()=>p.locator('.ss-quick-item[data-kind]').evaluateAll(els=>els.map(el=>el.dataset.kind));
        await p.clock.setFixedTime(new Date('2025-12-29T09:00:00+08:00'));
        for(let i=0;i<pageKeys.length;i++){
            await p.locator(tabs(mobile)).nth(i).click();
            await active(p,pageKeys[i],mobile);
            if(i===5)await p.locator('#reviewRange [data-range="7"]').click();
            await p.locator(trigger(mobile)).click();
            assert.equal(await activeScope(),expected[i]);
            await p.locator(query).fill('星云');
            await p.locator('.ss-quick-list[aria-busy=false] .ss-quick-item[data-kind]').first().waitFor();
            assert.deepEqual(await shownKinds(),[i===5?'tasks':expected[i]]);
            await scopeTab(p,'all').click();
            await p.locator('.ss-quick-list[aria-busy=false] .ss-quick-item[data-kind=usage]').waitFor();
            assert.deepEqual(await shownKinds(),expected.slice(0,5));
            assert.equal(await p.locator(query).inputValue(),'星云');
            await p.keyboard.press('Escape');
            if(mobile)await p.evaluate(()=>ChronicleSearch.open());
            else await p.keyboard.press((device==='darwin'?'Meta':'Control')+'+k');
            assert.equal(await activeScope(),expected[i]);
            assert.equal(await p.locator(query).inputValue(),'');
            await p.keyboard.press('Escape');
        }
        await p.locator('#reviewRange [data-range="30"]').click();
        await p.locator(trigger(mobile)).click();
        await p.locator(query).fill('星云');
        await p.locator('.ss-quick-item[data-kind=journal]').waitFor();
        assert.deepEqual(await shownKinds(),['calendar','journal','tasks']);
        await p.keyboard.press('Escape');
        await p.evaluate(()=>ChronicleSearch.open('all'));
        assert.equal(await activeScope(),'all');
    });
}
