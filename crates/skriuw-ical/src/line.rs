use std::ops::Range;

/// One parameter of a property, with its value as written. Quoted values keep
/// their quotes in `raw` and lose them in `values`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Param {
    pub name: String,
    pub raw: String,
    pub values: Vec<String>,
}

/// One logical content line: the physical lines it came from, unfolded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Property {
    pub name: String,
    pub params: Vec<Param>,
    /// The unfolded value bytes, escapes still in place.
    pub value: Vec<u8>,
    /// The span of the original physical lines, folding and line ending included.
    pub raw_lines: Range<usize>,
}

impl Property {
    pub fn param(&self, name: &str) -> Option<&Param> {
        self.params
            .iter()
            .find(|param| param.name.eq_ignore_ascii_case(name))
    }

    pub fn value_text(&self) -> String {
        String::from_utf8_lossy(&self.value).into_owned()
    }
}

pub(crate) struct Unfolded {
    pub(crate) raw: Range<usize>,
    pub(crate) bytes: Vec<u8>,
}

fn line_end(bytes: &[u8], from: usize) -> (usize, usize) {
    let newline = bytes[from..]
        .iter()
        .position(|byte| *byte == b'\n')
        .map_or(bytes.len(), |at| from + at);
    let content_end = if newline > from && bytes.get(newline - 1) == Some(&b'\r') {
        newline - 1
    } else {
        newline
    };
    (content_end, (newline + 1).min(bytes.len()))
}

/// Splits bytes into logical lines. Every byte belongs to exactly one line,
/// so concatenating the raw spans gives the input back.
pub(crate) fn unfold(
    bytes: &[u8],
    start: usize,
    max_physical: usize,
) -> Result<Vec<Unfolded>, usize> {
    let mut out = Vec::new();
    let mut at = start;
    while at < bytes.len() {
        let begin = at;
        let mut joined = Vec::new();
        loop {
            let (content_end, next) = line_end(bytes, at);
            if content_end - at > max_physical {
                return Err(out.len() + 1);
            }
            let content = if at == begin { at } else { at + 1 };
            joined.extend_from_slice(&bytes[content..content_end]);
            at = next;
            let continued = matches!(bytes.get(at), Some(b' ' | b'\t'));
            if !continued || next == content_end {
                break;
            }
        }
        out.push(Unfolded {
            raw: begin..at,
            bytes: joined,
        });
    }
    Ok(out)
}

fn param_values(raw: &str) -> Vec<String> {
    let mut values = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for character in raw.chars() {
        match character {
            '"' => quoted = !quoted,
            ',' if !quoted => values.push(std::mem::take(&mut current)),
            _ => current.push(character),
        }
    }
    values.push(current);
    values
}

/// Reads `NAME;PARAM=VALUE:value`. Colons and semicolons inside quotes belong
/// to the parameter.
pub(crate) fn split(line: &Unfolded, max_params: usize) -> Result<Property, &'static str> {
    let bytes = &line.bytes;
    let mut quoted = false;
    let mut cuts = Vec::new();
    let mut colon = None;
    for (at, byte) in bytes.iter().enumerate() {
        match byte {
            b'"' => quoted = !quoted,
            b';' if !quoted => cuts.push(at),
            b':' if !quoted => {
                colon = Some(at);
                break;
            }
            _ => {}
        }
    }
    if cuts.len() > max_params {
        return Err("parameters");
    }
    let end = colon.unwrap_or(bytes.len());
    let mut pieces = Vec::with_capacity(cuts.len() + 1);
    let mut from = 0;
    for cut in cuts {
        pieces.push(String::from_utf8_lossy(&bytes[from..cut]).into_owned());
        from = cut + 1;
    }
    pieces.push(String::from_utf8_lossy(&bytes[from.min(end)..end]).into_owned());
    let params = pieces[1..]
        .iter()
        .map(|piece| {
            let (name, raw) = piece.split_once('=').unwrap_or((piece.as_str(), ""));
            Param {
                name: name.to_ascii_uppercase(),
                raw: raw.into(),
                values: param_values(raw),
            }
        })
        .collect();
    Ok(Property {
        name: pieces[0].to_ascii_uppercase(),
        params,
        value: colon.map_or_else(Vec::new, |colon| bytes[colon + 1..].to_vec()),
        raw_lines: line.raw.clone(),
    })
}
