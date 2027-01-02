use history::{
    HISTORY_DRAIN_START_DELAY, HistoryPublisher, open_history_materializer,
    spawn_scheduled_history_drain,
};
use serde::Serialize;
use skriuw_domain::WorkspaceSnapshot;
use skriuw_history_git::GitHistoryMaterializer;
use skriuw_runtime::WorkspaceRuntime;
use skriuw_sqlite::{RecoveryManifest, SqliteWorkspace};
use skriuw_storage::{Diagnostic, DiagnosticCategory, DiagnosticContext};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

mod archive;
mod backup;
mod history;
mod relocation;
mod restore;

pub use backup::{BackupRotationHandle, spawn_backup_rotation};
pub use history::{HistoryDrainHandle, HistoryWake};
#[cfg(test)]
pub(crate) use history::{
    process_history_batch, spawn_history_drain, spawn_history_drain_observed,
};

const ROLLBACK_PREFIX: &str = ".rollback-";

const CANDIDATE_PREFIX: &str = ".restore-candidate-";

const SAFETY_BACKUP_PREFIX: &str = ".pre-import-";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveExportReport {
    pub nodes: usize,
    pub documents: usize,
    pub images: usize,
    pub exported_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveImportReport {
    pub nodes: usize,
    pub documents: usize,
    pub images: usize,
    pub safety_backup_file_name: String,
    pub snapshot: WorkspaceSnapshot,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRotationReport {
    pub status: &'static str,
    pub artifact_file_name: Option<String>,
    pub pruned: usize,
    pub next_due_at: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackArtifactReport {
    pub file_name: String,
    pub created_at: i64,
    pub size_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryInventoryReport {
    pub manifest: Option<RecoveryManifest>,
    pub rollbacks: Vec<RollbackArtifactReport>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelocationReport {
    pub copied_files: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseSwapReport {
    pub status: &'static str,
    pub snapshot: WorkspaceSnapshot,
    pub rollback_file_name: Option<String>,
    pub failure: Option<String>,
}

pub struct MaintenanceCoordinator {
    database_path: PathBuf,
    history_materializer: Arc<GitHistoryMaterializer>,
    history_publisher: HistoryPublisher,
    history_wake: Arc<HistoryWake>,
    recovery_directory: PathBuf,
    now_millis: fn() -> i64,
    active: Mutex<WorkspaceHandle>,
    operation: Mutex<Option<&'static str>>,
    cancel: Arc<AtomicBool>,
}

struct WorkspaceHandle {
    runtime: WorkspaceRuntime,
    history_drain: Option<HistoryDrainHandle>,
}

struct OperationGuard<'a> {
    coordinator: &'a MaintenanceCoordinator,
}

impl Drop for OperationGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut operation) = self.coordinator.operation.lock() {
            *operation = None;
        }
        self.coordinator.cancel.store(false, Ordering::Relaxed);
    }
}

impl MaintenanceCoordinator {
    pub fn start(
        database_path: PathBuf,
        history_repository_path: PathBuf,
        now_millis: fn() -> i64,
        history_publisher: HistoryPublisher,
    ) -> Result<Self, String> {
        let storage = SqliteWorkspace::open(&database_path)
            .map_err(|error| format!("open {}: {error}", database_path.display()))?;
        let history_wake = Arc::new(HistoryWake::default());
        let history_materializer = open_history_materializer(&history_repository_path)?;
        let history_drain = spawn_scheduled_history_drain(
            &database_path,
            Arc::clone(&history_materializer),
            now_millis,
            Arc::clone(&history_publisher),
            Arc::new(|| {}),
            HISTORY_DRAIN_START_DELAY,
            Arc::clone(&history_wake),
        )?;
        let recovery_directory = database_path
            .parent()
            .unwrap_or(Path::new("."))
            .join("recovery");
        Ok(Self {
            database_path,
            history_materializer,
            history_publisher,
            history_wake,
            recovery_directory,
            now_millis,
            active: Mutex::new(WorkspaceHandle {
                runtime: WorkspaceRuntime::spawn(storage),
                history_drain: Some(history_drain),
            }),
            operation: Mutex::new(None),
            cancel: Arc::new(AtomicBool::new(false)),
        })
    }

    /// The one repository handle the drain commits and packs through, so
    /// foreground reads serialize with it instead of racing a second handle.
    pub fn history_materializer(&self) -> Arc<GitHistoryMaterializer> {
        Arc::clone(&self.history_materializer)
    }

    pub fn runtime(&self) -> Result<WorkspaceRuntime, Diagnostic> {
        self.active
            .lock()
            .map(|handle| handle.runtime.clone())
            .map_err(|_| internal("workspace state is unavailable"))
    }

    /// Ends the history drain's idle sleep, for work that is claimable now.
    pub fn wake_history(&self) {
        self.history_wake.notify();
    }

    #[cfg(test)]
    fn status(&self) -> Option<&'static str> {
        self.operation.lock().ok().and_then(|operation| *operation)
    }

    pub fn cancel_active_operation(&self) -> bool {
        let running = self
            .operation
            .lock()
            .map(|operation| operation.is_some())
            .unwrap_or(false);
        if running {
            self.cancel.store(true, Ordering::Relaxed);
        }
        running
    }

    pub fn shutdown(&self) {
        if let Ok(mut handle) = self.active.lock() {
            if let Some(drain) = handle.history_drain.take() {
                drain.shutdown();
            }
            if let Err(error) = handle.runtime.shutdown() {
                eprintln!("runtime shutdown failed: {error}");
            }
        }
    }

    fn begin(&self, label: &'static str) -> Result<OperationGuard<'_>, Diagnostic> {
        let mut operation = self
            .operation
            .lock()
            .map_err(|_| internal("maintenance state is unavailable"))?;
        if operation.is_some() {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::Conflict,
                "another maintenance operation is already running",
            ));
        }
        *operation = Some(label);
        self.cancel.store(false, Ordering::Relaxed);
        Ok(OperationGuard { coordinator: self })
    }

    fn check_cancelled(&self) -> Result<(), Diagnostic> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::Unavailable,
                "maintenance operation was cancelled",
            ));
        }
        Ok(())
    }

    fn blob_directory(&self) -> PathBuf {
        self.database_path
            .parent()
            .unwrap_or(Path::new("."))
            .join("blobs")
    }

    fn stop_active_workspace(&self) -> Result<WorkspaceRuntime, Diagnostic> {
        let mut handle = self
            .active
            .lock()
            .map_err(|_| internal("workspace state is unavailable"))?;
        if let Some(drain) = handle.history_drain.take() {
            drain.shutdown();
        }
        handle
            .runtime
            .shutdown()
            .map_err(|error| error.diagnostic())?;
        Ok(handle.runtime.clone())
    }

    fn publish_workspace(&self, runtime: WorkspaceRuntime) -> Result<(), Diagnostic> {
        let history_drain = spawn_scheduled_history_drain(
            &self.database_path,
            Arc::clone(&self.history_materializer),
            self.now_millis,
            Arc::clone(&self.history_publisher),
            Arc::new(|| {}),
            Duration::ZERO,
            Arc::clone(&self.history_wake),
        )
        .map_err(|error| {
            eprintln!("history drain restart failed: {error}");
            internal("history drain could not restart")
        })?;
        let mut handle = self
            .active
            .lock()
            .map_err(|_| internal("workspace state is unavailable"))?;
        if let Some(previous) = handle.history_drain.take() {
            previous.shutdown();
        }
        handle.runtime = runtime;
        handle.history_drain = Some(history_drain);
        Ok(())
    }

    fn reopen_workspace_after_failure(&self) {
        let reopened = SqliteWorkspace::open(&self.database_path)
            .map(WorkspaceRuntime::spawn)
            .map_err(|error| error.to_string())
            .and_then(|runtime| {
                self.publish_workspace(runtime)
                    .map_err(|error| error.to_string())
            });
        if let Err(error) = reopened {
            eprintln!("workspace reopen after maintenance failure failed: {error}");
        }
    }
}

fn database_file_name(path: &Path) -> Result<String, Diagnostic> {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(str::to_owned)
        .ok_or_else(|| internal("database path has no file name"))
}

fn write_new_file(target: &Path, bytes: &[u8]) -> Result<(), Diagnostic> {
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)?;
        file.write_all(bytes)?;
        file.sync_all()
    })();
    result.map_err(|error| {
        let category = if error.kind() == std::io::ErrorKind::AlreadyExists {
            DiagnosticCategory::AlreadyExists
        } else {
            DiagnosticCategory::Backend
        };
        Diagnostic::new(
            DiagnosticContext::Recovery,
            category,
            "export target could not be written",
        )
    })
}

fn recovery_error(error: skriuw_storage::StorageError) -> Diagnostic {
    error.diagnostic(DiagnosticContext::Recovery)
}

fn image_store_error(_error: skriuw_images::ImageStoreError) -> Diagnostic {
    Diagnostic::new(
        DiagnosticContext::Recovery,
        DiagnosticCategory::Backend,
        "workspace image data could not be accessed",
    )
}

fn internal(message: &str) -> Diagnostic {
    Diagnostic::new(
        DiagnosticContext::Recovery,
        DiagnosticCategory::Internal,
        message,
    )
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        sync::{Arc, atomic::Ordering},
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    use serde_json::json;
    use skriuw_domain::{
        AiCompletionParameters, AiCompletionRequest, AiRunFilter, AiRunRecorder, AiRunStatus,
        AiRunSummary, AiRunTokens, AiTokenSource, NodePlacement, WorkspaceArchive, WorkspaceImage,
        WorkspaceOperation, WorkspaceOperationEnvelope,
    };
    use skriuw_images::ImageStore;
    use skriuw_lifecycle::DatabaseSwapStage;
    use skriuw_sqlite::SqliteWorkspace;
    use skriuw_storage::{
        DiagnosticCategory, WorkspaceMaintenance, WorkspaceSeal, WorkspaceStorage,
        WorkspaceSyncQueue,
    };
    use tempfile::{TempDir, tempdir};

    use super::MaintenanceCoordinator;

    fn test_now() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0)
    }

    fn create_note(id: &str) -> WorkspaceOperationEnvelope {
        WorkspaceOperationEnvelope::v1(WorkspaceOperation::CreateNote {
            id: id.into(),
            title: id.into(),
            placement: NodePlacement::last(None),
            document_json: json!({"type": "doc", "content": []}),
            markdown: format!("# {id}"),
            at: test_now(),
        })
    }

    fn create_note_at(id: &str, at: i64) -> WorkspaceOperationEnvelope {
        WorkspaceOperationEnvelope::v1(WorkspaceOperation::CreateNote {
            id: id.into(),
            title: id.into(),
            placement: NodePlacement::last(None),
            document_json: json!({"type": "doc", "content": []}),
            markdown: format!("# {id}"),
            at,
        })
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nimage";

    struct Fixture {
        directory: TempDir,
        coordinator: MaintenanceCoordinator,
    }

    impl Fixture {
        fn database_path(&self) -> std::path::PathBuf {
            self.directory.path().join("workspace.db")
        }

        fn note_ids(&self) -> Vec<String> {
            let snapshot = self
                .coordinator
                .runtime()
                .expect("runtime")
                .bootstrap()
                .expect("submit bootstrap")
                .wait()
                .expect("bootstrap");
            snapshot.nodes.into_iter().map(|node| node.id).collect()
        }

        fn apply(&self, envelope: WorkspaceOperationEnvelope) {
            self.coordinator
                .runtime()
                .expect("runtime")
                .apply_operations(vec![envelope])
                .expect("submit operation")
                .wait()
                .expect("apply operation");
        }

        fn attach_image(&self, note_id: &str) -> WorkspaceImage {
            let stored = ImageStore::open(self.directory.path().join("blobs"))
                .expect("open image store")
                .put(PNG)
                .expect("store image");
            let image = WorkspaceImage {
                id: "image-1".into(),
                note_id: note_id.into(),
                content_hash: stored.content_hash,
                mime_type: stored.mime_type.into(),
                byte_size: stored.byte_size as i64,
                width: None,
                height: None,
                created_at: test_now(),
            };
            self.apply(WorkspaceOperationEnvelope::v1(
                WorkspaceOperation::AttachImage {
                    image: image.clone(),
                },
            ));
            image
        }

        fn assert_no_leaked_paths(&self, message: &str) {
            let root = self.directory.path().to_str().expect("directory path");
            assert!(
                !message.contains(root),
                "diagnostic leaked a filesystem path: {message}"
            );
        }
    }

    fn fixture() -> Fixture {
        let directory = tempdir().expect("temporary directory");
        let database_path = directory.path().join("workspace.db");
        {
            let storage = SqliteWorkspace::open(&database_path).expect("open seed database");
            storage
                .apply_operations(&[create_note("original-note")])
                .expect("seed database");
        }
        let coordinator = MaintenanceCoordinator::start(
            database_path,
            directory.path().join("history"),
            test_now,
            Arc::new(|_| {}),
        )
        .expect("start coordinator");
        Fixture {
            directory,
            coordinator,
        }
    }

    fn foreign_archive(directory: &TempDir, note_id: &str) -> std::path::PathBuf {
        let source_path = directory.path().join("foreign.db");
        let archive_path = directory.path().join("foreign-archive.json");
        let storage = SqliteWorkspace::open(&source_path).expect("open foreign database");
        storage
            .apply_operations(&[create_note(note_id)])
            .expect("seed foreign database");
        let archive = storage.export_archive(test_now()).expect("export archive");
        fs::write(
            &archive_path,
            serde_json::to_vec_pretty(&archive).expect("serialize archive"),
        )
        .expect("write archive");
        archive_path
    }

    #[test]
    fn shutdown_drains_an_accepted_active_note_operation() {
        let fixture = fixture();
        fixture.apply(create_note("second-note"));
        let completion = fixture
            .coordinator
            .runtime()
            .expect("runtime")
            .apply_operations(vec![WorkspaceOperationEnvelope::v1(
                WorkspaceOperation::SetActiveNote {
                    note_id: Some("second-note".into()),
                },
            )])
            .expect("submit active note");

        fixture.coordinator.shutdown();

        completion.wait().expect("accepted operation completes");
        let snapshot = SqliteWorkspace::open(fixture.database_path())
            .expect("reopen database")
            .bootstrap()
            .expect("bootstrap persisted state");
        assert_eq!(snapshot.active_note_id.as_deref(), Some("second-note"));
    }

    #[test]
    fn exports_archive_to_new_target_and_rejects_existing_target() {
        let fixture = fixture();
        let target = fixture.directory.path().join("export.json");

        let report = fixture
            .coordinator
            .export_archive(&target)
            .expect("export archive");
        assert_eq!(report.nodes, 1);
        assert_eq!(report.documents, 1);
        let archive = serde_json::from_slice::<WorkspaceArchive>(
            &fs::read(&target).expect("read exported archive"),
        )
        .expect("parse exported archive");
        archive.validate().expect("valid exported archive");
        assert_eq!(archive.nodes[0].id, "original-note");

        let error = fixture
            .coordinator
            .export_archive(&target)
            .expect_err("existing target must be rejected");
        assert_eq!(error.category, DiagnosticCategory::AlreadyExists);
        fixture.assert_no_leaked_paths(&error.to_string());
    }

    #[test]
    fn archive_round_trips_image_metadata_and_blob_data() {
        let source = fixture();
        let image = source.attach_image("original-note");
        source.apply(WorkspaceOperationEnvelope::v1(
            WorkspaceOperation::SetNoteCover {
                note_id: "original-note".into(),
                image_id: Some(image.id.clone()),
                at: test_now(),
            },
        ));
        let archive_path = source.directory.path().join("export.json");
        source
            .coordinator
            .export_archive(&archive_path)
            .expect("export archive");
        let desktop = serde_json::from_slice::<super::archive::DesktopArchive>(
            &fs::read(&archive_path).expect("read archive"),
        )
        .expect("parse desktop archive");
        assert_eq!(desktop.images, std::slice::from_ref(&image));
        assert_eq!(desktop.image_blobs.len(), 1);

        let destination = fixture();
        destination
            .coordinator
            .import_archive(&archive_path)
            .expect("import archive");
        let snapshot = destination
            .coordinator
            .runtime()
            .expect("runtime")
            .bootstrap()
            .expect("bootstrap")
            .wait()
            .expect("snapshot");
        assert_eq!(snapshot.images, std::slice::from_ref(&image));
        assert_eq!(
            snapshot.nodes[0].cover_image_id.as_deref(),
            Some(image.id.as_str())
        );
        assert_eq!(
            ImageStore::open(destination.directory.path().join("blobs"))
                .expect("open destination image store")
                .read(&image.content_hash, &image.mime_type)
                .expect("restored image"),
            PNG
        );
    }

    #[test]
    fn rejects_malformed_archive_without_mutation_or_safety_backup() {
        let fixture = fixture();
        let malformed = fixture.directory.path().join("malformed.json");
        fs::write(&malformed, b"not json").expect("write malformed archive");

        let error = fixture
            .coordinator
            .import_archive(&malformed)
            .expect_err("malformed archive must be rejected");

        assert_eq!(error.category, DiagnosticCategory::InvalidInput);
        fixture.assert_no_leaked_paths(&error.to_string());
        assert_eq!(fixture.note_ids(), ["original-note"]);
        let leaked_backups = fs::read_dir(fixture.directory.path())
            .expect("read directory")
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .contains(super::SAFETY_BACKUP_PREFIX)
            })
            .count();
        assert_eq!(leaked_backups, 0);
    }

    #[test]
    fn rejects_invalid_archive_version_without_mutation() {
        let fixture = fixture();
        let archive_path = foreign_archive(&fixture.directory, "imported-note");
        let mut raw: serde_json::Value =
            serde_json::from_slice(&fs::read(&archive_path).expect("read archive"))
                .expect("parse archive");
        raw["archiveVersion"] = json!(99);
        fs::write(&archive_path, serde_json::to_vec(&raw).expect("serialize")).expect("rewrite");

        let error = fixture
            .coordinator
            .import_archive(&archive_path)
            .expect_err("invalid archive must be rejected");

        assert_eq!(error.category, DiagnosticCategory::InvalidInput);
        assert_eq!(fixture.note_ids(), ["original-note"]);
    }

    #[test]
    fn imports_archive_with_safety_backup_before_mutation() {
        let fixture = fixture();
        let archive_path = foreign_archive(&fixture.directory, "imported-note");

        let report = fixture
            .coordinator
            .import_archive(&archive_path)
            .expect("import archive");

        assert_eq!(report.nodes, 1);
        assert_eq!(report.documents, 1);
        assert_eq!(report.snapshot.nodes[0].id, "imported-note");
        let safety_backup = fixture
            .database_path()
            .with_file_name(&report.safety_backup_file_name);
        let preserved =
            SqliteWorkspace::verify_database_file(&safety_backup).expect("verify safety backup");
        assert_eq!(preserved.nodes[0].id, "original-note");
        assert_eq!(fixture.note_ids(), ["imported-note"]);
        fixture.apply(create_note("post-import-note"));
        assert_eq!(fixture.note_ids().len(), 2);
    }

    #[test]
    fn cancelled_import_keeps_workspace_untouched_and_removes_safety_backup() {
        let fixture = fixture();
        let archive_path = foreign_archive(&fixture.directory, "imported-note");

        let error = fixture
            .coordinator
            .import_archive_gated(&archive_path, |coordinator| {
                coordinator.cancel.store(true, Ordering::Relaxed);
            })
            .expect_err("cancelled import must fail");

        assert_eq!(error.category, DiagnosticCategory::Unavailable);
        assert_eq!(fixture.note_ids(), ["original-note"]);
        let leaked_backups = fs::read_dir(fixture.directory.path())
            .expect("read directory")
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .contains(super::SAFETY_BACKUP_PREFIX)
            })
            .count();
        assert_eq!(leaked_backups, 0);
        fixture.apply(create_note("post-cancel-note"));
        assert_eq!(fixture.note_ids().len(), 2);
    }

    #[test]
    fn rotates_backups_with_cadence_and_lists_recovery_inventory() {
        let fixture = fixture();

        let first = fixture
            .coordinator
            .rotate_backups(false)
            .expect("first rotation");
        assert_eq!(first.status, "created");
        let second = fixture
            .coordinator
            .rotate_backups(false)
            .expect("second rotation");
        assert_eq!(second.status, "skipped");
        assert!(second.next_due_at.is_some());
        let forced = fixture
            .coordinator
            .rotate_backups(true)
            .expect("forced rotation");
        assert_eq!(forced.status, "created");

        let inventory = fixture
            .coordinator
            .recovery_inventory()
            .expect("recovery inventory");
        let manifest = inventory.manifest.expect("manifest");
        assert_eq!(manifest.artifacts.len(), 2);
        assert!(manifest.artifacts.iter().all(|artifact| artifact.verified));
        assert!(inventory.rollbacks.is_empty());
    }

    #[test]
    fn restore_replaces_live_database_and_bootstraps_after_swap() {
        let fixture = fixture();
        let created = fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup");
        let artifact = created.artifact_file_name.expect("artifact file name");
        fixture.apply(create_note("post-backup-note"));
        assert_eq!(fixture.note_ids().len(), 2);

        let report = fixture
            .coordinator
            .restore_backup(&artifact)
            .expect("restore backup");

        assert_eq!(report.status, "replaced");
        assert_eq!(report.snapshot.nodes.len(), 1);
        assert_eq!(report.snapshot.nodes[0].id, "original-note");
        let rollback_file_name = report.rollback_file_name.expect("rollback file name");
        let rollback = fixture.database_path().with_file_name(&rollback_file_name);
        let preserved =
            SqliteWorkspace::verify_database_file(&rollback).expect("verify rollback artifact");
        assert_eq!(preserved.nodes.len(), 2);
        let inventory = fixture
            .coordinator
            .recovery_inventory()
            .expect("recovery inventory");
        assert_eq!(inventory.rollbacks.len(), 1);
        assert_eq!(inventory.rollbacks[0].file_name, rollback_file_name);
        assert_eq!(fixture.note_ids(), ["original-note"]);
        fixture.apply(create_note("post-swap-note"));
        assert_eq!(fixture.note_ids().len(), 2);
    }

    #[test]
    fn restore_after_ai_history_use_succeeds_once_quiesced() {
        let fixture = fixture();
        let created = fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup");
        let artifact = created.artifact_file_name.expect("artifact file name");
        fixture.apply(create_note("post-backup-note"));
        let recorder =
            crate::ai_history::AiHistoryRecorder::new(&fixture.database_path(), test_now);
        recorder
            .view(&AiRunFilter::default(), 0, None)
            .expect("view");
        let wal = fixture.database_path().with_file_name("workspace.db-wal");
        assert!(wal.exists(), "the recorder holds a live connection");

        let unquiesced = fixture
            .coordinator
            .restore_backup(&artifact)
            .expect("restore with the recorder open");
        assert_eq!(unquiesced.status, "rolledBack");
        let failure = unquiesced.failure.expect("failure diagnostic");
        assert!(failure.contains("database replacement failed"), "{failure}");
        fixture.assert_no_leaked_paths(&failure);
        assert_eq!(fixture.note_ids().len(), 2);

        let record_run = |run_id: &str| {
            recorder.record(
                AiRunSummary {
                    run_id: run_id.into(),
                    started_at_ms: test_now(),
                    origin: "playground".into(),
                    provider_id: "fake".into(),
                    model_id: "fake".into(),
                    status: AiRunStatus::Done,
                    duration_ms: 1,
                    tokens: AiRunTokens {
                        input_tokens: 1,
                        output_tokens: 1,
                        source: AiTokenSource::Estimated,
                    },
                    cost_micros: None,
                },
                &AiCompletionRequest {
                    request_id: run_id.into(),
                    provider_id: "fake".into(),
                    model_id: "fake".into(),
                    system_prompt: String::new(),
                    user_prompt: String::new(),
                    prior_messages: Vec::new(),
                    parameters: AiCompletionParameters::default(),
                },
            );
        };
        let quiescence = recorder.quiesce();
        record_run("mid-restore-run");
        let report = fixture
            .coordinator
            .restore_backup(&artifact)
            .expect("restore");
        drop(quiescence);

        assert_eq!(report.status, "replaced", "{:?}", report.failure);
        assert_eq!(fixture.note_ids(), ["original-note"]);
        record_run("post-restore-run");
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while recorder
            .view(&AiRunFilter::default(), 0, None)
            .expect("view after restore")
            .runs
            .len()
            != 2
        {
            assert!(
                std::time::Instant::now() < deadline,
                "the recorder never wrote both runs to the restored database"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn backup_restore_recovers_image_blobs() {
        let fixture = fixture();
        let image = fixture.attach_image("original-note");
        let backup = fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup");
        let artifact = backup.artifact_file_name.expect("backup artifact");
        assert!(
            super::backup::backup_blob_directory(
                &fixture.directory.path().join("recovery"),
                &artifact
            )
            .is_dir()
        );
        let image_store =
            ImageStore::open(fixture.directory.path().join("blobs")).expect("open image store");
        image_store
            .delete(&image.content_hash, &image.mime_type)
            .expect("remove live image");

        fixture
            .coordinator
            .restore_backup(&artifact)
            .expect("restore backup");
        assert_eq!(
            ImageStore::open(fixture.directory.path().join("blobs"))
                .expect("reopen image store")
                .read(&image.content_hash, &image.mime_type)
                .expect("restored image"),
            PNG
        );
    }

    #[test]
    fn failed_swap_rolls_back_and_reopens_original() {
        let fixture = fixture();
        let created = fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup");
        let artifact = created.artifact_file_name.expect("artifact file name");

        let report = fixture
            .coordinator
            .restore_backup_gated(&artifact, |stage| {
                if stage == DatabaseSwapStage::VerifyReplacement {
                    Err("injected replacement verification failure".into())
                } else {
                    Ok(())
                }
            })
            .expect("rolled-back restore still reopens");

        assert_eq!(report.status, "rolledBack");
        assert_eq!(report.snapshot.nodes[0].id, "original-note");
        let failure = report.failure.expect("failure diagnostic");
        fixture.assert_no_leaked_paths(&failure);
        let leftovers = fs::read_dir(fixture.directory.path())
            .expect("read directory")
            .flatten()
            .filter(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                name.contains(super::CANDIDATE_PREFIX) || name.contains(super::ROLLBACK_PREFIX)
            })
            .count();
        assert_eq!(leftovers, 0);
        assert_eq!(fixture.note_ids(), ["original-note"]);
        fixture.apply(create_note("post-rollback-note"));
        assert_eq!(fixture.note_ids().len(), 2);
    }

    #[test]
    fn cancelled_swap_reopens_original_workspace() {
        let fixture = fixture();
        let created = fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup");
        let artifact = created.artifact_file_name.expect("artifact file name");
        let cancel = std::sync::Arc::clone(&fixture.coordinator.cancel);

        let report = fixture
            .coordinator
            .restore_backup_gated(&artifact, move |stage| {
                if stage == DatabaseSwapStage::VerifyOriginal {
                    cancel.store(true, Ordering::Relaxed);
                }
                Ok(())
            })
            .expect("cancelled restore still reopens");

        assert_eq!(report.status, "rolledBack");
        let failure = report.failure.expect("failure diagnostic");
        fixture.assert_no_leaked_paths(&failure);
        assert_eq!(fixture.note_ids(), ["original-note"]);
    }

    #[test]
    fn restore_rejects_artifacts_outside_the_manifest() {
        let fixture = fixture();

        let missing_manifest = fixture
            .coordinator
            .restore_backup("skriuw-backup-1.sqlite")
            .expect_err("restore without manifest must fail");
        assert_eq!(missing_manifest.category, DiagnosticCategory::NotFound);

        fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup");
        let unknown = fixture
            .coordinator
            .restore_backup("../workspace.db")
            .expect_err("unlisted artifact must be rejected");
        assert_eq!(unknown.category, DiagnosticCategory::InvalidInput);
        fixture.assert_no_leaked_paths(&unknown.to_string());
        assert_eq!(fixture.note_ids(), ["original-note"]);
    }

    #[test]
    fn relocate_copies_workspace_sidecars_and_records_new_location() {
        let fixture = fixture();
        let seal = WorkspaceSeal {
            workspace_id: "workspace-1".into(),
            key_id: "0f1e2d3c4b5a6978".into(),
            scheme: "argon2id-xchacha20poly1305-v2".into(),
            key_material: vec![7; 32].into(),
            enabled_at: 1,
            sealed_checkpoint_at: None,
            encrypted_from_server_sequence: 0,
        };
        SqliteWorkspace::open(fixture.database_path())
            .expect("open workspace")
            .set_workspace_seal(&seal)
            .expect("store seal");
        fs::create_dir_all(fixture.directory.path().join("blobs")).expect("create blobs");
        fs::write(fixture.directory.path().join("blobs/blob.png"), b"blob").expect("write blob");
        fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup");
        let target = fixture.directory.path().join("moved");
        let recorded = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = Arc::clone(&recorded);

        let report = fixture
            .coordinator
            .relocate_to(&target, move || {
                flag.store(true, Ordering::Relaxed);
                Ok(())
            })
            .expect("relocate workspace");

        assert!(recorded.load(Ordering::Relaxed));
        assert!(report.copied_files >= 3);
        let moved = SqliteWorkspace::verify_database_file(target.join("workspace.db"))
            .expect("verify moved database");
        assert_eq!(moved.nodes[0].id, "original-note");
        assert_eq!(
            fs::read(target.join("blobs/blob.png")).expect("read blob copy"),
            b"blob"
        );
        assert!(target.join("recovery").is_dir());
        assert!(fixture.database_path().exists(), "original must be kept");
        assert_eq!(
            SqliteWorkspace::open(target.join("workspace.db"))
                .expect("open moved workspace")
                .workspace_seal()
                .expect("read moved seal"),
            Some(seal),
            "a move keeps this device's encryption key"
        );
    }

    #[test]
    fn relocate_rejects_current_location_and_occupied_targets() {
        let fixture = fixture();

        let same = fixture
            .coordinator
            .relocate_to(fixture.directory.path(), || Ok(()))
            .expect_err("current location must be rejected");
        assert_eq!(same.category, DiagnosticCategory::InvalidInput);
        fixture.assert_no_leaked_paths(&same.to_string());

        let occupied = fixture.directory.path().join("occupied");
        fs::create_dir_all(&occupied).expect("create occupied");
        fs::write(occupied.join("workspace.db"), b"existing").expect("write existing");
        let error = fixture
            .coordinator
            .relocate_to(&occupied, || Ok(()))
            .expect_err("occupied target must be rejected");
        assert_eq!(error.category, DiagnosticCategory::AlreadyExists);
        fixture.assert_no_leaked_paths(&error.to_string());

        assert_eq!(fixture.note_ids(), ["original-note"]);
    }

    #[test]
    fn failed_relocation_finalize_reopens_original_workspace() {
        let fixture = fixture();
        let target = fixture.directory.path().join("moved");

        let error = fixture
            .coordinator
            .relocate_to(&target, || Err("pointer write failed".into()))
            .expect_err("finalize failure must fail relocation");

        assert_eq!(error.category, DiagnosticCategory::Backend);
        fixture.assert_no_leaked_paths(&error.to_string());
        assert_eq!(fixture.note_ids(), ["original-note"]);
        fixture.apply(create_note("post-relocate-note"));
        assert_eq!(fixture.note_ids().len(), 2);
    }

    #[test]
    fn concurrent_maintenance_operations_are_rejected() {
        let fixture = fixture();
        let guard = fixture.coordinator.begin("test").expect("begin operation");
        assert_eq!(fixture.coordinator.status(), Some("test"));

        let error = fixture
            .coordinator
            .rotate_backups(true)
            .expect_err("overlapping maintenance must be rejected");
        assert_eq!(error.category, DiagnosticCategory::Conflict);

        drop(guard);
        assert_eq!(fixture.coordinator.status(), None);
        assert!(!fixture.coordinator.cancel_active_operation());
        fixture
            .coordinator
            .rotate_backups(true)
            .expect("rotation after release");
    }

    fn shared_fixture() -> (TempDir, std::sync::Arc<MaintenanceCoordinator>) {
        let fixture = fixture();
        let Fixture {
            directory,
            coordinator,
        } = fixture;
        (directory, std::sync::Arc::new(coordinator))
    }

    fn wait_for_artifacts(coordinator: &MaintenanceCoordinator, expected: usize) -> Vec<String> {
        for _ in 0..200 {
            let inventory = coordinator.recovery_inventory().expect("inventory");
            let artifacts: Vec<String> = inventory
                .manifest
                .map(|manifest| {
                    manifest
                        .artifacts
                        .into_iter()
                        .map(|artifact| artifact.filename)
                        .collect()
                })
                .unwrap_or_default();
            if artifacts.len() >= expected {
                return artifacts;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("rotation never produced {expected} artifact(s)");
    }

    #[test]
    fn scheduled_rotation_backs_up_once_and_shuts_down_promptly() {
        let (_directory, coordinator) = shared_fixture();
        let scheduler = super::spawn_backup_rotation(
            std::sync::Arc::clone(&coordinator),
            Duration::ZERO,
            Duration::from_millis(10),
        )
        .expect("spawn rotation");

        let artifacts = wait_for_artifacts(&coordinator, 1);
        assert_eq!(artifacts.len(), 1);
        std::thread::sleep(Duration::from_millis(150));
        assert_eq!(wait_for_artifacts(&coordinator, 1).len(), 1);

        let started = std::time::Instant::now();
        scheduler.shutdown();
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "shutdown must interrupt the six-hour wait"
        );
        assert_eq!(coordinator.status(), None);
    }

    #[test]
    fn scheduled_rotation_retries_after_conflicting_maintenance() {
        let (_directory, coordinator) = shared_fixture();
        let guard = coordinator.begin("test").expect("begin operation");

        let scheduler = super::spawn_backup_rotation(
            std::sync::Arc::clone(&coordinator),
            Duration::ZERO,
            Duration::from_millis(10),
        )
        .expect("spawn rotation");
        std::thread::sleep(Duration::from_millis(100));
        assert!(
            coordinator
                .recovery_inventory()
                .expect("inventory")
                .manifest
                .is_none(),
            "rotation must not run while another operation holds the guard"
        );

        drop(guard);
        assert_eq!(wait_for_artifacts(&coordinator, 1).len(), 1);
        scheduler.shutdown();
    }

    #[test]
    fn scheduled_rotation_waits_for_its_start_delay() {
        let (_directory, coordinator) = shared_fixture();
        let scheduler = super::spawn_backup_rotation(
            std::sync::Arc::clone(&coordinator),
            Duration::from_millis(300),
            Duration::from_millis(10),
        )
        .expect("spawn rotation");
        std::thread::sleep(Duration::from_millis(100));
        assert!(
            coordinator
                .recovery_inventory()
                .expect("inventory")
                .manifest
                .is_none(),
            "rotation must not run before its start delay"
        );
        assert_eq!(wait_for_artifacts(&coordinator, 1).len(), 1);
        scheduler.shutdown();
    }

    #[test]
    fn shutdown_interrupts_the_rotation_start_delay() {
        let (_directory, coordinator) = shared_fixture();
        let scheduler = super::spawn_backup_rotation(
            std::sync::Arc::clone(&coordinator),
            Duration::from_secs(3_600),
            Duration::from_millis(10),
        )
        .expect("spawn rotation");
        let started = std::time::Instant::now();
        scheduler.shutdown();
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(
            coordinator
                .recovery_inventory()
                .expect("inventory")
                .manifest
                .is_none()
        );
    }

    #[test]
    fn history_idle_delay_sleeps_until_the_next_claim_within_bounds() {
        assert_eq!(
            super::history::history_idle_delay(None, 0),
            super::history::HISTORY_DRAIN_MAX_IDLE_DELAY
        );
        assert_eq!(
            super::history::history_idle_delay(Some(10), 20),
            super::history::HISTORY_DRAIN_MIN_IDLE_DELAY
        );
        assert_eq!(
            super::history::history_idle_delay(Some(1_010), 1_000),
            super::history::HISTORY_DRAIN_MIN_IDLE_DELAY
        );
        assert_eq!(
            super::history::history_idle_delay(Some(5_000), 1_000),
            Duration::from_secs(4)
        );
        assert_eq!(
            super::history::history_idle_delay(Some(i64::MAX), 0),
            super::history::HISTORY_DRAIN_MAX_IDLE_DELAY
        );
    }

    #[test]
    fn history_wake_ends_an_idle_drain_sleep() {
        let directory = tempdir().expect("temporary directory");
        let database_path = directory.path().join("workspace.db");
        SqliteWorkspace::open(&database_path)
            .expect("open database")
            .apply_operations(&[create_note_at("note-1", 1)])
            .expect("seed note");
        let (published, received) = std::sync::mpsc::channel();
        let wake = Arc::new(super::HistoryWake::default());
        let drain = super::spawn_scheduled_history_drain(
            &database_path,
            super::open_history_materializer(&directory.path().join("history"))
                .expect("open history"),
            test_now,
            Arc::new(move |header| {
                let _ = published.send(header);
            }),
            Arc::new(|| {}),
            Duration::ZERO,
            Arc::clone(&wake),
        )
        .expect("spawn drain");
        received
            .recv_timeout(Duration::from_secs(2))
            .expect("first revision");
        std::thread::sleep(Duration::from_millis(100));

        SqliteWorkspace::open(&database_path)
            .expect("open database")
            .apply_operations(&[create_note_at("note-2", 1)])
            .expect("second note");
        wake.notify();
        let header = received
            .recv_timeout(Duration::from_secs(2))
            .expect("woken drain materializes the second revision");
        assert_eq!(header.note_id, "note-2");

        let started = std::time::Instant::now();
        drain.shutdown();
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn shutdown_interrupts_the_history_drain_start_delay() {
        let directory = tempdir().expect("temporary directory");
        let drain = super::spawn_scheduled_history_drain(
            &directory.path().join("workspace.db"),
            super::open_history_materializer(&directory.path().join("history"))
                .expect("open history"),
            test_now,
            Arc::new(|_| {}),
            Arc::new(|| {}),
            Duration::from_secs(3_600),
            Arc::new(super::HistoryWake::default()),
        )
        .expect("spawn drain");
        let started = std::time::Instant::now();
        drain.shutdown();
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn backup_images_share_the_live_blob_file() {
        use std::os::unix::fs::MetadataExt;

        let fixture = fixture();
        let image = fixture.attach_image("original-note");
        let artifact = fixture
            .coordinator
            .rotate_backups(true)
            .expect("create backup")
            .artifact_file_name
            .expect("backup artifact");
        let live = ImageStore::open(fixture.directory.path().join("blobs"))
            .expect("live store")
            .blob_path(&image.content_hash, &image.mime_type)
            .expect("live path");
        let backup = ImageStore::open(super::backup::backup_blob_directory(
            &fixture.directory.path().join("recovery"),
            &artifact,
        ))
        .expect("backup store")
        .blob_path(&image.content_hash, &image.mime_type)
        .expect("backup path");
        assert_eq!(
            fs::metadata(&live).expect("live blob").ino(),
            fs::metadata(&backup).expect("backup blob").ino()
        );
    }

    #[test]
    fn backup_rejects_a_live_blob_that_does_not_match_its_metadata() {
        let fixture = fixture();
        let image = fixture.attach_image("original-note");
        let live = ImageStore::open(fixture.directory.path().join("blobs"))
            .expect("live store")
            .blob_path(&image.content_hash, &image.mime_type)
            .expect("live path");
        fs::remove_file(&live).expect("remove live blob");
        fs::write(&live, b"short").expect("write mismatched blob");

        let error = fixture
            .coordinator
            .rotate_backups(true)
            .expect_err("mismatched blob must fail the backup");
        assert_eq!(error.category, DiagnosticCategory::InvalidInput);
    }

    #[test]
    fn backup_rejects_a_live_blob_whose_bytes_changed_at_the_same_size() {
        let fixture = fixture();
        let image = fixture.attach_image("original-note");
        let live = ImageStore::open(fixture.directory.path().join("blobs"))
            .expect("live store")
            .blob_path(&image.content_hash, &image.mime_type)
            .expect("live path");
        let mut bytes = fs::read(&live).expect("read live blob");
        let last = bytes.len() - 1;
        bytes[last] ^= 0xff;
        fs::remove_file(&live).expect("remove live blob");
        fs::write(&live, &bytes).expect("write corrupted blob");

        let error = fixture
            .coordinator
            .rotate_backups(true)
            .expect_err("corrupted blob must fail the backup");
        assert_eq!(error.category, DiagnosticCategory::InvalidInput);
    }

    #[test]
    fn rotation_delay_clamps_between_retry_and_cadence() {
        let cadence = Duration::from_secs(60);
        let retry = Duration::from_secs(5);
        assert_eq!(
            super::backup::rotation_delay(Some(1_000), 0, cadence, retry),
            Duration::from_secs(1)
        );
        assert_eq!(
            super::backup::rotation_delay(Some(i64::MAX), 0, cadence, retry),
            cadence
        );
        assert_eq!(
            super::backup::rotation_delay(Some(100), 200, cadence, retry),
            retry
        );
        assert_eq!(
            super::backup::rotation_delay(None, 0, cadence, retry),
            cadence
        );
    }
}
