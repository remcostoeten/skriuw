use std::{
    collections::BTreeSet,
    mem,
    sync::{
        Arc, Mutex,
        mpsc::{self, Receiver, Sender, TryRecvError},
    },
    thread::{self, JoinHandle},
};

use skriuw_domain::{
    CalendarEventDetail, OperationAck, SearchHit, SearchIndexStatus, WorkspaceDelta,
    WorkspaceOperationEnvelope, WorkspaceSnapshot, validate_operation_group,
};
use skriuw_storage::{
    Diagnostic, DiagnosticCategory, DiagnosticContext, NoteLockAccess, SearchIndexMaintenance,
    StorageError, WorkspaceStorage,
};
use thiserror::Error;

const MAX_SAVE_BATCH_REQUESTS: usize = 64;

#[derive(Debug, Error)]
pub enum RuntimeError {
    #[error("storage runtime is unavailable")]
    Unavailable,
    #[error("storage worker terminated abnormally")]
    WorkerFailure,
    #[error(transparent)]
    Storage(#[from] StorageError),
}

impl RuntimeError {
    #[must_use]
    pub fn diagnostic(&self) -> Diagnostic {
        match self {
            Self::Unavailable => Diagnostic::new(
                DiagnosticContext::Runtime,
                DiagnosticCategory::Unavailable,
                "storage runtime is unavailable",
            ),
            Self::WorkerFailure => Diagnostic::new(
                DiagnosticContext::Runtime,
                DiagnosticCategory::Internal,
                "storage worker terminated abnormally",
            ),
            Self::Storage(error) => error.diagnostic(DiagnosticContext::Runtime),
        }
    }
}

pub struct Completion<T> {
    receiver: Receiver<Result<T, StorageError>>,
}

impl<T> Completion<T> {
    pub fn wait(self) -> Result<T, RuntimeError> {
        self.receiver
            .recv()
            .map_err(|_| RuntimeError::Unavailable)?
            .map_err(RuntimeError::Storage)
    }
}

#[derive(Clone)]
pub struct WorkspaceRuntime {
    shared: Arc<RuntimeShared>,
}

impl WorkspaceRuntime {
    #[must_use]
    pub fn spawn(
        storage: impl WorkspaceStorage + SearchIndexMaintenance + NoteLockAccess + 'static,
    ) -> Self {
        let (sender, receiver) = mpsc::channel();
        let worker = thread::Builder::new()
            .name("skriuw-storage".into())
            .spawn(move || run(storage, receiver))
            .expect("storage runtime thread must start");
        Self {
            shared: Arc::new(RuntimeShared {
                sender: Mutex::new(Some(sender)),
                worker: Mutex::new(WorkerState::Running(worker)),
            }),
        }
    }

    pub fn bootstrap(&self) -> Result<Completion<WorkspaceSnapshot>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::Bootstrap { sender })?;
        Ok(Completion { receiver })
    }

    /// Content hashes of every attached image, ordered after every request
    /// submitted before it, so media cleanup never misses a queued attachment.
    pub fn referenced_image_hashes(&self) -> Result<Completion<BTreeSet<String>>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared
            .submit(Request::ReferencedImageHashes { sender })?;
        Ok(Completion { receiver })
    }

    /// The bootstrap snapshot already encoded as `WorkspaceSnapshot` JSON, for
    /// shells that hand it to a renderer without inspecting it.
    pub fn bootstrap_json(&self) -> Result<Completion<String>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::BootstrapJson { sender })?;
        Ok(Completion { receiver })
    }

    pub fn load_sidebar_expansion(&self) -> Result<Completion<Option<Vec<String>>>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared
            .submit(Request::LoadSidebarExpansion { sender })?;
        Ok(Completion { receiver })
    }

    pub fn save_sidebar_expansion(
        &self,
        folder_ids: Vec<String>,
    ) -> Result<Completion<()>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared
            .submit(Request::SaveSidebarExpansion { folder_ids, sender })?;
        Ok(Completion { receiver })
    }

    pub fn load_pane_layout(&self) -> Result<Completion<Option<String>>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::LoadPaneLayout { sender })?;
        Ok(Completion { receiver })
    }

    pub fn save_pane_layout(&self, layout_json: String) -> Result<Completion<()>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::SavePaneLayout {
            layout_json,
            sender,
        })?;
        Ok(Completion { receiver })
    }

    pub fn apply_operations(
        &self,
        operations: Vec<WorkspaceOperationEnvelope>,
    ) -> Result<Completion<OperationAck>, RuntimeError> {
        validate_operation_group(&operations)
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::Apply { operations, sender })?;
        Ok(Completion { receiver })
    }

    pub fn search(
        &self,
        query: impl Into<String>,
        limit: usize,
    ) -> Result<Completion<Vec<SearchHit>>, RuntimeError> {
        self.search_filtered(query, limit, None)
    }

    pub fn search_filtered(
        &self,
        query: impl Into<String>,
        limit: usize,
        note_ids: Option<Vec<String>>,
    ) -> Result<Completion<Vec<SearchHit>>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::Search {
            query: query.into(),
            note_ids,
            limit,
            sender,
        })?;
        Ok(Completion { receiver })
    }

    /// Reads the state of the rebuildable full-text projection. Serialized
    /// behind the same worker as every durable write, and never awaited on a
    /// navigation path.
    pub fn search_index_status(&self) -> Result<Completion<SearchIndexStatus>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::SearchIndexStatus { sender })?;
        Ok(Completion { receiver })
    }

    pub fn rebuild_search_index(&self) -> Result<Completion<SearchIndexStatus>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::RebuildSearchIndex { sender })?;
        Ok(Completion { receiver })
    }

    /// Runs one call against the rebuildable search projections on the storage
    /// thread. Never awaited on an editing or navigation path.
    pub fn search_projection<T: Send + 'static>(
        &self,
        call: impl FnOnce(&dyn SearchIndexMaintenance) -> Result<T, StorageError> + Send + 'static,
    ) -> Result<Completion<T>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::SearchProjection {
            run: Box::new(move |storage| {
                let _ = sender.send(call(storage));
            }),
        })?;
        Ok(Completion { receiver })
    }

    pub fn read_workspace_delta(
        &self,
        ids: Vec<String>,
    ) -> Result<Completion<WorkspaceDelta>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::ReadDelta { ids, sender })?;
        Ok(Completion { receiver })
    }

    pub fn read_calendar_range(
        &self,
        from: String,
        to: String,
        zone: String,
    ) -> Result<Completion<String>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::CalendarRange {
            from,
            to,
            zone,
            sender,
        })?;
        Ok(Completion { receiver })
    }

    pub fn read_calendar_event(
        &self,
        event_id: String,
    ) -> Result<Completion<Option<CalendarEventDetail>>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared
            .submit(Request::CalendarEvent { event_id, sender })?;
        Ok(Completion { receiver })
    }

    /// Runs one note-lock call on the storage thread, so key derivation and
    /// sealing never block the caller and always see the same connection the
    /// operations use.
    pub fn note_lock<T: Send + 'static>(
        &self,
        call: impl FnOnce(&dyn NoteLockAccess) -> Result<T, StorageError> + Send + 'static,
    ) -> Result<Completion<T>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::NoteLock {
            run: Box::new(move |storage| {
                let _ = sender.send(call(storage));
            }),
        })?;
        Ok(Completion { receiver })
    }

    /// Runs one storage call on the storage thread, for device-local state
    /// that has no request of its own, such as connected calendars.
    pub fn storage<T: Send + 'static>(
        &self,
        call: impl FnOnce(&dyn WorkspaceStorage) -> Result<T, StorageError> + Send + 'static,
    ) -> Result<Completion<T>, RuntimeError> {
        let (sender, receiver) = mpsc::channel();
        self.shared.submit(Request::Storage {
            run: Box::new(move |storage| {
                let _ = sender.send(call(storage));
            }),
        })?;
        Ok(Completion { receiver })
    }

    pub fn shutdown(&self) -> Result<(), RuntimeError> {
        self.shared.stop_accepting();
        self.shared.join_worker()
    }
}

struct RuntimeShared {
    sender: Mutex<Option<Sender<Request>>>,
    worker: Mutex<WorkerState>,
}

enum WorkerState {
    Running(JoinHandle<()>),
    Succeeded,
    Failed,
}

impl RuntimeShared {
    fn submit(&self, request: Request) -> Result<(), RuntimeError> {
        let sender = self.sender.lock().map_err(|_| RuntimeError::Unavailable)?;
        sender
            .as_ref()
            .ok_or(RuntimeError::Unavailable)?
            .send(request)
            .map_err(|_| RuntimeError::Unavailable)
    }

    fn stop_accepting(&self) {
        if let Ok(mut sender) = self.sender.lock() {
            sender.take();
        }
    }

    fn join_worker(&self) -> Result<(), RuntimeError> {
        let mut worker = self
            .worker
            .lock()
            .map_err(|_| RuntimeError::WorkerFailure)?;
        *worker = match mem::replace(&mut *worker, WorkerState::Failed) {
            WorkerState::Running(handle) => {
                if handle.join().is_ok() {
                    WorkerState::Succeeded
                } else {
                    WorkerState::Failed
                }
            }
            finished => finished,
        };
        match *worker {
            WorkerState::Succeeded => Ok(()),
            WorkerState::Running(_) | WorkerState::Failed => Err(RuntimeError::WorkerFailure),
        }
    }
}

impl Drop for RuntimeShared {
    fn drop(&mut self) {
        if let Ok(sender) = self.sender.get_mut() {
            sender.take();
        }
        if let Ok(worker) = self.worker.get_mut()
            && let WorkerState::Running(handle) = mem::replace(worker, WorkerState::Failed)
        {
            let _ = handle.join();
        }
    }
}

enum Request {
    Bootstrap {
        sender: Sender<Result<WorkspaceSnapshot, StorageError>>,
    },
    ReferencedImageHashes {
        sender: Sender<Result<BTreeSet<String>, StorageError>>,
    },
    BootstrapJson {
        sender: Sender<Result<String, StorageError>>,
    },
    LoadSidebarExpansion {
        sender: Sender<Result<Option<Vec<String>>, StorageError>>,
    },
    SaveSidebarExpansion {
        folder_ids: Vec<String>,
        sender: Sender<Result<(), StorageError>>,
    },
    LoadPaneLayout {
        sender: Sender<Result<Option<String>, StorageError>>,
    },
    SavePaneLayout {
        layout_json: String,
        sender: Sender<Result<(), StorageError>>,
    },
    Apply {
        operations: Vec<WorkspaceOperationEnvelope>,
        sender: Sender<Result<OperationAck, StorageError>>,
    },
    Search {
        note_ids: Option<Vec<String>>,
        query: String,
        limit: usize,
        sender: Sender<Result<Vec<SearchHit>, StorageError>>,
    },
    SearchIndexStatus {
        sender: Sender<Result<SearchIndexStatus, StorageError>>,
    },
    RebuildSearchIndex {
        sender: Sender<Result<SearchIndexStatus, StorageError>>,
    },
    ReadDelta {
        ids: Vec<String>,
        sender: Sender<Result<WorkspaceDelta, StorageError>>,
    },
    CalendarRange {
        from: String,
        to: String,
        zone: String,
        sender: Sender<Result<String, StorageError>>,
    },
    CalendarEvent {
        event_id: String,
        sender: Sender<Result<Option<CalendarEventDetail>, StorageError>>,
    },
    SearchProjection {
        run: SearchProjectionCall,
    },
    NoteLock {
        run: NoteLockCall,
    },
    Storage {
        run: StorageCall,
    },
}

type NoteLockCall = Box<dyn FnOnce(&dyn NoteLockAccess) + Send>;
type SearchProjectionCall = Box<dyn FnOnce(&dyn SearchIndexMaintenance) + Send>;
type StorageCall = Box<dyn FnOnce(&dyn WorkspaceStorage) + Send>;

fn run(
    storage: impl WorkspaceStorage + SearchIndexMaintenance + NoteLockAccess,
    receiver: Receiver<Request>,
) {
    let mut pending = None;
    loop {
        let request = match pending.take() {
            Some(request) => request,
            None => match receiver.recv() {
                Ok(request) => request,
                Err(_) => break,
            },
        };
        match request {
            Request::Bootstrap { sender } => {
                let _ = sender.send(storage.bootstrap());
            }
            Request::ReferencedImageHashes { sender } => {
                let _ = sender.send(storage.referenced_image_hashes());
            }
            Request::BootstrapJson { sender } => {
                let _ = sender.send(storage.bootstrap_json());
            }
            Request::LoadSidebarExpansion { sender } => {
                let _ = sender.send(storage.load_sidebar_expansion());
            }
            Request::SaveSidebarExpansion { folder_ids, sender } => {
                let _ = sender.send(storage.save_sidebar_expansion(&folder_ids));
            }
            Request::LoadPaneLayout { sender } => {
                let _ = sender.send(storage.load_pane_layout());
            }
            Request::SavePaneLayout {
                layout_json,
                sender,
            } => {
                let _ = sender.send(storage.save_pane_layout(&layout_json));
            }
            Request::Apply { operations, sender } if is_save_only(&operations) => {
                let mut batches = vec![operations];
                let mut senders = vec![sender];
                while batches.len() < MAX_SAVE_BATCH_REQUESTS {
                    match receiver.try_recv() {
                        Ok(Request::Apply { operations, sender }) if is_save_only(&operations) => {
                            batches.push(operations);
                            senders.push(sender);
                        }
                        Ok(request) => {
                            pending = Some(request);
                            break;
                        }
                        Err(TryRecvError::Empty | TryRecvError::Disconnected) => break,
                    }
                }
                send_batch_results(storage.apply_operation_batches(&batches), senders);
            }
            Request::Apply { operations, sender } => {
                let _ = sender.send(storage.apply_operations(&operations));
            }
            Request::Search {
                note_ids,
                query,
                limit,
                sender,
            } => {
                let _ = sender.send(storage.search_filtered(&query, limit, note_ids.as_deref()));
            }
            Request::SearchIndexStatus { sender } => {
                let _ = sender.send(storage.search_index_status());
            }
            Request::RebuildSearchIndex { sender } => {
                let _ = sender.send(storage.rebuild_search_index());
            }
            Request::ReadDelta { ids, sender } => {
                let _ = sender.send(storage.read_workspace_delta(&ids));
            }
            Request::CalendarRange {
                from,
                to,
                zone,
                sender,
            } => {
                let _ = sender.send(storage.read_calendar_range_json(&from, &to, &zone));
            }
            Request::CalendarEvent { event_id, sender } => {
                let _ = sender.send(storage.read_calendar_event(&event_id));
            }
            Request::SearchProjection { run } => run(&storage),
            Request::NoteLock { run } => run(&storage),
            Request::Storage { run } => run(&storage),
        }
    }
}

fn is_save_only(operations: &[WorkspaceOperationEnvelope]) -> bool {
    !operations.is_empty()
        && operations.iter().all(|envelope| {
            matches!(
                envelope.operation,
                skriuw_domain::WorkspaceOperation::SaveDocument { .. }
            )
        })
}

fn send_batch_results(
    results: Result<Vec<Result<OperationAck, StorageError>>, StorageError>,
    senders: Vec<Sender<Result<OperationAck, StorageError>>>,
) {
    match results {
        Ok(results) if results.len() == senders.len() => {
            for (sender, result) in senders.into_iter().zip(results) {
                let _ = sender.send(result);
            }
        }
        Ok(_) => {
            let error = StorageError::Backend(
                "storage adapter returned the wrong number of batch results".into(),
            );
            for sender in senders {
                let _ = sender.send(Err(error.clone()));
            }
        }
        Err(error) => {
            for sender in senders {
                let _ = sender.send(Err(error.clone()));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::{
        sync::{
            Arc, Barrier, Mutex,
            atomic::{AtomicBool, AtomicUsize, Ordering},
            mpsc::{self, Receiver, Sender},
        },
        thread,
        time::Duration,
    };

    use serde_json::json;
    use skriuw_domain::{
        EntityRevision, NodePlacement, OperationAck, SearchHit, WorkspaceDelta, WorkspaceOperation,
        WorkspaceOperationEnvelope, WorkspaceSnapshot,
    };
    use skriuw_sqlite::SqliteWorkspace;
    use skriuw_storage::{
        DiagnosticCategory, DiagnosticContext, NoteLockAccess, SearchIndexMaintenance,
        StorageError, WorkspaceStorage,
    };

    use super::{RuntimeError, WorkspaceRuntime};

    fn op(operation: WorkspaceOperation) -> WorkspaceOperationEnvelope {
        WorkspaceOperationEnvelope::v1(operation)
    }

    fn create_note(id: &str, title: &str) -> WorkspaceOperationEnvelope {
        op(WorkspaceOperation::CreateNote {
            id: id.into(),
            title: title.into(),
            placement: NodePlacement::last(None),
            document_json: json!({"type": "doc", "content": []}),
            markdown: title.into(),
            at: 1,
        })
    }

    fn save_document(note_id: &str, expected_revision: i64) -> WorkspaceOperationEnvelope {
        op(WorkspaceOperation::SaveDocument {
            note_id: note_id.into(),
            document_json: json!({"type": "doc", "revision": expected_revision + 1}),
            markdown: format!("revision {}", expected_revision + 1),
            word_count: 2,
            expected_revision,
            at: expected_revision + 1,
        })
    }

    fn sqlite_runtime() -> WorkspaceRuntime {
        WorkspaceRuntime::spawn(SqliteWorkspace::open_in_memory().expect("open database"))
    }

    #[test]
    fn preserves_fifo_request_order() {
        let runtime = sqlite_runtime();
        let create = runtime
            .apply_operations(vec![create_note("note-1", "Original")])
            .expect("submit create");
        let rename = runtime
            .apply_operations(vec![op(WorkspaceOperation::RenameNode {
                id: "note-1".into(),
                title: "Renamed".into(),
                at: 2,
            })])
            .expect("submit rename");

        rename.wait().expect("rename after create");
        create.wait().expect("create note");
        let snapshot = runtime
            .bootstrap()
            .expect("submit bootstrap")
            .wait()
            .expect("bootstrap");

        assert_eq!(snapshot.nodes[0].title, "Renamed");
    }

    #[test]
    fn continues_after_failed_request() {
        let runtime = sqlite_runtime();
        runtime
            .apply_operations(vec![op(WorkspaceOperation::RenameNode {
                id: "missing".into(),
                title: "Nope".into(),
                at: 1,
            })])
            .expect("submit invalid rename")
            .wait()
            .expect_err("missing note");

        runtime
            .apply_operations(vec![create_note("note-1", "Recovered")])
            .expect("submit create")
            .wait()
            .expect("create after failure");
        let snapshot = runtime
            .bootstrap()
            .expect("submit bootstrap")
            .wait()
            .expect("bootstrap");

        assert_eq!(snapshot.nodes[0].title, "Recovered");
    }

    #[test]
    fn serializes_concurrent_callers() {
        let active = Arc::new(AtomicUsize::new(0));
        let maximum = Arc::new(AtomicUsize::new(0));
        let calls = Arc::new(Mutex::new(Vec::new()));
        let runtime = WorkspaceRuntime::spawn(ProbeStorage {
            active: Arc::clone(&active),
            maximum: Arc::clone(&maximum),
            calls: Arc::clone(&calls),
        });
        let barrier = Arc::new(Barrier::new(9));
        let mut threads = Vec::new();

        for index in 0..8 {
            let runtime = runtime.clone();
            let barrier = Arc::clone(&barrier);
            threads.push(thread::spawn(move || {
                barrier.wait();
                runtime
                    .search(index.to_string(), 1)
                    .expect("submit search")
                    .wait()
                    .expect("search");
            }));
        }

        barrier.wait();
        for thread in threads {
            thread.join().expect("caller thread");
        }

        assert_eq!(maximum.load(Ordering::SeqCst), 1);
        assert_eq!(calls.lock().expect("calls lock").len(), 8);
    }

    #[test]
    fn drains_accepted_requests_before_shutdown_returns() {
        let (started, started_signals) = mpsc::channel();
        let (permits, permit_signals) = mpsc::channel();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let runtime = WorkspaceRuntime::spawn(GateStorage {
            started,
            permits: Mutex::new(permit_signals),
            calls: Arc::clone(&calls),
        });

        let first = runtime.search("first", 1).expect("submit first");
        started_signals.recv().expect("first started");
        let second = runtime.search("second", 1).expect("submit second");
        let third = runtime.search("third", 1).expect("submit third");

        let shutdown = {
            let runtime = runtime.clone();
            thread::spawn(move || runtime.shutdown())
        };
        for _ in 0..3 {
            permits.send(()).expect("send permit");
        }

        shutdown
            .join()
            .expect("shutdown thread")
            .expect("shutdown drains queue");
        first.wait().expect("first completion");
        second.wait().expect("second completion");
        third.wait().expect("third completion");
        assert_eq!(
            *calls.lock().expect("calls lock"),
            vec![
                "first".to_string(),
                "second".to_string(),
                "third".to_string()
            ]
        );
        assert!(matches!(
            runtime.search("late", 1),
            Err(RuntimeError::Unavailable)
        ));
    }

    #[test]
    fn rejects_new_submissions_after_shutdown() {
        let runtime = sqlite_runtime();
        runtime.shutdown().expect("shutdown");

        assert!(matches!(
            runtime.apply_operations(vec![create_note("note-1", "Rejected")]),
            Err(RuntimeError::Unavailable)
        ));
        assert!(matches!(
            runtime.bootstrap(),
            Err(RuntimeError::Unavailable)
        ));
        assert!(matches!(
            runtime.search("query", 1),
            Err(RuntimeError::Unavailable)
        ));
    }

    #[test]
    fn clones_share_shutdown_state() {
        let runtime = sqlite_runtime();
        let clone = runtime.clone();

        clone.shutdown().expect("shutdown through clone");

        assert!(matches!(
            runtime.search("query", 1),
            Err(RuntimeError::Unavailable)
        ));
        runtime.shutdown().expect("repeated shutdown on original");
        clone.shutdown().expect("repeated shutdown on clone");
    }

    #[test]
    fn concurrent_shutdowns_join_worker_once() {
        let (started, started_signals) = mpsc::channel();
        let (permits, permit_signals) = mpsc::channel();
        let runtime = WorkspaceRuntime::spawn(GateStorage {
            started,
            permits: Mutex::new(permit_signals),
            calls: Arc::new(Mutex::new(Vec::new())),
        });

        let pending = runtime.search("busy", 1).expect("submit busy search");
        started_signals.recv().expect("busy search started");

        let mut shutdowns = Vec::new();
        for _ in 0..4 {
            let runtime = runtime.clone();
            shutdowns.push(thread::spawn(move || runtime.shutdown()));
        }
        permits.send(()).expect("send permit");

        for shutdown in shutdowns {
            shutdown
                .join()
                .expect("shutdown thread")
                .expect("concurrent shutdown");
        }
        pending.wait().expect("pending completion resolves");
    }

    #[test]
    fn final_drop_joins_worker() {
        let dropped = Arc::new(AtomicBool::new(false));
        let runtime = WorkspaceRuntime::spawn(DropProbeStorage {
            dropped: Arc::clone(&dropped),
        });
        let clone = runtime.clone();

        drop(runtime);
        assert!(!dropped.load(Ordering::SeqCst));

        drop(clone);
        assert!(dropped.load(Ordering::SeqCst));
    }

    #[test]
    fn surfaces_worker_panic_as_runtime_error() {
        let runtime = WorkspaceRuntime::spawn(PanickingStorage);

        let completion = runtime.search("boom", 1).expect("submit search");
        assert!(matches!(completion.wait(), Err(RuntimeError::Unavailable)));
        assert!(matches!(
            runtime.shutdown(),
            Err(RuntimeError::WorkerFailure)
        ));
        assert!(matches!(
            runtime.shutdown(),
            Err(RuntimeError::WorkerFailure)
        ));
    }

    #[test]
    fn maps_runtime_failures_to_stable_diagnostics() {
        let unavailable = RuntimeError::Unavailable.diagnostic();
        let worker = RuntimeError::WorkerFailure.diagnostic();
        let storage =
            RuntimeError::Storage(StorageError::Backend("private detail".into())).diagnostic();

        assert_eq!(unavailable.context, DiagnosticContext::Runtime);
        assert_eq!(unavailable.category, DiagnosticCategory::Unavailable);
        assert_eq!(worker.category, DiagnosticCategory::Internal);
        assert_eq!(storage.category, DiagnosticCategory::Backend);
        assert_eq!(storage.message(), "storage backend failed");
        assert!(!storage.to_string().contains("private detail"));
    }

    #[test]
    fn batches_queued_saves_and_drains_them_during_shutdown() {
        let (started, started_signals) = mpsc::channel();
        let (release, release_signals) = mpsc::channel();
        let batch_sizes = Arc::new(Mutex::new(Vec::new()));
        let events = Arc::new(Mutex::new(Vec::new()));
        let runtime = WorkspaceRuntime::spawn(BatchProbeStorage {
            gate_started: started,
            gate_release: Mutex::new(release_signals),
            batch_sizes: Arc::clone(&batch_sizes),
            events: Arc::clone(&events),
        });
        let gate = runtime.search("gate", 1).expect("submit gate");
        started_signals.recv().expect("gate started");
        let saves = (1..=3)
            .map(|revision| {
                runtime
                    .apply_operations(vec![save_document("note-1", revision)])
                    .expect("submit save")
            })
            .collect::<Vec<_>>();
        let shutdown = {
            let runtime = runtime.clone();
            thread::spawn(move || runtime.shutdown())
        };

        release.send(()).expect("release gate");
        gate.wait().expect("gate completion");
        for (index, save) in saves.into_iter().enumerate() {
            let acknowledgement = save.wait().expect("save completion");
            assert_eq!(
                acknowledgement.revisions[0].revision,
                i64::try_from(index).expect("revision index") + 2
            );
        }
        shutdown.join().expect("shutdown thread").expect("shutdown");

        assert_eq!(*batch_sizes.lock().expect("batch sizes"), [3]);
        assert_eq!(*events.lock().expect("events"), ["search:gate", "batch:3"]);
    }

    #[test]
    fn non_save_request_is_a_fifo_batch_barrier() {
        let (started, started_signals) = mpsc::channel();
        let (release, release_signals) = mpsc::channel();
        let batch_sizes = Arc::new(Mutex::new(Vec::new()));
        let events = Arc::new(Mutex::new(Vec::new()));
        let runtime = WorkspaceRuntime::spawn(BatchProbeStorage {
            gate_started: started,
            gate_release: Mutex::new(release_signals),
            batch_sizes: Arc::clone(&batch_sizes),
            events: Arc::clone(&events),
        });
        let gate = runtime.search("gate", 1).expect("submit gate");
        started_signals.recv().expect("gate started");
        let first = runtime
            .apply_operations(vec![save_document("note-1", 1)])
            .expect("submit first save");
        let barrier = runtime.search("barrier", 1).expect("submit barrier");
        let second = runtime
            .apply_operations(vec![save_document("note-1", 2)])
            .expect("submit second save");

        release.send(()).expect("release gate");
        gate.wait().expect("gate completion");
        first.wait().expect("first save");
        barrier.wait().expect("barrier search");
        second.wait().expect("second save");
        runtime.shutdown().expect("shutdown");

        assert_eq!(*batch_sizes.lock().expect("batch sizes"), [1, 1]);
        assert_eq!(
            *events.lock().expect("events"),
            ["search:gate", "batch:1", "search:barrier", "batch:1"]
        );
    }

    #[test]
    fn caps_each_save_batch_without_reordering_completions() {
        let (started, started_signals) = mpsc::channel();
        let (release, release_signals) = mpsc::channel();
        let batch_sizes = Arc::new(Mutex::new(Vec::new()));
        let events = Arc::new(Mutex::new(Vec::new()));
        let runtime = WorkspaceRuntime::spawn(BatchProbeStorage {
            gate_started: started,
            gate_release: Mutex::new(release_signals),
            batch_sizes: Arc::clone(&batch_sizes),
            events,
        });
        let gate = runtime.search("gate", 1).expect("submit gate");
        started_signals.recv().expect("gate started");
        let saves = (1..=70)
            .map(|revision| {
                runtime
                    .apply_operations(vec![save_document("note-1", revision)])
                    .expect("submit save")
            })
            .collect::<Vec<_>>();

        release.send(()).expect("release gate");
        gate.wait().expect("gate completion");
        for (index, save) in saves.into_iter().enumerate() {
            assert_eq!(
                save.wait().expect("save completion").revisions[0].revision,
                i64::try_from(index).expect("revision index") + 2
            );
        }
        runtime.shutdown().expect("shutdown");

        assert_eq!(*batch_sizes.lock().expect("batch sizes"), [64, 6]);
    }

    struct ProbeStorage {
        active: Arc<AtomicUsize>,
        maximum: Arc<AtomicUsize>,
        calls: Arc<Mutex<Vec<String>>>,
    }

    impl SearchIndexMaintenance for ProbeStorage {}
    impl NoteLockAccess for ProbeStorage {}

    impl WorkspaceStorage for ProbeStorage {
        fn read_workspace_delta(&self, _ids: &[String]) -> Result<WorkspaceDelta, StorageError> {
            unreachable!()
        }

        fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError> {
            unreachable!()
        }

        fn apply_operations(
            &self,
            _operations: &[WorkspaceOperationEnvelope],
        ) -> Result<OperationAck, StorageError> {
            unreachable!()
        }

        fn search(&self, query: &str, _limit: usize) -> Result<Vec<SearchHit>, StorageError> {
            let active = self.active.fetch_add(1, Ordering::SeqCst) + 1;
            self.maximum.fetch_max(active, Ordering::SeqCst);
            thread::sleep(Duration::from_millis(2));
            self.calls.lock().expect("calls lock").push(query.into());
            self.active.fetch_sub(1, Ordering::SeqCst);
            Ok(Vec::new())
        }
    }

    struct GateStorage {
        started: Sender<String>,
        permits: Mutex<Receiver<()>>,
        calls: Arc<Mutex<Vec<String>>>,
    }

    impl SearchIndexMaintenance for GateStorage {}
    impl NoteLockAccess for GateStorage {}

    impl WorkspaceStorage for GateStorage {
        fn read_workspace_delta(&self, _ids: &[String]) -> Result<WorkspaceDelta, StorageError> {
            unreachable!()
        }

        fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError> {
            unreachable!()
        }

        fn apply_operations(
            &self,
            _operations: &[WorkspaceOperationEnvelope],
        ) -> Result<OperationAck, StorageError> {
            unreachable!()
        }

        fn search(&self, query: &str, _limit: usize) -> Result<Vec<SearchHit>, StorageError> {
            self.started.send(query.into()).expect("report start");
            self.permits
                .lock()
                .expect("permits lock")
                .recv()
                .expect("receive permit");
            self.calls.lock().expect("calls lock").push(query.into());
            Ok(Vec::new())
        }
    }

    struct DropProbeStorage {
        dropped: Arc<AtomicBool>,
    }

    impl Drop for DropProbeStorage {
        fn drop(&mut self) {
            self.dropped.store(true, Ordering::SeqCst);
        }
    }

    impl SearchIndexMaintenance for DropProbeStorage {}
    impl NoteLockAccess for DropProbeStorage {}

    impl WorkspaceStorage for DropProbeStorage {
        fn read_workspace_delta(&self, _ids: &[String]) -> Result<WorkspaceDelta, StorageError> {
            unreachable!()
        }

        fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError> {
            unreachable!()
        }

        fn apply_operations(
            &self,
            _operations: &[WorkspaceOperationEnvelope],
        ) -> Result<OperationAck, StorageError> {
            unreachable!()
        }

        fn search(&self, _query: &str, _limit: usize) -> Result<Vec<SearchHit>, StorageError> {
            unreachable!()
        }
    }

    struct PanickingStorage;

    impl SearchIndexMaintenance for PanickingStorage {}
    impl NoteLockAccess for PanickingStorage {}

    impl WorkspaceStorage for PanickingStorage {
        fn read_workspace_delta(&self, _ids: &[String]) -> Result<WorkspaceDelta, StorageError> {
            unreachable!()
        }

        fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError> {
            unreachable!()
        }

        fn apply_operations(
            &self,
            _operations: &[WorkspaceOperationEnvelope],
        ) -> Result<OperationAck, StorageError> {
            unreachable!()
        }

        fn search(&self, _query: &str, _limit: usize) -> Result<Vec<SearchHit>, StorageError> {
            panic!("expected storage panic")
        }
    }

    struct BatchProbeStorage {
        gate_started: Sender<()>,
        gate_release: Mutex<Receiver<()>>,
        batch_sizes: Arc<Mutex<Vec<usize>>>,
        events: Arc<Mutex<Vec<String>>>,
    }

    impl SearchIndexMaintenance for BatchProbeStorage {}
    impl NoteLockAccess for BatchProbeStorage {}

    impl WorkspaceStorage for BatchProbeStorage {
        fn read_workspace_delta(&self, _ids: &[String]) -> Result<WorkspaceDelta, StorageError> {
            unreachable!()
        }

        fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError> {
            unreachable!()
        }

        fn apply_operations(
            &self,
            operations: &[WorkspaceOperationEnvelope],
        ) -> Result<OperationAck, StorageError> {
            self.events.lock().expect("events").push("apply".into());
            Ok(save_acknowledgement(operations))
        }

        fn apply_operation_batches(
            &self,
            batches: &[Vec<WorkspaceOperationEnvelope>],
        ) -> Result<Vec<Result<OperationAck, StorageError>>, StorageError> {
            self.batch_sizes
                .lock()
                .expect("batch sizes")
                .push(batches.len());
            self.events
                .lock()
                .expect("events")
                .push(format!("batch:{}", batches.len()));
            Ok(batches
                .iter()
                .map(|operations| Ok(save_acknowledgement(operations)))
                .collect())
        }

        fn search(&self, query: &str, _limit: usize) -> Result<Vec<SearchHit>, StorageError> {
            if query == "gate" {
                self.gate_started.send(()).expect("report gate");
                self.gate_release
                    .lock()
                    .expect("gate release")
                    .recv()
                    .expect("receive gate release");
            }
            self.events
                .lock()
                .expect("events")
                .push(format!("search:{query}"));
            Ok(Vec::new())
        }
    }

    fn save_acknowledgement(operations: &[WorkspaceOperationEnvelope]) -> OperationAck {
        let revisions = operations
            .iter()
            .filter_map(|envelope| match &envelope.operation {
                WorkspaceOperation::SaveDocument {
                    note_id,
                    expected_revision,
                    ..
                } => Some(EntityRevision {
                    id: note_id.clone(),
                    revision: expected_revision + 1,
                }),
                _ => None,
            })
            .collect();
        OperationAck {
            applied: operations.len(),
            revisions,
            rank_changes: Vec::new(),
        }
    }
}
