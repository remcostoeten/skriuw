use std::{
    fs,
    io::{self, Read},
    path::PathBuf,
    time::Duration,
};

use reqwest::blocking::Client;
use sha2::{Digest, Sha256};

use crate::OcrFailure;

struct OcrModel {
    file_name: &'static str,
    size_bytes: u64,
    sha256: &'static str,
}

/// The ocrs models at one immutable Hugging Face revision, CC BY-SA 4.0.
const REVISION_URL: &str =
    "https://huggingface.co/robertknight/ocrs/resolve/df0edd170279ab971b53e094c627255a87e1a503";

const DETECTION: OcrModel = OcrModel {
    file_name: "text-detection-ssfbcj81.onnx",
    size_bytes: 2_518_158,
    sha256: "c15df092060abe9417929b04eaf552b98946e15144036b3c83b09a3bf4d5d5a7",
};

const RECOGNITION: OcrModel = OcrModel {
    file_name: "text-rec-checkpoint-s52qdbqt.onnx",
    size_bytes: 9_713_787,
    sha256: "3774cdfe8ba082a17c181d5ab0698f3ff2fd0def07cd2b9134faec9b1a191919",
};

/// The app-data folder that holds the two downloaded recognition models.
pub struct OcrModelStore {
    root: PathBuf,
}

impl OcrModelStore {
    #[must_use]
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub(crate) fn detection_path(&self) -> PathBuf {
        self.root.join(DETECTION.file_name)
    }

    pub(crate) fn recognition_path(&self) -> PathBuf {
        self.root.join(RECOGNITION.file_name)
    }

    #[must_use]
    pub fn is_installed(&self) -> bool {
        [DETECTION, RECOGNITION].iter().all(|model| self.has(model))
    }

    fn has(&self, model: &OcrModel) -> bool {
        fs::metadata(self.root.join(model.file_name))
            .is_ok_and(|metadata| metadata.is_file() && metadata.len() == model.size_bytes)
    }

    /// The only network request image text recognition makes, run when the
    /// user turns it on.
    pub fn install(&self) -> Result<(), OcrFailure> {
        fs::create_dir_all(&self.root)?;
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(600))
            .user_agent("Skriuw text recognition")
            .build()
            .map_err(download_failure)?;
        for model in [DETECTION, RECOGNITION] {
            if !self.has(&model) {
                self.download(&client, &model)?;
            }
        }
        Ok(())
    }

    fn download(&self, client: &Client, model: &OcrModel) -> Result<(), OcrFailure> {
        let response = client
            .get(format!("{REVISION_URL}/{}", model.file_name))
            .send()
            .and_then(reqwest::blocking::Response::error_for_status)
            .map_err(download_failure)?;
        let mut bytes = Vec::new();
        response
            .take(model.size_bytes + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| OcrFailure::Download(error.to_string()))?;
        if bytes.len() as u64 != model.size_bytes
            || format!("{:x}", Sha256::digest(&bytes)) != model.sha256
        {
            return Err(OcrFailure::Checksum);
        }
        let partial = self.root.join(format!("{}.part", model.file_name));
        fs::write(&partial, &bytes)?;
        fs::rename(&partial, self.root.join(model.file_name))?;
        Ok(())
    }

    pub fn remove(&self) -> Result<(), OcrFailure> {
        for model in [DETECTION, RECOGNITION] {
            match fs::remove_file(self.root.join(model.file_name)) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
        }
        Ok(())
    }
}

fn download_failure(error: reqwest::Error) -> OcrFailure {
    OcrFailure::Download(error.to_string())
}
