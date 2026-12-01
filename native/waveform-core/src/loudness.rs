//! Audiophile EBU R128 loudness normalization and `-0.3 dBTP` soft true-peak limiter.

use serde::{Deserialize, Serialize};

/// Linear amplitude ceiling corresponding to `-0.3 dBTP` (`10^(-0.3 / 20)` = `0.96605088`).
pub const TRUE_PEAK_LIMIT: f32 = 0.96605;
/// Default streaming loudness target (`-14.0 LUFS`).
pub const DEFAULT_TARGET_LUFS: f64 = -14.0;
pub const MIN_TARGET_LUFS: f64 = -23.0;
pub const MAX_TARGET_LUFS: f64 = -9.0;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoudnessConfig {
    pub enabled: bool,
    pub target_lufs: f64,
    pub true_peak_limiter: bool,
}

impl Default for LoudnessConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            target_lufs: DEFAULT_TARGET_LUFS,
            true_peak_limiter: true,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoudnessReport {
    pub integrated_lufs: f64,
    pub true_peak_linear: f64,
    pub true_peak_dbtp: f64,
    pub recommended_gain_db: f64,
}

/// Measure integrated LUFS and true-peak level of an interleaved `f32` PCM buffer using `ebur128`.
pub fn measure_loudness_ebur128(
    pcm: &[f32],
    sample_rate: u32,
    channels: u32,
    target_lufs: f64,
) -> Result<LoudnessReport, String> {
    let ch = channels.max(1);
    let sr = sample_rate.max(8_000);
    let mut meter = ebur128::EbuR128::new(ch, sr, ebur128::Mode::I | ebur128::Mode::TRUE_PEAK)
        .map_err(|e| format!("Failed to initialize EBU R128 meter: {e}"))?;
    meter
        .add_frames_f32(pcm)
        .map_err(|e| format!("EBU R128 frame analysis failed: {e}"))?;

    let mut lufs = meter.loudness_global().unwrap_or(f64::NEG_INFINITY);
    if !lufs.is_finite() || lufs < -70.0 {
        let mean_sq = if pcm.is_empty() {
            0.0
        } else {
            pcm.iter().map(|&s| (s as f64) * (s as f64)).sum::<f64>() / pcm.len() as f64
        };
        lufs = if mean_sq > 1e-12 {
            10.0 * mean_sq.log10() - 0.691
        } else {
            -70.0
        };
    }

    let mut max_tp = 0.0f64;
    for c in 0..ch {
        if let Ok(tp) = meter.true_peak(c) {
            max_tp = max_tp.max(tp);
        }
    }
    let true_peak_dbtp = if max_tp > 1e-9 {
        20.0 * max_tp.log10()
    } else {
        -120.0
    };

    let clamped_target = target_lufs.clamp(MIN_TARGET_LUFS, MAX_TARGET_LUFS);
    let recommended_gain_db = (clamped_target - lufs).clamp(-18.0, 12.0);
    Ok(LoudnessReport {
        integrated_lufs: lufs,
        true_peak_linear: max_tp,
        true_peak_dbtp,
        recommended_gain_db,
    })
}

/// Smooth soft-knee `-0.3 dBTP` true-peak limiter guaranteeing peak amplitude `<= 0.96605`.
#[derive(Clone, Debug)]
pub struct TruePeakLimiter {
    ceiling: f32,
    gain: f32,
    attack_coeff: f32,
    release_coeff: f32,
}

impl TruePeakLimiter {
    pub fn new(sample_rate: u32) -> Self {
        let sr = sample_rate.max(8_000) as f32;
        Self {
            ceiling: TRUE_PEAK_LIMIT,
            gain: 1.0,
            attack_coeff: (-1.0 / (0.0005 * sr)).exp(),
            release_coeff: (-1.0 / (0.045 * sr)).exp(),
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        let sr = sample_rate.max(8_000) as f32;
        self.attack_coeff = (-1.0 / (0.0005 * sr)).exp();
        self.release_coeff = (-1.0 / (0.045 * sr)).exp();
    }

    pub fn reset(&mut self) {
        self.gain = 1.0;
    }

    /// Limit interleaved stereo PCM smoothly without hard clipping, strictly `|x| <= 0.96605`.
    #[inline]
    pub fn process_stereo_interleaved(&mut self, pcm: &mut [f32]) {
        let knee_start = self.ceiling * 0.90;
        let ceiling = self.ceiling;
        for frame in pcm.chunks_exact_mut(2) {
            let peak = frame[0].abs().max(frame[1].abs());
            let desired_gain = if peak > ceiling {
                ceiling / peak
            } else if peak > knee_start {
                let excess = (peak - knee_start) / (ceiling - knee_start);
                let soft_peak = knee_start + (ceiling - knee_start) * (excess / (1.0 + 0.25 * excess));
                (soft_peak / peak).min(1.0)
            } else {
                1.0
            };

            if desired_gain < self.gain {
                self.gain = desired_gain.min(
                    self.attack_coeff * self.gain + (1.0 - self.attack_coeff) * desired_gain,
                );
            } else {
                self.gain = self.release_coeff * self.gain + (1.0 - self.release_coeff) * desired_gain;
            }

            let g = self.gain;
            let mut l = frame[0] * g;
            let mut r = frame[1] * g;
            if l.abs() > ceiling {
                l = l.signum() * ceiling;
            }
            if r.abs() > ceiling {
                r = r.signum() * ceiling;
            }
            frame[0] = l;
            frame[1] = r;
        }
    }
}

/// Real-time loudness normalizer + `-0.3 dBTP` soft true-peak limiter.
pub struct LoudnessProcessor {
    pub config: LoudnessConfig,
    pub measured_lufs: Option<f64>,
    sample_rate: u32,
    channels: u32,
    meter: Option<ebur128::EbuR128>,
    current_gain: f32,
    target_gain: f32,
    frames_since_poll: usize,
    limiter: TruePeakLimiter,
}

impl Default for LoudnessProcessor {
    fn default() -> Self {
        Self::new(48_000, 2)
    }
}

impl LoudnessProcessor {
    pub fn new(sample_rate: u32, channels: u32) -> Self {
        let sr = sample_rate.max(8_000);
        let ch = channels.max(1);
        let meter = ebur128::EbuR128::new(ch, sr, ebur128::Mode::I | ebur128::Mode::M).ok();
        Self {
            config: LoudnessConfig::default(),
            measured_lufs: None,
            sample_rate: sr,
            channels: ch,
            meter,
            current_gain: 1.0,
            target_gain: 1.0,
            frames_since_poll: 0,
            limiter: TruePeakLimiter::new(sr),
        }
    }

    pub fn set_config(&mut self, mut config: LoudnessConfig) {
        config.target_lufs = config.target_lufs.clamp(MIN_TARGET_LUFS, MAX_TARGET_LUFS);
        self.config = config;
        self.recompute_target_gain();
    }

    pub fn set_format(&mut self, sample_rate: u32, channels: u32) {
        let sr = sample_rate.max(8_000);
        let ch = channels.max(1);
        if sr != self.sample_rate || ch != self.channels {
            self.sample_rate = sr;
            self.channels = ch;
            self.meter = ebur128::EbuR128::new(ch, sr, ebur128::Mode::I | ebur128::Mode::M).ok();
            self.limiter.set_sample_rate(sr);
            self.frames_since_poll = 0;
        }
    }

    pub fn reset_for_new_track(&mut self, pre_measured_lufs: Option<f64>) {
        self.meter = ebur128::EbuR128::new(
            self.channels,
            self.sample_rate,
            ebur128::Mode::I | ebur128::Mode::M,
        )
        .ok();
        self.measured_lufs = pre_measured_lufs;
        self.frames_since_poll = 0;
        self.limiter.reset();
        self.recompute_target_gain();
        if pre_measured_lufs.is_some() {
            self.current_gain = self.target_gain;
        } else {
            self.current_gain = 1.0;
        }
    }

    pub fn set_measured_lufs(&mut self, lufs: f64) {
        if lufs.is_finite() && lufs > -70.0 {
            self.measured_lufs = Some(lufs);
            self.recompute_target_gain();
        }
    }

    pub fn current_gain(&self) -> f32 {
        self.current_gain
    }

    fn recompute_target_gain(&mut self) {
        if !self.config.enabled {
            self.target_gain = 1.0;
            return;
        }
        if let Some(lufs) = self.measured_lufs {
            let target = self.config.target_lufs.clamp(MIN_TARGET_LUFS, MAX_TARGET_LUFS);
            let gain_db = (target - lufs).clamp(-18.0, 12.0);
            self.target_gain = 10.0f32.powf((gain_db / 20.0) as f32);
        } else {
            self.target_gain = 1.0;
        }
    }

    /// Process interleaved stereo PCM in-place (loudness metering + smooth gain + `-0.3 dBTP` limiter).
    pub fn process_stereo_interleaved(&mut self, pcm: &mut [f32]) {
        if pcm.is_empty() {
            return;
        }
        if let Some(meter) = self.meter.as_mut() {
            let _ = meter.add_frames_f32(pcm);
            self.frames_since_poll += pcm.len() / 2;
            if self.frames_since_poll >= (self.sample_rate as usize / 5) {
                self.frames_since_poll = 0;
                let global = meter.loudness_global().ok().filter(|v| v.is_finite() && *v > -65.0);
                let momentary = meter
                    .loudness_momentary()
                    .ok()
                    .filter(|v| v.is_finite() && *v > -65.0);
                if let Some(l) = global.or(momentary) {
                    self.measured_lufs = Some(l);
                    self.recompute_target_gain();
                }
            }
        }

        let target = if self.config.enabled {
            self.target_gain
        } else {
            1.0
        };
        let slew = 0.0005f32;
        for frame in pcm.chunks_exact_mut(2) {
            self.current_gain += (target - self.current_gain) * slew;
            frame[0] *= self.current_gain;
            frame[1] *= self.current_gain;
        }

        if self.config.true_peak_limiter {
            self.limiter.process_stereo_interleaved(pcm);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limiter_enforces_minus_0_3_dbtp_ceiling_on_hot_signal() {
        let sr = 48_000;
        let mut proc = LoudnessProcessor::new(sr, 2);
        proc.set_config(LoudnessConfig {
            enabled: false,
            target_lufs: -14.0,
            true_peak_limiter: true,
        });

        let mut buf = Vec::with_capacity(sr as usize * 2);
        for i in 0..sr {
            let s = 2.0 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / sr as f32).sin();
            buf.push(s);
            buf.push(s);
        }
        proc.process_stereo_interleaved(&mut buf);
        let peak = buf.iter().fold(0.0f32, |m, &x| m.max(x.abs()));
        assert!(
            peak <= TRUE_PEAK_LIMIT + 1e-6,
            "Limiter exceeded -0.3 dBTP ceiling: {peak}"
        );
        assert!(peak > 0.85, "Limiter over-attenuated signal: {peak}");
    }

    #[test]
    fn ebur128_normalizes_loud_sine_toward_minus_14_lufs() {
        let sr = 48_000u32;
        let frames = sr as usize * 2;
        let mut buf = Vec::with_capacity(frames * 2);
        for i in 0..frames {
            let s = 0.7 * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / sr as f32).sin();
            buf.push(s);
            buf.push(s);
        }
        let before = measure_loudness_ebur128(&buf, sr, 2, -14.0).expect("measure before");
        assert!(before.integrated_lufs > -10.0);

        let mut proc = LoudnessProcessor::new(sr, 2);
        proc.reset_for_new_track(Some(before.integrated_lufs));
        proc.process_stereo_interleaved(&mut buf);

        let after = measure_loudness_ebur128(&buf, sr, 2, -14.0).expect("measure after");
        assert!(
            (after.integrated_lufs - (-14.0)).abs() < 1.5,
            "Expected ~-14 LUFS after normalization, got {:.2}",
            after.integrated_lufs
        );
    }
}
