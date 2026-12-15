/* Mac and Windows collect locally; desktops read independently synced device history. */
(function () {
    'use strict';
    let view, runningSearch;
    const ipc = (() => { try { return window.require?.('electron').ipcRenderer; } catch (_) { return null; } })();
    const invoke = (channel, value) => ipc ? ipc.invoke(channel, value) : Promise.resolve(channel === 'usage-devices' ? [] : {});
    function getView() {
        if (view) return view;
        const host = document.getElementById('usageWorkspace');
        if (!host || !window.ChronicleUsageView) return null;
        view = window.ChronicleUsageView.create(host, {
            query: args => invoke('usage-query', args),
            icons: args => invoke('usage-icons', args).catch(() => ({ icons: {} })),
            devices: () => invoke('usage-devices'),
            status: () => invoke('usage-status'),
            sync: args => invoke('usage-sync-now', args)
        // 电脑上每小时、应用默认展开（手机默认收起）。
        }, { foldCards: false });
        return view;
    }
    window.ChronicleUsageWorkspace = {
        async searchLocal(query, limit) {
            const request = runningSearch = invoke('usage-search', {query, limit});
            try { return await request; }
            finally { if (runningSearch === request) runningSearch = null; }
        },
        cancelSearch() {
            if (!runningSearch) return;
            runningSearch = null;
            // 空查询只让后台停止继续读下一天。
            invoke('usage-search', {query:''}).catch(()=>{});
        },
        openResult(hit) { return getView()?.openResult(hit); },
        filter(query) { getView()?.filter(query); },
        setVisible(visible) { if (visible) getView()?.setVisible(true); else view?.setVisible(false); },
        refresh() { view?.refresh(); }
    };
    ipc?.on('usage-updated', () => { if (window.activeWorkspace === 'usage') view?.refresh(); });
})();
