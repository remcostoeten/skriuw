//! The portable workspace archive and its validation.

use super::*;

/// The largest portable archive Skriuw reads into memory, and so the largest it writes.
pub const MAX_PORTABLE_ARCHIVE_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceArchive {
    pub archive_version: u16,
    pub protocol_version: u16,
    pub exported_at: i64,
    pub active_note_id: Option<String>,
    pub nodes: Vec<WorkspaceNode>,
    pub documents: Vec<WorkspaceDocument>,
    pub settings: WorkspaceSettings,
    #[serde(default)]
    pub tags: Vec<WorkspaceTag>,
    #[serde(default)]
    pub people: Vec<WorkspacePerson>,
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
    /// The workspace's note lock, when one is configured. Carries wrapped key
    /// material only, so an archive stays safe to hand around.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note_lock: Option<lock::NoteLockConfig>,
    /// Local calendars, their events and tombstones. Decoded tolerantly: a
    /// shape from a later release reads as `None`, and storage checks the
    /// strict shape for versions this build writes.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "tolerant_calendar"
    )]
    pub calendar: Option<CalendarArchive>,
}

pub(crate) fn tolerant_calendar<'de, D>(
    deserializer: D,
) -> Result<Option<CalendarArchive>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = <Option<serde_json::Value> as serde::Deserialize>::deserialize(deserializer)?;
    Ok(value.and_then(|value| serde_json::from_value(value).ok()))
}

impl WorkspaceArchive {
    #[must_use]
    pub fn current(snapshot: WorkspaceSnapshot, exported_at: i64) -> Self {
        Self {
            archive_version: WORKSPACE_ARCHIVE_VERSION,
            protocol_version: snapshot.protocol_version,
            exported_at,
            active_note_id: snapshot.active_note_id,
            nodes: snapshot.nodes,
            documents: snapshot.documents,
            settings: snapshot.settings,
            tags: snapshot.tags,
            people: snapshot.people,
            properties: snapshot.properties,
            property_templates: snapshot.property_templates,
            tasks: snapshot.tasks,
            annotations: snapshot.annotations,
            note_lock: None,
            prompts: snapshot.prompts,
            calendar: None,
        }
    }

    /// Sets the calendar part and the version that follows from it: 7 with
    /// calendar data, 6 without.
    #[must_use]
    pub fn with_calendar(mut self, calendar: Option<CalendarArchive>) -> Self {
        self.archive_version = if calendar.is_some() {
            WORKSPACE_ARCHIVE_VERSION
        } else {
            ARCHIVE_VERSION_WITHOUT_CALENDARS
        };
        self.calendar = calendar;
        self
    }

    pub fn validate(&self) -> Result<(), ArchiveValidationError> {
        self.validate_for(ArchiveUse::Portable)
    }

    /// Whether this archive came from a later release and is read in part.
    #[must_use]
    pub fn is_partial(&self) -> bool {
        PARTIAL_ARCHIVE_VERSIONS.contains(&self.archive_version)
    }

    pub fn validate_for(&self, usage: ArchiveUse) -> Result<(), ArchiveValidationError> {
        let partial_allowed = usage == ArchiveUse::Checkpoint && self.is_partial();
        if !SUPPORTED_ARCHIVE_VERSIONS.contains(&self.archive_version) && !partial_allowed {
            return Err(ArchiveValidationError::UnsupportedArchiveVersion(
                self.archive_version,
            ));
        }
        if self.protocol_version != WORKSPACE_PROTOCOL_VERSION {
            return Err(ArchiveValidationError::UnsupportedProtocol(
                self.protocol_version,
            ));
        }
        if self.exported_at < 0 {
            return archive_error("export timestamp cannot be negative");
        }
        if let Some(calendar) = &self.calendar {
            if self.archive_version < WORKSPACE_ARCHIVE_VERSION {
                return archive_error("calendar data needs archive version 7");
            }
            calendar.validate().map_err(archive_operation_error)?;
        }

        let mut nodes = BTreeMap::new();
        for node in &self.nodes {
            validate_id("node id", &node.id).map_err(archive_operation_error)?;
            validate_title(&node.title).map_err(archive_operation_error)?;
            if let Some(cover_image_id) = &node.cover_image_id {
                if node.kind != NodeKind::Note {
                    return archive_error(format!("folder {} has a cover image", node.id));
                }
                validate_id("cover image id", cover_image_id).map_err(archive_operation_error)?;
            }
            if let Some(cover_gradient) = &node.cover_gradient {
                if node.kind != NodeKind::Note {
                    return archive_error(format!("folder {} has a cover gradient", node.id));
                }
                if node.cover_image_id.is_some() {
                    return archive_error(format!(
                        "node {} has both a cover image and a cover gradient",
                        node.id
                    ));
                }
                validate_cover_gradient(cover_gradient).map_err(archive_operation_error)?;
            }
            if node.cover_image_id.is_none()
                && node.cover_gradient.is_none()
                && node.cover_full_width
            {
                return archive_error(format!("node {} has cover width without a cover", node.id));
            }
            validate_cover_transform(
                node.cover_position_x,
                node.cover_position_y,
                node.cover_zoom,
            )
            .map_err(archive_operation_error)?;
            validate_timestamp(node.created_at).map_err(archive_operation_error)?;
            validate_timestamp(node.updated_at).map_err(archive_operation_error)?;
            if node.created_at > node.updated_at {
                return archive_error(format!("node {} is updated before creation", node.id));
            }
            if node
                .deleted_at
                .is_some_and(|deleted_at| deleted_at < node.created_at)
            {
                return archive_error(format!("node {} is deleted before creation", node.id));
            }
            if let Some(pinned_at) = node.pinned_at {
                validate_timestamp(pinned_at).map_err(archive_operation_error)?;
                if pinned_at < node.created_at {
                    return archive_error(format!("node {} is pinned before creation", node.id));
                }
            }
            if nodes.insert(node.id.as_str(), node).is_some() {
                return archive_error(format!("duplicate node {}", node.id));
            }
        }

        for node in &self.nodes {
            let Some(parent_id) = node.parent_id.as_deref() else {
                continue;
            };
            let parent = nodes.get(parent_id).ok_or_else(|| {
                ArchiveValidationError::Invalid(format!("missing parent {parent_id}"))
            })?;
            if parent.kind != NodeKind::Folder {
                return archive_error(format!("parent {parent_id} is not a folder"));
            }
            let mut ancestors = BTreeSet::new();
            let mut current = Some(parent_id);
            while let Some(ancestor_id) = current {
                if !ancestors.insert(ancestor_id) || ancestor_id == node.id {
                    return archive_error(format!("node {} has a parent cycle", node.id));
                }
                current = nodes
                    .get(ancestor_id)
                    .and_then(|ancestor| ancestor.parent_id.as_deref());
            }
        }

        let mut documents = BTreeSet::new();
        for document in &self.documents {
            validate_id("note id", &document.note_id).map_err(archive_operation_error)?;
            let node = nodes.get(document.note_id.as_str()).ok_or_else(|| {
                ArchiveValidationError::Invalid(format!(
                    "document references missing note {}",
                    document.note_id
                ))
            })?;
            if node.kind != NodeKind::Note {
                return archive_error(format!("document {} belongs to a folder", document.note_id));
            }
            validate_document(&document.document_json, &document.markdown)
                .map_err(archive_operation_error)?;
            if document.revision < 1 {
                return archive_error(format!(
                    "document {} has invalid revision",
                    document.note_id
                ));
            }
            if document.word_count < 0 {
                return archive_error(format!(
                    "document {} has negative word count",
                    document.note_id
                ));
            }
            if !documents.insert(document.note_id.as_str()) {
                return archive_error(format!("duplicate document {}", document.note_id));
            }
        }

        for node in self.nodes.iter().filter(|node| node.kind == NodeKind::Note) {
            if !documents.contains(node.id.as_str()) {
                return archive_error(format!("note {} has no document", node.id));
            }
        }

        if let Some(active_note_id) = self.active_note_id.as_deref() {
            let active = nodes.get(active_note_id).ok_or_else(|| {
                ArchiveValidationError::Invalid(format!(
                    "active note {active_note_id} does not exist"
                ))
            })?;
            if active.kind != NodeKind::Note {
                return archive_error(format!("active note {active_note_id} is unavailable"));
            }
            let mut current = Some(*active);
            while let Some(node) = current {
                if node.deleted_at.is_some() {
                    return archive_error(format!("active note {active_note_id} is unavailable"));
                }
                current = node
                    .parent_id
                    .as_deref()
                    .and_then(|parent_id| nodes.get(parent_id).copied());
            }
        }

        self.settings.validate().map_err(archive_operation_error)?;
        validate_relationships(&self.tags, &self.people, &self.documents, &nodes)?;
        validate_archive_properties(
            &self.properties,
            &self.property_templates,
            &self.people,
            &nodes,
        )?;
        validate_workspace_tasks(
            &self.tasks,
            &self
                .documents
                .iter()
                .map(|document| (document.note_id.as_str(), &document.document_json))
                .collect(),
            &self.tags.iter().map(|tag| tag.id.as_str()).collect(),
            &self
                .people
                .iter()
                .map(|person| person.id.as_str())
                .collect(),
        )
        .map_err(archive_operation_error)?;
        validate_workspace_prompts(&self.prompts).map_err(archive_operation_error)?;
        Ok(())
    }
}

pub(crate) fn validate_archive_properties(
    properties: &[NoteProperty],
    templates: &[NotePropertyTemplate],
    people: &[WorkspacePerson],
    nodes: &BTreeMap<&str, &WorkspaceNode>,
) -> Result<(), ArchiveValidationError> {
    let person_ids = people
        .iter()
        .map(|person| person.id.as_str())
        .collect::<BTreeSet<_>>();
    let mut grouped = BTreeMap::<&str, Vec<NotePropertyField>>::new();
    for property in properties {
        let node = nodes.get(property.note_id.as_str()).ok_or_else(|| {
            ArchiveValidationError::Invalid(format!(
                "property references missing note {}",
                property.note_id
            ))
        })?;
        if node.kind != NodeKind::Note {
            return archive_error(format!(
                "property {} belongs to a folder",
                property.field.id
            ));
        }
        validate_person_property_references(&property.field, &person_ids)
            .map_err(archive_operation_error)?;
        grouped
            .entry(property.note_id.as_str())
            .or_default()
            .push(property.field.clone());
    }
    for fields in grouped.values() {
        validate_note_property_fields(fields).map_err(archive_operation_error)?;
    }
    let mut template_ids = BTreeSet::new();
    let mut template_positions = BTreeSet::new();
    for template in templates {
        template.validate().map_err(archive_operation_error)?;
        if !template_ids.insert(template.id.as_str()) {
            return archive_error(format!("duplicate property template {}", template.id));
        }
        if !template_positions.insert(template.position) {
            return archive_error(format!(
                "duplicate property template position {}",
                template.position
            ));
        }
        for field in &template.properties {
            validate_person_property_references(field, &person_ids)
                .map_err(archive_operation_error)?;
        }
    }
    if template_positions
        != (0..i64::try_from(templates.len()).unwrap_or(i64::MAX)).collect::<BTreeSet<_>>()
    {
        return archive_error("property template positions must be contiguous from zero");
    }
    Ok(())
}

pub(crate) fn archive_error<T>(message: impl Into<String>) -> Result<T, ArchiveValidationError> {
    Err(ArchiveValidationError::Invalid(message.into()))
}

pub(crate) fn archive_operation_error(error: OperationValidationError) -> ArchiveValidationError {
    ArchiveValidationError::Invalid(error.to_string())
}
