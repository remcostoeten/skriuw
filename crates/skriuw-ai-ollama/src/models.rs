//! Listing, pulling and validating local models.

use super::{OllamaRuntime, ensure_success, local_error, valid_sha256, valid_short_text};
use serde::{Deserialize, Serialize};
use skriuw_domain::{
    AiCancellation, LocalAiError, LocalAiErrorCategory, LocalAiModel, LocalAiOperation,
    LocalAiProgressSink,
};
use std::io::{BufRead, BufReader, Read};

pub(super) const MAX_STREAM_EVENT_BYTES: u64 = 64 * 1024;

const MAX_PULL_STREAM_BYTES: u64 = 256 * 1024 * 1024;

impl OllamaRuntime {
    pub(super) fn pull_stream(
        &self,
        operation_id: &str,
        model: &str,
        cancellation: &AiCancellation,
        sink: &mut dyn LocalAiProgressSink,
    ) -> Result<(), LocalAiError> {
        let response = self
            .client
            .post(self.api_url("/api/pull")?)
            .json(&ModelRequest {
                model,
                stream: true,
            })
            .send()
            .map_err(|error| local_error(LocalAiErrorCategory::Unavailable, error))?;
        ensure_success(response.status())?;
        let mut reader = BufReader::new(response.take(MAX_PULL_STREAM_BYTES + 1));
        let mut line = String::new();
        let mut consumed = 0u64;
        loop {
            if cancellation.is_cancelled() {
                Self::terminal(sink, operation_id, LocalAiOperation::Pull, true)?;
                return Err(LocalAiError::new(
                    LocalAiErrorCategory::Cancelled,
                    "Model pull cancelled",
                ));
            }
            let read = read_stream_event(&mut reader, &mut line)?;
            if read == 0 {
                break;
            }
            consumed = consumed.saturating_add(read as u64);
            if consumed > MAX_PULL_STREAM_BYTES {
                return Err(LocalAiError::new(
                    LocalAiErrorCategory::MalformedResponse,
                    "Ollama pull response was too large",
                ));
            }
            let event = line.trim();
            if event.is_empty() {
                continue;
            }
            let update: PullResponse = serde_json::from_str(event).map_err(|_| {
                LocalAiError::new(
                    LocalAiErrorCategory::MalformedResponse,
                    "Ollama returned invalid pull progress",
                )
            })?;
            Self::emit(
                sink,
                operation_id,
                LocalAiOperation::Pull,
                update.status,
                update.completed.unwrap_or(0),
                update.total,
            )?;
        }
        Self::terminal(sink, operation_id, LocalAiOperation::Pull, false)
    }
}

#[derive(Deserialize)]
pub(super) struct TagsResponse {
    pub(super) models: Vec<OllamaModelResponse>,
}

#[derive(Deserialize)]
pub(super) struct OllamaModelResponse {
    pub(super) name: String,
    pub(super) modified_at: String,
    pub(super) size: u64,
    pub(super) digest: String,
    pub(super) details: Option<OllamaModelDetails>,
}

#[derive(Deserialize)]
pub(super) struct OllamaModelDetails {
    pub(super) parameter_size: Option<String>,
    pub(super) quantization_level: Option<String>,
}

#[derive(Serialize)]
pub(super) struct ModelRequest<'a> {
    pub(super) model: &'a str,
    pub(super) stream: bool,
}

#[derive(Deserialize)]
pub(super) struct PullResponse {
    pub(super) status: String,
    pub(super) completed: Option<u64>,
    pub(super) total: Option<u64>,
}

pub(super) fn validate_model(response: OllamaModelResponse) -> Result<LocalAiModel, LocalAiError> {
    validate_model_name(&response.name)?;
    if !valid_sha256(&response.digest) || !valid_short_text(&response.modified_at) {
        return Err(LocalAiError::new(
            LocalAiErrorCategory::MalformedResponse,
            "Ollama returned invalid model metadata",
        ));
    }
    let details = response.details;
    Ok(LocalAiModel {
        name: response.name,
        size_bytes: response.size,
        modified_at: response.modified_at,
        digest: response.digest,
        parameter_size: details
            .as_ref()
            .and_then(|details| details.parameter_size.clone())
            .filter(|value| valid_short_text(value)),
        quantization_level: details
            .and_then(|details| details.quantization_level)
            .filter(|value| valid_short_text(value)),
    })
}

pub(super) fn validate_model_name(model: &str) -> Result<(), LocalAiError> {
    if model.is_empty()
        || model.len() > 256
        || model.starts_with('/')
        || model
            .split('/')
            .any(|segment| segment.is_empty() || matches!(segment, "." | ".."))
        || !model.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-' | b':' | b'/')
        })
    {
        return Err(LocalAiError::new(
            LocalAiErrorCategory::InvalidRequest,
            "Ollama model name is invalid",
        ));
    }
    Ok(())
}

fn read_stream_event<R: BufRead>(reader: &mut R, line: &mut String) -> Result<usize, LocalAiError> {
    line.clear();
    let read = reader
        .by_ref()
        .take(MAX_STREAM_EVENT_BYTES + 1)
        .read_line(line)
        .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
    if read as u64 > MAX_STREAM_EVENT_BYTES {
        return Err(LocalAiError::new(
            LocalAiErrorCategory::MalformedResponse,
            "Ollama returned an oversized stream event",
        ));
    }
    Ok(read)
}
