use skriuw_ical::{Limits, decode_param, escape_text, fold, parse, unescape_text};

#[test]
fn title_with_comma_semicolon_newline_emoji_75_octet_fold() {
    let title = "Eten, drinken; en\nlachen 🎉 ".repeat(6);
    let line = format!("SUMMARY:{}", escape_text(&title));
    let folded = fold(&line);
    for physical in folded.split(|byte| *byte == b'\n') {
        assert!(physical.len() <= 76, "{}", physical.len());
        assert!(std::str::from_utf8(physical).is_ok());
    }
    let calendar = [
        b"BEGIN:VCALENDAR\r\n".as_slice(),
        &folded,
        b"END:VCALENDAR\r\n",
    ]
    .concat();
    let document = parse(&calendar, &Limits::default()).expect("parse");
    let summary = document
        .property(document.components[0].properties[0])
        .expect("summary");
    assert_eq!(unescape_text(&summary.value), title);
}

#[test]
fn fold_inside_utf8_sequence() {
    let bytes = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../__tests__/fixtures/ical/utf8-split-fold.ics"
    ))
    .expect("file");
    let document = parse(&bytes, &Limits::default()).expect("parse");
    let comment = document.components[0].children[0]
        .properties
        .iter()
        .filter_map(|id| document.property(*id))
        .find(|property| property.name == "COMMENT")
        .expect("comment");
    assert!(comment.value_text().starts_with("Ëmojis 😀😀"));
    assert!(!comment.value_text().contains('\u{fffd}'));
    assert_eq!(document.write(), bytes);
}

#[test]
fn rfc6868_parameter() {
    assert_eq!(
        decode_param("Mara ^'de Wit^' ^^ line^nbreak ^x"),
        "Mara \"de Wit\" ^ line\nbreak ^x"
    );
}

#[test]
fn escaped_text_keeps_a_lone_backslash() {
    assert_eq!(unescape_text(br"a\, b\; c\\d\ne \x"), "a, b; c\\d\ne \\x");
    assert_eq!(escape_text("a, b; c\\d\r\ne"), r"a\, b\; c\\d\ne");
}
