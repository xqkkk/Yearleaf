/* 备忘录目录导航。文件夹名只用于显示，移动、返回上层及拖放始终使用稳定编号。 */
(function (root) {
    'use strict';
    const T = (text, params) => root.ChronicleI18n.t(text, params);
    function create({ host, adapter, node, button, list, navigate, refresh, repaint, flush, report, afterBulk }) {
        const doc = host.ownerDocument, win = doc.defaultView, menu = root.ChronicleContextMenu;
        const rootFolder = { id: '', name: T('根目录'), parentId: '' };
        let index = new Map([['', rootFolder]]), children = new Map(), locations = {}, counts = new Map();
        let current = '', selection = null, matches = [], anchor = '', modal = null, changing = false;
        const expanded = new Set(), pickedRevision = new Map();
        let byId = new Map();
        const label = (el, text) => { el.title = text; el.setAttribute('aria-label', text); return el; };
        const paths = {
            up: 'M20 12H4m7-7-7 7 7 7',
            add: 'M3 8h18M12 15h6m-3-3v6M3 19V6a2 2 0 012-2h5l2 3h7a2 2 0 012 2v10a1 1 0 01-1 1H4a1 1 0 01-1-1Z',
            select: 'M9 6h12M9 12h12M9 18h12M2 5l2 2 3-4M2 11l2 2 3-4M3 18h2',
            next: 'M9 5l7 7-7 7', more: 'M5 12h.3M12 12h.3M19 12h.3',
            root: 'M3 10l9-7 9 7v10h-6v-7H9v7H3Z'
        };
        function icon(name) {
            const shape = (tag, props) => {
                const part = doc.createElementNS('http://www.w3.org/2000/svg', tag);
                for (const [key, value] of Object.entries(props)) part.setAttribute(key, value);
                return part;
            };
            const svg = shape('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', 'aria-hidden': true });
            if (name === 'folder') {
                svg.classList.add('memo-directory-icon');
                svg.append(shape('path',{d:'M2 19V5.5A1.5 1.5 0 013.5 4H9l2.5 2.5h9A1.5 1.5 0 0122 8v11Z',fill:'currentColor'}),
                    shape('path',{d:'M3 9h18a1.5 1.5 0 011.5 1.6l-.8 8A1.6 1.6 0 0120 20H4a1.6 1.6 0 01-1.7-1.4l-.8-8A1.5 1.5 0 013 9Z',fill:'var(--folder-face, #e6bb69)'}));
            } else svg.append(shape('path',{d:paths[name],stroke:'currentColor','stroke-width':name==='more'?3:1.7,'stroke-linecap':'round','stroke-linejoin':'round'}));
            return svg;
        }
        function iconButton(type, text, action, cls='') {
            const el = label(button('', action, 'memo-fs-icon '+cls),text);
            el.append(icon(type)); return el;
        }
        function update(snapshot, notes) {
            byId = new Map(notes.map(n=>[n.id,n]));
            const previous = path(current);
            index = new Map([['',rootFolder]]); children = new Map(); counts = new Map();
            locations = snapshot.locations || {};
            for (const folder of snapshot.folders || []) {
                index.set(folder.id,folder);
                if (!children.has(folder.parentId)) children.set(folder.parentId,[]);
                children.get(folder.parentId).push(folder);
            }
            for (const group of children.values()) group.sort((a,b)=>a.name.localeCompare(b.name,root.ChronicleI18n.locale(),{numeric:true})||a.id.localeCompare(b.id));
            // 同步时当前文件夹可能已被移除，回到仍存在的最近一级。
            if (!index.has(current)) current = previous.reverse().find(folder=>index.has(folder.id))?.id || '';
            for (const id of expanded) if (!index.has(id)) expanded.delete(id);
            for (const note of notes) if (!note.deletedAt) {
                const id = location(note.id);
                counts.set(id,(counts.get(id)||0)+1);
            }
            // 从叶子向上累加，父目录也能看出子目录里有多少笔记。
            const order=[rootFolder];
            for(const folder of order)for(const child of children.get(folder.id)||[])order.push(child);
            for(let i=order.length-1;i>0;i--){
                const {id,parentId}=order[i];
                counts.set(parentId,(counts.get(parentId)||0)+(counts.get(id)||0));
            }
        }
        function location(id) { return index.has(locations[id]) ? locations[id] : ''; }
        function path(id) {
            const chain = [];
            while (id && index.has(id) && chain.length < index.size) {
                const folder=index.get(id); chain.push(folder); id=folder.parentId;
            }
            return [rootFolder,...chain.reverse()];
        }
        const fullPath = id => path(id).map(folder=>folder.name).join(' / ');
        const toolbar = node('div','memo-folder-bar'); toolbar.hidden = true;
        const createButton = iconButton('add',T('新建文件夹'),()=>nameDialog(null,current),'memo-folder-new');
        const selectButton = iconButton('select',T('批量选择'),()=>{selection=new Set();repaint();},'memo-select-memos');
        function leaveSelection() { selection=null; anchor=''; pickedRevision.clear(); }
        function setCurrent(id) { current=index.has(id)?id:''; leaveSelection(); }
        function pick(event,id) {
            if(changing)return true;
            if (!selection && !event.ctrlKey && !event.metaKey && !event.shiftKey) return false;
            const starting=!selection;
            selection ||= new Set();
            const start=matches.indexOf(anchor),end=matches.indexOf(id);
            if (event.shiftKey && start>=0 && end>=0) {
                for (const key of matches.slice(Math.min(start,end),Math.max(start,end)+1)) selection.add(key);
            } else {
                if (selection.has(id)) selection.delete(id); else selection.add(id);
                anchor=id;
            }
            if(starting)repaint();else paintSelection();
            return true;
        }
        function decorate(card,item,showLocation) {
            if (showLocation && index.size>1) {
                const name = fullPath(location(item.id));
                const trail = node('span','memo-card-path',name); trail.title=name; card.append(trail);
            }
            if (selection) {
                card.classList.add('is-selectable');
                card.setAttribute('aria-pressed',String(selection.has(item.id)));
                card.append(node('span','memo-select-box'));
            }
        }
        function paintSelection() {
            // 在勾选时记录版本，菜单打开后或确认期间其他设备的变更不能被覆盖。
            for(const id of pickedRevision.keys())if(!selection.has(id))pickedRevision.delete(id);
            for(const id of selection)if(!pickedRevision.has(id))pickedRevision.set(id,byId.get(id)?.revision);
            for (const card of list.querySelectorAll('.memo-note-card.is-selectable')) card.setAttribute('aria-pressed',String(selection.has(card.dataset.id)));
            const all = matches.length>0 && matches.length===selection.size;
            const toggle = button(all?T('取消全选'):T('全选'),()=>{
                selection=all?new Set():new Set(matches); paintSelection();
            },'memo-quiet memo-select-all');
            const move = button(T('移动 ({n})',{n:selection.size}),()=>moveDialog(null,[...selection]),'memo-primary memo-bulk-move');
            const extra=iconButton('more',T('批量操作'),()=>openBatchMenu(extra),'memo-bulk-actions');
            extra.setAttribute('aria-haspopup','menu');
            extra.disabled=move.disabled=!selection.size;
            toolbar.replaceChildren(toggle,move,extra,button(T('取消'),()=>{leaveSelection();repaint();},'memo-quiet memo-select-cancel'));
        }
        function openBatchMenu(target){
            if(changing||!selection?.size)return;
            const items=[...selection].map(id=>({id,revision:pickedRevision.get(id)}));
            const pinned=items.filter(item=>byId.get(item.id)?.pinned).length;
            const box=target.getBoundingClientRect();
            menu.open({document:doc,target,x:box.left,y:box.bottom+4,sheet:win.matchMedia('(hover: none)').matches,
                label:T('批量操作'),title:T('已选择 {n} 条笔记',{n:items.length}),items:[
                    {label:T('置顶'),disabled:pinned===items.length,action:()=>applyBulk('pin',items)},
                    {label:T('取消置顶'),disabled:!pinned,action:()=>applyBulk('unpin',items)},'-',
                    {label:T('移入回收站'),danger:true,action:()=>{
                        if(win.confirm(T('将这 {n} 条笔记移入回收站？之后可恢复到原文件夹。',{n:items.length})))return applyBulk('trash',items);
                    }}
                ]});
        }
        async function applyBulk(action,items) {
            if(changing||!selection)return;
            changing=true;toolbar.inert=true;
            const previous=selection;
            try{
                if(!await flush()){report(T('正在编辑的笔记还没保存好，请稍后再试。'));return;}
                if(selection!==previous)return;
                const result=await adapter.bulkChange({action,items});
                if(selection===previous){
                    if(result.failed.length)selection=new Set(result.failed);
                    else leaveSelection();
                }
                await afterBulk(action,result);
                const message=[];
                if(result.failed.length)message.push(T('有 {n} 条笔记没能保存。已保留选择，请重试。',{n:result.failed.length}));
                if(result.skipped.length)message.push(T('有 {n} 条笔记已变更或存在版本冲突，已跳过。',{n:result.skipped.length}));
                if(message.length){
                    const retry=items.filter(item=>selection?.has(item.id)&&result.failed.includes(item.id));
                    report(message.join(' '),retry.length?()=>{
                        if(selection?.size===retry.length&&retry.every(item=>selection.has(item.id)))return applyBulk(action,retry);
                    }:null);
                }
            }catch(_){
                report(T('操作未完成，笔记仍保留。请重试。'));
            }finally{changing=false;toolbar.inert=false;}
        }
        function paintNav() {
            const trail=node('nav','memo-folder-path'); trail.setAttribute('aria-label',T('文件夹路径'));
            const chain=path(current);
            toolbar.replaceChildren();
            if (current) {
                const parent=index.get(current).parentId;
                const up=iconButton('up',T('返回上一级'),()=>navigate(parent),'memo-folder-up');
                up.dataset.dropFolder=parent; toolbar.append(up);
            }
            for (const folder of chain) {
                const crumb=button('',()=>navigate(folder.id),'memo-crumb'); crumb.dataset.dropFolder=folder.id;
                if (!folder.id && current) crumb.append(icon('root')); else crumb.append(node('span','',folder.name));
                crumb.title=fullPath(folder.id); crumb.setAttribute('aria-label',folder.name);
                if (folder.id===current) crumb.setAttribute('aria-current','page');
                if (folder.id) trail.append(icon('next'));
                trail.append(crumb);
            }
            toolbar.append(trail);
            if (matches.length) toolbar.append(selectButton);
            if (current) toolbar.append(moreButton(index.get(current)));
            trail.scrollLeft=trail.scrollWidth;
        }
        function folderActions(folder) {
            return [
                {label:T('打开'),action:()=>navigate(folder.id)},
                {label:T('新建子文件夹'),action:()=>nameDialog(null,folder.id)},
                {label:T('重命名'),action:()=>nameDialog(folder)},
                {label:T('移动到…'),action:()=>moveDialog(folder)},'-',
                {label:T('删除文件夹…'),danger:true,action:()=>deleteDialog(folder)}
            ];
        }
        function moreButton(folder) {
            const el=iconButton('more',T('文件夹操作：{name}',{name:folder.name}),()=>{
                const box=el.getBoundingClientRect(),sheet=win.matchMedia('(hover: none)').matches;
                menu.open({document:doc,target:el,x:box.right,y:box.bottom+3,sheet,label:T('文件夹操作'),title:sheet?folder.name:'',items:folderActions(folder)});
            },'memo-folder-more');
            el.setAttribute('aria-haspopup','menu'); return el;
        }
        function folderRow(folder, depth, search) {
            const row=node('div','memo-folder-row');
            row.dataset.folderId=folder.id;row.dataset.dropFolder=folder.id;
            row.style.setProperty('--level',Math.min(depth,4));
            if (!search && children.has(folder.id)) {
                const open=expanded.has(folder.id);
                const toggle=iconButton('next',open?T('收起'):T('展开'),()=>{
                    if (open) expanded.delete(folder.id); else expanded.add(folder.id);
                    repaint();
                    list.querySelector('[data-folder-id="'+folder.id+'"] .memo-folder-toggle')?.focus({preventScroll:true});
                },'memo-folder-toggle');
                toggle.setAttribute('aria-expanded',String(open));row.append(toggle);
            }
            const enter=button('',()=>navigate(folder.id),'memo-folder-enter');
            enter.setAttribute('aria-label',folder.name);enter.title=fullPath(folder.id);
            const text=node('span','memo-folder-name',folder.name);
            if (search) text.append(node('small','memo-card-path',fullPath(folder.parentId)));
            const count=counts.get(folder.id)||0;
            enter.append(icon('folder'),text,label(node('small','memo-folder-count',String(count)),T('含子文件夹共 {n} 条笔记',{n:count})));
            // 展开按钮排在右边，图标不再因有无子文件夹而缩进，键盘顺序和视觉顺序一致。
            row.prepend(enter);row.append(moreButton(folder));
            menu.bind(row,()=>folderActions(folder),{label:T('文件夹操作'),title:folder.name});
            row.addEventListener('keydown',e=>{if(e.key==='F2'){e.preventDefault();nameDialog(folder);}});
            return row;
        }
        // 只绘制当前层及明确展开的分支。用迭代避免很深的目录占满调用栈。
        function branch(id, expandedIds, visit) {
            const stack=[{id,depth:0}];
            while(stack.length){
                const item=stack.pop();
                if (item.depth && visit(index.get(item.id),item.depth-1)===false) continue;
                if (item.depth && !expandedIds.has(item.id))continue;
                const group=children.get(item.id)||[];
                for(let i=group.length-1;i>=0;i--)stack.push({id:group[i].id,depth:item.depth+1});
            }
        }
        function render(items,query,scope,filtered) {
            matches=items.map(item=>item.id);
            if (scope==='trash')leaveSelection();
            if (selection) {
                const available=new Set(matches);
                for(const id of selection)if(!available.has(id))selection.delete(id);
            }
            toolbar.hidden=scope==='trash'||(index.size===1&&!selection);
            createButton.hidden=scope==='trash'||Boolean(selection);
            selectButton.hidden=scope==='trash'||Boolean(selection)||!matches.length;
            if(index.size===1&&selectButton.parentNode!==createButton.parentNode)createButton.after(selectButton);
            if (selection) paintSelection(); else if(!toolbar.hidden)paintNav();
            if (scope!=='active'||filtered||selection)return;
            const tree=node('div','memo-folder-tree'); tree.setAttribute('aria-label',T('文件夹'));
            if(query) {
                for(const folder of index.values())if(folder.id&&folder.name.toLocaleLowerCase().includes(query))tree.append(folderRow(folder,0,true));
            } else branch(current,expanded,(folder,depth)=>tree.append(folderRow(folder,depth,false)));
            if(tree.childElementCount)list.append(tree);
        }

        function closeDialog() {
            if (!modal || changing) return;
            const {dialog,release} = modal;
            modal=null; release?.(); dialog.close(); dialog.remove();
        }
        function makeDialog(heading,action,danger=false) {
            const dialog=node('dialog','memo-folder-dialog'),form=node('form','memo-folder-form');
            const title=node('h3','',heading),content=node('div','memo-folder-content');
            const error=node('p','memo-folder-error'),buttons=node('footer','memo-folder-buttons');
            error.setAttribute('role','alert');error.hidden=true;
            const submit=button(action,null,danger?'memo-danger':'memo-primary');
            submit.type='submit';buttons.append(button(T('取消'),closeDialog,'memo-quiet'),submit);
            dialog.setAttribute('aria-label',heading);
            form.append(title,content,error,buttons);dialog.append(form);
            function show(getPatch,focus) {
                if(modal)return;
                host.append(dialog);
                modal={dialog,release:menu?.pushBackLayer(closeDialog)};
                dialog.oncancel=e=>{e.preventDefault();closeDialog();};
                dialog.onkeydown=e=>e.stopPropagation();
                form.onsubmit=async e=>{
                    e.preventDefault();if(changing)return;
                    error.hidden=true;
                    try{
                        const patch=getPatch();
                        if(!patch)return;
                        submit.disabled=true;
                        await change(patch);
                        closeDialog();
                    }catch(failure){
                        error.textContent=failure.message;error.hidden=false;
                        submit.disabled=false;focus?.focus();
                    }
                };
                dialog.showModal();focus?.focus();focus?.select?.();
            }
            return {content,submit,show};
        }
        function nameBox() {
            const input=node('input','memo-folder-input');
            input.type='text';input.autocomplete='off';input.maxLength=200;
            input.placeholder=T('文件夹名称');input.setAttribute('aria-label',input.placeholder);
            return input;
        }
        function nameDialog(folder=null,parentId=current) {
            const box=makeDialog(folder?T('重命名文件夹'):T('新建文件夹'),folder?T('保存'):T('创建'));
            const input=nameBox();input.value=folder?.name||'';
            box.content.append(node('p','memo-folder-hint',fullPath(folder?.parentId??parentId)),input);
            box.show(()=>folder?{type:'rename',id:folder.id,name:input.value}:{type:'create',parentId,name:input.value},input);
        }
        function deleteDialog(folder) {
            const box=makeDialog(T('删除文件夹'),T('删除文件夹'),true);
            box.content.append(node('p','memo-folder-hint',T('删除“{name}”？其中的笔记和子文件夹会移到上一级，内容都会保留。',{name:folder.name})));
            box.show(()=>({type:'delete',id:folder.id}));
        }
        function moveDialog(folder,ids) {
            if(!folder&&!ids?.length)return;
            const box=makeDialog(folder?T('移动文件夹'):T('移动 {n} 条笔记',{n:ids.length}),T('移动到这里'));
            const tree=node('div','memo-move-tree'),destination=node('p','memo-folder-hint');
            const opened=new Set(),input=nameBox(),newRow=node('div','memo-move-new');
            let selected=folder?folder.parentId:location(ids[0]);
            for(const f of path(selected))opened.add(f.id);
            input.hidden=true;
            const newButton=iconButton('add',T('新建文件夹'),()=>{
                input.hidden=!input.hidden;
                if(!input.hidden)input.focus();
                else input.value='';
                paint();
            },'memo-move-create');
            newButton.append(node('span','',T('新建文件夹')));
            newRow.append(newButton,destination);
            tree.setAttribute('aria-label',T('选择目标文件夹'));
            box.content.append(tree,newRow,input);
            function choice(item,depth) {
                if(folder?.id===item.id)return false;
                const row=node('div','memo-destination');row.dataset.folderId=item.id;
                row.style.setProperty('--level',Math.min(8,depth));
                if(item.id && children.has(item.id)){
                    const open=opened.has(item.id);
                    const toggle=iconButton('next',open?T('收起'):T('展开'),()=>{
                        if(open)opened.delete(item.id);else opened.add(item.id);paint();
                    },'memo-folder-toggle');
                    toggle.setAttribute('aria-expanded',String(open));row.append(toggle);
                }
                const choose=button('',()=>{selected=item.id;opened.add(selected);paint();},'memo-destination-pick');
                choose.setAttribute('aria-pressed',String(selected===item.id));
                choose.title=fullPath(item.id);
                choose.append(icon(item.id?'folder':'root'),node('span','',item.name));
                row.append(choose);tree.append(row);
            }
            function paint() {
                const scroll=tree.scrollTop;
                tree.replaceChildren();choice(rootFolder,0);branch('',opened,(f,d)=>choice(f,d+1));
                tree.scrollTop=scroll;destination.textContent=fullPath(selected);
                newButton.setAttribute('aria-expanded',String(!input.hidden));
                box.submit.textContent=input.hidden?T('移动到这里'):T('新建并移入');
                box.submit.disabled=input.hidden&&(folder?selected===folder.parentId:ids.every(id=>location(id)===selected));
            }
            paint();
            box.show(()=>{
                const patch=folder?{type:'move',id:folder.id,parentId:selected}:{type:'moveNotes',ids,folderId:selected};
                if(!input.hidden)patch.createAt={type:'create',name:input.value,parentId:selected};
                return patch;
            });
            tree.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
        }
        async function change(patch) {
            if(changing)return;
            changing=true;
            try {
                if(!await flush())throw Error(T('正在编辑的笔记还没保存好，请稍后再试。'));
                let result;
                try {
                    result=await adapter.changeFolder(patch);
                } catch(error) {
                    // IPC 错误包含通道和文件名，只向用户展示可以处理的输入错误。
                    const known=[T('请输入文件夹名称'),T('文件夹名称过长，请控制在 200 字以内'),T('当前目录中已有同名文件夹'),
                        T('文件夹已不存在'),T('笔记不存在'),T('不能将文件夹移到自己或子文件夹中')];
                    throw Error(known.find(text=>error.message?.includes(text))||T('操作未完成，笔记仍保留。请重试。'));
                }
                leaveSelection();
                await refresh(patch,result);
            } finally {changing=false;}
        }
        function noteActions(id) {
            const items=[{label:T('移入文件夹…'),action:()=>moveDialog(null,[id])}];
            if(location(id)) items.push({label:T('移到上一级'),action:()=>{
                // 搜索、置顶与标签筛选可能跨目录，以上下文菜单所属笔记的位置为准。
                const parent=location(id);
                if(parent)drop(id,index.get(parent).parentId);
            }});
            if(index.size>1)items.push({label:T('在文件夹中显示'),action:()=>navigate(location(id),id)});
            return items;
        }
        function dropTarget(x,y,id) {
            for(const el of doc.elementsFromPoint(x,y)){
                const target=el.closest('[data-drop-folder]');
                if(target&&host.contains(target)&&target.dataset.dropFolder!==location(id))return target;
            }
            return null;
        }
        function drop(id,folderId) {
            return change({type:'moveNotes',ids:[id],folderId}).catch(error=>{repaint();report(error.message);});
        }
        function back() {
            if(modal){closeDialog();return true;}
            if(selection){leaveSelection();repaint();return true;}
            if(current){navigate(index.get(current).parentId);return true;}
            return false;
        }
        return { toolbar,createButton,selectButton,update,setCurrent,location,draftLocation:draft=>index.has(draft.folderId)?draft.folderId:'',render,pick,decorate,dropTarget,drop,
            noteActions,leaveSelection,back,closeDialog,createFolder:()=>nameDialog(),
            get current(){return current;},get hasFolders(){return index.size>1;},
            get selecting(){return Boolean(selection);},get dialogOpen(){return Boolean(modal);} };
    }
    root.ChronicleMemoFolders={create};
})(typeof globalThis!=='undefined'?globalThis:this);
