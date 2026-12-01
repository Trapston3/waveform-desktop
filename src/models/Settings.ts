// src/models/Settings.ts
// Typed application settings across 7 subsystems conforming to mockSettings.mjs

import type { LyricsScriptMode, NowPlayingLayoutMode } from '../lyricVisualizer/core/models';
import { normalizeNowPlayingLayout } from '../lyricVisualizer/core/models';
import type { DiscordDisplayFormat } from '../services/DiscordRpcService';

export interface DeviceAutoEqProfileBinding {
  profileId: string;
  name: string;
  preampDb?: number;
}

export type AudioEngineBackend = 'native_rust' | 'web_audio';
export type SurfaceMode = 'glass' | 'analogue';
export type PalettePresetId =
  | 'default'
  | 'catppuccin'
  | 'nord'
  | 'gruvbox'
  | 'rose-pine'
  | 'tokyo-night'
  | 'dracula';
export type SeekbarStyleId =
  | 'classic_waveform'
  | 'halftone_spectrum_ticks'
  | 'benday_dot_matrix'
  | 'live_oscilloscope'
  | 'studio_vernier'
  | 'minimal_glass_pill';
export type SidebarMode = 'expanded' | 'collapsed' | 'hidden';
export type LyricsDisplayTier = 'none' | 'plain' | 'synced';

export const LYRICS_DISPLAY_TIERS = ['none', 'plain', 'synced'] as const;

export function cycleLyricsDisplayTier(current: LyricsDisplayTier): LyricsDisplayTier {
  if (current === 'none') return 'plain';
  if (current === 'plain') return 'synced';
  return 'none';
}

export interface AudioEngineSettings {
  backend: AudioEngineBackend;
  exclusiveMode: boolean;
  targetLufs: number;
  loudnessNormalization: boolean;
  truePeakLimiter: boolean;
}

export interface UpdatesSettings {
  includeBetaUpdates: boolean;
}

export type MlAutomixTransitionBars = 8 | 16;
export type MlAutomixStyle = 'auto' | 'loop_mix' | 'bass_swap' | 'equal_power';

export interface MlAudioSettings {
  vocalLevel: number;
  automixEnabled: boolean;
  automixTransitionBars: MlAutomixTransitionBars;
  automixStyle: MlAutomixStyle;
}

export const DEFAULT_AUDIO_ENGINE_SETTINGS: AudioEngineSettings = {
  backend: 'native_rust',
  exclusiveMode: false,
  targetLufs: -14,
  loudnessNormalization: true,
  truePeakLimiter: true,
};

export const DEFAULT_UPDATES_SETTINGS: UpdatesSettings = {
  includeBetaUpdates: false,
};

export const DEFAULT_ML_AUDIO_SETTINGS: MlAudioSettings = {
  vocalLevel: 1.0,
  automixEnabled: false,
  automixTransitionBars: 8,
  automixStyle: 'auto',
};

/**
 * Returns true if beta/pre-release updates should be included.
 * Automatically enabled whenever the running app version contains a SemVer pre-release tag ("-").
 */
export function isEffectiveBetaUpdatesEnabled(
  includeBetaUpdates: boolean,
  currentVersion?: string | null
): boolean {
  if (includeBetaUpdates) return true;
  const cleaned = String(currentVersion ?? '').trim().split('+')[0];
  const dashIdx = cleaned.indexOf('-');
  return dashIdx >= 0 && cleaned.slice(dashIdx + 1).trim().length > 0;
}

export interface AppSettings {
  // Appearance & Theme (11 items)
  'appearance.themeMode': 'dark' | 'light' | 'system';
  'appearance.accentColor': string;
  'appearance.accentColorMode': 'custom' | 'dynamic';
  'appearance.acrylicBlurEnabled': boolean;
  'appearance.acrylicBlurOpacity': number;
  'appearance.liquidGlassControls': boolean;
  'appearance.fontFamily': string;
  'appearance.dynamicArtworkColor': boolean;
  'appearance.waveformStyle': 'bars68' | 'thinSlider';
  'appearance.ambientBackdropGlow': boolean;
  'appearance.compactSidebar': boolean;
  'appearance.nowPlayingLayout': NowPlayingLayoutMode;
  'appearance.hideAlbumCover': boolean;
  'appearance.surfaceMode': SurfaceMode;
  'appearance.palettePreset': PalettePresetId;
  'appearance.ditherCoverArt': boolean;
  'appearance.seekbarStyle': SeekbarStyleId;
  'appearance.sidebarMode': SidebarMode;
  nowPlayingLayout: NowPlayingLayoutMode;
  hideAlbumCover: boolean;

  // Audio Engine & Playback (16 items)
  'playback.crossfadeDurationSec': number;
  'playback.crossfadeCurve': 'constant_power' | 'linear';
  'playback.gaplessEnabled': boolean;
  'playback.automixEnabled': boolean;
  'playback.automixMode': 'neural_beat' | 'smooth_crossfade' | 'gapless';
  'playback.automixOverlapSec': number;
  'playback.automixAvoidVocalOverlap': boolean;
  'playback.automixTransitionBars': number;
  'playback.signalsmithStretchEnabled': boolean;
  'playback.replayGainMode': 'off' | 'track' | 'album';
  'playback.replayGainPreampDb': number;
  'playback.peakLimiterEnabled': boolean;
  'playback.peakLimiterCeiling': number;
  'playback.preferredStreamingBitrate': 'auto' | 'standard' | 'high' | 'lossless';
  'playback.audioOutputDevice': string;
  'playback.bitPerfectExclusiveAAudio': boolean;
  'playback.volumeLevel': number;
  'playback.muted': boolean;
  'playback.stopPlaybackOnSleep': boolean;

  // Equalizer & DSP Calibration (12 items)
  'dsp.equalizerEnabled': boolean;
  'dsp.equalizerPreset': string;
  'dsp.equalizerBands': number[];
  'dsp.bassGainDb': number;
  'dsp.trebleGainDb': number;
  'dsp.autoEqEnabled': boolean;
  'dsp.autoEqSelectedProfile': string | null;
  'dsp.autoSwitchAutoEq': boolean;
  'dsp.deviceAutoEqProfiles': Record<string, DeviceAutoEqProfileBinding>;
  autoSwitchAutoEq: boolean;
  deviceAutoEqProfiles: Record<string, DeviceAutoEqProfileBinding>;
  'dsp.spatialAudioEnabled': boolean;
  'dsp.spatialWidthGain': number;
  'dsp.spatialCrossfeedDelayMs': number;

  // Lyrics Engine (9 items)
  'lyrics.enabled': boolean;
  'lyrics.displayTier': LyricsDisplayTier;
  'lyrics.syllableSyncGlow': boolean;
  'lyrics.romanizationEnabled': boolean;
  'lyrics.translationEnabled': boolean;
  'lyrics.scriptMode': LyricsScriptMode;
  'lyrics.fontSize': number;
  'lyrics.autoScrollSpeed': 'smooth' | 'instant';
  'lyrics.rtlSupport': boolean;
  'lyrics.providerPriority': string[];
  'lyrics.autoSyncOnStart': boolean;
  'lyrics.alignment': 'left' | 'center';
  lyricsAlignment: 'left' | 'center';

  // Local Music & Storage (8 items)
  'storage.localFolders': string[];
  'storage.watchLocalFolders': boolean;
  'storage.parseId3Tags': boolean;
  'storage.cacheSizeLimitMb': number;
  'storage.offlineDownloadsDirectory': string;
  'storage.autoClearOrphanedCache': boolean;
  'storage.syncLocalMetadata': boolean;
  'storage.embedArtworkInCache': boolean;

  // External Integrations & Scrobbling (15 items)
  'scrobble.lastFmEnabled': boolean;
  'scrobble.lastFmApiKey': string;
  'scrobble.lastFmApiSecret': string;
  'scrobble.lastFmSessionKey': string;
  'scrobble.lastFmUsername': string;
  'scrobble.listenBrainzEnabled': boolean;
  'scrobble.listenBrainzToken': string;
  'scrobble.discordRpcEnabled': boolean;
  'scrobble.discordClientId': string;
  'scrobble.discordDisplayFormat': DiscordDisplayFormat;
  'scrobble.discordShowTimeRemaining': boolean;
  'scrobble.discordShowAlbumArt': boolean;
  'scrobble.discordShowQualityAndButtons': boolean;
  'listenTogether.serverUrl': string;
  'listenTogether.nickname': string;

  // UI Navigation & Ergonomics (10 items)
  'ui.startInFullScreen': boolean;
  'ui.minimizeToTray': boolean;
  'ui.closeToTray': boolean;
  'ui.hardwareMediaKeys': boolean;
  'hotkeys.enabled': boolean;
  'hotkeys.bindings': Record<string, string>;
  'ui.mouseWheelVolumeStep': number;
  'ui.enable3dCoverFlow': boolean;
  'ui.enableCanvasVideo': boolean;
  'ui.defaultHomeTab': string;

  // Native Audio Engine (v1.4)
  audioEngine: AudioEngineSettings;
  'audioEngine.backend': AudioEngineBackend;
  'audioEngine.exclusiveMode': boolean;
  'audioEngine.targetLufs': number;
  'audioEngine.loudnessNormalization': boolean;
  'audioEngine.truePeakLimiter': boolean;

  // Updates (v1.4)
  updates: UpdatesSettings;
  'updates.includeBetaUpdates': boolean;

  // ML Audio & Automix (v1.4)
  mlAudio: MlAudioSettings;
  'mlAudio.vocalLevel': number;
  'mlAudio.automixEnabled': boolean;
  'mlAudio.automixTransitionBars': MlAutomixTransitionBars;
  'mlAudio.automixStyle': MlAutomixStyle;

  // Extensible for future addons
  [key: string]: unknown;
}

export const defaultAppSettings: AppSettings = {
  // Appearance & Theme (11 items)
  'appearance.themeMode': 'dark',
  'appearance.accentColor': '#FA2D48',
  'appearance.accentColorMode': 'custom',
  'appearance.acrylicBlurEnabled': true,
  'appearance.acrylicBlurOpacity': 0.75,
  'appearance.liquidGlassControls': true,
  'appearance.fontFamily': 'SF Pro Display',
  'appearance.dynamicArtworkColor': true,
  'appearance.waveformStyle': 'bars68',
  'appearance.ambientBackdropGlow': true,
  'appearance.compactSidebar': false,
  'appearance.nowPlayingLayout': 'split',
  'appearance.hideAlbumCover': false,
  'appearance.surfaceMode': 'glass',
  'appearance.palettePreset': 'default',
  'appearance.ditherCoverArt': false,
  'appearance.seekbarStyle': 'classic_waveform',
  'appearance.sidebarMode': 'expanded',
  nowPlayingLayout: 'split',
  hideAlbumCover: false,

  // Audio Engine & Playback (16 items)
  'playback.crossfadeDurationSec': 4.0,
  'playback.crossfadeCurve': 'constant_power',
  'playback.gaplessEnabled': true,
  'playback.automixEnabled': true,
  'playback.automixMode': 'neural_beat',
  'playback.automixOverlapSec': 6,
  'playback.automixAvoidVocalOverlap': true,
  'playback.automixTransitionBars': 4,
  'playback.signalsmithStretchEnabled': true,
  'playback.replayGainMode': 'track',
  'playback.replayGainPreampDb': 0.0,
  'playback.peakLimiterEnabled': true,
  'playback.peakLimiterCeiling': 0.985,
  'playback.preferredStreamingBitrate': 'high',
  'playback.audioOutputDevice': 'default',
  'playback.bitPerfectExclusiveAAudio': false,
  'playback.volumeLevel': 0.85,
  'playback.muted': false,
  'playback.stopPlaybackOnSleep': true,

  // Equalizer & DSP Calibration (12 items)
  'dsp.equalizerEnabled': true,
  'dsp.equalizerPreset': 'Flat',
  'dsp.equalizerBands': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'dsp.bassGainDb': 0.0,
  'dsp.trebleGainDb': 0.0,
  'dsp.autoEqEnabled': false,
  'dsp.autoEqSelectedProfile': null,
  'dsp.autoSwitchAutoEq': true,
  'dsp.deviceAutoEqProfiles': {},
  autoSwitchAutoEq: true,
  deviceAutoEqProfiles: {},
  'dsp.spatialAudioEnabled': true,
  'dsp.spatialWidthGain': 2.5,
  'dsp.spatialCrossfeedDelayMs': 15,

  // Lyrics Engine (9 items)
  'lyrics.enabled': true,
  'lyrics.displayTier': 'synced',
  'lyrics.syllableSyncGlow': true,
  'lyrics.romanizationEnabled': false,
  'lyrics.translationEnabled': false,
  'lyrics.scriptMode': 'auto',
  'lyrics.fontSize': 24,
  'lyrics.autoScrollSpeed': 'smooth',
  'lyrics.rtlSupport': true,
  'lyrics.providerPriority': ['AppleMusic', 'LrcLib', 'Musixmatch'],
  'lyrics.autoSyncOnStart': true,
  'lyrics.alignment': 'left',
  lyricsAlignment: 'left',

  // Local Music & Storage (8 items)
  'storage.localFolders': ['C:\\Users\\traps\\Music'],
  'storage.watchLocalFolders': true,
  'storage.parseId3Tags': true,
  'storage.cacheSizeLimitMb': 4096,
  'storage.offlineDownloadsDirectory': 'C:\\Users\\traps\\AppData\\Local\\WaveForm\\downloads',
  'storage.autoClearOrphanedCache': true,
  'storage.syncLocalMetadata': true,
  'storage.embedArtworkInCache': true,

  // External Integrations & Scrobbling (15 items)
  'scrobble.lastFmEnabled': false,
  'scrobble.lastFmApiKey': '',
  'scrobble.lastFmApiSecret': '',
  'scrobble.lastFmSessionKey': '',
  'scrobble.lastFmUsername': '',
  'scrobble.listenBrainzEnabled': false,
  'scrobble.listenBrainzToken': '',
  'scrobble.discordRpcEnabled': true,
  'scrobble.discordClientId': '1574112665163530280',
  'scrobble.discordDisplayFormat': 'song_on_waveform',
  'scrobble.discordShowTimeRemaining': true,
  'scrobble.discordShowAlbumArt': true,
  'scrobble.discordShowQualityAndButtons': true,
  'listenTogether.serverUrl': 'wss://party.waveform.app/ws',
  'listenTogether.nickname': 'DesktopListener',

  // UI Navigation & Ergonomics (10 items)
  'ui.startInFullScreen': false,
  'ui.minimizeToTray': true,
  'ui.closeToTray': false,
  'ui.hardwareMediaKeys': true,
  'hotkeys.enabled': true,
  'hotkeys.bindings': {
    playPause: 'CommandOrControl+Alt+P',
    nextTrack: 'CommandOrControl+Alt+Right',
    prevTrack: 'CommandOrControl+Alt+Left',
    toggleKaraoke: 'CommandOrControl+Alt+K',
    cycleVisualizerTheme: 'CommandOrControl+Alt+V',
    jumpBack5s: 'CommandOrControl+Alt+J',
    toggleFullscreenAmbient: 'CommandOrControl+Alt+F',
  },
  'ui.mouseWheelVolumeStep': 0.05,
  'ui.enable3dCoverFlow': true,
  'ui.enableCanvasVideo': true,
  'ui.defaultHomeTab': 'Home',

  // Native Audio Engine (v1.4)
  audioEngine: { ...DEFAULT_AUDIO_ENGINE_SETTINGS },
  'audioEngine.backend': DEFAULT_AUDIO_ENGINE_SETTINGS.backend,
  'audioEngine.exclusiveMode': DEFAULT_AUDIO_ENGINE_SETTINGS.exclusiveMode,
  'audioEngine.targetLufs': DEFAULT_AUDIO_ENGINE_SETTINGS.targetLufs,
  'audioEngine.loudnessNormalization': DEFAULT_AUDIO_ENGINE_SETTINGS.loudnessNormalization,
  'audioEngine.truePeakLimiter': DEFAULT_AUDIO_ENGINE_SETTINGS.truePeakLimiter,

  // Updates (v1.4)
  updates: { ...DEFAULT_UPDATES_SETTINGS },
  'updates.includeBetaUpdates': DEFAULT_UPDATES_SETTINGS.includeBetaUpdates,

  // ML Audio & Automix (v1.4)
  mlAudio: { ...DEFAULT_ML_AUDIO_SETTINGS },
  'mlAudio.vocalLevel': DEFAULT_ML_AUDIO_SETTINGS.vocalLevel,
  'mlAudio.automixEnabled': DEFAULT_ML_AUDIO_SETTINGS.automixEnabled,
  'mlAudio.automixTransitionBars': DEFAULT_ML_AUDIO_SETTINGS.automixTransitionBars,
  'mlAudio.automixStyle': DEFAULT_ML_AUDIO_SETTINGS.automixStyle,
};

export const DEFAULT_SETTINGS = defaultAppSettings;

function normalizeAudioEngineBackend(value: unknown): AudioEngineBackend {
  return value === 'web_audio' ? 'web_audio' : 'native_rust';
}

function clampTargetLufs(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : -14;
  return Math.max(-23, Math.min(-9, num));
}

function clampVocalLevel(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 1.0;
  return Math.max(0, Math.min(2, num));
}

function normalizeMlTransitionBars(value: unknown): MlAutomixTransitionBars {
  return value === 16 ? 16 : 8;
}

function normalizeMlAutomixStyle(value: unknown): MlAutomixStyle {
  if (value === 'loop_mix' || value === 'bass_swap' || value === 'equal_power') {
    return value;
  }
  return 'auto';
}

function normalizeSurfaceMode(value: unknown): SurfaceMode {
  return value === 'analogue' ? 'analogue' : 'glass';
}

function normalizePalettePreset(value: unknown): PalettePresetId {
  switch (value) {
    case 'catppuccin':
    case 'nord':
    case 'gruvbox':
    case 'rose-pine':
    case 'tokyo-night':
    case 'dracula':
      return value;
    default:
      return 'default';
  }
}

function normalizeSeekbarStyle(value: unknown): SeekbarStyleId {
  switch (value) {
    case 'halftone_spectrum_ticks':
    case 'benday_dot_matrix':
    case 'live_oscilloscope':
    case 'studio_vernier':
    case 'minimal_glass_pill':
      return value;
    default:
      return 'classic_waveform';
  }
}

function normalizeSidebarMode(value: unknown): SidebarMode {
  if (value === 'collapsed' || value === 'hidden') return value;
  return 'expanded';
}

function normalizeLyricsDisplayTier(value: unknown): LyricsDisplayTier {
  if (value === 'none' || value === 'plain' || value === 'synced') return value;
  return 'synced';
}

/**
 * Validates and merges user settings delta into current settings.
 * Enforces strict type consistency with defaultAppSettings.
 */
export function mergeSettings(current: AppSettings, delta: Partial<AppSettings>): AppSettings {
  const updated: AppSettings = {
    ...current,
    audioEngine: { ...DEFAULT_AUDIO_ENGINE_SETTINGS, ...(current.audioEngine || {}) },
    updates: { ...DEFAULT_UPDATES_SETTINGS, ...(current.updates || {}) },
    mlAudio: { ...DEFAULT_ML_AUDIO_SETTINGS, ...(current.mlAudio || {}) },
  };
  for (const [key, value] of Object.entries(delta)) {
    if (key in defaultAppSettings) {
      const defaultVal = defaultAppSettings[key];
      if (defaultVal === null || typeof value === typeof defaultVal) {
        if (key === 'audioEngine' && value && typeof value === 'object') {
          updated.audioEngine = {
            ...updated.audioEngine,
            ...(value as Partial<AudioEngineSettings>),
          };
        } else if (key === 'updates' && value && typeof value === 'object') {
          updated.updates = {
            ...updated.updates,
            ...(value as Partial<UpdatesSettings>),
          };
        } else if (key === 'mlAudio' && value && typeof value === 'object') {
          updated.mlAudio = {
            ...updated.mlAudio,
            ...(value as Partial<MlAudioSettings>),
          };
        } else {
          (updated as Record<string, unknown>)[key] = value;
        }
      } else {
        throw new TypeError(
          `Invalid type for setting '${key}': expected ${typeof defaultVal}, got ${typeof value}`
        );
      }
    }
  }
  if ('nowPlayingLayout' in delta && !('appearance.nowPlayingLayout' in delta)) {
    updated.nowPlayingLayout = normalizeNowPlayingLayout(updated.nowPlayingLayout);
    updated['appearance.nowPlayingLayout'] = updated.nowPlayingLayout;
  } else if ('appearance.nowPlayingLayout' in delta && !('nowPlayingLayout' in delta)) {
    updated['appearance.nowPlayingLayout'] = normalizeNowPlayingLayout(updated['appearance.nowPlayingLayout']);
    updated.nowPlayingLayout = updated['appearance.nowPlayingLayout'];
  } else {
    updated.nowPlayingLayout = normalizeNowPlayingLayout(updated.nowPlayingLayout);
    updated['appearance.nowPlayingLayout'] = updated.nowPlayingLayout;
  }
  if ('hideAlbumCover' in delta && !('appearance.hideAlbumCover' in delta)) {
    updated['appearance.hideAlbumCover'] = updated.hideAlbumCover;
  } else if ('appearance.hideAlbumCover' in delta && !('hideAlbumCover' in delta)) {
    updated.hideAlbumCover = updated['appearance.hideAlbumCover'];
  }
  if ('lyricsAlignment' in delta && !('lyrics.alignment' in delta)) {
    updated['lyrics.alignment'] = updated.lyricsAlignment;
  } else if ('lyrics.alignment' in delta && !('lyricsAlignment' in delta)) {
    updated.lyricsAlignment = updated['lyrics.alignment'];
  }
  if ('autoSwitchAutoEq' in delta && !('dsp.autoSwitchAutoEq' in delta)) {
    updated['dsp.autoSwitchAutoEq'] = Boolean(updated.autoSwitchAutoEq);
  } else if ('dsp.autoSwitchAutoEq' in delta && !('autoSwitchAutoEq' in delta)) {
    updated.autoSwitchAutoEq = Boolean(updated['dsp.autoSwitchAutoEq']);
  }
  if ('deviceAutoEqProfiles' in delta && !('dsp.deviceAutoEqProfiles' in delta)) {
    updated['dsp.deviceAutoEqProfiles'] = { ...(updated.deviceAutoEqProfiles || {}) };
  } else if ('dsp.deviceAutoEqProfiles' in delta && !('deviceAutoEqProfiles' in delta)) {
    updated.deviceAutoEqProfiles = { ...(updated['dsp.deviceAutoEqProfiles'] || {}) };
  }

  // Normalize & sync Halftone surface mode, palette preset, dither, seekbar, sidebar, and lyrics tier
  updated['appearance.surfaceMode'] = normalizeSurfaceMode(updated['appearance.surfaceMode']);
  updated['appearance.palettePreset'] = normalizePalettePreset(updated['appearance.palettePreset']);
  updated['appearance.ditherCoverArt'] = Boolean(updated['appearance.ditherCoverArt']);

  if ('appearance.seekbarStyle' in delta) {
    updated['appearance.seekbarStyle'] = normalizeSeekbarStyle(updated['appearance.seekbarStyle']);
    if (!('appearance.waveformStyle' in delta)) {
      updated['appearance.waveformStyle'] =
        updated['appearance.seekbarStyle'] === 'minimal_glass_pill' ? 'thinSlider' : 'bars68';
    }
  } else if ('appearance.waveformStyle' in delta) {
    updated['appearance.seekbarStyle'] =
      updated['appearance.waveformStyle'] === 'thinSlider'
        ? 'minimal_glass_pill'
        : 'classic_waveform';
  } else {
    updated['appearance.seekbarStyle'] = normalizeSeekbarStyle(updated['appearance.seekbarStyle']);
  }

  if ('appearance.sidebarMode' in delta) {
    updated['appearance.sidebarMode'] = normalizeSidebarMode(updated['appearance.sidebarMode']);
    if (!('appearance.compactSidebar' in delta)) {
      updated['appearance.compactSidebar'] = updated['appearance.sidebarMode'] === 'collapsed';
    }
  } else if ('appearance.compactSidebar' in delta) {
    updated['appearance.sidebarMode'] = updated['appearance.compactSidebar'] ? 'collapsed' : 'expanded';
  } else {
    updated['appearance.sidebarMode'] = normalizeSidebarMode(updated['appearance.sidebarMode']);
  }

  if ('lyrics.displayTier' in delta) {
    updated['lyrics.displayTier'] = normalizeLyricsDisplayTier(updated['lyrics.displayTier']);
    if (!('lyrics.enabled' in delta)) {
      updated['lyrics.enabled'] = updated['lyrics.displayTier'] !== 'none';
    }
  } else if ('lyrics.enabled' in delta) {
    if (!updated['lyrics.enabled']) {
      updated['lyrics.displayTier'] = 'none';
    } else if (updated['lyrics.displayTier'] === 'none') {
      updated['lyrics.displayTier'] = 'synced';
    }
  } else {
    updated['lyrics.displayTier'] = normalizeLyricsDisplayTier(updated['lyrics.displayTier']);
    if (!updated['lyrics.enabled']) {
      updated['lyrics.displayTier'] = 'none';
    }
  }

  // Bidirectional sync for audioEngine <-> audioEngine.*
  const resolvedAudioEngine: AudioEngineSettings = {
    backend: normalizeAudioEngineBackend(
      'audioEngine.backend' in delta
        ? updated['audioEngine.backend']
        : 'audioEngine' in delta
          ? updated.audioEngine.backend
          : updated.audioEngine?.backend ?? updated['audioEngine.backend']
    ),
    exclusiveMode: Boolean(
      'audioEngine.exclusiveMode' in delta
        ? updated['audioEngine.exclusiveMode']
        : 'audioEngine' in delta
          ? updated.audioEngine.exclusiveMode
          : updated.audioEngine?.exclusiveMode ?? updated['audioEngine.exclusiveMode']
    ),
    targetLufs: clampTargetLufs(
      'audioEngine.targetLufs' in delta
        ? updated['audioEngine.targetLufs']
        : 'audioEngine' in delta
          ? updated.audioEngine.targetLufs
          : updated.audioEngine?.targetLufs ?? updated['audioEngine.targetLufs']
    ),
    loudnessNormalization: Boolean(
      'audioEngine.loudnessNormalization' in delta
        ? updated['audioEngine.loudnessNormalization']
        : 'audioEngine' in delta
          ? updated.audioEngine.loudnessNormalization
          : updated.audioEngine?.loudnessNormalization ?? updated['audioEngine.loudnessNormalization']
    ),
    truePeakLimiter: Boolean(
      'audioEngine.truePeakLimiter' in delta
        ? updated['audioEngine.truePeakLimiter']
        : 'audioEngine' in delta
          ? updated.audioEngine.truePeakLimiter
          : updated.audioEngine?.truePeakLimiter ?? updated['audioEngine.truePeakLimiter']
    ),
  };
  updated.audioEngine = resolvedAudioEngine;
  updated['audioEngine.backend'] = resolvedAudioEngine.backend;
  updated['audioEngine.exclusiveMode'] = resolvedAudioEngine.exclusiveMode;
  updated['audioEngine.targetLufs'] = resolvedAudioEngine.targetLufs;
  updated['audioEngine.loudnessNormalization'] = resolvedAudioEngine.loudnessNormalization;
  updated['audioEngine.truePeakLimiter'] = resolvedAudioEngine.truePeakLimiter;

  // Bidirectional sync for updates <-> updates.includeBetaUpdates
  const includeBeta = Boolean(
    'updates.includeBetaUpdates' in delta
      ? updated['updates.includeBetaUpdates']
      : 'updates' in delta
        ? updated.updates.includeBetaUpdates
        : updated.updates?.includeBetaUpdates ?? updated['updates.includeBetaUpdates']
  );
  updated.updates = { includeBetaUpdates: includeBeta };
  updated['updates.includeBetaUpdates'] = includeBeta;

  // Bidirectional sync for mlAudio <-> mlAudio.*
  const resolvedMlAudio: MlAudioSettings = {
    vocalLevel: clampVocalLevel(
      'mlAudio.vocalLevel' in delta
        ? updated['mlAudio.vocalLevel']
        : 'mlAudio' in delta
          ? updated.mlAudio.vocalLevel
          : updated.mlAudio?.vocalLevel ?? updated['mlAudio.vocalLevel']
    ),
    automixEnabled: Boolean(
      'mlAudio.automixEnabled' in delta
        ? updated['mlAudio.automixEnabled']
        : 'mlAudio' in delta
          ? updated.mlAudio.automixEnabled
          : updated.mlAudio?.automixEnabled ?? updated['mlAudio.automixEnabled']
    ),
    automixTransitionBars: normalizeMlTransitionBars(
      'mlAudio.automixTransitionBars' in delta
        ? updated['mlAudio.automixTransitionBars']
        : 'mlAudio' in delta
          ? updated.mlAudio.automixTransitionBars
          : updated.mlAudio?.automixTransitionBars ?? updated['mlAudio.automixTransitionBars']
    ),
    automixStyle: normalizeMlAutomixStyle(
      'mlAudio.automixStyle' in delta
        ? updated['mlAudio.automixStyle']
        : 'mlAudio' in delta
          ? updated.mlAudio.automixStyle
          : updated.mlAudio?.automixStyle ?? updated['mlAudio.automixStyle']
    ),
  };
  updated.mlAudio = resolvedMlAudio;
  updated['mlAudio.vocalLevel'] = resolvedMlAudio.vocalLevel;
  updated['mlAudio.automixEnabled'] = resolvedMlAudio.automixEnabled;
  updated['mlAudio.automixTransitionBars'] = resolvedMlAudio.automixTransitionBars;
  updated['mlAudio.automixStyle'] = resolvedMlAudio.automixStyle;

  return updated;
}
