use std::{borrow::Cow, sync::Arc};

use jiff::civil::{Date, DateTime, Time};
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error as _};

use crate::civil::MIN_YEAR;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("not a date or a local time: {0}")]
pub struct TimeSyntaxError(pub String);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct DateKey(pub(crate) Date);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct LocalDateTime(pub(crate) DateTime);

/// The original start of an occurrence: a date for an all-day event and a
/// local time for every other kind.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct OccurrenceKey(String);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum EventTime {
    Date { date: DateKey },
    Floating { local: LocalDateTime },
    Zoned { local: LocalDateTime, tz: Arc<str> },
    Utc { local: LocalDateTime },
}

fn digits(text: &str) -> Option<i16> {
    text.bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| text.parse().ok())
        .flatten()
}

fn parse_date(text: &str) -> Option<Date> {
    let bytes = text.as_bytes();
    if !text.is_ascii() || bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year = digits(&text[..4])?;
    if year < MIN_YEAR {
        return None;
    }
    let month = i8::try_from(digits(&text[5..7])?).ok()?;
    let day = i8::try_from(digits(&text[8..])?).ok()?;
    Date::new(year, month, day).ok()
}

fn parse_local(text: &str) -> Option<DateTime> {
    let bytes = text.as_bytes();
    let separated = text.is_ascii()
        && bytes.len() == 19
        && bytes[10] == b'T'
        && bytes[13] == b':'
        && bytes[16] == b':';
    if !separated {
        return None;
    }
    let hour = i8::try_from(digits(&text[11..13])?).ok()?;
    let minute = i8::try_from(digits(&text[14..16])?).ok()?;
    let second = i8::try_from(digits(&text[17..])?).ok()?;
    let time = Time::new(hour, minute, second, 0).ok()?;
    Some(parse_date(&text[..10])?.to_datetime(time))
}

fn push_digits(out: &mut String, value: i16, width: u32) {
    for place in (0..width).rev() {
        let digit = (value / 10_i16.pow(place)) % 10;
        out.push(char::from(b'0' + u8::try_from(digit).unwrap_or(0)));
    }
}

fn push_date(out: &mut String, date: Date) {
    push_digits(out, date.year(), 4);
    out.push('-');
    push_digits(out, date.month().into(), 2);
    out.push('-');
    push_digits(out, date.day().into(), 2);
}

fn print_date(date: Date) -> String {
    let mut out = String::with_capacity(10);
    push_date(&mut out, date);
    out
}

fn print_local(value: DateTime) -> String {
    let mut out = String::with_capacity(19);
    push_date(&mut out, value.date());
    for (separator, part) in [
        ('T', value.hour()),
        (':', value.minute()),
        (':', value.second()),
    ] {
        out.push(separator);
        push_digits(&mut out, part.into(), 2);
    }
    out
}

impl DateKey {
    pub fn parse(text: &str) -> Result<Self, TimeSyntaxError> {
        parse_date(text)
            .map(Self)
            .ok_or_else(|| TimeSyntaxError(text.into()))
    }
}

impl LocalDateTime {
    pub fn parse(text: &str) -> Result<Self, TimeSyntaxError> {
        parse_local(text)
            .map(Self)
            .ok_or_else(|| TimeSyntaxError(text.into()))
    }
}

impl std::fmt::Display for DateKey {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&print_date(self.0))
    }
}

impl std::fmt::Display for LocalDateTime {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&print_local(self.0))
    }
}

macro_rules! wire_string {
    ($type:ident, $pattern:literal) => {
        impl Serialize for $type {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.collect_str(self)
            }
        }

        impl<'de> Deserialize<'de> for $type {
            fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let text = <Cow<'de, str>>::deserialize(deserializer)?;
                Self::parse(&text).map_err(D::Error::custom)
            }
        }

        impl JsonSchema for $type {
            fn schema_name() -> Cow<'static, str> {
                stringify!($type).into()
            }

            fn json_schema(_: &mut SchemaGenerator) -> Schema {
                json_schema!({ "type": "string", "pattern": $pattern })
            }
        }
    };
}

wire_string!(DateKey, r"^\d{4}-\d{2}-\d{2}$");
wire_string!(LocalDateTime, r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$");

impl OccurrenceKey {
    pub fn parse(text: &str) -> Result<Self, TimeSyntaxError> {
        if parse_date(text).is_none() && parse_local(text).is_none() {
            return Err(TimeSyntaxError(text.into()));
        }
        Ok(Self(text.into()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn of(wall: DateTime, all_day: bool) -> Self {
        Self(if all_day {
            print_date(wall.date())
        } else {
            print_local(wall)
        })
    }
}

impl<'de> Deserialize<'de> for OccurrenceKey {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Self::parse(&text).map_err(D::Error::custom)
    }
}

/// A stored exception: a whole day, or one local time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mark {
    Day(Date),
    At(DateTime),
}

impl Mark {
    pub(crate) fn parse(text: &str) -> Option<Self> {
        parse_date(text)
            .map(Self::Day)
            .or_else(|| parse_local(text).map(Self::At))
    }

    pub(crate) fn date(self) -> Date {
        match self {
            Self::Day(date) => date,
            Self::At(value) => value.date(),
        }
    }
}

impl EventTime {
    pub(crate) fn is_date(&self) -> bool {
        matches!(self, Self::Date { .. })
    }

    pub(crate) fn wall(&self) -> DateTime {
        match self {
            Self::Date { date } => date.0.to_datetime(Time::midnight()),
            Self::Floating { local } | Self::Zoned { local, .. } | Self::Utc { local } => local.0,
        }
    }

    pub(crate) fn at(&self, wall: DateTime) -> Self {
        let local = LocalDateTime(wall);
        match self {
            Self::Date { .. } => Self::Date {
                date: DateKey(wall.date()),
            },
            Self::Floating { .. } => Self::Floating { local },
            Self::Zoned { tz, .. } => Self::Zoned {
                local,
                tz: tz.clone(),
            },
            Self::Utc { .. } => Self::Utc { local },
        }
    }

    pub(crate) fn same_clock(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Zoned { tz: left, .. }, Self::Zoned { tz: right, .. }) => left == right,
            _ => std::mem::discriminant(self) == std::mem::discriminant(other),
        }
    }
}
