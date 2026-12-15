<p align="center">
  <img src="assets/branding/png/256.png" alt="" width="92" height="92">
</p>

<h1 align="center">Yearleaf</h1>

<p align="center">
  <strong>A calendar, diary, to-do list, notebook, and screen time tracker in one app.</strong><br>
  Works offline on macOS, Windows, and Android. Sync through your own WebDAV storage.
</p>

<p align="center">
  <a href="https://github.com/xqkkk/Yearleaf/releases/latest"><strong>Download Yearleaf</strong></a> &nbsp;·&nbsp;
  <a href="#sync-your-devices">Sync your devices</a> &nbsp;·&nbsp;
  <a href="#build-from-source">Build from source</a> &nbsp;·&nbsp;
  <a href="README.zh-CN.md">Simplified Chinese</a>
</p>

![November in Yearleaf, with plans written directly on a color-coded monthly calendar](docs/screenshots/desktop-calendar.en.png)

On November 4, the calendar says **Draft of chapter 3**. The diary says **Stuck on the paper**. Both tell you something worth remembering.

Open a date in Yearleaf to see what you planned, what you finished, and what you wrote. You can start with a single line on the calendar. No account required.

## Download

[Version 0.2.0](https://github.com/xqkkk/Yearleaf/releases/tag/v0.2.0) · English and Simplified Chinese

| Platform | Package | Get started |
| --- | --- | --- |
| macOS 13+ · Apple silicon | [Yearleaf-macOS-0.2.0-arm64.zip](https://github.com/xqkkk/Yearleaf/releases/download/v0.2.0/Yearleaf-macOS-0.2.0-arm64.zip) | Unzip and move `Yearleaf.app` to Applications. |
| Windows 10+ · x64 | [Yearleaf-Windows-0.2.0-x64.zip](https://github.com/xqkkk/Yearleaf/releases/download/v0.2.0/Yearleaf-Windows-0.2.0-x64.zip) | Extract the whole folder to a writable location and run `Yearleaf.exe`. |
| Android 5.1+ | [Yearleaf-Android-0.2.0.apk](https://github.com/xqkkk/Yearleaf/releases/download/v0.2.0/Yearleaf-Android-0.2.0.apk) | Open the APK on your phone or tablet. |

**Looking for the app after launch?** Yearleaf starts in desktop mode. Open it from the Mac menu bar or the Windows system tray. For a Dock or taskbar icon, choose **Menu → Appearance → Window mode → Regular window**.

<details>
<summary>Before you open Yearleaf</summary>

- **macOS** — The app is locally signed and has not been notarized by Apple. You can find your records using **Open data folder** in the menu bar.
- **Windows** — The portable build is unsigned. It saves your records beside `Yearleaf.exe`, so keep the folder together when moving it to another computer.
- **Android** — Your device may ask whether to allow installations from the browser or file manager you used to open the APK.

The [release page](https://github.com/xqkkk/Yearleaf/releases/tag/v0.2.0) lists SHA-256 checksums for all three downloads.

</details>

## Start with a date

A calendar cell can hold a couple of words or a full day's log. Keep separate pages for a study plan, a training schedule, or everyday life. Give a to-do a date and it appears on the calendar. Leave it undated and it stays on your list.

| Diary | To-dos |
| --- | --- |
| ![A diary entry with the list of nearby dates](docs/screenshots/desktop-diary.en.png) | ![The open to-do list with dates and priorities](docs/screenshots/desktop-todo.en.png) |
| Keep a photo, a mood, or a few paragraphs. You can link a calendar entry to your diary and edit it from either place. | Mark what's urgent or important. Attach a screenshot or put the details right in the task. |

## Find it again

Was the name of that little inn in Kyoto in a diary entry, a trip plan, or a to-do? Press **⌘ K** on Mac or **Ctrl K** on Windows, or tap the magnifying glass on Android. Search starts in the current section. Choose **All** to look across sections and jump straight to a match.

![A five-day Kyoto itinerary with a Markdown checklist and numbered plan](docs/screenshots/desktop-memo.en.png)

Keep long-running projects in **Notes**. Nest folders, move notes in batches, and pin the ones you return to. The same Markdown editor works in notes, the diary, calendar entries, and task descriptions.

## Where did the week go?

| Timeline | Review |
| --- | --- |
| ![Hourly activity and time spent in each app](docs/screenshots/desktop-timeline.en.png) | ![Recent entries and activity by date](docs/screenshots/desktop-review.en.png) |
| See which app had your attention each hour. If you opt in on desktop, expand Chrome to see time by website. | Browse past entries by date or open a chart to see the days, diary entries, or tasks behind the count. |

On Android, add the calendar or to-do widget to your home screen. The same six views travel with you.

![The six Yearleaf views on Android](docs/screenshots/mobile-overview.en.png)

## Sync your devices

Everything starts on the device. To share your records between devices, use your own **HTTPS WebDAV** storage. Open **Menu → Sync** on each device, enter the same server URL, account, and folder, then turn on automatic sync. If you use Nutstore, use an app password. You can keep writing offline and sync when you're connected again.

**Before you enable sync**, check **Menu → Recording**. Timeline data is included by default. You can turn off timeline sync separately or stop recording altogether.

<details>
<summary>What Yearleaf records and where it goes</summary>

- Desktop recording is on by default. It tracks the foreground app, window titles, and screen state. On a multi-monitor setup, the app with focus gets the time.
- Chrome website tracking is optional. It saves the active tab's hostname and may include Incognito windows. macOS requires Accessibility access for window titles and Chrome domains. Android requires Usage access for app activity.
- Location and weather are optional. Weather requests send approximate coordinates to Open-Meteo. Maps load tiles from OpenStreetMap. Android uses the system geocoder for place names.
- The in-app lock limits access through the interface. Yearleaf does not encrypt your records on disk or on WebDAV. Choose storage you trust and keep a separate backup.

</details>

## Build from source

Use macOS to build all three packages. Install Node.js 22.12 or newer, Python 3, and the Xcode Command Line Tools. Run the following commands in a terminal to start the desktop app from a fresh checkout.

```sh
git clone https://github.com/xqkkk/Yearleaf.git
cd Yearleaf
npm install
python3 tools/build-mac.py --native-only
npm start
```

Development runs store data in the project folder. Keep your records and credentials out of version control.

<details>
<summary>Build packages for each platform</summary>

| Target | Command | Output |
| --- | --- | --- |
| macOS | `python3 tools/build-mac.py` | `Yearleaf.app` for the host architecture |
| Windows x64 | `python3 tools/build-windows.py` | Portable ZIP with the native activity recorder |
| Android | `python3 tools/build-android.py` | Signed APK |

The Windows build downloads LLVM-MinGW as needed. For Android, run `npm install --prefix mobile` first. Create a signing keystore and configure `mobile/android/keystore.properties` using the [example](docs/keystore.properties.example). Keep the key for future updates. The build script can install its own JDK and Android SDK.

</details>

[Release history](CHANGELOG.md) · [Packaging guide](RELEASE.md) · [Technical notes](docs/) · [Read in Simplified Chinese](README.zh-CN.md)
