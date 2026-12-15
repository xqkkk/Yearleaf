/* 离线实时排版。CodeMirror 保存的仍是原始 Markdown，隐藏的标记不参与 HTML 渲染。
 * 只向已有文本框传值和选区，原来的保存、草稿、图文混排仍走各自的接口。 */
(function (root) {
    'use strict';
    const cm = root.ChronicleCM;
    if (!cm) return;
    const {EditorState, EditorView, Decoration, StateField, WidgetType, Compartment, Transaction} = cm;
    // 与阅读端一致，缩进保留为正文，代码块只由显式围栏开启。
    const parser = cm.parser.configure([cm.GFM,{remove:['IndentedCode']}]);
    const T = text => root.ChronicleI18n.t(text);
    class Marker extends WidgetType {
        constructor(kind, text) { super(); this.kind=kind; this.text=text; }
        eq(other) { return this.kind===other.kind && this.text===other.text; }
        toDOM(view) {
            const el=view.dom.ownerDocument.createElement('span');
            el.className='cmd-token cmd-'+this.kind;
            if(this.kind==='check'){
                const checked=this.text.toLowerCase()==='[x]';
                el.setAttribute('role','checkbox');el.setAttribute('aria-checked',String(checked));
                el.setAttribute('aria-label',checked?T('已完成'):T('未完成'));
                el.onmousedown=e=>e.preventDefault();
                el.onclick=e=>{
                    e.preventDefault();e.stopPropagation();
                    if(view.state.readOnly)return;
                    const at=view.posAtDOM(el);
                    if(view.state.sliceDoc(at,at+3)!==this.text)return;
                    view.dispatch({changes:{from:at+1,to:at+2,insert:checked?' ':'x'},userEvent:'input'});
                    view.focus();
                };
            }else el.textContent=this.text;
            return el;
        }
    }
    const conceal = Decoration.replace({});
    function layout(state) {
        const text=state.doc.toString(), ranges=[], atomic=[], excluded=[], formats=[];
        const hide=(from,to,kind,label)=>{
            if(to<=from)return;
            const d=kind?Decoration.replace({widget:new Marker(kind,label)}):conceal;
            const span=d.range(from,to);ranges.push(span);atomic.push(span);
        };
        const mark=(from,to,cls)=>{if(from<to)ranges.push(Decoration.mark({class:'cmd-'+cls}).range(from,to));};
        const line=(pos,cls)=>ranges.push(Decoration.line({class:'cmd-'+cls}).range(state.doc.lineAt(pos).from));
        const withSpace=end=>text[end]===' '?end+1:end;
        parser.parse(text).iterate({enter(token){
            const {from,to,name}=token;
            if(name.startsWith('ATXHeading'))line(from,'h'+name.at(-1));
            const kind=({StrongEmphasis:'bold',Emphasis:'italic',Strikethrough:'strike',InlineCode:'code'})[name];
            if(kind)formats.push({name:kind,from,to,start:token.node.firstChild.to,end:token.node.lastChild.from});
            switch(name){
                case 'StrongEmphasis':mark(from,to,'bold');break;
                case 'Emphasis':mark(from,to,'italic');break;
                case 'Strikethrough':mark(from,to,'strike');break;
                case 'EmphasisMark':case 'StrikethroughMark':hide(from,to);break;
                case 'HeaderMark':hide(from,withSpace(to));break;
                case 'QuoteMark':line(from,'quote');hide(from,withSpace(to));break;
                case 'ListMark':{
                    const s=text.slice(from,to);
                    if(/^[-+*] \[[ xX]\] /.test(text.slice(from,from+6)))hide(from,withSpace(to));
                    else hide(from,withSpace(to),'bullet',s.length===1?'•':s);
                    break;
                }
                case 'TaskMarker':hide(from,to,'check',text.slice(from,to));break;
                case 'Link':{
                    const open=token.node.firstChild,close=open?.nextSibling;
                    if(open && close?.name==='LinkMark' && text[close.from]===']'){
                        hide(from,open.to);mark(open.to,close.from,'link');hide(close.from,to);
                        formats.push({name:'link',from,to,start:open.to,end:close.from});
                        excluded.push([close.from,to]);
                    }
                    break;
                }
                case 'InlineCode':mark(from,to,'code');excluded.push([from,to]);break;
                case 'FencedCode':{
                    excluded.push([from,to]);
                    const last=state.doc.lineAt(to).number;
                    for(let n=state.doc.lineAt(from).number;n<=last;n++)line(state.doc.line(n).from,'pre');
                    break;
                }
                case 'CodeMark':hide(from,to);break;
                case 'HorizontalRule':hide(from,to,'rule','');break;
                case 'Escape':hide(from,from+1);break;
                case 'TableHeader':line(from,'table-head');break;
                case 'TableRow':line(from,'table-row');break;
                case 'TableDelimiter':mark(from,to,'delimiter');break;
            }
        }});
        // 标记扩展与阅读器一致，不处理代码中的字面量。
        let index=0;
        for(const m of text.matchAll(/==([^=\n](?:[^\n]*?))==|<u>(.+?)<\/u>|<mark>(.+?)<\/mark>/gi)){
            const from=m.index, to=from+m[0].length;
            while(index<excluded.length&&excluded[index][1]<=from)index++;
            if(excluded[index]?.[0]<=from || (from&&text[from-1]==='\\'))continue;
            const open=from+(m[1]?2:m[2]?3:6), end=to-(m[1]?2:m[2]?4:7);
            const name=m[2]?'underline':'highlight';
            formats.push({name,from,to,start:open,end});
            hide(from,open);mark(open,end,name);hide(end,to);
        }
        return {visible:Decoration.set(ranges,true),hidden:Decoration.set(atomic,true),formats};
    }
    const display=StateField.define({
        create:layout,
        update(value,tr){return tr.docChanged?layout(tr.state):value;},
        provide:field=>[EditorView.decorations.from(field,s=>s.visible),
            EditorView.atomicRanges.of(view=>view.state.field(field).hidden)]
    });
    const syntax=/(?:^|\n) {0,3}(?:#{1,6} |>|[-*+] |\d+[.)] |[-*_]{3,}\s*(?:$|\n)|\x60{3}|~{3})|(?:\*\*|__|~~|==).+?(?:\*\*|__|~~|==)|\*[^*\n]+\*|_[^_\n]+_|\x60[^\n]+\x60|<(?:u|mark)>|\]\(|\|.*\|/i;
    function mount(input, events) {
        const doc=input.ownerDocument, win=doc.defaultView;
        const readonly=new Compartment(), isReadOnly=()=>input.disabled||input.readOnly;
        const access=()=>[EditorState.readOnly.of(isReadOnly()),EditorView.editable.of(!isReadOnly())];
        let syncing=false, view, closed=false;
        const nativeSelect=input.setSelectionRange.bind(input);
        const selection=()=>({anchor:input.selectionDirection==='backward'?input.selectionEnd:input.selectionStart,
            head:input.selectionDirection==='backward'?input.selectionStart:input.selectionEnd});
        function publish(update){
            if(syncing||closed||(!update.docChanged&&!update.selectionSet))return;
            const {from,to,anchor}=update.state.selection.main;
            syncing=true;
            try {
                if(update.docChanged)input.value=update.state.doc.toString();
                nativeSelect(from,to,anchor===to?'backward':'forward');
                if(update.docChanged)input.dispatchEvent(new win.Event('input',{bubbles:true}));
                events.selection();
            }finally{syncing=false;}
        }
        function bridge(e){
            const forwarded = new win.Event(e.type,{cancelable:true});
            Object.defineProperty(forwarded,'clipboardData',{value:e.clipboardData});
            Object.defineProperty(forwarded,'dataTransfer',{value:e.dataTransfer});
            input.dispatchEvent(forwarded);
            if(forwarded.defaultPrevented){e.preventDefault();e.stopPropagation();return true;}
            return false;
        }
        function boundary(pos,forward){
            const spans=view.state.field(display).formats;
            let span;
            while((span=spans.find(item=>forward?item.end===pos:item.start===pos)))pos=forward?span.to:span.from;
            return pos;
        }
        function onKey(event){
            if(event.isComposing||event.keyCode===229)return false;
            const sel=view.state.selection.main;
            if(!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
                const end=view.state.doc.lineAt(sel.to).to;
                const right=boundary(sel.to,true),left=boundary(sel.from,false);
                if((event.key==='ArrowRight'&&right>sel.to)||(event.key==='ArrowLeft'&&left<sel.from)||
                        (event.key==='End'&&right===end&&right>sel.to)){
                    const anchor=event.key==='ArrowLeft'?left:right;
                    view.dispatch({selection:{anchor},scrollIntoView:true});
                    return true;
                }
                // 行末的不可见闭合符必须留在上一行，尤其是下划线和链接。
                if(event.key==='Enter'&&sel.empty&&right>sel.to)view.dispatch({selection:{anchor:right}});
                if(event.key==='Backspace'&&sel.empty&&!isReadOnly()){
                    const span=view.state.field(display).formats.find(s=>s.to===sel.to);
                    if(span){
                        const first=span.start,last=span.end;
                        const char=Array.from(view.state.sliceDoc(first,last)).at(-1);
                        if(!char||last-first===char.length){
                            view.dispatch({changes:{from:span.from,to:span.to},selection:{anchor:span.from},userEvent:'delete.backward'});
                        }else{
                            view.dispatch({changes:{from:last-char.length,to:last},selection:{anchor:span.to-char.length},userEvent:'delete.backward'});
                        }
                        return true;
                    }
                }
            }
            if(events.onKey(event))return true;
            if(event.key==='Tab' || (events.inline && ['Backspace','Delete','ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(event.key))){
                const other=new win.KeyboardEvent('keydown',{key:event.key,code:event.code,cancelable:true,
                    ctrlKey:event.ctrlKey,metaKey:event.metaKey,shiftKey:event.shiftKey,altKey:event.altKey});
                input.dispatchEvent(other);
                if(other.defaultPrevented){event.preventDefault();return true;}
            }
            return false;
        }
        const opts=[
            display,EditorView.editorAttributes.of({class:"cmd-live"}),readonly.of(access()), EditorView.lineWrapping,cm.history(),
            EditorView.contentAttributes.of({'aria-label':input.getAttribute('aria-label')||input.labels?.[0]?.textContent||T('正文'),
                'spellcheck':'false','autocorrect':'off','autocapitalize':'off'}),
            EditorView.updateListener.of(publish),
            cm.Prec.highest(EditorView.domEventHandlers({
                keydown:onKey,
                paste:e=>e.clipboardData?.files?.length?bridge(e):false,
                drop:e=>e.dataTransfer?.files?.length?bridge(e):false,
                dragover:e=>e.dataTransfer?.types?.includes('Files')?bridge(e):false,
                compositionstart:e=>{bridge(e);return false;},
                compositionend:e=>{bridge(e);return false;},
                focus:e=>{bridge(e);return false;},blur:e=>{bridge(e);return false;}
            })),
            cm.keymap.of([...cm.historyKeymap,...cm.defaultKeymap])
        ];
        if(input.placeholder)opts.push(cm.placeholder(input.placeholder));
        if(input.maxLength>=0)opts.push(EditorState.changeFilter.of(tr=>tr.newDoc.length<=input.maxLength||tr.newDoc.length<=tr.startState.doc.length));
        const startState=()=>EditorState.create({doc:input.value,selection:selection(),extensions:opts});
        const restore=doc.activeElement===input, scroll=input.scrollTop;
        // 原生输入第一次形成 Markdown 时，把这一笔也交给撤销栈。
        const initial=events.before;
        events.before=null;
        view=new EditorView({state:initial?EditorState.create({...initial,extensions:opts}):startState(),parent:input.parentElement});
        if(initial){
            syncing=true;
            try {
                view.dispatch({changes:{from:0,to:initial.doc.length,insert:input.value},selection:selection(),userEvent:'format'});
            }finally{syncing=false;}
        }
        view.dom.chronicleSource=input;
        input.after(view.dom);input.classList.add('cmd-source');
        const observer=new win.MutationObserver(()=>{if(!closed)view.dispatch({effects:readonly.reconfigure(access())});});
        observer.observe(input,{attributes:true,attributeFilter:['disabled','readonly']});
        function sync(reset=false){
            if(syncing||closed)return;
            syncing=true;
            try{
                if(reset)view.setState(startState());
                else{
                    const sel=selection(),previous=view.state.selection.main;
                    const changes=view.state.doc.toString()===input.value?undefined:{from:0,to:view.state.doc.length,insert:input.value};
                    if(changes||previous.anchor!==sel.anchor||previous.head!==sel.head)
                        view.dispatch({changes,selection:sel,annotations:Transaction.addToHistory.of(false)});
                }
            }finally{syncing=false;}
        }
        input.focus=()=>{sync();view.focus();};
        input.select=()=>input.setSelectionRange(0,input.value.length);
        input.setSelectionRange=(a,b,direction)=>{nativeSelect(a,b,direction);sync();};
        if(restore){view.focus();view.scrollDOM.scrollTop=scroll;}
        return {
            view,sync,
            format(name,start,end){
                return view.state.field(display).formats.find(span=>span.name===name &&
                    ((span.start<=start&&span.end>=end)||(span.from===start&&span.to===end)));
            },
            apply(result){
                if(isReadOnly()||closed)return;
                sync();
                view.dispatch({changes:{from:result.from,to:result.to,insert:result.text},selection:{anchor:result.start,head:result.end},scrollIntoView:true,userEvent:'format'});
                view.focus();
            },
            destroy(){
                closed=true;observer.disconnect();view.destroy();input.classList.remove('cmd-source');
                delete input.focus;delete input.select;delete input.setSelectionRange;
            }
        };
    }
    root.ChronicleMarkdownLive={mount,needsView:value=>syntax.test(value)};
})(globalThis);
