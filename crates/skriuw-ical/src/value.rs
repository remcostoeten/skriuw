use skriuw_recurrence::{DateKey, EventTime, LocalDateTime, offset_at, to_utc_ms};

use crate::line::Property;

/// A time value as written, before any zone is resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RawTime {
    Date(String),
    Local(String),
    Utc(String),
}

fn digits(text: &str) -> bool {
    text.bytes().all(|byte| byte.is_ascii_digit())
}

/// `20261130` to `2026-11-30`.
pub(crate) fn date_key(text: &str) -> Option<String> {
    (text.len() == 8 && digits(text))
        .then(|| format!("{}-{}-{}", &text[..4], &text[4..6], &text[6..]))
        .filter(|key| DateKey::parse(key).is_ok())
}

/// `20261130T090000` to `2026-11-30T09:00:00`.
pub(crate) fn local_key(text: &str) -> Option<String> {
    let (date, time) = text.split_once('T')?;
    if time.len() != 6 || !digits(time) {
        return None;
    }
    let key = format!(
        "{}T{}:{}:{}",
        date_key(date)?,
        &time[..2],
        &time[2..4],
        &time[4..]
    );
    LocalDateTime::parse(&key).is_ok().then_some(key)
}

pub(crate) fn raw_times(property: &Property) -> Vec<RawTime> {
    let is_date = property
        .param("VALUE")
        .is_some_and(|value| value.raw.eq_ignore_ascii_case("DATE"));
    property
        .value_text()
        .split(',')
        .map(str::trim)
        .filter_map(|value| {
            if is_date || value.len() == 8 {
                return date_key(value).map(RawTime::Date);
            }
            if let Some(utc) = value.strip_suffix('Z') {
                return local_key(utc).map(RawTime::Utc);
            }
            local_key(value).map(RawTime::Local)
        })
        .collect()
}

/// Seconds of an ISO 8601 duration such as `-PT15M` or `P1DT2H`.
pub(crate) fn duration_seconds(text: &str) -> Option<i64> {
    let (sign, rest) = match text.as_bytes().first()? {
        b'-' => (-1, &text[1..]),
        b'+' => (1, &text[1..]),
        _ => (1, text),
    };
    let rest = rest.strip_prefix('P')?;
    let (days_part, time_part) = rest.split_once('T').unwrap_or((rest, ""));
    let mut total = 0_i64;
    let mut number = String::new();
    for (part, units) in [
        (days_part, [('W', 604_800), ('D', 86_400)].as_slice()),
        (time_part, [('H', 3_600), ('M', 60), ('S', 1)].as_slice()),
    ] {
        for character in part.chars() {
            if character.is_ascii_digit() {
                number.push(character);
                continue;
            }
            let (_, size) = units.iter().find(|(unit, _)| *unit == character)?;
            total = total.checked_add(number.parse::<i64>().ok()?.checked_mul(*size)?)?;
            number.clear();
        }
        if !number.is_empty() {
            return None;
        }
    }
    Some(sign * total)
}

/// The key of a raw time in the frame of an event start: a date for an
/// all-day event, else a local time. UTC values move into the start's zone.
pub(crate) fn key_in_frame(raw: &RawTime, start: &EventTime) -> Option<String> {
    match (raw, start) {
        (RawTime::Date(date), EventTime::Date { .. }) => Some(date.clone()),
        (RawTime::Date(date), _) => Some(format!("{date}T{}", time_of(start)?)),
        (RawTime::Local(local), EventTime::Date { .. }) => Some(local[..10].to_owned()),
        (RawTime::Local(local), _) => Some(local.clone()),
        (RawTime::Utc(local), EventTime::Zoned { tz, .. }) => {
            let utc = to_utc_ms(
                &EventTime::Utc {
                    local: LocalDateTime::parse(local).ok()?,
                },
                "UTC",
            )
            .ok()?
            .utc_ms();
            let shifted = utc + i64::from(offset_at(tz, utc).ok()?) * 1_000;
            Some(local_from_ms(shifted))
        }
        (RawTime::Utc(local), EventTime::Date { .. }) => Some(local[..10].to_owned()),
        (RawTime::Utc(local), _) => Some(local.clone()),
    }
}

fn time_of(time: &EventTime) -> Option<String> {
    match time {
        EventTime::Date { .. } => None,
        EventTime::Floating { local }
        | EventTime::Zoned { local, .. }
        | EventTime::Utc { local } => Some(local.to_string()[11..].to_owned()),
    }
}

pub(crate) fn local_from_ms(ms: i64) -> String {
    let seconds = ms.div_euclid(1_000);
    let days = seconds.div_euclid(86_400);
    let rest = seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}",
        rest / 3_600,
        rest / 60 % 60,
        rest % 60
    )
}

pub(crate) fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

pub(crate) fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = year - i64::from(month <= 2);
    let era = year.div_euclid(400);
    let yoe = year.rem_euclid(400);
    let shifted = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * shifted + 2) / 5 + day - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// Seconds since 1970 of a local key, ignoring zones.
pub(crate) fn key_seconds(key: &str) -> Option<i64> {
    let number = |range: std::ops::Range<usize>| key.get(range)?.parse::<i64>().ok();
    let days = days_from_civil(number(0..4)?, number(5..7)?, number(8..10)?);
    if key.len() == 10 {
        return Some(days * 86_400);
    }
    Some(days * 86_400 + number(11..13)? * 3_600 + number(14..16)? * 60 + number(17..19)?)
}

pub(crate) fn key_from_seconds(seconds: i64, date_only: bool) -> String {
    let local = local_from_ms(seconds * 1_000);
    if date_only {
        local[..10].to_owned()
    } else {
        local
    }
}

/// `2026-11-30T09:00:00` to `20261130T090000`.
pub(crate) fn compact(key: &str) -> String {
    key.replace(['-', ':'], "")
}
