# Record-level incremental sync over WebDAV v2

Yearleaf applies the existing v2 merge rules to sparse documents. A change usually contains the **complete changed record**. Clients do not compute character diffs or send fragments of diary entries or calendar cells. An absent key leaves the record untouched. A deletion requires a tombstone with its own clock.

## Records and files

- Send the complete changed entity for a calendar cell, dated or undated to-do, diary entry, category, tag, tag merge or v2 `usage` device record. Include the table's actual `name`, `order`, `updatedAt` and `archive` context. A child record's clock cannot stand in for the table clock.
- For `calendarMetadata`, send only changed `values` and their matching `clocks`. A parent-level `null` still clears the parent. Include only new source identities or updated source versions in `sources`. Omit historical snapshots already sent. Send `usageAnchor` as a complete singleton.
- The payload is a regular v2 document containing at least `tables: {}`. New files wrap it in `{version: 2, deviceId, doc}`. The hash is the SHA-256 of a stable serialization of `doc`, with no current timestamp added.

Name changes `device-<id>-change-<hash>.json` and compaction snapshots `device-<id>-checkpoint-<hash>.json`. Create both with `If-None-Match: *`. Retrying identical content reuses the same filename without overwriting it. Keep older full snapshots named `device-<id>.json` and include them in merges.

## Upload and acknowledgement

1. Get a complete remote listing. Read and verify every required document to establish the **verified remote baseline**. Stop if a listing hits the server's per-request limit, a document is corrupt or a hash fails to match. A partial baseline is unsafe for uploads.
2. Merge the baseline with the canonical local document. Generate a patch that satisfies `merge(base, patch) == merge(base, latest)`. Unchanged data requires no `PUT`. Revalidate the baseline after a restart to avoid duplicate uploads.
3. After `PUT`, fetch the file with `GET`. Confirm the upload only when the hash in the filename matches the document read back. Both a successful write and HTTP 412 for an existing file require this check. If saving, transfer or verification fails, retain local changes for retry.

The first backup to an empty directory includes every record, source archive and tombstone, even when its name contains `change-<hash>`. Compaction also uploads full snapshots. Either operation can transfer substantial amounts of data.

## Safe compaction

By default, a device attempts compaction after accumulating 128 change files. A directory nearing its limit or a retry after failure can also trigger compaction.

Build a fixed list of eligible protocol files owned by this device. A filename prefix alone cannot establish ownership. Verify the `version` and `deviceId` inside each envelope. Exclude newly discovered files, files from other devices and legacy full snapshots.

Create a complete checkpoint of the verified remote state, including tombstones. Upload it, read it back, verify its hash and prove that it covers every file on the list. Only then issue individual `DELETE` requests with `If-Match` and each file's original strong ETag. Keep the originals and defer compaction if a file changed, a strong ETag is missing, the model cannot preserve a raw protocol field or the coverage check fails.

## Initial sync, mixed versions and rollback

On a cold start, reconstruct state from the entire remote collection. Neither the newest patch nor an older full snapshot is sufficient on its own. Older v2 clients can merge sparse documents using the same rules because missing keys leave other records intact. Newer clients still read full snapshots from older clients.

Before rolling back, confirm that the target client can list and merge all these files. If it needs a full snapshot, merge the existing full files with **every** change log, preserve tombstones and verify the snapshot first. Keep any patches that hold the only copy of a change. Do not empty the directory when switching clients. Older snapshots generally lack later changes, and a filename alone cannot prove a backup is complete.

## Scope and tests

This protocol covers the main v2 document, including `usage` summaries. Detailed screen time in `usage-v1/` and notes in `memos-v1/` have [separate sync protocols](chunk-sync.md).

The implementation lives in `shared/sync-delta.js`, `shared/sync-engine.js`, `shared/sync-worker.js` and `shared/webdav-client.js`. Tests in `tools/sync-delta.test.js` exercise the merge logic. Browser tests also exercise a real Web Worker. Both use isolated synthetic data and in-memory WebDAV without production credentials or cloud access.
