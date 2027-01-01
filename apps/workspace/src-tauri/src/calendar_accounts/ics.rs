use std::{
    io::Read,
    time::{Duration, Instant},
};

use reqwest::{
    StatusCode, Url,
    blocking::Client,
    header::{ETAG, HeaderMap, HeaderName, IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED},
    redirect::Policy,
};
use sha2::{Digest, Sha256};
use skriuw_calendar_io::{ICS, calendar_local_id, feed_events, feed_name};
use skriuw_domain::{CalendarConnection, MirrorCalendar, MirrorPage};
use skriuw_runtime::WorkspaceRuntime;

use super::{Account, now_ms, store};

const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_BYTES: u64 = 10 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
/// Stands in for the remote id of the one calendar a link holds. The link
/// itself is a secret and stays out of the database.
const REMOTE_ID: &str = "link";

const NO_ANSWER: &str = "The calendar link could not be reached. Check your connection.";
const TOO_SLOW: &str = "The calendar link took too long to answer.";
const TOO_LARGE: &str = "The calendar behind this link is too large.";
const NOT_A_CALENDAR: &str = "This link does not lead to a calendar.";
const REFUSED: &str = "This calendar link no longer works. Ask for a new one.";
const BAD_REDIRECT: &str = "The calendar link leads to an address Skriuw does not open.";

/// What is remembered of the last pull: a hash of the calendar, and the
/// headers that let the server answer that nothing changed.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Version {
    hash: String,
    etag: String,
    modified: String,
}

impl Version {
    fn of(ics: &str, headers: &HeaderMap) -> Self {
        let text = |name: HeaderName| {
            headers
                .get(name)
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default()
                .to_owned()
        };
        Self {
            hash: content_hash(ics),
            etag: text(ETAG),
            modified: text(LAST_MODIFIED),
        }
    }

    fn from_token(token: &str) -> Self {
        let mut parts = token.split('\n').map(str::to_owned);
        Self {
            hash: parts.next().unwrap_or_default(),
            etag: parts.next().unwrap_or_default(),
            modified: parts.next().unwrap_or_default(),
        }
    }

    fn token(&self) -> String {
        format!("{}\n{}\n{}", self.hash, self.etag, self.modified)
    }

    fn conditions(&self) -> Vec<(HeaderName, &str)> {
        [
            (IF_NONE_MATCH, self.etag.as_str()),
            (IF_MODIFIED_SINCE, self.modified.as_str()),
        ]
        .into_iter()
        .filter(|(_, value)| !value.is_empty())
        .collect()
    }
}

/// A hash of the calendar without its DTSTAMP lines, which Exchange renews
/// on every request.
fn content_hash(ics: &str) -> String {
    let mut digest = Sha256::new();
    for line in ics.lines().filter(|line| {
        !line
            .get(..7)
            .is_some_and(|name| name.eq_ignore_ascii_case("DTSTAMP"))
    }) {
        digest.update(line.as_bytes());
        digest.update(b"\n");
    }
    digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[derive(Debug)]
pub(super) struct Feed {
    ics: String,
    version: Version,
}

/// Whether a link may be fetched, or a redirect followed: https only, no
/// sign-in inside the address, and a limited number of hops.
fn may_open(url: &Url, hops: usize) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && hops <= MAX_REDIRECTS
}

/// The Referer header is off because it would hand the link to the host a
/// redirect leads to.
fn client() -> Result<Client, String> {
    Client::builder()
        .https_only(true)
        .referer(false)
        .user_agent("Skriuw")
        .redirect(Policy::custom(|attempt| {
            if may_open(attempt.url(), attempt.previous().len()) {
                attempt.follow()
            } else {
                attempt.error(BAD_REDIRECT)
            }
        }))
        .build()
        .map_err(|_| NO_ANSWER.to_owned())
}

/// A request error in fixed words, since its own text holds the link.
fn failure(error: &reqwest::Error) -> String {
    if error.is_redirect() {
        BAD_REDIRECT
    } else if error.is_timeout() {
        TOO_SLOW
    } else {
        NO_ANSWER
    }
    .to_owned()
}

/// Every 4xx means a dead link, since Exchange answers one with 417, except
/// the two that ask to come back later.
fn refusal(status: StatusCode) -> String {
    match status {
        StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS => {
            format!("The calendar link answered {status}.")
        }
        _ if status.is_client_error() => REFUSED.into(),
        _ => format!("The calendar link answered {status}."),
    }
}

/// `message`, unless it quotes the link or another address.
fn without_link(message: String, link: &str) -> String {
    if message.contains("://") || (!link.is_empty() && message.contains(link)) {
        NOT_A_CALENDAR.to_owned()
    } else {
        message
    }
}

fn read_capped(mut body: impl Read, until: Instant) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    let mut chunk = [0_u8; 16 * 1024];
    loop {
        let read = body.read(&mut chunk).map_err(|_| {
            if Instant::now() >= until {
                TOO_SLOW.to_owned()
            } else {
                NO_ANSWER.to_owned()
            }
        })?;
        if read == 0 {
            return Ok(bytes);
        }
        bytes.extend_from_slice(&chunk[..read]);
        if bytes.len() as u64 > MAX_BYTES {
            return Err(TOO_LARGE.into());
        }
        if Instant::now() > until {
            return Err(TOO_SLOW.into());
        }
    }
}

fn calendar_text(bytes: &[u8]) -> Result<String, String> {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim_start_matches('\u{feff}').trim_start();
    if text
        .get(..15)
        .is_some_and(|start| start.eq_ignore_ascii_case("BEGIN:VCALENDAR"))
    {
        Ok(text.to_owned())
    } else {
        Err(NOT_A_CALENDAR.into())
    }
}

/// Fetches a link for the first time.
pub(super) fn fetch_new(link: &str) -> Result<Feed, String> {
    fetch(link, None)?.ok_or_else(|| NOT_A_CALENDAR.to_owned())
}

/// Fetches the link, or `None` when the server says that nothing changed
/// since `known`.
fn fetch(link: &str, known: Option<&Version>) -> Result<Option<Feed>, String> {
    let until = Instant::now() + TIMEOUT;
    let url = Url::parse(link).map_err(|_| NOT_A_CALENDAR.to_owned())?;
    if !may_open(&url, 0) {
        return Err("Only https calendar links without a sign-in in them work.".into());
    }
    // Only a timeout on the request itself also covers its redirects and body.
    let mut request = client()?
        .get(url)
        .timeout(TIMEOUT)
        .header("Accept", "text/calendar, */*");
    for (name, value) in known.map(Version::conditions).unwrap_or_default() {
        request = request.header(name, value);
    }
    let response = request.send().map_err(|error| failure(&error))?;
    let status = response.status();
    if status == StatusCode::NOT_MODIFIED && known.is_some() {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(refusal(status));
    }
    let headers = response.headers().clone();
    let ics = calendar_text(&read_capped(response, until)?)?;
    let version = Version::of(&ics, &headers);
    Ok(Some(Feed { ics, version }))
}

/// The name a fetched link goes by: the given one, the one in the file, or
/// its host.
pub(super) fn name_of(feed: &Feed, given: Option<&str>, link: &str) -> String {
    display_name(given, feed_name(&feed.ics).as_deref(), link)
}

/// A name that looks like an address is passed over, because it may be the
/// link itself.
fn display_name(given: Option<&str>, own: Option<&str>, link: &str) -> String {
    let bare = link.split_once("://").map_or(link, |(_, rest)| rest);
    [given, own]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|name| !name.is_empty() && !name.contains("://") && !name.contains(bare))
        .map(str::to_owned)
        .or_else(|| Some(Url::parse(link).ok()?.host_str()?.to_owned()))
        .unwrap_or_else(|| "Calendar".into())
}

/// `name`, with a number behind it when another calendar link has it already.
pub(super) fn free_name(name: &str, taken: &[String]) -> String {
    let free = |candidate: &str| !taken.iter().any(|other| other == candidate);
    if free(name) {
        return name.to_owned();
    }
    (2..)
        .map(|number| format!("{name} {number}"))
        .find(|candidate| free(candidate))
        .unwrap_or_else(|| name.to_owned())
}

/// The link of a connection, from the system key store.
pub(super) fn link_of(connection: &CalendarConnection) -> Result<String, String> {
    Account::of(&connection.id, ICS)
        .vault()?
        .get_password()
        .map_err(|_| "The calendar link is missing on this device. Add it again.".into())
}

fn calendar_of(connection: &CalendarConnection) -> MirrorCalendar {
    MirrorCalendar {
        id: calendar_local_id(&connection.id, REMOTE_ID),
        connection_id: connection.id.clone(),
        remote_id: REMOTE_ID.into(),
        name: connection.account.clone(),
        color: "teal".into(),
        access: "reader".into(),
        default_zone: "UTC".into(),
        sync_token: None,
    }
}

/// The connection to reuse for a link that is added again, from every link
/// connection with its stored link: the one that holds this link, or the one
/// with this name when its own link is gone or refused. A passing error does
/// not count, since that link may work again.
pub(super) fn reusable(
    connections: &[(CalendarConnection, Option<String>)],
    link: &str,
    name: &str,
) -> Option<CalendarConnection> {
    let same = |(_, stored): &&(_, Option<String>)| stored.as_deref() == Some(link);
    let broken = |(connection, stored): &&(CalendarConnection, Option<String>)| {
        connection.account == name
            && (stored.is_none() || connection.last_error.as_deref() == Some(REFUSED))
    };
    connections
        .iter()
        .find(same)
        .or_else(|| connections.iter().find(broken))
        .map(|(connection, _)| connection.clone())
}

/// Reads the events of a fetched link for the calendar of a connection.
pub(super) fn read(
    connection: &CalendarConnection,
    link: &str,
    feed: &Feed,
) -> Result<MirrorPage, String> {
    let calendar_id = calendar_of(connection).id;
    let etag = Some(feed.version.etag.as_str()).filter(|etag| !etag.is_empty());
    let events = feed_events(&calendar_id, &feed.ics, etag, now_ms())
        .map_err(|error| without_link(error, link))?;
    Ok(MirrorPage {
        calendar_id,
        full: true,
        events,
        removed: Vec::new(),
        sync_token: Some(feed.version.token()),
    })
}

fn stored_calendar(
    runtime: &WorkspaceRuntime,
    connection: &CalendarConnection,
) -> Result<Option<MirrorCalendar>, String> {
    let connection_id = connection.id.clone();
    let id = calendar_of(connection).id;
    Ok(store(runtime, move |storage| {
        storage.mirror_calendars(&connection_id)
    })?
    .into_iter()
    .find(|stored| stored.id == id))
}

/// Fetches and reads the calendar behind the link when it changed since the
/// last pull, or `None` when it did not. It stores nothing, so a slow link
/// holds up no other account.
pub(super) fn pull(
    runtime: &WorkspaceRuntime,
    connection: &CalendarConnection,
    link: &str,
) -> Result<Option<MirrorPage>, String> {
    let known = stored_calendar(runtime, connection)?
        .and_then(|stored| stored.sync_token)
        .map(|token| Version::from_token(&token));
    match fetch(link, known.as_ref())? {
        Some(feed) if known.is_none_or(|known| known.hash != feed.version.hash) => {
            read(connection, link, &feed).map(Some)
        }
        _ => Ok(None),
    }
}

/// Stores a pull. Returns whether anything changed.
pub(super) fn keep(
    runtime: &WorkspaceRuntime,
    connection: &CalendarConnection,
    page: Option<MirrorPage>,
) -> Result<bool, String> {
    let calendar = calendar_of(connection);
    let listed =
        stored_calendar(runtime, connection)?.is_some_and(|stored| stored.name == calendar.name);
    let changed = !listed || page.is_some();
    store(runtime, move |storage| {
        if !listed {
            storage.replace_mirror_calendars(
                &calendar.connection_id,
                std::slice::from_ref(&calendar),
                now_ms(),
            )?;
        }
        page.map_or(Ok(()), |page| storage.apply_mirror_page(&page))
    })?;
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINK: &str = "https://example.com/owa/secret-token/calendar.ics";

    fn url(text: &str) -> Url {
        Url::parse(text).expect("a valid address")
    }

    #[test]
    fn a_taken_name_gets_the_next_free_number() {
        let taken = ["Calendar".to_owned(), "Calendar 2".to_owned()];
        assert_eq!(free_name("Calendar", &taken), "Calendar 3");
        assert_eq!(free_name("Work", &taken), "Work");
    }

    #[test]
    fn a_link_added_again_reuses_its_connection_only_when_that_is_safe() {
        let connection = |id: &str, name: &str, error: Option<&str>| CalendarConnection {
            id: id.into(),
            provider: ICS.into(),
            account: name.into(),
            created_at: 1,
            last_synced_at: None,
            last_error: error.map(str::to_owned),
        };
        let other = Some("https://example.com/other.ics".to_owned());
        let found = |connections: &[(CalendarConnection, Option<String>)]| {
            reusable(connections, LINK, "Work").map(|connection| connection.id)
        };
        let lost = (connection("lost", "Work", None), None);
        let replaced = (connection("replaced", "Work", Some(REFUSED)), other.clone());
        let offline = (
            connection("offline", "Work", Some(NO_ANSWER)),
            other.clone(),
        );
        let working = (connection("working", "Work", None), other.clone());
        let unrelated = (connection("unrelated", "Home", Some("gone")), None);
        let same = (connection("same", "Home", None), Some(LINK.to_owned()));
        assert_eq!(found(std::slice::from_ref(&lost)).as_deref(), Some("lost"));
        assert_eq!(found(&[replaced]).as_deref(), Some("replaced"));
        assert_eq!(found(&[working, offline, unrelated]), None);
        assert_eq!(found(&[lost, same]).as_deref(), Some("same"));
    }

    #[test]
    fn the_name_is_the_given_one_then_the_files_then_the_host() {
        assert_eq!(display_name(Some(" Work "), Some("Own"), LINK), "Work");
        assert_eq!(display_name(Some(" "), Some("Own"), LINK), "Own");
        assert_eq!(display_name(None, None, LINK), "example.com");
        assert_eq!(display_name(Some(LINK), Some(LINK), LINK), "example.com");
        assert_eq!(
            display_name(LINK.strip_prefix("https://"), None, LINK),
            "example.com"
        );
        assert_eq!(display_name(Some("calendar"), None, LINK), "calendar");
    }

    #[test]
    fn the_version_survives_its_token_and_sends_what_the_server_gave() {
        let mut headers = HeaderMap::new();
        let bare = Version::of("BEGIN:VCALENDAR", &headers);
        assert!(bare.conditions().is_empty());
        assert_eq!(Version::from_token(&bare.token()), bare);

        headers.insert(ETAG, "W/\"7\"".parse().expect("a header"));
        let tagged = Version::of("BEGIN:VCALENDAR", &headers);
        assert_eq!(tagged.conditions(), vec![(IF_NONE_MATCH, "W/\"7\"")]);

        headers.insert(
            LAST_MODIFIED,
            "Fri, 01 Jan 2027 09:00:00 GMT".parse().expect("a header"),
        );
        let both = Version::of("BEGIN:VCALENDAR", &headers);
        assert_eq!(both.conditions().len(), 2);
        assert_eq!(Version::from_token(&both.token()), both);
    }

    #[test]
    fn a_new_dtstamp_alone_is_no_change() {
        let feed = |stamp: &str, title: &str| {
            format!("BEGIN:VEVENT\r\nDTSTAMP:{stamp}\r\nSUMMARY:{title}\r\nEND:VEVENT\r\n")
        };
        let first = content_hash(&feed("20270101T090000Z", "Standup"));
        assert_eq!(first, content_hash(&feed("20270101T090500Z", "Standup")));
        assert_ne!(first, content_hash(&feed("20270101T090000Z", "Review")));
    }

    #[test]
    fn redirects_stay_on_https_without_a_sign_in_and_end() {
        assert!(may_open(&url(LINK), 1));
        assert!(may_open(&url(LINK), MAX_REDIRECTS));
        assert!(!may_open(&url(LINK), MAX_REDIRECTS + 1));
        assert!(!may_open(&url("http://example.com/a.ics"), 1));
        assert!(!may_open(&url("https://me:pw@example.com/a.ics"), 1));
    }

    #[test]
    fn a_body_past_the_cap_or_the_deadline_is_refused() {
        let later = Instant::now() + TIMEOUT;
        assert_eq!(read_capped(&b"abc"[..], later), Ok(b"abc".to_vec()));
        assert_eq!(
            read_capped(std::io::repeat(b'a'), later),
            Err(TOO_LARGE.into())
        );
        let past = Instant::now() - Duration::from_millis(1);
        assert_eq!(
            read_capped(std::io::repeat(b'a'), past),
            Err(TOO_SLOW.into())
        );
    }

    #[test]
    fn a_web_page_is_not_a_calendar() {
        assert_eq!(
            calendar_text("\u{feff}BEGIN:VCALENDAR\r\n".as_bytes()).as_deref(),
            Ok("BEGIN:VCALENDAR\r\n")
        );
        assert_eq!(
            calendar_text(b"<!DOCTYPE html><html></html>"),
            Err(NOT_A_CALENDAR.into())
        );
    }

    #[test]
    fn no_error_contains_the_link() {
        let unreachable = "https://127.0.0.1:1/secret-token/calendar.ics";
        let error = fetch(unreachable, None).expect_err("nothing listens there");
        assert_eq!(error, NO_ANSWER);
        for status in [401, 403, 404, 410] {
            let status = StatusCode::from_u16(status).expect("a status");
            assert_eq!(
                refusal(status),
                "This calendar link no longer works. Ask for a new one."
            );
        }
        for message in [
            format!("bad line: {LINK}"),
            "see webcal://example.com".into(),
        ] {
            assert_eq!(without_link(message, LINK), NOT_A_CALENDAR);
        }
        assert_eq!(without_link("No events.".into(), LINK), "No events.");
    }

    #[test]
    fn only_a_refused_link_counts_as_dead() {
        for status in [401, 403, 404, 410, 417] {
            let status = StatusCode::from_u16(status).expect("a status");
            assert_eq!(refusal(status), REFUSED);
        }
        for status in [408, 429, 500, 503] {
            let status = StatusCode::from_u16(status).expect("a status");
            assert_ne!(refusal(status), REFUSED);
        }
    }
}
