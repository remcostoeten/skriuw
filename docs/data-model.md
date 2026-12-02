# Data model

## Canonical tables

### `workspace_nodes`

One tree for notes and folders. Stable string IDs cross desktop, browser, import, and eventual sync boundaries. Callers request first, last, before, or after placement. Storage allocates gapped sibling `rank` values and transactionally compacts only the active destination sibling set when no midpoint remains.

### `documents`

One row per note.

- `document_json`: canonical structured editor document.
- `markdown`: transactional portable projection.
- `revision`: optimistic concurrency token.
- `word_count`: cached metadata projection.

Structured JSON avoids parsing Markdown during navigation. Markdown supports export, search, and Git history.

### `note_properties`

Ordered typed metadata fields owned by notes. Identity, name, and position remain relational. The versioned kind-specific value and bounded select options are stored as validated JSON. Person values reference canonical workspace people by ID at the domain and operation boundaries. Soft trash preserves properties and permanent purge cascades them with the note.

### `note_property_templates` and `note_property_template_fields`

Ordered reusable workspace templates. Template fields use the same versioned value and option contract as note properties, but do not own note IDs. Templates are canonical workspace content and remain independent from renderer settings.

### `workspace_tasks`

Canonical task records: title, status, priority, due date, description, tag and assignee ID collections, and an optional source link to the checklist item a task was promoted from. The link is paired: `source_note_id` and `source_block_id` are set or cleared together, and a partial unique index keeps one task per source block.

The table deliberately carries no foreign key to `workspace_nodes`. A cascade would destroy the task with its note and an automatic `SET NULL` would break the paired link, so purge detaches the affected tasks explicitly and stamps `detached_at`. A task always outlives its source.

Nothing promotes a checklist item implicitly. An ordinary `check_item` without both `taskId` and `blockId` attributes is document-only content and produces no record.

A linked task's due date is owned by its checklist item's `dueDate` attribute, which Markdown spells as a trailing `📅 YYYY-MM-DD` token. Every document save reconciles `due_date` from it, including clearing it. See [ADR-0053](adr/0053-task-due-dates-live-in-the-checklist-line.md).

A repeating checklist item carries a `recurrence` attribute, written to Markdown as `🔁 every week` before the due date. It is document content only, and the task record does not store it. Completing a repeating linked task creates a new task for the next occurrence. See [ADR-0054](adr/0054-recurring-tasks-repeat-in-the-document.md).

## Derived tables

### `documents_fts`

FTS5 projection over title and Markdown. Updated in the same transaction as canonical writes. Rebuildable from canonical tables. From search index version 4, each row shares the rowid of its `documents` row, so a save replaces it by rowid instead of scanning the unindexed `note_id` column. An index built by an older version keeps the `note_id` path until the idle rebuild realigns it.

### `history_cache`

Note-specific version headers for instant right-sidebar rendering. Rebuildable atomically from the selected history backend. Historical Markdown remains in that backend and loads only when the user opens a version.

## Operational tables

### `schema_migrations`

Ordered migration version, immutable name, SHA-256 checksum, and application time. Startup rejects altered applied migrations and databases created by a newer application. Migration execution remains adapter-owned so a future SQLite-WASM implementation can apply the same SQL files inside its worker.

### `history_outbox`

Durable leased queue containing committed document revisions not yet materialized by the selected history backend. Successful processing records history metadata and removes the queue row. Failed or abandoned leases remain retryable. `last_error` stores only the bounded deterministic display of a categorized local history diagnostic, is cleared on the next claim, and is excluded from snapshots and portable archives.

Each row carries a `provenance`: `local` for a revision this device wrote, `remote` for a revision applied from the sync log, and `superseded` for a document body that lost the convergence decision and is preserved here at the note's current revision without changing the canonical document. Rows are unique on note, revision, and provenance. Only consecutive `local` rows coalesce. See [ADR-0037](adr/0037-automatic-sync-convergence.md).

### Sync tables

Optional connected-mode operational state, all excluded from portable archives and retained by native backup. See the [local sync outbox contract](specs/local-sync-outbox.md).

- `sync_connection`: the singleton connection owning the stable device identity, observed server sequence, next client sequence, `rehydrated_through`, and the two marks of a restored backup.
- `sync_outbox`: replicated local operations, entered in the same transaction as canonical content and history projections. Lease and retry state make upload crash-safe and preserves operation IDs across acknowledgement loss.
- `sync_blocked_operations`: oversized, protocol-unsupported, missing-asset, cloud-rejected, or restored-backup local operations, durable and visible without failing the local edit. Unresolved rows count as pending work.
- `sync_received_operations`: every pulled envelope with outcome `applied`, `local_echo`, `no_op`, or `superseded`. A superseded row keeps its `reason` and bounded `detail`, and the full operation JSON stays available for recovery.
- `sync_document_heads`: per note, the greatest server sequence of a document write this device has incorporated. It is the input to the document decision.
- `sync_outbox_targets`: the field groups each pending outbox row writes. Rows go with their outbox row.
- `sync_entity_heads`: per field group, the server sequence of an acknowledged local write the pull cursor has not passed yet. It is the input to the field decision. See [ADR-0067](adr/0067-field-writes-converge-by-server-order.md).
- `sync_tombstones`: terminal identity tombstones for purged nodes and deleted tags, people, properties, templates, tasks, prompts, annotations, calendars, and calendar events. The kind `calendar_connection` is accepted for connected calendars.
- `calendars`, `calendar_events`, `calendar_event_details`: local calendars and their events, one row per master, single event or override. `held` marks rows that exist on this device only. Events have no foreign key to their calendar, so a deleted calendar leaves its events unreachable rather than gone ([ADR-0071](adr/0071-local-calendars-converge-by-field-group.md)).
- `calendar_series_bounds`: the first and last day a recurring master can touch, with the tzdb version they were computed with. Derived and rebuildable.
- `calendar_references`: day and event mentions per note, rebuilt with the note's other references.
- `sync_dangling_references`: note mentions whose target has not yet arrived through the log, resolved when the target's create applies.
- Day and event mentions are `mention_ref` kinds and not references: they have no row in `document_references` or `sync_dangling_references`.

### `app_state`

Small JSON values: the last active note and one versioned `WorkspaceSettings` document under the `settings` key. Missing fields deserialize to defaults, unknown fields are preserved as extension data, and unsupported future versions are rejected explicitly. Secrets never belong here.

## Transaction rules

- Create note: node, document, FTS row, history outbox row.
- Save note: revision check, document update, node timestamp, FTS replacement, history outbox row.
- Set or remove property: validate the typed value and references, preserve contiguous order, write the field, and update the note timestamp.
- Reorder properties or templates: require the exact stored ID set and update every position in one transaction.
- Set template: replace its complete validated ordered field set atomically.
- Consecutive queued saves: at most 64 request groups share one outer transaction. Each group uses a savepoint so its conflict or failure does not roll back successful neighbors, and completions resolve only after the outer commit.
- Connected local operation: canonical mutation, projections, history enqueue,
  sync enqueue or blocked record, and client-sequence advance share one
  transaction/savepoint.
- Remote operation: decision, canonical mutation or superseded record,
  history row (`remote` or `superseded`), tombstone, head update, and cursor
  advance share one transaction. Pull pages apply in sub-batches of 32.
- Claim history: short lease update only. Materialization runs after the transaction releases.
- Complete history: cached header insert and matching leased outbox deletion.
- Failed history: release lease and persist bounded diagnostic text for retry.
- Create, move, and restore placement: allocate a midpoint rank when possible, otherwise compact the active destination sibling set and acknowledge every changed rank.
- Trash subtree: set the selected root's deletion marker. Descendants inherit unavailability without changing their timestamps.
- Restore subtree: clear the root deletion marker and assign an active parent and rank. Independently trashed descendants stay trashed.
- Purge subtree: enforce the retention cutoff, detach the tasks sourced from the subtree, delete FTS rows, then delete canonical nodes so document, history-cache, and history-outbox rows cascade in the same transaction.
- Promote checklist item: write the source document and insert the task in one operation, then re-prove the link against the stored document. Neither half can be written alone.
- Save document: after the document is saved, reconcile the tasks linked to that note. The document owns the checklist item, so its text and checkbox win, and a link the document no longer carries detaches its task instead of deleting it.
- Update, detach, or delete task: apply the record change and the optional source-document rewrite in the same transaction. The source link itself only moves through promotion or detachment.

Any partial failure rolls back the complete logical operation. In a grouped save transaction, the logical operation remains the original submitted request rather than the complete runtime batch.

## Portable archive

The versioned archive contains `workspace_nodes`, `documents`, settings, active-note state, typed note properties, property templates, and tasks. Import validates the complete domain graph before opening a transaction, replaces canonical state atomically, rebuilds FTS, and enqueues one history baseline per document. Archive versions 1 and 2 default missing property collections to empty, and version 3 is the first format that exports them. Versions 1 to 3 default tasks to empty. Version 4 is the first format that exports tasks, and its validation re-proves every task source link against the documents in the same archive.

The archive never transports migration rows, FTS internals, cache rows, or queue leases.

Deletion timestamps are direct trash markers. Active-tree projections derive effective unavailability from the complete ancestor chain. Search, active-note state, history reads, history claims, and commands use the same inherited rule. Reversible trash keeps rebuildable projections intact. Permanent purge removes them.

## Native backup

Raw desktop backup uses the SQLite Online Backup API and publishes a normalized single-file database only after SQLite, foreign-key, migration-checksum, and domain validation. Scheduled artifacts are indexed by immutable versioned manifest generations containing relative names, timestamps, sizes, file checksums, schema versions, migration-ledger fingerprints, verification state, and retryable pending deletions. Count- and age-based pruning requires an exact manifest record, regular file, byte size, and checksum match. Restore creates another validated database path and never overwrites the open workspace.
