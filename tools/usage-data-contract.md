# Screen time storage and sync contract

The local store uses the v1 schema. WebDAV supports both v1 day files and v2 indexes under the same `usage-v1` directory. Screen time data is independent of the calendar and diary `syncDoc`. It excludes screenshots, keystrokes, and application body text.

## Node.js store

Create a store with `require('../shared/desktop-usage-store').create(options)`. The [implementation](../shared/desktop-usage-store.js) accepts these options.

| Option | Meaning |
| --- | --- |
| `dataDir`, `deviceId` | Required. The ID must match `^[A-Za-z0-9_-]{1,100}$`. |
| `deviceName`, `timeZone`, `platform` | Optional. The display name defaults to the ID. The time zone defaults to the local IANA zone. Platform values are `darwin`, `win32`, and `android`. |
| `readOnly` | Set to `true` to cache remote activity without recording local observations. |
| `recordTitles`, `recordSites` | Both default to `false` at the store level. The app passes its recording preferences explicitly. |
| `idleThresholdSeconds`, `flushIntervalMs` | Defaults are 180 seconds and 15,000 milliseconds. |
| `onError(error)` | Reports background persistence failures. |

Call `await store.init()` before sampling, `await store.observe(sample)` for each observation, and `await store.close()` at shutdown. Use `await store.flush()` to force a write. Updating `store.setOptions({ recordTitles, recordSites, idleThresholdSeconds })` affects future observations and leaves historical data intact.

### Observations

An explicit sample has the shape `{ at, monotonicMs?, state, appName?, bundleId?, title? }`. Both clocks use milliseconds. The store also accepts native samples with `timestamp`, `app: { name, bundleId }`, `idleSeconds`, `displayState`, `systemState`, `locked`, and optional `windowTitle` and `siteHost`.

A valid explicit `state` takes precedence. Otherwise [snapshotState](../shared/usage-model.js) checks for pause, sleep, lock, display off, idle, and active use, in that order. Recent input can override a stale display-off reading. The fallback is `unknown`. The caller can derive the state with `UsageModel.snapshotState` before stripping app names and titles according to privacy settings, then submit the explicit state.

The store retains app identity and window titles only for active intervals. Chrome hostnames require enabled site and application recording, an eligible desktop app, and a valid sample. See the [macOS](../native/USAGE_CAPTURE.md) and [Windows](../native/windows-usage-capture.md) recording notes.

### Queries and exports

`store.query({ date: 'YYYY-MM-DD', deviceId? })` returns the following shape. A question mark marks an optional field.

```text
{
  date, timeZone, platform,
  devices: [{ id, name, timeZone, platform }],
  segments: [{
    id, deviceId, start, end, state, timeZone, appName?, bundleId?, title?,
    reason?, locked?, displayState?, systemState?, platform?, siteHost?
  }],
  summary: {
    activeMs, idleMs, totalMs,
    byState: { active, idle, locked, 'display-off', sleep, paused, unknown },
    apps: [{ appName, bundleId, deviceId, durationMs }]
  }
}
```

Dates refer to local days on the recording device. The store splits intervals at local midnight, accounts for daylight saving time, and preserves absolute millisecond timestamps and device time zones. Counts by state use the union of matching intervals per device. Total duration uses the union across states for each device, then adds the device totals. If a clock moves backward, preserve overlapping raw intervals in the UI.

The raw fields `locked` (boolean), `displayState` (`on`, `off`, or `unknown`), and `systemState` (`awake` or `sleeping`) are independent. A change in any field starts a new segment. For example, a screen can turn off while the primary state remains `locked`. Only the primary state contributes to state totals. Leave absent fields missing in older records.

- `listDays()` returns entries with `{ date, deviceId, deviceName, timeZone, platform, count, hash, uploadedHash, updatedAt, ... }`.
- `exportData()` returns the complete `{ version: 1, exportedAt, shards }` object.
- `searchLocal(query, limit, cancelled)` searches local app names, window titles, and recorded hostnames without fetching remote history.

### Persistence and recovery

Files under `<dataDir>/usage-v1/` use atomic replacement and mode `0600`. The store caches up to four day files. Extending an interval normally takes O(1) time. App and title changes do not force immediate rewrites of the entire day.

Writes are batched every 15 seconds by default. Transitions to `sleep` or `paused` flush immediately, as does a normal close. An abrupt shutdown can lose observations since the last checkpoint, typically up to one flush interval. The store marks the gap through the next sample as `unknown`. It also marks gaps longer than 30 seconds as unknown unless the previous state was explicitly `sleep` or `paused`.

Startup checks the index against each file's size and modification time. The store reparses changed or unindexed files and preserves corrupt files while reporting the error.

## WebDAV sync

Node.js exposes `require('../shared/usage-sync')`. In a browser, load `webdav-client.js`, `usage-model.js`, `sync-blob-cache.js`, and `sync-request-budget.js` before `usage-sync.js`. The browser global is `ChronicleUsageSync`.

Call `create({ store, getConfig, transport, onStatus, readOnly? })`. The existing `getConfig()` returns `{ enabled, baseUrl, folder, username, password }`. Reuse the Node.js transport or the Android native bridge. Avoid storing another copy of the password in the renderer. Status callbacks omit credentials.

### Scheduling and cancellation

| Method | Behavior |
| --- | --- |
| `start()` | Schedule the first cycle after 10 seconds, then every five minutes. Failures trigger exponential backoff up to one hour. |
| `syncNow({ date?, deviceId? })` | Run a manual cycle, defaulting to today. Upload up to three changed local days, newest first. Automatic sync continues a backlog after 30 seconds. The default cycle budget is 48 requests. |
| `ensureDay({ date, deviceId? })` | Fetch a day on demand. Refresh manifests if missing, at least five minutes old, or affected by clock rollback. Return `{ status: 'ok', downloaded }` or an error with a message. A deferred request can include `retryAt` and `reason`. |
| `remoteDays()` | List dates and devices from cached remote manifests without starting a download. |
| `getStatus()` | Return `{ status, message?, lastSyncedAt?, uploaded?, downloaded?, pending?, at?, retryAt?, reason?, httpStatus? }`. |
| `stop()` | Cancel timers immediately, invalidate the current generation, and allow up to 250 ms for local I/O already in progress. |

Shutdown does not wait for network timeouts. Late responses cannot write to the store or start follow-up requests. Calls waiting on a canceled generation return `{ status: 'canceled' }`. Await `stop()` before calling `store.close()`. Explicit `syncNow()` calls also work before `start()` and after `stop()`.

Show cached `store.query()` results immediately, run `ensureDay()` in the background, and refresh when `downloaded > 0`. Merge `listDays()` with `remoteDays()` for the date and device selectors.

A cache-only Android adapter can pass `readOnly: true` and expose `deviceId`, `deviceName`, and `timeZone` plus asynchronous `getSyncState`, `setSyncState`, `listDays`, `getShard`, `importShard`, and `markUploaded` methods. This adapter does not collect Android activity.

### Remote files and conflict handling

Paths are relative to `<sync-folder>/usage-v1/`.

| Path | Contents |
| --- | --- |
| `manifest-<deviceId>.json` | Device name, current time zone, optional platform, and day metadata keyed by date with `{ hash, count, updatedAt, timeZone, format? }`. Prefer the day's own time zone for historical records. |
| `days/day-<deviceId>-YYYY-MM-DD.json` | A complete v1 day or a v2 `chronicle-usage-index` containing a count and ordered part hashes. |
| `parts/<deviceId>/YYYY-MM-DD/<sha256>.json` | An immutable v2 part with up to 16 segments. Unchanged parts can be reused. |

Routine polling lists device manifests and compares ETags before fetching changes. Historical downloads are on demand. For a v2 day, the manifest advertises the date and the client checks the small day index for subsequent changes. The JavaScript uploader writes v2 indexes for the current day and whole v1 files for updates to past days.

Before uploading, read the remote day and merge segments by ID. Use a conditional `PUT` with the original `If-Match` ETag for existing files or `If-None-Match: *` for new ones. On HTTP 412, reread and merge again. If an existing file lacks a usable ETag, keep the local changes pending.

Publish the day file before updating its manifest. Persisted `pendingManifest` entries let the next cycle repair interrupted publication. Upload hashes are scoped to server, folder, and account. Changing destinations triggers fresh uploads. The client validates device IDs, dates, fields, hashes, and part counts before importing records. It derives paths locally and enforces a 24 MiB limit for day data and large responses. Invalid data leaves existing local files intact.

## Verification

- `node --test tools/usage-data.test.js` uses temporary directories and in-memory WebDAV storage. It accesses neither user data nor a live cloud account.
- `node tools/usage-performance.js` starts with 5,000 existing segments and simulates eight hours of observations at two-second intervals. This accelerated storage benchmark excludes native capture, UI, network, and scheduling costs. It cannot predict all-day CPU or battery use.
