/* 回顾页的“近期回顾”：范围切换、四张统计卡、按天合并的日记与日历时间线。
 * 桌面端和手机端共用同一份数据整理与渲染，只读，不写任何记录。 */
(function (root, factory) { const api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; if (root) root.ChronicleReviewTimeline = api; })(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const T = (text, params, context) => (globalThis.ChronicleI18n || require('./i18n.js')).t(text, params, context);
    const RANGES = Object.freeze([['7', T('近 7 天', null, 'range')], ['30', T('近 30 天', null, 'range')], ['90', T('近 90 天', null, 'range')], ['all', T('全部')]]);

    /** 把 2026-11-8 这样的日期键换成天序号；非法日期返回 NaN。 */
    function ordinal(key) {
        const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(key || ''));
        if (!match) return NaN;
        const y = Number(match[1]), m = Number(match[2]), d = Number(match[3]);
        const date = new Date(Date.UTC(y, m - 1, d));
        return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.getTime() / 86400000 : NaN;
    }

    // 回顾页和回顾内的搜索使用相同的含今天的日期区间。
    function dateFilter(range,todayKey) {
        const today = ordinal(todayKey), first = range === 'all' ? -Infinity : today - Number(range) + 1;
        return date => date >= first && date <= today;
    }

    /**
     * entries：未删除的日记与事件；tables：全部日历；describe(entry) 返回 { isEvent, summary }。
     * 时间线条目只带标识（kind、id、tableId、dateKey），由各端自己决定点开后去哪里。
     */
    function collect({ entries = [], tables = {}, range = '30', todayKey, describe }) {
        const inRange = dateFilter(range,todayKey);
        const timeline = [], days = new Set(), tasks = {done: [], open: []};
        let journalCount = 0;
        for (const entry of entries) {
            const date = ordinal(entry.date);
            if (!inRange(date)) continue;
            const info = describe ? describe(entry) : {}, isEvent = Boolean(info.isEvent);
            if (!isEvent) journalCount++;
            days.add(date);
            timeline.push({ kind: 'diary', isEvent, id: entry.id, date, dateKey: entry.date, type: isEvent ? T('事件') : T('日记'),
                title: entry.title || (isEvent ? T('事件记录', null, 'reviewTitle') : T('未命名日记')), summary: info.summary || '' });
        }
        for (const [tableId, table] of Object.entries(tables || {})) {
            if (!table || table.archived === true) continue;
            // 统计的是当前状态，不按日记的日期范围截断。保留表、日期和条目三个键，避免跨表同 ID 误跳。
            const source = globalThis.ChronicleCalendarBooks?.todoSource(tables, tableId) || table.name || T('日历');
            for (const [dateKey, list] of [[null, table.todos], ...Object.entries(table.todoData || {})]) {
                if (!Array.isArray(list)) continue;
                for (const task of list) {
                    const title = String(task?.text || '').trim();
                    if (!title) continue;
                    tasks[task.done ? 'done' : 'open'].push({kind:'tasks', id:task.id, tableId, dateKey, title, type:source});
                }
            }
            for (const [key, record] of Object.entries(table.data || {})) {
                const date = ordinal(key);
                if (!record || !inRange(date)) continue;
                const text = (globalThis.ChronicleCalendarSearch?.visibleText?.(record) ?? String(record.text || '')).trim(), tags = Array.isArray(record.tags) ? record.tags : [];
                if (!text && !tags.length && !record.color) continue;
                days.add(date);
                timeline.push({ kind: 'calendar', tableId, date, dateKey: key, type: table.name || T('日历'),
                    title: text.split('\n')[0] || tags.join(' · ') || T('日期标记'), summary: text.split('\n').slice(1).join('\n').slice(0, 220) });
            }
        }
        timeline.sort((a, b) => b.date - a.date);
        return { timeline, recordedDays: days.size, journalCount, tasks, done: tasks.done.length, open: tasks.open.length };
    }

    function dayLabel(value, todayKey) {
        const date = new Date(value * 86400000), today = ordinal(todayKey), thisYear = Number(String(todayKey).split('-')[0]);
        const parts = { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), w: date.getUTCDay() };
        const label = parts.y === thisYear ? T('{m|month}月{d}日 周{w|weekday}', parts) : T('{y}年{m|month}月{d}日 周{w|weekday}', parts);
        return { label, relative: value === today ? T('今天') : value === today - 1 ? T('昨天') : '' };
    }

    function svgNode(doc, tag, attributes) {
        const el = doc.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [name, attr] of Object.entries(attributes)) el.setAttribute(name, String(attr));
        return el;
    }
    const paths = {
        arrow: 'M9 5l7 7-7 7',
        done: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0ZM8 12l3 3 5-6',
        open: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0Z',
        close: 'M6 6l12 12M6 18L18 6',
        calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 5h18M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2',
        diary: 'M6 3h12a1 1 0 0 1 1 1v17H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm13 14H6a2 2 0 0 0-2 2M8 3v14m3-9h5',
        event: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 5v5l4 2',
        write: 'M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M17 4l3 3m-1-5 3 3-10 10-4 1 1-4Z'
    };
    function icon(doc, kind) {
        const svg = svgNode(doc, 'svg', { class: 'review-symbol', 'aria-hidden': true, width: 16, height: 16, viewBox: '0 0 24 24' });
        svg.append(svgNode(doc, 'path', { d: paths[kind], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
        return svg;
    }
    // 详情直接使用统计时收集的条目，日期分组与主时间线一致。未完成待办优先显示最早到期的。
    function detailGroups(data, key) {
        const tasks = data.tasks[key], groups = new Map();
        for (const item of tasks || data.timeline) {
            if (key === 'diary' && (item.kind !== 'diary' || item.isEvent)) continue;
            const date = tasks ? ordinal(item.dateKey) : item.date;
            const day = Number.isFinite(date) ? date : null;
            if (!groups.has(day)) groups.set(day, []);
            groups.get(day).push(item);
        }
        const result = [...groups];
        if (tasks) result.sort(([a],[b]) => a === null ? 1 : b === null ? -1 : key === 'open' ? a-b : b-a);
        return result;
    }

    // 两列共用同一根时间轴。天数对同一天去重，篇数只数日记。
    function distribution(timeline, range, todayKey) {
        const end = ordinal(todayKey);
        const first = range === 'all' ? timeline.at(-1)?.date ?? end : end - Number(range) + 1;
        const span = end - first + 1;
        const bins = [];
        let unit;
        if (span <= 126) {
            const step = span <= 30 ? 1 : 7;
            unit = step === 1 ? T('每日') : T('每周');
            for (let last=end; last>=first; last-=step) {
                bins.unshift({from:Math.max(first,last-step+1), to:last, calendar:0, diary:0});
            }
        } else {
            const date = new Date(first*86400000), last = new Date(end*86400000);
            const month = d => d.getUTCFullYear()*12+d.getUTCMonth();
            const length = month(last)-month(date)+1;
            const step = length<=24 ? 1 : Math.ceil(length/288)*12;
            unit = step===1 ? T('每月') : step===12 ? T('每年') : T('每 {n} 年',{n:step/12});
            for(let m=month(date)-(step===1?0:date.getUTCMonth());m<=month(last);m+=step) {
                const begin = n => Date.UTC(Math.floor(n/12),n%12,1)/86400000;
                bins.push({from:Math.max(first,begin(m)),to:Math.min(end,begin(m+step)-1),calendar:0,diary:0});
            }
        }
        let pos=bins.length-1, previous=null;
        for(const row of timeline) {
            while(pos>=0 && bins[pos].from>row.date)pos--;
            if(pos<0)break;
            const bin=bins[pos];
            if(previous!==row.date)bin.calendar++;
            if(row.kind==='diary'&&!row.isEvent)bin.diary++;
            previous=row.date;
        }
        return {bins,unit};
    }
    function chart(doc,node,key,series,todayKey) {
        const {bins,unit}=series;
        const root=node('span','review-chart'),bars=node('span','review-bars');
        const axis=node('span','review-chart-axis'),readout=node('span','review-chart-readout');
        const dateLabel=day=>{
            const d=new Date(day*86400000);
            return d.getUTCFullYear()===new Date(ordinal(todayKey)*86400000).getUTCFullYear()
                ? (d.getUTCMonth()+1)+'/'+d.getUTCDate() : d.getUTCFullYear()+'/'+(d.getUTCMonth()+1);
        };
        const max=Math.max(1,...bins.map(bin=>bin[key]));
        for(const bin of bins){
            const bar=node('span','review-bar'), value=bin[key];
            const period=bin.from===bin.to ? dateLabel(bin.to) : dateLabel(bin.from)+' – '+dateLabel(bin.to);
            const text=key==='diary'?T('{n} 篇日记',{n:value}):bin.from===bin.to?
                (value?T('有记录'):T('无记录')):T('记录了 {n} 天',{n:value});
            bar.dataset.count=value;
            bar.dataset.start=bin.from;bar.dataset.end=bin.to;
            bar.style.setProperty('--bar-height',100*value/max+'%');
            bar.title=period+' · '+text;
            bar.onpointerenter=event=>{
                if(event.pointerType!=='mouse')return;
                readout.textContent=bar.title;
                root.classList.add('is-inspecting');
            };
            bars.append(bar);
        }
        root.onpointerleave=()=>root.classList.remove('is-inspecting');
        axis.append(node('span','',dateLabel(bins[0].from)),node('span','review-unit',unit),node('span','',T('今天')));
        root.append(bars,axis,readout);root.setAttribute('aria-hidden','true');
        return root;
    }
    function ring(doc,node,value,total) {
        const outer=node('span','review-ring'), ratio=total?value/total:0;
        outer.setAttribute('aria-hidden','true');
        const svg=svgNode(doc,'svg',{viewBox:'0 0 52 52',fill:'none','stroke-width':4.5});
        const props={cx:26,cy:26,r:22.5,pathLength:100,stroke:'currentColor'};
        svg.append(svgNode(doc,'circle',{...props,opacity:'.16'}));
        if(value)svg.append(svgNode(doc,'circle',{...props,transform:'rotate(-90 26 26)','stroke-dasharray':(100*ratio)+' 100'}));
        outer.append(svg,node('span','review-percent',total?Math.round(100*ratio)+'%':'—'));
        return outer;
    }

    function showDetails(card, {data, key, label, note, hint, todayKey, open, node}) {
        const doc = card.ownerDocument, win = doc.defaultView;
        const locked = () => doc.documentElement.classList.contains('journal-locked') || doc.body.classList.contains('journal-locked');
        if (locked() || doc.querySelector('dialog.review-detail[open]')) return;
        const dialog = node('dialog','review-detail'), header = node('header','review-detail-header');
        const title = node('h2','review-detail-title',label), closeButton = node('button','review-detail-close');
        const tasks = Boolean(data.tasks[key]), groups = detailGroups(data,key);
        const count = n => tasks ? T('{n} 项待办',{n}) : key === 'diary' ? T('{n} 篇日记',{n}) : T('{n} 条记录',{n});
        if (!tasks) {
            title.append(node('span','review-detail-count',key === 'calendar' ? T('{n} 天',{n:data.recordedDays}) : count(data.journalCount)));
        }
        closeButton.type='button';closeButton.setAttribute('aria-label',T('关闭'));closeButton.append(icon(doc,'close'));
        header.append(title, closeButton, node('p','review-detail-caption',tasks ? hint : note+' · '+hint));
        const total = data.done + data.open;
        if (tasks && total > 0) {
            const params={total,value:data[key],percent:Math.round(data[key]*100/total)};
            const proportion=key==='done'?T('共 {total} 项 · 已完成 {value} 项（{percent}%）',params):T('共 {total} 项 · 未完成 {value} 项（{percent}%）',params);
            header.append(node('p','review-detail-proportion',proportion));
        }
        const body = node('div','review-detail-list');
        dialog.setAttribute('aria-label',label);dialog.append(header,body);
        let closed=false, binding, release;
        // 隐私锁、工作区切换和 Android 返回都必须让原生顶层弹窗一起退出。
        const watch = new win.MutationObserver(()=>{
            if (locked() || !card.isConnected || card.closest('[hidden], [inert]') ||
                (doc.body.dataset.activePane && doc.body.dataset.activePane !== 'review')) close();
        });
        function close(){
            if (closed) return;
            closed=true;watch.disconnect();release?.();
            if(binding) Promise.resolve(binding.remove()).catch(()=>{});
            doc.removeEventListener('chronicle-journal-lock-changed',close);
            dialog.close();dialog.remove();
        }
        async function jump(item){
            close();
            if (locked()) return;
            if (!win.ChronicleSearch?.goTo) { if(item.kind!=='tasks')open?.(item); return; }
            const kind = item.kind === 'diary' ? 'journal' : item.kind;
            const hit = kind === 'journal' ? {id:item.id} : {tableId:item.tableId,dateKey:item.dateKey};
            if (kind === 'tasks') hit.id=item.id;
            await win.ChronicleSearch.goTo(kind,hit);
        }
        function row(item) {
            const line = node('button','review-detail-row'), text = node('span','review-detail-text',item.title);
            line.type='button';line.dataset.kind=item.isEvent?'event':item.kind;
            line.append(icon(doc,tasks?key:line.dataset.kind),text,node('span','review-detail-type',item.type),icon(doc,'arrow'));
            line.onclick=()=>jump(item);
            return line;
        }
        const more=node('button','review-detail-more',T('显示更多'));more.type='button';
        let cursor=0;
        function showPage(){
            more.remove();
            const first=cursor;
            while(cursor < groups.length && cursor-first < 40){
                const [day,items] = groups[cursor++];
                const section = node('section','review-detail-section');
                const date = day === null ? T('无指定日期') : dayLabel(day,todayKey).label;
                const heading = node('h3','',tasks && day !== null ? T('截止日期：{date}',{date}) : date);
                heading.append(node('span','',count(items.length)));
                section.append(heading);
                for(const item of items) section.append(row(item));
                body.append(section);
            }
            if (cursor < groups.length) body.append(more);
            if (first) body.children[first].querySelector('button').focus({preventScroll:true});
        }
        if(groups.length)showPage();else body.append(node('p','review-detail-empty',T('暂无记录')));
        more.onclick=showPage;
        closeButton.onclick=close;
        dialog.oncancel=event=>{event.preventDefault();close();};
        dialog.onclose=close;
        let outside=false;
        dialog.onpointerdown=event=>{outside=event.target===dialog;};
        dialog.onclick=event=>{if(outside&&event.target===dialog)close();outside=false;};
        doc.body.append(dialog);dialog.showModal();closeButton.focus({preventScroll:true});
        doc.addEventListener('chronicle-journal-lock-changed',close);
        watch.observe(doc.documentElement,{attributes:true,attributeFilter:['class']});
        watch.observe(doc.body,{attributes:true,attributeFilter:['class','data-active-pane','data-workspace']});
        const menu=win.ChronicleContextMenu,app=win.Capacitor?.Plugins?.App;
        release=menu?.pushBackLayer?.(close);
        if (app?.addListener) Promise.resolve().then(()=>app.addListener('backButton',()=>{
            if (!closed&&!menu?.consumeBack?.()) close();
        })).then(handler=>{if(closed)return handler?.remove();binding=handler;}).catch(()=>{});
    }

    /** 渲染到 host；onRange(value) 切换范围后由调用方重新渲染，open(item) 打开一条记录。 */
    function render(host, { data, range = '30', todayKey, onRange, onWrite, open }) {
        const doc = host.ownerDocument;
        const node = (tag, className, text) => { const el = doc.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = String(text); return el; };
        const oldScroll = host.querySelector('.review-timeline')?.scrollTop || 0;
        const focusedRange = Boolean(doc.activeElement?.closest?.('#reviewRange')?.querySelector('[aria-pressed="true"]'));
        host.replaceChildren();
        const header = node('div', 'review-header'), ranges = node('div', 'review-range');
        ranges.id = 'reviewRange'; ranges.setAttribute('role', 'group'); ranges.setAttribute('aria-label', T('回顾时间范围'));
        for (const [value, label] of RANGES) {
            const option = node('button', 'review-range-option', label); option.type = 'button'; option.dataset.range = value;
            option.setAttribute('aria-pressed', String(value === range));
            option.onclick = () => { if (range === value) return; onRange?.(value); host.querySelector('#reviewRange [aria-pressed="true"]')?.focus({ preventScroll: true }); };
            ranges.append(option);
        }
        header.append(ranges);
        if (onWrite) { const write = node('button', 'ghost-btn review-write', T('写日记')); write.prepend(icon(doc, 'write')); write.type = 'button'; write.onclick = () => onWrite(); header.append(write); }
        const scope = RANGES.find(([value]) => value === range) || RANGES[1], scopeLabel = scope[0] === 'all' ? T('全部时间') : scope[1];
        const cards = node('div', 'review-cards');
        const allCalendars = T('所有日历'), allTodosHint = T('统计当前未归档日历中的全部待办，不限日期');
        const metrics = [
            ['calendar', data.recordedDays, T('记录了的日子'), scopeLabel, T('日历、日记和事件，同一天只计一次')],
            ['diary', data.journalCount, T('日记', null, 'reviewCard'), scopeLabel, T('仅统计日记，不含事件')],
            ['done', data.done, T('已完成待办'), allCalendars, allTodosHint],
            ['open', data.open, T('未完成待办'), allCalendars, allTodosHint]
        ];
        const series=distribution(data.timeline,range,todayKey),total=data.done+data.open;
        for (const [key,value,label,note,description] of metrics) {
            const task=key==='done'||key==='open';
            const scale=series.unit===T('每日') ? (key==='calendar'?T('每柱代表一天，有记录的日期会亮起'):T('每柱代表一天，越高表示日记越多'))
                : key==='calendar'?T('每柱为一段时间内有记录的天数（{unit}）',{unit:series.unit}):T('每柱为一段时间内的日记篇数（{unit}）',{unit:series.unit});
            const hint=task?description:description+' · '+scale;
            const card = node('button', 'review-card'), heading=node('span','review-card-label',label);
            card.type='button';card.dataset.metric=key;card.title=hint;card.setAttribute('aria-haspopup','dialog');
            heading.prepend(icon(doc,key));
            const number=node('span','review-card-number');
            number.append(node('span','review-card-value',value));
            const visual=task?ring(doc,node,value,total):chart(doc,node,key,series,todayKey);
            if(task&&total){
                number.append(node('span','review-total','/ '+total));
                card.title=description+' · '+value+' / '+total+' ('+Math.round(100*value/total)+'%)';
            }
            card.setAttribute('aria-label',[label,value,note,card.title,T('查看详情')].join(' · '));
            card.append(heading,number,node('span','review-card-note',note),visual);
            card.onclick=()=>showDetails(card,{data,key,label,note,hint,todayKey,open,node});
            cards.append(card);
        }
        const timeline = node('div', 'review-timeline');
        if (!data.timeline.length) timeline.append(node('div', 'review-empty', T('这段时间还没有记录。写一篇日记，或在日历上记下今天的事吧。')));
        let group = null, groupDate = null;
        for (const entry of data.timeline) {
            if (entry.date !== groupDate) {
                groupDate = entry.date; group = node('section', 'review-day');
                const day = dayLabel(entry.date, todayKey), heading = node('h3', 'review-day-heading', day.label);
                if (day.relative) heading.append(node('span', 'review-day-relative', day.relative));
                group.append(heading); timeline.append(group);
            }
            const row = node('button', 'review-entry'); row.type = 'button'; row.dataset.kind = entry.isEvent ? 'event' : entry.kind; row.onclick = () => open?.(entry);
            const title = node('div', 'review-entry-title');
            const type = node('span', 'review-entry-type', entry.type);
            type.prepend(icon(doc, row.dataset.kind));
            title.append(type, node('span', 'review-entry-text', entry.title));
            row.append(title);
            if (entry.summary) row.append(node('p', 'review-entry-summary', entry.summary));
            group.append(row);
        }
        host.append(header, cards, timeline);
        timeline.scrollTop = oldScroll;
        if (focusedRange) ranges.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }

    return { RANGES, ordinal, dateFilter, collect, distribution, detailGroups, dayLabel, render };
});
