// src/ui/common/SettingsModal.tsx
// Comprehensive desktop modal exposing typed settings across 7 subsystems + Accounts

import React, { useState, useEffect } from 'react';
import {
  X,
  Search,
  RotateCcw,
  Sliders,
  Palette,
  Volume2,
  Music2,
  HardDrive,
  Radio,
  Monitor,
  Check,
  User,
  FolderOpen,
  Sparkles,
  Trash2,
  Download,
  RefreshCw,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import { useSettingsStore, useUpdateStore } from '../../state/settingsStore';
import { useLibraryStore } from '../../state/libraryStore';
import { usePlayerStore } from '../../state/playerStore';
import { getPlatformBridge, hasPlatformBridge } from '../../platform/index';
import {
  normalizeNowPlayingLayout,
  resolveStyleVariationId,
  VISUAL_STYLE_DEFINITIONS,
  type LyricsScriptMode,
  type VisualStyleId,
} from '../../lyricVisualizer/core';
import {
  MAX_BACKGROUND_OPACITY,
  MAX_FONT_SIZE_SCALE,
  MAX_IOS_KINETIC_ZOOM,
  MAX_VIGNETTE_STRENGTH,
  MIN_BACKGROUND_OPACITY,
  MIN_FONT_SIZE_SCALE,
  MIN_IOS_KINETIC_ZOOM,
  MIN_VIGNETTE_STRENGTH,
  type MotionIntensity,
  useLyricVisualizerStore,
} from '../../lyricVisualizer/state/lyricVisualizerStore';
import { FACTORY_EQ_PRESETS } from '../../audio/DspChain';
import { normalizeAudioDeviceKey } from '../../audio/AutoEqLoader';
import { LocalMediaScanner } from '../../services/LocalMediaScanner';
import { useOfflineCacheStore } from '../../services/OfflineCacheService';
import {
  AccountAuthService,
  type AccountAuthStatus,
  type AccountProvider,
} from '../../services/AccountAuthService';
import type { DiscordDisplayFormat } from '../../services/DiscordRpcService';
import type {
  AppSettings,
  AudioEngineBackend,
  LyricsDisplayTier,
  PalettePresetId,
  SeekbarStyleId,
  SidebarMode,
  SurfaceMode,
} from '../../models/Settings';
import {
  DEFAULT_AUDIO_ENGINE_SETTINGS,
  LYRICS_DISPLAY_TIERS,
  isEffectiveBetaUpdatesEnabled,
} from '../../models/Settings';
import { HALFTONE_PALETTES, HALFTONE_PALETTE_LIST, useThemeStore } from '../theme/Theme';
import { SEEKBAR_STYLE_OPTIONS } from '../player/WaveformCanvasSeekbar';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type SettingsTab =
  | 'appearance'
  | 'playback'
  | 'dsp'
  | 'lyrics'
  | 'storage'
  | 'accounts'
  | 'integrations'
  | 'ergonomics'
  | 'updates';

interface SettingEntry {
  id: string;
  tab: SettingsTab;
  title: string;
  description: string;
  keywords?: string;
  control: React.ReactNode;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');
  const [searchQuery, setSearchQuery] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [replayResetNotice, setReplayResetNotice] = useState(false);
  const [authStatus, setAuthStatus] = useState<AccountAuthStatus>({
    ytmusic: { connected: false },
    spotify: { connected: false },
  });
  const [authBusy, setAuthBusy] = useState<AccountProvider | null>(null);
  const [discordStatus, setDiscordStatus] = useState<{
    status?: string;
    connected?: boolean;
    lastError?: string | null;
  } | null>(null);
  const [scrobbleStatus, setScrobbleStatus] = useState<{
    queueLength: number;
    lastError: string | null;
    lastSubmittedAtMs: number | null;
  }>({ queueLength: 0, lastError: null, lastSubmittedAtMs: null });
  const [lbTestResult, setLbTestResult] = useState<string | null>(null);
  const [lfmTestResult, setLfmTestResult] = useState<string | null>(null);
  const [scrobbleBusy, setScrobbleBusy] = useState<'lb' | 'lfm' | 'flush' | null>(null);
  const [hotkeyStatus, setHotkeyStatus] = useState<{
    enabled: boolean;
    bindings: Record<string, string>;
    conflicts: Record<string, string>;
  } | null>(null);
  const [recordingHotkeyAction, setRecordingHotkeyAction] = useState<string | null>(null);

  const {
    settings,
    updateSettings,
    resetToDefaults,
    rememberDeviceAutoEq,
    forgetDeviceAutoEq,
    setAudioEngineSettings,
    setIncludeBetaUpdates,
  } = useSettingsStore();
  const [audioOutputDevices, setAudioOutputDevices] = useState<
    Array<{ deviceId: string; label: string }>
  >([]);
  const [selectedOutputDeviceId, setSelectedOutputDeviceId] = useState<string>('default');
  const activeAutoEqProfile = usePlayerStore((s) => s.activeAutoEqProfile);
  const audioEngine = usePlayerStore((s) => s.audioEngine);
  const showStatusToast = usePlayerStore((s) => s.showStatusToast);
  const updateState = useUpdateStore((s) => s.state);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);
  const downloadAndInstallUpdate = useUpdateStore((s) => s.downloadAndInstall);
  const openUpdateModal = useUpdateStore((s) => s.openModal);
  const openReleasePage = useUpdateStore((s) => s.openReleasePage);
  const resetListeningData = useLibraryStore((s) => s.resetListeningData);
  const startLocalMediaScan = useLibraryStore((s) => s.startLocalMediaScan);
  const offlineStats = useOfflineCacheStore((s) => s.stats);
  const refreshOfflineStats = useOfflineCacheStore((s) => s.refreshStats);
  const setOfflineLimitGb = useOfflineCacheStore((s) => s.setLimitGb);
  const clearUnpinnedOfflineCache = useOfflineCacheStore((s) => s.clearUnpinnedCache);

  const vizConfig = useLyricVisualizerStore((s) => s.config);
  const setStyleId = useLyricVisualizerStore((s) => s.setStyleId);
  const setStyleVariation = useLyricVisualizerStore((s) => s.setStyleVariation);
  const setFontSizeScale = useLyricVisualizerStore((s) => s.setFontSizeScale);
  const setMotionIntensity = useLyricVisualizerStore((s) => s.setMotionIntensity);
  const setBeatCameraThump = useLyricVisualizerStore((s) => s.setBeatCameraThump);
  const setIosKineticZoom = useLyricVisualizerStore((s) => s.setIosKineticZoom);
  const setAudioReactive = useLyricVisualizerStore((s) => s.setAudioReactive);
  const setBackgroundOpacity = useLyricVisualizerStore((s) => s.setBackgroundOpacity);
  const setVignetteStrength = useLyricVisualizerStore((s) => s.setVignetteStrength);
  const setAlbumArtColorMatch = useLyricVisualizerStore((s) => s.setAlbumArtColorMatch);
  const setTextAlign = useLyricVisualizerStore((s) => s.setTextAlign);
  const nowPlayingLyricsMode = useLyricVisualizerStore((s) => s.nowPlayingLyricsMode);
  const setNowPlayingLyricsMode = useLyricVisualizerStore((s) => s.setNowPlayingLyricsMode);
  const setNowPlayingLayout = useLyricVisualizerStore((s) => s.setNowPlayingLayout);
  const setOverlayEnabled = useLyricVisualizerStore((s) => s.setOverlayEnabled);

  const activeVizStyle =
    VISUAL_STYLE_DEFINITIONS.find((s) => s.id === vizConfig.styleId) ??
    VISUAL_STYLE_DEFINITIONS[0];
  const activeVizVariationId = resolveStyleVariationId(
    vizConfig.styleId,
    vizConfig.variationByStyle
  );

  useEffect(() => {
    if (!isOpen) return;
    AccountAuthService.getAccountAuthStatus()
      .then((status) => setAuthStatus(status))
      .catch(() => {});
    if (activeTab === 'storage') {
      void refreshOfflineStats();
    }
    if (activeTab === 'dsp' && audioEngine?.getOutputDevices) {
      void audioEngine.getOutputDevices().then((devs) => {
        if (Array.isArray(devs) && devs.length > 0) {
          setAudioOutputDevices(devs);
        }
      });
      setSelectedOutputDeviceId(audioEngine.currentOutputDeviceId || 'default');
    }
  }, [isOpen, activeTab, refreshOfflineStats, audioEngine]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    if (!hasPlatformBridge('discordRpcGetStatus')) return;
    const bridge = getPlatformBridge();

    const refresh = () => {
      Promise.resolve(bridge.discordRpcGetStatus())
        .then((snap) => {
          if (!cancelled && snap && typeof snap === 'object') {
            setDiscordStatus(snap);
          }
        })
        .catch(() => {});
      if (hasPlatformBridge('scrobbleGetStatus')) {
        Promise.resolve(bridge.scrobbleGetStatus())
          .then((snap) => {
            if (!cancelled && snap && typeof snap === 'object') {
              setScrobbleStatus({
                queueLength: Number(snap.queueLength) || 0,
                lastError: snap.lastError || null,
                lastSubmittedAtMs: snap.lastSubmittedAtMs || null,
              });
            }
          })
          .catch(() => {});
      }
    };

    refresh();
    if (activeTab !== 'integrations') return () => {
      cancelled = true;
    };

    const interval = setInterval(refresh, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    isOpen,
    activeTab,
    settings['scrobble.discordRpcEnabled'],
    settings['scrobble.discordClientId'],
    settings['scrobble.discordDisplayFormat'],
  ]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'ergonomics') return;
    if (!hasPlatformBridge('hotkeysGetStatus')) return;
    let cancelled = false;
    Promise.resolve(getPlatformBridge().hotkeysGetStatus())
      .then((snap) => {
        if (!cancelled && snap && typeof snap === 'object') {
          setHotkeyStatus({
            enabled: Boolean(snap.enabled),
            bindings: snap.bindings || {},
            conflicts: snap.conflicts || {},
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, settings['hotkeys.enabled'], settings['hotkeys.bindings']]);

  useEffect(() => {
    if (!recordingHotkeyAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingHotkeyAction(null);
        return;
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      const keyName =
        e.key === 'ArrowLeft'
          ? 'Left'
          : e.key === 'ArrowRight'
            ? 'Right'
            : e.key === 'ArrowUp'
              ? 'Up'
              : e.key === 'ArrowDown'
                ? 'Down'
                : e.key === ' '
                  ? 'Space'
                  : e.key.length === 1
                    ? e.key.toUpperCase()
                    : e.key;
      parts.push(keyName);
      const accel = parts.join('+');
      const prevBindings =
        settings['hotkeys.bindings'] && typeof settings['hotkeys.bindings'] === 'object'
          ? settings['hotkeys.bindings']
          : {};
      void handleUpdate({
        'hotkeys.bindings': { ...prevBindings, [recordingHotkeyAction]: accel },
      });
      setRecordingHotkeyAction(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  if (!isOpen) return null;

  const flashSaved = () => {
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 800);
  };

  const handleUpdate = async (delta: Partial<AppSettings>) => {
    await updateSettings(delta);
    flashSaved();
  };

  const handleBrowseFolder = async () => {
    if (!hasPlatformBridge('selectLocalFolder')) return;
    try {
      const result = await getPlatformBridge().selectLocalFolder();
      const folderPath =
        typeof result === 'string'
          ? result
          : result && !result.canceled
            ? result.folderPath
            : undefined;
      if (!folderPath) return;

      const existing = Array.isArray(settings['storage.localFolders'])
        ? settings['storage.localFolders']
        : [];
      const nextFolders = existing.includes(folderPath) ? existing : [...existing, folderPath];
      await handleUpdate({ 'storage.localFolders': nextFolders });
      await startLocalMediaScan(LocalMediaScanner, folderPath);
    } catch (err) {
      console.warn('[SettingsModal] selectLocalFolder failed:', err);
    }
  };

  const handleRemoveFolder = async (folder: string) => {
    const existing = Array.isArray(settings['storage.localFolders'])
      ? settings['storage.localFolders']
      : [];
    await handleUpdate({ 'storage.localFolders': existing.filter((f) => f !== folder) });
  };

  const handleResetReplay = async () => {
    await resetListeningData();
    setReplayResetNotice(true);
    setTimeout(() => setReplayResetNotice(false), 1800);
  };

  const handleAccountLogin = async (provider: AccountProvider) => {
    setAuthBusy(provider);
    try {
      const res =
        provider === 'ytmusic'
          ? await AccountAuthService.loginYouTubeMusic()
          : await AccountAuthService.loginSpotify();
      const updated = await AccountAuthService.getAccountAuthStatus().catch(() => null);
      if (updated) {
        setAuthStatus(updated);
      } else {
        setAuthStatus((prev) => ({ ...prev, [provider]: res }));
      }
    } finally {
      setAuthBusy(null);
    }
  };

  const handleAccountLogout = async (provider: AccountProvider) => {
    setAuthBusy(provider);
    try {
      await AccountAuthService.logoutAccount(provider);
      const updated = await AccountAuthService.getAccountAuthStatus().catch(() => null);
      if (updated) {
        setAuthStatus(updated);
      } else {
        setAuthStatus((prev) => ({ ...prev, [provider]: { connected: false } }));
      }
    } finally {
      setAuthBusy(null);
    }
  };

  const navTabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'appearance', label: 'Appearance', icon: <Palette size={16} /> },
    { id: 'playback', label: 'Audio & Playback', icon: <Volume2 size={16} /> },
    { id: 'dsp', label: 'Equalizer & DSP', icon: <Sliders size={16} /> },
    { id: 'lyrics', label: 'Lyrics Engine', icon: <Music2 size={16} /> },
    { id: 'storage', label: 'Local Library & Storage', icon: <HardDrive size={16} /> },
    { id: 'accounts', label: 'Accounts', icon: <User size={16} /> },
    { id: 'integrations', label: 'Scrobble & Discord', icon: <Radio size={16} /> },
    { id: 'ergonomics', label: 'Desktop Ergonomics', icon: <Monitor size={16} /> },
    { id: 'updates', label: 'App Updates', icon: <Download size={16} /> },
  ];

  const isDynamicAccent =
    settings['appearance.accentColorMode'] === 'dynamic' ||
    settings['appearance.accentColor'] === 'dynamic';

  const entries: SettingEntry[] = [
    // Appearance
    {
      id: 'surfaceMode',
      tab: 'appearance',
      title: 'Surface Style',
      description: 'Choose translucent Liquid Glass or flat editorial Halftone Analogue press surfaces',
      keywords: 'surface style glass halftone analogue ink pulp matte',
      control: (
        <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] p-0.5">
          {(
            [
              { id: 'glass', label: 'Liquid Glass' },
              { id: 'analogue', label: 'Halftone Analogue' },
            ] as const
          ).map((opt) => {
            const active = (settings['appearance.surfaceMode'] || 'glass') === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`settings-surface-mode-${opt.id}`}
                onClick={() => handleUpdate({ 'appearance.surfaceMode': opt.id as SurfaceMode })}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast,white)]'
                    : 'text-[var(--color-primary)] hover:bg-white/5'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      ),
    },
    {
      id: 'palettePreset',
      tab: 'appearance',
      title: 'Minimal Palette Pack',
      description: 'Curated editorial palettes calibrated for both Dark/Ink and Light/Pulp themes',
      keywords: 'palette pack catppuccin nord gruvbox rose pine tokyo night dracula halftone',
      control: (
        <div className="flex flex-wrap justify-end gap-1.5 max-w-md">
          {HALFTONE_PALETTE_LIST.map((pal) => {
            const active = (settings['appearance.palettePreset'] || 'default') === pal.id;
            const currentMode = useThemeStore.getState().mode;
            const activeSet = currentMode === 'light' ? pal.light : pal.dark;
            return (
              <button
                key={pal.id}
                type="button"
                data-testid={`settings-palette-${pal.id}`}
                title={pal.description}
                onClick={() => {
                  const targetSet =
                    useThemeStore.getState().mode === 'light'
                      ? HALFTONE_PALETTES[pal.id].light
                      : HALFTONE_PALETTES[pal.id].dark;
                  handleUpdate({
                    'appearance.palettePreset': pal.id as PalettePresetId,
                    'appearance.accentColor': targetSet.accent,
                    'appearance.accentColorMode': 'custom',
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] text-[var(--color-primary)] font-semibold'
                    : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
                }`}
              >
                <span
                  className="w-3 h-3 rounded-full border border-white/25 shrink-0 flex items-center justify-center"
                  style={{ backgroundColor: activeSet.background }}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: activeSet.accent }}
                  />
                </span>
                <span>{pal.label}</span>
              </button>
            );
          })}
        </div>
      ),
    },
    {
      id: 'ditherCoverArt',
      tab: 'appearance',
      title: 'Primary-Color Dithered Cover Art',
      description: 'Render album artwork as Bayer halftone duotone using your active surface & accent colors',
      keywords: 'dither bayer cover art halftone duotone artwork',
      control: (
        <input
          type="checkbox"
          data-testid="settings-dither-cover-art"
          checked={Boolean(settings['appearance.ditherCoverArt'])}
          onChange={(e) => handleUpdate({ 'appearance.ditherCoverArt': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'themeMode',
      tab: 'appearance',
      title: 'Theme Mode',
      description: 'Select light, dark, or follow system theme',
      keywords: 'dark light system theme',
      control: (
        <select
          value={settings['appearance.themeMode']}
          onChange={(e) => handleUpdate({ 'appearance.themeMode': e.target.value as any })}
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          <option value="dark">Dark (#000000)</option>
          <option value="light">Light (#FFFFFF)</option>
          <option value="system">Follow System</option>
        </select>
      ),
    },
    {
      id: 'accentColor',
      tab: 'appearance',
      title: 'Accent Color',
      description: 'Use a custom highlight color or adapt dynamically to the current album cover',
      keywords: 'accent color dynamic album cover pink theme',
      control: (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              handleUpdate({
                'appearance.accentColorMode': isDynamicAccent ? 'custom' : 'dynamic',
              })
            }
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              isDynamicAccent
                ? 'bg-[var(--color-accent)] text-white border-transparent'
                : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
            }`}
          >
            <Sparkles size={13} />
            <span>Dynamic (Album Cover)</span>
          </button>
          <input
            type="color"
            value={
              settings['appearance.accentColor'] === 'dynamic'
                ? '#FA2D48'
                : settings['appearance.accentColor']
            }
            onChange={(e) =>
              handleUpdate({
                'appearance.accentColor': e.target.value,
                'appearance.accentColorMode': 'custom',
              })
            }
            className="w-7 h-7 rounded border border-[var(--color-outline)] cursor-pointer"
          />
          <span className="text-xs font-mono">
            {isDynamicAccent ? 'Dynamic' : settings['appearance.accentColor']}
          </span>
        </div>
      ),
    },
    {
      id: 'acrylicBlur',
      tab: 'appearance',
      title: 'Windows 11 Acrylic Blur',
      description: 'Enable frosted glass background composition',
      keywords: 'acrylic blur frosted glass',
      control: (
        <input
          type="checkbox"
          checked={settings['appearance.acrylicBlurEnabled']}
          onChange={(e) => handleUpdate({ 'appearance.acrylicBlurEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'liquidGlass',
      tab: 'appearance',
      title: 'Liquid Glass Controls',
      description: 'Specular gloss on playback buttons and sliders',
      keywords: 'liquid glass specular gloss',
      control: (
        <input
          type="checkbox"
          checked={settings['appearance.liquidGlassControls']}
          onChange={(e) => handleUpdate({ 'appearance.liquidGlassControls': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'dynamicArtworkColor',
      tab: 'appearance',
      title: 'Dynamic Artwork Color Background',
      description: 'Tint ambient backdrop with album cover palette',
      keywords: 'dynamic artwork background ambient tint',
      control: (
        <input
          type="checkbox"
          checked={settings['appearance.dynamicArtworkColor']}
          onChange={(e) => handleUpdate({ 'appearance.dynamicArtworkColor': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'ambientBackdropGlow',
      tab: 'appearance',
      title: 'Ambient Backdrop Glow',
      description: 'Show soft ambient color mesh behind the workspace',
      keywords: 'ambient glow backdrop',
      control: (
        <input
          type="checkbox"
          checked={settings['appearance.ambientBackdropGlow']}
          onChange={(e) => handleUpdate({ 'appearance.ambientBackdropGlow': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'waveformStyle',
      tab: 'appearance',
      title: 'Seekbar Style',
      description: 'Choose from 6 curated playback seekbar renderers (or right-click any seekbar)',
      keywords: 'waveform seekbar slider 68-bar halftone benday oscilloscope vernier pill',
      control: (
        <select
          data-testid="settings-seekbar-style"
          value={settings['appearance.seekbarStyle'] || 'classic_waveform'}
          onChange={(e) =>
            handleUpdate({ 'appearance.seekbarStyle': e.target.value as SeekbarStyleId })
          }
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          {SEEKBAR_STYLE_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
      ),
    },
    {
      id: 'sidebarMode',
      tab: 'appearance',
      title: 'Sidebar Display Mode',
      description: 'Switch between Expanded, Compact Rail, or Hidden (Ctrl+B cycles / Ctrl+\\ toggles)',
      keywords: 'sidebar expanded collapsed hidden drawer ctrl+b',
      control: (
        <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] p-0.5">
          {(
            [
              { id: 'expanded', label: 'Expanded' },
              { id: 'collapsed', label: 'Collapsed' },
              { id: 'hidden', label: 'Hidden' },
            ] as const
          ).map((opt) => {
            const active = (settings['appearance.sidebarMode'] || 'expanded') === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleUpdate({ 'appearance.sidebarMode': opt.id as SidebarMode })}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast,white)] font-semibold'
                    : 'text-[var(--color-primary)] hover:bg-white/5'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      ),
    },
    {
      id: 'nowPlayingLayout',
      tab: 'appearance',
      title: 'Layout',
      description: 'Choose between Split View, Lyrics Focus, Artwork Focus (Hide Lyrics), or Fullscreen Ambient',
      keywords: 'now playing layout split lyrics focus artwork focus ambient',
      control: (
        <div className="flex flex-wrap justify-end gap-1">
          {(
            [
              { id: 'split', label: 'Split View' },
              { id: 'lyrics-focus', label: 'Lyrics Focus' },
              { id: 'artwork-focus', label: 'Artwork Focus' },
              { id: 'ambient', label: 'Fullscreen Ambient' },
            ] as const
          ).map((opt) => {
            const currentLayout = normalizeNowPlayingLayout(
              vizConfig.nowPlayingLayout ?? settings.nowPlayingLayout
            );
            const active = currentLayout === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setNowPlayingLayout(opt.id);
                  handleUpdate({
                    nowPlayingLayout: opt.id,
                    'appearance.nowPlayingLayout': opt.id,
                    hideAlbumCover: opt.id === 'lyrics-focus' || opt.id === 'ambient',
                    'appearance.hideAlbumCover': opt.id === 'lyrics-focus' || opt.id === 'ambient',
                  });
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-accent)] text-white border-transparent'
                    : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      ),
    },
    {
      id: 'lyricEngine',
      tab: 'lyrics',
      title: 'Lyric Engine',
      description: 'Choose between Classic Apple Music scrolling lyrics or the GPU Lyric Visualizer',
      keywords: 'lyric engine classic apple music visualizer desktop overlay',
      control: (
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'classic', label: 'Classic Apple Music' },
              { id: 'visualizer', label: 'Lyric Visualizer' },
            ] as const
          ).map((opt) => {
            const active = nowPlayingLyricsMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setNowPlayingLyricsMode(opt.id);
                  if (normalizeNowPlayingLayout(vizConfig.nowPlayingLayout) === 'artwork-focus') {
                    setNowPlayingLayout('split');
                  }
                  flashSaved();
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-accent)] text-white border-transparent'
                    : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setOverlayEnabled(!vizConfig.overlayEnabled);
              flashSaved();
            }}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              vizConfig.overlayEnabled
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
                : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
            }`}
          >
            Desktop Overlay
          </button>
        </div>
      ),
    },

    // Audio Engine & Playback
    {
      id: 'audioEngineBackend',
      tab: 'playback',
      title: 'Audio Engine Backend',
      description: 'Pure-Rust Native (WASAPI/cpal + Symphonia) or Web Audio API fallback',
      keywords: 'audio engine backend rust native wasapi cpal symphonia web audio fallback',
      control: (
        <select
          aria-label="Audio Engine Backend"
          value={
            settings.audioEngine?.backend ??
            settings['audioEngine.backend'] ??
            DEFAULT_AUDIO_ENGINE_SETTINGS.backend
          }
          onChange={(e) => {
            const backend = e.target.value as AudioEngineBackend;
            void setAudioEngineSettings({ backend }).then(flashSaved);
          }}
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          <option value="native_rust">Pure-Rust Native (Recommended)</option>
          <option value="web_audio">Web Audio (Fallback)</option>
        </select>
      ),
    },
    {
      id: 'audioEngineExclusiveMode',
      tab: 'playback',
      title: 'WASAPI Exclusive Mode',
      description: 'Bit-perfect direct hardware output bypassing the Windows audio mixer (Pure-Rust Native)',
      keywords: 'audio engine wasapi exclusive mode bit perfect direct hardware',
      control: (
        <input
          type="checkbox"
          aria-label="WASAPI Exclusive Mode"
          checked={Boolean(
            settings.audioEngine?.exclusiveMode ?? settings['audioEngine.exclusiveMode'] ?? false
          )}
          onChange={(e) => {
            void setAudioEngineSettings({ exclusiveMode: e.target.checked }).then(flashSaved);
          }}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'audioEngineLoudnessNormalization',
      tab: 'playback',
      title: 'EBU R128 Loudness Normalization',
      description: 'Normalize integrated track loudness to your configured LUFS target',
      keywords: 'audio engine ebu r128 loudness normalization lufs gain',
      control: (
        <input
          type="checkbox"
          aria-label="EBU R128 Loudness Normalization"
          checked={
            (settings.audioEngine?.loudnessNormalization ??
              settings['audioEngine.loudnessNormalization'] ??
              true) !== false
          }
          onChange={(e) => {
            void setAudioEngineSettings({ loudnessNormalization: e.target.checked }).then(flashSaved);
          }}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'audioEngineTargetLufs',
      tab: 'playback',
      title: 'EBU R128 Target LUFS',
      description: `Integrated loudness reference (${
        settings.audioEngine?.targetLufs ?? settings['audioEngine.targetLufs'] ?? -14
      } LUFS · range -23 to -9 LUFS)`,
      keywords: 'audio engine ebu r128 target lufs loudness slider -14 -23 -9',
      control: (() => {
        const targetLufs =
          settings.audioEngine?.targetLufs ?? settings['audioEngine.targetLufs'] ?? -14;
        return (
          <div className="flex items-center gap-2.5">
            <input
              type="range"
              aria-label="EBU R128 Target LUFS"
              min={-23}
              max={-9}
              step={1}
              value={targetLufs}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                const next = Number.isFinite(parsed) ? Math.max(-23, Math.min(-9, parsed)) : -14;
                void setAudioEngineSettings({ targetLufs: next }).then(flashSaved);
              }}
              className="w-28 accent-[var(--color-accent)] cursor-pointer"
            />
            <span className="w-16 text-right font-mono text-xs font-semibold">
              {targetLufs} LUFS
            </span>
          </div>
        );
      })(),
    },
    {
      id: 'audioEngineTruePeakLimiter',
      tab: 'playback',
      title: 'True-Peak Limiter (-0.3 dBTP)',
      description: 'Brickwall inter-sample true-peak ceiling at -0.3 dBTP to prevent digital clipping',
      keywords: 'audio engine true peak limiter -0.3 dbtp clipping headroom',
      control: (
        <input
          type="checkbox"
          aria-label="True-Peak Limiter (-0.3 dBTP)"
          checked={
            (settings.audioEngine?.truePeakLimiter ??
              settings['audioEngine.truePeakLimiter'] ??
              true) !== false
          }
          onChange={(e) => {
            void setAudioEngineSettings({ truePeakLimiter: e.target.checked }).then(flashSaved);
          }}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'crossfade',
      tab: 'playback',
      title: 'Crossfade Duration',
      description: `Overlap transition time between tracks (${settings['playback.crossfadeDurationSec']}s)`,
      keywords: 'crossfade overlap transition',
      control: (
        <input
          type="range"
          min="0"
          max="12"
          step="1"
          value={settings['playback.crossfadeDurationSec']}
          onChange={(e) =>
            handleUpdate({ 'playback.crossfadeDurationSec': parseFloat(e.target.value) })
          }
          className="w-32 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'gapless',
      tab: 'playback',
      title: 'Gapless Playback',
      description: 'Pre-roll standby deck for zero-latency track transitions',
      keywords: 'gapless deck transition',
      control: (
        <input
          type="checkbox"
          checked={settings['playback.gaplessEnabled']}
          onChange={(e) => handleUpdate({ 'playback.gaplessEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'automix',
      tab: 'playback',
      title: 'Auto-Mix & Smart Transitions',
      description: 'Beat-matched downbeat crossfades and overlap shaping between tracks',
      keywords: 'automix smart transition crossfade tempo downbeat',
      control: (
        <input
          type="checkbox"
          checked={settings['playback.automixEnabled']}
          onChange={(e) => handleUpdate({ 'playback.automixEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'automixMode',
      tab: 'playback',
      title: 'Auto-Mix Style',
      description: 'Choose neural downbeat alignment, smooth crossfade, or gapless cut',
      keywords: 'automix mode neural beat smooth crossfade gapless',
      control: (
        <select
          value={settings['playback.automixMode']}
          onChange={(e) =>
            handleUpdate({
              'playback.automixMode': e.target.value as 'neural_beat' | 'smooth_crossfade' | 'gapless',
            })
          }
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          <option value="neural_beat">Neural Beat-Matched (AI)</option>
          <option value="smooth_crossfade">Smooth Crossfade</option>
          <option value="gapless">Gapless</option>
        </select>
      ),
    },
    {
      id: 'automixOverlap',
      tab: 'playback',
      title: 'Auto-Mix Overlap Duration',
      description: `Blend overlap length between tracks (${settings['playback.automixOverlapSec']}s)`,
      keywords: 'automix overlap duration seconds crossfade',
      control: (
        <input
          type="range"
          min="2"
          max="12"
          step="1"
          value={settings['playback.automixOverlapSec']}
          onChange={(e) =>
            handleUpdate({ 'playback.automixOverlapSec': parseInt(e.target.value, 10) || 6 })
          }
          className="w-32 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'automixAvoidVocalOverlap',
      tab: 'playback',
      title: 'Avoid Vocal Clashes in Auto-Mix',
      description: 'Prefer instrumental outro windows when scheduling smart transitions',
      keywords: 'automix vocal overlap clash outro downbeat',
      control: (
        <input
          type="checkbox"
          checked={settings['playback.automixAvoidVocalOverlap']}
          onChange={(e) => handleUpdate({ 'playback.automixAvoidVocalOverlap': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'peakLimiter',
      tab: 'playback',
      title: 'Lookahead Peak Limiter',
      description: 'Dynamic headroom limiter ceiling (0.985 FS)',
      keywords: 'limiter clipping headroom',
      control: (
        <input
          type="checkbox"
          checked={settings['playback.peakLimiterEnabled']}
          onChange={(e) => handleUpdate({ 'playback.peakLimiterEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'replayGain',
      tab: 'playback',
      title: 'ReplayGain Normalization',
      description: 'Normalize playback loudness per track or album',
      keywords: 'replaygain loudness volume normalize',
      control: (
        <select
          value={settings['playback.replayGainMode']}
          onChange={(e) => handleUpdate({ 'playback.replayGainMode': e.target.value as any })}
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          <option value="off">Off</option>
          <option value="track">Track</option>
          <option value="album">Album</option>
        </select>
      ),
    },
    {
      id: 'streamingQuality',
      tab: 'playback',
      title: 'Streaming Quality Target',
      description: 'Preferred codec and bitrate',
      keywords: 'bitrate quality flac opus aac',
      control: (
        <select
          value={settings['playback.preferredStreamingBitrate']}
          onChange={(e) =>
            handleUpdate({ 'playback.preferredStreamingBitrate': e.target.value as any })
          }
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          <option value="auto">Auto Adaptive</option>
          <option value="standard">Standard (128kbps AAC)</option>
          <option value="high">High (160kbps Opus)</option>
          <option value="lossless">Hi-Res Lossless (FLAC)</option>
        </select>
      ),
    },

    // DSP
    {
      id: 'eqEnabled',
      tab: 'dsp',
      title: '10-Band Equalizer',
      description: 'Enable State-Variable Filter (SVF) parametric EQ',
      keywords: 'equalizer eq svf',
      control: (
        <input
          type="checkbox"
          checked={settings['dsp.equalizerEnabled']}
          onChange={(e) => {
            const enabled = e.target.checked;
            handleUpdate({ 'dsp.equalizerEnabled': enabled });
            usePlayerStore
              .getState()
              .setEqualizerBands(
                enabled ? settings['dsp.equalizerBands'] : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
              );
          }}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'eqPreset',
      tab: 'dsp',
      title: 'Equalizer Preset',
      description: 'Factory acoustic curves applied in real time',
      keywords: 'eq preset flat bass electronic rock vocal acoustic',
      control: (
        <select
          value={settings['dsp.equalizerPreset']}
          onChange={(e) => {
            const preset = e.target.value;
            const bands = FACTORY_EQ_PRESETS[preset] || FACTORY_EQ_PRESETS.Flat;
            handleUpdate({
              'dsp.equalizerPreset': preset,
              'dsp.equalizerBands': [...bands],
            });
            usePlayerStore.getState().setEqualizerBands([...bands]);
          }}
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          {Object.keys(FACTORY_EQ_PRESETS).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      ),
    },
    {
      id: 'spatialAudio',
      tab: 'dsp',
      title: 'Spatial Audio & Stereo Width',
      description: 'Mid/Side width expansion and crossfeed delay',
      keywords: 'spatial stereo width crossfeed',
      control: (
        <input
          type="checkbox"
          checked={settings['dsp.spatialAudioEnabled']}
          onChange={(e) => handleUpdate({ 'dsp.spatialAudioEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'autoEq',
      tab: 'dsp',
      title: 'AutoEQ Headphone Calibration',
      description: 'Apply Harman target curve for detected headphone',
      keywords: 'autoeq headphone harman calibration',
      control: (
        <input
          type="checkbox"
          checked={settings['dsp.autoEqEnabled']}
          onChange={(e) => handleUpdate({ 'dsp.autoEqEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'autoSwitchAutoEq',
      tab: 'dsp',
      title: 'Auto-Switch AutoEQ per Output Device',
      description: 'Automatically switch headphone EQ profiles when plugging in Bluetooth or USB DACs',
      keywords: 'autoeq device switch bluetooth usb dac output',
      control: (
        <input
          type="checkbox"
          checked={settings['dsp.autoSwitchAutoEq'] !== false}
          onChange={(e) =>
            handleUpdate({
              'dsp.autoSwitchAutoEq': e.target.checked,
              autoSwitchAutoEq: e.target.checked,
            })
          }
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },

    // Lyrics
    {
      id: 'lyricsEnabled',
      tab: 'lyrics',
      title: 'Lyrics Engine',
      description: 'Enable synchronized lyrics lookup and display',
      keywords: 'lyrics enable sync',
      control: (
        <input
          type="checkbox"
          checked={settings['lyrics.enabled']}
          onChange={(e) => handleUpdate({ 'lyrics.enabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'lyricsDisplayTier',
      tab: 'lyrics',
      title: 'Lyrics Display Mode',
      description: 'Three-tier quick switch between None (hidden), Plain text, and Synced karaoke lyrics',
      keywords: 'lyrics display tier none plain synced quick toggle',
      control: (
        <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] p-0.5">
          {LYRICS_DISPLAY_TIERS.map((tier) => {
            const active = (settings['lyrics.displayTier'] || 'synced') === tier;
            return (
              <button
                key={tier}
                type="button"
                onClick={() => handleUpdate({ 'lyrics.displayTier': tier as LyricsDisplayTier })}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast,white)]'
                    : 'text-[var(--color-primary)] hover:bg-white/5'
                }`}
              >
                {tier}
              </button>
            );
          })}
        </div>
      ),
    },
    {
      id: 'syllableSyncGlow',
      tab: 'lyrics',
      title: 'Syllable Sync Glow (GPU Bloom)',
      description: 'Sub-second word highlight with 0.62 alpha halo',
      keywords: 'syllable glow bloom lyrics',
      control: (
        <input
          type="checkbox"
          checked={settings['lyrics.syllableSyncGlow']}
          onChange={(e) => handleUpdate({ 'lyrics.syllableSyncGlow': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'autoSyncOnStart',
      tab: 'lyrics',
      title: 'Auto-Sync Lyrics on Track Start',
      description: 'Automatically align synced LRC timestamps to vocal acoustics on playback start',
      keywords: 'lyrics autosync align vocal drift offset',
      control: (
        <input
          type="checkbox"
          checked={settings['lyrics.autoSyncOnStart']}
          onChange={(e) => handleUpdate({ 'lyrics.autoSyncOnStart': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'romanization',
      tab: 'lyrics',
      title: 'Romanization Support',
      description: 'Pronunciation guides for CJK / non-Latin lyrics',
      keywords: 'romanization cjk pronunciation',
      control: (
        <input
          type="checkbox"
          checked={settings['lyrics.romanizationEnabled']}
          onChange={(e) => handleUpdate({ 'lyrics.romanizationEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'translationEnabled',
      tab: 'lyrics',
      title: 'Lyrics Translation',
      description: 'Show English translations for non-Latin and foreign lyrics when available',
      keywords: 'lyrics translation english non-latin subtitles',
      control: (
        <input
          type="checkbox"
          checked={Boolean(settings['lyrics.translationEnabled'])}
          onChange={(e) => handleUpdate({ 'lyrics.translationEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'lyricsScriptMode',
      tab: 'lyrics',
      title: 'Lyrics Script',
      description: 'Choose original script, romanization, and translation display across Classic & Visualizer views',
      keywords: 'lyrics script romanized original translation mode',
      control: (
        <select
          value={vizConfig.scriptMode ?? settings['lyrics.scriptMode'] ?? 'auto'}
          onChange={(e) =>
            handleUpdate({ 'lyrics.scriptMode': e.target.value as LyricsScriptMode })
          }
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          <option value="auto">Auto (Romanize for Code)</option>
          <option value="original">Original</option>
          <option value="romanized">Romanized</option>
          <option value="romanized_translation">Romanized + Translation</option>
          <option value="original_translation">Original + Translation</option>
        </select>
      ),
    },
    {
      id: 'rtlSupport',
      tab: 'lyrics',
      title: 'Auto RTL Detection',
      description: 'Arabic / Hebrew right-to-left layout with Vazirmatn font',
      keywords: 'rtl arabic hebrew',
      control: (
        <input
          type="checkbox"
          checked={settings['lyrics.rtlSupport']}
          onChange={(e) => handleUpdate({ 'lyrics.rtlSupport': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'lyricsFontSize',
      tab: 'lyrics',
      title: 'Lyrics Font Size',
      description: `Base font size (${settings['lyrics.fontSize']}px)`,
      keywords: 'lyrics font size',
      control: (
        <input
          type="range"
          min="16"
          max="36"
          step="2"
          value={settings['lyrics.fontSize']}
          onChange={(e) => handleUpdate({ 'lyrics.fontSize': parseInt(e.target.value, 10) })}
          className="w-32 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'lyricsAlignment',
      tab: 'lyrics',
      title: 'Lyric Justification',
      description: 'Align lyrics left or centered in Now Playing & Visualizer stages',
      keywords: 'lyrics alignment centered left justification',
      control: (
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'center', label: 'Centered' },
              { id: 'left', label: 'Left' },
            ] as const
          ).map((opt) => {
            const active = (vizConfig.textAlign ?? settings.lyricsAlignment) === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setTextAlign(opt.id);
                  handleUpdate({
                    lyricsAlignment: opt.id,
                    'lyrics.alignment': opt.id,
                  });
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-accent)] text-white border-transparent'
                    : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      ),
    },
    {
      id: 'visualizerStyle',
      tab: 'lyrics',
      title: 'Visualizer Style',
      description: activeVizStyle.description,
      keywords: 'visualizer style theme 14 styles kinetic motion native',
      control: (
        <select
          value={vizConfig.styleId}
          onChange={(e) => {
            setStyleId(e.target.value as VisualStyleId);
            flashSaved();
          }}
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          {(
            [
              { id: 'kinetic', label: 'Kinetic Type' },
              { id: 'motion', label: 'Motion Scenes' },
              { id: 'native', label: 'Native Phone UI' },
            ] as const
          ).map((group) => (
            <optgroup key={group.id} label={group.label}>
              {VISUAL_STYLE_DEFINITIONS.filter((s) => s.category === group.id).map((style) => (
                <option key={style.id} value={style.id}>
                  {style.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      ),
    },
    ...(activeVizStyle.variations.length > 1
      ? [
          {
            id: 'visualizerVariation',
            tab: 'lyrics' as SettingsTab,
            title: `${activeVizStyle.label} Variation`,
            description: 'Select visual preset variation for the active visualizer style',
            keywords: 'visualizer variation preset substyle',
            control: (
              <div className="flex flex-wrap justify-end gap-1 max-w-xs">
                {activeVizStyle.variations.map((v) => {
                  const active = activeVizVariationId === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      title={v.description}
                      onClick={() => {
                        setStyleVariation(activeVizStyle.id, v.id);
                        flashSaved();
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--color-accent)] text-white border-transparent'
                          : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
                      }`}
                    >
                      {v.label}
                    </button>
                  );
                })}
              </div>
            ),
          },
        ]
      : []),
    {
      id: 'visualizerTypographyScale',
      tab: 'lyrics',
      title: 'Visualizer Typography Scale',
      description: `Scale factor (${vizConfig.fontSizeScale.toFixed(2)}x)`,
      keywords: 'visualizer typography text size scale',
      control: (
        <input
          type="range"
          min={MIN_FONT_SIZE_SCALE}
          max={MAX_FONT_SIZE_SCALE}
          step="0.05"
          value={vizConfig.fontSizeScale}
          onChange={(e) => {
            setFontSizeScale(parseFloat(e.target.value));
            flashSaved();
          }}
          className="w-32 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'visualizerMotionIntensity',
      tab: 'lyrics',
      title: 'Visualizer Motion Intensity',
      description: 'Control animation amplitude and camera dynamics',
      keywords: 'visualizer motion intensity subtle normal vivid',
      control: (
        <div className="flex items-center gap-1">
          {(['subtle', 'normal', 'vivid'] as MotionIntensity[]).map((opt) => {
            const active = (vizConfig.motionIntensity || 'normal') === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  setMotionIntensity(opt);
                  flashSaved();
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium capitalize border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-accent)] text-white border-transparent'
                    : 'bg-[var(--color-surface-variant)] text-[var(--color-primary)] border-[var(--color-outline)] hover:border-[var(--color-accent)]'
                }`}
              >
                {opt}
              </button>
            );
          })}
        </div>
      ),
    },
    {
      id: 'visualizerAudioReactive',
      tab: 'lyrics',
      title: 'Visualizer Audio Reactivity',
      description: 'Drive visualizer motion and pulse from live FFT audio energy',
      keywords: 'visualizer audio reactive fft beat',
      control: (
        <input
          type="checkbox"
          checked={vizConfig.audioReactive}
          onChange={(e) => {
            setAudioReactive(e.target.checked);
            flashSaved();
          }}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'visualizerBeatCameraThump',
      tab: 'lyrics',
      title: 'Beat Camera Thump',
      description: 'Spring-damped compositor camera impulse synced to neural downbeats & bass kicks across all themes',
      keywords: 'visualizer beat camera thump kick punch zoom pulse',
      control: (
        <input
          type="checkbox"
          checked={vizConfig.beatCameraThump ?? true}
          onChange={(e) => {
            setBeatCameraThump(e.target.checked);
            flashSaved();
          }}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'visualizerIosKineticZoom',
      tab: 'lyrics',
      title: 'iOS Kinetic Messages Zoom',
      description: `Close-up camera zoom factor for Kinetic Messages (${(vizConfig.iosKineticZoom ?? 1.45).toFixed(2)}x)`,
      keywords: 'ios kinetic messages zoom scale macro bubble',
      control: (
        <input
          type="range"
          min={MIN_IOS_KINETIC_ZOOM}
          max={MAX_IOS_KINETIC_ZOOM}
          step="0.05"
          value={vizConfig.iosKineticZoom ?? 1.45}
          onChange={(e) => {
            setIosKineticZoom(parseFloat(e.target.value));
            flashSaved();
          }}
          className="w-32 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'visualizerBackgroundOpacity',
      tab: 'lyrics',
      title: 'Visualizer Background Opacity',
      description: `Backdrop opacity (${Math.round((vizConfig.backgroundOpacity ?? 0.95) * 100)}%)`,
      keywords: 'visualizer background opacity',
      control: (
        <input
          type="range"
          min={MIN_BACKGROUND_OPACITY}
          max={MAX_BACKGROUND_OPACITY}
          step="0.05"
          value={vizConfig.backgroundOpacity ?? 0.95}
          onChange={(e) => {
            setBackgroundOpacity(parseFloat(e.target.value));
            flashSaved();
          }}
          className="w-32 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'visualizerVignetteStrength',
      tab: 'lyrics',
      title: 'Visualizer Vignette Strength',
      description: `Edge vignette intensity (${Math.round((vizConfig.vignetteStrength ?? 0.55) * 100)}%)`,
      keywords: 'visualizer vignette strength edge darkness',
      control: (
        <input
          type="range"
          min={MIN_VIGNETTE_STRENGTH}
          max={MAX_VIGNETTE_STRENGTH}
          step="0.05"
          value={vizConfig.vignetteStrength ?? 0.55}
          onChange={(e) => {
            setVignetteStrength(parseFloat(e.target.value));
            flashSaved();
          }}
          className="w-32 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'visualizerOklchMatch',
      tab: 'lyrics',
      title: 'Album-Art OKLCH Color Match',
      description: 'Adapt visualizer palette dynamically to the playing album artwork',
      keywords: 'visualizer oklch color match album art',
      control: (
        <input
          type="checkbox"
          checked={vizConfig.albumArtColorMatch}
          onChange={(e) => {
            setAlbumArtColorMatch(e.target.checked);
            flashSaved();
          }}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },

    // Storage
    {
      id: 'localFolders',
      tab: 'storage',
      title: 'Local Music Folders',
      description: 'Directories scanned for FLAC, MP3, WAV, and M4A tracks',
      keywords: 'local folder browse music directory scan',
      control: (
        <button
          type="button"
          onClick={handleBrowseFolder}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-semibold hover:brightness-110 transition-all cursor-pointer"
        >
          <FolderOpen size={14} />
          <span>Browse...</span>
        </button>
      ),
    },
    {
      id: 'watchLocalFolders',
      tab: 'storage',
      title: 'Watch Local Folders',
      description: 'Auto-scan directories for FLAC, MP3, WAV files',
      keywords: 'watch scan folders',
      control: (
        <input
          type="checkbox"
          checked={settings['storage.watchLocalFolders']}
          onChange={(e) => handleUpdate({ 'storage.watchLocalFolders': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'parseId3Tags',
      tab: 'storage',
      title: 'Parse ID3 Tags',
      description: 'Extract embedded artwork, title, artist, album metadata',
      keywords: 'id3 tags metadata artwork',
      control: (
        <input
          type="checkbox"
          checked={settings['storage.parseId3Tags']}
          onChange={(e) => handleUpdate({ 'storage.parseId3Tags': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'cacheSizeLimit',
      tab: 'storage',
      title: 'Offline Disk Cache Limit (GB)',
      description: `LRU cap for auto-cached streams (${Math.max(1, Math.min(50, Math.round((settings['storage.cacheSizeLimitMb'] || 5120) / 1024)))} GB — pinned tracks are never evicted)`,
      keywords: 'cache size limit storage offline pinned lru gb',
      control: (() => {
        const limitGb = Math.max(
          1,
          Math.min(50, Math.round((settings['storage.cacheSizeLimitMb'] || 5120) / 1024))
        );
        return (
          <div className="flex items-center gap-2.5">
            <input
              type="range"
              min={1}
              max={50}
              step={1}
              value={limitGb}
              onChange={(e) => {
                const gb = Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 5));
                void handleUpdate({ 'storage.cacheSizeLimitMb': gb * 1024 });
                void setOfflineLimitGb(gb);
              }}
              className="w-28 accent-[var(--color-accent)] cursor-pointer"
            />
            <span className="w-11 text-right font-mono text-xs font-semibold">{limitGb} GB</span>
          </div>
        );
      })(),
    },
    {
      id: 'resetReplayData',
      tab: 'storage',
      title: 'Reset Replay & Listening Data',
      description: 'Clear all recorded listening history and monthly Replay stats',
      keywords: 'reset replay listening history clear stats',
      control: (
        <button
          type="button"
          onClick={handleResetReplay}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-red-300 hover:bg-red-500/30 text-xs font-semibold transition-colors cursor-pointer"
        >
          <Trash2 size={13} />
          <span>{replayResetNotice ? 'Replay Data Cleared' : 'Reset Replay & Listening Data'}</span>
        </button>
      ),
    },

    // Accounts
    {
      id: 'accountYtMusic',
      tab: 'accounts',
      title: 'YouTube Music',
      description: authStatus.ytmusic.connected
        ? `Connected${authStatus.ytmusic.displayName ? ` as ${authStatus.ytmusic.displayName}` : ''} • Library & personalized feed sync active`
        : 'Sign in to sync your YouTube Music library and personalized feed',
      keywords: 'youtube music account login sign in',
      control: (
        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              authStatus.ytmusic.connected
                ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                : 'bg-white/10 text-[var(--color-on-surface-variant)]'
            }`}
          >
            {authStatus.ytmusic.connected ? 'Connected' : 'Not Connected'}
          </span>
          {authStatus.ytmusic.connected ? (
            <button
              type="button"
              disabled={authBusy === 'ytmusic'}
              onClick={() => handleAccountLogout('ytmusic')}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              disabled={authBusy === 'ytmusic'}
              onClick={() => handleAccountLogin('ytmusic')}
              className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-semibold hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
            >
              {authBusy === 'ytmusic' ? 'Signing in...' : 'Sign In'}
            </button>
          )}
        </div>
      ),
    },
    {
      id: 'accountSpotify',
      tab: 'accounts',
      title: 'Spotify',
      description: authStatus.spotify.connected
        ? `Connected${authStatus.spotify.displayName ? ` as ${authStatus.spotify.displayName}` : ''} • Playlist & canvas integration active`
        : 'Sign in to enable Spotify playlist import and canvas integration',
      keywords: 'spotify account login sign in playlist canvas',
      control: (
        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              authStatus.spotify.connected
                ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                : 'bg-white/10 text-[var(--color-on-surface-variant)]'
            }`}
          >
            {authStatus.spotify.connected ? 'Connected' : 'Not Connected'}
          </span>
          {authStatus.spotify.connected ? (
            <button
              type="button"
              disabled={authBusy === 'spotify'}
              onClick={() => handleAccountLogout('spotify')}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              disabled={authBusy === 'spotify'}
              onClick={() => handleAccountLogin('spotify')}
              className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-semibold hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
            >
              {authBusy === 'spotify' ? 'Signing in...' : 'Sign In'}
            </button>
          )}
        </div>
      ),
    },

    // Integrations
    {
      id: 'discordRpc',
      tab: 'integrations',
      title: 'Discord Rich Presence (RPC)',
      description: 'Show currently playing track, quality badge, and buttons on your Discord profile',
      keywords: 'discord rpc presence status rich',
      control: (
        <div className="flex items-center gap-2.5">
          <span
            data-testid="discord-rpc-status-badge"
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              !settings['scrobble.discordRpcEnabled']
                ? 'bg-white/10 text-[var(--color-on-surface-variant)]'
                : discordStatus?.connected || discordStatus?.status === 'CONNECTED'
                ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                : discordStatus?.status === 'CONNECTING'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                : 'bg-white/10 text-[var(--color-on-surface-variant)]'
            }`}
          >
            {!settings['scrobble.discordRpcEnabled']
              ? 'Disabled'
              : discordStatus?.connected || discordStatus?.status === 'CONNECTED'
              ? 'Connected'
              : discordStatus?.status === 'CONNECTING'
              ? 'Connecting'
              : 'Disconnected'}
          </span>
          <input
            type="checkbox"
            checked={Boolean(settings['scrobble.discordRpcEnabled'])}
            onChange={(e) => handleUpdate({ 'scrobble.discordRpcEnabled': e.target.checked })}
            className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
          />
        </div>
      ),
    },
    {
      id: 'discordDisplayFormat',
      tab: 'integrations',
      title: 'Discord Status Display Format',
      description: 'Choose what appears as your primary Listening status text in Discord',
      keywords: 'discord display format song waveform artist title',
      control: (
        <select
          value={settings['scrobble.discordDisplayFormat'] || 'song_on_waveform'}
          onChange={(e) =>
            handleUpdate({
              'scrobble.discordDisplayFormat': e.target.value as DiscordDisplayFormat,
            })
          }
          className="px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs text-[var(--color-primary)]"
        >
          <option value="song_on_waveform">Song on WaveForm</option>
          <option value="song_title">Song Title Only</option>
          <option value="artist">Artist Name</option>
          <option value="waveform">WaveForm</option>
        </select>
      ),
    },
    {
      id: 'discordShowQualityAndButtons',
      tab: 'integrations',
      title: 'Discord Quality Badge & Buttons',
      description: 'Display stream quality indicator (Hi-Res/Lossless) and quick-link buttons in Discord',
      keywords: 'discord quality badge buttons lossless',
      control: (
        <input
          type="checkbox"
          checked={settings['scrobble.discordShowQualityAndButtons'] !== false}
          onChange={(e) =>
            handleUpdate({ 'scrobble.discordShowQualityAndButtons': e.target.checked })
          }
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'discordShowTimeRemaining',
      tab: 'integrations',
      title: 'Discord Playback Time Remaining',
      description: 'Display live elapsed and remaining progress bar on your Discord profile',
      keywords: 'discord time remaining timestamp progress',
      control: (
        <input
          type="checkbox"
          checked={settings['scrobble.discordShowTimeRemaining'] !== false}
          onChange={(e) =>
            handleUpdate({ 'scrobble.discordShowTimeRemaining': e.target.checked })
          }
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'discordShowAlbumArt',
      tab: 'integrations',
      title: 'Discord Album Artwork',
      description: 'Show album cover artwork in Discord Rich Presence',
      keywords: 'discord album artwork cover image',
      control: (
        <input
          type="checkbox"
          checked={settings['scrobble.discordShowAlbumArt'] !== false}
          onChange={(e) => handleUpdate({ 'scrobble.discordShowAlbumArt': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'discordClientId',
      tab: 'integrations',
      title: 'Discord Application Client ID',
      description: 'Discord Developer Portal application ID used for Rich Presence IPC handshake',
      keywords: 'discord client id application rpc',
      control: (
        <input
          type="text"
          value={settings['scrobble.discordClientId'] ?? '1574112665163530280'}
          onChange={(e) => handleUpdate({ 'scrobble.discordClientId': e.target.value })}
          placeholder="1574112665163530280"
          className="w-44 px-2.5 py-1 rounded bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs font-mono"
        />
      ),
    },
    {
      id: 'lastFm',
      tab: 'integrations',
      title: 'Last.fm Scrobbling',
      description: 'Log listening history to Last.fm',
      keywords: 'lastfm scrobble',
      control: (
        <input
          type="checkbox"
          checked={settings['scrobble.lastFmEnabled']}
          onChange={(e) => handleUpdate({ 'scrobble.lastFmEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'listenBrainz',
      tab: 'integrations',
      title: 'ListenBrainz Scrobbling',
      description: 'Submit plays to ListenBrainz',
      keywords: 'listenbrainz scrobble',
      control: (
        <input
          type="checkbox"
          checked={settings['scrobble.listenBrainzEnabled']}
          onChange={(e) => handleUpdate({ 'scrobble.listenBrainzEnabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'listenTogether',
      tab: 'integrations',
      title: 'Listen Together Party Client',
      description: 'Real-time synchronized listening rooms with friends',
      keywords: 'listen together party nickname',
      control: (
        <input
          type="text"
          value={settings['listenTogether.nickname']}
          onChange={(e) => handleUpdate({ 'listenTogether.nickname': e.target.value })}
          placeholder="Your nickname"
          className="w-36 px-2.5 py-1 rounded bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs"
        />
      ),
    },
    {
      id: 'listenTogetherServerUrl',
      tab: 'integrations',
      title: 'Listen Together Relay URL',
      description: 'Custom WebSocket relay endpoint for Listen Together rooms',
      keywords: 'listen together party relay url websocket server',
      control: (
        <input
          type="text"
          value={settings['listenTogether.serverUrl'] ?? ''}
          onChange={(e) => handleUpdate({ 'listenTogether.serverUrl': e.target.value })}
          placeholder="wss://party.waveform.app/ws"
          className="w-52 px-2.5 py-1 rounded bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-xs font-mono"
        />
      ),
    },

    // Ergonomics
    {
      id: 'hardwareMediaKeys',
      tab: 'ergonomics',
      title: 'Hardware Media Keys',
      description: 'Capture keyboard Play/Pause, Next, Prev media buttons',
      keywords: 'media keys keyboard',
      control: (
        <input
          type="checkbox"
          checked={settings['ui.hardwareMediaKeys']}
          onChange={(e) => handleUpdate({ 'ui.hardwareMediaKeys': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'globalHotkeys',
      tab: 'ergonomics',
      title: 'Global Desktop Hotkeys',
      description: 'System-wide customizable keyboard shortcuts for playback, karaoke, visualizers & ambient window',
      keywords: 'global hotkeys shortcuts keyboard karaoke visualizer play pause',
      control: (
        <input
          type="checkbox"
          checked={settings['hotkeys.enabled'] !== false}
          onChange={(e) => handleUpdate({ 'hotkeys.enabled': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'minimizeToTray',
      tab: 'ergonomics',
      title: 'Minimize to System Tray',
      description: 'Keep music playing in background when minimized',
      keywords: 'tray minimize',
      control: (
        <input
          type="checkbox"
          checked={settings['ui.minimizeToTray']}
          onChange={(e) => handleUpdate({ 'ui.minimizeToTray': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'closeToTray',
      tab: 'ergonomics',
      title: 'Close to System Tray',
      description: 'Hide window to tray instead of quitting on close',
      keywords: 'tray close',
      control: (
        <input
          type="checkbox"
          checked={settings['ui.closeToTray']}
          onChange={(e) => handleUpdate({ 'ui.closeToTray': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'enable3dCoverFlow',
      tab: 'ergonomics',
      title: '3D Album Cover Flow',
      description: 'Enable interactive CSS 3D perspective album browser',
      keywords: '3d cover flow',
      control: (
        <input
          type="checkbox"
          checked={settings['ui.enable3dCoverFlow']}
          onChange={(e) => handleUpdate({ 'ui.enable3dCoverFlow': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },
    {
      id: 'enableCanvasVideo',
      tab: 'ergonomics',
      title: 'Canvas Video Loops',
      description: 'Show looping canvas visuals in Now Playing when available',
      keywords: 'canvas video loop',
      control: (
        <input
          type="checkbox"
          checked={settings['ui.enableCanvasVideo']}
          onChange={(e) => handleUpdate({ 'ui.enableCanvasVideo': e.target.checked })}
          className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer"
        />
      ),
    },

    // App Updates
    {
      id: 'includeBetaUpdates',
      tab: 'updates',
      title: 'Include Beta Releases',
      description: (() => {
        const onPrereleaseBuild = isEffectiveBetaUpdatesEnabled(false, updateState.currentVersion);
        return onPrereleaseBuild
          ? `Automatically enabled while running pre-release v${updateState.currentVersion}`
          : 'Opt in to pre-release beta builds from GitHub Releases';
      })(),
      keywords: 'update beta prerelease channel early access release',
      control: (() => {
        const onPrereleaseBuild = isEffectiveBetaUpdatesEnabled(false, updateState.currentVersion);
        const isChecked = isEffectiveBetaUpdatesEnabled(
          Boolean(settings['updates.includeBetaUpdates']),
          updateState.currentVersion
        );
        return (
          <div className="flex items-center gap-2">
            {isChecked && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 border border-amber-400/40 text-amber-300">
                BETA
              </span>
            )}
            <input
              type="checkbox"
              aria-label="Include Beta Releases"
              checked={isChecked}
              disabled={onPrereleaseBuild}
              onChange={(e) => {
                void setIncludeBetaUpdates(e.target.checked).then(flashSaved);
              }}
              className="w-4 h-4 accent-[var(--color-accent)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            />
          </div>
        );
      })(),
    },
    {
      id: 'appUpdates',
      tab: 'updates',
      title: 'WaveForm Desktop Updates',
      description: `Current version v${updateState.currentVersion} • Verify and install GitHub releases in one click`,
      keywords: 'update version release check download installer sha256',
      control: (
        <button
          type="button"
          disabled={
            updateState.status === 'checking' ||
            updateState.status === 'downloading' ||
            updateState.status === 'verifying' ||
            updateState.status === 'installing'
          }
          onClick={() => void checkForUpdates()}
          className="spring-press liquid-glass-pill inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-[var(--color-primary)] hover:text-white disabled:opacity-50 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          {updateState.status === 'checking' ? (
            <Loader2 size={13} className="animate-spin text-[var(--color-accent)]" />
          ) : (
            <RefreshCw size={13} className="text-[var(--color-accent)]" />
          )}
          <span>{updateState.status === 'checking' ? 'Checking...' : 'Check for Updates'}</span>
        </button>
      ),
    },
  ];

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const visibleEntries = trimmedQuery
    ? entries.filter((entry) =>
        `${entry.title} ${entry.description} ${entry.keywords || ''} ${entry.tab}`
          .toLowerCase()
          .includes(trimmedQuery)
      )
    : entries.filter((entry) => entry.tab === activeTab);

  const activeTabLabel =
    navTabs.find((t) => t.id === activeTab)?.label || 'Preferences';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/70 backdrop-blur-md animate-in fade-in duration-150">
      <div
        onClick={(e) => e.stopPropagation()}
        className="liquid-glass-capsule w-full max-w-4xl h-[680px] rounded-3xl flex flex-col overflow-hidden text-[var(--color-primary)] animate-in zoom-in-95 duration-150"
      >
        {/* Modal Top Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <Sliders size={20} className="text-[var(--color-accent)]" />
            <div>
              <h2 className="text-base font-bold">Preferences</h2>
              <p className="text-xs text-[var(--color-on-surface-variant)]">
                Customize audio DSP, themes, accounts, and desktop interaction
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {savedNotice && (
              <span className="flex items-center gap-1 text-xs text-green-400 animate-in fade-in">
                <Check size={14} /> Saved
              </span>
            )}

            <button
              onClick={() => resetToDefaults()}
              title="Reset all settings to defaults"
              className="spring-press liquid-glass-pill flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs text-[var(--color-on-surface-variant)] hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Reset Defaults</span>
            </button>

            <button
              onClick={onClose}
              className="spring-press liquid-glass-pill p-1.5 rounded-full text-[var(--color-on-surface-variant)] hover:text-white transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Modal Content Body: Left Tab Sidebar + Right Settings Panel */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Subsystem Navigation */}
          <div className="w-56 p-3 space-y-1 border-r border-white/10 flex flex-col">
            <div className="relative mb-2">
              <Search
                size={14}
                className="absolute left-3 top-2.5 text-[var(--color-on-surface-variant)]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search settings..."
                className="liquid-glass w-full pl-8 pr-3 py-1.5 rounded-full text-xs text-[var(--color-primary)] placeholder-[var(--color-on-surface-variant)] focus:outline-none focus:border-[var(--color-accent)]"
              />
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto">
              {navTabs.map((tab) => {
                const isActive = !trimmedQuery && activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setSearchQuery('');
                      setActiveTab(tab.id);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      isActive
                        ? 'liquid-glass-pill text-[var(--color-accent)]'
                        : 'text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] hover:bg-white/5'
                    }`}
                  >
                    <span>{tab.icon}</span>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Settings Details Container */}
          <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-black/20">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--color-accent)]">
              {trimmedQuery ? `Search Results (${visibleEntries.length})` : activeTabLabel}
            </h3>

            {visibleEntries.length === 0 ? (
              <div className="p-6 rounded-xl bg-[var(--color-surface)] border border-[var(--color-outline)] text-xs text-[var(--color-on-surface-variant)]">
                No settings match "{searchQuery}".
              </div>
            ) : (
              visibleEntries.map((entry) => (
                <div key={entry.id} className="space-y-2">
                  {entry.id === 'audioEngineBackend' && !trimmedQuery && (
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-on-surface-variant)] pt-0.5">
                      Audio Engine
                    </div>
                  )}
                  {entry.id === 'crossfade' && !trimmedQuery && (
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-on-surface-variant)] pt-2">
                      Playback &amp; Transitions
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[var(--color-surface)] border border-[var(--color-outline)]">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold flex items-center gap-2">
                        <span>{entry.title}</span>
                        {trimmedQuery && (
                          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-normal text-[var(--color-on-surface-variant)]">
                            {entry.tab}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--color-on-surface-variant)]">
                        {entry.description}
                      </div>
                    </div>
                    <div className="shrink-0">{entry.control}</div>
                  </div>

                  {entry.id === 'autoSwitchAutoEq' && (
                    <div className="p-3.5 rounded-xl bg-[var(--color-surface-variant)]/50 border border-[var(--color-outline)] space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Audio Output Device for AutoEQ Binding"
                          value={selectedOutputDeviceId}
                          onChange={(e) => {
                            const devId = e.target.value;
                            setSelectedOutputDeviceId(devId);
                            const dev = audioOutputDevices.find((d) => d.deviceId === devId);
                            if (audioEngine && dev) {
                              void audioEngine.setOutputDevice(dev.deviceId, dev.label);
                            }
                          }}
                          className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-outline)] text-[11px]"
                        >
                          {(audioOutputDevices.length > 0
                            ? audioOutputDevices
                            : [
                                {
                                  deviceId: 'default',
                                  label: audioEngine?.currentOutputDeviceLabel || 'System Default Output',
                                },
                              ]
                          ).map((dev) => (
                            <option key={dev.deviceId} value={dev.deviceId}>
                              {dev.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={
                            !(activeAutoEqProfile?.name || settings['dsp.autoEqSelectedProfile'])
                          }
                          onClick={() => {
                            const profileName =
                              activeAutoEqProfile?.name || settings['dsp.autoEqSelectedProfile'] || '';
                            if (!profileName) return;
                            const profileId = activeAutoEqProfile?.id || profileName;
                            const devObj =
                              audioOutputDevices.find((d) => d.deviceId === selectedOutputDeviceId) || {
                                deviceId: audioEngine?.currentOutputDeviceId || 'default',
                                label:
                                  audioEngine?.currentOutputDeviceLabel || 'System Default Output',
                              };
                            const key = normalizeAudioDeviceKey(devObj);
                            void rememberDeviceAutoEq(key, {
                              profileId,
                              name: profileName,
                              preampDb: activeAutoEqProfile?.preampGainDb,
                            });
                            showStatusToast(`Remembered ${profileName} for ${devObj.label}`);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)]/20 hover:bg-[var(--color-accent)]/30 disabled:opacity-40 border border-[var(--color-accent)]/40 text-[11px] font-semibold cursor-pointer shrink-0"
                        >
                          Remember for current output device
                        </button>
                      </div>
                      {Object.keys(settings['dsp.deviceAutoEqProfiles'] || {}).length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {Object.entries(settings['dsp.deviceAutoEqProfiles'] || {}).map(
                            ([devKey, binding]) => (
                              <span
                                key={devKey}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[10px]"
                              >
                                <span className="font-semibold text-[var(--color-accent)]">
                                  {devKey}
                                </span>
                                <span className="opacity-50">→</span>
                                <span>{binding.name}</span>
                                <button
                                  type="button"
                                  onClick={() => void forgetDeviceAutoEq(devKey)}
                                  className="hover:text-rose-400 cursor-pointer ml-0.5"
                                >
                                  ×
                                </button>
                              </span>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {entry.id === 'lastFm' && (
                    <div className="p-3.5 rounded-xl bg-[var(--color-surface-variant)]/50 border border-[var(--color-outline)] space-y-2.5 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={settings['scrobble.lastFmApiKey'] || ''}
                          onChange={(e) => handleUpdate({ 'scrobble.lastFmApiKey': e.target.value })}
                          placeholder="Last.fm API Key"
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-outline)] text-[11px] font-mono"
                        />
                        <input
                          type="password"
                          value={settings['scrobble.lastFmApiSecret'] || ''}
                          onChange={(e) => handleUpdate({ 'scrobble.lastFmApiSecret': e.target.value })}
                          placeholder="Last.fm API Secret"
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-outline)] text-[11px] font-mono"
                        />
                        <input
                          type="password"
                          value={settings['scrobble.lastFmSessionKey'] || ''}
                          onChange={(e) => handleUpdate({ 'scrobble.lastFmSessionKey': e.target.value })}
                          placeholder="Session Key (sk)"
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-outline)] text-[11px] font-mono"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-[var(--color-on-surface-variant)]">
                          {lfmTestResult ||
                            (settings['scrobble.lastFmUsername']
                              ? `Connected as ${settings['scrobble.lastFmUsername']}`
                              : 'Requires API Key, API Secret, and authorized Session Key')}
                        </span>
                        <button
                          type="button"
                          disabled={scrobbleBusy === 'lfm'}
                          onClick={async () => {
                            if (!hasPlatformBridge('scrobbleTestLastFm')) return;
                            setScrobbleBusy('lfm');
                            try {
                              const res = await getPlatformBridge().scrobbleTestLastFm({
                                lastFmApiKey: settings['scrobble.lastFmApiKey'] || '',
                                lastFmApiSecret: settings['scrobble.lastFmApiSecret'] || '',
                                lastFmSessionKey: settings['scrobble.lastFmSessionKey'] || '',
                              });
                              if (res?.valid) {
                                if (res.userName) {
                                  await handleUpdate({ 'scrobble.lastFmUsername': res.userName });
                                }
                                setLfmTestResult(
                                  res.userName ? `Verified (${res.userName})` : 'Last.fm credentials valid'
                                );
                              } else {
                                setLfmTestResult(res?.error || 'Validation failed');
                              }
                            } finally {
                              setScrobbleBusy(null);
                            }
                          }}
                          className="px-3 py-1 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-semibold cursor-pointer"
                        >
                          {scrobbleBusy === 'lfm' ? 'Testing...' : 'Test Connection'}
                        </button>
                      </div>
                    </div>
                  )}

                  {entry.id === 'listenBrainz' && (
                    <div className="p-3.5 rounded-xl bg-[var(--color-surface-variant)]/50 border border-[var(--color-outline)] space-y-2.5 text-xs">
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <input
                          type="password"
                          value={settings['scrobble.listenBrainzToken'] || ''}
                          onChange={(e) =>
                            handleUpdate({ 'scrobble.listenBrainzToken': e.target.value })
                          }
                          placeholder="ListenBrainz User Token (from listenbrainz.org/settings)"
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-outline)] text-[11px] font-mono"
                        />
                        <button
                          type="button"
                          disabled={scrobbleBusy === 'lb'}
                          onClick={async () => {
                            if (!hasPlatformBridge('scrobbleValidateListenBrainz')) return;
                            setScrobbleBusy('lb');
                            try {
                              const res = await getPlatformBridge().scrobbleValidateListenBrainz(settings['scrobble.listenBrainzToken'] || '');
                              setLbTestResult(
                                res?.valid
                                  ? `Valid token (${res.userName || 'connected'})`
                                  : res?.error || 'Invalid token'
                              );
                            } finally {
                              setScrobbleBusy(null);
                            }
                          }}
                          className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-semibold cursor-pointer shrink-0"
                        >
                          {scrobbleBusy === 'lb' ? 'Validating...' : 'Test Token'}
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--color-on-surface-variant)]">
                        <span>
                          {lbTestResult ||
                            `Offline Retry Queue: ${scrobbleStatus.queueLength} pending${
                              scrobbleStatus.lastError ? ` · ${scrobbleStatus.lastError}` : ''
                            }`}
                        </span>
                        <button
                          type="button"
                          disabled={scrobbleBusy === 'flush' || scrobbleStatus.queueLength === 0}
                          onClick={async () => {
                            if (!hasPlatformBridge('scrobbleFlushQueue')) return;
                            setScrobbleBusy('flush');
                            try {
                              const res = await getPlatformBridge().scrobbleFlushQueue();
                              setScrobbleStatus((prev) => ({
                                ...prev,
                                queueLength: Number(res?.remaining) || 0,
                              }));
                              setLbTestResult(
                                `Queue flushed: ${res?.flushed || 0} sent, ${res?.remaining || 0} remaining`
                              );
                            } finally {
                              setScrobbleBusy(null);
                            }
                          }}
                          className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-45 text-[10px] font-semibold cursor-pointer"
                        >
                          Flush Queue ({scrobbleStatus.queueLength})
                        </button>
                      </div>
                    </div>
                  )}

                  {entry.id === 'globalHotkeys' && (
                    <div className="p-3.5 rounded-xl bg-[var(--color-surface-variant)]/50 border border-[var(--color-outline)] space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[var(--color-on-surface-variant)]">
                          {recordingHotkeyAction
                            ? 'Press any key combination now (Esc to cancel)...'
                            : settings['hotkeys.enabled'] === false
                              ? 'Global shortcuts disabled'
                              : 'Click a shortcut button to record a new key combination'}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            if (hasPlatformBridge('hotkeysResetDefaults')) {
                              const res = await getPlatformBridge().hotkeysResetDefaults();
                              if (res?.bindings) {
                                await handleUpdate({
                                  'hotkeys.enabled': true,
                                  'hotkeys.bindings': res.bindings,
                                });
                                setHotkeyStatus({
                                  enabled: true,
                                  bindings: res.bindings,
                                  conflicts: res.conflicts || {},
                                });
                                return;
                              }
                            }
                            await handleUpdate({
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
                            });
                          }}
                          className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-semibold cursor-pointer"
                        >
                          Reset Defaults
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {[
                          { id: 'playPause', label: 'Play / Pause' },
                          { id: 'nextTrack', label: 'Next Track' },
                          { id: 'prevTrack', label: 'Previous Track' },
                          { id: 'toggleKaraoke', label: 'Toggle Karaoke Mode' },
                          { id: 'cycleVisualizerTheme', label: 'Cycle Visualizer Theme' },
                          { id: 'jumpBack5s', label: 'Jump Back 5s' },
                          { id: 'toggleFullscreenAmbient', label: 'Toggle Fullscreen Ambient' },
                        ].map((act) => {
                          const currentAccel =
                            (settings['hotkeys.bindings'] &&
                              settings['hotkeys.bindings'][act.id]) ||
                            '';
                          const conflict = hotkeyStatus?.conflicts?.[act.id];
                          const isRecording = recordingHotkeyAction === act.id;
                          return (
                            <div
                              key={act.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-outline)]"
                            >
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold">{act.label}</div>
                                {conflict && (
                                  <div className="text-[10px] text-amber-300">{conflict}</div>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRecordingHotkeyAction(isRecording ? null : act.id)
                                  }
                                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] cursor-pointer ${
                                    isRecording
                                      ? 'bg-[#FA2D48] text-white'
                                      : 'bg-white/10 hover:bg-white/15 text-white'
                                  }`}
                                >
                                  {isRecording ? 'Recording...' : currentAccel || 'Unassigned'}
                                </button>
                                {currentAccel && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const prevB =
                                        settings['hotkeys.bindings'] &&
                                        typeof settings['hotkeys.bindings'] === 'object'
                                          ? settings['hotkeys.bindings']
                                          : {};
                                      void handleUpdate({
                                        'hotkeys.bindings': { ...prevB, [act.id]: '' },
                                      });
                                    }}
                                    className="px-2 py-1 rounded-md bg-white/5 hover:bg-red-500/20 text-[10px] text-white/70 hover:text-red-300 cursor-pointer"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {entry.id === 'cacheSizeLimit' && (() => {
                    const fmtBytes = (b: number) =>
                      b >= 1024 * 1024 * 1024
                        ? `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`
                        : `${(b / (1024 * 1024)).toFixed(1)} MB`;
                    const limitBytes = Math.max(1, offlineStats.limitBytes);
                    const pinnedPct = Math.min(100, (offlineStats.pinnedBytes / limitBytes) * 100);
                    const unpinnedPct = Math.min(
                      100 - pinnedPct,
                      (offlineStats.unpinnedBytes / limitBytes) * 100
                    );
                    return (
                      <div className="p-3.5 rounded-xl bg-[var(--color-surface-variant)]/50 border border-[var(--color-outline)] space-y-2.5 text-xs">
                        <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden flex">
                          <div
                            className="h-full bg-cyan-400 transition-all"
                            style={{ width: `${pinnedPct}%` }}
                            title="Pinned tracks"
                          />
                          <div
                            className="h-full bg-[var(--color-accent)] transition-all"
                            style={{ width: `${unpinnedPct}%` }}
                            title="Auto-cached streams"
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--color-on-surface-variant)]">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-cyan-400" />
                              Pinned: {fmtBytes(offlineStats.pinnedBytes)} ({offlineStats.pinnedCount})
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-[var(--color-accent)]" />
                              Auto-Cached: {fmtBytes(offlineStats.unpinnedBytes)} ({offlineStats.unpinnedCount})
                            </span>
                            <span>Limit: {offlineStats.limitGb} GB</span>
                          </div>
                          <button
                            type="button"
                            disabled={offlineStats.unpinnedCount === 0}
                            onClick={() => void clearUnpinnedOfflineCache()}
                            className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-45 text-[11px] font-semibold cursor-pointer"
                          >
                            Clear Unpinned Cache
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {entry.id === 'localFolders' &&
                    Array.isArray(settings['storage.localFolders']) &&
                    settings['storage.localFolders'].length > 0 && (
                      <div className="pl-3 space-y-1">
                        {settings['storage.localFolders'].map((folder) => (
                          <div
                            key={folder}
                            className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--color-surface-variant)] border border-[var(--color-outline)] text-[11px]"
                          >
                            <span className="truncate font-mono">{folder}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveFolder(folder)}
                              className="text-[var(--color-on-surface-variant)] hover:text-red-400 ml-2 cursor-pointer"
                              title="Remove folder"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                  {entry.id === 'appUpdates' && (
                    <div className="p-4 rounded-xl bg-[var(--color-surface)] border border-[var(--color-outline)] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-[var(--color-primary)] flex items-center gap-2">
                            <span>
                              {updateState.status === 'available'
                                ? `Update Available: v${updateState.latestVersion}`
                                : updateState.status === 'up-to-date'
                                  ? `You are up to date (v${updateState.currentVersion})`
                                  : updateState.status === 'checking'
                                    ? 'Checking GitHub Releases...'
                                    : updateState.status === 'downloading'
                                      ? `Downloading v${updateState.latestVersion || ''}...`
                                      : updateState.status === 'verifying'
                                        ? 'Verifying SHA-256 signature...'
                                        : updateState.status === 'installing'
                                          ? 'Installing update and relaunching...'
                                          : updateState.status === 'error'
                                            ? 'Update check encountered an error'
                                            : `Installed Version: v${updateState.currentVersion}`}
                            </span>
                            {updateState.status === 'available' &&
                              (updateState.isPrerelease ||
                                (typeof updateState.latestVersion === 'string' &&
                                  updateState.latestVersion.split('+')[0].includes('-'))) && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 border border-amber-400/40 text-amber-300">
                                  BETA
                                </span>
                              )}
                          </div>
                          <div className="text-[11px] text-[var(--color-on-surface-variant)]">
                            {updateState.error
                              ? updateState.error
                              : updateState.lastCheckedAt
                                ? `Last checked ${new Date(updateState.lastCheckedAt).toLocaleTimeString()}`
                                : 'Automatic cold-boot update checks run on launch'}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {updateState.releaseUrl && (
                            <button
                              type="button"
                              onClick={() => void openReleasePage()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] transition-colors cursor-pointer"
                            >
                              <ExternalLink size={11} />
                              <span>Release Notes</span>
                            </button>
                          )}

                          {(updateState.status === 'available' ||
                            updateState.status === 'downloading' ||
                            updateState.status === 'verifying' ||
                            updateState.status === 'installing') && (
                            <>
                              <button
                                type="button"
                                onClick={openUpdateModal}
                                className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-[var(--color-primary)] transition-colors cursor-pointer"
                              >
                                Details
                              </button>
                              <button
                                type="button"
                                disabled={updateState.status !== 'available'}
                                onClick={() => void downloadAndInstallUpdate()}
                                className="spring-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--color-accent)] hover:brightness-110 disabled:opacity-50 disabled:pointer-events-none text-[11px] font-semibold text-white transition-all cursor-pointer"
                              >
                                <Download size={12} />
                                <span>One-Click Update Now</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {updateState.status === 'downloading' && updateState.progress && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-mono text-[var(--color-on-surface-variant)]">
                            <span>
                              {(updateState.progress.bytesDownloaded / (1024 * 1024)).toFixed(1)} MB /{' '}
                              {(
                                (updateState.progress.totalBytes || updateState.assetSize || 0) /
                                (1024 * 1024)
                              ).toFixed(1)}{' '}
                              MB
                            </span>
                            <span>
                              {updateState.progress.percent.toFixed(0)}% •{' '}
                              {(updateState.progress.bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--color-accent)] transition-[width] duration-150 ease-out"
                              style={{
                                width: `${Math.max(0, Math.min(100, updateState.progress.percent))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      <div
                        data-testid="settings-halftone-colophon"
                        className="pt-2 border-t border-[var(--color-outline)] flex items-center justify-between text-[11px] text-[var(--color-on-surface-variant)]"
                      >
                        <span>WaveForm Desktop Print & Editorial Design</span>
                        <span className="font-mono">Inspired by Halftone</span>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
