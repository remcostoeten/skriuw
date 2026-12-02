use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::WorkspaceOperation;

pub const SYNC_CAPABILITY_VIEW_VERSION: u16 = 1;

/// The level of local calendars. C12 introduces the first operation at it.
pub const LOCAL_CALENDAR_CAPABILITY: u16 = 2;

const ACTIVE_PEER_WINDOW_MS: i64 = 30 * 24 * 60 * 60 * 1_000;

/// The capability a peer needs before new operations may be written: the
/// tolerant reader, which defers what it cannot apply and stays up to date.
pub const TOLERANT_READER_CAPABILITY: u16 = 1;

/// Operations that never ask the gate. C32 adds the settlement and the
/// connection delete.
pub const GATE_EXEMPT_OPERATIONS: [&str; 0] = [];

/// Whether this workspace may write operations at a capability level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum NewOperationGate {
    Open,
    LockedOlderDevices,
    LockedUnknown,
}

/// What the renderer needs to say about devices on older releases and
/// operations this build keeps for a later one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SyncCapabilityView {
    pub view_version: u16,
    pub own_capability: u16,
    pub lowest_peer_capability: Option<u16>,
    pub peer_capability_at: Option<i64>,
    pub pause_accepted_at: Option<i64>,
    pub deferred: u32,
    /// Set while this device holds a checkpoint from a later release in part.
    pub archive_incomplete: Option<u16>,
    /// The gate for local calendar operations.
    pub new_operations: NewOperationGate,
}

/// What the gate decision reads, all of it stored on the connection row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GateFacts {
    pub connected: bool,
    pub worker_contract: Option<u16>,
    pub lowest_peer: Option<u16>,
    pub recorded_at: Option<i64>,
    pub accepted_at: Option<i64>,
    pub latched: u16,
}

/// The capability a reader needs to apply an operation: local calendar
/// operations need 2, everything else 1.
#[must_use]
pub fn operation_capability(operation: &WorkspaceOperation) -> u16 {
    match operation {
        WorkspaceOperation::CreateCalendar(_)
        | WorkspaceOperation::UpdateCalendar(_)
        | WorkspaceOperation::DeleteCalendar(_)
        | WorkspaceOperation::CreateCalendarEvent(_)
        | WorkspaceOperation::ImportCalendarEvents(_)
        | WorkspaceOperation::UpdateCalendarEvent(_)
        | WorkspaceOperation::DeleteCalendarEvent(_)
        | WorkspaceOperation::SplitCalendarSeries(_) => LOCAL_CALENDAR_CAPABILITY,
        _ => 1,
    }
}

/// Decides whether operations at `required` may be written now: the Worker
/// must report a contract at that level, and every recent peer must at least
/// read tolerantly. An open latch keeps the gate open: the harm it prevents
/// has already happened.
#[must_use]
pub fn new_operation_gate(facts: &GateFacts, required: u16, now: i64) -> NewOperationGate {
    if !facts.connected || facts.latched >= required {
        return NewOperationGate::Open;
    }
    if facts
        .worker_contract
        .is_none_or(|contract| contract < required)
    {
        return NewOperationGate::LockedUnknown;
    }
    if facts.accepted_at.is_some() {
        return NewOperationGate::Open;
    }
    let recent = facts
        .recorded_at
        .is_some_and(|at| now.saturating_sub(at) <= ACTIVE_PEER_WINDOW_MS);
    match facts.lowest_peer {
        Some(lowest) if recent && lowest >= TOLERANT_READER_CAPABILITY => NewOperationGate::Open,
        Some(_) if recent => NewOperationGate::LockedOlderDevices,
        _ => NewOperationGate::LockedUnknown,
    }
}

#[cfg(test)]
mod tests {
    use super::{GateFacts, NewOperationGate, new_operation_gate};

    const DAY: i64 = 24 * 60 * 60 * 1_000;
    const NOW: i64 = 100 * DAY;

    fn facts() -> GateFacts {
        GateFacts {
            connected: true,
            worker_contract: Some(2),
            lowest_peer: Some(2),
            recorded_at: Some(NOW - DAY),
            accepted_at: None,
            latched: 1,
        }
    }

    #[test]
    fn gate_table() {
        use NewOperationGate::{LockedOlderDevices, LockedUnknown, Open};
        let rows: [(&str, GateFacts, NewOperationGate); 14] = [
            ("all peers current", facts(), Open),
            (
                "not connected",
                GateFacts {
                    connected: false,
                    worker_contract: None,
                    ..facts()
                },
                Open,
            ),
            (
                "no contract",
                GateFacts {
                    worker_contract: None,
                    ..facts()
                },
                LockedUnknown,
            ),
            (
                "contract too low",
                GateFacts {
                    worker_contract: Some(1),
                    ..facts()
                },
                LockedUnknown,
            ),
            (
                "contract above",
                GateFacts {
                    worker_contract: Some(3),
                    ..facts()
                },
                Open,
            ),
            (
                "tolerant peer",
                GateFacts {
                    lowest_peer: Some(1),
                    ..facts()
                },
                Open,
            ),
            (
                "peer at zero",
                GateFacts {
                    lowest_peer: Some(0),
                    ..facts()
                },
                LockedOlderDevices,
            ),
            (
                "never recorded",
                GateFacts {
                    lowest_peer: None,
                    recorded_at: None,
                    ..facts()
                },
                LockedUnknown,
            ),
            (
                "old record",
                GateFacts {
                    recorded_at: Some(NOW - 31 * DAY),
                    ..facts()
                },
                LockedUnknown,
            ),
            (
                "record of 30 days",
                GateFacts {
                    recorded_at: Some(NOW - 30 * DAY),
                    ..facts()
                },
                Open,
            ),
            (
                "pause accepted",
                GateFacts {
                    lowest_peer: Some(0),
                    accepted_at: Some(NOW),
                    ..facts()
                },
                Open,
            ),
            (
                "pause without contract",
                GateFacts {
                    worker_contract: None,
                    accepted_at: Some(NOW),
                    ..facts()
                },
                LockedUnknown,
            ),
            (
                "latched",
                GateFacts {
                    worker_contract: None,
                    lowest_peer: Some(0),
                    latched: 2,
                    ..facts()
                },
                Open,
            ),
            (
                "latched below",
                GateFacts {
                    lowest_peer: Some(0),
                    latched: 1,
                    ..facts()
                },
                LockedOlderDevices,
            ),
        ];
        for (name, facts, expected) in rows {
            assert_eq!(new_operation_gate(&facts, 2, NOW), expected, "{name}");
        }
    }

    #[test]
    fn the_gate_stays_open_after_the_first_new_operation() {
        let later = GateFacts {
            worker_contract: None,
            lowest_peer: Some(0),
            recorded_at: Some(NOW - 31 * DAY),
            latched: 2,
            ..facts()
        };
        assert_eq!(new_operation_gate(&later, 2, NOW), NewOperationGate::Open);
        assert_eq!(
            new_operation_gate(&later, 3, NOW),
            NewOperationGate::LockedUnknown
        );
    }

    #[test]
    fn an_old_worker_keeps_the_gate_locked() {
        for contract in [None, Some(1)] {
            let facts = GateFacts {
                worker_contract: contract,
                lowest_peer: Some(1),
                accepted_at: Some(NOW),
                ..facts()
            };
            assert_eq!(
                new_operation_gate(&facts, 2, NOW),
                NewOperationGate::LockedUnknown
            );
        }
    }
}
