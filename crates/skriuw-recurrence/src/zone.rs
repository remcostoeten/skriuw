use std::{cell::RefCell, collections::BTreeMap};

use jiff::{
    Timestamp,
    civil::DateTime,
    tz::{AmbiguousOffset, TimeZone},
};

use crate::{
    civil::from_seconds,
    series::RecurrenceError,
    time::{DateKey, EventTime, LocalDateTime},
    windows_zones::CLDR_48_WINDOWS_ZONES,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resolved {
    Exact(i64),
    ShiftedForward(i64),
    FirstOfTwo(i64),
}

impl Resolved {
    pub fn utc_ms(self) -> i64 {
        match self {
            Self::Exact(value) | Self::ShiftedForward(value) | Self::FirstOfTwo(value) => value,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ZoneName {
    Iana(String),
    WindowsMapped(String),
    Unknown,
}

/// Looked up zones by name. jiff has no cache without `std`.
#[derive(Debug, Default)]
pub struct Zones {
    known: RefCell<BTreeMap<String, TimeZone>>,
    pub(crate) last_window: RefCell<Option<(WindowKey, (i64, i64))>>,
}

pub(crate) type WindowKey = (String, DateKey, DateKey);

thread_local! {
    static SHARED: Zones = Zones::default();
}

/// Runs a read with the thread's zone cache.
pub fn with_zones<T>(read: impl FnOnce(&Zones) -> T) -> T {
    SHARED.with(read)
}

pub(crate) fn instant(zone: &TimeZone, wall: DateTime) -> Option<Resolved> {
    let ambiguous = zone.to_ambiguous_timestamp(wall);
    let kind = ambiguous.offset();
    let ms = ambiguous.compatible().ok()?.as_millisecond();
    Some(match kind {
        AmbiguousOffset::Unambiguous { .. } => Resolved::Exact(ms),
        AmbiguousOffset::Gap { .. } => Resolved::ShiftedForward(ms),
        AmbiguousOffset::Fold { .. } => Resolved::FirstOfTwo(ms),
    })
}

pub(crate) fn wall_at(zone: &TimeZone, utc_ms: i64) -> Option<DateTime> {
    let timestamp = Timestamp::from_second(utc_ms.div_euclid(1_000)).ok()?;
    let offset = zone.to_offset(timestamp).seconds();
    from_seconds(utc_ms.div_euclid(1_000) + i64::from(offset))
}

impl Zones {
    /// A cache that answers a name with the given POSIX rule, standing for a
    /// device with another zone database.
    pub fn with_posix(name: &str, rule: &str) -> Result<Self, RecurrenceError> {
        let zone = TimeZone::posix(rule).map_err(|_| RecurrenceError::UnknownZone(rule.into()))?;
        Ok(Self {
            known: RefCell::new(BTreeMap::from([(name.into(), zone)])),
            last_window: RefCell::new(None),
        })
    }

    pub(crate) fn get(&self, name: &str) -> Result<TimeZone, RecurrenceError> {
        if let Some(zone) = self.known.borrow().get(name) {
            return Ok(zone.clone());
        }
        let zone = bundled(name).ok_or_else(|| RecurrenceError::UnknownZone(name.into()))?;
        self.known.borrow_mut().insert(name.into(), zone.clone());
        Ok(zone)
    }

    pub(crate) fn of(
        &self,
        time: &EventTime,
        viewer_zone: &str,
    ) -> Result<TimeZone, RecurrenceError> {
        match time {
            EventTime::Utc { .. } => Ok(TimeZone::UTC),
            EventTime::Zoned { tz, .. } => self.get(tz),
            EventTime::Date { .. } | EventTime::Floating { .. } => self.get(viewer_zone),
        }
    }

    pub fn to_utc_ms(
        &self,
        time: &EventTime,
        viewer_zone: &str,
    ) -> Result<Resolved, RecurrenceError> {
        instant(&self.of(time, viewer_zone)?, time.wall()).ok_or(RecurrenceError::OutOfRange)
    }

    pub fn day_of(&self, time: &EventTime, viewer_zone: &str) -> Result<DateKey, RecurrenceError> {
        if matches!(time, EventTime::Date { .. } | EventTime::Floating { .. }) {
            return Ok(DateKey(time.wall().date()));
        }
        let utc_ms = self.to_utc_ms(time, viewer_zone)?.utc_ms();
        wall_at(&self.get(viewer_zone)?, utc_ms)
            .map(|wall| DateKey(wall.date()))
            .ok_or(RecurrenceError::OutOfRange)
    }
}

fn bundled(name: &str) -> Option<TimeZone> {
    if name == "UTC" {
        return Some(TimeZone::UTC);
    }
    let (canonical, data) = jiff_tzdb::get(name)?;
    TimeZone::tzif(canonical, data).ok()
}

pub fn to_utc_ms(time: &EventTime, viewer_zone: &str) -> Result<Resolved, RecurrenceError> {
    with_zones(|zones| zones.to_utc_ms(time, viewer_zone))
}

/// The wall time an instant shows in a zone.
pub fn wall_in_zone(utc_ms: i64, zone: &str) -> Result<LocalDateTime, RecurrenceError> {
    with_zones(|zones| {
        wall_at(&zones.get(zone)?, utc_ms)
            .map(LocalDateTime)
            .ok_or(RecurrenceError::OutOfRange)
    })
}

pub fn day_of(time: &EventTime, viewer_zone: &str) -> Result<DateKey, RecurrenceError> {
    with_zones(|zones| zones.day_of(time, viewer_zone))
}

/// The IANA name of a zone, also for a Windows zone name.
pub fn canonical_zone(name: &str) -> ZoneName {
    if let Some((iana, _)) = jiff_tzdb::get(name) {
        return ZoneName::Iana(iana.into());
    }
    CLDR_48_WINDOWS_ZONES
        .iter()
        .find(|(windows, _)| windows.eq_ignore_ascii_case(name))
        .map_or(ZoneName::Unknown, |(_, iana)| {
            ZoneName::WindowsMapped((*iana).into())
        })
}

pub fn tzdb_version() -> &'static str {
    jiff_tzdb::VERSION
}

/// One change of a zone's offset.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transition {
    pub at_utc: i64,
    pub offset_before_s: i32,
    pub offset_after_s: i32,
    pub abbreviation: String,
    pub dst: bool,
}

impl Zones {
    pub fn transitions(
        &self,
        zone: &str,
        from_utc: i64,
        to_utc: i64,
    ) -> Result<Vec<Transition>, RecurrenceError> {
        let zone = self.get(zone)?;
        let from =
            Timestamp::from_millisecond(from_utc).map_err(|_| RecurrenceError::OutOfRange)?;
        let mut before = zone.to_offset(from).seconds();
        let mut out = Vec::new();
        for transition in zone.following(from) {
            let at_utc = transition.timestamp().as_millisecond();
            if at_utc > to_utc {
                break;
            }
            let after = transition.offset().seconds();
            out.push(Transition {
                at_utc,
                offset_before_s: before,
                offset_after_s: after,
                abbreviation: transition.abbreviation().into(),
                dst: transition.dst().is_dst(),
            });
            before = after;
        }
        Ok(out)
    }
}

/// The offset changes of a zone between two instants, oldest first, for
/// writing a VTIMEZONE. A zone without changes answers an empty list.
pub fn transitions(
    zone: &str,
    from_utc: i64,
    to_utc: i64,
) -> Result<Vec<Transition>, RecurrenceError> {
    with_zones(|zones| zones.transitions(zone, from_utc, to_utc))
}

/// The offset of a zone at an instant, in seconds east of UTC.
pub fn offset_at(zone: &str, utc_ms: i64) -> Result<i32, RecurrenceError> {
    with_zones(|zones| {
        let at = Timestamp::from_millisecond(utc_ms).map_err(|_| RecurrenceError::OutOfRange)?;
        Ok(zones.get(zone)?.to_offset(at).seconds())
    })
}
