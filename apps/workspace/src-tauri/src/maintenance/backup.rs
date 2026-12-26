//! Scheduled backups and the image blobs kept beside them.

use super::{BackupRotationReport, MaintenanceCoordinator, image_store_error, recovery_error};
use skriuw_domain::WorkspaceImage;
use skriuw_images::ImageStore;
use skriuw_sqlite::{BackupRetentionPolicy, BackupRotationOutcome, SqliteWorkspace};
use skriuw_storage::{Diagnostic, DiagnosticCategory, DiagnosticContext};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;
use std::{fs, thread};

pub struct BackupRotationHandle {
    stop: Arc<(Mutex<bool>, Condvar)>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl BackupRotationHandle {
    pub fn shutdown(&self) {
        let (stopped, wake) = &*self.stop;
        if let Ok(mut flag) = stopped.lock() {
            *flag = true;
        }
        wake.notify_all();
        if let Ok(mut guard) = self.worker.lock()
            && let Some(handle) = guard.take()
        {
            let _ = handle.join();
        }
    }
}

/// Runs scheduled backup rotation on its own thread. The first pass waits
/// `start_delay` so a full backup never competes with startup; cadence is
/// still enforced by the rotation itself, so a due backup only moves later.
pub fn spawn_backup_rotation(
    coordinator: Arc<MaintenanceCoordinator>,
    start_delay: Duration,
    retry_delay: Duration,
) -> Result<BackupRotationHandle, String> {
    let stop = Arc::new((Mutex::new(false), Condvar::new()));
    let stop_signal = Arc::clone(&stop);
    let handle = thread::Builder::new()
        .name("skriuw-backup-rotation".into())
        .spawn(move || {
            let cadence = Duration::from_millis(BackupRetentionPolicy::default().cadence_ms as u64);
            let wait = |delay: Duration| {
                let (stopped, wake) = &*stop_signal;
                let Ok(flag) = stopped.lock() else {
                    return false;
                };
                let Ok((flag, _)) = wake.wait_timeout_while(flag, delay, |value| !*value) else {
                    return false;
                };
                !*flag
            };
            if !wait(start_delay) {
                return;
            }
            loop {
                let now = (coordinator.now_millis)();
                let delay = match coordinator.rotate_backups(false) {
                    Ok(report) => rotation_delay(report.next_due_at, now, cadence, retry_delay),
                    Err(_) => retry_delay,
                };
                if !wait(delay) {
                    break;
                }
            }
        })
        .map_err(|error| error.to_string())?;
    Ok(BackupRotationHandle {
        stop,
        worker: Mutex::new(Some(handle)),
    })
}

pub(super) fn rotation_delay(
    next_due_at: Option<i64>,
    now: i64,
    cadence: Duration,
    retry_delay: Duration,
) -> Duration {
    match next_due_at {
        Some(due) if due > now => Duration::from_millis((due - now) as u64).min(cadence),
        Some(_) => retry_delay,
        None => cadence,
    }
}

impl MaintenanceCoordinator {
    pub fn rotate_backups(&self, force: bool) -> Result<BackupRotationReport, Diagnostic> {
        let _operation = self.begin("backup")?;
        let mut policy = BackupRetentionPolicy::default();
        if force {
            policy.cadence_ms = 1;
        }
        let storage = SqliteWorkspace::open(&self.database_path)
            .map_err(|error| error.diagnostic(DiagnosticContext::Backup))?;
        let outcome = storage
            .create_scheduled_backup(&self.recovery_directory, (self.now_millis)(), policy)
            .map_err(|error| error.diagnostic(DiagnosticContext::Backup))?;
        Ok(match outcome {
            BackupRotationOutcome::Skipped { next_due_at } => BackupRotationReport {
                status: "skipped",
                artifact_file_name: None,
                pruned: 0,
                next_due_at: Some(next_due_at),
            },
            BackupRotationOutcome::Created {
                artifact, pruned, ..
            } => {
                self.copy_backup_images(&artifact.filename)?;
                for filename in &pruned {
                    let _ = fs::remove_dir_all(backup_blob_directory(
                        &self.recovery_directory,
                        filename,
                    ));
                }
                BackupRotationReport {
                    status: "created",
                    artifact_file_name: Some(artifact.filename),
                    pruned: pruned.len(),
                    next_due_at: None,
                }
            }
        })
    }

    /// The artifact was verified twice by `create_scheduled_backup`, so only
    /// its image rows are read here. Restore re-verifies the artifact and
    /// re-hashes every blob it copies back.
    pub(super) fn copy_backup_images(&self, artifact_file_name: &str) -> Result<(), Diagnostic> {
        let backup_database = self.recovery_directory.join(artifact_file_name);
        let images =
            SqliteWorkspace::read_database_images(&backup_database).map_err(recovery_error)?;
        let target = backup_blob_directory(&self.recovery_directory, artifact_file_name);
        if fs::symlink_metadata(&target).is_ok() {
            return Err(Diagnostic::new(
                DiagnosticContext::Backup,
                DiagnosticCategory::AlreadyExists,
                "backup image data already exists",
            ));
        }
        let temporary = target.with_file_name(format!(
            ".{}.partial",
            target
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("backup-images")
        ));
        let result = (|| {
            let source = ImageStore::open(self.blob_directory()).map_err(image_store_error)?;
            let destination = ImageStore::open(&temporary).map_err(image_store_error)?;
            let mut copied = BTreeSet::new();
            for image in images {
                let key = (image.content_hash.clone(), image.mime_type.clone());
                if !copied.insert(key) {
                    continue;
                }
                if !link_backup_image(&source, &destination, &image)? {
                    copy_backup_image(&source, &destination, &image)?;
                }
            }
            fs::rename(&temporary, &target).map_err(|_| {
                Diagnostic::new(
                    DiagnosticContext::Backup,
                    DiagnosticCategory::Backend,
                    "backup image data could not be published",
                )
            })
        })();
        if result.is_err() {
            let _ = fs::remove_dir_all(&temporary);
        }
        result
    }
}

/// Blobs are content-addressed and never rewritten in place, so a hard link
/// shares one immutable file between the live store and a backup. Returns
/// `false` when linking is unavailable, for example across devices.
fn link_backup_image(
    source: &ImageStore,
    destination: &ImageStore,
    image: &WorkspaceImage,
) -> Result<bool, Diagnostic> {
    let from = source
        .blob_path(&image.content_hash, &image.mime_type)
        .map_err(image_store_error)?;
    let to = destination
        .blob_path(&image.content_hash, &image.mime_type)
        .map_err(image_store_error)?;
    let metadata = fs::symlink_metadata(&from).map_err(|_| {
        Diagnostic::new(
            DiagnosticContext::Backup,
            DiagnosticCategory::NotFound,
            "workspace image blob is missing",
        )
    })?;
    if !metadata.file_type().is_file() || metadata.len() as i64 != image.byte_size {
        return Err(blob_metadata_mismatch());
    }
    source
        .verify(&image.content_hash, &image.mime_type)
        .map_err(|_| blob_metadata_mismatch())?;
    Ok(fs::hard_link(&from, &to).is_ok())
}

fn copy_backup_image(
    source: &ImageStore,
    destination: &ImageStore,
    image: &WorkspaceImage,
) -> Result<(), Diagnostic> {
    let bytes = source
        .read(&image.content_hash, &image.mime_type)
        .map_err(image_store_error)?;
    let stored = destination
        .put_recorded(&bytes, &image.mime_type)
        .map_err(image_store_error)?;
    if stored.content_hash != image.content_hash
        || stored.mime_type != image.mime_type
        || stored.byte_size as i64 != image.byte_size
    {
        return Err(blob_metadata_mismatch());
    }
    Ok(())
}

fn blob_metadata_mismatch() -> Diagnostic {
    Diagnostic::new(
        DiagnosticContext::Backup,
        DiagnosticCategory::InvalidInput,
        "workspace image blob does not match its stored metadata",
    )
}

pub(super) fn backup_blob_directory(
    recovery_directory: &Path,
    artifact_file_name: &str,
) -> PathBuf {
    recovery_directory.join(format!("{artifact_file_name}.blobs"))
}
