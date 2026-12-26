use std::sync::Arc;

use serde::Serialize;
use skriuw_ai_remote::{
    RemoteProviderKind, ai_transcription_models, model_listing, remote_provider,
};
use skriuw_domain::{
    AI_RUN_ORIGIN_PLAYGROUND, AiCompletionEvent, AiCompletionRequest, AiHistorySettings,
    AiHistoryView, AiProviderError, AiProviderErrorCategory, AiRecoveryAction, AiRunFilter,
    AiTranscriptionModel, AiTranscriptionRequest, AiTranscriptionResult, AiTranscriptionTerminal,
    CredentialVaultDetection, CredentialVaultState, LocalAiError, LocalAiModel, LocalAiProgress,
    LocalAiStatus, MAX_AI_IDENTIFIER_BYTES, RemoteAiCatalog, RemoteAiKeyTier,
    RemoteAiModelDirectory, RemoteAiProviderState,
};
use skriuw_transcribe_local::local_transcription_models;
use tauri::{
    AppHandle, Manager, State,
    ipc::{Channel, InvokeBody, Request},
};

use crate::ai_credentials::AiCredentialStore;
use crate::ai_models::FetchedModelStore;
use crate::state::AppState;

/// `origin` is the feature that fired the request — the prompt playground
/// today, an editor action id later. It is validated here so renderer text
/// cannot become a synthetic origin in the local history.
#[tauri::command]
pub async fn start_ai_completion(
    request: AiCompletionRequest,
    origin: Option<String>,
    on_event: Channel<AiCompletionEvent>,
    app: AppHandle,
) -> Result<(), String> {
    let origin = origin.unwrap_or_else(|| AI_RUN_ORIGIN_PLAYGROUND.to_owned());
    if origin.is_empty()
        || origin.len() > MAX_AI_IDENTIFIER_BYTES
        || !origin.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':' | b'/')
        })
    {
        return Err("AI request origin is not a usable identifier".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().ai.start(origin, request, on_event)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn ai_run_history(
    filter: Option<AiRunFilter>,
    since_ms: i64,
    state: State<'_, AppState>,
) -> Result<AiHistoryView, String> {
    let history = Arc::clone(state.ai.history());
    let filter = filter.unwrap_or_default();
    let models = Arc::clone(&state.ai_models);
    tauri::async_runtime::spawn_blocking(move || {
        let pricing_as_of = models.catalog().ok().map(|catalog| catalog.pricing_as_of);
        history.view(&filter, since_ms, pricing_as_of)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn ai_history_settings(state: State<'_, AppState>) -> Result<AiHistorySettings, String> {
    let history = Arc::clone(state.ai.history());
    tauri::async_runtime::spawn_blocking(move || history.settings())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn set_ai_history_settings(
    settings: AiHistorySettings,
    state: State<'_, AppState>,
) -> Result<AiHistorySettings, String> {
    let history = Arc::clone(state.ai.history());
    tauri::async_runtime::spawn_blocking(move || history.set_settings(settings))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn clear_ai_run_history(state: State<'_, AppState>) -> Result<u32, String> {
    let history = Arc::clone(state.ai.history());
    tauri::async_runtime::spawn_blocking(move || history.clear())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn cancel_ai_completion(request_id: String, state: State<'_, AppState>) -> bool {
    state.ai.cancel(&request_id)
}

/// The shipped speech-to-text catalogue. Like the completion catalogue it is a
/// repository-owned document: an entry exists exactly when an adapter ships.
#[tauri::command]
pub fn ai_transcription_catalogue() -> Vec<AiTranscriptionModel> {
    let mut models = local_transcription_models();
    models.extend(ai_transcription_models());
    models
}

#[tauri::command]
pub async fn installed_speech_models(
    state: State<'_, AppState>,
) -> Result<Vec<String>, LocalAiError> {
    let speech_models = Arc::clone(&state.speech_models);
    run(move || Ok(speech_models.installed())).await
}

#[tauri::command]
pub async fn install_speech_model(
    operation_id: String,
    model_id: String,
    on_event: Channel<LocalAiProgress>,
    state: State<'_, AppState>,
) -> Result<(), LocalAiError> {
    let speech_models = Arc::clone(&state.speech_models);
    run(move || speech_models.install(operation_id, model_id, on_event)).await
}

#[tauri::command]
pub fn cancel_speech_model_install(operation_id: String, state: State<'_, AppState>) -> bool {
    state.speech_models.cancel(&operation_id)
}

#[tauri::command]
pub async fn delete_speech_model(
    model_id: String,
    state: State<'_, AppState>,
) -> Result<(), LocalAiError> {
    let speech_models = Arc::clone(&state.speech_models);
    run(move || speech_models.remove(&model_id)).await
}

/// Parks one recording's raw bytes for the async transcription command.
/// Raw-body commands are synchronous in Tauri, so this does nothing but a
/// bounded copy; the provider request runs off the main thread in
/// [`transcribe_staged_audio`].
#[tauri::command]
pub fn stage_transcription_audio(
    request: Request<'_>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("recording payload must be raw bytes".into());
    };
    state.transcription.stage(bytes.clone())
}

/// Spends one staged recording on one provider transcription. The staged
/// bytes are consumed whatever the outcome, so a failed request never leaves
/// a recording parked in memory.
#[tauri::command]
pub async fn transcribe_staged_audio(
    staged_id: String,
    request_id: String,
    provider_id: String,
    model_id: String,
    mime_type: String,
    language: Option<String>,
    state: State<'_, AppState>,
) -> Result<AiTranscriptionResult, AiProviderError> {
    fn refused(message: &str) -> AiProviderError {
        AiProviderError::new(
            "remote",
            AiProviderErrorCategory::RejectedRequest,
            message,
            AiRecoveryAction::None,
        )
    }

    let Some(audio) = state.transcription.take_staged(&staged_id) else {
        return Err(refused(
            "that recording is no longer staged; record it again",
        ));
    };
    let result_request_id = request_id.clone();
    let request = AiTranscriptionRequest {
        request_id,
        provider_id,
        model_id,
        mime_type,
        language,
        audio,
    };
    if request.validate().is_err() {
        return Err(refused("the transcription request is invalid"));
    }
    let transcription = Arc::clone(&state.transcription);
    let terminal = tauri::async_runtime::spawn_blocking(move || transcription.transcribe(&request))
        .await
        .map_err(|error| {
            AiProviderError::new(
                "remote",
                AiProviderErrorCategory::InternalFailure,
                &error.to_string(),
                AiRecoveryAction::Retry,
            )
        })?;
    match terminal {
        AiTranscriptionTerminal::Done { transcript } => Ok(AiTranscriptionResult {
            request_id: result_request_id,
            transcript,
        }),
        AiTranscriptionTerminal::Cancelled => Err(AiProviderError::new(
            "remote",
            AiProviderErrorCategory::InternalFailure,
            "the transcription was cancelled",
            AiRecoveryAction::None,
        )),
        AiTranscriptionTerminal::Timeout => Err(AiProviderError::new(
            "remote",
            AiProviderErrorCategory::TransportFailure,
            "the provider did not respond in time",
            AiRecoveryAction::Retry,
        )),
        AiTranscriptionTerminal::ProviderError(error) => Err(error),
    }
}

#[tauri::command]
pub async fn ollama_runtime_status(
    state: State<'_, AppState>,
) -> Result<LocalAiStatus, LocalAiError> {
    let ollama = Arc::clone(&state.ollama);
    run(move || ollama.status()).await
}

#[tauri::command]
pub async fn start_ollama_runtime(
    state: State<'_, AppState>,
) -> Result<LocalAiStatus, LocalAiError> {
    let ollama = Arc::clone(&state.ollama);
    run(move || ollama.start()).await
}

#[tauri::command]
pub async fn stop_ollama_runtime(
    state: State<'_, AppState>,
) -> Result<LocalAiStatus, LocalAiError> {
    let ollama = Arc::clone(&state.ollama);
    run(move || ollama.stop()).await
}

#[tauri::command]
pub async fn install_ollama_runtime(
    operation_id: String,
    on_event: Channel<LocalAiProgress>,
    state: State<'_, AppState>,
) -> Result<LocalAiStatus, LocalAiError> {
    let ollama = Arc::clone(&state.ollama);
    run(move || ollama.install(operation_id, on_event)).await
}

#[tauri::command]
pub async fn list_ollama_models(
    state: State<'_, AppState>,
) -> Result<Vec<LocalAiModel>, LocalAiError> {
    let ollama = Arc::clone(&state.ollama);
    run(move || ollama.list_models()).await
}

#[tauri::command]
pub async fn pull_ollama_model(
    operation_id: String,
    model: String,
    on_event: Channel<LocalAiProgress>,
    state: State<'_, AppState>,
) -> Result<(), LocalAiError> {
    let ollama = Arc::clone(&state.ollama);
    run(move || ollama.pull_model(operation_id, model, on_event)).await
}

#[tauri::command]
pub fn cancel_ollama_operation(operation_id: String, state: State<'_, AppState>) -> bool {
    state.ollama.cancel(&operation_id)
}

#[tauri::command]
pub async fn delete_ollama_model(
    model: String,
    state: State<'_, AppState>,
) -> Result<(), LocalAiError> {
    let ollama = Arc::clone(&state.ollama);
    run(move || ollama.remove_model(&model)).await
}

#[tauri::command]
pub async fn remote_ai_providers(app: AppHandle) -> Vec<RemoteAiProviderState> {
    let credentials = Arc::clone(&app.state::<AppState>().ai_credentials);
    tauri::async_runtime::spawn_blocking(move || credentials.provider_states())
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn credential_vault_state(app: AppHandle) -> CredentialVaultDetection {
    let credentials = Arc::clone(&app.state::<AppState>().ai_credentials);
    tauri::async_runtime::spawn_blocking(move || credentials.detect_vault())
        .await
        .unwrap_or_else(|_| CredentialVaultDetection {
            state: CredentialVaultState::VaultLocked,
            detail: Some("Skriuw could not read your keyring's lock state.".to_owned()),
        })
}

/// The shipped catalog updated by the last served one. Reading it never
/// reaches the network.
#[tauri::command]
pub async fn remote_ai_catalogue(
    state: State<'_, AppState>,
) -> Result<RemoteAiCatalog, AiProviderError> {
    let models = Arc::clone(&state.ai_models);
    tauri::async_runtime::spawn_blocking(move || models.catalog())
        .await
        .map_err(|error| catalogue_failure(&error.to_string()))?
}

fn catalogue_failure(message: &str) -> AiProviderError {
    AiProviderError::new(
        "remote",
        AiProviderErrorCategory::InternalFailure,
        message,
        AiRecoveryAction::None,
    )
}

/// The shipped catalog merged with every model the user has fetched from a
/// provider. Reading it never reaches the network.
#[tauri::command]
pub async fn remote_ai_models(
    state: State<'_, AppState>,
) -> Result<RemoteAiModelDirectory, AiProviderError> {
    let models = Arc::clone(&state.ai_models);
    tauri::async_runtime::spawn_blocking(move || models.directory())
        .await
        .map_err(|error| catalogue_failure(&error.to_string()))?
}

/// Asks one provider which models the stored key can reach and records the
/// answer on this device. Sends the key but spends no tokens, and the
/// credential resolve refuses an unconsented or keyless provider before any
/// socket opens.
#[tauri::command]
pub async fn refresh_remote_ai_models(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<RemoteAiModelDirectory, AiProviderError> {
    let kind = provider_kind(&provider_id)?;
    let credentials = Arc::clone(&state.ai_credentials);
    let models = Arc::clone(&state.ai_models);
    tauri::async_runtime::spawn_blocking(move || {
        refresh_listing(kind, credentials, &models)?;
        models.directory()
    })
    .await
    .map_err(|error| {
        AiProviderError::new(
            kind.id(),
            AiProviderErrorCategory::InternalFailure,
            &error.to_string(),
            AiRecoveryAction::Retry,
        )
    })?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAiSourceRefresh {
    directory: RemoteAiModelDirectory,
    catalog_checked_at_ms: Option<i64>,
    catalog_error: Option<String>,
    provider_errors: Vec<AiProviderError>,
}

/// The background refresh (ADR-0088): the served catalog, then the listing of
/// every provider that has a key and current consent. A failure is reported
/// beside the directory and never blocks a run. The renderer only calls this
/// while AI is on.
#[tauri::command]
pub async fn refresh_remote_ai_sources(
    state: State<'_, AppState>,
) -> Result<RemoteAiSourceRefresh, AiProviderError> {
    let credentials = Arc::clone(&state.ai_credentials);
    let models = Arc::clone(&state.ai_models);
    tauri::async_runtime::spawn_blocking(move || {
        let catalog_error = models
            .served()
            .refresh(
                &crate::sync::default_cloud_base_url(),
                crate::state::now_millis(),
            )
            .err();
        let provider_errors = credentials
            .listable_providers()
            .into_iter()
            .filter_map(|kind| refresh_listing(kind, Arc::clone(&credentials), &models).err())
            .collect();
        Ok(RemoteAiSourceRefresh {
            directory: models.directory()?,
            catalog_checked_at_ms: models.served().checked_at_ms(),
            catalog_error,
            provider_errors,
        })
    })
    .await
    .map_err(|error| catalogue_failure(&error.to_string()))?
}

fn refresh_listing(
    kind: RemoteProviderKind,
    credentials: Arc<AiCredentialStore>,
    models: &Arc<FetchedModelStore>,
) -> Result<(), AiProviderError> {
    let provider = remote_provider(kind, credentials, models.clone()).map_err(|error| {
        AiProviderError::new(
            kind.id(),
            AiProviderErrorCategory::TransportFailure,
            &error.to_string(),
            AiRecoveryAction::Retry,
        )
    })?;
    // A listing is metadata: it never widens what the authority permits by
    // itself, so the store it is written to is the one the provider was built
    // with without making the fetch self-authorising.
    let fetched = provider.list_models()?;
    let fetched = fetched.iter().map(model_listing).collect();
    models.replace(kind.id(), fetched, crate::state::now_millis())
}

#[tauri::command]
pub async fn save_remote_ai_key(
    provider_id: String,
    key: String,
    tier: RemoteAiKeyTier,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteAiProviderState>, AiProviderError> {
    let kind = provider_kind(&provider_id)?;
    update_remote_credentials(
        kind,
        Arc::clone(&state.ai_credentials),
        move |credentials| credentials.save_key(kind, &key, tier),
    )
    .await
}

#[tauri::command]
pub async fn remove_remote_ai_key(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteAiProviderState>, AiProviderError> {
    let kind = provider_kind(&provider_id)?;
    update_remote_credentials(
        kind,
        Arc::clone(&state.ai_credentials),
        move |credentials| credentials.remove_key(kind),
    )
    .await
}

#[tauri::command]
pub async fn accept_remote_ai_disclosure(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteAiProviderState>, AiProviderError> {
    let kind = provider_kind(&provider_id)?;
    update_remote_credentials(
        kind,
        Arc::clone(&state.ai_credentials),
        move |credentials| credentials.grant_consent(kind),
    )
    .await
}

#[tauri::command]
pub async fn revoke_remote_ai_provider(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteAiProviderState>, AiProviderError> {
    let kind = provider_kind(&provider_id)?;
    update_remote_credentials(
        kind,
        Arc::clone(&state.ai_credentials),
        move |credentials| credentials.revoke_consent(kind),
    )
    .await
}

/// Spends one key on the smallest metered request the provider offers. This
/// runs only from the explicit "Test key" action, never on startup or when the
/// settings surface opens.
#[tauri::command]
pub async fn verify_remote_ai_key(
    provider_id: String,
    model_id: String,
    key: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), AiProviderError> {
    let kind = provider_kind(&provider_id)?;
    let credentials = Arc::clone(&state.ai_credentials);
    let models = Arc::clone(&state.ai_models);
    tauri::async_runtime::spawn_blocking(move || {
        let credential = credentials.take_key_for_verification(kind, key)?;
        let provider = remote_provider(kind, credentials, models).map_err(|error| {
            AiProviderError::new(
                kind.id(),
                AiProviderErrorCategory::TransportFailure,
                &error.to_string(),
                AiRecoveryAction::Retry,
            )
        })?;
        provider.verify_credential(&model_id, &credential)
    })
    .await
    .map_err(|error| {
        AiProviderError::new(
            kind.id(),
            AiProviderErrorCategory::InternalFailure,
            &error.to_string(),
            AiRecoveryAction::Retry,
        )
    })?
}

/// An unrecognised provider id is never echoed back: it would put renderer-sent
/// text into an error the settings surface renders.
fn provider_kind(provider_id: &str) -> Result<RemoteProviderKind, AiProviderError> {
    RemoteProviderKind::from_id(provider_id).ok_or_else(|| {
        AiProviderError::new(
            "remote",
            AiProviderErrorCategory::UnavailableProvider,
            "Skriuw does not ship an adapter for that provider.",
            AiRecoveryAction::None,
        )
    })
}

async fn update_remote_credentials(
    kind: RemoteProviderKind,
    credentials: Arc<AiCredentialStore>,
    update: impl FnOnce(&AiCredentialStore) -> Result<(), AiProviderError> + Send + 'static,
) -> Result<Vec<RemoteAiProviderState>, AiProviderError> {
    tauri::async_runtime::spawn_blocking(move || {
        update(&credentials)?;
        Ok(credentials.provider_states())
    })
    .await
    .map_err(|error| {
        AiProviderError::new(
            kind.id(),
            AiProviderErrorCategory::InternalFailure,
            &error.to_string(),
            AiRecoveryAction::Retry,
        )
    })?
}

async fn run<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, LocalAiError> + Send + 'static,
) -> Result<T, LocalAiError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| {
            LocalAiError::new(
                skriuw_domain::LocalAiErrorCategory::ProcessFailed,
                error.to_string(),
            )
        })?
}
