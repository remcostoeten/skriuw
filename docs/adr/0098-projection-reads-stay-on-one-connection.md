# ADR-0098: Projection reads stay on the storage queue's one connection

- Status: accepted
- Date: 2026-12-26

## Context

Issue #639 asks whether projection reads, such as search, should get a
read-only WAL connection or a small pool.

The foreground workspace has one connection. `skriuw-runtime` runs one worker
thread over one FIFO queue, and `SqliteWorkspace` holds one
`Mutex<Connection>`. Saves, search, delta reads and calendar reads run one at a
time.

The process already has more than one connection. On desktop the history drain,
sync, AI run history and backup rotation each open the database themselves.
They rely on WAL mode and the five second busy timeout set in
`crates/skriuw-sqlite/src/connection.rs`.

The reads on the queue are the startup snapshot, search, the delta read after
remote changes, calendar reads and search index maintenance. None of them is on
note navigation, which the
[performance contract](../performance-contract.md) keeps free of database
reads.

The committed measurements that bear on this:

| Work | Time | Conditions |
| --- | ---: | --- |
| Bootstrap, 5,000 notes | 13.4 ms median | Native release build ([2026-07-21](../benchmarks/2026-07-21-backend-workloads.md)) |
| Full-text search, limit 20 | 5.0 ms at 1,000 notes, 6.7 ms at 5,000 | Browser runtime, unoptimized WASM, one sample ([2026-08-05](../benchmarks/2026-08-05-browser-runtime-scale.md)) |
| 1,000 saves of one note | 80 ms batched, 107 ms one by one | Native release build ([2026-07-20](../benchmarks/2026-07-20-save-batching.md)) |
| Import of 5,000 notes | 201.5 ms median | Native release build, explicit maintenance ([2026-08-02](../benchmarks/2026-08-02-archive-import-index.md)) |

No benchmark measures how long a request waits in the queue, how long a native
search takes, or how long one connection waits for another's write lock. So no
contention on a real path has been shown.

## Decision

Add no read connection and no pool. The foreground keeps one queue and one
connection. Background jobs keep the connections they have.

A second reader has costs that are certain, against a gain that is not shown:

- The FIFO queue gives read-after-write for free. A reader on another thread
  does not, so a search sent right after a save could miss it.
- Each connection may hold 16 MB of page cache and map 256 MB of the file.
- Every connection must be closed before a live database swap
  ([ADR-0017](0017-verified-live-database-swap.md)).
- The browser runtime has one database owner and no concurrent WAL reader
  ([ADR-0027](0027-browser-sqlite-opfs-sah-pool.md)), so it would gain nothing.

## What would change this decision

Measure when slow search or a slow save acknowledgement is reported, or before
a feature puts a frequent or heavy read on the queue. Use a native release
build on the reference machine with the `mixed-5000` fixture. Record queue wait
and run time for each request kind (P50, P95, max), and every wait for the
write lock between connections, in these cases:

- palette search while typing with autosave
- unlinked mention search during fast note switching
- searches from the local agent server while typing
- search and calendar reads while sync applies a large pull
- search while the index rebuilds

Reopen this record if a search or calendar read waits more than 16 ms at P95
behind other work, or a save acknowledgement waits more than 16 ms at P95
behind a read. Then take the smallest fix that a new run shows to work:

1. make the slow job shorter, or split it so other requests run in between
2. move that one job to its own connection, as sync and history already do
3. add one read-only connection for search

A pool needs a further run showing that one reader is not enough.

## Consequences

- No code changes.
- A long read still delays the writes queued behind it. The renderer has
  already painted them, so typing is not affected and only the acknowledgement
  is late.
