//! The background indexer and query path of semantic search (ADR-0091). Off
//! until a person turns it on, local to this machine, and never on a path a
//! save or a navigation waits for.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
    },
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use skriuw_ai_ollama::{OllamaRuntime, is_cloud_model};
use skriuw_domain::{EmbeddedChunk, SearchHit, embedding_chunks, normalize_embedding};
use skriuw_storage::{SearchIndexMaintenance, StorageError};
use tauri::State;

use crate::maintenance::MaintenanceCoordinator;

const CONFIG_FILE: &str = "semantic-search.json";
const DEFAULT_MODEL: &str = "nomic-embed-text";
const BATCH_NOTES: usize = 4;
const IDLE_WAIT: Duration = Duration::from_secs(60);
const NOTE_PAUSE: Duration = Duration::from_millis(50);
const MAX_QUERY_BYTES: usize = 2_000;
const MAX_HITS: usize = 20;
const MAX_MODEL_BYTES: usize = 128;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct SemanticConfig {
    enabled: bool,
    model: String,
}

impl Default for SemanticConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            model: DEFAULT_MODEL.into(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SemanticStatus {
    enabled: bool,
    model: String,
    indexed: u32,
    total: u32,
    indexing: bool,
    problem: Option<String>,
}

pub(crate) struct SemanticIndexer {
    ollama: Arc<OllamaRuntime>,
    maintenance: Arc<MaintenanceCoordinator>,
    config_path: PathBuf,
    config: Mutex<SemanticConfig>,
    /// Held while rows are written or cleared, so a pass that was running when
    /// the setting changed cannot write after the clear.
    writes: Mutex<()>,
    wake: Sender<()>,
    indexing: AtomicBool,
    problem: Mutex<Option<String>>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Nomic models are trained to tell stored text from questions by a prefix.
fn prefixed(model: &str, task: &str, text: &str) -> String {
    if model.starts_with("nomic-embed") {
        format!("{task}: {text}")
    } else {
        text.to_owned()
    }
}

impl SemanticIndexer {
    pub(crate) fn start(
        ollama: Arc<OllamaRuntime>,
        maintenance: Arc<MaintenanceCoordinator>,
        app_data_dir: &Path,
    ) -> Arc<Self> {
        let config_path = app_data_dir.join(CONFIG_FILE);
        let config = fs::read_to_string(&config_path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let (wake, woken) = mpsc::channel();
        let indexer = Arc::new(Self {
            ollama,
            maintenance,
            config_path,
            config: Mutex::new(config),
            writes: Mutex::new(()),
            wake,
            indexing: AtomicBool::new(false),
            problem: Mutex::new(None),
        });
        let worker = Arc::clone(&indexer);
        let spawned = thread::Builder::new()
            .name("skriuw-semantic-index".into())
            .spawn(move || worker.run(&woken));
        if let Err(error) = spawned {
            eprintln!("semantic indexer could not start: {error}");
        }
        indexer
    }

    fn run(&self, woken: &Receiver<()>) {
        loop {
            match woken.recv_timeout(IDLE_WAIT) {
                Ok(()) | Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            while woken.try_recv().is_ok() {}
            self.indexing.store(true, Ordering::SeqCst);
            let outcome = self.pass();
            self.indexing.store(false, Ordering::SeqCst);
            *locked(&self.problem) = outcome.err();
        }
    }

    fn config(&self) -> SemanticConfig {
        locked(&self.config).clone()
    }

    fn storage<T: Send + 'static>(
        &self,
        call: impl FnOnce(&dyn SearchIndexMaintenance) -> Result<T, StorageError> + Send + 'static,
    ) -> Result<T, String> {
        self.maintenance
            .runtime()
            .map_err(|error| error.to_string())?
            .search_projection(call)
            .map_err(|error| error.to_string())?
            .wait()
            .map_err(|error| error.to_string())
    }

    fn pass(&self) -> Result<(), String> {
        let config = self.config();
        if !config.enabled {
            return Ok(());
        }
        loop {
            let model = config.model.clone();
            let pending =
                self.storage(move |storage| storage.notes_awaiting_embedding(&model, BATCH_NOTES))?;
            let mut stored = 0;
            for source in pending {
                if self.config() != config {
                    return Ok(());
                }
                let chunks = embedding_chunks(&source.title, &source.text);
                let inputs: Vec<String> = chunks
                    .iter()
                    .map(|chunk| prefixed(&config.model, "search_document", &chunk.input))
                    .collect();
                let vectors = self
                    .ollama
                    .embed(&config.model, &inputs)
                    .map_err(|error| error.message)?;
                let embedded = chunks
                    .into_iter()
                    .zip(vectors)
                    .map(|(chunk, vector)| {
                        normalize_embedding(vector)
                            .map(|vector| EmbeddedChunk {
                                snippet: chunk.snippet,
                                vector,
                            })
                            .ok_or_else(|| "The model returned an unusable embedding".to_owned())
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                let writes = locked(&self.writes);
                if self.config() != config {
                    return Ok(());
                }
                let model = config.model.clone();
                if self.storage(move |storage| {
                    storage.store_note_embeddings(&model, &source, &embedded)
                })? {
                    stored += 1;
                }
                drop(writes);
                thread::sleep(NOTE_PAUSE);
            }
            // Nothing pending, or everything changed under the pass: wait for
            // the next wake instead of spinning.
            if stored == 0 {
                return Ok(());
            }
        }
    }

    fn status(&self) -> Result<SemanticStatus, String> {
        let config = self.config();
        let model = config.model.clone();
        let coverage = self.storage(move |storage| storage.semantic_coverage(&model))?;
        Ok(SemanticStatus {
            enabled: config.enabled,
            model: config.model,
            indexed: coverage.indexed,
            total: coverage.total,
            indexing: self.indexing.load(Ordering::SeqCst),
            problem: locked(&self.problem).clone(),
        })
    }

    /// Stores the setting and drops every vector when it turns off or the
    /// model changes, so nothing derived outlives the choice.
    fn configure(&self, next: SemanticConfig) -> Result<(), String> {
        let _writes = locked(&self.writes);
        let previous = self.config();
        if let Some(directory) = self.config_path.parent() {
            fs::create_dir_all(directory).map_err(|error| error.to_string())?;
        }
        let text = serde_json::to_string(&next).map_err(|error| error.to_string())?;
        fs::write(&self.config_path, text).map_err(|error| error.to_string())?;
        let clear = !next.enabled || next.model != previous.model;
        *locked(&self.config) = next;
        *locked(&self.problem) = None;
        if clear {
            self.storage(|storage| storage.clear_note_embeddings())?;
        }
        self.request_pass();
        Ok(())
    }

    fn rebuild(&self) -> Result<(), String> {
        {
            let _writes = locked(&self.writes);
            self.storage(|storage| storage.clear_note_embeddings())?;
        }
        self.request_pass();
        Ok(())
    }

    fn request_pass(&self) {
        if self.wake.send(()).is_err() {
            eprintln!("semantic indexer is not running");
        }
    }

    fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, String> {
        let config = self.config();
        let query = query.trim();
        if !config.enabled || query.is_empty() || query.len() > MAX_QUERY_BYTES {
            return Ok(Vec::new());
        }
        let input = prefixed(&config.model, "search_query", query);
        let vector = self
            .ollama
            .embed(&config.model, &[input])
            .map_err(|error| error.message)?
            .into_iter()
            .next()
            .and_then(normalize_embedding)
            .ok_or_else(|| "The model returned an unusable embedding".to_owned())?;
        let model = config.model;
        let limit = limit.min(MAX_HITS);
        // Edits since the last pass are picked up after this answer.
        self.request_pass();
        self.storage(move |storage| storage.nearest_notes(&model, &vector, limit))
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn semantic_search_status(
    indexer: State<'_, Arc<SemanticIndexer>>,
) -> Result<SemanticStatus, String> {
    let indexer = Arc::clone(&indexer);
    blocking(move || indexer.status()).await
}

#[tauri::command]
pub(crate) async fn configure_semantic_search(
    enabled: bool,
    model: String,
    indexer: State<'_, Arc<SemanticIndexer>>,
) -> Result<SemanticStatus, String> {
    let model = model.trim().to_owned();
    if model.is_empty() || model.len() > MAX_MODEL_BYTES {
        return Err("Enter the name of an Ollama embedding model.".into());
    }
    if is_cloud_model(&model) {
        return Err("Choose a model that runs on this machine, not an Ollama cloud model.".into());
    }
    let indexer = Arc::clone(&indexer);
    blocking(move || {
        indexer.configure(SemanticConfig { enabled, model })?;
        indexer.status()
    })
    .await
}

#[tauri::command]
pub(crate) async fn rebuild_semantic_index(
    indexer: State<'_, Arc<SemanticIndexer>>,
) -> Result<SemanticStatus, String> {
    let indexer = Arc::clone(&indexer);
    blocking(move || {
        indexer.rebuild()?;
        indexer.status()
    })
    .await
}

#[tauri::command]
pub(crate) async fn semantic_search(
    query: String,
    limit: usize,
    indexer: State<'_, Arc<SemanticIndexer>>,
) -> Result<Vec<SearchHit>, String> {
    let indexer = Arc::clone(&indexer);
    blocking(move || indexer.search(&query, limit)).await
}
