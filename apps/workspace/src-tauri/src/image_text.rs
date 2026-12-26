use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
    thread,
    time::Duration,
};

use skriuw_images::ImageStore;
use skriuw_ocr_local::{OcrModelStore, TextRecognizer};
use skriuw_runtime::WorkspaceRuntime;
use skriuw_storage::{PendingImageText, StorageError, WorkspaceStorage};

use crate::maintenance::MaintenanceCoordinator;

const IDLE_DELAY: Duration = Duration::from_secs(15);
const BETWEEN_IMAGES: Duration = Duration::from_millis(500);

/// Opt-in text recognition for attached images (ADR-0094). The downloaded
/// models are the opt-in: without them nothing is read and nothing is stored.
pub(crate) struct ImageTextIndexer {
    models: OcrModelStore,
    // Held while storing text and while turning the feature off, so no text
    // lands after it was cleared.
    gate: Mutex<()>,
}

impl ImageTextIndexer {
    pub(crate) fn new(model_dir: PathBuf) -> Self {
        Self {
            models: OcrModelStore::new(model_dir),
            gate: Mutex::new(()),
        }
    }

    pub(crate) fn enabled(&self) -> bool {
        self.models.is_installed()
    }

    pub(crate) fn enable(&self) -> Result<(), String> {
        self.models.install().map_err(|error| error.to_string())
    }

    pub(crate) fn disable(&self, runtime: &WorkspaceRuntime) -> Result<(), String> {
        let _gate = self.gate.lock().unwrap_or_else(PoisonError::into_inner);
        self.models.remove().map_err(|error| error.to_string())?;
        run(runtime, |storage| storage.clear_image_text())
    }

    fn index_pending(&self, runtime: &WorkspaceRuntime, images: &ImageStore) -> Result<(), String> {
        let pending: Vec<PendingImageText> = run(runtime, |storage| storage.pending_image_text())?;
        let mut recognizer = None;
        for image in pending {
            if !self.enabled() {
                break;
            }
            let Ok(path) = images.blob_path(&image.content_hash, &image.mime_type) else {
                continue;
            };
            // A blob another device still has to deliver stays pending.
            if !path.is_file() {
                continue;
            }
            if recognizer.is_none() {
                recognizer =
                    Some(TextRecognizer::load(&self.models).map_err(|error| error.to_string())?);
            }
            let Some(engine) = recognizer.as_ref() else {
                break;
            };
            // An unreadable image is stored as empty text so it is not retried forever.
            let text = match catch_unwind(AssertUnwindSafe(|| engine.recognize(&path))) {
                Ok(Ok(text)) => text,
                Ok(Err(error)) => {
                    eprintln!("image text recognition failed: {error}");
                    String::new()
                }
                Err(_) => String::new(),
            };
            {
                let _gate = self.gate.lock().unwrap_or_else(PoisonError::into_inner);
                if !self.enabled() {
                    break;
                }
                run(runtime, move |storage| {
                    storage.save_image_text(&image.content_hash, &text)
                })?;
            }
            thread::sleep(BETWEEN_IMAGES);
        }
        Ok(())
    }
}

fn run<T: Send + 'static>(
    runtime: &WorkspaceRuntime,
    call: impl FnOnce(&dyn WorkspaceStorage) -> Result<T, StorageError> + Send + 'static,
) -> Result<T, String> {
    runtime
        .storage(call)
        .and_then(|completion| completion.wait())
        .map_err(|error| error.to_string())
}

/// How many attached images still wait to be read.
pub(crate) fn pending_count(runtime: &WorkspaceRuntime) -> Result<usize, String> {
    run(runtime, |storage| storage.pending_image_text()).map(|pending| pending.len())
}

/// Polls for new attachments on its own thread, away from editing and
/// navigation, and holds no model while there is nothing to read.
pub(crate) fn spawn_image_text_worker(
    indexer: Arc<ImageTextIndexer>,
    maintenance: Arc<MaintenanceCoordinator>,
    images: Arc<ImageStore>,
) {
    let spawned = thread::Builder::new()
        .name("skriuw-image-text".into())
        .spawn(move || {
            loop {
                thread::sleep(IDLE_DELAY);
                if !indexer.enabled() {
                    continue;
                }
                let Ok(runtime) = maintenance.runtime() else {
                    continue;
                };
                if let Err(error) = indexer.index_pending(&runtime, &images) {
                    eprintln!("image text indexing failed: {error}");
                }
            }
        });
    if let Err(error) = spawned {
        eprintln!("image text worker could not start: {error}");
    }
}
