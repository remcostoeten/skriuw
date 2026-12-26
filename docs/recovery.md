# Native recovery runbook

Scheduled native backups are verified single-file SQLite artifacts. They are separate from portable workspace archives and asynchronous Git history.

A portable workspace archive is limited to 2 GiB, both when it is written and when it is imported. A larger workspace is preserved with a database backup.

## Create or check a scheduled backup

```bash
cargo build -p skriuw-cli --locked
target/debug/skriuw-cli backup-rotate .data/skriuw.db .data/recovery
target/debug/skriuw-cli backup-manifest .data/recovery
```

The default policy creates at most one artifact every six hours, retains at most 28 artifacts, and expires artifacts older than 30 days. Calling rotation before it is due reports the next due Unix timestamp in milliseconds without changing the directory.

Each manifest artifact records a relative filename, creation timestamp, byte size, file SHA-256, source schema version, migration-ledger fingerprint, and successful verification state. `pendingDeletions` records manifest-owned artifacts whose checksum-guarded cleanup is retryable. Absolute paths never enter the manifest.

## Restore into a new database

Choose a retained artifact from the newest manifest generation, then restore it into a path that does not exist:

```bash
target/debug/skriuw-cli restore \
  .data/recovery/skriuw-backup-<created-at>.sqlite \
  .data/restored-skriuw.db
target/debug/skriuw-cli integrity .data/restored-skriuw.db
```

Restore verifies the source and writes another normalized create-new database. It never overwrites the open workspace.

## Replace the canonical database

The candidate and rollback must be unused sibling paths in the same directory as the canonical database. The command verifies the candidate before shutdown, drains the live runtime, preserves the original at the rollback path, and bootstraps the replacement before success:

```bash
target/debug/skriuw-cli swap-database \
  .data/skriuw.db \
  .data/restored-skriuw.db \
  .data/skriuw.pre-swap.rollback.db
```

On success, retain the rollback until the replacement has been exercised and accepted. The command never deletes it. If replacement validation fails after the moves, the lifecycle restores and reopens the original database and reports a recovery failure. If rollback itself fails, inspect every reported path before taking manual action. Do not rerun with an existing rollback target.

## Safety boundaries

- Do not edit manifest files or backup artifacts in place.
- Rotation prunes only artifacts listed by the authoritative manifest and only while their type, size, and SHA-256 still match.
- Manual `backup` artifacts and pre-import safety backups are not part of rotation.
- An unrecognized or malformed newest manifest stops rotation instead of guessing.
- A changed pending artifact is retained and reported as an error.
- Live swap rejects distinct-directory paths, existing rollback targets, non-regular files, active SQLite sidecars after shutdown, and invalid candidates.

## Image blobs

Note images live as content-addressed files in a `blobs/` directory next to the database. Each scheduled SQLite artifact has a same-named `.blobs` sidecar in `recovery/` containing exactly the image files referenced by that database snapshot. Restore copies and validates that sidecar before the database goes live. It never removes newer local blobs, because content hashes make them safe to retain. A legacy backup that references images but has no sidecar fails safely instead of restoring a workspace with broken media.

To move a workspace, use Settings → Data → Move workspace instead of copying by hand. It quiesces the runtime, copies the database through the consistent backup path together with the `blobs/`, `history/`, and `recovery/` directories, records the new location, and restarts the app. The previous folder is left untouched as a fallback. To reactivate it, clear the `storage-location` pointer file in the app data directory. The `SKRIUW_DB` environment variable overrides the pointer and disables relocation.

## Encrypted sync keys

A workspace that uses end-to-end encrypted sync keeps its content key in the database, but only for the device that entered the recovery code. Scheduled, manual, and pre-import backups are written without it, and restoring any backup removes it, so a backup file never carries the key to the encrypted cloud copy. After a restore, sync stops with "This workspace is encrypted and this device has no key". Enter the recovery code in Settings → Account & sync to resume. Local notes restored from the backup are unaffected.

Moving a workspace with Settings → Data → Move workspace keeps the key, because the workspace stays on the same device. See [ADR-0043](adr/0043-end-to-end-encrypted-sync.md).
