use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Limits, LocalDateTime, OccurrenceKey, RecurrenceError,
    Resolved, Series, Window, day_of, expand, rule_equivalent, series_bounds, to_utc_ms,
    tzdb_version,
};

#[test]
fn the_wire_parse_is_strict() {
    for text in [
        "2026-1-01",
        "2026-02-30",
        "2026-11-30T9:00:00",
        "1582-12-31",
        "2026-11-30 ",
        "+026-11-30",
        "2026-11-30T24:00:00",
        "2026-11-30T09:00:00Z",
        "2026-11-30T09:00:00.5",
        "2026-11-30T09:00",
    ] {
        assert!(OccurrenceKey::parse(text).is_err(), "{text}");
    }
    assert!(DateKey::parse("1583-01-01").is_ok() && DateKey::parse("9999-12-31").is_ok());
}

#[test]
fn event_times_keep_the_contract_form_and_refuse_unknown_fields() {
    for text in [
        r#"{"kind":"date","date":"2026-11-30"}"#,
        r#"{"kind":"floating","local":"2026-11-30T09:00:00"}"#,
        r#"{"kind":"zoned","local":"2026-11-30T09:00:00","tz":"Europe/Amsterdam"}"#,
        r#"{"kind":"utc","local":"2026-11-30T09:00:00"}"#,
    ] {
        let time: EventTime = serde_json::from_str(text).expect("event time");
        assert_eq!(serde_json::to_string(&time).expect("json"), text);
    }
    let newer = r#"{"kind":"date","date":"2026-11-30","era":"x"}"#;
    assert!(serde_json::from_str::<EventTime>(newer).is_err());
}

fn zoned(text: &str, tz: &str) -> EventTime {
    EventTime::Zoned {
        local: LocalDateTime::parse(text).expect("local time"),
        tz: tz.into(),
    }
}

#[test]
fn a_gap_shifts_and_a_fold_takes_the_first() {
    let at = |text| to_utc_ms(&zoned(text, "Europe/Amsterdam"), "UTC").expect("instant");
    assert_eq!(
        at("2026-03-29T02:30:00"),
        Resolved::ShiftedForward(1_774_747_800_000)
    );
    assert_eq!(
        at("2026-10-25T02:30:00"),
        Resolved::FirstOfTwo(1_792_888_200_000)
    );
    assert!(matches!(at("2026-06-01T09:00:00"), Resolved::Exact(_)));
}

#[test]
fn the_day_follows_the_viewer() {
    let late = zoned("2026-11-30T23:30:00", "America/New_York");
    assert_eq!(
        day_of(&late, "Europe/Amsterdam").expect("day").to_string(),
        "2026-12-01"
    );
    let date = EventTime::Date {
        date: DateKey::parse("2026-11-30").expect("date"),
    };
    assert_eq!(
        day_of(&date, "Pacific/Kiritimati")
            .expect("day")
            .to_string(),
        "2026-11-30"
    );
}

#[test]
fn impossible_series_are_errors() {
    let start = zoned("2026-11-30T09:00:00", "Europe/Amsterdam");
    let earlier = zoned("2026-11-30T08:00:00", "Europe/Amsterdam");
    let unknown = zoned("2026-11-30T09:00:00", "Mars/Olympus");
    let date = EventTime::Date {
        date: DateKey::parse("2026-11-30").expect("date"),
    };
    let bounds = |start, end| {
        series_bounds(&Series {
            start,
            end,
            rrule: None,
            rdates: &[],
            exdates: &[],
        })
    };
    assert_eq!(
        bounds(&start, &earlier),
        Err(RecurrenceError::EndBeforeStart)
    );
    assert_eq!(bounds(&start, &date), Err(RecurrenceError::MixedTimes));
    assert!(matches!(
        bounds(&unknown, &unknown),
        Err(RecurrenceError::UnknownZone(_))
    ));
    assert!(bounds(&start, &zoned("2026-11-30T04:00:00", "America/New_York")).is_ok());
}

#[test]
fn equivalent_rules_ignore_order_case_and_defaults() {
    assert!(rule_equivalent(
        "freq=weekly;byday=mo,we",
        "RRULE:BYDAY=WE,MO;FREQ=WEEKLY;INTERVAL=1;WKST=MO"
    ));
    assert!(!rule_equivalent("FREQ=WEEKLY", "FREQ=WEEKLY;WKST=SU"));
    assert!(!rule_equivalent("FREQ=HOURLY", "FREQ=HOURLY;INTERVAL=2"));
}

#[test]
fn the_zone_database_is_named() {
    assert_eq!(tzdb_version(), "2026f");
}

#[test]
fn an_all_day_series_ignores_the_clock_parts_of_its_rule() {
    let date = EventTime::Date {
        date: DateKey::parse("2026-06-01").expect("date"),
    };
    let series = Series {
        start: &date,
        end: &date,
        rrule: Some("FREQ=DAILY;COUNT=3;BYHOUR=9,17"),
        rdates: &[],
        exdates: &[],
    };
    let window = Window {
        from: DateKey::parse("2026-05-01").expect("date"),
        to: DateKey::parse("2026-07-01").expect("date"),
    };
    let Ok(ExpandOutcome::Complete(found)) = expand(&series, &window, "UTC", &Limits::default())
    else {
        panic!("not complete");
    };
    let keys: Vec<_> = found.iter().map(|item| item.key.as_str()).collect();
    assert_eq!(keys, ["2026-06-01", "2026-06-02", "2026-06-03"]);
}

#[test]
fn transitions_list_the_offset_changes() {
    let year = |text: &str| {
        let local = LocalDateTime::parse(text).expect("local time");
        to_utc_ms(&EventTime::Utc { local }, "UTC")
            .expect("instant")
            .utc_ms()
    };
    let (from, to) = (year("2026-01-01T00:00:00"), year("2027-01-01T00:00:00"));
    let amsterdam = skriuw_recurrence::transitions("Europe/Amsterdam", from, to).expect("zone");
    let summary: Vec<_> = amsterdam
        .iter()
        .map(|change| {
            (
                change.offset_before_s,
                change.offset_after_s,
                change.abbreviation.as_str(),
                change.dst,
            )
        })
        .collect();
    assert_eq!(
        summary,
        [(3600, 7200, "CEST", true), (7200, 3600, "CET", false)]
    );
    assert_eq!(amsterdam[0].at_utc, year("2026-03-29T01:00:00"));
    let lord_howe = skriuw_recurrence::transitions("Australia/Lord_Howe", from, to).expect("zone");
    assert!(
        lord_howe
            .iter()
            .all(|change| (change.offset_after_s - change.offset_before_s).abs() == 1800)
    );
    let casablanca = skriuw_recurrence::transitions("Africa/Casablanca", from, to).expect("zone");
    assert!(!casablanca.is_empty(), "Ramadan moves the clock");
    assert!(
        casablanca
            .iter()
            .all(|change| change.offset_after_s % 3600 == 0)
    );
    assert!(
        skriuw_recurrence::transitions("Asia/Tokyo", from, to)
            .expect("zone")
            .is_empty()
    );
}
