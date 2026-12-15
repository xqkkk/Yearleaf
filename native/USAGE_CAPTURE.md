# Screen time capture on macOS

[usage-capture.mm](usage-capture.mm) is a standalone helper built with AppKit, Core Graphics, and Accessibility (AX). The Electron main process manages it through [desktop-usage-capture.js](../shared/desktop-usage-capture.js). It requires no web service or separate database and captures neither screenshots nor keystrokes.

## Main process API

```js
const capture = startMacUsageCapture({
  helperPath, powerMonitor, captureTitles, captureSites, idleThreshold, onSample, onStatus
})
```

- `configure({ captureTitles, captureSites, idleThreshold })` updates the recording options. Pass both flags explicitly. The idle threshold defaults to 180 seconds and is clamped to 30–3,600 seconds.
- `requestTitlePermission()` sends an explicit request for Accessibility permission.
- `stop(): Promise<void>` detaches listeners and stops the helper. Await it before flushing the store and exiting.

The helper exchanges newline-delimited JSON (JSONL) over standard input and output. It accepts `configure`, `request-title-permission`, `sample`, and `stop` commands. Closing standard input terminates the helper.

### Callbacks

`onSample` receives the following fields.

| Fields | Meaning |
| --- | --- |
| `timestamp`, `monotonicMs` | UTC milliseconds since the Unix epoch and the adapter's monotonic clock in milliseconds |
| `type`, `reason`, `state` | Message type `sample`, trigger, and explicit state when available |
| `app` | Foreground application with `name`, `bundleId`, and `pid` |
| `idleSeconds` | Seconds since the last keyboard or mouse input |
| `displayState`, `systemState` | Display state (`on`, `off`, or `unknown`) and system state (`awake` or `sleeping`) |
| `locked`, `lockStateKnown` | Lock status and whether it could be established |
| `titlePermission`, `captureTitles`, `captureSites` | AX permission and the two independent recording settings |
| `windowTitle`, `siteHost` | Optional window title and validated Chrome hostname |

`onStatus` reports `state` (`starting`, `running`, `error`, `interrupted`, or `stopped`), `titlePermission` (`granted`, `denied`, or `not-requested`), `captureTitles`, and `captureSites`. On interruption, use the accompanying `timestamp` to end the known interval. The [storage model](../tools/usage-data-contract.md) marks gaps after crashes or forced exits as unknown.

## Sampling and permissions

The helper samples every two seconds with a timer tolerance of 150 ms. An app switch triggers an immediate sample. Window titles refresh on app switches and at most once every five seconds otherwise. AX title requests use a 150 ms timeout.

- **Display power.** Each sample checks Core Graphics display status, with IOKit as a fallback. If neither source gives a definite answer, keep the last value, initially `unknown`. Background helpers can miss `NSWorkspace` display sleep and wake notifications. Polling prevents the initial display state from persisting all day. Notifications still trigger immediate updates.
- **Idle time.** A lack of keyboard or mouse activity alone cannot establish display power. When an `off` reading conflicts with input in the last 60 seconds, `snapshotState` in [usage-model.js](../shared/usage-model.js) treats the display as on.
- **Lock and sleep.** Electron's `powerMonitor` provides the initial lock state and `lock-screen` and `unlock-screen` events. Switching users alone does not establish a lock. Both Electron and `NSWorkspace` report sleep and wake events.
- **Window titles.** The helper starts with title capture disabled. Yearleaf supplies the user's settings. Configuration never opens a permission prompt. Only an explicit authorization action calls `requestTitlePermission()`. App and usage state remain available if permission is denied. The helper suppresses title reads and output during idle time, lock, display sleep, and system sleep.
- **Chrome websites.** Optional site tracking also requires AX permission. A separate probe extracts the active document's hostname. It discards the full URL and never derives a hostname from a window title. Incognito windows may be included. The adapter omits hostnames when lock status is unknown and never reuses a previous hostname for a power event.

## Implementation references

The following sources and licenses were reviewed on 2026-10-04 for their treatment of idle time, sleep, and permission boundaries. Yearleaf implements its own helper. It does not copy, modify, or distribute these projects' implementation files. Read-only reference copies under `.mac-build/usage-source-reference/` are excluded from distributions.

1. [Tockler](https://github.com/MayGo/tockler), commit `96b6d49e5dde127a2ca62aa931284a5a38c145a8`, [GPL-2.0](https://github.com/MayGo/tockler/blob/master/LICENCE.txt). The files `electron/src/background/watchStates/watchForIdleState.ts` and `watchForIdleState.utils.ts` illustrate idle detection and suspending samples during sleep.
2. [ActivityWatch aw-watcher-window](https://github.com/ActivityWatch/aw-watcher-window), commit `23d13b27374761c3c5b77edd38c5aeb5abbfb052`, [MPL-2.0](https://github.com/ActivityWatch/aw-watcher-window/blob/master/LICENSE.txt). The file `aw_watcher_window/macos.swift` distinguishes foreground app capture from optional window titles and illustrates AX type checks.
3. [ActivityWatch aw-watcher-afk](https://github.com/ActivityWatch/aw-watcher-afk), commit `5aaab7429f7d6cc1604e3e23188dcc356d5b818c`, [MPL-2.0](https://github.com/ActivityWatch/aw-watcher-afk/blob/master/LICENSE.txt). The file `aw_watcher_afk/macos.py` handles input inactivity separately from lock state. Yearleaf does not use the private `CGSSessionScreenIsLocked` dictionary key.

The public interfaces are documented in the Apple SDK headers `NSWorkspace.h` (activation and power events), `CGDisplayConfiguration.h` (`CGDisplayIsActive` and `CGDisplayIsAsleep`), and `CGEventSource.h` (idle time), along with the AX APIs and [Electron powerMonitor](https://www.electronjs.org/docs/latest/api/power-monitor).

## Verification

Run `node --test tools/desktop-usage-capture.test.js` from the repository root. Tests cover independent state signals, explicit permission requests, disabling title capture, site filtering, split UTF-8 input, closing the final interval, and listener cleanup.

The read-only native smoke test leaves the display, lock, and sleep states unchanged. It records no titles and writes no production data. Its report at `.mac-build/usage-native-smoke.json` contains only counts and resource measurements. A short run cannot establish a long-term resource ceiling across different apps and systems.
