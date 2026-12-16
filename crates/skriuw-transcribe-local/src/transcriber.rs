use std::sync::Arc;

use skriuw_domain::{
    AiCancellation, AiProviderError, AiProviderErrorCategory, AiRecoveryAction, AiTranscribe,
    AiTranscriptionRequest, AiTranscriptionTerminal, MAX_AI_TRANSCRIPT_BYTES,
};
use transcribe_cpp::{Error, Model, RunOptions, Session};

use crate::{
    catalog::{LOCAL_SPEECH_PROVIDER_ID, local_speech_model},
    store::LocalSpeechModelStore,
    wav::{SAMPLE_RATE, decode_pcm16_mono},
};

const FALLBACK_CHUNK_SAMPLES: usize = 30 * SAMPLE_RATE as usize;

/// Transcribes on this device. The model is loaded per request and dropped
/// afterwards, so an idle app holds no model in memory.
pub struct LocalTranscriber {
    store: Arc<LocalSpeechModelStore>,
}

impl LocalTranscriber {
    #[must_use]
    pub fn new(store: Arc<LocalSpeechModelStore>) -> Self {
        Self { store }
    }

    fn run(&self, request: &AiTranscriptionRequest) -> Result<String, AiProviderError> {
        let model = local_speech_model(&request.model_id).ok_or_else(|| {
            failure(
                AiProviderErrorCategory::UnavailableProvider,
                "That speech model is not in the local catalogue.",
                AiRecoveryAction::ChooseDifferentModel,
            )
        })?;
        if !self.store.is_installed(model) {
            return Err(failure(
                AiProviderErrorCategory::UnavailableProvider,
                "Download this speech model before dictating with it.",
                AiRecoveryAction::ChooseDifferentModel,
            ));
        }
        if request.mime_type != "audio/wav" {
            return Err(failure(
                AiProviderErrorCategory::RejectedRequest,
                "Local transcription needs a WAV recording.",
                AiRecoveryAction::None,
            ));
        }
        let pcm = decode_pcm16_mono(&request.audio).map_err(|message| {
            failure(
                AiProviderErrorCategory::RejectedRequest,
                message,
                AiRecoveryAction::None,
            )
        })?;
        let mut session = Model::load(self.store.model_path(model))
            .and_then(|loaded| loaded.session())
            .map_err(|error| engine_failure(&error))?;
        let options = RunOptions {
            language: request.language.clone(),
            ..RunOptions::default()
        };
        match transcribe(&mut session, &pcm, &options) {
            Err(Error::InputTooLong(_)) => {
                let mut parts = Vec::new();
                for chunk in pcm.chunks(FALLBACK_CHUNK_SAMPLES) {
                    parts.push(
                        transcribe(&mut session, chunk, &options)
                            .map_err(|error| engine_failure(&error))?,
                    );
                }
                Ok(parts.join(" "))
            }
            result => result.map_err(|error| engine_failure(&error)),
        }
    }
}

impl AiTranscribe for LocalTranscriber {
    fn transcribe(
        &self,
        request: &AiTranscriptionRequest,
        cancellation: &AiCancellation,
    ) -> AiTranscriptionTerminal {
        if cancellation.is_cancelled() {
            return AiTranscriptionTerminal::Cancelled;
        }
        match self.run(request) {
            Ok(transcript) => AiTranscriptionTerminal::Done {
                transcript: bounded(transcript.trim()),
            },
            Err(error) => AiTranscriptionTerminal::ProviderError(error),
        }
    }
}

fn transcribe(session: &mut Session, pcm: &[f32], options: &RunOptions) -> Result<String, Error> {
    match session.run(pcm, options) {
        Ok(transcript) => Ok(transcript.text),
        Err(
            Error::OutputTruncated {
                partial: Some(partial),
                ..
            }
            | Error::OutputRepetition {
                partial: Some(partial),
                ..
            },
        ) => Ok(partial.text),
        Err(error) => Err(error),
    }
}

fn bounded(text: &str) -> String {
    if text.len() <= MAX_AI_TRANSCRIPT_BYTES {
        return text.to_owned();
    }
    let mut end = MAX_AI_TRANSCRIPT_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

fn engine_failure(error: &Error) -> AiProviderError {
    let category = match error {
        Error::ModelFileNotFound(_) | Error::ModelLoad(_) | Error::Backend(_) => {
            AiProviderErrorCategory::UnavailableProvider
        }
        Error::InputTooLong(_) | Error::Unsupported(_) | Error::InvalidArgument(_) => {
            AiProviderErrorCategory::RejectedRequest
        }
        _ => AiProviderErrorCategory::InternalFailure,
    };
    failure(category, &error.to_string(), AiRecoveryAction::None)
}

fn failure(
    category: AiProviderErrorCategory,
    message: &str,
    recovery: AiRecoveryAction,
) -> AiProviderError {
    AiProviderError::new(LOCAL_SPEECH_PROVIDER_ID, category, message, recovery)
}
