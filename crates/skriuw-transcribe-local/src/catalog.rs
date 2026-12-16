use skriuw_domain::AiTranscriptionModel;

pub const LOCAL_SPEECH_PROVIDER_ID: &str = "local";

/// One downloadable GGUF speech model, pinned to an immutable Hugging Face
/// revision with the size and SHA-256 the download must match.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalSpeechModel {
    pub id: &'static str,
    pub label: &'static str,
    pub size_bytes: u64,
    pub(crate) repository: &'static str,
    pub(crate) revision: &'static str,
    pub(crate) file_name: &'static str,
    pub(crate) sha256: &'static str,
}

impl LocalSpeechModel {
    pub(crate) fn url(&self) -> String {
        format!(
            "https://huggingface.co/{}/resolve/{}/{}",
            self.repository, self.revision, self.file_name
        )
    }
}

/// Ordered by what a writer should try first: Parakeet v3 covers English,
/// Dutch, and the other major European languages at a good speed on a CPU.
pub const LOCAL_SPEECH_MODELS: &[LocalSpeechModel] = &[
    LocalSpeechModel {
        id: "parakeet-tdt-0.6b-v3",
        label: "Parakeet v3, 25 European languages",
        size_bytes: 739_508_576,
        repository: "handy-computer/parakeet-tdt-0.6b-v3-gguf",
        revision: "85ac09ea12fc4b1112fa76810059364bc6adc9de",
        file_name: "parakeet-tdt-0.6b-v3-Q8_0.gguf",
        sha256: "5859f77944efcd8eafa23a6350731960b2b55b2203df51f319665c807d802cc7",
    },
    LocalSpeechModel {
        id: "whisper-small",
        label: "Whisper Small, 99 languages, fastest",
        size_bytes: 269_751_136,
        repository: "handy-computer/whisper-small-gguf",
        revision: "c0214bd34be9296695486f838e0142f900803159",
        file_name: "whisper-small-Q8_0.gguf",
        sha256: "9b9c8811bbcc82a7766f0fb0925614bdacb0923b2cc630daeac17108b655b860",
    },
    LocalSpeechModel {
        id: "whisper-large-v3-turbo",
        label: "Whisper Large v3 Turbo, 99 languages, most accurate",
        size_bytes: 886_381_728,
        repository: "handy-computer/whisper-large-v3-turbo-gguf",
        revision: "18ada752005f5fddef499256f9a458d0b37a203a",
        file_name: "whisper-large-v3-turbo-Q8_0.gguf",
        sha256: "257aa7ec9121c22c167d5e2c49e3e76b4ba0e6e27ebc13074eba0a80f8190220",
    },
    LocalSpeechModel {
        id: "parakeet-unified-en-0.6b",
        label: "Parakeet English",
        size_bytes: 731_357_568,
        repository: "handy-computer/parakeet-unified-en-0.6b-gguf",
        revision: "7e948f21b7bdbac698d3318db9d350f1096f3b6c",
        file_name: "parakeet-unified-en-0.6b-Q8_0.gguf",
        sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
    },
];

#[must_use]
pub fn local_speech_model(id: &str) -> Option<&'static LocalSpeechModel> {
    LOCAL_SPEECH_MODELS.iter().find(|model| model.id == id)
}

#[must_use]
pub fn local_transcription_models() -> Vec<AiTranscriptionModel> {
    LOCAL_SPEECH_MODELS
        .iter()
        .map(|model| AiTranscriptionModel {
            provider_id: LOCAL_SPEECH_PROVIDER_ID.to_owned(),
            model_id: model.id.to_owned(),
            label: format!("{}, {} MB", model.label, model.size_bytes / 1_000_000),
        })
        .collect()
}
