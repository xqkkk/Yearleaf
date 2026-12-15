'use strict';
// 只加载本地主题和手机主题控制器，桥接层与偏好设置均为内存夹具。
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const Theme = require('../shared/app-theme');
const script = fs.readFileSync(require.resolve('../mobile/www/js/theme-mobile.js'), 'utf8');

function fixture(setSystemBarTheme) {
    const calls = [], storage = new Map(), document = new EventTarget();
    Object.assign(document, {
        baseURI: 'https://synthetic.invalid/', defaultView: { CustomEvent }, getElementById: () => null,
        documentElement: { dataset: {}, style: { setProperty() {} } }
    });
    const window = {
        ChronicleAppTheme: Theme,
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        Capacitor: { Plugins: { JournalContext: { setSystemBarTheme }, StatusBar: {
            setStyle: ({ style }) => calls.push(style), setBackgroundColor: ({ color }) => calls.push(color)
        } } }
    };
    vm.runInNewContext(script, { window, document });
    return { calls, select: window.ChronicleTheme.select };
}

test('手机状态栏跟随面板色，深色导航栏使用页面底色以兼容系统灰色导航键', () => {
    const bars = [];
    const { calls, select } = fixture(value => bars.push({ ...value }));
    for (const theme of Theme.THEMES) select(theme.id);
    assert.deepEqual(bars, Theme.THEMES.map(theme => ({
        panel: theme.panel, navigation: theme.mode === 'dark' ? theme.paper : theme.panel, dark: theme.mode === 'dark'
    })));
    assert.deepEqual(calls, []);
});

test('缺少新方法时旧状态栏仍随面板切换，延迟失败不会把新主题改回去', async () => {
    const old = fixture();
    old.select('dusk');
    assert.deepEqual(old.calls, ['LIGHT', Theme.THEMES[0].panel, 'DARK', Theme.THEMES.find(theme => theme.id === 'dusk').panel]);
    let reject;
    const pending = fixture(({ dark }) => dark ? Promise.resolve() : new Promise((_, fail) => { reject = fail; }));
    pending.select('ink');
    reject(new Error('Synthetic delayed failure'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(pending.calls, []);
});
