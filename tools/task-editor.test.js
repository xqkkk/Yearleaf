'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const Editor=require('../shared/task-editor'),M=require('../shared/sync-model'),Delta=require('../shared/sync-delta'),E=require('../shared/sync-engine');
const clone=v=>JSON.parse(JSON.stringify(v));
function fixture(){const tables={a:{name:'生活',data:{untouched:{text:'Keep calendar'}},todos:[{id:'same',text:'普通事项',notes:'原有说明',notesUpdatedAt:5,done:false,urgent:true,important:false,createdAt:1}],todoData:{'2026-11-14':[{id:'same',text:'托福考试',notes:'08:30\n完整考场地址',notesUpdatedAt:6,done:false,createdAt:2}]}},b:{name:'工作',data:{},todos:[{id:'same',text:'另一个日历',createdAt:3}],todoData:{}}};let count=0,fail=false,clock=20;const controller=Editor.createController({getTables:()=>tables,createId:()=> 'new-id',timestamp:()=>++clock,persist:async()=>{count++;if(fail)throw Error('synthetic disk full');}});return{tables,controller,count:()=>count,fail:value=>{fail=value;}};}
test('title and long supplementary text round-trip through legacy, model and sparse synchronization',()=>{
 const f=fixture(),body='  08:30\n上海市黄浦区广东路500号\n'+('详细安排\n'.repeat(200));f.tables.a.todoData['2026-11-14'][0].notes=body;
 const doc=M.docFromLegacy(f.tables,[],100),legacy=M.docToLegacy(M.normalizeDoc(doc));assert.equal(legacy.tables.a.todoData['2026-11-14'][0].notes,body);assert.equal(legacy.tables.a.todoData['2026-11-14'][0].createdAt,2);
 const before=M.normalizeDoc(doc);legacy.tables.a.todoData['2026-11-14'][0].notes+='新行';legacy.tables.a.todoData['2026-11-14'][0].notesUpdatedAt=200;M.applyLegacyChanges(doc,legacy.tables,[],210);const patch=Delta.createDelta(before,doc,{deviceId:'test'});assert.equal(patch.mode,'delta');assert.equal(patch.stats.dayTodos,1);assert.equal(patch.stats.changedRecords,1);assert.equal(M.mergeDocs([before,patch.patch]).tables.a.dayTodos['2026-11-14'].same.notes,body+'新行');
});
test('old tasks without notes stay structurally unchanged and viewing creates no changes',()=>{const tables={a:{name:'old',data:{},todos:[{id:'x',text:'旧事项',createdAt:1}],todoData:{}}};const doc=M.docFromLegacy(tables,[],100),wire=M.stableStringify(doc);assert(!Object.hasOwn(doc.tables.a.todos.x,'notes'));M.applyLegacyChanges(doc,M.docToLegacy(doc).tables,[],200);assert.equal(M.stableStringify(doc),wire);});
test('completion from an older client cannot erase supplementary text, clearing remains explicit',()=>{const a=M.docFromLegacy(fixture().tables,[],10),old=clone(a);delete old.tables.a.todos.same.notes;delete old.tables.a.todos.same.notesUpdatedAt;old.tables.a.todos.same.done=true;old.tables.a.todos.same.updatedAt=40;const result=M.mergeDocs([a,old]);assert.equal(result.tables.a.todos.same.notes,'原有说明');assert.equal(result.tables.a.todos.same.done,true);const cleared=clone(result);cleared.tables.a.todos.same.notes='';cleared.tables.a.todos.same.notesUpdatedAt=50;cleared.tables.a.todos.same.updatedAt=51;old.tables.a.todos.same.updatedAt=60;assert.equal(M.mergeDocs([old,cleared]).tables.a.todos.same.notes,'');});
test('independent notes clocks preserve edits when another device toggles flags',()=>{const a=M.docFromLegacy(fixture().tables,[],10),notes=clone(a),done=clone(a);notes.tables.a.todos.same.notes='新说明';notes.tables.a.todos.same.notesUpdatedAt=30;notes.tables.a.todos.same.updatedAt=31;done.tables.a.todos.same.updatedAt=40;done.tables.a.todos.same.done=true;for(const docs of [[notes,done],[done,notes]]){const v=M.mergeDocs(docs).tables.a.todos.same;assert.equal(v.notes,'新说明');assert(v.done);}const removed=clone(done);removed.tables.a.todos.same={deleted:true,updatedAt:50};assert.equal(M.mergeDocs([removed,notes]).tables.a.todos.same.deleted,true);});
test('equal record clocks remain associative when notes merge independently',()=>{const doc=M.docFromLegacy(fixture().tables,[],10),variants=[['A','one',20],['B','two',21],['A','three',22]].map(([text,notes,time])=>{const d=clone(doc);Object.assign(d.tables.a.todos.same,{text,notes,notesUpdatedAt:time,updatedAt:15});return d;});const expected=M.stableStringify(M.mergeDocs(variants));for(const order of [[0,2,1],[1,0,2],[2,1,0]]){assert.equal(M.stableStringify(M.mergeDocs(order.map(i=>variants[i]))),expected);assert.equal(M.stableStringify(M.mergeDocs([M.mergeDocs(order.slice(0,2).map(i=>variants[i])),variants[order[2]]])),expected);}});
test('editing targets the exact calendar and day even when IDs repeat',async()=>{const f=fixture(),before=clone(f.tables),s=f.controller.begin({tableId:'a',dateKey:'2026-11-14',id:'same'});await f.controller.save(s,{...s.base,text:'托福考试报名',notes:'详细地点\n08:30'});assert.deepEqual(f.tables.a.todos,before.a.todos);assert.deepEqual(f.tables.b,before.b);assert.deepEqual(f.tables.a.data,before.a.data);assert.equal(f.tables.a.todoData['2026-11-14'][0].createdAt,2);assert.equal(f.count(),1);});
test('unchanged save does no write; date moves preserve identity, notes and flags',async()=>{const f=fixture(),s=f.controller.begin({tableId:'a',dateKey:null,id:'same'});await f.controller.save(s,s.base);assert.equal(f.count(),0);await f.controller.save(s,{...s.base,date:'2026-11-15'});assert.equal(f.tables.a.todos.length,0);const moved=f.tables.a.todoData['2026-11-15'][0];assert.equal(moved.id,'same');assert.equal(moved.notes,'原有说明');assert.equal(moved.createdAt,1);assert(moved.urgent);});
test('title-only edits retain newer remote notes; conflicting notes require explicit resolution',async()=>{const f=fixture(),s=f.controller.begin({tableId:'a',dateKey:null,id:'same'}),base={...s.base};f.tables.a.todos[0].notes='远端的新信息';await f.controller.save(s,{...base,text:'标题更正'});assert.equal(f.tables.a.todos[0].notes,'远端的新信息');const edit=f.controller.begin({tableId:'a',dateKey:null,id:'same'});f.tables.a.todos[0].notes='远端又更新';await assert.rejects(f.controller.save(edit,{...edit.base,notes:'我的修改'}),error=>!!error.conflict);assert.equal(f.tables.a.todos[0].notes,'远端又更新');await f.controller.save(edit,{...edit.base,notes:'我的修改'},true);assert.equal(f.tables.a.todos[0].notes,'我的修改');});
test('failed persistence keeps a stable retry, no duplicate task is created',async()=>{const f=fixture(),s=f.controller.begin({tableId:'a',dateKey:null},{text:'新事项'});f.fail(true);await assert.rejects(f.controller.save(s,{...s.base,notes:'必须保留'}));assert(s.pending);assert.equal(f.tables.a.todos.filter(v=>v.id==='new-id').length,1);f.fail(false);await f.controller.save(s,s.base);assert.equal(f.count(),2);assert.equal(f.tables.a.todos.filter(v=>v.id==='new-id').length,1);assert(!s.pending);});
test('deleted/archived calendars and invalid dates cannot redirect or recreate stale edits',async()=>{const f=fixture(),s=f.controller.begin({tableId:'a',dateKey:null,id:'same'});f.tables.a.todos=[];await assert.rejects(f.controller.save(s,{...s.base,text:'keep draft'}),/删除或移动/);assert.deepEqual(f.tables.b.todos.map(v=>v.text),['另一个日历']);f.tables.a.archived=true;assert.throws(()=>f.controller.begin({tableId:'a',dateKey:null}),/归档/);for(const date of ['2026-02-30','2026-00-01','oops'])assert.throws(()=>Editor.dateKey(date));});

// ---------- 待办图片（2.32） ----------
const image=(n,extra={})=>({id:'img_'+String(n).padStart(4,'0'),kind:'image',mime:'image/png',name:n+'.png',size:100+n,width:4,height:3,sha256:'s'+n,original:{path:'img_'+String(n).padStart(4,'0')+'.bin',sha256:'s'+n,bytes:100+n,mime:'image/png'},preview:{id:'img_'+String(n).padStart(4,'0')+'_t',path:'img_'+String(n).padStart(4,'0')+'_t.jpg',mime:'image/jpeg',sha256:'p'+n,bytes:20,width:2,height:1},...extra});
test('todo images survive legacy, model and doc round-trips; invalid refs are dropped and at most nine are kept',()=>{
 const f=fixture(),many=Array.from({length:12},(_,i)=>image(i+1));
 f.tables.a.todos[0].images=[image(1,{secret:'不应保存'}),{id:'../bad',kind:'image'},'img_0001',...many];
 f.tables.a.todoData['2026-11-14'][0].images=[image(20)];
 const doc=M.docFromLegacy(f.tables,[],100),legacy=M.docToLegacy(M.normalizeDoc(doc));
 const kept=legacy.tables.a.todos[0].images;
 assert.equal(kept.length,9);assert.deepEqual(kept.map(v=>v.id),many.slice(0,9).map(v=>v.id));assert.equal(kept[0].secret,undefined);
 assert.deepEqual(legacy.tables.a.todoData['2026-11-14'][0].images.map(v=>v.id),['img_0020']);
 assert.equal(legacy.tables.b.todos[0].images,undefined,'没有图片的待办不多出空字段');
 assert.deepEqual(M.collectTodoImages(M.normalizeDoc(doc)).map(v=>v.id).sort(),[...many.slice(0,9).map(v=>v.id),'img_0020'].sort());
});
test('changing only the images of a todo is an update that wins the merge by time',()=>{
 const f=fixture(),doc=M.docFromLegacy(f.tables,[],100),before=clone(doc);
 const legacy=M.docToLegacy(M.normalizeDoc(doc));legacy.tables.a.todos[0].images=[image(7)];
 assert.equal(M.applyLegacyChanges(doc,legacy.tables,[],200),true,'只改图片也算修改');
 const unchanged=M.applyLegacyChanges(doc,M.docToLegacy(M.normalizeDoc(doc)).tables,[],300);assert.equal(unchanged,false,'图片相同不算修改');
 const merged=M.mergeDocs([before,doc]);
 assert.deepEqual(M.docToLegacy(M.normalizeDoc(merged)).tables.a.todos[0].images.map(v=>v.id),['img_0007']);
});
const inline = n => '![](chronicle-asset:' + image(n).id + ')';
test('three devices converge on the latest checkbox and the local inline images in every merge order',()=>{
 const base=M.docFromLegacy(fixture().tables,[],10),task=doc=>doc.tables.a.todos.same;
 const notes=inline(3)+'\n![图\\]片](chronicle-asset:img_0002)\n'+inline(3)+'\n示例 '+inline(4);
 assert.deepEqual([...M.todoInlineIds(notes)],[image(3).id,image(2).id]);
 const devices=[clone(base),clone(base),clone(base)];
 Object.assign(task(devices[0]),{notes,notesUpdatedAt:20,updatedAt:21,images:[image(3),image(2)]});
 Object.assign(task(devices[1]),{done:false,updatedAt:40});
 Object.assign(task(devices[2]),{done:true,updatedAt:50});
 for(const [a,b,c] of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]){
  const first=M.mergeDocs([devices[a],devices[b]]);
  const result=M.mergeDocs([first,devices[c]]);
  assert.deepEqual(task(result),{...task(devices[0]),done:true,updatedAt:50});
  assert.deepEqual(M.mergeDocs([devices[c],devices[b],devices[a]]),result);
  assert.deepEqual(M.mergeDocs([devices[a],result,devices[b]]),result);
 }
});
test('incremental sync refuses lossy image descriptions, then retries, compacts and restores valid images offline',async()=>{
 const base=M.docFromLegacy(fixture().tables,[],10),doc=clone(base);
 const item=doc=>doc.tables.a.todos.same;
 Object.assign(item(doc),{notes:inline(1),notesUpdatedAt:20,updatedAt:21,images:[image(1)]});
 Object.assign(doc.tables.a.dayTodos['2026-11-14'].same,{images:[image(2)],updatedAt:22});
 const sync=local=>E.reconcileDocs({localDocs:[local],remoteDocs:[base],incremental:true,deviceId:'synthetic'});
 for(const images of [[image(1,{futureField:'keep'})],[image(1),image(1)],[image(1,{id:'../bad'})],Array.from({length:10},(_,i)=>image(i+1))]){
  const bad=clone(doc);
  item(bad).images=images;
  await assert.rejects(sync(bad),/未识别/);
  await assert.rejects(E.foldCloud({coverage:true,docs:[bad]}),/未识别/);
  const fallback=Delta.createDelta(base,bad);
  assert.equal(fallback.mode,'snapshot');
  assert.deepEqual(item(fallback.patch).images,images);
 }
 const {publication}=await sync(doc);
 assert.equal(publication.mode,'delta');
 assert.equal(publication.stats.changedRecords,2);
 const folded=await E.foldCloud({base,docs:[publication.payload],names:[publication.name],coverage:true,owner:'synthetic'});
 const checkpoint=await E.checkpoint({cloud:folded.serialized,covered:[publication.payload],coveredNames:[publication.name],deviceId:'synthetic'});
 const restored=await E.reconcileDocs({incremental:true,remoteDocs:[checkpoint.payload],deviceId:'fresh'});
 assert.deepEqual(item(restored.doc),item(doc));
 assert.deepEqual(M.collectTodoImages(restored.doc),[image(1),image(2)]);
 assert.equal(restored.publication,null);
});
test('inline descriptions follow notes through concurrent completion, replacement, clear and replay', () => {
 const original=M.docFromLegacy(fixture().tables,[],10);
 const item=doc=>doc.tables.a.todos.same;
 Object.assign(item(original),{notes:inline(1),images:[image(1),image(7)]});
 const checked=clone(original),revision=clone(original);
 Object.assign(item(checked),{done:true,updatedAt:50});
 Object.assign(item(revision),{notes:[inline(3),'下一行',inline(2),inline(3)].join('\n'),images:[image(3),image(2),image(7)],notesUpdatedAt:30,updatedAt:31});
 const before=clone(checked);
 for(const docs of [[checked,revision],[revision,checked],[original,revision,checked],[revision,checked,original]]) {
  const result=M.mergeDocs(docs),todo=item(result);
  assert.equal(todo.notes,item(revision).notes);
  assert.equal(todo.done,true);
  assert.deepEqual(todo.images,[image(3),image(2),image(7)]);
  assert.deepEqual(M.mergeDocs([result,checked]),result);
 }
 assert.deepEqual(checked,before);
 const cleared=clone(revision);
 Object.assign(item(cleared),{notes:'',images:[image(7)],notesUpdatedAt:40,updatedAt:41});
 for(const docs of [[checked,cleared,revision],[cleared,revision,checked],[revision,checked,cleared]]) {
  const todo=item(M.mergeDocs(docs));
  assert.equal(todo.notes,'');
  assert.deepEqual(todo.images,[image(7)]);
 }
 item(checked).images=[image(1)];
 delete item(cleared).images;
 assert.equal(Object.hasOwn(item(M.mergeDocs([cleared,checked])),'images'),false);
});
test('a stale local checkbox cannot overwrite the newer notes or leak its former inline image into attachments',()=>{
 const f=fixture(),task=f.tables.a.todos[0];
 Object.assign(task,{notes:inline(1),images:[image(1),image(8)]});
 const doc=M.docFromLegacy(f.tables,[],10);
 const remote=doc.tables.a.todos.same;
 Object.assign(remote,{notes:inline(2),images:[image(2),image(8)],notesUpdatedAt:20,updatedAt:21});
 task.done=true;
 assert.equal(M.applyLegacyChanges(doc,f.tables,[],30),true);
 assert.deepEqual(doc.tables.a.todos.same.images,[image(2),image(8)]);
 assert.equal(doc.tables.a.todos.same.notes,inline(2));
 assert.equal(doc.tables.a.todos.same.done,true);
 assert.equal(M.applyLegacyChanges(doc,f.tables,[],31),false);
});
test('dated notes recover missing image metadata, prefer inline images under the limit and leave unrelated text alone',()=>{
 const source=M.docFromLegacy(fixture().tables,[],10),dated=doc=>doc.tables.a.dayTodos['2026-11-14'].same;
 Object.assign(dated(source),{notes:inline(1),images:[image(1)],notesUpdatedAt:20,updatedAt:21});
 const damaged=clone(source);
 Object.assign(dated(damaged),{notes:'更新\n'+inline(1),notesUpdatedAt:30,updatedAt:31});
 delete dated(damaged).images;
 const recovery=M.mergeDocs([damaged,source]);
 assert.equal(dated(recovery).notes,dated(damaged).notes);
 assert.deepEqual(M.collectTodoImages(recovery),[image(1)]);
 const checked=clone(source);
 Object.assign(dated(checked),{notes:'只展示示例 '+inline(2),notesUpdatedAt:10,done:true,updatedAt:40,images:Array.from({length:9},(_,i)=>image(i+2))});
 const merged=M.mergeDocs([recovery,checked]);
 assert.deepEqual(dated(merged).images,Array.from({length:9},(_,i)=>image(i+1)));
 assert.deepEqual(M.docToLegacy(merged).tables.a.todoData['2026-11-14'][0].images,dated(merged).images);
});
test('the editor saves, removes and conflict-checks images as one field without touching other todos',async()=>{
 const f=fixture(),ref={tableId:'a',id:'same',dateKey:null};
 let session=f.controller.begin(ref);
 await f.controller.save(session,{text:'普通事项',notes:'原有说明',done:false,urgent:true,important:false,images:[image(1),image(2)],date:''});
 assert.deepEqual(f.tables.a.todos[0].images.map(v=>v.id),['img_0001','img_0002']);assert.equal(f.tables.b.todos[0].images,undefined);
 session=f.controller.begin(ref);
 f.tables.a.todos[0].images=[image(3)];
 await assert.rejects(f.controller.save(session,{text:'普通事项',notes:'原有说明',done:false,urgent:true,important:false,images:[image(1)],date:''}),error=>Boolean(error.conflict),'别处改了图片时不静默覆盖');
 await f.controller.save(session,{text:'普通事项',notes:'原有说明',done:false,urgent:true,important:false,images:[],date:''},true);
 assert.equal(Object.hasOwn(f.tables.a.todos[0],'images'),false,'移除全部图片后不留空数组');
 const count=f.count();session=f.controller.begin(ref);await f.controller.save(session,{text:'普通事项',notes:'原有说明',done:false,urgent:true,important:false,images:[],date:''});assert.equal(f.count(),count,'没有变化不写盘');
});
