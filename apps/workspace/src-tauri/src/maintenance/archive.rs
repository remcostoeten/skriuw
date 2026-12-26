//! Portable workspace export and import.

use super::{
    ArchiveExportReport, ArchiveImportReport, MaintenanceCoordinator, SAFETY_BACKUP_PREFIX,
    database_file_name, image_store_error, internal, recovery_error, write_new_file,
};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::Serialize;
use skriuw_domain::{
    MAX_PORTABLE_ARCHIVE_BYTES, WorkspaceArchive, WorkspaceImage, WorkspaceOperation,
    WorkspaceOperationEnvelope,
};
use skriuw_images::ImageStore;
use skriuw_runtime::WorkspaceRuntime;
use skriuw_sqlite::SqliteWorkspace;
use skriuw_storage::{
    Diagnostic, DiagnosticCategory, DiagnosticContext, WorkspaceMaintenance, WorkspaceStorage,
};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::Path;

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ArchiveImageBlob {
    pub(super) content_hash: String,
    pub(super) mime_type: String,
    pub(super) bytes_base64: String,
}

#[derive(Debug, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DesktopArchive {
    #[serde(flatten)]
    pub(super) workspace: WorkspaceArchive,
    #[serde(default)]
    pub(super) images: Vec<WorkspaceImage>,
    #[serde(default)]
    pub(super) image_blobs: Vec<ArchiveImageBlob>,
}

impl MaintenanceCoordinator {
    pub fn export_archive(&self, target: &Path) -> Result<ArchiveExportReport, Diagnostic> {
        let _operation = self.begin("export")?;
        if fs::symlink_metadata(target).is_ok() {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::AlreadyExists,
                "export target already exists",
            ));
        }
        let storage = SqliteWorkspace::open(&self.database_path).map_err(recovery_error)?;
        let exported_at = (self.now_millis)();
        let archive = storage
            .export_archive(exported_at)
            .map_err(recovery_error)?;
        let images = storage.bootstrap().map_err(recovery_error)?.images;
        drop(storage);
        self.check_cancelled()?;
        let image_store = ImageStore::open(self.blob_directory()).map_err(image_store_error)?;
        let mut blobs = BTreeMap::new();
        for image in &images {
            let key = (image.content_hash.clone(), image.mime_type.clone());
            if blobs.contains_key(&key) {
                continue;
            }
            let bytes = image_store
                .read(&image.content_hash, &image.mime_type)
                .map_err(image_store_error)?;
            if bytes.len() as i64 != image.byte_size {
                return Err(Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "workspace image blob does not match its stored metadata",
                ));
            }
            blobs.insert(key, BASE64.encode(bytes));
        }
        let desktop_archive = DesktopArchive {
            workspace: archive.clone(),
            images,
            image_blobs: blobs
                .into_iter()
                .map(
                    |((content_hash, mime_type), bytes_base64)| ArchiveImageBlob {
                        content_hash,
                        mime_type,
                        bytes_base64,
                    },
                )
                .collect(),
        };
        let mut bytes = serde_json::to_vec_pretty(&desktop_archive)
            .map_err(|_| internal("workspace archive could not be serialized"))?;
        bytes.push(b'\n');
        if bytes.len() as u64 > MAX_PORTABLE_ARCHIVE_BYTES {
            return Err(Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::InvalidInput,
                "workspace is larger than the 2 GiB portable archive limit; keep a database backup instead",
            ));
        }
        write_new_file(target, &bytes)?;
        Ok(ArchiveExportReport {
            nodes: archive.nodes.len(),
            documents: archive.documents.len(),
            images: desktop_archive.images.len(),
            exported_at,
        })
    }

    pub fn import_archive(&self, source: &Path) -> Result<ArchiveImportReport, Diagnostic> {
        self.import_archive_gated(source, |_| {})
    }

    pub(super) fn import_archive_gated(
        &self,
        source: &Path,
        after_safety_backup: impl FnOnce(&Self),
    ) -> Result<ArchiveImportReport, Diagnostic> {
        let _operation = self.begin("import")?;
        let raw = read_bounded_archive(source, MAX_PORTABLE_ARCHIVE_BYTES)?;
        let desktop_archive = serde_json::from_slice::<DesktopArchive>(&raw).map_err(|_| {
            Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::InvalidInput,
                "workspace archive is not valid JSON",
            )
        })?;
        desktop_archive.workspace.validate().map_err(|_| {
            Diagnostic::new(
                DiagnosticContext::Recovery,
                DiagnosticCategory::InvalidInput,
                "workspace archive is invalid",
            )
        })?;
        self.validate_desktop_archive(&desktop_archive)?;
        self.restore_archive_image_blobs(&desktop_archive)?;
        self.check_cancelled()?;

        self.stop_active_workspace()?;
        let result = self.import_into_stopped_workspace(&desktop_archive, after_safety_backup);
        if result.is_err() {
            self.reopen_workspace_after_failure();
        }
        result
    }

    pub(super) fn import_into_stopped_workspace(
        &self,
        desktop_archive: &DesktopArchive,
        after_safety_backup: impl FnOnce(&Self),
    ) -> Result<ArchiveImportReport, Diagnostic> {
        let storage = SqliteWorkspace::open(&self.database_path).map_err(recovery_error)?;
        let safety_backup_file_name = format!(
            "{}{}{}.sqlite",
            database_file_name(&self.database_path)?,
            SAFETY_BACKUP_PREFIX,
            (self.now_millis)()
        );
        let safety_backup = self.database_path.with_file_name(&safety_backup_file_name);
        storage
            .backup_to(&safety_backup)
            .map_err(|error| error.diagnostic(DiagnosticContext::Backup))?;
        after_safety_backup(self);
        if let Err(cancelled) = self.check_cancelled() {
            let _ = fs::remove_file(&safety_backup);
            return Err(cancelled);
        }
        let summary = storage
            .replace_from_archive(&desktop_archive.workspace)
            .map_err(recovery_error)?;
        let image_operations =
            desktop_archive.images.iter().cloned().map(|image| {
                WorkspaceOperationEnvelope::v1(WorkspaceOperation::AttachImage { image })
            });
        storage
            .apply_operations(&image_operations.collect::<Vec<_>>())
            .map_err(recovery_error)?;
        let snapshot = storage.bootstrap().map_err(recovery_error)?;
        self.publish_workspace(WorkspaceRuntime::spawn(storage))?;
        Ok(ArchiveImportReport {
            nodes: summary.nodes,
            documents: summary.documents,
            images: desktop_archive.images.len(),
            safety_backup_file_name,
            snapshot,
        })
    }

    pub(super) fn validate_desktop_archive(
        &self,
        archive: &DesktopArchive,
    ) -> Result<(), Diagnostic> {
        let note_ids = archive
            .workspace
            .nodes
            .iter()
            .filter(|node| node.kind == skriuw_domain::NodeKind::Note)
            .map(|node| node.id.as_str())
            .collect::<BTreeSet<_>>();
        let mut blob_keys = BTreeSet::new();
        let image_owners = archive
            .images
            .iter()
            .map(|image| (image.id.as_str(), image.note_id.as_str()))
            .collect::<BTreeSet<_>>();
        for blob in &archive.image_blobs {
            let key = (blob.content_hash.as_str(), blob.mime_type.as_str());
            if !blob_keys.insert(key) || BASE64.decode(&blob.bytes_base64).is_err() {
                return Err(Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "workspace archive has invalid image data",
                ));
            }
        }
        for image in &archive.images {
            image.validate().map_err(|_| {
                Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "workspace archive has invalid image metadata",
                )
            })?;
            if !note_ids.contains(image.note_id.as_str())
                || !blob_keys.contains(&(image.content_hash.as_str(), image.mime_type.as_str()))
            {
                return Err(Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "workspace archive is missing image data",
                ));
            }
        }
        for node in &archive.workspace.nodes {
            if let Some(cover_image_id) = node.cover_image_id.as_deref()
                && !image_owners.contains(&(cover_image_id, node.id.as_str()))
            {
                return Err(Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "workspace archive is missing cover image data",
                ));
            }
        }
        Ok(())
    }

    pub(super) fn restore_archive_image_blobs(
        &self,
        archive: &DesktopArchive,
    ) -> Result<(), Diagnostic> {
        if archive.images.is_empty() {
            return Ok(());
        }
        let expected_sizes = archive
            .images
            .iter()
            .map(|image| {
                (
                    (image.content_hash.as_str(), image.mime_type.as_str()),
                    image.byte_size,
                )
            })
            .collect::<BTreeMap<_, _>>();
        let image_store = ImageStore::open(self.blob_directory()).map_err(image_store_error)?;
        for blob in &archive.image_blobs {
            let bytes = BASE64.decode(&blob.bytes_base64).map_err(|_| {
                Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "workspace archive has invalid image data",
                )
            })?;
            let stored = image_store
                .put_recorded(&bytes, &blob.mime_type)
                .map_err(image_store_error)?;
            if stored.content_hash != blob.content_hash
                || stored.mime_type != blob.mime_type
                || expected_sizes
                    .get(&(blob.content_hash.as_str(), blob.mime_type.as_str()))
                    .is_some_and(|size| *size != stored.byte_size as i64)
            {
                return Err(Diagnostic::new(
                    DiagnosticContext::Recovery,
                    DiagnosticCategory::InvalidInput,
                    "workspace archive image data does not match its metadata",
                ));
            }
        }
        Ok(())
    }
}

/// Reads a regular file of at most `limit` bytes, so a huge or endless source
/// is refused before it fills memory.
fn read_bounded_archive(source: &Path, limit: u64) -> Result<Vec<u8>, Diagnostic> {
    let unreadable = || {
        Diagnostic::new(
            DiagnosticContext::Recovery,
            DiagnosticCategory::NotFound,
            "workspace archive could not be read",
        )
    };
    let too_large = || {
        Diagnostic::new(
            DiagnosticContext::Recovery,
            DiagnosticCategory::InvalidInput,
            "workspace archive is larger than the 2 GiB limit",
        )
    };
    let metadata = fs::metadata(source).map_err(|_| unreadable())?;
    if !metadata.is_file() {
        return Err(unreadable());
    }
    if metadata.len() > limit {
        return Err(too_large());
    }
    let file = fs::File::open(source).map_err(|_| unreadable())?;
    let mut bytes = Vec::with_capacity(usize::try_from(metadata.len()).unwrap_or_default());
    file.take(limit.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|_| unreadable())?;
    if bytes.len() as u64 > limit {
        return Err(too_large());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::read_bounded_archive;
    use skriuw_storage::DiagnosticCategory;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn an_archive_up_to_the_limit_is_read_whole() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("archive.json");
        fs::write(&path, b"1234").expect("write archive");
        assert_eq!(read_bounded_archive(&path, 4).expect("read"), b"1234");
    }

    #[test]
    fn an_oversized_archive_is_refused() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("archive.json");
        fs::write(&path, b"12345").expect("write archive");
        let error = read_bounded_archive(&path, 4).expect_err("refused");
        assert_eq!(error.category, DiagnosticCategory::InvalidInput);
    }

    #[test]
    fn a_source_that_is_not_a_file_is_refused() {
        let directory = tempdir().expect("temporary directory");
        let error = read_bounded_archive(directory.path(), 4).expect_err("refused");
        assert_eq!(error.category, DiagnosticCategory::NotFound);
    }
}
