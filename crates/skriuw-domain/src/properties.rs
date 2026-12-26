//! Typed note properties and property templates.

use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum NotePropertyColor {
    Gray,
    Stone,
    Amber,
    Green,
    Blue,
    Teal,
    Rose,
    Red,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NotePropertyOption {
    pub id: String,
    pub label: String,
    pub color: NotePropertyColor,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", content = "value", rename_all = "kebab-case")]
pub enum NotePropertyValue {
    Text(String),
    Number(Option<f64>),
    Date(String),
    Select(Option<String>),
    MultiSelect(Vec<String>),
    Person(Vec<String>),
    Url(String),
    Checkbox(bool),
    Rating(Option<u8>),
    Location(String),
    Email(String),
    Phone(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct VersionedNotePropertyValue {
    pub value_version: u16,
    #[serde(flatten)]
    pub value: NotePropertyValue,
}

impl VersionedNotePropertyValue {
    #[must_use]
    pub fn v1(value: NotePropertyValue) -> Self {
        Self {
            value_version: NOTE_PROPERTY_VALUE_VERSION,
            value,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NotePropertyField {
    pub id: String,
    pub name: String,
    pub value: VersionedNotePropertyValue,
    #[serde(default)]
    pub options: Vec<NotePropertyOption>,
    pub position: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NoteProperty {
    pub note_id: String,
    #[serde(flatten)]
    pub field: NotePropertyField,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NotePropertyTemplate {
    pub id: String,
    pub name: String,
    pub position: i64,
    pub properties: Vec<NotePropertyField>,
}

impl NotePropertyField {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("property id", &self.id)?;
        validate_bounded_text("property name", &self.name, MAX_PROPERTY_NAME_BYTES)?;
        if self.position < 0 {
            return Err(OperationValidationError::NegativePosition { field: "property" });
        }
        if self.value.value_version != NOTE_PROPERTY_VALUE_VERSION {
            return Err(OperationValidationError::UnsupportedPropertyValueVersion(
                self.value.value_version,
            ));
        }
        validate_property_options(&self.options)?;
        match &self.value.value {
            NotePropertyValue::Text(value)
            | NotePropertyValue::Date(value)
            | NotePropertyValue::Url(value)
            | NotePropertyValue::Location(value)
            | NotePropertyValue::Email(value)
            | NotePropertyValue::Phone(value) => {
                validate_optional_bounded_text("property value", value, MAX_PROPERTY_VALUE_BYTES)?;
                if !self.options.is_empty() {
                    return Err(OperationValidationError::InvalidIdentifier {
                        field: "property options",
                    });
                }
            }
            NotePropertyValue::Number(value) => {
                if value.is_some_and(|value| !value.is_finite()) {
                    return Err(OperationValidationError::InvalidIdentifier {
                        field: "property number",
                    });
                }
                if !self.options.is_empty() {
                    return Err(OperationValidationError::InvalidIdentifier {
                        field: "property options",
                    });
                }
            }
            NotePropertyValue::Select(value) => {
                if let Some(id) = value {
                    require_option_reference("property select", id, &self.options)?;
                }
            }
            NotePropertyValue::MultiSelect(values) => {
                validate_value_ids("property multi-select", values, &self.options)?;
            }
            NotePropertyValue::Person(values) => {
                validate_ordered_ids("property people", values, MAX_PROPERTY_OPTIONS)?;
                if !self.options.is_empty() {
                    return Err(OperationValidationError::InvalidIdentifier {
                        field: "property options",
                    });
                }
            }
            NotePropertyValue::Checkbox(_) | NotePropertyValue::Rating(_) => {
                if let NotePropertyValue::Rating(Some(value)) = &self.value.value
                    && *value > 5
                {
                    return Err(OperationValidationError::InvalidIdentifier {
                        field: "property rating",
                    });
                }
                if !self.options.is_empty() {
                    return Err(OperationValidationError::InvalidIdentifier {
                        field: "property options",
                    });
                }
            }
        }
        Ok(())
    }
}

impl NotePropertyTemplate {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("property template id", &self.id)?;
        validate_bounded_text(
            "property template name",
            &self.name,
            MAX_TEMPLATE_NAME_BYTES,
        )?;
        if self.position < 0 {
            return Err(OperationValidationError::NegativePosition {
                field: "property template",
            });
        }
        validate_note_property_fields(&self.properties)
    }
}

pub(crate) fn validate_property_options(
    options: &[NotePropertyOption],
) -> Result<(), OperationValidationError> {
    if options.len() > MAX_PROPERTY_OPTIONS {
        return Err(OperationValidationError::TooMany {
            field: "property options",
            maximum: MAX_PROPERTY_OPTIONS,
        });
    }
    let mut ids = BTreeSet::new();
    for option in options {
        validate_id("property option id", &option.id)?;
        validate_bounded_text(
            "property option label",
            &option.label,
            MAX_PROPERTY_NAME_BYTES,
        )?;
        if !ids.insert(option.id.as_str()) {
            return Err(OperationValidationError::Duplicate {
                field: "property options",
                id: option.id.clone(),
            });
        }
    }
    Ok(())
}

pub(crate) fn require_option_reference(
    field: &'static str,
    id: &str,
    options: &[NotePropertyOption],
) -> Result<(), OperationValidationError> {
    validate_id(field, id)?;
    if options.iter().any(|option| option.id == id) {
        Ok(())
    } else {
        Err(OperationValidationError::UnknownReference {
            field,
            id: id.into(),
        })
    }
}

pub(crate) fn validate_value_ids(
    field: &'static str,
    values: &[String],
    options: &[NotePropertyOption],
) -> Result<(), OperationValidationError> {
    validate_ordered_ids(field, values, MAX_PROPERTY_OPTIONS)?;
    for id in values {
        require_option_reference(field, id, options)?;
    }
    Ok(())
}

pub fn validate_note_property_fields(
    fields: &[NotePropertyField],
) -> Result<(), OperationValidationError> {
    if fields.len() > MAX_NOTE_PROPERTIES {
        return Err(OperationValidationError::TooMany {
            field: "note properties",
            maximum: MAX_NOTE_PROPERTIES,
        });
    }
    let mut ids = BTreeSet::new();
    let mut positions = BTreeSet::new();
    for field in fields {
        field.validate()?;
        if !ids.insert(field.id.as_str()) {
            return Err(OperationValidationError::Duplicate {
                field: "note properties",
                id: field.id.clone(),
            });
        }
        positions.insert(field.position);
    }
    if positions != (0..i64::try_from(fields.len()).unwrap_or(i64::MAX)).collect::<BTreeSet<_>>() {
        return Err(OperationValidationError::InvalidPropertyPositions);
    }
    Ok(())
}

pub fn validate_workspace_properties(
    properties: &[NoteProperty],
    templates: &[NotePropertyTemplate],
    people: &[WorkspacePerson],
    nodes: &[WorkspaceNode],
) -> Result<(), ArchiveValidationError> {
    let nodes = nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect::<BTreeMap<_, _>>();
    validate_archive_properties(properties, templates, people, &nodes)
}

pub(crate) fn validate_person_property_references(
    field: &NotePropertyField,
    person_ids: &BTreeSet<&str>,
) -> Result<(), OperationValidationError> {
    if let NotePropertyValue::Person(ids) = &field.value.value {
        for id in ids {
            if !person_ids.contains(id.as_str()) {
                return Err(OperationValidationError::UnknownReference {
                    field: "property people",
                    id: id.clone(),
                });
            }
        }
    }
    Ok(())
}
