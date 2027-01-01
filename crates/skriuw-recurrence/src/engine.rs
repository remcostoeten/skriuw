use jiff::civil::{Date, DateTime, Time, Weekday};

use crate::{
    civil::{add_days, days, week_number, week_start},
    rule::{Frequency, Rule, Until},
    time::EventTime,
};

pub(crate) enum Step {
    Empty(Date),
    Hit(DateTime),
}

struct Plan<'a> {
    rule: &'a Rule,
    start: Date,
    months: Vec<i8>,
    month_days: Vec<i8>,
    weekdays: Vec<Weekday>,
    numbered: Vec<(i16, Weekday)>,
    times: Vec<Time>,
}

fn times(rule: &Rule, start: Time) -> Vec<Time> {
    let or_start = |list: &[i8], value: i8| match list {
        [] => vec![value],
        list => list.to_vec(),
    };
    let mut out = Vec::new();
    for hour in or_start(&rule.by_hour, start.hour()) {
        for minute in or_start(&rule.by_minute, start.minute()) {
            for second in or_start(&rule.by_second, start.second()) {
                out.extend(Time::new(hour, minute, second.min(59), 0).ok());
            }
        }
    }
    out.sort();
    out.dedup();
    out
}

impl<'a> Plan<'a> {
    fn new(rule: &'a Rule, start: DateTime) -> Self {
        let mut plan = Self {
            rule,
            start: start.date(),
            months: rule.by_month.clone(),
            month_days: rule.by_month_day.clone(),
            weekdays: Vec::new(),
            numbered: Vec::new(),
            times: times(rule, start.time()),
        };
        for day in &rule.by_day {
            if day.nth == 0 {
                plan.weekdays.push(day.weekday);
            } else {
                plan.numbered.push((day.nth, day.weekday));
            }
        }
        if rule.by_week_no.is_empty()
            && rule.by_year_day.is_empty()
            && rule.by_month_day.is_empty()
            && rule.by_day.is_empty()
        {
            match rule.freq {
                Frequency::Yearly => {
                    if plan.months.is_empty() {
                        plan.months.push(start.month());
                    }
                    plan.month_days.push(start.day());
                }
                Frequency::Monthly => plan.month_days.push(start.day()),
                Frequency::Weekly => plan.weekdays.push(start.weekday()),
                _ => {}
            }
        }
        plan
    }

    fn matches_numbered(&self, date: Date) -> bool {
        let by_month = self.rule.freq == Frequency::Monthly || !self.rule.by_month.is_empty();
        let (position, length) = if by_month {
            (i16::from(date.day()), i16::from(date.days_in_month()))
        } else {
            (date.day_of_year(), date.days_in_year())
        };
        let forward = (position - 1) / 7 + 1;
        let backward = -((length - position) / 7 + 1);
        self.numbered.iter().any(|(nth, weekday)| {
            *weekday == date.weekday() && (*nth == forward || *nth == backward)
        })
    }

    fn matches(&self, date: Date) -> bool {
        if !self.months.is_empty() && !self.months.contains(&date.month()) {
            return false;
        }
        if !self.rule.by_year_day.is_empty() {
            let day = date.day_of_year();
            let back = day - date.days_in_year() - 1;
            if !self
                .rule
                .by_year_day
                .iter()
                .any(|n| *n == day || *n == back)
            {
                return false;
            }
        }
        if !self.month_days.is_empty() {
            let day = date.day();
            let back = day - date.days_in_month() - 1;
            if !self.month_days.iter().any(|n| *n == day || *n == back) {
                return false;
            }
        }
        let has_weekday = !self.weekdays.is_empty() || !self.numbered.is_empty();
        if has_weekday && !self.weekdays.contains(&date.weekday()) && !self.matches_numbered(date) {
            return false;
        }
        self.rule.by_week_no.is_empty()
            || week_number(date, self.rule.wkst).is_some_and(|(number, total)| {
                self.rule
                    .by_week_no
                    .iter()
                    .any(|n| i64::from(*n) == number || i64::from(*n) == number - total - 1)
            })
    }

    fn period(&self, index: i64) -> Option<(Date, Date)> {
        let offset = index.checked_mul(i64::from(self.rule.interval))?;
        match self.rule.freq {
            Frequency::Weekly => {
                let first = week_start(self.start, self.rule.wkst);
                let from = add_days(first, offset.checked_mul(7)?)?;
                let to = add_days(from, 6).unwrap_or(Date::MAX);
                Some((from.max(self.start), to))
            }
            Frequency::Monthly => {
                let months = i64::from(self.start.year()) * 12 + i64::from(self.start.month()) - 1;
                let month = months.checked_add(offset)?;
                let year = i16::try_from(month / 12).ok()?;
                let from = Date::new(year, i8::try_from(month % 12 + 1).ok()?, 1).ok()?;
                Some((from, from.last_of_month()))
            }
            Frequency::Yearly => {
                let year = i16::try_from(i64::from(self.start.year()).checked_add(offset)?).ok()?;
                Some((Date::new(year, 1, 1).ok()?, Date::new(year, 12, 31).ok()?))
            }
            _ => add_days(self.start, offset).map(|date| (date, date)),
        }
    }

    fn seek(&self, to: Date) -> i64 {
        if to <= self.start {
            return 0;
        }
        let years = i64::from(to.year()) - i64::from(self.start.year());
        let units = match self.rule.freq {
            Frequency::Weekly => (days(to) - days(self.start)) / 7,
            Frequency::Monthly => {
                years * 12 + i64::from(to.month()) - i64::from(self.start.month())
            }
            Frequency::Yearly => years,
            _ => days(to) - days(self.start),
        };
        (units / i64::from(self.rule.interval) - 1).max(0)
    }

    fn lists_month_days_only(&self) -> bool {
        matches!(self.rule.freq, Frequency::Monthly | Frequency::Yearly)
            && !self.month_days.is_empty()
            && self.numbered.is_empty()
            && self.rule.by_week_no.is_empty()
            && self.rule.by_year_day.is_empty()
    }

    fn fill(&self, from: Date, to: Date, out: &mut Vec<Date>) {
        out.clear();
        if !self.lists_month_days_only() {
            let mut date = from;
            loop {
                if self.matches(date) {
                    out.push(date);
                }
                if date >= to {
                    return;
                }
                let Ok(next) = date.tomorrow() else { return };
                date = next;
            }
        }
        for month in from.month()..=to.month() {
            let Ok(first) = Date::new(from.year(), month, 1) else {
                continue;
            };
            let length = first.days_in_month();
            for day in &self.month_days {
                let day = if *day > 0 { *day } else { length + *day + 1 };
                if let Ok(date) = Date::new(from.year(), month, day)
                    && self.matches(date)
                {
                    out.push(date);
                }
            }
        }
        out.sort();
        out.dedup();
    }

    fn positions(&self, total: usize) -> Vec<usize> {
        let mut out: Vec<usize> = self
            .rule
            .by_set_pos
            .iter()
            .filter_map(|position| {
                let size = i64::try_from(total).ok()?;
                let index = match i64::from(*position) {
                    position if position > 0 => position - 1,
                    position => size + position,
                };
                usize::try_from(index).ok().filter(|index| *index < total)
            })
            .collect();
        out.sort_unstable();
        out.dedup();
        out
    }
}

/// Visits the dates of a rule in order, the first one always being `start`.
/// Without COUNT the walk begins near `from`, so `start` itself is skipped
/// when it lies before that. The visitor returns false to stop.
pub(crate) fn walk(
    rule: &Rule,
    start: DateTime,
    from: Date,
    is_past_until: impl Fn(DateTime) -> bool,
    mut visit: impl FnMut(Step) -> bool,
) {
    let plan = Plan::new(rule, start);
    let mut index = if rule.count.is_some() {
        0
    } else {
        plan.seek(from)
    };
    let mut left = rule.count.unwrap_or(u32::MAX);
    if index == 0 {
        left -= 1;
        if !visit(Step::Hit(start)) || left == 0 {
            return;
        }
    }
    let mut dates = Vec::with_capacity(31);
    while let Some((first, last)) = plan.period(index) {
        index += 1;
        plan.fill(first, last, &mut dates);
        if dates.is_empty() {
            if !visit(Step::Empty(first)) {
                return;
            }
            continue;
        }
        let total = dates.len() * plan.times.len();
        let positions = plan.positions(total);
        if positions.is_empty() && !rule.by_set_pos.is_empty() {
            if !visit(Step::Empty(first)) {
                return;
            }
            continue;
        }
        let mut emit = |position: usize| {
            let wall = dates[position / plan.times.len()]
                .to_datetime(plan.times[position % plan.times.len()]);
            if wall <= start {
                return true;
            }
            if is_past_until(wall) {
                return false;
            }
            if rule.count.is_some() {
                if left == 0 {
                    return false;
                }
                left -= 1;
            }
            visit(Step::Hit(wall))
        };
        let completed = if rule.by_set_pos.is_empty() {
            (0..total).all(&mut emit)
        } else {
            positions.into_iter().all(&mut emit)
        };
        if !completed {
            return;
        }
    }
}

/// What it takes to find the last date of a rule with a COUNT: the days it
/// spans and the steps in them, or `None` when that is more than `most`.
pub fn count_work(rule: &Rule, start: &EventTime, most: u32) -> Option<u32> {
    let times: usize = [&rule.by_hour, &rule.by_minute, &rule.by_second]
        .iter()
        .map(|list| list.len().max(1))
        .product();
    let mut steps = u32::try_from(times).ok().filter(|steps| *steps <= most)?;
    let mut work = steps;
    let start = start.wall();
    walk(
        rule,
        start,
        start.date(),
        |_| false,
        |step| {
            let date = match step {
                Step::Empty(date) => date,
                Step::Hit(wall) => wall.date(),
            };
            steps += 1;
            work = steps + u32::try_from(days(date) - days(start.date())).unwrap_or(0);
            work <= most
        },
    );
    (work <= most).then_some(work)
}

pub(crate) fn until_wall(until: Until) -> Option<DateTime> {
    match until {
        Until::Date(date) => Some(date.0.at(23, 59, 59, 0)),
        Until::Local(local) => Some(local.0),
        Until::Utc(_) => None,
    }
}
