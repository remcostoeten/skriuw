use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::CalendarEvent;

/// An account whose calendars this device pulls. Device-local.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarConnection {
    pub id: String,
    pub provider: String,
    pub account: String,
    pub created_at: i64,
    pub last_synced_at: Option<i64>,
    pub last_error: Option<String>,
}

/// A calendar of a connected account, with the token of its last pull.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MirrorCalendar {
    pub id: String,
    pub connection_id: String,
    pub remote_id: String,
    pub name: String,
    pub color: String,
    pub access: String,
    pub default_zone: String,
    pub sync_token: Option<String>,
}

/// An event as a provider stores it, in the local shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MirrorEvent {
    pub event: CalendarEvent,
    pub remote_id: String,
    pub remote_etag: Option<String>,
}

/// One pulled page of a calendar. A full page replaces every event of the
/// calendar; an incremental one upserts and removes by remote id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MirrorPage {
    pub calendar_id: String,
    pub full: bool,
    pub events: Vec<MirrorEvent>,
    pub removed: Vec<String>,
    pub sync_token: Option<String>,
}

/// Where a mirrored event lives at its provider.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MirrorEventRef {
    pub event_id: String,
    pub connection_id: String,
    pub calendar_id: String,
    pub calendar_remote_id: String,
    pub remote_id: String,
    pub series_remote_id: Option<String>,
}
