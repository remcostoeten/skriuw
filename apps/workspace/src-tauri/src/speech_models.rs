use std::sync::Arc;

use skriuw_domain::{LocalAiError, LocalAiProgress};
use skriuw_transcribe_local::LocalSpeechModelStore;
use tauri::ipc::Channel;

use crate::ollama::{OperationRegistry, TauriProgressSink};

pub(crate) struct SpeechModelManager {
    store: Arc<LocalSpeechModelStore>,
    active: OperationRegistry,
}

impl SpeechModelManager {
    pub(crate) fn new(store: Arc<LocalSpeechModelStore>) -> Self {
        Self {
            store,
            active: OperationRegistry::default(),
        }
    }

    pub(crate) fn installed(&self) -> Vec<String> {
        self.store.installed()
    }

    pub(crate) fn install(
        &self,
        operation_id: String,
        model_id: String,
        channel: Channel<LocalAiProgress>,
    ) -> Result<(), LocalAiError> {
        let cancellation = self.active.begin(&operation_id)?;
        let mut sink = TauriProgressSink(channel, cancellation.clone());
        let result = self
            .store
            .install(&model_id, &operation_id, &cancellation, &mut sink);
        self.active.end(&operation_id);
        result
    }

    pub(crate) fn remove(&self, model_id: &str) -> Result<(), LocalAiError> {
        self.store.remove(model_id)
    }

    pub(crate) fn cancel(&self, operation_id: &str) -> bool {
        self.active.cancel(operation_id)
    }
}
