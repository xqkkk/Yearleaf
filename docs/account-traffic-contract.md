# Account traffic records

Yearleaf keeps the `account` record on the device. It never adds the record to a sync document or sends it to the server. Each group of values carries its own source and timestamp so that a newer plan change cannot overwrite an earlier measurement of the remaining allowance.

## Fields

| Group | Fields |
| --- | --- |
| Remaining allowance | `remainingBytes`, `requiredBytes`, `capturedAt`, `observedAt`, `source`, `serverTimeKnown`, `limitBytes` |
| Plan | `plan`, `planTentative`, `planSource`, `planObservedAt` |
| Next reset | `nextResetDate`, `resetSource`, `resetObservedAt` |
| Usage and limits | Each of `uploadUsed`, `downloadUsed`, `uploadLimit` and `downloadLimit` takes the suffixes `Bytes`, `Source` and `ObservedAt`, as in `uploadUsedBytes` |
| Reset dates associated with measurements | `uploadUsedResetDate`, `downloadUsedResetDate`, `remainingResetDate` |

Byte counts are nonnegative safe integers. Dates must be valid calendar dates in `YYYY-MM-DD` format. Timestamps use milliseconds. Each may be `null`. The original `source` field accepts `server-403`, `manual` or `null`. The additional source fields accept `manual-account`, `user-tentative` or `null`.

## Applying a calibration

Both `calibrateTraffic({endpoint, username, account: patch})` and the JavaScript `calibrate` function accept partial updates. Omit a field to preserve it. Send an explicit `null` to clear it and record the source and time of that change. The UI submits only the fields the user changed.

1. Apply `nextResetDate` first. Associate any usage or remaining allowance changed in this update with the reset date known at that point.
2. Update the plan source and timestamp only when `plan` or `planTentative` changes. An unconfirmed plan defaults to tentative and uses `user-tentative`.
3. Create a new manual snapshot of the remaining allowance only when the patch explicitly sets `remainingBytes`. Changes to the plan, reset date, usage or limits leave the previous remaining amount, source, `capturedAt`, `observedAt` and associated reset date intact. A new HTTP 403 report of the remaining allowance also uses the currently known reset date.

## Merging and displaying measurements

When merging native and foreground records, choose the newer observation separately for the remaining allowance, plan, reset date and each of the four usage and limit values. Compare each group's own observation timestamp. Keep valid account records even if one side has no usable local transfer totals.

Once a recorded reset date arrives, or when a usage or remaining value refers to an older reset date, keep the snapshot and flag it as potentially stale. Current usage may be unknown. A date alone cannot establish the time of a reset. Never zero a measurement, advance its date by a month or infer a reset from a 30-day period or the image budget's anchor.

Nutstore lists 1 GB of uploads and 3 GB of downloads per month for its free plan. These reference figures do not establish exact byte limits for a measured account. Never derive exact usage from the remaining allowance. Leave current usage, exact limits and the next reset date unknown unless supplied. See [Nutstore's traffic and reset policy](https://help.jianguoyun.com/?p=29) and [where to find account details](https://help.jianguoyun.com/?p=32).

## Rounded values from a screenshot

The optional `displaySnapshot` object holds exactly 11 keys. Reject personal information and additional keys.

| Key | Accepted value |
| --- | --- |
| `source` | `account-screenshot` |
| `observedAt` | Nonnegative safe integer in milliseconds |
| `observedDate` | Valid calendar date |
| `uploadUsed`, `uploadLimit`, `uploadRemaining`, `downloadUsed`, `downloadLimit`, `downloadRemaining` | Six capacity strings, preserved as displayed |
| `resetInDays` | Integer from 0 through 366 |
| `estimatedResetDate` | Valid date equal to `observedDate` plus `resetInDays` calendar days |

Each capacity string may contain at most 40 characters. It must have 1–12 digits, an optional decimal point followed by 1–12 digits, optional spacing and a unit of B, KB, MB, GB or TB. The UI labels these values as rounded and the reset date as an estimate whose exact timing needs confirmation. It displays the original strings when exact usage is missing and includes the remaining download allowance.

Replace this group only when the patch includes `displaySnapshot`. An explicit `null` clears it. The independent merge timestamp `displaySnapshotObservedAt` equals the object's `observedAt` while present and the calibration time when cleared. Merge the group separately. It must never change a server value such as `remainingBytes: 3277`, its source or timestamps, any exact byte count, or the confirmed `nextResetDate`.
