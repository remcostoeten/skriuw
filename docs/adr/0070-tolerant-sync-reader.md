# ADR-0070: Sync keeps what it cannot read and writes new kinds only behind a gate

- Status: accepted
- Date: 2026-12-02
- Extends: [ADR-0037](0037-automatic-sync-convergence.md),
  [ADR-0067](0067-field-writes-converge-by-server-order.md)

## Context

A pulled page that held one operation of a type this build did not know failed
to decode, and the cycle retried that page forever. A later release could
therefore stop sync on every older device with its first new operation. The
calendar adds new operation types and a new archive version, so this has to
change before any of them is written.

## Decision

- **Unreadable operations are deferred.** An inline, chunked or sealed
  operation whose type this build does not know, or whose body does not decode
  with this build's types, is stored with the outcome `deferred` and its raw
  JSON, and the cursor moves past it. A known operation whose target is missing
  while a deferred row exists is deferred too (`behind_deferred`), because the
  target may come out of the replay. Anything that fails validation, or a
  deferred operation that carries asset manifests, is refused as before.
- **Replay runs once per process**, before the first push, in server order,
  under exactly the rules a live pull applies. A replayed write loses to a
  write of the same field group that was received later.
- **A checkpoint of a later archive version (7 or 8) is read in part.** The
  device keeps its notes, marks itself `archive_incomplete`, publishes no
  checkpoint, and rebuilds from the log after its update. Portable import and
  backups keep refusing those versions.
- **A device with deferred rows publishes no checkpoint.** The interval between
  checkpoints grows with the checkpoint's size: 16 KiB of checkpoint per
  operation, at least 64 and at most 4,096 operations, and a quiet workspace
  publishes once a day after 64 operations.
- **Every acknowledge reports what the client can read** in the query
  `clientCapability`, which released Workers ignore. The Worker answers the
  lowest capability among devices active in the last 30 days, its own contract
  number, and the device's last client sequence.
- **New operation kinds wait behind a gate.** They may be written once the
  Worker reports the contract they need and every active device can read them,
  or the user accepts that older devices pause. The gate latches open after the
  first such operation, so a rolled back Worker or a returning old phone cannot
  lock a workspace that already holds them.
- **The release check reads the checkout.** `verify-cloud-capabilities.mjs`
  takes the operation types, archive versions, schema and contract from the
  repository, and the deploy workflow runs it even when it cannot deploy.

## Consequences

- One unknown operation no longer stops sync. It shows in Settings as a change
  that needs a newer version of Skriuw.
- The Durable Object schema is 5. A Worker older than this cannot open a
  migrated object, so the Worker must not be rolled back below it.
- Migration 0031 cannot be undone on a database that ran it.
- The sync protocol version stays 2: raising it would break released clients.
