'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const Model=require('../shared/memo-model'),Store=require('../shared/memo-store'),Desktop=require('../shared/desktop-memo-store'),Service=require('../shared/memo-service'),Runtime=require('../shared/desktop-memo-runtime'),Mobile=require('../mobile/www/js/memo-adapter');
const Sync={create:()=>({start(){},async stop(){},markDirty(){},getStatus:()=>({status:'disabled'}),async syncNow(){return{status:'disabled'};}})};
const hash=async text=>crypto.createHash('sha256').update(text).digest('hex');
const service=store=>Service.create({store,Model,Sync,getConfig:async()=>({enabled:false}),transport:async()=>{throw new Error('Network forbidden in storage test');},autoStart:false});
async function temporary(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'chronicle-memo-store-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;}
async function create(t){const dir=await temporary(t),store=Desktop.create({dataDir:dir,deviceId:'test-desktop'});await store.init();return{dir,store,api:service(store)};}
test('saved text, metadata and revision history survive full runtime restart',async t=>{
    const{dir,api}=await create(t);let note=await api.save({id:'memo_one',title:'测试 📖',body:'# 标题\n正文\n\t🤦‍♂️',format:'markdown',category:'随记',tags:['阅读'],pinned:true});
    const first=note.revision;note=await api.save({...note,body:note.body+'\n第二次'});await api.stop();
    const reopened=service(Desktop.create({dataDir:dir})),loaded=await reopened.get(note.id);assert.equal(loaded.body,note.body);assert.equal(loaded.format,'markdown');assert.equal(loaded.category,'随记');assert.deepEqual(loaded.tags,['阅读']);assert.equal(loaded.pinned,true);assert(loaded.history.some(item=>item.revision===first));assert.equal((await reopened.status()).deviceId,'test-desktop');
});
test('editing one memo leaves unrelated note and calendar files byte-identical',async t=>{
    const{dir,api}=await create(t);await fs.writeFile(path.join(dir,'calendar_storage.json'),'user diary sentinel');let a=await api.save({id:'one',title:'A',body:'first'});await api.save({id:'two',title:'B',body:'second'});
    const before=await fs.readFile(path.join(dir,'memos-v1/note-two.0.json'),'utf8');a=await api.save({...a,body:'changed'});assert.equal(await fs.readFile(path.join(dir,'memos-v1/note-two.0.json'),'utf8'),before);assert.equal(await fs.readFile(path.join(dir,'calendar_storage.json'),'utf8'),'user diary sentinel');assert.equal(a.body,'changed');
});
test('partial latest write recovers the last acknowledged note after process restart',async t=>{
    const dir=await temporary(t),files=Desktop.createFileStorage(dir);let fail=false;
    const faulty={...files,async write(name,text){if(fail&&name.startsWith('note-')){await files.write(name,text.slice(0,30));throw new Error('simulated power interruption');}return files.write(name,text);}};
    const api=service(Desktop.create({dataDir:dir,files:faulty,deviceId:'desktop'}));const before=await api.save({id:'one',title:'A',body:'acknowledged'});fail=true;await assert.rejects(()=>api.save({...before,body:'not acknowledged'}));
    const restarted=service(Desktop.create({dataDir:dir}));assert.equal((await restarted.get('one')).body,'acknowledged');assert.equal((await restarted.status()).recovered,true);
    const final=await restarted.save({...await restarted.get('one'),body:'retry saved'});assert.equal(final.body,'retry saved');
});
test('corruption of both slots is an error and never replaces data with an empty document',async t=>{
    const{dir,api}=await create(t);const note=await api.save({id:'one',title:'A',body:'saved'});await api.save({...note,body:'new saved'});
    for(const slot of [0,1])await fs.writeFile(path.join(dir,'memos-v1/note-one.'+slot+'.json'),'{broken');
    const restarted=Desktop.create({dataDir:dir});await assert.rejects(()=>restarted.read(),/校验失败/);for(const slot of [0,1])assert.equal(await fs.readFile(path.join(dir,'memos-v1/note-one.'+slot+'.json'),'utf8'),'{broken');
});
test('late save ack cannot clear a newer draft; unsaved drafts survive restart',async t=>{
    const{dir,api}=await create(t),draft={id:'new_memo',title:'writing',body:'first keystrokes',format:'plain',savedAt:1};await api.saveDraft(draft);await api.saveDraft({...draft,body:'newer words',savedAt:2});assert.equal(await api.clearDraft({id:draft.id,savedAt:1}),false);
    const restarted=service(Desktop.create({dataDir:dir}));assert.equal((await restarted.getDraft(draft.id)).body,'newer words');assert.equal((await restarted.listDrafts()).length,1);assert.equal(await restarted.clearDraft({id:draft.id,savedAt:2}),true);assert.equal(await service(Desktop.create({dataDir:dir})).getDraft(draft.id),null);
});
test('serialized concurrent edits retain both texts and do not overwrite drafts',async t=>{
    const{api}=await create(t),note=await api.save({id:'concurrent',title:'A',body:'base'});await Promise.all([api.save({...note,body:'first editor'}),api.save({...note,body:'second editor'})]);
    const next=await api.get(note.id),texts=[next,...next.history,...next.conflicts].map(item=>item.body);assert(texts.includes('first editor'));assert(texts.includes('second editor'));
});
test('backup round trip retains history, trash, drafts and exact Unicode text without replacing target notes',async t=>{
    const{api}=await create(t),one=await api.save({id:'one',title:'A',body:'原文\n😀',format:'markdown'});await api.save({...one,body:'现在的原文\n🤦'});await api.save({id:'two',title:'B',body:'trash text'});await api.trash({id:'two'});await api.saveDraft({id:'draft',title:'Draft',body:'not yet saved',savedAt:5});
    const exported=await api.exportPayload({}),dir=await temporary(t),other=service(Desktop.create({dataDir:dir}));await other.save({id:'existing',title:'C',body:'must stay'});await other.importPayload(exported.text);
    assert.equal((await other.list({includeDeleted:true})).length,3);assert.equal((await other.get('existing')).body,'must stay');assert.equal((await other.get('one')).history[0].body,'原文\n😀');assert((await other.get('two')).deletedAt);assert.equal((await other.getDraft('draft')).body,'not yet saved');
    const text=await other.exportPayload({id:'one',format:'md'});assert.equal(text.text,'A\n\n现在的原文\n🤦');assert.equal(text.name,'A.md');
});
test('restore never silently overwrites an existing local draft',async t=>{
    const{api}=await create(t);await api.saveDraft({id:'draft',title:'local',body:'local unfinished text',savedAt:100});await api.importPayload({kind:'chronicle-memo-backup',version:1,document:Model.createDocument(),drafts:[{id:'draft',title:'backup',body:'backup unfinished text',savedAt:10}]});
    assert.equal((await api.getDraft('draft')).body,'local unfinished text');assert.deepEqual((await api.listDrafts()).map(x=>x.body).sort(),['backup unfinished text','local unfinished text']);
});
test('mobile file adapter uses separate Filesystem directory and dual-slot recovery',async t=>{
    const directory=await temporary(t);const location=args=>path.join(directory,args.path);let fail=false;
    const filesystem={mkdir:args=>fs.mkdir(location(args),{recursive:args.recursive}),stat:args=>fs.stat(location(args)),readFile:async args=>({data:await fs.readFile(location(args),'utf8')}),readdir:async args=>({files:(await fs.readdir(location(args))).map(name=>({name}))}),writeFile:async args=>{const partial=fail&&args.path.includes('note-');await fs.writeFile(location(args),partial?args.data.slice(0,20):args.data);if(partial)throw new Error('Android interrupted write');}};
    const store=()=>Store.create({files:Mobile.createFileStorage({filesystem}),Model,hash,randomId:()=>crypto.randomUUID()});const first=service(store()),note=await first.save({id:'android',title:'Mobile',body:'durable'});fail=true;await assert.rejects(()=>first.save({...note,body:'failed write'}));assert.equal((await service(store()).get('android')).body,'durable');assert((await fs.readdir(directory)).includes('chronicle-memos-v1'));
});
test('desktop export prompts for destination and reports successful writes only',async t=>{
    const dir=await temporary(t),handlers=new Map(),window={webContents:{send(){}},isDestroyed:()=>false},destination=path.join(dir,'chosen.md');let prompt;
    const runtime=Runtime.register({dataDir:dir,downloadsDir:dir,testMode:true,ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},getWindow:()=>window,dialog:{async showSaveDialog(_window,args){prompt=args;return{filePath:destination,canceled:false};}}});
    await runtime.save({id:'one',title:'Heading',body:'body',format:'markdown'});const result=await handlers.get('memo-exportDocument')({sender:window.webContents},{id:'one',format:'md'});assert.equal(prompt.title,'导出笔记');assert.equal(result.status,'saved');assert.equal(await fs.readFile(destination,'utf8'),'Heading\n\nbody');await assert.rejects(()=>handlers.get('memo-get')({sender:{}},'one'),/窗口无效/);await runtime.stop();
});
test('duplicate connection refreshes coalesce while a changed account cancels the prior cycle',async t=>{
    const{store}=await create(t);let stops=0,cycles=0,config={enabled:true,username:'account-one',password:'synthetic-secret'},release;
    const gate=new Promise(resolve=>{release=resolve;});
    const api=Service.create({store,Model,Sync:{create:()=>({start(){},stop(){stops++;return Promise.resolve();},markDirty(){},getStatus:()=>({status:'idle'}),syncNow(){cycles++;return gate;}})},autoStart:false,getConfig:async()=>({...config}),transport:async()=>{throw new Error('network disabled');}});
    const first=api.refreshSync(),duplicate=api.refreshSync();await new Promise(resolve=>setImmediate(resolve));assert.equal(stops,1);assert.equal(cycles,1);
    config={...config,username:'account-two'};const changed=api.refreshSync();await new Promise(resolve=>setImmediate(resolve));assert.equal(stops,2);assert.equal(cycles,2);
    release({status:'ok'});await Promise.all([first,duplicate,changed]);assert(!JSON.stringify(await api.status()).includes('synthetic-secret'));
});

test('purge and empty-trash remove note files, survive restart, clear drafts and refuse active memos',async t=>{
    const{dir,api}=await create(t);
    const a=await api.save({id:'memo_a',title:'甲',body:'合成甲'}),b=await api.save({id:'memo_b',title:'乙',body:'合成乙'}),c=await api.save({id:'memo_c',title:'丙',body:'合成丙'});
    await assert.rejects(()=>api.purge({id:'memo_a'}),/只能彻底删除回收站/);
    await api.trash({id:'memo_a',baseRevision:a.revision});await api.trash({id:'memo_b',baseRevision:b.revision});
    await api.saveDraft({id:'memo_a',title:'甲',body:'未提交的合成草稿',savedAt:Date.now()});
    assert.deepEqual(await api.purge({id:'memo_a'}),{status:'purged',count:1});
    assert.equal(await api.get('memo_a'),null);assert.equal(await api.getDraft('memo_a'),null,'草稿一并丢弃');
    const files=await fs.readdir(path.join(dir,'memos-v1'));const noteFile=files.filter(name=>name.startsWith('note-memo_a.'));
    for(const name of noteFile)assert.ok(!(await fs.readFile(path.join(dir,'memos-v1',name),'utf8')).includes('合成甲'),'正文文件已清空');
    assert.deepEqual(await api.emptyTrash(),{status:'purged',count:1});assert.deepEqual(await api.emptyTrash(),{status:'unchanged',count:0});
    await api.stop();
    const reopened=service(Desktop.create({dataDir:dir}));
    assert.deepEqual((await reopened.list({includeDeleted:true})).map(n=>n.id),['memo_c']);assert.equal((await reopened.get('memo_c')).body,'合成丙');
    const store=Store.create({Model,files:Desktop.createFileStorage(dir),hash,randomId:()=>crypto.randomUUID()});
    await assert.rejects(()=>store.mutate(doc=>{delete doc.notes.memo_c;return doc;}),/不可直接移除/,'没有删除记录时仍拒绝直接移除');
});

test('全局搜索只在本机活动版本中查找，过滤历史、草稿、回收站和图片编号，不触发网络或传出完整正文',async t=>{
    const {dir,api}=await create(t);
    const parent=(await api.changeFolder({type:'create',name:'课业'})).id;
    const section=(await api.changeFolder({type:'create',name:'研讨',parentId:parent})).id;
    const note=await api.save({id:'cross',title:'Seminar',folderId:section,body:'旧版中的关键词'});
    const saved=await api.save({...note,category:'讲义',tags:['模型训练'],body:'开头'.repeat(2400)+' WebGPU 笔记\n![图片](chronicle-asset:internalHash42)\n最后'});
    await api.saveDraft({id:'cross',title:'草稿',body:'草稿关键字',savedAt:2});
    await api.save({id:'deleted',title:'废弃的笔记',body:'回收站内容'});
    await api.trash({id:'deleted'});
    await api.stop();
    let syncCalls=0,reads=0,writes=0;
    const files=Desktop.createFileStorage(dir);
    const store=Desktop.create({dataDir:dir,files:{...files,
        read(name){reads++;return files.read(name);},write(name,text){writes++;return files.write(name,text);}
    }});
    const onlyLocal=Service.create({Model,store,Sync:{create(){syncCalls++;throw Error('搜索不应触发同步');}}});
    const find=(query,limit)=>onlyLocal.searchNotes({query,limit});
    const hits=await find('  wEBgpU  '),initialReads=reads;
    assert.equal(hits.length,1);
    assert.deepEqual(Object.keys(hits[0]).sort(),['context','id','snippet','title','updatedAt']);
    assert.equal(hits[0].context,'课业 / 研讨');
    assert.equal(hits[0].updatedAt,saved.updatedAt);
    assert.match(hits[0].snippet,/WebGPU 笔记/);
    assert.ok(hits[0].snippet.length<110&&!hits[0].snippet.includes('internalHash42'));
    for(const term of ['seminar','讲义','训练','#模型训练'])assert.equal((await find(term))[0].id,'cross');
    for(const term of ['旧版中的关键词','草稿关键字','回收站内容','废弃的笔记','internalHash42','  '])assert.deepEqual(await find(term),[]);
    assert.deepEqual(await find('模型',0),[]);
    assert.equal(reads,initialReads,'连续搜索不重复读盘');
    assert.equal(writes,0);assert.equal(syncCalls,0);
    await store.mutate(doc=>Model.changeFolder(doc,{type:'rename',id:section,name:'归档'},{deviceId:'other',now:Date.now()}));
    assert.equal((await find('seminar'))[0].context,'课业 / 归档');
    await store.mutate(doc=>Model.trash(doc,'cross',{deviceId:'other',now:Date.now()}));
    assert.deepEqual(await find('seminar'),[]);
});

test('桌面 IPC 与手机适配器均提供独立的搜索接口',async t=>{
    const dir=await temporary(t),handlers=new Map(),window={webContents:{send(){}},isDestroyed:()=>false};
    const desktop=Runtime.register({dataDir:dir,testMode:true,ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},getWindow:()=>window});
    const mobile=Mobile.create({Model,Store,Service,Sync,autoStart:false,store:Desktop.create({dataDir:await temporary(t)})});
    for(const adapter of [desktop,mobile]){
        await adapter.save({id:'a',title:'旧笔记',body:'合成关键词'});
        await adapter.save({id:'b',title:'新笔记',body:'合成关键词'});
    }
    const query={query:'关键词',limit:1};
    const ipc=handlers.get('memo-searchNotes');
    const results=await ipc({sender:window.webContents},query);
    assert.equal(results.length,1);
    assert.equal((await mobile.searchNotes(query)).length,1);
    await assert.rejects(()=>ipc({sender:{}},query),/窗口无效/);
    await desktop.stop();await mobile.stop();
});

test('桌面批量处理经 IPC 校验，部分写盘后重启可重试，旧版本请求不重复修改',async t=>{
 const dir=await temporary(t),events=[],files=Desktop.createFileStorage(dir);
 let fail=false;
 const store=Desktop.create({dataDir:dir,files:{...files,async write(name,text){
  if(fail&&name.startsWith('note-two.'))throw Error('synthetic interruption');
  await files.write(name,text);
 }}});
 const handlers=new Map(),win={isDestroyed:()=>false,webContents:{send:(name,message)=>events.push([name,message])}};
 const runtime=Runtime.register({store,dataDir:dir,testMode:true,getWindow:()=>win,ipcMain:{handle:(name,handler)=>handlers.set(name,handler)}});
 const folder=(await runtime.changeFolder({type:'create',name:'原目录'})).id;
 const one=await runtime.save({id:'one',title:'第一条',body:'保留原文',folderId:folder}),two=await runtime.save({id:'two',title:'第二条',body:'**保留格式**',format:'markdown',folderId:folder});
 const items=[one,two].map(({id,revision})=>({id,revision})),invoke=handlers.get('memo-bulkChange');
 await assert.rejects(()=>invoke({sender:{}},{action:'trash',items}),/窗口无效/);
 events.length=0;fail=true;
 const result=await invoke({sender:win.webContents},{action:'pin',items});
 assert.deepEqual(result.failed,['two']);assert.deepEqual(result.changed,['one']);
 assert.ok(events.some(([name,event])=>name==='memo-updated'&&event.type==='local'&&event.ids.join()==='one'));
 assert.equal((await runtime.get('one')).updatedAt,one.updatedAt);
 await runtime.stop();
 const mobile=Mobile.create({Model,Store,Service,Sync,autoStart:false,store:Desktop.create({dataDir:dir})});
 assert.equal((await mobile.get('one')).pinned,true);assert.equal((await mobile.get('two')).pinned,false);
 const retried=await mobile.bulkChange({action:'pin',items});
 assert.deepEqual(retried.changed,['two']);assert.deepEqual(retried.skipped,['one']);
 assert.equal((await mobile.get('one')).revision,result.revisions.one,'未改写已落盘项');
 const beforeTrash=(await mobile.list({})).map(({id,revision})=>({id,revision}));
 assert.equal((await mobile.bulkChange({action:'trash',items:beforeTrash})).changed.length,2);
 assert.equal((await mobile.list({deleted:true})).length,2);
 for(const id of ['one','two'])await mobile.restore({id});
 assert.deepEqual((await mobile.folders()).locations,{one:folder,two:folder});
 assert.equal((await mobile.get('one')).body,one.body);
 assert.equal((await mobile.get('two')).body,two.body);
 await assert.rejects(()=>mobile.bulkChange({action:'purge',items:beforeTrash}),/操作无效/);
 await mobile.stop();
});
