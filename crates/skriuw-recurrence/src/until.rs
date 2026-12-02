use jiff::tz::TimeZone;

use crate::{
    civil::from_seconds,
    rule::{Rule, Until},
    series::RecurrenceError,
    time::{DateKey, EventTime, LocalDateTime},
    zone::{Zones, instant, wall_at, with_zones},
};

impl Zones {
    pub fn until_for_provider(
        &self,
        rule: &Rule,
        start: &EventTime,
    ) -> Result<Rule, RecurrenceError> {
        let mut out = rule.clone();
        let Some(until) = rule.until else {
            return Ok(out);
        };
        let local = match until {
            Until::Date(date) => date.0.at(23, 59, 59, 0),
            Until::Local(local) | Until::Utc(local) => local.0,
        };
        let is_utc = matches!(until, Until::Utc(_));
        out.until = Some(match start {
            EventTime::Date { .. } => Until::Date(DateKey(local.date())),
            EventTime::Floating { .. } if is_utc => until,
            EventTime::Floating { .. } => Until::Local(LocalDateTime(local)),
            EventTime::Utc { .. } => Until::Utc(LocalDateTime(local)),
            EventTime::Zoned { .. } if is_utc => until,
            EventTime::Zoned { tz, .. } => {
                let at = instant(&self.get(tz)?, local).ok_or(RecurrenceError::OutOfRange)?;
                let utc = from_seconds(at.utc_ms().div_euclid(1_000))
                    .ok_or(RecurrenceError::OutOfRange)?;
                Until::Utc(LocalDateTime(utc))
            }
        });
        Ok(out)
    }

    pub fn until_from_provider(
        &self,
        rule: &Rule,
        start: &EventTime,
    ) -> Result<Rule, RecurrenceError> {
        let mut out = rule.clone();
        if let Some(Until::Utc(local)) = rule.until {
            out.until = Some(match start {
                EventTime::Date { .. } => Until::Date(DateKey(local.0.date())),
                EventTime::Floating { .. } => Until::Local(local),
                EventTime::Utc { .. } => Until::Local(local),
                EventTime::Zoned { tz, .. } => {
                    let utc = instant(&TimeZone::UTC, local.0)
                        .ok_or(RecurrenceError::OutOfRange)?
                        .utc_ms();
                    let wall = wall_at(&self.get(tz)?, utc).ok_or(RecurrenceError::OutOfRange)?;
                    Until::Local(LocalDateTime(wall))
                }
            });
        }
        Ok(out)
    }
}

/// UNTIL as RFC 5545 wants it at a provider: UTC for a zoned start, and the
/// start's own form otherwise.
pub fn until_for_provider(rule: &Rule, start: &EventTime) -> Result<Rule, RecurrenceError> {
    with_zones(|zones| zones.until_for_provider(rule, start))
}

/// The reverse of [`until_for_provider`]: UNTIL in local time.
pub fn until_from_provider(rule: &Rule, start: &EventTime) -> Result<Rule, RecurrenceError> {
    with_zones(|zones| zones.until_from_provider(rule, start))
}
