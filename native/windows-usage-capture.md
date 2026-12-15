# Screen time capture on Windows

Yearleaf ships `resources/native/usage-capture-windows.exe` as a standalone helper for Windows 10 and 11 on x64. It runs in the user's session without a service, automatic elevation, PowerShell, or a separate runtime installation.

## Events and recorded fields

- `SetWinEventHook` listens for `EVENT_SYSTEM_FOREGROUND` with `WINEVENT_OUTOFCONTEXT`. The callback runs outside the foreground process.
- A hidden top-level window receives Windows Terminal Services (WTS) notifications for lock, unlock, connection, and disconnection in the current session. It also receives sleep, wake, and `GUID_SESSION_DISPLAY_STATUS` events. The helper leaves display state unknown until Windows reports it. Disconnected sessions count as unknown.
- A five-second timer checks `GetLastInputInfo` and refreshes the foreground top-level window title. The helper skips title reads when title capture is off or the session is locked, idle, asleep, or has its display off. It does not record keystrokes, screenshots, or document text.
- Application identity uses a friendly name, executable basename, or Microsoft Store app ID. Identity fields omit installation paths, usernames, and process command lines. Protected windows may expose neither a title nor an app name.
- Optional Chrome tracking uses UI Automation to read the active root document's committed URL. Only its verified hostname can leave the probe as `siteHost`. The helper does not read address-bar input or page text. The probe has a 250 ms deadline and discards results if focus changes. Incognito windows may be included.

## Process and storage

The helper uses the same [JSONL protocol as macOS](USAGE_CAPTURE.md). A separate thread writes to the output pipe through a queue of up to 256 messages. If the queue fills, the helper exits. The main process records the interruption and restarts it with backoff. Input is limited to 4,096 bytes per line and 32 pending commands. Closing the parent pipe stops the process.

[desktop-usage-store.js](../shared/desktop-usage-store.js) handles persistence and [usage-sync.js](../shared/usage-sync.js) handles WebDAV sync. New Windows device IDs use the `win-` prefix. Existing IDs stay unchanged. Device metadata includes `platform: "win32"`. Local and remote files are partitioned by device and date, separately from the diary sync document.

## Build and verify

Run these commands from the repository root on the build host.

```sh
python3 tools/build-windows-capture.py
python3 tools/build-windows-capture.py --verify-only
```

The default toolchain is LLVM-MinGW 20260922. Set `CHRONICLE_WINDOWS_CXX` to select a compiler. The build records the toolchain version, official download URL, archive SHA-256, and source and executable hashes in `usage-capture-windows.build.json`. Verification checks the PE format, x64 architecture, and hashes against the current sources.

The executable links the C++ runtime statically, enables ASLR, DEP, and Control Flow Guard, and depends only on Windows system DLLs. Runtime licenses ship in `windows-runtime-licenses/`.

On Windows, `usage-capture-windows.exe --self-test` runs synthetic protocol and state checks before reading any real activity. Success returns exit code 0 and prints

```json
{"protocol":1,"platform":"win32","selfTest":true}
```

Cross-compilation on macOS and tests of the portable C++ core, JavaScript adapter, storage, sync, and settings UI cover only part of the system. On a physical Windows PC, verify app switches, disabled title capture, lock and unlock, display power, sleep and wake, and that the helper exits with the app.

## References

- [SetWinEventHook](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwineventhook)
- [GetLastInputInfo](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getlastinputinfo)
- [GetWindowTextW](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getwindowtextw)
- [WTSRegisterSessionNotification](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/nf-wtsapi32-wtsregistersessionnotification)
- [Power setting GUIDs](https://learn.microsoft.com/en-us/windows/win32/power/power-setting-guids)
- [LLVM-MinGW 20260922](https://github.com/mstorsjo/llvm-mingw/releases/tag/20260922)
