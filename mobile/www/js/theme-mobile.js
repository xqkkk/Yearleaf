(function () {
    'use strict';
    if (!window.ChronicleAppTheme) return;
    window.ChronicleTheme = window.ChronicleAppTheme.create({ document, storage: window.localStorage, legacyKeys: ['chronicle.theme'] });
    async function nativeAppearance() {
        const plugins = window.Capacitor?.Plugins;
        const theme = window.ChronicleAppTheme.THEMES.find(item => item.id === window.ChronicleTheme.current());
        if (!plugins || !theme) return;
        const dark = theme.mode === 'dark';
        if (plugins.JournalContext?.setSystemBarTheme) {
            try {
                // 部分系统折叠或旋转后会把导航键强制变灰，深色主题用更深的页面底色。
                await plugins.JournalContext.setSystemBarTheme({
                    panel: theme.panel, navigation: dark ? theme.paper : theme.panel, dark
                });
                return;
            } catch (_) {
                // 旧版原生层可能只提供状态栏插件。迟到的失败不能盖掉后来选中的主题。
                if (window.ChronicleTheme.current() !== theme.id) return;
            }
        }
        const bar = plugins.StatusBar;
        if (!bar) return;
        try { Promise.resolve(bar.setStyle?.({ style: dark ? 'DARK' : 'LIGHT' })).catch(() => {}); } catch (_) {}
        try { Promise.resolve(bar.setBackgroundColor?.({ color: theme.panel })).catch(() => {}); } catch (_) {}
    }
    document.addEventListener('chronicle-theme-changed', nativeAppearance);
    const mount = () => { window.ChronicleTheme.mount(document.getElementById('settingsAppearanceHost')); nativeAppearance(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
})();
