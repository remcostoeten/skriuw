use std::time::Instant;

use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Limits, LocalDateTime, Series, Window, expand,
    series_bounds, to_utc_ms,
};

struct Item {
    start: EventTime,
    end: EventTime,
    rule: Option<String>,
}

impl Item {
    fn series(&self) -> Series<'_> {
        Series {
            start: &self.start,
            end: &self.end,
            rrule: self.rule.as_deref(),
            rdates: &[],
            exdates: &[],
        }
    }
}

fn zoned(text: &str, tz: &str) -> EventTime {
    EventTime::Zoned {
        local: LocalDateTime::parse(text).expect("local time"),
        tz: tz.into(),
    }
}

/// The mix of the spike: 50 percent weekly, 10 workdays, 5 daily, 10 every
/// second week, 10 monthly, 3 last workday and 12 yearly all-day.
fn load() -> Vec<Item> {
    let zones = [
        "Europe/Amsterdam",
        "America/New_York",
        "Asia/Tokyo",
        "Europe/London",
    ];
    (0..20_000_usize)
        .map(|index| {
            let date = format!(
                "20{:02}-{:02}-{:02}",
                17 + index % 10,
                index / 10 % 12 + 1,
                index / 7 % 28 + 1
            );
            let hour = 8 + index % 10;
            let tz = zones[(index % 10).saturating_sub(6)];
            let (rule, all_day) = match index % 100 {
                _ if index >= 2_000 => (None, index.is_multiple_of(10)),
                0..=49 => (Some("FREQ=WEEKLY"), false),
                50..=59 => (Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"), false),
                60..=64 => (Some("FREQ=DAILY"), false),
                65..=74 => (Some("FREQ=WEEKLY;INTERVAL=2"), false),
                75..=79 => (Some("FREQ=MONTHLY;BYDAY=-1FR"), false),
                80..=84 => (Some("FREQ=MONTHLY"), false),
                85..=87 => (Some("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1"), false),
                _ => (Some("FREQ=YEARLY"), true),
            };
            let rule = rule.map(|rule| match index / 100 % 5 {
                0 | 1 => rule.to_owned(),
                2 | 3 if !all_day => format!("{rule};UNTIL=20{:02}0601T225959Z", 20 + index % 10),
                _ => format!("{rule};COUNT={}", 5 + index % 100),
            });
            let (start, end) = if all_day {
                let date = DateKey::parse(&date).expect("date");
                (EventTime::Date { date }, EventTime::Date { date })
            } else {
                (
                    zoned(&format!("{date}T{hour:02}:00:00"), tz),
                    zoned(&format!("{date}T{hour:02}:45:00"), tz),
                )
            };
            Item { start, end, rule }
        })
        .collect()
}

fn window(from: &str, to: &str) -> Window {
    Window {
        from: DateKey::parse(from).expect("date"),
        to: DateKey::parse(to).expect("date"),
    }
}

fn median(name: &str, limit_us: u128, mut run: impl FnMut()) {
    let mut times: Vec<u128> = (0..21)
        .map(|_| {
            let started = Instant::now();
            run();
            started.elapsed().as_micros()
        })
        .collect();
    times.sort_unstable();
    println!("{name}: {} us, limit {limit_us} us", times[10]);
    assert!(times[10] <= limit_us, "{name}: {} us", times[10]);
}

fn expand_all(items: &[&Item], window: &Window) {
    for item in items {
        let outcome = expand(
            &item.series(),
            window,
            "Europe/Amsterdam",
            &Limits::default(),
        );
        assert!(matches!(outcome, Ok(ExpandOutcome::Complete(_))));
    }
}

#[test]
#[ignore = "release only"]
fn expansion_stays_inside_the_budget() {
    let items = load();
    let six_weeks = window("2026-11-09", "2026-12-21");
    let year = window("2026-01-01", "2027-01-01");
    let bounds: Vec<_> = items
        .iter()
        .map(|item| series_bounds(&item.series()).expect("bounds"))
        .collect();
    let within = |from: i64, to: i64| -> Vec<&Item> {
        items
            .iter()
            .zip(&bounds)
            .filter(|(_, bounds)| {
                bounds.first_utc < to && bounds.last_utc.is_none_or(|last| last > from)
            })
            .map(|(item, _)| item)
            .collect()
    };
    let series: Vec<&Item> = items[..2_000].iter().collect();
    let soon = within(1_794_000_000_000, 1_797_900_000_000);
    let this_year = within(1_767_100_000_000, 1_798_800_000_000);
    median("resolve 20,000 starts", 3_000, || {
        for item in &items {
            to_utc_ms(&item.start, "Europe/Amsterdam").expect("instant");
        }
    });
    median("6 weeks of 2,000 series", 12_000, || {
        expand_all(&series, &six_weeks)
    });
    median("6 weeks inside the bounds", 7_000, || {
        expand_all(&soon, &six_weeks)
    });
    median("1 year inside the bounds", 30_000, || {
        expand_all(&this_year, &year)
    });
    median("bounds of 20,000", 13_000, || {
        for item in &items {
            series_bounds(&item.series()).expect("bounds");
        }
    });
    let endless = Item {
        start: zoned("2010-01-01T09:00:00", "Europe/Amsterdam"),
        end: zoned("2010-01-01T10:00:00", "Europe/Amsterdam"),
        rule: Some("FREQ=DAILY".into()),
    };
    median("an endless daily rule", 45, || {
        expand_all(&[&endless], &window("2026-11-30", "2026-12-03"));
    });
}
