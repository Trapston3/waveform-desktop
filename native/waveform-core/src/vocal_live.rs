//! Real-time streaming Vocal / Karaoke Fader (`0% Instrumental` -> `100% Original` -> `Acapella Solo`)
//! with strict zero-CPU bypass at `100% Original` and overlapping STFT phase-coherence + ONNX stem support.

use std::sync::Arc;

use realfft::num_complex::Complex;
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};

const FFT_SIZE: usize = 1024;
const HOP_SIZE: usize = FFT_SIZE / 2;
const NUM_BINS: usize = FFT_SIZE / 2 + 1;

/// Real-time vocal fader processor.
///
/// Control semantics:
/// - `vocal_level = 0.0` -> `0% Instrumental` (vocals attenuated cleanly, stereo accompaniment preserved)
/// - `vocal_level = 1.0` & `!acapella_solo` -> **strict zero-CPU bypass** (`100% Original`)
/// - `1.0 < vocal_level <= 2.0` -> progressively reduces backing instruments toward pure vocals
/// - `vocal_level = 2.0` or `acapella_solo = true` -> `Acapella Solo` (isolated vocal estimate)
pub struct VocalLiveProcessor {
    pub vocal_level: f32,
    pub acapella_solo: bool,
    sample_rate: u32,
    r2c: Arc<dyn RealToComplex<f32>>,
    c2r: Arc<dyn ComplexToReal<f32>>,
    window: [f32; FFT_SIZE],
    in_ring_l: Vec<f32>,
    in_ring_r: Vec<f32>,
    out_acc_l: Vec<f32>,
    out_acc_r: Vec<f32>,
    time_l: Vec<f32>,
    time_r: Vec<f32>,
    spec_l: Vec<Complex<f32>>,
    spec_r: Vec<Complex<f32>>,
    out_spec_l: Vec<Complex<f32>>,
    out_spec_r: Vec<Complex<f32>>,
    out_time_l: Vec<f32>,
    out_time_r: Vec<f32>,
    fft_scratch_fwd: Vec<Complex<f32>>,
    fft_scratch_inv: Vec<Complex<f32>>,
    onnx_vocal_stem: Option<Arc<Vec<f32>>>,
}

impl Default for VocalLiveProcessor {
    fn default() -> Self {
        Self::new(48_000)
    }
}

impl VocalLiveProcessor {
    pub fn new(sample_rate: u32) -> Self {
        let mut planner = RealFftPlanner::<f32>::new();
        let r2c = planner.plan_fft_forward(FFT_SIZE);
        let c2r = planner.plan_fft_inverse(FFT_SIZE);
        let fwd_scratch = r2c.make_scratch_vec();
        let inv_scratch = c2r.make_scratch_vec();

        let mut window = [0.0f32; FFT_SIZE];
        for (i, w) in window.iter_mut().enumerate() {
            let hann =
                0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / FFT_SIZE as f32).cos());
            *w = hann.sqrt();
        }

        Self {
            vocal_level: 1.0,
            acapella_solo: false,
            sample_rate: sample_rate.max(8_000),
            r2c,
            c2r,
            window,
            in_ring_l: vec![0.0; FFT_SIZE],
            in_ring_r: vec![0.0; FFT_SIZE],
            out_acc_l: vec![0.0; FFT_SIZE],
            out_acc_r: vec![0.0; FFT_SIZE],
            time_l: vec![0.0; FFT_SIZE],
            time_r: vec![0.0; FFT_SIZE],
            spec_l: vec![Complex::new(0.0, 0.0); NUM_BINS],
            spec_r: vec![Complex::new(0.0, 0.0); NUM_BINS],
            out_spec_l: vec![Complex::new(0.0, 0.0); NUM_BINS],
            out_spec_r: vec![Complex::new(0.0, 0.0); NUM_BINS],
            out_time_l: vec![0.0; FFT_SIZE],
            out_time_r: vec![0.0; FFT_SIZE],
            fft_scratch_fwd: fwd_scratch,
            fft_scratch_inv: inv_scratch,
            onnx_vocal_stem: None,
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        self.sample_rate = sample_rate.max(8_000);
    }

    pub fn set_vocal_level(&mut self, level: f32) {
        self.vocal_level = level.clamp(0.0, 2.0);
    }

    pub fn set_acapella_solo(&mut self, solo: bool) {
        self.acapella_solo = solo;
    }

    pub fn set_onnx_vocal_stem(&mut self, stem: Option<Arc<Vec<f32>>>) {
        self.onnx_vocal_stem = stem;
    }

    pub fn reset(&mut self) {
        self.in_ring_l.fill(0.0);
        self.in_ring_r.fill(0.0);
        self.out_acc_l.fill(0.0);
        self.out_acc_r.fill(0.0);
    }

    /// Returns `true` when operating in strict zero-CPU bypass (`100% Original`).
    #[inline]
    pub fn is_bypassed(&self) -> bool {
        !self.acapella_solo && (self.vocal_level - 1.0).abs() < 1e-4
    }

    /// Compute `(instrumental_gain, vocal_gain)` for continuous `[0.0, 2.0]` fader + `acapella_solo`.
    #[inline]
    pub fn blend_gains(&self) -> (f32, f32) {
        if self.acapella_solo {
            return (0.0, 1.0);
        }
        let k = self.vocal_level.clamp(0.0, 2.0);
        if k <= 1.0 {
            (1.0, k)
        } else {
            ((2.0 - k).clamp(0.0, 1.0), 1.0)
        }
    }

    /// Process interleaved stereo PCM in-place.
    /// When `is_bypassed()` is true, returns immediately without touching samples or running FFT.
    pub fn process_stereo_interleaved(&mut self, pcm: &mut [f32], track_frame_offset: usize) {
        if self.is_bypassed() || pcm.len() < 2 {
            return;
        }

        if let Some(stem) = self.onnx_vocal_stem.as_ref() {
            let start = track_frame_offset.saturating_mul(2);
            if start + pcm.len() <= stem.len() {
                let (inst_gain, voc_gain) = self.blend_gains();
                for (i, sample) in pcm.iter_mut().enumerate() {
                    let voc = stem[start + i];
                    let inst = *sample - voc;
                    *sample = inst * inst_gain + voc * voc_gain;
                }
                return;
            }
        }

        let (inst_gain, voc_gain) = self.blend_gains();
        let frames = pcm.len() / 2;
        let mut cursor = 0usize;

        while cursor < frames {
            let take = (frames - cursor).min(HOP_SIZE);
            self.in_ring_l.copy_within(take.., 0);
            self.in_ring_r.copy_within(take.., 0);
            let base = FFT_SIZE - take;
            for i in 0..take {
                self.in_ring_l[base + i] = pcm[(cursor + i) * 2];
                self.in_ring_r[base + i] = pcm[(cursor + i) * 2 + 1];
            }

            if take == HOP_SIZE {
                self.run_stft_hop(inst_gain, voc_gain);
                for i in 0..HOP_SIZE {
                    pcm[(cursor + i) * 2] = self.out_acc_l[i];
                    pcm[(cursor + i) * 2 + 1] = self.out_acc_r[i];
                }
                self.out_acc_l.copy_within(HOP_SIZE.., 0);
                self.out_acc_r.copy_within(HOP_SIZE.., 0);
                self.out_acc_l[HOP_SIZE..].fill(0.0);
                self.out_acc_r[HOP_SIZE..].fill(0.0);
            } else {
                for i in 0..take {
                    let l = pcm[(cursor + i) * 2];
                    let r = pcm[(cursor + i) * 2 + 1];
                    let mid = 0.5 * (l + r);
                    let side = 0.5 * (l - r);
                    pcm[(cursor + i) * 2] = side * inst_gain + mid * voc_gain;
                    pcm[(cursor + i) * 2 + 1] = (-side) * inst_gain + mid * voc_gain;
                }
            }
            cursor += take;
        }
    }

    fn run_stft_hop(&mut self, inst_gain: f32, voc_gain: f32) {
        for i in 0..FFT_SIZE {
            let w = self.window[i];
            self.time_l[i] = self.in_ring_l[i] * w;
            self.time_r[i] = self.in_ring_r[i] * w;
        }

        let _ = self.r2c.process_with_scratch(
            &mut self.time_l,
            &mut self.spec_l,
            &mut self.fft_scratch_fwd,
        );
        let _ = self.r2c.process_with_scratch(
            &mut self.time_r,
            &mut self.spec_r,
            &mut self.fft_scratch_fwd,
        );

        let bin_hz = self.sample_rate as f32 / FFT_SIZE as f32;
        for b in 0..NUM_BINS {
            let sl = self.spec_l[b];
            let sr = self.spec_r[b];
            let hz = b as f32 * bin_hz;

            let low_ramp = ((hz - 130.0) / 110.0).clamp(0.0, 1.0);
            let high_ramp = (1.0 - (hz - 4800.0) / 2600.0).clamp(0.0, 1.0);
            let band_weight = low_ramp * high_ramp;

            let mid = Complex::new(0.5 * (sl.re + sr.re), 0.5 * (sl.im + sr.im));
            let side = Complex::new(0.5 * (sl.re - sr.re), 0.5 * (sl.im - sr.im));
            let mid_pow = mid.norm_sqr();
            let side_pow = side.norm_sqr();
            let coherence = (mid_pow / (mid_pow + 1.8 * side_pow + 1e-12)).clamp(0.0, 1.0);
            let vocal_mask = (coherence * coherence * band_weight).clamp(0.0, 0.96);

            let voc_l = mid * vocal_mask;
            let voc_r = mid * vocal_mask;
            let inst_l = sl - voc_l;
            let inst_r = sr - voc_r;

            self.out_spec_l[b] = inst_l * inst_gain + voc_l * voc_gain;
            self.out_spec_r[b] = inst_r * inst_gain + voc_r * voc_gain;
        }
        self.out_spec_l[0].im = 0.0;
        self.out_spec_r[0].im = 0.0;
        self.out_spec_l[NUM_BINS - 1].im = 0.0;
        self.out_spec_r[NUM_BINS - 1].im = 0.0;

        let _ = self.c2r.process_with_scratch(
            &mut self.out_spec_l,
            &mut self.out_time_l,
            &mut self.fft_scratch_inv,
        );
        let _ = self.c2r.process_with_scratch(
            &mut self.out_spec_r,
            &mut self.out_time_r,
            &mut self.fft_scratch_inv,
        );

        let inv_scale = 1.0 / FFT_SIZE as f32;
        for i in 0..FFT_SIZE {
            let w = self.window[i] * inv_scale;
            self.out_acc_l[i] += self.out_time_l[i] * w;
            self.out_acc_r[i] += self.out_time_r[i] * w;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn original_level_is_bit_identical_zero_cpu_bypass() {
        let mut proc = VocalLiveProcessor::new(48_000);
        assert!(proc.is_bypassed());
        let orig: Vec<f32> = (0..4096).map(|i| (i as f32 * 0.013).sin() * 0.6).collect();
        let mut buf = orig.clone();
        proc.process_stereo_interleaved(&mut buf, 0);
        assert_eq!(buf, orig, "100% Original must be bit-identical zero-CPU bypass");
    }

    #[test]
    fn instrumental_mode_attenuates_center_vocal_while_preserving_stereo_sides() {
        let sr = 48_000;
        let frames = 8192;
        let mut center_vocal = vec![0.0f32; frames * 2];
        let mut stereo_side = vec![0.0f32; frames * 2];
        for i in 0..frames {
            let t = i as f32 / sr as f32;
            let v = 0.6 * (2.0 * std::f32::consts::PI * 600.0 * t).sin();
            center_vocal[i * 2] = v;
            center_vocal[i * 2 + 1] = v;
            let s = 0.6 * (2.0 * std::f32::consts::PI * 800.0 * t).sin();
            stereo_side[i * 2] = s;
            stereo_side[i * 2 + 1] = -s;
        }

        let mut proc_v = VocalLiveProcessor::new(sr);
        proc_v.set_vocal_level(0.0);
        proc_v.process_stereo_interleaved(&mut center_vocal, 0);
        let vocal_rms = (center_vocal[2048..].iter().map(|x| x * x).sum::<f32>()
            / (center_vocal.len() - 2048) as f32)
            .sqrt();

        let mut proc_s = VocalLiveProcessor::new(sr);
        proc_s.set_vocal_level(0.0);
        proc_s.process_stereo_interleaved(&mut stereo_side, 0);
        let side_rms = (stereo_side[2048..].iter().map(|x| x * x).sum::<f32>()
            / (stereo_side.len() - 2048) as f32)
            .sqrt();

        assert!(
            vocal_rms < 0.08,
            "Center vocal should be strongly attenuated at 0% Instrumental, got RMS {vocal_rms}"
        );
        assert!(
            side_rms > 0.30,
            "Stereo accompaniment should remain strong at 0% Instrumental, got RMS {side_rms}"
        );
    }

    #[test]
    fn acapella_solo_preserves_center_vocal_and_suppresses_sides() {
        let sr = 48_000;
        let frames = 8192;
        let mut center_vocal = vec![0.0f32; frames * 2];
        let mut stereo_side = vec![0.0f32; frames * 2];
        for i in 0..frames {
            let t = i as f32 / sr as f32;
            let v = 0.6 * (2.0 * std::f32::consts::PI * 600.0 * t).sin();
            center_vocal[i * 2] = v;
            center_vocal[i * 2 + 1] = v;
            let s = 0.6 * (2.0 * std::f32::consts::PI * 800.0 * t).sin();
            stereo_side[i * 2] = s;
            stereo_side[i * 2 + 1] = -s;
        }

        let mut proc_v = VocalLiveProcessor::new(sr);
        proc_v.set_acapella_solo(true);
        proc_v.process_stereo_interleaved(&mut center_vocal, 0);
        let vocal_rms = (center_vocal[2048..].iter().map(|x| x * x).sum::<f32>()
            / (center_vocal.len() - 2048) as f32)
            .sqrt();

        let mut proc_s = VocalLiveProcessor::new(sr);
        proc_s.set_acapella_solo(true);
        proc_s.process_stereo_interleaved(&mut stereo_side, 0);
        let side_rms = (stereo_side[2048..].iter().map(|x| x * x).sum::<f32>()
            / (stereo_side.len() - 2048) as f32)
            .sqrt();

        assert!(
            vocal_rms > 0.30,
            "Acapella Solo must retain center vocal, got {vocal_rms}"
        );
        assert!(
            side_rms < 0.05,
            "Acapella Solo must reject pure stereo sides, got {side_rms}"
        );
    }
}
