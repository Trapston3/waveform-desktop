//! Pure-Rust multi-codec audio decoding powered by Symphonia 0.6.1 + `symphonia-opus` 0.1.3.
//!
//! Supports FLAC (16/24-bit), ALAC, M4A/AAC, OGG Vorbis, Opus, MP3, WAV, AIFF, and WebM/MKV
//! from local files, in-memory buffers, or streaming `MediaSource` adapters (such as YouTube SABR).

use std::fs::File;
use std::io::Cursor;
use std::path::Path;
use std::sync::OnceLock;

use symphonia::core::codecs::audio::{AudioCodecParameters, AudioDecoder, AudioDecoderOptions};
use symphonia::core::codecs::registry::CodecRegistry;
use symphonia::core::common::Tier;
use symphonia::core::errors::Error;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo, TrackType};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::{Time, Timestamp};
use symphonia_opus::OpusDecoder;

static CODEC_REGISTRY: OnceLock<CodecRegistry> = OnceLock::new();

/// Shared codec registry with all default Symphonia codecs plus pure-Rust `OpusDecoder`.
pub fn get_codec_registry() -> &'static CodecRegistry {
    CODEC_REGISTRY.get_or_init(|| {
        let mut codecs = CodecRegistry::new();
        symphonia::default::register_enabled_codecs(&mut codecs);
        codecs.register_audio_decoder_at_tier::<OpusDecoder>(Tier::Fallback);
        codecs
    })
}

/// Complete decoded PCM buffer in interleaved 32-bit float (`[-1.0, 1.0]`).
#[derive(Clone, Debug)]
pub struct DecodedAudio {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
    pub channels: u16,
    pub duration_ms: u64,
    pub bit_depth: Option<u32>,
    pub codec: String,
}

impl DecodedAudio {
    pub fn frame_count(&self) -> usize {
        if self.channels == 0 {
            0
        } else {
            self.samples.len() / self.channels as usize
        }
    }
}

/// Basic audio stream metadata extracted from the active Symphonia audio track.
#[derive(Clone, Debug)]
pub struct StreamAudioInfo {
    pub sample_rate: u32,
    pub channels: u16,
    pub duration_ms: u64,
    pub bit_depth: Option<u32>,
    pub codec: String,
}

/// Streaming packet-by-packet audio decoder supporting seeking and incremental PCM output.
pub struct StreamingDecoder {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track_id: u32,
    info: StreamAudioInfo,
    decoded_frames: u64,
    scratch: Vec<f32>,
}

impl StreamingDecoder {
    /// Open a local audio file for streaming decoding.
    pub fn open_file(path: impl AsRef<Path>) -> Result<Self, String> {
        let path_ref = path.as_ref();
        let file = File::open(path_ref)
            .map_err(|e| format!("Failed to open audio file '{}': {e}", path_ref.display()))?;
        let ext = path_ref.extension().and_then(|v| v.to_str());
        Self::open_source(Box::new(file), ext)
    }

    /// Open an in-memory audio container for streaming decoding.
    pub fn open_bytes(bytes: Vec<u8>, ext_hint: Option<&str>) -> Result<Self, String> {
        Self::open_source(Box::new(Cursor::new(bytes)), ext_hint)
    }

    /// Open any Symphonia `MediaSource` (local file, memory buffer, or HTTP/SABR stream).
    pub fn open_source(
        source: Box<dyn MediaSource>,
        ext_hint: Option<&str>,
    ) -> Result<Self, String> {
        let mss = MediaSourceStream::new(source, Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = ext_hint {
            let trimmed = ext.trim().trim_start_matches('.');
            if !trimmed.is_empty() {
                hint.with_extension(trimmed);
            }
        }

        let format = symphonia::default::get_probe()
            .probe(
                &hint,
                mss,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .map_err(|e| format!("Symphonia probe failed: {e}"))?;

        let track = format
            .default_track(TrackType::Audio)
            .ok_or_else(|| "No audio track found in media container".to_string())?;
        let track_id = track.id;
        let codec_params: AudioCodecParameters = track
            .codec_params
            .as_ref()
            .and_then(|p| p.audio())
            .ok_or_else(|| "Track does not carry audio codec parameters".to_string())?
            .clone();

        let sample_rate = codec_params.sample_rate.unwrap_or(48_000);
        let channels = codec_params
            .channels
            .as_ref()
            .map(|c| c.count() as u16)
            .filter(|&c| c > 0)
            .unwrap_or(2);
        let bit_depth = codec_params.bits_per_sample;
        let duration_ms = match (track.num_frames, track.time_base) {
            (Some(frames), Some(tb)) if sample_rate > 0 => tb
                .calc_time(Timestamp::from(frames as i64))
                .map(|t| t.as_millis().max(0) as u64)
                .unwrap_or(0),
            (Some(frames), None) if sample_rate > 0 => {
                (frames.saturating_mul(1000)) / sample_rate as u64
            }
            _ => 0,
        };

        let codec = codec_name_from_params(&codec_params, ext_hint);
        let decoder = get_codec_registry()
            .make_audio_decoder(&codec_params, &AudioDecoderOptions::default())
            .map_err(|e| format!("Failed to create audio decoder ({codec}): {e}"))?;

        Ok(Self {
            format,
            decoder,
            track_id,
            info: StreamAudioInfo {
                sample_rate,
                channels,
                duration_ms,
                bit_depth,
                codec,
            },
            decoded_frames: 0,
            scratch: Vec::with_capacity(8192),
        })
    }

    pub fn info(&self) -> &StreamAudioInfo {
        &self.info
    }

    /// Seek to the requested millisecond position. Returns the actual landed position in ms.
    pub fn seek_ms(&mut self, target_ms: u64) -> Result<u64, String> {
        let seek_time = Time::from_millis_u64(target_ms);
        let seeked = self
            .format
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time: seek_time,
                    track_id: Some(self.track_id),
                },
            )
            .or_else(|_| {
                self.format.seek(
                    SeekMode::Coarse,
                    SeekTo::Time {
                        time: seek_time,
                        track_id: Some(self.track_id),
                    },
                )
            })
            .map_err(|e| format!("Seek to {target_ms}ms failed: {e}"))?;

        self.decoder.reset();
        let actual_ms = if self.info.sample_rate > 0 {
            let frames = seeked.actual_ts.get().max(0) as u64;
            self.decoded_frames = frames;
            if let Some(track) = self.format.tracks().iter().find(|t| t.id == self.track_id) {
                if let Some(tb) = track.time_base {
                    tb.calc_time(seeked.actual_ts)
                        .map(|t| t.as_millis().max(0) as u64)
                        .unwrap_or(target_ms)
                } else {
                    (frames * 1000) / self.info.sample_rate as u64
                }
            } else {
                target_ms
            }
        } else {
            target_ms
        };
        Ok(actual_ms)
    }

    /// Decode the next packet and append interleaved stereo `f32` samples to `out_stereo`.
    /// Returns `Ok(true)` if samples were produced or decoding can continue, `Ok(false)` on EOF.
    pub fn decode_next_stereo(&mut self, out_stereo: &mut Vec<f32>) -> Result<bool, String> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(Some(packet)) => packet,
                Ok(None) => return Ok(false),
                Err(Error::IoError(err))
                    if err.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    return Ok(false);
                }
                Err(Error::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(err) => return Err(format!("Demux packet error: {err}")),
            };

            if packet.track_id != self.track_id {
                continue;
            }

            let decoded = match self.decoder.decode(&packet) {
                Ok(buf) => buf,
                Err(Error::DecodeError(_)) => continue,
                Err(Error::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(err) => return Err(format!("Audio decode error: {err}")),
            };

            let frames = decoded.frames();
            if frames == 0 {
                continue;
            }

            let spec = decoded.spec();
            let rate = spec.rate();
            let ch = spec.channels().count().max(1) as u16;
            if rate > 0 {
                self.info.sample_rate = rate;
            }
            self.info.channels = ch;
            self.decoded_frames = self.decoded_frames.saturating_add(frames as u64);

            self.scratch.clear();
            decoded.copy_to_vec_interleaved::<f32>(&mut self.scratch);

            if ch == 2 {
                out_stereo.extend_from_slice(&self.scratch);
            } else if ch == 1 {
                out_stereo.reserve(frames * 2);
                for &s in &self.scratch {
                    out_stereo.push(s);
                    out_stereo.push(s);
                }
            } else {
                let stride = ch as usize;
                out_stereo.reserve(frames * 2);
                for frame in self.scratch.chunks_exact(stride) {
                    out_stereo.push(frame[0]);
                    out_stereo.push(frame[1]);
                }
            }
            return Ok(true);
        }
    }

    /// Decode the next packet preserving original channel count into `out_interleaved`.
    pub fn decode_next_native(&mut self, out_interleaved: &mut Vec<f32>) -> Result<bool, String> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(Some(packet)) => packet,
                Ok(None) => return Ok(false),
                Err(Error::IoError(err))
                    if err.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    return Ok(false);
                }
                Err(Error::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(err) => return Err(format!("Demux packet error: {err}")),
            };

            if packet.track_id != self.track_id {
                continue;
            }

            let decoded = match self.decoder.decode(&packet) {
                Ok(buf) => buf,
                Err(Error::DecodeError(_)) => continue,
                Err(Error::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(err) => return Err(format!("Audio decode error: {err}")),
            };

            let frames = decoded.frames();
            if frames == 0 {
                continue;
            }

            let spec = decoded.spec();
            if spec.rate() > 0 {
                self.info.sample_rate = spec.rate();
            }
            self.info.channels = spec.channels().count().max(1) as u16;
            self.decoded_frames = self.decoded_frames.saturating_add(frames as u64);

            self.scratch.clear();
            decoded.copy_to_vec_interleaved::<f32>(&mut self.scratch);
            out_interleaved.extend_from_slice(&self.scratch);
            return Ok(true);
        }
    }
}

/// High-quality streaming cubic-Hermite stereo resampler with zero-cost bypass when rates match.
#[derive(Clone, Debug)]
pub struct StereoResampler {
    in_rate: u32,
    out_rate: u32,
    phase: f64,
    history: [[f32; 2]; 4],
    primed: usize,
}

impl StereoResampler {
    pub fn new(in_rate: u32, out_rate: u32) -> Self {
        Self {
            in_rate: in_rate.max(1),
            out_rate: out_rate.max(1),
            phase: 0.0,
            history: [[0.0; 2]; 4],
            primed: 0,
        }
    }

    pub fn set_rates(&mut self, in_rate: u32, out_rate: u32) {
        let nr = in_rate.max(1);
        let no = out_rate.max(1);
        if self.in_rate != nr || self.out_rate != no {
            self.in_rate = nr;
            self.out_rate = no;
            self.reset();
        }
    }

    pub fn reset(&mut self) {
        self.phase = 0.0;
        self.history = [[0.0; 2]; 4];
        self.primed = 0;
    }

    /// Process interleaved stereo input and append resampled interleaved stereo frames to `out`.
    pub fn process_interleaved(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.in_rate == self.out_rate {
            out.extend_from_slice(input);
            return;
        }
        let step = self.in_rate as f64 / self.out_rate as f64;
        self.process_with_ratio(input, step, out);
    }

    /// Process interleaved stereo input with an arbitrary playback step ratio (`in_frames / out_frame`).
    /// Used both for sample-rate conversion and smooth DJ Automix tempo ramping.
    pub fn process_with_ratio(&mut self, input: &[f32], step: f64, out: &mut Vec<f32>) {
        let step = step.clamp(0.25, 4.0);
        if (step - 1.0).abs() < 1e-6 && self.phase.abs() < 1e-6 {
            out.extend_from_slice(input);
            return;
        }
        let in_frames = input.len() / 2;
        if in_frames == 0 {
            return;
        }
        let est_out = ((in_frames as f64 / step).ceil() as usize + 4) * 2;
        out.reserve(est_out);

        for f in 0..in_frames {
            let sample = [input[f * 2], input[f * 2 + 1]];
            self.history[0] = self.history[1];
            self.history[1] = self.history[2];
            self.history[2] = self.history[3];
            self.history[3] = sample;
            if self.primed < 4 {
                self.primed += 1;
                if self.primed < 4 {
                    continue;
                }
            }

            while self.phase < 1.0 {
                let t = self.phase as f32;
                for ch in 0..2 {
                    let y0 = self.history[0][ch];
                    let y1 = self.history[1][ch];
                    let y2 = self.history[2][ch];
                    let y3 = self.history[3][ch];
                    let c0 = y1;
                    let c1 = 0.5 * (y2 - y0);
                    let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
                    let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
                    let val = ((c3 * t + c2) * t + c1) * t + c0;
                    out.push(val);
                }
                self.phase += step;
            }
            self.phase -= 1.0;
        }
    }
}

/// Decode an entire local audio file into interleaved `f32` PCM.
pub fn decode_file(path: impl AsRef<Path>) -> Result<DecodedAudio, String> {
    let mut stream = StreamingDecoder::open_file(path)?;
    let mut samples = Vec::new();
    while stream.decode_next_native(&mut samples)? {}
    let info = stream.info().clone();
    if samples.is_empty() || info.sample_rate == 0 {
        return Err("No audio frames decoded".to_string());
    }
    let ch = info.channels.max(1);
    let computed_ms = ((samples.len() / ch as usize) as u64 * 1000) / info.sample_rate as u64;
    Ok(DecodedAudio {
        samples,
        sample_rate: info.sample_rate,
        channels: ch,
        duration_ms: if info.duration_ms > 0 {
            info.duration_ms
        } else {
            computed_ms
        },
        bit_depth: info.bit_depth,
        codec: info.codec,
    })
}

/// Decode an entire file into interleaved stereo `f32` PCM resampled to `target_rate`.
pub fn decode_file_stereo_resampled(
    path: impl AsRef<Path>,
    target_rate: u32,
) -> Result<DecodedAudio, String> {
    let mut stream = StreamingDecoder::open_file(path)?;
    let mut raw_stereo = Vec::new();
    let mut resampled = Vec::new();
    let mut resampler = StereoResampler::new(stream.info().sample_rate, target_rate);
    while stream.decode_next_stereo(&mut raw_stereo)? {
        resampler.set_rates(stream.info().sample_rate, target_rate);
        resampler.process_interleaved(&raw_stereo, &mut resampled);
        raw_stereo.clear();
    }
    let info = stream.info().clone();
    if resampled.is_empty() {
        return Err("No audio frames decoded".to_string());
    }
    let computed_ms = ((resampled.len() / 2) as u64 * 1000) / target_rate.max(1) as u64;
    Ok(DecodedAudio {
        samples: resampled,
        sample_rate: target_rate,
        channels: 2,
        duration_ms: if info.duration_ms > 0 {
            info.duration_ms
        } else {
            computed_ms
        },
        bit_depth: info.bit_depth,
        codec: info.codec,
    })
}

fn codec_name_from_params(params: &AudioCodecParameters, ext_hint: Option<&str>) -> String {
    use symphonia::core::codecs::audio::well_known::*;
    match params.codec {
        CODEC_ID_FLAC => "flac".to_string(),
        CODEC_ID_ALAC => "alac".to_string(),
        CODEC_ID_AAC => "aac".to_string(),
        CODEC_ID_MP3 => "mp3".to_string(),
        CODEC_ID_MP2 => "mp2".to_string(),
        CODEC_ID_MP1 => "mp1".to_string(),
        CODEC_ID_VORBIS => "vorbis".to_string(),
        CODEC_ID_OPUS => "opus".to_string(),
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
        | CODEC_ID_PCM_U8 => "pcm".to_string(),
        _ => ext_hint
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| !e.is_empty())
            .unwrap_or_else(|| format!("{:?}", params.codec)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use symphonia::core::codecs::audio::well_known::CODEC_ID_OPUS;
    use symphonia::core::packet::PacketRef;
    use symphonia::core::units::{Duration, Timestamp};

    #[test]
    fn opus_decoder_is_registered_in_codec_registry() {
        let opus_head: [u8; 19] = [
            b'O', b'p', b'u', b's', b'H', b'e', b'a', b'd', 1, 2, 0x38, 0x01, 0x80, 0xBB, 0x00,
            0x00, 0x00, 0x00, 0,
        ];
        let mut params = AudioCodecParameters::new();
        params
            .for_codec(CODEC_ID_OPUS)
            .with_extra_data(Box::new(opus_head));
        let mut dec = get_codec_registry()
            .make_audio_decoder(&params, &AudioDecoderOptions::default())
            .expect("OpusDecoder must be registered");
        let packet_bytes = [0xFCu8, 0xFF, 0xFE];
        let pkt = PacketRef::new(0, Timestamp::from(0u32), Duration::from(960u64), &packet_bytes);
        let decoded = dec.decode_ref(&pkt).expect("Opus frame decode");
        assert_eq!(decoded.frames(), 960);
    }

    #[test]
    fn resampler_preserves_identity_and_scales_duration() {
        let mut identity = StereoResampler::new(48_000, 48_000);
        let input: Vec<f32> = (0..200).map(|i| (i as f32 * 0.05).sin()).collect();
        let mut out = Vec::new();
        identity.process_interleaved(&input, &mut out);
        assert_eq!(input, out);

        let mut up = StereoResampler::new(44_100, 48_000);
        let stereo_44k = vec![0.25f32; 4410 * 2];
        let mut out_48k = Vec::new();
        up.process_interleaved(&stereo_44k, &mut out_48k);
        let out_frames = out_48k.len() / 2;
        assert!(
            (4700..=4900).contains(&out_frames),
            "Expected ~4800 frames, got {out_frames}"
        );
    }
}
