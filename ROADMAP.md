# WaveForm Desktop Architecture & Release Roadmap

## v1.3.9 — Current: Windows CI, Discord Presence & Lyrics Sync
- **Permanent Windows CI fix:** Bundled 7-Zip discovery and mandatory staging, Cargo caching, native-core verification, complete release asset checks, and idempotent tag or manual GitHub publishing.
- **Four-state Discord Rich Presence:** Smart lifecycle across playing (with non-duplicated album text), paused (0–120s with mini-player progress bar and no countdown), browsing (route-mapped activity after 120s), and idle (auto-clear after 5 minutes or minimized idle, restoring immediately on interaction or resume).
- **BitChord-inspired Lyrics Sync Overhaul:** Prefer official studio audio (ATV) over music videos, syllable-first provider waterfall (BetterLyrics, PaxSenix, LyricsPlus, SimpMusic, LRCLIB, NetEase, KuGou, InnerTube) with ELRC word parsing, hardware audio-output latency compensation, and persisted per-track provider pinning & sync offset.
- **v1.3.8 hardening:** Carry forward navigation-map polish, audio-muxed exports, AutoEQ device switching, and collaborative Listen Together improvements.

## v1.4.0 — Pure-Rust Audio Engine, Smart DJ & Halftone Tribute
### v1.4.0-beta.1 — Audio engine and performance
- Build a pure-Rust `symphonia` + `cpal` audio engine with Rust SABR transport.
- Add ALAC/M4A/OGG and cover-art probing plus a `waveform-verify` CLI.
- Deliver beat-locked Smart DJ Automix with ONNX beat detection and vocal-clash avoidance, LoopMix, bass-swap sweeps, and a MixWaveform pill.
- Add a Live Vocal/Karaoke Fader from 0% to 100% with Acapella Solo.
- Support WASAPI Exclusive output, EBU R128 LUFS metering, and a true-peak limiter.

### v1.4.0-beta.2 — Halftone Minimalist Tribute
- Add Halftone Analogue Ink/Pulp styling in Editorial and Halftone Phosphor in CRT, plus optional primary-color dithered cover art.
- Ship Halftone palette packs: Catppuccin, Nord, Gruvbox, Rose Pine, Tokyo Night, and Dracula.
- Add six seekbar styles, three-state sidebar collapse, and a three-tier lyrics quick-toggle.
- Smooth perceptual volume changes and add an About colophon crediting the Halftone inspiration.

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
