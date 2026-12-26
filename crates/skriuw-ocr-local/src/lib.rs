mod store;

use std::path::Path;

use ocrs::{ImageSource, OcrEngine, OcrEngineParams};
use rten::Model;
use thiserror::Error;

pub use store::OcrModelStore;

const MAX_IMAGE_SIDE: u32 = 12_000;
const MAX_DECODE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_TEXT_CHARS: usize = 20_000;

#[derive(Debug, Error)]
pub enum OcrFailure {
    #[error("Could not download the text recognition model: {0}")]
    Download(String),
    #[error("The downloaded text recognition model did not match its catalogued checksum")]
    Checksum,
    #[error("Could not store the text recognition model: {0}")]
    Store(#[from] std::io::Error),
    #[error("Could not load the text recognition model: {0}")]
    Engine(String),
    #[error("Could not read text from the image: {0}")]
    Image(String),
}

/// Reads Latin-script text from images on this device. Holds both models in
/// memory, so drop it once the queue is empty.
pub struct TextRecognizer {
    engine: OcrEngine,
}

impl TextRecognizer {
    pub fn load(store: &OcrModelStore) -> Result<Self, OcrFailure> {
        let load = |path: &Path| {
            Model::load_file(path).map_err(|error| OcrFailure::Engine(error.to_string()))
        };
        let engine = OcrEngine::new(OcrEngineParams {
            detection_model: Some(load(&store.detection_path())?),
            recognition_model: Some(load(&store.recognition_path())?),
            ..Default::default()
        })
        .map_err(|error| OcrFailure::Engine(error.to_string()))?;
        Ok(Self { engine })
    }

    pub fn recognize(&self, path: &Path) -> Result<String, OcrFailure> {
        let (pixels, dimensions) = read_rgb(path)?;
        let source = ImageSource::from_bytes(&pixels, dimensions).map_err(image_failure)?;
        let input = self.engine.prepare_input(source).map_err(image_failure)?;
        let text = self.engine.get_text(&input).map_err(image_failure)?;
        Ok(text.chars().take(MAX_TEXT_CHARS).collect())
    }
}

fn image_failure(error: impl std::fmt::Display) -> OcrFailure {
    OcrFailure::Image(error.to_string())
}

fn read_rgb(path: &Path) -> Result<(Vec<u8>, (u32, u32)), OcrFailure> {
    let mut reader = image::ImageReader::open(path)
        .and_then(image::ImageReader::with_guessed_format)
        .map_err(image_failure)?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_SIDE);
    limits.max_image_height = Some(MAX_IMAGE_SIDE);
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    reader.limits(limits);
    let rgba = reader.decode().map_err(image_failure)?.into_rgba8();
    let dimensions = rgba.dimensions();
    let pixels = rgba
        .pixels()
        .flat_map(|pixel| flatten_onto_white(pixel.0))
        .collect();
    Ok((pixels, dimensions))
}

/// Screenshots often carry black text on transparency, which would vanish if
/// the alpha channel were simply dropped.
fn flatten_onto_white([red, green, blue, alpha]: [u8; 4]) -> [u8; 3] {
    let alpha = u16::from(alpha);
    [red, green, blue]
        .map(|channel| ((u16::from(channel) * alpha + 255 * (255 - alpha)) / 255) as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transparency_flattens_onto_white() {
        assert_eq!(flatten_onto_white([0, 0, 0, 0]), [255, 255, 255]);
        assert_eq!(flatten_onto_white([10, 20, 30, 255]), [10, 20, 30]);
        assert_eq!(flatten_onto_white([255, 255, 255, 128]), [255, 255, 255]);
    }

    #[test]
    fn an_empty_model_folder_is_not_installed_and_does_not_load() {
        let directory = tempfile::tempdir().expect("tempdir");
        let store = OcrModelStore::new(directory.path().to_path_buf());

        assert!(!store.is_installed());
        assert!(TextRecognizer::load(&store).is_err());
        store.remove().expect("removing nothing succeeds");
    }
}
