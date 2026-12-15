'use strict';
// 只使用内存中的合成树和笔记，不接触应用存储或网络。
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../shared/memo-model');
const change = (doc, patch, now = 10, deviceId = 'mac') => M.changeFolder(doc, patch, { now, deviceId });
const create = (doc, id, parentId = '', name = id) => change(doc, { type: 'create', id, parentId, name });
const save = (doc, id, folderId = '', body = id) => M.save(doc, { id, folderId, title: id, body, tags: ['标签'], category: '分类' }, { now: 5, deviceId: 'mac' });
const moveNotes = (doc, ids, folderId, now, device) => change(doc, { type: 'moveNotes', ids, folderId }, now, device);
const folder = (doc, id) => M.folderSnapshot(doc).folders.find(item => item.id === id);
const tree = () => create(create(create(M.createDocument(), 'A'), 'B', 'A'), 'C', 'B');

test('旧版文档保持逐字兼容，空文件夹独立存储，生成的编号经改名和序列化保持不变', () => {
    const legacy = '{"version":1,"kind":"chronicle-memos","notes":{},"purged":{}}';
    const old = M.parse(legacy);
    assert.deepEqual(M.folderSnapshot(old), { folders: [], locations: {} });
    assert.equal(M.serialize(old), legacy);
    const created = change(old, { type: 'create', name: ' 第一层 ' });
    const [id] = Object.keys(created.folders);
    assert.ok(M.safeId(id));
    assert.equal(folder(created, id).name, '第一层');
    const renamed = change(created, { type: 'rename', id, name: '项目' });
    const doc = M.parse(M.serialize(renamed));
    assert.deepEqual(M.folderSnapshot(doc), { folders: [{ id, name: '项目', parentId: '' }], locations: {} });
    assert.equal(JSON.parse(M.serialize(doc)).locations, undefined);
    assert.equal(M.serialize(M.mergeDocuments(doc, old)), M.serialize(doc));
    assert.equal(M.serialize(old), legacy);
});

test('新建才采纳 folderId，批量移动、移回根及文件夹改名保留正文、标签、历史和手动顺序', () => {
    let doc = save(save(tree(), 'n1', 'C'), 'n2');
    doc = save(doc, 'n1', 'A', '再次保存');
    doc = M.reorder(doc, [{ id: 'n1', pos: 200 }, { id: 'n2', pos: 100 }], { deviceId: 'mac', now: 10 });
    assert.deepEqual(M.folderSnapshot(doc).locations, { n1: 'C' });
    const moved = change(moveNotes(doc, ['n1', 'n2', 'n1'], 'B'), { type: 'rename', id: 'B', name: '资料' });
    assert.deepEqual(M.folderSnapshot(moved).locations, { n1: 'B', n2: 'B' });
    const root = moveNotes(moved, ['n1'], '', 1);
    assert.deepEqual(M.folderSnapshot(root).locations, { n2: 'B' });
    assert.equal(root.locations.n1.folderId, '');
    assert.deepEqual(M.mergeDocuments(root, moved), root, '时钟回拨后仍能移回根');
    assert.deepEqual(root.notes, doc.notes);
    assert.deepEqual(root.order, doc.order);
    assert.deepEqual(M.list(root, { includeHistory: true }), M.list(doc, { includeHistory: true }));
    const movedFolder = change(root, { type: 'move', id: 'B', parentId: '' });
    assert.equal(folder(movedFolder, 'C').parentId, 'B');
    assert.equal(M.folderSnapshot(movedFolder).locations.n2, 'B');
    assert.equal(folder(movedFolder, 'B').parentId, '');
});

test('删除只提升直接子项，回收站恢复沿用归属，彻底删除不会从旧副本复活位置', () => {
    const options = { deviceId: 'mac', now: 20 };
    const doc = M.trash(save(save(save(tree(), 'live', 'B'), 'trash', 'B'), 'deep', 'C'), 'trash', options);
    const removed = change(doc, { type: 'delete', id: 'B' });
    assert.equal(removed.folders.B.deleted, true);
    assert.equal(folder(removed, 'B'), undefined);
    assert.equal(folder(removed, 'C').parentId, 'A');
    assert.deepEqual(M.folderSnapshot(removed).locations, { live: 'A', trash: 'A', deep: 'C' });
    assert.deepEqual(removed.notes, doc.notes);
    assert.deepEqual(M.mergeDocuments(doc, removed), removed);
    assert.equal(M.folderSnapshot(M.restore(removed, 'trash', options)).locations.trash, 'A');
    const purged = M.purge(removed, 'trash', { now: 30 });
    assert.equal(purged.locations.trash, undefined);
    assert.equal(M.mergeDocuments(doc, purged).locations.trash, undefined);
    assert.throws(() => create(removed, 'B'), /编号已被使用/);
    const delayed = save(removed, 'late', 'B');
    assert.equal(M.folderSnapshot(delayed).locations.late, 'A', '其他设备刚删除目标，仍保存新笔记');
    const root = change(delayed, { type: 'delete', id: 'A' });
    assert.deepEqual(M.folderSnapshot(root).locations, { deep: 'C' });
    assert.equal(folder(root, 'C').parentId, '');
    assert.equal(M.get(root, 'late').body, 'late');
});

test('移动与正文并发互不覆盖，同一时刻的设备和内容按确定次序收敛', () => {
    const base = save(tree(), 'n', 'A');
    const mac = moveNotes(base, ['n'], 'B', 30, 'mac');
    const win = moveNotes(base, ['n'], 'C', 30, 'win');
    const phone = save(base, 'n', 'B', '仅正文更新');
    const results = [[mac, win, phone], [phone, mac, win], [win, phone, mac]].map(order => order.reduce(M.mergeDocuments));
    for (const doc of results) {
        assert.equal(M.serialize(doc), M.serialize(results[0]));
        assert.equal(M.folderSnapshot(doc).locations.n, 'C');
        assert.equal(M.get(doc, 'n').body, '仅正文更新');
        assert.equal(M.get(doc, 'n').conflicts.length, 0);
    }
    const x = change(base, { type: 'rename', id: 'C', name: 'X' }, 80);
    const y = change(base, { type: 'rename', id: 'C', name: 'Y' }, 80);
    assert.deepEqual(M.mergeDocuments(x, y), M.mergeDocuments(y, x));
    assert.equal(folder(M.mergeDocuments(x, y), 'C').name, 'Y');
    const deleted = change(base, { type: 'delete', id: 'B' }, 40);
    const moved = moveNotes(base, ['n'], 'B', 50, 'phone');
    assert.equal(M.folderSnapshot(M.mergeDocuments(moved, deleted)).locations.n, 'A');
});

test('并发跨层移动形成环时视图永远可达，合并顺序与重复合并不影响结果', () => {
    let base = M.createDocument();
    for (const id of ['A','B','C']) base = save(create(base, id), 'note' + id, id);
    const devices = ['A','B','C'].map((id, i) => change(base, { type: 'move', id, parentId: ['B','C','A'][i] }, 30, id));
    const expected = devices.reduce(M.mergeDocuments);
    for (const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) {
        const doc = order.map(i => devices[i]).reduce(M.mergeDocuments);
        const raw = M.serialize(doc), view = M.folderSnapshot(doc);
        assert.equal(raw, M.serialize(expected));
        assert.equal(raw, M.serialize(M.mergeDocuments(doc, devices[order[1]])));
        assert.equal(doc.folders.A.parentId, 'B', '仅修复视图，不回写原始父节点');
        assert.deepEqual(view.folders.map(f => [f.id, f.parentId]), [['A',''],['B','C'],['C','A']]);
        assert.deepEqual(view.locations, { noteA:'A', noteB:'B', noteC:'C' });
    }
    const fixed = change(expected, { type: 'move', id: 'A', parentId: '' }, 1);
    assert.equal(M.mergeDocuments(fixed, expected).folders.A.parentId, '');
});

test('同层并发重名保留两份，缺失父节点暂放根，后续同步可恢复', () => {
    const first = create(M.createDocument(), 'first', '', '资料');
    const second = create(M.createDocument(), 'second', '', '资料');
    const merged = M.mergeDocuments(second, first);
    assert.deepEqual(M.folderSnapshot(merged), M.folderSnapshot(M.mergeDocuments(first, second)));
    assert.equal(new Set(M.folderSnapshot(merged).folders.map(f => f.name)).size, 2);
    assert.equal(merged.folders.second.name, '资料');
    const partial = save(tree(), 'note', 'B');
    delete partial.folders.B;
    assert.equal(folder(partial, 'C').parentId, '');
    assert.deepEqual(M.folderSnapshot(partial).locations, {});
    const recovered = M.mergeDocuments(M.parse(M.serialize(partial)), tree());
    assert.equal(folder(recovered, 'C').parentId, 'B');
    assert.equal(M.folderSnapshot(recovered).locations.note, 'B');
});

test('本机重名、空名、缺失目标、循环和批量中途错误均不修改原文档', () => {
    const doc = save(create(tree(), 'D', 'A', 'd'), 'n', 'C');
    const original = M.serialize(doc);
    assert.throws(() => create(doc, 'new', 'A', ' D '), /同名/);
    assert.throws(() => create(doc, 'new', '', '   '), /名称/);
    assert.throws(() => create(doc, 'new', '', '文'.repeat(201)), /过长/);
    assert.throws(() => create(doc, 'new', 'missing'), /不存在/);
    assert.throws(() => create(doc, '__proto__'), /无效/);
    assert.throws(() => change(doc, { type: 'rename', id: 'B', name: 'd' }), /同名/);
    assert.throws(() => change(doc, { type: 'move', id: 'A', parentId: 'C' }), /子文件夹/);
    assert.throws(() => change(doc, { type: 'move', id: 'A', parentId: 'A' }), /自己/);
    assert.throws(() => moveNotes(doc, ['n', 'not-here'], 'B'), /笔记不存在/);
    assert.throws(() => moveNotes(doc, ['n'], 'gone'), /文件夹已不存在/);
    assert.equal(M.serialize(doc), original);
    assert.equal(M.folderSnapshot(moveNotes(doc, ['n'], 'B')).locations.n, 'B');
});

test('无法识别的文件夹或位置记录阻止合并，修正数据后可重试', () => {
    const doc = save(tree(), 'n', 'C'), original = M.serialize(doc);
    for (const mutate of [
        d => { d.folders = []; }, d => { d.locations = null; },
        d => { d.folders.B.device = '__proto__'; }, d => { d.locations.n.folderId = 'constructor'; },
        d => { d.folders.B.deleted = 'false'; }, d => { d.locations.n.at = -1; },
        d => { d.folders.B.future = true; }, d => { d.locations.n.future = true; }
    ]) {
        const bad = JSON.parse(original);
        mutate(bad);
        assert.throws(() => M.mergeDocuments(doc, bad), /无效/);
        assert.equal(M.serialize(doc), original);
    }
    assert.equal(M.serialize(M.mergeDocuments(doc, M.parse(original))), original);
});
