/* 在日历格子里搜索（电脑与手机共用）。只读：在各页面每个日期格子的文字和标签里找关键词，
 * 结果按日期从新到旧排。匹配方式与日记搜索一致：不分大小写的整段包含。
 * 全局搜索负责展示结果和跳转。 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ChronicleCalendarSearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';
    const T = (text, params, context) => {
        let api = root.ChronicleI18n;
        if (!api && typeof require === 'function') { try { api = require('./i18n.js'); } catch (_) { api = null; } }
        return api ? api.t(text, params, context) : String(text).replace(/\{(\w+)(?:\|\w+)?\}/g, (whole, name) => params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole);
    };

    /** 2026-11-8 → 天序号（用于排序）；不是合法日期时返回 NaN。 */
    function ordinal(key) {
        const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(key || ''));
        if (!match) return NaN;
        const [y, m, d] = match.slice(1).map(Number), date = new Date(Date.UTC(y, m - 1, d));
        return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.getTime() / 86400000 : NaN;
    }
    function dateLabel(key) {
        const value = ordinal(key);
        if (!Number.isFinite(value)) return String(key || '');
        const date = new Date(value * 86400000);
        return T('{y}年{m|month}月{d}日 周{w|weekday}', { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), w: date.getUTCDay() });
    }
    /** 关键词前后各留一小段，方便在列表里看上下文；换行压成空格。 */
    function snippet(text, index, length, radius = 28) {
        const flat = value => value.replace(/\s+/g, ' ');
        const start = Math.max(0, index - radius), end = Math.min(text.length, index + length + radius * 2);
        return { before: (start > 0 ? '…' : '') + flat(text.slice(start, index)).replace(/^ /, ''), match: flat(text.slice(index, index + length)), after: flat(text.slice(index + length, end)) + (end < text.length ? '…' : '') };
    }

    // “读完**这本**书”也应匹配“读完这本书”。只对带有标记的格子计算阅读文本。
    // 弱引用跟随当前记录释放，原地改写正文时也会立刻失效。
    const textCache = new WeakMap();
    function visibleText(record) {
        const raw = String(record?.text || ''), markdown = root.ChronicleDiaryMarkdown;
        if (!markdown?.summary || !/[#*_`~\[<>=|]|(?:^|\n)\s*(?:[-+]|\d+\.)\s/.test(raw)) return raw;
        const found = textCache.get(record);
        if (found?.raw === raw) return found.text;
        const text = markdown.summary(raw, 'markdown', Infinity);
        textCache.set(record, {raw, text});
        return text;
    }

    /**
     * tables：全部日历页面 { [id]: { name, data: { 'Y-M-D': { text, tags } }, archived } }。
     * 返回 { hits, total }：hits 最多 limit 条，每条 { tableId, tableName, dateKey, date, snippet: { before, match, after }, inTags }；
     * total 是全部命中数。已归档的页面不搜（界面上也看不到）。
     */
    function search(tables, keyword, options = {}) {
        const query = String(keyword || '').trim().toLowerCase(), limit = Number.isFinite(options.limit) ? options.limit : 300, hits = [];
        if (!query) return { hits, total: 0 };
        for (const [tableId, table] of Object.entries(tables || {})) {
            if (!table || table.archived === true || typeof table.data !== 'object' || !table.data) continue;
            for (const [dateKey, record] of Object.entries(table.data)) {
                if (!record) continue;
                const date = ordinal(dateKey);
                if (!Number.isFinite(date) || (options.inRange && !options.inRange(date))) continue;
                const text = visibleText(record), tags = Array.isArray(record.tags) ? record.tags.map(String) : [];
                const index = text.toLowerCase().indexOf(query), tag = index < 0 ? tags.find(name => name.toLowerCase().includes(query)) : '';
                if (index < 0 && !tag) continue;
                // 只在标签里命中时：先写格子开头的一小段文字，再写命中的标签。
                const lead = text.replace(/\s+/g, ' ').trim();
                hits.push({ tableId, tableName: String(table.name || ''), dateKey, date, inTags: index < 0,
                    snippet: index >= 0 ? snippet(text, index, query.length) : { before: lead ? lead.slice(0, 40) + (lead.length > 40 ? '…' : '') + ' ' : '', match: '#' + tag, after: '' } });
            }
        }
        hits.sort((a, b) => b.date - a.date || a.tableName.localeCompare(b.tableName) || a.tableId.localeCompare(b.tableId));
        return { hits: hits.slice(0, limit), total: hits.length };
    }

    return { search, dateLabel, ordinal, visibleText };
});
