use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};

use crate::sync::SyncRuntime;
use crate::workspace_slots;
use crate::{
    ai::{LazyAiCompletion, LazyAiTranscription},
    ai_credentials::AiCredentialStore,
    ai_models::FetchedModelStore,
    image_text::ImageTextIndexer,
    maintenance::{BackupRotationHandle, MaintenanceCoordinator},
    ollama::OllamaManager,
    speech_models::SpeechModelManager,
};
use skriuw_history_git::GitHistoryMaterializer;
use skriuw_images::ImageStore;
use skriuw_runtime::{Completion, WorkspaceRuntime};
use tauri::{Manager, State};

pub(crate) struct AppState {
    pub(crate) ai: LazyAiCompletion,
    pub(crate) transcription: Arc<LazyAiTranscription>,
    pub(crate) ai_credentials: Arc<AiCredentialStore>,
    pub(crate) ai_models: Arc<FetchedModelStore>,
    pub(crate) ollama: Arc<OllamaManager>,
    pub(crate) speech_models: Arc<SpeechModelManager>,
    pub(crate) maintenance: Arc<MaintenanceCoordinator>,
    pub(crate) rotation: BackupRotationHandle,
    pub(crate) storage_path: PathBuf,
    pub(crate) history_reader: Arc<GitHistoryMaterializer>,
    pub(crate) image_store: Arc<ImageStore>,
    pub(crate) image_text: Arc<ImageTextIndexer>,
    pub(crate) sync: Arc<SyncRuntime>,
    pub(crate) workspace_events: Arc<WorkspaceEventEpoch>,
    pub(crate) calendars: Arc<crate::calendar_accounts::CalendarAccounts>,
}

/// Counts the workspace changes published to the renderer. The window starts
/// reading its snapshot before it can listen for changes, so it compares the
/// epoch the snapshot was read at with the epoch once it listens, and reads
/// again when a change landed in between.
#[derive(Default)]
pub(crate) struct WorkspaceEventEpoch(AtomicU64);

impl WorkspaceEventEpoch {
    pub(crate) fn advance(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }

    pub(crate) fn current(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }
}

pub(crate) fn image_blob_path(database_path: &Path) -> PathBuf {
    database_path
        .parent()
        .unwrap_or(database_path)
        .join("blobs")
}

pub(crate) fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn history_repository_path(database_path: &Path) -> PathBuf {
    database_path
        .parent()
        .unwrap_or(database_path)
        .join("history")
}

pub(crate) fn storage_pointer_file(data_dir: &Path) -> PathBuf {
    data_dir.join("storage-location")
}

pub(crate) fn read_storage_pointer(data_dir: &Path) -> Option<PathBuf> {
    let raw = fs::read_to_string(storage_pointer_file(data_dir)).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

/// Root the workspace directories live under: the user's chosen storage
/// location when one is set, otherwise the app data directory.
pub(crate) fn storage_base(data_dir: &Path) -> Result<PathBuf, String> {
    let Some(directory) = read_storage_pointer(data_dir) else {
        return Ok(data_dir.to_path_buf());
    };
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory)
}

pub(crate) fn database_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(path) = env::var_os("SKRIUW_DB") {
        return Ok(PathBuf::from(path));
    }
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&data_dir).map_err(|error| error.to_string())?;
    let base = storage_base(&data_dir)?;
    let directory = workspace_slots::active_directory(&data_dir, &base);
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("skriuw.db"))
}

pub(crate) fn workspace_runtime(state: &State<'_, AppState>) -> Result<WorkspaceRuntime, String> {
    state
        .maintenance
        .runtime()
        .map_err(|error| error.to_string())
}

pub(crate) async fn wait_for<T: Send + 'static>(completion: Completion<T>) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        completion.wait().map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) async fn run_maintenance<T: Send + 'static>(
    coordinator: Arc<MaintenanceCoordinator>,
    work: impl FnOnce(&MaintenanceCoordinator) -> Result<T, skriuw_storage::Diagnostic> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        work(&coordinator).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod storage_pointer_tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn resolves_pointer_only_when_present_and_non_empty() {
        let dir = tempdir().expect("tempdir");
        assert_eq!(read_storage_pointer(dir.path()), None);
        fs::write(storage_pointer_file(dir.path()), "  \n").expect("write blank pointer");
        assert_eq!(read_storage_pointer(dir.path()), None);
        fs::write(storage_pointer_file(dir.path()), "/moved/workspace\n").expect("write pointer");
        assert_eq!(
            read_storage_pointer(dir.path()),
            Some(PathBuf::from("/moved/workspace"))
        );
    }
}
