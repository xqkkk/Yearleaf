(function (root, factory) {
    const api = factory(typeof module === 'object' && module.exports ? require('./webdav-client') : root.CalendarWebDAV,
        typeof module === 'object' && module.exports ? require('./memo-model') : root.ChronicleMemoModel,
        typeof module === 'object' && module.exports ? require('./sync-blob-cache') : root.ChronicleSyncBlobs);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ChronicleMemoSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (WebDAV, Model, Blobs) {
    'use strict';
    const T = (text, params, context) => (globalThis.ChronicleI18n || require('./i18n.js')).t(text, params, context);
    const INTERVAL_MS = 180000, EDIT_DELAY_MS = 5000;
    const PROBE_GAP_MS = 60000, BATCH_MS = 60000;
    const ENTRY_GAP_MS = 10000, FOLDER_DELAY_MS = 1200;
    async function digest(text) {
        if (typeof module === 'object' && module.exports) return require('node:crypto').createHash('sha256').update(text).digest('hex');
        const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
    }
    function replica(text, deviceId) {
        if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > Model.MAX_BYTES + 1024) throw new Error(T('云端笔记文件过大或无效'));
        const value = JSON.parse(text);
        if (value?.version !== 1 || value.kind !== 'chronicle-memo-replica' || value.deviceId !== deviceId) throw new Error(T('云端笔记设备标识不匹配'));
        return Model.normalizeDocument(value.document);
    }
    function create(options) {
        const store = options.store;
        if (!store || !Model.safeId(store.deviceId) || store.deviceId.length > 100 || typeof options.getConfig !== 'function' || typeof options.transport !== 'function') throw new Error(T('笔记同步配置不完整'));
        let running = null, timer = null, stopped = true, generation = 0, failures = 0, dirty = false, dirtySince = 0;
        const monotonic = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
        let status = { status: 'idle', lastSyncedAt: null }, destination = '', folderReady = false;
        let ownIndex = null, buckets = new Set(), interruptedRead = null;
        let active = false, emptyChecks = 0, followAt = 0, folderChanged = false;
        let activeInterval = 30000, idleInterval = INTERVAL_MS, retryWrite = false, deferredRead = '';
        let lastProbe = -Infinity, lastUpload = -Infinity, uploadGap = 0, editDelay = EDIT_DELAY_MS;
        function forgetDestination(){
            folderReady=false; ownIndex=null; buckets=new Set(); interruptedRead=null;
            lastUpload=-Infinity; uploadGap=0;
        }
        // 第一次停笔尽快发出。短时间内反复修改同一份文档时合并提交，连续写作也最多等一分钟。
        function editWait(){
            const now=monotonic();
            if(folderChanged) return Math.max(0, Math.min(FOLDER_DELAY_MS,dirtySince+5000-now),lastUpload+5000-now);
            // 刚提交过又继续写，按这段输入的第一笔决定去抖时间，避免在第 60 秒突然拆成两批。
            const debounce=dirtySince-lastUpload<BATCH_MS?Math.max(15000,editDelay):editDelay;
            const trailing=Math.min(options.editDelayMs??debounce, BATCH_MS-(now-dirtySince));
            return Math.max(0,trailing,lastUpload+uploadGap-now);
        }
        function nextPoll() {
            if (options.intervalMs > 0) return options.intervalMs;
            if (!active || status.status==='disabled') return idleInterval;
            if (followAt) return Math.max(0,followAt-monotonic());
            // 打开后短暂跟进；长期停留且没有新内容时，逐步减少空目录查询。
            return Math.min(idleInterval, activeInterval * (emptyChecks >= 5 ? 3 : emptyChecks >= 3 ? 2 : 1));
        }
        function retryWait() {
            const base = status.httpStatus >= 400 && status.httpStatus < 500 ? INTERVAL_MS : 15000;
            return Math.min(3600000,base * 2 ** Math.min(8,failures-1));
        }
        const operations = new Set();
        const notify = value => { status = { lastSyncedAt: status.lastSyncedAt, ...value, at: Date.now() }; options.onStatus?.({ ...status }); };
        function check(context) { if (context.generation !== generation) { const error = new Error(T('笔记同步已暂停')); error.canceled = true; throw error; } }
        async function checked(context, fn, isLocal = false) {
            check(context); const promise = Promise.resolve().then(() => { check(context); return fn(); });
            if (isLocal) operations.add(promise);
            try { const result = await promise; check(context); return result; } finally { operations.delete(promise); }
        }
        const local = (context, method, ...args) => checked(context, () => store[method](...args), true);
        async function prepare(context) {
            const raw = await checked(context, () => options.getConfig());
            if (!raw?.enabled || !raw.username || !raw.password) { notify({ status: 'disabled', message: T('笔记已保存在本机；在菜单中启用坚果云后会自动同步') }); return false; }
            const url = new URL(raw.baseUrl || WebDAV.DEFAULT_BASE_URL), folder = String(raw.folder || 'CalendarSync').replace(/^\/+|\/+$/g, '');
            if (!['https:', ...(options.allowHttpForTests ? ['http:'] : [])].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error(T('笔记同步需要有效的 HTTPS 地址'));
            if (folder.split('/').some(part => !part || part === '.' || part === '..') || /[\\\x00-\x1f?#]/.test(folder)) throw new Error(T('同步目录无效'));
            const config = { ...raw, baseUrl: url.href.replace(/\/+$/, ''), folder };
            const key = await checked(context, () => digest(config.baseUrl + '\0' + folder + '\0' + config.username));
            const saved = await local(context, 'getSyncState');
            context.newState = saved?.destination !== key || !saved?.files;
            context.state = saved?.destination === key ? JSON.parse(JSON.stringify(saved)) : { destination: key, files: {} };
            context.state.files ||= {};
            if (destination !== key) { destination = key; forgetDestination(); }
            editDelay = Number.isFinite(raw.pushDebounceMs) && raw.pushDebounceMs > 0 ?
                Math.min(BATCH_MS,Math.max(3000,raw.pushDebounceMs)) : EDIT_DELAY_MS;
            activeInterval = Math.max(15000, Number(raw.activeInterval) || 30000);
            idleInterval = Math.max(activeInterval, Number(raw.idleInterval) || INTERVAL_MS);
            const transport = request => checked(context, async () => {
                if (request.method==='PROPFIND') {
                    if (context.commit) request = {...request,memoCommit:true};
                    else if (context.entry) request = {...request,memoEntry:true};
                }
                const condition = context.conditions.get(request.url);
                if (request.method === 'PUT' && condition) request = { ...request, headers: { ...request.headers, ...condition } };
                const response = await options.transport(request);
                if (response.status === 412) { const error = new Error(T('云端笔记已变化，正在重新合并')); error.conflict = true; throw error; }
                if ([301, 302, 303, 307, 308].includes(response.status)) throw new Error(T('同步服务器要求跳转，请在菜单填写最终地址'));
                if (typeof response.body === 'string' && response.body.length > Model.MAX_BYTES + 1024) throw new Error(T('云端笔记响应过大'));
                if (request.method === 'GET' || request.method === 'PUT') {
                    const etag = Object.entries(response.headers || {}).find(([key]) => key.toLowerCase() === 'etag')?.[1];
                    if ([200, 201, 204].includes(response.status) && typeof etag === 'string') context.etags.set(request.url, etag);
                    else context.etags.delete(request.url);
                }
                return response;
            });
            const wrap = value => Object.fromEntries(Object.entries(value).map(([key, fn]) => [key, typeof fn === 'function' ? (...args) => checked(context, () => fn(...args)) : fn]));
            context.parent = wrap(WebDAV.create({ ...config, transport }));
            context.client = wrap(WebDAV.create({ ...config, folder: folder + '/memos-v1', transport }));
            const partClient = name => { if(!/^[a-f0-9]{64}\.json$/.test(name))throw new Error(T('笔记分块路径无效'));return wrap(WebDAV.create({...config,folder:folder+'/memos-v1/parts/'+name.slice(0,2),transport})); };
            context.parts = {
                get:(name,etag)=>partClient(name).get(name,etag),
                async put(name,body,opts){
                    const bucket=name.slice(0,2), client=partClient(name);
                    const ensure=async()=>{
                        await context.client.ensureSubFolder('parts/'+bucket);
                        check(context); buckets.add(bucket);
                    };
                    if(!buckets.has(bucket))await ensure();
                    try{return await client.put(name,body,opts);}
                    catch(error){
                        check(context);
                        if(![404,409].includes(error.httpStatus))throw error;
                        // 目录可能已在别处移走。只修复目录一次，原来的条件写入和分块回读校验仍然执行。
                        buckets.delete(bucket); folderReady=false;
                        await context.client.ensureSubFolder('parts');
                        await ensure();
                        return client.put(name,body,opts);
                    }
                }
            };
            context.knownParts=new Set();
            context.blobs = {readSyncBlob:key=>store.readSyncBlob?local(context,'readSyncBlob',key):null,writeSyncBlob:(key,text)=>store.writeSyncBlob?local(context,'writeSyncBlob',key,text):null};
            return true;
        }
        async function persistState(context) { return local(context, 'setSyncState', JSON.parse(JSON.stringify(context.state))); }
        async function conditionalPut(context, name, text, previous) {
            const url = context.client.folderUrl + encodeURIComponent(name), rawEtag = context.etags.get(url);
            if (previous.status === 200 && !rawEtag) throw new Error(T('云端缺少版本标记；笔记已保留本机，未覆盖云端'));
            context.conditions.set(url, previous.status === 404 ? { 'If-None-Match': '*' } : { 'If-Match': rawEtag });
            try { return await context.client.put(name, text); } finally { context.conditions.delete(url); }
        }
        function index(text, id) {
            const value = JSON.parse(text);
            if (value.version !== 2 || value.kind !== 'chronicle-memo-index' || value.deviceId !== id || !value.notes || Array.isArray(value.notes) || Object.keys(value.notes).length > 50000) throw new Error(T('云端笔记索引无效，请使用最新版岁时'));
            for (const [key, hash] of Object.entries(value.notes)) if (!Model.safeId(key) || !Blobs.validHash(hash)) throw new Error(T('云端笔记分块标识无效'));
            // purged：该设备上彻底删除的备忘录及删除时的版本时钟（旧版本程序会忽略这个字段）。
            if (value.purged !== undefined && (!value.purged || typeof value.purged !== 'object' || Array.isArray(value.purged))) throw new Error(T('云端笔记删除记录无效'));
            // order：手动排序的位置（旧版本程序会忽略这个字段）。
            if (value.order !== undefined && (!value.order || typeof value.order !== 'object' || Array.isArray(value.order))) throw new Error(T('云端笔记顺序记录无效'));
            for (const field of ['folders', 'locations']) {
                if (value[field] !== undefined && (!value[field] || typeof value[field] !== 'object' || Array.isArray(value[field]))) throw new Error(T('云端笔记索引无效，请使用最新版岁时'));
            }
            return value;
        }
        async function notePieces(id, note) {
            const pieces = new Map(), refs = [];
            for (const revision of note.revisions) {
                const body = JSON.stringify({ version: 1, kind: 'chronicle-memo-revision', id, revision }), hash = await digest(body);
                refs.push(hash); pieces.set(hash, body);
            }
            const body = JSON.stringify({ version: 2, kind: 'chronicle-memo-note', id, revisions: refs, protected: note.protected });
            return { body, hash: await digest(body), pieces };
        }
        function noteIndex(body, id) {
            const note = JSON.parse(body);
            if (note.version !== 2 || note.kind !== 'chronicle-memo-note' || note.id !== id || !Array.isArray(note.revisions) || !note.revisions.length || note.revisions.length > 10000 || note.revisions.some(hash=>!Blobs.validHash(hash)) || new Set(note.revisions).size !== note.revisions.length || !Array.isArray(note.protected) || note.protected.some(key=>!Model.safeId(key))) throw new Error(T('笔记历史分块索引无效'));
            return note;
        }
        async function readReplica(context, text, id) {
            if (JSON.parse(text).version === 1) return replica(text, id);
            const value = index(text, id), doc = Model.createDocument(), current = await local(context, 'read');
            doc.purged = value.purged || {};
            doc.order = value.order || {};
            doc.folders = value.folders || {};
            doc.locations = value.locations || {};
            // 分块总数可能超过磁盘缓存容量。限流中断时只暂存本次已验过哈希的片段，
            // 同一目标和设备上，仍被新索引引用的不可变分块才能复用。整份文档通过校验后才合并。
            const staged = interruptedRead?.device === id ? interruptedRead : {device:id,parts:new Map(),size:0};
            context.reading = staged;
            async function readPart(hash) {
                if (staged.parts.has(hash)) return staged.parts.get(hash);
                const body = await Blobs.read(context.parts,hash,context.blobs);
                if (staged.size + body.length <= 2 * Model.MAX_BYTES && staged.parts.size < 100000) {
                    staged.parts.set(hash,body); staged.size += body.length;
                }
                return body;
            }
            let bytes = 0;
            for (const [key, hash] of Object.entries(value.notes)) {
                const own = current.notes[key] ? await notePieces(key, current.notes[key]) : null;
                const body = own?.hash === hash ? own.body : await readPart(hash);
                const note = noteIndex(body, key), revisions = [];
                for (const ref of note.revisions) {
                    const raw = own?.pieces.get(ref) || await readPart(ref), part = JSON.parse(raw);
                    bytes += new TextEncoder().encode(raw).byteLength;
                    if (bytes > Model.MAX_BYTES) throw new Error(T('云端笔记超出容量，本机内容已保留'));
                    if (part.version !== 1 || part.kind !== 'chronicle-memo-revision' || part.id !== key || !part.revision) throw new Error(T('笔记版本分块编号不匹配'));
                    revisions.push(part.revision); context.knownParts.add(ref);
                }
                context.knownParts.add(hash); doc.notes[key] = { revisions, protected: note.protected };
            }
            const result = Model.normalizeDocument(doc);
            context.reading = null;
            if (staged === interruptedRead) interruptedRead = null;
            return result;
        }
        function indexCache(context, name, etag) {
            return { etag, rawEtag: context.etags.get(context.client.folderUrl + encodeURIComponent(name)) || '', foldersRead: true };
        }
        async function cycle(context) {
            if (!await prepare(context)) return status;
            notify({ status: context.poll && !context.commit && status.status==='ok' && status.lastSyncedAt ? 'checking' : 'syncing', pending: context.commit });
            const listing = await context.client.list();
            if (listing.missing) { forgetDestination(); delete context.state.pendingParts; }
            const entries = listing.filter(entry => /^device-[A-Za-z0-9_-]{1,100}\.json$/.test(entry.name));
            if (entries.length > 200) throw new Error(T('云端笔记设备文件过多，已停止同步以保护性能'));
            const name = 'device-' + store.deviceId + '.json';
            const listed = entries.find(entry=>entry.name===name);
            // 仅本进程已校验过的本机索引可以复用。弱、缺失或变化的版本标记都要重新读取。
            if (!listed?.etagRaw || /^W\//i.test(listed.etagRaw) || listed.etagRaw!==ownIndex?.etagRaw) ownIndex=null;
            let baseline=ownIndex;
            let downloaded = 0, uploaded = 0;
            for (const entry of entries) {
                if (entry.size > Model.MAX_BYTES + 1024) throw new Error(T('云端笔记文件过大'));
                // 旧端记下 ETag 时尚未读入文件夹。每个旧索引完整读取一次，之后仍按 ETag 跳过。
                const cached = context.state.files[entry.name];
                const known = cached?.foldersRead ? cached : null;
                if (entry.etag && known?.etag === entry.etag) continue;
                if (status.status==='checking') notify({status:'syncing'});
                const response = await context.client.get(entry.name, known?.rawEtag);
                if (response.status === 304 || response.status === 404) continue;
                const doc = await readReplica(context, response.content, entry.name.slice(7, -5));
                await local(context, 'merge', doc);
                context.state.files[entry.name] = indexCache(context, entry.name, response.etag || entry.etag || '');
                // 旧版或同设备副本可能已重写自己的索引，上传基线应以实际读到的内容为准。
                if (entry.name === name) {
                    context.state.uploadedHash = await digest(Model.serialize(doc));
                    baseline = response;
                }
                downloaded++;
            }
            if (context.newState || downloaded) await persistState(context);
            let document = Model.normalizeDocument(await local(context, 'read')), hash = await digest(Model.serialize(document));
            const listedOwn = entries.some(entry => entry.name === name);
            // 只剩删除记录或空文件夹时同样要上传。
            const hasContent = ['notes', 'purged', 'folders', 'locations'].some(field => Object.keys(document[field] || {}).length);
            if (hasContent && (hash !== context.state.uploadedHash || !listedOwn)) {
                context.publishing = true;
                if (status.status==='checking') notify({status:'syncing',pending:true});
                if (!folderReady) {
                    await context.parent.ensureFolder(); await context.parent.ensureSubFolder('memos-v1');
                    await context.client.ensureSubFolder('parts');
                    check(context); folderReady = true;
                }
                for (let attempt = 0; attempt < 4; attempt++) {
                    const previous = attempt===0 && baseline ? baseline : await context.client.get(name);
                    if(previous===baseline && previous.etagRaw)
                        context.etags.set(context.client.folderUrl+encodeURIComponent(name),previous.etagRaw);
                    if(previous.status===200&&!context.etags.get(context.client.folderUrl+encodeURIComponent(name)))throw new Error(T('云端未提供 ETag，笔记已保留本机'));
                    if (previous.status === 200) await local(context, 'merge', await readReplica(context, previous.content, store.deviceId));
                    const prior = previous.status === 200 && JSON.parse(previous.content).version === 2 ? index(previous.content, store.deviceId) : null;
                    document = Model.normalizeDocument(await local(context, 'read'));
                    hash = await digest(Model.serialize(document));
                    // 同一云端目录下，24 小时内已回读校验的不可变分块按哈希续传。
                    // 新编辑只重传变化的分块。普通的本地缓存不能证明云端存在。
                    const resume=context.state.pendingParts;
                    const age=Date.now()-resume?.at;
                    const completed = new Set(age>=0 && age<86400000 && Array.isArray(resume.parts) ?
                        resume.parts.filter(Blobs.validHash) : []);
                    context.publication = {at:completed.size ? resume.at : Date.now(),completed};
                    const publish = async (ref,body) => {
                        if (context.knownParts.has(ref) || completed.has(ref)) return;
                        const verified = await Blobs.publish(context.parts,body,context.blobs);
                        completed.add(verified);
                        context.knownParts.add(verified);
                    };
                    const next = { version: 2, kind: 'chronicle-memo-index', deviceId: store.deviceId, notes: {} };
                    // 没有删除记录时不写这个字段，旧设备上传的索引保持逐字节一致，不会因升级而重传。
                    for (const field of ['purged', 'order', 'folders', 'locations']) {
                        if (Object.keys(document[field] || {}).length) next[field] = document[field];
                    }
                    for (const [id, note] of Object.entries(document.notes)) {
                        const piece = await notePieces(id, note);
                        if (prior?.notes[id] !== piece.hash && !context.knownParts.has(piece.hash)) {
                            for (const [ref, body] of piece.pieces) await publish(ref,body);
                            await publish(piece.hash,piece.body);
                        }
                        next.notes[id] = piece.hash;
                    }
                    const wire = JSON.stringify(next);
                    try {
                        const result = previous.content === wire ? previous : await conditionalPut(context, name, wire, previous);
                        // Publish the index only after all referenced pieces have
                        // passed GET + SHA-256 verification. Lost replies are retried
                        // idempotently; a copied device ID is merged again on 412.
                        const verified = previous.content === wire ? previous : await context.client.get(name);
                        if (verified.content !== wire) { const error = new Error(T('笔记索引已变化，正在重新合并')); error.conflict = true; throw error; }
                        context.state.files[name] = indexCache(context, name, verified.etag || result.etag || '');
                        context.state.uploadedHash = hash; uploaded = previous.content === wire ? 0 : 1;
                        delete context.state.pendingParts;
                        await persistState(context);
                        ownIndex=verified.etagRaw?verified:null;
                        break;
                    } catch (error) { ownIndex=null; if (!error.conflict || attempt === 3) throw error; }
                }
            }
            if(uploaded){
                const now=monotonic();
                uploadGap=now-lastUpload<2*BATCH_MS?Math.min(BATCH_MS,uploadGap*2):15000;
                lastUpload=now;
            }
            interruptedRead = null;
            emptyChecks = uploaded || downloaded ? 0 : emptyChecks+1;
            failures = 0; notify({ status: 'ok', uploaded, downloaded, pending: dirty, lastSyncedAt: Date.now() }); return status;
        }
        function blocked(entry=false) {
            // 目录轮询已用完自己的名额时，真正的本地写入仍可申请剩余传输额度。
            // 请求闸门在两端继续执行总额和服务器要求的冷却。
            if (deferredRead && (dirty || retryWrite || (entry && deferredRead==='poll'))) return false;
            return status.retryAt > Date.now();
        }
        async function syncNow(trigger='manual') {
            if (running) return running;
            const entry=trigger==='enter' || trigger==='manual' || (active && followAt>0);
            if (blocked(entry)) return status;
            const context = {generation, conditions:new Map(), etags:new Map(), commit:dirty || retryWrite, entry, poll:trigger==='poll'};
            clearTimeout(timer);
            lastProbe=monotonic();
            if (trigger!=='enter') followAt=0;
            dirty=false; dirtySince=0; folderChanged=false; retryWrite=false; deferredRead='';
            const task = cycle(context).catch(async error => {
                if (error.canceled || context.generation !== generation) return {status:'canceled'};
                retryWrite = context.commit || Boolean(context.publishing);
                if (error.reason==='request-budget' && !retryWrite) deferredRead=entry?'entry':'poll';
                if (!error.deferred) failures++;
                if (error.deferred && context.reading) interruptedRead = context.reading;
                if (error.deferred && context.publication?.completed.size) {
                    const {at,completed} = context.publication;
                    context.state.pendingParts = {at,parts:[...completed]};
                    // 续传进度可重建。保存失败时仍按原来的冷却时间重试，不确认索引。
                    try { await persistState(context); } catch (_) {}
                    if (context.generation !== generation) return {status:'canceled'};
                }
                notify({status:error.deferred?'deferred':'error',message:error.message,pending:true,
                    retryAt:error.retryAt||0,reason:error.reason||'',httpStatus:error.httpStatus||0});
                return status;
            }).finally(() => {
                if (running !== task) return;
                running = null;
                if (context.generation !== generation || stopped) return;
                const delay = failures ? retryWait() : dirty ? editWait() : nextPoll();
                schedule(delay);
            });
            running = task;
            return task;
        }
        function schedule(delay) {
            clearTimeout(timer);
            if (stopped) return;
            if (blocked(active && followAt>0)) delay = status.retryAt-Date.now();
            timer = setTimeout(() => syncNow('poll'),Math.max(0,delay));
            timer.unref?.();
        }
        const getStatus = () => ({...status,pending:dirty || status.pending===true});
        return {
            start() { if (!stopped) return; stopped = false; schedule(options.initialDelayMs ?? 10000); },
            stop() {
                stopped=true; generation++; clearTimeout(timer); running=null; forgetDestination(); destination='';
                followAt=0; emptyChecks=0; lastProbe=-Infinity; failures=0; retryWrite=false; deferredRead='';
                return Promise.race([Promise.allSettled([...operations]), new Promise(resolve => { const t = setTimeout(resolve, 250); t.unref?.(); })]);
            },
            markDirty(change) {
                if (!dirty) dirtySince = monotonic();
                dirty = true;
                if (change?.structural) folderChanged=true;
                if (!status.pending) notify({...status,pending:true,at:Date.now()});
                if (!running) schedule(failures ? Math.max(0,lastProbe+retryWait()-monotonic()) : editWait());
            },
            requestProbe(options={}) {
                const now = monotonic();
                if (options?.active===false) {
                    // 离开页面仅撤销短轮询，不推迟已经排队的本地写入或失败重试。
                    if (active) {
                        active=false; followAt=0;
                        if (!running && !stopped && !dirty && !retryWrite && !failures)
                            schedule(Math.max(0,lastProbe+idleInterval-now));
                    }
                    return Promise.resolve(getStatus());
                }
                if (options?.active===true) {
                    const entering = !active;
                    active=true;
                    if (entering || now-lastProbe>=ENTRY_GAP_MS) {
                        emptyChecks=0;
                        // 刚好在对端提交前打开时，补查一次，不能等到下一轮长周期。
                        followAt=now+ENTRY_GAP_MS;
                    }
                    if (running) return running;
                    if (stopped || dirty || blocked(true)) return Promise.resolve(getStatus());
                    if (now-lastProbe<ENTRY_GAP_MS) {
                        if (entering && !failures) schedule(lastProbe+ENTRY_GAP_MS-now);
                        return Promise.resolve(getStatus());
                    }
                    return syncNow('enter');
                }
                if (running) return running;
                if (stopped || dirty || now-lastProbe<PROBE_GAP_MS || blocked()) return Promise.resolve(getStatus());
                return syncNow('resume');
            },
            syncNow, getStatus
        };
    }
    return { create, INTERVAL_MS, EDIT_DELAY_MS };
});
