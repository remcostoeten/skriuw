# Differential triage

Disagreements between `skriuw-ical` and the `icalendar` and `calcard` crates on the corpus, each with a verdict. `cargo run --manifest-path crates/skriuw-ical/fuzz/Cargo.toml --bin differential` exits 0 when every disagreement below is listed.

A lone backslash before a character that is not an escape is kept by `skriuw-ical` (contract, parse rules) and dropped by `calcard`. Ours is the intended reading; `icalendar` agrees with it.

- `edge-cases-bom.ics calcard #0 title: "Een, twee; drie\\vier\nvijf \\x kept" vs "Een, twee; drie\\vier\nvijf x kept"`: ours, lone backslash kept
- `edge-cases-lf.ics calcard #0 title: "Een, twee; drie\\vier\nvijf \\x kept" vs "Een, twee; drie\\vier\nvijf x kept"`: ours, lone backslash kept
- `edge-cases-mixed.ics calcard #0 title: "Een, twee; drie\\vier\nvijf \\x kept" vs "Een, twee; drie\\vier\nvijf x kept"`: ours, lone backslash kept
- `edge-cases.ics calcard #0 title: "Een, twee; drie\\vier\nvijf \\x kept" vs "Een, twee; drie\\vier\nvijf x kept"`: ours, lone backslash kept
- `utf8-split-fold.ics calcard #0 title: "Een, twee; drie\\vier\nvijf \\x kept" vs "Een, twee; drie\\vier\nvijf x kept"`: ours, lone backslash kept
