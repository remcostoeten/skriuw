//! The bootstrap snapshot and the provider import receipts it carries.

use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub protocol_version: u16,
    pub active_note_id: Option<String>,
    pub nodes: Vec<WorkspaceNode>,
    pub documents: Vec<WorkspaceDocument>,
    pub history_headers: Vec<HistoryHeader>,
    pub settings: WorkspaceSettings,
    #[serde(default)]
    pub tags: Vec<WorkspaceTag>,
    #[serde(default)]
    pub people: Vec<WorkspacePerson>,
    #[serde(default)]
    pub references: Vec<NoteReferences>,
    #[serde(default)]
    pub images: Vec<WorkspaceImage>,
    #[serde(default)]
    pub media_metadata: Vec<MediaMetadata>,
    #[serde(default)]
    pub properties: Vec<NoteProperty>,
    #[serde(default)]
    pub property_templates: Vec<NotePropertyTemplate>,
    #[serde(default)]
    pub tasks: Vec<WorkspaceTask>,
    #[serde(default)]
    pub prompts: Vec<WorkspacePrompt>,
    #[serde(default)]
    pub annotations: Vec<WorkspaceAnnotation>,
    #[serde(default)]
    pub import_receipts: Vec<ProviderImportReceipt>,
    /// What this device can read and what its peers report, when it syncs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_capability: Option<SyncCapabilityView>,
    #[serde(default)]
    pub calendars: Vec<CalendarRecord>,
    #[serde(default)]
    pub calendar_references: Vec<CalendarReference>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProviderImportReceipt {
    pub provider: String,
    pub source_key: String,
    pub source_path: String,
    pub note_id: String,
    pub imported_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_file: Option<OpenedFileState>,
}

/// What a note and the file the operating system opened it from looked like
/// when they last matched, so reopening the file can tell which side changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFileState {
    pub format_id: String,
    pub file_hash: String,
    pub note_hash: String,
}

impl WorkspaceSnapshot {
    #[must_use]
    pub fn unavailable_node_ids(&self) -> BTreeSet<&str> {
        let mut children = BTreeMap::<&str, Vec<&str>>::new();
        let mut pending = Vec::new();
        for node in &self.nodes {
            if let Some(parent_id) = node.parent_id.as_deref() {
                children.entry(parent_id).or_default().push(&node.id);
            }
            if node.deleted_at.is_some() {
                pending.push(node.id.as_str());
            }
        }

        let mut unavailable = BTreeSet::new();
        while let Some(id) = pending.pop() {
            if !unavailable.insert(id) {
                continue;
            }
            if let Some(descendants) = children.get(id) {
                pending.extend(descendants.iter().copied());
            }
        }
        unavailable
    }
}
