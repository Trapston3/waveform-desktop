# WaveForm Desktop v1.4.0-beta.1 — Performance & Bundle Baseline

Generated: 2026-12-01T16:33:25.404Z (win32 x64, Node v25.6.1)

## 1. Bundle, Font & Release Artifact Sizes

| Artifact | Size | Notes |
| :--- | ---: | :--- |
| `src/assets/fonts/sf_pro_display_*.woff2` (5 weights) | 5.71 MB | Down from 10.95 MB OTF (**-5.24 MB / -47.8%**) |
| `src/assets/fonts/` (all bundled fonts) | 5.83 MB | Full Latin + accented + symbol glyph sets preserved |
| `dist/` | 46.94 MB | Vite production web bundle |
| `dist/assets/` | 46.94 MB | JS, CSS, and WOFF2/TTF font assets |
| `dist-electron/` | 0.47 MB | Compiled main & preload scripts |
| `native/waveform-core/waveform-core.win32-x64-msvc.node` | 10.73 MB | Built from `waveform-napi` cdylib wrapping pure `waveform-core` |
| `release/WaveForm-AppPatch-1.4.0-beta.1.zip` | 29.39 MB | vs v1.3.4 (28.61 MB): **-N/A (--2.7%)** |
| `release/WaveForm-Setup-1.4.0-beta.1.exe` | 127.27 MB | NSIS differential installer |
| `release/WaveForm-Portable-1.4.0-beta.1.exe` | 116.62 MB | Standalone portable x64 build |
| `release/win-unpacked/` | 378.65 MB | Unpacked desktop runtime footprint |

## 2. Electron Runtime Footprint (Isolated Cold Boot)

| Metric | Measured Value | Notes |
| :--- | ---: | :--- |
| Executable | `release/win-unpacked/WaveForm.exe` | Spawned with clean temporary `--user-data-dir` and terminated |
| Cold Boot Process Tree Init | 3061 ms | Time until multi-process tree active (8 processes) |
| Idle Working Set (RAM) | 782.61 MB | Summed across Electron process tree (820,629,504 bytes) |
| Idle Private Bytes | 560.70 MB | Summed commit charge across tree (587,935,744 bytes) |

## 3. Native Rust `waveform-core` Microbenchmarks (Release Build)

| Operation | Timing / Throughput | Details |
| :--- | ---: | :--- |
| `autoeqInit` | 50.12 ms | Cold SQLite load + trigram index (17,703 rows, 8,850 parametric) |
| `autoeqSearch("sony whch-720n")` | 1.468 ms | 100-iter avg (7 ranked matches) |
| `autoeqFindProfile("7Hz Salnotes Zero")` | 0.258 ms | 100-iter avg including `PaP\x01` decode |
| `computeBiquadMagnitudeDb` | 0.0451 ms | 1,000-iter avg (5 biquad bands x 128 log freqs) |
| `analyzeAudioFrame` | 0.2415 ms | 500-iter avg (2048-sample FFT @ 48 kHz + BPM tracker) |

