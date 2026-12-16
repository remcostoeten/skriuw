pub(crate) const SAMPLE_RATE: u32 = 16_000;

/// Reads the one WAV shape the renderer produces for local transcription:
/// 16 kHz mono 16-bit PCM. Anything else is refused rather than resampled.
pub(crate) fn decode_pcm16_mono(bytes: &[u8]) -> Result<Vec<f32>, &'static str> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("the recording is not a WAV file");
    }
    let mut offset = 12;
    let mut format_ok = false;
    while offset + 8 <= bytes.len() {
        let id = &bytes[offset..offset + 4];
        let size = u32::from_le_bytes([
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ]) as usize;
        let body_start = offset + 8;
        let body_end = body_start.saturating_add(size).min(bytes.len());
        let body = &bytes[body_start..body_end];
        if id == b"fmt " {
            if body.len() < 16 {
                return Err("the WAV format chunk is truncated");
            }
            let audio_format = u16::from_le_bytes([body[0], body[1]]);
            let channels = u16::from_le_bytes([body[2], body[3]]);
            let rate = u32::from_le_bytes([body[4], body[5], body[6], body[7]]);
            let bits = u16::from_le_bytes([body[14], body[15]]);
            format_ok = audio_format == 1 && channels == 1 && rate == SAMPLE_RATE && bits == 16;
            if !format_ok {
                return Err("the recording must be 16 kHz mono 16-bit PCM");
            }
        } else if id == b"data" {
            if !format_ok {
                return Err("the WAV data chunk precedes its format");
            }
            return Ok(body
                .chunks_exact(2)
                .map(|pair| f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32_768.0)
                .collect());
        }
        offset = body_start.saturating_add(size + (size & 1));
    }
    Err("the WAV file has no audio data")
}
