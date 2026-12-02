use jiff::civil::{Date, DateTime, Time, Weekday};

use crate::{
    civil::MIN_YEAR,
    time::{DateKey, LocalDateTime},
};

const MAX_RULE_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Frequency {
    Secondly,
    Minutely,
    Hourly,
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Until {
    Date(DateKey),
    Local(LocalDateTime),
    Utc(LocalDateTime),
}

/// A weekday, with its position in the month or year when that is not zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WeekdayRule {
    pub nth: i16,
    pub weekday: Weekday,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub freq: Frequency,
    pub interval: u32,
    pub count: Option<u32>,
    pub until: Option<Until>,
    pub by_month: Vec<i8>,
    pub by_week_no: Vec<i8>,
    pub by_year_day: Vec<i16>,
    pub by_month_day: Vec<i8>,
    pub by_day: Vec<WeekdayRule>,
    pub by_hour: Vec<i8>,
    pub by_minute: Vec<i8>,
    pub by_second: Vec<i8>,
    pub by_set_pos: Vec<i16>,
    pub wkst: Weekday,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RuleText {
    Computable(Box<Rule>),
    Unsupported { reason: UnsupportedRule },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UnsupportedRule {
    Rscale,
    ExRule,
    MultipleRules,
    SubDaily,
    UnknownPart(String),
    OutOfRange(&'static str),
    Contradiction(&'static str),
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("malformed recurrence rule: {0}")]
pub struct RuleSyntaxError(pub String);

const WEEKDAYS: [(&str, Weekday); 7] = [
    ("MO", Weekday::Monday),
    ("TU", Weekday::Tuesday),
    ("WE", Weekday::Wednesday),
    ("TH", Weekday::Thursday),
    ("FR", Weekday::Friday),
    ("SA", Weekday::Saturday),
    ("SU", Weekday::Sunday),
];

const FREQUENCIES: [(&str, Frequency); 7] = [
    ("SECONDLY", Frequency::Secondly),
    ("MINUTELY", Frequency::Minutely),
    ("HOURLY", Frequency::Hourly),
    ("DAILY", Frequency::Daily),
    ("WEEKLY", Frequency::Weekly),
    ("MONTHLY", Frequency::Monthly),
    ("YEARLY", Frequency::Yearly),
];

enum Failure {
    Syntax,
    Unsupported(UnsupportedRule),
}

fn weekday(code: &str) -> Option<Weekday> {
    WEEKDAYS
        .iter()
        .find(|(name, _)| *name == code)
        .map(|(_, day)| *day)
}

fn weekday_code(day: Weekday) -> &'static str {
    WEEKDAYS
        .iter()
        .find(|(_, candidate)| *candidate == day)
        .map_or("MO", |(name, _)| name)
}

fn number(text: &str) -> Result<i64, Failure> {
    let body = text.strip_prefix(['+', '-']).unwrap_or(text);
    if body.is_empty() || !body.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(Failure::Syntax);
    }
    Ok(text.parse().unwrap_or(i64::MAX))
}

fn list<T: TryFrom<i64> + Ord>(
    value: &str,
    part: &'static str,
    low: i64,
    high: i64,
) -> Result<Vec<T>, Failure> {
    let mut out = Vec::new();
    for item in value.split(',') {
        let parsed = number(item)?;
        let in_range = (low..=high).contains(&parsed) && (low >= 0 || parsed != 0);
        let converted = T::try_from(parsed).ok().filter(|_| in_range);
        out.push(converted.ok_or(Failure::Unsupported(UnsupportedRule::OutOfRange(part)))?);
    }
    out.sort();
    out.dedup();
    Ok(out)
}

fn weekdays(value: &str) -> Result<Vec<WeekdayRule>, Failure> {
    let mut out = Vec::new();
    for item in value.split(',') {
        if !item.is_ascii() || item.len() < 2 {
            return Err(Failure::Syntax);
        }
        let (position, code) = item.split_at(item.len() - 2);
        let weekday = weekday(code).ok_or(Failure::Syntax)?;
        let nth = if position.is_empty() {
            0
        } else {
            number(position)?
        };
        if !(-53..=53).contains(&nth) || (nth == 0 && !position.is_empty()) {
            return Err(Failure::Unsupported(UnsupportedRule::OutOfRange("BYDAY")));
        }
        out.push(WeekdayRule {
            nth: i16::try_from(nth).map_err(|_| Failure::Syntax)?,
            weekday,
        });
    }
    out.sort_by_key(|day| (day.weekday.to_monday_zero_offset(), day.nth));
    out.dedup();
    Ok(out)
}

pub(crate) fn basic_date(text: &str) -> Option<Date> {
    if text.len() != 8 || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let year: i16 = text[..4].parse().ok()?;
    Date::new(year, text[4..6].parse().ok()?, text[6..].parse().ok()?)
        .ok()
        .filter(|date| date.year() >= MIN_YEAR)
}

fn basic_local(text: &str) -> Option<DateTime> {
    if !text.is_ascii() || text.len() != 15 || text.as_bytes()[8] != b'T' {
        return None;
    }
    let clock = &text[9..];
    if !clock.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let second: i8 = clock[4..].parse().ok()?;
    let second = if second == 60 { 59 } else { second };
    let time = Time::new(
        clock[..2].parse().ok()?,
        clock[2..4].parse().ok()?,
        second,
        0,
    )
    .ok()?;
    Some(basic_date(&text[..8])?.to_datetime(time))
}

fn until(text: &str) -> Option<Until> {
    if let Some(local) = text.strip_suffix('Z') {
        return basic_local(local).map(|value| Until::Utc(LocalDateTime(value)));
    }
    basic_date(text)
        .map(|date| Until::Date(DateKey(date)))
        .or_else(|| basic_local(text).map(|value| Until::Local(LocalDateTime(value))))
}

fn positive(value: &str, part: &'static str) -> Result<u32, Failure> {
    let parsed = number(value)?;
    u32::try_from(parsed)
        .ok()
        .filter(|parsed| *parsed > 0 && *parsed <= i32::MAX as u32)
        .ok_or(Failure::Unsupported(UnsupportedRule::OutOfRange(part)))
}

fn read(text: &str) -> Result<Rule, Failure> {
    let mut rule = Rule::every(Frequency::Daily);
    let mut seen: Vec<&str> = Vec::new();
    for part in text.trim_end_matches(';').split(';') {
        let (name, value) = part.split_once('=').ok_or(Failure::Syntax)?;
        if value.is_empty() || seen.contains(&name) {
            return Err(Failure::Syntax);
        }
        seen.push(name);
        match name {
            "FREQ" => {
                rule.freq = FREQUENCIES
                    .iter()
                    .find(|(known, _)| *known == value)
                    .map(|(_, freq)| *freq)
                    .ok_or(Failure::Syntax)?;
            }
            "INTERVAL" => rule.interval = positive(value, "INTERVAL")?,
            "COUNT" => rule.count = Some(positive(value, "COUNT")?),
            "UNTIL" => rule.until = Some(until(value).ok_or(Failure::Syntax)?),
            "BYMONTH" => rule.by_month = list(value, "BYMONTH", 1, 12)?,
            "BYWEEKNO" => rule.by_week_no = list(value, "BYWEEKNO", -53, 53)?,
            "BYYEARDAY" => rule.by_year_day = list(value, "BYYEARDAY", -366, 366)?,
            "BYMONTHDAY" => rule.by_month_day = list(value, "BYMONTHDAY", -31, 31)?,
            "BYDAY" => rule.by_day = weekdays(value)?,
            "BYHOUR" => rule.by_hour = list(value, "BYHOUR", 0, 23)?,
            "BYMINUTE" => rule.by_minute = list(value, "BYMINUTE", 0, 59)?,
            "BYSECOND" => rule.by_second = list(value, "BYSECOND", 0, 60)?,
            "BYSETPOS" => rule.by_set_pos = list(value, "BYSETPOS", -366, 366)?,
            "WKST" => rule.wkst = weekday(value).ok_or(Failure::Syntax)?,
            "RSCALE" | "SKIP" => return Err(Failure::Unsupported(UnsupportedRule::Rscale)),
            other => {
                return Err(Failure::Unsupported(UnsupportedRule::UnknownPart(
                    other.into(),
                )));
            }
        }
    }
    if !seen.contains(&"FREQ") {
        return Err(Failure::Syntax);
    }
    match rule.refusal() {
        Some(reason) => Err(Failure::Unsupported(reason)),
        None => Ok(rule),
    }
}

impl Rule {
    pub fn every(freq: Frequency) -> Self {
        Self {
            freq,
            interval: 1,
            count: None,
            until: None,
            by_month: Vec::new(),
            by_week_no: Vec::new(),
            by_year_day: Vec::new(),
            by_month_day: Vec::new(),
            by_day: Vec::new(),
            by_hour: Vec::new(),
            by_minute: Vec::new(),
            by_second: Vec::new(),
            by_set_pos: Vec::new(),
            wkst: Weekday::Monday,
        }
    }

    fn has_by_part(&self) -> bool {
        !(self.by_month.is_empty()
            && self.by_week_no.is_empty()
            && self.by_year_day.is_empty()
            && self.by_month_day.is_empty()
            && self.by_day.is_empty()
            && self.by_hour.is_empty()
            && self.by_minute.is_empty()
            && self.by_second.is_empty())
    }

    /// Why the engine does not compute this rule, or `None` when it does.
    /// `parse_rule` applies it, and `expand` repeats it for a built rule.
    pub fn refusal(&self) -> Option<UnsupportedRule> {
        let numbered = self.by_day.iter().any(|day| day.nth != 0);
        if matches!(
            self.freq,
            Frequency::Secondly | Frequency::Minutely | Frequency::Hourly
        ) {
            return Some(UnsupportedRule::SubDaily);
        }
        if self.interval == 0 {
            return Some(UnsupportedRule::OutOfRange("INTERVAL"));
        }
        let contradiction = if self.count.is_some() && self.until.is_some() {
            "COUNT with UNTIL"
        } else if numbered && !matches!(self.freq, Frequency::Monthly | Frequency::Yearly) {
            "BYDAY with a number"
        } else if numbered && !self.by_week_no.is_empty() {
            "BYDAY with a number and BYWEEKNO"
        } else if !self.by_set_pos.is_empty() && !self.has_by_part() {
            "BYSETPOS without another BY part"
        } else if !self.by_week_no.is_empty() && self.freq != Frequency::Yearly {
            "BYWEEKNO outside YEARLY"
        } else if !self.by_year_day.is_empty() && self.freq != Frequency::Yearly {
            "BYYEARDAY outside YEARLY"
        } else if !self.by_month_day.is_empty() && self.freq == Frequency::Weekly {
            "BYMONTHDAY with WEEKLY"
        } else {
            return None;
        };
        Some(UnsupportedRule::Contradiction(contradiction))
    }
}

/// Reads a rule, with or without the `RRULE:` prefix. A rule the engine cannot
/// compute is named, so the caller keeps its text.
pub fn parse_rule(text: &str) -> Result<RuleText, RuleSyntaxError> {
    let trimmed = text.trim();
    let malformed = || RuleSyntaxError(trimmed.chars().take(80).collect());
    if trimmed.is_empty() || !trimmed.is_ascii() {
        return Err(malformed());
    }
    if trimmed.len() > MAX_RULE_BYTES {
        return Ok(RuleText::Unsupported {
            reason: UnsupportedRule::OutOfRange("length"),
        });
    }
    let upper = trimmed.to_ascii_uppercase();
    if upper.starts_with("EXRULE") {
        return Ok(RuleText::Unsupported {
            reason: UnsupportedRule::ExRule,
        });
    }
    if upper.lines().count() > 1 {
        return Ok(RuleText::Unsupported {
            reason: UnsupportedRule::MultipleRules,
        });
    }
    match read(upper.strip_prefix("RRULE:").unwrap_or(&upper)) {
        Ok(rule) => Ok(RuleText::Computable(Box::new(rule))),
        Err(Failure::Unsupported(reason)) => Ok(RuleText::Unsupported { reason }),
        Err(Failure::Syntax) => Err(malformed()),
    }
}

fn joined<T: ToString>(values: &[T]) -> String {
    values
        .iter()
        .map(T::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

fn compact(text: String) -> String {
    text.replace(['-', ':'], "")
}

/// The rule in one canonical part order, without default parts.
pub fn print_rule(rule: &Rule) -> String {
    let freq = FREQUENCIES
        .iter()
        .find(|(_, freq)| *freq == rule.freq)
        .map_or("DAILY", |(name, _)| name);
    let mut out = format!("FREQ={freq}");
    let mut push = |name: &str, value: String| {
        if !value.is_empty() {
            out.push_str(&format!(";{name}={value}"));
        }
    };
    if rule.interval != 1 {
        push("INTERVAL", rule.interval.to_string());
    }
    if let Some(count) = rule.count {
        push("COUNT", count.to_string());
    }
    match rule.until {
        Some(Until::Date(date)) => push("UNTIL", compact(date.to_string())),
        Some(Until::Local(local)) => push("UNTIL", compact(local.to_string())),
        Some(Until::Utc(local)) => push("UNTIL", compact(local.to_string()) + "Z"),
        None => {}
    }
    push("BYMONTH", joined(&rule.by_month));
    push("BYWEEKNO", joined(&rule.by_week_no));
    push("BYYEARDAY", joined(&rule.by_year_day));
    push("BYMONTHDAY", joined(&rule.by_month_day));
    let days: Vec<String> = rule
        .by_day
        .iter()
        .map(|day| match day.nth {
            0 => weekday_code(day.weekday).into(),
            nth => format!("{nth}{}", weekday_code(day.weekday)),
        })
        .collect();
    push("BYDAY", days.join(","));
    push("BYHOUR", joined(&rule.by_hour));
    push("BYMINUTE", joined(&rule.by_minute));
    push("BYSECOND", joined(&rule.by_second));
    push("BYSETPOS", joined(&rule.by_set_pos));
    if rule.wkst != Weekday::Monday {
        push("WKST", weekday_code(rule.wkst).into());
    }
    out
}

/// Whether two rule texts mean the same: part order, letter case and default
/// parts make no difference. Two texts the engine cannot compute are equal
/// only when they are the same text.
pub fn rule_equivalent(left: &str, right: &str) -> bool {
    match (parse_rule(left), parse_rule(right)) {
        (Ok(RuleText::Computable(left)), Ok(RuleText::Computable(right))) => left == right,
        _ => left == right,
    }
}
