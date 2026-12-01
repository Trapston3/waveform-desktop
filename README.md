<div align="center">
  <img src="build/icon.png" alt="WaveForm Desktop Logo" width="96" height="96" />
  <h1>WaveForm Desktop</h1>
  <p><strong>Apple Music-inspired Liquid Glass desktop music player built with Electron, React 19, a Rust <code>napi-rs</code> Native Performance Core, Web Audio DSP, and 12 hardware-accelerated lyric visualizers.</strong></p>

  <p>
    <a href="https://github.com/Trapston3/waveform-desktop/releases/tag/v1.3.9"><img src="https://img.shields.io/badge/Release-v1.3.9-FA2D48?style=flat-square&logo=github&logoColor=white" alt="Release v1.3.9" /></a>
    <img src="https://img.shields.io/badge/Rust-waveform--core_Workspace-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust waveform-core Workspace" />
    <img src="https://img.shields.io/badge/Electron-30.5.1-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  </p>
</div>

---

## Screenshots (`v1.3.9`)

| Now Playing & Apple Music Fluid Mesh | iOS Group Chat + Kinetic Glow (`iosTextingMotion`) |
| :---: | :---: |
| ![Now Playing & Apple Music Fluid Mesh](docs/screenshots/01-now-playing-apple-mesh.png) | ![iOS Group Chat](docs/screenshots/02-visualizer-ios-chat.png) |

| 2.5D Three.js Apple Maps Navigation | Solari Split-Flap Departure Board |
| :---: | :---: |
| ![2.5D Navigation Map](docs/screenshots/08-visualizer-city-walk-map.png) | ![Solari Split-Flap](docs/screenshots/07-visualizer-solari-split-flap.png) |

| Studio DAW Multi-Track Timeline | Motion Geometry — Constellation |
| :---: | :---: |
| ![Studio DAW Timeline](docs/screenshots/09-visualizer-studio-daw.png) | ![Motion Geometry Constellation](docs/screenshots/10-visualizer-constellation.png) |

| Code Editor Kinetic Visualizer | Starfield Ship 3D (Vaporwave & Arcane) |
| :---: | :---: |
| ![Code Editor Kinetic Visualizer](docs/screenshots/03-visualizer-code-kinetic.png) | ![Starfield Ship 3D Vaporwave](docs/screenshots/04-visualizer-spaceship-3d.png) |

| Lyrics Focus Mode (Minimal Controls) | 3D Cover Flow & Library |
| :---: | :---: |
| ![Lyrics Focus Mode](docs/screenshots/05-centered-lyrics-mode.png) | ![3D Cover Flow & Library](docs/screenshots/06-cover-flow-library.png) |

---

## Install & Auto-Update (Windows x64)

### One-Line PowerShell CLI Installer (Recommended)

Downloads the latest Windows `.exe` from [GitHub Releases](https://github.com/Trapston3/waveform-desktop/releases/latest), verifies its SHA-256 checksum against `SHA256SUMS.txt`, and installs or updates WaveForm Desktop:

```powershell
irm https://raw.githubusercontent.com/Trapston3/waveform-desktop/main/scripts/install.ps1 | iex
```

**Additional CLI flags** (`scripts/install.ps1`):

```powershell
# Portable mode (no installer wizard, installs to %LOCALAPPDATA%\Programs\WaveForm + Start Menu shortcut)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Trapston3/waveform-desktop/main/scripts/install.ps1))) -Portable

# Silent NSIS setup (automatically performs a fast changed-files-only update if already installed)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Trapston3/waveform-desktop/main/scripts/install.ps1))) -Silent

# Force a clean reinstall (passes /FRESH to Setup.exe)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Trapston3/waveform-desktop/main/scripts/install.ps1))) -Fresh -Force

# Pin a specific release tag
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Trapston3/waveform-desktop/main/scripts/install.ps1))) -Version v1.3.2 -Portable
```

### Direct `.exe` Download & Fast Delta Updater

Grab [`WaveForm-Setup-1.3.9.exe`](https://github.com/Trapston3/waveform-desktop/releases/download/v1.3.9/WaveForm-Setup-1.3.9.exe) (NSIS installer) or [`WaveForm-Portable-1.3.9.exe`](https://github.com/Trapston3/waveform-desktop/releases/download/v1.3.9/WaveForm-Portable-1.3.9.exe) (standalone executable) from the [v1.3.9 Releases page](https://github.com/Trapston3/waveform-desktop/releases/tag/v1.3.9).

### One-Click In-App Auto-Updater (`electron/appUpdater.ts`, `UpdatePromptModal.tsx`)

- **Cold-Boot Update Reminder**: Automatically checks GitHub Releases ~2.5s after launch (silent on offline/network errors). Choosing **Remind Me Next Launch** dismisses the prompt only for the active session and keeps a subtle **Update Available** pill in the title bar.
- **Direct Delta-File Self-Updater (`v1.3.7` Hardened)**: Compares `resources/install-manifest.tsv` & `electronVersion` against the remote release manifest while ignoring `WaveForm.exe` version-stamp diffs when the Electron runtime matches. Streams `WaveForm-AppPatch-<version>.zip`, verifies SHA-256 digests on both archive and extracted files, spawns `%LOCALAPPDATA%\WaveForm\apply-patch.ps1` detached from Electron's Windows Job Object via `cmd.exe /d /c start`, logs `[START]` through `[COMPLETE]`/`[ERROR]` to `%LOCALAPPDATA%\WaveForm\updater.log`, uses `-LiteralPath` with 12x retry, backup/rollback, UAC elevation prompt when needed, and guaranteed `try/finally` relaunch with `--updated-from` or `--update-failed` toast feedback.

---

## Native Rust Performance Core & Pre-Rust Bridge (`native/`, `src/platform/`)

WaveForm v1.3.5 splits its Rust workspace cleanly into pure Rust (`native/waveform-core`, `rlib` with zero `napi` dependencies) and thin N-API bindings (`native/waveform-napi` -> `waveform-core.win32-x64-msvc.node`, unpacked cleanly outside `app.asar`), paired with a typed `PlatformBridge` renderer boundary (`src/platform/`), lossless `.woff2` `SF Pro Display` fonts, and tracked baselines ([ROADMAP.md](ROADMAP.md) · [docs/PERF_BASELINE.md](docs/PERF_BASELINE.md)):

- **SQLite AutoEQ Engine (`native/waveform-core/src/autoeq.rs`, `rusqlite` bundled)**: Indexes all 17,703 rows (8,850 parametric `PaP\x01` profiles) into a normalized accent/punctuation-stripped 36-bit bitmask + trigram index for sub-millisecond fuzzy search (`sony whch-720n` → `Sony WH-CH720N`) and Boundary-07 parametric filter decoding.
- **Multi-Core Parallel Media Scanner (`native/waveform-core/src/scanner.rs`, `lofty` + `rayon` + `walkdir` + `sha2`)**: Scans local folders incrementally against cached `(path, mtimeMs, size)` diffs across all CPU cores, extracts tags, synced/unsynced lyrics (`USLT`/`SYLT`/`©lyr`/`LYRICS`), and writes content-addressed deduplicated cover art into `userData/artwork-cache/`.
- **Real-Time DSP, FFT & Native ONNX ML Engine (`native/waveform-core/src/dsp.rs`, `onnx_engine.rs`, `realfft` + `ort`)**: Powers live RBJ/SVF 10-band EQ curves, 32-band spectra, and background-thread ONNX / STFT inference (`beat_this_final0_q8.onnx` & `vocals_umxhq_int8.onnx`) for neural PCM beat/downbeat detection, vocal stem separation, chorus hook detection, vocal-silence gap detection, and cross-correlation Auto-Lyric Sync.

---

## Features

### Dual-Deck Audio Engine, Karaoke & Neural ML Intelligence (`src/audio/`, `src/services/MlAudioService.ts`)
- **Phase-Coherent Live Karaoke (`Mic2` Control)**: 3-band Mid/Side matrix (`Side + <180Hz + >5.5kHz` preserving >90% instrumental stereo energy while removing center vocals) paired with `KaraokeProcessor` and background Open-Unmix neural vocal stem separation (`0%–100%` Vocal Level slider + Isolate Vocals mode).
- **Neural Beat-Locked Auto-Mix & Queue Integration**: `TransitionProcessor.findBestDownbeatTransitionWindow` aligns Auto-Mix transitions onto outgoing/incoming neural downbeats while avoiding vocal clashes, driven live by dual-deck 18s preloading, Queue sidecar **Auto-Mix** pill + `Mixing into ...` indicator, and Settings **Auto-Mix Style / Overlap** controls.
- **Auto-Sync Lyrics & Synced-First Multi-Provider Waterfall**: Strict synced-first lookup across Embedded tags -> LRCLIB exact/ranked search -> NetEase Cloud Music -> Kugou -> InnerTube before plain text fallback; automatically runs neural Auto-Sync on synced tracks (`±15s` with reset badge), and gracefully shows Classic full-contrast `Plain Lyrics · Unsynced` view without fake timestamps on unsynced tracks.
- **CORS-Resilient Dual-Deck Playback (`AudioEngine.ts`)**: Dual deck architecture (`deckA` / `deckB`) with constant-power crossfading, `waveform-local://` HTTP Range (`206 Partial Content`) local streaming, and automatic lazy unbound `<audio>` direct fallback if an external media CDN fails CORS or `MediaElementAudioSourceNode` routing.
- **10-Band Equalizer & Interactive AutoEQ Graph (`DspChain.ts`, `AutoEqLoader.ts`, `InteractiveEqGraph.tsx`)**: Live Web Audio `BiquadFilterNode` chain paired with the native Rust SQLite AutoEQ database (`src/assets/data/auto_eq.db`), spatial stereo width processing, ReplayGain normalization, and a lookahead peak limiter.
- **68-Bar Waveform & Live PCM Visualizer (`WaveformExtractor.ts`, `LiveVisualizer.ts`, `WaveformCanvasSeekbar.tsx`)**: Hardware-accelerated High-DPI canvas seekbar with optimistic seek latching.

### LyricVisualizer Subsystem (`src/lyricVisualizer/`, `electron/lyricVisualizerPlatform.ts`)
- **Windows CI & Lyrics Sync Hardening (`v1.3.9`)**: Permanently fixes Windows release packaging with bundled 7-Zip resolution, reproducible Cargo/native-core checks, validated release assets, and idempotent GitHub publishing. Adds four-state Discord Rich Presence and a BitChord-inspired lyrics sync overhaul, building on v1.3.8 release hardening.
- **2.5D Navigation Map Overhaul, Audio-Muxed Exports & Live Party Sync (`v1.3.8`)**: Restored glowing Apple Maps blue/cyan route ribbons across `Cityscape`, `Highway`, and `Countryside` with wider `68m` lookahead turn sync, suspension-isolated grounded sedan wheels + soft additive headlight pool, pulled-back `16:9`/`9:16` framing so route shields never clip, terrain-seated countryside cottages/trees/fences, dense slate-indigo cityscape blocks/streetlamps/sidewalks, and non-collapsing Turn-by-Turn HUD cards & 3-column telemetry pills. Pairs with audio-muxed `.mp4`/`.webm` visualizer clip export (`Include Audio` toggle with silent fallback), Global LRC Timestamp Nudger & scrollable interactive Tap Sync with Undo, automatic Per-Device AutoEQ switching on output changes, and collaborative Listen Together queue voting + floating visualizer emoji reactions (`🔥`, `❤️`, `✨`, `🎶`, `🚀`).
- **Visual Craft, Theme Polish & Portrait Framing (`v1.3.6`)**: Animated `~1.1s` `Auto` biome/time-of-day transitions in `2.5D Navigation Map`, dynamic song/lyric/BPM overhead highway gantries, unified turn-guidance sync across HUD lane arrows/blinkers/splines, z-fighting-free route ribbons with upgraded `Countryside` meadows & `Cityscape` window-lit setbacks, full-bleed `9:16` portrait clip exports (`cover` default + `contain` opt-in), balanced `Vaporwave` Starfield Ship 3D with non-overlapping dark-pill word typography and compact `9:16` weave, `Solari Split-Flap` whole-word wrapping & bezel padding, `Studio DAW` consistent `LEAD VOX` routing with `#0B0F17` active-clip ink & animated instrumental lanes, and `iOS Messages` tapback clearance with `<= 4.5°` entry tilt. Exports 15s (`16:9` / `9:16` / `1:1`) clips with synced audio via `MediaRecorder`, imports/exports JSON style presets, and renders semantic `wordIconDictionary` icons & micro-animations across every theme.
- **Flagship iOS Native Design (`IosTextingMotion`)**: Four flagship modes — `Messages` (with Kinetic Pop-up Mode & Zoom), `Liquid Glass`, `Group Chat` (colorful avatar PFPs + active luminescence), and Three.js `2.5D Navigation Map` (`Cityscape` / `Highway` / `Countryside`) with CarPlay turn-by-turn lane guidance & telemetry pills.
- **Starfield Ship 3D (`Vaporwave`, `Deep Space`, `Nebula Run`, `Retro Wireframe`), Solari Split-Flap & Studio DAW**: Reworked 3D starfighter with Outrun sun/grid horizon, same-altitude word spawns, multi-piece asteroid shattering revealing hidden lyrics, and Arcane neon scribble overlays, alongside OKLCH album-art-matched `Solari Split-Flap` and `Studio DAW Timeline`.
- **Multi-Surface Windows Guards**: Embeds in `NowPlayingScreen` (with unified **Studio Tools** popover & decluttered context menu), multi-monitor click-through Desktop Overlays (`#/overlay`), and Fullscreen Ambient Mode (`#/ambient`) with `KeepAwake`, fullscreen game suppression, and lock-screen `0%` GPU suspend. See [DECISIONS.md](DECISIONS.md).

### Power Tools, Offline Pinning & Practice Suite (`v1.3.2`)
- **Native Last.fm & ListenBrainz Scrobbling (`electron/scrobbler.ts`)**: Signed MD5 Last.fm (`track.updateNowPlaying` / `track.scrobble`) and ListenBrainz token validation + submission at `50%` or `240s` played, backed by a persistent `scrobble-queue.json` offline retry queue.
- **Drag-and-Drop Custom `.lrc` / `.txt` & LRC Editor (`electron/customLyricsStore.ts`, `LrcEditorModal.tsx`)**: Drop `.lrc`/`.txt` files directly onto Now Playing, edit raw `.lrc` lines, tap-to-sync timestamps live, and persist per-track timing offsets (`-500ms/+500ms`, `-100ms/+100ms`).
- **Customizable Global Hotkeys (`electron/globalHotkeys.ts`)**: System-wide customizable keybindings for Play/Pause, Next/Previous, Karaoke, Cycle Visualizer Theme, Jump Back 5s, and Fullscreen Ambient with conflict detection and Reset Defaults.
- **Offline Pinning & LRU Disk Cache (`electron/offlineCache.ts`)**: Pin tracks, albums, or playlists for instant zero-network `waveform-local://` playback under a configurable `1–50 GB` LRU cache (`5 GB` default) that never evicts pinned tracks.
- **Bar-Snapped A–B Loop & Pitch-Preserving Practice Speed (`src/utils/practiceLoop.ts`)**: Snap `4 / 8 / 16` bar loops directly to persistent `beat_this` downbeats with glowing draggable `A`/`B` brackets on the 68-bar waveform seekbar and `0.5x–1.5x` pitch-preserved speed in sync with lyrics & visualizers.

### Zero-API-Key URL Import, Smart Radio Queue & Permanent Replay
- **Spotify & Apple Music URL Playlist Importer (`electron/playlistImporter.ts`, `ImportPlaylistModal.tsx`)**: Paste any public Spotify or Apple Music playlist URL to preview metadata and concurrently match tracks into permanent local WaveForm playlists with zero API keys.
- **Genre-Matched Up Next Radio & Interactive Queue (`queueStore.ts`, `RightSidecar.tsx`)**: Playing from Search starts that single track paired with YouTube Music Up Next Radio (`RDAMVM<videoId>`), filters out podcasts/episodes/`>15 min` shows/title-spam covers, isolates `USER_QUEUE` vs `AUTOPLAY`, and adds drag-and-drop reordering, move up/down, hover remove (`×`), `Start Song Radio`, `Shuffle Up Next`, and `Save as Playlist`.
- **Permanent 2026 Replay Disk History (`electron/replayStore.ts`, `StorageService.ts`)**: Continuous 1-second playback accumulation flushed atomically to `userData/replay-history.json` (`.bak` recovery + automatic `localStorage` migration) so real listening minutes persist permanently across updates.
- **YouTube SABR & Account Connections (`youtubeSabrStream.ts`, `accountAuth.ts`)**: Server-driven ABR (`SabrStream`) with `SAPISIDHASH` auth isolation, progressive HTTP `206` streaming, `yt-dlp` fallback, Spotify Playlists shelf, Discord Rich Presence (`discordRpc.ts`), and Party LAN/WebRTC sync (`PartySyncClient.ts`).
- **Liquid Glass Desktop UX (`src/ui/`)**: Unified top-left sidebar search (`Ctrl+K`), collapsible icon rail (`64px`), dynamic album-cover OKLCH accent extraction, tray minimize/close controls, and `2026 Replay`.

---

## Project Architecture

```text
waveform-desktop/
├── build/                      # App icons (icon.ico, icon.png), NSIS installer.nsh & diff-sync.ps1
├── DECISIONS.md                # LyricVisualizer Electron-native & Windows architecture decisions
├── electron/
│   ├── main.ts                 # Electron main process, protocol handlers, window & tray, IPC
│   ├── preload.cts             # Context-isolated electronAPI bridge
│   ├── nativeCore.ts           # Rust napi-rs addon loader with graceful pure-JS fallback
│   ├── appUpdater.ts           # Cold-boot update checker, manifest delta planner, SHA-256 verifier & PS applier
│   ├── autoEqDb.ts             # Native/JS AutoEQ SQLite search & PaP parametric decoder
│   ├── localMetadata.ts        # Native/JS parallel folder scanner, artwork cache & tag extractor
│   ├── youtubeSabrStream.ts    # SABR streaming client, visitorData cache, progressive HTTP 206 server
│   ├── lyricVisualizerPlatform.ts # Multi-monitor overlays, Ambient window, game guard, cache store
│   ├── discordRpc.ts           # Rich Presence IPC client with backoff & LRU art cache
│   ├── accountAuth.ts          # YouTube Music SAPISIDHASH & Spotify playlist API helpers
│   └── appIcon.ts              # Cross-platform BrowserWindow & tray icon resolution
├── native/
│   └── waveform-core/          # Rust napi-rs crate (autoeq, scanner, dsp, onnx_engine)
├── scripts/
│   ├── dev.mjs                 # Vite + Electron development launcher
│   ├── start.mjs               # Production launcher
│   ├── after-pack-manifest.mjs # Deterministic SHA-256 install-manifest.tsv & AppPatch zip generator
│   ├── generate-checksums.mjs  # Release SHA256SUMS.txt, latest.yml & Scoop sync
│   └── capture-readme-screenshots.mjs # Automated Electron showcase capture harness
├── src/
│   ├── audio/                  # Dual-deck AudioEngine, DSP chain, AutoEQ, visualizer & FFT/RMS metrics
│   ├── lyricVisualizer/        # Core sync/OKLCH/pipeline, 14 WebGL2/Canvas2D styles, bridge & UIs
│   ├── models/                 # Normalized Song, Playlist, Navigation, Settings models
│   ├── services/               # InnerTube, StreamResolver, LyricsService, PartySyncClient, Spotify
│   ├── state/                  # Zustand stores (player, queue, library, lyrics, nav, settings, updater)
│   └── ui/                     # Liquid Glass layout, common modals (UpdatePromptModal), views & player
└── tests/                      # 4-tier E2E runner, acceptance suite & targeted unit tests
```

---

## Getting Started

### Prerequisites
- **Node.js 20+** (tested on Node v25.6.1 / Windows x64)
- **Rust stable toolchain (`x86_64-pc-windows-msvc`)** + MSVC Build Tools (optional for JS-fallback dev; required for `build:rust` & `dist:win`)

### Install & Run in Development

```bash
npm install
npm run build:rust
npm run dev
```

### Production Build & Windows Packaging

```bash
npm run build
npm start

# Build Windows x64 NSIS Setup & Portable installers + SHA256SUMS.txt
npm run dist:win
```

### Verification & Tests

```bash
# Rust native core unit tests (AutoEQ, parallel scanner, DSP/FFT, ONNX)
npm run test:rust

# TypeScript checks (renderer, Electron main, preload)
npm run typecheck

# 4-tier test suite (311 tests)
npm test

# Targeted unit tests (Rust core, updater, visualizers, audio, metadata, SABR, RPC, installer)
node --test tests/unit/*.test.mjs
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `Ctrl+K` / `Ctrl+F` | Focus top-left search input (expands sidebar if collapsed) |
| `ArrowLeft` / `ArrowRight` | Seek `-5s` / `+5s` (`Shift` for `-15s` / `+15s`) |
| `J` | Seek `-5s` |
| `ArrowUp` / `ArrowDown` | Volume `+5%` / `-5%` |
| `M` | Toggle Mute |
| `L` | Toggle Lyrics Sidecar |
| `Q` | Toggle Up Next Queue Sidecar |
| `F` | Toggle Now Playing view |
| `Esc` | Exit fullscreen / close active overlay, modal, or sidecar |
