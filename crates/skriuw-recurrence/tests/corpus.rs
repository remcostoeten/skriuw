use serde::Deserialize;
use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Expanded, Limits, OccurrenceKey, RuleText, Series, Window,
    ZoneName, canonical_zone, expand, parse_rule, print_rule, split_at,
};

macro_rules! fixture {
    ($name:literal) => {
        include_str!(concat!(
            "../../../__tests__/fixtures/recurrence/",
            $name,
            ".json"
        ))
    };
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Expectation {
    key: String,
    start_utc: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    start: EventTime,
    end: EventTime,
    rrule: Option<String>,
    rdates: Vec<String>,
    exdates: Vec<String>,
    window: [DateKey; 2],
    viewer_zone: String,
    expect: Vec<Expectation>,
}

fn complete(outcome: ExpandOutcome) -> Vec<Expanded> {
    match outcome {
        ExpandOutcome::Complete(occurrences) => occurrences,
        other => panic!("not complete: {other:?}"),
    }
}

fn check(name: &str, text: &str) {
    let cases: Vec<Case> = serde_json::from_str(text).expect("corpus file");
    let mut failures = Vec::new();
    for case in &cases {
        let series = Series {
            start: &case.start,
            end: &case.end,
            rrule: case.rrule.as_deref(),
            rdates: &case.rdates,
            exdates: &case.exdates,
        };
        let window = Window {
            from: case.window[0],
            to: case.window[1],
        };
        let outcome = expand(&series, &window, &case.viewer_zone, &Limits::default());
        let Ok(ExpandOutcome::Complete(found)) = outcome else {
            failures.push(format!("{}: {outcome:?}", case.name));
            continue;
        };
        let got: Vec<_> = found
            .iter()
            .map(|item| (item.key.as_str(), item.start_utc))
            .collect();
        let want: Vec<_> = case
            .expect
            .iter()
            .map(|item| (item.key.as_str(), item.start_utc))
            .collect();
        if got != want {
            let first = got.iter().zip(&want).position(|(a, b)| a != b);
            failures.push(format!(
                "{}: {} and {} dates, first difference {first:?}\n  got  {:?}\n  want {:?}",
                case.name,
                got.len(),
                want.len(),
                first.map_or(got.last(), |at| got.get(at)),
                first.map_or(want.last(), |at| want.get(at)),
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "{name}: {} of {} cases\n{}",
        failures.len(),
        cases.len(),
        failures.join("\n")
    );
}

macro_rules! corpus {
    ($($test:ident: $file:literal),* $(,)?) => {
        $(#[test]
        fn $test() {
            check($file, fixture!($file));
        })*
    };
}

corpus! {
    rfc5545: "rfc5545",
    probes: "probes",
    dst: "dst",
    allday: "allday",
    floating: "floating",
    until: "until",
    count: "count",
    bysetpos: "bysetpos",
    byweekno: "byweekno",
    monthly: "monthly",
    yearly: "yearly",
    rdate_exdate: "rdate-exdate",
    live_google: "live-google",
    live_icloud: "live-icloud",
}

#[derive(Deserialize)]
struct Split {
    name: String,
    start: EventTime,
    end: EventTime,
    rrule: String,
    rdates: Vec<String>,
    exdates: Vec<String>,
    at: OccurrenceKey,
    head: String,
    tail: String,
}

fn key_time(like: &EventTime, key: &OccurrenceKey) -> EventTime {
    let mut value = serde_json::to_value(like).expect("event time");
    let field = if value["kind"] == "date" {
        "date"
    } else {
        "local"
    };
    value[field] = key.as_str().into();
    serde_json::from_value(value).expect("event time at key")
}

#[test]
fn split() {
    let cases: Vec<Split> = serde_json::from_str(fixture!("split")).expect("corpus file");
    for case in cases {
        let series = Series {
            start: &case.start,
            end: &case.end,
            rrule: Some(&case.rrule),
            rdates: &case.rdates,
            exdates: &case.exdates,
        };
        let parts = split_at(&series, &case.at).expect(&case.name);
        let head = print_rule(&parts.head);
        let tail = print_rule(&parts.tail);
        assert_eq!((&head, &tail), (&case.head, &case.tail), "{}", case.name);
        let window = Window {
            from: DateKey::parse("2023-01-01").expect("date"),
            to: DateKey::parse("2032-01-01").expect("date"),
        };
        let keys = |start: &EventTime, rule: &str, rdates: &[String], exdates: &[String]| {
            let part = Series {
                start,
                end: start,
                rrule: Some(rule),
                rdates,
                exdates,
            };
            let outcome = expand(&part, &window, "Europe/Amsterdam", &Limits::default());
            complete(outcome.expect("expand"))
                .into_iter()
                .map(|item| item.key)
                .collect::<Vec<_>>()
        };
        let whole = keys(&case.start, &case.rrule, &case.rdates, &case.exdates);
        let mut joined = keys(&case.start, &head, &parts.head_rdates, &parts.head_exdates);
        joined.extend(keys(
            &key_time(&case.start, &case.at),
            &tail,
            &parts.tail_rdates,
            &parts.tail_exdates,
        ));
        joined.sort();
        assert_eq!(joined, whole, "{}", case.name);
    }
}

#[derive(Deserialize)]
struct WindowsZone {
    windows: String,
    iana: String,
}

#[test]
fn windows_zones() {
    let cases: Vec<WindowsZone> =
        serde_json::from_str(fixture!("windows-zones")).expect("corpus file");
    for case in cases {
        let mapped = canonical_zone(&case.windows);
        assert_eq!(mapped, ZoneName::WindowsMapped(case.iana.clone()));
        assert!(matches!(canonical_zone(&case.iana), ZoneName::Iana(_)));
    }
    assert_eq!(canonical_zone("Not/AZone"), ZoneName::Unknown);
}

#[derive(Deserialize)]
struct Refused {
    rrule: String,
    reason: String,
}

#[test]
fn unsupported() {
    let cases: Vec<Refused> = serde_json::from_str(fixture!("unsupported")).expect("corpus file");
    for case in cases {
        match parse_rule(&case.rrule) {
            Ok(RuleText::Unsupported { reason }) => {
                assert_eq!(format!("{reason:?}"), case.reason, "{}", case.rrule);
            }
            other => panic!("{}: {other:?}", case.rrule),
        }
    }
}

#[derive(Deserialize)]
struct Hostile {
    name: String,
    rrule: String,
    exdates: u32,
    outcome: String,
}

#[test]
fn hostile() {
    let cases: Vec<Hostile> = serde_json::from_str(fixture!("hostile")).expect("corpus file");
    let time = |clock: &str| EventTime::Zoned {
        local: skriuw_recurrence::LocalDateTime::parse(&format!("2026-01-01T{clock}"))
            .expect("local time"),
        tz: "Europe/Amsterdam".into(),
    };
    let (start, end) = (time("09:00:00"), time("10:00:00"));
    for case in cases {
        let exdates: Vec<String> = (0..case.exdates)
            .map(|index| {
                let day = index % 28 + 1;
                let month = index / 28 % 12 + 1;
                format!("{:04}-{month:02}-{day:02}T09:00:00", 2026 + index / 336)
            })
            .collect();
        let series = Series {
            start: &start,
            end: &end,
            rrule: Some(&case.rrule),
            rdates: &[],
            exdates: &exdates,
        };
        for (from, to) in [("2026-01-01", "2026-02-12"), ("9999-12-01", "9999-12-28")] {
            let window = Window {
                from: DateKey::parse(from).expect("date"),
                to: DateKey::parse(to).expect("date"),
            };
            let outcome = expand(&series, &window, "UTC", &Limits::default()).expect(&case.name);
            if from.starts_with("2026") {
                let kind = match outcome {
                    ExpandOutcome::Complete(_) => "complete",
                    ExpandOutcome::Truncated { .. } => "truncated",
                    ExpandOutcome::Unsupported { .. } => "unsupported",
                };
                assert_eq!(kind, case.outcome, "{}", case.name);
            }
        }
        skriuw_recurrence::series_bounds(&series).expect(&case.name);
    }
}
