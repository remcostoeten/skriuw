use std::{collections::BTreeSet, fs, path::Path, process::ExitCode};

use calcard::icalendar::{
    ICalendar, ICalendarComponentType, ICalendarParameterName, ICalendarProperty, ICalendarValue,
};
use skriuw_ical::{Limits, parse, project, unescape_text};
use skriuw_recurrence::EventTime;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Simple {
    uid: String,
    title: String,
    start: String,
}

fn kind_and_digits(raw: &str, date: bool, zoned: bool) -> String {
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    let kind = if date || digits.len() == 8 {
        "date"
    } else if raw.ends_with('Z') {
        "utc"
    } else if zoned {
        "zoned"
    } else {
        "floating"
    };
    format!("{kind} {digits}")
}

fn ours(bytes: &[u8]) -> Vec<Simple> {
    let Ok(document) = parse(bytes, &Limits::default()) else {
        return Vec::new();
    };
    document
        .events()
        .filter_map(|event| project(&event, &[]))
        .map(|event| {
            let (kind, key) = match &event.start {
                EventTime::Date { date } => ("date", date.to_string()),
                EventTime::Utc { local } => ("utc", local.to_string()),
                EventTime::Zoned { local, .. } => ("zoned", local.to_string()),
                EventTime::Floating { local } => ("floating", local.to_string()),
            };
            let custom = event
                .unsupported
                .iter()
                .any(|reason| matches!(reason, skriuw_ical::Unsupported::CustomZone(_)));
            let kind = if custom { "zoned" } else { kind };
            let digits: String = key.chars().filter(char::is_ascii_digit).collect();
            Simple {
                uid: event.uid,
                title: event.title,
                start: format!("{kind} {digits}"),
            }
        })
        .collect()
}

fn icalendar_crate(text: &str) -> Vec<Simple> {
    let unfolded = icalendar::parser::unfold(text);
    let Ok(calendar) = icalendar::parser::read_calendar(&unfolded) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut stack: Vec<&icalendar::parser::Component<'_>> = calendar.components.iter().collect();
    stack.reverse();
    while let Some(component) = stack.pop() {
        if component.name.as_str().eq_ignore_ascii_case("VEVENT") {
            let value = |name: &str| {
                component
                    .find_prop(name)
                    .map(|property| property.val.as_str().to_owned())
            };
            let Some(start) = component.find_prop("DTSTART") else {
                continue;
            };
            let has = |param: &str, value: Option<&str>| {
                start.params.iter().any(|candidate| {
                    candidate.key.as_str().eq_ignore_ascii_case(param)
                        && value.is_none_or(|value| {
                            candidate
                                .val
                                .as_ref()
                                .is_some_and(|found| found.as_str().eq_ignore_ascii_case(value))
                        })
                })
            };
            out.push(Simple {
                uid: value("UID").unwrap_or_default().trim().to_owned(),
                title: unescape_text(value("SUMMARY").unwrap_or_default().as_bytes()),
                start: kind_and_digits(
                    start.val.as_str().trim(),
                    has("VALUE", Some("DATE")),
                    has("TZID", None),
                ),
            });
        }
        for child in component.components.iter().rev() {
            stack.push(child);
        }
    }
    out
}

fn calcard_crate(text: &str) -> Vec<Simple> {
    let Ok(calendar) = ICalendar::parse(text) else {
        return Vec::new();
    };
    calendar
        .components
        .iter()
        .filter(|component| component.component_type == ICalendarComponentType::VEvent)
        .filter_map(|component| {
            let entry =
                |name: ICalendarProperty| component.entries.iter().find(|entry| entry.name == name);
            let text_of = |name: ICalendarProperty| {
                entry(name)
                    .and_then(|entry| entry.values.first())
                    .and_then(|value| match value {
                        ICalendarValue::Text(text) => Some(text.clone()),
                        _ => None,
                    })
                    .unwrap_or_default()
            };
            let start = entry(ICalendarProperty::Dtstart)?;
            let ICalendarValue::PartialDateTime(at) = start.values.first()? else {
                return None;
            };
            let mut digits = format!(
                "{:04}{:02}{:02}",
                at.year.unwrap_or_default(),
                at.month.unwrap_or_default(),
                at.day.unwrap_or_default()
            );
            let kind = if at.hour.is_none() {
                "date"
            } else {
                digits.push_str(&format!(
                    "{:02}{:02}{:02}",
                    at.hour.unwrap_or_default(),
                    at.minute.unwrap_or_default(),
                    at.second.unwrap_or_default()
                ));
                if at.tz_hour.is_some() {
                    "utc"
                } else if start
                    .params
                    .iter()
                    .any(|param| param.name == ICalendarParameterName::Tzid)
                {
                    "zoned"
                } else {
                    "floating"
                }
            };
            Some(Simple {
                uid: text_of(ICalendarProperty::Uid).trim().to_owned(),
                title: text_of(ICalendarProperty::Summary),
                start: format!("{kind} {digits}"),
            })
        })
        .collect()
}

fn compare(file: &str, oracle: &str, ours: &[Simple], theirs: &[Simple], out: &mut Vec<String>) {
    if ours.len() != theirs.len() {
        out.push(format!(
            "{file} {oracle} count: {} vs {}",
            ours.len(),
            theirs.len()
        ));
        return;
    }
    for (index, (left, right)) in ours.iter().zip(theirs).enumerate() {
        for (field, a, b) in [
            ("uid", &left.uid, &right.uid),
            ("title", &left.title, &right.title),
            ("start", &left.start, &right.start),
        ] {
            if a != b {
                out.push(format!("{file} {oracle} #{index} {field}: {a:?} vs {b:?}"));
            }
        }
    }
}

fn main() -> ExitCode {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let corpus = root.join("../../../__tests__/fixtures/ical");
    let mut files: Vec<_> = fs::read_dir(&corpus)
        .expect("corpus")
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "ics"))
        .collect();
    files.sort();
    let mut disagreements = Vec::new();
    for path in &files {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let bytes = fs::read(path).expect("file");
        let text = String::from_utf8_lossy(bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes))
            .replace("\r\n", "\n")
            .replace('\n', "\r\n");
        let mine = ours(&bytes);
        compare(
            &name,
            "icalendar",
            &mine,
            &icalendar_crate(&text),
            &mut disagreements,
        );
        compare(
            &name,
            "calcard",
            &mine,
            &calcard_crate(&text),
            &mut disagreements,
        );
    }
    let triage = fs::read_to_string(root.join("triage.md")).unwrap_or_default();
    let judged: BTreeSet<&str> = triage
        .lines()
        .filter_map(|line| line.strip_prefix("- `"))
        .filter_map(|line| line.split_once("`: ").map(|(key, _)| key))
        .collect();
    let open: Vec<_> = disagreements
        .iter()
        .filter(|line| !judged.contains(line.as_str()))
        .collect();
    println!(
        "{} files, {} disagreements, {} without a verdict",
        files.len(),
        disagreements.len(),
        open.len()
    );
    for line in &open {
        println!("{line}");
    }
    if open.is_empty() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
