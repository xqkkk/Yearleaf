(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.ChronicleTaskEditor=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
    'use strict';
    const T=(text,params,context)=>(globalThis.ChronicleI18n||require('./i18n.js')).t(text,params,context);
    const locale=()=>(globalThis.ChronicleI18n||require('./i18n.js')).locale();
    const FIELDS=['text','notes','done','urgent','important','images'],IMAGE_LIMIT=9;
    // 图片只保存附件描述；比较时用规整后的 JSON，避免数组引用不同被当成修改。
    function imageList(value){const model=root.CalendarSyncModel;if(model?.normalizeTodoImages)return model.normalizeTodoImages({images:value}).images||[];return Array.isArray(value)?value.filter(item=>item&&typeof item.id==='string'&&/^img_[A-Za-z0-9_-]{1,180}$/.test(item.id)).slice(0,IMAGE_LIMIT):[];}
    function dateKey(value){if(!value)return null;const m=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);if(!m)throw Error(T('请选择有效日期'));const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));if(d.getUTCFullYear()!==+m[1]||d.getUTCMonth()!==+m[2]-1||d.getUTCDate()!==+m[3])throw Error(T('请选择有效日期'));return [+m[1],+m[2],+m[3]].join('-');}
    function values(todo,date){return{text:String(todo?.text||''),notes:String(todo?.notes||''),done:!!todo?.done,urgent:!!todo?.urgent,important:!!todo?.important,images:JSON.stringify(imageList(todo?.images)),date:date||null};}
    function createController(options){
        function table(id){const value=options.getTables()[id];if(!value||value.archived)throw Error(T('所属日历已被删除或归档，编辑内容已保留'));return value;}
        function find(ref){const t=table(ref.tableId),list=ref.dateKey?(t.todoData||{})[ref.dateKey]:t.todos;const index=(list||[]).findIndex(v=>v.id===ref.id);return index<0?null:{table:t,list,index,todo:list[index]};}
        function begin(reference,initial={}){const ref={...reference,dateKey:dateKey(reference.dateKey)};const found=ref.id?find(ref):null;if(ref.id&&!found)throw Error(T('待办已被删除或移动'));const t=table(ref.tableId);const todo=found?.todo||{text:initial.text||'',notes:initial.notes||'',createdAt:0};return{ref,draftRef:{...ref},creating:!found,tableName:t.name||T('未命名日历'),base:values(todo,ref.dateKey),createdAt:todo.createdAt||0};}
        async function save(session,input,force=false){
            const desired=values(input,dateKey(input.date));desired.text=desired.text.trim();if(!desired.text)throw Error(T('请填写待办标题'));if(desired.notes.length>200000)throw Error(T('详细说明过长，请控制在 20 万字以内'));
            let found=session.creating?null:find(session.ref);if(!session.creating&&!found)throw Error(T('这项待办已被删除或移动，输入已保留'));
            const latest=found?values(found.todo,session.ref.dateKey):session.base;
            const changed=Object.keys(desired).filter(key=>desired[key]!==session.base[key]);
            const conflicts=changed.filter(key=>latest[key]!==session.base[key]&&latest[key]!==desired[key]);
            if(conflicts.length&&!force){const error=Error(T('这项待办在其他地方有更新，你的输入已保留。'));error.conflict=latest;throw error;}
            const next={...latest};for(const key of changed)next[key]=desired[key];
            const t=table(session.ref.tableId),created=session.creating;
            let todo=found?.todo;
            if(!todo){todo={id:options.createId(),text:next.text,done:next.done,urgent:next.urgent,important:next.important,createdAt:Date.now()};}
            for(const key of FIELDS){
                if(key==='images'){const list=JSON.parse(next.images||'[]');if(list.length)todo.images=list;else delete todo.images;continue;}
                if(key!=='notes'||next.notes!==''||Object.hasOwn(todo,'notes'))todo[key]=next[key];
            }
            if(next.notes!==latest.notes||(created&&next.notes))todo.notesUpdatedAt=options.timestamp?.()||Date.now();
            if(created||next.date!==session.ref.dateKey){
                if(found){found.list.splice(found.index,1);if(session.ref.dateKey&&!found.list.length)delete t.todoData[session.ref.dateKey];}
                let list;if(next.date){t.todoData ||= {};list=t.todoData[next.date] ||= [];}else list=t.todos ||= [];
                list.push(todo);
            }
            // Pin a retry to the same task and new date before attempting I/O.
            // A failed native write must never create a second task on retry.
            session.ref={...session.ref,id:todo.id,dateKey:next.date};session.creating=false;session.base=values(todo,next.date);session.createdAt=todo.createdAt;
            if(created||changed.length||session.pending){session.pending=true;await options.persist();session.pending=false;options.onChange?.();}
            return{reference:{...session.ref},todo};
        }
        return{begin,save};
    }
    // 复用标题的编辑入口。按钮和复选框自行处理，长按后的点击由菜单在捕获阶段拦截。
    function bindRowEdit(row, edit) {
        row.addEventListener('click', event => {
            const target = event.target;
            if (event.defaultPrevented || event.button !== 0 ||
                target.closest('button, input, a, [role="button"], [role="checkbox"], .task-notes-toggle')) return;
            // 说明预览也在 summary 里，只有展开/收起按钮和键盘操作才切换折叠状态。
            if (target.closest('.task-notes summary')) {
                if (event.detail === 0 && target.matches('summary')) return;
                event.preventDefault();
            }
            edit();
        });
    }
    function notesText(notes) {
        return root.ChronicleDiaryImages?.strip(notes, T('[图片]')) ?? notes;
    }
    function appendNotes(parent,todo){
        if(!String(todo?.notes||'').trim())return;
        const d=parent.ownerDocument,details=d.createElement('details');details.className='task-notes';
        const summary=d.createElement('summary'),preview=d.createElement('span');preview.className='task-notes-preview';preview.textContent=root.ChronicleDiaryMarkdown?.summary(todo.notes,'markdown',140)||notesText(todo.notes);
        const toggle=d.createElement('span');toggle.className='task-notes-toggle';toggle.textContent=T('展开说明');
        const full=d.createElement('div');full.className='task-notes-body';
        function paragraph(target,text){
            if(root.ChronicleDiaryMarkdown)root.ChronicleDiaryMarkdown.render(target,text,{format:'markdown',inlineImages:false,breaks:true});
            else target.textContent=notesText(text);
        }
        paragraph(full,todo.notes);
        // 只有展开时才读取行内图，列表滚动和搜索不触发附件下载。
        if(root.ChronicleMemoImages?.has(todo.notes))details.addEventListener('toggle',()=>{
            if(!details.open||full.querySelector('img'))return;
            const media=root.MobileDiary?.getMedia?.()||root.getDiaryMedia?.();
            if(!media?.urlForAttachment)return;
            const known=new Map(imageList(todo.images).map(item=>[item.id,item]));
            full.replaceChildren();
            for(const block of root.ChronicleMemoImages.parse(todo.notes)){
                if(block.type==='text'){if(block.value){const part=d.createElement('div');paragraph(part,block.value);full.append(part);}continue;}
                const meta=known.get(block.id);
                if(!meta){full.append(T('[图片]'));continue;}
                const img=d.createElement('img');img.alt=T('[图片]');full.append(img);
                Promise.resolve().then(()=>media.urlForAttachment(meta,{preview:true})).then(url=>{
                    if(url&&img.isConnected)img.src=url;
                }).catch(()=>{ /* 离线时保留图片占位 */ });
            }
        });
        summary.append(preview,toggle);details.append(summary,full);details.addEventListener('toggle',()=>{toggle.textContent=details.open?T('收起说明'):T('展开说明');});parent.append(details);
    }
    function appendImageBadge(parent,todo){const count=imageList(todo?.images).length;if(!count)return null;const d=parent.ownerDocument,badge=d.createElement('span');badge.className='task-image-count';badge.textContent=T('图片 {n}',{n:count});badge.title=T('这项待办附有 {n} 张图片',{n:count});parent.append(badge);return badge;}
    function create(options){
        const controller=createController(options),d=options.document||root.document;
        let dialog,session,returnFocus,busy=false,conflict=null,dirty=false,draftTimer,backBinding,backTicket=0,onSaved,imageState=[],viewer;
        const node=(tag,cls,text)=>{const n=d.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
        const byId=id=>d.getElementById(id);
        function inlineIds(){
            const notes=byId('taskEditorNotes').value;
            return root.CalendarSyncModel?.todoInlineIds?.(notes)??root.ChronicleDiaryImages?.idsIn(notes)??[];
        }
        function attachments(){
            const images=new Map();
            for(const id of inlineIds())if(session.inline.has(id))images.set(id,session.inline.get(id));
            for(const image of imageState)images.set(image.id,image);
            return [...images.values()];
        }
        function read(){return{text:byId('taskEditorTitle').value,notes:byId('taskEditorNotes').value,date:byId('taskEditorDate').value,done:byId('taskEditorDone').checked,urgent:byId('taskEditorUrgent').checked,important:byId('taskEditorImportant').checked,images:attachments()};}
        // ---------- 图片：原图存入附件库并排队上传，这里只记描述 ----------
        function mediaStore(){try{return options.media?.()||null;}catch(_){return null;}}
        function markDirty(){dirty=true;clearTimeout(draftTimer);draftTimer=setTimeout(keepDraft,400);}
        const live=current=>current===session&&dialog.open;
        function updateCount(){
            const count=attachments().length;
            byId('taskEditorAddImage').hidden=count>=IMAGE_LIMIT;
            byId('taskEditorImageCount').textContent=count?count+' / '+IMAGE_LIMIT:'';
        }
        // 粘贴、拖入、选择文件和裁剪都是异步的。等最后一张图写入说明后，再执行之前请求的保存。
        function finishImages(current){
            if(!live(current)||current.pendingImages||current.notesEditor?.pending||current.editingImage)return;
            const requested=current.saveAfterImages;
            current.saveAfterImages=null;
            updateCount();
            if(current.imageError)byId('taskEditorStatus').textContent=current.imageError;
            else if(requested)save(requested.force);
        }
        function mountNotes(images){
            const current=session, editor=root.ChronicleDiaryImages, area=byId('taskEditorNotes');
            current.writer=root.ChronicleMarkdownEditor?.attach({textarea:area,getTarget:()=>current.notesEditor?.activeTextarea()||area});
            const existing=new Set(inlineIds());
            current.inline=new Map(images.map(image=>[image.id,image]));
            imageState=images.filter(image=>!existing.has(image.id));
            current.pendingImages=0;
            if(!editor?.createEditor||!root.ChronicleMemoImages)return;
            const staged=new Set();
            current.notesEditor=editor.createEditor({
                textarea:area,hostId:'taskEditorNotesFlow',markdownEditor:()=>current.writer,
                labels:{group:T('待办图文说明'),first:T('详细说明（选填）'),after:T('详细说明（图片后）'),image:T('待办图片')},
                readOnly:()=>busy||current!==session,
                getMedia(){
                    const store=mediaStore();
                    if(!store)return null;
                    return {...store,metadataFor:id=>current.inline.get(id)||store.metadataFor?.(id),
                        async addImage(file,replacingId){
                            if(!live(current))throw Error();
                            // 一次粘贴多张时，前几张还没插入文本框，也占用名额。
                            const hasRoom=()=>{
                                const ids=new Set([...attachments().map(item=>item.id),...staged]);
                                if(replacingId&&area.value.split('chronicle-asset:'+replacingId+')').length===2)ids.delete(replacingId);
                                return ids.size<IMAGE_LIMIT;
                            };
                            const full=()=>{
                                current.imageError=T('每项待办最多 {limit} 张图片',{limit:IMAGE_LIMIT});
                                throw Error(current.imageError);
                            };
                            if(!hasRoom())full();
                            const image=imageList([await store.addImage(file)])[0];
                            if(!image||!live(current))throw Error();
                            if(!hasRoom())full();
                            staged.add(image.id);
                            current.inline.set(image.id,image);
                            return image;
                        }};
                },
                openImage:id=>{const meta=current.inline.get(id);if(meta)showImage(meta);},
                onPending(count){
                    if(!live(current))return;
                    if(!current.inlinePending&&count)current.imageError='';
                    current.inlinePending=count;
                    if(!count){staged.clear();finishImages(current);}
                },
                notice(text,kind){
                    if(!live(current))return;
                    if(text&&kind==='error')current.imageError ||= text;
                    byId('taskEditorStatus').textContent=current.imageError||text;
                }
            });
            current.notesEditor.sync(true);
        }
        function renderImages(){
            const grid=byId('taskEditorImages');if(!grid)return;grid.replaceChildren();const media=mediaStore();
            imageState.forEach((image,index)=>{
                const item=node('div','task-editor-image'),show=node('button','task-editor-image-open'),img=node('img'),remove=node('button','task-editor-image-remove','×');
                show.type='button';show.setAttribute('aria-label',T('查看第 {n} 张图片',{n:index+1}));img.alt='';img.decoding='async';show.append(img);show.onclick=()=>showImage(image);
                remove.type='button';remove.setAttribute('aria-label',T('移除第 {n} 张图片',{n:index+1}));remove.onclick=()=>{imageState.splice(index,1);markDirty();renderImages();};
                item.append(show,remove);
                // 编辑（旋转、裁剪）：有图片编辑模块、附件库能存图时才出现，在左上角。
                if(root.ChronicleImageEditor&&media?.addImage){const edit=node('button','task-editor-image-edit');edit.type='button';edit.title=T('编辑图片');edit.setAttribute('aria-label',T('编辑第 {n} 张图片',{n:index+1}));edit.append(root.ChronicleImageEditor.icon(d,'crop',14,2.4));edit.onclick=()=>editImage(image);item.append(edit);}
                grid.append(item);
                if(!media?.urlForAttachment){item.classList.add('is-missing');return;}
                Promise.resolve().then(()=>media.urlForAttachment(image,{preview:true})).then(url=>{if(!img.isConnected)return;if(url)img.src=url;else item.classList.add('is-missing');}).catch(()=>{if(img.isConnected)item.classList.add('is-missing');});
            });
            updateCount();
        }
        async function addImages(files){
            const current=session,media=mediaStore(),status=byId('taskEditorStatus');
            if(busy||!live(current))return;
            if(!media?.addImage){status.textContent=T('当前环境暂不能添加图片');return;}
            const room=IMAGE_LIMIT-attachments().length;if(room<=0){status.textContent=T('每项待办最多 {limit} 张图片',{limit:IMAGE_LIMIT});return;}
            current.pendingImages++;current.imageError='';
            status.textContent=T('正在添加图片…');let added=0,failed=0;
            for(const file of files.slice(0,room)){
                try{
                    const image=imageList([await media.addImage(file)])[0];
                    if(!live(current))return;
                    if(!image){failed++;continue;}
                    const list=attachments();
                    if(list.some(item=>item.id===image.id))continue;
                    if(list.length>=IMAGE_LIMIT){failed++;continue;}
                    imageState.push(image);current.inline.set(image.id,image);added++;
                }
                catch(_){failed++;}
                if(!live(current))return;
            }
            status.textContent=failed?(added?T('已添加 {added} 张，{failed} 张未能添加',{added,failed}):T('图片未能添加，请换一张或重试')):files.length>room?T('已添加 {added} 张；每项待办最多 {limit} 张',{added,limit:IMAGE_LIMIT}):'';
            if(added){markDirty();renderImages();}
            current.imageError=status.textContent;current.pendingImages--;finishImages(current);
        }
        // 编辑结果当作一张新图片存进附件库，在这项待办里换掉原来那张；原图文件不动。取消、没改动、没存成都保持原样。
        async function editImage(image){
            const Editor=root.ChronicleImageEditor,media=mediaStore(),status=byId('taskEditorStatus');
            if(!Editor||!media?.addImage||session.editingImage||busy)return;
            const current=session;current.editingImage=true;current.imageError='';
            try{
                const result=await Editor.open({document:d,source:()=>Editor.loadOriginal(media,image.id)});
                if(!result||session!==current||!dialog?.open)return;
                status.textContent=T('正在保存编辑后的图片…');
                let next=null;try{next=imageList([await media.addImage(result.file)])[0]||null;}catch(_){next=null;}
                if(session!==current||!dialog?.open)return;
                if(!next){current.imageError=T('编辑后的图片没能保存，原图没有改动，请重试。');return;}
                const at=imageState.findIndex(item=>item.id===image.id);
                if(at<0){status.textContent='';return;}
                if(next.id!==image.id&&attachments().some(item=>item.id===next.id))imageState.splice(at,1);else imageState[at]=next;
                status.textContent='';markDirty();renderImages();
            }finally{current.editingImage=false;finishImages(current);}
        }
        let viewerRequest=0;
        function showImage(image){
            if(!viewer){viewer=node('dialog','task-image-viewer');const img=node('img'),closeViewer=node('button','task-image-viewer-close','×');img.alt='';closeViewer.type='button';closeViewer.setAttribute('aria-label',T('关闭图片'));closeViewer.onclick=()=>viewer.close();viewer.append(img,closeViewer);viewer.addEventListener('click',event=>{if(event.target===viewer)viewer.close();});d.body.append(viewer);}
            const img=viewer.querySelector('img'),media=mediaStore(),ticket=++viewerRequest;
            img.removeAttribute('src');viewer.showModal();
            Promise.resolve().then(()=>media?.urlForAttachment?.(image)).then(url=>{
                if(ticket!==viewerRequest||!viewer.open)return;
                if(url)img.src=url;else byId('taskEditorStatus').textContent=T('原图还没下载到这台设备，联网后再试');
            }).catch(()=>{if(ticket===viewerRequest&&viewer.open)byId('taskEditorStatus').textContent=T('原图暂时打不开');});
        }
        function draftKey(){return 'chronicle-task-draft:'+JSON.stringify([session.draftRef.tableId,session.draftRef.id||'new',session.draftRef.dateKey]);}
        function keepDraft(){clearTimeout(draftTimer);if(!session||!dirty)return true;try{root.localStorage?.setItem(draftKey(),JSON.stringify({base:session.base,input:read(),at:Date.now()}));return true;}catch(_){byId('taskEditorStatus').textContent=T('草稿未能暂存，请先保存再关闭');return false;}}
        async function bindBack(){const ticket=++backTicket;const app=root.Capacitor?.Plugins?.App;if(!app?.addListener)return;try{const binding=await app.addListener('backButton',()=>{if(root.ChronicleContextMenu?.consumeBack?.())return;if(viewer?.open)viewer.close();else if(dialog.open)close();});if(ticket!==backTicket||!dialog.open)await binding.remove();else backBinding=binding;}catch(_){}}
        function focusBack(){if(returnFocus?.isConnected){returnFocus.focus({preventScroll:true});return;}const row=[...d.querySelectorAll('[data-todo-id]')].find(row=>row.dataset.todoId===session?.ref.id&&row.dataset.tableId===session.ref.tableId);row?.querySelector('.task-title-button')?.focus({preventScroll:true});}
        function fitViewport(){if(!dialog?.open)return;const view=root.visualViewport,height=view?.height||root.innerHeight;dialog.style.setProperty('--task-editor-height',height+'px');dialog.style.top=((view?.offsetTop||0)+height/2)+'px';}
        function finishClose(){
            clearTimeout(draftTimer);
            session.notesEditor?.destroy();
            session.writer?.destroy();
            dirty=false;
            dialog.close();
            focusBack();
        }
        function close(discard=false){
            if(busy||!dialog?.open)return;
            if(discard){try{root.localStorage?.removeItem(draftKey());}catch(_){}}
            else if(!keepDraft())return;
            finishClose();
        }
        function processingImages(){
            return session.pendingImages||session.notesEditor?.pending||session.editingImage;
        }
        function dismiss(){
            if(busy||!dialog.open||viewer?.open||root.ChronicleImageEditor?.isOpen?.())return;
            const input=read();
            if(!processingImages()&&!session.pending){
                if(!dirty&&!session.creating)return close();
                if(session.creating&&!input.text.trim()&&!input.notes.trim()&&!input.images.length&&
                    !input.urgent&&!input.important&&!input.done&&dateKey(input.date)===session.base.date)return close(true);
            }
            save();
        }
        // dialog 的边框和遮罩都可能是 event.target。整次点击都落在外面才提交，
        // 避免选文字拖出、滚动手势或从遮罩拖回表单时误保存。
        function bindBackdrop(){
            let start=null;
            const outside=event=>{
                if(event.target!==dialog)return false;
                const box=dialog.getBoundingClientRect();
                return event.clientX<box.left||event.clientX>=box.right||event.clientY<box.top||event.clientY>=box.bottom;
            };
            dialog.addEventListener('pointerdown',e=>{
                start=e.button===0&&e.isPrimary!==false&&outside(e)?{x:e.clientX,y:e.clientY,id:e.pointerId}:null;
            });
            dialog.addEventListener('pointerup',e=>{
                if(!start||e.pointerId!==start.id||!outside(e)||Math.hypot(e.clientX-start.x,e.clientY-start.y)>10)start=null;
            });
            dialog.addEventListener('pointercancel',()=>{start=null;});
            dialog.addEventListener('click',e=>{
                const submit=start&&e.button===0&&outside(e);
                start=null;
                if(submit){e.preventDefault();e.stopPropagation();dismiss();}
            });
        }
        async function save(force=false){
            if(busy||!dialog.open)return;
            if(processingImages()){
                session.saveAfterImages={force};
                byId('taskEditorStatus').textContent=T('正在添加图片…');
                return;
            }
            const input=read(),status=byId('taskEditorStatus'),key=draftKey();
            if(input.images.length>IMAGE_LIMIT){status.textContent=T('每项待办最多 {limit} 张图片',{limit:IMAGE_LIMIT});return;}
            keepDraft();busy=true;
            const button=byId('taskEditorSave');
            const controls=dialog.querySelectorAll('input:enabled,textarea:enabled,button:enabled');
            for(const control of controls)control.disabled=true;
            button.textContent=T('保存中…');
            try{
                const result=await controller.save(session,input,force);
                onSaved?.(result);
                try{root.localStorage?.removeItem(key);}catch(_){}
                finishClose();
            }catch(error){
                status.textContent=error.message||T('本机保存失败，请重试，输入已保留');
                if(error.conflict){
                    conflict=error.conflict;
                    const box=byId('taskEditorConflict');
                    box.hidden=false;
                    byId('taskEditorLatest').textContent=[conflict.text,notesText(conflict.notes)].filter(Boolean).join('\n\n');
                    box.scrollIntoView({block:'nearest'});
                }
                keepDraft();
            }finally{
                busy=false;
                for(const control of controls)control.disabled=false;
                button.textContent=T('保存');
            }
        }
        function field(label,id,tag,type){const holder=node('div','task-editor-field'),title=node('label','task-editor-label',label),input=node(tag);title.htmlFor=id;input.id=id;if(type)input.type=type;holder.append(title,input);return holder;}
        function ensure(){if(dialog)return;dialog=node('dialog','task-editor-dialog');dialog.id='taskEditorDialog';dialog.setAttribute('aria-labelledby','taskEditorHeading');
            const form=node('form','task-editor-form');form.noValidate=true;form.onsubmit=e=>{e.preventDefault();save();};
            const header=node('header','task-editor-header'),heading=node('div'),h=node('h2','',T('编辑待办'));h.id='taskEditorHeading';const context=node('p','task-editor-context');context.id='taskEditorContext';heading.append(h,context);
            const closeButton=node('button','task-editor-close','×');closeButton.id='taskEditorClose';closeButton.type='button';closeButton.setAttribute('aria-label',T('关闭待办编辑'));closeButton.onclick=()=>close();header.append(heading,closeButton);
            const body=node('div','task-editor-content'),title=field(T('标题'),'taskEditorTitle','textarea'),notes=field(T('详细说明（选填）'),'taskEditorNotes','textarea');title.querySelector('textarea').rows=2;title.querySelector('textarea').placeholder=T('例如：托福考试');notes.querySelector('textarea').rows=9;notes.querySelector('textarea').placeholder=T('可以换行，也可以粘贴或拖入图片。');notes.querySelector('textarea').maxLength=200000;
            const imagesBox=node('div','task-editor-field task-editor-images'),imagesHead=node('div','task-editor-images-head'),imageCount=node('span','task-editor-image-count'),imageGrid=node('div','task-editor-image-grid'),addImage=node('button','task-editor-secondary task-editor-add-image',T('添加图片')),picker=node('input');
            imageCount.id='taskEditorImageCount';imageGrid.id='taskEditorImages';addImage.id='taskEditorAddImage';addImage.type='button';picker.id='taskEditorImageInput';picker.type='file';picker.accept='image/*';picker.multiple=true;picker.hidden=true;
            addImage.onclick=()=>picker.click();picker.onchange=()=>{const files=[...(picker.files||[])];picker.value='';if(files.length)addImages(files);};
            imagesHead.append(node('span','task-editor-label',T('图片（选填）')),imageCount);imagesBox.append(imagesHead,imageGrid,addImage,picker);
            const meta=node('div','task-editor-meta'),date=field(T('日期（选填）'),'taskEditorDate','input','date'),flags=node('div','task-editor-flags');
            for(const [id,label]of [['Done',T('已完成')],['Urgent',T('紧急')],['Important',T('重要')]]){const holder=node('label'),input=node('input');input.type='checkbox';input.id='taskEditor'+id;holder.append(input,node('span','',label));flags.append(holder);}meta.append(date,flags);
            const conflictBox=node('div','task-editor-conflict');conflictBox.id='taskEditorConflict';conflictBox.hidden=true;const details=node('details'),summary=node('summary','',T('查看其他地方的最新内容')),latest=node('pre');latest.id='taskEditorLatest';details.append(summary,latest);const overwrite=node('button','task-editor-secondary',T('保存我的修改'));overwrite.type='button';overwrite.onclick=()=>save(true);conflictBox.append(details,overwrite);
            body.append(title,notes,imagesBox,meta,conflictBox);const footer=node('footer','task-editor-footer'),info=node('div','task-editor-info'),stamp=node('span');stamp.id='taskEditorCreated';const status=node('span','task-editor-status');status.id='taskEditorStatus';status.setAttribute('role','status');info.append(stamp,status);
            const buttons=node('div','task-editor-buttons'),cancel=node('button','task-editor-secondary',T('取消')),submit=node('button','task-editor-primary',T('保存'));cancel.id='taskEditorCancel';cancel.type='button';cancel.onclick=()=>close(true);submit.id='taskEditorSave';submit.type='submit';buttons.append(cancel,submit);footer.append(info,buttons);form.append(header,body,footer);dialog.append(form);d.body.append(dialog);
            bindBackdrop();
            form.addEventListener('input',markDirty);
            byId('taskEditorNotes').addEventListener('input',updateCount);
            dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
            dialog.addEventListener('keydown',event=>{
                if(event.key==='Escape')event.stopPropagation();
                if(event.isComposing||event.keyCode===229)return;
                if(event.key==='Enter'&&(event.metaKey||event.ctrlKey)){event.preventDefault();event.stopPropagation();save();}});
            dialog.addEventListener('close',()=>{backTicket++;backBinding?.remove?.();backBinding=null;});
            root.visualViewport?.addEventListener('resize',fitViewport);root.visualViewport?.addEventListener('scroll',fitViewport);root.addEventListener?.('resize',fitViewport);
            root.addEventListener?.('pagehide',keepDraft);
        }
        function open(ref,initial={}){ensure();if(dialog.open)return;try{session=controller.begin(ref,initial);}catch(error){options.onError?.(error.message);return false;}returnFocus=d.activeElement;onSaved=initial.onSaved;conflict=null;dirty=false;byId('taskEditorConflict').hidden=true;byId('taskEditorStatus').textContent='';let input=session.base;
            try{const raw=JSON.parse(root.localStorage?.getItem(draftKey())||'null');if(raw&&Date.now()-raw.at<30*86400000&&(!session.creating||!initial.text||initial.text===raw.base.text)){input=raw.input;if(raw.base&&typeof raw.base.text==='string'&&typeof raw.base.notes==='string')session.base=raw.base;dirty=true;byId('taskEditorStatus').textContent=T('已恢复未保存的草稿');}}catch(_){}
            byId('taskEditorHeading').textContent=session.creating?T('新建待办'):T('编辑待办');
            const source=root.ChronicleCalendarBooks?.todoSource(options.getTables(),ref.tableId)??session.tableName;
            byId('taskEditorContext').textContent=[source,session.ref.dateKey?.replace(/-/g,'/')||T('无指定日期')].filter(Boolean).join(' · ');
            byId('taskEditorTitle').value=input.text||'';byId('taskEditorNotes').value=input.notes||'';byId('taskEditorDate').value=input.date?input.date.split('-').map((v,i)=>i?String(v).padStart(2,'0'):v).join('-'):'';
            for(const field of ['done','urgent','important'])byId('taskEditor'+field[0].toUpperCase()+field.slice(1)).checked=!!input[field];
            mountNotes(imageList(typeof input.images==='string'?JSON.parse(input.images||'[]'):input.images));renderImages();
            byId('taskEditorCreated').textContent=session.createdAt?T('创建于 {time}',{time:new Date(session.createdAt).toLocaleString(locale(),{hour12:false})}):T('标题用于列表展示，详细说明可随时展开');dialog.showModal();fitViewport();bindBack();byId('taskEditorTitle').focus({preventScroll:true});return true;
        }
        return{open,close,isOpen:()=>!!dialog?.open};
    }
    return{createController,create,bindRowEdit,appendNotes,appendImageBadge,imageList,dateKey,IMAGE_LIMIT};
});
