//! Lock-free SPSC stereo ring buffer and hybrid audio output backend
//! (`cpal 0.18.2` shared stream + automatic Windows WASAPI Exclusive fallback).

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, SampleFormat, Stream, StreamConfig, SupportedBufferSize};
use serde::{Deserialize, Serialize};

use crate::dsp::{apply_output_gain_stereo_f32, perceptual_volume_gain, OutputGainSmoother};

/// Safe, mutex-free, allocation-free single-producer single-consumer stereo float ring buffer.
pub struct SpscRingBuffer {
    capacity_frames: usize,
    mask: usize,
    data: Box<[AtomicU32]>,
    write_frame: AtomicUsize,
    read_frame: AtomicUsize,
    paused_or_stopped: AtomicBool,
}

impl SpscRingBuffer {
    pub fn new(min_capacity_frames: usize) -> Self {
        let cap = min_capacity_frames.max(1024).next_power_of_two();
        let data = (0..cap * 2)
            .map(|_| AtomicU32::new(0))
            .collect::<Vec<_>>()
            .into_boxed_slice();
        Self {
            capacity_frames: cap,
            mask: cap - 1,
            data,
            write_frame: AtomicUsize::new(0),
            read_frame: AtomicUsize::new(0),
            paused_or_stopped: AtomicBool::new(true),
        }
    }

    pub fn set_paused_or_stopped(&self, paused: bool) {
        self.paused_or_stopped.store(paused, Ordering::Release);
    }

    pub fn is_paused_or_stopped(&self) -> bool {
        self.paused_or_stopped.load(Ordering::Acquire)
    }

    pub fn capacity_frames(&self) -> usize {
        self.capacity_frames
    }

    pub fn clear(&self) {
        let w = self.write_frame.load(Ordering::Acquire);
        self.read_frame.store(w, Ordering::Release);
    }

    #[inline]
    pub fn available_read_frames(&self) -> usize {
        let w = self.write_frame.load(Ordering::Acquire);
        let r = self.read_frame.load(Ordering::Acquire);
        w.wrapping_sub(r)
    }

    #[inline]
    pub fn available_write_frames(&self) -> usize {
        let avail = self.available_read_frames();
        self.capacity_frames.saturating_sub(avail + 1)
    }

    /// Producer thread: push interleaved stereo `f32` frames. Returns frames written.
    pub fn push_frames_interleaved(&self, stereo: &[f32]) -> usize {
        let frames = stereo.len() / 2;
        if frames == 0 {
            return 0;
        }
        let r = self.read_frame.load(Ordering::Acquire);
        let mut w = self.write_frame.load(Ordering::Relaxed);
        let free = self.capacity_frames.saturating_sub(w.wrapping_sub(r) + 1);
        let count = frames.min(free);
        for i in 0..count {
            let slot = (w & self.mask) * 2;
            self.data[slot].store(stereo[i * 2].to_bits(), Ordering::Relaxed);
            self.data[slot + 1].store(stereo[i * 2 + 1].to_bits(), Ordering::Relaxed);
            w = w.wrapping_add(1);
        }
        self.write_frame.store(w, Ordering::Release);
        count
    }

    /// Audio render callback thread (zero allocations, zero locks): pop interleaved stereo `f32` frames.
    pub fn pop_frames_interleaved(&self, out_stereo: &mut [f32]) -> usize {
        if self.paused_or_stopped.load(Ordering::Acquire) {
            return 0;
        }
        let wanted = out_stereo.len() / 2;
        if wanted == 0 {
            return 0;
        }
        let w = self.write_frame.load(Ordering::Acquire);
        let mut r = self.read_frame.load(Ordering::Relaxed);
        let avail = w.wrapping_sub(r);
        let count = wanted.min(avail);
        for i in 0..count {
            let slot = (r & self.mask) * 2;
            out_stereo[i * 2] = f32::from_bits(self.data[slot].load(Ordering::Relaxed));
            out_stereo[i * 2 + 1] = f32::from_bits(self.data[slot + 1].load(Ordering::Relaxed));
            r = r.wrapping_add(1);
        }
        self.read_frame.store(r, Ordering::Release);
        count
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub max_sample_rate: u32,
    pub min_sample_rate: u32,
    pub channels: u16,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputSnapshot {
    pub active_device: Option<String>,
    pub sample_rate: u32,
    pub channels: u16,
    pub exclusive_active: bool,
    pub consumed_frames: u64,
    pub underrun_count: u64,
    pub fallback_reason: Option<String>,
}

/// Enumerate active system audio output devices via `cpal 0.18.2`.
pub fn list_output_devices() -> Vec<OutputDeviceInfo> {
    let host = cpal::default_host();
    let default_name = host.default_output_device().map(|d| d.to_string());
    let Ok(devices) = host.output_devices() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for dev in devices {
        let name = dev.to_string();
        let id = dev
            .id()
            .map(|id| format!("{id:?}"))
            .unwrap_or_else(|_| name.clone());
        let is_default = default_name.as_deref() == Some(name.as_str());
        let def_cfg = dev.default_output_config().ok();
        let channels = def_cfg.as_ref().map(|c| c.channels()).unwrap_or(2);
        let def_rate = def_cfg.as_ref().map(|c| c.sample_rate()).unwrap_or(48_000);
        out.push(OutputDeviceInfo {
            id,
            name,
            is_default,
            max_sample_rate: def_rate.max(48_000),
            min_sample_rate: 44_100.min(def_rate.max(8_000)),
            channels,
        });
    }
    out
}

#[allow(dead_code)]
enum ActiveBackend {
    None,
    Cpal(Stream),
    #[cfg(windows)]
    WasapiExclusive(crate::wasapi_exclusive::platform::WasapiExclusiveHandle),
}

// `cpal::Stream` on Windows/Unix owns thread-safe handles (`Send`); wrap cleanly for coordinator drops.
unsafe impl Send for ActiveBackend {}

pub struct AudioOutput {
    pub snapshot: OutputSnapshot,
    ring: Arc<SpscRingBuffer>,
    output_gain_bits: Arc<AtomicU32>,
    consumed_frames: Arc<AtomicU64>,
    underrun_count: Arc<AtomicU64>,
    needs_fallback: Arc<AtomicBool>,
    backend_stop: Arc<AtomicBool>,
    backend: ActiveBackend,
}

impl Default for AudioOutput {
    fn default() -> Self {
        Self::new(Arc::new(SpscRingBuffer::new(48_000)))
    }
}

impl AudioOutput {
    pub fn new(ring: Arc<SpscRingBuffer>) -> Self {
        Self::with_output_gain(
            ring,
            Arc::new(AtomicU32::new(perceptual_volume_gain(1.0).to_bits())),
        )
    }

    pub fn with_output_gain(ring: Arc<SpscRingBuffer>, output_gain_bits: Arc<AtomicU32>) -> Self {
        Self {
            snapshot: OutputSnapshot {
                sample_rate: 48_000,
                channels: 2,
                ..Default::default()
            },
            ring,
            output_gain_bits,
            consumed_frames: Arc::new(AtomicU64::new(0)),
            underrun_count: Arc::new(AtomicU64::new(0)),
            needs_fallback: Arc::new(AtomicBool::new(false)),
            backend_stop: Arc::new(AtomicBool::new(false)),
            backend: ActiveBackend::None,
        }
    }

    pub fn output_gain_handle(&self) -> Arc<AtomicU32> {
        self.output_gain_bits.clone()
    }

    pub fn ring(&self) -> Arc<SpscRingBuffer> {
        self.ring.clone()
    }

    pub fn consumed_frames(&self) -> u64 {
        self.consumed_frames.load(Ordering::Acquire)
    }

    pub fn reset_consumed_frames(&self) {
        self.consumed_frames.store(0, Ordering::Release);
    }

    pub fn position_ms(&self) -> u64 {
        let sr = self.snapshot.sample_rate.max(1) as u64;
        self.consumed_frames() * 1000 / sr
    }

    pub fn underrun_count(&self) -> u64 {
        self.underrun_count.load(Ordering::Acquire)
    }

    pub fn needs_fallback(&self) -> bool {
        self.needs_fallback.load(Ordering::Acquire)
    }

    pub fn stop(&mut self) {
        self.ring.set_paused_or_stopped(true);
        self.backend_stop.store(true, Ordering::Release);
        self.backend = ActiveBackend::None;
        self.snapshot.exclusive_active = false;
    }

    /// Start output stream (tries Windows WASAPI Exclusive if requested, seamlessly falls back to shared `cpal`).
    pub fn start(
        &mut self,
        preferred_rate: u32,
        preferred_device: Option<&str>,
        exclusive_mode: bool,
    ) -> Result<OutputSnapshot, String> {
        self.stop();
        self.needs_fallback.store(false, Ordering::Release);
        self.backend_stop = Arc::new(AtomicBool::new(false));
        self.snapshot.fallback_reason = None;

        #[cfg(windows)]
        if exclusive_mode {
            let counters = crate::wasapi_exclusive::platform::ExclusiveCounters {
                consumed_frames: self.consumed_frames.clone(),
                underrun_count: self.underrun_count.clone(),
                needs_fallback: self.needs_fallback.clone(),
                active_stop: self.backend_stop.clone(),
                output_gain_bits: self.output_gain_bits.clone(),
            };
            match crate::wasapi_exclusive::platform::try_start_exclusive(
                self.ring.clone(),
                preferred_device,
                preferred_rate,
                2,
                counters,
            ) {
                Ok(handle) => {
                    self.snapshot.active_device = Some(handle.device_name.clone());
                    self.snapshot.sample_rate = handle.sample_rate;
                    self.snapshot.channels = handle.channels;
                    self.snapshot.exclusive_active = true;
                    self.snapshot.consumed_frames = self.consumed_frames();
                    self.snapshot.underrun_count = self.underrun_count();
                    self.backend = ActiveBackend::WasapiExclusive(handle);
                    return Ok(self.snapshot.clone());
                }
                Err(reason) => {
                    self.snapshot.fallback_reason = Some(reason);
                }
            }
        }

        #[cfg(not(windows))]
        if exclusive_mode {
            self.snapshot.fallback_reason =
                Some("WASAPI Exclusive Mode is only supported on Windows".to_string());
        }

        self.start_cpal_shared(preferred_rate, preferred_device)
    }

    fn start_cpal_shared(
        &mut self,
        preferred_rate: u32,
        preferred_device: Option<&str>,
    ) -> Result<OutputSnapshot, String> {
        let host = cpal::default_host();
        let device = if let Some(target) = preferred_device.filter(|s| !s.trim().is_empty()) {
            host.output_devices()
                .ok()
                .and_then(|mut list| list.find(|d| d.to_string() == target))
                .or_else(|| host.default_output_device())
        } else {
            host.default_output_device()
        }
        .ok_or_else(|| "No audio output device available".to_string())?;

        let dev_name = device.to_string();
        let def_cfg = device
            .default_output_config()
            .map_err(|e| format!("Failed to query default output config: {e}"))?;

        let sample_format = def_cfg.sample_format();
        let channels = def_cfg.channels().max(1);
        let rate = def_cfg.sample_rate().max(preferred_rate.min(48_000)).max(8_000);
        // Shared WASAPI/CoreAudio prefers the mixer's native rate (`def_cfg.sample_rate()`),
        // which avoids unnecessary system SRC and guarantees reliable shared-stream init.
        let chosen_rate = def_cfg.sample_rate().max(rate.min(def_cfg.sample_rate()));

        let tight_buffer = match def_cfg.buffer_size() {
            SupportedBufferSize::Range { min, max } => {
                // ~15ms fixed buffer guarantees <25ms response to callback volume/mute updates.
                let desired = ((chosen_rate as u64 * 15) / 1000) as u32;
                BufferSize::Fixed(desired.clamp(*min, *max))
            }
            SupportedBufferSize::Unknown => BufferSize::Default,
        };

        let build_for = |buffer_size: BufferSize| -> Result<Stream, String> {
            let config = StreamConfig {
                channels,
                sample_rate: chosen_rate,
                buffer_size,
            };

            let ring = self.ring.clone();
            let gain_bits = self.output_gain_bits.clone();
            let initial_gain = f32::from_bits(gain_bits.load(Ordering::Relaxed));
            let mut smoother = OutputGainSmoother::new(chosen_rate, initial_gain);
            let consumed = self.consumed_frames.clone();
            let underruns = self.underrun_count.clone();
            let err_flag = self.needs_fallback.clone();
            let ch_usize = channels as usize;

            let err_cb = move |_err| {
                err_flag.store(true, Ordering::Release);
            };

            // Pre-allocate scratch buffer cleanly OUTSIDE the callback closure!
            let mut scratch = vec![0.0f32; 8192 * 2];

            match sample_format {
                SampleFormat::F32 => device
                    .build_output_stream(
                        config,
                        move |data: &mut [f32], _| {
                            let frames = data.len() / ch_usize;
                            let needed = frames * 2;
                            if needed > scratch.len() {
                                data.fill(0.0);
                                return;
                            }
                            let got = ring.pop_frames_interleaved(&mut scratch[..needed]);
                            if got < frames {
                                scratch[got * 2..needed].fill(0.0);
                            }
                            apply_output_gain_stereo_f32(
                                &mut scratch[..needed],
                                &gain_bits,
                                &mut smoother,
                            );
                            fill_cpal_f32(data, ch_usize, &scratch[..needed], got);
                            if got > 0 {
                                consumed.fetch_add(got as u64, Ordering::Relaxed);
                            } else if !ring.is_paused_or_stopped() {
                                underruns.fetch_add(1, Ordering::Relaxed);
                            }
                        },
                        err_cb,
                        None,
                    )
                    .map_err(|e| format!("Failed to build cpal f32 stream: {e}")),
                SampleFormat::I16 => device
                    .build_output_stream(
                        config,
                        move |data: &mut [i16], _| {
                            let frames = data.len() / ch_usize;
                            let needed = frames * 2;
                            if needed > scratch.len() {
                                data.fill(0);
                                return;
                            }
                            let got = ring.pop_frames_interleaved(&mut scratch[..needed]);
                            if got < frames {
                                scratch[got * 2..needed].fill(0.0);
                            }
                            apply_output_gain_stereo_f32(
                                &mut scratch[..needed],
                                &gain_bits,
                                &mut smoother,
                            );
                            fill_cpal_i16(data, ch_usize, &scratch[..needed], got);
                            if got > 0 {
                                consumed.fetch_add(got as u64, Ordering::Relaxed);
                            } else if !ring.is_paused_or_stopped() {
                                underruns.fetch_add(1, Ordering::Relaxed);
                            }
                        },
                        err_cb,
                        None,
                    )
                    .map_err(|e| format!("Failed to build cpal i16 stream: {e}")),
                SampleFormat::U16 => device
                    .build_output_stream(
                        config,
                        move |data: &mut [u16], _| {
                            let frames = data.len() / ch_usize;
                            let needed = frames * 2;
                            if needed > scratch.len() {
                                data.fill(u16::MAX / 2);
                                return;
                            }
                            let got = ring.pop_frames_interleaved(&mut scratch[..needed]);
                            if got < frames {
                                scratch[got * 2..needed].fill(0.0);
                            }
                            apply_output_gain_stereo_f32(
                                &mut scratch[..needed],
                                &gain_bits,
                                &mut smoother,
                            );
                            fill_cpal_u16(data, ch_usize, &scratch[..needed], got);
                            if got > 0 {
                                consumed.fetch_add(got as u64, Ordering::Relaxed);
                            } else if !ring.is_paused_or_stopped() {
                                underruns.fetch_add(1, Ordering::Relaxed);
                            }
                        },
                        err_cb,
                        None,
                    )
                    .map_err(|e| format!("Failed to build cpal u16 stream: {e}")),
                other => Err(format!("Unsupported cpal sample format: {other:?}")),
            }
        };

        let stream = build_for(tight_buffer).or_else(|first_err| {
            if matches!(tight_buffer, BufferSize::Default) {
                Err(first_err)
            } else {
                build_for(BufferSize::Default)
            }
        })?;

        stream
            .play()
            .map_err(|e| format!("Failed to start cpal output stream: {e}"))?;

        self.snapshot.active_device = Some(dev_name);
        self.snapshot.sample_rate = chosen_rate;
        self.snapshot.channels = channels;
        self.snapshot.exclusive_active = false;
        self.snapshot.consumed_frames = self.consumed_frames();
        self.snapshot.underrun_count = self.underrun_count();
        self.backend = ActiveBackend::Cpal(stream);
        Ok(self.snapshot.clone())
    }
}

#[inline]
fn fill_cpal_f32(dst: &mut [f32], ch: usize, src_stereo: &[f32], got_frames: usize) {
    let total_frames = dst.len() / ch;
    for f in 0..total_frames {
        let (l, r) = if f < got_frames {
            (src_stereo[f * 2], src_stereo[f * 2 + 1])
        } else {
            (0.0, 0.0)
        };
        for c in 0..ch {
            dst[f * ch + c] = if c == 0 {
                l
            } else if c == 1 {
                r
            } else {
                0.5 * (l + r)
            };
        }
    }
}

#[inline]
fn fill_cpal_i16(dst: &mut [i16], ch: usize, src_stereo: &[f32], got_frames: usize) {
    let total_frames = dst.len() / ch;
    for f in 0..total_frames {
        let (l, r) = if f < got_frames {
            (src_stereo[f * 2], src_stereo[f * 2 + 1])
        } else {
            (0.0, 0.0)
        };
        for c in 0..ch {
            let s = if c == 0 {
                l
            } else if c == 1 {
                r
            } else {
                0.5 * (l + r)
            };
            dst[f * ch + c] = (s * 32767.0).round().clamp(-32768.0, 32767.0) as i16;
        }
    }
}

#[inline]
fn fill_cpal_u16(dst: &mut [u16], ch: usize, src_stereo: &[f32], got_frames: usize) {
    let total_frames = dst.len() / ch;
    for f in 0..total_frames {
        let (l, r) = if f < got_frames {
            (src_stereo[f * 2], src_stereo[f * 2 + 1])
        } else {
            (0.0, 0.0)
        };
        for c in 0..ch {
            let s = if c == 0 {
                l
            } else if c == 1 {
                r
            } else {
                0.5 * (l + r)
            };
            dst[f * ch + c] = ((s.clamp(-1.0, 1.0) * 0.5 + 0.5) * 65535.0).round() as u16;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lock_free_spsc_ring_preserves_fifo_and_resets_cleanly() {
        let ring = SpscRingBuffer::new(256);
        ring.set_paused_or_stopped(false);
        let input: Vec<f32> = (0..128).map(|i| i as f32 * 0.01).collect();
        let written = ring.push_frames_interleaved(&input);
        assert_eq!(written, 64);
        assert_eq!(ring.available_read_frames(), 64);

        let mut out = vec![0.0f32; 128];
        let read = ring.pop_frames_interleaved(&mut out);
        assert_eq!(read, 64);
        assert_eq!(out, input);

        ring.push_frames_interleaved(&input);
        ring.clear();
        assert_eq!(ring.available_read_frames(), 0);
    }
}
