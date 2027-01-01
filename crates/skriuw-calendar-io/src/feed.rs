use std::{
    cmp::Reverse,
    collections::{HashMap, HashSet},
};

use sha2::{Digest, Sha256};
use skriuw_domain::{
    CalendarEvent, CalendarEventDetails, CalendarEventLink, CalendarEventStatus, CalendarEventTime,
    EventStatus, MirrorEvent, Transparency,
};
use skriuw_ical::{
    Document, Limits, Projection, Status, Transparency as IcalTransparency, parse, project,
    unescape_text,
};
use skriuw_recurrence::{EventTime, RuleText, count_work, parse_rule, print_rule};

const MAX_LINK_BYTES: usize = 4_096;
const MAX_COMPONENTS: usize = 200_000;
const MAX_EVENTS: usize = 20_000;
/// The days and dates one series with a COUNT may span, which is over a
/// century, and what all of them may span together.
const MAX_SERIES_WORK: u32 = 50_000;
const MAX_FEED_WORK: u32 = 20_000_000;
const MAX_REMINDERS: usize = 10;
const OUTLOOK_HOSTS: [&str; 3] = [
    "outlook.live.com",
    "outlook.office.com",
    "outlook.office365.com",
];

fn percent_decoded(text: &str) -> Option<String> {
    let mut out = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((byte, tail)) = rest.split_first() {
        if *byte != b'%' {
            out.push(*byte);
            rest = tail;
            continue;
        }
        let digit = |at: usize| tail.get(at).and_then(|byte| (*byte as char).to_digit(16));
        out.push(u8::try_from(digit(0)? * 16 + digit(1)?).ok()?);
        rest = &tail[2..];
    }
    String::from_utf8(out).ok()
}

/// The calendar link inside an Outlook "add subscription" link, which the
/// invitation mail of a shared calendar holds.
fn subscription_target(address: &str) -> Option<String> {
    let (base, query) = address.strip_prefix("https://")?.split_once('?')?;
    let host = base.split('/').next()?.to_ascii_lowercase();
    if !OUTLOOK_HOSTS.contains(&host.as_str()) {
        return None;
    }
    let value = |name: &str| {
        query
            .split(['&', '#'])
            .filter_map(|pair| pair.split_once('='))
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value)
    };
    value("rru")
        .filter(|action| action.eq_ignore_ascii_case("addsubscription"))
        .and_then(|_| percent_decoded(value("url")?))
}

fn secure_address(input: &str) -> Result<String, String> {
    let link = input.trim();
    if link.is_empty() {
        return Err("Paste a calendar link.".into());
    }
    if link.len() > MAX_LINK_BYTES {
        return Err("That calendar link is too long.".into());
    }
    let unreadable = || "That is not a valid calendar link.".to_owned();
    if link
        .chars()
        .any(|character| character.is_whitespace() || character.is_control() || character == '\\')
    {
        return Err(unreadable());
    }
    let (scheme, rest) = link
        .split_once("://")
        .ok_or("A calendar link starts with https:// or webcal://.")?;
    match scheme.to_ascii_lowercase().as_str() {
        "https" | "webcal" | "webcals" => {}
        "http" => return Err("That link is not secure. Use one that starts with https://.".into()),
        _ => return Err("A calendar link starts with https:// or webcal://.".into()),
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.contains('@') {
        return Err("Calendar links with a user name or password are not supported.".into());
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) if !port.ends_with(']') => (host, Some(port)),
        _ => (authority, None),
    };
    if host.is_empty() {
        return Err("That calendar link has no address in it.".into());
    }
    if port.is_some_and(|port| port.parse::<u16>().is_err()) {
        return Err(unreadable());
    }
    Ok(format!("https://{rest}"))
}

/// The address a pasted calendar link is fetched from: `webcal` and
/// `webcals` become `https`, and every other scheme is refused. An Outlook
/// "add subscription" link gives the calendar link it holds. Errors never
/// repeat the link, because it gives access to the calendar.
pub fn feed_address(input: &str) -> Result<String, String> {
    let address = secure_address(input)?;
    match subscription_target(&address) {
        Some(target) => secure_address(&target),
        None => Ok(address),
    }
}

fn calendar_document(ics: &str) -> Result<Document, String> {
    let limits = Limits {
        components: MAX_COMPONENTS,
        ..Limits::default()
    };
    let document = parse(ics.as_bytes(), &limits)
        .map_err(|error| format!("The calendar file cannot be read: {error}."))?;
    if document
        .components
        .iter()
        .any(|component| component.name == "VCALENDAR")
    {
        Ok(document)
    } else {
        Err("That link does not lead to a calendar file.".into())
    }
}

/// The name the file gives itself through `X-WR-CALNAME`.
pub fn feed_name(ics: &str) -> Option<String> {
    let document = calendar_document(ics).ok()?;
    document
        .components
        .iter()
        .filter(|component| component.name == "VCALENDAR")
        .flat_map(|calendar| &calendar.properties)
        .filter_map(|id| document.property(*id))
        .filter(|property| property.name == "X-WR-CALNAME")
        .map(|property| unescape_text(&property.value).trim().to_owned())
        .find(|name| !name.is_empty())
}

fn hash(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .take(10)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn time_text(time: &EventTime) -> String {
    match time {
        EventTime::Date { date } => date.to_string(),
        EventTime::Floating { local } => local.to_string(),
        EventTime::Utc { local } => format!("{local}Z"),
        EventTime::Zoned { local, tz } => format!("{local}[{tz}]"),
    }
}

/// An event without a UID gets one from its start and title.
fn identified(mut projection: Projection) -> Projection {
    if projection.uid.is_empty() {
        let content = format!("{}\n{}", time_text(&projection.start), projection.title);
        projection.uid = format!("no-uid-{}", hash(&content));
    }
    projection
}

/// The rule without its COUNT when its last date is too much work to find, so
/// the series counts as endless and a hostile feed cannot keep storage busy.
fn bounded_rule(rule: &str, start: &EventTime, left: &mut u32) -> Option<String> {
    let Ok(RuleText::Computable(mut parsed)) = parse_rule(rule) else {
        return None;
    };
    parsed.count?;
    let most = MAX_SERIES_WORK.min(*left);
    let work = count_work(&parsed, start, most);
    *left -= work.unwrap_or(most);
    if work.is_some() {
        return None;
    }
    parsed.count = None;
    Some(print_rule(&parsed))
}

fn repeats(projection: &Projection) -> bool {
    projection.rrule.is_some() || !projection.rdates.is_empty()
}

fn event_from(
    projection: &Projection,
    calendar_id: &str,
    remote_id: &str,
    series: Option<(String, String)>,
    now: i64,
) -> CalendarEvent {
    let (series_id, original_start) = series.unzip();
    let single = projection.original_start.is_some();
    CalendarEvent {
        id: local_id(calendar_id, remote_id),
        calendar_id: calendar_id.to_owned(),
        uid: projection.uid.clone(),
        series_id,
        original_start,
        split_from: None,
        time: CalendarEventTime {
            start: projection.start.clone(),
            end: projection.end.clone(),
            rrule: projection.rrule.clone().filter(|_| !single),
            rdates: if single {
                Vec::new()
            } else {
                projection.rdates.clone()
            },
            exdates: if single {
                Vec::new()
            } else {
                projection.exdates.clone()
            },
        },
        details: CalendarEventDetails {
            title: projection.title.clone(),
            location: projection.location.clone(),
            description: projection.description.clone(),
            reminders: projection
                .reminders
                .iter()
                .filter_map(|minutes| i32::try_from(*minutes).ok())
                .take(MAX_REMINDERS)
                .collect(),
            transparency: match projection.transparency {
                IcalTransparency::Free => Transparency::Free,
                IcalTransparency::Busy => Transparency::Busy,
            },
        },
        status: CalendarEventStatus {
            status: match projection.status {
                Status::Confirmed => EventStatus::Confirmed,
                Status::Tentative => EventStatus::Tentative,
                Status::Cancelled => EventStatus::Cancelled,
            },
        },
        link: CalendarEventLink {
            note_id: None,
            task_id: None,
        },
        created_at: now,
        updated_at: now,
    }
}

fn local_id(calendar_id: &str, remote_id: &str) -> String {
    format!("{calendar_id}-f{}", hash(remote_id))
}

/// The remote id of an event or series. A copy and a changed date carry their
/// own prefix, with the UID last, since a UID may hold any text.
fn series_key(uid: &str) -> String {
    format!("event#{uid}")
}

/// Every event of a calendar link, with ids that stay the same across pulls
/// and do not depend on the order of the file: an event by its UID, a changed
/// date by its UID and original start. Of two revisions of one event the
/// newest wins; events that share a UID but start at different times are all
/// kept. A changed date whose series is outside the feed becomes an event of
/// its own. Anything that is not a calendar is an error, so a login page
/// never empties one. A series that repeats an absurd number of times is kept
/// as one without an end.
pub fn feed_events(
    calendar_id: &str,
    ics: &str,
    etag: Option<&str>,
    now: i64,
) -> Result<Vec<MirrorEvent>, String> {
    let document = calendar_document(ics)?;
    if document.events().nth(MAX_EVENTS).is_some() {
        return Err("This calendar has more than 20,000 events, too many to show.".into());
    }
    let mut entries: Vec<_> = document
        .events()
        .filter_map(|event| project(&event, &[]).map(|found| (event, identified(found))))
        .collect();
    if entries.is_empty() && document.events().next().is_some() {
        return Err("Skriuw cannot read the events of this calendar.".into());
    }
    entries.sort_by_cached_key(|(_, entry)| {
        (
            !repeats(entry),
            Reverse(entry.sequence),
            Reverse(entry.last_modified),
            time_text(&entry.start),
            time_text(&entry.end),
            entry.title.clone(),
        )
    });
    let mut left = MAX_FEED_WORK;
    for (_, entry) in &mut entries {
        if let Some(rule) = &entry.rrule
            && let Some(bounded) = bounded_rule(rule, &entry.start, &mut left)
        {
            entry.rrule = Some(bounded);
        }
    }
    let mut series: HashMap<&str, &EventTime> = HashMap::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut events = Vec::new();
    let mut push = |entry: &Projection, remote_id: String, of: Option<(String, String)>| {
        if seen.insert(remote_id.clone()) {
            events.push(MirrorEvent {
                event: event_from(entry, calendar_id, &remote_id, of, now),
                remote_id,
                remote_etag: etag.map(str::to_owned),
            });
        }
    };
    for (_, entry) in entries
        .iter()
        .filter(|(_, entry)| entry.original_start.is_none())
    {
        match series.get(entry.uid.as_str()) {
            None => {
                series.insert(&entry.uid, &entry.start);
                push(entry, series_key(&entry.uid), None);
            }
            Some(first) if **first == entry.start => {}
            Some(_) => {
                let remote_id = format!("copy#{}#{}", time_text(&entry.start), entry.uid);
                push(entry, remote_id, None);
            }
        }
    }
    for (event, entry) in &entries {
        let Some(own_key) = &entry.original_start else {
            continue;
        };
        let start = series.get(entry.uid.as_str());
        let key = start
            .and_then(|start| event.original_start_in(start))
            .unwrap_or_else(|| own_key.clone());
        let of = start.map(|_| (local_id(calendar_id, &series_key(&entry.uid)), key.clone()));
        push(entry, format!("date#{key}#{}", entry.uid), of);
    }
    Ok(events)
}

#[cfg(test)]
mod tests {
    use skriuw_recurrence::{
        DateKey, ExpandOutcome, Limits as ExpandLimits, Series, Window, expand,
    };

    use super::*;

    const EXCHANGE: &str = "BEGIN:VCALENDAR\r\nMETHOD:PUBLISH\r\n\
PRODID:Microsoft Exchange Server 2010\r\nVERSION:2.0\r\n\
X-WR-CALNAME:Team planning\\, lease and\r\n  fleet\r\n\
BEGIN:VTIMEZONE\r\nTZID:W. Europe Standard Time\r\n\
BEGIN:STANDARD\r\nDTSTART:16010101T030000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\n\
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10\r\nEND:STANDARD\r\n\
BEGIN:DAYLIGHT\r\nDTSTART:16010101T020000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\n\
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n\
BEGIN:VEVENT\r\nDESCRIPTION:Agenda\\n\\nMicrosoft Teams meeting\\nhttps://teams.example.co\r\n\
\x20m/l/meetup-join/1\\n\r\n\
RRULE:FREQ=WEEKLY;UNTIL=20270413T070000Z;INTERVAL=1;BYDAY=TU;WKST=MO\r\n\
EXDATE;TZID=W. Europe Standard Time:20270330T090000\r\n\
UID:040000008200E00074C5B7101A82E00800000000A0B1\r\n 0000000000000000100000001234\r\n\
SUMMARY;LANGUAGE=nl-NL:Weekoverleg\r\n\
DTSTART;TZID=W. Europe Standard Time:20270316T090000\r\n\
DTEND;TZID=W. Europe Standard Time:20270316T093000\r\n\
CLASS:PUBLIC\r\nPRIORITY:5\r\nDTSTAMP:20270101T080000Z\r\nTRANSP:OPAQUE\r\n\
STATUS:CONFIRMED\r\nSEQUENCE:3\r\nLOCATION;LANGUAGE=nl-NL:Microsoft Teams\r\n\
X-MICROSOFT-CDO-APPT-SEQUENCE:3\r\nX-MICROSOFT-CDO-BUSYSTATUS:BUSY\r\n\
X-MICROSOFT-CDO-INTENDEDSTATUS:BUSY\r\nX-MICROSOFT-CDO-ALLDAYEVENT:FALSE\r\n\
X-MICROSOFT-CDO-IMPORTANCE:1\r\nX-MICROSOFT-CDO-INSTTYPE:1\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nDESCRIPTION:\\n\r\n\
UID:040000008200E00074C5B7101A82E00800000000A0B1\r\n 0000000000000000100000001234\r\n\
RECURRENCE-ID;TZID=W. Europe Standard Time:20270323T090000\r\n\
SUMMARY;LANGUAGE=nl-NL:Weekoverleg verzet\r\n\
DTSTART;TZID=\"W. Europe Standard Time\":20270324T140000\r\n\
DTEND;TZID=\"W. Europe Standard Time\":20270324T143000\r\n\
DTSTAMP:20270101T080000Z\r\nTRANSP:OPAQUE\r\nSTATUS:CONFIRMED\r\nSEQUENCE:3\r\n\
X-MICROSOFT-CDO-BUSYSTATUS:BUSY\r\nX-MICROSOFT-CDO-INSTTYPE:3\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:day-off@example.com\r\nSUMMARY:Vrij\r\n\
DTSTART;VALUE=DATE:20270405\r\nDTEND;VALUE=DATE:20270406\r\nTRANSP:TRANSPARENT\r\n\
X-MICROSOFT-CDO-BUSYSTATUS:FREE\r\nX-MICROSOFT-CDO-ALLDAYEVENT:TRUE\r\nEND:VEVENT\r\n\
END:VCALENDAR\r\n";

    fn calendar(events: &[&str]) -> String {
        format!(
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n{}END:VCALENDAR\r\n",
            events
                .iter()
                .map(|event| format!("BEGIN:VEVENT\r\n{event}\r\nEND:VEVENT\r\n"))
                .collect::<String>()
        )
    }

    fn pull(ics: &str) -> Vec<MirrorEvent> {
        feed_events("cal", ics, Some("v1"), 5).expect("feed must be read")
    }

    fn refs(events: &[MirrorEvent]) -> Vec<(String, String, String)> {
        let mut refs: Vec<_> = events
            .iter()
            .map(|found| {
                (
                    found.event.id.clone(),
                    found.remote_id.clone(),
                    found.event.details.title.clone(),
                )
            })
            .collect();
        refs.sort();
        refs
    }

    #[test]
    fn calendar_links_become_https() {
        for link in [
            "https://example.com/a/calendar.ics?k=1",
            "  webcal://example.com/a/calendar.ics?k=1\n",
            "WebCals://example.com/a/calendar.ics?k=1",
        ] {
            assert_eq!(
                feed_address(link).as_deref(),
                Ok("https://example.com/a/calendar.ics?k=1")
            );
        }
        assert!(feed_address("https://example.com:8443/a.ics").is_ok());
        assert!(feed_address("https://[2001:db8::1]/a.ics").is_ok());
        assert!(feed_address("https://example.com/me@example.com/a.ics").is_ok());
    }

    #[test]
    fn an_outlook_subscription_link_gives_the_link_inside() {
        for link in [
            "https://outlook.live.com/?rru=addsubscription&url=webcal://example.com/secret/calendar.ics&name=Work",
            "https://outlook.office.com/owa/?path=/calendar&rru=addSubscription&name=Work&url=webcal%3A%2F%2Fexample.com%2Fsecret%2Fcalendar.ics",
        ] {
            assert_eq!(
                feed_address(link).as_deref(),
                Ok("https://example.com/secret/calendar.ics")
            );
        }
        assert!(
            feed_address(
                "https://outlook.live.com/?rru=addsubscription&url=http%3A%2F%2Fexample.com%2Fsecret"
            )
            .is_err()
        );
        let other = "https://example.com/?rru=addsubscription&url=webcal://example.com/b.ics";
        assert_eq!(feed_address(other).as_deref(), Ok(other));
    }

    #[test]
    fn a_refused_link_is_never_repeated() {
        let long = format!("https://example.com/secret/{}", "a".repeat(MAX_LINK_BYTES));
        for link in [
            "",
            "example.com/secret.ics",
            "http://example.com/secret.ics",
            "file:///secret.ics",
            "https:///secret.ics",
            "https://:443/secret.ics",
            "https://example.com:port/secret.ics",
            "webcal://secret:secret@example.com/a.ics",
            "https://example.com\\@example.org/secret.ics",
            "https://example.com/secret a.ics",
            long.as_str(),
        ] {
            let error = feed_address(link).expect_err(link);
            assert!(!error.contains("secret") && !error.contains("example"));
        }
    }

    #[test]
    fn the_name_comes_from_the_header() {
        assert_eq!(
            feed_name(EXCHANGE).as_deref(),
            Some("Team planning, lease and fleet")
        );
        assert_eq!(
            feed_name(&calendar(&["UID:a\r\nX-WR-CALNAME:Inside"])),
            None
        );
        assert_eq!(
            feed_name("BEGIN:VCALENDAR\r\nX-WR-CALNAME:  \r\nEND:VCALENDAR\r\n"),
            None
        );
    }

    #[test]
    fn an_exchange_feed_keeps_zones_and_moved_dates() {
        let events = pull(EXCHANGE);
        assert_eq!(events.len(), 3);
        let titled = |title: &str| {
            &events
                .iter()
                .find(|found| found.event.details.title == title)
                .expect("event must be there")
                .event
        };
        let master = titled("Weekoverleg");
        assert!(
            matches!(&master.time.start, EventTime::Zoned { tz, .. } if &**tz == "Europe/Berlin")
        );
        assert_eq!(
            master.details.description,
            "Agenda\n\nMicrosoft Teams meeting\nhttps://teams.example.com/l/meetup-join/1\n"
        );
        let moved = titled("Weekoverleg verzet");
        assert_eq!(moved.series_id.as_ref(), Some(&master.id));
        assert_eq!(moved.original_start.as_deref(), Some("2027-03-23T09:00:00"));
        assert_eq!(
            time_text(&moved.time.start),
            "2027-03-24T14:00:00[Europe/Berlin]"
        );
        let day_off = titled("Vrij");
        assert_eq!(time_text(&day_off.time.start), "2027-04-05");
        assert_eq!(day_off.details.transparency, Transparency::Free);

        let day = |text: &str| DateKey::parse(text).expect("day");
        let outcome = expand(
            &Series {
                start: &master.time.start,
                end: &master.time.end,
                rrule: master.time.rrule.as_deref(),
                rdates: &master.time.rdates,
                exdates: &master.time.exdates,
            },
            &Window {
                from: day("2027-03-01"),
                to: day("2027-06-01"),
            },
            "Europe/Amsterdam",
            &ExpandLimits::default(),
        )
        .expect("series must expand");
        let ExpandOutcome::Complete(found) = outcome else {
            panic!("{outcome:?}");
        };
        let keys: Vec<_> = found.iter().map(|one| one.key.as_str()).collect();
        assert_eq!(
            keys,
            [
                "2027-03-16T09:00:00",
                "2027-03-23T09:00:00",
                "2027-04-06T09:00:00",
                "2027-04-13T09:00:00"
            ]
        );
    }

    #[test]
    fn a_moved_date_finds_its_series_from_another_zone_or_as_all_day() {
        let events = pull(&calendar(&[
            "UID:a\r\nDTSTART;TZID=W. Europe Standard Time:20270105T090000\r\nRRULE:FREQ=WEEKLY",
            "UID:a\r\nRECURRENCE-ID;VALUE=DATE:20270112\r\nDTSTART;TZID=GMT Standard Time:20270112T150000",
            "UID:a\r\nRECURRENCE-ID;TZID=GMT Standard Time:20270119T080000\r\nDTSTART;TZID=GMT Standard Time:20270119T150000",
            "UID:a\r\nRECURRENCE-ID;TZID=W. Europe Standard Time:20270126T090000\r\nDTSTART;VALUE=DATE:20270126",
            "UID:a\r\nRECURRENCE-ID;TZID=\"tzone://Microsoft/Utc\":20270202T080000\r\nDTSTART;TZID=\"tzone://Microsoft/Utc\":20270202T100000",
        ]));
        let mut keys: Vec<_> = events
            .iter()
            .filter_map(|found| found.event.original_start.as_deref())
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "2027-01-12T09:00:00",
                "2027-01-19T09:00:00",
                "2027-01-26T09:00:00",
                "2027-02-02T09:00:00"
            ]
        );
    }

    #[test]
    fn ids_do_not_depend_on_the_order_of_the_file() {
        let rows = [
            "UID:a\r\nDTSTART:20270105T090000Z\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Series",
            "UID:a\r\nRECURRENCE-ID:20270112T090000Z\r\nDTSTART:20270112T100000Z\r\nSUMMARY:Moved",
            "UID:b\r\nDTSTART:20270105T090000Z\r\nSUMMARY:Old\r\nSEQUENCE:1",
            "UID:b\r\nDTSTART:20270105T090000Z\r\nSUMMARY:New\r\nSEQUENCE:2",
            "UID:c\r\nDTSTART:20270105T090000Z\r\nSUMMARY:Lesson one",
            "UID:c\r\nDTSTART:20270106T090000Z\r\nSUMMARY:Lesson two",
            "DTSTART:20270107T090000Z\r\nSUMMARY:No uid one",
            "DTSTART:20270107T090000Z\r\nSUMMARY:No uid two",
        ];
        let found = refs(&pull(&calendar(&rows)));
        let mut reversed = rows;
        reversed.reverse();
        assert_eq!(found, refs(&pull(&calendar(&reversed))));
        assert_eq!(found.len(), 7);
        assert!(found.iter().all(|(_, _, title)| title != "Old"));
        let ids: HashSet<_> = found.iter().map(|(id, _, _)| id).collect();
        let remote: HashSet<_> = found.iter().map(|(_, remote, _)| remote).collect();
        assert_eq!((ids.len(), remote.len()), (7, 7));
    }

    #[test]
    fn a_moved_date_without_its_series_stays_as_a_single_event() {
        let moved = "UID:a\r\nRECURRENCE-ID:20270112T090000Z\r\nDTSTART:20270112T100000Z\r\nRRULE:FREQ=WEEKLY";
        let alone = pull(&calendar(&[moved]));
        assert_eq!(alone.len(), 1);
        assert_eq!(alone[0].event.series_id, None);
        assert_eq!(alone[0].event.original_start, None);
        assert_eq!(alone[0].event.time.rrule, None);
        let series = "UID:a\r\nDTSTART:20270105T090000Z\r\nRRULE:FREQ=WEEKLY";
        let together = pull(&calendar(&[moved, series]));
        assert_eq!(together[1].event.id, alone[0].event.id);
        assert_eq!(
            together[1].event.series_id.as_ref(),
            Some(&together[0].event.id)
        );
    }

    #[test]
    fn a_series_in_utc_finds_its_dates_written_in_a_zone() {
        let events = pull(&calendar(&[
            "UID:a\r\nDTSTART:20270105T080000Z\r\nRRULE:FREQ=WEEKLY",
            "UID:a\r\nRECURRENCE-ID;TZID=Europe/Berlin:20270112T090000\r\nDTSTART:20270112T100000Z",
        ]));
        let moved = events
            .iter()
            .find(|found| found.event.series_id.is_some())
            .expect("the moved date");
        assert_eq!(
            moved.event.original_start.as_deref(),
            Some("2027-01-12T08:00:00")
        );
    }

    #[test]
    fn a_uid_that_looks_like_a_changed_date_hides_nothing() {
        let events = pull(&calendar(&[
            "UID:a\r\nDTSTART:20270105T090000Z\r\nRRULE:FREQ=WEEKLY",
            "UID:a\r\nRECURRENCE-ID:20270112T090000Z\r\nDTSTART:20270112T100000Z",
            "UID:a#2027-01-12T09:00:00\r\nDTSTART:20270113T090000Z",
            "UID:date#2027-01-12T09:00:00#a\r\nDTSTART:20270114T090000Z",
        ]));
        let ids: HashSet<_> = events.iter().map(|found| &found.event.id).collect();
        assert_eq!((events.len(), ids.len()), (4, 4));
    }

    #[test]
    fn events_that_cannot_be_read_never_empty_the_calendar() {
        let unreadable = calendar(&["UID:a\r\nDTSTART:soon", "UID:b\r\nSUMMARY:No start"]);
        assert!(feed_events("cal", &unreadable, None, 1).is_err());
        let partly = calendar(&["UID:a\r\nDTSTART:soon", "UID:b\r\nDTSTART:20270105T090000Z"]);
        assert_eq!(pull(&partly).len(), 1);
    }

    #[test]
    fn an_all_day_event_keeps_a_reminder_on_the_day_itself() {
        let alarm = "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:PT9H\r\nEND:VALARM";
        let events = pull(&calendar(&[
            &format!("UID:a\r\nDTSTART;VALUE=DATE:20270105\r\n{alarm}"),
            &format!("UID:b\r\nDTSTART:20270105T090000Z\r\n{alarm}"),
        ]));
        let reminders = |uid: &str| {
            events
                .iter()
                .find(|found| found.event.uid == uid)
                .map(|found| found.event.details.reminders.clone())
        };
        assert_eq!(reminders("a"), Some(vec![-540]));
        assert_eq!(reminders("b"), Some(Vec::new()));
    }

    #[test]
    fn a_feed_holds_a_bounded_number_of_events() {
        let of = |amount: usize| {
            let rows: Vec<String> = (0..amount)
                .map(|number| format!("UID:{number}\r\nDTSTART:20270105T090000Z"))
                .collect();
            let rows: Vec<&str> = rows.iter().map(String::as_str).collect();
            feed_events("cal", &calendar(&rows), None, 5).map(|events| events.len())
        };
        assert_eq!(of(MAX_EVENTS), Ok(MAX_EVENTS));
        assert!(of(MAX_EVENTS + 1).is_err_and(|error| error.contains("20,000")));
    }

    #[test]
    fn only_an_absurd_count_becomes_endless() {
        let rule = |text: &str| {
            let row = format!("UID:a\r\nDTSTART:20270105T090000Z\r\nRRULE:{text}");
            pull(&calendar(&[&row]))[0].event.time.rrule.clone()
        };
        for kept in [
            "FREQ=DAILY;COUNT=999",
            "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=999",
            "FREQ=MONTHLY;COUNT=999",
            "FREQ=YEARLY;COUNT=100",
            "FREQ=YEARLY;UNTIL=99991231T235959Z",
            "FREQ=HOURLY;COUNT=999999",
        ] {
            assert_eq!(rule(kept).as_deref(), Some(kept));
        }
        for (absurd, endless) in [
            ("FREQ=DAILY;COUNT=999999", "FREQ=DAILY"),
            (
                "FREQ=DAILY;COUNT=2;BYMONTH=2;BYMONTHDAY=30",
                "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30",
            ),
            (
                "FREQ=DAILY;COUNT=2;BYHOUR=9;BYSETPOS=2",
                "FREQ=DAILY;BYHOUR=9;BYSETPOS=2",
            ),
        ] {
            assert_eq!(rule(absurd).as_deref(), Some(endless));
        }
    }

    #[test]
    fn the_work_of_all_series_together_is_bounded() {
        let start = EventTime::Date {
            date: DateKey::parse("2027-01-05").expect("day"),
        };
        let mut left = MAX_SERIES_WORK + 10;
        let absurd = "FREQ=DAILY;COUNT=999999";
        assert!(bounded_rule(absurd, &start, &mut left).is_some());
        assert_eq!(left, 10);
        assert_eq!(bounded_rule("FREQ=DAILY;COUNT=5", &start, &mut left), None);
        assert_eq!(left, 0);
        assert!(bounded_rule("FREQ=DAILY;COUNT=5", &start, &mut left).is_some());
        assert_eq!(left, 0);
    }

    #[test]
    fn only_a_calendar_can_be_empty() {
        assert!(pull(&calendar(&[])).is_empty());
        for body in [
            "",
            "<!DOCTYPE html>\n<html><body>Sign in: secret</body></html>",
            "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:2027",
        ] {
            let error = feed_events("cal", body, None, 5).expect_err("must be refused");
            assert!(!error.contains("secret"));
        }
    }
}
