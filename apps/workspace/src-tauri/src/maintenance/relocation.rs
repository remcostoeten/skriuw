//! Moving the workspace and its sidecar directories to another folder.

use super::{MaintenanceCoordinator, RelocationReport, database_file_name, recovery_error};
use skriuw_sqlite::SqliteWorkspace;
use skriuw_storage::{Diagnostic, DiagnosticCategory, DiagnosticContext, WorkspaceSyncQueue};
use std::fs;
use std::path::Path;

impl MaintenanceCoordinator {
    /// Copies the workspace database plus the `blobs`, `history`, and
    /// `recovery` sidecar directories into `target_directory`, then runs
    /// `finalize` (the caller persists the new location there). On success the
    /// workspace is left stopped: the caller must restart the process so every
    /// component reopens at the new location. On any failure the original
    /// workspace is reopened and nothing is switched over.
    pub fn relocate_to(
        &self,
        target_directory: &Path,
        finalize: impl FnOnce() -> Result<(), String>,
    ) -> Result<RelocationReport, Diagnostic> {
        let _operation = self.begin("relocate")?;
        let database_name = database_file_name(&self.database_path)?;
        fs::create_dir_all(target_directory)
            .map_err(|_| relocation_error("target directory could not be created"))?;
        let source_directory = self.database_path.parent().unwrap_or(Path::new("."));
        if let (Ok(source), Ok(target)) = (
            fs::canonicalize(source_directory),
            fs::canonicalize(target_directory),
        ) && source == target
        {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::InvalidInput,
                "target directory is already the storage location",
            ));
        }
        let target_database = target_directory.join(&database_name);
        if fs::symlink_metadata(&target_database).is_ok() {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::AlreadyExists,
                "target directory already contains a workspace database",
            ));
        }
        self.check_cancelled()?;

        self.stop_active_workspace()?;
        let result = self.copy_workspace_into(target_directory, &target_database, finalize);
        if result.is_err() {
            self.reopen_workspace_after_failure();
        }
        result
    }

    pub(super) fn copy_workspace_into(
        &self,
        target_directory: &Path,
        target_database: &Path,
        finalize: impl FnOnce() -> Result<(), String>,
    ) -> Result<RelocationReport, Diagnostic> {
        let storage = SqliteWorkspace::open(&self.database_path).map_err(recovery_error)?;
        let seal = storage.workspace_seal().map_err(recovery_error)?;
        storage
            .backup_to(target_database)
            .map_err(|error| error.diagnostic(DiagnosticContext::Backup))?;
        drop(storage);
        if let Some(seal) = seal {
            let carried = SqliteWorkspace::open(target_database)
                .and_then(|moved| moved.set_workspace_seal(&seal));
            if let Err(error) = carried {
                let _ = fs::remove_file(target_database);
                return Err(error.diagnostic(DiagnosticContext::Backup));
            }
        }
        let mut copied_files = 1;
        let source_directory = self.database_path.parent().unwrap_or(Path::new("."));
        for sidecar in ["blobs", "history", "recovery"] {
            let source = source_directory.join(sidecar);
            if source.is_dir() {
                copied_files += copy_directory(&source, &target_directory.join(sidecar))?;
            }
        }
        if let Err(cancelled) = self.check_cancelled() {
            let _ = fs::remove_file(target_database);
            return Err(cancelled);
        }
        finalize().map_err(|_| relocation_error("new storage location could not be recorded"))?;
        Ok(RelocationReport { copied_files })
    }
}

fn copy_directory(source: &Path, target: &Path) -> Result<usize, Diagnostic> {
    fs::create_dir_all(target)
        .map_err(|_| relocation_error("workspace files could not be copied"))?;
    let mut copied = 0;
    let entries = fs::read_dir(source)
        .map_err(|_| relocation_error("workspace files could not be copied"))?;
    for entry in entries {
        let entry = entry.map_err(|_| relocation_error("workspace files could not be copied"))?;
        let file_type = entry
            .file_type()
            .map_err(|_| relocation_error("workspace files could not be copied"))?;
        let destination = target.join(entry.file_name());
        if file_type.is_dir() {
            copied += copy_directory(&entry.path(), &destination)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &destination)
                .map_err(|_| relocation_error("workspace files could not be copied"))?;
            copied += 1;
        }
    }
    Ok(copied)
}

fn relocation_error(message: &str) -> Diagnostic {
    Diagnostic::new(
        DiagnosticContext::Recovery,
        DiagnosticCategory::Backend,
        message,
    )
}
