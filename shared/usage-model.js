/* Usage intervals are independent of calendar/diary synchronization documents. */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ChronicleUsageModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const T = (text, params, context) => (globalThis.ChronicleI18n || require('./i18n.js')).t(text, params, context);
    const VERSION = 1;
    const STATES = ['active', 'idle', 'locked', 'display-off', 'sleep', 'paused', 'unknown'];
    const formatters = new Map(), validZones = new Set(['UTC']);
    function safeId(value) { return /^[A-Za-z0-9_-]{1,100}$/.test(String(value || '')); }
    function platformFor(value) { return ['android','darwin','win32'].includes(value?.platform) ? value.platform : String(value?.deviceId || value?.id || '').startsWith('android-') ? 'android' : String(value?.deviceId || value?.id || '').startsWith('mac-') ? 'darwin' : String(value?.deviceId || value?.id || '').startsWith('win-') ? 'win32' : ''; }
    const privateSuffixes = new Set(['localhost','local','localdomain','internal','intranet','lan','home','corp','onion','arpa','alt']);
    // 只接受采集端已经提取的 DNS 主机名。拒绝整段网址、端口、用户信息、路径、IP 和本地地址。
    function chromeHost(value) {
        if (typeof value !== 'string' || value.length > 253 || /[^a-z0-9.-]/i.test(value)) return '';
        const host = value.toLowerCase(), parts = host.split('.'), suffix = parts.at(-1);
        if (parts.length < 2 || privateSuffixes.has(suffix) || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(suffix)) return '';
        if (!parts.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return '';
        if (host.includes('xn--')) {
            try { if (new URL('https://' + host).hostname !== host) return ''; } catch (_) { return ''; }
        }
        return host;
    }
    function isChrome(value) {
        const platform = platformFor(value), bundle = value?.bundleId || value?.app?.bundleId;
        if (typeof bundle !== 'string') return false;
        if (platform === 'darwin') return /^com\.google\.Chrome(?:\.(?:beta|dev|canary))?$/.test(bundle);
        return platform === 'win32' && bundle.toLowerCase() === 'win32:chrome.exe';
    }
    function siteHostFor(row) {
        if (!row?.siteHost || row.state !== 'active' || row.locked || row.displayState === 'off' || row.systemState === 'sleeping' ||
            row.incognito || row.isIncognito || row.private || row.isPrivate || row.privateWindow || !isChrome(row)) return '';
        return chromeHost(row.siteHost);
    }
    function sampledSite(sample, platform, threshold) {
        if (!sample.siteHost || sample.lockStateKnown === false || !Number.isFinite(sample.idleSeconds) ||
            sample.idleSeconds < 0 || sample.idleSeconds >= threshold || sample.systemState !== 'awake' ||
            (platform === 'darwin' && sample.titlePermission !== 'granted')) return '';
        return siteHostFor({ ...sample, platform, state: sample.state || 'active' });
    }
    function validDate(value) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false; const parsed = Date.parse(value + 'T12:00:00Z'); return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value; }
    function text(value, length) { return String(value || '').slice(0, length); }
    function zone(value) { if (validZones.has(value)) return value; try { new Intl.DateTimeFormat('en', { timeZone: value }).format(0); if (validZones.size < 32) validZones.add(value); return value; } catch (_) { return 'UTC'; } }
    function dayKey(at, timeZone) {
        const tz = timeZone || 'UTC';
        if (!formatters.has(tz)) { if (formatters.size > 16) formatters.clear(); formatters.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })); }
        const parts = formatters.get(tz).formatToParts(at), get = type => parts.find(p => p.type === type).value;
        return get('year') + '-' + get('month') + '-' + get('day');
    }
    function normalizeSegment(value) {
        if (!value || !safeId(value.deviceId) || !value.id || !STATES.includes(value.state)) throw new Error(T('无效的使用时间记录'));
        const start = Number(value.start), end = Number(value.end);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > 253402300799999) throw new Error(T('无效的使用时间区间'));
        const out = { id: text(value.id, 200), deviceId: value.deviceId, start, end, state: value.state, timeZone: zone(value.timeZone || 'UTC') };
        if (value.appName) out.appName = text(value.appName, 300);
        if (value.bundleId) out.bundleId = text(value.bundleId, 300);
        if (value.title) out.title = text(value.title, 1000);
        if (value.reason) out.reason = text(value.reason, 100);
        if (typeof value.locked === 'boolean') out.locked = value.locked;
        if (['on', 'off', 'unknown'].includes(value.displayState)) out.displayState = value.displayState;
        if (['awake', 'sleeping'].includes(value.systemState)) out.systemState = value.systemState;
        if (['android','darwin','win32'].includes(value.platform)) out.platform = value.platform;
        const siteHost = siteHostFor(value);
        if (siteHost && value.bundleId) out.siteHost = siteHost;
        return out;
    }
    function splitDays(input) {
        const segment = normalizeSegment(input), result = []; let start = segment.start;
        while (start < segment.end) {
            const date = dayKey(start, segment.timeZone); let end = segment.end;
            if (dayKey(end - 1, segment.timeZone) !== date) {
                let low = start + 1, high = Math.min(end, start + 30 * 3600000);
                while (low < high) { const mid = Math.floor((low + high) / 2); if (dayKey(mid, segment.timeZone) === date) low = mid + 1; else high = mid; }
                end = low;
            }
            result.push({ date, segment: { ...segment, id: segment.id.replace(/@\d{4}-\d{2}-\d{2}$/, '') + '@' + date, start, end } }); start = end;
        }
        return result;
    }
    function mergeSegments(...collections) {
        const byId = new Map();
        for (const collection of collections) for (const raw of collection || []) {
            const segment = normalizeSegment(raw), existing = byId.get(segment.id);
            if (!existing) byId.set(segment.id, segment);
            else if (existing.deviceId !== segment.deviceId || existing.start !== segment.start || existing.state !== segment.state || existing.appName !== segment.appName || existing.bundleId !== segment.bundleId || existing.title !== segment.title || existing.locked !== segment.locked || existing.displayState !== segment.displayState || existing.systemState !== segment.systemState || (existing.platform && segment.platform && existing.platform !== segment.platform) || (existing.siteHost && segment.siteHost && existing.siteHost !== segment.siteHost)) {
                // Conflicting identities must never silently discard either observation.
                const suffix = JSON.stringify(segment).split('').reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(36);
                byId.set(segment.id + '~' + suffix, { ...segment, id: segment.id + '~' + suffix });
            } else if (segment.end > existing.end || (!existing.platform && segment.platform) || (!existing.siteHost && segment.siteHost)) byId.set(segment.id, { ...existing, ...segment, end: Math.max(existing.end, segment.end), ...(existing.platform || segment.platform ? { platform: segment.platform || existing.platform } : {}) });
        }
        return [...byId.values()].filter(s => s.end > s.start).sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
    }
    function normalizeShard(value) {
        if (!value || value.version !== VERSION || !safeId(value.deviceId) || !validDate(value.date) || !Array.isArray(value.segments) || value.segments.length > 100000) throw new Error(T('无效的使用时间分片'));
        const segments = mergeSegments(value.segments.map(s => {
            if (!s?.siteHost) return s;
            if (platformFor(value)==='android') return {...s,siteHost:undefined};
            if (!s.platform && value.platform && siteHostFor({...s,platform:value.platform})) return {...s,platform:value.platform};
            return s;
        }));
        for (const s of segments) if (s.deviceId !== value.deviceId || dayKey(s.start, s.timeZone) !== value.date || dayKey(s.end - 1, s.timeZone) !== value.date) throw new Error(T('使用时间分片日期或设备不匹配'));
        return { version: VERSION, deviceId: value.deviceId, deviceName: text(value.deviceName || value.deviceId, 120), date: value.date, timeZone: zone(value.timeZone || segments[0]?.timeZone || 'UTC'), segments,
            ...(['android','darwin','win32'].includes(value.platform) ? { platform: value.platform } : {}) };
    }
    function unionMs(segments) {
        const sorted = [...segments].sort((a, b) => a.start - b.start); let end = -1, total = 0;
        for (const s of sorted) { total += Math.max(0, s.end - Math.max(end, s.start)); end = Math.max(end, s.end); } return total;
    }
    function summarize(segments) {
        const byState = Object.fromEntries(STATES.map(state => [state, 0])), apps = new Map();
        // Each device has its own clock; sum device totals but do not double count overlaps from retries/recovery.
        const devices = [...new Set(segments.map(s => s.deviceId))];
        for (const deviceId of devices) for (const state of STATES) byState[state] += unionMs(segments.filter(s => s.deviceId === deviceId && s.state === state));
        for (const s of segments.filter(s => s.state === 'active')) { const key = s.deviceId + '\0' + (s.bundleId || s.appName || 'unknown'); if (!apps.has(key)) apps.set(key, { appName: s.appName || T('未识别应用'), bundleId: s.bundleId || '', deviceId: s.deviceId, ranges: [] }); apps.get(key).ranges.push(s); }
        return { activeMs: byState.active, idleMs: byState.idle, totalMs: devices.reduce((n, id) => n + unionMs(segments.filter(s => s.deviceId === id)), 0), byState,
            apps: [...apps.values()].map(({ ranges, ...app }) => ({ ...app, durationMs: unionMs(ranges) })).sort((a, b) => b.durationMs - a.durationMs) };
    }
    function snapshotState(sample, options) {
        if (sample.state && STATES.includes(sample.state)) return sample.state;
        if (options?.paused) return 'paused';
        if (sample.systemState === 'sleeping') return 'sleep';
        if (sample.locked) return 'locked';
        // 熄屏读数可能是旧的（采集程序没察觉屏幕亮了）：一分钟内还有键盘或鼠标操作，屏幕就一定亮着，按亮屏判断。
        // 系统最短也要一分钟没有操作才会自动熄屏，所以真正熄屏时这里不会误判。
        const idle = Number(sample.idleSeconds), recentInput = sample.idleSeconds !== undefined && sample.idleSeconds !== null && Number.isFinite(idle) && idle >= 0 && idle < 60;
        if (sample.displayState === 'off' && !recentInput) return 'display-off';
        if (Number(sample.idleSeconds) >= (options?.idleThresholdSeconds || 180)) return 'idle';
        return sample.app?.name || sample.appName || sample.bundleId ? 'active' : 'unknown';
    }
    // 搜索只遍历本地日期索引，不调用会补拉远端记录的 query/ensureDay。
    // 同一设备一天内重复切入同名窗口只给出最近一个落点。
    async function searchLocal(days, getShard, query, limit, cancelled = () => false) {
        const word = String(query || '').trim().toLowerCase(), hits = [];
        if (!word) return hits;
        const count = Math.max(1, Math.floor(limit) || 50);
        const ordered = [...days].sort((a, b) => b.date.localeCompare(a.date));
        for (const day of ordered) {
            if (cancelled()) return [];
            const shard = await getShard(day.deviceId, day.date);
            if (cancelled()) return [];
            const seen = new Set();
            for (let i = shard.segments.length - 1; i >= 0; i--) {
                const {appName, title, start, end, state, timeZone} = shard.segments[i];
                if (state !== 'active' || !start || end <= start) continue;
                const siteHost = siteHostFor(shard.segments[i]);
                const text = (appName || '') + '\n' + (title || '') + (siteHost ? '\n' + siteHost : '');
                if (seen.has(text) || !text.toLowerCase().includes(word)) continue;
                seen.add(text);
                hits.push({deviceId:day.deviceId, deviceName:day.deviceName, date:day.date, start,
                    timeZone:zone(timeZone || day.timeZone), appName, title, ...(siteHost ? {siteHost} : {})});
                if (hits.length >= count) return hits;
            }
        }
        return hits;
    }
    return { searchLocal, VERSION, STATES, safeId, validDate, dayKey, splitDays, mergeSegments, normalizeSegment, normalizeShard, normalizeTimeZone: zone, platformFor, chromeHost, isChrome, siteHostFor, sampledSite, summarize, snapshotState };
});
