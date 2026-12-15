'use strict';
// 使用真实离线依赖、原生输入和键盘事件，检查编辑、保存桥接及阅读呈现。
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('./playwright-i18n.cjs');
const path=require('node:path');
let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHRONICLE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});});
after(()=>browser?.close());
async function page(t,mobile=false){
 const ctx=await browser.newContext({hasTouch:mobile,isMobile:mobile,viewport:{width:mobile?360:1024,height:760},reducedMotion:'reduce'});
 await ctx.route('**/*',r=>r.abort());
 const p=await ctx.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(3000);
 t.after(async()=>{await ctx.close();assert.deepEqual(errors,[]);});
 await p.setContent('<!doctype html><html data-app-theme="paper"><meta name="viewport" content="width=device-width,initial-scale=1"><body><textarea id="source" rows="6" style="box-sizing:border-box;width:100%" aria-label="正文"></textarea><article></article></body></html>');
 for(const file of ['app-theme','design-system','markdown-editor','diary-markdown'])await p.addStyleTag({path:path.join(__dirname,'../shared/'+file+'.css')});
 for(const file of ['vendor/codemirror.min.js','vendor/marked.min.js','vendor/dompurify/purify.min.js','shared/diary-markdown.js','shared/text-indent.js','shared/markdown-live.js','shared/markdown-editor.js','shared/emoji-picker.js'])
    await p.addScriptTag({path:path.join(__dirname,'..',file)});
 await p.evaluate(()=>{
   const area=document.getElementById('source');
   window.values=[];area.oninput=()=>values.push(area.value);
   window.writer=ChronicleMarkdownEditor.attach({textarea:area});ChronicleTextIndent.bind(area);
   window.show=()=>ChronicleDiaryMarkdown.render(document.querySelector('article'),area.value,{format:'plain'});
   window.load=value=>{area.value=value;writer.refresh();area.focus();};
 });
 return p;
}
const raw=p=>p.locator('#source').inputValue(), editable='.cmd-live .cm-content';
const select=(p,from,to)=>p.evaluate(({from,to})=>{source.focus();source.setSelectionRange(from,to);},{from,to});
for(const mobile of [true,false]){
 test((mobile?'手机':'桌面')+' 正文内格式化，快捷键、选区和无损撤销',async t=>{
    const p=await page(t,mobile),input=p.locator('#source');
    await input.fill('开头目标结尾');
    for(const [name,key,css,expected] of [
        ['bold','Control+b','strong','开头**目标**结尾'],['italic','Meta+i','em','开头*目标*结尾'],
        ['highlight','Control+Shift+h','mark','开头==目标==结尾'],['underline','Meta+u','u','开头<u>目标</u>结尾'],
        ['strike','Control+Shift+x','del','开头~~目标~~结尾']
    ]){
        await select(p,2,4);await p.keyboard.press(key);
        assert.equal(await raw(p),expected);
        assert.equal(await p.locator(editable+' .cmd-'+name).innerText(),'目标');
        await p.evaluate(()=>{show();});
        assert.equal(await p.locator('article '+css).innerText(),'目标');
        const b=p.locator('[data-command='+name+']');
        if(mobile)await b.tap();else await b.click();
        assert.equal(await raw(p),'开头目标结尾');
        await p.keyboard.press('Meta+z');assert.equal(await raw(p),expected);
        await p.keyboard.press('Meta+Shift+z');assert.equal(await raw(p),'开头目标结尾');
    }
    assert.equal(await p.locator('.cmd-modes,.cmd-preview').count(),0);
    assert.ok(await p.evaluate(()=>values.length>=20));
 });
}
test('连续输入自然触发标题、引文、列表、代码和链接，重复载入后撤销不能越过文档边界',async t=>{
 const p=await page(t);
 await p.locator('#source').focus();
 await p.keyboard.type('# Hello');
 await p.keyboard.press('Enter');await p.keyboard.insertText('写在第二行');
 await p.keyboard.press('Control+2');
 assert.equal(await raw(p),'# Hello\n## 写在第二行');
 await p.keyboard.press('Control+3');assert.match(await raw(p),/### 写在第二行/);
 await p.keyboard.press('Control+0');
 await p.keyboard.press('Control+Shift+9');assert.equal(await raw(p),'# Hello\n> 写在第二行');
 await p.keyboard.press('Enter');await p.keyboard.insertText('最后一行');
 assert.match(await raw(p),/> 最后一行$/);
 await p.evaluate(()=>load('- [ ] 清单\n\n[网站](https://example.invalid)\n\n`==code==`'));
 await p.locator('.cmd-check').click();
 assert.match(await raw(p),/^- \[x\] 清单/);
 assert.equal(await p.locator('.cmd-link').innerText(),'网站');
 assert.equal(await p.locator('.cmd-code').innerText(),'==code==');
 assert.equal(await p.locator('.cmd-highlight').count(),0);
 await p.evaluate(()=>load('**下一条**'));
 await p.keyboard.press('Meta+z');
 assert.equal(await raw(p),'**下一条**');
});
test('文字工具可先选格式再输入，退回普通文字，图片粘贴、移动端输入法与只读保护',async t=>{
 const p=await page(t,true);
 await p.locator('#source').focus();
 await p.locator('[data-command=bold]').tap();
 await p.keyboard.insertText('一');await p.keyboard.insertText('二');
 assert.equal(await raw(p),'**一二**');
 await p.keyboard.press('Control+b');await p.keyboard.insertText('三');assert.equal(await raw(p),'**一二**三');
 const events=await p.evaluate(()=>{
   const editor=document.querySelector('.cm-content'),source=document.getElementById('source'),seen=[];
   for(const type of ['paste','compositionstart','compositionend'])source.addEventListener(type,e=>{seen.push(type);if(type==='paste'){e.preventDefault();seen.push(e.clipboardData.files[0].type);}});
   for(const type of ['compositionstart','compositionend'])editor.dispatchEvent(new CompositionEvent(type,{bubbles:true}));
   const clipboardData=new DataTransfer();clipboardData.items.add(new File(['synthetic'],'a.png',{type:'image/png'}));
   editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));writer.setReadOnly(true);return seen;
 });
 assert.deepEqual(events,['compositionstart','compositionend','paste','image/png']);
 assert.equal(await p.locator(editable).getAttribute('contenteditable'),'false');
 await p.keyboard.insertText('四');assert.equal(await raw(p),'**一二**三');
});
test('在行尾取消选区后可以输入普通文字，新行不会延续内联标记，列表结束后开始新段落',async t=>{
 const p=await page(t);
 await p.locator('#source').fill('开会安排');await select(p,2,4);
 await p.locator('[data-command=bold]').click();await p.keyboard.press('ArrowRight');await p.keyboard.insertText('，放学');
 assert.equal(await raw(p),'开会**安排**，放学');
 await select(p,9,11);await p.locator('[data-command=underline]').click();
 await p.keyboard.press('End');await p.keyboard.press('Enter');await p.keyboard.insertText('回家');
 assert.equal(await raw(p),'开会**安排**，<u>放学</u>\n回家');
 await p.evaluate(()=>load('- 清单'));
 await p.keyboard.press('Enter');await p.keyboard.press('Enter');await p.keyboard.insertText('普通段落');await p.evaluate(()=>{show()});
 assert.equal(await p.locator('article li').innerText(),'清单');
 assert.equal(await p.locator('article > p').innerText(),'普通段落');
});
test('粗斜体可以叠加和单独撤销，阅读模式保留嵌套强调', async t=>{
 const p=await page(t);
 await p.locator('#source').fill('春天');await select(p,0,2);
 await p.keyboard.press('Meta+b');await p.keyboard.press('Meta+i');
 assert.equal(await raw(p),'***春天***');
 assert.equal(await p.locator('.cmd-bold .cmd-italic, .cmd-italic .cmd-bold').innerText(),'春天');
 await p.evaluate(()=>{show()});
 assert.equal(await p.locator('article em strong,article strong em').innerText(),'春天');
 await p.keyboard.press('Meta+i');assert.equal(await raw(p),'**春天**');
 await p.keyboard.press('Meta+b');assert.equal(await raw(p),'春天');
});
test('从普通输入进入原位排版可以直接撤销；隐藏标记不影响搜索',async t=>{
 const p=await page(t);
 await p.locator('#source').focus();await p.keyboard.type('# ');
 await p.locator('.cmd-live').waitFor();
 await p.keyboard.press('Meta+z');assert.equal(await raw(p),'#');
 await p.keyboard.press('Meta+Shift+z');assert.equal(await raw(p),'# ');
 assert.equal(await p.evaluate(()=>ChronicleDiaryMarkdown.searchText('在**日历**里<u>划线</u>和==高亮==')),'在日历里划线和高亮');
 const memo=require('../shared/memo-model');
 assert.equal(memo.searchSnippet({body:'在**日历**里<u>划线</u>和==高亮=='},'日历里划线'),'在日历里划线和高亮');
});

test('格式工具按宽度分配到更多，换宽度不丢焦点和选区，收放不产生横向滚动',async t=>{
 const p=await page(t,true);
 const shell=p.locator('.chronicle-md-editor'),more=shell.locator('.cmd-more'),panel=shell.locator('.cmd-more-panel');
 await p.locator('#source').fill('常用格式工具检查');
 await select(p,2,4);
 await p.evaluate(()=>{
   const label=document.createElement('label');
   label.textContent='这一格的字号';writer.addExtra(label);
   document.querySelector('.cmd-more').dataset.sizeLabel='16px';
 });
 const layout=async width=>{
    await p.setViewportSize({width,height:810});
    await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const metrics=await shell.evaluate(node=>{
       const toolbar=node.querySelector('.cmd-toolbar'),panel=node.querySelector('.cmd-more-panel');
       return {buttons:node.querySelectorAll('button[data-command]').length,hidden:panel.querySelectorAll('[data-command]').length,
        clipped:toolbar.scrollWidth-toolbar.clientWidth,rows:new Set([...toolbar.children].map(b=>Math.round(b.getBoundingClientRect().top))).size};
    });
    assert.equal(metrics.buttons,17);
    assert.equal(metrics.clipped,0);
    assert.equal(metrics.rows,1);
    return metrics;
 };
 assert.ok((await layout(320)).hidden>0);
 assert.equal(await panel.isVisible(),false);
 await more.tap();await panel.waitFor();
 await panel.locator('[data-command=quote]').tap();
 assert.equal(await raw(p),'> 常用格式工具检查');
 assert.equal(await panel.isVisible(),false);
 await select(p,4,6);
 assert.equal((await layout(1120)).hidden,0);
 assert.ok((await layout(390)).hidden>0);
 assert.deepEqual(await p.locator('#source').evaluate(el=>[el.selectionStart,el.selectionEnd]),[4,6]);
 await more.tap();await panel.waitFor();
 assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
 await p.keyboard.press('Escape');
 assert.equal(await more.getAttribute('aria-expanded'),'false');
 assert.equal(await p.evaluate(()=>document.activeElement.matches('.cm-content')),true);
});

for(const mobile of [false,true])test((mobile?'手机':'桌面')+' 缩进段落保留空格和 Tab，行内排版不触发整段代码块',async t=>{
 const p=await page(t,mobile);
 const body='## 日常记录\n\n    Four spaces before **ordinary words** & punctuation.\nNext line.\n\n\tTab before a paragraph with ==highlights==.\n    Another line.';
 await p.evaluate(value=>{load(value);show();},body);
 assert.equal(await p.locator('article pre,article code').count(),0,'阅读时缩进不代表代码');
 assert.equal(await p.locator('.cmd-live .cmd-pre').count(),0,'编辑时缩进不代表代码');
 assert.equal(await p.locator('article strong').innerText(),'ordinary words');
 assert.equal(await p.locator('.cmd-live .cmd-bold').innerText(),'ordinary words');
 assert.equal(await p.locator('article mark').innerText(),'highlights');
 assert.equal(await p.locator('.cmd-live .cmd-highlight').innerText(),'highlights');
 const paragraphs=await p.locator('article p').allInnerTexts();
 assert.equal(paragraphs[0],'    Four spaces before ordinary words & punctuation.\nNext line.');
 assert.equal(paragraphs[1],'\tTab before a paragraph with highlights.\n    Another line.');
 assert.match(await p.evaluate(value=>ChronicleDiaryMarkdown.searchText(value),body),/before ordinary words/);
 assert.doesNotMatch(await p.evaluate(value=>ChronicleDiaryMarkdown.summary(value,'markdown'),body),/\*\*|==/);
 assert.equal(await raw(p),body);
});

test('显式围栏、行内代码、表格和嵌套列表不受段首缩进规则影响',async t=>{
 const p=await page(t);
 const body=['    Opening paragraph with `code`.','','```js','    **literal**','```','','~~~','\t==literal==','~~~','','- 第一层','    - 第二层','        - 第三层','- 另一项','','| A | B |','|---|---|','| 甲 | 乙 |'].join('\n');
 await p.evaluate(value=>{load(value);show();},body);
 assert.deepEqual(await p.locator('article pre code').allTextContents(),['    **literal**\n','\t==literal==\n']);
 assert.equal(await p.locator('article p code').innerText(),'code');
 assert.equal(await p.locator('article ul ul ul > li').innerText(),'第三层');
 assert.equal(await p.locator('article table td').count(),2);
 assert.equal(await p.locator('.cmd-live .cmd-pre').count(),6);
 assert.equal(await p.locator('.cmd-live .cmd-code').count(),1);
 assert.equal(await p.locator('.cmd-live .cmd-bold,.cmd-live .cmd-highlight').count(),0);
 assert.equal(await raw(p),body);
});
