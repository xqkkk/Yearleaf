'use strict';
// 用拦截的本地源码和临时浏览器存储测试列表，不接触应用数据或同步服务。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('./playwright-i18n.cjs');
const { docFromLegacy } = require('../shared/sync-model');
const root = path.resolve(__dirname, '..');

async function localSource(route) {
    const url = new URL(route.request().url()), file = url.pathname.slice(1);
    if (url.origin !== 'https://tasks.invalid' || file.endsWith('sync-account.js') ||
        !/^(mobile\/www\/)?(index\.html|(scripts|shared|styles|vendor|js|css)\/[\w./-]+\.(js|css))$/.test(file) || file.includes('..')) return route.abort();
    const shared = path.join(root, 'shared', path.basename(file));
    const useShared = file.startsWith('mobile/www/js/shared/') || (file.startsWith('mobile/www/css/') && fs.existsSync(shared));
    const local = useShared ? shared : path.join(root, file);
    return fs.existsSync(local) ? route.fulfill({ path: local }) : route.fulfill({ status: 404 });
}

async function rowLayout(row, mobile) {
    return row.evaluate((el, touch) => {
        const rect = el.getBoundingClientRect(), check = el.querySelector('.task-check, .todo-check');
        const center = rect.top + (rect.height - parseFloat(getComputedStyle(el).borderBottomWidth)) / 2;
        const title = el.querySelector('.task-title-button');
        const range = document.createRange();
        range.selectNodeContents(title);
        const text = range.getBoundingClientRect();
        const box = check.getBoundingClientRect();
        let checkCenter = box.top + box.height / 2;
        if (touch) {
            // 手机的勾选框画在 40px 点按区域内，测量可见的方框。
            const style = getComputedStyle(check, '::before');
            const border = style.boxSizing === 'border-box' ? 0 : parseFloat(style.borderTopWidth);
            checkCenter = box.top + parseFloat(style.top) + parseFloat(style.height) / 2 + border;
        }
        return { title: text.top + text.height / 2 - center, check: checkCenter - center, height: rect.height, target: box.height };
    }, mobile);
}

for (const width of [1240, 960, 390]) test(width + 'px 待办列表居中，来源只在混合清单内联展示，整行能编辑且独立控件不误触', async t => {
    const mobile = width === 390;
    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHRONICLE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 },
        locale: 'zh-CN', reducedMotion: 'reduce', hasTouch: mobile, isMobile: mobile });
    await context.route('**/*', localSource);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    const book = { id: 'a', name: '工作' };
    const task = (id, text) => ({ id, text, done: false, createdAt: 1 });
    const tables = {
        a: { name: '待办', book, data: {}, todos: [task('plain', '整理书桌'), task('wrapped', '整理材料\n准备清单')], todoData: {} },
        b: { name: '项目待办', book, data: {}, todos: [], todoData: { '2026-11-14': [
            { ...task('detail', '提交报告'), notes: '第一行\n第二行\n补充说明', notesUpdatedAt: 2, urgent: true, important: true }
        ] } }
    };
    await page.addInitScript(seed => {
        for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    }, { legacyData: { tables, customTags: [] }, syncDoc: docFromLegacy(tables, []), calendarTables: tables, currentTableId: 'a',
        customTags: [], activeWorkspace: 'tasks', syncConfig: { enabled: false }, journalAutoContext: 'off' });
    await page.goto('https://tasks.invalid/' + (mobile ? 'mobile/www/' : '') + 'index.html');
    await page.waitForFunction(m => m ? window.MobileChronicle?.getTables()?.b : window.renderTaskWorkspace, mobile);
    await page.evaluate(m => m ? MobileChronicle.switchPane('todo') : switchWorkspace('tasks'), mobile);

    const list = page.locator(mobile ? '#todoList' : '#tasksWorkspace');
    const plain = list.locator('[data-todo-id=plain]'), row = list.locator('[data-todo-id=detail]');
    const source = mobile ? '.todo-source' : '.task-source';
    const dialog = page.locator('#taskEditorDialog[open]');
    assert.equal(await page.locator(mobile ? '#todoSearch' : '#taskWorkspaceSearch').isVisible(), false);
    const input = page.locator(mobile ? '#todoInput' : '#taskDraftText');
    await input.fill('临时草稿');
    if (!mobile) {
        const toggle = page.locator('#taskSidebarToggle');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        const width = (await page.locator('.task-sheet').boundingBox()).width;
        assert.ok((await page.locator('#taskDraftTable').boundingBox()).width <= 54, '默认页只占图标宽度');
        assert.equal(await page.locator('#taskDraftTable').getAttribute('title'), '添加到：待办');
        await page.locator('#taskDraftTable').selectOption('b');
        assert.equal(await page.locator('.task-target-name').textContent(), '项目待办');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.ok((await page.locator('.task-sheet').boundingBox()).width < width - 175);
        assert.equal(await page.locator('#taskDraftTable').inputValue(), 'b');
        await toggle.press('Enter');
        assert.equal((await page.locator('.task-sheet').boundingBox()).width, width);
        await page.locator('#taskDraftTable').selectOption('a');
    } else {
        assert.equal(await page.locator('#todoDetailsSummary').textContent(), '选项');
        await page.locator('#todoDetailsSummary').tap();
        await page.locator('#todoTargetTable').selectOption('b');
        assert.ok((await page.locator('#todoDetailsSummary').innerText()).includes('项目待办'));
        await page.locator('#todoTargetTable').selectOption('a');
        await page.locator('#todoDetailsSummary').tap();
    }
    await page.evaluate(m => m ? MobileChronicle.showTaskSearchResults('第二行') : ChronicleTaskWorkspace.showSearchResults('第二行'), mobile);
    assert.equal(await plain.count(), 0);
    assert.equal(await row.count(), 1);
    assert.equal(await list.locator(source).count(), 0, '搜索后只剩一个来源，无需逐行重复');
    assert.equal(await row.locator('.task-title-button').getAttribute('title'), '工作 · 项目待办');
    await page.locator('.task-query-clear').click();
    assert.equal(await page.locator('.task-query-clear').isVisible(), false);
    assert.equal(await input.inputValue(), '临时草稿');
    await input.fill('');
    assert.equal(await plain.locator('.task-workspace-meta').count(), 0);
    assert.deepEqual((await list.locator(source).allTextContents()).sort(), ['待办', '待办', '项目待办'].sort());
    const short = await plain.locator('.task-title-button').boundingBox();
    const label = await plain.locator(source).boundingBox();
    assert.ok(label.x>=short.x+short.width&&label.y<short.y+short.height&&label.y+label.height>short.y,'短来源须与标题同一行');
    const mixedHeight = (await plain.boundingBox()).height;
    await page.evaluate(m=>m?MobileChronicle.showTaskSearchResults('整理'):ChronicleTaskWorkspace.showSearchResults('整理'),mobile);
    assert.equal(await list.locator(source).count(),0);
    assert.equal((await plain.boundingBox()).height,mixedHeight,'来源字段不得把普通待办额外撑高');
    await plain.locator('.task-title-button').click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('#taskEditorContext').textContent(),'工作 · 待办 · 无指定日期');
    await dialog.locator('#taskEditorCancel').click();
    await page.locator('.task-query-clear').click();
    await plain.waitFor();
    for (const item of [plain, list.locator('[data-todo-id=wrapped]')]) {
        const m = await rowLayout(item, mobile);
        assert.ok(Math.abs(m.title) <= 1 && Math.abs(m.check) <= 1, '标题和勾选框均应居中 ' + JSON.stringify(m));
        if (mobile) {
            assert.ok(m.target >= 40);
            if (item === plain) assert.ok(m.height <= 48, '保持单行待办的紧凑高度');
        }
    }
    const detail = await rowLayout(row, mobile);
    assert.ok(detail.title < 0 && Math.abs(detail.check - detail.title) < 4, '有标签和说明时勾选框仍靠近标题');
    const click = (node, options) => mobile ? node.tap(options) : node.click(options);
    async function edits(node, options) {
        await click(node, options);
        await dialog.waitFor();
        assert.equal(await dialog.locator('#taskEditorTitle').inputValue(), '提交报告');
        assert.match(await dialog.locator('#taskEditorContext').textContent(),/^工作 · 项目待办 · 2026\/11\/14/);
        await dialog.locator('#taskEditorCancel').click();
    }
    for (const selector of ['.task-title-button', '.task-notes-preview', source, mobile ? '.todo-date' : '.task-due']) await edits(row.locator(selector));
    if (!mobile) await edits(row.locator('.task-badge.urgent'));
    // 复选框下方的行内留白。手机复选框本身有 40px 高的触控区域。
    await edits(row, { position: { x: 12, y: (await row.boundingBox()).height - 12 } });
    const notes = row.locator('.task-notes');
    assert.equal(await notes.evaluate(el => el.open), false);
    await click(notes.locator('.task-notes-toggle'));
    assert.equal(await notes.evaluate(el => el.open), true);
    assert.equal(await dialog.count(), 0);
    await edits(notes.locator('.task-notes-body'));
    await notes.locator('summary').press('Enter');
    assert.equal(await notes.evaluate(el => el.open), false);
    assert.equal(await dialog.count(), 0);
    const preview = notes.locator('.task-notes-preview');
    if (mobile) {
        await preview.evaluate(async node => {
            const press = { pointerId: 3, isPrimary: true, pointerType: 'touch', bubbles: true, cancelable: true };
            node.dispatchEvent(new PointerEvent('pointerdown', press));
            await new Promise(done => setTimeout(done, ChronicleContextMenu.LONG_PRESS_MS + 50));
            node.dispatchEvent(new PointerEvent('pointerup', press));
            node.click(); // 部分 WebView 长按松手后还会补发点击。
        });
    } else await preview.click({ button: 'right' });
    await page.locator('.chronicle-context-menu').waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await notes.evaluate(el => el.open), false);
    await page.keyboard.press('Escape');

    if (mobile) {
        await page.evaluate(() => MobileChronicle.openDate('b', '2026-11-14'));
        await page.locator('#daysGrid .day[data-date="2026-11-14"]').tap();
    } else await page.evaluate(() => { switchWorkspace('calendar'); switchTable('b'); openEditor(2026, 10, 14); });
    await edits(page.locator((mobile ? '#editorTodoList' : '#calendarDayTodoList') + ' .task-notes-preview'));
    if (mobile) await page.locator('#editorCancelBtn').tap();
    else await page.evaluate(() => closeEditor());
    await page.evaluate(m => m ? MobileChronicle.switchPane('todo') : switchWorkspace('tasks'), mobile);
    await page.locator(mobile ? '#todoTableFilter' : '#taskWorkspaceTable').selectOption('');
    assert.equal(await plain.locator(source).textContent(), '待办');
    assert.equal(await row.locator(source).textContent(), '项目待办');
    for (const flag of ['urgent', 'important']) {
        await click(row.locator((mobile ? '.flag-btn.' : '.task-flag.') + flag));
        assert.equal(await dialog.count(), 0);
        assert.equal(await row.locator('.' + flag + '.on').count(), 0);
    }
    await click(plain.locator(mobile ? '.todo-check' : '.task-check'));
    await plain.waitFor({ state: 'detached' });
    assert.equal(await dialog.count(), 0);
    if(mobile){
        assert.equal(await page.locator('.todo-tab[data-tab=active]').getAttribute('data-count'),'2');
        assert.equal(await page.locator('.todo-tab[data-tab=done]').getAttribute('data-count'),'1');
        await click(page.locator('.todo-tab[data-tab=done]'));
        await click(page.locator('#todoFilterSummary'));
        assert.equal(await page.locator('.chip[data-filter=all]').textContent(),'全部 1');
        await click(page.locator('#todoFilterSummary'));
        await click(page.locator('.todo-tab[data-tab=active]'));
    }else{
        assert.equal(await page.locator('.task-progress-summary').count(),0);
        assert.equal(await page.locator('.task-result-count').textContent(),'2');
    }
    await click(row.locator(mobile ? '.todo-del' : '.task-delete'));
    await row.waitFor({ state: 'detached' });
    assert.equal(await list.locator(source).count(),0,'全部表格也按实际显示的来源数判断');
    assert.equal(await dialog.count(), 0);

    // 在全部表格视图增加一个同名来源。长表名应截断显示，标题、标记与完整来源仍可用。
    const longName = '数学与计算机科学课程资料整理与学期项目计划'.repeat(2).slice(0, 40);
    await page.evaluate(({ mobile, longName }) => {
        const data = mobile ? MobileChronicle.getTables() : tables;
        data.c = { name: '待办', book: { id: 'c', name: longName }, data: {},
            todos: [{ id: 'short', text: '备课', done: false }],
            todoData: { '2026-11-18': [{ id: 'long', text: '整理资料'.repeat(10), done: false, urgent: true, important: true }] } };
        if (mobile) MobileChronicle.render(); else renderTaskWorkspace();
    }, { mobile, longName });
    // 删除会排队在下一帧刷新桌面工作区，等它执行后再定位行，避免测到已被替换的节点。
    if (!mobile) await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    const added = list.locator('[data-todo-id=short]'), long = list.locator('[data-todo-id=long]');
    assert.equal(await added.locator(source).getAttribute('title'), longName + ' · 待办');
    assert.equal(await list.locator('[data-todo-id=wrapped]').locator(source).textContent(), '工作 · 待办');
    for (const w of mobile ? [320, 390, 768] : [width]) {
        if (mobile) await page.setViewportSize({ width: w, height: 844 });
        assert.equal((await added.boundingBox()).height, mixedHeight, '超长来源不能单独占一行 ' + w);
        const clip = await added.locator(source).evaluate(el => ({
            full: el.scrollWidth, visible: el.clientWidth, overflow: getComputedStyle(el).textOverflow
        }));
        assert.ok(clip.full > clip.visible && clip.overflow === 'ellipsis', '长名称应单行截断 ' + w + ' ' + JSON.stringify(clip));
        assert.ok(await long.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '长标题和标记不应撑破待办行 ' + w);
    }
    await click(added.locator(source));
    await dialog.waitFor();
    assert.ok((await dialog.locator('#taskEditorContext').textContent()).includes(longName + ' · 待办'));
    await dialog.locator('#taskEditorCancel').click();
    assert.deepEqual(errors, []);
});
