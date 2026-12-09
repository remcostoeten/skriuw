use skriuw_domain::{CalendarEvent, CalendarEventDetail, SplitCalendarSeries, SplitFrom};
use skriuw_recurrence::{OccurrenceKey, Series, print_rule, split_at};

/// Ends a series before the date `at` and starts `tail` there, carrying the
/// rule, the extra and skipped dates and the changed dates from `at` on. A
/// tail whose rule differs from the series keeps its own rule.
pub fn split_series(
    detail: &CalendarEventDetail,
    at: &str,
    mut tail: CalendarEvent,
    now: i64,
) -> Result<SplitCalendarSeries, String> {
    let master = &detail.event;
    let key = OccurrenceKey::parse(at).map_err(|error| error.to_string())?;
    let series = Series {
        start: &master.time.start,
        end: &master.time.end,
        rrule: master.time.rrule.as_deref(),
        rdates: &master.time.rdates,
        exdates: &master.time.exdates,
    };
    let rule = split_at(&series, &key).map_err(|error| error.to_string())?;
    let mut head = master.time.clone();
    head.rrule = Some(print_rule(&rule.head));
    head.rdates = rule.head_rdates;
    head.exdates = rule.head_exdates;
    if tail.time.rrule == master.time.rrule {
        tail.time.rrule = Some(print_rule(&rule.tail));
        tail.time.rdates = rule.tail_rdates;
        tail.time.exdates = rule.tail_exdates;
    }
    tail.series_id = None;
    tail.original_start = None;
    tail.split_from = Some(SplitFrom {
        series_id: master.id.clone(),
        at: at.to_owned(),
    });
    let moved = detail
        .overrides
        .iter()
        .filter(|item| {
            item.original_start
                .as_deref()
                .is_some_and(|start| start >= at)
        })
        .map(|item| item.id.clone())
        .collect();
    let split = SplitCalendarSeries {
        id: master.id.clone(),
        head: Box::new(head),
        tail: Box::new(tail),
        moved,
        at: now,
    };
    split.validate().map_err(|error| error.to_string())?;
    Ok(split)
}

#[cfg(test)]
mod tests {
    use skriuw_domain::{
        CalendarEventDetails, CalendarEventLink, CalendarEventStatus, CalendarEventTime,
        EventStatus, Transparency,
    };
    use skriuw_recurrence::EventTime;

    use super::*;

    fn zoned(local: &str) -> EventTime {
        serde_json::from_value(serde_json::json!({ "kind": "zoned", "local": local, "tz": "UTC" }))
            .unwrap()
    }

    fn event(id: &str, start: &str, end: &str, rrule: Option<&str>) -> CalendarEvent {
        CalendarEvent {
            id: id.into(),
            calendar_id: "home".into(),
            uid: format!("{id}@skriuw.com"),
            series_id: None,
            original_start: None,
            split_from: None,
            time: CalendarEventTime {
                start: zoned(start),
                end: zoned(end),
                rrule: rrule.map(Into::into),
                rdates: vec![],
                exdates: vec!["2026-12-08T09:00:00".into(), "2026-12-29T09:00:00".into()],
            },
            details: CalendarEventDetails {
                title: "Standup".into(),
                location: String::new(),
                description: String::new(),
                reminders: vec![],
                transparency: Transparency::Busy,
            },
            status: CalendarEventStatus {
                status: EventStatus::Confirmed,
            },
            link: CalendarEventLink {
                note_id: None,
                task_id: None,
            },
            created_at: 1,
            updated_at: 1,
        }
    }

    fn detail() -> CalendarEventDetail {
        let master = event(
            "master",
            "2026-12-01T09:00:00",
            "2026-12-01T10:00:00",
            Some("FREQ=WEEKLY;COUNT=10"),
        );
        let mut early = event("early", "2026-12-08T11:00:00", "2026-12-08T12:00:00", None);
        early.series_id = Some("master".into());
        early.original_start = Some("2026-12-08T09:00:00".into());
        let mut late = event("late", "2026-12-22T11:00:00", "2026-12-22T12:00:00", None);
        late.series_id = Some("master".into());
        late.original_start = Some("2026-12-22T09:00:00".into());
        CalendarEventDetail {
            event: master,
            overrides: vec![early, late],
            editable: true,
        }
    }

    #[test]
    fn splits_rule_dates_and_overrides_at_the_date() {
        let detail = detail();
        let tail = event(
            "tail",
            "2026-12-15T09:30:00",
            "2026-12-15T10:30:00",
            Some("FREQ=WEEKLY;COUNT=10"),
        );
        let split = split_series(&detail, "2026-12-15T09:00:00", tail, 5).unwrap();
        assert_eq!(split.id, "master");
        assert!(split.head.rrule.as_deref().unwrap().contains("UNTIL="));
        assert_eq!(split.head.exdates, vec!["2026-12-08T09:00:00".to_owned()]);
        assert_eq!(
            split.tail.time.rrule.as_deref(),
            Some("FREQ=WEEKLY;COUNT=8")
        );
        assert_eq!(
            split.tail.time.exdates,
            vec!["2026-12-29T09:00:00".to_owned()]
        );
        assert_eq!(
            split.tail.split_from.as_ref().map(|from| from.at.as_str()),
            Some("2026-12-15T09:00:00")
        );
        assert_eq!(split.moved, vec!["late".to_owned()]);
    }

    #[test]
    fn keeps_a_changed_tail_rule() {
        let tail = event(
            "tail",
            "2026-12-15T09:00:00",
            "2026-12-15T10:00:00",
            Some("FREQ=DAILY"),
        );
        let split = split_series(&detail(), "2026-12-15T09:00:00", tail, 5).unwrap();
        assert_eq!(split.tail.time.rrule.as_deref(), Some("FREQ=DAILY"));
    }

    #[test]
    fn refuses_the_first_date() {
        let tail = event(
            "tail",
            "2026-12-01T09:00:00",
            "2026-12-01T10:00:00",
            Some("FREQ=WEEKLY;COUNT=10"),
        );
        assert!(split_series(&detail(), "2026-12-01T09:00:00", tail, 5).is_err());
    }
}
