-- Deferred operations: a received operation this build cannot read is kept
-- with the outcome 'deferred' and replayed after an update, and the cursor
-- moves past it. The connection row gains what peers can read, the Worker's
-- contract and the capability latch. See docs/adr/0070-tolerant-sync-reader.md.

CREATE TABLE sync_received_operations_next (
    operation_id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    client_sequence INTEGER NOT NULL CHECK (
        client_sequence > 0 AND client_sequence <= 9007199254740991
    ),
    base_server_sequence INTEGER NOT NULL CHECK (
        base_server_sequence >= 0 AND
        base_server_sequence <= 9007199254740991
    ),
    server_sequence INTEGER NOT NULL UNIQUE CHECK (
        server_sequence > 0 AND server_sequence <= 9007199254740991
    ),
    operation_json TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (
        outcome IN ('applied', 'local_echo', 'no_op', 'superseded', 'deferred')
    ),
    reason TEXT,
    detail TEXT,
    received_at INTEGER NOT NULL CHECK (received_at >= 0),
    CHECK ((outcome IN ('superseded', 'deferred')) = (reason IS NOT NULL))
) STRICT;

INSERT INTO sync_received_operations_next (
    operation_id, device_id, client_sequence, base_server_sequence,
    server_sequence, operation_json, outcome, reason, detail, received_at
)
SELECT operation_id, device_id, client_sequence, base_server_sequence,
       server_sequence, operation_json, outcome, reason, detail, received_at
FROM sync_received_operations;

DROP TABLE sync_received_operations;

ALTER TABLE sync_received_operations_next RENAME TO sync_received_operations;

CREATE INDEX sync_received_operations_device_sequence
    ON sync_received_operations(device_id, client_sequence);

CREATE INDEX sync_received_operations_deferred
    ON sync_received_operations(server_sequence) WHERE outcome = 'deferred';

ALTER TABLE sync_connection ADD COLUMN lowest_peer_capability INTEGER;
ALTER TABLE sync_connection ADD COLUMN peer_capability_at INTEGER;
ALTER TABLE sync_connection ADD COLUMN peer_pause_accepted_at INTEGER;
ALTER TABLE sync_connection ADD COLUMN worker_contract INTEGER;
ALTER TABLE sync_connection ADD COLUMN latched_capability INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sync_connection ADD COLUMN archive_incomplete INTEGER;
