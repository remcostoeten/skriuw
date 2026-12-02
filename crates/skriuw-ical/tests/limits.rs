use skriuw_ical::{Limits, ParseError, parse};

fn calendar(body: &str) -> Vec<u8> {
    format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n{body}END:VCALENDAR\r\n").into_bytes()
}

#[test]
fn each_limit_is_refused_by_name() {
    let small = Limits {
        document_bytes: 4_000,
        components: 3,
        depth: 3,
        properties_per_component: 4,
        physical_line_bytes: 200,
        value_bytes: 300,
        params_per_property: 2,
    };
    let cases = [
        (calendar(&"X-A:1\r\n".repeat(600)), "document"),
        (
            calendar(&"BEGIN:VEVENT\r\nEND:VEVENT\r\n".repeat(3)),
            "components",
        ),
        (
            calendar("BEGIN:A\r\nBEGIN:B\r\nBEGIN:C\r\nEND:C\r\nEND:B\r\nEND:A\r\n"),
            "depth",
        ),
        (
            calendar("X-A:1\r\nX-B:1\r\nX-C:1\r\nX-D:1\r\n"),
            "properties",
        ),
        (
            calendar(&format!("X-A:{}\r\n", "a".repeat(250))),
            "physical line",
        ),
        (
            calendar(&format!("X-A:{}\r\n", "aaaa\r\n ".repeat(120))),
            "value",
        ),
        (calendar("X-A;A=1;B=2;C=3:x\r\n"), "parameters"),
    ];
    for (bytes, limit) in cases {
        assert_eq!(
            parse(&bytes, &small).map(|_| ()),
            Err(ParseError::Limit(limit)),
            "{limit}"
        );
    }
}

#[test]
fn broken_structure_and_vcalendar_are_refused() {
    let missing_end = b"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VCALENDAR\r\n";
    assert!(matches!(
        parse(missing_end, &Limits::default()),
        Err(ParseError::Structure(_))
    ));
    let unopened = b"END:VEVENT\r\n";
    assert_eq!(
        parse(unopened, &Limits::default()).map(|_| ()),
        Err(ParseError::Structure(1))
    );
    let unclosed = b"BEGIN:VCALENDAR\r\nVERSION:2.0\r\n";
    assert_eq!(
        parse(unclosed, &Limits::default()).map(|_| ()),
        Err(ParseError::Structure(1))
    );
    let old = calendar("").replace_range_version();
    assert_eq!(
        parse(&old, &Limits::default()).map(|_| ()),
        Err(ParseError::Version)
    );
}

trait Old {
    fn replace_range_version(self) -> Vec<u8>;
}

impl Old for Vec<u8> {
    fn replace_range_version(self) -> Vec<u8> {
        String::from_utf8(self)
            .expect("text")
            .replace("VERSION:2.0", "VERSION:1.0")
            .into_bytes()
    }
}

struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut value = self.0;
        value = (value ^ (value >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        value = (value ^ (value >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        value ^ (value >> 31)
    }
}

#[test]
fn no_panic_on_ten_thousand_random_inputs() {
    let pieces: [&[u8]; 14] = [
        b"BEGIN:",
        b"END:",
        b"VEVENT",
        b"VCALENDAR",
        b"\r\n",
        b"\n",
        b" ",
        b";",
        b":",
        b"\"",
        b"=",
        b"\xF0\x9F",
        b"\xFF",
        b"SUMMARY",
    ];
    let mut random = Random(5);
    for _ in 0..10_000 {
        let count = random.next() % 40;
        let bytes: Vec<u8> = (0..count)
            .flat_map(|_| {
                pieces[(random.next() % pieces.len() as u64) as usize]
                    .iter()
                    .copied()
            })
            .collect();
        if let Ok(document) = parse(&bytes, &Limits::default()) {
            assert_eq!(document.write(), bytes);
        }
    }
}
