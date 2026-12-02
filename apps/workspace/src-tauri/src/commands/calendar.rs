use skriuw_domain::CalendarConnection;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::{
    SYNC_WORKSPACE_CHANGED_EVENT,
    google_calendar::GoogleCalendarWrite,
    state::{AppState, workspace_runtime},
};

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn publish_calendar_change(app: &AppHandle) {
    let change = skriuw_sync::RemoteChangeSet {
        calendar_changed: true,
        ..Default::default()
    };
    if let Err(error) = app.emit(SYNC_WORKSPACE_CHANGED_EVENT, change) {
        eprintln!("calendar change publication failed: {error}");
    }
}

#[tauri::command]
pub async fn google_calendar_connections(
    state: State<'_, AppState>,
) -> Result<Vec<CalendarConnection>, String> {
    let runtime = workspace_runtime(&state)?;
    blocking(move || {
        runtime
            .storage(|storage| storage.calendar_connections())
            .map_err(|error| error.to_string())?
            .wait()
            .map_err(|error| error.to_string())
    })
    .await
}

/// Signs in to Google in the browser and pulls the account's calendars.
#[tauri::command]
pub async fn google_calendar_connect(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CalendarConnection, String> {
    let runtime = workspace_runtime(&state)?;
    let google = state.google.clone();
    let opener = app.clone();
    let connection = blocking(move || {
        google.connect(&runtime, |url| {
            opener
                .opener()
                .open_url(url, None::<&str>)
                .map_err(|error| error.to_string())
        })
    })
    .await?;
    publish_calendar_change(&app);
    Ok(connection)
}

#[tauri::command]
pub async fn google_calendar_disconnect(
    id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let runtime = workspace_runtime(&state)?;
    let google = state.google.clone();
    blocking(move || google.disconnect(&runtime, &id)).await?;
    publish_calendar_change(&app);
    Ok(())
}

#[tauri::command]
pub async fn google_calendar_sync(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let runtime = workspace_runtime(&state)?;
    let google = state.google.clone();
    let changed = blocking(move || google.sync_all(&runtime)).await?;
    if changed {
        publish_calendar_change(&app);
    }
    Ok(())
}

#[tauri::command]
pub async fn google_calendar_write(
    change: GoogleCalendarWrite,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let runtime = workspace_runtime(&state)?;
    let google = state.google.clone();
    blocking(move || google.write(&runtime, change)).await?;
    publish_calendar_change(&app);
    Ok(())
}
