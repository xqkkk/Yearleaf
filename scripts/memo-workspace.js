(function(){
 'use strict';let view,visible=false;
 const probe=options=>window.ChronicleMemoAdapter?.requestProbe?.(options)?.catch(()=>{});
 document.addEventListener('visibilitychange',()=>{if(visible)probe({active:!document.hidden});});
 window.addEventListener('online',()=>probe(visible&&!document.hidden?{active:true}:undefined));
 window.addEventListener('focus',()=>{if(visible&&!document.hidden)probe({active:true});});
 function getView(){if(view)return view;const host=document.getElementById('memoWorkspace');if(host&&window.ChronicleMemoView&&window.ChronicleMemoAdapter)view=window.ChronicleMemoView.create(host,window.ChronicleMemoAdapter,{preferences:typeof appStorage!=='undefined'?appStorage:undefined,contextMenu:true,getMedia:()=>window.getDiaryMedia?.()});return view;}
 window.ChronicleMemoWorkspace={setVisible(value){
  if(value)getView()?.setVisible(true);else view?.setVisible(false);
  if(visible!==Boolean(value)){visible=Boolean(value);probe({active:visible&&!document.hidden});}
 },beforeLeave:()=>view?.beforeLeave()??Promise.resolve(true),newNote:()=>getView()?.newNote(),open:id=>getView()?.open(id),refresh:()=>view?.refresh(),
  // 第一次横滑也要先画好本机内容。预览不接管键盘焦点，正式切换才激活。
  preparePreview(){if(view)return;getView()?.setVisible(false);return view?.refresh();},
  searchNotes:(query,limit=50)=>window.ChronicleMemoAdapter.searchNotes({query,limit}),
  openNoteById:id=>getView()?.openNoteById(id)??Promise.resolve(false),
  showSearchResults:query=>getView()?.showSearchResults(query)??Promise.resolve(false),
  // 当前是列表、阅读还是编辑（'list' | 'reader' | 'editor'）；edit 进入编辑，back 相当于按一次返回。
  mode:()=>view?.mode()||'list',edit:()=>view?.edit(),back:()=>view?.handleBack()??Promise.resolve(false)};
})();
