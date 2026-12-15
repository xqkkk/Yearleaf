# Yearleaf releases

Yearleaf runs on macOS, Windows, and Android. To install it, [download a package](README.md#download) for your device. The rest of this guide covers building and verifying a release.

## Where Yearleaf stores your records

- **macOS** — Choose **Open data folder** from the Yearleaf menu bar icon. By default, Yearleaf uses your Library’s Application Support folder. A portable installation can keep its records beside the app.
- **Windows** — Yearleaf stores records in the extracted folder beside `Yearleaf.exe`. Quit the app before copying that folder. The bundled [data import tool](tools/windows-import-data.cmd) can copy records to an empty installation and verify each file.
- **Android** — Records live in the app’s private storage. Keep the same signing key for updates so Android can install them in place.

## Build a release

Follow the [build prerequisites](README.md#build-from-source), including Android signing. Run the following command from the repository root on macOS.

```sh
python3 tools/release.py
```

The script reads the version from the root [package.json](package.json) and builds macOS, Android, then Windows. It checks the packaged resources, native sources, runtime versions, and distribution contents against the source tree.

| Platform | Package | Contents |
| --- | --- | --- |
| macOS | `Yearleaf-macOS-<version>-<arch>.zip` | `Yearleaf.app` for the selected architecture |
| Windows x64 | `Yearleaf-Windows-<version>-x64.zip` | The complete `Yearleaf` folder with `Yearleaf.exe`, Electron, resources, and the native activity recorder |
| Android | `Yearleaf-Android-<version>.apk` | Signed release APK |

After all three packages pass verification, the script backs up the Windows program files in the build directory, installs the verified runtime, and checks it again. User records stay in place.

## Verify and troubleshoot

| Command | Behavior |
| --- | --- |
| `python3 tools/release.py --adopt-built` | Reuse all three existing builds, then run the full verification, Windows refresh, and snapshot steps. |
| `python3 tools/release.py --verify-only` | Check the current builds and local Windows runtime without rebuilding, refreshing, or publishing. |
| `python3 tools/verify-release.py` | Print the detailed verification report without changing the release. |
| `python3 tools/verify-release.py --distributions-only` | Check packages before refreshing Windows. This omits the local runtime check required for a release. |

A Windows release requires the full ZIP. Replacing `resources/app.asar` alone leaves the runtime and native components unchecked. On Windows, the bundled [installation check](tools/windows-verify-install.cmd) verifies the extracted files and runs a native self-test. Record package checks, emulator tests, and physical device tests separately.

## Snapshots and recovery

The script saves the packages in `releases/<version>/<release-id>/` and records their sizes, SHA-256 hashes, runtime information, and verification results in `manifest.json`. It rechecks the build before atomically updating `releases/latest.json`.

If a build or verification step fails, the previous release remains current. Individual packages or local program files may already have changed. Check the logs under `.mac-build/` and any incomplete snapshot before retrying.

After a successful update, superseded packages move to the system Trash. Older manifests, newer packages, symbolic links, and user data remain in place. The script does not upload releases, install apps on other devices, or restart a running Mac app.
