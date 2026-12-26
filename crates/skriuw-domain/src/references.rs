//! Tags, people and the references documents make to them.

use super::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTag {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub created_in: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePerson {
    pub id: String,
    pub name: String,
    pub initials: Option<String>,
    pub color: Option<String>,
    pub note: Option<String>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub created_in: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DocumentReference {
    pub kind: ReferenceKind,
    pub target_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceKind {
    Tag,
    Person,
    Note,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NoteReferences {
    pub note_id: String,
    pub targets: Vec<DocumentReference>,
}

pub(crate) fn validate_reference_name(value: &str) -> Result<(), OperationValidationError> {
    if value.trim().is_empty() {
        return Err(OperationValidationError::Empty {
            field: "reference name",
        });
    }
    if value.len() > MAX_REFERENCE_NAME_BYTES {
        return Err(OperationValidationError::TooLong {
            field: "reference name",
            maximum: MAX_REFERENCE_NAME_BYTES,
        });
    }
    Ok(())
}

pub(crate) fn validate_reference_color(
    value: &Option<String>,
) -> Result<(), OperationValidationError> {
    let Some(color) = value else {
        return Ok(());
    };
    if color.trim().is_empty() {
        return Err(OperationValidationError::Empty {
            field: "reference color",
        });
    }
    if color.len() > MAX_REFERENCE_COLOR_BYTES {
        return Err(OperationValidationError::TooLong {
            field: "reference color",
            maximum: MAX_REFERENCE_COLOR_BYTES,
        });
    }
    Ok(())
}

pub(crate) fn validate_tag(tag: &WorkspaceTag) -> Result<(), OperationValidationError> {
    validate_id("tag id", &tag.id)?;
    validate_reference_name(&tag.name)
}

pub(crate) fn validate_person(person: &WorkspacePerson) -> Result<(), OperationValidationError> {
    validate_id("person id", &person.id)?;
    validate_reference_name(&person.name)
}

/// Every distinct tag, person, and note a document mentions, in first-mention
/// order. A target mentioned twice is listed once, matching the one row per
/// target that reference storage keeps.
pub fn document_references(value: &Value) -> Vec<DocumentReference> {
    fn visit(value: &Value, targets: &mut Vec<DocumentReference>) {
        let Some(object) = value.as_object() else {
            return;
        };
        let kind = match object.get("type").and_then(Value::as_str) {
            Some("tag_ref") => Some(ReferenceKind::Tag),
            Some("mention_ref") => match object
                .get("attrs")
                .and_then(Value::as_object)
                .and_then(|attrs| attrs.get("kind"))
                .and_then(Value::as_str)
            {
                Some("person") => Some(ReferenceKind::Person),
                Some("note") => Some(ReferenceKind::Note),
                _ => None,
            },
            _ => None,
        };
        if let Some(kind) = kind
            && let Some(id) = object
                .get("attrs")
                .and_then(Value::as_object)
                .and_then(|attrs| attrs.get("id"))
                .and_then(Value::as_str)
            && !targets
                .iter()
                .any(|target| target.kind == kind && target.target_id == id)
        {
            targets.push(DocumentReference {
                kind,
                target_id: id.into(),
            });
        }
        if let Some(content) = object.get("content").and_then(Value::as_array) {
            for child in content {
                visit(child, targets);
            }
        }
    }
    let mut targets = Vec::new();
    visit(value, &mut targets);
    targets
}

pub(crate) fn validate_relationships(
    tags: &[WorkspaceTag],
    people: &[WorkspacePerson],
    documents: &[WorkspaceDocument],
    nodes: &BTreeMap<&str, &WorkspaceNode>,
) -> Result<(), ArchiveValidationError> {
    let mut tag_ids = BTreeSet::new();
    for tag in tags {
        validate_tag(tag).map_err(archive_operation_error)?;
        if !tag_ids.insert(tag.id.as_str()) {
            return archive_error(format!("duplicate tag {}", tag.id));
        }
    }
    let mut person_ids = BTreeSet::new();
    for person in people {
        validate_person(person).map_err(archive_operation_error)?;
        if !person_ids.insert(person.id.as_str()) {
            return archive_error(format!("duplicate person {}", person.id));
        }
    }
    for document in documents {
        for reference in document_references(&document.document_json) {
            let valid = match reference.kind {
                ReferenceKind::Tag => tag_ids.contains(reference.target_id.as_str()),
                ReferenceKind::Person => person_ids.contains(reference.target_id.as_str()),
                ReferenceKind::Note => nodes
                    .get(reference.target_id.as_str())
                    .is_some_and(|node| node.kind == NodeKind::Note),
            };
            if !valid {
                return archive_error(format!(
                    "document {} has dangling reference {}",
                    document.note_id, reference.target_id
                ));
            }
        }
    }
    Ok(())
}
