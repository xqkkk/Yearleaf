/* 共用写作工具。普通输入保留原生文本框，出现排版标记后切到就地排版，始终按相同的 Markdown 字符串保存。 */
(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.ChronicleMarkdownEditor=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
    'use strict';
    const T=(text,params,context)=>(globalThis.ChronicleI18n||require('./i18n.js')).t(text,params,context);
    const bindings=new WeakMap();
    // 正文使用 0，Markdown 的六级标题依次使用 1 到 6。
    const headingLevel = action => /^h[1-6]$/.test(action) ? Number(action[1]) : 0;
    const marks={bold:['**','**'],italic:['*','*'],strike:['~~','~~'],underline:['<u>','</u>'],highlight:['==','=='],code:['`','`']};
    function edit(value,start,end,action,forceAdd=false){
        value=String(value);start=Math.max(0,Math.min(value.length,start));end=Math.max(start,Math.min(value.length,end));
        const result=(from,to,text,a=from+text.length,b=a)=>({from,to,text,start:a,end:b,value:value.slice(0,from)+text+value.slice(to)});
        if(marks[action]){
            const [open,close]=marks[action],selected=value.slice(start,end);
            if(!forceAdd&&selected.startsWith(open)&&selected.endsWith(close)&&selected.length>open.length+close.length)
                return result(start,end,selected.slice(open.length,-close.length),start,end-open.length-close.length);
            if(!forceAdd&&value.slice(Math.max(0,start-open.length),start)===open&&value.slice(end,end+close.length)===close)
                return result(start-open.length,end+close.length,selected,start-open.length,end-open.length);
            const leading=selected.match(/^\s*/)[0].length,trailing=selected.match(/\s*$/)[0].length;
            if(selected&&leading+trailing>=selected.length)return null;
            const a=start+leading,b=end-trailing;
            return result(a,b,open+value.slice(a,b)+close,a+open.length,b+open.length);
        }
        if(action==='table'||action==='rule'||action==='codeblock'){
            const prefix=start&&!value.slice(0,start).endsWith('\n\n')?(value[start-1]==='\n'?'\n':'\n\n'):'';
            const content=action==='table'?'| '+T('项目')+' | '+T('内容')+' |\n| --- | --- |\n|  |  |':action==='rule'?'---':'```\n'+(value.slice(start,end)||T('代码'))+'\n```';
            const text=prefix+content+'\n\n';return result(start,end,text,action==='codeblock'?start+prefix.length+4:start+text.length,action==='codeblock'?start+prefix.length+content.length-4:start+text.length);
        }
        const from=start?value.lastIndexOf('\n',start-1)+1:0,last=end>start&&value[end-1]==='\n'?end-1:end;
        let to=value.indexOf('\n',last);if(to<0)to=value.length;
        const lines=value.slice(from,to).split('\n');
        const level=headingLevel(action);
        const patterns={list:/^[-+*] (?!\[[ xX]\] )/,ordered:/^\d+\. /,task:/^[-+*] \[[ xX]\] /,quote:/^> /};
        const pattern=level||action==='paragraph'?/^#{1,6}(?:[ \t]|$)/:patterns[action];
        if(!pattern)return null;
        const prefix=level?'#'.repeat(level)+' ':({paragraph:'',list:'- ',task:'- [ ] ',quote:'> '})[action];
        const toggle=level?!forceAdd&&lines.every(line=>line.trimStart().startsWith(prefix)):action!=='paragraph'&&lines.every(line=>pattern.test(line.trimStart()));
        const transformed=lines.map((line,index)=>{
            const indent=line.match(/^\s*/)[0],body=line.slice(indent.length);
            const clean=body.replace(['list','ordered','task'].includes(action)?/^(?:[-+*] (?:\[[ xX]\] )?|\d+\. )/:pattern,'');
            const marker=toggle?'':action==='ordered'?(index+1)+'. ':prefix;
            return indent+marker+clean;
        }).join('\n');
        if(start===end){const firstDelta=transformed.length-(to-from);return result(from,to,transformed,Math.max(from,Math.min(from+transformed.length,start+firstDelta)));}
        return result(from,to,transformed,from,from+transformed.length);
    }
    function continuation(value,start,end){
        if(start!==end)return null;
        const from=start?value.lastIndexOf('\n',start-1)+1:0,line=value.slice(from,start);
        const match=/^(\s*)(?:(\d+)\. |([-+*]) (\[[ xX]\] )?|(>) )(.*)$/.exec(line);
        if(!match)return null;
        if(!match[6].trim()){
            // Markdown 中普通文字紧跟列表会并入最后一个列表项。退出时保留段落分隔。
            const gap=from>0&&!value.slice(0,from).endsWith('\n\n')?'\n':'';
            return{from,to:start,text:gap,start:from+gap.length,end:from+gap.length,value:value.slice(0,from)+gap+value.slice(start)};
        }
        const marker=match[2]?(Number(match[2])+1)+'. ':match[3]?match[3]+' '+(match[4]?'[ ] ':''):'> ';
        const text='\n'+match[1]+marker;return{from:start,to:end,text,start:start+text.length,end:start+text.length,value:value.slice(0,start)+text+value.slice(end)};
    }
    // 工具栏只常驻最常用的三级标题，快捷键覆盖全部六级。
    const tools=[
        ['bold',T('粗体'),'B','b'],['italic',T('斜体'),'I','i'],['underline',T('下划线'),'U','u'],
        ['highlight',T('高亮'),'A','shift+h'],['strike',T('删除线'),'S','shift+x'],
        ['h1',T('一级标题'),'H1','1'],['h2',T('二级标题'),'H2','2'],['h3',T('三级标题'),'H3','3'],
        ['quote',T('引用'),'❝','shift+9'],['list',T('无序列表'),'•','shift+8'],['ordered',T('有序列表'),'1.','shift+7'],
        ['task',T('任务清单'),'☑','shift+4'],['link',T('插入链接'),'↗','k'],
        ['code',T('行内代码'),'‹›','e'],['codeblock',T('代码块'),'{ }','alt+c'],
        ['table',T('插入表格'),'▦'],['rule',T('分隔线'),'—']
    ];
    const shortcuts=new Map(tools.filter(t=>t[3]).map(([name,,,key])=>[key,name]));
    shortcuts.set('0','paragraph');
    for(let level=4;level<=6;level++)shortcuts.set(String(level),'h'+level);
    const icons={
        quote:'M10 6H5v7h5V6zm0 7c0 2-1 4-4 5m13-12h-5v7h5V6zm0 7c0 2-1 4-4 5',
        list:'M9 6h11M9 12h11M9 18h11M4 6h.6M4 12h.6M4 18h.6',
        ordered:'M10 7h11m-11 10h11M3 5l2-1v6m-1.5 0H7M3 15a2 2 0 114 0c0 1.4-3 3-4 5h4',
        task:'M20 11v7c0 1.2-.8 2-2 2H6c-1.2 0-2-.8-2-2V6c0-1.2.8-2 2-2h9M8 11l4 4 9-10',
        link:'M10 13a4 4 0 006 0l4-4a4.25 4.25 0 00-6-6l-2 2M14 11a4 4 0 00-6 0l-4 4a4.25 4.25 0 006 6l2-2',
        code:'M8 6l-6 6 6 6M16 6l6 6-6 6', codeblock:'M8 3H7a2 2 0 00-2 2v4q0 3-3 3 3 0 3 3v4a2 2 0 002 2h1M16 3h1a2 2 0 012 2v4q0 3 3 3-3 0-3 3v4a2 2 0 01-2 2h-1',
        table:'M5 4h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2ZM3 9h18M3 14.5h18M9 9v11',
        rule:'M3 12h18'
    };
    // 只移动按钮本身，不克隆命令或重建输入区。浏览器缩放、切换双栏和折叠屏时按实际宽度重排。
    let nextToolbar=0;
    function adaptiveTools(shell,toolbar,buttons,node,button,focus){
        const doc=shell.ownerDocument,win=doc.defaultView;
        const panel=node('div','cmd-more-panel'),overflow=node('div','cmd-more-tools');
        const more=button(T('更多格式'),'…',()=>show(panel.hidden),toolbar);
        more.classList.add('cmd-more');
        panel.id='cmd-more-panel-'+(++nextToolbar);
        panel.setAttribute('role','group');panel.setAttribute('aria-label',T('更多格式'));
        panel.append(overflow);toolbar.after(panel);
        more.setAttribute('aria-controls',panel.id);
        let disposed=false;
        function show(open){
            panel.hidden=!open;more.setAttribute('aria-expanded',String(open));
            if(open)doc.addEventListener('pointerdown',outside,true);
            else doc.removeEventListener('pointerdown',outside,true);
        }
        function outside(e){if(!shell.contains(e.target))show(false);}
        function key(e){
            if(panel.hidden||e.key!=='Escape'||e.isComposing)return;
            e.preventDefault();e.stopPropagation();show(false);focus();
        }
        function fit(){
            if(disposed||!toolbar.clientWidth)return;
            const active=doc.activeElement;
            const moveFocus=overflow.contains(active)||active===more;
            // 放回原位一次测量，分隔线、外部表情按钮与自定义字号均计入可用空间。
            for(const item of [...overflow.children])toolbar.insertBefore(item,more);
            more.hidden=false;
            const style=win.getComputedStyle(toolbar);
            const gap=parseFloat(style.columnGap)||0;
            const inner=toolbar.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
            const width=el=>{
                const style=win.getComputedStyle(el);
                return el.offsetWidth+(parseFloat(style.marginLeft)||0)+(parseFloat(style.marginRight)||0);
            };
            const fixed=[...toolbar.children].filter(el=>el!==more&&!el.dataset.command);
            const space=inner-fixed.reduce((sum,el)=>sum+width(el)+gap,0);
            const used=buttons.map(el=>width(el)+gap);
            const extra=panel.childElementCount>1;
            if(!extra&&used.reduce((sum,w)=>sum+w,0)-gap<=space){
                more.hidden=true;show(false);
            }else{
                let left=space-more.offsetWidth,split=0;
                while(split<used.length&&left>=used[split]){
                    left-=used[split];split++;
                }
                // 标题、列表与插入工具尽量成组留在同一行。
                for(const [first,last] of [['h1','h3'],['list','task'],['link','rule']]){
                    const start=buttons.findIndex(b=>b.dataset.command===first);
                    if(split>start&&split<=buttons.findIndex(b=>b.dataset.command===last))split=start;
                }
                overflow.append(...buttons.slice(split));
            }
            if(moveFocus&&active.isConnected)(active.offsetWidth?active:more.hidden?buttons[0]:more).focus({preventScroll:true});
        }
        show(false);
        shell.addEventListener('keydown',key,true);
        overflow.addEventListener('click',e=>{if(e.target.closest('[data-command]'))show(false);});
        const observer=new win.ResizeObserver(fit);
        observer.observe(toolbar);observer.observe(more);
        const attrs=new win.MutationObserver(fit);
        attrs.observe(more,{attributes:true,attributeFilter:['data-size-label']});
        fit();
        return{
            addExtra(element){
                panel.append(element);
                more.title=T('更多格式和字号');more.setAttribute('aria-label',more.title);
                more.hidden=false;fit();
            },
            reset(){show(false);},
            destroy(){
                disposed=true;show(false);observer.disconnect();attrs.disconnect();
                shell.removeEventListener('keydown',key,true);
            }
        };
    }
    function attach(options){
        const area=options.textarea;
        if(bindings.has(area))return bindings.get(area);
        const doc=area.ownerDocument,win=doc.defaultView,inline=!!options.inline;
        const node=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
        const shell=inline?null:node('section','chronicle-md-editor is-markdown');
        const toolbar=inline?null:node('div','cmd-toolbar'),buttons=[];
        const target=()=>options.getTarget?.()||area;
        const canWrite=input=>input&&!input.disabled&&!input.readOnly;
        let live=null,composing=false,linkForm=null,destroyed=false,pending=null,before=null;
        function button(label,caption,fn,parent){
            const el=node('button','cmd-button',caption);
            el.type='button';el.title=label;el.setAttribute('aria-label',label);
            el.addEventListener('mousedown',e=>e.preventDefault());
            el.onclick=fn;parent.append(el);return el;
        }
        if(shell){
            const panes=node('div','cmd-panes');
            toolbar.setAttribute('role','toolbar');toolbar.setAttribute('aria-label',T('格式工具'));
            area.before(shell);shell.append(toolbar,panes);panes.append(area);
            if(options.preview)options.preview.hidden=true;
            const mac=/Mac|iPhone|iPad/.test(win.navigator.platform);
            for(const [name,label,caption,key] of tools){
                const el=button(label,caption,()=>command(name),toolbar);
                el.dataset.command=name;
                if(icons[name]){
                    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
                    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
                    const path=doc.createElementNS(svg.namespaceURI,'path');
                    path.setAttribute('d',icons[name]);svg.append(path);el.replaceChildren(svg);
                }
                if(key){
                    const chord=(mac?'Meta+':'Control+')+key.split('+').map(k=>k[0].toUpperCase()+k.slice(1)).join('+');
                    el.setAttribute('aria-keyshortcuts',chord);
                    el.title=label+'  '+(mac?chord.replace('Meta+','⌘').replace('Alt+','⌥').replace('Shift+','⇧'):chord.replace('Control+','Ctrl+'));
                }
                buttons.push(el);
            }
            const emoji=area.parentElement.parentElement.previousElementSibling;
            if(emoji?.classList.contains('calendar-emoji-toolbar')){
                toolbar.prepend(...emoji.children);emoji.remove();
            }
        }
        const layout=toolbar?adaptiveTools(shell,toolbar,buttons,node,button,()=>target().focus({preventScroll:true})):null;
        function active(input,name,row){
            const {value,selectionStart:start,selectionEnd:end}=input,entry=marks[name];
            const writer=bindings.get(input);
            if(writer?.hasLive&&entry)return !!writer.format(name,start,end);
            if(entry){
                const [open,close]=entry;
                if(name==='italic'&&value.slice(Math.max(0,start-2),start)==='**'&&value.slice(end,end+2)==='**')return false;
                return value.slice(Math.max(0,start-open.length),start)===open&&value.slice(end,end+close.length)===close;
            }
            if(headingLevel(name))return row.startsWith('#'.repeat(headingLevel(name))+' ');
            return ({quote:/^> /,list:/^[-*+] (?!\[[x X]\] )/,ordered:/^\d+\. /,task:/^[-*+] \[[ xX]\] /})[name]?.test(row);
        }
        function paint(){
            if(!toolbar)return;
            const input=target();
            const start=input.selectionStart,value=input.value;
            const row=value.slice(start?value.lastIndexOf('\n',start-1)+1:0,start+64).trimStart();
            for(const b of buttons){
                const name=b.dataset.command;
                const enabled=bindings.get(input)?.pending===name||active(input,name,row);
                if(enabled!==undefined&&b.getAttribute('aria-pressed')!==String(enabled))b.setAttribute('aria-pressed',String(enabled));
            }
        }
        function selection(){
            if(inline)bindings.get(area.closest('.cmd-panes')?.querySelector('textarea:not(.memo-flow-text)'))?.paint();
            else paint();
        }
        function useLive(force=false){
            if(destroyed||live||!root.ChronicleMarkdownLive||composing)return;
            if(!inline && root.ChronicleDiaryImages?.has(area.value))return;
            if(force||root.ChronicleMarkdownLive.needsView(area.value))
                live=root.ChronicleMarkdownLive.mount(area,{inline,onKey,selection,before:force?null:before});
        }
        function refresh(){
            if(destroyed||composing)return;
            pending=null;before=null;closeLink();layout?.reset();
            if(live && (!root.ChronicleMarkdownLive.needsView(area.value)||(!inline&&root.ChronicleDiaryImages?.has(area.value)))){
                live.destroy();live=null;
            }
            if(live)live.sync(true);else useLive();
            paint();
        }
        function setReadOnly(value){
            area.readOnly=!!value;
            for(const b of buttons)b.disabled=!!value;
            if(value)closeLink();
        }
        function apply(result){
            if(!result||result.value===area.value||!canWrite(area)||composing||destroyed)return;
            if(area.maxLength>=0&&result.value.length>area.maxLength)return;
            useLive(true);
            if(live)live.apply(result);
            else {
                area.focus({preventScroll:true});
                area.setRangeText(result.text,result.from,result.to,'end');
                area.setSelectionRange(result.start,result.end);
                area.dispatchEvent(new win.Event('input',{bubbles:true}));
            }
        }
        function closeLink(){linkForm?.remove();linkForm=null;}
        function showLink(input){
            if(!shell)return;
            closeLink();
            const {value,selectionStart:start,selectionEnd:end}=input;
            linkForm=node('div','cmd-link-form');linkForm.setAttribute('role','group');linkForm.setAttribute('aria-label',T('插入链接'));
            const text=node('input'),url=node('input');text.type='text';text.placeholder=T('链接文字');text.setAttribute('aria-label',text.placeholder);
            text.value=value.slice(start,end);url.type='url';url.placeholder='https://';url.setAttribute('aria-label',T('链接地址'));
            const error=node('small','cmd-link-error');error.setAttribute('role','status');linkForm.append(text,url);
            const insert=()=>{
                const address=url.value.trim();
                if(!/^(https?:\/\/|mailto:)\S+$/i.test(address)){error.textContent=T('请输入 http、https 或 mailto 链接。');url.focus();return;}
                if(!input.isConnected||input.value!==value){closeLink();return;}
                const label=(text.value||address).replace(/[\[\]\\]/g,'\\$&');
                const token='['+label+']('+address.replace(/\(/g,'%28').replace(/\)/g,'%29')+')';closeLink();
                bindings.get(input)?.apply({from:start,to:end,text:token,start:start+token.length,end:start+token.length,value:value.slice(0,start)+token+value.slice(end)});
            };
            button(T('插入链接'),T('插入'),insert,linkForm);
            button(T('取消插入链接'),T('取消'),()=>{closeLink();input.focus();},linkForm);
            linkForm.append(error);toolbar.after(linkForm);
            linkForm.onkeydown=e=>{
                if(e.isComposing||e.keyCode===229)return;
                if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeLink();input.focus();}
                if(e.key==='Enter'){e.preventDefault();e.stopPropagation();insert();}
            };
            url.focus();
        }
        function command(name,fromShortcut=false){
            const input=target();
            if(composing||!canWrite(area)||!canWrite(input))return;
            if(name==='link'){
                if(inline)return bindings.get(area.closest('.cmd-panes')?.querySelector('textarea:not(.memo-flow-text)'))?.command(name);
                return showLink(input);
            }
            if(input!==area)return bindings.get(input)?.command(name,fromShortcut);
            const {value,selectionStart:start,selectionEnd:end}=input;
            const span=live?.format(name,start,end);
            if(span&&start!==end){
                const text=value.slice(span.start,span.end);
                const offset=span.start-span.from;
                apply({from:span.from,to:span.to,text,value:value.slice(0,span.from)+text+value.slice(span.to),
                    start:Math.max(span.from,start-offset),end:Math.min(span.from+text.length,end-offset)});
                return;
            }
            if(marks[name]&&start===end){
                if(span&&span.end===end){
                    input.setSelectionRange(span.to,span.to);input.focus();selection();return;
                }
                pending=pending?.name===name?null:{name,start,value};
                input.focus({preventScroll:true});selection();return;
            }
            pending=null;
            // 已解析的正文以语法树为准，不能把粗体的双星号当成斜体的单星号再去掉一层。
            apply(edit(value,start,end,name,headingLevel(name)?fromShortcut:!!live&&!span));
        }
        function onKey(e){
            if(e.defaultPrevented||!canWrite(area)||e.isComposing||e.keyCode===229||composing)return false;
            if(e.metaKey||e.ctrlKey){
                const code=e.code?.match(/^(?:Key|Digit)(.)$/)?.[1]?.toLowerCase()||e.key.toLowerCase();
                const action=shortcuts.get((e.shiftKey?'shift+':'')+(e.altKey?'alt+':'')+code);
                if(action){e.preventDefault();e.stopPropagation();command(action,true);return true;}
            }
            if(e.key==='Enter'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey){
                const next=continuation(area.value,area.selectionStart,area.selectionEnd);
                if(next){e.preventDefault();apply(next);return true;}
            }
            if(pending&&['Enter','Escape','ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Backspace','Delete'].includes(e.key)){
                pending=null;selection();
            }
            return false;
        }
        function onInput(){
            if(destroyed||composing)return;
            if(live)live.sync();
            else useLive();
            before=null;
            if(pending){
                const {name,start,value}=pending;pending=null;
                const end=area.selectionEnd,after=area.value;
                if(end>start&&after.slice(0,start)===value.slice(0,start)&&after.slice(end)===value.slice(start)){
                    win.queueMicrotask(()=>{
                        if(area.value!==after||destroyed)return;
                        const result=edit(after,start,end,name);
                        if(result){result.start=result.end;apply(result);}
                    });
                }
            }
            selection();
        }
        const remember=()=>{if(!live&&!composing)before={doc:area.value,selection:{anchor:area.selectionStart,head:area.selectionEnd}};};
        const begin=()=>{remember();composing=true;closeLink();};
        const end=()=>{composing=false;win.queueMicrotask(onInput);};
        const listeners={beforeinput:remember,input:onInput,keydown:onKey,select:selection,click:selection,keyup:selection,compositionstart:begin,compositionend:end};
        for(const [type,fn] of Object.entries(listeners))area.addEventListener(type,fn);
        const api={refresh,paint,command,apply,setReadOnly,setEnabled:()=>refresh(),get enabled(){return true;},get mode(){return 'edit';},get pending(){return pending?.name;},
            addExtra:element=>layout?.addExtra(element),
            get hasLive(){return !!live;},format:(...args)=>live?.format(...args),
            destroy(){
                destroyed=true;layout?.destroy();live?.destroy();live=null;closeLink();
                for(const [type,fn] of Object.entries(listeners))area.removeEventListener(type,fn);
                if(shell){shell.before(area);shell.remove();}
                bindings.delete(area);
            }
        };
        bindings.set(area,api);
        if(options.readOnly!==undefined)setReadOnly(options.readOnly);
        refresh();return api;
    }
    return{attach,edit,continuation,get:input=>bindings.get(input)};
});
