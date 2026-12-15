# WebDAV request limits and resumable sync

## Request counts and transfer volume

[Nutstore's WebDAV policy](https://help.jianguoyun.com/?p=2064) allows 600 requests per 30 minutes on a free account. Monthly upload and download allowances measure bytes separately. [Chunking](chunk-sync.md) reduces repeated transfers, but a large number of small files, repeated date lookups and independent retries can still exhaust the request allowance.

## Coordinating requests

On Android, foreground WebDAV operations, native screen time sync and the widget share one queue that sends requests serially. For Nutstore, each device budgets 180 requests per rolling 30-minute window to leave room for other devices and apps. Normal requests are at least 600 ms apart.

HTTP 429 indicates rate limiting. HTTP 503 indicates a busy service. Respect `Retry-After` when present and otherwise increase the delay between retries. Android saves the cooldown in private app storage so it survives restarts and retries by individual modules. If the foreground recently checked for updates, the widget skips a redundant fetch unless it has pending work. A pending change to a to-do checkbox always gets a chance to upload.

On macOS and Windows, the main process and renderer coordinate requests for the same account through a local lock and an atomically written state file in `sync-request-v1`. This directory stores only an identity hash, request timestamps and cooldown information. It must contain no URLs, usernames or passwords and must stay out of release packages.

## Screen time

Today’s data continues to use small v2 chunks. When an older day needs a backfill or correction, the client writes a v1 whole-day snapshot to avoid sending many small files. Both v1 and v2 readers can load these snapshots.

Merge known remote records before writing conditionally, then read the result back and verify it. Leave unchanged, previously synced days in their existing format. Keep earlier chunks available for clients still reading older indexes.

Each native or shared screen time sync cycle handles at most 48 requests and three dates. Persist verified chunks and pending date catalog updates. Return a resumable status when a batch, time or service limit interrupts the cycle. Android schedules delayed work through WorkManager and catches up on overdue syncs when the app returns to the foreground.

By default, background work covers uploads from this device and device catalogs. Other devices' records load for the date the user selects, avoiding a full scan on startup. Read locally available dates directly. Coalesce other date queries and limit them to one check every two minutes. Resume partial reads at the scheduled retry time. Reuse known directories and locally reconstructible chunks from this device to avoid redundant `MKCOL` and `GET` calls.

## Status and recovery

When a transfer pauses, the UI indicates that it will resume automatically. It preserves the last successful sync time, HTTP status and specific reason. A generic RPC error must not obscure that information or make an incomplete transfer appear complete.

Manual sync runs modules sequentially. Each module checks its current settings, even if a previous status marked it as disabled. Once sync finishes, wait for outstanding status reads before requesting fresh results so an older snapshot cannot overwrite a newer one.

Temporary network failures can trigger automatic retries. Authentication and data format errors do not schedule retries every minute. Local edits save immediately during network backoff.

## Implementation and tests

In the desktop environment, where browser scripts and CommonJS coexist, use already loaded global dependencies first. This prevents shared modules from resolving against the directory containing `index.html`. In a standalone Node.js process, use imports relative to the module directory. The persistent cache follows the same rule.

Tests use synthetic data and loopback services. Coverage includes HTTP 429 and 503, `Retry-After`, multiple clients on one account, cooldowns across restarts, partial progress recovery, compatibility with older formats, the native bridge and a real WebView. No test data is written to a production Nutstore account.
