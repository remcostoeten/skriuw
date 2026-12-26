//! The semantic search projection: how a note's text is cut into pieces to
//! embed and how two embeddings compare. See ADR-0092.

/// Upper bound on the pieces embedded per note; the rest of a very long note is
/// still found by full-text search.
pub const MAX_CHUNKS_PER_NOTE: usize = 24;
pub const MAX_EMBEDDING_DIMENSIONS: usize = 4_096;

const CHUNK_BYTES: usize = 1_200;
const SNIPPET_CHARS: usize = 160;

/// A note the projection has no rows for yet, with the text it is built from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmbeddingSource {
    pub note_id: String,
    pub title: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct EmbeddedChunk {
    pub snippet: String,
    pub vector: Vec<f32>,
}

/// One piece of a note: what the model reads and what a result shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextChunk {
    pub input: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct SemanticCoverage {
    pub indexed: u32,
    pub total: u32,
}

fn snippet_of(text: &str) -> String {
    text.chars().take(SNIPPET_CHARS).collect()
}

fn chunk_of(title: &str, body: &str) -> TextChunk {
    TextChunk {
        input: format!("{title}\n{body}"),
        snippet: snippet_of(body),
    }
}

/// Cuts a note on word boundaries, each piece led by the title. A note with
/// only a title yields one piece; one with neither yields none.
#[must_use]
pub fn embedding_chunks(title: &str, text: &str) -> Vec<TextChunk> {
    let title = title.trim();
    let mut chunks = Vec::new();
    let mut current = String::new();
    for word in text.split_whitespace() {
        if !current.is_empty() && current.len() + 1 + word.len() > CHUNK_BYTES {
            chunks.push(chunk_of(title, &current));
            current.clear();
            if chunks.len() == MAX_CHUNKS_PER_NOTE {
                return chunks;
            }
        }
        if !current.is_empty() {
            current.push(' ');
        }
        // A single unbroken run longer than a piece is cut rather than dropped.
        current.extend(word.chars().take(CHUNK_BYTES));
    }
    if !current.is_empty() {
        chunks.push(chunk_of(title, &current));
    } else if chunks.is_empty() && !title.is_empty() {
        chunks.push(TextChunk {
            input: title.to_owned(),
            snippet: String::new(),
        });
    }
    chunks
}

/// Scales a vector to unit length so similarity is a dot product. `None` for
/// an empty, oversized, non-finite or zero vector.
#[must_use]
pub fn normalize_embedding(mut vector: Vec<f32>) -> Option<Vec<f32>> {
    if vector.is_empty() || vector.len() > MAX_EMBEDDING_DIMENSIONS {
        return None;
    }
    let length = vector.iter().map(|value| value * value).sum::<f32>().sqrt();
    if !length.is_finite() || length <= f32::EPSILON {
        return None;
    }
    for value in &mut vector {
        *value /= length;
    }
    Some(vector)
}

/// Cosine similarity of two unit vectors of the same dimension.
#[must_use]
pub fn similarity(left: &[f32], right: &[f32]) -> Option<f32> {
    (left.len() == right.len()).then(|| left.iter().zip(right).map(|(a, b)| a * b).sum())
}

#[cfg(test)]
mod tests {
    use super::{
        CHUNK_BYTES, MAX_CHUNKS_PER_NOTE, embedding_chunks, normalize_embedding, similarity,
    };

    #[test]
    fn chunks_are_bounded_and_carry_the_title() {
        let text = "word ".repeat(CHUNK_BYTES);
        let chunks = embedding_chunks("Trip", &text);
        assert!(chunks.len() > 1);
        assert!(chunks.iter().all(|chunk| chunk.input.starts_with("Trip\n")));
        assert!(
            chunks
                .iter()
                .all(|chunk| chunk.input.len() <= CHUNK_BYTES + "Trip\n".len())
        );
        let endless = "word ".repeat(CHUNK_BYTES * MAX_CHUNKS_PER_NOTE);
        assert_eq!(embedding_chunks("t", &endless).len(), MAX_CHUNKS_PER_NOTE);
    }

    #[test]
    fn a_title_alone_is_one_chunk_and_nothing_is_none() {
        assert_eq!(embedding_chunks("Trip", "  ").len(), 1);
        assert!(embedding_chunks("", "").is_empty());
    }

    #[test]
    fn unit_vectors_compare_by_direction() {
        let left = normalize_embedding(vec![2.0, 0.0]).expect("left");
        let right = normalize_embedding(vec![5.0, 0.0]).expect("right");
        assert_eq!(similarity(&left, &right), Some(1.0));
        assert_eq!(similarity(&left, &[1.0]), None);
        assert_eq!(normalize_embedding(vec![0.0, 0.0]), None);
    }
}
