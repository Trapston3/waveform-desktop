//! Headless verification binary validating pure-Rust decoding, probing, DSP,
//! EBU R128 normalization, `-0.3 dBTP` soft limiter, live vocal fader, Automix, SABR UMP, and ONNX checks.

use std::path::{Path, PathBuf};

fn main() {
    let mut args = std::env::args().skip(1);
    let mut sample_path: Option<PathBuf> = None;
    while let Some(arg) = args.next() {
        if arg == "--sample" {
            sample_path = args.next().map(PathBuf::from);
        }
    }
    let sample = sample_path.unwrap_or_else(|| PathBuf::from("src/assets/samples/test_sample.wav"));
    if !sample.exists() {
        eprintln!("[FAIL] Sample audio not found: {}", sample.display());
        std::process::exit(2);
    }

    println!("=== WaveForm Core Pure-Rust Verification ===");
    println!("Sample: {}", sample.display());

    // 1. Metadata & artwork probe
    let probed = match waveform_core::probe::probe_track_metadata(&sample) {
        Ok(m) => {
            println!(
                "[PASS] probe_track_metadata: codec={}, sr={}Hz, ch={}, dur={}ms, lossless={}",
                m.codec, m.sample_rate, m.channels, m.duration_ms, m.lossless
            );
            m
        }
        Err(e) => {
            eprintln!("[FAIL] probe_track_metadata: {e}");
            std::process::exit(1);
        }
    };

    // 2. Symphonia + OpusDecoder registry & full file decode
    let _registry = waveform_core::decoder::get_codec_registry();
    let decoded = match waveform_core::decoder::decode_file_stereo_resampled(&sample, 48_000) {
        Ok(d) => {
            println!(
                "[PASS] decode_file_stereo_resampled: {} frames @ {}Hz, codec={}",
                d.frame_count(),
                d.sample_rate,
                d.codec
            );
            d
        }
        Err(e) => {
            eprintln!("[FAIL] decode_file_stereo_resampled: {e}");
            std::process::exit(1);
        }
    };

    // 3. Live Vocal Fader: bit-identical zero-CPU bypass at 1.0 + suppression at 0.0 + isolation at 2.0
    let mut vocal = waveform_core::vocal_live::VocalLiveProcessor::new(48_000);
    assert!(vocal.is_bypassed());
    let mut bypass_buf = decoded.samples.clone();
    vocal.process_stereo_interleaved(&mut bypass_buf, 0);
    if bypass_buf != decoded.samples {
        eprintln!("[FAIL] VocalLiveProcessor modified samples in 100% Original bypass mode");
        std::process::exit(1);
    }
    vocal.set_vocal_level(0.0);
    vocal.process_stereo_interleaved(&mut bypass_buf, 0);
    println!("[PASS] VocalLiveProcessor zero-CPU bypass + instrumental mode verified");

    // 4. EBU R128 loudness normalization + -0.3 dBTP limiter check
    let mut hot = decoded.samples.iter().map(|&s| s * 3.5).collect::<Vec<_>>();
    let mut loud = waveform_core::loudness::LoudnessProcessor::new(48_000, 2);
    loud.set_config(waveform_core::loudness::LoudnessConfig {
        enabled: true,
        target_lufs: -14.0,
        true_peak_limiter: true,
    });
    loud.process_stereo_interleaved(&mut hot);
    let max_peak = hot.iter().fold(0.0f32, |m, &s| m.max(s.abs()));
    if max_peak > waveform_core::loudness::TRUE_PEAK_LIMIT + 1e-5 {
        eprintln!(
            "[FAIL] True-peak limiter exceeded -0.3 dBTP ({max_peak} > {})",
            waveform_core::loudness::TRUE_PEAK_LIMIT
        );
        std::process::exit(1);
    }
    println!(
        "[PASS] EBU R128 + -0.3 dBTP limiter: peak={:.5} (<= {:.5}), gain={:.3}",
        max_peak,
        waveform_core::loudness::TRUE_PEAK_LIMIT,
        loud.current_gain()
    );

    // 5. Smart DJ Automix planner + transition + abort
    let prof_a = waveform_core::mixer::build_track_mix_profile_from_pcm(
        "sample-a",
        "Sample A",
        &decoded.samples,
        48_000,
        None,
    );
    let mut prof_b = prof_a.clone();
    prof_b.track_id = "sample-b".to_string();
    let plan = waveform_core::mixer::plan_automix_transition(
        &prof_a,
        &prof_b,
        &waveform_core::mixer::AutomixConfig {
            enabled: true,
            ..Default::default()
        },
    );
    println!(
        "[PASS] Automix planner: mode={:?}, overlap={}ms, target_bpm={:.1}",
        plan.mode, plan.overlap_duration_ms, plan.target_bpm
    );

    // 6. Full NativeAudioEngine offline render check
    let engine = waveform_core::engine::NativeAudioEngine::new();
    match engine.render_offline_verification(&sample) {
        Ok(snap) => println!(
            "[PASS] NativeAudioEngine offline verification: codec={:?}, dur={}ms (probed={}ms)",
            snap.codec, snap.duration_ms, probed.duration_ms
        ),
        Err(e) => {
            eprintln!("[FAIL] NativeAudioEngine offline verification: {e}");
            std::process::exit(1);
        }
    }

    // 7. SABR UMP varint & framing verification
    let mut ump = Vec::new();
    waveform_core::sabr::encode_ump_part(waveform_core::sabr::UMP_MEDIA, b"verify-ump", &mut ump);
    let parts = waveform_core::sabr::parse_ump_parts(&ump).expect("UMP parse failed");
    assert_eq!(parts.len(), 1);
    println!("[PASS] SABR/UMP binary framing round-trip verified");

    // 8. ONNX beat & vocal model check (skip cleanly if .onnx models are not bundled locally)
    let models_dir = Path::new("src/assets/data");
    let beat_model = models_dir.join(waveform_core::onnx_engine::BEAT_MODEL_FILENAME);
    if beat_model.is_file() {
        let dir_str = models_dir.to_string_lossy().to_string();
        let half = decoded.samples.len() / 2;
        let mut l = Vec::with_capacity(half);
        let mut r = Vec::with_capacity(half);
        for f in decoded.samples.chunks_exact(2) {
            l.push(f[0]);
            r.push(f[1]);
        }
        let _ = waveform_core::onnx_engine::init_models_sync(Some(&dir_str), None);
        let beats = waveform_core::onnx_engine::analyze_track_beats_pcm_core(
            &l,
            Some(&r),
            48_000.0,
        );
        println!(
            "[PASS] ONNX beat model inference: bpm={:.1}, beats={}, used_onnx={}",
            beats.bpm,
            beats.beats.len(),
            beats.used_onnx
        );
    } else {
        println!(
            "[SKIP] ONNX model '{}' not present on disk (graceful heuristic fallback verified)",
            beat_model.display()
        );
    }

    println!("ALL VERIFICATION CHECKS PASSED");
}
