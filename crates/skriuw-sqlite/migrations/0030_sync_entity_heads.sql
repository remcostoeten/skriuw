CREATE TABLE sync_entity_heads (
    entity_kind TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    scope_id TEXT NOT NULL DEFAULT '',
    field_group TEXT NOT NULL,
    server_sequence INTEGER NOT NULL CHECK (
        server_sequence > 0 AND server_sequence <= 9007199254740991
    ),
    PRIMARY KEY (entity_kind, entity_id, scope_id, field_group)
) STRICT;

CREATE INDEX sync_entity_heads_sequence ON sync_entity_heads(server_sequence);

CREATE TABLE sync_outbox_targets (
    operation_id TEXT NOT NULL REFERENCES sync_outbox(operation_id) ON DELETE CASCADE,
    entity_kind TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    scope_id TEXT NOT NULL DEFAULT '',
    field_group TEXT NOT NULL,
    PRIMARY KEY (entity_kind, entity_id, scope_id, field_group, operation_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX sync_outbox_targets_operation ON sync_outbox_targets(operation_id);

ALTER TABLE sync_connection ADD COLUMN restored INTEGER NOT NULL DEFAULT 0
    CHECK (restored IN (0, 1));
ALTER TABLE sync_connection ADD COLUMN restored_log_lost INTEGER NOT NULL DEFAULT 0
    CHECK (restored_log_lost IN (0, 1));

CREATE TABLE sync_blocked_operations_next (
    id TEXT PRIMARY KEY,
    operation_type TEXT NOT NULL,
    operation_json TEXT NOT NULL,
    reason_code TEXT NOT NULL CHECK (
        reason_code IN (
            'operation_too_large',
            'unsupported_operation',
            'asset_content_missing',
            'cloud_rejected',
            'restored_backup'
        )
    ),
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    resolved_at INTEGER CHECK (resolved_at IS NULL OR resolved_at >= created_at),
    resolution TEXT CHECK (
        (resolution IS NULL OR resolution IN ('retried', 'discarded')) AND
        ((resolution IS NULL) = (resolved_at IS NULL))
    )
) STRICT;

INSERT INTO sync_blocked_operations_next (
    id, operation_type, operation_json, reason_code, created_at, resolved_at, resolution
)
SELECT id, operation_type, operation_json, reason_code, created_at, resolved_at, resolution
FROM sync_blocked_operations;

DROP TABLE sync_blocked_operations;

ALTER TABLE sync_blocked_operations_next RENAME TO sync_blocked_operations;

CREATE INDEX sync_blocked_operations_unresolved
    ON sync_blocked_operations(created_at, id)
    WHERE resolved_at IS NULL;

CREATE INDEX sync_blocked_operations_discarded
    ON sync_blocked_operations(resolved_at DESC)
    WHERE resolution = 'discarded';
