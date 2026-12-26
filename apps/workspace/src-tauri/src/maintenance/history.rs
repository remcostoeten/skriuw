//! The background drain that materializes history revisions.

use skriuw_domain::HistoryHeader;
use skriuw_history::{HistoryWorkResult, HistoryWorker};
use skriuw_history_git::GitHistoryMaterializer;
use skriuw_sqlite::SqliteWorkspace;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const HISTORY_DRAIN_WORKER_ID: &str = "desktop-history-drain";

pub(super) const HISTORY_DRAIN_START_DELAY: Duration = Duration::from_secs(5);

pub(super) const HISTORY_DRAIN_MIN_IDLE_DELAY: Duration = Duration::from_millis(250);

pub(super) const HISTORY_DRAIN_MAX_IDLE_DELAY: Duration = Duration::from_secs(30);

const HISTORY_DRAIN_LEASE_MS: i64 = 30_000;

const HISTORY_PACK_INTERVAL: Duration = Duration::from_secs(10 * 60);

const HISTORY_PACK_THRESHOLD: usize = 1_024;

const HISTORY_DRAIN_BATCH_ITEMS: usize = 64;

pub(super) type HistoryPublisher = Arc<dyn Fn(HistoryHeader) + Send + Sync>;

pub(crate) type HistoryFailureObserver = Arc<dyn Fn() + Send + Sync>;

pub(crate) fn process_history_batch<F>(stop: &AtomicBool, mut process: F) -> bool
where
    F: FnMut() -> bool,
{
    let mut idle = false;
    for _ in 0..HISTORY_DRAIN_BATCH_ITEMS {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        if !process() {
            idle = true;
            break;
        }
    }
    idle
}

/// Wakes an idle history drain before its sleep ends, for example when sync
/// applied remote revisions that are claimable at once.
#[derive(Default)]
pub struct HistoryWake {
    pending: Mutex<bool>,
    signal: Condvar,
}

impl HistoryWake {
    pub fn notify(&self) {
        if let Ok(mut pending) = self.pending.lock() {
            *pending = true;
        }
        self.signal.notify_all();
    }

    pub(super) fn wait(&self, stop: &AtomicBool, timeout: Duration) {
        let Ok(pending) = self.pending.lock() else {
            thread::sleep(timeout.min(HISTORY_DRAIN_MIN_IDLE_DELAY));
            return;
        };
        if let Ok((mut pending, _)) = self.signal.wait_timeout_while(pending, timeout, |pending| {
            !*pending && !stop.load(Ordering::Relaxed)
        }) {
            *pending = false;
        }
    }
}

pub(crate) fn history_idle_delay(next_claim_at: Option<i64>, now: i64) -> Duration {
    match next_claim_at {
        Some(at) if at > now => Duration::from_millis(at.saturating_sub(now) as u64)
            .clamp(HISTORY_DRAIN_MIN_IDLE_DELAY, HISTORY_DRAIN_MAX_IDLE_DELAY),
        Some(_) => HISTORY_DRAIN_MIN_IDLE_DELAY,
        None => HISTORY_DRAIN_MAX_IDLE_DELAY,
    }
}

pub struct HistoryDrainHandle {
    stop: Arc<AtomicBool>,
    wake: Arc<HistoryWake>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl HistoryDrainHandle {
    pub fn shutdown(&self) {
        self.stop.store(true, Ordering::Relaxed);
        self.wake.notify();
        if let Ok(mut guard) = self.worker.lock()
            && let Some(handle) = guard.take()
        {
            let _ = handle.join();
        }
    }
}

#[cfg(test)]
pub fn spawn_history_drain(
    database_path: &Path,
    repository_path: &Path,
    now_millis: fn() -> i64,
    publish: HistoryPublisher,
) -> Result<HistoryDrainHandle, String> {
    spawn_history_drain_observed(
        database_path,
        repository_path,
        now_millis,
        publish,
        Arc::new(|| {}),
    )
}

#[cfg(test)]
pub(crate) fn spawn_history_drain_observed(
    database_path: &Path,
    repository_path: &Path,
    now_millis: fn() -> i64,
    publish: HistoryPublisher,
    observe_failure: HistoryFailureObserver,
) -> Result<HistoryDrainHandle, String> {
    spawn_scheduled_history_drain(
        database_path,
        open_history_materializer(repository_path)?,
        now_millis,
        publish,
        observe_failure,
        Duration::ZERO,
        Arc::new(HistoryWake::default()),
    )
}

pub(super) fn open_history_materializer(
    repository_path: &Path,
) -> Result<Arc<GitHistoryMaterializer>, String> {
    GitHistoryMaterializer::open(repository_path)
        .map(Arc::new)
        .map_err(|error| format!("open {}: {error}", repository_path.display()))
}

/// The drain claims only after a plain read finds a due row, then sleeps
/// until the earliest row becomes claimable, bounded so remote revisions
/// that arrive without a wake still land. Loose Git objects are packed when
/// the drain is idle.
pub(super) fn spawn_scheduled_history_drain(
    database_path: &Path,
    materializer: Arc<GitHistoryMaterializer>,
    now_millis: fn() -> i64,
    publish: HistoryPublisher,
    observe_failure: HistoryFailureObserver,
    start_delay: Duration,
    wake: Arc<HistoryWake>,
) -> Result<HistoryDrainHandle, String> {
    let storage = Arc::new(
        SqliteWorkspace::open(database_path)
            .map_err(|error| format!("open {}: {error}", database_path.display()))?,
    );
    let worker = HistoryWorker::new(
        HISTORY_DRAIN_WORKER_ID,
        Arc::clone(&storage),
        Arc::clone(&materializer),
    )
    .map_err(|error| error.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let stop_flag = Arc::clone(&stop);
    let drain_wake = Arc::clone(&wake);
    let handle = thread::Builder::new()
        .name("skriuw-history-drain".into())
        .spawn(move || {
            if !start_delay.is_zero() {
                drain_wake.wait(&stop_flag, start_delay);
            }
            let mut last_pack = Instant::now();
            while !stop_flag.load(Ordering::Relaxed) {
                let idle = process_history_batch(&stop_flag, || {
                    match worker.process_next(now_millis(), HISTORY_DRAIN_LEASE_MS) {
                        Ok(HistoryWorkResult::Materialized { header, .. }) => {
                            publish(header);
                            true
                        }
                        Ok(HistoryWorkResult::Idle) => false,
                        Err(error) => {
                            eprintln!("history drain failed: {error}");
                            observe_failure();
                            false
                        }
                    }
                });
                if !idle {
                    thread::yield_now();
                    continue;
                }
                if last_pack.elapsed() >= HISTORY_PACK_INTERVAL {
                    if let Err(error) = materializer.pack_loose_objects(HISTORY_PACK_THRESHOLD) {
                        eprintln!("history pack failed: {error}");
                    }
                    last_pack = Instant::now();
                }
                let delay = match storage.next_history_claim_at(HISTORY_DRAIN_LEASE_MS) {
                    Ok(next_claim_at) => history_idle_delay(next_claim_at, now_millis()),
                    Err(error) => {
                        eprintln!("history schedule read failed: {error}");
                        HISTORY_DRAIN_MIN_IDLE_DELAY
                    }
                };
                drain_wake.wait(&stop_flag, delay);
            }
        })
        .map_err(|error| error.to_string())?;
    Ok(HistoryDrainHandle {
        stop,
        wake,
        worker: Mutex::new(Some(handle)),
    })
}
