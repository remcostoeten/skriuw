//! Downloading, verifying and unpacking the app-owned Ollama runtime.

use super::{OllamaRuntime, ensure_success, local_error, read_json_capped, valid_sha256};
use flate2::read::GzDecoder;
use reqwest::blocking::Client;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use skriuw_domain::{
    AiCancellation, LocalAiError, LocalAiErrorCategory, LocalAiOperation, LocalAiProgressSink,
};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::{env, fs};
use tempfile::TempDir;

const RELEASE_API: &str = "https://api.github.com/repos/ollama/ollama/releases/latest";

const MAX_RELEASE_RESPONSE_BYTES: u64 = 2 * 1024 * 1024;

impl OllamaRuntime {
    pub(super) fn install_archive(
        &self,
        operation_id: &str,
        cancellation: &AiCancellation,
        sink: &mut dyn LocalAiProgressSink,
    ) -> Result<(), LocalAiError> {
        let asset_name = release_asset_name()?;
        Self::emit(
            sink,
            operation_id,
            LocalAiOperation::Install,
            "Checking release",
            0,
            None,
        )?;
        let release = read_json_capped::<ReleaseResponse>(
            self.client.get(RELEASE_API).send(),
            MAX_RELEASE_RESPONSE_BYTES,
        )?;
        let asset = release
            .assets
            .into_iter()
            .find(|asset| asset.name == asset_name)
            .ok_or_else(|| {
                LocalAiError::new(
                    LocalAiErrorCategory::Unsupported,
                    format!(
                        "Ollama release {} has no {asset_name} asset",
                        release.tag_name
                    ),
                )
            })?;
        let expected_digest = asset
            .digest
            .as_deref()
            .and_then(|digest| digest.strip_prefix("sha256:"))
            .filter(|digest| valid_sha256(digest))
            .ok_or_else(|| {
                LocalAiError::new(
                    LocalAiErrorCategory::ChecksumMismatch,
                    "Ollama release asset has no valid SHA-256 digest",
                )
            })?;
        let temporary = TempDir::new_in(
            self.install_root
                .parent()
                .unwrap_or(self.install_root.as_path()),
        )
        .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
        let archive_path = temporary.path().join(&asset.name);
        download(
            &self.client,
            &asset.browser_download_url,
            &archive_path,
            operation_id,
            cancellation,
            sink,
        )?;
        if cancellation.is_cancelled() {
            Self::terminal(sink, operation_id, LocalAiOperation::Install, true)?;
            return Err(LocalAiError::new(
                LocalAiErrorCategory::Cancelled,
                "Ollama installation cancelled",
            ));
        }
        Self::emit(
            sink,
            operation_id,
            LocalAiOperation::Install,
            "Verifying download",
            0,
            None,
        )?;
        verify_sha256(&archive_path, expected_digest)?;
        let extracted = temporary.path().join("extracted");
        fs::create_dir_all(&extracted)
            .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
        extract_archive(&archive_path, &extracted)?;
        let source = find_binary_bounded(&extracted, 5).ok_or_else(|| {
            LocalAiError::new(
                LocalAiErrorCategory::InstallFailed,
                "Ollama archive contained no executable",
            )
        })?;
        let destination = self.app_binary();
        let bin_dir = destination.parent().ok_or_else(|| {
            LocalAiError::new(
                LocalAiErrorCategory::InstallFailed,
                "Ollama install path is invalid",
            )
        })?;
        fs::create_dir_all(bin_dir)
            .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
        let pending = bin_dir.join(if cfg!(windows) {
            "ollama.pending.exe"
        } else {
            "ollama.pending"
        });
        fs::copy(source, &pending)
            .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
        set_executable(&pending)?;
        fs::rename(&pending, &destination)
            .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
        Self::terminal(sink, operation_id, LocalAiOperation::Install, false)
    }
}

#[derive(Deserialize)]
pub(super) struct ReleaseResponse {
    pub(super) tag_name: String,
    pub(super) assets: Vec<ReleaseAsset>,
}

#[derive(Deserialize)]
pub(super) struct ReleaseAsset {
    pub(super) name: String,
    pub(super) browser_download_url: String,
    pub(super) digest: Option<String>,
}

pub(super) fn download(
    client: &Client,
    url: &str,
    destination: &Path,
    operation_id: &str,
    cancellation: &AiCancellation,
    sink: &mut dyn LocalAiProgressSink,
) -> Result<(), LocalAiError> {
    let mut response = client
        .get(url)
        .send()
        .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
    ensure_success(response.status())?;
    let total = response.content_length();
    let mut file = fs::File::create(destination)
        .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
    let mut buffer = [0u8; 64 * 1024];
    let mut completed = 0u64;
    loop {
        if cancellation.is_cancelled() {
            return Ok(());
        }
        let read = response
            .read(&mut buffer)
            .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
        if read == 0 {
            break;
        }
        file.write_all(&buffer[..read])
            .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))?;
        completed = completed.saturating_add(read as u64);
        OllamaRuntime::emit(
            sink,
            operation_id,
            LocalAiOperation::Install,
            "Downloading Ollama",
            completed,
            total,
        )?;
    }
    file.sync_all()
        .map_err(|error| local_error(LocalAiErrorCategory::DownloadFailed, error))
}

fn release_asset_name() -> Result<&'static str, LocalAiError> {
    match (env::consts::OS, env::consts::ARCH) {
        ("linux", "x86_64") => Ok("ollama-linux-amd64.tar.zst"),
        ("linux", "aarch64") => Ok("ollama-linux-arm64.tar.zst"),
        ("macos", _) => Ok("ollama-darwin.tgz"),
        _ => Err(LocalAiError::new(
            LocalAiErrorCategory::Unsupported,
            "This platform has no supported Ollama app-owned archive",
        )),
    }
}

pub(super) fn extract_archive(archive: &Path, destination: &Path) -> Result<(), LocalAiError> {
    let file = fs::File::open(archive)
        .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
    if archive
        .extension()
        .is_some_and(|extension| extension == "zst")
    {
        let decoder = zstd::Decoder::new(file)
            .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?;
        tar::Archive::new(decoder)
            .unpack(destination)
            .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))
    } else {
        tar::Archive::new(GzDecoder::new(file))
            .unpack(destination)
            .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))
    }
}

pub(super) fn find_binary_bounded(root: &Path, remaining_depth: usize) -> Option<PathBuf> {
    if remaining_depth == 0 {
        return None;
    }
    for entry in fs::read_dir(root).ok()?.flatten() {
        let path = entry.path();
        if path.is_file()
            && entry
                .file_name()
                .to_string_lossy()
                .eq_ignore_ascii_case(if cfg!(windows) {
                    "ollama.exe"
                } else {
                    "ollama"
                })
        {
            return Some(path);
        }
        if path.is_dir()
            && let Some(found) = find_binary_bounded(&path, remaining_depth - 1)
        {
            return Some(found);
        }
    }
    None
}

#[cfg(unix)]
fn set_executable(path: &Path) -> Result<(), LocalAiError> {
    use std::os::unix::fs::PermissionsExt;
    let mut permissions = fs::metadata(path)
        .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))?
        .permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(path, permissions)
        .map_err(|error| local_error(LocalAiErrorCategory::InstallFailed, error))
}

#[cfg(not(unix))]
fn set_executable(_path: &Path) -> Result<(), LocalAiError> {
    Ok(())
}

fn file_sha256(path: &Path) -> Result<String, LocalAiError> {
    let mut file = fs::File::open(path)
        .map_err(|error| local_error(LocalAiErrorCategory::ChecksumMismatch, error))?;
    let mut digest = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| local_error(LocalAiErrorCategory::ChecksumMismatch, error))?;
        if read == 0 {
            break;
        }
        digest.update(&buffer[..read]);
    }
    Ok(format!("{:x}", digest.finalize()))
}

pub(super) fn verify_sha256(path: &Path, expected: &str) -> Result<(), LocalAiError> {
    if !valid_sha256(expected) || file_sha256(path)? != expected {
        return Err(LocalAiError::new(
            LocalAiErrorCategory::ChecksumMismatch,
            "Ollama download checksum did not match the signed release metadata",
        ));
    }
    Ok(())
}
