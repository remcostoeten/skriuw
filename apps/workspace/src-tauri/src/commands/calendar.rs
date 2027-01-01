use skriuw_domain::CalendarConnection;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::{
    SYNC_WORKSPACE_CHANGED_EVENT,
    calendar_accounts::GoogleCalendarWrite,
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

/// Signs in to Google or Microsoft in the browser and pulls the account's
/// calendars.
#[tauri::command]
pub async fn google_calendar_connect(
    provider: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CalendarConnection, String> {
    let runtime = workspace_runtime(&state)?;
    let calendars = state.calendars.clone();
    let opener = app.clone();
    let provider = provider.unwrap_or_else(|| "google".into());
    let connection = blocking(move || {
        calendars.connect(&runtime, &provider, |url| {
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

/// Connects an Apple ID with an app-specific password over CalDAV.
#[tauri::command]
pub async fn caldav_calendar_connect(
    account: String,
    password: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CalendarConnection, String> {
    let runtime = workspace_runtime(&state)?;
    let calendars = state.calendars.clone();
    let connection =
        blocking(move || calendars.connect_caldav(&runtime, &account, &password)).await?;
    publish_calendar_change(&app);
    Ok(connection)
}

/// Subscribes to a calendar link, read-only.
#[tauri::command]
pub async fn ics_calendar_connect(
    url: String,
    name: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CalendarConnection, String> {
    let runtime = workspace_runtime(&state)?;
    let calendars = state.calendars.clone();
    let connection =
        blocking(move || calendars.connect_ics(&runtime, &url, name.as_deref())).await?;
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
    let calendars = state.calendars.clone();
    blocking(move || calendars.disconnect(&runtime, &id)).await?;
    publish_calendar_change(&app);
    Ok(())
}

#[tauri::command]
pub async fn google_calendar_sync(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let runtime = workspace_runtime(&state)?;
    let calendars = state.calendars.clone();
    let changed = blocking(move || calendars.sync_all(&runtime)).await?;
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
    let calendars = state.calendars.clone();
    blocking(move || calendars.write(&runtime, change)).await?;
    publish_calendar_change(&app);
    Ok(())
}

/// One Google event as Google stores it, with its organizer and guests.
#[tauri::command]
pub async fn google_calendar_event(
    event_id: String,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let runtime = workspace_runtime(&state)?;
    let calendars = state.calendars.clone();
    blocking(move || calendars.event(&runtime, event_id)).await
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
        skriuw_calendar_io::events_from_file(contents.as_bytes(), now, || {
            uuid::Uuid::new_v4().simple().to_string()
        })
    })
    .await
}

/// The split of a series at one of its dates, with `tail` starting there.
#[tauri::command]
pub async fn plan_calendar_split(
    series_id: String,
    at: String,
    tail: skriuw_domain::CalendarEvent,
    state: State<'_, AppState>,
) -> Result<skriuw_domain::SplitCalendarSeries, String> {
    let runtime = workspace_runtime(&state)?;
    blocking(move || {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(0));
        runtime
            .storage(move |storage| {
                Ok(skriuw_calendar_io::plan_split(
                    storage, &series_id, &at, tail, now,
                ))
            })
            .map_err(|error| error.to_string())?
            .wait()
            .map_err(|error| error.to_string())?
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
        Ok(skriuw_calendar_io::file_from_events(&name, &events, now))
    })
    .await
}
