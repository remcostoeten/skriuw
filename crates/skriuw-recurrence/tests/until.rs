use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Limits, LocalDateTime, OccurrenceKey, Rule, RuleText,
    Series, Until, Window, Zones, parse_rule, print_rule, split_at, until_for_provider,
    until_from_provider,
};

const ZONE: &str = "Europe/Amsterdam";

fn zoned(text: &str) -> EventTime {
    EventTime::Zoned {
        local: LocalDateTime::parse(text).expect("local time"),
        tz: ZONE.into(),
    }
}

fn rule(text: &str) -> Rule {
    match parse_rule(text) {
        Ok(RuleText::Computable(rule)) => *rule,
        other => panic!("{other:?}"),
    }
}

fn databases() -> [Zones; 2] {
    ["CET-1", "EET-2"].map(|posix| Zones::with_posix(ZONE, posix).expect("zone"))
}

fn dates(zones: &Zones, start: &EventTime, rule: &str) -> Vec<String> {
    let series = Series {
        start,
        end: start,
        rrule: Some(rule),
        rdates: &[],
        exdates: &[],
    };
    let window = Window {
        from: DateKey::parse("2026-11-01").expect("date"),
        to: DateKey::parse("2026-12-20").expect("date"),
    };
    match zones
        .expand(&series, &window, "UTC", &Limits::default())
        .expect("expand")
    {
        ExpandOutcome::Complete(found) => found
            .into_iter()
            .map(|item| item.key.as_str().into())
            .collect(),
        other => panic!("{other:?}"),
    }
}

const SPLIT: &str = "2026-11-30T09:00:00";

#[test]
fn a_split_shows_the_split_date_once_in_both_databases() {
    let start = zoned("2026-11-02T09:00:00");
    let series = Series {
        start: &start,
        end: &start,
        rrule: Some("FREQ=WEEKLY"),
        rdates: &[],
        exdates: &[],
    };
    let parts = split_at(&series, &OccurrenceKey::parse(SPLIT).expect("key")).expect("split");
    for zones in databases() {
        let head = dates(&zones, &start, &print_rule(&parts.head));
        let tail = dates(&zones, &zoned(SPLIT), &print_rule(&parts.tail));
        assert!(!head.contains(&SPLIT.to_owned()));
        assert_eq!(tail.first().map(String::as_str), Some(SPLIT));
    }
}

#[test]
fn a_utc_until_would_show_it_twice() {
    let start = zoned("2026-11-02T09:00:00");
    let [computed, other] = databases();
    let head = computed
        .until_for_provider(&rule("FREQ=WEEKLY;UNTIL=20261130T085959"), &start)
        .expect("until");
    let text = print_rule(&head);
    assert!(!dates(&computed, &start, &text).contains(&SPLIT.to_owned()));
    assert!(dates(&other, &start, &text).contains(&SPLIT.to_owned()));
}

#[test]
fn a_split_in_a_zone_never_writes_a_z() {
    let start = zoned("2026-11-02T09:00:00");
    for text in [
        "FREQ=DAILY",
        "FREQ=DAILY;COUNT=60",
        "FREQ=DAILY;UNTIL=20270101T000000Z",
    ] {
        let series = Series {
            start: &start,
            end: &start,
            rrule: Some(text),
            rdates: &[],
            exdates: &[],
        };
        let parts = split_at(&series, &OccurrenceKey::parse(SPLIT).expect("key")).expect("split");
        assert!(matches!(parts.head.until, Some(Until::Local(_))));
    }
}

#[test]
fn until_survives_the_provider_round_trip() {
    for (start, until) in [
        ("2026-06-01T09:00:00", "20260604T090000"),
        ("2026-10-24T02:30:00", "20261025T023000"),
        ("2026-10-24T02:30:00", "20261025T022959"),
        ("2026-01-01T00:30:00", "20260601T003000"),
    ] {
        let start = zoned(start);
        let original = rule(&format!("FREQ=DAILY;UNTIL={until}"));
        let sent = until_for_provider(&original, &start).expect("sent");
        assert!(matches!(sent.until, Some(Until::Utc(_))));
        assert_eq!(
            until_from_provider(&sent, &start).expect("received"),
            original
        );
    }
}

#[test]
fn until_at_a_gap_keeps_the_same_dates() {
    let start = zoned("2026-11-02T02:30:00");
    let gap = rule("FREQ=DAILY;UNTIL=20260329T023000");
    let begin = zoned("2026-03-27T02:30:00");
    let sent = until_for_provider(&gap, &begin).expect("sent");
    let received = until_from_provider(&sent, &begin).expect("received");
    assert_eq!(print_rule(&received), "FREQ=DAILY;UNTIL=20260329T033000");
    assert_eq!(
        until_for_provider(&received, &start).expect("sent again"),
        sent
    );
}

#[test]
fn until_takes_the_form_of_the_start() {
    let until = rule("FREQ=DAILY;UNTIL=20260604T090000");
    let date = EventTime::Date {
        date: DateKey::parse("2026-06-01").expect("date"),
    };
    let local = LocalDateTime::parse("2026-06-01T09:00:00").expect("local time");
    for (start, text) in [
        (date, "FREQ=DAILY;UNTIL=20260604"),
        (
            EventTime::Floating { local },
            "FREQ=DAILY;UNTIL=20260604T090000",
        ),
        (
            EventTime::Utc { local },
            "FREQ=DAILY;UNTIL=20260604T090000Z",
        ),
    ] {
        assert_eq!(
            print_rule(&until_for_provider(&until, &start).expect("sent")),
            text
        );
    }
}
