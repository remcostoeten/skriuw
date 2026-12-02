use serde::Deserialize;
use sha2::{Digest, Sha256};
use skriuw_recurrence::{DateKey, EventTime, ExpandOutcome, Limits, Series, Window, expand};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    start: EventTime,
    end: EventTime,
    rrule: Option<String>,
    rdates: Vec<String>,
    exdates: Vec<String>,
    window: [DateKey; 2],
    viewer_zone: String,
}

macro_rules! corpus {
    ($($name:literal),* $(,)?) => {
        [$(include_str!(concat!("../../../../__tests__/fixtures/recurrence/", $name, ".json"))),*]
    };
}

pub fn parity_hash() -> [u8; 32] {
    let mut hash = Sha256::new();
    for text in corpus![
        "rfc5545",
        "probes",
        "dst",
        "allday",
        "floating",
        "until",
        "count",
        "bysetpos",
        "byweekno",
        "monthly",
        "yearly",
        "rdate-exdate",
    ] {
        let cases: Vec<Case> = serde_json::from_str(text).expect("corpus file");
        for case in cases {
            let series = Series {
                start: &case.start,
                end: &case.end,
                rrule: case.rrule.as_deref(),
                rdates: &case.rdates,
                exdates: &case.exdates,
            };
            let window = Window {
                from: case.window[0],
                to: case.window[1],
            };
            let Ok(ExpandOutcome::Complete(found)) =
                expand(&series, &window, &case.viewer_zone, &Limits::default())
            else {
                panic!("not complete");
            };
            hash.update(serde_json::to_vec(&found).expect("json"));
        }
    }
    hash.finalize().into()
}
