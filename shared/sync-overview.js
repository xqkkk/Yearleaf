/* One small, live overview. Expensive network synchronization is explicit. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root){root.ChronicleSyncSummary=api;if(root.document)api.mount(root);}})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const T=(text,params,context)=>{let lib=globalThis.ChronicleI18n;if(!lib&&typeof require==='function'){try{lib=require('./i18n.js');}catch(_){lib=null;}}return lib?lib.t(text,params,context):String(text).replace(/\{(\w+)(?:\|\w+)?\}/g,(whole,name)=>params&&Object.prototype.hasOwnProperty.call(params,name)?String(params[name]??''):whole);};
 const LABELS={calendar:T('日历、日记与待办'),memo:T('笔记'),usage:T('时间轴')};
 function normalize(raw){
  const value=raw?.sync||raw||{},state=value.state||value.status||'idle';
  const at=Number(value.lastSyncAt||value.lastSyncedAt)||0;
  if(raw?.settings?.syncEnabled===false||raw?.syncEnabled===false)return {state:'disabled',at,pending:false,message:'',retryAt:0,reason:'',trafficExhausted:false};
  return {state:state==='checking'&&at?'ok':state,at,pending:value.pending===true||Number(value.pending)>0,message:String(value.lastError||value.message||'').slice(0,480),retryAt:Number(value.retryAt)||0,reason:String(value.reason||''),trafficExhausted:value.reason==='traffic-exhausted'||value.lastFailure?.reason==='traffic-exhausted'};
 }
 function summarize(states,connection={configured:false,enabled:false}){
  if(!connection.configured)return {title:connection.plan===false?T('未连接同步服务器'):T('未连接坚果云'),tone:'idle',hint:T('在账号设置中完成连接'),at:0};
  if(!connection.enabled)return {title:T('自动同步已关闭'),tone:'idle',hint:T('可在账号设置中开启'),at:0};
  const values=Object.keys(LABELS).map(key=>normalize(states[key]));
  const errors=values.filter(v=>v.state==='error');
  if(errors.length)return {title:errors.some(v=>v.trafficExhausted||/流量不足|quota|traffic.*exhausted/i.test(v.message))?T('流量不足，部分内容待同步'):T('部分内容尚未同步'),tone:'error',hint:T('展开同步详情查看原因'),at:0};
  if(values.some(v=>v.state==='deferred'))return {title:T('稍后自动同步'),tone:'pending',hint:values.find(v=>v.state==='deferred').message||T('本机内容已保存，稍后会自动继续同步'),at:0};
  if(values.some(v=>['syncing','checking','uploading','downloading','merging'].includes(v.state)))return {title:T('正在同步'),tone:'busy',hint:T('正在上传和接收更新'),at:0};
  if(values.some(v=>v.pending))return {title:T('还有内容待同步'),tone:'pending',hint:T('可点击立即同步继续'),at:0};
  const active=values.filter(v=>v.state!=='disabled');
  if(active.length&&active.every(v=>v.state==='ok'))return {title:T('已同步'),tone:'ok',hint:'',at:active.every(v=>v.at>0)?Math.min(...active.map(v=>v.at)):0};
  if(!active.length)return {title:T('同步已关闭'),tone:'idle',hint:T('可在账号设置中开启'),at:0};
  return {title:T('同步状态待确认'),tone:'idle',hint:T('尚有内容未完成首次同步'),at:0};
 }
 function stamp(value,now=Date.now()){
  if(!Number.isFinite(value)||value<=0)return T('尚无成功记录');const date=new Date(value),today=new Date(now);
  if(value<=now&&now-value<60000)return T('刚刚');const clock=String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
  return date.toDateString()===today.toDateString()?T('今天 {time}',{time:clock}):T('{m|month}月{d}日 {time}',{m:date.getMonth()+1,d:date.getDate(),time:clock});
 }
 function mount(win){
  const doc=win.document,host=doc.getElementById('menuPanelSync')||doc.getElementById('settingsSyncHost');if(!host||doc.getElementById('syncOverview'))return;
  const mobile=host.id==='settingsSyncHost',states={},actionErrors={},labels={deferred:T('稍后自动同步'),ok:T('已同步'),error:T('同步出错'),disabled:T('未开启'),idle:T('待同步'),syncing:T('正在同步'),checking:T('正在检查'),uploading:T('正在上传'),downloading:T('正在接收'),merging:T('正在整理'),unknown:T('状态暂不可用')};
  let connection={configured:false,enabled:false},identity='',freshAfter=0,generation=0,busy=false,reading=null,timer=null,updatedAt=0;
  let manual=null,modulesReady=false,calendarTip='',usageReadAt=0;
  const reads={};
  const badge=doc.getElementById(mobile?'syncChip':'syncStatus');
  const make=(tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node;};
  const section=make('section','sync-overview');section.id='syncOverview';section.setAttribute('aria-label',T('同步概览'));
  const heading=make('div','sync-overview-heading'),icon=make('span','sync-state-dot'),title=make('h3','',T('同步状态待确认'));icon.setAttribute('aria-hidden','true');title.dataset.syncTitle='';heading.append(icon,title);
  const note=make('p','sync-overview-note');note.dataset.syncNote='';
  const actions=make('div','sync-overview-actions'),syncButton=make('button','sync-main-button',T('立即同步')),refreshButton=make('button','sync-secondary-button',T('刷新状态'));syncButton.type=refreshButton.type='button';syncButton.id='syncAllNow';refreshButton.id='syncRefreshStatus';actions.append(syncButton,refreshButton);
  const stats=make('div','sync-overview-stats'),uploaded=make('div'),uploadLabel=make('span','sync-overview-label',T('本周期已上传（本机）')),uploadValue=make('strong','','—'),uploadMeter=make('span','sync-overview-meter'),uploadNote=make('small');uploadMeter.append(make('span'));uploadMeter.setAttribute('aria-hidden','true');uploadValue.dataset.syncUploaded='';uploadNote.dataset.syncUploadedSince='';uploaded.append(uploadLabel,uploadValue,uploadMeter,uploadNote);
  const quota=make('div'),quotaLabel=make('span','sync-overview-label',T('流量额度')),quotaValue=make('strong','','—'),quotaNote=make('small');quotaValue.dataset.syncQuota='';quota.append(quotaLabel,quotaValue,quotaNote);stats.append(uploaded,quota);
  const checked=make('p','sync-overview-updated');checked.dataset.syncUpdated='';section.append(heading,note,actions,stats,checked);
  function fold(id,label){const node=make('details','sync-setting-fold');node.id=id;const summary=make('summary','',label),body=make('div','sync-fold-body');node.append(summary,body);return{node,body};}
  const account=fold('syncConnectionFold',T('账号与自动同步')),traffic=fold('syncTrafficFold',T('流量与额度')),diagnostics=fold('syncDiagnosticsFold',T('同步详情'));
  const moduleRows=make('div','sync-module-list');diagnostics.body.append(moduleRows);
  const rows={};for(const [key,label]of Object.entries(LABELS)){const row=make('div','sync-module-row'),name=make('strong','',label),status=make('span'),time=make('small'),error=make('p','sync-module-error');row.dataset.syncModule=key;row.append(name,status,time,error);moduleRows.append(row);rows[key]={row,status,time,error};}
  if(mobile){
   for(const node of [...host.children]){
    if(node.id==='syncTrafficPanel'||node.querySelector('#usageHint'))traffic.body.append(node);
    else if(node.querySelector('#settingsInfo'))diagnostics.body.append(node);
    else account.body.append(node);
   }
  }else{
   for(const id of ['syncConnectionSettingsHost','syncPolicySettings']){const node=doc.getElementById(id);if(node)account.body.append(node);}
   const old=doc.getElementById('syncOperationStatus')?.parentElement;if(old){diagnostics.body.append(old);for(const button of old.querySelectorAll('button'))button.hidden=true;}
   const panel=doc.getElementById('syncTrafficPanel');if(panel)traffic.body.append(panel);
   const budget=doc.getElementById('usageSummary')?.closest('.menu-group');if(budget)traffic.body.append(budget);
  }
  host.prepend(section,account.node,traffic.node,diagnostics.node);host.classList.add('has-sync-overview');
  const ipc=(()=>{try{return win.require?.('electron')?.ipcRenderer;}catch(_){return null;}})();
  const getters={calendar:()=>win.calendarSyncEngine?.status?.()||win.MobileChronicle?.getSyncStatus?.()||{state:'idle'},memo:()=>win.ChronicleMemoAdapter?.status?.()||{status:'unknown'},usage:()=>ipc?ipc.invoke('usage-status'):win.ChronicleUsageMobile?.status?.()||{status:'unknown'}};
  // 这里调用各自的同步引擎。顶部按钮和设置页都从 syncAll 进来，不能再回调顶部按钮。
  const synchronizers={
   calendar:()=>win.syncNow?win.syncNow():win.MobileChronicle?.syncNow?.(),
   memo:()=>win.ChronicleMemoAdapter?.syncNow?.(),
   usage:()=>ipc?ipc.invoke('usage-sync-now'):win.ChronicleUsageMobile?.syncNow?.()
  };
  function currentConnectionValue(value){const raw=value?.sync||value||{},n=normalize(value);if(freshAfter&&n.state!=='disabled'&&(n.state==='ok'?n.at:Number(raw.at||raw.lastCheckAt||raw.lastFailure?.at||n.at)||0)<freshAfter)return{state:'idle'};return value;}
  function visible(){return !doc.hidden&&host.getClientRects().length>0;}
  function enabled(){return connection.configured&&connection.enabled;}
  function offline(){return enabled()&&win.navigator?.onLine===false;}
  function summary(){
   if(offline())
    return {title:T('离线，等待网络'),tone:'idle',hint:T('网络恢复后会自动同步'),at:0};
   return summarize(states,connection);
  }
  function paintBadge(result){
   // 安卓本机数据加载失败时，顶栏暂由“点击重试”接管。
   if(!identity||!badge||badge.dataset.loadFailed)return;
   const tone=busy?'busy':result.tone;
   const phase=tone==='busy'?'syncing':tone==='error'?'error':tone==='ok'?'ok':'idle';
   const label=!enabled()?T('本地数据'):!busy&&offline()?T('离线'):labels[phase];
   const text=(phase==='error'?'⚠':phase==='syncing'?'↻':'●')+' '+label;
   const detail=enabled()?Object.entries(LABELS).map(([key,name])=>{
    const item=normalize(states[key]);
    return name+' · '+(item.message||labels[item.pending?'idle':item.state]||labels.unknown);
   }):[];
   badge.setAttribute('aria-busy',String(phase==='syncing'));
   const cls=(mobile?'sync-chip ':'sync-status ')+phase;
   if(badge.className!==cls)badge.className=cls;
   if(badge.textContent!==text)badge.textContent=text;
   badge.title=busy?T('正在上传和接收更新'):[result.title,...detail,enabled()?calendarTip:result.hint].filter(Boolean).join('\n');
  }
  function paint(){
   const result=summary();paintBadge(result);
   section.dataset.state=busy?'busy':result.tone;title.textContent=busy?T('正在同步'):result.title;
   note.textContent=busy?T('正在上传和接收更新'):result.at?T('最近完成 {time}',{time:stamp(result.at)}):result.hint;
   syncButton.textContent=busy?T('正在同步…'):connection.configured&&connection.enabled?T('立即同步'):T('设置同步');syncButton.disabled=busy;refreshButton.disabled=Boolean(reading);
   // 本周期用量与清零时间按 sync-plan.js 写死的套餐计算；累计量留在副标题。
   // 同步到其他 WebDAV 服务时套餐不适用：只显示本机累计上传，隐藏额度、清零时间和“流量与额度”分页（坚果云流量面板与图片专项预算都在里面）。
   const report=win.ChronicleTrafficSettings?.getReport?.(),Traffic=win.CalendarSyncTraffic,Plan=win.ChronicleSyncPlan,now=Date.now(),planApplies=connection.plan!==false,range=Plan&&planApplies?Plan.cycle(now):null;
   uploadLabel.textContent=range||!Plan?T('本周期已上传（本机）'):T('累计上传（本机）');quota.hidden=!planApplies;traffic.node.hidden=!planApplies;if(!planApplies)traffic.node.open=false;
   uploadValue.textContent=report?.totals?(range?T('约 {size}',{size:Traffic.formatBytes(Traffic.cycleTally(report,range).bytes)}):Traffic.formatBytes(report.totals.bytes)):report?T('暂不可读取'):'—';
   const cycleBytes=report?.totals&&range?Traffic.cycleTally(report,range).bytes:0,ratio=range?cycleBytes/Plan.PLAN.uploadBytes:0,pct=ratio*100;
   uploadMeter.hidden=!range;uploadMeter.dataset.level=ratio>=1?'full':ratio>=.8?'warn':'ok';uploadMeter.firstChild.style.width=ratio>0?'max(3px,'+Math.min(100,pct).toFixed(2)+'%)':'0';
   uploadNote.textContent=report?.totals&&range?T('占每月 {gb}\u00a0GB 的 {percent}% · {since}',{gb:Math.round(Plan.PLAN.uploadBytes/1024**3),percent:pct>0&&pct<.1?T('不到 0.1'):pct<10?pct.toFixed(1):Math.round(pct),since:report.startedAt>range.start?T('{date}开始统计',{date:Plan.monthDay(report.startedAt)}):T('{date}起',{date:Plan.monthDay(range.start)})}):T('只计本机已确认上传');
   if(range){quotaLabel.textContent=T('{plan}额度',{plan:Plan.PLAN.name});quotaValue.textContent=Plan.countdown(now);quotaNote.textContent=T('{date} 0:00 清零',{date:Plan.monthDay(range.end)});}else{quotaValue.textContent='—';quotaNote.textContent='';}
   checked.textContent=updatedAt?T('状态更新 {time} · 自动刷新',{time:stamp(updatedAt)}):T('打开此页时自动刷新状态');
   for(const key of Object.keys(LABELS)){const value=normalize(states[key]),row=rows[key];row.status.textContent=value.pending&&value.state==='ok'?T('仍有待同步内容'):labels[value.state]||T('待确认');row.row.dataset.state=value.state;row.time.textContent=value.at?T('最近成功 {time}',{time:stamp(value.at)}):'';row.error.textContent=value.message;row.error.hidden=!value.message;}
  }
  function observed(value){
   const raw=value?.sync||value||{};
   return Math.max(normalize(value).at,Number(raw.at||raw.lastFailure?.at)||0);
  }
  function accept(key,value){
   delete reads[key];
   value=currentConnectionValue(value);
   const issue=actionErrors[key];
   // 手动触发的失败、限流或等待中的批次，不应被另一路较早返回的“成功”覆盖。
   if(issue&&!issue.unsaved&&observed(value)>issue.at)delete actionErrors[key];
   states[key]=actionErrors[key]?.value||value;
  }
  function rememberIssue(key,value,unsaved=false){
   delete reads[key];
   actionErrors[key]={at:Math.max(Date.now(),observed(value)),value,unsaved};
   states[key]=value;
  }
  // 读取本机快照期间可能已收到更新事件。只采纳这个模块尚未被更新的结果。
  async function readStatus(key){
   const token=generation,ticket=reads[key]={};
   if(key==='usage')usageReadAt=Date.now();
   let value;
   try{value=await getters[key]();}catch(_){value={status:'unknown',message:T('状态暂不可读取，请稍后重试')};}
   if(token===generation&&reads[key]===ticket)accept(key,value);
  }
  function primeBadge(){
   if(!modulesReady||!enabled()||visible())return;
   const token=generation;
   Promise.all(Object.keys(LABELS).map(readStatus)).then(()=>{if(token===generation)paint();});
  }
  async function refresh(){
   if(reading)return reading;
   const token=generation,keys=Object.keys(LABELS);
   const task=(async()=>{
    await Promise.all(keys.map(readStatus));
    if(token!==generation)return;
    // 流量统计独立于三路同步的结果，读取失败不重试网络请求。
    try{await win.ChronicleTrafficSettings?.render?.();}catch(_){}
    if(token!==generation)return;
    updatedAt=Date.now();paint();
   })();
   reading=task;paint();try{await task;}finally{if(reading===task){reading=null;paint();}}
  }
  async function runModule(key,token){
   const began=Date.now();
   let value;
   try{
    value=await synchronizers[key]();
    // 主引擎返回“是否有变化”，false 既可能是无变化，也可能是失败，必须再查真实状态。
    if(key==='calendar'&&typeof value==='boolean')value=await getters.calendar();
   }catch(_){
    try{value=await getters[key]();}catch(_){}
    const n=normalize(value);
    if(!(observed(value)>=began&&['error','deferred'].includes(n.state))&&!(n.state==='deferred'&&n.retryAt>Date.now()))
     value={state:'error',message:T('本次同步未完成，请稍后重试')};
   }
   if(token!==generation)return;
   if(!value||typeof value!=='object')value={state:'unknown',message:T('状态暂不可读取，请稍后重试')};
   const n=normalize(value);
   if(n.pending||!['ok','disabled'].includes(n.state))rememberIssue(key,value);
   else accept(key,value);
  }
  async function runAll(token){
   // 先等编辑中的笔记真正落盘。失败时保留编辑器与草稿，不能用旧快照冒充本次上传成功。
   let saved;
   try{saved=(await win.ChronicleMemoWorkspace?.beforeLeave?.())!==false;}catch(_){saved=false;}
   if(token!==generation)return;
   if(!saved)rememberIssue('memo',{state:'error',message:T('正在编辑的笔记还没保存好，请稍后再试。')},true);
   // 浏览器的离线标记不能判断局域网 WebDAV 是否可达。手动请求交给引擎的限流和重试策略。
   for(const key of Object.keys(LABELS)){
    if(token!==generation)return;
    if(key==='memo'&&!saved)continue;
    await runModule(key,token);
   }
   if(token!==generation)return;
   if(reading)await reading.catch(()=>{});
   if(token!==generation)return;
   await refresh();
   if(token===generation)return summary();
  }
  function syncAll(){
   if(manual)return manual;
   if(!connection.configured||!connection.enabled){
    if(!visible()&&!mobile){
     if(!doc.getElementById('menuDropdown')?.classList.contains('show'))win.toggleMenu?.();
     win.selectMenuTab?.('sync');
    }
    if(visible()){account.node.open=true;account.node.scrollIntoView({block:'nearest'});}
    return Promise.resolve(summary());
   }
   const token=generation;
   for(const key of Object.keys(actionErrors))delete actionErrors[key];
   busy=true;
   manual=Promise.resolve().then(()=>runAll(token)).catch(()=>{
    if(token!==generation)return;
    return {tone:'error',title:T('本次同步未完成，请稍后重试')};
   }).finally(()=>{
    if(token===generation){manual=null;busy=false;paint();}
   });
   paint();return manual;
  }
  function wake(){clearTimeout(timer);timer=null;if(!visible()){paintBadge(summary());return;}refresh().catch(()=>{});timer=setTimeout(wake,5000);}
  syncButton.onclick=()=>syncAll().catch(()=>{});refreshButton.onclick=()=>refresh().catch(()=>{});
  const observer=new MutationObserver(wake);for(const node of [host,doc.getElementById('menuDropdown'),doc.getElementById('settingsMask'),doc.getElementById('settingsPanel-sync')].filter(Boolean))observer.observe(node,{attributes:true,attributeFilter:['class','hidden']});
  doc.addEventListener('visibilitychange',wake);win.addEventListener('focus',wake);win.addEventListener('online',wake);win.addEventListener('offline',wake);win.addEventListener('beforeunload',()=>{clearTimeout(timer);observer.disconnect();});
  function update(key,value,tip){
   if(!Object.hasOwn(LABELS,key))return;
   if(key==='calendar'&&tip!==undefined)calendarTip=tip;
   accept(key,value);paint();
   // 安卓后台任务结束时不会推送事件。借已有日历同步检查本机状态，不增加定时器。
   if(mobile&&key==='calendar'&&value?.state==='ok'&&Date.now()-usageReadAt>=30000)usageChanged();
  }
  function configure(config){
   const next=JSON.stringify([config?.baseUrl||'',config?.username||'',config?.folder||'',config?.enabled!==false]);
   const changed=next!==identity;
   if(changed){
    if(identity)freshAfter=Date.now();
    generation++;reading=null;manual=null;busy=false;calendarTip='';updatedAt=0;
    for(const key of Object.keys(states))delete states[key];
    for(const key of Object.keys(actionErrors))delete actionErrors[key];
    identity=next;
   }
   const Plan=win.ChronicleSyncPlan;
   connection={configured:Boolean(config?.username),enabled:config?.enabled!==false,plan:!Plan||typeof Plan.appliesTo!=='function'||Plan.appliesTo(config?.baseUrl)};
   paint();if(visible())wake();else if(changed)primeBadge();
  }
  win.ChronicleSyncOverview={configure,update,refresh,syncAll,isSyncing:()=>busy};
  // 状态更新只读本机，不加网络轮询。自动重试成功后，即使设置页已关闭也能恢复顶栏。
  async function usageChanged(){
   if(!modulesReady||!enabled()||busy||visible())return;
   const token=generation;
   await readStatus('usage');
   if(token===generation&&!busy)paint();
  }
  function observeModules(){
   modulesReady=true;
   win.ChronicleMemoAdapter?.subscribe?.(event=>{
    if(!enabled())return;
    if(event?.type==='local'||event?.type==='import'){
     const unsaved=actionErrors.memo?.unsaved;
     if(unsaved)delete actionErrors.memo;
     const current=unsaved?null:states.memo?.sync||states.memo;
     if(!normalize(current).pending)update('memo',{...current,at:Date.now(),pending:true});
    }else if(event?.type==='sync'&&event.sync)update('memo',event);
   });
   ipc?.on?.('usage-updated',usageChanged);
   win.addEventListener('chronicle-usage-updated',usageChanged);
   primeBadge();
  }
  if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',observeModules,{once:true});
  else observeModules();
  paint();wake();
 }
 return {normalize,summarize,stamp,mount};
});
