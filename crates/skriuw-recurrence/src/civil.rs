use jiff::civil::{Date, DateTime, Time, Weekday};

pub(crate) const DAY_SECONDS: i64 = 86_400;
pub(crate) const MIN_YEAR: i16 = 1583;

// jiff's Span arithmetic is left out because it adds about 150 KB of wasm.
pub(crate) fn days(date: Date) -> i64 {
    let month = i64::from(date.month());
    let year = i64::from(date.year()) - i64::from(month <= 2);
    let era = year.div_euclid(400);
    let year_of_era = year.rem_euclid(400);
    let shifted = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * shifted + 2) / 5 + i64::from(date.day()) - 1;
    era * 146_097 + year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year - 719_468
}

pub(crate) fn from_days(day: i64) -> Option<Date> {
    let day = day.checked_add(719_468)?;
    let era = day.div_euclid(146_097);
    let day_of_era = day.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    Date::new(
        i16::try_from(year).ok()?,
        i8::try_from(month).ok()?,
        i8::try_from(day_of_year - (153 * shifted + 2) / 5 + 1).ok()?,
    )
    .ok()
}

pub(crate) fn add_days(date: Date, amount: i64) -> Option<Date> {
    from_days(days(date).checked_add(amount)?).filter(|date| date.year() <= 9999)
}

pub(crate) fn clamp_days(date: Date, amount: i64) -> Date {
    add_days(date, amount).unwrap_or(if amount < 0 { Date::MIN } else { Date::MAX })
}

pub(crate) fn seconds(value: DateTime) -> i64 {
    days(value.date()) * DAY_SECONDS
        + i64::from(value.hour()) * 3_600
        + i64::from(value.minute()) * 60
        + i64::from(value.second())
}

pub(crate) fn from_seconds(value: i64) -> Option<DateTime> {
    let date = from_days(value.div_euclid(DAY_SECONDS)).filter(|date| date.year() <= 9999)?;
    let rest = value.rem_euclid(DAY_SECONDS);
    let time = Time::new(
        i8::try_from(rest / 3_600).ok()?,
        i8::try_from(rest / 60 % 60).ok()?,
        i8::try_from(rest % 60).ok()?,
        0,
    )
    .ok()?;
    Some(date.to_datetime(time))
}

pub(crate) fn week_start(date: Date, first: Weekday) -> Date {
    clamp_days(date, -i64::from(first.until(date.weekday())))
}

pub(crate) fn first_week(year: i16, first: Weekday) -> Option<Date> {
    Some(week_start(Date::new(year, 1, 4).ok()?, first))
}

/// The week number of a date and the number of weeks in its week year.
pub(crate) fn week_number(date: Date, first: Weekday) -> Option<(i64, i64)> {
    let mut year = date.year();
    let mut start = first_week(year, first)?;
    if date < start {
        year -= 1;
        start = first_week(year, first)?;
    } else if let Some(next) = first_week(year + 1, first)
        && date >= next
    {
        year += 1;
        start = next;
    }
    let total = first_week(year + 1, first).map_or(52, |next| (days(next) - days(start)) / 7);
    Some(((days(date) - days(start)) / 7 + 1, total))
}
