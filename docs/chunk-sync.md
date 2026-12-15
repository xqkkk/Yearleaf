# Chunked sync for screen time and notes

The `v1` suffix identifies the storage directory. Files inside it declare their own format version.

## Screen time

Clients still read version 1 whole-day records in `usage-v1`. The version 2 device catalog lists available dates. A client publishes a date when it first appears or when it migrates an older day. Subsequent edits to that day do not require uploading the catalog again.

The small daily index at `days/day-<device>-<date>.json` points to `parts/<device>/<date>/<sha256>.json`. A chunk contains up to 16 intervals. Unchanged chunks are reusable, so extending a running interval affects only its own chunk. The format preserves time precision, window titles, states, time zones and observations from conflicting records.

1. Upload new chunks using `If-None-Match`. Fetch them with `GET` and verify their SHA-256 hashes.
2. Update the daily index conditionally using the original ETag, then read it back and verify it. If cloned devices write concurrently, reread and merge their changes.
3. Save upload progress every 16 chunks in long batches. Resume after a network interruption. Persist pending catalog updates separately if publishing a date fails.

Use the catalog only to discover dates. Check today's contents with a conditional `GET` on the daily index. The catalog's initial hash and count can be stale.

## Notes

The version 2 index at `memos-v1/device-<device>.json` points to a history index for each note. Each history index references immutable revision chunks. Identical content can be shared across devices at `parts/<first-two-hex-digits-of-sha256>/<sha256>.json`.

The existing vector clocks govern text, categories, tags, deletion, restoration and concurrent revisions. Deleting a note creates a revision marker that syncs independently of file removal. Only new revisions and the corresponding small indexes need uploading. Clients can still read version 1 copies.

Verify every chunk before publishing the device index. Use conditional writes for all mutable indexes. A lost response is safe to retry. If a chunk is missing or fails verification, keep the local note and leave receipt unacknowledged.

## Cache and compatibility

Calendar, diary and to-do records retain their [incremental sync protocol](incremental-sync.md). The IndexedDB cache isolates entries by account, server, directory and device. Each sync fetches the current directory listing first. Reuse a cached body only when the ETag matches and its local SHA-256 hash verifies. Refetch or rebuild replaced, deleted or corrupt entries. Unpublished local edits cannot serve as the remote baseline.

The IndexedDB cache holds at most 96 MiB or 512 entries, whichever comes first. Screen time and notes each have a separate chunk cache of about 64 MiB or 1,024 entries. Eviction affects only dedicated cache files. Clients leave unreferenced remote chunks in place so devices still reading older indexes can finish. Readers do not repeatedly download those chunks.

All participating devices need chunk support. Clients without chunk support can keep local records but cannot exchange chunked data. Initial migration and recovery on a new device still require one full transfer. Media, historical uploads and other apps also consume the account's traffic allowance.

Tests use synthetic data with in-memory or loopback servers and no production account. For the current handling of older dates, see [request limits and resumable sync](sync-request-reliability.md).
