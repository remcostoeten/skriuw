mod oauth;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use keyring::Entry;
use reqwest::{Method, StatusCode, blocking::Client};
use serde_json::Value;
use skriuw_domain::{CalendarConnection, MirrorCalendar};
use skriuw_runtime::WorkspaceRuntime;
use skriuw_storage::{StorageError, WorkspaceStorage};

pub(crate) use skriuw_calendar_io::GoogleCalendarWrite;
use skriuw_calendar_io::{
    GOOGLE_API, apply_calendar_list, apply_events, encode, events_url, plan_read, plan_write,
};

use self::oauth::{TOKEN_URL, TokenResponse, client_config, form};

const VAULT_SERVICE: &str = "dev.skriuw.app";
const POLL: Duration = Duration::from_secs(300);
const MAX_PAGES: usize = 40;

#[derive(Debug)]
enum ApiError {
    Status(StatusCode, String),
    Other(String),
}

impl ApiError {
    fn message(&self) -> String {
        match self {
            Self::Status(status, body) => {
                let reason = serde_json::from_str::<Value>(body)
                    .ok()
                    .and_then(|value| value["error"]["message"].as_str().map(str::to_owned))
                    .unwrap_or_default();
                format!("Google answered {status}. {reason}")
                    .trim()
                    .to_owned()
            }
            Self::Other(message) => message.clone(),
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX)
        })
}

fn vault(connection_id: &str) -> Result<Entry, String> {
    Entry::new(VAULT_SERVICE, &format!("google-calendar:{connection_id}"))
        .map_err(|error| format!("The system key store is unavailable: {error}"))
}

fn store<T: Send + 'static>(
    runtime: &WorkspaceRuntime,
    call: impl FnOnce(&dyn WorkspaceStorage) -> Result<T, StorageError> + Send + 'static,
) -> Result<T, String> {
    runtime
        .storage(call)
        .map_err(|error| error.to_string())?
        .wait()
        .map_err(|error| error.to_string())
}

#[derive(Default)]
struct Page {
    items: Vec<Value>,
    next_sync_token: Option<String>,
}

/// Google Calendar for the desktop: one service per app, holding access
/// tokens in memory and refresh tokens in the system key store.
pub(crate) struct GoogleCalendar {
    http: Client,
    access: Mutex<HashMap<String, (String, Instant)>>,
    syncing: Mutex<()>,
}

impl GoogleCalendar {
    pub(crate) fn new() -> Self {
        Self {
            http: Client::builder()
                .timeout(Duration::from_secs(30))
                .build()
                .unwrap_or_else(|_| Client::new()),
            access: Mutex::new(HashMap::new()),
            syncing: Mutex::new(()),
        }
    }

    fn access_token(&self, connection_id: &str, fresh: bool) -> Result<String, String> {
        if !fresh
            && let Some((token, until)) = self
                .access
                .lock()
                .map_err(|_| "token cache poisoned".to_owned())?
                .get(connection_id)
            && *until > Instant::now()
        {
            return Ok(token.clone());
        }
        let refresh = vault(connection_id)?
            .get_password()
            .map_err(|_| "Google sign-in is missing on this device. Connect again.".to_owned())?;
        let client = client_config()?;
        let response = self
            .http
            .post(TOKEN_URL)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(form(&[
                ("client_id", &client.id),
                ("client_secret", &client.secret),
                ("refresh_token", &refresh),
                ("grant_type", "refresh_token"),
            ]))
            .send()
            .map_err(|error| error.to_string())?;
        if !response.status().is_success() {
            return Err("Google signed this device out. Connect again.".into());
        }
        let tokens: TokenResponse = response.json().map_err(|error| error.to_string())?;
        let lifetime = Duration::from_secs(tokens.expires_in.unwrap_or(3_600).saturating_sub(120));
        self.access
            .lock()
            .map_err(|_| "token cache poisoned".to_owned())?
            .insert(
                connection_id.to_owned(),
                (tokens.access_token.clone(), Instant::now() + lifetime),
            );
        Ok(tokens.access_token)
    }

    fn call(
        &self,
        connection_id: &str,
        method: Method,
        url: &str,
        body: Option<&Value>,
    ) -> Result<Value, ApiError> {
        for attempt in 0..2 {
            let token = self
                .access_token(connection_id, attempt > 0)
                .map_err(ApiError::Other)?;
            let mut request = self.http.request(method.clone(), url).bearer_auth(token);
            if let Some(body) = body {
                request = request.json(body);
            }
            let response = request
                .send()
                .map_err(|error| ApiError::Other(error.to_string()))?;
            let status = response.status();
            if status == StatusCode::UNAUTHORIZED && attempt == 0 {
                continue;
            }
            let text = response
                .text()
                .map_err(|error| ApiError::Other(error.to_string()))?;
            if !status.is_success() {
                return Err(ApiError::Status(status, text));
            }
            if text.trim().is_empty() {
                return Ok(Value::Null);
            }
            return serde_json::from_str(&text).map_err(|error| ApiError::Other(error.to_string()));
        }
        Err(ApiError::Other("Google refused the sign-in twice.".into()))
    }

    fn pages(&self, connection_id: &str, url: &str) -> Result<Page, ApiError> {
        let mut page = Page::default();
        let mut token: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let separator = if url.contains('?') { '&' } else { '?' };
            let address = match &token {
                Some(next) => format!("{url}{separator}pageToken={}", encode(next)),
                None => url.to_owned(),
            };
            let value = self.call(connection_id, Method::GET, &address, None)?;
            if let Some(items) = value["items"].as_array() {
                page.items.extend(items.iter().cloned());
            }
            if let Some(sync) = value["nextSyncToken"].as_str() {
                page.next_sync_token = Some(sync.to_owned());
            }
            match value["nextPageToken"].as_str() {
                Some(next) => token = Some(next.to_owned()),
                None => return Ok(page),
            }
        }
        Ok(page)
    }

    fn pull_calendar(
        &self,
        runtime: &WorkspaceRuntime,
        calendar: &MirrorCalendar,
    ) -> Result<bool, ApiError> {
        let incremental = calendar.sync_token.is_some();
        let (page, full) =
            match self.pages(&calendar.connection_id, &events_url(calendar, incremental)) {
                Ok(page) => (page, !incremental),
                Err(ApiError::Status(StatusCode::GONE, _)) => (
                    self.pages(&calendar.connection_id, &events_url(calendar, false))?,
                    true,
                ),
                Err(error) => return Err(error),
            };
        if !full && page.items.is_empty() {
            return Ok(false);
        }
        let calendar = calendar.clone();
        let now = now_ms();
        store(runtime, move |storage| {
            apply_events(
                storage,
                &calendar,
                full,
                &page.items,
                page.next_sync_token,
                now,
            )
            .map_err(StorageError::InvalidOperation)
        })
        .map_err(ApiError::Other)?;
        Ok(true)
    }

    fn sync_connection(
        &self,
        runtime: &WorkspaceRuntime,
        mut connection: CalendarConnection,
    ) -> Result<bool, String> {
        let result = (|| -> Result<bool, ApiError> {
            let list = self.pages(
                &connection.id,
                &format!("{GOOGLE_API}/users/me/calendarList?maxResults=250"),
            )?;
            let id = connection.id.clone();
            let now = now_ms();
            let stored = store(runtime, move |storage| {
                apply_calendar_list(storage, &id, &list.items, now)
                    .map_err(StorageError::InvalidOperation)
            })
            .map_err(ApiError::Other)?;
            let mut changed = false;
            for calendar in &stored {
                changed |= self.pull_calendar(runtime, calendar)?;
            }
            Ok(changed)
        })();
        match &result {
            Ok(_) => {
                connection.last_synced_at = Some(now_ms());
                connection.last_error = None;
            }
            Err(error) => connection.last_error = Some(error.message()),
        }
        let saved = connection.clone();
        store(runtime, move |storage| {
            storage.save_calendar_connection(&saved)
        })?;
        result.map_err(|error| error.message())
    }

    /// Pulls every connected account. Returns whether any calendar changed.
    pub(crate) fn sync_all(&self, runtime: &WorkspaceRuntime) -> Result<bool, String> {
        let _guard = self
            .syncing
            .lock()
            .map_err(|_| "calendar sync lock poisoned".to_owned())?;
        let connections = store(runtime, |storage| storage.calendar_connections())?;
        let mut changed = false;
        let mut failure = None;
        for connection in connections {
            match self.sync_connection(runtime, connection) {
                Ok(any) => changed |= any,
                Err(error) => failure = Some(error),
            }
        }
        match failure {
            Some(error) if !changed => Err(error),
            _ => Ok(changed),
        }
    }

    pub(crate) fn connect(
        &self,
        runtime: &WorkspaceRuntime,
        open: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<CalendarConnection, String> {
        let client = client_config()?;
        let authorized = oauth::authorize(&self.http, &client, open)?;
        let refresh = authorized
            .tokens
            .refresh_token
            .clone()
            .ok_or("Google gave no lasting access. Remove Skriuw from your Google account and connect again.")?;
        let existing = store(runtime, |storage| storage.calendar_connections())?
            .into_iter()
            .find(|connection| connection.account == authorized.email);
        let connection = existing.unwrap_or_else(|| CalendarConnection {
            id: uuid::Uuid::new_v4().simple().to_string(),
            provider: "google".into(),
            account: authorized.email.clone(),
            created_at: now_ms(),
            last_synced_at: None,
            last_error: None,
        });
        vault(&connection.id)?
            .set_password(&refresh)
            .map_err(|error| format!("The system key store refused the sign-in: {error}"))?;
        self.access
            .lock()
            .map_err(|_| "token cache poisoned".to_owned())?
            .remove(&connection.id);
        let saved = connection.clone();
        store(runtime, move |storage| {
            storage.save_calendar_connection(&saved)
        })?;
        let _guard = self
            .syncing
            .lock()
            .map_err(|_| "calendar sync lock poisoned".to_owned())?;
        let _ = self.sync_connection(runtime, connection.clone());
        Ok(connection)
    }

    pub(crate) fn disconnect(&self, runtime: &WorkspaceRuntime, id: &str) -> Result<(), String> {
        if let Ok(entry) = vault(id) {
            let _ = entry.delete_credential();
        }
        self.access
            .lock()
            .map_err(|_| "token cache poisoned".to_owned())?
            .remove(id);
        let id = id.to_owned();
        store(runtime, move |storage| {
            storage.delete_calendar_connection(&id)
        })
    }

    /// Sends one change to Google, then pulls its calendar again.
    pub(crate) fn write(
        &self,
        runtime: &WorkspaceRuntime,
        change: GoogleCalendarWrite,
    ) -> Result<(), String> {
        let plan = store(runtime, move |storage| {
            plan_write(storage, change).map_err(StorageError::InvalidOperation)
        })?;
        let method =
            Method::from_bytes(plan.method.as_bytes()).map_err(|error| error.to_string())?;
        match self.call(
            &plan.calendar.connection_id,
            method.clone(),
            &plan.url,
            plan.body.as_ref(),
        ) {
            Ok(_) => {}
            Err(ApiError::Status(StatusCode::GONE | StatusCode::NOT_FOUND, _))
                if method == Method::DELETE => {}
            Err(error) => return Err(error.message()),
        }
        let _guard = self
            .syncing
            .lock()
            .map_err(|_| "calendar sync lock poisoned".to_owned())?;
        self.pull_calendar(runtime, &plan.calendar)
            .map_err(|error| error.message())?;
        if let Some(destination) = &plan.also_pull {
            self.pull_calendar(runtime, destination)
                .map_err(|error| error.message())?;
        }
        Ok(())
    }

    /// One event as Google stores it, read live for its guests and visibility.
    pub(crate) fn event(
        &self,
        runtime: &WorkspaceRuntime,
        event_id: String,
    ) -> Result<Value, String> {
        let plan = store(runtime, move |storage| {
            plan_read(storage, &event_id).map_err(StorageError::InvalidOperation)
        })?;
        self.call(&plan.calendar.connection_id, Method::GET, &plan.url, None)
            .map_err(|error| error.message())
    }

    /// Pulls every few minutes and reports each pull that changed something.
    pub(crate) fn start(
        self: &Arc<Self>,
        runtime: impl Fn() -> Option<WorkspaceRuntime> + Send + 'static,
        changed: impl Fn() + Send + 'static,
    ) {
        let service = Arc::clone(self);
        let spawned = std::thread::Builder::new()
            .name("skriuw-google-calendar".into())
            .spawn(move || {
                loop {
                    if let Some(runtime) = runtime() {
                        match service.sync_all(&runtime) {
                            Ok(true) => changed(),
                            Ok(false) => {}
                            Err(error) => eprintln!("google calendar sync failed: {error}"),
                        }
                    }
                    std::thread::sleep(POLL);
                }
            });
        if let Err(error) = spawned {
            eprintln!("google calendar sync could not start: {error}");
        }
    }
}
