const FOLD_OCTETS: usize = 75;

/// Folds one logical line at 75 octets on a character boundary and ends it
/// with CRLF.
pub fn fold(line: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(line.len() + line.len() / 70 * 3 + 2);
    let mut width = 0;
    for character in line.chars() {
        let size = character.len_utf8();
        if width + size > FOLD_OCTETS {
            out.extend_from_slice(b"\r\n ");
            width = 1;
        }
        let mut buffer = [0; 4];
        out.extend_from_slice(character.encode_utf8(&mut buffer).as_bytes());
        width += size;
    }
    out.extend_from_slice(b"\r\n");
    out
}

/// Escapes a TEXT value: backslash, semicolon, comma and line breaks.
pub fn escape_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        match character {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\r' if characters.peek() == Some(&'\n') => {}
            '\n' | '\r' => out.push_str("\\n"),
            other => out.push(other),
        }
    }
    out
}

/// Reads a TEXT value. A backslash before anything else is kept as it is.
pub fn unescape_text(value: &[u8]) -> String {
    let text = String::from_utf8_lossy(value);
    let mut out = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        if character != '\\' {
            out.push(character);
            continue;
        }
        match characters.peek() {
            Some('\\' | ';' | ',') => out.extend(characters.next()),
            Some('n' | 'N') => {
                characters.next();
                out.push('\n');
            }
            _ => out.push('\\'),
        }
    }
    out
}

/// Decodes RFC 6868 escapes in a parameter value: `^n`, `^^` and `^'`.
pub fn decode_param(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut characters = value.chars().peekable();
    while let Some(character) = characters.next() {
        if character != '^' {
            out.push(character);
            continue;
        }
        match characters.peek() {
            Some('n') => {
                characters.next();
                out.push('\n');
            }
            Some('^') => {
                characters.next();
                out.push('^');
            }
            Some('\'') => {
                characters.next();
                out.push('"');
            }
            _ => out.push('^'),
        }
    }
    out
}
