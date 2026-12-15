'use strict';
// 只用合成数据。详情的导航与安卓系统返回通过内存适配器检查，不访问真实记录或网络。
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('./playwright-i18n.cjs');
const path=require('node:path');
let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHRONICLE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});});
after(()=>browser?.close());

async function fixture(t,mobile,lang='zh'){
    const ctx=await browser.newContext({viewport:{width:mobile?390:1240,height:800},hasTouch:mobile,isMobile:mobile,reducedMotion:'reduce'});
    await ctx.route('**/*',r=>r.abort());
    const p=await ctx.newPage(),errors=[];
    p.on('pageerror',error=>errors.push(error.message));
    t.after(async()=>{await ctx.close();assert.deepEqual(errors,[]);});
    p.setDefaultTimeout(4000);
    await p.setContent('<!doctype html><html data-app-theme="paper"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><main></main></body></html>');
    for(const name of ['app-theme','review-timeline','font-settings','design-system','design-insights'])await p.addStyleTag({path:path.resolve(__dirname,'../shared/'+name+'.css')});
    await p.evaluate(lang=>{ChronicleI18n.init(lang);document.documentElement.lang=lang;},lang);
    for(const name of ['context-menu','review-timeline'])await p.addScriptTag({path:path.resolve(__dirname,'../shared/'+name+'.js')});
    await p.evaluate(mobile=>{
        const main=document.querySelector('main');
        if(mobile){
            main.id='paneReview';document.body.dataset.activePane='review';
            window.Capacitor={Plugins:{App:{async addListener(event,fn){
                if(event!=='backButton')throw Error('unexpected listener');
                window.back=fn;return {async remove(){window.back=null;}};
            }}}};
        }else{document.body.dataset.workspace='review';main.id='reviewWorkspace';}
        const host=document.createElement('div');main.append(host);
        if(mobile)host.id='mobileReviewContent';
        const todayKey='2026-12-14';
        const entries=[
            {id:'note1',date:'2026-12-14',title:'越过山岭的那一年'},
            {id:'note2',date:'2026-12-14',title:'晚餐后的小记'},
            {id:'event1',date:'2026-12-13',title:'晨跑',event:true},
            {id:'old',date:'2026-10-13',title:'超出时间范围'}
        ];
        const tables={
            a:{name:'学习',data:{'2026-12-14':{text:'期末考试'}},todos:[{id:'same',text:'读书单',done:true}],todoData:{'2026-05-20':[{id:'due',text:'整理生物课件',done:true}]}},
            b:{name:'生活',todos:[{id:'same',text:'倒垃圾'}],todoData:{'2026-12-30':[{id:'next',text:'邀请邻居参加聚会'}]}},
            c:{name:'归档',archived:true,todos:[{id:'oldTask',text:'归档待办'}]}
        };
        window.jumps=[];
        window.ChronicleSearch={async goTo(kind,hit){if(document.querySelector('.review-detail'))throw Error('jumped with dialog still open');window.jumps.push({kind,hit});}};
        window.draw=(range='7',empty=false)=>{
            const data=ChronicleReviewTimeline.collect({todayKey,range,entries:empty?[]:entries,tables:empty?{}:tables,describe:entry=>({isEvent:entry.event})});
            ChronicleReviewTimeline.render(host,{todayKey,range,data,onRange:value=>window.draw(value)});
        };
        draw();
    },mobile);
    return p;
}
for(const mobile of [false,true]){
    test((mobile?'安卓':'桌面')+'：点按回顾卡片、图表和键盘均可打开详情，日期口径一致，跳转保留表格、日期与记录编号',async t=>{
        const p=await fixture(t,mobile),card=key=>p.locator('.review-card[data-metric="'+key+'"]');
        const dialog=p.locator('dialog.review-detail[open]');
        assert.deepEqual(await p.locator('.review-card-value').allTextContents(),['2','2','2','2']);
        await card('calendar').locator('.review-bars').click();
        assert.equal(await dialog.locator('section').count(),2);
        assert.equal(await dialog.locator('.review-detail-row').count(),4);
        assert.match(await dialog.innerText(),/3 条记录/);
        if(mobile){await p.evaluate(()=>back());await p.waitForFunction(()=>!window.back);}
        else{await p.keyboard.press('Escape');}
        await dialog.waitFor({state:'detached'});
        await card('calendar').press('Enter');
        await dialog.getByText('期末考试').click();
        await card('diary').click();
        assert.equal(await dialog.locator('section').count(),1);
        assert.equal(await dialog.locator('.review-detail-row').count(),2);
        assert.doesNotMatch(await dialog.innerText(),/晨跑|期末考试|超出时间范围/);
        await dialog.getByText('晚餐后的小记').click();
        await card('done').locator('.review-ring').click();assert.match(await dialog.innerText(),/不限日期/);
        assert.equal(await dialog.locator('.review-detail-proportion').textContent(),'共 4 项 · 已完成 2 项（50%）');
        await dialog.getByText('整理生物课件').click();
        await card('open').click();assert.doesNotMatch(await dialog.innerText(),/归档待办/);
        assert.equal(await dialog.locator('.review-detail-proportion').textContent(),'共 4 项 · 未完成 2 项（50%）');
        await dialog.getByText('倒垃圾').click();
        assert.deepEqual(await p.evaluate(()=>window.jumps),[
            {kind:'calendar',hit:{tableId:'a',dateKey:'2026-12-14'}},
            {kind:'journal',hit:{id:'note2'}},
            {kind:'tasks',hit:{id:'due',tableId:'a',dateKey:'2026-05-20'}},
            {kind:'tasks',hit:{id:'same',tableId:'b',dateKey:null}}
        ]);
        await card('done').click();await p.mouse.click(2,2);await dialog.waitFor({state:'detached'});
        await card('diary').click();await p.evaluate(mobile=>(mobile?document.documentElement:document.body).classList.add('journal-locked'),mobile);
        await dialog.waitFor({state:'detached'});
        await p.evaluate(mobile=>{(mobile?document.documentElement:document.body).classList.remove('journal-locked');window.draw('7',true);},mobile);
        await card('open').click();
        assert.equal(await dialog.locator('.review-detail-proportion').count(),0);
        await dialog.getByText('暂无记录').waitFor();await dialog.getByLabel('关闭').click();
        assert.equal(await dialog.count(),0);
    });
    for(const lang of ['zh','en'])test((mobile?'安卓':'桌面')+' '+lang+' 回顾大字号、深色模式和窄屏详情无横向溢出',async t=>{
        const p=await fixture(t,mobile,lang);
        for(const width of mobile?[320,390,726]:[700,960,1280]){
            await p.setViewportSize({width,height:740});
            await p.evaluate(()=>{
                const root=document.documentElement;root.dataset.appTheme='ink';root.dataset.themeMode='dark';root.style.setProperty('--chronicle-review-font-size','22px');
            });
            await p.locator('.review-card').nth(3).click();
            assert.equal(await p.locator('.review-detail').isVisible(),true);
            if(lang==='en')assert.match(await p.locator('.review-detail').innerText(),/regardless of date/);
            const issues=await p.evaluate(()=>[...document.querySelectorAll('.review-card, .review-card-label, .review-card-note, .review-card-value, .review-chart, .review-ring, .review-detail,.review-detail-row,.review-detail-list')].filter(el=>el.scrollWidth>el.clientWidth+1||el.getBoundingClientRect().right>innerWidth+1).map(el=>el.className));
            assert.deepEqual(issues,[],width+'px');
            await p.keyboard.press('Escape');
        }
    });
}
test('回顾卡在手机和电脑保留图形，柱子可读出日期，圆环有百分比且空数据不除以零',async t=>{
 for(const mobile of [true,false]){
    const p=await fixture(t,mobile);
    assert.equal(await p.locator('.review-ring:visible').count(),2);
    assert.deepEqual(await p.locator('.review-percent').allTextContents(),['50%','50%']);
    assert.equal(await p.locator('.review-bars:visible').count(),2);
    assert.equal(await p.locator('.review-bar').count(),14);
    assert.equal(await p.locator('.review-card-more').count(),0);
    assert.doesNotMatch(await p.locator('.review-cards').innerText(),/查看详情/);
    const last=p.locator('[data-metric=diary] .review-bar').last();
    assert.equal(await last.getAttribute('data-count'),'2');
    await last.hover();
    assert.match(await p.locator('[data-metric=diary] .review-chart-readout').textContent(),/12\/14.*2 篇日记/);
    await p.locator('[data-range="30"]').click();
    assert.equal(await p.locator('.review-bar').count(),60);
    await p.evaluate(()=>draw('7',true));
    assert.deepEqual(await p.locator('.review-percent').allTextContents(),['—','—']);
    assert.equal(await p.locator('.review-ring circle[stroke-dasharray]').count(),0);
 }
});
