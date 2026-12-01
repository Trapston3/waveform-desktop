//! Windows bit-perfect WASAPI Exclusive audio output (`wasapi 0.27.0`) with automatic
//! fallback detection on unsupported format, busy device, or hardware disconnect.

#[cfg(windows)]
pub mod platform {
    use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
    use std::sync::mpsc;
    use std::sync::Arc;
    use std::thread::{self, JoinHandle};

    use wasapi::{
        calculate_period_100ns, initialize_mta, DeviceEnumerator, Direction, SampleType, StreamMode,
        WaveFormat,
    };

    use crate::dsp::{apply_output_gain_stereo_f32, OutputGainSmoother};
    use crate::output::SpscRingBuffer;

    /// Hardware counters shared safely with the engine without mutex locks in the render thread.
    pub struct ExclusiveCounters {
        pub consumed_frames: Arc<AtomicU64>,
        pub underrun_count: Arc<AtomicU64>,
        pub needs_fallback: Arc<AtomicBool>,
        pub active_stop: Arc<AtomicBool>,
        pub output_gain_bits: Arc<AtomicU32>,
    }

    pub struct WasapiExclusiveHandle {
        pub device_name: String,
        pub sample_rate: u32,
        pub channels: u16,
        pub bits_per_sample: u16,
        stop_flag: Arc<AtomicBool>,
        join: Option<JoinHandle<()>>,
    }

    impl Drop for WasapiExclusiveHandle {
        fn drop(&mut self) {
            self.stop_flag.store(true, Ordering::Release);
            if let Some(j) = self.join.take() {
                let _ = j.join();
            }
        }
    }

    /// Attempt to open and start a Windows WASAPI Exclusive mode event-driven render stream.
    /// COM objects live cleanly inside the dedicated MTA render thread (`Send`-safe handshake).
    pub fn try_start_exclusive(
        ring: Arc<SpscRingBuffer>,
        desired_device_name: Option<&str>,
        preferred_rate: u32,
        preferred_channels: u16,
        counters: ExclusiveCounters,
    ) -> Result<WasapiExclusiveHandle, String> {
        let desired_owned = desired_device_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let (init_tx, init_rx) = mpsc::sync_channel::<Result<(String, u32, u16, u16), String>>(1);

        let stop_flag = counters.active_stop.clone();
        let stop_for_thread = stop_flag.clone();
        let consumed = counters.consumed_frames.clone();
        let underruns = counters.underrun_count.clone();
        let needs_fallback = counters.needs_fallback.clone();
        let output_gain_bits = counters.output_gain_bits.clone();

        let join = thread::Builder::new()
            .name("waveform-wasapi-excl".to_string())
            .spawn(move || {
                let _ = initialize_mta();
                let enumerator = match DeviceEnumerator::new() {
                    Ok(e) => e,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("WASAPI DeviceEnumerator failed: {e}")));
                        return;
                    }
                };

                let device_res = if let Some(ref name) = desired_owned {
                    enumerator
                        .get_device_collection(Direction::Render)
                        .and_then(|col| col.get_device_with_name(name))
                        .or_else(|_| enumerator.get_default_device(Direction::Render))
                } else {
                    enumerator.get_default_device(Direction::Render)
                };
                let device = match device_res {
                    Ok(d) => d,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("WASAPI render device lookup failed: {e}")));
                        return;
                    }
                };

                let device_name = device
                    .get_friendlyname()
                    .unwrap_or_else(|_| "WASAPI Exclusive Device".to_string());

                let mut audio_client = match device.get_iaudioclient() {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("WASAPI get_iaudioclient failed: {e}")));
                        return;
                    }
                };

                let rate = preferred_rate.max(44_100) as usize;
                let channels = preferred_channels.clamp(1, 2) as usize;
                let candidates = [
                    WaveFormat::new(32, 32, SampleType::Float, rate, channels, None),
                    WaveFormat::new(24, 24, SampleType::Int, rate, channels, None),
                    WaveFormat::new(16, 16, SampleType::Int, rate, channels, None),
                    WaveFormat::new(32, 32, SampleType::Float, 48_000, channels, None),
                    WaveFormat::new(16, 16, SampleType::Int, 48_000, channels, None),
                ];

                let mut chosen_format = None;
                for cand in candidates {
                    if let Ok(supported) = audio_client.is_supported_exclusive_with_quirks(&cand) {
                        chosen_format = Some(supported);
                        break;
                    }
                }
                let Some(chosen_format) = chosen_format else {
                    let _ = init_tx.send(Err("Device refused exclusive mode formats".to_string()));
                    return;
                };

                let actual_rate = chosen_format.get_samplespersec();
                let actual_channels = chosen_format.get_nchannels();
                let bits_per_sample = chosen_format.get_bitspersample();
                let valid_bits = chosen_format.get_validbitspersample();
                let Ok(subformat) = chosen_format.get_subformat() else {
                    let _ = init_tx.send(Err("Unsupported WASAPI subformat".to_string()));
                    return;
                };
                let block_align = chosen_format.get_blockalign() as usize;

                let (def_period, min_period) = match audio_client.get_device_period() {
                    Ok(p) => p,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("WASAPI get_device_period failed: {e}")));
                        return;
                    }
                };
                // Target ~12-15ms event-driven period (respecting hardware min_period) for <25ms volume latency.
                let tight_target = min_period.max(120_000).min(def_period.max(min_period).max(150_000));
                let desired_period = audio_client
                    .calculate_aligned_period_near(tight_target, Some(128), &chosen_format)
                    .unwrap_or(min_period.max(120_000));

                let init_mode = StreamMode::EventsExclusive {
                    period_hns: desired_period,
                };
                if let Err(first_err) =
                    audio_client.initialize_client(&chosen_format, Direction::Render, init_mode, None)
                {
                    let aligned_period = audio_client
                        .get_buffer_size()
                        .ok()
                        .filter(|&f| f > 0)
                        .map(|frames| calculate_period_100ns(frames as i64, actual_rate as i64))
                        .unwrap_or(def_period.max(min_period));
                    let Ok(new_client) = device.get_iaudioclient() else {
                        let _ = init_tx.send(Err(format!("WASAPI re-acquire client failed after: {first_err}")));
                        return;
                    };
                    audio_client = new_client;
                    let retry_mode = StreamMode::EventsExclusive {
                        period_hns: aligned_period,
                    };
                    if let Err(e) =
                        audio_client.initialize_client(&chosen_format, Direction::Render, retry_mode, None)
                    {
                        let _ = init_tx.send(Err(format!("WASAPI exclusive retry failed: {e}")));
                        return;
                    }
                }

                let h_event = match audio_client.set_get_eventhandle() {
                    Ok(h) => h,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("WASAPI event handle setup failed: {e}")));
                        return;
                    }
                };
                let render_client = match audio_client.get_audiorenderclient() {
                    Ok(r) => r,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("WASAPI render client setup failed: {e}")));
                        return;
                    }
                };
                let buffer_frames = match audio_client.get_buffer_size() {
                    Ok(f) => f as usize,
                    Err(e) => {
                        let _ = init_tx.send(Err(format!("WASAPI get_buffer_size failed: {e}")));
                        return;
                    }
                };

                let prime_bytes = vec![0u8; buffer_frames * block_align.max(4)];
                let _ = render_client.write_to_device(&prime_bytes, None);

                if let Err(e) = audio_client.start_stream() {
                    let _ = init_tx.send(Err(format!("WASAPI exclusive start_stream failed: {e}")));
                    return;
                }

                let _ = init_tx.send(Ok((
                    device_name,
                    actual_rate,
                    actual_channels,
                    bits_per_sample,
                )));

                let mut pcm_scratch = vec![0.0f32; buffer_frames.max(256) * 2];
                let mut byte_scratch = vec![0u8; buffer_frames.max(256) * block_align.max(4)];
                let initial_gain = f32::from_bits(output_gain_bits.load(Ordering::Relaxed));
                let mut gain_smoother = OutputGainSmoother::new(actual_rate, initial_gain);

                while !stop_for_thread.load(Ordering::Acquire) {
                    if h_event.wait_for_event(500).is_err() {
                        needs_fallback.store(true, Ordering::Release);
                        break;
                    }
                    if stop_for_thread.load(Ordering::Acquire) {
                        break;
                    }
                    let Ok(avail) = audio_client.get_available_space_in_frames() else {
                        needs_fallback.store(true, Ordering::Release);
                        break;
                    };
                    let frames = avail as usize;
                    if frames == 0 {
                        continue;
                    }

                    let needed_stereo = frames * 2;
                    if pcm_scratch.len() < needed_stereo {
                        pcm_scratch.resize(needed_stereo, 0.0);
                    }
                    let got_frames = ring.pop_frames_interleaved(&mut pcm_scratch[..needed_stereo]);
                    if got_frames < frames {
                        pcm_scratch[got_frames * 2..needed_stereo].fill(0.0);
                        if got_frames == 0 && !ring.is_paused_or_stopped() {
                            underruns.fetch_add(1, Ordering::Relaxed);
                        }
                    }

                    // Apply lock-free perceptual master volume + ~20ms exponential ramp directly before packing.
                    apply_output_gain_stereo_f32(
                        &mut pcm_scratch[..needed_stereo],
                        &output_gain_bits,
                        &mut gain_smoother,
                    );

                    let needed_bytes = frames * block_align;
                    if byte_scratch.len() < needed_bytes {
                        byte_scratch.resize(needed_bytes, 0);
                    }
                    pack_samples(
                        &pcm_scratch[..needed_stereo],
                        actual_channels as usize,
                        bits_per_sample,
                        valid_bits,
                        subformat,
                        &mut byte_scratch[..needed_bytes],
                    );

                    if render_client
                        .write_to_device(&byte_scratch[..needed_bytes], None)
                        .is_err()
                    {
                        needs_fallback.store(true, Ordering::Release);
                        break;
                    }

                    if got_frames > 0 {
                        consumed.fetch_add(got_frames as u64, Ordering::Relaxed);
                    }
                }

                let _ = audio_client.stop_stream();
            })
            .map_err(|e| format!("Failed to spawn WASAPI exclusive thread: {e}"))?;

        match init_rx.recv() {
            Ok(Ok((device_name, sample_rate, channels, bits_per_sample))) => {
                Ok(WasapiExclusiveHandle {
                    device_name,
                    sample_rate,
                    channels,
                    bits_per_sample,
                    stop_flag,
                    join: Some(join),
                })
            }
            Ok(Err(e)) => {
                let _ = join.join();
                Err(e)
            }
            Err(_) => {
                let _ = join.join();
                Err("WASAPI exclusive thread terminated unexpectedly".to_string())
            }
        }
    }

    #[inline]
    fn pack_samples(
        stereo_f32: &[f32],
        channels: usize,
        bits_per_sample: u16,
        valid_bits: u16,
        subformat: SampleType,
        out_bytes: &mut [u8],
    ) {
        let ch = channels.max(1);
        let bytes_per_sample = (bits_per_sample as usize / 8).max(2);
        let frame_count = stereo_f32.len() / 2;

        for f in 0..frame_count {
            let l = stereo_f32[f * 2].clamp(-1.0, 1.0);
            let r = stereo_f32[f * 2 + 1].clamp(-1.0, 1.0);
            for c in 0..ch {
                let s = if c == 0 {
                    l
                } else if c == 1 {
                    r
                } else {
                    0.5 * (l + r)
                };
                let off = (f * ch + c) * bytes_per_sample;
                if off + bytes_per_sample > out_bytes.len() {
                    return;
                }
                match (subformat, bits_per_sample, valid_bits) {
                    (SampleType::Float, 32, _) => {
                        out_bytes[off..off + 4].copy_from_slice(&s.to_le_bytes());
                    }
                    (SampleType::Int, 16, _) => {
                        let q = (s * 32767.0).round().clamp(-32768.0, 32767.0) as i16;
                        out_bytes[off..off + 2].copy_from_slice(&q.to_le_bytes());
                    }
                    (SampleType::Int, 24, _) => {
                        let q = (s * 8_388_607.0).round().clamp(-8_388_608.0, 8_388_607.0) as i32;
                        let b = q.to_le_bytes();
                        out_bytes[off..off + 3].copy_from_slice(&b[0..3]);
                    }
                    (SampleType::Int, 32, vb) if vb <= 24 => {
                        let q =
                            ((s * 8_388_607.0).round().clamp(-8_388_608.0, 8_388_607.0) as i32)
                                << 8;
                        out_bytes[off..off + 4].copy_from_slice(&q.to_le_bytes());
                    }
                    (SampleType::Int, 32, _) => {
                        let q = (s as f64 * 2_147_483_647.0)
                            .round()
                            .clamp(-2_147_483_648.0, 2_147_483_647.0)
                            as i32;
                        out_bytes[off..off + 4].copy_from_slice(&q.to_le_bytes());
                    }
                    _ => {
                        let q = (s * 32767.0).round().clamp(-32768.0, 32767.0) as i16;
                        out_bytes[off..off + 2].copy_from_slice(&q.to_le_bytes());
                    }
                }
            }
        }
    }
}

#[cfg(windows)]
pub fn exclusive_available() -> bool {
    true
}

#[cfg(not(windows))]
pub fn exclusive_available() -> bool {
    false
}
