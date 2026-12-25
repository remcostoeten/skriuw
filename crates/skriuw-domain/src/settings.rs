//! Workspace settings and the rules a stored value must satisfy.

use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSettings {
    #[serde(default = "default_settings_version")]
    pub settings_version: u16,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub compact_sidebar: bool,
    #[serde(default = "default_enabled")]
    pub show_page_icons: bool,
    #[serde(default = "default_enabled")]
    pub remember_last_note: bool,
    #[serde(default = "default_editor_font")]
    pub editor_font: String,
    #[serde(default = "default_editor_line_height")]
    pub editor_line_height: String,
    #[serde(default = "default_enabled")]
    pub show_line_numbers: bool,
    #[serde(default = "default_editor_placeholder")]
    pub editor_placeholder: String,
    #[serde(flatten)]
    pub extensions: BTreeMap<String, Value>,
}

impl Default for WorkspaceSettings {
    fn default() -> Self {
        Self {
            settings_version: default_settings_version(),
            theme: default_theme(),
            compact_sidebar: false,
            show_page_icons: default_enabled(),
            remember_last_note: default_enabled(),
            editor_font: default_editor_font(),
            editor_line_height: default_editor_line_height(),
            show_line_numbers: default_enabled(),
            editor_placeholder: default_editor_placeholder(),
            extensions: BTreeMap::new(),
        }
    }
}

impl WorkspaceSettings {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        if self.settings_version != WORKSPACE_SETTINGS_VERSION {
            return Err(OperationValidationError::UnsupportedSettingsVersion(
                self.settings_version,
            ));
        }
        validate_id("theme", &self.theme)?;
        validate_id("editor font", &self.editor_font)?;
        validate_id("editor line height", &self.editor_line_height)?;
        validate_setting_text("editor placeholder", &self.editor_placeholder)?;
        for (key, value) in &self.extensions {
            if matches!(
                key.as_str(),
                "noteTemplateIds" | "savedSearches" | "savedTaskFilters"
            ) {
                let maximum = if key == "noteTemplateIds" { 200 } else { 100 };
                let entries = value
                    .as_array()
                    .ok_or(OperationValidationError::InvalidDocument)?;
                if entries.len() > maximum {
                    return Err(OperationValidationError::TooLong {
                        field: "saved preferences",
                        maximum,
                    });
                }
                for entry in entries {
                    let text = entry
                        .as_str()
                        .ok_or(OperationValidationError::InvalidDocument)?;
                    if key == "noteTemplateIds" {
                        validate_id("template note id", text)?;
                    } else {
                        validate_bounded_text("saved search", text, 2048)?;
                        if text.encode_utf16().count() > 512 {
                            return Err(OperationValidationError::TooLong {
                                field: "saved search",
                                maximum: 512,
                            });
                        }
                    }
                }
            }
            if key == "mathMacros" {
                let macros = serde_json::from_value::<BTreeMap<String, String>>(value.clone())
                    .map_err(|_| OperationValidationError::InvalidDocument)?;
                validate_math_macros(&macros)?;
            }
            if key == DATABASE_VIEWS_EXTENSION {
                validate_database_views(value)?;
            }
            validate_setting_key(key)?;
            if SETTINGS_FIELDS.contains(&key.as_str()) {
                return Err(OperationValidationError::SettingFieldCollision { key: key.clone() });
            }
        }
        Ok(())
    }
}

pub(crate) fn validate_database_views(value: &Value) -> Result<(), OperationValidationError> {
    if !value.is_object() {
        return Err(OperationValidationError::InvalidDocument);
    }
    let size = serde_json::to_vec(value)
        .map_err(|_| OperationValidationError::InvalidDocument)?
        .len();
    if size > MAX_DATABASE_VIEWS_BYTES {
        return Err(OperationValidationError::TooLong {
            field: "database layouts",
            maximum: MAX_DATABASE_VIEWS_BYTES,
        });
    }
    Ok(())
}

pub(crate) fn validate_math_macros(
    macros: &BTreeMap<String, String>,
) -> Result<(), OperationValidationError> {
    if macros.len() > 64 {
        return Err(OperationValidationError::TooLong {
            field: "math macros",
            maximum: 64,
        });
    }
    for (name, definition) in macros {
        if name.len() < 2
            || name.len() > 64
            || !name.starts_with('\\')
            || !name[1..].bytes().all(|byte| byte.is_ascii_alphabetic())
        {
            return Err(OperationValidationError::InvalidDocument);
        }
        validate_bounded_text("math macro definition", definition, 4096)?;
    }
    Ok(())
}

pub(crate) fn default_settings_version() -> u16 {
    WORKSPACE_SETTINGS_VERSION
}

pub(crate) fn default_enabled() -> bool {
    true
}

pub(crate) fn default_theme() -> String {
    "midnight".into()
}

pub(crate) fn default_editor_font() -> String {
    "inter".into()
}

pub(crate) fn default_editor_line_height() -> String {
    "comfortable".into()
}

pub(crate) fn default_editor_placeholder() -> String {
    "Start writing...".into()
}
