//! Unified pure-Rust playback engine orchestrating multi-codec decoding, YouTube SABR streaming,
//! gapless next-track pre-decoding, 10-band & AutoEQ biquad cascade, continuous Vocal/Karaoke fader,
//! BitChord Smart DJ Automix, EBU R128 loudness normalization, `-0.3 dBTP` limiting, FFT telemetry,
//! and hardware clock synchronization over WASAPI Exclusive / `cpal`.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use parking_lot::{Mutex, RwLock};
use realfft::num_complex::Complex;
use realfft::{RealFftPlanner, RealToComplex};
use serde::{Deserialize, Serialize};

use crate::autoeq::AutoEqFilter;
use crate::decoder::{
    decode_file_stereo_resampled, decode_http_stereo_resampled, StereoResampler, StreamingDecoder,
};
use crate::dsp::perceptual_volume_gain;
use crate::loudness::{LoudnessConfig, LoudnessProcessor};
use crate::mixer::{
    build_track_mix_profile_from_pcm, AutomixConfig, AutomixEngine, AutomixTelemetry,
    TrackMixProfile,
};
use crate::output::{list_output_devices, AudioOutput, OutputDeviceInfo, SpscRingBuffer};
use crate::sabr::{HttpRangeMediaSource, SabrHttpMediaSource, SabrStreamOptions, SabrTelemetry};
use crate::vocal_live::VocalLiveProcessor;

const EQ_BAND_FREQS: [f64; 10] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];
const SPECTRUM_FFT_SIZE: usize = 512;
const SPECTRUM_BINS: usize = 64;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackStatus {
    #[default]
    Idle,
    Loading,
    Playing,
    Paused,
    Ended,
    Error,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineSnapshot {
    pub state: PlaybackStatus,
    pub track_id: Option<String>,
    pub title: Option<String>,
    pub codec: Option<String>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub buffered_ms: u64,
    pub sample_rate: u32,
    pub channels: u16,
    pub exclusive_mode_requested: bool,
    pub exclusive_active: bool,
    pub active_output_device: Option<String>,
    pub fallback_reason: Option<String>,
    pub underrun_count: u64,
    pub volume: f32,
    pub vocal_level: f32,
    pub acapella_solo: bool,
    pub lufs_enabled: bool,
    pub target_lufs: f64,
    pub measured_lufs: Option<f64>,
    pub true_peak_limiter: bool,
    pub automix: AutomixTelemetry,
    pub sabr: Option<SabrTelemetry>,
    pub last_error: Option<String>,
}

/// Stereo Direct-Form-II transposed biquad filter for real-time 10-band EQ & AutoEQ.
#[derive(Clone, Debug)]
struct StereoBiquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: [f64; 2],
    z2: [f64; 2],
}

impl StereoBiquad {
    fn from_peaking(freq_hz: f64, q: f64, gain_db: f64, sample_rate: u32) -> Self {
        Self::from_type("PK", freq_hz, q, gain_db, sample_rate)
    }

    fn from_type(kind: &str, freq_hz: f64, q: f64, gain_db: f64, sample_rate: u32) -> Self {
        let sr = sample_rate.max(8_000) as f64;
        let f0 = freq_hz.clamp(16.0, sr * 0.45);
        let q = q.max(0.1);
        let a = 10.0f64.powf(gain_db / 40.0);
        let w0 = 2.0 * std::f64::consts::PI * f0 / sr;
        let cos_w0 = w0.cos();
        let sin_w0 = w0.sin();
        let alpha = sin_w0 / (2.0 * q);
        let upper = kind.to_ascii_uppercase();

        let (b0, b1, b2, a0, a1, a2) = if upper.starts_with("LS") {
            let sq = 2.0 * a.sqrt() * alpha;
            (
                a * ((a + 1.0) - (a - 1.0) * cos_w0 + sq),
                2.0 * a * ((a - 1.0) - (a + 1.0) * cos_w0),
                a * ((a + 1.0) - (a - 1.0) * cos_w0 - sq),
                (a + 1.0) + (a - 1.0) * cos_w0 + sq,
                -2.0 * ((a - 1.0) + (a + 1.0) * cos_w0),
                (a + 1.0) + (a - 1.0) * cos_w0 - sq,
            )
        } else if upper.starts_with("HS") {
            let sq = 2.0 * a.sqrt() * alpha;
            (
                a * ((a + 1.0) + (a - 1.0) * cos_w0 + sq),
                -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0),
                a * ((a + 1.0) + (a - 1.0) * cos_w0 - sq),
                (a + 1.0) - (a - 1.0) * cos_w0 + sq,
                2.0 * ((a - 1.0) - (a + 1.0) * cos_w0),
                (a + 1.0) - (a - 1.0) * cos_w0 - sq,
            )
        } else {
            // Peaking EQ
            (
                1.0 + alpha * a,
                -2.0 * cos_w0,
                1.0 - alpha * a,
                1.0 + alpha / a,
                -2.0 * cos_w0,
                1.0 - alpha / a,
            )
        };

        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: [0.0; 2],
            z2: [0.0; 2],
        }
    }

    #[inline]
    fn process_stereo(&mut self, pcm: &mut [f32]) {
        for frame in pcm.chunks_exact_mut(2) {
            for c in 0..2 {
                let x = frame[c] as f64;
                let y = self.b0 * x + self.z1[c];
                self.z1[c] = self.b1 * x - self.a1 * y + self.z2[c];
                self.z2[c] = self.b2 * x - self.a2 * y;
                frame[c] = y as f32;
            }
        }
    }
}

struct EqChain {
    enabled: bool,
    gains_db: [f32; 10],
    preamp_db: f32,
    autoeq_filters: Vec<AutoEqFilter>,
    sample_rate: u32,
    biquads: Vec<StereoBiquad>,
    dirty: bool,
}

impl Default for EqChain {
    fn default() -> Self {
        Self {
            enabled: false,
            gains_db: [0.0; 10],
            preamp_db: 0.0,
            autoeq_filters: Vec::new(),
            sample_rate: 48_000,
            biquads: Vec::new(),
            dirty: false,
        }
    }
}

impl EqChain {
    fn rebuild_if_needed(&mut self, sample_rate: u32) {
        if !self.dirty && self.sample_rate == sample_rate {
            return;
        }
        self.sample_rate = sample_rate;
        self.dirty = false;
        self.biquads.clear();

        if !self.enabled {
            return;
        }
        for (i, &gain_db) in self.gains_db.iter().enumerate() {
            if gain_db.abs() > 0.05 {
                let q = if i == 0 || i == 9 { 0.85 } else { 1.41 };
                self.biquads
                    .push(StereoBiquad::from_peaking(EQ_BAND_FREQS[i], q, gain_db as f64, sample_rate));
            }
        }
        for f in &self.autoeq_filters {
            if f.gain_db.abs() > 0.05 {
                self.biquads.push(StereoBiquad::from_type(
                    &f.filter_type,
                    f.freq as f64,
                    f.q,
                    f.gain_db,
                    sample_rate,
                ));
            }
        }
    }

    fn process(&mut self, pcm: &mut [f32], sample_rate: u32) {
        self.rebuild_if_needed(sample_rate);
        if !self.enabled {
            return;
        }
        if self.preamp_db.abs() > 0.05 {
            let lin = 10.0f32.powf(self.preamp_db / 20.0);
            for s in pcm.iter_mut() {
                *s *= lin;
            }
        }
        for bq in &mut self.biquads {
            bq.process_stereo(pcm);
        }
    }
}

struct PreloadedTrack {
    track_id: String,
    title: String,
    codec: String,
    duration_ms: u64,
    sample_rate: u32,
    samples_stereo: Vec<f32>,
    #[allow(dead_code)]
    mix_profile: TrackMixProfile,
}

struct PlaybackSlot {
    decoder: Option<StreamingDecoder>,
    resampler: StereoResampler,
    preloaded_next: Option<PreloadedTrack>,
    preloaded_pcm_cursor: Option<(PreloadedTrack, usize)>,
    seek_base_ms: u64,
    decoded_frames_since_seek: u64,
    track_id: Option<String>,
    title: Option<String>,
    codec: Option<String>,
    duration_ms: u64,
    sabr_telemetry: Option<Arc<RwLock<SabrTelemetry>>>,
}

struct SharedDspState {
    eq: EqChain,
    vocal: VocalLiveProcessor,
    loudness: LoudnessProcessor,
    automix: AutomixEngine,
    volume: f32,
    exclusive_requested: bool,
    preferred_device: Option<String>,
    spectrum: [f32; SPECTRUM_BINS],
    waveform: [f32; 128],
}

impl Default for SharedDspState {
    fn default() -> Self {
        Self {
            eq: EqChain::default(),
            vocal: VocalLiveProcessor::new(48_000),
            loudness: LoudnessProcessor::new(48_000, 2),
            automix: AutomixEngine::new(48_000),
            volume: 1.0,
            exclusive_requested: false,
            preferred_device: None,
            spectrum: [0.0; SPECTRUM_BINS],
            waveform: [0.0; 128],
        }
    }
}

pub struct NativeAudioEngine {
    output: Arc<Mutex<AudioOutput>>,
    output_gain_bits: Arc<AtomicU32>,
    load_generation: Arc<AtomicU64>,
    slot: Arc<Mutex<PlaybackSlot>>,
    dsp: Arc<Mutex<SharedDspState>>,
    snapshot: Arc<RwLock<EngineSnapshot>>,
    shutdown: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl Default for NativeAudioEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl NativeAudioEngine {
    pub fn new() -> Self {
        let ring = Arc::new(SpscRingBuffer::new(48_000));
        let output_gain_bits = Arc::new(AtomicU32::new(perceptual_volume_gain(1.0).to_bits()));
        let output = Arc::new(Mutex::new(AudioOutput::with_output_gain(
            ring,
            output_gain_bits.clone(),
        )));
        let load_generation = Arc::new(AtomicU64::new(0));
        let slot = Arc::new(Mutex::new(PlaybackSlot {
            decoder: None,
            resampler: StereoResampler::new(48_000, 48_000),
            preloaded_next: None,
            preloaded_pcm_cursor: None,
            seek_base_ms: 0,
            decoded_frames_since_seek: 0,
            track_id: None,
            title: None,
            codec: None,
            duration_ms: 0,
            sabr_telemetry: None,
        }));
        let dsp = Arc::new(Mutex::new(SharedDspState::default()));
        let snapshot = Arc::new(RwLock::new(EngineSnapshot {
            sample_rate: 48_000,
            channels: 2,
            volume: 1.0,
            vocal_level: 1.0,
            lufs_enabled: true,
            target_lufs: -14.0,
            true_peak_limiter: true,
            ..Default::default()
        }));
        let shutdown = Arc::new(AtomicBool::new(false));

        let w_out = output.clone();
        let w_slot = slot.clone();
        let w_dsp = dsp.clone();
        let w_snap = snapshot.clone();
        let w_stop = shutdown.clone();

        let worker = thread::Builder::new()
            .name("waveform-native-feeder".to_string())
            .spawn(move || feeder_loop(w_out, w_slot, w_dsp, w_snap, w_stop))
            .ok();

        Self {
            output,
            output_gain_bits,
            load_generation,
            slot,
            dsp,
            snapshot,
            shutdown,
            worker,
        }
    }

    pub fn list_devices(&self) -> Vec<OutputDeviceInfo> {
        list_output_devices()
    }

    pub fn load_local_track(
        &self,
        track_id: &str,
        path: impl AsRef<Path>,
        title: Option<&str>,
        autoplay: bool,
    ) -> Result<EngineSnapshot, String> {
        let gen_id = self.load_generation.fetch_add(1, Ordering::AcqRel) + 1;
        let path_ref = path.as_ref();
        let decoder = StreamingDecoder::open_file(path_ref)?;
        let info = decoder.info().clone();
        let meta = crate::probe::probe_track_metadata(path_ref).ok();
        let resolved_title = title
            .map(|s| s.to_string())
            .or_else(|| meta.as_ref().and_then(|m| m.title.clone()))
            .or_else(|| {
                path_ref
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_string())
            });
        let duration_ms = info
            .duration_ms
            .max(meta.as_ref().map(|m| m.duration_ms).unwrap_or(0));

        self.activate_decoder(
            track_id,
            resolved_title,
            decoder,
            info.sample_rate,
            info.codec,
            duration_ms,
            None,
            autoplay,
            Some(gen_id),
        )
    }

    pub fn load_youtube_stream(
        &self,
        track_id: &str,
        video_id: &str,
        sabr_opts: &SabrStreamOptions,
        title: Option<&str>,
        autoplay: bool,
    ) -> Result<EngineSnapshot, String> {
        let gen_id = self.load_generation.fetch_add(1, Ordering::AcqRel) + 1;
        let source = SabrHttpMediaSource::connect(video_id, sabr_opts)?;
        let telemetry = source.telemetry_handle();
        let sabr_dur_ms = source.duration_ms();
        let decoder = StreamingDecoder::open_http_source(
            source,
            None,
            None,
            Some(sabr_dur_ms),
        )?;
        let info = decoder.info().clone();
        let duration_ms = info.duration_ms.max(sabr_dur_ms);

        self.activate_decoder(
            track_id,
            title.map(|s| s.to_string()),
            decoder,
            info.sample_rate,
            info.codec,
            duration_ms,
            Some(telemetry),
            autoplay,
            Some(gen_id),
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn load_http_stream(
        &self,
        track_id: &str,
        url: &str,
        headers: Vec<(String, String)>,
        mime_hint: Option<&str>,
        duration_ms: Option<u64>,
        title: Option<&str>,
        autoplay: bool,
    ) -> Result<EngineSnapshot, String> {
        let gen_id = self.load_generation.fetch_add(1, Ordering::AcqRel) + 1;
        let dur_fallback = duration_ms.unwrap_or(0);
        let source = HttpRangeMediaSource::from_http(
            url,
            headers,
            mime_hint.map(|s| s.to_string()),
            dur_fallback,
            None,
        );
        let telemetry = source.telemetry_handle();
        let decoder = StreamingDecoder::open_http_source(
            source,
            mime_hint,
            Some(url),
            duration_ms,
        )?;
        let info = decoder.info().clone();
        let resolved_dur = info.duration_ms.max(dur_fallback);

        self.activate_decoder(
            track_id,
            title.map(|s| s.to_string()),
            decoder,
            info.sample_rate,
            info.codec,
            resolved_dur,
            Some(telemetry),
            autoplay,
            Some(gen_id),
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn activate_decoder(
        &self,
        track_id: &str,
        title: Option<String>,
        decoder: StreamingDecoder,
        track_rate: u32,
        codec: String,
        duration_ms: u64,
        sabr_telemetry: Option<Arc<RwLock<SabrTelemetry>>>,
        autoplay: bool,
        gen_id: Option<u64>,
    ) -> Result<EngineSnapshot, String> {
        if let Some(g) = gen_id {
            if self.load_generation.load(Ordering::Acquire) != g {
                return Ok(self.get_state());
            }
        }
        let (excl, dev_name, out_rate) = {
            let mut out = self.output.lock();
            if let Some(g) = gen_id {
                if self.load_generation.load(Ordering::Acquire) != g {
                    return Ok(self.get_state());
                }
            }
            out.ring().set_paused_or_stopped(true);
            out.ring().clear();
            out.reset_consumed_frames();

            let (excl, dev) = {
                let d = self.dsp.lock();
                (d.exclusive_requested, d.preferred_device.clone())
            };
            let snap = out.start(track_rate, dev.as_deref(), excl)?;
            if autoplay {
                out.ring().set_paused_or_stopped(false);
            }
            (snap.exclusive_active, snap.active_device, snap.sample_rate)
        };

        {
            let mut d = self.dsp.lock();
            d.vocal.set_sample_rate(out_rate);
            d.vocal.reset();
            d.vocal.set_onnx_vocal_stem(None);
            d.loudness.set_format(out_rate, 2);
            d.loudness.reset_for_new_track(None);
            d.automix.abort();
            d.automix.set_sample_rate(out_rate);
            d.eq.dirty = true;
        }

        {
            let mut slot = self.slot.lock();
            slot.decoder = Some(decoder);
            slot.preloaded_pcm_cursor = None;
            slot.resampler.set_rates(track_rate, out_rate);
            slot.seek_base_ms = 0;
            slot.decoded_frames_since_seek = 0;
            slot.track_id = Some(track_id.to_string());
            slot.title = title.clone();
            slot.codec = Some(codec.clone());
            slot.duration_ms = duration_ms;
            slot.sabr_telemetry = sabr_telemetry;
        }

        {
            let mut snap = self.snapshot.write();
            snap.state = if autoplay {
                PlaybackStatus::Playing
            } else {
                PlaybackStatus::Paused
            };
            snap.track_id = Some(track_id.to_string());
            snap.title = title;
            snap.codec = Some(codec);
            snap.position_ms = 0;
            snap.duration_ms = duration_ms;
            snap.sample_rate = out_rate;
            snap.exclusive_active = excl;
            snap.active_output_device = dev_name;
            snap.last_error = None;
        }

        Ok(self.get_state())
    }

    /// Gapless next-track pre-decoder: decodes and prepares next track off-thread for zero-gap handoff
    /// or beat-locked Smart DJ Automix!
    pub fn preload_next_local(
        &self,
        track_id: &str,
        path: impl AsRef<Path>,
        title: Option<&str>,
    ) -> Result<TrackMixProfile, String> {
        let out_rate = self.snapshot.read().sample_rate.max(44_100);
        let path_ref = path.as_ref();
        let decoded = decode_file_stereo_resampled(path_ref, out_rate)?;
        let resolved_title = title
            .map(|s| s.to_string())
            .unwrap_or_else(|| track_id.to_string());
        let profile = build_track_mix_profile_from_pcm(
            track_id,
            &resolved_title,
            &decoded.samples,
            out_rate,
            None,
        );
        let preloaded = PreloadedTrack {
            track_id: track_id.to_string(),
            title: resolved_title,
            codec: decoded.codec,
            duration_ms: decoded.duration_ms,
            sample_rate: out_rate,
            samples_stereo: decoded.samples,
            mix_profile: profile.clone(),
        };
        self.slot.lock().preloaded_next = Some(preloaded);
        Ok(profile)
    }

    /// Gapless next-track pre-decoder for online HTTP/SABR proxy streams.
    pub fn preload_next_http(
        &self,
        track_id: &str,
        url: &str,
        headers: Vec<(String, String)>,
        mime_hint: Option<&str>,
        duration_ms: Option<u64>,
        title: Option<&str>,
    ) -> Result<TrackMixProfile, String> {
        let out_rate = self.snapshot.read().sample_rate.max(44_100);
        let dur_fallback = duration_ms.unwrap_or(0);
        let source = HttpRangeMediaSource::from_http(
            url,
            headers,
            mime_hint.map(|s| s.to_string()),
            dur_fallback,
            None,
        );
        let decoded = decode_http_stereo_resampled(
            source,
            mime_hint,
            Some(url),
            duration_ms,
            out_rate,
        )?;
        let resolved_title = title
            .map(|s| s.to_string())
            .unwrap_or_else(|| track_id.to_string());
        let profile = build_track_mix_profile_from_pcm(
            track_id,
            &resolved_title,
            &decoded.samples,
            out_rate,
            None,
        );
        let preloaded = PreloadedTrack {
            track_id: track_id.to_string(),
            title: resolved_title,
            codec: decoded.codec,
            duration_ms: decoded.duration_ms.max(dur_fallback),
            sample_rate: out_rate,
            samples_stereo: decoded.samples,
            mix_profile: profile.clone(),
        };
        self.slot.lock().preloaded_next = Some(preloaded);
        Ok(profile)
    }

    pub fn play(&self) {
        self.output.lock().ring().set_paused_or_stopped(false);
        let mut snap = self.snapshot.write();
        if snap.track_id.is_some() {
            snap.state = PlaybackStatus::Playing;
        }
    }

    pub fn pause(&self) {
        self.output.lock().ring().set_paused_or_stopped(true);
        let mut snap = self.snapshot.write();
        if snap.state == PlaybackStatus::Playing {
            snap.state = PlaybackStatus::Paused;
        }
    }

    pub fn stop(&self) {
        self.load_generation.fetch_add(1, Ordering::AcqRel);
        {
            let mut out = self.output.lock();
            out.stop();
            out.ring().clear();
            out.reset_consumed_frames();
        }
        {
            let mut slot = self.slot.lock();
            slot.decoder = None;
            slot.preloaded_next = None;
            slot.preloaded_pcm_cursor = None;
            slot.track_id = None;
        }
        self.dsp.lock().automix.abort();
        let mut snap = self.snapshot.write();
        *snap = EngineSnapshot {
            sample_rate: snap.sample_rate,
            channels: snap.channels,
            volume: snap.volume,
            vocal_level: snap.vocal_level,
            lufs_enabled: snap.lufs_enabled,
            target_lufs: snap.target_lufs,
            true_peak_limiter: snap.true_peak_limiter,
            ..Default::default()
        };
    }

    pub fn seek_ms(&self, target_ms: u64) -> Result<u64, String> {
        self.dsp.lock().automix.abort();
        let was_playing = self.snapshot.read().state == PlaybackStatus::Playing;
        {
            let out = self.output.lock();
            out.ring().set_paused_or_stopped(true);
            out.ring().clear();
            out.reset_consumed_frames();
        }

        // Release `output` lock before potentially blocking network HTTP range seeks!
        let seek_res = {
            let mut slot = self.slot.lock();
            let res = if let Some(ref mut dec) = slot.decoder {
                dec.seek_ms(target_ms)
            } else if let Some((ref pre, ref mut cursor)) = slot.preloaded_pcm_cursor {
                let target_frame =
                    ((target_ms * pre.sample_rate.max(1) as u64) / 1000) as usize;
                *cursor = target_frame.min(pre.samples_stereo.len() / 2);
                Ok(target_ms)
            } else {
                Ok(target_ms)
            };
            if let Ok(actual) = res {
                slot.seek_base_ms = actual;
                slot.decoded_frames_since_seek = 0;
                slot.resampler.reset();
            }
            res
        };

        if was_playing {
            self.output.lock().ring().set_paused_or_stopped(false);
        }

        let landed_ms = seek_res?;
        self.snapshot.write().position_ms = landed_ms;
        Ok(landed_ms)
    }

    pub fn set_volume(&self, volume: f32) {
        let v = volume.clamp(0.0, 1.5);
        let linear_gain = perceptual_volume_gain(v);
        self.output_gain_bits
            .store(linear_gain.to_bits(), Ordering::Release);
        self.dsp.lock().volume = v;
        self.snapshot.write().volume = v;
    }

    pub fn set_eq_state(&self, enabled: bool, preamp_db: f32, gains_db: [f32; 10]) {
        let mut d = self.dsp.lock();
        d.eq.enabled = enabled;
        d.eq.preamp_db = preamp_db;
        d.eq.gains_db = gains_db;
        d.eq.dirty = true;
    }

    pub fn set_autoeq_filters(&self, filters: Vec<AutoEqFilter>) {
        let mut d = self.dsp.lock();
        d.eq.autoeq_filters = filters;
        d.eq.dirty = true;
    }

    pub fn set_vocal_level(&self, level: f32) {
        let clamped = level.clamp(0.0, 2.0);
        self.dsp.lock().vocal.set_vocal_level(clamped);
        self.snapshot.write().vocal_level = clamped;
    }

    pub fn set_acapella_solo(&self, solo: bool) {
        self.dsp.lock().vocal.set_acapella_solo(solo);
        self.snapshot.write().acapella_solo = solo;
    }

    pub fn set_vocal_stem(&self, stem: Option<Arc<Vec<f32>>>) {
        self.dsp.lock().vocal.set_onnx_vocal_stem(stem);
    }

    pub fn set_loudness_config(&self, cfg: LoudnessConfig) {
        self.dsp.lock().loudness.set_config(cfg.clone());
        let mut snap = self.snapshot.write();
        snap.lufs_enabled = cfg.enabled;
        snap.target_lufs = cfg.target_lufs;
        snap.true_peak_limiter = cfg.true_peak_limiter;
    }

    pub fn set_exclusive_mode(&self, enabled: bool) {
        {
            self.dsp.lock().exclusive_requested = enabled;
            self.snapshot.write().exclusive_mode_requested = enabled;
        }
        // If actively loaded, apply seamlessly via restart/fallback without dropping position.
        if self.slot.lock().track_id.is_some() {
            let pos = self.get_state().position_ms;
            let was_playing = self.snapshot.read().state == PlaybackStatus::Playing;
            let (dev, excl, rate) = {
                let d = self.dsp.lock();
                (
                    d.preferred_device.clone(),
                    d.exclusive_requested,
                    self.snapshot.read().sample_rate.max(44_100),
                )
            };
            let mut out = self.output.lock();
            out.ring().clear();
            out.reset_consumed_frames();
            if let Ok(osnap) = out.start(rate, dev.as_deref(), excl) {
                self.slot.lock().seek_base_ms = pos;
                if was_playing {
                    out.ring().set_paused_or_stopped(false);
                }
                let mut s = self.snapshot.write();
                s.exclusive_active = osnap.exclusive_active;
                s.active_output_device = osnap.active_device;
                s.fallback_reason = osnap.fallback_reason;
            }
        }
    }

    pub fn set_output_device(&self, device_name: Option<String>) {
        self.dsp.lock().preferred_device = device_name;
    }

    pub fn set_automix_config(&self, cfg: AutomixConfig) {
        let mut d = self.dsp.lock();
        let enabled = cfg.enabled;
        d.automix.config = cfg;
        if !enabled {
            d.automix.abort();
        }
    }

    pub fn arm_automix(
        &self,
        outgoing: &TrackMixProfile,
        incoming: &TrackMixProfile,
        incoming_pcm_stereo: Vec<f32>,
    ) {
        let mut d = self.dsp.lock();
        d.automix.arm(outgoing, incoming, incoming_pcm_stereo);
        self.snapshot.write().automix = d.automix.telemetry();
    }

    pub fn abort_automix(&self) {
        let mut d = self.dsp.lock();
        d.automix.abort();
        self.snapshot.write().automix = d.automix.telemetry();
    }

    pub fn get_state(&self) -> EngineSnapshot {
        let (pos_ms, excl, dev, underruns, buffered_ms, fallback) = {
            let out = self.output.lock();
            let base = self.slot.lock().seek_base_ms;
            let sr = out.snapshot.sample_rate.max(1) as u64;
            let avail_frames = out.ring().available_read_frames() as u64;
            let playing_or_paused = !matches!(
                self.snapshot.read().state,
                PlaybackStatus::Idle | PlaybackStatus::Ended
            );
            let p = if playing_or_paused {
                base + out.position_ms()
            } else {
                base
            };
            (
                p,
                out.snapshot.exclusive_active,
                out.snapshot.active_device.clone(),
                out.underrun_count(),
                (avail_frames * 1000) / sr,
                out.snapshot.fallback_reason.clone(),
            )
        };
        let (sabr, dur) = {
            let slot = self.slot.lock();
            (
                slot.sabr_telemetry.as_ref().map(|t| t.read().clone()),
                slot.duration_ms,
            )
        };
        let (automix_t, measured_lufs) = {
            let d = self.dsp.lock();
            (d.automix.telemetry(), d.loudness.measured_lufs)
        };

        let mut snap = self.snapshot.read().clone();
        snap.position_ms = pos_ms.min(dur.max(pos_ms));
        snap.buffered_ms = buffered_ms;
        snap.exclusive_active = excl;
        snap.active_output_device = dev;
        snap.fallback_reason = fallback;
        snap.underrun_count = underruns;
        snap.automix = automix_t;
        snap.measured_lufs = measured_lufs;
        snap.sabr = sabr;
        snap
    }

    pub fn get_spectrum(&self) -> Vec<f32> {
        self.dsp.lock().spectrum.to_vec()
    }

    pub fn get_waveform(&self) -> Vec<f32> {
        self.dsp.lock().waveform.to_vec()
    }

    pub fn get_automix_telemetry(&self) -> AutomixTelemetry {
        self.dsp.lock().automix.telemetry()
    }

    /// Run a complete deterministic offline render of a local audio file through EQ -> Vocal -> Loudness -> Limiter -> Spectrum.
    pub fn render_offline_verification(&self, path: impl AsRef<Path>) -> Result<EngineSnapshot, String> {
        let mut decoded = decode_file_stereo_resampled(path, 48_000)?;
        let mut d = self.dsp.lock();
        d.vocal.set_sample_rate(48_000);
        d.loudness.set_format(48_000, 2);
        d.loudness.reset_for_new_track(None);

        for chunk in decoded.samples.chunks_mut(1024 * 2) {
            d.eq.process(chunk, 48_000);
            d.vocal.process_stereo_interleaved(chunk, 0);
            d.loudness.process_stereo_interleaved(chunk);
        }

        let peak = decoded
            .samples
            .iter()
            .fold(0.0f32, |m, &s| m.max(s.abs()));
        if peak > crate::loudness::TRUE_PEAK_LIMIT + 1e-5 {
            return Err(format!(
                "Offline pipeline exceeded true-peak ceiling: {peak}"
            ));
        }

        Ok(EngineSnapshot {
            state: PlaybackStatus::Ended,
            track_id: Some("verify".into()),
            title: Some("Verification Sample".into()),
            codec: Some(decoded.codec),
            position_ms: decoded.duration_ms,
            duration_ms: decoded.duration_ms,
            buffered_ms: 0,
            sample_rate: 48_000,
            channels: 2,
            exclusive_mode_requested: false,
            exclusive_active: false,
            active_output_device: None,
            fallback_reason: None,
            underrun_count: 0,
            volume: d.volume,
            vocal_level: d.vocal.vocal_level,
            acapella_solo: d.vocal.acapella_solo,
            lufs_enabled: d.loudness.config.enabled,
            target_lufs: d.loudness.config.target_lufs,
            measured_lufs: d.loudness.measured_lufs,
            true_peak_limiter: d.loudness.config.true_peak_limiter,
            automix: d.automix.telemetry(),
            sabr: None,
            last_error: None,
        })
    }
}

impl Drop for NativeAudioEngine {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        self.output.lock().stop();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn feeder_loop(
    output: Arc<Mutex<AudioOutput>>,
    slot: Arc<Mutex<PlaybackSlot>>,
    dsp: Arc<Mutex<SharedDspState>>,
    snapshot: Arc<RwLock<EngineSnapshot>>,
    shutdown: Arc<AtomicBool>,
) {
    let mut raw_stereo = Vec::with_capacity(8192);
    let mut resampled = Vec::with_capacity(8192);
    let mut planner = RealFftPlanner::<f32>::new();
    let fft: Arc<dyn RealToComplex<f32>> = planner.plan_fft_forward(SPECTRUM_FFT_SIZE);
    let mut fft_in = vec![0.0f32; SPECTRUM_FFT_SIZE];
    let mut fft_out = vec![Complex::new(0.0f32, 0.0f32); SPECTRUM_FFT_SIZE / 2 + 1];
    let mut fft_scratch = fft.make_scratch_vec();

    while !shutdown.load(Ordering::Acquire) {
        // Automatic fallback recovery if exclusive stream reported hardware error/disconnect.
        {
            let needs_fb = output.lock().needs_fallback();
            if needs_fb {
                let dev = dsp.lock().preferred_device.clone();
                let mut out = output.lock();
                let rate = out.snapshot.sample_rate.max(44_100);
                if let Ok(osnap) = out.start(rate, dev.as_deref(), false) {
                    out.ring().set_paused_or_stopped(false);
                    let mut snap = snapshot.write();
                    snap.exclusive_active = false;
                    snap.active_output_device = osnap.active_device;
                    snap.fallback_reason = osnap.fallback_reason.or_else(|| {
                        Some("Automatic fallback to shared audio output".to_string())
                    });
                }
            }
        }

        let (ring, out_rate) = {
            let out = output.lock();
            (out.ring(), out.snapshot.sample_rate.max(8_000))
        };

        if ring.is_paused_or_stopped() || ring.available_write_frames() < 1024 {
            thread::sleep(Duration::from_millis(6));
            continue;
        }

        raw_stereo.clear();
        resampled.clear();

        let (produced, pos_ms, frame_offset) = {
            let mut sl = slot.lock();
            if let Some((ref pre, ref mut cursor)) = sl.preloaded_pcm_cursor {
                let total_frames = pre.samples_stereo.len() / 2;
                let avail = total_frames.saturating_sub(*cursor);
                if avail > 0 {
                    let take = avail.min(2048);
                    let s = *cursor * 2;
                    let e = (*cursor + take) * 2;
                    resampled.extend_from_slice(&pre.samples_stereo[s..e]);
                    let offset = *cursor;
                    *cursor += take;
                    let p_ms = sl.seek_base_ms + ((offset as u64 * 1000) / out_rate as u64);
                    (true, p_ms, offset)
                } else {
                    sl.preloaded_pcm_cursor = None;
                    (false, sl.duration_ms, 0)
                }
            } else if let Some(ref mut dec) = sl.decoder {
                let dec_ok = match dec.decode_next_stereo(&mut raw_stereo) {
                    Ok(more) => more,
                    Err(err) => {
                        snapshot.write().last_error = Some(err);
                        snapshot.write().state = PlaybackStatus::Error;
                        false
                    }
                };
                if dec_ok && !raw_stereo.is_empty() {
                    let in_rate = dec.info().sample_rate;
                    sl.resampler.set_rates(in_rate, out_rate);
                    sl.resampler.process_interleaved(&raw_stereo, &mut resampled);
                    let offset = sl.decoded_frames_since_seek as usize;
                    sl.decoded_frames_since_seek += (resampled.len() / 2) as u64;
                    let p_ms = sl.seek_base_ms + ((offset as u64 * 1000) / out_rate as u64);
                    (true, p_ms, offset)
                } else {
                    // Check gapless next track preloaded!
                    if let Some(next_track) = sl.preloaded_next.take() {
                        sl.decoder = None;
                        sl.track_id = Some(next_track.track_id.clone());
                        sl.title = Some(next_track.title.clone());
                        sl.codec = Some(next_track.codec.clone());
                        sl.duration_ms = next_track.duration_ms;
                        sl.seek_base_ms = 0;
                        sl.decoded_frames_since_seek = 0;
                        {
                            let mut snap = snapshot.write();
                            snap.track_id = Some(next_track.track_id.clone());
                            snap.title = Some(next_track.title.clone());
                            snap.codec = Some(next_track.codec.clone());
                            snap.duration_ms = next_track.duration_ms;
                            snap.position_ms = 0;
                        }
                        sl.preloaded_pcm_cursor = Some((next_track, 0));
                        (true, 0, 0)
                    } else {
                        (false, sl.duration_ms, 0)
                    }
                }
            } else {
                (false, 0, 0)
            }
        };

        if !produced {
            if ring.available_read_frames() == 0 {
                let mut snap = snapshot.write();
                if snap.state == PlaybackStatus::Playing {
                    snap.state = PlaybackStatus::Ended;
                }
            }
            thread::sleep(Duration::from_millis(8));
            continue;
        }

        if resampled.is_empty() {
            continue;
        }

        // Run DSP chain: EQ -> Vocal Live -> Smart DJ Automix -> Master Vol -> Loudness & Limiter
        {
            let mut d = dsp.lock();
            d.eq.process(&mut resampled, out_rate);
            d.vocal.process_stereo_interleaved(&mut resampled, frame_offset);

            let finished_automix = d.automix.process_stereo_interleaved(&mut resampled, pos_ms);
            if finished_automix {
                let remaining = {
                    let (buf, cur) = d.automix.remaining_incoming_pcm_slice();
                    let start = cur.saturating_mul(2).min(buf.len());
                    buf[start..].to_vec()
                };
                d.automix.abort();
                if !remaining.is_empty() {
                    let mut sl = slot.lock();
                    if let Some(next_track) = sl.preloaded_next.take() {
                        let cursor = next_track
                            .samples_stereo
                            .len()
                            .saturating_sub(remaining.len())
                            / 2;
                        sl.decoder = None;
                        sl.track_id = Some(next_track.track_id.clone());
                        sl.title = Some(next_track.title.clone());
                        sl.codec = Some(next_track.codec.clone());
                        sl.duration_ms = next_track.duration_ms;
                        sl.seek_base_ms = 0;
                        sl.decoded_frames_since_seek = 0;
                        {
                            let mut snap = snapshot.write();
                            snap.track_id = Some(next_track.track_id.clone());
                            snap.title = Some(next_track.title.clone());
                            snap.codec = Some(next_track.codec.clone());
                            snap.duration_ms = next_track.duration_ms;
                            snap.position_ms = 0;
                        }
                        sl.preloaded_pcm_cursor = Some((next_track, cursor));
                    }
                }
            }

            d.loudness.process_stereo_interleaved(&mut resampled);

            // Compute lock-free visualization waveform & FFT spectrum.
            let frames = resampled.len() / 2;
            for (i, w) in d.waveform.iter_mut().enumerate() {
                let idx = (i * frames) / 128;
                let s = if idx * 2 + 1 < resampled.len() {
                    0.5 * (resampled[idx * 2] + resampled[idx * 2 + 1])
                } else {
                    0.0
                };
                *w = s;
            }
            if frames >= SPECTRUM_FFT_SIZE {
                for i in 0..SPECTRUM_FFT_SIZE {
                    let m = 0.5 * (resampled[i * 2] + resampled[i * 2 + 1]);
                    let h = 0.5
                        * (1.0
                            - (2.0 * std::f32::consts::PI * i as f32 / SPECTRUM_FFT_SIZE as f32)
                                .cos());
                    fft_in[i] = m * h;
                }
                if fft.process_with_scratch(&mut fft_in, &mut fft_out, &mut fft_scratch).is_ok() {
                    let bins_per_band = (fft_out.len() / SPECTRUM_BINS).max(1);
                    for band in 0..SPECTRUM_BINS {
                        let start = (band * bins_per_band).min(fft_out.len() - 1);
                        let end = ((band + 1) * bins_per_band).min(fft_out.len());
                        let mut acc = 0.0f32;
                        for c in &fft_out[start..end] {
                            acc += c.norm() / SPECTRUM_FFT_SIZE as f32;
                        }
                        d.spectrum[band] = (acc / (end - start).max(1) as f32 * 8.0).clamp(0.0, 1.0);
                    }
                }
            }
        }

        // Write processed frames cleanly to SPSC ring buffer without dropping samples.
        let mut written_frames = 0usize;
        let total_frames = resampled.len() / 2;
        while written_frames < total_frames && !shutdown.load(Ordering::Acquire) {
            if ring.is_paused_or_stopped() {
                break;
            }
            let n = ring.push_frames_interleaved(&resampled[written_frames * 2..]);
            written_frames += n;
            if written_frames < total_frames {
                thread::sleep(Duration::from_millis(3));
            }
        }
    }
}
