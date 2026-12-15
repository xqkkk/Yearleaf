(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ChronicleMemoModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const T = (text, params, context) => (globalThis.ChronicleI18n || require('./i18n.js')).t(text, params, context);
    // A memo is a small multi-value register. Vector clocks establish causality;
    // wall-clock dates are presentation metadata and never decide data survival.
    const VERSION = 1, HISTORY_LIMIT = 30, MAX_BYTES = 24 * 1024 * 1024;
    const SAFE = /^[A-Za-z0-9_-]{1,160}$/;
    const clone = value => JSON.parse(JSON.stringify(value));
    const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
    const object = value => value && typeof value === 'object' && !Array.isArray(value);
    function safeId(value) { return typeof value === 'string' && SAFE.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value); }
    const TOO_LONG = { title: () => T('笔记标题无效或过长'), body: () => T('笔记正文无效或过长'), category: () => T('笔记分类无效或过长'), tag: () => T('笔记标签无效或过长') };
    function text(value, name, limit) {
        if (typeof value !== 'string' || value.length > limit) throw new Error(TOO_LONG[name]());
        return value;
    }
    function time(value) { if (!Number.isSafeInteger(value) || value < 0) throw new Error(T('笔记时间无效')); return value; }
    function clock(value) {
        if (!object(value) || Object.keys(value).length > 200) throw new Error(T('笔记版本时钟无效'));
        const result = {};
        for (const key of Object.keys(value).sort()) {
            if (!safeId(key) || !Number.isSafeInteger(value[key]) || value[key] < 1) throw new Error(T('笔记版本时钟无效'));
            result[key] = value[key];
        }
        return result;
    }
    function fields(value) {
        if (!object(value)) throw new Error(T('笔记内容无效'));
        const tags = value.tags ?? [];
        if (!Array.isArray(tags) || tags.length > 100) throw new Error(T('笔记标签无效'));
        if (!['plain', 'markdown'].includes(value.format ?? 'plain')) throw new Error(T('笔记正文格式无效'));
        return { title: text(value.title ?? '', 'title', 4000), body: text(value.body ?? '', 'body', 2 * 1024 * 1024),
            format: value.format ?? 'plain', category: text(value.category ?? '', 'category', 200),
            tags: Array.from(new Set(tags.map(tag => text(tag, 'tag', 200).trim()).filter(Boolean))), pinned: value.pinned === true };
    }
    function revision(value) {
        if (!object(value) || !safeId(value.id) || !safeId(value.deviceId) || !Number.isSafeInteger(value.order) || value.order < 1) throw new Error(T('笔记版本无效'));
        const result = { id: value.id, deviceId: value.deviceId, order: value.order, clock: clock(value.clock),
            createdAt: time(value.createdAt), updatedAt: time(value.updatedAt), deletedAt: value.deletedAt == null ? null : time(value.deletedAt), ...fields(value) };
        if (!result.clock[result.deviceId]) throw new Error(T('笔记版本缺少设备时钟'));
        return result;
    }
    function dominates(a, b) {
        let greater = false;
        for (const key of new Set([...Object.keys(a.clock), ...Object.keys(b.clock)])) {
            const av = a.clock[key] || 0, bv = b.clock[key] || 0;
            if (av < bv) return false;
            if (av > bv) greater = true;
        }
        return greater;
    }
    const compare = (a, b) => b.order - a.order || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    function heads(revisions) {
        let active = [];
        for (const candidate of revisions) {
            if (active.some(value => dominates(value, candidate))) continue;
            active = active.filter(value => !dominates(candidate, value)); active.push(candidate);
        }
        return active.sort(compare);
    }
    function record(value) {
        if (!object(value) || !Array.isArray(value.revisions) || !Array.isArray(value.protected ?? []) || !value.revisions.length || value.revisions.length > 10000) throw new Error(T('笔记历史无效'));
        const unique = new Map();
        for (const input of value.revisions) {
            const rev = revision(input), previous = unique.get(rev.id);
            if (previous && JSON.stringify(previous) !== JSON.stringify(rev)) throw new Error(T('笔记版本编号冲突，已停止合并以保护原文'));
            unique.set(rev.id, rev);
        }
        const all = [...unique.values()].sort(compare), active = heads(all), protectedIds = new Set(value.protected || []);
        for (const id of protectedIds) if (!safeId(id) || !unique.has(id)) throw new Error(T('笔记冲突历史不完整'));
        // Concurrent versions are kept permanently, even after a user resolves
        // the conflict; ordinary sequential autosaves have a bounded history.
        if (active.length > 1) active.forEach(rev => {
            // Protect the first retained version of each conflicting branch,
            // not every autosave while the conflict banner remains open.
            if (![...protectedIds].some(id => id === rev.id || dominates(rev, unique.get(id)))) protectedIds.add(rev.id);
        });
        const keep = new Set([...all.slice(0, HISTORY_LIMIT).map(rev => rev.id), ...active.map(rev => rev.id), ...protectedIds]);
        return { revisions: all.filter(rev => keep.has(rev.id)), protected: [...protectedIds].sort() };
    }
    function createDocument() { return { version: VERSION, kind: 'chronicle-memos', notes: {}, purged: {}, order: {}, folders: {}, locations: {} }; }
    // 手动排序（灵活排序）：每条备忘录一个位置数，单独存放、按条“后写为准”合并。
    // 调整顺序不产生新版本，也不改修改时间，所以不会和别处的正文修改冲突。旧版程序读取时会忽略这个字段。
    function orderMark(value) {
        if (!object(value) || typeof value.pos !== 'number' || !Number.isFinite(value.pos) || Math.abs(value.pos) > 1e15 || !safeId(value.device)) throw new Error(T('笔记顺序记录无效'));
        return { pos: value.pos, at: time(value.at), device: value.device };
    }
    const laterMark = (a, b) => !a ? b : !b ? a : (a.at !== b.at ? (a.at > b.at ? a : b) : a.device !== b.device ? (a.device > b.device ? a : b) : (a.pos >= b.pos ? a : b));
    // 文件夹和归属各自按编号合并。回到根目录也要留一条位置记录，否则旧设备会把它移回去。
    const folderId = id => id === '' || safeId(id);
    const nameKey = name => name.normalize('NFC').toLowerCase();
    function folderName(value) {
        if (typeof value !== 'string' || !value.trim()) throw new Error(T('请输入文件夹名称'));
        const name = value.trim();
        if (name.length > 200) throw new Error(T('文件夹名称过长，请控制在 200 字以内'));
        return name;
    }
    function readFolderMarks(input, result, key) {
        if (!own(input, key)) return;
        const map = input[key], folders = key === 'folders';
        const allowed = folders ? ['name', 'parentId', 'at', 'device', 'deleted'] : ['folderId', 'at', 'device'];
        const invalid = () => new Error(folders ? T('笔记文件夹记录无效') : T('笔记位置记录无效'));
        if (!object(map) || Object.keys(map).length > 50000) throw invalid();
        for (const id of Object.keys(map).sort()) {
            const value = map[id];
            if (!safeId(id) || !object(value) || !safeId(value.device) || Object.keys(value).some(k => !allowed.includes(k))) throw invalid();
            const at = time(value.at), device = value.device;
            if (folders) {
                if (!folderId(value.parentId) || (own(value, 'deleted') && typeof value.deleted !== 'boolean')) throw invalid();
                result.folders[id] = { name: folderName(value.name), parentId: value.parentId, at, device };
                if (value.deleted) result.folders[id].deleted = true;
            } else {
                if (!folderId(value.folderId)) throw invalid();
                if (own(result.notes, id)) result.locations[id] = { folderId: value.folderId, at, device };
            }
        }
    }
    function laterFolderMark(a, b) {
        if (a.at !== b.at) return a.at > b.at ? a : b;
        if (a.device !== b.device) return a.device > b.device ? a : b;
        if (a.deleted !== b.deleted) return a.deleted ? a : b;
        return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
    }
    // 彻底删除：记下删除时已知的全部版本（合并后的版本时钟）。之后任何副本合并进来，
    // 这些版本都会被丢弃，不会被其他设备同步回来；删除后别处新写的版本仍然保留。
    // 旧版程序读取时会忽略 purged，只是暂时仍显示这条备忘录，升级后自动消失。
    function purgeMark(value) {
        if (!object(value)) throw new Error(T('笔记删除记录无效'));
        return { at: time(value.at), clock: clock(value.clock) };
    }
    const covered = (rev, mark) => Object.keys(rev.clock).every(key => rev.clock[key] <= (mark.clock[key] || 0));
    function joinMarks(a, b) {
        if (!a || !b) return a || b;
        const c = { ...a.clock };
        for (const key of Object.keys(b.clock)) c[key] = Math.max(c[key] || 0, b.clock[key]);
        return { at: Math.max(a.at, b.at), clock: clock(c) };
    }
    function normalizeDocument(input) {
        if (!object(input) || input.version !== VERSION || input.kind !== 'chronicle-memos' || !object(input.notes) || Object.keys(input.notes).length > 50000) throw new Error(T('笔记文件格式无效'));
        const result = createDocument(), purged = input.purged ?? {}, order = input.order ?? {};
        if (!object(purged) || Object.keys(purged).length > 50000) throw new Error(T('笔记删除记录无效'));
        for (const id of Object.keys(purged).sort()) {
            if (!safeId(id)) throw new Error(T('笔记编号无效'));
            result.purged[id] = purgeMark(purged[id]);
        }
        if (!object(order) || Object.keys(order).length > 50000) throw new Error(T('笔记顺序记录无效'));
        for (const id of Object.keys(order).sort()) {
            if (!safeId(id)) throw new Error(T('笔记编号无效'));
            // 彻底删除的备忘录不再保留位置。
            if (!result.purged[id]) result.order[id] = orderMark(order[id]);
        }
        for (const id of Object.keys(input.notes).sort()) {
            if (!safeId(id)) throw new Error(T('笔记编号无效'));
            const note = input.notes[id], mark = result.purged[id];
            if (!mark) { result.notes[id] = record(note); continue; }
            if (!object(note) || !Array.isArray(note.revisions)) throw new Error(T('笔记历史无效'));
            const kept = note.revisions.filter(rev => !covered(revision(rev), mark));
            if (!kept.length) continue;
            const ids = new Set(kept.map(rev => rev.id));
            result.notes[id] = record({ revisions: kept, protected: (note.protected || []).filter(value => ids.has(value)) });
        }
        readFolderMarks(input, result, 'folders');
        readFolderMarks(input, result, 'locations');
        return result;
    }
    function serialize(doc) {
        const value = normalizeDocument(doc);
        for (const key of ['order', 'folders', 'locations']) if (!Object.keys(value[key]).length) delete value[key];
        const json = JSON.stringify(value);
        if (new TextEncoder().encode(json).byteLength > MAX_BYTES) throw new Error(T('笔记数据超过当前同步容量，已保留本机内容；请导出整理后再试'));
        return json;
    }
    function parse(json) {
        if (typeof json !== 'string' || new TextEncoder().encode(json).byteLength > MAX_BYTES) throw new Error(T('笔记文件过大或无效'));
        return normalizeDocument(JSON.parse(json));
    }
    function mergeDocuments(left, right) {
        const a = normalizeDocument(left), b = normalizeDocument(right), result = createDocument();
        for (const id of [...new Set([...Object.keys(a.purged), ...Object.keys(b.purged)])].sort()) result.purged[id] = joinMarks(a.purged[id], b.purged[id]);
        for (const id of [...new Set([...Object.keys(a.order), ...Object.keys(b.order)])].sort()) result.order[id] = laterMark(a.order[id], b.order[id]);
        for (const key of ['folders', 'locations']) {
            result[key] = { ...a[key] };
            for (const [id, mark] of Object.entries(b[key])) result[key][id] = own(a[key], id) ? laterFolderMark(a[key][id], mark) : mark;
        }
        for (const id of [...new Set([...Object.keys(a.notes), ...Object.keys(b.notes)])].sort()) {
            const ar = a.notes[id], br = b.notes[id];
            result.notes[id] = ar && br ? record({ revisions: [...ar.revisions, ...br.revisions], protected: [...new Set([...ar.protected, ...br.protected])] }) : (ar || br);
        }
        // 再过一遍规范化：一侧的彻底删除会去掉另一侧带来的旧版本。
        return normalizeDocument(result);
    }
    function viewVersion(value) { return { ...fields(value), revision: value.id, revisionId: value.id, baseRevision: value.id, deviceId: value.deviceId, createdAt: value.createdAt, updatedAt: value.updatedAt, deletedAt: value.deletedAt }; }
    function get(doc, id, options = {}) {
        if (!safeId(id) || !own(doc.notes, id)) return null;
        const r = doc.notes[id], active = heads(r.revisions);
        // Deletion wins only against *concurrent* edits. Restoration is a new
        // causal revision acknowledging every head, so old devices cannot revive it.
        const current = active.find(rev => rev.deletedAt !== null) || active[0];
        const old = r.revisions.filter(rev => rev.id !== current.id).sort(compare), conflicts = active.filter(rev => rev.id !== current.id);
        return { id, ...viewVersion(current), position: doc.order?.[id] ? doc.order[id].pos : null, heads: active.map(rev => rev.id), historyCount: old.length,
            conflicts: options.includeHistory === false ? conflicts.map(value => ({ revision: value.id, revisionId: value.id, updatedAt: value.updatedAt, deviceId: value.deviceId })) : conflicts.map(viewVersion),
            history: options.includeHistory === false ? [] : old.map(viewVersion) };
    }
    function list(doc, options = {}) {
        return Object.keys(doc.notes).map(id => get(doc, id, { includeHistory: options.includeHistory === true })).filter(item => options.includeDeleted || (options.deleted ? item.deletedAt !== null : item.deletedAt === null))
            .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    }
    // 全局搜索和列表筛选共用同一匹配规则。仅查用户可见的字段，不查图片标识、草稿或历史版本。
    const searchCache=new WeakMap();
    function searchSnippet(note, keyword) {
        const query = keyword.trim().toLowerCase();
        if (!query) return null;
        const images = globalThis.ChronicleMemoImages || (typeof module === 'object' && module.exports ? require('./memo-images') : null);
        let cached=searchCache.get(note);
        if(!cached||cached.raw!==note.body){
            const markdown=globalThis.ChronicleDiaryMarkdown || (typeof module==='object'&&module.exports?require('./diary-markdown'):null);
            const raw=images?images.strip(note.body,T('[图片]')):String(note.body||'');
            cached={raw:note.body,text:markdown?.searchText?.(raw)??raw};
            searchCache.set(note,cached);
        }
        const body=cached.text;
        function excerpt(text, at) {
            const start = Math.max(0, at - 24), end = Math.min(text.length, at + Math.min(query.length, 80) + 58);
            return (start ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
        }
        const at = body.toLowerCase().indexOf(query);
        if (at >= 0) return excerpt(body, at);
        for (const label of [note.category || '', ...(note.tags || []).map(tag => '#' + tag)]) {
            const start = label.toLowerCase().indexOf(query);
            if (start >= 0) return excerpt(label, start);
        }
        return (note.title || '').toLowerCase().includes(query) ? excerpt(body, 0) : null;
    }
    // 存储层按当前快照构建，后续输入复用。只返回摘要，避免通过 IPC 传输所有备忘录正文。
    function createSearch(doc) {
        const notes = list(doc).sort((a, b) => b.updatedAt - a.updatedAt);
        const { folders, locations } = folderSnapshot(doc);
        const tree = new Map(folders.map(folder => [folder.id, folder]));
        function path(id) {
            const parts = [];
            for (let item = tree.get(locations[id]); item; item = tree.get(item.parentId)) parts.push(item.name);
            return parts.reverse().join(' / ');
        }
        return function search({ query, limit = 50 } = {}) {
            if (typeof query !== 'string' || !query.trim() || !(limit > 0)) return [];
            const hits = [];
            for (const note of notes) {
                const snippet = searchSnippet(note, query);
                if (snippet === null) continue;
                hits.push({ id: note.id, title: note.title.trim() || T('无标题'), snippet, context: path(note.id), updatedAt: note.updatedAt });
                if (hits.length >= limit) break;
            }
            return hits;
        };
    }
    function history(doc, id) { return get(doc, id)?.history || []; }
    function uid(prefix) {
        const crypto = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
        if (crypto?.randomUUID) return prefix + crypto.randomUUID().replace(/-/g, '');
        return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    }
    function write(input, patch, options = {}, action = 'save') {
        const doc = normalizeDocument(input);
        writeNote(doc, patch, options, action);
        return normalizeDocument(doc);
    }
    // 调用方准备好文档副本。批量操作与单条保存共用校验、版本时钟和历史，只需规范化一次。
    function writeNote(doc, patch, options, action) {
        const deviceId = options.deviceId;
        if (!safeId(deviceId) || deviceId.length > 100) throw new Error(T('笔记设备编号无效'));
        const id = patch.id || uid('memo_');
        if (!safeId(id)) throw new Error(T('笔记编号无效'));
        const existing = doc.notes[id], current = existing ? get(doc, id) : null, all = existing?.revisions || [];
        if (!current && action !== 'save') throw new Error(T('笔记不存在'));
        const now = time(options.now ?? Date.now()), baseId = patch.baseRevision || options.baseRevision;
        const base = baseId ? all.find(rev => rev.id === baseId) : null;
        // A stale editor whose base aged out becomes an explicit concurrent
        // version, rather than incorrectly acknowledging text it has never seen.
        const parents = action === 'save' && baseId ? (base ? [base] : []) : heads(all);
        const c = {};
        parents.forEach(rev => Object.keys(rev.clock).forEach(key => { c[key] = Math.max(c[key] || 0, rev.clock[key]); }));
        c[deviceId] = Math.max(c[deviceId] || 0, ...all.map(rev => rev.clock[deviceId] || 0)) + 1;
        const content = fields({ ...(current || {}), ...patch });
        if (action === 'save' && current && !current.conflicts.length && JSON.stringify(fields(current)) === JSON.stringify(content)) return;
        // 回收站里的备忘录可以直接编辑，保存后仍留在回收站。只有编辑器打开时还没删、
        // 别处同时把它移入回收站的情况才拒绝，交给界面“另存为新备忘录”，免得改动悄悄进了回收站。
        const editingTrashed = action === 'save' && current && current.deletedAt !== null;
        if (editingTrashed && baseId && (!base || base.deletedAt === null)) throw new Error(T('这篇笔记已在回收站，请先恢复后再编辑'));
        const rev = { id: uid('rev_'), deviceId, order: Math.max(0, ...all.map(rev => rev.order)) + 1, clock: clock(c),
            createdAt: current?.createdAt ?? now, updatedAt: options.keepUpdatedAt && current ? current.updatedAt : now, deletedAt: action === 'trash' ? now : editingTrashed ? current.deletedAt : null, ...content };
        const protectedIds = new Set(existing?.protected || []);
        if (action === 'save' && baseId) {
            const unseen = heads(all).filter(value => value.id !== baseId && (!base || !dominates(base, value)));
            // Multiple editors on one device share a vector-clock actor. Its next
            // counter necessarily dominates earlier local counters, but a stale
            // editor must still preserve the unseen text as a recoverable version.
            if (unseen.length) {
                const previousProtected = [...protectedIds].map(id => all.find(value => value.id === id));
                for (const value of [...unseen, rev]) {
                    if (!previousProtected.some(previous => previous.id === value.id || dominates(value, previous))) protectedIds.add(value.id);
                }
            }
        }
        doc.notes[id] = record({ revisions: [rev, ...all], protected: [...protectedIds] });
        if (!current && patch.folderId != null && patch.folderId !== '') {
            // 保存期间文件夹可能在别处被删除，视图会沿墓碑找到现存上级，正文仍正常保存。
            if (!safeId(patch.folderId)) throw new Error(T('笔记位置记录无效'));
            doc.locations[id] = { folderId: patch.folderId, at: now, device: deviceId };
        }
    }
    function bulkChange(input, change, options = {}) {
        const { action, items } = change || {};
        if (!['pin','unpin','trash'].includes(action) || !Array.isArray(items) || items.length > 50000) throw Error(T('笔记操作无效'));
        const doc = normalizeDocument(input), changed = [], skipped = [], seen = new Set();
        for (const item of items) {
            const id = item?.id;
            if (!safeId(id) || !safeId(item?.revision)) throw Error(T('笔记编号无效'));
            if (seen.has(id)) continue;
            seen.add(id);
            const note = get(doc,id,{includeHistory:false});
            if (!note || note.deletedAt !== null || note.revision !== item.revision || note.conflicts.length) {
                skipped.push(id);
                continue;
            }
            if (action === 'trash') writeNote(doc,{id},options,'trash');
            else {
                const pinned = action === 'pin';
                if (note.pinned === pinned) continue;
                writeNote(doc,{id,pinned,baseRevision:note.revision},{...options,keepUpdatedAt:true},'save');
            }
            changed.push(id);
        }
        return {doc,changed,skipped};
    }
    function save(doc, patch, options) { return write(doc, patch, options); }
    function trash(doc, id, options) { return write(doc, { id }, options, 'trash'); }
    function restore(doc, id, options) { return write(doc, { id }, options, 'restore'); }
    // 只在视图中解开并发移动造成的环、同名或暂时缺失的父节点。合并保留原始标记，
    // 另一端的父节点稍后到达时，仍能恢复原有层级。迭代遍历不受文件夹深度限制。
    function folderSnapshot(doc) {
        const marks = new Map(Object.entries(doc.folders || {})), live = new Map(), resolved = new Map();
        for (const [id, mark] of marks) if (!mark.deleted) live.set(id, { id, name: mark.name, parentId: mark.parentId });
        function target(id) {
            const path = new Set();
            while (id && !live.has(id) && !resolved.has(id)) {
                if (path.has(id)) { id = ''; break; }
                path.add(id);
                id = marks.get(id)?.parentId || '';
            }
            const parent = resolved.get(id) ?? id;
            for (const step of path) resolved.set(step, parent);
            return parent;
        }
        for (const folder of live.values()) folder.parentId = target(folder.parentId);
        const visited = new Set();
        for (const id of live.keys()) {
            if (visited.has(id)) continue;
            const path = new Set();
            let cursor = id;
            while (cursor && !visited.has(cursor)) {
                if (path.has(cursor)) {
                    // 固定断开环内编号最小的一条边，所有设备看到同一棵树。
                    let cut = cursor;
                    for (let next = live.get(cursor).parentId; next !== cursor; next = live.get(next).parentId) if (next < cut) cut = next;
                    live.get(cut).parentId = '';
                    break;
                }
                path.add(cursor);
                cursor = live.get(cursor).parentId;
            }
            for (const step of path) visited.add(step);
        }
        const folders = [...live.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        const used = new Map();
        for (const folder of folders) {
            if (!used.has(folder.parentId)) used.set(folder.parentId, new Map());
            const names = used.get(folder.parentId), key = nameKey(folder.name);
            if (names.has(key)) {
                let suffix = names.get(key);
                while (names.has(nameKey(folder.name + ' (' + suffix + ')'))) suffix++;
                names.set(key, suffix + 1);
                folder.name += ' (' + suffix + ')';
            }
            names.set(nameKey(folder.name), 2);
        }
        folders.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
        const locations = {};
        for (const [id, mark] of Object.entries(doc.locations || {})) {
            const folder = target(mark.folderId);
            if (folder && own(doc.notes, id)) locations[id] = folder;
        }
        return { folders, locations };
    }
    function changeFolder(input, patch, options = {}) {
        const doc = normalizeDocument(input), { deviceId } = options, now = time(options.now ?? Date.now());
        if (!safeId(deviceId) || deviceId.length > 100) throw new Error(T('笔记设备编号无效'));
        const { folders, locations } = folderSnapshot(doc), tree = new Map(folders.map(folder => [folder.id, folder]));
        const type = patch?.type, id = type === 'create' && patch.id == null ? uid('folder_') : patch?.id;
        // 本机时钟落后或连续操作落在同一毫秒时，明确的后续修改仍应胜过已看到的版本。
        function set(map, key, content) {
            const at = own(map, key) ? Math.max(now, map[key].at + 1) : now;
            map[key] = { ...content, at: time(at), device: deviceId };
        }
        function destination(parentId) {
            if (parentId !== '' && !tree.has(parentId)) throw new Error(T('文件夹已不存在'));
            return parentId;
        }
        function unique(name, parentId) {
            if (folders.some(folder => folder.id !== id && folder.parentId === parentId && nameKey(folder.name) === nameKey(name))) {
                throw new Error(T('当前目录中已有同名文件夹'));
            }
        }
        if (type === 'moveNotes') {
            const folderId = destination(patch.folderId);
            if (!Array.isArray(patch.ids) || !patch.ids.length || patch.ids.length > 50000) throw new Error(T('文件夹操作无效'));
            for (const noteId of new Set(patch.ids)) {
                if (!safeId(noteId) || !own(doc.notes, noteId)) throw new Error(T('笔记不存在'));
                if ((doc.locations[noteId]?.folderId ?? '') !== folderId) set(doc.locations, noteId, { folderId });
            }
        } else if (type === 'create') {
            if (!safeId(id)) throw new Error(T('笔记文件夹记录无效'));
            if (own(doc.folders, id)) throw new Error(T('文件夹编号已被使用'));
            const name = folderName(patch.name), parentId = destination(patch.parentId ?? '');
            unique(name, parentId);
            set(doc.folders, id, { name, parentId });
        } else if (['rename', 'move', 'delete'].includes(type)) {
            const folder = tree.get(id);
            if (!folder) throw new Error(T('文件夹已不存在'));
            const mark = doc.folders[id];
            if (type === 'delete') {
                const { parentId } = folder;
                set(doc.folders, id, { name: mark.name, parentId, deleted: true });
                for (const child of folders) if (child.parentId === id) set(doc.folders, child.id, { name: doc.folders[child.id].name, parentId });
                for (const [noteId, owner] of Object.entries(locations)) if (owner === id) set(doc.locations, noteId, { folderId: parentId });
            } else {
                const name = type === 'rename' ? folderName(patch.name) : mark.name;
                const parentId = type === 'move' ? destination(patch.parentId) : folder.parentId;
                for (let cursor = parentId; cursor; cursor = tree.get(cursor).parentId) {
                    if (cursor === id) throw new Error(T('不能将文件夹移到自己或子文件夹中'));
                }
                unique(name, parentId);
                if (name !== mark.name || (type === 'move' && parentId !== mark.parentId)) {
                    set(doc.folders, id, { name, parentId: type === 'move' ? parentId : mark.parentId });
                }
            }
        } else throw new Error(T('文件夹操作无效'));
        return normalizeDocument(doc);
    }
    /** 彻底删除回收站里的备忘录（可一次多条）；只接受已在回收站中的备忘录。 */
    function purge(input, ids, options = {}) {
        const doc = normalizeDocument(input), now = time(options.now ?? Date.now());
        for (const id of [].concat(ids)) {
            const current = safeId(id) && own(doc.notes, id) ? get(doc, id) : null;
            if (!current) throw new Error(T('笔记不存在'));
            if (current.deletedAt === null) throw new Error(T('只能彻底删除回收站里的笔记'));
            const c = {};
            for (const rev of doc.notes[id].revisions) for (const key of Object.keys(rev.clock)) c[key] = Math.max(c[key] || 0, rev.clock[key]);
            doc.purged[id] = joinMarks(doc.purged[id], { at: now, clock: clock(c) });
            delete doc.notes[id]; delete doc.order[id]; delete doc.locations[id];
        }
        return normalizeDocument(doc);
    }
    /** 调整手动顺序：entries 为 [{ id, pos }]，只记位置，不产生新版本、不改修改时间。 */
    function reorder(input, entries, options = {}) {
        const doc = normalizeDocument(input), now = time(options.now ?? Date.now()), deviceId = options.deviceId;
        if (!safeId(deviceId) || deviceId.length > 100) throw new Error(T('笔记设备编号无效'));
        if (!Array.isArray(entries) || entries.length > 50000) throw new Error(T('笔记顺序记录无效'));
        for (const entry of entries) {
            if (!object(entry) || !safeId(entry.id) || !own(doc.notes, entry.id)) throw new Error(T('笔记不存在'));
            doc.order[entry.id] = orderMark({ pos: entry.pos, at: now, device: deviceId });
        }
        return normalizeDocument(doc);
    }
    /**
     * 批量改分类或标签：change = { kind: 'category' | 'tag', from, to }，to 为空表示删除
     * （分类变为未分类，标签从备忘录上去掉）；改成已有的名字就是合并。
     * 回收站里的也一起改，免得恢复后又出现旧名字。
     * 有其他版本（冲突）的这次不改：这台设备写的新版本会盖过它自己以前写的那个版本，冲突提示就没了；
     * 等用户选好版本后再改一次。这些条数记在 skipped 里。
     * 每条都是一次普通保存（留历史版本、会同步），但不改“修改时间”，列表顺序不变。返回 { doc, count, skipped }。
     */
    function relabel(input, change, options = {}) {
        let doc = normalizeDocument(input);
        const kind = change?.kind, from = typeof change?.from === 'string' ? change.from.trim() : '', to = typeof change?.to === 'string' ? change.to.trim() : '';
        if (!['category', 'tag'].includes(kind) || !from) throw new Error(T('分类或标签无效'));
        if (kind === 'tag' && /[,，\n]/.test(to)) throw new Error(T('标签名里不能有逗号'));
        if (to.length > 200) throw new Error(kind === 'tag' ? TOO_LONG.tag() : TOO_LONG.category());
        let count = 0, skipped = 0;
        for (const id of Object.keys(doc.notes).sort()) {
            const current = get(doc, id, { includeHistory: false });
            let patch = null;
            if (kind === 'category' && current.category === from && from !== to) patch = { category: to };
            if (kind === 'tag' && current.tags.includes(from) && from !== to) patch = { tags: [...new Set(current.tags.flatMap(tag => tag === from ? (to ? [to] : []) : [tag]))] };
            if (!patch) continue;
            if (current.conflicts.length) { skipped++; continue; }
            doc = write(doc, { id, ...patch, baseRevision: current.revision }, { ...options, keepUpdatedAt: true });
            count++;
        }
        return { doc, count, skipped };
    }
    function restoreRevision(doc, id, revisionId, options) {
        const value = doc.notes[id]?.revisions.find(rev => rev.id === revisionId);
        if (!value) throw new Error(T('这个历史版本不存在'));
        return write(doc, { id, ...fields(value) }, options, 'restore');
    }
    return { VERSION, HISTORY_LIMIT, MAX_BYTES, safeId, createDocument, normalizeDocument, serialize, parse, mergeDocuments, folderSnapshot, changeFolder,
        list, createSearch, searchSnippet, get, history, save, trash, restore, restoreRevision, purge, reorder, relabel, bulkChange, uid };
});
