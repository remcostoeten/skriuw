mod caldav;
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
    CALDAV, GOOGLE, GOOGLE_API, GRAPH_API, OUTLOOK, OUTLOOK_PREFER, apply_calendar_list,
    apply_events, encode, events_url, outlook_events_url, outlook_missing_masters,
    outlook_sync_token, plan_read, plan_write, provider_of, write_calendar,
};

use self::oauth::{ClientConfig, TokenResponse, client_config, microsoft_client_config};

const VAULT_SERVICE: &str = "dev.skriuw.app";
const POLL: Duration = Duration::from_secs(300);
const MAX_PAGES: usize = 40;

#[derive(Debug)]
enum ApiError {
    Status(StatusCode, String, &'static str),
    Other(String),
}

impl ApiError {
    fn message(&self) -> String {
        match self {
            Self::Status(status, body, name) => {
                let reason = serde_json::from_str::<Value>(body)
                    .ok()
                    .and_then(|value| value["error"]["message"].as_str().map(str::to_owned))
                    .unwrap_or_default();
                format!("{name} answered {status}. {reason}")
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

/// A connected account as the service needs it: where its secret lives and
/// how to talk to it.
#[derive(Debug, Clone)]
struct Account {
    id: String,
    provider: String,
    name: &'static str,
}

impl Account {
    fn of(id: &str, provider: &str) -> Self {
        Self {
            id: id.to_owned(),
            provider: provider.to_owned(),
            name: match provider {
                OUTLOOK => "Outlook",
                CALDAV => "Apple Calendar",
                _ => "Google",
            },
        }
    }

    fn vault(&self) -> Result<Entry, String> {
        let key = match self.provider.as_str() {
            OUTLOOK => format!("outlook-calendar:{}", self.id),
            CALDAV => format!("caldav-calendar:{}", self.id),
            _ => format!("google-calendar:{}", self.id),
        };
        Entry::new(VAULT_SERVICE, &key)
            .map_err(|error| format!("The system key store is unavailable: {error}"))
    }

    fn client(&self) -> Result<ClientConfig, String> {
        if self.provider == OUTLOOK {
            microsoft_client_config()
        } else {
            client_config()
        }
    }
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

fn account_of(runtime: &WorkspaceRuntime, connection_id: &str) -> Result<Account, String> {
    let id = connection_id.to_owned();
    let provider = store(runtime, move |storage| {
        provider_of(storage, &id).map_err(StorageError::InvalidOperation)
    })?;
    Ok(Account::of(connection_id, &provider))
}

#[derive(Default)]
struct Page {
    items: Vec<Value>,
    next_sync_token: Option<String>,
}

/// The calendar accounts of the desktop: Google and Outlook hold access
/// tokens in memory and refresh tokens in the system key store; Apple and
/// other CalDAV accounts keep their app password there.
pub(crate) struct CalendarAccounts {
    http: Client,
    access: Mutex<HashMap<String, (String, Instant)>>,
    syncing: Mutex<()>,
}

impl CalendarAccounts {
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

    fn forget_token(&self, id: &str) -> Result<(), String> {
        self.access
            .lock()
            .map_err(|_| "token cache poisoned".to_owned())?
            .remove(id);
        Ok(())
    }

    fn access_token(&self, account: &Account, fresh: bool) -> Result<String, String> {
        if !fresh
            && let Some((token, until)) = self
                .access
                .lock()
                .map_err(|_| "token cache poisoned".to_owned())?
                .get(&account.id)
            && *until > Instant::now()
        {
            return Ok(token.clone());
        }
        let name = account.name;
        let vault = account.vault()?;
        let refresh = vault
            .get_password()
            .map_err(|_| format!("{name} sign-in is missing on this device. Connect again."))?;
        let client = account.client()?;
        let response = self
            .http
            .post(client.token_url)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(client.refresh_form(&refresh))
            .send()
            .map_err(|error| error.to_string())?;
        if !response.status().is_success() {
            return Err(format!("{name} signed this device out. Connect again."));
        }
        let tokens: TokenResponse = response.json().map_err(|error| error.to_string())?;
        if let Some(rotated) = tokens
            .refresh_token
            .as_deref()
            .filter(|next| *next != refresh)
        {
            let _ = vault.set_password(rotated);
        }
        let lifetime = Duration::from_secs(tokens.expires_in.unwrap_or(3_600).saturating_sub(120));
        self.access
            .lock()
            .map_err(|_| "token cache poisoned".to_owned())?
            .insert(
                account.id.clone(),
                (tokens.access_token.clone(), Instant::now() + lifetime),
            );
        Ok(tokens.access_token)
    }

    fn call(
        &self,
        account: &Account,
        method: Method,
        url: &str,
        body: Option<&Value>,
    ) -> Result<Value, ApiError> {
        for attempt in 0..2 {
            let token = self
                .access_token(account, attempt > 0)
                .map_err(ApiError::Other)?;
            let mut request = self.http.request(method.clone(), url).bearer_auth(token);
            if account.provider == OUTLOOK {
                request =
                    request.header("Prefer", format!("{OUTLOOK_PREFER}, odata.maxpagesize=200"));
            }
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
                return Err(ApiError::Status(status, text, account.name));
            }
            if text.trim().is_empty() {
                return Ok(Value::Null);
            }
            return serde_json::from_str(&text).map_err(|error| ApiError::Other(error.to_string()));
        }
        Err(ApiError::Other(format!(
            "{} refused the sign-in twice.",
            account.name
        )))
    }

    fn pages(&self, account: &Account, url: &str) -> Result<Page, ApiError> {
        let mut page = Page::default();
        let mut token: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let separator = if url.contains('?') { '&' } else { '?' };
            let address = match &token {
                Some(next) => format!("{url}{separator}pageToken={}", encode(next)),
                None => url.to_owned(),
            };
            let value = self.call(account, Method::GET, &address, None)?;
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

    /// Follows Graph's next links. The page keeps the delta link, if any,
    /// as its sync token.
    fn graph_pages(&self, account: &Account, url: &str) -> Result<Page, ApiError> {
        let mut page = Page::default();
        let mut address = url.to_owned();
        for _ in 0..MAX_PAGES * 10 {
            let value = self.call(account, Method::GET, &address, None)?;
            if let Some(items) = value["value"].as_array() {
                page.items.extend(items.iter().cloned());
            }
            if let Some(delta) = value["@odata.deltaLink"].as_str() {
                page.next_sync_token = Some(delta.to_owned());
            }
            match value["@odata.nextLink"].as_str() {
                Some(next) if next.starts_with(GRAPH_API) => address = next.to_owned(),
                _ => return Ok(page),
            }
        }
        Ok(page)
    }

    fn pull_calendar(
        &self,
        runtime: &WorkspaceRuntime,
        account: &Account,
        calendar: &MirrorCalendar,
    ) -> Result<bool, ApiError> {
        if account.provider == OUTLOOK {
            return self.pull_outlook(runtime, account, calendar);
        }
        let incremental = calendar.sync_token.is_some();
        let (page, full) = match self.pages(account, &events_url(calendar, incremental)) {
            Ok(page) => (page, !incremental),
            Err(ApiError::Status(StatusCode::GONE, ..)) => {
                (self.pages(account, &events_url(calendar, false))?, true)
            }
            Err(error) => return Err(error),
        };
        if !full && page.items.is_empty() {
            return Ok(false);
        }
        self.apply(runtime, calendar, full, page.items, page.next_sync_token)?;
        Ok(true)
    }

    fn pull_outlook(
        &self,
        runtime: &WorkspaceRuntime,
        account: &Account,
        calendar: &MirrorCalendar,
    ) -> Result<bool, ApiError> {
        let now = now_ms();
        let (url, incremental) = outlook_events_url(calendar, now);
        let (page, full) = match self.graph_pages(account, &url) {
            Ok(page) => (page, !incremental),
            Err(ApiError::Status(StatusCode::GONE | StatusCode::BAD_REQUEST, ..))
                if incremental =>
            {
                let mut fresh = calendar.clone();
                fresh.sync_token = None;
                (
                    self.graph_pages(account, &outlook_events_url(&fresh, now).0)?,
                    true,
                )
            }
            Err(error) => return Err(error),
        };
        let mut page = page;
        for id in outlook_missing_masters(&page.items) {
            let url = format!("{GRAPH_API}/me/events/{}", encode(&id));
            page.items
                .push(self.call(account, Method::GET, &url, None)?);
        }
        let token = page
            .next_sync_token
            .as_deref()
            .map(|link| outlook_sync_token(calendar, full, link, now));
        let changed = full || !page.items.is_empty();
        self.apply(runtime, calendar, full, page.items, token)?;
        Ok(changed)
    }

    fn apply(
        &self,
        runtime: &WorkspaceRuntime,
        calendar: &MirrorCalendar,
        full: bool,
        items: Vec<Value>,
        token: Option<String>,
    ) -> Result<(), ApiError> {
        let calendar = calendar.clone();
        let now = now_ms();
        store(runtime, move |storage| {
            apply_events(storage, &calendar, full, &items, token, now)
                .map_err(StorageError::InvalidOperation)
        })
        .map_err(ApiError::Other)
    }

    fn sync_connection(
        &self,
        runtime: &WorkspaceRuntime,
        mut connection: CalendarConnection,
    ) -> Result<bool, String> {
        let account = Account::of(&connection.id, &connection.provider);
        let result = if account.provider == CALDAV {
            caldav::sync(&self.http, runtime, &connection).map_err(ApiError::Other)
        } else {
            (|| -> Result<bool, ApiError> {
                let list = if account.provider == OUTLOOK {
                    self.graph_pages(&account, &format!("{GRAPH_API}/me/calendars?$top=100"))?
                } else {
                    self.pages(
                        &account,
                        &format!("{GOOGLE_API}/users/me/calendarList?maxResults=250"),
                    )?
                };
                let id = connection.id.clone();
                let now = now_ms();
                let stored = store(runtime, move |storage| {
                    apply_calendar_list(storage, &id, &list.items, now)
                        .map_err(StorageError::InvalidOperation)
                })
                .map_err(ApiError::Other)?;
                let mut changed = false;
                for calendar in &stored {
                    changed |= self.pull_calendar(runtime, &account, calendar)?;
                }
                Ok(changed)
            })()
        };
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

    fn save_new(
        &self,
        runtime: &WorkspaceRuntime,
        provider: &str,
        address: &str,
        secret: &str,
    ) -> Result<CalendarConnection, String> {
        let existing = store(runtime, |storage| storage.calendar_connections())?
            .into_iter()
            .find(|connection| connection.account == address && connection.provider == provider);
        let connection = existing.unwrap_or_else(|| CalendarConnection {
            id: uuid::Uuid::new_v4().simple().to_string(),
            provider: provider.into(),
            account: address.to_owned(),
            created_at: now_ms(),
            last_synced_at: None,
            last_error: None,
        });
        Account::of(&connection.id, provider)
            .vault()?
            .set_password(secret)
            .map_err(|error| format!("The system key store refused the sign-in: {error}"))?;
        self.forget_token(&connection.id)?;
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

    /// Signs in to Google or Microsoft in the browser and pulls the
    /// account's calendars.
    pub(crate) fn connect(
        &self,
        runtime: &WorkspaceRuntime,
        provider: &str,
        open: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<CalendarConnection, String> {
        let provider = if provider == OUTLOOK { OUTLOOK } else { GOOGLE };
        let account = Account::of("", provider);
        let client = account.client()?;
        let authorized = oauth::authorize(&self.http, &client, open)?;
        let refresh = authorized.tokens.refresh_token.clone().ok_or_else(|| {
            format!(
                "{} gave no lasting access. Remove Skriuw from your account and connect again.",
                account.name
            )
        })?;
        self.save_new(runtime, provider, &authorized.email, &refresh)
    }

    /// Checks an Apple ID and app-specific password against iCloud, keeps
    /// the password in the system key store and pulls the calendars.
    pub(crate) fn connect_caldav(
        &self,
        runtime: &WorkspaceRuntime,
        address: &str,
        password: &str,
    ) -> Result<CalendarConnection, String> {
        let address = address.trim();
        let password: String = password.chars().filter(|c| !c.is_whitespace()).collect();
        if address.is_empty() || password.is_empty() {
            return Err("Fill in your Apple ID and an app-specific password.".into());
        }
        caldav::check(&self.http, address, &password)?;
        self.save_new(runtime, CALDAV, address, &password)
    }

    pub(crate) fn disconnect(&self, runtime: &WorkspaceRuntime, id: &str) -> Result<(), String> {
        if let Ok(entry) = account_of(runtime, id).and_then(|account| account.vault()) {
            let _ = entry.delete_credential();
        }
        self.forget_token(id)?;
        let id = id.to_owned();
        store(runtime, move |storage| {
            storage.delete_calendar_connection(&id)
        })
    }

    /// Sends one change to the account, then pulls its calendar again.
    pub(crate) fn write(
        &self,
        runtime: &WorkspaceRuntime,
        change: GoogleCalendarWrite,
    ) -> Result<(), String> {
        let probe = change.clone();
        let calendar = store(runtime, move |storage| {
            write_calendar(storage, &probe).map_err(StorageError::InvalidOperation)
        })?;
        let account = account_of(runtime, &calendar.connection_id)?;
        if account.provider == CALDAV {
            let connection = store(runtime, |storage| storage.calendar_connections())?
                .into_iter()
                .find(|connection| connection.id == account.id)
                .ok_or("That account is no longer connected.")?;
            caldav::write(&self.http, runtime, &connection, calendar, change)?;
            let _guard = self
                .syncing
                .lock()
                .map_err(|_| "calendar sync lock poisoned".to_owned())?;
            let _ = self.sync_connection(runtime, connection);
            return Ok(());
        }
        let plan = store(runtime, move |storage| {
            plan_write(storage, change).map_err(StorageError::InvalidOperation)
        })?;
        let method =
            Method::from_bytes(plan.method.as_bytes()).map_err(|error| error.to_string())?;
        match self.call(&account, method.clone(), &plan.url, plan.body.as_ref()) {
            Ok(_) => {}
            Err(ApiError::Status(StatusCode::GONE | StatusCode::NOT_FOUND, ..))
                if method == Method::DELETE => {}
            Err(error) => return Err(error.message()),
        }
        let _guard = self
            .syncing
            .lock()
            .map_err(|_| "calendar sync lock poisoned".to_owned())?;
        self.pull_calendar(runtime, &account, &plan.calendar)
            .map_err(|error| error.message())?;
        if let Some(destination) = &plan.also_pull {
            self.pull_calendar(runtime, &account, destination)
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
        let account = account_of(runtime, &plan.calendar.connection_id)?;
        self.call(&account, Method::GET, &plan.url, None)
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
            .name("skriuw-calendar-accounts".into())
            .spawn(move || {
                loop {
                    if let Some(runtime) = runtime() {
                        match service.sync_all(&runtime) {
                            Ok(true) => changed(),
                            Ok(false) => {}
                            Err(error) => eprintln!("calendar account sync failed: {error}"),
                        }
                    }
                    std::thread::sleep(POLL);
                }
            });
        if let Err(error) = spawned {
            eprintln!("calendar account sync could not start: {error}");
        }
    }
}
