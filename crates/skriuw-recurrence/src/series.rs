use std::{cell::RefCell, collections::HashMap};

use jiff::{
    civil::{Date, DateTime, Time},
    tz::TimeZone,
};
use serde::{Deserialize, Serialize};

use crate::{
    civil::{DAY_SECONDS, add_days, clamp_days, days, from_seconds, seconds},
    engine::{Step, until_wall, walk},
    rule::{Rule, RuleSyntaxError, RuleText, UnsupportedRule, Until, parse_rule},
    time::{DateKey, EventTime, Mark, OccurrenceKey},
    zone::{Resolved, Zones, instant, wall_at, with_zones},
};

const WIDEST_OFFSET_MS: i64 = 14 * 3_600 * 1_000;
const UTC: &str = "UTC";

#[derive(Debug, Clone, Copy)]
pub struct Series<'a> {
    pub start: &'a EventTime,
    pub end: &'a EventTime,
    pub rrule: Option<&'a str>,
    pub rdates: &'a [String],
    pub exdates: &'a [String],
}

/// Days in the viewer's zone, `to` exclusive.
#[derive(Debug, Clone, Copy)]
pub struct Window {
    pub from: DateKey,
    pub to: DateKey,
}

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_occurrences: usize,
    pub max_steps: u32,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_occurrences: 5_000,
            max_steps: 200_000,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Expanded {
    pub key: OccurrenceKey,
    pub start: EventTime,
    pub end: EventTime,
    pub start_utc: i64,
    pub end_utc: i64,
    pub shifted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TruncateReason {
    Occurrences,
    Steps,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExpandOutcome {
    Complete(Vec<Expanded>),
    Truncated {
        occurrences: Vec<Expanded>,
        reason: TruncateReason,
    },
    Unsupported {
        master: Option<Box<Expanded>>,
        reason: UnsupportedRule,
    },
}

/// The instants a series can touch in any viewer's zone. `last_utc` is `None`
/// for a series without an end.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeriesBounds {
    pub first_utc: i64,
    pub last_utc: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RecurrenceError {
    #[error("unknown time zone: {0}")]
    UnknownZone(String),
    #[error("the end lies before the start")]
    EndBeforeStart,
    #[error("the start and the end are different kinds of time")]
    MixedTimes,
    #[error("the date is outside the supported range")]
    OutOfRange,
    #[error("malformed exception date: {0}")]
    MalformedException(String),
    #[error(transparent)]
    MalformedRule(#[from] RuleSyntaxError),
    #[error("a series cannot be split at its first date")]
    SplitAtStart,
    #[error("the series has no date {0} in its rule")]
    NotInRule(String),
    #[error("the rule cannot be split without changing its dates")]
    NotSplittable,
    #[error("the rule cannot be computed")]
    Unsupported(UnsupportedRule),
}

enum Length {
    Days(i64),
    Civil(i64),
    Exact(i64),
}

const PARSED_RULES: usize = 4_096;

thread_local! {
    static RULES: RefCell<HashMap<String, RuleText>> = RefCell::new(HashMap::new());
}

/// Parses a rule once per thread, since a view reads the same series again
/// on every change.
fn parsed_rule(text: &str) -> Result<RuleText, RuleSyntaxError> {
    if let Some(known) = RULES.with(|rules| rules.borrow().get(text).cloned()) {
        return Ok(known);
    }
    let parsed = parse_rule(text)?;
    RULES.with(|rules| {
        let mut rules = rules.borrow_mut();
        if rules.len() >= PARSED_RULES {
            rules.clear();
        }
        rules.insert(text.to_owned(), parsed.clone());
    });
    Ok(parsed)
}

pub(crate) struct Compiled<'a> {
    series: &'a Series<'a>,
    pub(crate) wall: DateTime,
    pub(crate) all_day: bool,
    pub(crate) rule: Option<Rule>,
    unsupported: Option<UnsupportedRule>,
    zone: TimeZone,
    end_zone: TimeZone,
    length: Length,
    rdates: Vec<DateTime>,
    exdays: Vec<Date>,
    exwalls: Vec<DateTime>,
}

fn marks(texts: &[String]) -> Result<Vec<Mark>, RecurrenceError> {
    texts
        .iter()
        .map(|text| {
            Mark::parse(text).ok_or_else(|| RecurrenceError::MalformedException(text.clone()))
        })
        .collect()
}

impl<'a> Compiled<'a> {
    pub(crate) fn new(
        zones: &Zones,
        series: &'a Series<'a>,
        viewer_zone: &str,
    ) -> Result<Self, RecurrenceError> {
        let (mut rule, unsupported) = match series.rrule.map(parsed_rule).transpose()? {
            None => (None, None),
            Some(RuleText::Computable(rule)) => (Some(*rule), None),
            Some(RuleText::Unsupported { reason }) => (None, Some(reason)),
        };
        let all_day = series.start.is_date();
        if all_day && let Some(rule) = &mut rule {
            rule.by_hour.clear();
            rule.by_minute.clear();
            rule.by_second.clear();
        }
        let floating = |time: &EventTime| matches!(time, EventTime::Floating { .. });
        if all_day != series.end.is_date() || floating(series.start) != floating(series.end) {
            return Err(RecurrenceError::MixedTimes);
        }
        let zone = zones.of(series.start, viewer_zone)?;
        let end_zone = zones.of(series.end, viewer_zone)?;
        let wall = series.start.wall();
        let end_wall = series.end.wall();
        let length = if all_day {
            Length::Days(days(end_wall.date()) - days(wall.date()))
        } else if series.start.same_clock(series.end) {
            Length::Civil(seconds(end_wall) - seconds(wall))
        } else {
            let start = instant(&zone, wall).ok_or(RecurrenceError::OutOfRange)?;
            let end = instant(&end_zone, end_wall).ok_or(RecurrenceError::OutOfRange)?;
            Length::Exact(end.utc_ms() - start.utc_ms())
        };
        let (Length::Days(size) | Length::Civil(size) | Length::Exact(size)) = length;
        if size < 0 {
            return Err(RecurrenceError::EndBeforeStart);
        }
        let mut rdates: Vec<DateTime> = marks(series.rdates)?
            .into_iter()
            .map(|mark| match mark {
                Mark::At(value) if !all_day => value,
                mark => mark.date().to_datetime(wall.time()),
            })
            .collect();
        rdates.sort();
        rdates.dedup();
        let mut exdays = Vec::new();
        let mut exwalls = Vec::new();
        for mark in marks(series.exdates)? {
            match mark {
                Mark::At(value) if !all_day => exwalls.push(value),
                mark => exdays.push(mark.date()),
            }
        }
        exdays.sort();
        exwalls.sort();
        Ok(Self {
            series,
            wall,
            all_day,
            rule,
            unsupported,
            zone,
            end_zone,
            length,
            rdates,
            exdays,
            exwalls,
        })
    }

    fn is_excluded(&self, wall: DateTime) -> bool {
        self.exwalls.binary_search(&wall).is_ok() || self.exdays.binary_search(&wall.date()).is_ok()
    }

    fn until_utc(&self) -> Option<i64> {
        match self.rule.as_ref()?.until? {
            Until::Utc(local) => Some(seconds(local.0) * 1_000),
            _ => None,
        }
    }

    fn is_past_until(&self) -> impl Fn(DateTime) -> bool {
        let until = self.rule.as_ref().and_then(|rule| rule.until);
        let local = until.and_then(until_wall);
        let utc = self.until_utc();
        let utc_day = utc.and_then(|ms| from_seconds(ms.div_euclid(1_000)));
        let zone = self.zone.clone();
        let all_day = self.all_day;
        let utc_wall = utc
            .filter(|_| !all_day)
            .and_then(|utc| wall_at(&zone, utc))
            .map(seconds);
        move |wall| {
            if let Some(local) = local {
                return if all_day {
                    wall.date() > local.date()
                } else {
                    wall > local
                };
            }
            let Some(utc) = utc else { return false };
            if all_day {
                return utc_day.is_some_and(|day| wall.date() > day.date());
            }
            // An offset change moves a wall time by at most a day.
            if let Some(limit) = utc_wall {
                let distance = seconds(wall) - limit;
                if distance.abs() > DAY_SECONDS {
                    return distance > 0;
                }
            }
            instant(&zone, wall).is_none_or(|at| at.utc_ms() > utc)
        }
    }

    fn lead_days(&self) -> i64 {
        match self.length {
            Length::Days(size) => size + 2,
            Length::Civil(size) => size / DAY_SECONDS + 3,
            Length::Exact(size) => size / (DAY_SECONDS * 1_000) + 3,
        }
    }

    fn occurrence(&self, wall: DateTime) -> Option<Expanded> {
        self.occurrence_with(wall, self.instants(wall)?)
    }

    fn occurrence_with(
        &self,
        wall: DateTime,
        (start_utc, end_utc, shifted, exact_end): (i64, i64, bool, bool),
    ) -> Option<Expanded> {
        let start_wall = if shifted {
            wall_at(&self.zone, start_utc)?
        } else {
            wall
        };
        let end_wall = match self.length {
            Length::Days(size) => add_days(wall.date(), size)?.to_datetime(Time::midnight()),
            Length::Civil(size) if exact_end => from_seconds(seconds(wall) + size)?,
            _ => wall_at(&self.end_zone, end_utc)?,
        };
        Some(Expanded {
            key: OccurrenceKey::of(wall, self.all_day),
            start: self
                .series
                .start
                .at(if self.all_day { wall } else { start_wall }),
            end: self.series.end.at(end_wall),
            start_utc,
            end_utc,
            shifted: shifted && !self.all_day,
        })
    }

    fn instants(&self, wall: DateTime) -> Option<(i64, i64, bool, bool)> {
        let resolved = instant(&self.zone, wall)?;
        let start = resolved.utc_ms();
        let (end, exact_end) = match self.length {
            Length::Days(size) => {
                let end = add_days(wall.date(), size)?.to_datetime(Time::midnight());
                (instant(&self.zone, end)?.utc_ms(), false)
            }
            Length::Civil(size) => {
                let end = instant(&self.zone, from_seconds(seconds(wall) + size)?)?;
                (end.utc_ms(), matches!(end, Resolved::Exact(_)))
            }
            Length::Exact(size) => (start + size, false),
        };
        let shifted = matches!(resolved, Resolved::ShiftedForward(_));
        Some((start, end.max(start), shifted, exact_end && !shifted))
    }

    pub(crate) fn rule_walls(&self, from: Date, visit: impl FnMut(Step) -> bool) {
        match &self.rule {
            Some(rule) => walk(rule, self.wall, from, self.is_past_until(), visit),
            None => {
                let mut visit = visit;
                visit(Step::Hit(self.wall));
            }
        }
    }

    fn expand(
        &self,
        zones: &Zones,
        window: &Window,
        viewer_zone: &str,
        limits: &Limits,
    ) -> Result<ExpandOutcome, RecurrenceError> {
        if let Some(reason) = &self.unsupported {
            return Ok(ExpandOutcome::Unsupported {
                master: self.occurrence(self.wall).map(Box::new),
                reason: reason.clone(),
            });
        }
        let (opens, closes) = zones.window_instants(window, viewer_zone)?;
        let from = clamp_days(window.from.0, -self.lead_days());
        let last = clamp_days(window.to.0, 2);
        let overlaps = |start: i64, end: i64| {
            start < closes && (end > opens || (end == start && start >= opens))
        };
        let mut walls: Vec<(DateTime, (i64, i64, bool, bool))> = Vec::new();
        let mut truncated = None;
        let mut steps = 0_u32;
        self.rule_walls(from, |step| {
            steps += 1;
            if steps > limits.max_steps {
                truncated = Some(TruncateReason::Steps);
                return false;
            }
            let wall = match step {
                Step::Empty(date) => return date <= last,
                Step::Hit(wall) => wall,
            };
            if wall.date() > last {
                return false;
            }
            if wall.date() < from || self.is_excluded(wall) {
                return true;
            }
            if let Some(instants) = self.instants(wall)
                && overlaps(instants.0, instants.1)
            {
                if walls.len() >= limits.max_occurrences {
                    truncated = Some(TruncateReason::Occurrences);
                    return false;
                }
                walls.push((wall, instants));
            }
            true
        });
        let ruled = walls.len();
        for wall in &self.rdates {
            if walls[..ruled]
                .binary_search_by_key(wall, |(wall, _)| *wall)
                .is_err()
                && !self.is_excluded(*wall)
                && let Some(instants) = self.instants(*wall)
                && overlaps(instants.0, instants.1)
            {
                walls.push((*wall, instants));
            }
        }
        walls.sort_by_key(|(wall, _)| *wall);
        if walls.len() > limits.max_occurrences {
            walls.truncate(limits.max_occurrences);
            truncated = Some(TruncateReason::Occurrences);
        }
        let occurrences = walls
            .into_iter()
            .filter_map(|(wall, instants)| self.occurrence_with(wall, instants))
            .collect();
        Ok(match truncated {
            Some(reason) => ExpandOutcome::Truncated {
                occurrences,
                reason,
            },
            None => ExpandOutcome::Complete(occurrences),
        })
    }

    fn margin(&self) -> i64 {
        match self.series.start {
            EventTime::Date { .. } | EventTime::Floating { .. } => WIDEST_OFFSET_MS,
            _ => 0,
        }
    }

    fn bounds(&self) -> Result<SeriesBounds, RecurrenceError> {
        let (start, start_end, _, _) = self
            .instants(self.wall)
            .ok_or(RecurrenceError::OutOfRange)?;
        let mut first = start;
        let mut last = start_end;
        for wall in &self.rdates {
            if let Some((start, end, _, _)) = self.instants(*wall) {
                first = first.min(start);
                last = last.max(end);
            }
        }
        let margin = self.margin();
        let done = |last_utc: Option<i64>| SeriesBounds {
            first_utc: first - margin,
            last_utc: last_utc.map(|last| last + margin),
        };
        let Some(rule) = &self.rule else {
            return Ok(done(self.unsupported.is_none().then_some(last)));
        };
        if let Some(until) = rule.until {
            let slack = self.lead_days() * DAY_SECONDS * 1_000;
            let reach = match until_wall(until) {
                Some(wall) => self.instants(wall).map(|(_, end, _, _)| end + 3_600_000),
                None => self.until_utc().map(|utc| utc + slack),
            };
            return Ok(done(reach.map(|reach| last.max(reach))));
        }
        if rule.count.is_none() {
            return Ok(done(None));
        }
        let mut left = Limits::default().max_steps;
        let mut latest = self.wall;
        self.rule_walls(self.wall.date(), |step| {
            if let Step::Hit(wall) = step {
                latest = wall;
            }
            left -= 1;
            left > 0
        });
        let reach = self.instants(latest).map(|(_, end, _, _)| last.max(end));
        Ok(done(reach.filter(|_| left > 0)))
    }

    fn at(&self, key: &OccurrenceKey) -> Result<Option<Expanded>, RecurrenceError> {
        let wall = self.key_wall(key)?;
        let Some(wall) = wall.filter(|wall| !self.is_excluded(*wall)) else {
            return Ok(None);
        };
        let found = self.rdates.binary_search(&wall).is_ok() || self.is_in_rule(wall)?;
        Ok(found.then(|| self.occurrence(wall)).flatten())
    }

    pub(crate) fn key_wall(
        &self,
        key: &OccurrenceKey,
    ) -> Result<Option<DateTime>, RecurrenceError> {
        let mark = Mark::parse(key.as_str())
            .ok_or_else(|| RecurrenceError::MalformedException(key.as_str().into()))?;
        Ok(match (mark, self.all_day) {
            (Mark::Day(date), true) => Some(date.to_datetime(Time::midnight())),
            (Mark::At(wall), false) => Some(wall),
            _ => None,
        })
    }

    pub(crate) fn is_in_rule(&self, wanted: DateTime) -> Result<bool, RecurrenceError> {
        if let Some(reason) = &self.unsupported {
            return if wanted == self.wall {
                Ok(true)
            } else {
                Err(RecurrenceError::Unsupported(reason.clone()))
            };
        }
        let mut found = false;
        let mut left = Limits::default().max_steps;
        self.rule_walls(wanted.date(), |step| {
            left -= 1;
            match step {
                Step::Empty(date) => left > 0 && date <= wanted.date(),
                Step::Hit(wall) => {
                    found = wall == wanted;
                    left > 0 && wall < wanted
                }
            }
        });
        Ok(found)
    }

    fn next(&self, after_utc: i64) -> Result<Option<Expanded>, RecurrenceError> {
        if let Some(reason) = &self.unsupported {
            return Err(RecurrenceError::Unsupported(reason.clone()));
        }
        let after = from_seconds(after_utc.div_euclid(1_000)).ok_or(RecurrenceError::OutOfRange)?;
        let is_later = |wall: DateTime| {
            !self.is_excluded(wall)
                && self
                    .instants(wall)
                    .is_some_and(|(start, _, _, _)| start > after_utc)
        };
        let mut found = self.rdates.iter().copied().find(|wall| is_later(*wall));
        let mut left = Limits::default().max_steps;
        self.rule_walls(clamp_days(after.date(), -2), |step| {
            left -= 1;
            match step {
                Step::Hit(wall) if is_later(wall) => {
                    found = Some(found.map_or(wall, |other| other.min(wall)));
                    false
                }
                _ => left > 0,
            }
        });
        Ok(found.and_then(|wall| self.occurrence(wall)))
    }
}

impl Zones {
    fn window_instants(
        &self,
        window: &Window,
        viewer_zone: &str,
    ) -> Result<(i64, i64), RecurrenceError> {
        let key = (viewer_zone.to_owned(), window.from, window.to);
        if let Some((known, instants)) = &*self.last_window.borrow()
            && *known == key
        {
            return Ok(*instants);
        }
        let viewer = self.get(viewer_zone)?;
        let midnight = |date: Date| {
            instant(&viewer, date.to_datetime(Time::midnight()))
                .map(Resolved::utc_ms)
                .ok_or(RecurrenceError::OutOfRange)
        };
        let instants = (midnight(window.from.0)?, midnight(window.to.0)?);
        *self.last_window.borrow_mut() = Some((key, instants));
        Ok(instants)
    }

    pub fn expand(
        &self,
        series: &Series<'_>,
        window: &Window,
        viewer_zone: &str,
        limits: &Limits,
    ) -> Result<ExpandOutcome, RecurrenceError> {
        Compiled::new(self, series, viewer_zone)?.expand(self, window, viewer_zone, limits)
    }

    pub fn series_bounds(&self, series: &Series<'_>) -> Result<SeriesBounds, RecurrenceError> {
        Compiled::new(self, series, UTC)?.bounds()
    }
}

/// The occurrences of a series that touch the window, in order.
pub fn expand(
    series: &Series<'_>,
    window: &Window,
    viewer_zone: &str,
    limits: &Limits,
) -> Result<ExpandOutcome, RecurrenceError> {
    with_zones(|zones| zones.expand(series, window, viewer_zone, limits))
}

pub fn series_bounds(series: &Series<'_>) -> Result<SeriesBounds, RecurrenceError> {
    with_zones(|zones| zones.series_bounds(series))
}

/// The occurrence with this key, or `None` when the series has none there.
/// Date and floating series resolve in UTC.
pub fn occurrence_at(
    series: &Series<'_>,
    key: &OccurrenceKey,
) -> Result<Option<Expanded>, RecurrenceError> {
    with_zones(|zones| Compiled::new(zones, series, UTC)?.at(key))
}

/// The first occurrence that starts after an instant.
pub fn next_occurrence(
    series: &Series<'_>,
    after_utc: i64,
    viewer_zone: &str,
) -> Result<Option<Expanded>, RecurrenceError> {
    with_zones(|zones| Compiled::new(zones, series, viewer_zone)?.next(after_utc))
}
