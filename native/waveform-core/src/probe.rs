//! Pure-Rust metadata and embedded artwork probing across FLAC, ALAC, M4A, OGG, OPUS, MP3, WAV, and WEBM.

use std::fs::File;
use std::path::Path;

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::probe::Probe as LoftyProbe;
use lofty::tag::Accessor;
use serde::{Deserialize, Serialize};
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::{MetadataOptions, StandardTag};
use symphonia::core::units::Timestamp;

/// Rich track metadata and embedded artwork probed natively in Rust.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbedTrackMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub track_number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub duration_ms: u64,
    pub sample_rate: u32,
    pub bit_depth: Option<u32>,
    pub channels: u16,
    pub codec: String,
    pub container: String,
    pub bitrate_kbps: Option<u32>,
    pub lossless: bool,
    pub artwork_mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artwork_base64: Option<String>,
    #[serde(skip)]
    pub artwork_bytes: Option<Vec<u8>>,
}

/// Probe a local media file using Lofty + Symphonia fallback.
pub fn probe_file(path: impl AsRef<Path>) -> Result<ProbedTrackMetadata, String> {
    probe_track_metadata(path)
}

/// Probe metadata, stream properties, and embedded artwork for any supported audio container.
pub fn probe_track_metadata(path: impl AsRef<Path>) -> Result<ProbedTrackMetadata, String> {
    let path_ref = path.as_ref();
    if !path_ref.exists() {
        return Err(format!("Audio file does not exist: {}", path_ref.display()));
    }

    let ext = path_ref
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let mut meta = ProbedTrackMetadata {
        container: ext.clone(),
        ..Default::default()
    };

    let mut lofty_ok = false;
    if let Ok(probed) = LoftyProbe::open(path_ref) {
        if let Ok(tagged) = probed.read() {
            lofty_ok = true;
            let props = tagged.properties();
            meta.duration_ms = props.duration().as_millis() as u64;
            meta.sample_rate = props.sample_rate().unwrap_or(0);
            meta.bit_depth = props.bit_depth().map(|b| b as u32);
            meta.channels = props.channels().unwrap_or(0) as u16;
            meta.bitrate_kbps = props.audio_bitrate().or_else(|| props.overall_bitrate());
            meta.container = format!("{:?}", tagged.file_type()).to_ascii_lowercase();

            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                meta.title = tag.title().map(|s| s.into_owned()).filter(|s| !s.trim().is_empty());
                meta.artist = tag.artist().map(|s| s.into_owned()).filter(|s| !s.trim().is_empty());
                meta.album = tag.album().map(|s| s.into_owned()).filter(|s| !s.trim().is_empty());
                meta.genre = tag.genre().map(|s| s.into_owned()).filter(|s| !s.trim().is_empty());
                meta.track_number = tag.track();
                meta.year = tag.year();
                if let Some(aa) = tag.get_string(&lofty::tag::ItemKey::AlbumArtist) {
                    if !aa.trim().is_empty() {
                        meta.album_artist = Some(aa.to_string());
                    }
                }

                let pic = tag
                    .pictures()
                    .iter()
                    .find(|p| p.pic_type() == PictureType::CoverFront)
                    .or_else(|| tag.pictures().first());
                if let Some(picture) = pic {
                    let mime = picture
                        .mime_type()
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_else(|| "image/jpeg".to_string());
                    let bytes = picture.data().to_vec();
                    if !bytes.is_empty() {
                        meta.artwork_mime = Some(mime);
                        meta.artwork_base64 = Some(encode_base64(&bytes));
                        meta.artwork_bytes = Some(bytes);
                    }
                }
            }
        }
    }

    // Supplement or handle containers Lofty does not cover (e.g. WEBM/MKV, ALAC codec identification, WAV details).
    let symphonia_res = probe_with_symphonia(path_ref, &ext, &mut meta);
    if !lofty_ok && symphonia_res.is_err() {
        return Err(symphonia_res.unwrap_err());
    }

    if meta.codec.is_empty() {
        meta.codec = infer_codec_from_ext(&ext).to_string();
    }
    meta.lossless = is_lossless_codec(&meta.codec, &ext);

    if meta.title.is_none() {
        meta.title = path_ref
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string());
    }

    Ok(meta)
}

fn probe_with_symphonia(
    path: &Path,
    ext: &str,
    meta: &mut ProbedTrackMetadata,
) -> Result<(), String> {
    let file = File::open(path).map_err(|e| format!("Cannot open '{}': {e}", path.display()))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if !ext.is_empty() {
        hint.with_extension(ext);
    }

    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|e| format!("Symphonia metadata probe failed: {e}"))?;

    if let Some(track) = format.default_track(TrackType::Audio) {
        if let Some(audio) = track.codec_params.as_ref().and_then(|c| c.audio()) {
            if meta.sample_rate == 0 {
                meta.sample_rate = audio.sample_rate.unwrap_or(0);
            }
            if meta.channels == 0 {
                meta.channels = audio
                    .channels
                    .as_ref()
                    .map(|c| c.count() as u16)
                    .unwrap_or(2);
            }
            if meta.bit_depth.is_none() {
                meta.bit_depth = audio.bits_per_sample;
            }
            let sym_codec = codec_label(audio.codec);
            if !sym_codec.is_empty() {
                meta.codec = sym_codec.to_string();
            }
            if meta.duration_ms == 0 {
                if let (Some(frames), Some(tb)) = (track.num_frames, track.time_base) {
                    meta.duration_ms = tb
                        .calc_time(Timestamp::from(frames as i64))
                        .map(|t| t.as_millis().max(0) as u64)
                        .unwrap_or(0);
                } else if let Some(frames) = track.num_frames {
                    if meta.sample_rate > 0 {
                        meta.duration_ms = frames.saturating_mul(1000) / meta.sample_rate as u64;
                    }
                }
            }
        }
    }

    if let Some(rev) = format.metadata().current() {
        for tag in &rev.media.tags {
            match &tag.std {
                Some(StandardTag::TrackTitle(val)) if meta.title.is_none() && !val.trim().is_empty() => {
                    meta.title = Some(val.to_string())
                }
                Some(StandardTag::Artist(val)) if meta.artist.is_none() && !val.trim().is_empty() => {
                    meta.artist = Some(val.to_string())
                }
                Some(StandardTag::Album(val)) if meta.album.is_none() && !val.trim().is_empty() => {
                    meta.album = Some(val.to_string())
                }
                Some(StandardTag::AlbumArtist(val))
                    if meta.album_artist.is_none() && !val.trim().is_empty() =>
                {
                    meta.album_artist = Some(val.to_string())
                }
                Some(StandardTag::Genre(val)) if meta.genre.is_none() && !val.trim().is_empty() => {
                    meta.genre = Some(val.to_string())
                }
                Some(StandardTag::TrackNumber(n)) if meta.track_number.is_none() => {
                    meta.track_number = Some(*n as u32);
                }
                Some(StandardTag::RecordingYear(y)) | Some(StandardTag::ReleaseYear(y))
                    if meta.year.is_none() =>
                {
                    meta.year = Some(*y as u32);
                }
                _ => {}
            }
        }
        if meta.artwork_bytes.is_none() {
            if let Some(vis) = rev.media.visuals.first() {
                if !vis.data.is_empty() {
                    let bytes = vis.data.to_vec();
                    let mime = vis
                        .media_type
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .unwrap_or("image/jpeg")
                        .to_string();
                    meta.artwork_mime = Some(mime);
                    meta.artwork_base64 = Some(encode_base64(&bytes));
                    meta.artwork_bytes = Some(bytes);
                }
            }
        }
    }

    Ok(())
}

fn codec_label(id: symphonia::core::codecs::audio::AudioCodecId) -> &'static str {
    use symphonia::core::codecs::audio::well_known::*;
    match id {
        CODEC_ID_FLAC => "flac",
        CODEC_ID_ALAC => "alac",
        CODEC_ID_AAC => "aac",
        CODEC_ID_MP3 => "mp3",
        CODEC_ID_MP2 => "mp2",
        CODEC_ID_MP1 => "mp1",
        CODEC_ID_VORBIS => "vorbis",
        CODEC_ID_OPUS => "opus",
        CODEC_ID_PCM_S16LE
        | CODEC_ID_PCM_S16BE
        | CODEC_ID_PCM_S24LE
        | CODEC_ID_PCM_S24BE
        | CODEC_ID_PCM_S32LE
        | CODEC_ID_PCM_S32BE
        | CODEC_ID_PCM_F32LE
        | CODEC_ID_PCM_F32BE
        | CODEC_ID_PCM_F64LE
        | CODEC_ID_PCM_F64BE
        | CODEC_ID_PCM_U8 => "pcm",
        _ => "",
    }
}

fn infer_codec_from_ext(ext: &str) -> &'static str {
    match ext {
        "flac" => "flac",
        "alac" => "alac",
        "m4a" | "aac" | "mp4" => "aac",
        "ogg" => "vorbis",
        "opus" => "opus",
        "mp3" => "mp3",
        "wav" | "aiff" | "aif" => "pcm",
        "webm" | "mkv" => "opus",
        _ => "unknown",
    }
}

fn is_lossless_codec(codec: &str, ext: &str) -> bool {
    matches!(
        codec.to_ascii_lowercase().as_str(),
        "flac" | "alac" | "pcm" | "wav" | "aiff"
    ) || matches!(ext, "flac" | "wav" | "aiff" | "aif")
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_encodes_correctly() {
        assert_eq!(encode_base64(b"WaveForm"), "V2F2ZUZvcm0=");
        assert_eq!(encode_base64(b"hi"), "aGk=");
    }

    #[test]
    fn lossless_classification_handles_alac_and_opus() {
        assert!(is_lossless_codec("alac", "m4a"));
        assert!(is_lossless_codec("flac", "flac"));
        assert!(!is_lossless_codec("opus", "webm"));
        assert!(!is_lossless_codec("aac", "m4a"));
    }
}
