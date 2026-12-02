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

/// The events of an `.ics` file, ready to import into a calendar.
#[tauri::command]
pub async fn read_calendar_file(
    contents: String,
) -> Result<Vec<skriuw_domain::CalendarEvent>, String> {
    blocking(move || {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(0));
        crate::calendar_files::events_from_file(contents.as_bytes(), now, || {
            uuid::Uuid::new_v4().simple().to_string()
        })
    })
    .await
}

/// One calendar as `.ics` text.
#[tauri::command]
pub async fn write_calendar_file(
    calendar_id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let runtime = workspace_runtime(&state)?;
    blocking(move || {
        let events = runtime
            .storage(move |storage| storage.calendar_events(&calendar_id))
            .map_err(|error| error.to_string())?
            .wait()
            .map_err(|error| error.to_string())?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(0));
        Ok(crate::calendar_files::file_from_events(&name, &events, now))
    })
    .await
}
