use jiff::civil::DateTime;

use crate::{
    civil::{add_days, from_seconds, seconds},
    engine::Step,
    rule::{Frequency, Rule, Until},
    series::{Compiled, RecurrenceError, Series},
    time::{DateKey, LocalDateTime, Mark, OccurrenceKey},
    zone::with_zones,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitRule {
    pub head: Rule,
    pub tail: Rule,
    pub head_rdates: Vec<String>,
    pub tail_rdates: Vec<String>,
    pub head_exdates: Vec<String>,
    pub tail_exdates: Vec<String>,
}

const MAX_COUNTED: u32 = 200_000;

fn partition(texts: &[String], at: DateTime, all_day: bool) -> (Vec<String>, Vec<String>) {
    texts
        .iter()
        .cloned()
        .partition(|text| match Mark::parse(text) {
            Some(Mark::At(wall)) if !all_day => wall < at,
            Some(mark) => mark.date() < at.date(),
            None => true,
        })
}

/// An exception that names a whole day excludes it on both sides of a split
/// that falls inside that day.
fn partition_exdates(texts: &[String], at: DateTime, all_day: bool) -> (Vec<String>, Vec<String>) {
    let (mut head, tail) = partition(texts, at, all_day);
    if !all_day {
        head.extend(
            tail.iter()
                .filter(|text| Mark::parse(text) == Some(Mark::Day(at.date())))
                .cloned(),
        );
    }
    (head, tail)
}

/// Divides a rule so the head ends before `at` and the tail starts on it. The
/// head's UNTIL is a date or a local time and never an instant, which two zone
/// databases could place on different sides of the split.
pub fn split_at(series: &Series<'_>, at: &OccurrenceKey) -> Result<SplitRule, RecurrenceError> {
    with_zones(|zones| {
        let compiled = Compiled::new(zones, series, "UTC")?;
        let absent = || RecurrenceError::NotInRule(at.as_str().into());
        let wall = compiled.key_wall(at)?.ok_or_else(absent)?;
        if wall <= compiled.wall {
            return Err(RecurrenceError::SplitAtStart);
        }
        if !compiled.is_in_rule(wall)? {
            return Err(absent());
        }
        let rule = compiled.rule.clone().ok_or_else(absent)?;
        if rule.freq == Frequency::Weekly && !rule.by_set_pos.is_empty() {
            return Err(RecurrenceError::NotSplittable);
        }
        let mut head = rule.clone();
        let mut tail = rule;
        if let Some(count) = tail.count {
            let mut before = 0_u32;
            compiled.rule_walls(compiled.wall.date(), |step| {
                if let Step::Hit(candidate) = step {
                    if candidate >= wall {
                        return false;
                    }
                    before += 1;
                }
                before < MAX_COUNTED
            });
            tail.count = Some(count - before);
        }
        head.count = None;
        head.until = Some(if compiled.all_day {
            let day = add_days(wall.date(), -1).ok_or(RecurrenceError::OutOfRange)?;
            Until::Date(DateKey(day))
        } else {
            let last = from_seconds(seconds(wall) - 1).ok_or(RecurrenceError::OutOfRange)?;
            Until::Local(LocalDateTime(last))
        });
        let (head_rdates, tail_rdates) = partition(series.rdates, wall, compiled.all_day);
        let (head_exdates, tail_exdates) =
            partition_exdates(series.exdates, wall, compiled.all_day);
        Ok(SplitRule {
            head,
            tail,
            head_rdates,
            tail_rdates,
            head_exdates,
            tail_exdates,
        })
    })
}
