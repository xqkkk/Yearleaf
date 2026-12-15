/* Independent writing workspace. Never writes calendar or journal documents. */
(function(root){
 'use strict';
 const T=(text,params,context)=>(globalThis.ChronicleI18n||require('./i18n.js')).t(text,params,context);
 const locale=()=>(globalThis.ChronicleI18n||require('./i18n.js')).locale();
 const copy=value=>JSON.parse(JSON.stringify(value));
 // options.indentButtons：触屏（没有 Tab 键）：正文下方的工具条用“缩进 减少缩进 表情 图片 拍照”这一排按钮；否则是电脑那种（键盘提示、＋ 图片、☺ 表情）。
 // options.pageMount：手机窄屏上，阅读 / 编辑一条备忘录时用整屏页（和日记的阅读页、编辑页同一种页面），这个页面放进给定的元素（一般是 document.body）。
 // 打开一条已有的备忘录先进阅读页（排版好的内容，Markdown 渲染出来、图片就位），点“编辑”才进入编辑；新建、恢复草稿直接进编辑。
 function create(host,adapter,options={}){
  const doc=host.ownerDocument,win=doc.defaultView;
  const node=(tag,cls,text)=>{const el=doc.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
  const button=(text,fn,cls='')=>{const el=node('button','memo-button '+cls,text);el.type='button';el.onclick=fn;return el;};
  const option=(select,value,text)=>{const el=node('option','',text);el.value=value;select.append(el);};
  const stamp=value=>value?new Date(value).toLocaleString(locale(),{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'';
  // 列表里用相对时间：今天、昨天只显示时刻，今年省略年份。
  const listStamp=value=>{if(!value)return '';const date=new Date(value),now=new Date(),day=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime(),diff=Math.round((day(now)-day(date))/86400000),time=date.toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit',hour12:false});if(diff===0)return T('今天 {time}',{time},'list');if(diff===1)return T('昨天 {time}',{time},'list');return date.getFullYear()===now.getFullYear()?T('{m|month}月{d}日',{m:date.getMonth()+1,d:date.getDate()}):T('{y}年{m|month}月{d}日',{y:date.getFullYear(),m:date.getMonth()+1,d:date.getDate()});};
  let folders=null;
  let notes=[],drafts=[],active=null,visible=false,dirty=false,disposed=false,serial=0,writing=null,failed=false,refreshRequest=0,saveTimer=null,draftTimer=null,lastDraftAt=0,keyword='',limit=80,historyOverlay=null,remoteRevision='',composing=false;
  host.classList.add('chronicle-memos');host.dataset.mode='list';
  // 备忘录卡片的菜单（options.contextMenu）：电脑上右键，手机上长按（从底部弹出）。
  const contextMenu=options.contextMenu?root.ChronicleContextMenu:null;
  // 复制正文：图片标记换成“[图片]”。复制不了（没有剪贴板权限）时不打扰，正文仍可在阅读页里选中复制。
  const copyBody=text=>{const value=Images?Images.strip(String(text||''),T('[图片]')):String(text||'');try{Promise.resolve(win.navigator.clipboard?.writeText(value)).catch(()=>{});}catch(_){/* 同上 */}};
  function cardMenu(item){
   const note=notes.find(n=>n.id===item.id)||item;
   if(note.deletedAt)return[{label:T('打开'),action:()=>openNote(note.id)},{label:T('恢复'),action:()=>restoreNote(note.id)},'-',{label:T('彻底删除…'),danger:true,action:()=>purgeNotes([note.id])}];
   return[{label:T('打开'),action:()=>openNote(note.id)},...(folders?.noteActions(note.id)||[]),{label:note.pinned?T('取消置顶'):T('置顶'),action:()=>togglePin(note.id)},{label:T('复制正文'),disabled:!String(note.body||'').trim(),action:()=>copyBody(note.body)},{label:T('导出'),action:async()=>{if(await flush())try{await adapter.exportDocument({id:note.id,format:'md'});}catch(_){notice(T('导出未完成，本机内容仍保留。'),'export');}}},'-',{label:T('移入回收站'),danger:true,action:()=>trashNote(note.id)}];
  }
  async function togglePin(id){
   if(active?.id===id){active.pinned=!active.pinned;changed();await flush();return;}
   if(!await flush())return;
   try{const note=await adapter.get(id);if(!note)return;await adapter.save({id,title:note.title,body:note.body,format:'markdown',category:note.category,tags:note.tags,pinned:!note.pinned,baseRevision:note.revision});await refresh(false);}catch(_){notice(T('置顶未完成，请重试。'));}
  }
  const sidebar=node('aside','memo-sidebar'),listHeader=node('header','memo-list-header');
  const listTitle=node('h2','memo-list-title',T('笔记'));
  const keywordLabel=node('span'),clearSearch=button('',()=>{folders?.leaveSelection();keyword='';limit=80;resetListPosition();renderList();},'memo-keyword');
  clearSearch.setAttribute('aria-label',T('清除搜索'));clearSearch.hidden=true;
  clearSearch.append(keywordLabel,node('span','memo-keyword-x','×'));
  listHeader.append(listTitle,clearSearch,button(T('＋ 新建'),()=>newNote(),'memo-primary'));
  const filters=node('div','memo-filters');
  // “分类与标签”：原来的“所有分类”下拉框。点开后按分类或标签筛选（右边是条数），最下面是“管理分类和标签”。
  const NONE='__none__',labelFilter={category:'',tag:''};
  const labelButton=button('',()=>openLabelMenu(),'memo-label-button'),labelText=node('span','memo-view-label');
  labelButton.setAttribute('aria-haspopup','menu');labelButton.append(labelText);
  // “显示与排序”：原来的范围下拉框。点开后上面选显示哪些（全部、置顶、有版本冲突、回收站），下面选排序方式；排序方式每台设备各自记住。
  const SCOPES=[['active',T('全部笔记')],['pinned',T('置顶',null,'state')],['conflicts',T('有版本冲突')],['trash',T('回收站')]];
  function scopes(){
   if(!folders?.hasFolders||keyword)return SCOPES;
   return [['active',T('当前文件夹')],['all',T('全部笔记')],...SCOPES.slice(1)];
  }
  const SORTS=[['updated-desc',T('修改时间（新→旧）')],['updated-asc',T('修改时间（旧→新）')],['created-desc',T('创建时间（新→旧）')],['created-asc',T('创建时间（旧→新）')],['title',T('标题（A→Z）')],['manual',T('灵活排序')]];
  const SORT_SHORT={'updated-desc':T('修改时间↓'),'updated-asc':T('修改时间↑'),'created-desc':T('创建时间↓'),'created-asc':T('创建时间↑'),title:T('标题'),manual:T('灵活排序')};
  const prefs=options.preferences||(()=>{try{return win.localStorage;}catch(_){return null;}})(),SORT_KEY='chronicleMemoSort';
  const readSort=()=>{try{const value=prefs?.getItem(SORT_KEY);return SORTS.some(([id])=>id===value)?value:'updated-desc';}catch(_){return 'updated-desc';}};
  const saveSort=value=>{try{prefs?.setItem(SORT_KEY,value);}catch(_){/* 记不住也不影响排序 */}};
  const scope={value:'active'},sortChoice={value:readSort()};
  const viewButton=button('',()=>openViewMenu(),'memo-view-button'),viewLabel=node('span','memo-view-label'),viewSort=node('span','memo-view-sort');
  viewButton.setAttribute('aria-haspopup','menu');viewButton.append(viewLabel,viewSort);
  function paintViewButton(){
   const scopeText=(scopes().find(([id])=>id===scope.value)||SCOPES[0])[1],sortText=(SORTS.find(([id])=>id===sortChoice.value)||SORTS[0])[1];
   viewLabel.textContent=scopeText;viewSort.textContent=SORT_SHORT[sortChoice.value]||'';viewButton.dataset.scope=scope.value;viewButton.dataset.sort=sortChoice.value;
   viewButton.setAttribute('aria-label',T('显示与排序：{scope}，{sort}',{scope:scopeText,sort:sortText}));viewButton.title=T('选择显示哪些笔记和排序方式；拖动笔记可调整顺序');
  }
  function setScope(value){if(!scopes().some(([id])=>id===value))return;folders?.leaveSelection();scope.value=value;limit=80;resetListPosition();paintViewButton();renderList();}
  function setSort(value){if(!SORTS.some(([id])=>id===value))return;sortChoice.value=value;saveSort(value);paintViewButton();renderList();}
  function openViewMenu(){
   const menu=root.ChronicleContextMenu;if(!menu)return;
   const items=[{heading:T('显示')},...scopes().map(([id,text])=>({label:text,checked:scope.value===id,action:()=>setScope(id)})),'-',{heading:T('排序')},...SORTS.map(([id,text])=>({label:text,checked:sortChoice.value===id,action:()=>setSort(id)}))];
   const box=viewButton.getBoundingClientRect(),touch=Boolean(win.matchMedia?.('(hover: none)')?.matches);
   menu.open({x:box.left,y:box.bottom+4,items,label:T('显示与排序'),sheet:touch,target:viewButton,document:doc});
  }
  paintViewButton();
  // 各分类、标签用了几条（不算回收站）。
  function labelCounts(kind){const counts=new Map();for(const n of notes){if(n.deletedAt)continue;for(const name of kind==='tag'?(n.tags||[]):n.category?[n.category]:[])counts.set(name,(counts.get(name)||0)+1);}return counts;}
  const byName=counts=>[...counts].sort((a,b)=>a[0].localeCompare(b[0],locale()));
  const byUse=counts=>[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],locale()));
  function paintLabelButton(){
   const parts=[];if(labelFilter.category)parts.push(labelFilter.category===NONE?T('未分类'):labelFilter.category);if(labelFilter.tag)parts.push('#'+labelFilter.tag);
   labelText.textContent=parts.length?parts.join(' · '):T('分类与标签');labelButton.dataset.active=String(parts.length>0);
   labelButton.setAttribute('aria-label',parts.length?T('分类与标签筛选：{value}',{value:(globalThis.ChronicleI18n||require('./i18n.js')).list(parts)}):T('分类与标签筛选：全部'));labelButton.title=T('按分类或标签筛选；也可以给分类、标签改名或删除');
  }
  function setLabelFilter(patch){Object.assign(labelFilter,patch);limit=80;resetListPosition();paintLabelButton();renderList();}
  function openLabelMenu(){
   const menu=root.ChronicleContextMenu;if(!menu)return;
   const categories=byName(labelCounts('category')),tagCounts=byName(labelCounts('tag')),uncategorized=notes.filter(n=>!n.deletedAt&&!n.category).length;
   const items=[{heading:T('分类')},{label:T('全部分类'),checked:!labelFilter.category,action:()=>setLabelFilter({category:''})},
    {label:T('未分类'),hint:String(uncategorized),checked:labelFilter.category===NONE,action:()=>setLabelFilter({category:NONE})},
    ...categories.map(([name,n])=>({label:name,hint:String(n),checked:labelFilter.category===name,action:()=>setLabelFilter({category:name})})),
    '-',{heading:T('标签')},{label:T('全部标签'),checked:!labelFilter.tag,action:()=>setLabelFilter({tag:''})},
    ...tagCounts.map(([name,n])=>({label:'#'+name,hint:String(n),checked:labelFilter.tag===name,action:()=>setLabelFilter({tag:name})})),
    ...(tagCounts.length?[]:[{label:T('还没有标签'),disabled:true}]),'-',{label:T('管理分类和标签…'),action:()=>openLabelManager()}];
   const box=labelButton.getBoundingClientRect(),touch=Boolean(win.matchMedia?.('(hover: none)')?.matches);
   menu.open({x:box.left,y:box.bottom+4,items,label:T('分类与标签'),sheet:touch,target:labelButton,document:doc});
  }
  paintLabelButton();
  filters.append(viewButton,labelButton);
  const listNotice=node('div','memo-list-notice'),listNoticeText=node('span'),listRetry=button('',null,'memo-quiet');
  listNotice.hidden=true;listNotice.setAttribute('role','status');listNotice.append(listNoticeText,listRetry);
  function reportList(text,retry){
   listNoticeText.textContent=text;listNotice.hidden=false;
   listRetry.textContent=retry?T('重试'):T('关闭');
   listRetry.onclick=()=>{listNotice.hidden=true;retry?.();};
  }
  const list=node('div','memo-list');list.setAttribute('role','list');list.setAttribute('aria-label',T('笔记列表'));
  // 重绘路径时会测量布局，此时空列表的 scrollTop 已被浏览器归零。
  // 列表被收起或切到整屏阅读时，保留最后一次可见时的位置。
  let listTop=0;
  function rememberListPosition(){if(list.clientHeight)listTop=list.scrollTop;}
  function restoreListPosition(){if(list.clientHeight)list.scrollTop=listTop;}
  function resetListPosition(){listTop=0;list.scrollTop=0;}
  list.addEventListener('scroll',rememberListPosition,{passive:true});
  const more=button(T('显示更多'),()=>{limit+=80;renderList();},'memo-more'),listFoot=node('div','memo-list-footer'),total=node('span');
  const syncError=node('p','memo-sync-error');
  syncError.setAttribute('role','status');syncError.hidden=true;
  const emptyTrash=button(T('清空回收站'),()=>emptyTrashNotes(),'memo-quiet memo-empty-trash');emptyTrash.hidden=true;listFoot.append(total,emptyTrash,syncError);sidebar.append(listHeader,filters,listNotice,list,more,listFoot);
  if(adapter.folders&&adapter.changeFolder&&root.ChronicleMemoFolders&&root.ChronicleContextMenu){
   folders=root.ChronicleMemoFolders.create({
    host,adapter,node,button,list,flush,afterBulk,navigate:openFolder,refresh:afterFolderChange,repaint:renderList,
    report:reportList
   });
   listHeader.append(folders.createButton,folders.selectButton);
   const browser=node('div','memo-browser');
   list.before(browser);browser.append(folders.toolbar,list);
  }
  const editor=node('section','memo-editor'),empty=node('div','memo-empty');empty.append(node('div','memo-empty-symbol','✎'),node('h2','',T('留一个位置，写下此刻的想法')),node('p','',T('随手记、整理思路，或慢慢写一篇长文。')),button(T('新建笔记'),()=>newNote(),'memo-primary'));
  const writingArea=node('div','memo-writing');writingArea.hidden=true;
  // ---- 顶栏：阅读时是“更多 · 编辑”，编辑时是“保存状态 … 更多 · 完成”。电脑和折叠屏内屏的双栏里，顶栏在右侧这一栏上方（inline）；
  // 手机窄屏的整屏页用应用自己的整屏页样式（full-sheet-header、icon-btn、primary-btn），和日记的阅读页、编辑页是同一条顶栏。
  // 两条顶栏的按钮由同一组函数驱动（paintBars）。
  const Images=root.ChronicleMemoImages,getMedia=options.getMedia,Reader=root.ChronicleDiaryReader;
  const page=options.pageMount?{host:node('div','full-sheet memo-page'),body:node('div','chronicle-memos memo-page-body')}:null,bars=[];
  const narrow=()=>win.innerWidth<=720,touchDevice=()=>Boolean(win.matchMedia?.('(hover: none)')?.matches);
  // 编辑结束后回到哪里：从阅读页点“编辑”进来的回阅读页；新建、恢复草稿的回列表（宽屏双栏里右边没有“列表”可回，显示阅读页）。
  let returnTo='list';
  // 收起时只移动按钮，正文、草稿和滚动容器始终保留原节点。窄屏仍使用原来的列表和返回操作。
  sidebar.id=(host.id||'memo')+'-sidebar';
  let collapsed=false;
  const sidebarToggle=button('',()=>{
   const keepFocus=doc.activeElement===sidebarToggle;
   setSidebarCollapsed(!collapsed);
   if(keepFocus)sidebarToggle.focus({preventScroll:true});
  },'memo-sidebar-toggle');
  sidebarToggle.setAttribute('aria-controls',sidebar.id);
  sidebarToggle.innerHTML='<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16m4-11 3 3-3 3"/></svg>';
  sidebarToggle.onmousedown=event=>{if(editor.contains(doc.activeElement))event.preventDefault();};
  function setSidebarCollapsed(value){
   if(value)rememberListPosition();
   collapsed=value;
   host.classList.toggle('memo-sidebar-collapsed',collapsed);
   sidebarToggle.title=collapsed?T('展开笔记侧栏'):T('收起笔记侧栏');
   sidebarToggle.setAttribute('aria-label',sidebarToggle.title);
   sidebarToggle.setAttribute('aria-expanded',String(!collapsed));
   placeSidebarToggle();
   if(!collapsed)restoreListPosition();
  }
  function placeSidebarToggle(){
   const target=collapsed?(writingArea.hidden?editor:editorBar):listHeader;
   if(sidebarToggle.parentElement!==target)target.prepend(sidebarToggle);
  }
  function makeBar(paged){
   const bar=node('header',paged?'full-sheet-header memo-page-bar':'memo-editor-bar'),plain=(text,fn,cls)=>{const el=node('button',cls,text);el.type='button';el.onclick=fn;return el;};
   const back=paged?plain('✕',()=>goBack(),'icon-btn memo-back'):button(T('‹ 列表'),()=>goBack(),'memo-back memo-quiet');
   const heading=paged?node('div','full-sheet-title memo-heading',T('笔记')):null,state=node('span','memo-save-state',T('已保存'));state.setAttribute('role','status');
   const more=paged?plain('',()=>openMoreMenu(more),'icon-btn memo-more-button'):button(T('更多'),()=>openMoreMenu(more),'memo-quiet memo-more-button');
   more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-label',T('更多操作'));if(paged)more.append(Reader?.moreIcon?.(doc)||doc.createTextNode('⋯'));
   const edit=paged?plain(T('编辑'),()=>startEditing(),'primary-btn memo-edit-button'):button(T('编辑'),()=>startEditing(),'memo-primary memo-edit-button');
   const done=paged?plain(T('完成'),()=>finishEditing(),'primary-btn memo-done-button'):button(T('完成'),()=>finishEditing(),'memo-primary memo-done-button');
   if(paged){const titles=node('div','memo-page-titles');titles.append(heading,state);bar.append(back,titles,more,edit,done);}
   else{const actions=node('div','memo-editor-actions');actions.append(more,edit,done);bar.append(back,state,actions);}
   const item={bar,back,heading,state,more,edit,done,paged};bars.push(item);return item;
  }
  const inlineBar=makeBar(false),pageBar=page?makeBar(true):null,editorBar=inlineBar.bar;
  setSidebarCollapsed(false);
  function paintBars(){
   placeSidebarToggle();
   const editing=host.dataset.mode==='editor';
   for(const item of bars){
    item.edit.hidden=editing||!active;item.done.hidden=!editing;item.more.hidden=!active;
    if(item.heading)item.heading.textContent=editing?(active?.revision?T('编辑笔记'):T('新建笔记')):T('笔记');
    if(item.paged){item.back.setAttribute('aria-label',editing?T('结束编辑'):T('关闭'));item.state.hidden=!editing;}
    else item.back.textContent=editing&&returnTo==='reader'?T('‹ 返回'):T('‹ 列表');
   }
  }
  // “更多”：置顶、编辑历史、导出、移入回收站；回收站里的是恢复和彻底删除。和列表里的右键 / 长按菜单同一种菜单。
  function moreItems(){
   if(!active)return[];
   const exportNow=async()=>{if(!await flush()||!active)return;try{await adapter.exportDocument({id:active.id,format:'md'});}catch(_){notice(T('操作未完成，本机内容仍保留。'),'export');}};
   const history={label:T('编辑历史'),action:()=>showHistory()},exporting={label:T('导出当前笔记'),action:exportNow};
   if(active.deletedAt)return[{label:T('恢复笔记'),action:()=>restoreNote()},history,exporting,'-',{label:T('彻底删除…'),danger:true,action:()=>purgeNotes([active?.id])}];
   return[{label:active.pinned?T('取消置顶'):T('置顶'),action:()=>{if(!active)return;active.pinned=!active.pinned;changed();flush();}},{label:T('复制正文'),disabled:!body.value.trim(),action:()=>copyBody(body.value)},...(active.revision?folders?.noteActions(active.id)||[]:[]),history,exporting,'-',{label:T('移入回收站'),danger:true,action:()=>trashNote()}];
  }
  function openMoreMenu(target){const menu=root.ChronicleContextMenu;if(!menu||!active)return;const box=target.getBoundingClientRect();menu.open({x:box.left,y:box.bottom+4,items:moreItems(),label:T('笔记操作'),sheet:touchDevice(),target,document:doc});}
  const banner=node('div','memo-banner');banner.hidden=true;const bannerText=node('span'),bannerAction=button(T('查看版本'),()=>showHistory(true));banner.append(bannerText,bannerAction);
  const errorBar=node('div','memo-error');errorBar.hidden=true;errorBar.setAttribute('role','alert');const errorText=node('span'),retry=button(T('重试保存'),()=>flush()),saveCopy=button(T('另存为新笔记'),async()=>{if(!active)return;const oldId=active.id,oldSavedAt=lastDraftAt;active={...active,id:win.crypto?.randomUUID?.()||'memo-'+Date.now()+'-'+Math.random().toString(36).slice(2),revision:undefined,createdAt:Date.now(),updatedAt:0,deletedAt:null,conflicts:[],history:[]};changed();if(await flush())await adapter.clearDraft?.({id:oldId,savedAt:oldSavedAt});});saveCopy.hidden=true;errorBar.append(errorText,retry,saveCopy);
  const title=node('input','memo-title');title.type='text';title.placeholder=T('无标题');title.setAttribute('aria-label',T('笔记标题'));title.maxLength=2000;
  const body=node('textarea','memo-body');body.placeholder=T('从这里开始写…');body.setAttribute('aria-label',T('笔记正文'));body.spellcheck=false;
  const bodyArea=node('div','memo-body-area');bodyArea.append(body);
  const flowHost=node('div');flowHost.hidden=true;
  // 正文工具条与日记编辑页共用（shared/writing-tools.js）：触屏是“缩进 减少缩进 表情 图片 拍照”，电脑是键盘提示加“＋ 图片”“☺ 表情”。
  // 图片：粘贴、拖入或点“图片”选择；需要调用方提供附件库（options.getMedia）。
  const tools=root.ChronicleWritingTools?.create({document:doc,variant:options.indentButtons?'touch':'desktop',className:'memo-indent-tools',images:Boolean(Images&&getMedia),textarea:()=>{const area=flow?.active?flow.activeTextarea():body;return area&&!area.disabled?area:null;},onImages:files=>insertImages(files)});
  const indentTools=tools?.element||node('div','memo-indent-tools'),emoji=tools?.emoji||button('☺',()=>{},'memo-quiet');
  const metadata=node('div','memo-metadata'),category=node('input'),tags=node('input');category.placeholder=T('未分类');category.setAttribute('aria-label',T('笔记分类'));category.maxLength=160;tags.placeholder=T('标签，用逗号分隔');tags.setAttribute('aria-label',T('笔记标签'));tags.maxLength=200;
  // 标签：已加的显示成小块（点 × 或在空输入框里按退格删除），输入框里只放正在输入的一个，回车或逗号确认。
  let tagList=[];const tagBox=node('div','memo-tag-box'),tagChips=node('span','memo-tag-chips');tagBox.append(tagChips,tags);
  const splitTags=value=>String(value||'').split(/[,，\n]/).map(x=>x.trim()).filter(Boolean);
  function paintTags(){
   tagChips.replaceChildren();
   for(const tag of tagList){const chip=node('span','memo-tag-chip'),remove=button('×',()=>{removeTag(tag);tags.focus({preventScroll:true});},'memo-tag-remove');remove.tabIndex=-1;remove.disabled=tags.disabled;remove.setAttribute('aria-label',T('移除标签 {tag}',{tag}));chip.append(node('span','',tag),remove);tagChips.append(chip);}
   tags.placeholder=tagList.length?T('添加标签'):T('标签，用逗号分隔');
  }
  function addTags(text){let added=false;for(const tag of splitTags(text)){if(tag.length>200||tagList.includes(tag)||tagList.length>=100)continue;tagList.push(tag);added=true;}if(added){paintTags();changed();}return added;}
  function removeTag(tag){if(!tagList.includes(tag))return;tagList=tagList.filter(x=>x!==tag);paintTags();changed();}
  // 输入框里还没确认的那一个：确认成小块（输入到一半就离开时，保存时也会算上）。
  function commitTagInput(){const value=tags.value;tags.value='';if(splitTags(value).length)addTags(value);else if(value)changed();}
  function splitTagInput(){if(!/[,，\n]/.test(tags.value))return;const parts=tags.value.split(/[,，\n]/),rest=parts.pop();tags.value=rest.replace(/^\s+/,'');addTags(parts.join(','));}
  tags.addEventListener('input',event=>{if(!event.isComposing)splitTagInput();});
  tags.addEventListener('compositionend',()=>win.setTimeout(splitTagInput,0));
  tagBox.addEventListener('mousedown',event=>{if(event.target===tagBox||event.target===tagChips){event.preventDefault();tags.focus();}});
  // 候选：输入分类或标签时列出已有的名字（用得多的在前，右边是条数），点选，或用 ↑↓ 加回车。浮在输入框上方，手机键盘弹出时也看得见。
  function attachSuggest(input,kind,pick){
   const listbox=node('div','memo-suggest'),id='memo-suggest-'+kind+'-'+Math.random().toString(36).slice(2);listbox.id=id;listbox.setAttribute('role','listbox');listbox.setAttribute('aria-label',kind==='tag'?T('已有标签'):T('已有分类'));listbox.hidden=true;
   input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');input.setAttribute('aria-controls',id);input.autocomplete='off';
   // 刚点进输入框时列出全部（方便换一个），开始输入后才按输入的字筛选。
   let items=[],index=-1,typed=false;
   function close(){listbox.hidden=true;listbox.replaceChildren();items=[];index=-1;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');}
   function mark(){[...listbox.children].forEach((el,i)=>{el.classList.toggle('is-active',i===index);el.setAttribute('aria-selected',String(i===index));});const el=listbox.children[index];if(el){input.setAttribute('aria-activedescendant',el.id);el.scrollIntoView?.({block:'nearest'});}else input.removeAttribute('aria-activedescendant');}
   function open(){
    if(input.disabled||doc.activeElement!==input){close();return;}
    const current=input.value.trim(),query=typed?current.toLocaleLowerCase():'';
    items=byUse(labelCounts(kind)).filter(([name])=>(kind!=='tag'||!tagList.includes(name))&&name!==current&&(!query||name.toLocaleLowerCase().includes(query))).slice(0,8);
    listbox.replaceChildren();index=-1;
    if(!items.length){close();return;}
    items.forEach(([name,n],i)=>{const el=node('div','memo-suggest-item');el.id=id+'-'+i;el.setAttribute('role','option');el.setAttribute('aria-selected','false');el.append(node('span','',kind==='tag'?'#'+name:name),node('small','',String(n)));
     el.addEventListener('pointerdown',event=>event.preventDefault());el.addEventListener('mousedown',event=>event.preventDefault());el.addEventListener('click',()=>choose(i));listbox.append(el);});
    listbox.hidden=false;input.setAttribute('aria-expanded','true');
   }
   function choose(i){const item=items[i];if(!item)return false;close();pick(item[0]);if(kind==='tag')open();return true;}
   function key(event){
    if(event.isComposing||event.keyCode===229)return false;
    flush();
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){if(listbox.hidden)open();if(!items.length)return false;event.preventDefault();index=event.key==='ArrowDown'?(index+1)%items.length:index<=0?items.length-1:index-1;mark();return true;}
    if(event.key==='Enter'&&!listbox.hidden&&index>=0){event.preventDefault();return choose(index);}
    if(event.key==='Escape'&&!listbox.hidden){event.preventDefault();event.stopPropagation();close();return true;}
    return false;
   }
   // 输入后候选晚一拍刷新（等输入框自己的处理做完）。刷新还没发生就按了方向键或回车时先补上这次刷新，
   // 否则刚选中的那一项会被随后的刷新清掉，回车填进去的就成了输入的半截字。
   let pending=0;
   const flush=()=>{if(!pending)return;win.clearTimeout(pending);pending=0;open();};
   input.addEventListener('focus',()=>{typed=false;open();});input.addEventListener('input',()=>{typed=true;win.clearTimeout(pending);pending=win.setTimeout(()=>{pending=0;open();},0);});input.addEventListener('blur',()=>{win.clearTimeout(pending);pending=0;close();});
   return{listbox,open,close,key};
  }
  const categorySuggest=attachSuggest(category,'category',name=>{category.value=name;changed();});
  const tagSuggest=attachSuggest(tags,'tag',name=>{tags.value='';addTags(name);});
  category.addEventListener('keydown',event=>{categorySuggest.key(event);});
  tags.addEventListener('keydown',event=>{
   if(tagSuggest.key(event)||event.isComposing||event.keyCode===229)return;
   if(event.key==='Enter'){if(tags.value.trim()){event.preventDefault();commitTagInput();tagSuggest.open();}return;}
   if(event.key==='Backspace'&&!tags.value&&tagList.length){event.preventDefault();removeTag(tagList[tagList.length-1]);}
  });
  tags.addEventListener('blur',()=>{if(!composing)commitTagInput();});
  const categoryBox=node('div','memo-combo');categoryBox.append(category,categorySuggest.listbox);tagBox.append(tagSuggest.listbox);
  // 字段名用普通文字（不用 label 包住）：标签小块里有按钮，包在 label 里点字段名会误点到按钮。
  const field=(text,control,input)=>{const el=node('div','memo-field'),name=node('span','memo-field-label',text);el.append(name,control);name.addEventListener('mousedown',event=>{event.preventDefault();input.focus();});return el;};
  metadata.append(field(T('分类'),categoryBox,category),field(T('标签'),tagBox,tags));
  const bottom=node('footer','memo-editor-footer'),dates=node('span'),count=node('span');bottom.append(dates,count);
  const trashBar=node('div','memo-trash-bar');trashBar.hidden=true;const trashActions=node('div','memo-trash-actions');trashActions.append(button(T('彻底删除'),()=>purgeNotes([active?.id]),'memo-danger'),button(T('恢复笔记'),()=>restoreNote(),'memo-primary'));trashBar.append(node('span','',T('这条笔记在回收站里，仍可直接编辑；恢复后回到列表。')),trashActions);
  // 阅读区：排版好的正文，和日记阅读页用同一个排版函数（ChronicleDiaryReader.article），字号、间距、标签样式一致。
  const reading=node('div','memo-reading');reading.hidden=true;
  writingArea.append(editorBar,banner,errorBar,reading,title,bodyArea,indentTools,metadata,bottom,trashBar);editor.append(empty,writingArea);host.replaceChildren(sidebar,editor);
  const editingParts=[title,bodyArea,indentTools,metadata,bottom];
  if(page){page.host.setAttribute('role','dialog');page.host.setAttribute('aria-label',T('笔记'));page.host.append(pageBar.bar,page.body);options.pageMount.append(page.host);root.ChronicleMotion?.watch?.(page.host);}
  // 手机窄屏：右侧这一栏整个搬进整屏页（列表留在原处，页面从它上面推进来）；展开成宽屏（折叠屏内屏）时搬回双栏。
  // 搬动会让正在输入的文本框失去焦点、滚动位置归零：搬完后原样放回，折叠屏开合不打断输入（焦点、选区、滚动位置都保留）。
  function placeDetail(){
   restoreListPosition();
   if(!page)return;const paged=narrow(),parent=paged?page.body:host,moving=editor.parentNode!==parent;
   const current=moving&&doc.activeElement&&editor.contains(doc.activeElement)?doc.activeElement:null;
   const focused=current?.closest?.('.cmd-live')?.chronicleSource||current,top=writingArea.scrollTop;let range=null;
   if(focused){try{if(typeof focused.selectionStart==='number')range=[focused.selectionStart,focused.selectionEnd,focused.selectionDirection||'none'];}catch(_){/* 这种输入框没有选区 */}}
   if(moving)parent.append(editor);
   host.classList.toggle('has-page',paged);syncPage();
   if(!moving)return;
   writingArea.scrollTop=top;
   if(focused){focused.focus({preventScroll:true});if(range){try{focused.setSelectionRange(range[0],range[1],range[2]);}catch(_){/* 同上 */}}}
  }
  let shown=true;
  function syncPage(){if(page)page.host.classList.toggle('show',shown&&narrow()&&host.dataset.mode!=='list');}
  const overlayParent=()=>page&&page.host.classList.contains('show')?page.body:host;
  function setMode(next){
   const previous=host.dataset.mode,editing=next==='editor';
   if(next!==previous)rememberListPosition();
   host.dataset.mode=next;
   reading.hidden=next!=='reader';for(const part of editingParts)part.hidden=!editing;
   if(next==='reader')paintReader();
   if(previous!==next){writingArea.scrollTop=0;if(editing)markdown?.refresh();else emojiPicker?.close();}
   paintBars();syncPage();
   if(next==='list')restoreListPosition();
  }
  function paintReader(){
   if(!active)return;
   const value=snapshot(),stamps=T('创建 {time}',{time:stamp(active.createdAt||Date.now())})+(active.updatedAt?' · '+T('修改 {time}',{time:stamp(active.updatedAt)}):''),images=Images?Images.idsIn(value.body).length:0;
   const words=Array.from(Images?Images.strip(value.body,''):value.body).length;
   const view={title:value.title,date:'',pinned:value.pinned,category:value.category,tags:value.tags,body:value.body,format:'markdown',breaks:true,attachments:Images?.attachmentsFor(value.body)||[],getMedia:getMedia?mediaProxy:undefined,
    meta:[listStamp(active.updatedAt||active.createdAt),words?T('{n} 字',{n:words.toLocaleString(locale())}):'',images?T('{n} 张图片',{n:images}):''],stamps,emptyText:T('这条笔记还没有内容。')};
   if(Reader?.article)reading.replaceChildren(Reader.article(doc,view));else{const fallback=node('article','diary-reader-article');fallback.append(node('h2','diary-reader-title',value.title||T('无标题')),node('div','diary-reader-text',value.body));reading.replaceChildren(fallback);}
  }
  function startEditing(){if(!active)return;returnTo='reader';setMode('editor');if(!touchDevice())(flow?.active?flow.activeTextarea()||title:body).focus({preventScroll:true});}
  // 结束编辑：先保存；没保存成功就留在编辑页。新建后什么都没写的那一条没有可看的内容，直接放弃。
  async function finishEditing(){
   if(host.dataset.mode!=='editor')return true;
   if(!await flush())return false;
   if(active&&!active.revision){active=null;dirty=false;writingArea.hidden=true;empty.hidden=false;setMode('list');renderList();if(!narrow()){const first=visibleIds()[0];if(first)await openNote(first);}return true;}
   doc.activeElement?.blur?.();setMode(returnTo==='list'&&narrow()?'list':'reader');return true;
  }
  async function goBack(){if(host.dataset.mode==='editor')return finishEditing();if(await flush()){setMode('list');doc.activeElement?.blur?.();}return true;}
  // 附件库里已有的描述优先；只有编号时也能按编号下载，不覆盖已有描述。
  const mediaProxy=async()=>{const media=await getMedia?.();return media?{urlForAttachment:async(meta,opts)=>media.urlForAttachment((await media.metadataFor?.(meta.id))||meta,opts)}:null;};
  const flow=Images&&getMedia?Images.createFlow({body,host:flowHost,getMedia,notice:(text,kind)=>imageNotice(text,kind)}):null;
  const markdown=root.ChronicleMarkdownEditor?.attach({textarea:body,enabled:true,getTarget:()=>flow?.activeTextarea()||body});
  const unbindIndent=root.ChronicleTextIndent?.bind(body);
  (body.closest('.chronicle-md-editor')?.querySelector('.cmd-panes')||bodyArea).append(flowHost);
  const emojiPicker=root.ChronicleEmojiPicker?.attach({textarea:body,button:emoji,target:()=>flow?.activeTextarea()});
  // 触屏上工具条只在编辑正文时显示：正文（或图文编辑里的某一段）有焦点，或正在点工具条、表情面板。
  const stopTools=tools?.trackFocus(writingArea,current=>current===body||flowHost.contains(current)||Boolean(current?.closest?.('.cmd-live')));
  function imageNotice(text,kind){if(kind==='progress'){for(const item of bars)item.state.textContent=text;return;}if(text)notice(text,'image');}
  // 有图片时直接编辑每张图片前后的段落，工具栏使用当前光标所在段。
  function syncFlow(force=false){
   if(!flow)return;const on=Images.has(body.value);
   bodyArea.classList.toggle('is-flow',on);
   if(on!==flow.active||(on&&force)){
    flow.setActive(on,body.value);
    if(!on)markdown?.refresh();
   }
  }
  async function insertImages(files){
   files=[...files].filter(file=>/^image\//.test(file.type));if(!files.length||!active||!flow)return;
   if(!flow.active){const range={start:body.selectionStart,end:body.selectionEnd};bodyArea.classList.add('is-flow');flow.setActive(true,body.value);const ids=await flow.insertImages(files,{index:0,start:range.start,end:range.end});if(!ids.length)syncFlow();return;}
   await flow.insertImages(files);
  }
  body.addEventListener('paste',event=>{const files=Images?.imageFiles(event.clipboardData)||[];if(!files.length||!flow)return;event.preventDefault();insertImages(files);});
  bodyArea.addEventListener('dragover',event=>{if(flow&&[...(event.dataTransfer?.items||[])].some(item=>item.kind==='file')){event.preventDefault();event.dataTransfer.dropEffect='copy';}});
  bodyArea.addEventListener('drop',event=>{const files=Images?.imageFiles(event.dataTransfer)||[];if(!files.length||!flow)return;event.preventDefault();insertImages(files);});
  // 图片删光后回到普通文本框；在普通文本框里粘出图片标记时切到图文编辑。
  body.addEventListener('input',()=>{if(!flow)return;const want=Images.has(body.value);if(want!==flow.active){const caret=body.selectionEnd;syncFlow();if(!want){body.focus({preventScroll:true});body.setSelectionRange(caret,caret);}}});
  function setState(text){for(const item of bars){item.state.textContent=text;item.state.dataset.state=failed?'error':dirty?'pending':'saved';}}
  function notice(text,kind='error'){if(writingArea.hidden||kind==='load')reportList(text,()=>refresh());else{errorBar.hidden=false;errorText.textContent=text;retry.hidden=kind!=='error';}}
  function snapshot(){return{id:active.id,...(!active.revision&&active.folderId?{folderId:active.folderId}:{}),title:title.value,body:body.value,format:'markdown',category:category.value.trim(),tags:[...new Set([...tagList,...splitTags(tags.value)])],pinned:Boolean(active.pinned),baseRevision:active.revision||undefined};}
  function countText(){const images=Images?Images.idsIn(body.value).length:0;count.textContent=T('{n} 字',{n:Array.from(Images?Images.strip(body.value,''):body.value).length.toLocaleString(locale())})+(images?' · '+T('{n} 张图片',{n:images}):'');}
  function currentDraft(){const savedAt=Math.max(Date.now(),lastDraftAt+1);lastDraftAt=savedAt;return{...snapshot(),savedAt};}
  async function persistDraft(value){if(!value||disposed)return;try{await adapter.saveDraft?.(value);}catch(_){notice(T('草稿暂未保存到本机，请保持此页面并重试。'));}}
  function changed(){if(!active)return;serial++;dirty=true;failed=false;errorBar.hidden=true;saveCopy.hidden=true;setState(T('尚未保存'));countText();clearTimeout(saveTimer);clearTimeout(draftTimer);if(!composing){draftTimer=setTimeout(()=>persistDraft(currentDraft()),250);saveTimer=setTimeout(()=>flush(),750);}}
  for(const input of [title,body,category,tags])input.addEventListener('input',changed);
  for(const input of [body,title,category,tags]){input.addEventListener('compositionstart',()=>{composing=true;clearTimeout(saveTimer);clearTimeout(draftTimer);});input.addEventListener('compositionend',()=>{composing=false;changed();});}
  async function flush(){
   clearTimeout(saveTimer);clearTimeout(draftTimer);
   if(writing)return writing;
   if(!active||!dirty)return true;
   if(composing){notice(T('请先完成当前输入，再离开笔记。'));return false;}
   writing=(async()=>{
    while(active&&dirty){
     const revisionSerial=serial,value=snapshot(),draft=currentDraft();setState(T('正在保存…'));await persistDraft(draft);
     try{
      const saved=await adapter.save(value);if(!saved||!saved.id||!saved.revision)throw new Error('Save did not acknowledge a revision');
      // A late save acknowledgement updates metadata only, never the live editor.
      const pendingPinned=active.pinned;dirty=serial!==revisionSerial;active={...active,...saved,...(dirty?{pinned:pendingPinned}:{})};remoteRevision='';failed=false;errorBar.hidden=true;
      if(!dirty){await adapter.clearDraft?.({id:value.id,savedAt:draft.savedAt});setState(T('已保存到本机'));}else setState(T('尚未保存'));
      renderMeta();renderBanner();paintBars();if(host.dataset.mode==='reader')paintReader();await refresh(false);
     }catch(_){failed=true;dirty=true;setState(T('保存未完成'));notice(T('保存未完成，输入仍保留在这里。请重试成功后再切换。'));saveCopy.hidden=false;return false;}
    }
    return true;
   })();
   const task=writing;try{return await task;}finally{if(writing===task)writing=null;}
  }
  function renderMeta(){dates.textContent=T('创建 {time}',{time:stamp(active?.createdAt||Date.now())})+(active?.updatedAt?' · '+T('修改 {time}',{time:stamp(active.updatedAt)}):'');countText();}
  function renderBanner(){const conflictCount=active?.conflicts?.length||0;banner.hidden=!conflictCount&&!remoteRevision;if(conflictCount){bannerText.textContent=T('还有 {n} 个其他版本，内容已保留，可查看后选择。',{n:conflictCount});bannerAction.textContent=T('查看版本');bannerAction.onclick=()=>showHistory(true);}else if(remoteRevision){bannerText.textContent=T('另一端已更新这篇笔记，当前输入保持不变。');bannerAction.textContent=dirty?T('查看其他版本'):T('载入更新');bannerAction.onclick=dirty?()=>showHistory(true):()=>openNote(active.id,true);}}
  // nextMode：'reader' 先看、'editor' 直接编辑；不给就保持现在的页面（同一条重新载入、恢复版本等）。
  function renderSelected(value,nextMode,selectionOnly=false){
   const readerTop=active?.id===value.id && host.dataset.mode==='reader'?writingArea.scrollTop:0;
   active=copy(value);dirty=false;failed=false;serial=0;remoteRevision='';errorBar.hidden=true;
   title.value=value.title||'';
   // 读取只解释原文，既有记录等到实际修改保存后再更新格式标记。
   body.value=value.body||'';
   category.value=value.category||'';tagList=[...new Set(value.tags||[])];tags.value='';categorySuggest.close();tagSuggest.close();
   const deleted=Boolean(value.deletedAt);for(const input of [title,body,category,tags])input.disabled=false;tools?.setDisabled(false);paintTags();
   markdown?.setReadOnly(false);markdown?.refresh();syncFlow(true);trashBar.hidden=!deleted;empty.hidden=true;writingArea.hidden=false;setMode(nextMode||host.dataset.mode);setState(deleted?T('回收站中的笔记 · 已保存'):T('已保存到本机'));renderMeta();renderBanner();
   if(host.dataset.mode==='reader')writingArea.scrollTop=readerTop;
   // 普通点击只变更选中态，保留原列表节点、滚动条、焦点和正在发生的触控惯性。
   if(selectionOnly){
    for(const card of list.querySelectorAll('.memo-note-card'))card.setAttribute('aria-current',String(card.dataset.id===value.id));
   }else renderList();
  }
  async function openNote(id,reload=false,fromRefresh=0){
   // 正在编辑的就是这一条：留在编辑页。其余情况都重新读一遍再进阅读页（同一条重新载入时保持现在的页面）。
   if(active?.id===id&&!reload&&host.dataset.mode==='editor')return true;
   if(!await flush())return false;
   try{
    const value=await adapter.get(id);
    if(disposed||dirty||writing||(fromRefresh&&fromRefresh!==refreshRequest))return false;
    if(!value){notice(T('此笔记暂时无法读取，请刷新后重试。'));return false;}
    const keep=reload&&active?.id===id;
    if(reload||active?.id!==id||active.revision!==value.revision||host.dataset.mode!=='reader')
     renderSelected(value,keep?host.dataset.mode:'reader',true);
    const draft=await adapter.getDraft?.(id);if(draft&&active?.id===id&&!dirty)showDraft(draft);
    return true;
   }catch(_){notice(T('笔记暂时无法读取，当前内容保持不变。'));return false;}
  }
  function showDraft(draft){banner.hidden=false;bannerText.textContent=T('这篇笔记有尚未提交的本机草稿。');bannerAction.textContent=T('恢复草稿');bannerAction.onclick=()=>{if(host.dataset.mode!=='editor')returnTo='reader';renderSelected({...active,...draft,revision:draft.baseRevision||active?.revision,createdAt:active?.createdAt||draft.savedAt},'editor');changed();};}
  async function newNote(){if(!await flush())return false;
   folders?.leaveSelection();
   keyword='';
   if(folders){labelFilter.category='';labelFilter.tag='';}
   if(scope.value!=='active'){scope.value='active';paintViewButton();}
   returnTo='list';renderSelected({folderId:folders?.current||'',id:win.crypto?.randomUUID?.()||'memo-'+Date.now()+'-'+Math.random().toString(36).slice(2),title:'',body:'',format:'markdown',category:'',tags:[],pinned:false,createdAt:Date.now(),updatedAt:0},'editor');setState(T('写下内容后自动保存'));title.focus({preventScroll:true});return true;}
  const hasPosition=n=>typeof n.position==='number'&&Number.isFinite(n.position);
  const titleKey=n=>String(n.title||'').trim();
  function compareBy(mode,a,b){
   if(mode==='updated-asc')return Number(a.updatedAt)-Number(b.updatedAt);
   if(mode==='created-desc')return Number(b.createdAt)-Number(a.createdAt);
   if(mode==='created-asc')return Number(a.createdAt)-Number(b.createdAt);
   if(mode==='title'){const x=titleKey(a),y=titleKey(b);if(!x!==!y)return x?-1:1;return x.localeCompare(y,locale())||Number(b.updatedAt)-Number(a.updatedAt);}
   if(mode==='manual'){const x=hasPosition(a),y=hasPosition(b);if(x!==y)return x?1:-1;if(!x)return Number(b.updatedAt)-Number(a.updatedAt);return a.position-b.position;}
   return Number(b.updatedAt)-Number(a.updatedAt);
  }
  // 置顶的始终在前；灵活排序里还没排过的（如新建的）放在最上面。回收站里灵活排序按修改时间。
  function sortNotes(items,trash=false){const mode=trash&&sortChoice.value==='manual'?'updated-desc':sortChoice.value;return items.sort((a,b)=>Number(Boolean(b.pinned))-Number(Boolean(a.pinned))||compareBy(mode,a,b)||String(a.id).localeCompare(String(b.id)));}
  // ---- 拖动调整顺序：电脑按住鼠标拖，手机长按后移动手指；放下后自动改为“灵活排序”。搜索、回收站、其他版本里不能拖。 ----
  let drag=null,suppressClickUntil=0;
  const canReorder=()=>!folders?.selecting&&!keyword&&scope.value!=='trash'&&scope.value!=='conflicts';
  const groupCards=card=>[...list.querySelectorAll('.memo-note-card')].filter(item=>item.dataset.pinned===card.dataset.pinned);
  // 拖动期间不搬动任何列表节点。浮签在视口中跟手，插入位置只按原有行的中点计算；
  // 读到的坐标不受让位动画影响，跨过长短不一的卡片也不会来回跳动。
  function startDrag(card,x,y){
   if(drag||!canReorder()||!card.isConnected)return false;
   const group=groupCards(card),home=group.indexOf(card),box=list.getBoundingClientRect();
   if(home<0)return false;
   const others=group.filter(item=>item!==card).map(item=>{
    const r=item.getBoundingClientRect();
    return {item,mid:r.top+r.height/2-box.top+list.scrollTop};
   });
   const preview=node('div','memo-drag-preview');
   preview.setAttribute('aria-hidden','true');
   preview.append(node('span','',card.querySelector('strong').textContent));
   doc.body.append(preview);
   const id=card.dataset.id;
   drag={card,id,from:folders?.location(id),others,home,slot:home,x,y,preview,
    width:preview.offsetWidth,height:preview.offsetHeight,frame:0,lastFrame:0};
   card.classList.add('is-dragging');list.classList.add('is-reordering');card.setAttribute('aria-grabbed','true');
   win.addEventListener('blur',cancelDrag);win.addEventListener('resize',cancelDrag);
   list.addEventListener('scroll',scheduleDrag,{passive:true});
   return true;
  }
  function showSlot(slot,target){
   if(drag.target!==target){
    drag.target?.classList.remove('is-drop-target');
    drag.target=target;target?.classList.add('is-drop-target');
    drag.preview.classList.toggle('is-over-folder',Boolean(target));
   }
   if(drag.slot===slot)return;
   drag.before?.classList.remove('memo-insert-before');
   drag.after?.classList.remove('memo-insert-after');
   drag.slot=slot;
   const changed=slot!==drag.home;
   drag.before=changed?drag.others[slot]?.item:null;
   drag.after=changed?drag.others[slot-1]?.item:null;
   drag.before?.classList.add('memo-insert-before');
   drag.after?.classList.add('memo-insert-after');
  }
  function updateDropTarget(box){
   const {id,x,y,home,others}=drag,target=folders?.dropTarget(x,y,id);
   // 文件夹与面包屑优先。拖出列表（如阅读区）即取消排序预览。
   if(target||x<box.left||x>box.right||y<box.top||y>box.bottom){showSlot(home,target);return;}
   const position=y-box.top+list.scrollTop;
   let slot=drag.slot;
   // 在中线两侧留几像素的缓冲，避免手指轻微抖动造成目标闪烁。
   while(slot<others.length&&position>others[slot].mid+3)slot++;
   while(slot>0&&position<others[slot-1].mid-3)slot--;
   showSlot(slot,null);
  }
  function scheduleDrag(){
   if(drag&&!drag.frame)drag.frame=win.requestAnimationFrame(paintDrag);
  }
  function paintDrag(now){
   if(!drag)return;
   drag.frame=0;
   const {x,y,width,height,preview,lastFrame}=drag,box=list.getBoundingClientRect();
   if(!box.height){cancelDrag();return;}
   const left=Math.max(6,Math.min(x-width/2,win.innerWidth-width-6));
   const top=Math.max(6,Math.min(y-height-14,win.innerHeight-height-6));
   preview.style.transform='translate3d('+left+'px,'+top+'px,0)';
   updateDropTarget(box);
   // 文件夹上方只留 12px 的滚动热区。停在行内保持落点，贴边能继续越过多行目录。
   if(x>=box.left&&x<=box.right&&y>=box.top&&y<=box.bottom){
    const edge=Math.min(drag.target?12:58,box.height/4);
    const amount=Math.max(0,1-(box.bottom-y)/edge)-Math.max(0,1-(y-box.top)/edge);
    if(amount){
     const before=list.scrollTop,elapsed=lastFrame?Math.min(32,now-lastFrame):16;
     list.scrollTop+=Math.sign(amount)*Math.ceil(0.85*elapsed*amount*amount);
     if(list.scrollTop!==before){drag.lastFrame=now;scheduleDrag();return;}
    }
   }
   drag.lastFrame=0;
  }
  function moveDrag(event){
   if(!drag)return;
   drag.x=event.clientX;drag.y=event.clientY;scheduleDrag();
  }
  function cancelDrag(){endDrag(false);}
  function endDrag(commit=true,event){
   if(!drag)return;
   if(commit){
    if(event){drag.x=event.clientX;drag.y=event.clientY;}
    updateDropTarget(list.getBoundingClientRect());
   }
   const {card,id,home,slot,others,from,preview,frame,target,pendingRender}=drag;
   win.cancelAnimationFrame(frame);
   win.removeEventListener('blur',cancelDrag);win.removeEventListener('resize',cancelDrag);
   list.removeEventListener('scroll',scheduleDrag);
   drag.cleanup?.();showSlot(home,null);drag=null;
   preview.remove();card.classList.remove('is-dragging');list.classList.remove('is-reordering');
   card.removeAttribute('aria-grabbed');suppressClickUntil=Date.now()+450;
   const live=notes.find(n=>n.id===id&&!n.deletedAt);
   if(!commit||!canReorder()||!live||String(Boolean(live.pinned))!==card.dataset.pinned||from!==folders?.location(id)){
    if(pendingRender&&!disposed)renderList();return;
   }
   if(target){
    card.classList.add('memo-drop-pending');
    folders.drop(id,target.dataset.dropFolder).finally(()=>card.classList.remove('memo-drop-pending'));
    return;
   }
   if(home===slot){if(pendingRender)renderList();return;}
   const group=others.map(({item})=>item.dataset.id);
   group.splice(slot,0,id);applyOrder(id,group);
  }
  /** 把 id 放到 group（同组、当前可见的顺序）里它现在的位置：第一次拖动或有备忘录还没排过时，按眼前的顺序给全部备忘录编号。 */
  async function applyOrder(id,group){
   const live=notes.filter(n=>!n.deletedAt),index=group.indexOf(id),prevId=group[index-1],nextId=group[index+1];
   const byId=new Map(live.map(n=>[n.id,n]));if(!byId.has(id))return;
   const full=sortNotes(live.slice()).map(n=>n.id).filter(value=>value!==id);
   const at=prevId&&full.includes(prevId)?full.indexOf(prevId)+1:nextId&&full.includes(nextId)?full.indexOf(nextId):full.findIndex(value=>Boolean(byId.get(value).pinned)===Boolean(byId.get(id).pinned));
   full.splice(at<0?full.length:at,0,id);
   let entries;
   const prev=prevId&&byId.get(prevId),next=nextId&&byId.get(nextId);
   if(sortChoice.value==='manual'&&live.every(hasPosition)){
    let pos=prev&&next?(prev.position+next.position)/2:prev?prev.position+1024:next?next.position-1024:0;
    const tooClose=prev&&next&&Math.abs(next.position-prev.position)<1e-6;
    entries=tooClose?null:[{id,pos}];
   }
   if(!entries)entries=full.map((value,i)=>({id:value,pos:(i+1)*1024}));
   for(const entry of entries){const item=byId.get(entry.id);if(item)item.position=entry.pos;}
   if(sortChoice.value!=='manual'){sortChoice.value='manual';saveSort('manual');paintViewButton();}
   // 松手后才重排，其他卡片从原位置平滑补位，被拖动项在落点出现。
   const animate=!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
   const positions=animate&&new Map([...list.querySelectorAll('.memo-note-card')].map(item=>[item.dataset.id,item.getBoundingClientRect().top]));
   renderList();
   if(animate){
    const shifts=[...list.querySelectorAll('.memo-note-card')].map(item=>[item,positions.get(item.dataset.id)-item.getBoundingClientRect().top]);
    for(const [item,delta] of shifts){
     if(!delta)continue;
     const start=item.dataset.id===id?{opacity:.4}:{transform:'translateY('+delta+'px)'};
     item.animate?.([start,{opacity:1,transform:'none'}],{duration:170,easing:'cubic-bezier(.2,.8,.3,1)'});
    }
   }
   try{await adapter.reorder?.(entries);}catch(_){notice(T('顺序没能保存，请重试。'));await refresh(false);}
  }
  function moveByKey(card,step){
   if(!canReorder())return;const group=groupCards(card).map(item=>item.dataset.id),index=group.indexOf(card.dataset.id),target=index+step;
   if(target<0||target>=group.length)return;group.splice(index,1);group.splice(target,0,card.dataset.id);
   applyOrder(card.dataset.id,group).then(()=>list.querySelector('.memo-note-card[data-id="'+(win.CSS?.escape?win.CSS.escape(card.dataset.id):card.dataset.id)+'"]')?.focus());
  }
  // 快速横划仍交给工作区换页；鼠标按住片刻或已经开始拖动后，可任意改变方向。
  list.addEventListener('pointerdown',event=>{
   if(event.pointerType!=='mouse'||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||drag||!canReorder())return;
   const card=event.target.closest?.('.memo-note-card');if(!card||!list.contains(card))return;
   const startX=event.clientX,startY=event.clientY,pointer=event.pointerId;
   const cleanup=()=>{
    win.removeEventListener('pointermove',move,true);win.removeEventListener('pointerup',up,true);
    win.removeEventListener('pointercancel',cancel,true);win.removeEventListener('blur',cancel);
   };
   const move=e=>{
    if(e.pointerId!==pointer)return;
    if(!drag){
     const dx=Math.abs(e.clientX-startX),dy=Math.abs(e.clientY-startY);
     if(Math.hypot(dx,dy)<6)return;
     if(dx>=dy*1.6&&e.timeStamp-event.timeStamp<260){if(dx>=10)cleanup();return;}
     if(!startDrag(card,startX,startY)){cleanup();return;}
     drag.cleanup=cleanup;
    }
    e.preventDefault();moveDrag(e);
   };
   const up=e=>{if(e.pointerId!==pointer)return;cleanup();endDrag(true,e);};
   const cancel=e=>{if(e.pointerId!=null&&e.pointerId!==pointer)return;cleanup();cancelDrag();};
   win.addEventListener('pointermove',move,true);win.addEventListener('pointerup',up,true);
   win.addEventListener('pointercancel',cancel,true);win.addEventListener('blur',cancel);
  });
  // 只拦截松手补发的 click，不拦下一次真实点按。
  host.addEventListener('pointerdown',()=>{suppressClickUntil=0;},true);
  host.addEventListener('click',event=>{
   if(Date.now()<suppressClickUntil&&event.target.closest?.('.memo-note-card,[data-drop-folder]')){
    event.preventDefault();event.stopImmediatePropagation();suppressClickUntil=0;
   }
  },true);
  // 键盘：Alt + ↑/↓ 调整顺序。
  list.addEventListener('keydown',event=>{const card=event.target.closest?.('.memo-note-card');if(!card||!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();moveByKey(card,event.key==='ArrowUp'?-1:1);});
  const cardSummaries=new WeakMap();
  function cardSummary(item){
   const cached=cardSummaries.get(item);
   if(cached&&cached.body===item.body)return cached.text;
   const raw=Images?Images.strip(item.body,T('[图片]')):String(item.body||'');
   const text=(root.ChronicleDiaryMarkdown?.summary?.(raw.slice(0,1024),'markdown',150)??raw.replace(/\s+/g,' ').slice(0,150))||T('空白笔记');
   cardSummaries.set(item,{body:item.body,text});return text;
  }
  function renderList(){
   // 拖动中不重画（同步刷新会换掉正在拖的卡片）；放下后会再画一次。
   if(drag){drag.pendingRender=true;return;}
   rememberListPosition();
   // 筛选的分类或标签已经没有备忘录在用（改名、删除或别的设备改了）：回到全部。
   if(labelFilter.category&&labelFilter.category!==NONE&&!labelCounts('category').has(labelFilter.category))labelFilter.category='';
   if(labelFilter.tag&&!labelCounts('tag').has(labelFilter.tag))labelFilter.tag='';
   paintLabelButton();
   listTitle.hidden=Boolean(keyword);clearSearch.hidden=!keyword;
   keywordLabel.textContent=keyword;clearSearch.title=keyword;paintViewButton();
   const query=keyword.toLowerCase(),scopeValue=scope.value;let selected=notes.filter(n=>scopeValue==='trash'?n.deletedAt:!n.deletedAt);
   // 搜索和筛选覆盖所有目录，并标出所在路径。普通浏览只显示当前目录下的内容。
   const filtered=Boolean(labelFilter.category||labelFilter.tag);
   const browsing=folders&&scopeValue==='active'&&!query&&!filtered;
   if(browsing)selected=selected.filter(n=>folders.location(n.id)===folders.current);
   if(scopeValue==='pinned')selected=selected.filter(n=>n.pinned);if(scopeValue==='conflicts')selected=selected.filter(n=>n.conflicts?.length);
   if(labelFilter.category)selected=selected.filter(n=>labelFilter.category===NONE?!n.category:n.category===labelFilter.category);
   if(labelFilter.tag)selected=selected.filter(n=>(n.tags||[]).includes(labelFilter.tag));
   if(query)selected=selected.filter(n=>root.ChronicleMemoModel.searchSnippet(n,query)!==null);
   sortNotes(selected,scopeValue==='trash');
   list.replaceChildren();
   folders?.render(selected,query,scopeValue,filtered);
   if(scopeValue==='conflicts')list.append(node('p','memo-conflict-hint',T('同一条笔记在同步前被分别修改，多个版本都已保留。打开后可查看并选择要保留的内容。')));
   if(!query&&scopeValue==='active'&&!filtered)for(const draft of drafts.filter(d=>!notes.some(n=>n.id===d.id)&&(!browsing||folders.draftLocation(d)===folders.current))){const item=button(T('未提交草稿 · {title}',{title:draft.title||T('无标题')}),async()=>{if(!await flush())return;returnTo='list';renderSelected({...draft,revision:draft.baseRevision,createdAt:draft.savedAt},'editor');changed();},'memo-draft-card');item.setAttribute('role','listitem');list.append(item);}
   for(const item of selected.slice(0,limit)){const card=button('',event=>{
     if(!item.deletedAt&&folders?.pick(event,item.id))return;
     openNote(item.id);
    },'memo-note-card');card.setAttribute('role','listitem');card.setAttribute('aria-label',item.pinned?T('置顶 · {title}',{title:item.title||T('无标题')}):item.title||T('无标题'));card.setAttribute('aria-current',String(active?.id===item.id));card.dataset.id=item.id;card.dataset.pinned=Boolean(item.pinned);const head=node('div','memo-note-card-head');head.append(node('strong','',item.title||T('无标题')));if(item.pinned)head.append(node('span','memo-pin',T('置顶',null,'state')));card.append(head,node('p','memo-snippet',cardSummary(item)));const meta=node('div','memo-note-card-meta');meta.append(node('time','',listStamp(item.updatedAt||item.createdAt)));if(item.category)meta.append(node('span','memo-card-category',item.category));const cardTags=item.tags||[];for(const tag of cardTags.slice(0,3))meta.append(node('span','memo-card-tag','#'+tag));if(cardTags.length>3)meta.append(node('span','memo-card-tag','+'+(cardTags.length-3)));if(item.conflicts?.length)meta.append(node('span','memo-conflict-badge',T('其他版本 {n}',{n:item.conflicts.length})));card.append(meta);folders?.decorate(card,item,!browsing);if(contextMenu&&!folders?.selecting)contextMenu.bind(card,()=>cardMenu(item),{label:T('笔记操作'),title:()=>item.title||T('无标题'),drag:{start:info=>startDrag(card,info.x,info.y),move:moveDrag,end:event=>endDrag(true,event),cancel:cancelDrag}});list.append(card);}
   if(scopeValue==='conflicts'&&!selected.length)list.append(node('p','memo-list-empty',T('没有版本冲突')));
   if(!list.childElementCount)list.append(node('p','memo-list-empty',query||labelFilter.category||labelFilter.tag?T('没有找到相关笔记'):scopeValue==='trash'?T('回收站是空的'):browsing&&folders.current?T('这个文件夹是空的'):T('还没有笔记，从一段文字开始。')));
   total.textContent=T('{n} 条',{n:selected.length},'memo');more.hidden=selected.length<=limit;emptyTrash.hidden=!(scopeValue==='trash'&&notes.some(n=>n.deletedAt)&&adapter.emptyTrash);
   restoreListPosition();
  }
  function renderSync(value={}){
   syncError.hidden=(value.sync||value).status!=='error';
   syncError.textContent=syncError.hidden?'':T('同步出错，内容仍在本机。可以到菜单 → 同步检查设置后重试。');
  }
  async function refresh(autoOpen=true,showId=''){
   const request=++refreshRequest;
   try{
    const [values,localDrafts,currentStatus]=await Promise.all([
     adapter.list({includeDeleted:true,includeFolders:Boolean(folders)}),adapter.listDrafts?.()||[],adapter.status?.()||{}
    ]);
    if(disposed||request!==refreshRequest)return;
    notes=Array.isArray(values)?values:values?.notes||[];
    if(folders){
     folders.update(values.directory,notes);
     if(!folders.hasFolders&&scope.value==='all')scope.value='active';
     paintViewButton();
    }
    renderSync(currentStatus);listNotice.hidden=true;drafts=Array.isArray(localDrafts)?localDrafts:[];
    if(showId){
     // 与目录共用同一份快照。搜索后笔记可能已移动或删除，切换工作区时也可能尚未载入目录。
     const hit=notes.find(n=>n.id===showId&&n.deletedAt==null);
     if(!hit||!visible||dirty||writing||composing||drag)return false;
     resetBrowser(folders?.location(showId));setSidebarCollapsed(false);
     renderSelected(hit,'reader');
     const draft=drafts.find(item=>item.id===showId);if(draft)showDraft(draft);
     revealNote(showId);return true;
    }
    renderList();
    if(active){
     const latest=notes.find(n=>n.id===active.id);
     if(latest&&latest.revision!==active.revision){
      if(host.dataset.mode!=='editor'&&!dirty&&!writing)await openNote(active.id,true,request);
      else{remoteRevision=latest.revision;renderBanner();}
     }
    }else if(autoOpen&&!narrow()){
     const first=visibleIds()[0];if(first)await openNote(first,false,request);
    }
   }catch(_){notice(T('笔记列表暂时无法读取，请稍后重试。'),'load');}
  }
  function resetBrowser(id){
   folders?.setCurrent(id);scope.value='active';
   keyword='';labelFilter.category='';labelFilter.tag='';limit=80;resetListPosition();
  }
  function revealNote(id){
   if(!visibleIds().includes(id)){limit=notes.length;renderList();}
   list.querySelector('.memo-note-card[aria-current=true]')?.scrollIntoView({block:'nearest'});
  }
  async function openNoteById(id){
   if(!id||!await flush()||dirty||disposed||composing)return false;
   return Boolean(await refresh(false,id));
  }
  async function showSearchResults(query){
   if(!await flush()||dirty||disposed||composing)return false;
   resetBrowser(folders?.current);keyword=String(query||'').trim();setSidebarCollapsed(false);
   if(narrow())setMode('list');
   renderList();return true;
  }
  function leaveFolderDetail(){
   setSidebarCollapsed(false);
   active=null;writingArea.hidden=true;empty.hidden=false;setMode('list');renderList();
  }
  async function openFolder(id,showId){
   if(!await flush()||dirty||disposed)return false;
   resetBrowser(id);
   leaveFolderDetail();
   const first=showId||(!narrow()&&visibleIds()[0]);
   if(first)await openNote(first,true);
   if(showId)revealNote(showId);
   return true;
  }
  async function afterFolderChange(patch,result){
   const enteredParent=patch.type==='create'&&folders.current!==patch.parentId;
   if(patch.type==='create')resetBrowser(patch.parentId);
   await refresh(false);
   if(disposed)return;
   if(patch.type==='create'){
    list.querySelector('[data-folder-id="'+result.id+'"] .memo-folder-enter')?.scrollIntoView({block:'nearest'});
   }
   const movedActive=patch.type==='moveNotes'&&active&&patch.ids.includes(active.id);
   if((movedActive||enteredParent)&&!dirty&&!writing&&!visibleIds().includes(active?.id)){
    leaveFolderDetail();
    const first=visibleIds()[0];if(first&&!narrow())await openNote(first);
   }
  }
  async function afterBulk(action,result){
   await refresh(false);
   if(disposed||dirty||writing||!active||!result.changed.includes(active.id))return;
   const latest=notes.find(note=>note.id===active.id);
   if(!latest||latest.revision!==result.revisions[active.id])return;
   if(action==='trash'&&latest?.deletedAt){
    active=null;writingArea.hidden=true;empty.hidden=false;setMode('list');
    const next=visibleIds()[0];if(next&&!narrow())await openNote(next);
   }else if(host.dataset.mode==='editor'){
    // 置顶只更新版本信息，不重建当前的编辑器或选区。
    active=latest;remoteRevision='';renderBanner();paintBars();
   }
  }
  // 移入回收站、恢复都留在当前列表，不切换到回收站；编辑区改为显示列表里相邻的一条。
  function visibleIds(){return [...list.querySelectorAll('.memo-note-card')].map(card=>card.dataset.id);}
  async function leaveCurrent(id,ids){
   const index=ids.indexOf(id),next=ids.filter(value=>value!==id)[Math.max(0,Math.min(index,ids.length-2))];
   await refresh(false);
   if(active?.id!==id)return;
   if(next&&win.innerWidth>720&&visibleIds().includes(next)){await openNote(next,true);return;}
   active=null;dirty=false;writingArea.hidden=true;empty.hidden=false;setMode('list');renderList();
  }
  async function trashNote(id=active?.id){
   if(!id||!await flush())return;const ids=visibleIds();
   try{const current=active?.id===id?active:notes.find(n=>n.id===id);await adapter.trash({id,baseRevision:current?.revision});if(scope.value==='trash'){if(active?.id===id)renderSelected(await adapter.get(id));await refresh(false);}else await leaveCurrent(id,ids);}
   catch(_){notice(T('移入回收站未完成，原文仍保留。'));}
  }
  async function restoreNote(id=active?.id){
   if(!id||!await flush())return;const ids=visibleIds();
   try{const current=active?.id===id?active:notes.find(n=>n.id===id),value=await adapter.restore({id,baseRevision:current?.revision});if(scope.value==='trash'&&active?.id!==id){await refresh(false);return;}if(scope.value==='trash')await leaveCurrent(id,ids);else{renderSelected(value);await refresh(false);}}
   catch(_){notice(T('恢复未完成，请重试。'));}
  }
  // 彻底删除：二次确认；删除后无法恢复，并会同步到其他设备。
  async function purgeNotes(ids){
   ids=ids.filter(Boolean);if(!ids.length||!adapter.purge)return;
   // 先把正在写的内容落盘，避免删除后迟到的保存又写出一条新备忘录。
   if(!await flush())return;
   const target=notes.find(n=>n.id===ids[0]),name=(active?.id===ids[0]?title.value:target?.title)||T('无标题');
   if(!win.confirm(ids.length>1?T('彻底删除这 {n} 条笔记？删除后无法恢复，其他设备同步后也会删除。',{n:ids.length}):T('彻底删除「{name}」？正文和编辑历史都会删除，无法恢复，其他设备同步后也会删除。',{name:name.slice(0,40)})))return;
   if(ids.includes(active?.id)){clearTimeout(saveTimer);clearTimeout(draftTimer);dirty=false;}
   const listed=visibleIds();
   try{await adapter.purge({ids});if(ids.includes(active?.id))await leaveCurrent(active.id,listed);else await refresh(false);}
   catch(_){notice(T('彻底删除未完成，笔记仍在回收站。'));await refresh(false);}
  }
  async function emptyTrashNotes(){
   if(!await flush())return;const count=notes.filter(n=>n.deletedAt).length;if(!count||!adapter.emptyTrash)return;
   if(!win.confirm(T('清空回收站？其中 {n} 条笔记会被彻底删除，无法恢复，其他设备同步后也会删除。',{n:count})))return;
   if(active?.deletedAt){clearTimeout(saveTimer);clearTimeout(draftTimer);dirty=false;}
   try{await adapter.emptyTrash();if(active?.deletedAt){active=null;writingArea.hidden=true;empty.hidden=false;setMode('list');}await refresh(false);}
   catch(_){notice(T('清空回收站未完成，笔记仍保留。'));await refresh(false);}
  }
  // 关掉弹层：状态立即清掉，画面由 ChronicleMotion 多留一小会儿做退场（没有它或系统关了动画时立即移除）。
  const dismiss=el=>{if(!el)return;if(root.ChronicleMotion?.remove)root.ChronicleMotion.remove(el);else el.remove();};
  function closeHistory(){dismiss(historyOverlay);historyOverlay=null;}
  // ---- 管理分类和标签：改名（改成已有的名字就是合并）、删除。回收站里的一起改；备忘录本身不删。 ----
  let labelsOverlay=null;
  function closeLabels(){const opener=labelsOverlay?labelButton:null;dismiss(labelsOverlay);labelsOverlay=null;if(opener?.isConnected&&!writingArea.contains(doc.activeElement))opener.focus({preventScroll:true});}
  // 批量改过之后，正在看的这条如果被改到，就载入新版本（没有未保存的输入时）；手机上停在原来的页面。
  async function reloadActive(){if(!active||dirty||writing)return;try{const latest=await adapter.get(active.id);if(latest&&latest.revision!==active.revision)renderSelected(latest);}catch(_){/* 下次打开时再读 */}}
  function openLabelManager(){
   if(!adapter.relabel)return;closeLabels();
   labelsOverlay=node('section','memo-history-overlay memo-labels-overlay');labelsOverlay.setAttribute('role','dialog');labelsOverlay.setAttribute('aria-modal','true');labelsOverlay.setAttribute('aria-label',T('管理分类和标签'));
   const box=node('div','memo-history memo-labels'),head=node('header'),groups=node('div','memo-labels-groups'),status=node('p','memo-labels-status');status.setAttribute('role','status');
   head.append(node('h3','',T('管理分类和标签')),button(T('关闭'),closeLabels,'memo-quiet'));
   box.append(head,node('p','memo-history-hint',T('改名会一起改所有用到它的笔记，改成已有的名字就是合并。删除只去掉分类或标签，笔记本身保留。回收站里的也一起改。')),groups,status);
   labelsOverlay.append(box);labelsOverlay.addEventListener('mousedown',event=>{if(event.target===labelsOverlay)closeLabels();});overlayParent().append(labelsOverlay);
   let busy=false;
   const shown=(kind,name)=>kind==='tag'?'#'+name:name;
   function paint(){
    groups.replaceChildren();
    for(const kind of ['category','tag']){
     const counts=byName(labelCounts(kind)),group=node('section','memo-labels-group');group.append(node('h4','',kind==='tag'?T('标签'):T('分类')));
     if(!counts.length)group.append(node('p','memo-labels-empty',kind==='tag'?T('还没有标签'):T('还没有分类')));
     for(const [name,n] of counts)group.append(row(kind,name,n));
     groups.append(group);
    }
   }
   function row(kind,name,n){
    const el=node('div','memo-labels-row');el.dataset.kind=kind;el.dataset.name=name;
    const rename=button(T('改名'),()=>edit(),'memo-quiet'),remove=button(T('删除'),()=>run(kind,name,'',n),'memo-quiet memo-labels-delete');
    rename.setAttribute('aria-label',T('改名：{name}',{name:shown(kind,name)}));remove.setAttribute('aria-label',T('删除：{name}',{name:shown(kind,name)}));
    el.append(node('span','memo-labels-name',shown(kind,name)),node('small','',T('{n} 条',{n},'memo')),rename,remove);
    function edit(){
     const input=node('input','memo-labels-input');input.value=name;input.maxLength=kind==='tag'?200:160;input.setAttribute('aria-label',T('{name} 的新名字',{name:shown(kind,name)}));
     const save=button(T('保存'),()=>submit(),'memo-primary'),cancel=button(T('取消'),()=>{paint();status.textContent='';},'memo-quiet');
     el.replaceChildren(input,save,cancel);input.focus();input.select();
     input.addEventListener('keydown',event=>{if(event.isComposing||event.keyCode===229)return;if(event.key==='Enter'){event.preventDefault();submit();}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();paint();status.textContent='';}});
     function submit(){
      const to=input.value.trim();
      if(!to){status.textContent=T('名字不能为空；要去掉请用“删除”。');input.focus();return;}
      if(to===name){paint();return;}
      if(kind==='tag'&&/[,，\n]/.test(to)){status.textContent=T('标签名里不能有逗号');input.focus();return;}
      run(kind,name,to,n);
     }
    }
    return el;
   }
   async function run(kind,from,to,n){
    if(busy)return;
    const merge=Boolean(to&&labelCounts(kind).has(to));
    const question=!to?(kind==='tag'?T('删除标签“{name}”？会从 {n} 条笔记上去掉它，笔记本身保留。',{name:shown(kind,from),n}):T('删除分类“{name}”？这 {n} 条笔记会变成未分类，笔记本身保留。',{name:from,n}))
     :merge?T('“{to}”已经有了。合并后，原来用“{from}”的 {n} 条笔记都改用“{to}”。继续吗？',{to:shown(kind,to),from:shown(kind,from),n}):null;
    if(question&&!win.confirm(question))return;
    busy=true;for(const control of box.querySelectorAll('button,input'))control.disabled=true;status.textContent=T('正在修改…');
    try{
     if(!await flush()){status.textContent=T('正在编辑的笔记还没保存好，请稍后再试。');return;}
     const result=await adapter.relabel({kind,from,to});
     if(kind==='category'&&labelFilter.category===from)labelFilter.category=to;
     if(kind==='tag'&&labelFilter.tag===from)labelFilter.tag=to;
     await reloadActive();await refresh(false);
     status.textContent=(result?.count?T('已修改 {n} 条笔记。',{n:result.count}):T('没有需要修改的笔记。'))+(result?.skipped?' '+T('另有 {n} 条有其他版本，这次没改；在那条笔记里选好版本后再改一次。',{n:result.skipped}):'');
    }catch(_){status.textContent=T('没能全部改完，改好的部分已保存，可以再试一次。');await refresh(false);}
    finally{busy=false;if(labelsOverlay){paint();for(const control of box.querySelectorAll('header button'))control.disabled=false;}}
   }
   paint();head.querySelector('button')?.focus({preventScroll:true});
  }
  async function showHistory(conflictsOnly=false){
   if(!active||!await flush())return;
   try{
    const value=await adapter.get(active.id),all=await adapter.history(active.id),versions=Array.isArray(all)?all:all?.history||value?.history||[];
    closeHistory();historyOverlay=node('section','memo-history-overlay');historyOverlay.setAttribute('role','dialog');historyOverlay.setAttribute('aria-modal','true');historyOverlay.setAttribute('aria-label',T('笔记版本'));
    const box=node('div','memo-history'),head=node('header');head.append(node('h3','',conflictsOnly?T('其他版本'):T('编辑历史')),button(T('关闭'),closeHistory,'memo-quiet'));
    const choose=node('select');choose.setAttribute('aria-label',T('选择笔记版本'));
    const rows=conflictsOnly&&value?.conflicts?.length?value.conflicts:versions;
    for(const item of rows)option(choose,item.revision||item.revisionId||item.id,(stamp(item.updatedAt)||T('记录版本'))+' · '+(item.title||T('无标题')));
    const previewTitle=node('h4'),preview=node('pre','memo-history-body'),restore=button(T('将此版本恢复为当前内容'),async()=>{const version=choose.value;if(!version)return;restore.disabled=true;try{const result=await adapter.restoreRevision({id:active.id,revisionId:version,baseRevision:active.revision});closeHistory();renderSelected(result);await refresh(false);}catch(_){restore.disabled=false;previewTitle.textContent=T('恢复未完成，所有版本仍保留，请重试。');}},'memo-primary');
    const update=()=>{const item=rows.find(row=>(row.revision||row.revisionId||row.id)===choose.value);previewTitle.textContent=item?.title||T('无标题');preview.textContent=Images?Images.strip(item?.body||''):item?.body||'';restore.disabled=!item;};choose.onchange=update;
    box.append(head,node('p','memo-history-hint',T('恢复会生成新版本，之前的正文与历史仍完整保留。')),choose,previewTitle,preview,restore);historyOverlay.append(box);overlayParent().append(historyOverlay);update();choose.focus();
   }catch(_){notice(T('版本历史暂时无法读取。'));}
  }
  const onKey=event=>{if(!visible||folders?.dialogOpen)return;
   if(event.key==='Escape'&&folders?.selecting){event.preventDefault();folders.back();return;}
   if((event.ctrlKey||event.metaKey)&&event.shiftKey&&event.key.toLowerCase()==='n'&&folders){event.preventDefault();folders.createFolder();return;}
   if(event.key==='ArrowUp'&&event.altKey&&folders?.current&&!event.target.closest('input,textarea,.memo-note-card,[contenteditable]')){event.preventDefault();folders.back();return;}
   if(event.key==='Escape'&&drag){event.preventDefault();endDrag(false);return;}if(event.key==='Escape'&&labelsOverlay){event.preventDefault();closeLabels();return;}if(event.key==='Tab'&&labelsOverlay){const fields=[...labelsOverlay.querySelectorAll('button:not(:disabled),input:not(:disabled)')],first=fields[0],last=fields.at(-1);if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first?.focus();}return;}if(event.key==='Escape'&&historyOverlay){event.preventDefault();closeHistory();return;}if(event.key==='Tab'&&historyOverlay){const fields=[...historyOverlay.querySelectorAll('button:not(:disabled),select:not(:disabled)')],first=fields[0],last=fields.at(-1);if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first?.focus();}return;}if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();flush();}if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='n'&&!event.altKey){event.preventDefault();newNote();}};
  doc.addEventListener('keydown',onKey);
  const beforeUnload=event=>{if(dirty||writing){event.preventDefault();event.returnValue='';if(!composing)flush();}};win.addEventListener('beforeunload',beforeUnload);
  const onHide=()=>{if(doc.hidden&&dirty){persistDraft(currentDraft());if(!composing)flush();}};doc.addEventListener('visibilitychange',onHide);
  const unsubscribe=adapter.subscribe?.(value=>{if(disposed)return;if(value?.type==='sync'&&value.sync)renderSync(value.sync);else refresh(false);});
  // 手机整屏页：窄屏与宽屏之间切换（折叠屏开合）时把右侧这一栏搬到对应的位置。
  const pageMedia=win.matchMedia?.('(max-width: 720px)');pageMedia?.addEventListener?.('change',placeDetail);placeDetail();paintBars();
  return{newNote,refresh,flush,beforeLeave:flush,openNoteById,showSearchResults,open:id=>folders&&folders.location(id)!==folders.current?openFolder(folders.location(id),id):openNote(id),edit:startEditing,finish:finishEditing,
   // 返回键：先关弹层；编辑中 → 结束编辑回阅读页；窄屏的阅读页 → 回列表；其余交还给应用（先保存）。
   async handleBack(){if(drag){cancelDrag();return true;}if(folders?.dialogOpen||folders?.selecting)return folders.back();if(labelsOverlay){closeLabels();return true;}if(historyOverlay){closeHistory();return true;}if(host.dataset.mode==='editor'){await finishEditing();return true;}if(host.dataset.mode==='reader'&&narrow()){await goBack();return true;}if(folders?.current)return folders.back();return !await flush();},
   isDirty:()=>dirty||Boolean(writing),mode:()=>host.dataset.mode,
   setVisible(value){if(!value)cancelDrag();visible=Boolean(value);shown=visible;syncPage();if(visible)refresh();else emojiPicker?.close();},
   destroy(){disposed=true;cancelDrag();folders?.closeDialog();closeLabels();clearTimeout(saveTimer);clearTimeout(draftTimer);unsubscribe?.();doc.removeEventListener('keydown',onKey);doc.removeEventListener('visibilitychange',onHide);win.removeEventListener('beforeunload',beforeUnload);pageMedia?.removeEventListener?.('change',placeDetail);stopTools?.();flow?.destroy();markdown?.destroy();emojiPicker?.destroy();unbindIndent?.();page?.host.remove();host.replaceChildren();}};
 }
 root.ChronicleMemoView={create};
})(typeof globalThis!=='undefined'?globalThis:this);
