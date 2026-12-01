import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

export interface NativeAutoEqFilter {
  type: 'PEAKING' | 'LOW_SHELF' | 'HIGH_SHELF' | 'LOW_PASS' | 'HIGH_PASS' | 'BAND_PASS';
  freq: number;
  q: number;
  gainDb: number;
}

export interface NativeAutoEqStatus {
  ready: boolean;
  count: number;
  totalRows: number;
  parametricRows: number;
  totalCount: number;
  parametricCount: number;
  dbPath: string | null;
  loadTimeMs: number;
  error: string | null;
}

export interface NativeAutoEqSearchResult {
  id: number;
  name: string;
  meta: string;
  parametric: boolean;
  rig: string;
}

export interface NativeAutoEqProfile {
  id: string;
  dbId: number;
  name: string;
  source: string;
  meta: string;
  parametric: boolean;
  preampGainDb: number;
  filters: NativeAutoEqFilter[];
}

export interface NativeCachedTrackInput {
  localFilePath: string;
  mtimeMs: number;
  size: number;
}

export interface NativeIncrementalScanResult {
  folders: string[];
  tracks: any[];
  unchangedPaths: string[];
  added: number;
  updated: number;
  removed: number;
}

export interface NativeBpmState {
  rollingEnergy: number;
  rollingFlux: number;
  lastOnsetMs: number;
  clockMs: number;
  beatStrength: number;
  estimatedBpm: number;
  intervalsMs: number[];
}

export interface NativeAudioFrameAnalysis {
  spectrum32: number[];
  magnitudes: number[];
  rms: number;
  bass: number;
  mid: number;
  treble: number;
  spectralFlux: number;
  isBeat: boolean;
  beatStrength: number;
  estimatedBpm: number;
  bpmState: NativeBpmState;
}

export interface NativeOnnxStatus {
  ortLoaded: boolean;
  ortDylibPath: string | null;
  beatModelLoaded: boolean;
  beatModelPath: string | null;
  beatModelValid: boolean;
  beatModelBytes: number;
  vocalsModelLoaded: boolean;
  vocalsModelPath: string | null;
  vocalsModelValid: boolean;
  vocalsModelBytes: number;
  error: string | null;
}

export interface NativeBeatInferenceResult {
  usedOnnx: boolean;
  beatProbabilities: number[];
  downbeatProbabilities: number[];
  beatTimesSec: number[];
  downbeatTimesSec: number[];
  estimatedBpm: number;
  error: string | null;
}

export interface NativeVocalsMaskResult {
  usedOnnx: boolean;
  targetMagnitude: number[];
  channels: number;
  freqBins: number;
  timeFrames: number;
  error: string | null;
}

export interface NativeTimeRange {
  startSec: number;
  endSec: number;
}

export interface NativeTrackBeatAnalysisResult {
  usedOnnx: boolean;
  bpm: number;
  beats: number[];
  downbeats: number[];
  chorusStartSec: number;
  vocalSilenceRanges: NativeTimeRange[];
  vocalEnvelope: number[];
  envelopeFps: number;
  durationSec: number;
  error: string | null;
}

export interface NativeVocalSeparationResult {
  usedOnnx: boolean;
  vocalsLeft: Float32Array;
  vocalsRight: Float32Array;
  sampleRate: number;
  error: string | null;
}

export interface NativeLyricAutoSyncResult {
  offsetMs: number;
  confidence: number;
}

export interface NativeAutomixTelemetry {
  state: 'idle' | 'arming' | 'lapping';
  active: boolean;
  crossfading: boolean;
  outgoingTrackId: string | null;
  incomingTrackId: string | null;
  outgoingTitle: string | null;
  incomingTitle: string | null;
  progress: number;
  outgoingRms: number;
  incomingRms: number;
  mode: 'auto' | 'loop_mix' | 'bass_swap' | 'equal_power';
  bpmCurrent: number;
  bpmTarget: number;
  beatPhase: number;
  vocalClashAvoided: boolean;
}

export interface NativeSabrTelemetry {
  videoId: string;
  client: string;
  formatItag: number;
  mimeType: string;
  bitrate: number;
  bytesDownloaded: number;
  contentLength: number | null;
  streamDurationMs: number;
  rebufferCount: number;
  recoveryCount: number;
  seekCount: number;
  usingSabrFallback: boolean;
  lastError: string | null;
}

export interface NativeEngineSnapshot {
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  trackId: string | null;
  title: string | null;
  codec: string | null;
  positionMs: number;
  durationMs: number;
  bufferedMs: number;
  sampleRate: number;
  channels: number;
  exclusiveModeRequested: boolean;
  exclusiveActive: boolean;
  activeOutputDevice: string | null;
  fallbackReason: string | null;
  underrunCount: number;
  volume: number;
  vocalLevel: number;
  acapellaSolo: boolean;
  lufsEnabled: boolean;
  targetLufs: number;
  measuredLufs: number | null;
  truePeakLimiter: boolean;
  automix: NativeAutomixTelemetry;
  sabr: NativeSabrTelemetry | null;
  lastError: string | null;
}

export interface NativeOutputDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
  maxSampleRate: number;
  minSampleRate: number;
  channels: number;
}

export interface NativeProbedTrackMetadata {
  title: string | null;
  artist: string | null;
  album: string | null;
  albumArtist: string | null;
  trackNumber: number | null;
  year: number | null;
  genre: string | null;
  durationMs: number;
  sampleRate: number;
  bitDepth: number | null;
  channels: number;
  codec: string;
  container: string;
  bitrateKbps: number | null;
  lossless: boolean;
  artworkMime: string | null;
  artworkBase64?: string | null;
}

export interface NativeCoreBindings {
  nativeCoreVersion(): string;
  autoeqInit(candidatePaths?: string[]): NativeAutoEqStatus;
  autoeqStatus(): NativeAutoEqStatus;
  autoeqSearch(query: string, limit?: number): NativeAutoEqSearchResult[];
  autoeqFindProfile(nameOrId: string | number): NativeAutoEqProfile | null;
  scanFolderMetadata(folderPath: string, userDataPath: string): Promise<any[]>;
  scanLocalFoldersIncremental(
    folders: string[],
    userDataPath: string,
    cachedEntries?: NativeCachedTrackInput[]
  ): Promise<NativeIncrementalScanResult>;
  computeBiquadMagnitudeDb(
    filters: NativeAutoEqFilter[],
    freqs: number[],
    sampleRate?: number,
    preampDb?: number
  ): number[];
  computeSvfEqMagnitudeDb(
    bands10: number[],
    freqs: number[],
    sampleRate?: number,
    toneBassDb?: number,
    toneTrebleDb?: number
  ): number[];
  analyzeAudioFrame(
    pcmSamples: Float32Array,
    sampleRate?: number,
    prevMagnitudes?: Float32Array,
    bpmState?: NativeBpmState
  ): NativeAudioFrameAnalysis;
  onnxInitModels(modelsDir?: string, ortDylibPath?: string): Promise<NativeOnnxStatus>;
  onnxStatus(): NativeOnnxStatus;
  onnxInferBeats(
    spectrogram: Float32Array,
    timeFrames: number,
    sampleRate?: number
  ): NativeBeatInferenceResult;
  onnxInferVocalsMask(
    mixMagnitude: Float32Array,
    frames?: number
  ): NativeVocalsMaskResult;
  onnxAnalyzeTrackBeatsPcm(
    leftPcm: Float32Array,
    rightPcm: Float32Array | null | undefined,
    sampleRate: number
  ): Promise<NativeTrackBeatAnalysisResult>;
  onnxSeparateVocalsPcm(
    leftPcm: Float32Array,
    rightPcm: Float32Array,
    sampleRate: number
  ): Promise<NativeVocalSeparationResult>;
  estimateLyricOffsetMs(
    vocalEnvelope: Float32Array,
    envelopeFps: number,
    lineStartTimesSec: number[]
  ): NativeLyricAutoSyncResult;
  nativeAudioLoadLocal?: (
    trackId: string,
    filePath: string,
    title?: string | null,
    autoplay?: boolean
  ) => Promise<string>;
  nativeAudioLoadHttp?: (
    trackId: string,
    url: string,
    headersJson?: string | null,
    mimeHint?: string | null,
    durationMs?: number | null,
    title?: string | null,
    autoplay?: boolean
  ) => Promise<string>;
  nativeAudioLoadYoutube?: (
    trackId: string,
    videoId: string,
    cookie?: string | null,
    poToken?: string | null,
    visitorData?: string | null,
    title?: string | null,
    autoplay?: boolean
  ) => Promise<string>;
  nativeAudioPreloadNextLocal?: (
    trackId: string,
    filePath: string,
    title?: string | null
  ) => Promise<string>;
  nativeAudioPreloadNextHttp?: (
    trackId: string,
    url: string,
    headersJson?: string | null,
    mimeHint?: string | null,
    durationMs?: number | null,
    title?: string | null
  ) => Promise<string>;
  probeTrackMetadataJson?: (filePath: string) => Promise<string>;
  nativeAudioPlay?: () => boolean;
  nativeAudioPause?: () => boolean;
  nativeAudioStop?: () => boolean;
  nativeAudioSeekMs?: (positionMs: number) => number;
  nativeAudioSetVolume?: (volume: number) => boolean;
  nativeAudioSetEq?: (enabled: boolean, preampDb: number, gainsDb: number[]) => boolean;
  nativeAudioSetAutoeq?: (filters: NativeAutoEqFilter[]) => boolean;
  nativeAudioSetVocalLevel?: (level: number) => boolean;
  nativeAudioSetAcapellaSolo?: (solo: boolean) => boolean;
  nativeAudioSetLoudness?: (enabled: boolean, targetLufs: number, truePeakLimiter: boolean) => boolean;
  nativeAudioSetExclusiveMode?: (enabled: boolean) => boolean;
  nativeAudioSetOutputDevice?: (deviceName?: string | null) => boolean;
  nativeAudioSetAutomixConfig?: (
    enabled: boolean,
    style: string,
    preferredBars: number,
    maxRampBpmPerBar: number
  ) => boolean;
  nativeAudioAbortAutomix?: () => boolean;
  nativeAudioGetStateJson?: () => string;
  nativeAudioGetSpectrum?: () => Float32Array;
  nativeAudioGetWaveform?: () => Float32Array;
  nativeAudioListDevicesJson?: () => string;
}

export interface NativeCoreInfo {
  loaded: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

const NODE_BINARY_NAME = 'waveform-core.win32-x64-msvc.node';

let cachedCore: NativeCoreBindings | null = null;
let hasAttemptedLoad = false;
let loadedPath: string | null = null;
let loadError: string | null = null;

function resolveCandidatePaths(): string[] {
  const override = process.env.WAVEFORM_NATIVE_CORE_PATH;
  if (override && override.trim().toLowerCase() === 'disabled') {
    return [];
  }

  const candidates: string[] = [];
  if (override && override.trim().length > 0) {
    candidates.push(path.resolve(override.trim()));
  }

  const resourcesPath = (process as any).resourcesPath as string | undefined;
  if (resourcesPath) {
    candidates.push(
      path.resolve(
        resourcesPath,
        'app.asar.unpacked',
        'native',
        'waveform-core',
        NODE_BINARY_NAME
      )
    );
  }

  candidates.push(
    path.resolve(__dirname, '../native/waveform-core', NODE_BINARY_NAME),
    path.resolve(process.cwd(), 'native/waveform-core', NODE_BINARY_NAME)
  );

  return Array.from(new Set(candidates));
}

export function getNativeCore(): NativeCoreBindings | null {
  const override = process.env.WAVEFORM_NATIVE_CORE_PATH;
  if (override && override.trim().toLowerCase() === 'disabled') {
    cachedCore = null;
    loadedPath = null;
    loadError = 'disabled via WAVEFORM_NATIVE_CORE_PATH';
    hasAttemptedLoad = true;
    return null;
  }

  if (hasAttemptedLoad) {
    return cachedCore;
  }
  hasAttemptedLoad = true;

  const candidates = resolveCandidatePaths();
  let lastErr: string | null = null;

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) {
        continue;
      }
      const mod = require(candidate) as NativeCoreBindings;
      if (mod && typeof mod.nativeCoreVersion === 'function') {
        cachedCore = mod;
        loadedPath = candidate;
        loadError = null;
        return cachedCore;
      }
    } catch (err: any) {
      lastErr = err?.message || String(err);
    }
  }

  cachedCore = null;
  loadedPath = null;
  loadError = lastErr || `Native core binary (${NODE_BINARY_NAME}) not found`;
  return null;
}

export function isNativeCoreLoaded(): boolean {
  return getNativeCore() !== null;
}

export function getNativeCoreInfo(): NativeCoreInfo {
  const core = getNativeCore();
  let version: string | null = null;
  if (core) {
    try {
      version = core.nativeCoreVersion();
    } catch {
      version = null;
    }
  }
  return {
    loaded: core !== null,
    path: loadedPath,
    version,
    error: loadError,
  };
}

export function resetNativeCoreForTests(): void {
  cachedCore = null;
  hasAttemptedLoad = false;
  loadedPath = null;
  loadError = null;
}

export function isNativeAudioAvailable(): boolean {
  const core = getNativeCore();
  return Boolean(core && typeof core.nativeAudioGetStateJson === 'function');
}

export async function nativeAudioLoadLocal(
  trackId: string,
  filePath: string,
  title?: string | null,
  autoplay = true
): Promise<NativeEngineSnapshot | null> {
  const core = getNativeCore();
  if (!core?.nativeAudioLoadLocal) return null;
  const json = await core.nativeAudioLoadLocal(trackId, filePath, title ?? null, autoplay);
  return JSON.parse(json) as NativeEngineSnapshot;
}

export async function nativeAudioLoadHttp(
  trackId: string,
  url: string,
  opts?: {
    headers?: Record<string, string> | null;
    mimeHint?: string | null;
    durationMs?: number | null;
    title?: string | null;
    autoplay?: boolean;
  }
): Promise<NativeEngineSnapshot | null> {
  const core = getNativeCore();
  if (!core?.nativeAudioLoadHttp) return null;
  const headersJson = opts?.headers ? JSON.stringify(opts.headers) : null;
  const json = await core.nativeAudioLoadHttp(
    trackId,
    url,
    headersJson,
    opts?.mimeHint ?? null,
    opts?.durationMs ?? null,
    opts?.title ?? null,
    opts?.autoplay ?? true
  );
  return JSON.parse(json) as NativeEngineSnapshot;
}

export async function nativeAudioLoadYoutube(
  trackId: string,
  videoId: string,
  opts?: {
    cookie?: string | null;
    poToken?: string | null;
    visitorData?: string | null;
    title?: string | null;
    autoplay?: boolean;
  }
): Promise<NativeEngineSnapshot | null> {
  const core = getNativeCore();
  if (!core?.nativeAudioLoadYoutube) return null;
  const json = await core.nativeAudioLoadYoutube(
    trackId,
    videoId,
    opts?.cookie ?? null,
    opts?.poToken ?? null,
    opts?.visitorData ?? null,
    opts?.title ?? null,
    opts?.autoplay ?? true
  );
  return JSON.parse(json) as NativeEngineSnapshot;
}

export async function nativeAudioPreloadNextLocal(
  trackId: string,
  filePath: string,
  title?: string | null
): Promise<Record<string, any> | null> {
  const core = getNativeCore();
  if (!core?.nativeAudioPreloadNextLocal) return null;
  const json = await core.nativeAudioPreloadNextLocal(trackId, filePath, title ?? null);
  return JSON.parse(json) as Record<string, any>;
}

export async function nativeAudioPreloadNextHttp(
  trackId: string,
  url: string,
  opts?: {
    headers?: Record<string, string> | null;
    mimeHint?: string | null;
    durationMs?: number | null;
    title?: string | null;
  }
): Promise<Record<string, any> | null> {
  const core = getNativeCore();
  if (!core?.nativeAudioPreloadNextHttp) return null;
  const headersJson = opts?.headers ? JSON.stringify(opts.headers) : null;
  const json = await core.nativeAudioPreloadNextHttp(
    trackId,
    url,
    headersJson,
    opts?.mimeHint ?? null,
    opts?.durationMs ?? null,
    opts?.title ?? null
  );
  return JSON.parse(json) as Record<string, any>;
}

export async function probeTrackMetadataNative(
  filePath: string
): Promise<NativeProbedTrackMetadata | null> {
  const core = getNativeCore();
  if (!core?.probeTrackMetadataJson) return null;
  const json = await core.probeTrackMetadataJson(filePath);
  return JSON.parse(json) as NativeProbedTrackMetadata;
}

export function nativeAudioPlay(): boolean {
  return Boolean(getNativeCore()?.nativeAudioPlay?.());
}

export function nativeAudioPause(): boolean {
  return Boolean(getNativeCore()?.nativeAudioPause?.());
}

export function nativeAudioStop(): boolean {
  return Boolean(getNativeCore()?.nativeAudioStop?.());
}

export function nativeAudioSeekMs(positionMs: number): number {
  const core = getNativeCore();
  if (!core?.nativeAudioSeekMs) return 0;
  return core.nativeAudioSeekMs(positionMs);
}

export function nativeAudioSetVolume(volume: number): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetVolume?.(volume));
}

export function nativeAudioSetEq(enabled: boolean, preampDb: number, gainsDb: number[]): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetEq?.(enabled, preampDb, gainsDb));
}

export function nativeAudioSetAutoeq(filters: NativeAutoEqFilter[]): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetAutoeq?.(filters));
}

export function nativeAudioSetVocalLevel(level: number): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetVocalLevel?.(level));
}

export function nativeAudioSetAcapellaSolo(solo: boolean): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetAcapellaSolo?.(solo));
}

export function nativeAudioSetLoudness(
  enabled: boolean,
  targetLufs: number,
  truePeakLimiter: boolean
): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetLoudness?.(enabled, targetLufs, truePeakLimiter));
}

export function nativeAudioSetExclusiveMode(enabled: boolean): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetExclusiveMode?.(enabled));
}

export function nativeAudioSetOutputDevice(deviceName?: string | null): boolean {
  return Boolean(getNativeCore()?.nativeAudioSetOutputDevice?.(deviceName ?? null));
}

export function nativeAudioSetAutomixConfig(
  enabled: boolean,
  style: string,
  preferredBars: number,
  maxRampBpmPerBar = 2.5
): boolean {
  return Boolean(
    getNativeCore()?.nativeAudioSetAutomixConfig?.(enabled, style, preferredBars, maxRampBpmPerBar)
  );
}

export function nativeAudioAbortAutomix(): boolean {
  return Boolean(getNativeCore()?.nativeAudioAbortAutomix?.());
}

export function nativeAudioGetState(): NativeEngineSnapshot | null {
  const core = getNativeCore();
  if (!core?.nativeAudioGetStateJson) return null;
  try {
    return JSON.parse(core.nativeAudioGetStateJson()) as NativeEngineSnapshot;
  } catch {
    return null;
  }
}

export function nativeAudioGetSpectrum(): number[] {
  const core = getNativeCore();
  if (!core?.nativeAudioGetSpectrum) return [];
  return Array.from(core.nativeAudioGetSpectrum());
}

export function nativeAudioGetWaveform(): number[] {
  const core = getNativeCore();
  if (!core?.nativeAudioGetWaveform) return [];
  return Array.from(core.nativeAudioGetWaveform());
}

export function nativeAudioListDevices(): NativeOutputDeviceInfo[] {
  const core = getNativeCore();
  if (!core?.nativeAudioListDevicesJson) return [];
  try {
    return JSON.parse(core.nativeAudioListDevicesJson()) as NativeOutputDeviceInfo[];
  } catch {
    return [];
  }
}
