# How Yearleaf counts upload traffic

The figures in Settings answer three different questions.

- **Account allowance.** Until the plan is confirmed, show the provider's published figures as a reference. Nutstore lists 1 GB of uploads per month for its free plan and unlimited traffic under normal use for its Professional and Premium plans. An exact remaining amount comes from an explicit quota error returned by the server or a manual calibration based on account information. Show the source and observation time with the amount. A past observation cannot establish the current balance.
- **Confirmed uploads from this device.** Starting when local tracking is enabled, count the body bytes of each `PUT` that receives a complete HTTP 2xx response. This covers calendar entries, diary entries, to-dos, notes, screen time, attachments and supported background uploads. Each successful repeat counts again. Exclude other HTTP methods, failures, HTTP 412, images skipped because they already exist and requests whose responses were lost. The total is a confirmed lower bound for this device and excludes earlier account activity.
- **Image budget.** Yearleaf reserves an application-level budget of 800 MB for images. The Nutstore configuration uses the cycle in `shared/sync-plan.js`, which starts at midnight on the third day of each month in UTC+08:00. This setting does not determine the provider's actual billing cycle or the account's upload limit.

WebDAV storage quota describes available storage space. Yearleaf never uses it to infer the remaining monthly upload allowance. See [Nutstore plans](https://www.jianguoyun.com/s/pricing), [account traffic and storage](https://help.jianguoyun.com/?p=32) and the [account record format](account-traffic-contract.md).

## Local records

`shared/sync-traffic.js` implements aggregation, byte measurement, account scoping and serialized storage. The scope is the SHA-256 hash of the normalized WebDAV root, a newline and the trimmed, case-sensitive username.

The normalized root includes the scheme, host, nondefault port and base path. Strip the query string, fragment, user information and trailing slashes. Exclude the password and per-feature subdirectories. Calendar, notes, screen time and media share one total for the same account. Changing the account or server selects a separate record.

Each scope has one file at `sync-traffic-v1/<hash>.json`. It holds the format version, scope hash, start and update times, cumulative `totals`, up to 400 UTC daily buckets, category counts, account calibration snapshots and warnings about possible undercounting. Dropping old daily buckets leaves lifetime totals intact.

These files contain no usernames, passwords, addresses, filenames or document bodies. They stay on the device, outside `syncDoc` and cloud sync.

## Platform integration

On macOS and Windows, `shared/desktop-sync-traffic.js` runs in the main process and handles all foreground and background writes. It writes to a temporary file, calls `fsync` and renames the file. The renderer uses the `traffic-read`, `traffic-record`, `traffic-quota` and `traffic-calibrate` channels.

Android records traffic in native code. JavaScript passes `trafficEndpoint`, `trafficUsername` and `trafficSource` to the network bridge. A response with `trafficRecorded: true` tells JavaScript to skip duplicate accounting. Settings uses `CalendarWidget.readTrafficReport` and `calibrateTraffic`. In a browser without a native bridge, the fallback counts only foreground transfers and the UI explains this limitation.

If a file is truncated or invalid, preserve it and leave historical figures unknown. An accounting failure does not undo a successful sync. Persist the undercount warning on the next successful write. Switching accounts discards the previous account's unsaved calibration draft. Late reads cannot overwrite the new scope.

## Tests

`tools/sync-traffic.test.js` covers scope isolation, concurrent operations, restarts, the 400-day boundary, recovery from failures and corrupt files, the known Nutstore HTTP 403 response format, independent counters, complete responses in Node.js, Fetch and Capacitor, and the native flag that prevents double counting.

`tools/sync-traffic-ui.test.cjs` runs the shared UI against a simulated native bridge with all network requests intercepted. It exercises account switching, late reads, failed calibrations, narrow screens and large text. Separate native tests verify Android background transfers.
