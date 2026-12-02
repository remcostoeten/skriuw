//! Lossless iCalendar text: a document keeps the bytes it was read from, and
//! writing it back changes only the properties that were edited.

#![forbid(unsafe_code)]

mod document;
mod edit;
mod line;
mod projection;
mod text;
mod value;
mod writer;

pub use document::{Component, Document, Limits, LineId, ParseError, parse};
pub use edit::{EditError, EditOptions, EventChange, EventTarget, TimeChange};
pub use line::{Param, Property};
pub use projection::{
    EventRef, Projection, Status, Transparency, Unsupported, ZoneResolution, project, resolve_zone,
};
pub use text::{decode_param, escape_text, fold, unescape_text};
pub use writer::{ExportEvent, NewEvent, Stamp, calendar_file, new_event, vtimezone};
