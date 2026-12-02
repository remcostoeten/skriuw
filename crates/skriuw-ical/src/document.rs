use std::ops::Range;

use crate::line::{Property, split, unfold};

const BOM: &[u8] = b"\xEF\xBB\xBF";

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub document_bytes: usize,
    pub components: usize,
    pub depth: usize,
    pub properties_per_component: usize,
    pub physical_line_bytes: usize,
    pub value_bytes: usize,
    pub params_per_property: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            document_bytes: 20 * 1024 * 1024,
            components: 10_000,
            depth: 8,
            properties_per_component: 4_096,
            physical_line_bytes: 1024 * 1024,
            value_bytes: 16 * 1024 * 1024,
            params_per_property: 1_000,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ParseError {
    #[error("the {0} limit is exceeded")]
    Limit(&'static str),
    #[error("line {0} breaks the component structure")]
    Structure(usize),
    #[error("vCalendar 1.0 is not iCalendar")]
    Version,
}

/// The index of a logical line in the document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct LineId(pub usize);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Component {
    pub name: String,
    pub begin: LineId,
    pub end: LineId,
    /// Properties in their original order.
    pub properties: Vec<LineId>,
    pub children: Vec<Component>,
}

#[derive(Debug, Clone)]
enum Edit {
    Replace(LineId, Vec<u8>),
    Remove(LineId),
    InsertBefore(LineId, Vec<u8>),
}

#[derive(Debug, Clone)]
pub struct Document {
    bytes: Vec<u8>,
    bom: Range<usize>,
    lines: Vec<Property>,
    pub components: Vec<Component>,
    edits: Vec<Edit>,
}

fn component_name(property: &Property) -> String {
    String::from_utf8_lossy(&property.value)
        .trim()
        .to_ascii_uppercase()
}

/// Reads iCalendar text. Unknown properties, parameters and components are
/// kept as they are. Lines outside any component are kept too.
pub fn parse(bytes: &[u8], limits: &Limits) -> Result<Document, ParseError> {
    if bytes.len() > limits.document_bytes {
        return Err(ParseError::Limit("document"));
    }
    let bom = if bytes.starts_with(BOM) {
        0..BOM.len()
    } else {
        0..0
    };
    let unfolded = unfold(bytes, bom.end, limits.physical_line_bytes)
        .map_err(|_| ParseError::Limit("physical line"))?;
    let mut lines = Vec::with_capacity(unfolded.len());
    for line in &unfolded {
        if line.bytes.len() > limits.value_bytes {
            return Err(ParseError::Limit("value"));
        }
        lines.push(split(line, limits.params_per_property).map_err(ParseError::Limit)?);
    }
    let mut stack: Vec<Component> = Vec::new();
    let mut roots = Vec::new();
    let mut count = 0;
    for (index, line) in lines.iter().enumerate() {
        let id = LineId(index);
        match line.name.as_str() {
            "BEGIN" => {
                if stack.len() >= limits.depth {
                    return Err(ParseError::Limit("depth"));
                }
                count += 1;
                if count > limits.components {
                    return Err(ParseError::Limit("components"));
                }
                stack.push(Component {
                    name: component_name(line),
                    begin: id,
                    end: id,
                    properties: Vec::new(),
                    children: Vec::new(),
                });
            }
            "END" => {
                let mut component = stack.pop().ok_or(ParseError::Structure(index + 1))?;
                if component.name != component_name(line) {
                    return Err(ParseError::Structure(index + 1));
                }
                component.end = id;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(component),
                    None => roots.push(component),
                }
            }
            _ => {
                if let Some(current) = stack.last_mut() {
                    if current.properties.len() >= limits.properties_per_component {
                        return Err(ParseError::Limit("properties"));
                    }
                    current.properties.push(id);
                    let is_vcalendar_1 = current.name == "VCALENDAR"
                        && line.name == "VERSION"
                        && line.value.trim_ascii() == b"1.0";
                    if is_vcalendar_1 {
                        return Err(ParseError::Version);
                    }
                }
            }
        }
    }
    if let Some(open) = stack.last() {
        return Err(ParseError::Structure(open.begin.0 + 1));
    }
    Ok(Document {
        bytes: bytes.to_vec(),
        bom,
        lines,
        components: roots,
        edits: Vec::new(),
    })
}

impl Document {
    pub fn property(&self, id: LineId) -> Option<&Property> {
        self.lines.get(id.0)
    }

    pub fn raw(&self, id: LineId) -> Option<&[u8]> {
        self.lines
            .get(id.0)
            .map(|line| &self.bytes[line.raw_lines.clone()])
    }

    /// Replaces one property with an already folded line.
    pub fn replace(&mut self, id: LineId, folded: Vec<u8>) {
        self.edits.push(Edit::Replace(id, folded));
    }

    pub fn remove(&mut self, id: LineId) {
        self.edits.push(Edit::Remove(id));
    }

    /// Inserts an already folded line before another line, usually an END.
    pub fn insert_before(&mut self, id: LineId, folded: Vec<u8>) {
        self.edits.push(Edit::InsertBefore(id, folded));
    }

    /// The document as bytes. Lines that were not edited are copied as they
    /// were read, folding and line endings included.
    pub fn write(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.bytes.len() + 256);
        out.extend_from_slice(&self.bytes[self.bom.clone()]);
        for (index, line) in self.lines.iter().enumerate() {
            let id = LineId(index);
            for edit in &self.edits {
                if let Edit::InsertBefore(at, folded) = edit
                    && *at == id
                {
                    out.extend_from_slice(folded);
                }
            }
            let last = self.edits.iter().rev().find_map(|edit| match edit {
                Edit::Replace(at, folded) if *at == id => Some(Some(folded)),
                Edit::Remove(at) if *at == id => Some(None),
                _ => None,
            });
            match last {
                Some(Some(folded)) => out.extend_from_slice(folded),
                Some(None) => {}
                None => {
                    let raw = &self.bytes[line.raw_lines.clone()];
                    out.extend_from_slice(raw);
                    if !raw.ends_with(b"\n")
                        && self.edits.iter().any(
                            |edit| matches!(edit, Edit::InsertBefore(at, _) if at.0 == index + 1),
                        )
                    {
                        out.extend_from_slice(b"\r\n");
                    }
                }
            }
        }
        out
    }
}
