# WaveForm Desktop Architecture & Release Roadmap

## v1.3.9 — Windows CI, Discord Presence & Lyrics Sync
- **Permanent Windows CI fix:** Bundled 7-Zip discovery and mandatory staging, Cargo caching, native-core verification, complete release asset checks, and idempotent tag or manual GitHub publishing.
- **Four-state Discord Rich Presence:** Smart lifecycle across playing (with non-duplicated album text), paused (0–120s with mini-player progress bar and no countdown), browsing (route-mapped activity after 120s), and idle (auto-clear after 5 minutes or minimized idle, restoring immediately on interaction or resume).
- **BitChord-inspired Lyrics Sync Overhaul:** Prefer official studio audio (ATV) over music videos, syllable-first provider waterfall (BetterLyrics, PaxSenix, LyricsPlus, SimpMusic, LRCLIB, NetEase, KuGou, InnerTube) with ELRC word parsing, hardware audio-output latency compensation, and persisted per-track provider pinning & sync offset.
- **v1.3.8 hardening:** Carry forward navigation-map polish, audio-muxed exports, AutoEQ device switching, and collaborative Listen Together improvements.

## v1.4.0 — Pure-Rust Audio Engine, Smart DJ & Halftone Tribute
### v1.4.0-beta.1 — Pure-Rust Audio Engine, Smart DJ & Lyrics/Sync Overhaul
- **Pure-Rust audio engine:** `symphonia` + `symphonia-opus` + `cpal` + WASAPI Exclusive output (with seamless shared-mode & Web Audio fallback), hardware `consumed_frames` clock, gapless pre-decode, live EQ/AutoEQ, and native Rust SABR/UMP YouTube transport.
- **Native probing & verification:** ALAC/M4A/OGG/Opus/FLAC/MP3/WAV cover-art and metadata probing plus `waveform-verify` CLI diagnostics.
- **Beat-locked Smart DJ Automix:** ONNX beat detection & vocal-clash avoidance (`Idle -> Arming -> Lapping`), LoopMix, `<= 2.5 BPM/bar` ramp, 200 Hz Butterworth bass-swap sweeps, equal-power fallback, and interactive `MixWaveformPill` with instant abort.
- **Real-time Vocal/Karaoke Fader & Loudness:** Continuous `0.0` (0% Instrumental) -> `1.0` (100% Original zero-CPU bypass) -> `2.0` (Acapella Solo), EBU R128 (`-14 LUFS`) normalization, and `-0.3 dBTP` soft true-peak limiter.
- **SemVer 2.0.0 Pre-Release Updater & Session Continuity:** `/releases?per_page=20` beta opt-in channel with `BETA` badge, compact auto-dismissing `"Updated to vX.Y.Z"` toast (non-retriggering), unified single-source-of-truth shuffle, and clean empty cold boot (restoring session only across auto-update relaunches).
- **Multilingual & Hindi Lyrics Polish:** Real English meaning translation (`Original | Romanized | English` with Hinglish `sl=hi` retry & glossary), Unicode/Devanagari/Hinglish iOS emoji reactions, Bollywood title cleaning, resolved-duration refetch, `±60s` sync offsets, Auto-Align to Vocals, and Classic Lyrics `Sync to Now`.

### v1.4.0-beta.2 — Current Pre-Release: Native Online Streaming, Perceptual Volume & Halftone Minimalist Tribute
- **Native Rust Online Streaming & Loopback SABR Proxy:** Generalized HTTP `206` range + `200 OK` progressive decoding with magic-byte & MIME hints, `ResetRequired` recovery, token-authenticated localhost loopback proxy for YouTube SABR & proxy streams, HTTP next-track preload, and actionable `[NativeAudio]` logs.
- **Zero-Latency Perceptual Volume Smoothing:** Lock-free `AtomicU32` master gain moved into hardware `cpal`/WASAPI Exclusive render callbacks (~12–15ms hardware buffers) with `v^2.5` perceptual taper, ~20ms exponential smoothing, and <=1-frame rAF IPC coalescing.
- **Discord Rich Presence Cleanup:** Eliminate duplicated `"WaveForm Desktop"` large-image hover text in browsing or matching fields and omit playback timestamps when paused or browsing.
- **Full-App Halftone Analogue Surface Mode (`Ink` Dark & `Pulp` Light):** Editorial flat-matte surfaces (`#111110`/`#171715` Ink Dark and `#F2EDE3`/`#EAE3D5` Pulp Light) with 1px hairlines, `tabular-nums`, zero blur/glow/lens distortion, matte press ground, and WCAG AA contrast safety alongside unchanged default Liquid Glass mode.
- **Halftone Minimal Palette Pack & Optional Dithered Artwork:** Catppuccin, Nord, Gruvbox, Rose Pine, Tokyo Night, and Dracula presets calibrated for both Dark and Light modes, plus opt-in Bayer 4x4/8x8 primary-color duotone artwork dithering with bounded LRU cache.
- **Halftone Visualizer Variations, 6 Seekbars & QoL Controls:** Add `Halftone Analogue`/`Ink`/`Pulp` in Editorial and `Halftone Phosphor Green`/`Amber` in CRTScanline (12 consolidated styles), 6 curated Canvas2D seekbar renderers with right-click switching, 3-state collapsible/hideable sidebar (`Ctrl+B` / `Ctrl+\`), 3-tier lyrics quick-toggle (`None` | `Plain` | `Synced`), and an *"Inspired by Halftone"* colophon under App Updates.

### v1.4.0 Stable
- Stabilize the Rust playback pipeline, Smart DJ tools, and Halftone interface after beta feedback.

## v1.5.0 + 1.5.x — Tauri Native Shell
- Move the desktop shell to Tauri 2, targeting approximately 60 MB idle RAM.
- Add Windows SMTC and taskbar thumbnail controls, an animated album canvas, and a preset/shader pack loader.
- Use 1.5.x patches for migration fixes, performance tuning, and compatibility updates.

## v1.6.0 — Cross-Platform Native Builds
- Ship native Linux and macOS builds with multi-OS CI and platform-specific packaging.

## v1.7.0 — Companion, Local Listening & Remote Libraries
- Add QR-based LAN phone companion and playback handoff.
- Build a unified multi-speaker and surround-sound local lobby with sub-10ms sync, per-device channel assignment, and latency calibration.
- Connect Navidrome/Subsonic, Jellyfin, SMB, and WebDAV, with encrypted Google Drive backup.

## v2.0.0 — Creative Practice & Distributed Sync
- Add a real-time four-stem mixer and practice console for Vocals, Drums, Bass, and Other, with pitch and time-stretch controls.
- Provide a sandboxed WASM/QuickJS extension runtime.
- Add opinionated floating desktop surfaces: Dynamic Island pill and fixed micro-bar.
- Implement serverless peer-to-peer CRDT mesh sync.

## Post-v2.0.0 Horizon
- **v2.1:** UniFFI-powered Android core.
- **v2.2:** WebGPU and NVENC/AMF/QuickSync/VideoToolbox acceleration for a 4K/60fps Clip Studio.
- **Exploratory:** `waveformd` daemon with a `ratatui` terminal interface.
