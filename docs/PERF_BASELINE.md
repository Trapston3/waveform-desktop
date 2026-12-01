# WaveForm Desktop v1.4.0-beta.2 — Performance & Bundle Baseline

Generated: 2026-12-01T20:46:47.203Z (win32 x64, Node v25.6.1)

## 1. Bundle, Font & Release Artifact Sizes

| Artifact | Size | Notes |
| :--- | ---: | :--- |
| `src/assets/fonts/sf_pro_display_*.woff2` (5 weights) | 5.71 MB | Down from 10.95 MB OTF (**-5.24 MB / -47.8%**) |
| `src/assets/fonts/` (all bundled fonts) | 5.83 MB | Full Latin + accented + symbol glyph sets preserved |
| `dist/` | 47.00 MB | Vite production web bundle |
| `dist/assets/` | 47.00 MB | JS, CSS, and WOFF2/TTF font assets |
| `dist-electron/` | 0.48 MB | Compiled main & preload scripts |
| `native/waveform-core/waveform-core.win32-x64-msvc.node` | 10.80 MB | Built from `waveform-napi` cdylib wrapping pure `waveform-core` |
| `release/WaveForm-AppPatch-1.4.0-beta.2.zip` | 29.44 MB | vs v1.3.4 (28.61 MB): **-N/A (--2.9%)** |
| `release/WaveForm-Setup-1.4.0-beta.2.exe` | 127.30 MB | NSIS differential installer |
| `release/WaveForm-Portable-1.4.0-beta.2.exe` | 116.64 MB | Standalone portable x64 build |
| `release/win-unpacked/` | 378.79 MB | Unpacked desktop runtime footprint |

## 2. Electron Runtime Footprint (Isolated Cold Boot)

| Metric | Measured Value | Notes |
| :--- | ---: | :--- |
| Executable | `release/win-unpacked/WaveForm.exe` | Spawned with clean temporary `--user-data-dir` and terminated |
| Cold Boot Process Tree Init | 2966 ms | Time until multi-process tree active (8 processes) |
| Idle Working Set (RAM) | 769.51 MB | Summed across Electron process tree (806,887,424 bytes) |
| Idle Private Bytes | 567.41 MB | Summed commit charge across tree (594,976,768 bytes) |

## 3. Native Rust `waveform-core` Microbenchmarks (Release Build)

| Operation | Timing / Throughput | Details |
| :--- | ---: | :--- |
| `autoeqInit` | 46.56 ms | Cold SQLite load + trigram index (17,703 rows, 8,850 parametric) |
| `autoeqSearch("sony whch-720n")` | 1.220 ms | 100-iter avg (7 ranked matches) |
| `autoeqFindProfile("7Hz Salnotes Zero")` | 0.221 ms | 100-iter avg including `PaP\x01` decode |
| `computeBiquadMagnitudeDb` | 0.0413 ms | 1,000-iter avg (5 biquad bands x 128 log freqs) |
| `analyzeAudioFrame` | 0.2239 ms | 500-iter avg (2048-sample FFT @ 48 kHz + BPM tracker) |

