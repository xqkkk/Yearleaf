'use strict';
// 合成数据、独立的内存文件系统和模拟 WebDAV，不访问本机文档或网络。
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const Model = require('../shared/memo-model'), Sync = require('../shared/memo-sync'), Service = require('../shared/memo-service');
const Desktop = require('../shared/desktop-memo-store'), Runtime = require('../shared/desktop-memo-runtime');
const Mobile = require('../mobile/www/js/memo-adapter');
const baseUrl = 'https://test.invalid/dav', folder = 'Synthetic', root = baseUrl + '/' + folder + '/memos-v1/';
const indexUrl = id => root + 'device-' + id + '.json';

function files() {
    const data = new Map();
    return {
        data, interrupt: false,
        async read(name) { return data.get(name) ?? null; },
        async list() { return [...data.keys()]; },
        async write(name, text) {
            if (this.interrupt && name.startsWith('folders.')) {
                data.set(name, text.slice(0, 20));
                throw Error('模拟断电');
            }
            data.set(name, text);
        }
    };
}

function cloud() {
    const data = new Map(), requests = [];
    let sequence = 0;
    const put = (url, value) => data.set(url, { body: JSON.stringify(value), etag: 'v' + (++sequence) });
    const read = id => JSON.parse(data.get(indexUrl(id)).body);
    return { data, requests, put, read, async transport({ url, method, headers, body }) {
        requests.push({ method, url });
        const file = data.get(url);
        if (method === 'MKCOL') return { status: 201 };
        if (method === 'PROPFIND') return { status: 207, body: '<d:multistatus>' + [...data]
            .filter(([key]) => key.startsWith(url) && !key.slice(url.length).includes('/'))
            .map(([key, item]) => '<d:response><d:href>' + key + '</d:href><d:getetag>' + item.etag +
                '</d:getetag><d:getcontentlength>' + Buffer.byteLength(item.body) + '</d:getcontentlength></d:response>').join('') + '</d:multistatus>' };
        if (method === 'GET') {
            if (!file) return { status: 404 };
            if (headers['If-None-Match'] === file.etag) return { status: 304 };
            return { status: 200, body: file.body, headers: { etag: file.etag } };
        }
        if (method === 'PUT') {
            if (file && headers['If-Match'] !== file.etag) return { status: 412 };
            put(url, JSON.parse(body));
            return { status: 201, headers: { etag: data.get(url).etag } };
        }
        throw Error('意外的请求 ' + method);
    } };
}

function device(deviceId, server = cloud(), disk = files()) {
    const store = Desktop.create({ deviceId, files: disk });
    const options = { store, Model, Sync, Service, autoStart: false, transport: server.transport,
        getConfig: () => ({ enabled: true, username: 'fixture', password: 'synthetic', baseUrl, folder }) };
    const api = deviceId === 'phone' ? Mobile.create(options) : Service.create(options);
    return { api, store, disk, async sync() {
        const result = await api.syncNow();
        assert.equal(result.status, 'ok', result.message);
        return result;
    } };
}
const create = async (api, name, parentId = '') => (await api.changeFolder({ type: 'create', name, parentId })).id;
const move = (api, id, folderId) => api.changeFolder({ type: 'moveNotes', ids: [id], folderId });

test('桌面 IPC 和手机适配器都能建目录、放入新笔记，后续正文保存不会把笔记移回旧目录', async () => {
    const handlers = new Map(), win = { webContents: { send() {} }, isDestroyed: () => false };
    const runtime = Runtime.register({ store: device('mac').store, testMode: true, getWindow: () => win,
        ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, transport: () => assert.fail('不应联网') });
    const ipcRenderer = { on() {}, invoke: (name, args) => handlers.get(name)({ sender: win.webContents }, args) };
    const window = {};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../scripts/memo-adapter.js'), 'utf8'), { window, require: () => ({ ipcRenderer }) });
    for (const api of [window.ChronicleMemoAdapter, device('phone').api]) {
        const id = await create(api, '工程');
        assert.match(id, /^folder_/);
        const note = await api.save({ id: 'a', body: '正文', folderId: id });
        assert.equal((await api.folders()).locations.a, id);
        await move(api, 'a', '');
        await api.save({ ...note, body: '新正文', folderId: id });
        assert.equal((await api.folders()).locations.a || '', '');
    }
    await assert.rejects(handlers.get('memo-changeFolder')({ sender: {} }, {}), /窗口无效/);
    await runtime.stop();
});

test('移动不改正文文件。文件夹和归属一起轮换，写到一半重启可恢复并重试', async () => {
    const server = cloud(), a = device('mac', server);
    const id = await create(a.api, '备份');
    await a.api.save({ id: 'n', body: '合成文本', folderId: id });
    const before = await a.api.folders(), original = a.disk.data.get('note-n.0.json');
    a.disk.interrupt = true;
    await assert.rejects(move(a.api, 'n', ''), /模拟断电/);
    assert.deepEqual(await a.api.folders(), before);
    a.disk.interrupt = false;
    const b = device('mac', server, a.disk);
    assert.equal((await b.api.status()).recovered, true);
    assert.deepEqual(await b.api.folders(), before);
    await move(b.api, 'n', '');
    const c = device('mac', server, b.disk);
    assert.equal((await c.api.folders()).locations.n || '', '');
    assert.equal((await c.api.get('n')).historyCount, 0);
    assert.equal(c.disk.data.get('note-n.0.json'), original);
    assert.ok(!c.disk.data.has('note-n.1.json'));
});

test('新建目标目录并移动在一个轮换文件中提交。校验失败或写到一半均不留空目录', async () => {
    const server = cloud(), a = device('mac', server), id = await create(a.api, '来源');
    await a.api.save({ id: 'n', body: '合成笔记', folderId: id });
    const createAt = { type: 'create', name: '新目标', parentId: id };
    const before = await a.api.folders(), slots = [...a.disk.data];
    // 在自己里面建子目录再把自己移进去，会造成环。
    await assert.rejects(a.api.changeFolder({ type: 'move', id, createAt }), /子文件夹/);
    await assert.rejects(a.api.changeFolder({ type: 'moveNotes', ids: ['n', 'missing'], createAt }), /不存在/);
    assert.deepEqual([...a.disk.data], slots);
    const patch = { type: 'moveNotes', ids: ['n'], createAt };
    a.disk.interrupt = true;
    await assert.rejects(a.api.changeFolder(patch), /模拟断电/);
    a.disk.interrupt = false;
    assert.deepEqual(await a.api.folders(), before);
    const b = device('mac', server, a.disk);
    assert.deepEqual(await b.api.folders(), before);
    const target = (await b.api.changeFolder(patch)).id;
    const outer = (await b.api.changeFolder({ type: 'move', id, createAt: { ...createAt, parentId: '' } })).id;
    const c = device('mac', server, a.disk), view = await c.api.folders();
    assert.equal(view.locations.n, target);
    assert.deepEqual(new Map(view.folders.map(f => [f.id, f.parentId])), new Map([[outer, ''], [id, outer], [target, id]]));
    assert.equal((await c.api.get('n')).historyCount, 0);
});

test('Android 通过 Filesystem 重新加载文件夹，并通过原生导出接口备份', async () => {
    const data = new Map();
    let json, interrupted = true;
    const filesystem = {
        async mkdir() {},
        async readFile({ path }) { if (!data.has(path)) throw Error('ENOENT'); return { data: data.get(path) }; },
        async readdir() { return { files: [...data.keys()].map(key => ({ name: path.basename(key) })) }; },
        async writeFile({ path, data: text, directory }) {
            assert.equal(directory, 'DATA');
            if (interrupted && path.includes('/folders.')) { data.set(path, text.slice(0, 20)); throw Error('模拟断电'); }
            data.set(path, text);
        },
        async rename({ from, to }) { data.set(to, data.get(from)); data.delete(from); },
        async deleteFile({ path }) { data.delete(path); }
    };
    const open = () => Mobile.create({ Model, Sync, Service, Store: require('../shared/memo-store'), filesystem,
        crypto: require('node:crypto').webcrypto, autoStart: false, transport: () => assert.fail('不应联网'),
        documentPlugin: { async saveDocument({ base64 }) {
            json = JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
            return { status: 'ok' };
        } } });
    const first = open(), moveToNew = { type: 'moveNotes', ids: ['n'], createAt: { type: 'create', name: '手机文件夹', parentId: '' } };
    await first.save({ id: 'n', body: '手机合成正文' });
    await assert.rejects(first.changeFolder(moveToNew), /模拟断电/);
    interrupted = false;
    const a = open();
    assert.equal((await a.get('n')).body, '手机合成正文');
    assert.deepEqual((await a.folders()).folders, []);
    const { id } = await a.changeFolder(moveToNew);
    assert.ok(data.has('chronicle-memos-v1/folders.0.json'));
    const b = open();
    assert.equal((await b.folders()).locations.n, id);
    await b.exportAll();
    assert.deepEqual(Model.folderSnapshot(json.document), await a.folders());
});

test('整库备份保留空目录、归属、回收站和草稿，单篇 JSON 只带其祖先路径', async () => {
    const { api } = device('mac'), parent = await create(api, '父级'), child = await create(api, '子级', parent);
    const other = await create(api, '不相关空目录');
    await api.save({ id: 'a', body: '内容', folderId: child });
    await api.save({ id: 'b', body: '回收站', folderId: parent });
    await api.trash({ id: 'b' });
    await api.saveDraft({ id: 'draft', title: '', body: '未完成', folderId: child, savedAt: 1 });
    const all = device('phone').api, single = device('win').api;
    await all.importPayload((await api.exportPayload()).text);
    assert.deepEqual(await all.folders(), await api.folders());
    assert.equal((await all.getDraft('draft')).folderId, child);
    assert.equal((await all.list({ deleted: true })).length, 1);
    const one = (await api.exportPayload({ id: 'a', format: 'json' })).text;
    assert.ok(!one.includes(other) && !one.includes('不相关空目录'));
    await single.importPayload(one);
    const view = await single.folders();
    assert.deepEqual(view.locations, { a: child });
    assert.deepEqual(new Map(view.folders.map(f => [f.id, f.parentId])), new Map([[child, parent], [parent, '']]));
    const old = JSON.parse(Model.serialize(Model.save(Model.createDocument(), { id: 'old', body: '旧内容' }, { deviceId: 'old' })));
    assert.ok(!('locations' in old) && !('folders' in old));
    await single.importPayload(old);
    assert.equal((await single.get('old')).body, '旧内容');
    assert.equal((await single.folders()).locations.a, child);
});

test('离线创建的笔记仍指向已删目录，单篇备份恢复后与原视图一样落到上一级', async () => {
    const { api, store } = device('mac'), parent = await create(api, '上一级'), child = await create(api, '待删除', parent);
    const offline = Model.save(await store.read(), { id: 'n', body: '离线', folderId: child }, { deviceId: 'phone' });
    await api.changeFolder({ type: 'delete', id: child });
    await store.merge(offline);
    assert.equal((await api.folders()).locations.n, parent);
    const restored = device('win').api;
    await restored.importPayload((await api.exportPayload({ id: 'n' })).text);
    assert.deepEqual(await restored.folders(), await api.folders());
});

test('空文件夹与删除记录能独立同步。升级时旧 ETag 不会漏拉，后续轮询不重传', async () => {
    const server = cloud(), mac = device('mac', server), phone = device('phone', server);
    await phone.sync();
    const id = await create(mac.api, '空目录');
    await mac.sync();
    assert.deepEqual(server.read('mac').notes, {});
    assert.equal(server.read('mac').folders[id].name, '空目录');
    const state = await phone.store.getSyncState(), { etag } = server.data.get(indexUrl('mac'));
    state.files['device-mac.json'] = { etag, rawEtag: etag };
    await phone.store.setSyncState(state);
    await phone.sync();
    assert.deepEqual(await phone.api.folders(), await mac.api.folders());
    await mac.sync();
    const mark = server.requests.length;
    await phone.sync();
    assert.deepEqual(server.requests.slice(mark).map(r => r.method), ['PROPFIND']);
    await phone.api.changeFolder({ type: 'delete', id });
    await phone.sync();
    await mac.sync();
    assert.deepEqual((await mac.api.folders()).folders, []);
    assert.equal(server.read('mac').folders[id].deleted, true);
});

test('离线移动与另一端编辑正文并发，合并后保留两种修改。移动只上传索引', async () => {
    const server = cloud(), a = device('mac', server), b = device('phone', server);
    const first = await create(a.api, '原位置'), second = await create(a.api, '新位置');
    await a.api.save({ id: 'n', body: '旧正文', folderId: first });
    await a.sync(); await b.sync();
    await Promise.all([move(a.api, 'n', second), b.api.save({ id: 'n', body: '离线修改' })]);
    const mark = server.requests.length;
    await a.sync();
    assert.deepEqual(server.requests.slice(mark).filter(r => r.method === 'PUT').map(r => r.url), [indexUrl('mac')]);
    await b.sync(); await a.sync();
    const c = device('win', server);
    await c.sync();
    for (const { api } of [a, b, c]) {
        assert.equal((await api.folders()).locations.n, second);
        const note = await api.get('n');
        assert.equal(note.body, '离线修改');
        assert.equal(note.conflicts.length, 0);
    }
});

test('旧端覆盖自己的索引后补回目录。损坏索引及本机写失败不确认 ETag，修好后可重试', async () => {
    const server = cloud(), mac = device('mac', server), phone = device('phone', server);
    const id = await create(mac.api, '同步测试');
    await mac.api.save({ id: 'note', body: '不能丢失', folderId: id });
    await mac.sync();
    const original = server.read('mac');
    const old = { ...original }; delete old.folders; delete old.locations;
    server.put(indexUrl('mac'), old);
    await mac.sync();
    assert.deepEqual(server.read('mac'), original);
    await create(phone.api, '本机已有');
    server.put(indexUrl('mac'), { ...original, locations: [] });
    assert.equal((await phone.api.syncNow()).status, 'error');
    assert.equal((await phone.store.getSyncState()).files?.['device-mac.json'], undefined);
    server.put(indexUrl('mac'), original);
    phone.disk.interrupt = true;
    assert.equal((await phone.api.syncNow()).status, 'error');
    assert.equal((await phone.store.getSyncState()).files?.['device-mac.json'], undefined);
    phone.disk.interrupt = false;
    await phone.sync();
    assert.equal((await phone.api.folders()).locations.note, id);
    assert.equal((await phone.api.get('note')).body, '不能丢失');
});

test('电脑建目录尽快提交，手机刚检查过也能自动补查，切走后不会频繁轮询', async t => {
    const now=Date.parse('2026-12-15T00:00:00Z');
    t.mock.timers.enable({apis:['Date','setTimeout'],now});
    t.mock.method(performance,'now',()=>Date.now()-now);
    const server=cloud(), events=[], requests=[];
    function newService(id) {
        const service = Service.create({Model,Sync,store:Desktop.create({deviceId:id,files:files()}),
            getConfig:()=>({enabled:true,username:'demo',password:'fixture',baseUrl,folder}),
            transport:req=>{requests.push({id, ...req});return server.transport(req);}});
        service.subscribe(value=>events.push({id,...value}));
        return service;
    }
    const mac=newService('mac'),phone=newService('phone');
    const tick=async n=>{t.mock.timers.tick(n); await new Promise(resolve=>setImmediate(resolve));};
    await mac.syncNow();
    await phone.requestProbe({active:true});
    await tick(1000);
    await phone.requestProbe({active:true});
    assert.equal(requests.filter(r=>r.id==='phone').length,1);
    await create(mac,'合成文件夹');
    assert.ok(events.some(e=>e.id==='mac'&&e.type==='sync'&&e.sync.pending));
    await tick(1200);
    assert.equal(requests.filter(r=>r.memoCommit).length,1);
    assert.equal((await mac.status()).sync.pending,false);
    assert.notDeepEqual(await mac.folders(),await phone.folders());
    await tick(7800);
    assert.deepEqual(await mac.folders(),await phone.folders());
    assert.ok(events.some(e=>e.id==='phone'&&e.type==='remote'));
    await phone.requestProbe({active:false});
    const count=requests.length;
    await tick(90000);
    assert.equal(requests.length,count);
    await mac.stop();await phone.stop();
});
