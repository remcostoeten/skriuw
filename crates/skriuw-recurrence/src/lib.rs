//! Recurrence and time zones for every target. Pure: no IO, no clock, no
//! locale, and the zone database is compiled in so all devices agree.

#![forbid(unsafe_code)]

mod civil;
mod engine;
mod rule;
mod series;
mod split;
mod time;
mod until;
mod windows_zones;
mod zone;

pub use engine::count_work;
pub use rule::{
    Frequency, Rule, RuleSyntaxError, RuleText, UnsupportedRule, Until, WeekdayRule, parse_rule,
    print_rule, rule_equivalent,
};
pub use series::{
    ExpandOutcome, Expanded, Limits, RecurrenceError, Series, SeriesBounds, TruncateReason, Window,
    expand, next_occurrence, occurrence_at, series_bounds,
};
pub use split::{SplitRule, split_at};
pub use time::{DateKey, EventTime, LocalDateTime, OccurrenceKey, TimeSyntaxError};
pub use until::{until_for_provider, until_from_provider};
pub use zone::{
    Resolved, Transition, ZoneName, Zones, canonical_zone, day_of, offset_at, to_utc_ms,
    transitions, tzdb_version, wall_in_zone, with_zones,
};
