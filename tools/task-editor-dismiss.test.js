'use strict';
// 只加载共享待办编辑器。每个用例使用独立的浏览器存储，持久化由内存快照模拟。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('./playwright-i18n.cjs');
const shared = path.join(__dirname, '..', 'shared');
let browser;

before(async () => {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHRONICLE_CHROME ||
        (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined) });
});
after(() => browser?.close());

async function fixture(t, { creating = false, touch = false } = {}) {
    const context = await browser.newContext({
        viewport: touch ? { width: 320, height: 640 } : { width: 1280, height: 960 },
        hasTouch: touch, isMobile: touch, locale: 'zh-CN', reducedMotion: 'reduce'
    });
    t.after(() => context.close());
    const url = 'https://task-editor.invalid/';
    await context.route('**/*', route => route.request().url() === url ? route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body></body>'
    }) : route.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    page.setDefaultTimeout(4000);
    await page.goto(url);
    await page.addStyleTag({ path: path.join(shared, 'task-editor.css') });
    await page.addScriptTag({ path: path.join(shared, 'task-editor.js') });
    await page.evaluate(creating => {
        const table = { name: '合成日历', todoData: {}, todos: creating ? [] :
            [{ id: 'first', text: '旧标题', notes: '旧说明', createdAt: 1, important: false, urgent: false, done: false }] };
        const state = window.fixture = { table, attempts: 0, writes: [], saved: 0, fail: false };
        let nextId = 0;
        const editor = ChronicleTaskEditor.create({
            getTables: () => ({ demo: table }),
            createId: () => 'new-' + (++nextId),
            async persist() {
                state.attempts++;
                if (state.fail) throw Error('模拟写入失败');
                state.writes.push(structuredClone(table));
            }
        });
        window.openEditor = () => editor.open({ tableId: 'demo', id: creating ? undefined : 'first' },
            { onSaved: () => state.saved++ });
        window.openEditor();
    }, creating);
    const dialog = page.locator('#taskEditorDialog');
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    assert.ok(box.x > 1, '弹窗左侧应留出可点击的遮罩');
    const outside = [Math.floor(box.x / 2), Math.floor(box.y + box.height / 2)];
    return {
        page, dialog, box, outside,
        notes: page.locator('#taskEditorNotes'), title: page.locator('#taskEditorTitle'),
        status: page.locator('#taskEditorStatus'),
        snapshot: () => page.evaluate(() => window.fixture),
        dismiss: () => touch ? page.touchscreen.tap(...outside) : page.mouse.click(...outside),
        closed: () => dialog.waitFor({ state: 'hidden' })
    };
}

for (const touch of [false, true]) {
    test((touch ? '窄屏触摸' : '桌面鼠标') + '点遮罩保存一次并关闭', async t => {
        const f = await fixture(t, { touch });
        await f.title.fill('新标题');
        await f.notes.fill('修改说明\n保留换行');
        await f.dismiss();
        await f.closed();
        const { attempts, writes, saved } = await f.snapshot();
        assert.deepEqual([attempts, writes.length, saved], [1, 1, 1]);
        assert.equal(writes[0].todos.length, 1);
        const todo = writes[0].todos[0];
        assert.deepEqual([todo.id, todo.text, todo.notes], ['first', '新标题', '修改说明\n保留换行']);
    });
}

for (const creating of [false, true]) {
    test((creating ? '新建空白待办' : '已有待办未修改') + '点外只关闭，不写入', async t => {
        const f = await fixture(t, { creating });
        const before = await f.snapshot();
        await f.dismiss();
        await f.closed();
        const { attempts, table } = await f.snapshot();
        assert.equal(attempts, 0);
        assert.deepEqual(table, before.table);
    });
}

test('只有说明没有标题，点外提示补充标题并保留输入', async t => {
    const f = await fixture(t, { creating: true });
    await f.notes.fill('不要丢掉这段说明');
    await f.dismiss();
    assert.ok(await f.dialog.isVisible());
    assert.match(await f.status.textContent(), /标题/);
    assert.equal(await f.notes.inputValue(), '不要丢掉这段说明');
    assert.equal((await f.snapshot()).attempts, 0);
});

test('点内部、点边框、右键及拖动跨过弹窗边界都不提交', async t => {
    const f = await fixture(t);
    await f.title.fill('选中部分文字');
    await f.page.locator('#taskEditorHeading').click();
    await f.page.mouse.click(Math.ceil(f.box.x), f.outside[1]);
    await f.page.mouse.click(...f.outside, { button: 'right' });
    assert.ok(await f.dialog.isVisible());
    const input = await f.title.boundingBox();
    const inside = [input.x + 24, input.y + 24];
    for (const [from, to] of [[inside, f.outside], [f.outside, inside]]) {
        await f.page.mouse.move(...from);
        await f.page.mouse.down();
        await f.page.mouse.move(...to, { steps: 6 });
        await f.page.mouse.up();
        assert.ok(await f.dialog.isVisible());
    }
    assert.equal((await f.snapshot()).attempts, 0);
    assert.equal(await f.title.inputValue(), '选中部分文字');
});

test('Esc 只保留草稿，取消丢弃草稿，两者都不写入待办', async t => {
    const f = await fixture(t);
    await f.notes.fill('未保存的草稿');
    await f.page.keyboard.press('Escape');
    await f.closed();
    await f.page.evaluate(() => window.openEditor());
    assert.equal(await f.notes.inputValue(), '未保存的草稿');
    await f.page.locator('#taskEditorCancel').click();
    await f.closed();
    await f.page.evaluate(() => window.openEditor());
    assert.equal(await f.notes.inputValue(), '旧说明');
    assert.equal((await f.snapshot()).attempts, 0);
});

test('发生编辑冲突，重复点外不会覆盖另一端的修改', async t => {
    const f = await fixture(t);
    await f.notes.fill('本机输入');
    await f.page.evaluate(() => { window.fixture.table.todos[0].notes = '另一端输入'; });
    await f.dismiss();
    assert.ok(await f.page.locator('#taskEditorConflict').isVisible());
    await f.dismiss();
    assert.ok(await f.dialog.isVisible());
    assert.equal(await f.notes.inputValue(), '本机输入');
    const { attempts, table } = await f.snapshot();
    assert.equal(attempts, 0);
    assert.equal(table.todos[0].notes, '另一端输入');
});

test('新建并改日期后写入失败，恢复后直接点外重试只留一条', async t => {
    const f = await fixture(t, { creating: true });
    await f.title.fill('需要重试');
    await f.notes.fill('保留编辑内容');
    await f.page.locator('#taskEditorDate').fill('2026-12-14');
    await f.page.evaluate(() => { window.fixture.fail = true; });
    await f.dismiss();
    assert.ok(await f.dialog.isVisible());
    assert.match(await f.status.textContent(), /失败/);
    assert.equal(await f.title.inputValue(), '需要重试');
    assert.equal(await f.notes.inputValue(), '保留编辑内容');
    const first = await f.snapshot();
    assert.deepEqual([first.attempts, first.writes.length, first.saved], [1, 0, 0]);
    await f.page.evaluate(() => { window.fixture.fail = false; });
    await f.dismiss();
    await f.closed();
    const { attempts, writes, saved } = await f.snapshot();
    assert.deepEqual([attempts, writes.length, saved], [2, 1, 1]);
    assert.deepEqual(writes[0].todos, []);
    assert.deepEqual(Object.keys(writes[0].todoData), ['2026-12-14']);
    const list = writes[0].todoData['2026-12-14'];
    assert.deepEqual(list.map(item => [item.id, item.text, item.notes]), [['new-1', '需要重试', '保留编辑内容']]);
});
