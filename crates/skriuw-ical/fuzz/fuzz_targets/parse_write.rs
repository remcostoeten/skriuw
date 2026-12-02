#![no_main]

use libfuzzer_sys::fuzz_target;
use skriuw_ical::{Limits, parse, project};

fuzz_target!(|bytes: &[u8]| {
    let Ok(document) = parse(bytes, &Limits::default()) else {
        return;
    };
    let written = document.write();
    assert_eq!(written, bytes);
    for event in document.events() {
        let _ = project(&event, &[]);
    }
});
