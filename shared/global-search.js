/* 统一检索本机可见的记录。仅保存本轮命中的定位信息，不建立第二份正文索引。 */
(function (win) {
    'use strict';
    const mobile = !!document.getElementById('bottomNav');
    const T = (text, params) => win.ChronicleI18n.t(text, params);
    const calendar = win.ChronicleCalendarSearch;
    const getTables = () => mobile ? win.MobileChronicle.getTables() : win.ChronicleCalendarDesktop.getTables();
    const getDoc = () => mobile ? win.MobileDiary.getDoc() : win.loadDiaryDoc();
    const getUsage = () => mobile ? win.MobileUsageWorkspace : win.ChronicleUsageWorkspace;
    const locked = () => document.documentElement.classList.contains('journal-locked') ||
        document.body.classList.contains('journal-locked') || !!win.ChronicleJournalSettings?.isLocked?.();
    const protectedScope = kind => kind === 'journal' || kind === 'usage';
    const dateLabel = key => key ? calendar.dateLabel(key) : '';
    const pageLabel = (tables, id) => win.ChronicleCalendarBooks.label(tables, id);
    const dateMatches = (key, word) => key && /^\d{4}[-/年]/.test(word) &&
        [key, key.replace(/-(\d)(?=-|$)/g,'-0$1'), dateLabel(key)].some(v => v.includes(word.replaceAll('/','-')));
    const join = (...items) => items.filter(Boolean).join(' · ');
    const plain = text => {
        const raw = win.ChronicleDiaryImages?.strip(String(text || ''), T('[图片]')) ?? String(text || '');
        return win.ChronicleDiaryMarkdown?.searchText?.(raw) ?? raw;
    };
    const flat = text => String(text || '').replace(/\s+/g, ' ').trim();
    function snippet(text, word) {
        const line = flat(text), at = line.toLowerCase().indexOf(word);
        const start = Math.max(0, at - 20), end = start + Math.max(96, word.length + 24);
        return (start ? '…' : '') + line.slice(start, end) + (end < line.length ? '…' : '');
    }
    function calendarHits(query, limit, inRange) {
        const tables = getTables(), word = query.toLowerCase();
        const hits = calendar.search(tables, query, { limit, inRange }).hits.map(({tableId, dateKey, snippet: s}) => ({
            tableId, dateKey, title: dateLabel(dateKey), context: pageLabel(tables, tableId),
            snippet: s.before + s.match + s.after
        }));
        for (const [tableId, table] of Object.entries(tables)) {
            if (!table || table.archived) continue;
            if (hits.length >= limit) break;
            const label = pageLabel(tables, tableId);
            if (!inRange && label.toLowerCase().includes(word)) hits.push({tableId,title:label,context:T('日历')});
            if (!/^\d{4}[-/年]/.test(word)) continue;
            for (const key of Object.keys(table.data || {}).sort((a,b)=>calendar.ordinal(b)-calendar.ordinal(a))) {
                if (hits.length >= limit) break;
                if (inRange && !inRange(calendar.ordinal(key))) continue;
                if (!dateMatches(key, word) || !table.data[key] || hits.some(h=>h.dateKey===key && h.tableId===tableId)) continue;
                hits.push({tableId,dateKey:key,title:dateLabel(key),context:label,snippet:snippet(calendar.visibleText(table.data[key]),word)});
            }
        }
        return hits.slice(0,limit);
    }
    function taskHits(query, limit) {
        const word = query.toLowerCase(), hits = [], tables = getTables();
        for (const [tableId, table] of Object.entries(tables)) {
            if (!table || table.archived) continue;
            const label = pageLabel(tables, tableId);
            for (const [dateKey, list] of [[null, table.todos], ...Object.entries(table.todoData || {})]) {
                if (!Array.isArray(list)) continue;
                for (const item of list) {
                    if (!item?.id || item.deleted) continue;
                    const title = flat(item.text), notes = plain(item.notes);
                    const direct = title.toLowerCase().includes(word) || flat(notes).toLowerCase().includes(word);
                    if (!direct && !label.toLowerCase().includes(word) && !dateMatches(dateKey, word)) continue;
                    hits.push({ tableId, dateKey, id: item.id, title, snippet: snippet(notes, word),
                        context: join(item.done ? T('已完成') : T('未完成'), label, dateLabel(dateKey)),
                        direct, done: !!item.done, time: item.updatedAt || item.createdAt || 0 });
                }
            }
        }
        return hits.sort((a,b) => b.direct - a.direct || a.done - b.done || b.time - a.time).slice(0, limit);
    }
    function journalHits(query, limit, inRange) {
        // listDiaryEntries 已排除隐藏、回收站、历史、模板和草稿。只取可见正文，绝不匹配旧导入载体。
        const model = win.CalendarSyncModel, doc = getDoc(), word = query.toLowerCase(), hits = [];
        const categories = new Map(model.listDiaryCategories(doc).map(c => [c.id, c.name]));
        for (const entry of model.listDiaryEntries(doc)) {
            if (inRange && !inRange(calendar.ordinal(entry.date))) continue;
            const event = entry.details?.recordKind === 'event';
            const summary = event ? win.ChronicleDiaryEvents.summarizeEvent(entry, doc) : '';
            const body = plain(win.ChronicleDiaryNative.visibleBody(entry.content || ''));
            const category = categories.get(entry.category);
            const tags = (entry.tags || []).map(t => '#' + t).join(' ');
            const text = [summary, body, tags].filter(Boolean).join(' ');
            if (!dateMatches(entry.date, word) && ![entry.title, text, category].some(v => v && v.toLowerCase().includes(word)) &&
                !(event && model.searchDiary([entry], {keyword:query}).length)) continue;
            hits.push({ id: entry.id, title: entry.title || summary || T('无标题'),
                snippet: snippet(text, word), context: join(dateLabel(entry.date), category) });
            if (hits.length >= limit) break;
        }
        return hits;
    }
    async function usageHits(query, limit, cancelled) {
        const matches = await getUsage()?.searchLocal?.(query, limit, cancelled);
        if (!Array.isArray(matches)) return [];
        return matches.map(({deviceId, deviceName, date, start, appName, title, siteHost, timeZone}) => {
            const time = new Date(start).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone});
            return {deviceId, date, start, title: appName || T('未识别应用'), snippet: snippet(join(siteHost, title), query.toLowerCase()),
                context: join(date + ' ' + time, deviceName)};
        });
    }
    const sources = {
        calendar: (q,n)=>calendarHits(q,n), journal: (q,n)=>journalHits(q,n), tasks: taskHits,
        memos: (query, limit) => win.ChronicleMemoWorkspace.searchNotes(query, limit),
        usage: usageHits
    };
    // 回顾复用原始条目的入口，不重复计入“全部”，也不加载无关的笔记和时间轴。
    function forScope(scope) {
        if(scope==='all')return sources;
        if(scope!=='review')return Object.hasOwn(sources,scope)?{[scope]:sources[scope]}:{};
        const range=document.querySelector('#reviewRange [aria-pressed=true]')?.dataset.range || 'all';
        const today=mobile?win.MobileDiary.todayKey():win.todayDateKey();
        const inRange=win.ChronicleReviewTimeline.dateFilter(range,today);
        return {
            calendar:(q,n)=>calendarHits(q,n,inRange),
            journal:(q,n)=>journalHits(q,n,inRange),
            tasks:taskHits
        };
    }
    // 打开前再次检查目标，避免同步刷新后点到已删除、隐藏或归档的旧结果。
    async function reveal(kind, hit) {
        if (locked() && protectedScope(kind)) return false;
        if (kind === 'memos') return win.ChronicleMemoWorkspace.openNoteById(hit.id);
        if (kind === 'usage') return getUsage().openResult(hit);
        if (kind === 'journal') {
            if (!win.CalendarSyncModel.listDiaryEntries(getDoc()).some(e => e.id === hit.id)) return false;
            if (mobile) win.MobileDiary.openEntry(hit.id);
            else win.openDiaryEntry(hit.id);
            return true;
        }
        const {tableId, dateKey, id} = hit, table = getTables()[tableId];
        if (!table || table.archived) return false;
        if (kind === 'calendar') {
            if (!dateKey) {
                if (mobile) return win.MobileChronicle.switchTable(tableId);
                win.switchTable(tableId);
                return true;
            }
            if (!table.data?.[dateKey]) return false;
            if (mobile) {
                win.MobileChronicle.openDate(tableId, dateKey);
                return win.MobileChronicle.showDate(tableId, dateKey);
            }
            if (!win.openCalendarCell(tableId, dateKey)) return false;
            return win.ChronicleCalendarDesktop.show(tableId, dateKey);
        }
        const ref = {tableId, dateKey, id};
        if (!(dateKey ? table.todoData?.[dateKey] : table.todos)?.some(t => !t.deleted && t.id === id)) return false;
        return mobile ? win.MobileChronicle.openTaskEditor(ref) : win.openTaskEditor(ref);
    }
    function filter(kind, query) {
        if (locked() && protectedScope(kind)) return false;
        if (kind === 'memos') return win.ChronicleMemoWorkspace.showSearchResults(query);
        if (kind === 'tasks') return mobile ? win.MobileChronicle.showTaskSearchResults(query) : win.ChronicleTaskWorkspace.showSearchResults(query);
        if (kind === 'usage') return getUsage().filter(query);
        if (kind === 'journal') {
            if (!mobile && win.ChronicleJournalDesktop?.getView() !== 'list') win.ChronicleJournalDesktop?.setView('list');
            const field = document.getElementById('diarySearch');
            field.value = query;
            field.dispatchEvent(new Event('input'));
            updateChip();
        }
    }
    function updateChip() {
        const chip = document.getElementById('diaryQueryChip'), field = document.getElementById('diarySearch');
        if (!chip || !field) return;
        chip.hidden = !field.value;
        chip.textContent = field.value ? field.value + '  ×' : '';
        chip.title = T('清除搜索');
        chip.onclick = () => filter('journal', '');
    }
    win.ChronicleSearchSources = {sources, forScope, locked, protectedScope, reveal, filter, updateChip};
})(window);
