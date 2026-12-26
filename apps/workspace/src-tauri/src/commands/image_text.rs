use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::image_text::pending_count;
use crate::state::{AppState, workspace_runtime};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageTextStatus {
    enabled: bool,
    pending: usize,
}

#[tauri::command]
pub async fn image_text_status(state: State<'_, AppState>) -> Result<ImageTextStatus, String> {
    let indexer = Arc::clone(&state.image_text);
    let runtime = workspace_runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<ImageTextStatus, String> {
        let enabled = indexer.enabled();
        Ok(ImageTextStatus {
            enabled,
            pending: if enabled { pending_count(&runtime)? } else { 0 },
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn set_image_text_search(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let indexer = Arc::clone(&state.image_text);
    let runtime = workspace_runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        if enabled {
            indexer.enable()
        } else {
            indexer.disable(&runtime)
        }
    })
    .await
    .map_err(|error| error.to_string())?
}
