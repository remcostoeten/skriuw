//! Workspace-wide state: active note, settings, database views, prompts and import receipts.

use super::nodes::insert_terminal_tombstone;
use super::{misrouted, node_kind, require_changed, require_note};
use crate::error::{backend, json_backend};
use crate::queries::read_settings;
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    DATABASE_VIEWS_EXTENSION, REPLICATED_SETTING_EXTENSIONS, WorkspaceOperation, WorkspacePrompt,
    WorkspaceSettings, merge_database_view,
};
use skriuw_storage::StorageError;
use std::collections::BTreeSet;

pub(super) fn apply_workspace_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
) -> Result<(), StorageError> {
    match operation {
        WorkspaceOperation::RecordProviderImport { receipt } => {
            transaction
                .execute(
                    "INSERT INTO provider_import_receipts \
                     (provider, source_key, source_path, note_id, imported_at, \
                     opened_format_id, opened_file_hash, opened_note_hash) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
                     ON CONFLICT(provider, source_key, source_path) DO UPDATE SET \
                     note_id = excluded.note_id, imported_at = excluded.imported_at, \
                     opened_format_id = excluded.opened_format_id, \
                     opened_file_hash = excluded.opened_file_hash, \
                     opened_note_hash = excluded.opened_note_hash",
                    params![
                        receipt.provider,
                        receipt.source_key,
                        receipt.source_path,
                        receipt.note_id,
                        receipt.imported_at,
                        receipt.opened_file.as_ref().map(|state| &state.format_id),
                        receipt.opened_file.as_ref().map(|state| &state.file_hash),
                        receipt.opened_file.as_ref().map(|state| &state.note_hash)
                    ],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::SetActiveNote { note_id } => {
            if let Some(id) = note_id {
                require_note(transaction, id)?;
            }
            transaction
                .execute(
                    "INSERT INTO app_state(key, value_json) VALUES ('active_note_id', ?1) \
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    [serde_json::to_string(note_id).map_err(json_backend)?],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::UpdateSettings { settings } => {
            let mut settings = settings.clone();
            let stored = read_settings(transaction)?;
            for key in REPLICATED_SETTING_EXTENSIONS {
                match stored.extensions.get(key) {
                    Some(value) => {
                        settings.extensions.insert(key.into(), value.clone());
                    }
                    None => {
                        settings.extensions.remove(key);
                    }
                }
            }
            transaction
                .execute(
                    "INSERT INTO app_state(key, value_json) VALUES ('settings', ?1) \
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    [serde_json::to_string(&settings).map_err(json_backend)?],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::SetMathMacros { macros } => {
            let mut settings = read_settings(transaction)?;
            settings.extensions.insert(
                "mathMacros".into(),
                serde_json::to_value(macros).map_err(json_backend)?,
            );
            transaction
                .execute(
                    "INSERT INTO app_state(key, value_json) VALUES ('settings', ?1) \
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    [serde_json::to_string(&settings).map_err(json_backend)?],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::SetDatabaseView { folder_id, view } => {
            let mut settings = read_settings(transaction)?;
            let folders = database_view_folders(transaction, &settings, folder_id.as_deref())?;
            if let Some(merged) = merge_database_view(
                settings.extensions.get(DATABASE_VIEWS_EXTENSION),
                folder_id.as_deref(),
                view.as_ref(),
                |id| folders.contains(id),
            ) {
                settings
                    .extensions
                    .insert(DATABASE_VIEWS_EXTENSION.into(), merged);
                transaction
                    .execute(
                        "INSERT INTO app_state(key, value_json) VALUES ('settings', ?1) \
                         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                        [serde_json::to_string(&settings).map_err(json_backend)?],
                    )
                    .map_err(backend)?;
            }
        }
        WorkspaceOperation::SetPrompt { prompt } => {
            upsert_prompt(transaction, prompt)?;
        }
        WorkspaceOperation::DeletePrompt { id } => {
            require_changed(
                transaction
                    .execute("DELETE FROM workspace_prompts WHERE id = ?1", [id])
                    .map_err(backend)?,
                id,
            )?;
            insert_terminal_tombstone(transaction, "prompt", id, "", None)?;
        }
        _ => return Err(misrouted()),
    }
    Ok(())
}

/// A prompt shadowing a built-in claims that built-in exclusively. The unique
/// index enforces it, but the collision is reported here so the caller learns
/// which built-in is already customised instead of a bare constraint failure.
fn upsert_prompt(
    transaction: &Transaction<'_>,
    prompt: &WorkspacePrompt,
) -> Result<(), StorageError> {
    if let Some(built_in_id) = &prompt.built_in_id {
        let conflicting = transaction
            .query_row(
                "SELECT id FROM workspace_prompts WHERE built_in_id = ?1 AND id <> ?2",
                params![built_in_id, prompt.id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(backend)?;
        if let Some(conflicting) = conflicting {
            return Err(StorageError::InvalidOperation(format!(
                "built-in prompt {built_in_id} is already customised by prompt {conflicting}"
            )));
        }
    }
    let existing_built_in = transaction
        .query_row(
            "SELECT built_in_id FROM workspace_prompts WHERE id = ?1",
            [&prompt.id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()
        .map_err(backend)?;
    if let Some(existing_built_in) = existing_built_in
        && existing_built_in != prompt.built_in_id
    {
        return Err(StorageError::InvalidOperation(format!(
            "prompt {} cannot change which built-in it shadows",
            prompt.id
        )));
    }
    transaction
        .execute(
            "INSERT INTO workspace_prompts \
             (id, name, system_prompt, input_shape, temperature_millis, max_output_bytes, \
              built_in_id, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) \
             ON CONFLICT(id) DO UPDATE SET \
                name = excluded.name, \
                system_prompt = excluded.system_prompt, \
                input_shape = excluded.input_shape, \
                temperature_millis = excluded.temperature_millis, \
                max_output_bytes = excluded.max_output_bytes, \
                updated_at = excluded.updated_at",
            params![
                prompt.id,
                prompt.name,
                prompt.system_prompt,
                prompt.input_shape.as_str(),
                prompt.parameters.temperature_millis,
                prompt.parameters.max_output_bytes,
                prompt.built_in_id,
                prompt.created_at,
                prompt.updated_at
            ],
        )
        .map_err(backend)?;
    Ok(())
}

/// The scopes a layout merge may keep that still name a folder: the changed
/// scope plus every stored one.
fn database_view_folders(
    transaction: &Transaction<'_>,
    settings: &WorkspaceSettings,
    folder_id: Option<&str>,
) -> Result<BTreeSet<String>, StorageError> {
    let stored = settings
        .extensions
        .get(DATABASE_VIEWS_EXTENSION)
        .and_then(|document| document.get("views"))
        .and_then(serde_json::Value::as_object);
    let candidates = stored
        .into_iter()
        .flat_map(|views| views.keys().map(String::as_str))
        .chain(folder_id);
    let mut folders = BTreeSet::new();
    for id in candidates {
        if node_kind(transaction, id)?.as_deref() == Some("folder") {
            folders.insert(id.to_owned());
        }
    }
    Ok(folders)
}
