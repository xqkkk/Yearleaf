(function(){
 'use strict';let view,backBinding=null,registration=0,visible=false;
 function getView(){if(view)return view;const host=document.getElementById('mobileMemoContent');if(host&&window.ChronicleMemoView&&window.ChronicleMemoAdapter)view=window.ChronicleMemoView.create(host,window.ChronicleMemoAdapter,{indentButtons:true,contextMenu:true,pageMount:document.body,getMedia:()=>window.MobileDiary?.getMedia?.()});return view;}
 async function bindBack(visible){const ticket=++registration;if(backBinding){await backBinding.remove();backBinding=null;}if(!visible)return;const app=window.Capacitor?.Plugins?.App;if(!app?.addListener)return;const binding=await app.addListener('backButton',async()=>{if(window.ChronicleContextMenu?.consumeBack?.())return;if(document.body.dataset.activePane!=='memos')return;if(await view?.handleBack())return;await app.minimizeApp?.();});if(ticket!==registration)await binding.remove();else backBinding=binding;}
 window.ChronicleMemoWorkspace=window.MobileMemoWorkspace={setVisible(value){
  if(value)getView()?.setVisible(true);else view?.setVisible(false);
  if(visible!==Boolean(value)){
   visible=Boolean(value);
   window.ChronicleMemoAdapter?.requestProbe?.({active:visible&&!document.hidden})?.catch(()=>{});
  }
  bindBack(visible).catch(()=>{});
 },beforeLeave:()=>view?.beforeLeave()??Promise.resolve(true),newNote:()=>getView()?.newNote(),open:id=>getView()?.open(id),refresh:()=>view?.refresh(),
  // 预览时只布置列表和阅读栏，松手真正切换后才绑定返回键。
  preparePreview(){if(view)return;getView()?.setVisible(false);return view?.refresh();},
  searchNotes:(query,limit=50)=>window.ChronicleMemoAdapter.searchNotes({query,limit}),
  openNoteById:id=>getView()?.openNoteById(id)??Promise.resolve(false),
  showSearchResults:query=>getView()?.showSearchResults(query)??Promise.resolve(false),
  // 当前是列表、阅读还是编辑（'list' | 'reader' | 'editor'）；edit 进入编辑，back 相当于按一次返回。
  mode:()=>view?.mode()||'list',edit:()=>view?.edit(),back:()=>view?.handleBack()??Promise.resolve(false)};
})();
