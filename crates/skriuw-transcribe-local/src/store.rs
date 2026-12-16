use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use reqwest::blocking::Client;
use sha2::{Digest, Sha256};
use skriuw_domain::{
    AiCancellation, LocalAiError, LocalAiErrorCategory, LocalAiOperation, LocalAiProgress,
    LocalAiProgressSink,
};

use crate::catalog::{LOCAL_SPEECH_MODELS, LocalSpeechModel, local_speech_model};

const PROGRESS_STEP_BYTES: u64 = 4 * 1024 * 1024;

/// The app-data folder that holds downloaded speech models. A model counts as
/// installed only when its file exists at the catalogued size; downloads land
/// in a `.part` file that is renamed into place after the hash matches.
pub struct LocalSpeechModelStore {
    root: PathBuf,
}

impl LocalSpeechModelStore {
    #[must_use]
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub(crate) fn model_path(&self, model: &LocalSpeechModel) -> PathBuf {
        self.root.join(model.file_name)
    }

    #[must_use]
    pub fn is_installed(&self, model: &LocalSpeechModel) -> bool {
        fs::metadata(self.model_path(model))
            .is_ok_and(|metadata| metadata.is_file() && metadata.len() == model.size_bytes)
    }

    #[must_use]
    pub fn installed(&self) -> Vec<String> {
        LOCAL_SPEECH_MODELS
            .iter()
            .filter(|model| self.is_installed(model))
            .map(|model| model.id.to_owned())
            .collect()
    }

    pub fn remove(&self, model_id: &str) -> Result<(), LocalAiError> {
        let model = known_model(model_id)?;
        match fs::remove_file(self.model_path(model)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(local_error(LocalAiErrorCategory::ProcessFailed, error)),
        }
    }

    pub fn install(
        &self,
        model_id: &str,
        operation_id: &str,
        cancellation: &AiCancellation,
        sink: &mut dyn LocalAiProgressSink,
    ) -> Result<(), LocalAiError> {
        let model = known_model(model_id)?;
        if !self.is_installed(model) {
            fs::create_dir_all(&self.root)
                .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
            let partial = self.root.join(format!("{}.part", model.file_name));
            let downloaded = download(model, &partial, operation_id, cancellation, sink);
            if !matches!(downloaded, Ok(true)) {
                let _ = fs::remove_file(&partial);
            }
            if !downloaded? {
                sink.send(LocalAiProgress::Cancelled {
                    operation_id: operation_id.to_owned(),
                    operation: LocalAiOperation::Pull,
                })?;
                return Err(LocalAiError::new(
                    LocalAiErrorCategory::Cancelled,
                    "Model download cancelled",
                ));
            }
            fs::rename(&partial, self.model_path(model))
                .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
        }
        sink.send(LocalAiProgress::Complete {
            operation_id: operation_id.to_owned(),
            operation: LocalAiOperation::Pull,
        })
    }
}

fn download(
    model: &LocalSpeechModel,
    destination: &Path,
    operation_id: &str,
    cancellation: &AiCancellation,
    sink: &mut dyn LocalAiProgressSink,
) -> Result<bool, LocalAiError> {
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(None::<Duration>)
        .user_agent("Skriuw speech models")
        .build()
        .map_err(|error| local_error(LocalAiErrorCategory::Unavailable, error))?;
    let mut response = client
        .get(model.url())
        .send()
        .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
    if !response.status().is_success() {
        return Err(LocalAiError::new(
            LocalAiErrorCategory::DownloadFailed,
            format!("The model host returned HTTP {}", response.status()),
        ));
    }
    let mut file = fs::File::create(destination)
        .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    let mut completed = 0u64;
    let mut reported = 0u64;
    loop {
        if cancellation.is_cancelled() {
            return Ok(false);
        }
        let read = response
            .read(&mut buffer)
            .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
        if read == 0 {
            break;
        }
        completed = completed.saturating_add(read as u64);
        if completed > model.size_bytes {
            return Err(LocalAiError::new(
                LocalAiErrorCategory::ChecksumMismatch,
                "The model download is larger than the catalogue says",
            ));
        }
        digest.update(&buffer[..read]);
        file.write_all(&buffer[..read])
            .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
        if completed - reported >= PROGRESS_STEP_BYTES || completed == model.size_bytes {
            reported = completed;
            sink.send(LocalAiProgress::Progress {
                operation_id: operation_id.to_owned(),
                operation: LocalAiOperation::Pull,
                status: "Downloading".to_owned(),
                completed_bytes: completed,
                total_bytes: Some(model.size_bytes),
            })?;
        }
    }
    file.sync_all()
        .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
    if completed != model.size_bytes || format!("{:x}", digest.finalize()) != model.sha256 {
        return Err(LocalAiError::new(
            LocalAiErrorCategory::ChecksumMismatch,
            "The downloaded model did not match its catalogued checksum",
        ));
    }
    Ok(true)
}

fn known_model(model_id: &str) -> Result<&'static LocalSpeechModel, LocalAiError> {
    local_speech_model(model_id).ok_or_else(|| {
        LocalAiError::new(LocalAiErrorCategory::InvalidRequest, "Unknown speech model")
    })
}

fn local_error(category: LocalAiErrorCategory, error: impl std::fmt::Display) -> LocalAiError {
    LocalAiError::new(category, error.to_string())
}
