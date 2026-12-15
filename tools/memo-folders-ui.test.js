'use strict';
// 真正的备忘录界面、服务和双槽存储。每个场景各用一份内存文件，拦截浏览器的全部请求。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('./playwright-i18n.cjs');
const root = path.resolve(__dirname, '..');
let browser;
before(async () => {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHRONICLE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
});
after(() => browser?.close());

async function fixture(t, mobile) {
    const context = await browser.newContext({
        viewport: { width: mobile ? 390 : 1280, height: 900 }, isMobile: mobile, hasTouch: mobile,
        locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce'
    });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
    // 隔离的安全上下文供存储层计算 SHA-256。没有 HTTP 服务器或实际网络请求。
    const origin = 'https://memo.invalid/';
    await context.route('**/*', route => route.request().url() === origin ? route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><html lang="zh-CN" data-app-theme="paper"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<body style="margin:0;font:15px system-ui"><main id="' + (mobile ? 'mobileMemoContent' : 'memoWorkspace') + '" style="height:100dvh"></main>'
    }) : route.abort());
    await page.goto(origin);
    const styles = ['shared/diary-reader.css', 'shared/diary-markdown.css', 'shared/markdown-editor.css', 'shared/memo-view.css', 'shared/context-menu.css'];
    if (mobile) styles.push('mobile/www/css/mobile-density.css');
    styles.push('shared/app-theme.css', 'shared/font-settings.css', 'shared/common-ui.css', 'shared/design-system.css', 'shared/design-writing.css');
    for (const file of styles) await page.addStyleTag({ path: path.join(root, file) });
    for (const name of ['context-menu', 'sync-blob-cache', 'memo-model', 'memo-images', 'memo-sync', 'memo-store',
        'memo-service', 'diary-markdown', 'diary-reader', 'text-indent', 'markdown-editor', 'memo-folders', 'memo-view']) {
        await page.addScriptTag({ path: path.join(root, 'shared', name + '.js') });
    }
    await page.evaluate(async () => {
        const disk = new Map();
        window.failWrite = '';
        window.folderWrites = 0;
        const files = {
            async list() { return [...disk.keys()]; },
            async read(key) { return disk.get(key) ?? null; },
            async write(key, value) {
                if (window.failWrite && key.startsWith(window.failWrite)) throw Error('模拟写入失败');
                if (key.startsWith('folders.')) window.folderWrites++;
                disk.set(key, value);
            },
            async remove(key) { disk.delete(key); }
        };
        const Model = ChronicleMemoModel;
        const makeStore = () => ChronicleMemoStore.create({ files, Model, hash: ChronicleSyncBlobs.digest, deviceId: 'test-memo' });
        window.reopen = async () => Model.folderSnapshot(await makeStore().read());
        window.adapter = ChronicleMemoService.create({
            Model, store: makeStore(), Sync: ChronicleMemoSync, autoStart: false,
            getConfig: async () => ({ enabled: false }), transport: async () => { throw Error('禁用网络'); }
        });
        for (const id of ['a', 'b', 'c']) await adapter.save({ id, title: '合成记录 ' + id, body: '原始正文 ' + id });
        window.view = ChronicleMemoView.create(document.querySelector('main'), adapter, { contextMenu: true });
        view.setVisible(true);
    });
    await page.locator('.memo-note-card[data-id=a]').waitFor();
    return page;
}

const card = (page, id) => page.locator('.memo-note-card[data-id="' + id + '"]');
const folder = (page, name) => page.locator('.memo-folder-row').filter({ has: page.getByRole('button', { name, exact: true }) });
const enter = (page, name) => folder(page, name).locator('.memo-folder-enter').click();
const dialog = page => page.locator('dialog.memo-folder-dialog[open]');
const snapshot = page => page.evaluate(() => window.reopen());
const menuItem = (page, name) => page.getByRole('menuitem', { name, exact: true }).click();
const confirm = async page => {
    await dialog(page).locator('[type=submit]').click();
    await dialog(page).waitFor({ state: 'detached' });
};
async function createFolder(page, name) {
    await page.locator('.memo-folder-new').click();
    await dialog(page).locator('.memo-folder-input').fill(name);
    await confirm(page);
    return folder(page, name).getAttribute('data-folder-id');
}
async function current(page, name) {
    await page.locator('.memo-crumb[aria-current=page][aria-label="' + name + '"]').waitFor();
}
async function folderAction(page, name, action) {
    await folder(page, name).locator('.memo-folder-more').click();
    await menuItem(page, action);
}
async function touchHold(node, destination) {
    const target = destination ? await destination.boundingBox() : null;
    await node.evaluate(async (el, target) => {
        const box = el.getBoundingClientRect(), x = box.x + 45, y = box.y + box.height / 2;
        const fire = (type, clientY) => el.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 8, isPrimary: true, pointerType: 'touch',
            clientX: x, clientY, buttons: type === 'pointerup' ? 0 : 1
        }));
        fire('pointerdown', y);
        await new Promise(done => setTimeout(done, ChronicleContextMenu.LONG_PRESS_MS + 50));
        const end = target ? target.y + target.height / 2 : y;
        if (target) for (let i = 1; i <= 8; i++) fire('pointermove', y + (end - y) * i / 8);
        fire('pointerup', end);
        el.click(); // 部分 WebView 松手后会补发一次点击。
    }, target);
}

test('桌面：Command 单选再 Shift 连选，移动数量和实际勾选一致', async t => {
    const p = await fixture(t, false);
    const items = p.locator('.memo-note-card');
    await items.first().click({ modifiers: ['Meta'] });
    assert.equal(await items.first().getAttribute('aria-pressed'), 'true');
    await items.last().click({ modifiers: ['Shift'] });
    assert.equal(await p.locator('.memo-note-card[aria-pressed=true]').count(), 3);
    assert.match(await p.locator('.memo-bulk-move').textContent(), /3/);
    await p.locator('.memo-select-cancel').click();
    assert.equal(await p.locator('.memo-select-box').count(), 0);
});

test('320px 手机：长文件夹名不会把操作按钮或移动确认框挤出屏幕', async t => {
    const p = await fixture(t, true);
    await p.setViewportSize({ width: 320, height: 768 });
    const name = '图书馆借阅与学期阅读笔记'.repeat(5);
    await createFolder(p, name);
    const fits = async node => {
        const box = await node.boundingBox();
        assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 320 && box.y + box.height <= 768, JSON.stringify(box));
    };
    await fits(folder(p, name).locator('.memo-folder-more'));
    await fits(p.locator('.memo-folder-new'));
    await touchHold(card(p, 'a'));
    await menuItem(p, '移入文件夹…');
    await dialog(p).locator('.memo-destination-pick').filter({ hasText: name }).click();
    await fits(dialog(p));
    await fits(dialog(p).locator('[type=submit]'));
    assert.ok(await dialog(p).evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await confirm(p);
});

for (const mobile of [false, true]) {
    const platform = mobile ? '手机' : '桌面';
    test(platform + '：创建子文件夹、展开收起、重命名、进入和返回，跨目录搜索，删除只移到上一级', async t => {
        const p = await fixture(t, mobile);
        const parent = await createFolder(p, '课程');
        await current(p, '根目录');
        await enter(p, '课程');
        await current(p, '课程');
        const child = await createFolder(p, '复习');
        await current(p, '课程');
        await p.locator('.memo-folder-up').click();
        await current(p, '根目录');
        const toggle = folder(p, '课程').locator('.memo-folder-toggle');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(await folder(p, '复习').getAttribute('data-folder-id'), child);
        await toggle.click();
        await folder(p, '复习').waitFor({ state: 'detached' });
        await folderAction(p, '课程', '重命名');
        await dialog(p).locator('.memo-folder-input').fill('课程资料');
        await confirm(p);
        assert.equal(await folder(p, '课程资料').getAttribute('data-folder-id'), parent);

        if (mobile) await touchHold(card(p, 'a'));
        else await card(p, 'a').click({ button: 'right' });
        await menuItem(p, '移入文件夹…');
        await dialog(p).locator('.memo-destination-pick').filter({ hasText: '课程资料' }).click();
        await confirm(p);
        assert.deepEqual((await snapshot(p)).locations, { a: parent });
        await card(p, 'a').waitFor({ state: 'detached' });
        await enter(p, '课程资料');
        await card(p, 'a').waitFor();
        await card(p, 'b').waitFor({ state: 'detached' });
        assert.equal(await p.getByRole('searchbox').count(),0);
        await p.evaluate(()=>view.showSearchResults('原始正文'));
        await card(p, 'b').waitFor();
        assert.equal(await card(p, 'b').locator('.memo-card-path').textContent(), '根目录');
        assert.equal(await card(p, 'a').locator('.memo-card-path').textContent(), '根目录 / 课程资料');
        await p.getByRole('button',{name:'清除搜索'}).click();
        await card(p, 'b').waitFor({ state: 'detached' });
        await p.locator('.memo-folder-up').click();
        await folderAction(p, '课程资料', '删除文件夹…');
        await confirm(p);
        await card(p, 'a').waitFor();
        assert.equal(await folder(p, '复习').getAttribute('data-folder-id'), child);
        assert.deepEqual(await snapshot(p), { folders: [{ id: child, name: '复习', parentId: '' }], locations: {} });
        assert.equal((await p.evaluate(() => adapter.get('a'))).body, '原始正文 a');
    });

    test(platform + '：批量移动时新建目标文件夹，失败保留选择，重试一次写入', async t => {
        const p = await fixture(t, mobile);
        const parent = await createFolder(p, '收纳');
        await p.locator('.memo-select-memos').click();
        await card(p, 'a').click();
        await card(p, 'c').click();
        assert.equal(await p.locator('.memo-note-card[aria-pressed=true]').count(), 2);
        await p.locator('.memo-bulk-move').click();
        await dialog(p).locator('.memo-destination-pick').filter({ hasText: '收纳' }).click();
        await dialog(p).locator('.memo-move-create').click();
        await dialog(p).locator('.memo-folder-input').fill('分组');
        const before = await snapshot(p);
        const writes = await p.evaluate(() => { failWrite = 'folders.'; return folderWrites; });
        await dialog(p).locator('[type=submit]').click();
        await dialog(p).locator('.memo-folder-error').waitFor();
        assert.deepEqual(await snapshot(p), before);
        assert.equal(await dialog(p).locator('.memo-folder-input').inputValue(), '分组');
        await p.evaluate(() => { failWrite = ''; });
        await confirm(p);
        const tree = await snapshot(p), child = tree.folders.find(item => item.name === '分组');
        assert.equal(child.parentId, parent);
        assert.deepEqual(tree.locations, { a: child.id, c: child.id });
        assert.equal(await p.evaluate(() => folderWrites), writes + 1);
        await card(p, 'b').waitFor();
        assert.equal(await p.locator('.memo-note-card').count(), 1);
        await enter(p, '收纳');
        await enter(p, '分组');
        await card(p, 'a').waitFor();
        assert.deepEqual(await p.locator('.memo-note-card').evaluateAll(nodes => nodes.map(n => n.dataset.id).sort()), ['a', 'c']);
    });

    test(platform + '：目录中新建备忘录，移动文件夹后仍跟随原目录', async t => {
        const p = await fixture(t, mobile);
        const first = await createFolder(p, '项目'), second = await createFolder(p, '资料');
        await enter(p, '项目');
        await current(p, '项目');
        await p.locator('.memo-list-header .memo-primary').click();
        await p.locator('.memo-title').fill('新建的项目笔记');
        await p.locator('textarea.memo-body').fill('独立测试正文');
        await p.locator('.memo-done-button:visible').click();
        await p.waitForFunction(() => view.mode() !== 'editor');
        const note = p.locator('.memo-note-card').filter({ hasText: '新建的项目笔记' });
        const id = await note.getAttribute('data-id');
        assert.equal((await snapshot(p)).locations[id], first);
        await p.locator('.memo-folder-up').click();
        await folderAction(p, '项目', '移动到…');
        assert.equal(await dialog(p).locator('.memo-destination-pick').filter({ hasText: '项目' }).count(), 0);
        await dialog(p).locator('.memo-destination-pick').filter({ hasText: '资料' }).click();
        await confirm(p);
        const tree = await snapshot(p);
        assert.equal(tree.folders.find(item => item.id === first).parentId, second);
        assert.equal(tree.locations[id], first);
        await enter(p, '资料');
        await enter(p, '项目');
        await note.waitFor();
        assert.equal(await p.evaluate(async id => (await adapter.get(id)).body, id), '独立测试正文');
    });

    test(platform + '：保存失败不切换，草稿和正文均保留，重试后可导航', async t => {
        const p = await fixture(t, mobile);
        await createFolder(p, '归档');
        await card(p, 'b').click();
        await p.locator('.memo-edit-button:visible').click();
        await p.evaluate(() => { failWrite = 'note-'; });
        const area = p.locator('textarea.memo-body');
        await area.fill('本次尚未写入的正文');
        if (mobile) await p.evaluate(() => view.handleBack());
        else await enter(p, '归档');
        await p.locator('.memo-error:visible').waitFor();
        assert.equal(await p.evaluate(() => view.mode()), 'editor');
        assert.equal(await area.inputValue(), '本次尚未写入的正文');
        assert.equal(await p.evaluate(async () => (await adapter.get('b')).body), '原始正文 b');
        assert.equal(await p.evaluate(async () => (await adapter.getDraft('b')).body), '本次尚未写入的正文');
        await p.evaluate(() => { failWrite = ''; });
        if (mobile) await p.evaluate(async () => { await view.handleBack(); await view.handleBack(); });
        await current(p, '根目录');
        await enter(p, '归档');
        await current(p, '归档');
        assert.equal(await p.evaluate(async () => (await adapter.get('b')).body), '本次尚未写入的正文');
    });

    test(platform + '：拖到文件夹会移动备忘录，不打开卡片或改变手动排序', async t => {
        const p = await fixture(t, mobile);
        const id = await createFolder(p, '资料');
        const item = card(p, 'b'), target = folder(p, '资料');
        const mode = await p.evaluate(() => view.mode());
        if (mobile) await touchHold(item, target);
        else {
            const from = await item.boundingBox(), to = await target.boundingBox(), x = from.x + 45;
            await p.mouse.move(x, from.y + from.height / 2);
            await p.mouse.down();
            await p.mouse.move(x, to.y + to.height / 2, { steps: 12 });
            await p.mouse.up();
        }
        await item.waitFor({ state: 'detached' });
        assert.deepEqual((await snapshot(p)).locations, { b: id });
        assert.equal(await p.locator('.memo-view-button').getAttribute('data-sort'), 'updated-desc');
        assert.equal(await p.evaluate(() => view.mode()), mode);
        assert.equal(await p.locator('.chronicle-context-menu,.is-dragging,.is-lifted').count(), 0);
        await enter(p, '资料');
        await item.waitFor();
    });
}

test('多于一页时全选覆盖当前搜索结果，批量移动后可从全局搜索定位，未命中笔记保持原处', async t => {
    const p=await fixture(t,false);
    await p.evaluate(async()=>{
        const M=ChronicleMemoModel;
        let doc=M.createDocument();
        for(let i=0;i<105;i++)doc=M.save(doc,{id:'group_'+i,title:'学习档案 '+i,body:'合成笔记 '+i},{deviceId:'test',now:i+1});
        await adapter.importPayload(doc);
        await view.refresh(false);
    });
    const target=await createFolder(p,'参考文献');
    await p.evaluate(()=>view.showSearchResults('学习档案'));
    await card(p,'a').waitFor({state:'detached'});
    assert.equal(await p.locator('.memo-note-card').count(),80);
    await p.locator('.memo-select-memos').click();
    await p.locator('.memo-select-all').click();
    assert.match(await p.locator('.memo-bulk-move').textContent(),/105/);
    await p.locator('.memo-bulk-move').click();
    await dialog(p).locator('.memo-destination-pick').filter({hasText:'参考文献'}).click();
    await confirm(p);
    const {locations}=await snapshot(p);
    assert.equal(Object.keys(locations).length,105);
    assert(!locations.a&&!locations.b&&!locations.c);
    assert(Object.values(locations).every(id=>id===target));
    await p.evaluate(()=>view.showSearchResults('合成笔记 0'));
    await card(p,'group_0').click({button:'right'});
    await menuItem(p,'在文件夹中显示');
    await current(p,'参考文献');
    assert.equal(await p.locator('.memo-keyword').isVisible(),false);
    assert.equal(await card(p,'group_0').getAttribute('aria-current'),'true');
    await p.locator('.memo-folder-up').click();
    assert.equal(await folder(p,'参考文献').locator('.memo-folder-count').textContent(),'105');
    assert.equal(await p.locator('.memo-note-card').count(),3);
});

test('重复命名不覆盖旧目录，原地更正后可重试，空目录也能按名称查找',async t=>{
    const p=await fixture(t,false);
    await createFolder(p,'资料');
    await p.locator('.memo-folder-new').click();
    const input=dialog(p).locator('.memo-folder-input');
    await input.fill('  资料  ');await input.press('Enter');
    await dialog(p).locator('.memo-folder-error').waitFor();
    assert.match(await dialog(p).locator('.memo-folder-error').textContent(),/同名/);
    assert.equal((await snapshot(p)).folders.length,1);
    await input.fill('项目甲');await confirm(p);
    await p.evaluate(()=>view.showSearchResults('项目甲'));
    await folder(p,'资料').waitFor({state:'detached'});
    await enter(p,'项目甲');
    await current(p,'项目甲');
    assert.equal(await p.locator('.memo-note-card').count(),0);
    assert.equal(await p.locator('.memo-keyword').isVisible(),false);
});

for (const mobile of [false,true]) {
    const platform=mobile?'手机':'桌面';
    test(platform+'：同层文件夹和笔记对齐，展开、悬停、置顶、勾选不会挤动图标',async t=>{
        const p=await fixture(t,mobile);
        await p.evaluate(async()=>{
            const {id}=await adapter.changeFolder({type:'create',name:'甲'});
            await adapter.changeFolder({type:'create',name:'甲的下级',parentId:id});
            await adapter.changeFolder({type:'create',name:'乙'});
            await adapter.save({...await adapter.get('a'),pinned:true});
            await view.refresh(false);
        });
        const x=async node=>(await node.boundingBox()).x;
        const icon=name=>folder(p,name).locator('.memo-directory-icon path').first();
        const heading=id=>card(p,id).locator('strong');
        const start=await x(heading('b'));
        const assertEdge=async(node,delta=0)=>{
            const actual=await x(node);
            assert.ok(Math.abs(actual-start-delta)<=1,JSON.stringify({actual,expected:start+delta}));
        };
        await assertEdge(icon('甲'));await assertEdge(icon('乙'));await assertEdge(heading('a'));
        if(!mobile){await folder(p,'乙').hover();await assertEdge(icon('乙'));}
        await folder(p,'甲').locator('.memo-folder-toggle').click();
        await assertEdge(icon('甲'));await assertEdge(icon('甲的下级'),12);
        await assertEdge(heading('b'));
        await p.locator('.memo-select-memos').click();
        await card(p,'b').click();
        assert.equal(await folder(p,'甲').count(),0);
        assert.ok(Math.abs(await x(heading('a'))-await x(heading('b')))<=1,'勾选项与未勾选项对齐');
        await p.locator('.memo-select-cancel').click();
        await assertEdge(icon('甲'));await assertEdge(heading('b'));
    });

    test(platform+'：直接新建并移入，再从全目录筛选中按笔记的实际位置移到上一级',async t=>{
        const p=await fixture(t,mobile);
        const parent=await createFolder(p,'课程');
        const menu=async()=>mobile?touchHold(card(p,'a')):card(p,'a').click({button:'right'});
        await menu();
        assert.equal(await p.getByRole('menuitem',{name:'移到上一级'}).count(),0);
        await menuItem(p,'移入文件夹…');
        await dialog(p).locator('.memo-destination-pick').filter({hasText:'课程'}).click();
        await dialog(p).locator('.memo-move-create').click();
        await dialog(p).locator('.memo-folder-input').fill('期末');
        assert.equal(await dialog(p).locator('[type=submit]').textContent(),'新建并移入');
        await confirm(p);
        await p.evaluate(()=>view.showSearchResults('原始正文'));
        const before=await p.evaluate(()=>adapter.searchNotes({query:'原始正文 a'}));
        assert.equal(before[0].context,'课程 / 期末');
        await menu();await menuItem(p,'移到上一级');
        await p.waitForFunction(async id=>(await adapter.folders()).locations.a===id,parent);
        assert.equal((await p.evaluate(()=>adapter.searchNotes({query:'原始正文 a'})))[0].context,'课程');
        await menu();await menuItem(p,'移到上一级');
        await p.waitForFunction(async()=>!(await adapter.folders()).locations.a);
        assert.equal((await p.evaluate(()=>adapter.get('a'))).body,'原始正文 a');
    });

    test(platform+'：未打开页面也能搜索，精确跳转清除无关筛选并阻止覆盖正在编辑的草稿',async t=>{
        const p=await fixture(t,mobile);
        await p.evaluate(async()=>{
            view.destroy();
            const {id}=await adapter.changeFolder({type:'create',name:'研讨'});
            await adapter.changeFolder({type:'moveNotes',folderId:id,ids:['a']});
            await adapter.saveDraft({id:'a',title:'本机未保存',body:'本机仅有的内容',savedAt:5});
            window.ChronicleMemoAdapter=adapter;
        });
        await p.addScriptTag({path:path.join(root,mobile?'mobile/www/js':'scripts','memo-workspace.js')});
        const rows=await p.evaluate(()=>ChronicleMemoWorkspace.searchNotes('原始正文 a'));
        assert.equal(rows[0].context,'研讨');
        assert.equal(await p.locator('.memo-sidebar').count(),0,'检索不应初始化整个工作区');
        assert.ok(await p.evaluate(async()=>{
            ChronicleMemoWorkspace.setVisible(true);
            return ChronicleMemoWorkspace.openNoteById('a');
        }));
        await p.locator('.memo-reading:visible .diary-reader-title').filter({hasText:'合成记录 a'}).waitFor();
        assert.match(await p.locator('.memo-banner:visible').innerText(),/恢复草稿/);
        assert.equal(await p.evaluate(()=>ChronicleMemoWorkspace.mode()),'reader');
        if(mobile)await p.evaluate(()=>ChronicleMemoWorkspace.back());
        await current(p,'研讨');
        assert.ok(await p.evaluate(()=>ChronicleMemoWorkspace.showSearchResults('原始正文 b')));
        await card(p,'b').waitFor();
        assert.ok(await p.evaluate(()=>ChronicleMemoWorkspace.openNoteById('c')));
        await p.locator('.memo-reading:visible .diary-reader-title').filter({hasText:'合成记录 c'}).waitFor();
        assert.equal(await p.locator('.memo-keyword').isVisible(),false);
        await p.locator('.memo-edit-button:visible').click();
        await p.evaluate(()=>{failWrite='note-';});
        const area=p.locator('textarea.memo-body:visible');
        await area.fill('正在输入且无法保存');
        assert.equal(await p.evaluate(()=>ChronicleMemoWorkspace.openNoteById('b')),false);
        assert.equal(await p.evaluate(()=>ChronicleMemoWorkspace.showSearchResults('关键词')),false);
        assert.equal(await area.inputValue(),'正在输入且无法保存');
        assert.equal((await p.evaluate(()=>adapter.getDraft('c'))).body,'正在输入且无法保存');
        await p.evaluate(()=>{failWrite='';});
        assert.ok(await p.evaluate(()=>ChronicleMemoWorkspace.openNoteById('b')));
        await p.evaluate(()=>adapter.trash({id:'a'}));
        assert.equal(await p.evaluate(()=>ChronicleMemoWorkspace.openNoteById('a')),false);
        assert.match(await p.locator('.memo-reading:visible').innerText(),/合成记录 b/);
        assert.equal((await p.evaluate(()=>adapter.get('c'))).body,'正在输入且无法保存');
    });
}

test('版本冲突筛选会说明出现原因，普通编辑历史不算冲突',async t=>{
    const p=await fixture(t,false);
    await p.evaluate(async()=>{
        const empty=ChronicleMemoModel.createDocument();
        const other=ChronicleMemoModel.save(empty,{id:'a',title:'分支',body:'另一端'},{deviceId:'other',now:Date.now()});
        await adapter.importPayload(other);
        await adapter.save({...await adapter.get('b'),title:'有历史'});
        await view.refresh(false);
    });
    await p.locator('.memo-view-button').click();
    await p.getByRole('menuitemradio',{name:'有版本冲突',exact:true}).click();
    assert.match(await p.locator('.memo-conflict-hint').innerText(),/分别修改/);
    assert.equal(await p.locator('.memo-note-card').count(),1);
    assert.equal(await card(p,'a').count(),1);
});

for (const mobile of [false,true]) {
    test((mobile?'手机':'桌面')+'：按住横向起拖，跨多张卡片原位提示；拖出列表放手不改顺序，拖到上一级只移动目录', async t => {
        const page=await fixture(t,mobile);
        await page.emulateMedia({reducedMotion:'no-preference'});
        const folderId=await createFolder(page,'资料');
        await page.evaluate(async folderId=>{
            await adapter.changeFolder({type:'moveNotes',folderId,ids:['a','b','c']});
            await view.refresh(false);
        },folderId);
        await enter(page,'资料');
        await current(page,'资料');
        const cards=page.locator('.memo-note-card');
        const order=()=>cards.evaluateAll(items=>items.map(item=>item.dataset.id));
        const original=await order(),id=original[0],source=card(page,id);
        const from=await source.boundingBox(),last=await cards.last().boundingBox();
        const startX=from.x+85,startY=from.y+from.height/2;
        const fire=async(type,x,y)=>{
            if(mobile)await source.dispatchEvent(type,{pointerId:9,pointerType:'touch',button:0,buttons:type==='pointerup'?0:1,isPrimary:true,clientX:x,clientY:y});
            else if(type==='pointermove')await page.mouse.move(x,y);
            else if(type==='pointerdown'){await page.mouse.move(x,y);await page.mouse.down();}
            else await page.mouse.up();
        };
        const hold=async()=>{
            await fire('pointerdown',startX,startY);
            await page.waitForTimeout(mobile?540:300);
            await fire('pointermove',startX+40,startY);
            await page.locator('.memo-drag-preview').waitFor();
            await page.waitForFunction(()=>document.querySelector('.memo-drag-preview')?.getBoundingClientRect().x>0);
        };
        await hold();
        const preview=page.locator('.memo-drag-preview'),first=await preview.boundingBox();
        const x=startX+115,y=last.y+last.height*.8;
        await fire('pointermove',x,y);
        await page.waitForFunction(()=>document.querySelector('.memo-insert-after'));
        const second=await preview.boundingBox();
        assert.ok(Math.abs(second.x-first.x-75)<2&&Math.abs(second.y-first.y-(y-startY))<2,'浮签沿两个方向跟随指针');
        assert.deepEqual(await order(),original,'拖过不同卡片期间不重排真实列表');
        assert.equal(await preview.evaluate(node=>getComputedStyle(node).pointerEvents),'none');
        await fire('pointermove',x,20);
        await fire('pointerup',x,20);
        assert.deepEqual(await order(),original);
        assert.equal(await page.locator('.memo-view-button').getAttribute('data-sort'),'updated-desc');
        assert.equal(await page.locator('.memo-drag-preview,.memo-insert-after,.memo-insert-before').count(),0);
        await hold();
        const up=await page.locator('.memo-folder-up').boundingBox(),ux=up.x+up.width/2,uy=up.y+up.height/2;
        await fire('pointermove',ux,uy);
        await page.locator('.memo-folder-up.is-drop-target').waitFor();
        await fire('pointerup',ux,uy);
        await source.waitFor({state:'detached'});
        assert.equal((await snapshot(page)).locations[id],undefined);
        assert.equal(await page.locator('.memo-view-button').getAttribute('data-sort'),'updated-desc');
        await current(page,'资料');
        assert.equal(await page.locator('.memo-drag-preview,.is-drop-target,.is-dragging').count(),0);
    });
}

test('拖动接近边缘时自动滚动，Escape 后停止，松手不重排或打开其他记录',async t=>{
    const p=await fixture(t,false);
    await p.evaluate(async()=>{
        for(let i=0;i<10;i++)await adapter.save({id:'scroll-'+i,title:'移动测试 '+i,body:'只读内容'});
        await view.refresh(false);
    });
    const list=p.locator('.memo-list'),before=await list.boundingBox(),from=await p.locator('.memo-note-card').first().boundingBox();
    await p.mouse.move(from.x+55,from.y+from.height/2);
    await p.mouse.down();
    await p.mouse.move(from.x+70,before.y+before.height-4);
    await p.waitForFunction(()=>document.querySelector('.memo-list').scrollTop>55);
    await p.keyboard.press('Escape');
    await p.mouse.move(from.x+70,before.y+before.height-1);
    await p.mouse.up();
    const pos=await list.evaluate(el=>el.scrollTop);
    await p.waitForTimeout(120);
    assert.equal(await list.evaluate(el=>el.scrollTop),pos);
    assert.equal(await p.locator('.memo-drag-preview,.is-reordering,.is-dragging,.memo-insert-before,.memo-insert-after').count(),0);
    assert.equal(await p.locator('.memo-view-button').getAttribute('data-sort'),'updated-desc');
});

test('文件夹排满一屏也能贴边上滑，拖入失败时保留原位置并能重新拖入',async t=>{
    const p=await fixture(t,false);
    await p.evaluate(async()=>{
        for(let i=0;i<20;i++)await adapter.changeFolder({type:'create',name:'目录 '+i});
        await view.refresh(false);
        window.failWrite='folders.';
    });
    const row=card(p,'a'),list=p.locator('.memo-list');
    const name=await p.locator('.memo-folder-enter').first().getAttribute('aria-label');
    const target=folder(p,name),id=await target.getAttribute('data-folder-id');
    async function dragUp(){
        await row.scrollIntoViewIfNeeded();
        const from=await row.boundingBox(),box=await list.boundingBox();
        assert.ok(await list.evaluate(el=>el.scrollTop>200));
        await p.mouse.move(from.x+90,from.y+from.height/2);
        await p.mouse.down();
        await p.mouse.move(box.x+130,box.y+4);
        await p.waitForFunction(()=>document.querySelector('.memo-list').scrollTop===0);
        const to=await target.boundingBox();
        await p.mouse.move(to.x+65,to.y+to.height/2);
        await p.locator('.memo-folder-row.is-drop-target').waitFor();
        await p.mouse.up();
    }
    await dragUp();
    await p.waitForFunction(()=>!document.querySelector('.memo-drop-pending')&&document.querySelector('.memo-list-notice:not([hidden])'));
    assert.equal((await snapshot(p)).locations.a,undefined);
    await p.evaluate(()=>window.failWrite='');
    await dragUp();
    await row.waitFor({state:'detached'});
    assert.equal((await snapshot(p)).locations.a,id);
    assert.equal(await p.locator('.memo-view-button').getAttribute('data-sort'),'updated-desc');
});

test('空文件夹收起侧栏后仍可展开并在原文件夹创建笔记',async t=>{
 const p=await fixture(t,false);
 const parent=await createFolder(p,'归档');await enter(p,'归档');await current(p,'归档');
 const toggle=p.locator('.memo-sidebar-toggle');
 await toggle.click();assert.equal(await p.locator('.memo-sidebar').isVisible(),false);
 await toggle.click();await current(p,'归档');
 await toggle.click();await p.locator('.memo-empty .memo-primary').click();
 await p.locator('.memo-title').fill('保留文件夹位置');
 await p.locator('.memo-done-button:visible').click();await p.waitForFunction(()=>view.mode()==='reader');
 assert.equal(await p.locator('.memo-sidebar').isVisible(),false);
 await toggle.click();await current(p,'归档');
 const note=card(p,(await p.evaluate(async()=> (await adapter.searchNotes({query:'保留文件夹位置'}))[0])).id);
 assert.equal((await snapshot(p)).locations[await note.getAttribute('data-id')],parent);
});

for(const [platform,mobile,count] of [['桌面',false,5],['手机',true,5],['桌面',false,124],['手机',true,124]]){
 test(platform+'：'+count+' 条笔记滚动到末尾，选择、保存和同步保留位置，跨目录跳转仍能定位',async t=>{
  const p=await fixture(t,mobile);
  for(const file of ['vendor/marked.min.js','vendor/dompurify/purify.min.js'])await p.addScriptTag({path:path.join(root,file)});
  await p.setViewportSize({width:mobile?390:1160,height:count>5?686:475});
  await p.evaluate(async count=>{
   const M=ChronicleMemoModel;
   let doc=M.createDocument();
   for(let i=0;i<count-3;i++)doc=M.save(doc,{id:'scroll_'+i,title:'滚动 '+i,body:i===0?'长文开头\n\n'+'合成段落\n\n'.repeat(100):'合成内容，第 '+i+' 段'},{deviceId:'test',now:i+1});
   await adapter.importPayload(doc);
   await adapter.changeFolder({type:'create',name:'其他文件夹'});
   await view.refresh(false);
  },count);
  const list=p.locator('.memo-list'),atEnd=()=>list.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;}),top=()=>list.evaluate(el=>el.scrollTop);
  if(count>80)await p.locator('.memo-more').click();
  assert.equal(await p.locator('.memo-note-card').count(),count);
  const y=await atEnd();assert.ok(y>20,'测试样本列表确实可滚动');
  const last=card(p,'scroll_0');
  await last.click();await p.waitForFunction(()=>view.mode()==='reader'&&document.querySelector('.memo-note-card[aria-current=true]')?.dataset.id==='scroll_0');
  if(mobile)await p.evaluate(()=>view.handleBack());
  assert.ok(Math.abs((await top())-y)<=1,'打开后仍停在末尾 '+(await top())+'/'+y);
  if(!mobile){
   const text=p.locator('.memo-writing');
   const readingTop=await text.evaluate(el=>{el.scrollTop=360;return el.scrollTop;});
   assert.ok(readingTop>300);
   await last.click();await p.evaluate(()=>view.refresh(false));
   assert.equal(await text.evaluate(el=>el.scrollTop),readingTop,'重复点击同一条保留阅读位置');
   await p.locator('.memo-sidebar-toggle').click();await p.evaluate(()=>view.refresh(false));
   await p.locator('.memo-sidebar-toggle').click();
   assert.ok(Math.abs(await top()-y)<=1,'收起后刷新再展开不跳动');
  }else{await last.click();await p.waitForFunction(()=>view.mode()==='reader');}
  await p.locator('.memo-edit-button:visible').click();await p.locator('.memo-title').fill('保存后检查列表');
  await p.locator('.memo-done-button:visible').click();await p.waitForFunction(()=>view.mode()==='reader');
  if(mobile)await p.evaluate(()=>view.handleBack());
  await p.evaluate(()=>view.refresh(false));
  assert.ok(await top()>0,'按修改时间重排后仍停在之前浏览的区段');
  const destination=await p.evaluate(async()=>{
   const {folders}=await adapter.folders();
   await adapter.changeFolder({type:'moveNotes',ids:['scroll_0'],folderId:folders[0].id});
   return view.openNoteById('scroll_0');
  });
  assert.equal(destination,true);
  if(mobile)await p.evaluate(()=>view.handleBack());
  await current(p,'其他文件夹');assert.equal(await top(),0);
 });
}

for(const mobile of [false,true]){
 const platform=mobile?'手机':'桌面';
 test(platform+'：无文件夹也有多选，批量置顶和取消、移入回收站需确认，恢复后保留目录',async t=>{
  const p=await fixture(t,mobile);
  if(mobile)await p.setViewportSize({width:320,height:748});
  const select=async ids=>{
   await p.locator('.memo-select-memos').click();
   assert.ok(await p.locator('.memo-bulk-actions').isDisabled());
   for(const id of ids)await card(p,id).click();
   assert.ok(await p.locator('.memo-folder-bar').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   assert.ok(await p.locator('.memo-note-card.is-selectable').evaluateAll(nodes=>nodes.every(el=>
    el.querySelector('.memo-select-box').getBoundingClientRect().right+3<=el.querySelector('strong').getBoundingClientRect().left
   )),'选择框不与笔记标题重叠');
  };
  const action=async name=>{await p.locator('.memo-bulk-actions').click();await menuItem(p,name);};
  const exit=async()=>p.locator('.memo-bulk-actions').waitFor({state:'hidden'});
  await select(['a','b']);await action('置顶');await exit();
  assert.deepEqual(await p.evaluate(async()=>(await adapter.list({})).filter(n=>n.pinned).map(n=>n.id).sort()),['a','b']);
  await select(['a','b']);await action('取消置顶');await exit();
  assert.equal(await p.evaluate(async()=>(await adapter.list({})).some(note=>note.pinned)),false);
  const parent=await createFolder(p,'保留位置');
  await p.evaluate(async id=>{await adapter.changeFolder({type:'moveNotes',ids:['a','b'],folderId:id});await view.refresh(false);},parent);
  await enter(p,'保留位置');await select(['a','b']);
  p.once('dialog',d=>d.dismiss());await action('移入回收站');
  assert.equal(await p.evaluate(async()=>(await adapter.list({deleted:true})).length),0);
  assert.equal(await p.locator('[aria-pressed=true].memo-note-card').count(),2);
  p.once('dialog',d=>d.accept());await action('移入回收站');await exit();
  assert.deepEqual(await p.evaluate(async()=>(await adapter.list({deleted:true})).map(n=>n.id).sort()),['a','b']);
  await p.locator('.memo-view-button').click();await p.getByRole('menuitemradio',{name:'回收站'}).click();
  if(mobile)await touchHold(card(p,'a'));else await card(p,'a').click({button:'right'});
  await menuItem(p,'恢复');
  await p.waitForFunction(async()=>!(await adapter.get('a')).deletedAt);
  assert.equal((await snapshot(p)).locations.a,parent);
  assert.equal(await p.evaluate(async()=>(await adapter.get('a')).body),'原始正文 a');
  assert.equal(await p.locator('.memo-list-footer button:visible').count(),1);
  assert.equal(await p.locator('.memo-list-footer button:visible').textContent(),'清空回收站');
 });
}

test('批量操作中途磁盘写入失败，仅保留失败项待重试，已保存项不重复新增版本',async t=>{
 const p=await fixture(t,false);
 await p.locator('.memo-select-memos').click();
 for(const id of ['a','b','c'])await card(p,id).click();
 await p.evaluate(()=>{failWrite='note-b.';});
 await p.locator('.memo-bulk-actions').click();await menuItem(p,'置顶');
 await p.locator('.memo-list-notice').waitFor();
 assert.deepEqual(await p.locator('.memo-note-card[aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id).sort()),['b','c']);
 const first=await p.evaluate(async()=>adapter.get('a'));assert.equal(first.pinned,true);
 await p.evaluate(()=>{failWrite='';});
 await p.locator('.memo-list-notice').getByRole('button',{name:'重试'}).click();
 await p.locator('.memo-bulk-actions').waitFor({state:'hidden'});
 assert.ok(await p.evaluate(async()=>(await adapter.list({})).every(n=>n.pinned)));
 assert.equal((await p.evaluate(()=>adapter.get('a'))).revision,first.revision);
});

test('勾选后另一端修改及已有并发冲突均跳过，批量移入回收站只影响原版本',async t=>{
 const p=await fixture(t,false);
 await p.locator('.memo-select-memos').click();await p.locator('.memo-select-all').click();
 await p.evaluate(async()=>{
  await adapter.save({...await adapter.get('a'),body:'远端新内容'});
  const other=ChronicleMemoModel.save(ChronicleMemoModel.createDocument(),{id:'b',title:'并发修改',body:'其他版本'},{deviceId:'other',now:Date.now()});
  await adapter.importPayload(other);await view.refresh(false);
 });
 p.once('dialog',d=>d.accept());await p.locator('.memo-bulk-actions').click();await menuItem(p,'移入回收站');
 await p.locator('.memo-list-notice').waitFor();
 assert.match(await p.locator('.memo-list-notice').innerText(),/2 条笔记已变更/);
 assert.equal((await p.evaluate(()=>adapter.get('a'))).body,'远端新内容');
 assert.equal((await p.evaluate(()=>adapter.get('b'))).conflicts.length,1);
 assert.deepEqual(await p.evaluate(async()=>(await adapter.list({deleted:true})).map(n=>n.id)),['c']);
});
