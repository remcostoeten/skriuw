//! The recovery inventory and restoring a backup over the live database.

use super::backup::backup_blob_directory;
use super::{
    CANDIDATE_PREFIX, DatabaseSwapReport, MaintenanceCoordinator, ROLLBACK_PREFIX,
    RecoveryInventoryReport, RollbackArtifactReport, database_file_name, image_store_error,
    recovery_error,
};
use skriuw_domain::WorkspaceImage;
use skriuw_images::ImageStore;
use skriuw_lifecycle::{DatabaseSwapOutcome, DatabaseSwapStage, replace_live_database_gated};
use skriuw_sqlite::SqliteWorkspace;
use skriuw_storage::{Diagnostic, DiagnosticCategory, DiagnosticContext};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::Ordering;

impl MaintenanceCoordinator {
    pub fn recovery_inventory(&self) -> Result<RecoveryInventoryReport, Diagnostic> {
        let manifest = SqliteWorkspace::read_recovery_manifest(&self.recovery_directory)
            .map_err(recovery_error)?;
        Ok(RecoveryInventoryReport {
            manifest,
            rollbacks: self.list_rollback_artifacts()?,
        })
    }

    pub(super) fn list_rollback_artifacts(
        &self,
    ) -> Result<Vec<RollbackArtifactReport>, Diagnostic> {
        let directory = self.database_path.parent().unwrap_or(Path::new("."));
        let database_name = database_file_name(&self.database_path)?;
        let prefix = format!("{database_name}{ROLLBACK_PREFIX}");
        let mut rollbacks = Vec::new();
        let entries = match fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(_) => return Ok(rollbacks),
        };
        for entry in entries.flatten() {
            let Some(file_name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let Some(created_at) = file_name
                .strip_prefix(&prefix)
                .and_then(|value| value.parse::<i64>().ok())
            else {
                continue;
            };
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if !metadata.file_type().is_file() {
                continue;
            }
            rollbacks.push(RollbackArtifactReport {
                file_name,
                created_at,
                size_bytes: metadata.len(),
            });
        }
        rollbacks.sort_by_key(|rollback| std::cmp::Reverse(rollback.created_at));
        Ok(rollbacks)
    }

    pub fn restore_backup(
        &self,
        artifact_file_name: &str,
    ) -> Result<DatabaseSwapReport, Diagnostic> {
        self.restore_backup_gated(artifact_file_name, |_| Ok(()))
    }

    pub(super) fn restore_backup_gated(
        &self,
        artifact_file_name: &str,
        mut gate: impl FnMut(DatabaseSwapStage) -> Result<(), String>,
    ) -> Result<DatabaseSwapReport, Diagnostic> {
        let _operation = self.begin("restore")?;
        let manifest = SqliteWorkspace::read_recovery_manifest(&self.recovery_directory)
            .map_err(recovery_error)?
            .ok_or_else(|| {
                Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::NotFound,
                    "recovery manifest was not found",
                )
            })?;
        if !manifest
            .artifacts
            .iter()
            .any(|artifact| artifact.filename == artifact_file_name)
        {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::InvalidInput,
                "backup artifact is not listed in the recovery manifest",
            ));
        }
        self.check_cancelled()?;

        let now = (self.now_millis)();
        let database_name = database_file_name(&self.database_path)?;
        let candidate = self
            .database_path
            .with_file_name(format!("{database_name}{CANDIDATE_PREFIX}{now}"));
        let rollback_file_name = format!("{database_name}{ROLLBACK_PREFIX}{now}");
        let rollback = self.database_path.with_file_name(&rollback_file_name);
        SqliteWorkspace::restore_backup_to(
            self.recovery_directory.join(artifact_file_name),
            &candidate,
        )
        .map_err(recovery_error)?;
        let candidate_images = SqliteWorkspace::verify_database_file(&candidate)
            .map_err(recovery_error)?
            .images;
        if let Err(error) = self.restore_backup_images(artifact_file_name, &candidate_images) {
            let _ = fs::remove_file(&candidate);
            return Err(error);
        }
        if let Err(cancelled) = self.check_cancelled() {
            let _ = fs::remove_file(&candidate);
            return Err(cancelled);
        }

        let runtime = self.stop_active_workspace()?;
        let cancel = Arc::clone(&self.cancel);
        let outcome = replace_live_database_gated(
            &runtime,
            &self.database_path,
            &candidate,
            &rollback,
            |stage| {
                if cancel.load(Ordering::Relaxed) {
                    return Err("maintenance operation was cancelled".into());
                }
                gate(stage)
            },
        );
        match outcome {
            Ok(DatabaseSwapOutcome::Replaced {
                runtime, snapshot, ..
            }) => {
                self.publish_workspace(runtime)?;
                Ok(DatabaseSwapReport {
                    status: "replaced",
                    snapshot,
                    rollback_file_name: Some(rollback_file_name),
                    failure: None,
                })
            }
            Ok(DatabaseSwapOutcome::RolledBack {
                runtime,
                snapshot,
                failure,
            }) => {
                let _ = fs::remove_file(&candidate);
                self.publish_workspace(runtime)?;
                Ok(DatabaseSwapReport {
                    status: "rolledBack",
                    snapshot,
                    rollback_file_name: None,
                    failure: Some(failure.diagnostic().to_string()),
                })
            }
            Err(error) => {
                let _ = fs::remove_file(&candidate);
                self.reopen_workspace_after_failure();
                Err(error.diagnostic())
            }
        }
    }

    pub(super) fn restore_backup_images(
        &self,
        artifact_file_name: &str,
        images: &[WorkspaceImage],
    ) -> Result<(), Diagnostic> {
        if images.is_empty() {
            return Ok(());
        }
        let source_directory = backup_blob_directory(&self.recovery_directory, artifact_file_name);
        if !source_directory.is_dir() {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::NotFound,
                "backup image data is unavailable",
            ));
        }
        let source = ImageStore::open(source_directory).map_err(image_store_error)?;
        let destination = ImageStore::open(self.blob_directory()).map_err(image_store_error)?;
        let mut copied = BTreeSet::new();
        for image in images {
            let key = (image.content_hash.clone(), image.mime_type.clone());
            if !copied.insert(key) {
                continue;
            }
            let bytes = source
                .read(&image.content_hash, &image.mime_type)
                .map_err(|_| {
                    Diagnostic::new(
                        DiagnosticContext::Recovery,
                        DiagnosticCategory::NotFound,
                        "backup image data is incomplete",
                    )
                })?;
            let stored = destination
                .put_recorded(&bytes, &image.mime_type)
                .map_err(image_store_error)?;
            if stored.content_hash != image.content_hash
                || stored.mime_type != image.mime_type
                || stored.byte_size as i64 != image.byte_size
            {
                return Err(Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "backup image data does not match its stored metadata",
                ));
            }
        }
        Ok(())
    }
}
