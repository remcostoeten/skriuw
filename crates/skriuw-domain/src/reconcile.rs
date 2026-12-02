use serde::{Deserialize, Serialize};

use crate::WorkspaceOperation;

/// Stable semantic-conflict reason codes from the sync convergence v1
/// specification. The first four are the broad compatibility categories
/// already persisted by the inbound adapter; the remainder are the precise
/// subreasons stored alongside them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncConflictReason {
    RevisionConflict,
    MissingDependency,
    IdentityConflict,
    DomainConflict,
    ConcurrentDocumentVersion,
    TombstoneBlocked,
    ConcurrentFieldEdit,
    CollectionConflict,
    TreeConflict,
    ContentUnavailable,
}

impl SyncConflictReason {
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::RevisionConflict => "revision_conflict",
            Self::MissingDependency => "missing_dependency",
            Self::IdentityConflict => "identity_conflict",
            Self::DomainConflict => "domain_conflict",
            Self::ConcurrentDocumentVersion => "concurrent_document_version",
            Self::TombstoneBlocked => "tombstone_blocked",
            Self::ConcurrentFieldEdit => "concurrent_field_edit",
            Self::CollectionConflict => "collection_conflict",
            Self::TreeConflict => "tree_conflict",
            Self::ContentUnavailable => "content_unavailable",
        }
    }

    /// The broad category of a reason, kept for diagnostics that group the
    /// precise codes into four families.
    #[must_use]
    pub const fn broad_code(self) -> &'static str {
        match self {
            Self::RevisionConflict | Self::ConcurrentDocumentVersion => "revision_conflict",
            Self::MissingDependency | Self::TombstoneBlocked | Self::ContentUnavailable => {
                "missing_dependency"
            }
            Self::IdentityConflict => "identity_conflict",
            Self::DomainConflict
            | Self::ConcurrentFieldEdit
            | Self::CollectionConflict
            | Self::TreeConflict => "domain_conflict",
        }
    }

    /// The precise subreason code, or `None` when the broad category already
    /// is the most precise classification.
    #[must_use]
    pub const fn subreason_code(self) -> Option<&'static str> {
        match self {
            Self::RevisionConflict
            | Self::MissingDependency
            | Self::IdentityConflict
            | Self::DomainConflict => None,
            Self::ConcurrentDocumentVersion
            | Self::TombstoneBlocked
            | Self::ConcurrentFieldEdit
            | Self::CollectionConflict
            | Self::TreeConflict
            | Self::ContentUnavailable => Some(self.code()),
        }
    }
}

/// Deterministic decision for one replicated remote operation, taken before
/// the operation reaches domain/storage validation. `Apply` still runs the
/// complete normal validation; reconciliation never legalizes an operation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RemoteOperationDecision {
    /// Submit the operation unchanged through domain/storage validation.
    Apply,
    /// The complete intended state is already present; record the operation
    /// without reapplying it.
    AlreadyApplied,
    /// The operation lost to state this device already holds. The cursor
    /// advances and the outcome is recorded with its reason; a losing document
    /// body is preserved in history.
    Superseded { reason: SyncConflictReason },
    /// The operation class can never appear in the replicated v1 log. The
    /// whole inbound transaction is rejected; this is not a semantic
    /// conflict and must not consume the cursor.
    ProtocolInvalid { operation_type: &'static str },
}

/// Facts about the reconciliation target gathered by the storage adapter
/// inside the inbound transaction. The domain rules consume these facts;
/// adapters never decide policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RemoteTargetState {
    /// A terminal tombstone protects the operation's primary identity.
    pub target_tombstoned: bool,
    /// A terminal tombstone protects a required dependency (parent, anchor,
    /// owner note, or a referenced tag/person/note).
    pub dependency_tombstoned: bool,
    /// The primary target row currently exists.
    pub target_exists: bool,
    /// The target is a node that exists but is unavailable because it or an
    /// ancestor is in the trash.
    pub target_trashed: bool,
    /// The operation's complete intended state is already the canonical
    /// state, as verified by the adapter against current rows.
    pub state_equivalent: bool,
    /// For document writes: this device holds a document write for the note
    /// that has not reached the log yet, in the outbox or parked as a blocked
    /// operation. The remote author cannot have seen it, so the incoming
    /// write is concurrent with local work regardless of its causal base.
    pub local_write_pending: bool,
    /// For document writes: the incoming server sequence is greater than the
    /// newest document write this device has already incorporated for the
    /// note.
    pub incoming_outranks_head: bool,
    /// A local write of the operation's primary field group has no server
    /// sequence yet, or has one above the incoming sequence.
    pub local_write_outranks: bool,
    /// A local create of the same identity is unsent, or was accepted above
    /// the incoming sequence.
    pub local_create_outranks: bool,
    /// A required dependency, such as the calendar or the master of an
    /// override, has no row and no tombstone.
    pub dependency_missing: bool,
}

/// Decide how a validated replicated remote operation reconciles against
/// current local state. The match is intentionally wildcard-free so a new
/// `WorkspaceOperation` variant fails compilation until its concurrent
/// behavior is specified.
#[must_use]
pub fn reconcile_remote_operation(
    operation: &WorkspaceOperation,
    state: &RemoteTargetState,
) -> RemoteOperationDecision {
    match operation {
        WorkspaceOperation::CreateTag { .. }
        | WorkspaceOperation::CreatePerson { .. }
        | WorkspaceOperation::CreateFolder { .. } => reconcile_create(state),
        WorkspaceOperation::CreateNote { .. } => reconcile_create_note(state),
        WorkspaceOperation::RenameTag { .. }
        | WorkspaceOperation::RecolorTag { .. }
        | WorkspaceOperation::RenamePerson { .. }
        | WorkspaceOperation::RecolorPerson { .. } => reconcile_scalar_update(state),
        WorkspaceOperation::DeleteTag { .. } | WorkspaceOperation::DeletePerson { .. } => {
            reconcile_delete(state)
        }
        WorkspaceOperation::RenameNode { .. }
        | WorkspaceOperation::SetNodePinned { .. }
        | WorkspaceOperation::SetNodeLocked { .. }
        | WorkspaceOperation::SetNoteCover { .. }
        | WorkspaceOperation::SetNoteCoverGradient { .. }
        | WorkspaceOperation::SetNoteCoverFullWidth { .. }
        | WorkspaceOperation::SetNoteCoverTransform { .. }
        | WorkspaceOperation::MoveNode { .. } => reconcile_node_update(state),
        WorkspaceOperation::SaveDocument { .. } | WorkspaceOperation::SaveSealedDocument { .. } => {
            reconcile_save_document(state)
        }
        WorkspaceOperation::ConfigureNoteLock { .. } => reconcile_field_upsert(state),
        WorkspaceOperation::RemoveNoteLock { .. } => reconcile_delete(state),
        WorkspaceOperation::TrashSubtree { .. } => reconcile_trash(state),
        WorkspaceOperation::RestoreSubtree { .. } => reconcile_restore(state),
        WorkspaceOperation::PurgeSubtree { .. } => reconcile_purge(state),
        WorkspaceOperation::SetNoteProperty { .. }
        | WorkspaceOperation::SetNotePropertyTemplate { .. }
        | WorkspaceOperation::SetMediaMetadata { .. }
        | WorkspaceOperation::SetMathMacros { .. }
        | WorkspaceOperation::SetDatabaseView { .. }
        | WorkspaceOperation::SetPrompt { .. } => reconcile_field_upsert(state),
        WorkspaceOperation::RemoveNoteProperty { .. }
        | WorkspaceOperation::DeleteNotePropertyTemplate { .. }
        | WorkspaceOperation::DeletePrompt { .. } => reconcile_delete(state),
        WorkspaceOperation::ReorderNoteProperties { .. }
        | WorkspaceOperation::ReorderNotePropertyTemplates { .. } => reconcile_reorder(state),
        WorkspaceOperation::AttachImage { .. } => reconcile_create(state),
        WorkspaceOperation::CreateAnnotation { .. } => reconcile_create(state),
        WorkspaceOperation::AddAnnotationComment { .. }
        | WorkspaceOperation::UpdateAnnotationComment { .. }
        | WorkspaceOperation::DeleteAnnotationComment { .. }
        | WorkspaceOperation::ResolveAnnotation { .. }
        | WorkspaceOperation::ReopenAnnotation { .. } => reconcile_scalar_update(state),
        WorkspaceOperation::DeleteAnnotation { .. } => reconcile_delete(state),
        WorkspaceOperation::CreateTask { .. } | WorkspaceOperation::PromoteChecklistTask { .. } => {
            reconcile_create(state)
        }
        WorkspaceOperation::UpdateTask { .. } | WorkspaceOperation::DetachTask { .. } => {
            reconcile_scalar_update(state)
        }
        WorkspaceOperation::DeleteTask { .. } => reconcile_delete(state),
        WorkspaceOperation::CreateCalendar(_)
        | WorkspaceOperation::CreateCalendarEvent(_)
        | WorkspaceOperation::SplitCalendarSeries(_) => reconcile_calendar_create(state),
        WorkspaceOperation::ImportCalendarEvents(_) => RemoteOperationDecision::Apply,
        WorkspaceOperation::UpdateCalendar(_) | WorkspaceOperation::UpdateCalendarEvent(_) => {
            reconcile_scalar_update(state)
        }
        WorkspaceOperation::DeleteCalendar(_) | WorkspaceOperation::DeleteCalendarEvent(_) => {
            reconcile_delete(state)
        }
        WorkspaceOperation::SetActiveNote { .. }
        | WorkspaceOperation::UpdateSettings { .. }
        | WorkspaceOperation::RecordProviderImport { .. } => {
            RemoteOperationDecision::ProtocolInvalid {
                operation_type: operation.sync_policy().operation_type,
            }
        }
    }
}

fn reconcile_create(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if state.target_exists {
        if state.state_equivalent {
            return RemoteOperationDecision::AlreadyApplied;
        }
        return superseded(SyncConflictReason::IdentityConflict);
    }
    RemoteOperationDecision::Apply
}

/// A calendar or event create. An existing row is adopted when this device's
/// own create of it outranks the incoming one: the remote record wins except
/// for groups a local update still outranks, which storage keeps. Two devices
/// restored from one backup converge on the first create in the log.
#[must_use]
pub fn reconcile_calendar_create(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned || state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if state.dependency_missing {
        return superseded(SyncConflictReason::MissingDependency);
    }
    if state.target_exists {
        if state.state_equivalent {
            return RemoteOperationDecision::AlreadyApplied;
        }
        if state.local_create_outranks {
            return RemoteOperationDecision::Apply;
        }
        return superseded(SyncConflictReason::IdentityConflict);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_scalar_update(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if !state.target_exists {
        return superseded(SyncConflictReason::MissingDependency);
    }
    if state.state_equivalent {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if state.local_write_outranks {
        return superseded(SyncConflictReason::ConcurrentFieldEdit);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_delete(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if !state.target_exists {
        return superseded(SyncConflictReason::MissingDependency);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_node_update(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned || state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if !state.target_exists {
        return superseded(SyncConflictReason::MissingDependency);
    }
    if state.state_equivalent {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if state.local_write_outranks {
        return superseded(SyncConflictReason::ConcurrentFieldEdit);
    }
    RemoteOperationDecision::Apply
}

/// Document writes converge by server order alone: the greatest incorporated
/// sequence for a note wins, and an unpushed local write (which has no
/// sequence yet) outranks anything that could not have observed it.
fn reconcile_save_document(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned || state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if !state.target_exists {
        return superseded(SyncConflictReason::MissingDependency);
    }
    reconcile_document_body(state)
}

/// A note creation whose identity already exists keeps the existing node
/// record and reconciles only its body, exactly like a `SaveDocument` of that
/// body.
fn reconcile_create_note(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned || state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if !state.target_exists {
        return RemoteOperationDecision::Apply;
    }
    reconcile_document_body(state)
}

fn reconcile_document_body(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.state_equivalent {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if state.local_write_pending || !state.incoming_outranks_head {
        return superseded(SyncConflictReason::ConcurrentDocumentVersion);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_trash(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if !state.target_exists {
        return superseded(SyncConflictReason::MissingDependency);
    }
    if state.state_equivalent {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if state.local_write_outranks {
        return superseded(SyncConflictReason::ConcurrentFieldEdit);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_restore(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if !state.target_exists {
        return superseded(SyncConflictReason::MissingDependency);
    }
    if state.local_write_outranks {
        return superseded(SyncConflictReason::ConcurrentFieldEdit);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_purge(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if !state.target_exists {
        return superseded(SyncConflictReason::MissingDependency);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_field_upsert(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned || state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if state.state_equivalent {
        return RemoteOperationDecision::AlreadyApplied;
    }
    if state.local_write_outranks {
        return superseded(SyncConflictReason::ConcurrentFieldEdit);
    }
    RemoteOperationDecision::Apply
}

fn reconcile_reorder(state: &RemoteTargetState) -> RemoteOperationDecision {
    if state.target_tombstoned || state.dependency_tombstoned {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if state.target_trashed {
        return superseded(SyncConflictReason::TombstoneBlocked);
    }
    if state.state_equivalent {
        return RemoteOperationDecision::AlreadyApplied;
    }
    RemoteOperationDecision::Apply
}

const fn superseded(reason: SyncConflictReason) -> RemoteOperationDecision {
    RemoteOperationDecision::Superseded { reason }
}

/// Classify a validation failure raised while applying a remote operation
/// that reconciliation approved. The per-family mapping refines the broad
/// `domain_conflict` category; it never converts a failure into success.
#[must_use]
pub fn classify_apply_failure(operation: &WorkspaceOperation) -> SyncConflictReason {
    match operation {
        WorkspaceOperation::CreateFolder { .. }
        | WorkspaceOperation::CreateNote { .. }
        | WorkspaceOperation::MoveNode { .. }
        | WorkspaceOperation::TrashSubtree { .. }
        | WorkspaceOperation::RestoreSubtree { .. }
        | WorkspaceOperation::PurgeSubtree { .. } => SyncConflictReason::TreeConflict,
        WorkspaceOperation::SetNoteProperty { .. }
        | WorkspaceOperation::SetNotePropertyTemplate { .. }
        | WorkspaceOperation::SetMediaMetadata { .. }
        | WorkspaceOperation::SetMathMacros { .. }
        | WorkspaceOperation::SetDatabaseView { .. }
        | WorkspaceOperation::SetPrompt { .. }
        | WorkspaceOperation::UpdateTask { .. }
        | WorkspaceOperation::DetachTask { .. }
        | WorkspaceOperation::AddAnnotationComment { .. }
        | WorkspaceOperation::UpdateAnnotationComment { .. }
        | WorkspaceOperation::DeleteAnnotationComment { .. }
        | WorkspaceOperation::ResolveAnnotation { .. }
        | WorkspaceOperation::ReopenAnnotation { .. }
        | WorkspaceOperation::UpdateCalendar(_)
        | WorkspaceOperation::UpdateCalendarEvent(_) => SyncConflictReason::ConcurrentFieldEdit,
        WorkspaceOperation::CreateCalendar(_)
        | WorkspaceOperation::DeleteCalendar(_)
        | WorkspaceOperation::CreateCalendarEvent(_)
        | WorkspaceOperation::ImportCalendarEvents(_)
        | WorkspaceOperation::DeleteCalendarEvent(_)
        | WorkspaceOperation::SplitCalendarSeries(_) => SyncConflictReason::DomainConflict,
        WorkspaceOperation::CreateTask { .. }
        | WorkspaceOperation::PromoteChecklistTask { .. }
        | WorkspaceOperation::DeleteTask { .. }
        | WorkspaceOperation::CreateAnnotation { .. }
        | WorkspaceOperation::DeleteAnnotation { .. } => SyncConflictReason::DomainConflict,
        WorkspaceOperation::ReorderNoteProperties { .. }
        | WorkspaceOperation::ReorderNotePropertyTemplates { .. } => {
            SyncConflictReason::CollectionConflict
        }
        WorkspaceOperation::CreateTag { .. }
        | WorkspaceOperation::RenameTag { .. }
        | WorkspaceOperation::RecolorTag { .. }
        | WorkspaceOperation::DeleteTag { .. }
        | WorkspaceOperation::CreatePerson { .. }
        | WorkspaceOperation::RenamePerson { .. }
        | WorkspaceOperation::RecolorPerson { .. }
        | WorkspaceOperation::DeletePerson { .. }
        | WorkspaceOperation::RenameNode { .. }
        | WorkspaceOperation::SetNoteCover { .. }
        | WorkspaceOperation::SetNoteCoverGradient { .. }
        | WorkspaceOperation::SetNoteCoverFullWidth { .. }
        | WorkspaceOperation::SetNoteCoverTransform { .. }
        | WorkspaceOperation::SetNodePinned { .. }
        | WorkspaceOperation::SetNodeLocked { .. }
        | WorkspaceOperation::SaveDocument { .. }
        | WorkspaceOperation::SaveSealedDocument { .. }
        | WorkspaceOperation::ConfigureNoteLock { .. }
        | WorkspaceOperation::RemoveNoteLock { .. }
        | WorkspaceOperation::RemoveNoteProperty { .. }
        | WorkspaceOperation::DeleteNotePropertyTemplate { .. }
        | WorkspaceOperation::DeletePrompt { .. }
        | WorkspaceOperation::SetActiveNote { .. }
        | WorkspaceOperation::UpdateSettings { .. }
        | WorkspaceOperation::RecordProviderImport { .. } => SyncConflictReason::DomainConflict,
        WorkspaceOperation::AttachImage { .. } => SyncConflictReason::MissingDependency,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        RemoteOperationDecision, RemoteTargetState, SyncConflictReason, classify_apply_failure,
        reconcile_remote_operation,
    };
    use crate::{NodePlacement, WorkspaceOperation, WorkspaceSettings};
    use serde_json::json;

    fn save_document() -> WorkspaceOperation {
        WorkspaceOperation::SaveDocument {
            note_id: "note-1".into(),
            document_json: json!({"type": "doc"}),
            markdown: "body".into(),
            word_count: 1,
            expected_revision: 1,
            at: 1,
        }
    }

    fn create_note() -> WorkspaceOperation {
        WorkspaceOperation::CreateNote {
            id: "note-1".into(),
            title: "Note".into(),
            placement: NodePlacement::last(None),
            document_json: json!({"type": "doc"}),
            markdown: String::new(),
            at: 1,
        }
    }

    fn superseded(reason: SyncConflictReason) -> RemoteOperationDecision {
        RemoteOperationDecision::Superseded { reason }
    }

    #[test]
    fn rule_one_equivalent_document_is_already_applied() {
        for operation in [save_document(), create_note()] {
            let decision = reconcile_remote_operation(
                &operation,
                &RemoteTargetState {
                    target_exists: true,
                    state_equivalent: true,
                    local_write_pending: true,
                    ..RemoteTargetState::default()
                },
            );
            assert_eq!(decision, RemoteOperationDecision::AlreadyApplied);
        }
    }

    #[test]
    fn rule_two_pending_local_write_supersedes_the_incoming_write() {
        for operation in [save_document(), create_note()] {
            let decision = reconcile_remote_operation(
                &operation,
                &RemoteTargetState {
                    target_exists: true,
                    local_write_pending: true,
                    incoming_outranks_head: true,
                    ..RemoteTargetState::default()
                },
            );
            assert_eq!(
                decision,
                superseded(SyncConflictReason::ConcurrentDocumentVersion)
            );
        }
    }

    #[test]
    fn rule_three_incoming_write_above_the_head_applies() {
        for operation in [save_document(), create_note()] {
            let decision = reconcile_remote_operation(
                &operation,
                &RemoteTargetState {
                    target_exists: true,
                    incoming_outranks_head: true,
                    ..RemoteTargetState::default()
                },
            );
            assert_eq!(decision, RemoteOperationDecision::Apply);
        }
    }

    #[test]
    fn rule_four_incoming_write_below_the_head_is_superseded() {
        for operation in [save_document(), create_note()] {
            let decision = reconcile_remote_operation(
                &operation,
                &RemoteTargetState {
                    target_exists: true,
                    incoming_outranks_head: false,
                    ..RemoteTargetState::default()
                },
            );
            assert_eq!(
                decision,
                superseded(SyncConflictReason::ConcurrentDocumentVersion)
            );
        }
    }

    #[test]
    fn a_trashed_note_still_takes_document_writes() {
        let decision = reconcile_remote_operation(
            &save_document(),
            &RemoteTargetState {
                target_exists: true,
                target_trashed: true,
                incoming_outranks_head: true,
                ..RemoteTargetState::default()
            },
        );
        assert_eq!(decision, RemoteOperationDecision::Apply);
    }

    #[test]
    fn a_missing_note_cannot_take_a_document_write() {
        let decision = reconcile_remote_operation(
            &save_document(),
            &RemoteTargetState {
                incoming_outranks_head: true,
                ..RemoteTargetState::default()
            },
        );
        assert_eq!(decision, superseded(SyncConflictReason::MissingDependency));
    }

    #[test]
    fn a_new_note_identity_applies_without_document_rules() {
        let decision = reconcile_remote_operation(&create_note(), &RemoteTargetState::default());
        assert_eq!(decision, RemoteOperationDecision::Apply);
    }

    #[test]
    fn a_tombstone_outranks_every_document_rule() {
        let decision = reconcile_remote_operation(
            &save_document(),
            &RemoteTargetState {
                target_exists: true,
                target_tombstoned: true,
                incoming_outranks_head: true,
                ..RemoteTargetState::default()
            },
        );
        assert_eq!(decision, superseded(SyncConflictReason::TombstoneBlocked));
    }

    #[test]
    fn tombstoned_target_blocks_resurrection() {
        let state = RemoteTargetState {
            target_tombstoned: true,
            ..RemoteTargetState::default()
        };
        for operation in [
            save_document(),
            create_note(),
            WorkspaceOperation::RenameNode {
                id: "note-1".into(),
                title: "Renamed".into(),
                at: 1,
            },
            WorkspaceOperation::RestoreSubtree {
                root_id: "note-1".into(),
                placement: NodePlacement::last(None),
                at: 1,
            },
        ] {
            assert_eq!(
                reconcile_remote_operation(&operation, &state),
                superseded(SyncConflictReason::TombstoneBlocked),
                "operation {:?} must be tombstone-blocked",
                operation.sync_policy().operation_type
            );
        }
    }

    #[test]
    fn divergent_identity_creation_keeps_the_first_record() {
        let decision = reconcile_remote_operation(
            &WorkspaceOperation::CreateFolder {
                id: "folder-1".into(),
                title: "Folder".into(),
                placement: NodePlacement::last(None),
                at: 1,
            },
            &RemoteTargetState {
                target_exists: true,
                ..RemoteTargetState::default()
            },
        );
        assert_eq!(decision, superseded(SyncConflictReason::IdentityConflict));
    }

    #[test]
    fn duplicate_delete_with_tombstone_is_already_applied() {
        let state = RemoteTargetState {
            target_tombstoned: true,
            ..RemoteTargetState::default()
        };
        for operation in [
            WorkspaceOperation::DeleteTag { id: "tag-1".into() },
            WorkspaceOperation::PurgeSubtree {
                root_id: "note-1".into(),
                trashed_before: 10,
            },
            WorkspaceOperation::TrashSubtree {
                root_id: "note-1".into(),
                at: 1,
            },
        ] {
            assert_eq!(
                reconcile_remote_operation(&operation, &state),
                RemoteOperationDecision::AlreadyApplied
            );
        }
    }

    #[test]
    fn device_local_operations_are_protocol_invalid() {
        let decision = reconcile_remote_operation(
            &WorkspaceOperation::UpdateSettings {
                settings: WorkspaceSettings::default(),
            },
            &RemoteTargetState::default(),
        );
        assert_eq!(
            decision,
            RemoteOperationDecision::ProtocolInvalid {
                operation_type: "update_settings"
            }
        );
    }

    #[test]
    fn attach_image_reconciles_as_an_identity_creating_operation() {
        let operation = WorkspaceOperation::AttachImage {
            image: crate::WorkspaceImage {
                id: "image-1".into(),
                note_id: "note-1".into(),
                content_hash: "a".repeat(64),
                mime_type: "image/png".into(),
                byte_size: 8,
                width: Some(1),
                height: Some(1),
                created_at: 1,
            },
        };
        assert_eq!(
            reconcile_remote_operation(&operation, &RemoteTargetState::default()),
            RemoteOperationDecision::Apply
        );
        assert_eq!(
            reconcile_remote_operation(
                &operation,
                &RemoteTargetState {
                    target_exists: true,
                    state_equivalent: true,
                    ..RemoteTargetState::default()
                }
            ),
            RemoteOperationDecision::AlreadyApplied
        );
        assert_eq!(
            reconcile_remote_operation(
                &operation,
                &RemoteTargetState {
                    dependency_tombstoned: true,
                    ..RemoteTargetState::default()
                }
            ),
            superseded(SyncConflictReason::TombstoneBlocked)
        );
        assert_eq!(
            classify_apply_failure(&operation),
            SyncConflictReason::MissingDependency
        );
    }

    #[test]
    fn broad_codes_stay_in_the_four_value_contract() {
        for reason in [
            SyncConflictReason::ConcurrentDocumentVersion,
            SyncConflictReason::TombstoneBlocked,
            SyncConflictReason::ConcurrentFieldEdit,
            SyncConflictReason::CollectionConflict,
            SyncConflictReason::TreeConflict,
            SyncConflictReason::ContentUnavailable,
            SyncConflictReason::RevisionConflict,
            SyncConflictReason::MissingDependency,
            SyncConflictReason::IdentityConflict,
            SyncConflictReason::DomainConflict,
        ] {
            assert!(matches!(
                reason.broad_code(),
                "revision_conflict"
                    | "missing_dependency"
                    | "identity_conflict"
                    | "domain_conflict"
            ));
        }
    }

    fn field_writes() -> Vec<WorkspaceOperation> {
        vec![
            WorkspaceOperation::RenameTag {
                id: "tag-1".into(),
                name: "Renamed".into(),
            },
            WorkspaceOperation::RenameNode {
                id: "note-1".into(),
                title: "Renamed".into(),
                at: 1,
            },
            WorkspaceOperation::SetMathMacros {
                macros: Default::default(),
            },
            WorkspaceOperation::TrashSubtree {
                root_id: "note-1".into(),
                at: 1,
            },
            WorkspaceOperation::RestoreSubtree {
                root_id: "note-1".into(),
                placement: NodePlacement::last(None),
                at: 1,
            },
        ]
    }

    #[test]
    fn an_outranked_field_write_is_superseded_as_concurrent_field_edit() {
        let state = RemoteTargetState {
            target_exists: true,
            local_write_outranks: true,
            ..RemoteTargetState::default()
        };
        for operation in field_writes() {
            assert_eq!(
                reconcile_remote_operation(&operation, &state),
                superseded(SyncConflictReason::ConcurrentFieldEdit)
            );
        }
    }

    #[test]
    fn a_trashed_target_takes_field_writes() {
        let state = RemoteTargetState {
            target_exists: true,
            target_trashed: true,
            ..RemoteTargetState::default()
        };
        for operation in field_writes() {
            assert_eq!(
                reconcile_remote_operation(&operation, &state),
                RemoteOperationDecision::Apply
            );
        }
    }

    #[test]
    fn an_equivalent_field_write_is_a_no_op_even_when_outranked() {
        let state = RemoteTargetState {
            target_exists: true,
            state_equivalent: true,
            local_write_outranks: true,
            ..RemoteTargetState::default()
        };
        for operation in field_writes().into_iter().take(4) {
            assert_eq!(
                reconcile_remote_operation(&operation, &state),
                RemoteOperationDecision::AlreadyApplied
            );
        }
    }

    #[test]
    fn a_delete_ignores_local_writes() {
        let state = RemoteTargetState {
            target_exists: true,
            local_write_outranks: true,
            local_create_outranks: true,
            ..RemoteTargetState::default()
        };
        assert_eq!(
            reconcile_remote_operation(
                &WorkspaceOperation::DeleteTag { id: "tag-1".into() },
                &state
            ),
            RemoteOperationDecision::Apply
        );
    }
}
