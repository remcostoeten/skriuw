use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Expanded, Limits, LocalDateTime, RuleText, Series, Window,
    expand, next_occurrence, occurrence_at, parse_rule, print_rule, series_bounds, split_at,
};

const GATE: u64 = 10_000;
const LONG: u64 = 1_000_000;
const ZONES: [&str; 4] = [
    "Europe/Amsterdam",
    "America/New_York",
    "Australia/Lord_Howe",
    "Pacific/Apia",
];
const DAYS: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut value = self.0;
        value = (value ^ (value >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        value = (value ^ (value >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        value ^ (value >> 31)
    }

    fn below(&mut self, limit: u64) -> u64 {
        self.next() % limit
    }

    fn one_in(&mut self, odds: u64) -> bool {
        self.below(odds) == 0
    }

    fn pick<'a>(&mut self, values: &[&'a str]) -> &'a str {
        values[self.below(values.len() as u64) as usize]
    }
}

#[derive(Debug)]
struct Generated {
    start: EventTime,
    end: EventTime,
    rule: String,
    rdates: Vec<String>,
    exdates: Vec<String>,
}

impl Generated {
    fn series(&self) -> Series<'_> {
        Series {
            start: &self.start,
            end: &self.end,
            rrule: Some(&self.rule),
            rdates: &self.rdates,
            exdates: &self.exdates,
        }
    }
}

fn local(text: &str) -> LocalDateTime {
    LocalDateTime::parse(text).expect("local time")
}

fn days(random: &mut Random) -> String {
    let mut out: Vec<&str> = (0..=random.below(3)).map(|_| random.pick(&DAYS)).collect();
    out.sort_unstable();
    out.dedup();
    out.join(",")
}

fn rule(random: &mut Random) -> String {
    let freq = random.pick(&["DAILY", "WEEKLY", "WEEKLY", "MONTHLY", "MONTHLY", "YEARLY"]);
    let mut text = format!("FREQ={freq}");
    if random.one_in(2) {
        text += &format!(";INTERVAL={}", random.below(5) + 1);
    }
    if random.one_in(3) {
        text += &format!(";COUNT={}", random.below(30) + 1);
    } else if random.one_in(3) {
        text += &format!(";UNTIL=20{}0615T120000Z", 24 + random.below(6));
    }
    if random.one_in(4) {
        text += &format!(";BYMONTH={}", random.below(12) + 1);
    }
    let by_day = random.one_in(2);
    if by_day {
        let numbered = freq == "MONTHLY" && random.one_in(2);
        let list = days(random);
        let list = if numbered {
            format!("{}{list}", random.below(4) + 1)
        } else {
            list
        };
        text += &format!(";BYDAY={list}");
    } else if freq != "WEEKLY" && random.one_in(3) {
        text += &format!(";BYMONTHDAY={}", random.below(31) + 1);
    }
    if by_day && freq == "MONTHLY" && random.one_in(3) {
        text += ";BYSETPOS=-1";
    }
    if random.one_in(5) {
        text += &format!(";WKST={}", random.pick(&DAYS));
    }
    if random.one_in(10) {
        text += ";BYHOUR=9,17";
    }
    text
}

fn generate(random: &mut Random) -> Generated {
    let date = format!(
        "20{:02}-{:02}-{:02}",
        22 + random.below(4),
        random.below(12) + 1,
        random.below(28) + 1
    );
    let hour = random.below(22);
    let minute = random.below(4) * 15;
    let begin = local(&format!("{date}T{hour:02}:{minute:02}:00"));
    let finish = local(&format!("{date}T{:02}:{minute:02}:00", hour + 1));
    let (start, end) = match random.below(6) {
        0 => {
            let date = DateKey::parse(&date).expect("date");
            (EventTime::Date { date }, EventTime::Date { date })
        }
        1 => (
            EventTime::Floating { local: begin },
            EventTime::Floating { local: finish },
        ),
        2 => (
            EventTime::Utc { local: begin },
            EventTime::Utc { local: finish },
        ),
        _ => {
            let tz: std::sync::Arc<str> = random.pick(&ZONES).into();
            (
                EventTime::Zoned {
                    local: begin,
                    tz: tz.clone(),
                },
                EventTime::Zoned { local: finish, tz },
            )
        }
    };
    Generated {
        start,
        end,
        rule: rule(random),
        rdates: Vec::new(),
        exdates: Vec::new(),
    }
}

fn window(from: &str, to: &str) -> Window {
    Window {
        from: DateKey::parse(from).expect("date"),
        to: DateKey::parse(to).expect("date"),
    }
}

fn all(series: &Series<'_>, window: &Window) -> Vec<Expanded> {
    match expand(series, window, "Europe/Amsterdam", &Limits::default()).expect("expand") {
        ExpandOutcome::Complete(occurrences) => occurrences,
        other => panic!("{series:?}: {other:?}"),
    }
}

fn keys(occurrences: &[Expanded]) -> Vec<&str> {
    occurrences.iter().map(|item| item.key.as_str()).collect()
}

fn check(seed: u64) {
    let mut random = Random(seed);
    let mut generated = generate(&mut random);
    let wide = window("2020-01-01", "2030-01-01");
    let full = all(&generated.series(), &wide);
    let note = format!("seed {seed}: {generated:?}");
    assert!(
        full.windows(2).all(|pair| pair[0].key < pair[1].key),
        "strictly increasing, {note}"
    );

    let from = format!(
        "20{:02}-{:02}-01",
        22 + random.below(7),
        random.below(12) + 1
    );
    let small = window(&from, "2029-06-01");
    let slice = all(&generated.series(), &small);
    let held = keys(&slice);
    let tail: Vec<_> = full
        .iter()
        .filter(|item| held.contains(&item.key.as_str()))
        .cloned()
        .collect();
    assert_eq!(slice, tail, "a window is a slice, {note}");
    let inside = full
        .iter()
        .skip_while(|item| item.start_utc < window_start(&from))
        .take_while(|item| item.start_utc < window_start("2029-05-30"));
    for item in inside {
        assert!(
            held.contains(&item.key.as_str()),
            "seeking misses {item:?}, {note}"
        );
    }

    let Ok(RuleText::Computable(parsed)) = parse_rule(&generated.rule) else {
        panic!("not computable, {note}");
    };
    let printed = print_rule(&parsed);
    assert_eq!(
        parse_rule(&printed),
        Ok(RuleText::Computable(parsed.clone())),
        "{note}"
    );

    if let Some(count) = parsed.count {
        assert!(full.len() <= count as usize, "count, {note}");
        let bounds = series_bounds(&generated.series()).expect("bounds");
        let never_matches = full.len() == 1;
        if !never_matches
            && bounds
                .last_utc
                .is_some_and(|last| last < window_start("2029-12-01"))
        {
            assert_eq!(full.len(), count as usize, "count, {note}");
        }
    }

    let bounds = series_bounds(&generated.series()).expect("bounds");
    for item in &full {
        assert!(item.start_utc >= bounds.first_utc, "bounds, {note}");
        assert!(
            bounds.last_utc.is_none_or(|last| item.end_utc <= last),
            "bounds, {note}"
        );
    }

    let Some(picked) = full
        .get(random.below(full.len().max(1) as u64) as usize)
        .cloned()
    else {
        return;
    };
    let found = occurrence_at(&generated.series(), &picked.key).expect("occurrence");
    assert_eq!(
        found.map(|item| item.key),
        Some(picked.key.clone()),
        "{note}"
    );
    let next = next_occurrence(
        &generated.series(),
        picked.start_utc - 1,
        "Europe/Amsterdam",
    )
    .expect("next")
    .expect("an occurrence");
    assert_eq!(next.start_utc, picked.start_utc, "{note}");

    if picked.key != full[0].key {
        match split_at(&generated.series(), &picked.key) {
            Ok(parts) => {
                let head_rule = print_rule(&parts.head);
                let tail_rule = print_rule(&parts.tail);
                let start = at_key(&generated.start, picked.key.as_str());
                let part = |start, rrule| Series {
                    start,
                    end: start,
                    rrule: Some(rrule),
                    rdates: &[],
                    exdates: &[],
                };
                let whole = all(&part(&generated.start, generated.rule.as_str()), &wide);
                let head = all(&part(&generated.start, head_rule.as_str()), &wide);
                let tail = all(&part(&start, tail_rule.as_str()), &wide);
                let mut joined = keys(&head);
                joined.extend(keys(&tail));
                assert_eq!(joined, keys(&whole), "head plus tail, {note}");
            }
            Err(error) => assert!(
                error.to_string().contains("without changing"),
                "{error}, {note}"
            ),
        }
    }

    generated.rdates = vec![picked.key.as_str().into()];
    assert_eq!(
        keys(&all(&generated.series(), &wide)),
        keys(&full),
        "rdates, {note}"
    );
    generated.exdates = vec![picked.key.as_str().into()];
    let without = all(&generated.series(), &wide);
    assert_eq!(
        without.len() + 1,
        full.len(),
        "an exdate removes one, {note}"
    );
    assert!(
        occurrence_at(&generated.series(), &picked.key)
            .expect("occurrence")
            .is_none()
    );
}

fn at_key(like: &EventTime, key: &str) -> EventTime {
    match like {
        EventTime::Date { .. } => EventTime::Date {
            date: DateKey::parse(key).expect("date"),
        },
        EventTime::Floating { .. } => EventTime::Floating { local: local(key) },
        EventTime::Utc { .. } => EventTime::Utc { local: local(key) },
        EventTime::Zoned { tz, .. } => EventTime::Zoned {
            local: local(key),
            tz: tz.clone(),
        },
    }
}

fn window_start(date: &str) -> i64 {
    let local = local(&format!("{date}T00:00:00"));
    let time = EventTime::Utc { local };
    skriuw_recurrence::to_utc_ms(&time, "UTC")
        .expect("instant")
        .utc_ms()
        + 86_400_000
}

#[test]
fn random_series_hold_every_property() {
    (0..GATE).for_each(check);
}

#[test]
#[ignore = "one million cases"]
fn random_series_hold_every_property_long() {
    (GATE..LONG).for_each(check);
}

#[test]
fn random_bytes_never_panic() {
    let mut random = Random(7);
    let pieces = [
        "FREQ=",
        "DAILY",
        "MONTHLY",
        ";",
        "=",
        "COUNT",
        "BYDAY=",
        "-1",
        "MO",
        ",",
        "UNTIL=",
        "20261301",
        "T250000Z",
        "é",
        "\n",
        "INTERVAL=",
        "99999999999999999999",
        "BYSETPOS=",
        "0",
        "RRULE:",
        " ",
    ];
    for _ in 0..GATE {
        let text: String = (0..random.below(12))
            .map(|_| random.pick(&pieces))
            .collect();
        if let Ok(RuleText::Computable(rule)) = parse_rule(&text) {
            assert_eq!(
                parse_rule(&print_rule(&rule)),
                Ok(RuleText::Computable(rule)),
                "{text}"
            );
        }
        assert!(LocalDateTime::parse(&text).is_err() && DateKey::parse(&text).is_err());
    }
}
