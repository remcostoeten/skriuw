use std::process::Command;

use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Limits, LocalDateTime, RuleText, Series, Window, expand,
    parse_rule,
};

const TRIAGE: &str = include_str!("../../../__tests__/fixtures/recurrence/triage.json");

#[derive(serde::Deserialize)]
struct Triaged {
    start: String,
    rrule: String,
    verdict: String,
}

#[test]
#[ignore = "needs python with dateutil 2.9"]
fn random_rules_agree_with_dateutil() {
    let cache = concat!(env!("CARGO_TARGET_TMPDIR"), "/recurrence-differential.txt");
    let text = std::fs::read_to_string(cache).unwrap_or_else(|_| {
        let output = Command::new("python3")
            .args([
                concat!(env!("CARGO_MANIFEST_DIR"), "/tests/differential.py"),
                "20000",
            ])
            .output()
            .expect("python3");
        let text = String::from_utf8(output.stdout).expect("text");
        std::fs::write(cache, &text).expect("cache");
        text
    });
    let limits = Limits {
        max_occurrences: 200_000,
        max_steps: 2_000_000,
    };
    let triaged: Vec<Triaged> = serde_json::from_str(TRIAGE).expect("triage");
    let mut open = Vec::new();
    let mut compared = 0;
    for line in text.lines() {
        let fields: Vec<&str> = line.split('|').collect();
        let [start, rrule, end, want] = fields[..] else {
            panic!("malformed line {line}");
        };
        if triaged
            .iter()
            .any(|known| known.start == start && known.rrule == rrule && !known.verdict.is_empty())
        {
            continue;
        }
        if matches!(parse_rule(rrule), Ok(RuleText::Unsupported { .. })) {
            continue;
        }
        compared += 1;
        let local = LocalDateTime::parse(start).expect("local time");
        let time = EventTime::Utc { local };
        let series = Series {
            start: &time,
            end: &time,
            rrule: Some(rrule),
            rdates: &[],
            exdates: &[],
        };
        let window = Window {
            from: DateKey::parse(&start[..10]).expect("date"),
            to: DateKey::parse(end).expect("date"),
        };
        let found = match expand(&series, &window, "UTC", &limits).expect("expand") {
            ExpandOutcome::Complete(found) => found,
            other => panic!("{line}: {other:?}"),
        };
        let keys = found.iter().map(|item| item.key.as_str());
        let want = want.split(' ').filter(|date| &date[..10] < end);
        if !keys.take(40).eq(want) {
            open.push(format!("{start} {rrule}"));
        }
    }
    println!("compared {compared}");
    assert!(compared > 18_000, "compared {compared}");
    assert!(open.is_empty(), "{} open\n{}", open.len(), open.join("\n"));
}
