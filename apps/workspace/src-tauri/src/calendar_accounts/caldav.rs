use reqwest::{Method, StatusCode, blocking::Client, header::HeaderMap};
use skriuw_calendar_io::{
    CALDAV, CALENDARS_BODY, CaldavPlan, GoogleCalendarWrite, HOME_BODY, ICLOUD_CALDAV,
    PRINCIPAL_BODY, absolute, apply_caldav_edit, caldav_calendar, caldav_events, events_query,
    parse_multistatus, plan_caldav_write,
};
use skriuw_domain::{CalendarConnection, MirrorCalendar, MirrorPage};
use skriuw_runtime::WorkspaceRuntime;
use skriuw_storage::StorageError;

use super::{Account, now_ms, store};

struct Login<'a> {
    user: &'a str,
    password: &'a str,
}

struct Answer {
    status: StatusCode,
    text: String,
    headers: HeaderMap,
}

fn request(
    http: &Client,
    login: &Login<'_>,
    method: &str,
    url: &str,
    depth: Option<&str>,
    body: Option<String>,
    headers: &[(&str, &str)],
) -> Result<Answer, String> {
    let method = Method::from_bytes(method.as_bytes()).map_err(|error| error.to_string())?;
    let mut builder = http
        .request(method, url)
        .basic_auth(login.user, Some(login.password));
    if let Some(depth) = depth {
        builder = builder.header("Depth", depth);
    }
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    if let Some(body) = body {
        let kind = if body.starts_with("BEGIN:VCALENDAR") {
            "text/calendar; charset=utf-8"
        } else {
            "application/xml; charset=utf-8"
        };
        builder = builder.header("Content-Type", kind).body(body);
    }
    let response = builder
        .send()
        .map_err(|error| format!("Apple Calendar could not be reached: {error}"))?;
    let status = response.status();
    let headers = response.headers().clone();
    let text = response.text().map_err(|error| error.to_string())?;
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Err(
            "Apple refused the Apple ID or app-specific password. Make a new app-specific password and connect again."
                .into(),
        );
    }
    Ok(Answer {
        status,
        text,
        headers,
    })
}

fn propfind(
    http: &Client,
    login: &Login<'_>,
    url: &str,
    depth: &str,
    body: &str,
) -> Result<Vec<skriuw_calendar_io::DavResponse>, String> {
    let answer = request(
        http,
        login,
        "PROPFIND",
        url,
        Some(depth),
        Some(body.to_owned()),
        &[],
    )?;
    if answer.status.as_u16() != 207 {
        return Err(format!("Apple Calendar answered {}.", answer.status));
    }
    parse_multistatus(&answer.text)
}

fn first_prop(responses: &[skriuw_calendar_io::DavResponse], name: &str) -> Result<String, String> {
    responses
        .iter()
        .find_map(|response| response.props.get(name).filter(|value| !value.is_empty()))
        .cloned()
        .ok_or_else(|| "Apple Calendar did not say where the calendars are.".to_owned())
}

/// The calendar home of the account, found through its principal.
fn home(http: &Client, login: &Login<'_>) -> Result<String, String> {
    let principal = first_prop(
        &propfind(http, login, ICLOUD_CALDAV, "0", PRINCIPAL_BODY)?,
        "current-user-principal",
    )?;
    let principal = absolute(ICLOUD_CALDAV, &principal);
    let home = first_prop(
        &propfind(http, login, &principal, "0", HOME_BODY)?,
        "calendar-home-set",
    )?;
    Ok(absolute(&principal, &home))
}

pub(super) fn check(http: &Client, user: &str, password: &str) -> Result<(), String> {
    home(http, &Login { user, password }).map(|_| ())
}

fn password_of(connection: &CalendarConnection) -> Result<String, String> {
    Account::of(&connection.id, CALDAV)
        .vault()?
        .get_password()
        .map_err(|_| "The Apple password is missing on this device. Connect again.".into())
}

/// Lists the calendars and pulls each one whose ctag changed since the last
/// pull, in full.
pub(super) fn sync(
    http: &Client,
    runtime: &WorkspaceRuntime,
    connection: &CalendarConnection,
) -> Result<bool, String> {
    let password = password_of(connection)?;
    let login = Login {
        user: &connection.account,
        password: &password,
    };
    let home = home(http, &login)?;
    let listed: Vec<(MirrorCalendar, String)> = propfind(http, &login, &home, "1", CALENDARS_BODY)?
        .iter()
        .filter_map(|response| caldav_calendar(&connection.id, &home, response))
        .collect();
    let calendars: Vec<MirrorCalendar> = listed
        .iter()
        .map(|(calendar, _)| calendar.clone())
        .collect();
    let id = connection.id.clone();
    let now = now_ms();
    let stored = store(runtime, move |storage| {
        storage.replace_mirror_calendars(&id, &calendars, now)?;
        storage.mirror_calendars(&id)
    })?;
    let mut changed = false;
    for calendar in stored {
        let ctag = listed
            .iter()
            .find(|(listed, _)| listed.id == calendar.id)
            .map(|(_, ctag)| ctag.clone())
            .unwrap_or_default();
        if !ctag.is_empty() && calendar.sync_token.as_deref() == Some(ctag.as_str()) {
            continue;
        }
        let answer = request(
            http,
            &login,
            "REPORT",
            &calendar.remote_id,
            Some("1"),
            Some(events_query(now)),
            &[],
        )?;
        if answer.status.as_u16() != 207 {
            return Err(format!("Apple Calendar answered {}.", answer.status));
        }
        let events = parse_multistatus(&answer.text)?
            .iter()
            .filter_map(|response| {
                let data = response.props.get("calendar-data")?;
                Some(caldav_events(
                    &calendar.id,
                    &response.href,
                    response.props.get("getetag").map(String::as_str),
                    data,
                    now,
                ))
            })
            .flatten()
            .collect();
        let page = MirrorPage {
            calendar_id: calendar.id.clone(),
            full: true,
            events,
            removed: Vec::new(),
            sync_token: (!ctag.is_empty()).then_some(ctag),
        };
        store(runtime, move |storage| storage.apply_mirror_page(&page))?;
        changed = true;
    }
    Ok(changed)
}

/// Sends one change: a new file, a deleted one, or an edit made inside the
/// file as the server holds it, guarded by its ETag.
pub(super) fn write(
    http: &Client,
    runtime: &WorkspaceRuntime,
    connection: &CalendarConnection,
    calendar: MirrorCalendar,
    change: GoogleCalendarWrite,
) -> Result<(), String> {
    let password = password_of(connection)?;
    let login = Login {
        user: &connection.account,
        password: &password,
    };
    let uid = format!("{}@skriuw", uuid::Uuid::new_v4().simple());
    let now = now_ms();
    let plan = store(runtime, move |storage| {
        plan_caldav_write(storage, calendar, change, &uid, now)
            .map_err(StorageError::InvalidOperation)
    })?;
    let base = plan.calendar().remote_id.clone();
    let changed_elsewhere =
        "The event changed on another device. Wait for the next sync and try again.";
    match plan {
        CaldavPlan::Create { href, body, .. } => {
            let answer = request(
                http,
                &login,
                "PUT",
                &href,
                None,
                Some(body),
                &[("If-None-Match", "*")],
            )?;
            if !answer.status.is_success() {
                return Err(format!(
                    "Apple Calendar refused the event ({}).",
                    answer.status
                ));
            }
        }
        CaldavPlan::Delete { href, .. } => {
            let answer = request(
                http,
                &login,
                "DELETE",
                &absolute(&base, &href),
                None,
                None,
                &[],
            )?;
            if !answer.status.is_success() && answer.status != StatusCode::NOT_FOUND {
                return Err(format!(
                    "Apple Calendar did not delete it ({}).",
                    answer.status
                ));
            }
        }
        CaldavPlan::Edit { href, edit, .. } => {
            let url = absolute(&base, &href);
            let current = request(http, &login, "GET", &url, None, None, &[])?;
            if current.status == StatusCode::NOT_FOUND {
                return Err("That event is no longer in Apple Calendar.".into());
            }
            if !current.status.is_success() {
                return Err(format!("Apple Calendar answered {}.", current.status));
            }
            let etag = current
                .headers
                .get("etag")
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);
            let callers = vec![
                connection.account.clone(),
                format!("mailto:{}", connection.account),
            ];
            let body = apply_caldav_edit(current.text.as_bytes(), &edit, &callers, now_ms())?;
            let guard: Vec<(&str, &str)> = etag
                .as_deref()
                .map(|etag| vec![("If-Match", etag)])
                .unwrap_or_default();
            let answer = request(http, &login, "PUT", &url, None, Some(body), &guard)?;
            if answer.status == StatusCode::PRECONDITION_FAILED {
                return Err(changed_elsewhere.into());
            }
            if !answer.status.is_success() {
                return Err(format!(
                    "Apple Calendar refused the change ({}).",
                    answer.status
                ));
            }
        }
    }
    Ok(())
}
