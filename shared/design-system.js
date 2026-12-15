/* 两端共用的工作区图标和快速操作。只调用既有的页面切换/编辑入口，不另存内容。 */
(function (win) {
    'use strict';
    const doc = win.document, mobile = !!doc.querySelector('#bottomNav');
    const T = (text,params) => win.ChronicleI18n.t(text,params);
    const paths = {
        calendar:'M4 9h16M8 3v4m8-4v4M6 5h12a3 3 0 013 3v10a3 3 0 01-3 3H6a3 3 0 01-3-3V8a3 3 0 013-3ZM8 13h2v2H8z',
        journal:'M6 3h12a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2ZM8 3v18m4-13h4m-4 4h2',
        tasks:'M20.5 12.5V17a3.5 3.5 0 01-3.5 3.5H7A3.5 3.5 0 013.5 17V7A3.5 3.5 0 017 3.5h8M8.5 11.5l3.5 3.4L21 5.5',
        memos:'M4 6a3 3 0 013-3h10a3 3 0 013 3v9l-6 6H7a3 3 0 01-3-3ZM14 21v-4a2 2 0 012-2h4M8 8h8m-8 4h5',
        usage:'M4 19V9M9.3 19V4m5.4 15v-6M20 19V7',
        review:'M3 10a9 9 0 119 11 9 9 0 01-8-4.9M3 4v6h5.5M12 7v5l3.5 2',
        search:'M17.2 10.6a6.6 6.6 0 11-13.2 0 6.6 6.6 0 0113.2 0ZM15.4 15.4l5.2 5.2',
        settings:'M3 6h3m5 0h10M3 12h10m5 0h3M3 18h5m5 0h8M11 6a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0ZM18 12a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0ZM13 18a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0Z',
        general:'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
        appearance:'M3 12a9 9 0 119 9c-2 0-2.4-1.4-1.7-2.8.8-1.6.2-3.1-2.1-3.1H6a3 3 0 01-3-3Zm4-2h.1M11 7h.1M16 8h.1m1 4h.1',
        record:'M13 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-6M10 11l8-8 3 3-8 8-4 1z',
        privacy:'M12 3l8 3v5c0 5-4 8.5-8 10-4-1.5-8-5-8-10V6zM9 12l2 2 4-4',
        data:'M3 7a2 2 0 012-2h5l2 2h7a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2ZM3 10h18',
        sync:'M6 18a4.5 4.5 0 01-.4-9A6.5 6.5 0 0118 8.7a4.7 4.7 0 01.2 9.3H6ZM9 13l2 2 4-4',
        today:'M20.5 12a8.5 8.5 0 11-17 0 8.5 8.5 0 0117 0ZM12 1v4m0 14v4M1 12h4m14 0h4M14.5 12a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0Z',
        add:'M4 12h16M12 4v16', close:'M6 6l12 12M6 18L18 6'
    };
    function icon(name) {
        const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','ss-icon');
        const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]);svg.append(path);
        return svg;
    }
    const brand=doc.querySelector('.app-brand'), trigger=mobile?brand:doc.getElementById('quickOpen');
    if(!trigger||!brand)return;
    const buttons=[...doc.querySelectorAll(mobile?'#bottomNav [data-pane]':'.primary-navigation [data-workspace]')];
    const mac=!mobile&&/Mac/.test(navigator.platform);
    const modifier=mac?'⌘':'Ctrl+';
    const paneName=pane=>({diary:'journal',todo:'tasks'}[pane]||pane);
    const nameFor=el=>el.dataset.workspace||paneName(el.dataset.pane);
    const currentWorkspace=()=>mobile?paneName(doc.body.dataset.activePane):doc.body.dataset.workspace;
    const keyFor=name=>mobile?({journal:'diary',tasks:'todo'}[name]||name):name;
    buttons.forEach((el,i)=>{
        const key=nameFor(el);
        if(mobile)el.querySelector('span').replaceChildren(icon(key));
        else el.prepend(icon(key));
        const label=el.textContent.trim();
        el.title=mobile?label:label+'  '+modifier+(i+1);
        el.setAttribute('aria-keyshortcuts','Control+'+(i+1)+' Meta+'+(i+1));
    });
    for(const item of doc.querySelectorAll('[data-menu-tab],[data-settings-section]')){
        const key=item.dataset.menuTab||item.dataset.settingsSection;
        if(item.tagName==='BUTTON'&&paths[key==='tools'?'general':key])item.prepend(icon(key==='tools'?'general':key));
    }
    function keyboardButton(el){
        el.setAttribute('role','button'); el.tabIndex=0;
        el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click();}});
    }
    const menuTrigger=doc.getElementById(mobile?'settingsBtn':'menuToggleBtn');
    if(mobile) {
        menuTrigger.replaceChildren(icon('settings'));
        keyboardButton(brand);
        brand.append(icon('search'));
        brand.setAttribute('aria-label',T('全局搜索'));
    }else{
        const mark=doc.createElement('span');
        mark.className='yearleaf-mark';
        mark.setAttribute('aria-hidden','true');
        brand.append(mark);
        menuTrigger.querySelector('svg')?.replaceWith(icon('settings'));
        const hint=doc.createElement('kbd');hint.textContent=modifier+'K';
        const caption=doc.createElement('span');caption.textContent=T('搜索');caption.className='ss-search-label';trigger.append(icon('search'),caption,hint);
        keyboardButton(doc.getElementById('syncStatus'));
        const tabs=[...doc.querySelectorAll('#menuDropdown [data-menu-tab]')];
        tabs.forEach((tab,i)=>tab.addEventListener('keydown',e=>{
            if(e.isComposing||e.keyCode===229||e.metaKey||e.altKey||e.ctrlKey)return;
            const next={ArrowDown:i+1,ArrowRight:i+1,ArrowUp:i-1,ArrowLeft:i-1,Home:0,End:tabs.length-1}[e.key];
            if(next===undefined)return;
            e.preventDefault();
            const target=tabs[(next+tabs.length)%tabs.length];
            target.focus();target.click();
        }));
    }
    trigger.title=T('全局搜索')+(mobile?'':'  '+modifier+'K');
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.setAttribute('aria-expanded','false');
    const menuOpen=()=>doc.querySelector('#menuDropdown.show,.chronicle-context-menu:not(.is-leaving),.mobile-tools[open]');
    const blocked=()=>doc.body.classList.contains('doc-loading')||doc.documentElement.classList.contains('journal-locked')||
        [...doc.querySelectorAll('dialog[open],.overlay,.diary-overlay,.full-sheet.show,.sheet-mask.show,.jls-overlay,.eui-modal,.diary-reader-overlay,.memo-history-overlay,.chronicle-emoji-picker')].some(el=>!el.closest('.is-leaving')&&el.getClientRects().length);
    const node=(tag,cls,text)=>{const el=doc.createElement(tag);el.className=cls;if(text)el.textContent=text;return el;};
    async function go(key,after) {
        const page=keyFor(key);
        if(mobile)await win.MobileChronicle.switchPane(page);
        else await win.switchWorkspace(page);
        // 备忘录尚未落盘时，既有切页方法会留在当前页。不能接着在后台打开另一个编辑器。
        if((mobile?doc.body.dataset.activePane:doc.body.dataset.workspace)===page)return after?.();
        return false;
    }
    const dialog=node('dialog','ss-quick');
    dialog.setAttribute('aria-label',T('全局搜索'));
    const top=node('div','ss-quick-head'),query=node('input','ss-quick-query'),cancel=node('button','ss-quick-close');
    query.type='search';query.placeholder=T('搜索记录、页面或操作');query.setAttribute('aria-label',query.placeholder);
    query.autocomplete='off';query.spellcheck=false;
    cancel.type='button';cancel.setAttribute('aria-label',T('关闭'));cancel.append(icon('close'));
    const list=node('div','ss-quick-list');list.id='ssCommands';list.setAttribute('role','listbox');list.setAttribute('aria-label',T('全局搜索'));
    query.setAttribute('role','combobox');query.setAttribute('aria-controls',list.id);query.setAttribute('aria-expanded','true');
    const source = win.ChronicleSearchSources;
    const names = Object.fromEntries(buttons.map(el=>[nameFor(el),el.textContent.trim()]));
    const scopes = [['all',T('全部')], ...Object.entries(names), ['actions',T('操作')]];
    const scopeBar = node('div','ss-quick-scopes'), filterButton = node('button','ss-scope-filter');
    const status = node('div','ss-search-status');
    status.setAttribute('role','status');
    scopeBar.setAttribute('role','group');
    scopeBar.setAttribute('aria-label',T('搜索范围'));
    filterButton.type='button';
    filterButton.hidden=true;
    let scope='all', generation=0, timer, batch=40, pendingEnter=false, picked=false;
    for(const [key,label] of scopes){
        const button=node('button','',label);
        button.type='button';button.dataset.scope=key;
        button.onclick=()=>setScope(key);
        scopeBar.append(button);
    }
    const clear=node('button','ss-clear-query',T('清除'));
    clear.type='button';clear.onclick=()=>{query.value='';query.focus();render(true);};
    top.append(icon('search'),query,clear,cancel);dialog.append(top,scopeBar,filterButton,list,status);doc.body.append(dialog);
    let active=0,results=[],releaseBack=null;
    function select(index, scroll=true) {
        if(!results.length){query.removeAttribute('aria-activedescendant');return;}
        active=(index+results.length)%results.length;
        results.forEach((item,i)=>item.setAttribute('aria-selected',i===active?'true':'false'));
        query.setAttribute('aria-activedescendant',results[active].id);
        if(scroll)results[active].scrollIntoView({block:'nearest'});
    }
    const actions=[
        ['add',T('新建待办'),()=>go('tasks',()=>doc.querySelector(mobile?'#todoInput':'#taskDraftText')?.focus())],
        ['record',T('写日记'),()=>go('journal',()=>doc.querySelector(mobile?'#diaryNewBtn':'.diary-write-btn')?.click())],
        ['memos',T('新建笔记'),()=>go('memos',()=>doc.querySelector('.memo-list-header .memo-primary')?.click())],
        ['today',T('回到今天'),()=>go('calendar',()=>doc.querySelector(mobile?'#monthTitle':'.calendar-period .today-btn')?.click())],
        ['settings',T('偏好与工具'),()=>menuTrigger.click()]
    ];
    const destinations=buttons.map((el,i)=>[nameFor(el),el.textContent.trim(),()=>go(nameFor(el)),modifier+(i+1)]);
    function highlight(host,value,word) {
        if(!value)return;
        const text=String(value), i=text.toLowerCase().indexOf(word);
        if(i<0 || !word){host.textContent=text;return;}
        host.append(text.slice(0,i),node('mark','',text.slice(i,i+word.length)),text.slice(i+word.length));
    }
    function notifyFailure(){
        const message=T('无法打开这条记录，请重新搜索');
        if(mobile){win.MobileChronicle.toast(message);return;}
        const toast=node('div','ss-search-toast',message);toast.setAttribute('role','alert');
        doc.body.append(toast);setTimeout(()=>toast.remove(),3200);
    }
    async function goTo(kind,hit){
        if (!Object.hasOwn(source.sources,kind) || (source.locked() && source.protectedScope(kind))) return false;
        try {
            const ok=await go(kind,()=>source.reveal(kind,hit));
            if(ok===false)notifyFailure();
            return ok!==false;
        }catch(_){notifyFailure();return false;}
    }
    function item(key,title,action,{hit,keys,word='',identity=key}={}){
        const i=results.length,el=node('button','ss-quick-item');
        el.id='ssQuick'+i;el.type='button';el.tabIndex=-1;el.setAttribute('role','option');
        el.dataset.result=identity;
        const label=node('span','ss-item-text');
        if(hit){
            el.dataset.kind=key;
            const row=node('span','ss-hit-header'),heading=node('strong',''),context=node('small','');
            highlight(heading,title || T('无标题'),word);highlight(context,hit.context,word);
            row.append(heading,context);label.append(row);
            if(hit.snippet){
                const snippet=node('span','ss-hit-snippet');highlight(snippet,hit.snippet,word);label.append(snippet);
            }
            el.title=[title,hit.context,hit.snippet].filter(Boolean).join('\n');
        }else label.textContent=title;
        el.append(icon(key),label);
        if(keys&&!mobile)el.append(node('kbd','',keys));
        el.onpointermove=e=>{if(e.pointerType==='mouse'&&!e.buttons&&active!==i){picked=true;select(i,false);}};
        el.onclick=event=>{
            event.stopPropagation();
            if(event.detail && moved)return;
            if(!el.classList.contains('ss-more'))dismiss();
            Promise.resolve(action()).catch(notifyFailure);
        };
        results.push(el);list.append(el);
        return el;
    }
    function addActions(word) {
        for(const [heading,items] of [[T('常用操作'),actions],[T('工作区'),destinations]]){
            let first=true;
            for(const [name,title,action,keys] of items){
                if(word&&!title.toLowerCase().includes(word)&&!name.includes(word)&&!keys?.toLowerCase().includes(word))continue;
                if(first){list.append(node('div','ss-quick-section',heading));first=false;}
                item(name,title,action,{keys,identity:heading+name});
            }
        }
    }
    function setScope(next) {
        scope=next;batch=40;
        query.placeholder=names[scope]?T('搜索{kind}',{kind:names[scope]}):scope==='actions'?T('查找页面或操作'):T('搜索记录、页面或操作');
        query.setAttribute('aria-label',query.placeholder);
        for(const button of scopeBar.children)button.setAttribute('aria-pressed',String(button.dataset.scope===scope));
        scopeBar.querySelector('[aria-pressed=true]').scrollIntoView({block:'nearest',inline:'nearest'});
        query.focus({preventScroll:true});render(true);
    }
    filterButton.onclick=()=>{
        const kind=scope, term=query.value.trim();
        dismiss();
        go(kind,()=>source.filter(kind,term)).catch(notifyFailure);
    };
    function render(immediate=false,append=false){
        win.ChronicleUsageWorkspace?.cancelSearch?.();
        const token=++generation, term=query.value.trim(), word=term.toLowerCase(), all=scope==='all';
        const cancelled=()=>!dialog.open||token!==generation;
        clearTimeout(timer);pendingEnter=false;
        clear.hidden=!query.value;
        const groups=new Map(),failed=new Set(),busy=new Set();
        const providers=source.forScope(scope), kinds=Object.keys(providers);
        const locked=source.locked(), limit=all?4:batch;
        const hidden=kinds.filter(kind=>locked&&source.protectedScope(kind));
        const available=kinds.filter(kind=>!hidden.includes(kind));
        filterButton.hidden=!term||!['journal','tasks','memos','usage'].includes(scope)||!!hidden.length;
        filterButton.textContent=scope==='usage'?T('筛选当前时间轴'):T('在列表中筛选');
        if(!append){list.scrollTop=0;active=0;results=[];picked=false;}
        function paint(){
            if(cancelled())return;
            const previous=picked && results[active]?.dataset.result, oldScroll=list.scrollTop;
            results=[];list.replaceChildren();
            for(const kind of kinds){
                const hits=groups.get(kind);
                if(!hits?.length)continue;
                list.append(node('div','ss-quick-section',names[kind]));
                hits.slice(0,limit).forEach((hit,i)=>item(kind,hit.title,()=>goTo(kind,hit),{word,hit,identity:kind+i}));
                if(hits.length>limit)item('search',all?T('查看全部{kind}结果',{kind:names[kind]}):T('显示更多结果'),()=>{
                    if(all)setScope(kind);
                    else {batch+=40;render(true,true);}
                },{identity:'more'+kind}).classList.add('ss-more');
            }
            if(!term||all||scope==='actions')addActions(word);
            if(!results.length && !busy.size && (!hidden.length||all)){
                const text=names[scope]?T('没有匹配的记录'):T('没有匹配的记录或操作');
                list.append(node('p','ss-quick-empty',text));
            }
            const messages=[];
            if(hidden.length)messages.push(T('解锁后可搜索日记和时间轴'));
            if(busy.size&&!results.length)messages.push(T('正在搜索…'));
            if(failed.size)messages.push(T('暂时无法搜索{kind}，请重试',{kind:[...failed].map(k=>names[k]).join(' / ')}));
            status.textContent=messages.join(' · ');
            list.setAttribute('aria-busy',String(!!busy.size));
            list.scrollTop=oldScroll;
            const keep=previous?results.findIndex(el=>el.dataset.result===previous):-1;
            select(keep>=0?keep:Math.min(active,results.length-1),false);
            if(pendingEnter && (!busy.size || results.length)){
                pendingEnter=false;results[active]?.click();
            }
        }
        if(!term||!available.length){paint();return;}
        for(const kind of available)busy.add(kind);
        function run(){
            if(cancelled())return;
            for(const kind of available){
                const done=(hits,error)=>{
                    if(cancelled())return;
                    if(error)failed.add(kind);
                    else if(Array.isArray(hits) && !(source.locked()&&source.protectedScope(kind)))groups.set(kind,hits);
                    busy.delete(kind);
                };
                try{
                    const hits=providers[kind](term,limit+1,cancelled);
                    if(hits?.then)hits.then(value=>done(value),()=>done(null,true)).then(paint);
                    else done(hits);
                }catch(_){done(null,true);}
            }
            paint();
        }
        // 单次输入只调一次各数据源。输入法组字不会触发整库检索。
        if(immediate)run();
        else {paint();timer=setTimeout(run,110);}
    }
    function dismiss(){
        // close 事件下一帧才送达，先解绑返回键，避免拦住搜索结果刚打开的阅读页。
        releaseBack?.();releaseBack=null;
        dialog.close();
    }
    function bindMobileBack(){
        // 主页可能没有返回键监听。先登记最上层，避免与下方的备忘录等同时响应。
        const menu=win.ChronicleContextMenu,app=win.Capacitor?.Plugins?.App;
        const pop=menu?.pushBackLayer?.(()=>dismiss());
        let closed=false,binding;
        const onBack=()=>{
            if(!closed&&dialog.open&&!menu?.consumeBack?.())dismiss();
        };
        if(app?.addListener)Promise.resolve().then(()=>app.addListener('backButton',onBack)).then(handle=>{
            if(closed)return handle?.remove();
            binding=handle;
        }).catch(()=>{});
        return ()=>{
            closed=true;pop?.();
            if(binding)Promise.resolve(binding.remove()).catch(()=>{});
        };
    }
    function show(initial){
        if(dialog.open||blocked())return;
        win.closeMenu?.();
        query.value='';dialog.showModal();trigger.setAttribute('aria-expanded','true');
        // 手动改选只在这次搜索有效。明确指定的搜索范围优先于当前页面。
        const requested=initial??currentWorkspace();
        setScope(scopes.some(([key])=>key===requested)?requested:'all');
        if(mobile){releaseBack?.();releaseBack=bindMobileBack();}
    }
    trigger.onclick=()=>show();
    win.ChronicleSearch={open:show,goTo};
    function invalidate(){
        win.ChronicleUsageWorkspace?.cancelSearch?.();
        generation++;clearTimeout(timer);pendingEnter=false;
        query.value='';list.replaceChildren();results=[];status.textContent='';
    }
    function lockChanged(){
        if(!dialog.open || !source.locked())return;
        invalidate();dismiss();
    }
    doc.addEventListener('chronicle-journal-lock-changed', lockChanged);
    doc.addEventListener('chronicle-journal-lock-change', lockChanged);
    const observer=new MutationObserver(lockChanged);
    for(const target of [doc.documentElement,doc.body])observer.observe(target,{attributes:true,attributeFilter:['class']});
    cancel.onclick=()=>dismiss();
    dialog.addEventListener('close',()=>{
        if(dialog.open)return;
        invalidate();trigger.setAttribute('aria-expanded','false');releaseBack?.();releaseBack=null;
    });
    let outside=false,moved=false,origin;
    dialog.addEventListener('pointerdown',event=>{outside=event.target===dialog;moved=false;origin=[event.clientX,event.clientY];});
    dialog.addEventListener('click',event=>{if(outside&&event.target===dialog)dismiss();outside=false;});
    dialog.addEventListener('pointermove',event=>{
        if(origin&&Math.hypot(event.clientX-origin[0],event.clientY-origin[1])>8)moved=true;
    });
    dialog.addEventListener('pointerup',()=>{origin=null;});
    query.addEventListener('input',event=>{if(!event.isComposing){batch=40;render();}});
    query.addEventListener('compositionend',()=>{batch=40;render();});
    dialog.addEventListener('keydown',event=>{
        event.stopPropagation();if(event.isComposing||event.keyCode===229)return;
        if(event.key==='Escape'){event.preventDefault();dismiss();}
        else if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();picked=true;select(active+(event.key==='ArrowUp'?-1:1));query.focus();}
        else if(event.key==='Enter'&&event.target===query){event.preventDefault();if(results.length)results[active].click();else pendingEnter=list.getAttribute('aria-busy')==='true';}
    });
    doc.addEventListener('keydown',event=>{
        if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.altKey||event.shiftKey||!(event.metaKey||event.ctrlKey)||
            event.target.closest?.('input,textarea,select,[contenteditable=true]')||menuOpen()||blocked())return;
        if(event.key.toLowerCase()==='k'){event.preventDefault();show();return;}
        if(/^[1-6]$/.test(event.key)){event.preventDefault();go(nameFor(buttons[Number(event.key)-1]));}
    });
})(window);
