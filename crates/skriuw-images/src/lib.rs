//! Workspace-local, content-addressed media blob store for images, videos,
//! audio recordings and document attachments.
//!
//! Blobs live as `<sha256-hex>.<ext>` files inside one flat directory that
//! sits next to the SQLite database. The store never touches the database;
//! callers pass in the set of live hashes when sweeping.

use std::{
    collections::BTreeSet,
    fs::{self, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, SystemTime},
};

use sha2::{Digest, Sha256};
use thiserror::Error;

pub const CONTENT_HASH_HEX_LENGTH: usize = 64;
static TEMPORARY_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Error)]
pub enum ImageStoreError {
    #[error("invalid content hash")]
    InvalidContentHash,
    #[error("unsupported image data")]
    UnsupportedImage,
    #[error("blob is missing")]
    MissingBlob,
    #[error("blob store i/o failed: {0}")]
    Io(#[from] io::Error),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredImage {
    pub content_hash: String,
    pub mime_type: &'static str,
    pub byte_size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlobEntry {
    pub content_hash: String,
    pub mime_type: &'static str,
    pub byte_size: u64,
    pub modified_at_ms: u64,
}

pub struct ImageStore {
    root: PathBuf,
}

impl ImageStore {
    pub fn open(root: impl Into<PathBuf>) -> Result<Self, ImageStoreError> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        Ok(Self { root })
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Sniffs, hashes, and durably writes one image. Re-storing identical
    /// bytes is a no-op that returns the existing hash.
    pub fn put(&self, bytes: &[u8]) -> Result<StoredImage, ImageStoreError> {
        let mime_type = sniff_mime(bytes).ok_or(ImageStoreError::UnsupportedImage)?;
        self.put_as(bytes, mime_type)
    }

    /// [`ImageStore::put`] for bytes that already have a recorded type, such as
    /// a restored or synced blob. A WebM or MP4 recorded as video before audio
    /// was told apart keeps that type.
    pub fn put_recorded(
        &self,
        bytes: &[u8],
        recorded_mime: &str,
    ) -> Result<StoredImage, ImageStoreError> {
        let sniffed = sniff_mime(bytes).ok_or(ImageStoreError::UnsupportedImage)?;
        let mime_type = match (sniffed, recorded_mime) {
            ("audio/webm", "video/webm") => "video/webm",
            ("audio/mp4", "video/mp4") => "video/mp4",
            _ => sniffed,
        };
        self.put_as(bytes, mime_type)
    }

    fn put_as(
        &self,
        bytes: &[u8],
        mime_type: &'static str,
    ) -> Result<StoredImage, ImageStoreError> {
        let content_hash = format!("{:x}", Sha256::digest(bytes));
        let target = self
            .root
            .join(blob_file_name(&content_hash, extension_for(mime_type)));
        if target.exists() {
            verify_content(&target, &content_hash)?;
        } else {
            self.publish(&target, &content_hash, bytes)?;
        }
        Ok(StoredImage {
            content_hash,
            mime_type,
            byte_size: bytes.len() as u64,
        })
    }

    fn publish(
        &self,
        target: &Path,
        content_hash: &str,
        bytes: &[u8],
    ) -> Result<(), ImageStoreError> {
        let sequence = TEMPORARY_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let temporary = self.root.join(format!(
            ".{content_hash}.{}.{}",
            std::process::id(),
            sequence
        ));
        let result = (|| {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            drop(file);
            match fs::hard_link(&temporary, target) {
                Ok(()) => {
                    fs::remove_file(&temporary)?;
                    sync_directory(target)
                }
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    verify_content(target, content_hash)
                }
                Err(error) => Err(error),
            }
        })();
        if result.is_err() || temporary.exists() {
            let _ = fs::remove_file(&temporary);
        }
        result.map_err(ImageStoreError::from)
    }

    pub fn read(&self, content_hash: &str, mime_type: &str) -> Result<Vec<u8>, ImageStoreError> {
        let path = self.blob_path(content_hash, mime_type)?;
        if !path.exists() {
            return Err(ImageStoreError::MissingBlob);
        }
        Ok(fs::read(path)?)
    }

    /// Re-hashes a stored blob and fails when its bytes no longer match
    /// `content_hash`, without loading the whole file into memory.
    pub fn verify(&self, content_hash: &str, mime_type: &str) -> Result<(), ImageStoreError> {
        let path = self.blob_path(content_hash, mime_type)?;
        if !path.exists() {
            return Err(ImageStoreError::MissingBlob);
        }
        Ok(verify_content(&path, content_hash)?)
    }

    pub fn exists(&self, content_hash: &str, mime_type: &str) -> Result<bool, ImageStoreError> {
        Ok(self.blob_path(content_hash, mime_type)?.exists())
    }

    pub fn blob_path(
        &self,
        content_hash: &str,
        mime_type: &str,
    ) -> Result<PathBuf, ImageStoreError> {
        validate_content_hash(content_hash)?;
        Ok(self
            .root
            .join(blob_file_name(content_hash, extension_for(mime_type))))
    }

    /// Lists every valid blob file in the store, newest first.
    pub fn list(&self) -> Result<Vec<BlobEntry>, ImageStoreError> {
        let mut entries = Vec::new();
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let name = entry.file_name();
            let Some((hash, extension)) = name
                .to_str()
                .and_then(|name| name.split_once('.'))
                .filter(|(hash, _)| validate_content_hash(hash).is_ok())
            else {
                continue;
            };
            let Some(mime_type) = mime_for_extension(extension) else {
                continue;
            };
            let metadata = entry.metadata()?;
            let modified_at_ms = metadata
                .modified()
                .ok()
                .and_then(|modified| modified.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map_or(0, |elapsed| elapsed.as_millis() as u64);
            entries.push(BlobEntry {
                content_hash: hash.to_string(),
                mime_type,
                byte_size: metadata.len(),
                modified_at_ms,
            });
        }
        entries.sort_by(|left, right| {
            right
                .modified_at_ms
                .cmp(&left.modified_at_ms)
                .then_with(|| left.content_hash.cmp(&right.content_hash))
        });
        Ok(entries)
    }

    /// Removes one blob file. Deleting an already-absent blob is an error so
    /// callers surface stale UI state instead of silently succeeding.
    pub fn delete(&self, content_hash: &str, mime_type: &str) -> Result<(), ImageStoreError> {
        let path = self.blob_path(content_hash, mime_type)?;
        if !path.exists() {
            return Err(ImageStoreError::MissingBlob);
        }
        fs::remove_file(path)?;
        Ok(())
    }

    /// Deletes blob files whose hash is not in `live`. Files younger than
    /// `minimum_age` survive so a blob written just before its registering
    /// operation commits is never collected.
    pub fn sweep_unreferenced(
        &self,
        live: &BTreeSet<String>,
        minimum_age: Duration,
    ) -> Result<usize, ImageStoreError> {
        let now = SystemTime::now();
        let mut removed = 0;
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let name = entry.file_name();
            let Some(hash) = name
                .to_str()
                .and_then(|name| name.split('.').next())
                .filter(|hash| validate_content_hash(hash).is_ok())
            else {
                continue;
            };
            if live.contains(hash) {
                continue;
            }
            let age = entry
                .metadata()?
                .modified()
                .ok()
                .and_then(|modified| now.duration_since(modified).ok());
            if age.is_none_or(|age| age < minimum_age) {
                continue;
            }
            fs::remove_file(entry.path())?;
            removed += 1;
        }
        Ok(removed)
    }
}

fn verify_content(path: &Path, expected_hash: &str) -> io::Result<()> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let actual_hash = format!("{:x}", hasher.finalize());
    if actual_hash == expected_hash {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "existing image blob does not match its content hash",
        ))
    }
}

#[cfg(unix)]
fn sync_directory(path: &Path) -> io::Result<()> {
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::File::open(parent)?.sync_all()
}

#[cfg(not(unix))]
fn sync_directory(_path: &Path) -> io::Result<()> {
    Ok(())
}

fn blob_file_name(content_hash: &str, extension: &str) -> String {
    format!("{content_hash}.{extension}")
}

fn validate_content_hash(value: &str) -> Result<(), ImageStoreError> {
    if value.len() == CONTENT_HASH_HEX_LENGTH
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    {
        Ok(())
    } else {
        Err(ImageStoreError::InvalidContentHash)
    }
}

/// Maps a MIME type onto the blob file extension. Must stay in sync with the
/// renderer's `imageFileExtension` in `apps/workspace/src/features/transfer/export/entries.ts`.
#[must_use]
pub fn extension_for(mime_type: &str) -> &'static str {
    match mime_type {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/quicktime" => "mov",
        "image/svg+xml" => "svg",
        "audio/webm" => "weba",
        "audio/ogg" => "ogg",
        "audio/mp4" => "m4a",
        "audio/mpeg" => "mp3",
        "audio/wav" => "wav",
        other => DOCUMENT_TYPES
            .iter()
            .find(|(mime, _)| *mime == other)
            .map_or("img", |(_, extension)| *extension),
    }
}

/// The document attachments the store admits, as MIME type and file extension.
/// Must stay in sync with `DOCUMENT_TYPES` in
/// `apps/workspace/src/platform/browser/media-types.ts`.
const DOCUMENT_TYPES: [(&str, &str); 10] = [
    ("application/pdf", "pdf"),
    ("application/msword", "doc"),
    ("application/vnd.ms-excel", "xls"),
    ("application/vnd.ms-powerpoint", "ppt"),
    (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "docx",
    ),
    (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xlsx",
    ),
    (
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "pptx",
    ),
    ("application/vnd.oasis.opendocument.text", "odt"),
    ("application/vnd.oasis.opendocument.spreadsheet", "ods"),
    ("application/vnd.oasis.opendocument.presentation", "odp"),
];

/// Inverse of [`extension_for`] for blob files found on disk.
#[must_use]
pub fn mime_for_extension(extension: &str) -> Option<&'static str> {
    match extension {
        "png" => Some("image/png"),
        "jpg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "mp4" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "mov" => Some("video/quicktime"),
        "svg" => Some("image/svg+xml"),
        "weba" => Some("audio/webm"),
        "ogg" => Some("audio/ogg"),
        "m4a" => Some("audio/mp4"),
        "mp3" => Some("audio/mpeg"),
        "wav" => Some("audio/wav"),
        other => DOCUMENT_TYPES
            .iter()
            .find(|(_, extension)| *extension == other)
            .map(|(mime, _)| *mime),
    }
}

/// HEIC/HEIF stills share the ISO-BMFF container with MP4 and QuickTime, so
/// the major brand decides; stills are unsupported rather than stored as video.
/// Must stay in sync with `isoBrandMime` in `apps/workspace/src/platform/browser/media.ts`.
fn iso_brand_mime(brand: &[u8]) -> Option<&'static str> {
    match brand {
        b"heic" | b"heix" | b"hevc" | b"hevx" | b"heim" | b"heis" | b"mif1" | b"msf1" | b"heif" => {
            None
        }
        b"qt  " => Some("video/quicktime"),
        b"M4A " | b"M4B " => Some("audio/mp4"),
        _ => Some("video/mp4"),
    }
}

/// Identifies supported image, video, audio and document formats by magic bytes.
#[must_use]
pub fn sniff_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        return iso_brand_mime(&bytes[8..12]).map(|mime| {
            if mime == "video/mp4" && is_audio_only_mp4(bytes) {
                "audio/mp4"
            } else {
                mime
            }
        });
    }
    if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) && contains_webm_doctype(bytes) {
        return Some(if is_audio_only_webm(bytes) {
            "audio/webm"
        } else {
            "video/webm"
        });
    }
    if bytes.starts_with(b"OggS") {
        return Some("audio/ogg");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WAVE" {
        return Some("audio/wav");
    }
    if bytes.starts_with(b"ID3") || matches!(bytes, [0xff, 0xfb | 0xf3 | 0xf2, ..]) {
        return Some("audio/mpeg");
    }
    if let Some(mime) = sniff_document(bytes) {
        return Some(mime);
    }
    if is_inert_svg(bytes) {
        return Some("image/svg+xml");
    }
    None
}

/// How far into a recording the track headers are looked for.
const TRACK_HEADER_BYTES: usize = 64 * 1024;

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

/// A WebM recording names its codecs in the track headers; audio codec ids
/// start with `A_` and video ones with `V_`.
fn is_audio_only_webm(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(TRACK_HEADER_BYTES)];
    (contains(head, b"A_OPUS") || contains(head, b"A_VORBIS"))
        && !contains(head, b"V_VP")
        && !contains(head, b"V_AV1")
        && !contains(head, b"V_MPEG")
}

/// An MP4 handler box names the kind of each track.
fn is_audio_only_mp4(bytes: &[u8]) -> bool {
    contains(bytes, b"hdlr\0\0\0\0\0\0\0\0soun") && !contains(bytes, b"hdlr\0\0\0\0\0\0\0\0vide")
}

/// PDF, OpenDocument, Office Open XML and the legacy binary Office formats.
/// A ZIP or compound file that is none of these is not admitted.
fn sniff_document(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"%PDF-") {
        return Some("application/pdf");
    }
    if bytes.starts_with(b"PK\x03\x04") {
        if bytes.len() >= 38 && &bytes[30..38] == b"mimetype" {
            let declared = &bytes[38..bytes.len().min(38 + 64)];
            return [
                "application/vnd.oasis.opendocument.text",
                "application/vnd.oasis.opendocument.spreadsheet",
                "application/vnd.oasis.opendocument.presentation",
            ]
            .into_iter()
            .find(|mime| declared.starts_with(mime.as_bytes()));
        }
        if !contains(bytes, b"[Content_Types].xml") {
            return None;
        }
        return [
            (
                b"word/document.xml".as_slice(),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ),
            (
                b"xl/workbook".as_slice(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ),
            (
                b"ppt/presentation".as_slice(),
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            ),
        ]
        .into_iter()
        .find(|(entry, _)| contains(bytes, entry))
        .map(|(_, mime)| mime);
    }
    if bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) {
        // Compound files name their streams in UTF-16LE.
        return [
            ("WordDocument", "application/msword"),
            ("Workbook", "application/vnd.ms-excel"),
            ("PowerPoint Document", "application/vnd.ms-powerpoint"),
        ]
        .into_iter()
        .find(|(stream, _)| {
            let encoded: Vec<u8> = stream.encode_utf16().flat_map(u16::to_le_bytes).collect();
            contains(bytes, &encoded)
        })
        .map(|(_, mime)| mime);
    }
    None
}

const SVG_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Markup that would let an SVG run code, pull in other documents, or expand
/// entities. Matched against the lowercased source.
const SVG_ACTIVE_CONTENT: [&str; 12] = [
    "<script",
    "<foreignobject",
    "<iframe",
    "<embed",
    "<object",
    "<!doctype",
    "<!entity",
    "<?xml-stylesheet",
    "javascript:",
    "@import",
    "href=\"http",
    "href='http",
];

/// An SVG is only admitted as a blob when it is plain vector markup: a UTF-8
/// document whose root element is `<svg`, with no scripts, event handlers,
/// embedded documents, entity declarations, or external references. A stored
/// SVG is then inert wherever it is shown, not only inside an `<img>`.
/// Must stay in sync with `isInertSvg` in `apps/workspace/src/platform/browser/inert-svg.ts`.
fn is_inert_svg(bytes: &[u8]) -> bool {
    if bytes.len() > SVG_MAX_BYTES {
        return false;
    }
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let lowered = text.to_ascii_lowercase();
    let Some(root) = skip_svg_prolog(lowered.trim_start_matches('\u{feff}')) else {
        return false;
    };
    let is_svg_root = root
        .strip_prefix("<svg")
        .and_then(|rest| rest.chars().next())
        .is_some_and(|next| next.is_ascii_whitespace() || next == '>' || next == '/');
    is_svg_root
        && !SVG_ACTIVE_CONTENT
            .iter()
            .any(|pattern| lowered.contains(pattern))
        && !has_event_handler_attribute(&lowered)
}

fn skip_svg_prolog(source: &str) -> Option<&str> {
    let mut rest = source.trim_start();
    loop {
        if rest.starts_with("<?xml") {
            rest = rest[rest.find("?>")? + 2..].trim_start();
        } else if rest.starts_with("<!--") {
            rest = rest[rest.find("-->")? + 3..].trim_start();
        } else {
            return Some(rest);
        }
    }
}

/// Finds an attribute such as `onload=` or `onclick =`.
fn has_event_handler_attribute(lowered: &str) -> bool {
    let bytes = lowered.as_bytes();
    lowered.match_indices("on").any(|(start, _)| {
        if start == 0 || !bytes[start - 1].is_ascii_whitespace() {
            return false;
        }
        let name_end = bytes[start + 2..]
            .iter()
            .position(|byte| !byte.is_ascii_lowercase())
            .map_or(bytes.len(), |offset| start + 2 + offset);
        name_end > start + 2
            && bytes[name_end..]
                .iter()
                .find(|byte| !byte.is_ascii_whitespace())
                .is_some_and(|byte| *byte == b'=')
    })
}

/// The EBML header shared by WebM and Matroska carries the container name as a
/// DocType string near the start of the file; only `webm` is accepted.
fn contains_webm_doctype(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(64)]
        .windows(4)
        .any(|window| window == b"webm")
}

#[cfg(test)]
mod tests {
    use std::{
        collections::BTreeSet,
        fs,
        sync::{Arc, Barrier},
        thread,
        time::Duration,
    };

    use tempfile::tempdir;

    use super::{ImageStore, ImageStoreError, sniff_mime};

    const PNG: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ];

    #[test]
    fn stores_reads_and_deduplicates_blobs() {
        let dir = tempdir().expect("tempdir");
        let store = ImageStore::open(dir.path().join("blobs")).expect("open store");

        let first = store.put(PNG).expect("store png");
        let second = store.put(PNG).expect("store png again");
        assert_eq!(first, second);
        assert_eq!(first.mime_type, "image/png");
        assert_eq!(
            store
                .read(&first.content_hash, first.mime_type)
                .expect("read blob"),
            PNG
        );
        assert_eq!(fs::read_dir(store.root()).expect("list").count(), 1);
    }

    #[test]
    fn concurrent_identical_puts_publish_one_complete_blob() {
        let dir = tempdir().expect("tempdir");
        let store = Arc::new(ImageStore::open(dir.path().join("blobs")).expect("open store"));
        let barrier = Arc::new(Barrier::new(16));
        let workers = (0..16)
            .map(|_| {
                let store = Arc::clone(&store);
                let barrier = Arc::clone(&barrier);
                thread::spawn(move || {
                    barrier.wait();
                    store.put(PNG).expect("concurrent put")
                })
            })
            .collect::<Vec<_>>();
        let stored = workers
            .into_iter()
            .map(|worker| worker.join().expect("join put"))
            .collect::<Vec<_>>();

        assert!(stored.windows(2).all(|pair| pair[0] == pair[1]));
        assert_eq!(fs::read_dir(store.root()).expect("list").count(), 1);
        assert_eq!(
            store
                .read(&stored[0].content_hash, stored[0].mime_type)
                .expect("read blob"),
            PNG
        );
    }

    #[test]
    fn rejects_unsupported_bytes_and_invalid_hashes() {
        let dir = tempdir().expect("tempdir");
        let store = ImageStore::open(dir.path().join("blobs")).expect("open store");

        assert!(matches!(
            store.put(b"not an image"),
            Err(ImageStoreError::UnsupportedImage)
        ));
        assert!(matches!(
            store.read("../../etc/passwd", "image/png"),
            Err(ImageStoreError::InvalidContentHash)
        ));
        assert!(matches!(
            store.read(&"a".repeat(64), "image/png"),
            Err(ImageStoreError::MissingBlob)
        ));
    }

    #[test]
    fn sweeps_only_old_unreferenced_blobs() {
        let dir = tempdir().expect("tempdir");
        let store = ImageStore::open(dir.path().join("blobs")).expect("open store");
        let stored = store.put(PNG).expect("store png");

        let fresh = store
            .sweep_unreferenced(&BTreeSet::new(), Duration::from_secs(3600))
            .expect("sweep fresh");
        assert_eq!(fresh, 0);

        let live = BTreeSet::from([stored.content_hash.clone()]);
        assert_eq!(
            store
                .sweep_unreferenced(&live, Duration::ZERO)
                .expect("sweep live"),
            0
        );
        assert_eq!(
            store
                .sweep_unreferenced(&BTreeSet::new(), Duration::ZERO)
                .expect("sweep dead"),
            1
        );
        assert!(
            !store
                .exists(&stored.content_hash, stored.mime_type)
                .expect("exists")
        );
    }

    #[test]
    fn lists_and_deletes_blobs() {
        let dir = tempdir().expect("tempdir");
        let store = ImageStore::open(dir.path().join("blobs")).expect("open store");
        let stored = store.put(PNG).expect("store png");
        fs::write(store.root().join("not-a-blob.txt"), b"junk").expect("write junk");

        let listed = store.list().expect("list blobs");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].content_hash, stored.content_hash);
        assert_eq!(listed[0].mime_type, "image/png");
        assert_eq!(listed[0].byte_size, PNG.len() as u64);

        store
            .delete(&stored.content_hash, stored.mime_type)
            .expect("delete blob");
        assert!(store.list().expect("list after delete").is_empty());
        assert!(matches!(
            store.delete(&stored.content_hash, stored.mime_type),
            Err(ImageStoreError::MissingBlob)
        ));
    }

    #[test]
    fn sniffs_supported_formats() {
        assert_eq!(sniff_mime(PNG), Some("image/png"));
        assert_eq!(sniff_mime(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
        assert_eq!(sniff_mime(b"GIF89a......"), Some("image/gif"));
        assert_eq!(
            sniff_mime(b"RIFF\x00\x00\x00\x00WEBPVP8 "),
            Some("image/webp")
        );
        assert_eq!(
            sniff_mime(b"\x00\x00\x00\x20ftypisom\x00\x00\x02\x00"),
            Some("video/mp4")
        );
        assert_eq!(
            sniff_mime(b"\x00\x00\x00\x14ftypqt  \x00\x00\x02\x00"),
            Some("video/quicktime")
        );
        assert_eq!(
            sniff_mime(b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00"),
            None
        );
        assert_eq!(
            sniff_mime(b"\x1a\x45\xdf\xa3\x01\x00\x00\x00\x00\x00\x00\x1f\x42\x86webm"),
            Some("video/webm")
        );
        assert_eq!(
            sniff_mime(b"\x1a\x45\xdf\xa3\x01\x00\x00\x00\x00\x00\x00\x23\x42\x86matroska"),
            None
        );
        assert_eq!(sniff_mime(b"<svg></svg>"), Some("image/svg+xml"));
    }

    #[test]
    fn sniffs_documents_and_audio() {
        assert_eq!(sniff_mime(b"%PDF-1.7\n"), Some("application/pdf"));
        assert_eq!(
            sniff_mime(b"PK\x03\x04....[Content_Types].xml....word/document.xml"),
            Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        );
        assert_eq!(sniff_mime(b"PK\x03\x04....plain.txt"), None);
        assert_eq!(
            sniff_mime(b"\x1a\x45\xdf\xa3\x01\x00webm....A_OPUS"),
            Some("audio/webm")
        );
        assert_eq!(super::extension_for("audio/webm"), "weba");
        assert_eq!(super::mime_for_extension("pdf"), Some("application/pdf"));
    }

    #[test]
    fn admits_plain_svg_badges() {
        let badge = br##"<?xml version="1.0"?>
<!-- badge -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="80" height="20" role="img" aria-label="License: MIT"><title>License: MIT</title><linearGradient id="s"><stop offset="0" stop-color="#bbb"/></linearGradient><image x="5" width="14" height="14" xlink:href="data:image/png;base64,AAAA"/><text x="10" y="14">MIT</text></svg>"##;
        assert_eq!(sniff_mime(badge), Some("image/svg+xml"));
        assert_eq!(super::extension_for("image/svg+xml"), "svg");
        assert_eq!(super::mime_for_extension("svg"), Some("image/svg+xml"));
    }

    #[test]
    fn rejects_svg_with_active_content() {
        for source in [
            "<svg><script>alert(1)</script></svg>",
            "<svg onload=\"alert(1)\"></svg>",
            "<svg><rect\n  onclick = 'x()'/></svg>",
            "<svg><foreignObject><iframe/></foreignObject></svg>",
            "<!DOCTYPE svg [<!ENTITY a \"b\">]><svg></svg>",
            "<svg><a href=\"javascript:alert(1)\">x</a></svg>",
            "<svg><image href=\"https://tracker.example/p.png\"/></svg>",
            "<svg><style>@import url(x.css);</style></svg>",
            "<html><svg></svg></html>",
            "<svgx></svgx>",
        ] {
            assert_eq!(sniff_mime(source.as_bytes()), None, "{source}");
        }
        assert_eq!(
            sniff_mime(b"<svg><text>button online</text></svg>"),
            Some("image/svg+xml")
        );
    }

    #[test]
    fn stores_and_lists_video_blobs() {
        let dir = tempdir().expect("tempdir");
        let store = ImageStore::open(dir.path().join("blobs")).expect("open store");
        let stored = store
            .put(b"\x00\x00\x00\x20ftypisom\x00\x00\x02\x00mp41")
            .expect("store mp4");
        assert_eq!(stored.mime_type, "video/mp4");

        let listed = store.list().expect("list blobs");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].mime_type, "video/mp4");
    }
}
