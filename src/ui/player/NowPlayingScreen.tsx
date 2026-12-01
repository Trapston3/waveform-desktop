// src/ui/player/NowPlayingScreen.tsx
// Fullscreen immersive Apple Music Now Playing experience:
// - Unified Full-Bleed Backdrop Layer: WebGL 2 OkLab fluid mesh (Classic) OR edge-to-edge LyricStageControl (Visualizer)
// - Auto-hiding minimal top chrome (~3s inactivity fade, zero heavy bars/pills)
// - Left Column: Floating album artwork lockup with 3D perspective tilt (perspective: 1200px) & cursor sheen,
//   68-bar waveform seekbar, borderless floating transport icons, and volume slider flanked by quiet sidecar toggles
// - Right Column: Borderless floating live lyrics (Classic), click-through to Visualizer canvas, or glass Queue drawer
// - Decoupled 0Hz playback re-render time pills

import React, { useRef, useEffect, useState, useMemo, useCallback, memo } from 'react';
import { getPlatformBridge, hasPlatformBridge } from '../../platform/index';
import {
  ChevronDown,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  Heart,
  AlignLeft,
  ListOrdered,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
  Music2,
  PanelLeft,
  Mic2,
  Repeat2,
  SlidersHorizontal,
  Sliders,
  Radio,
} from 'lucide-react';
import { MlAudioService, type TrackBeatAnalysis } from '../../services/MlAudioService';
import { clampPlaybackRate, snapLoopToBars } from '../../utils/practiceLoop';
import { ArtistCredits } from '../common/ArtistCredits';
import { VisualizerContextMenu } from '../common/VisualizerContextMenu';
import { LrcEditorModal } from '../common/LrcEditorModal';
import { MixWaveformPill } from './MixWaveformPill';
import { LyricStageControl } from '../../lyricVisualizer/ui/LyricStageControl';
import { normalizeNowPlayingLayout } from '../../lyricVisualizer/core/models';
import { useLyricVisualizerStore } from '../../lyricVisualizer/state/lyricVisualizerStore';
import { useSettingsStore } from '../../state/settingsStore';
import { LYRICS_DISPLAY_TIERS, type LyricsDisplayTier } from '../../models/Settings';
import { useDitheredArtwork } from '../../utils/halftoneDither';
import { useNavigationStore } from '../../state/navigationStore';
import { resolveArtistTarget } from '../../utils/artistCredits';
import { usePlayerStore } from '../../state/playerStore';
import { useQueueStore } from '../../state/queueStore';
import { useLibraryStore } from '../../state/libraryStore';
import { useLyricsStore } from '../../state/lyricsStore';
import { extractArtworkPaletteFromUrl, useThemeStore } from '../theme/Theme';
import { WaveformCanvasSeekbar } from './WaveformCanvasSeekbar';
import { SyllableLyricsEngine } from './SyllableLyricsEngine';
import { AppleMusicFluidMeshCanvas } from './AppleMusicFluidMeshCanvas';
import { useTiltTransform } from './useTiltTransform';
import {
  PlayerPlayIcon,
  PlayerPauseIcon,
  PlayerPreviousIcon,
  PlayerNextIcon,
  LosslessWaveIcon,
  DolbyAtmosIcon,
  OutputSpeakerIcon,
} from '../common/WaveFormIcons';

export interface NowPlayingScreenProps {
  isOpen: boolean;
  onClose: () => void;
}

function exitNativeFullscreen(): void {
  if (typeof document !== 'undefined' && document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }
}

function isValidImageUrl(url: unknown): url is string {
  return Boolean(
    url &&
      typeof url === 'string' &&
      url.trim() &&
      url !== 'undefined' &&
      url !== 'null'
  );
}

export const NowPlayingScreen: React.FC<NowPlayingScreenProps> = memo(({ isOpen, onClose }) => {
  const [activeSidecar, setActiveSidecar] = useState<'lyrics' | 'queue' | 'none'>('lyrics');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isFullBleedVisualizer, setIsFullBleedVisualizer] = useState(false);
  const [artBroken, setArtBroken] = useState(false);
  const [brokenQueueArt, setBrokenQueueArt] = useState<Record<string, boolean>>({});
  const [stageWidth, setStageWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [isChromeVisible, setIsChromeVisible] = useState(true);
  const [isHeaderHovered, setIsHeaderHovered] = useState(false);
  const [isDockHovered, setIsDockHovered] = useState(false);
  const [lastSettledHasLyrics, setLastSettledHasLyrics] = useState<boolean>(true);
  const [vizContextMenu, setVizContextMenu] = useState<{ isOpen: boolean; x: number; y: number }>({
    isOpen: false,
    x: 0,
    y: 0,
  });
  const [isStudioToolsOpen, setIsStudioToolsOpen] = useState(false);
  const [karaokeEnabled, setKaraokeEnabled] = useState(false);
  const [karaokeVocalLevel, setKaraokeVocalLevel] = useState<number>(() =>
    useSettingsStore.getState().settings?.mlAudio?.vocalLevel ?? 1.0
  );
  const [karaokeIsolateVocals, setKaraokeIsolateVocals] = useState(false);
  const [hasNeuralStem, setHasNeuralStem] = useState(false);
  const [isSeparatingVocals, setIsSeparatingVocals] = useState(false);
  const [trackBeatAnalysis, setTrackBeatAnalysis] = useState<TrackBeatAnalysis | null>(null);
  const [isLrcEditorOpen, setIsLrcEditorOpen] = useState(false);
  const [isLrcDragOver, setIsLrcDragOver] = useState(false);
  const [lrcDropNotice, setLrcDropNotice] = useState<string | null>(null);

  const {
    lyricsData,
    isLoading,
    status: lyricsStatus,
    currentTrackId: lyricsTrackId,
    fetchLyricsForTrack,
    reloadLyricsForTrack,
  } = useLyricsStore();
  const nowPlayingLyricsMode = useLyricVisualizerStore((s) => s.nowPlayingLyricsMode);
  const setNowPlayingLyricsMode = useLyricVisualizerStore((s) => s.setNowPlayingLyricsMode);
  const rawNowPlayingLayout = useLyricVisualizerStore((s) => s.config.nowPlayingLayout ?? 'split');
  const nowPlayingLayout = normalizeNowPlayingLayout(rawNowPlayingLayout);
  const hideAlbumCover = useLyricVisualizerStore((s) => Boolean(s.config.hideAlbumCover));
  const isAmbientOpen = useLyricVisualizerStore((s) => s.isAmbientOpen);
  const vizTextAlign = useLyricVisualizerStore((s) => s.config.textAlign ?? 'center');
  const setHideAlbumCover = useLyricVisualizerStore((s) => s.setHideAlbumCover);
  const setNowPlayingLayout = useLyricVisualizerStore((s) => s.setNowPlayingLayout);
  const settingsLyricsAlignment = useSettingsStore((s) => s.settings?.lyricsAlignment ?? 'left');
  const setSettingsVocalLevel = useSettingsStore((s) => s.setVocalLevel);
  const automixEnabled = useSettingsStore((s) => Boolean(s.settings?.['playback.automixEnabled']));
  const automixMode = useSettingsStore((s) => s.settings?.['playback.automixMode'] ?? 'neural_beat');
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const autoMixStatus = usePlayerStore((s) => s.autoMixStatus);
  const audioEngine = usePlayerStore((s) => s.audioEngine);

  const rootRef = useRef<HTMLDivElement>(null);
  const chromeHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const elapsedSpanRef = useRef<HTMLSpanElement>(null);
  const remainingSpanRef = useRef<HTMLSpanElement>(null);

  // Granular Zustand selectors - eliminates wide re-renders on playback position ticks
  const { navigateToArtist, navigateToRelease, setEqualizerOpen } = useNavigationStore();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const playbackState = usePlayerStore((s) => s.playbackState);
  const durationMs = usePlayerStore((s) => s.durationMs);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const isShuffle = usePlayerStore((s) => s.isShuffle);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const waveformBuckets = usePlayerStore((s) => s.waveformBuckets);
  const livePcmEnergy = usePlayerStore((s) => s.livePcmEnergy);
  const activeStreamQuality = usePlayerStore((s) => (s as any).activeStreamQuality as string | null | undefined);
  const activeStreamIsAtmos = usePlayerStore((s) => Boolean((s as any).activeStreamIsAtmos));
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const abLoop = usePlayerStore((s) => s.abLoop);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const seek = usePlayerStore((s) => s.seek);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const adjustVolumeRelative = usePlayerStore((s) => s.adjustVolumeRelative);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate);
  const setAbLoopStart = usePlayerStore((s) => s.setAbLoopStart);
  const setAbLoopEnd = usePlayerStore((s) => s.setAbLoopEnd);
  const setAbLoopRange = usePlayerStore((s) => s.setAbLoopRange);
  const toggleAbLoop = usePlayerStore((s) => s.toggleAbLoop);
  const clearAbLoop = usePlayerStore((s) => s.clearAbLoop);

  const {
    advanceQueue,
    previousTrack,
    tiers,
    jumpToTrack,
    removeFromQueue,
    moveTrackUp,
    moveTrackDown,
    autoplayEnabled,
    toggleAutoplay,
    shuffleUpNext,
    clearQueue,
  } = useQueueStore();
  const { toggleFavorite, isFavorite } = useLibraryStore();
  const artworkPalette = useThemeStore((s) => s.artworkPalette);
  const surfaceMode = useThemeStore((s) => s.surfaceMode);
  const ditherCoverArt = useSettingsStore((s) => Boolean(s.settings['appearance.ditherCoverArt']));
  const lyricsDisplayTier = useSettingsStore(
    (s) => (s.settings['lyrics.displayTier'] as LyricsDisplayTier | undefined) || 'synced'
  );

  const revealChrome = useCallback(() => {
    setIsChromeVisible(true);
    if (chromeHideTimerRef.current) {
      clearTimeout(chromeHideTimerRef.current);
    }
    chromeHideTimerRef.current = setTimeout(() => {
      chromeHideTimerRef.current = null;
      setIsChromeVisible(false);
    }, 3000);
  }, []);

  const handleOpenVizContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    revealChrome();
    setVizContextMenu({ isOpen: true, x: e.clientX, y: e.clientY });
  }, [revealChrome]);

  const handleCloseVizContextMenu = useCallback(() => {
    setVizContextMenu((prev) => (prev.isOpen ? { ...prev, isOpen: false } : prev));
  }, []);

  const handleToggleFullBleed = useCallback(() => {
    setIsFullBleedVisualizer((prev) => {
      const next = !prev && nowPlayingLayout !== 'lyrics-focus';
      setNowPlayingLayout(next ? 'lyrics-focus' : 'split');
      if (next) {
        setActiveSidecar('lyrics');
        setNowPlayingLyricsMode('visualizer');
      }
      return next;
    });
  }, [nowPlayingLayout, setNowPlayingLayout, setNowPlayingLyricsMode]);

  const currentAutoSyncOffsetMs = useLyricVisualizerStore((s) => s.currentAutoSyncOffsetMs);
  const resetAutoSyncOffsetMs = useLyricVisualizerStore((s) => s.resetAutoSyncOffsetMs);
  const isPlaying = playbackState === 'PLAYING';
  const isLiked = currentTrack ? isFavorite(currentTrack.videoId) : false;
  const isArtworkFocus = nowPlayingLayout === 'artwork-focus' && activeSidecar !== 'queue';
  const isLyricsFocus =
    nowPlayingLayout === 'lyrics-focus' ||
    nowPlayingLayout === 'ambient' ||
    isAmbientOpen ||
    hideAlbumCover ||
    isFullBleedVisualizer;
  const isVisualizerMode = !isArtworkFocus && nowPlayingLyricsMode === 'visualizer';
  const isArtworkHidden = isLyricsFocus;
  const currentSongId = currentTrack?.videoId || (currentTrack as any)?.id || null;
  const isLyricsSyncedToTrack = Boolean(currentSongId && lyricsTrackId === currentSongId);
  const isLyricsSettled =
    isLyricsSyncedToTrack &&
    !isLoading &&
    lyricsStatus !== 'loading' &&
    lyricsStatus !== 'idle';
  const isPlainUnsyncedLyrics = Boolean(
    isLyricsSettled &&
      lyricsData &&
      (lyricsData.syncType === 'plain' ||
        lyricsData.type === 'UNSYNCED' ||
        lyricsData.isSynced === false)
  );
  // Temporarily fall back to Classic scrollable view for plain unsynced tracks while preserving Visualizer preference
  const isLyricsTierHidden = lyricsDisplayTier === 'none';
  const effectiveIsVisualizerMode =
    !isLyricsTierHidden && isVisualizerMode && !isPlainUnsyncedLyrics;
  const isFullBleedStage = effectiveIsVisualizerMode && isLyricsFocus && activeSidecar !== 'queue';
  const splitContentInsetLeft =
    isArtworkHidden || isArtworkFocus || isFullBleedStage || stageWidth < 768 || activeSidecar === 'queue'
      ? 0
      : Math.round(Math.min(Math.max(stageWidth * 0.44, 380), 540));

  // Synchronize live Vocal Fader [0.0 Instrumental .. 1.0 Original .. 2.0 Acapella Solo] & neural stem
  useEffect(() => {
    MlAudioService.cancelPendingVocalSeparation(currentSongId);
    const engine = usePlayerStore.getState().audioEngine;
    const isOriginalBypass =
      !karaokeEnabled || (!karaokeIsolateVocals && Math.abs(karaokeVocalLevel - 1.0) < 0.01);
    const effectiveLevel = isOriginalBypass
      ? 1.0
      : karaokeIsolateVocals
      ? 2.0
      : karaokeVocalLevel;
    if (typeof engine?.setVocalLevel === 'function') {
      engine.setVocalLevel(effectiveLevel, karaokeIsolateVocals || effectiveLevel >= 1.98);
    } else {
      engine?.setKaraokeMode(karaokeEnabled, karaokeVocalLevel, karaokeIsolateVocals);
    }
    const stemReady = Boolean(
      currentSongId && MlAudioService.getCachedVocalStemSync(currentSongId)
    );
    setHasNeuralStem(stemReady);
    if (isOriginalBypass || !currentSongId || stemReady) {
      setIsSeparatingVocals(false);
      return;
    }

    const url =
      currentTrack?.streamUrl ||
      (currentTrack?.localFilePath ? `local://${currentTrack.localFilePath}` : null);
    if (!url) return;

    let cancelled = false;
    setIsSeparatingVocals(true);
    void MlAudioService.separateTrackVocals(currentSongId, url)
      .then((stem) => {
        if (cancelled) return;
        if (stem) {
          engine?.setNeuralVocalStem(currentSongId, stem);
          setHasNeuralStem(true);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSeparatingVocals(false);
      });
    return () => {
      cancelled = true;
      MlAudioService.cancelPendingVocalSeparation(null);
    };
  }, [karaokeEnabled, karaokeVocalLevel, karaokeIsolateVocals, currentSongId, currentTrack?.streamUrl, currentTrack?.localFilePath]);

  // Listen for global hotkey custom window actions (Karaoke & Fullscreen Ambient)
  useEffect(() => {
    const onToggleKaraoke = () => setKaraokeEnabled((prev) => !prev);
    const onToggleAmbient = () => {
      const viz = useLyricVisualizerStore.getState();
      if (viz.isAmbientOpen) {
        void viz.closeAmbientMode?.();
      } else {
        void viz.openAmbientMode?.();
      }
    };
    window.addEventListener('waveform:toggle-karaoke', onToggleKaraoke);
    window.addEventListener('waveform:toggle-ambient-fullscreen', onToggleAmbient);
    return () => {
      window.removeEventListener('waveform:toggle-karaoke', onToggleKaraoke);
      window.removeEventListener('waveform:toggle-ambient-fullscreen', onToggleAmbient);
    };
  }, []);

  // Load cached beat/bar analysis for Practice seekbar ticks and bar-snapped looping
  useEffect(() => {
    if (!currentSongId) {
      setTrackBeatAnalysis(null);
      return;
    }
    let cancelled = false;
    void MlAudioService.getCachedTrackBeats(currentSongId)
      .then((res) => {
        if (!cancelled) setTrackBeatAnalysis(res);
      })
      .catch(() => {
        if (!cancelled) setTrackBeatAnalysis(null);
      });
    return () => {
      cancelled = true;
    };
  }, [currentSongId]);

  const practiceBarsSec = trackBeatAnalysis?.bars ?? trackBeatAnalysis?.downbeats;
  const formatLoopClock = (ms: number | null) => {
    if (ms === null || !Number.isFinite(ms)) return '—:—';
    const sec = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  const handleSnapBars = async (barsCount: number) => {
    const player = usePlayerStore.getState();
    const posSec =
      (player.audioEngine?.getCurrentPositionMs() ?? player.positionMs ?? 0) / 1000;
    const durSec =
      (player.audioEngine?.getCurrentDurationMs() || durationMs || (currentTrack?.durationSec || 0) * 1000) /
      1000;
    let analysis = trackBeatAnalysis;
    if (!analysis && currentSongId) {
      analysis = await MlAudioService.getCachedTrackBeats(currentSongId);
      if (analysis) setTrackBeatAnalysis(analysis);
    }
    const { startMs, endMs } = snapLoopToBars(
      posSec,
      barsCount,
      analysis?.downbeats || analysis?.bars || [],
      analysis?.beats || [],
      analysis?.bpm || 120,
      durSec
    );
    setAbLoopRange(startMs, endMs, barsCount);
  };

  // Cancelable neural Auto-Sync when synced lyrics settle (skipped for plain lyrics or manual user offsets)
  useEffect(() => {
    if (!currentSongId || !isLyricsSettled || !lyricsData || isPlainUnsyncedLyrics) return;
    if (!lyricsData.isSynced || lyricsData.lines.length < 3) return;
    if (!useSettingsStore.getState().settings?.['lyrics.autoSyncOnStart']) return;

    const viz = useLyricVisualizerStore.getState();
    const songKey = currentSongId;
    if (viz.currentSongKey === songKey && viz.currentSongOffsetMs !== 0) return;

    const url =
      currentTrack?.streamUrl ||
      (currentTrack?.localFilePath ? `local://${currentTrack.localFilePath}` : null);
    if (!url) return;

    let cancelled = false;
    const lineStartsSec = lyricsData.lines
      .map((l) => (l.startTimeMs || 0) / 1000)
      .filter((s) => Number.isFinite(s) && s >= 0);

    void MlAudioService.analyzeTrackBeats(songKey, url)
      .then(async (beats) => {
        if (cancelled || !beats?.vocalEnvelope?.length) return null;
        return MlAudioService.autoSyncLyrics(
          beats.vocalEnvelope,
          beats.envelopeFps || 10,
          lineStartsSec
        );
      })
      .then((res) => {
        if (cancelled || !res) return;
        const absOffset = Math.abs(res.offsetMs);
        if (res.confidence >= 0.35 && absOffset >= 250 && absOffset <= 60000) {
          // FIXED SIGN: SyncEngine adds autoSyncOffsetMs (effective = audioTime + offsetMs/1000),
          // whereas autoSyncLyrics returns deltaMs = audioTime - lyricTime, so negate here.
          const appliedMs = Math.max(-60000, Math.min(60000, Math.round(-res.offsetMs)));
          useLyricVisualizerStore.getState().setAutoSyncOffsetMs(appliedMs, songKey);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentSongId, isLyricsSettled, isPlainUnsyncedLyrics, lyricsData, currentTrack?.streamUrl, currentTrack?.localFilePath]);

  const currentTrackHasLyrics = Boolean(
    lyricsStatus !== 'not_found' &&
      lyricsStatus !== 'empty' &&
      lyricsData?.lines &&
      lyricsData.lines.length > 0
  );
  const effectiveHasLyrics = isLyricsSettled ? currentTrackHasLyrics : lastSettledHasLyrics;
  const isNoLyricsSettled = isLyricsSettled && !currentTrackHasLyrics;
  const isLyricsColumnCollapsed =
    !effectiveIsVisualizerMode &&
    activeSidecar === 'lyrics' &&
    !isArtworkHidden &&
    (!effectiveHasLyrics || isLyricsTierHidden);

  // 3D Perspective Tilt and Specular Cursor Sheen for Floating Artwork Lockup
  const tilt = useTiltTransform({
    maxTiltDeg: 10,
    perspectivePx: 1200,
    scale: isPlaying ? 1.0 : 0.95,
    active: true,
  });

  // Extract 4 palette colors for OkLab GPU Fluid Mesh
  const meshColors = useMemo(() => {
    if (artworkPalette?.meshColors && artworkPalette.meshColors.length >= 4) {
      return [...artworkPalette.meshColors];
    }
    return [
      artworkPalette?.vibrantAccent || '#FA2D48',
      artworkPalette?.edgeWash || '#3A1019',
      artworkPalette?.ambientBackground || '#080507',
      artworkPalette?.playerTint || 'rgba(58, 16, 25, 0.65)',
    ];
  }, [artworkPalette]);

  const artworkUrl =
    currentTrack?.thumbnailUrl || (currentTrack as any)?.artworkUrl || '';
  const displayArtworkUrl = useDitheredArtwork(artworkUrl, ditherCoverArt);

  // Reset broken-image fallback state whenever artwork URL changes
  useEffect(() => {
    setArtBroken(false);
    setBrokenQueueArt({});
  }, [artworkUrl]);

  // Synchronize dynamic album art palette whenever track or artwork changes
  useEffect(() => {
    if (!currentTrack) return;
    let cancelled = false;
    extractArtworkPaletteFromUrl(artworkUrl, currentTrack?.title || '')
      .then((p) => {
        if (!cancelled) {
          useThemeStore.getState().setArtworkPalette(p);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    currentTrack?.videoId,
    currentTrack?.thumbnailUrl,
    (currentTrack as any)?.artworkUrl,
    currentTrack?.title,
    artworkUrl,
  ]);

  // Load lyrics for currently playing track via centralized store
  useEffect(() => {
    fetchLyricsForTrack(currentTrack);
  }, [
    currentTrack?.videoId,
    currentTrack?.title,
    currentTrack?.artist,
    (currentTrack as any)?.lyrics,
    fetchLyricsForTrack,
  ]);

  // Remember settled lyrics availability across loading transitions to prevent split/center bounce
  useEffect(() => {
    if (isLyricsSettled) {
      setLastSettledHasLyrics(currentTrackHasLyrics);
    }
  }, [isLyricsSettled, currentTrackHasLyrics]);

  // Track root container width for responsive Visualizer split-view contentInsetLeft
  useEffect(() => {
    if (!isOpen) return;
    const el = rootRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.getBoundingClientRect().width || el.clientWidth;
      if (w > 0) setStageWidth(w);
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      const w = entry?.contentRect?.width ?? el.getBoundingClientRect().width;
      if (w > 0) setStageWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen, Boolean(currentTrack)]);

  // Reveal top chrome briefly on open or view transitions, then auto-fade after ~3s
  useEffect(() => {
    if (!isOpen) return;
    revealChrome();
    return () => {
      if (chromeHideTimerRef.current) {
        clearTimeout(chromeHideTimerRef.current);
        chromeHideTimerRef.current = null;
      }
    };
  }, [isOpen, nowPlayingLyricsMode, isFullBleedVisualizer, revealChrome]);

  // Decoupled position ticker for elapsed/remaining time pills (zero React re-renders)
  useEffect(() => {
    if (!isOpen) return;

    const updateTime = () => {
      const engine = usePlayerStore.getState().audioEngine;
      const pos = engine ? engine.getCurrentPositionMs() : usePlayerStore.getState().positionMs;
      const dur = durationMs || 0;
      const totalSec = Math.max(0, Math.floor(pos / 1000));
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      const elapsedStr = `${m}:${s.toString().padStart(2, '0')}`;

      const remSec = Math.max(0, Math.floor(Math.max(0, dur - pos) / 1000));
      const rm = Math.floor(remSec / 60);
      const rs = remSec % 60;
      const remainingStr = `-${rm}:${rs.toString().padStart(2, '0')}`;

      if (elapsedSpanRef.current && elapsedSpanRef.current.textContent !== elapsedStr) {
        elapsedSpanRef.current.textContent = elapsedStr;
      }
      if (remainingSpanRef.current && remainingSpanRef.current.textContent !== remainingStr) {
        remainingSpanRef.current.textContent = remainingStr;
      }
    };

    updateTime();
    if (!isPlaying) return;

    const interval = setInterval(updateTime, 250);
    return () => clearInterval(interval);
  }, [isOpen, isPlaying, durationMs, isArtworkHidden]);

  // Sync isFullscreen with native/Electron fullscreenchange events
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Reset fullscreen & full-bleed cleanly if NowPlayingScreen closes externally
  useEffect(() => {
    if (!isOpen) {
      if (isFullBleedVisualizer) setIsFullBleedVisualizer(false);
      if (isStudioToolsOpen) setIsStudioToolsOpen(false);
      if (vizContextMenu.isOpen) setVizContextMenu((prev) => ({ ...prev, isOpen: false }));
      if (isFullscreen) {
        setIsFullscreen(false);
        exitNativeFullscreen();
      }
    }
  }, [isOpen, isFullscreen, isFullBleedVisualizer, isStudioToolsOpen, vizContextMenu.isOpen]);

  // Capture-phase Escape handler: closes menu -> studio tools -> exits full-bleed -> exits fullscreen -> closes Now Playing
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (vizContextMenu.isOpen) {
          setVizContextMenu((prev) => ({ ...prev, isOpen: false }));
        } else if (isStudioToolsOpen) {
          setIsStudioToolsOpen(false);
        } else if (isFullBleedVisualizer) {
          setIsFullBleedVisualizer(false);
        } else if (isFullscreen) {
          setIsFullscreen(false);
          exitNativeFullscreen();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isFullscreen, isFullBleedVisualizer, isStudioToolsOpen, vizContextMenu.isOpen, onClose]);

  const studioToolsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isStudioToolsOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (studioToolsRef.current && !studioToolsRef.current.contains(event.target as Node)) {
        setIsStudioToolsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isStudioToolsOpen]);

  const toggleFullscreen = () => {
    if (isFullscreen) {
      setIsFullscreen(false);
      exitNativeFullscreen();
    } else {
      setIsFullscreen(true);
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  };

  const handleClose = () => {
    setIsFullBleedVisualizer(false);
    setVizContextMenu((prev) => (prev.isOpen ? { ...prev, isOpen: false } : prev));
    if (isFullscreen) {
      setIsFullscreen(false);
      exitNativeFullscreen();
    }
    onClose();
  };

  if (!isOpen || !currentTrack) return null;

  const showHeader = isChromeVisible || isHeaderHovered || vizContextMenu.isOpen;
  const showBottomDock = isChromeVisible || isDockHovered || vizContextMenu.isOpen;

  const renderQueueItem = (
    s: typeof tiers.CONTEXT[number],
    tier: 'USER_QUEUE' | 'CONTEXT' | 'AUTOPLAY',
    idx: number,
    totalLen: number
  ) => {
    const itemArt = s.thumbnailUrl || (s as any).artworkUrl || artworkUrl;
    const artKey = `${tier}-${idx}-${s.videoId || s.title}`;
    const durSec = s.durationSec || (s.totalPlayTimeMs ? s.totalPlayTimeMs / 1000 : 0);
    const durText =
      durSec > 0
        ? `${Math.floor(durSec / 60)}:${String(Math.floor(durSec % 60)).padStart(2, '0')}`
        : '—';
    return (
      <div
        key={`${tier}-${idx}`}
        onClick={() => jumpToTrack(tier, idx)}
        className="group flex items-center gap-3 p-2.5 rounded-xl bg-white/5 hover:bg-white/15 cursor-pointer transition-colors"
      >
        {isValidImageUrl(itemArt) && !brokenQueueArt[artKey] ? (
          <img
            src={itemArt}
            alt=""
            onError={() => setBrokenQueueArt((prev) => ({ ...prev, [artKey]: true }))}
            className="w-9 h-9 rounded-lg object-cover shrink-0"
          />
        ) : (
          <div className="w-9 h-9 rounded-lg bg-neutral-900 flex items-center justify-center text-white/25 shrink-0">
            <Music2 size={14} />
          </div>
        )}
        <div className="min-w-0 flex-1 text-xs">
          <div className="font-bold truncate text-white">{s.title}</div>
          <div className="text-[var(--color-text-secondary)] truncate">
            <span
              className="hover:text-[#FA2D48] hover:underline cursor-pointer transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
                navigateToArtist(resolveArtistTarget(s));
              }}
            >
              {s.artist}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
          {idx > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                moveTrackUp(tier, idx);
              }}
              aria-label="Move track up"
              className="px-1 text-white/60 hover:text-white cursor-pointer"
            >
              ↑
            </button>
          )}
          {idx < totalLen - 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                moveTrackDown(tier, idx);
              }}
              aria-label="Move track down"
              className="px-1 text-white/60 hover:text-white cursor-pointer"
            >
              ↓
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              removeFromQueue(tier, idx);
            }}
            aria-label="Remove from queue"
            className="p-0.5 text-white/60 hover:text-red-400 cursor-pointer"
          >
            <X size={12} />
          </button>
        </div>
        <span className="text-[10px] font-mono text-white/50 shrink-0">{durText}</span>
      </div>
    );
  };

  // Ambient dark scrim fallback invariant: ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';

  const handleLrcDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!isLrcDragOver) setIsLrcDragOver(true);
    }
  };

  const handleLrcDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) {
      setIsLrcDragOver(false);
    }
  };

  const handleLrcDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsLrcDragOver(false);
    const files = Array.from(e.dataTransfer?.files || []);
    const targetFile = files.find((f) => /\.(lrc|txt)$/i.test(f.name));
    if (!targetFile || !currentTrack) return;
    try {
      const text = await targetFile.text();
      const trackKey = currentTrack.videoId || currentTrack.id || '';
      if (!trackKey) return;
      if (hasPlatformBridge('saveCustomLyrics')) {
        await getPlatformBridge().saveCustomLyrics(trackKey, text);
      }
      await reloadLyricsForTrack(currentTrack);
      setLrcDropNotice(`Custom lyrics loaded: ${targetFile.name}`);
      setTimeout(() => setLrcDropNotice(null), 2600);
    } catch {
      setLrcDropNotice('Could not import lyrics file');
      setTimeout(() => setLrcDropNotice(null), 2600);
    }
  };

  return (
    <div
      ref={rootRef}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      onMouseMove={revealChrome}
      onMouseEnter={revealChrome}
      onDragOver={handleLrcDragOver}
      onDragLeave={handleLrcDragLeave}
      onDrop={(e) => void handleLrcDrop(e)}
      onContextMenu={handleOpenVizContextMenu}
      className={`fixed isolate left-0 right-0 ${
        isFullscreen ? 'inset-0 z-[70]' : 'top-10 md:top-12 inset-x-0 bottom-0 z-50'
      } flex flex-col ${
        surfaceMode === 'analogue'
          ? 'now-playing-analogue-root analogue-press-surface bg-[var(--color-bg)] text-[var(--color-text-primary)]'
          : 'bg-black'
      } overflow-hidden select-none animate-in fade-in duration-300`}
    >
      {isLrcDragOver && (
        <div className="fixed inset-0 z-[85] pointer-events-none bg-black/60 backdrop-blur-sm border-2 border-dashed border-cyan-400/80 flex items-center justify-center">
          <div className="px-5 py-3 rounded-2xl bg-black/80 border border-white/20 text-sm font-bold text-white shadow-2xl">
            Drop .lrc or .txt file to apply custom lyrics to "{currentTrack.title}"
          </div>
        </div>
      )}
      {lrcDropNotice && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-[86] px-4 py-1.5 rounded-full bg-black/85 border border-cyan-400/50 text-xs font-semibold text-cyan-200 shadow-lg pointer-events-none">
          {lrcDropNotice}
        </div>
      )}
      {/* Unified Full-Bleed Backdrop Layer */}
      <div className="absolute inset-0 z-0">
        {!effectiveIsVisualizerMode ? (
          surfaceMode === 'analogue' ? (
            <div
              data-testid="now-playing-analogue-backdrop"
              className="analogue-press-ground absolute inset-0 pointer-events-none z-0"
            />
          ) : (
            <>
              {/* GPU Fluid Mesh Background Canvas (640x360 hardware-accelerated OkLab shader with blur-[64px]) */}
              <AppleMusicFluidMeshCanvas
                colors={meshColors}
                isPlaying={isPlaying}
                width={640}
                height={360}
                className="absolute inset-0 w-full h-full object-cover filter blur-[64px] scale-110 pointer-events-none opacity-90 z-0"
              />

              {/* Layer 1: Radial Vignette Scrim (35% to 55% dark edge vignette) */}
              <div
                style={{
                  background: 'radial-gradient(ellipse 90% 85% at 50% 50%, transparent 35%, rgba(0, 0, 0, 0.55) 100%)',
                }}
                className="absolute inset-0 pointer-events-none z-[1]"
              />

              {/* Layer 2: Directional Horizontal Scrim (maximizes lyrics readability on right while keeping artwork vibrant) */}
              <div
                style={{
                  background: 'linear-gradient(to right, rgba(0, 0, 0, 0.15) 0%, rgba(0, 0, 0, 0.30) 45%, rgba(0, 0, 0, 0.65) 100%)',
                }}
                className="absolute inset-0 pointer-events-none z-[2]"
              />
            </>
          )
        ) : (
          <div
            data-testid={isFullBleedStage ? 'full-bleed-visualizer-stage' : 'backdrop-visualizer-stage'}
            data-preserve-white="true"
            className="absolute inset-0 w-full h-full z-0"
          >
            <LyricStageControl
              className="absolute inset-0 w-full h-full z-0"
              showControls={false}
              blendWithParent={false}
              isBackdrop={true}
              contentInsetLeft={splitContentInsetLeft}
              hasBottomDock={isArtworkHidden}
              onSwitchToClassic={() => {
                setIsFullBleedVisualizer(false);
                if (nowPlayingLayout === 'artwork-focus') setNowPlayingLayout('split');
                setNowPlayingLyricsMode('classic');
              }}
              onContextMenu={handleOpenVizContextMenu}
              isFullBleed={isFullBleedStage}
              onToggleFullBleed={handleToggleFullBleed}
            />
            {!isArtworkHidden && (
              <div
                style={{
                  background: 'linear-gradient(90deg, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.62) 20%, rgba(0,0,0,0.22) 36%, rgba(0,0,0,0) 52%)',
                }}
                className="absolute inset-0 pointer-events-none z-[2]"
              />
            )}
          </div>
        )}
      </div>

      {/* Auto-Hiding Minimal Top Chrome (zero heavy bar or border) */}
      <header
        onMouseEnter={() => setIsHeaderHovered(true)}
        onMouseLeave={() => setIsHeaderHovered(false)}
        className={`absolute top-0 inset-x-0 z-20 flex items-center justify-between px-6 pt-3 pb-2 pointer-events-none transition-opacity duration-300 ${
          showHeader ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <button
          type="button"
          onClick={handleClose}
          className={`w-8 h-8 rounded-lg flex items-center justify-center bg-white/[0.08] hover:bg-white/[0.16] text-white/75 hover:text-white backdrop-blur-md transition-all cursor-pointer active:scale-95 ${
            showHeader ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          title="Collapse Now Playing"
          aria-label="Collapse Now Playing"
        >
          <ChevronDown size={18} />
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="full-bleed-visualizer-toggle"
            onClick={() => {
              if (isVisualizerMode) {
                handleToggleFullBleed();
              } else {
                toggleFullscreen();
              }
            }}
            className={`w-8 h-8 rounded-lg flex items-center justify-center backdrop-blur-md transition-all cursor-pointer active:scale-95 ${
              (isVisualizerMode ? isFullBleedVisualizer : isFullscreen)
                ? 'bg-white/20 text-white'
                : 'bg-white/[0.08] hover:bg-white/[0.16] text-white/75 hover:text-white'
            } ${showHeader ? 'pointer-events-auto' : 'pointer-events-none'}`}
            title={
              isVisualizerMode
                ? isFullBleedVisualizer
                  ? 'Exit Full-Bleed Visualizer'
                  : 'Expand Full-Bleed Visualizer'
                : isFullscreen
                ? 'Exit Fullscreen (Esc)'
                : 'Enter Fullscreen'
            }
            aria-label={
              isVisualizerMode
                ? isFullBleedVisualizer
                  ? 'Exit Full-Bleed Visualizer'
                  : 'Expand Full-Bleed Visualizer'
                : isFullscreen
                ? 'Exit Fullscreen'
                : 'Enter Fullscreen'
            }
          >
            {(isVisualizerMode ? isFullBleedVisualizer : isFullscreen) ? (
              <Minimize2 size={15} />
            ) : (
              <Maximize2 size={15} />
            )}
          </button>

          <button
            type="button"
            onClick={handleClose}
            className={`w-8 h-8 rounded-lg flex items-center justify-center bg-white/[0.08] hover:bg-white/[0.16] text-white/75 hover:text-white backdrop-blur-md transition-all cursor-pointer active:scale-95 ${
              showHeader ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            title="Close Now Playing"
            aria-label="Close Now Playing"
          >
            <X size={16} />
          </button>
        </div>
      </header>

      {/* Main Split / Centered / Artwork Focus Foreground Viewport */}
      {!isFullBleedStage && (
        <div
          data-layout={nowPlayingLayout}
          className={`relative z-10 flex-1 flex min-h-0 overflow-x-hidden px-6 md:px-10 lg:px-12 pt-11 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isArtworkHidden ? 'pb-24' : 'pb-5'
          } items-center ${
            isArtworkHidden || isArtworkFocus
              ? 'justify-center'
              : isVisualizerMode && activeSidecar !== 'queue'
              ? 'justify-start'
              : 'justify-center'
          } ${isVisualizerMode ? 'pointer-events-none' : ''}`}
        >
          {/* Left Column: Floating Artwork Lockup & Borderless Transport Deck (collapsed when artwork hidden) */}
          {!isArtworkHidden && (
            <div className="pointer-events-auto w-full md:w-[340px] lg:w-[410px] max-w-md shrink-0 flex flex-col items-center space-y-3.5">
            {/* Central Square Album Artwork with 3D Perspective Tilt & Specular Sheen */}
            <div
              onMouseMove={tilt.handleMouseMove}
              onMouseLeave={tilt.handleMouseLeave}
              style={{
                transform: surfaceMode === 'analogue' ? undefined : tilt.transform,
                transformStyle: surfaceMode === 'analogue' ? undefined : 'preserve-3d',
                boxShadow:
                  surfaceMode === 'analogue'
                    ? '0 0 0 1px var(--color-outline)'
                    : `0 28px 72px rgba(0,0,0,0.65), 0 12px 32px ${artworkPalette?.edgeWash || 'rgba(250,45,72,0.35)'}, inset 0 0 0 0.5px rgba(255,255,255,0.22)`,
                transition: 'transform 180ms cubic-bezier(0.2, 0.9, 0.3, 1), box-shadow 300ms ease',
              }}
              className="artwork-lockup relative w-[min(320px,36vh)] h-[min(320px,36vh)] md:w-[min(352px,40vh)] md:h-[min(352px,40vh)] rounded-2xl overflow-hidden bg-neutral-900 cursor-pointer"
            >
              {isValidImageUrl(displayArtworkUrl) && !artBroken ? (
                <img
                  src={displayArtworkUrl}
                  alt={currentTrack.title}
                  onError={() => setArtBroken(true)}
                  className="w-full h-full object-cover pointer-events-none select-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-neutral-800/80 to-neutral-950 text-white/25 pointer-events-none select-none">
                  <Music2 size={56} />
                </div>
              )}
              {/* Dynamic Specular Sheen Reflection Layer */}
              {surfaceMode !== 'analogue' && (
                <div
                  style={{
                    background: tilt.sheenGradient,
                  }}
                  className="absolute inset-0 pointer-events-none transition-opacity duration-200"
                />
              )}
            </div>

            {/* Track Metadata & Favorite */}
            <div className="w-full flex items-center justify-between pt-0.5">
              <div className="min-w-0 flex-1 pr-3">
                <div className="flex items-center gap-2">
                  <h1 className="text-xl lg:text-2xl font-extrabold text-white truncate tracking-tight">
                    {currentTrack.title}
                  </h1>
                  {currentTrack.isExplicit && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-white/20 text-white shrink-0">
                      E
                    </span>
                  )}
                </div>
                <p className="text-sm font-medium text-[var(--color-text-secondary)] truncate pt-0.5">
                  <ArtistCredits
                    artist={currentTrack.artist}
                    artists={currentTrack.artists}
                    artistIds={currentTrack.artistIds}
                    onNavigate={(id) => { onClose(); navigateToArtist(id); }}
                  />{" • "}
                  <span
                    className={(currentTrack.albumName || currentTrack.album) ? "hover:text-[#FA2D48] hover:underline cursor-pointer transition-colors" : ""}
                    onClick={() => {
                      const alb = currentTrack.albumName || currentTrack.album;
                      if (!alb) return;
                      onClose();
                      navigateToRelease(currentTrack.albumId || 'alb_' + alb, 'album');
                    }}
                  >
                    {currentTrack.albumName || currentTrack.album || 'Single'}
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => toggleFavorite(currentTrack)}
                className="w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] flex items-center justify-center text-white transition-all cursor-pointer active:scale-95 shrink-0"
                title={isLiked ? 'Remove from Favorites' : 'Add to Favorites'}
              >
                <Heart
                  size={17}
                  className={isLiked ? 'text-[var(--color-accent)] fill-current' : 'text-white/65'}
                />
              </button>
            </div>

            {/* 68-Bar Waveform Canvas Seekbar + Quality Badge Row */}
            <div className="w-full space-y-1.5">
              <WaveformCanvasSeekbar
                amplitudes={waveformBuckets}
                durationMs={durationMs}
                isPlaying={isPlaying}
                onSeek={seek}
                liveBands={livePcmEnergy}
                abLoop={abLoop}
                barTimestampsSec={practiceBarsSec}
                onChangeAbLoop={(a, b) => setAbLoopRange(a, b, null)}
                height={38}
              />

              <div className="flex items-center justify-between text-[11px] font-mono text-[var(--color-text-secondary)] px-1">
                <span ref={elapsedSpanRef}>0:00</span>

                {/* Center Audio Quality & Dolby Atmos Pill (strictly bound to active playing stream) */}
                <div className="flex items-center gap-2 font-sans">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 text-white/90 text-[10px] font-bold border border-white/15">
                    <LosslessWaveIcon size={13} className="text-[var(--color-accent)]" />
                    <span>{activeStreamQuality || currentTrack.sourceQuality || 'Stream'}</span>
                  </span>
                  {activeStreamIsAtmos && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 text-cyan-300 text-[10px] font-bold border border-white/15">
                      <DolbyAtmosIcon size={12} />
                      <span>Dolby Atmos</span>
                    </span>
                  )}
                  {currentAutoSyncOffsetMs !== 0 && !isPlainUnsyncedLyrics && (
                    <button
                      type="button"
                      onClick={() => resetAutoSyncOffsetMs(currentSongId)}
                      title="Click to reset neural Auto-Sync offset to 0ms"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[10px] font-semibold border border-emerald-400/30 cursor-pointer transition-colors"
                    >
                      <span>
                        Auto-Sync {currentAutoSyncOffsetMs > 0 ? '+' : ''}
                        {(currentAutoSyncOffsetMs / 1000).toFixed(2)}s · Reset
                      </span>
                    </button>
                  )}
                </div>

                <span ref={remainingSpanRef}>-0:00</span>
              </div>

              <div className="flex justify-center pt-1">
                <MixWaveformPill
                  telemetry={audioEngine?.getAutomixTelemetry?.()}
                  fallbackActive={Boolean(autoMixStatus?.active)}
                  fallbackTargetTitle={autoMixStatus?.targetTitle ?? null}
                  onAbort={() => audioEngine?.abortAutomix?.()}
                />
              </div>
            </div>

            {/* Borderless Floating Transport Icons */}
            <div className="w-full flex items-center justify-center gap-6 py-0.5">
              <button
                type="button"
                onClick={toggleShuffle}
                className={`p-2 rounded-full hover:bg-white/10 active:scale-95 transition-all cursor-pointer ${
                  isShuffle
                    ? 'text-[var(--color-accent)] opacity-100'
                    : 'text-white opacity-65 hover:opacity-100'
                }`}
                title="Shuffle"
              >
                <Shuffle size={16} />
              </button>

              <button
                type="button"
                onClick={previousTrack}
                className="p-2 rounded-full text-white hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
                title="Previous"
              >
                <PlayerPreviousIcon size={24} />
              </button>

              <button
                type="button"
                onClick={togglePlay}
                className="p-2.5 rounded-full text-white hover:bg-white/10 active:scale-95 flex items-center justify-center transition-all cursor-pointer"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <PlayerPauseIcon size={30} />
                ) : (
                  <PlayerPlayIcon size={30} className="ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={advanceQueue}
                className="p-2 rounded-full text-white hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
                title="Next"
              >
                <PlayerNextIcon size={24} />
              </button>

              <button
                type="button"
                onClick={cycleRepeatMode}
                className={`p-2 rounded-full hover:bg-white/10 active:scale-95 transition-all cursor-pointer ${
                  repeatMode !== 'off'
                    ? 'text-[var(--color-accent)] opacity-100'
                    : 'text-white opacity-65 hover:opacity-100'
                }`}
                title="Repeat"
              >
                {repeatMode === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
              </button>
            </div>

            {/* Bottom Control Row: Lyrics/Visualizer Toggle + Volume Slider + Queue Toggle */}
            <div className="w-full flex items-center gap-3 pt-0.5">
              <button
                type="button"
                data-testid="lyrics-visualizer-toggle"
                onClick={() => {
                  if (nowPlayingLayout === 'artwork-focus') {
                    setNowPlayingLayout('split');
                    setActiveSidecar('lyrics');
                  } else if (activeSidecar !== 'lyrics') {
                    setActiveSidecar('lyrics');
                  } else {
                    const nextMode = isVisualizerMode ? 'classic' : 'visualizer';
                    setNowPlayingLyricsMode(nextMode);
                    if (nextMode === 'classic' && isFullBleedVisualizer) {
                      setIsFullBleedVisualizer(false);
                    }
                  }
                }}
                onContextMenu={handleOpenVizContextMenu}
                className={`w-8 h-8 rounded-lg shrink-0 flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                  activeSidecar === 'lyrics' && isVisualizerMode
                    ? 'bg-white/20 text-white'
                    : activeSidecar === 'lyrics'
                    ? 'bg-white/12 text-white/90 hover:bg-white/18'
                    : 'bg-white/[0.06] text-white/60 hover:text-white hover:bg-white/12'
                } ${isNoLyricsSettled ? 'opacity-45' : ''}`}
                title={
                  isNoLyricsSettled
                    ? 'No lyrics available'
                    : 'Toggle Lyrics / Visualizer (Right-click for Visualizer options)'
                }
                aria-label="Toggle Lyrics or Visualizer"
              >
                {isVisualizerMode ? <Sparkles size={15} /> : <AlignLeft size={15} />}
              </button>

              <div
                role="group"
                aria-label="Lyrics display tier"
                data-testid="now-playing-lyrics-tier-toggle"
                className="inline-flex items-center rounded-lg bg-white/[0.06] border border-white/10 p-0.5 text-[10px] shrink-0"
              >
                {LYRICS_DISPLAY_TIERS.map((tier) => {
                  const selected = lyricsDisplayTier === tier;
                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => void updateSettings({ 'lyrics.displayTier': tier })}
                      className={`px-1.5 py-0.5 rounded-md font-semibold capitalize transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast,white)]'
                          : 'text-white/65 hover:text-white'
                      }`}
                    >
                      {tier}
                    </button>
                  );
                })}
              </div>

              {/* Unified Studio Tools (Karaoke, Practice A-B Loop, Auto-Mix, Autoplay Radio, Equalizer) */}
              <div ref={studioToolsRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="now-playing-studio-tools-toggle"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsStudioToolsOpen((prev) => !prev);
                  }}
                  className={`relative w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                    isStudioToolsOpen ||
                    karaokeEnabled ||
                    abLoop.active ||
                    Math.abs(playbackRate - 1.0) > 0.01 ||
                    automixEnabled
                      ? 'bg-white/20 text-white border border-white/25'
                      : 'bg-white/[0.06] text-white/60 hover:text-white hover:bg-white/12'
                  }`}
                  title="Studio Tools (Karaoke, Practice Loop, Auto-Mix, Radio, EQ)"
                  aria-label="Studio Tools"
                >
                  <SlidersHorizontal size={15} />
                  {(karaokeEnabled ||
                    abLoop.active ||
                    Math.abs(playbackRate - 1.0) > 0.01 ||
                    automixEnabled) && (
                    <span
                      data-testid="studio-tools-active-dot"
                      className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#FA2D48] shadow-[0_0_8px_rgba(250,45,72,0.9)]"
                    />
                  )}
                </button>

                {isStudioToolsOpen && (
                  <div
                    data-testid="studio-tools-popover"
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-11 left-0 w-80 max-h-[70vh] overflow-y-auto p-3.5 rounded-2xl bg-[#141620]/95 backdrop-blur-2xl border border-white/15 shadow-2xl text-white z-40 space-y-3"
                  >
                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal size={13} className="text-[#FA2D48]" />
                        <span className="text-xs font-bold tracking-tight">Studio Tools</span>
                      </div>
                      <span className="text-[10px] text-white/50">Live Audio & Mix</span>
                    </div>

                    {/* 1. Real-Time Vocal / Karaoke Fader */}
                    <div className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Mic2 size={13} className="text-[#FA2D48]" />
                          <span className="text-[11px] font-bold">Vocal Level Fader</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextEnabled = !karaokeEnabled;
                            setKaraokeEnabled(nextEnabled);
                            if (nextEnabled && Math.abs(karaokeVocalLevel - 1.0) < 0.02 && !karaokeIsolateVocals) {
                              setKaraokeVocalLevel(0.0);
                              void setSettingsVocalLevel(0.0);
                            } else if (!nextEnabled) {
                              setKaraokeIsolateVocals(false);
                              setKaraokeVocalLevel(1.0);
                              void setSettingsVocalLevel(1.0);
                            }
                          }}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors cursor-pointer ${
                            karaokeEnabled
                              ? 'bg-[#FA2D48] text-white'
                              : 'bg-white/10 text-white/70 hover:bg-white/20'
                          }`}
                        >
                          {karaokeEnabled ? 'On' : 'Bypass'}
                        </button>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-white/70">
                          <span>
                            {!karaokeEnabled || (!karaokeIsolateVocals && Math.abs(karaokeVocalLevel - 1.0) < 0.02)
                              ? '100% Original (Zero-CPU Bypass)'
                              : karaokeIsolateVocals || karaokeVocalLevel >= 1.98
                              ? 'Acapella Solo'
                              : karaokeVocalLevel <= 0.02
                              ? '0% Instrumental'
                              : karaokeVocalLevel < 1.0
                              ? `${Math.round(karaokeVocalLevel * 100)}% Vocal`
                              : 'Blend -> Acapella'}
                          </span>
                          <span className="font-mono">{Math.round(karaokeVocalLevel * 100)}%</span>
                        </div>
                        <input
                          aria-label="Vocal Level"
                          type="range"
                          min="0"
                          max="2"
                          step="0.02"
                          value={karaokeVocalLevel}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            setKaraokeVocalLevel(v);
                            const isSolo = v >= 1.98;
                            setKaraokeIsolateVocals(isSolo);
                            setKaraokeEnabled(Math.abs(v - 1.0) >= 0.02 || isSolo);
                            void setSettingsVocalLevel(v);
                          }}
                          className="w-full h-1.5 accent-[#FA2D48] bg-white/20 rounded-lg cursor-pointer"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setKaraokeEnabled(true);
                            setKaraokeIsolateVocals(false);
                            setKaraokeVocalLevel(0.0);
                            void setSettingsVocalLevel(0.0);
                          }}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors cursor-pointer ${
                            karaokeEnabled && !karaokeIsolateVocals && karaokeVocalLevel <= 0.05
                              ? 'bg-[#FA2D48]/30 text-white border border-[#FA2D48]/50'
                              : 'bg-white/5 text-white/70 hover:bg-white/15'
                          }`}
                        >
                          0% Instrumental
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setKaraokeEnabled(false);
                            setKaraokeIsolateVocals(false);
                            setKaraokeVocalLevel(1.0);
                            void setSettingsVocalLevel(1.0);
                          }}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors cursor-pointer ${
                            !karaokeEnabled || (!karaokeIsolateVocals && Math.abs(karaokeVocalLevel - 1.0) < 0.05)
                              ? 'bg-white/20 text-white'
                              : 'bg-white/5 text-white/70 hover:bg-white/15'
                          }`}
                        >
                          100% Original
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setKaraokeEnabled(true);
                            setKaraokeIsolateVocals(true);
                            setKaraokeVocalLevel(2.0);
                            void setSettingsVocalLevel(2.0);
                          }}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors cursor-pointer ${
                            karaokeEnabled && (karaokeIsolateVocals || karaokeVocalLevel >= 1.98)
                              ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-400/50'
                              : 'bg-white/5 text-white/70 hover:bg-white/15'
                          }`}
                        >
                          Acapella Solo
                        </button>
                      </div>
                      <div className="text-[10px] text-white/50 truncate">
                          {isSeparatingVocals
                            ? 'Neural stem…'
                            : hasNeuralStem
                            ? 'Neural Stem Ready'
                            : 'Real-Time Pure-Rust STFT'}
                      </div>
                    </div>

                    {/* 2. Practice A-B Loop & Speed */}
                    <div className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Repeat2 size={13} className="text-sky-400" />
                          <span className="text-[11px] font-bold">Practice A-B Loop & Speed</span>
                        </div>
                        <button
                          type="button"
                          onClick={clearAbLoop}
                          className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[10px] font-semibold cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>

                      <div className="flex items-center justify-between text-[10.5px] font-mono text-sky-200/90 bg-white/5 px-2 py-1 rounded-lg">
                        <span>A: {formatLoopClock(abLoop.startMs)}</span>
                        <span>→</span>
                        <span>B: {formatLoopClock(abLoop.endMs)}</span>
                        <button
                          type="button"
                          onClick={toggleAbLoop}
                          disabled={abLoop.startMs === null || abLoop.endMs === null}
                          className={`px-2 py-0.5 rounded font-sans text-[10px] font-bold cursor-pointer disabled:opacity-40 ${
                            abLoop.active ? 'bg-sky-500 text-black' : 'bg-white/15 text-white'
                          }`}
                        >
                          {abLoop.active ? 'Loop On' : 'Loop Off'}
                        </button>
                      </div>

                      <div className="grid grid-cols-5 gap-1 text-[10px] font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            const pos =
                              usePlayerStore.getState().audioEngine?.getCurrentPositionMs() ??
                              usePlayerStore.getState().positionMs ??
                              0;
                            setAbLoopStart(pos);
                          }}
                          className="py-1 rounded-md bg-white/10 hover:bg-white/20 cursor-pointer"
                        >
                          Set A
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const pos =
                              usePlayerStore.getState().audioEngine?.getCurrentPositionMs() ??
                              usePlayerStore.getState().positionMs ??
                              0;
                            setAbLoopEnd(pos);
                          }}
                          className="py-1 rounded-md bg-white/10 hover:bg-white/20 cursor-pointer"
                        >
                          Set B
                        </button>
                        {[4, 8, 16].map((bars) => (
                          <button
                            key={bars}
                            type="button"
                            onClick={() => void handleSnapBars(bars)}
                            className={`py-1 rounded-md cursor-pointer ${
                              abLoop.barCount === bars && abLoop.active
                                ? 'bg-sky-500 text-black font-bold'
                                : 'bg-white/10 hover:bg-white/20 text-white'
                            }`}
                          >
                            {bars} Bars
                          </button>
                        ))}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-white/75">
                          <span>Speed (Pitch Preserved)</span>
                          <span className="font-mono font-bold text-sky-300">
                            {playbackRate.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          aria-label="Practice Playback Speed"
                          type="range"
                          min={0.5}
                          max={1.5}
                          step={0.05}
                          value={playbackRate}
                          onChange={(e) => setPlaybackRate(clampPlaybackRate(parseFloat(e.target.value)))}
                          className="w-full h-1.5 accent-sky-400 bg-white/20 rounded-lg cursor-pointer"
                        />
                        <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                          {[0.5, 0.75, 0.85, 1.0, 1.25, 1.5].map((spd) => (
                            <button
                              key={spd}
                              type="button"
                              onClick={() => setPlaybackRate(spd)}
                              className={`flex-1 py-0.5 rounded cursor-pointer ${
                                Math.abs(playbackRate - spd) < 0.02
                                  ? 'bg-sky-500 text-black font-bold'
                                  : 'bg-white/10 hover:bg-white/20 text-white/85'
                              }`}
                            >
                              {spd}x
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* 3. Auto-Mix Transitions */}
                    <div className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Sparkles size={13} className="text-violet-400" />
                          <span className="text-[11px] font-bold">Auto-Mix Transitions</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void updateSettings({ 'playback.automixEnabled': !automixEnabled })}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors cursor-pointer ${
                            automixEnabled
                              ? 'bg-violet-500 text-white'
                              : 'bg-white/10 text-white/70 hover:bg-white/20'
                          }`}
                        >
                          {automixEnabled ? 'On' : 'Off'}
                        </button>
                      </div>
                      <select
                        aria-label="Auto-Mix Mode"
                        value={automixMode}
                        onChange={(e) =>
                          void updateSettings({
                            'playback.automixMode': e.target.value as 'neural_beat' | 'smooth_crossfade' | 'gapless',
                          })
                        }
                        className="w-full rounded-lg bg-white/10 border border-white/15 px-2 py-1 text-[11px] text-white focus:outline-none cursor-pointer"
                      >
                        <option value="neural_beat" className="bg-[#161822]">Neural Beat-Matched</option>
                        <option value="smooth_crossfade" className="bg-[#161822]">Smooth Crossfade</option>
                        <option value="gapless" className="bg-[#161822]">Gapless Cut</option>
                      </select>
                    </div>

                    {/* 4. Autoplay Radio & 5. Equalizer / AutoEQ */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => toggleAutoplay()}
                        className={`flex items-center justify-between px-2.5 py-2 rounded-xl border text-[11px] font-semibold cursor-pointer transition-colors ${
                          autoplayEnabled
                            ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                            : 'bg-white/[0.04] border-white/10 text-white/75 hover:bg-white/10'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Radio size={12} />
                          <span>Autoplay</span>
                        </span>
                        <span className="text-[10px]">{autoplayEnabled ? 'On' : 'Off'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsStudioToolsOpen(false);
                          setEqualizerOpen(true);
                        }}
                        className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-white/85 cursor-pointer transition-colors"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Sliders size={12} className="text-cyan-300" />
                          <span>Equalizer</span>
                        </span>
                        <span className="text-[10px] text-white/45">AutoEQ</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div
                onWheel={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  adjustVolumeRelative(e.deltaY < 0 ? 0.05 : -0.05);
                }}
                className="flex-1 min-w-0 flex items-center justify-center gap-2.5"
                title="Volume (Scroll wheel supported)"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleMute();
                  }}
                  className="text-[var(--color-text-secondary)] hover:text-white cursor-pointer shrink-0"
                >
                  {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={isMuted ? 0 : volume}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setVolume(parseFloat(e.target.value))}
                  className="w-full h-1.5 accent-white bg-white/25 rounded-lg cursor-pointer"
                />
                <OutputSpeakerIcon size={15} className="text-[var(--color-text-secondary)] shrink-0" />
              </div>

              <button
                type="button"
                data-testid="now-playing-queue-toggle"
                onClick={() => {
                  setActiveSidecar((prev) => (prev === 'queue' ? 'lyrics' : 'queue'));
                }}
                className={`w-8 h-8 rounded-lg shrink-0 flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                  activeSidecar === 'queue'
                    ? 'bg-white/20 text-white'
                    : 'bg-white/[0.06] text-white/60 hover:text-white hover:bg-white/12'
                }`}
                title="Toggle Up Next Queue"
                aria-label="Toggle Up Next Queue"
              >
                <ListOrdered size={15} />
              </button>
            </div>
          </div>
          )}

          {/* Right / Centered Column: BORDERLESS FLOATING LYRICS (Classic) or Queue Sidecar */}
          {activeSidecar !== 'none' && !isArtworkFocus && (
            <div
              data-testid="now-playing-sidecar-column"
              style={{
                transition:
                  'flex-grow 450ms cubic-bezier(0.22, 1, 0.36, 1), width 450ms cubic-bezier(0.22, 1, 0.36, 1), max-width 450ms cubic-bezier(0.22, 1, 0.36, 1), margin-left 450ms cubic-bezier(0.22, 1, 0.36, 1), opacity 450ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              className={`now-playing-sidecar-transition h-full min-h-0 flex flex-col justify-center overflow-hidden ${
                isLyricsColumnCollapsed
                  ? 'basis-0 grow-0 shrink w-0 max-w-0 ml-0 opacity-0 overflow-hidden pointer-events-none'
                  : isArtworkHidden
                  ? 'flex-1 max-w-4xl mx-auto w-full opacity-100'
                  : 'flex-1 w-full max-w-2xl ml-8 lg:ml-14 opacity-100'
              } ${
                !isLyricsColumnCollapsed &&
                (effectiveIsVisualizerMode && activeSidecar === 'lyrics'
                  ? 'pointer-events-none'
                  : 'pointer-events-auto')
              }`}
            >
              {activeSidecar === 'lyrics' && (
                <div className="now-playing-lyrics borderless-floating-lyrics relative flex-1 h-full flex flex-col justify-center overflow-hidden"
                  onContextMenu={handleOpenVizContextMenu}
                >
                  {!effectiveIsVisualizerMode && !isLyricsTierHidden && (
                    <SyllableLyricsEngine
                      lyricsData={lyricsData}
                      onSeek={seek}
                      fontSize={isArtworkHidden ? 38 : 32}
                      alignment={isArtworkHidden ? vizTextAlign : settingsLyricsAlignment}
                      isLoading={isLoading}
                      forcePlainMode={lyricsDisplayTier === 'plain'}
                      bottomOffsetClass={isArtworkHidden ? 'bottom-24' : 'bottom-6'}
                      className="h-full"
                    />
                  )}
                </div>
              )}

              {activeSidecar === 'queue' && (
                <div className={`liquid-glass now-playing-lyrics now-playing-queue flex-1 ${
                  isArtworkHidden ? 'max-w-xl mx-auto w-full' : 'max-w-lg'
                } h-full rounded-3xl overflow-hidden flex flex-col p-6 backdrop-blur-2xl`}>
                  <div className="flex-1 overflow-y-auto space-y-4 no-scrollbar">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold tracking-widest uppercase text-[var(--color-text-secondary)]">
                        Up Next Queue
                      </h3>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => toggleAutoplay()}
                          className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer transition-colors ${
                            autoplayEnabled
                              ? 'bg-[var(--color-accent)]/25 text-[var(--color-accent)]'
                              : 'bg-white/10 text-white/60 hover:text-white'
                          }`}
                        >
                          Autoplay
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleShuffle()}
                          className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                            isShuffle
                              ? 'bg-[var(--color-accent)]/25 text-[var(--color-accent)]'
                              : 'bg-white/10 text-white/75 hover:text-white'
                          }`}
                        >
                          Shuffle
                        </button>
                        <button
                          type="button"
                          onClick={() => clearQueue()}
                          className="px-2 py-0.5 rounded-md bg-white/10 text-white/75 hover:text-red-400 cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <div className="space-y-3">
                      {tiers.USER_QUEUE.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-[var(--color-accent)]">
                            User Queue
                          </div>
                          {tiers.USER_QUEUE.map((s, idx) =>
                            renderQueueItem(s, 'USER_QUEUE', idx, tiers.USER_QUEUE.length)
                          )}
                        </div>
                      )}

                      {tiers.CONTEXT.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-[var(--color-text-secondary)]">
                            Context Queue
                          </div>
                          {tiers.CONTEXT.slice(0, 20).map((s, idx, arr) =>
                            renderQueueItem(s, 'CONTEXT', idx, arr.length)
                          )}
                        </div>
                      )}

                      {tiers.AUTOPLAY.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-[var(--color-text-secondary)]">
                            Autoplay Radio
                          </div>
                          {tiers.AUTOPLAY.map((s, idx, arr) =>
                            renderQueueItem(s, 'AUTOPLAY', idx, arr.length)
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Auto-Fading Minimal Bottom Control Dock (Centered Lyric Mode / Hide Album Cover / Ambient) */}
      {isArtworkHidden && (
        <div
          data-testid="centered-bottom-control-dock"
          onMouseEnter={() => {
            setIsDockHovered(true);
            revealChrome();
          }}
          onMouseLeave={() => setIsDockHovered(false)}
          className={`absolute bottom-4 inset-x-4 md:inset-x-8 z-20 flex justify-center pointer-events-none transition-all duration-300 ${
            showBottomDock ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
          }`}
        >
          <div
            className={`w-full max-w-5xl rounded-2xl bg-black/50 backdrop-blur-2xl border border-white/12 px-4 py-2.5 shadow-[0_20px_50px_rgba(0,0,0,0.65)] flex items-center gap-4 ${
              showBottomDock ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {/* Compact Track Info + Mini Thumbnail */}
            <div className="flex items-center gap-2.5 min-w-0 w-44 lg:w-56 shrink-0">
              {!hideAlbumCover && (
                <div className="w-9 h-9 rounded-lg overflow-hidden bg-neutral-900 shrink-0 flex items-center justify-center border border-white/10">
                  {isValidImageUrl(displayArtworkUrl) && !artBroken ? (
                    <img
                      src={displayArtworkUrl}
                      alt={currentTrack.title}
                      onError={() => setArtBroken(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Music2 size={15} className="text-white/40" />
                  )}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-white truncate">{currentTrack.title}</div>
                <div className="text-[11px] text-white/60 truncate">
                  <ArtistCredits
                    artist={currentTrack.artist}
                    artists={currentTrack.artists}
                    artistIds={currentTrack.artistIds}
                    onNavigate={(id) => { onClose(); navigateToArtist(id); }}
                  />
                </div>
              </div>
            </div>

            {/* Borderless Transport + Waveform Seekbar */}
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={toggleShuffle}
                  className={`p-1 rounded-full hover:bg-white/10 active:scale-95 transition-all cursor-pointer ${
                    isShuffle ? 'text-[var(--color-accent)] opacity-100' : 'text-white opacity-65 hover:opacity-100'
                  }`}
                  title="Shuffle"
                >
                  <Shuffle size={13} />
                </button>
                <button
                  type="button"
                  onClick={previousTrack}
                  className="p-1 rounded-full text-white hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
                  title="Previous"
                >
                  <PlayerPreviousIcon size={18} />
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  className="p-1.5 rounded-full text-white hover:bg-white/10 active:scale-95 flex items-center justify-center transition-all cursor-pointer"
                  title={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? <PlayerPauseIcon size={22} /> : <PlayerPlayIcon size={22} className="ml-0.5" />}
                </button>
                <button
                  type="button"
                  onClick={advanceQueue}
                  className="p-1 rounded-full text-white hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
                  title="Next"
                >
                  <PlayerNextIcon size={18} />
                </button>
                <button
                  type="button"
                  onClick={cycleRepeatMode}
                  className={`p-1 rounded-full hover:bg-white/10 active:scale-95 transition-all cursor-pointer ${
                    repeatMode !== 'off' ? 'text-[var(--color-accent)] opacity-100' : 'text-white opacity-65 hover:opacity-100'
                  }`}
                  title="Repeat"
                >
                  {repeatMode === 'one' ? <Repeat1 size={13} /> : <Repeat size={13} />}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span ref={elapsedSpanRef} className="text-[10px] font-mono text-white/65 w-8 text-right shrink-0">
                  0:00
                </span>
                <div className="flex-1 min-w-0">
                  <WaveformCanvasSeekbar
                    amplitudes={waveformBuckets}
                    durationMs={durationMs}
                    isPlaying={isPlaying}
                    onSeek={seek}
                    liveBands={livePcmEnergy}
                    abLoop={abLoop}
                    barTimestampsSec={practiceBarsSec}
                    onChangeAbLoop={(a, b) => setAbLoopRange(a, b, null)}
                    height={24}
                  />
                </div>
                <span ref={remainingSpanRef} className="text-[10px] font-mono text-white/65 w-9 text-left shrink-0">
                  -0:00
                </span>
              </div>
            </div>

            {/* Compact Volume & View Toggles */}
            <div className="flex items-center gap-2 shrink-0">
              <div
                onWheel={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  adjustVolumeRelative(e.deltaY < 0 ? 0.05 : -0.05);
                }}
                className="hidden sm:flex items-center gap-1.5 w-24"
                title="Volume (Scroll wheel supported)"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleMute();
                  }}
                  className="text-white/70 hover:text-white cursor-pointer shrink-0"
                >
                  {isMuted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={isMuted ? 0 : volume}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setVolume(parseFloat(e.target.value))}
                  className="w-full h-1 accent-white bg-white/25 rounded-lg cursor-pointer"
                />
              </div>

              <button
                type="button"
                data-testid="lyrics-visualizer-toggle"
                onClick={() => {
                  if (nowPlayingLayout === 'artwork-focus') {
                    setNowPlayingLayout('split');
                    setActiveSidecar('lyrics');
                  } else if (activeSidecar !== 'lyrics') {
                    setActiveSidecar('lyrics');
                  } else {
                    const nextMode = isVisualizerMode ? 'classic' : 'visualizer';
                    setNowPlayingLyricsMode(nextMode);
                    if (nextMode === 'classic' && isFullBleedVisualizer) {
                      setIsFullBleedVisualizer(false);
                    }
                  }
                }}
                onContextMenu={handleOpenVizContextMenu}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                  activeSidecar === 'lyrics' && isVisualizerMode
                    ? 'bg-white/20 text-white'
                    : activeSidecar === 'lyrics'
                    ? 'bg-white/12 text-white/90 hover:bg-white/18'
                    : 'bg-white/[0.06] text-white/60 hover:text-white hover:bg-white/12'
                } ${isNoLyricsSettled ? 'opacity-45' : ''}`}
                title={isNoLyricsSettled ? 'No lyrics available' : 'Toggle Lyrics / Visualizer'}
                aria-label="Toggle Lyrics or Visualizer"
              >
                {isVisualizerMode ? <Sparkles size={14} /> : <AlignLeft size={14} />}
              </button>

              <button
                type="button"
                data-testid="now-playing-queue-toggle"
                onClick={() => {
                  if (isFullBleedVisualizer) setIsFullBleedVisualizer(false);
                  setActiveSidecar((prev) => (prev === 'queue' ? 'lyrics' : 'queue'));
                }}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                  activeSidecar === 'queue'
                    ? 'bg-white/20 text-white'
                    : 'bg-white/[0.06] text-white/60 hover:text-white hover:bg-white/12'
                }`}
                title="Toggle Up Next Queue"
                aria-label="Toggle Up Next Queue"
              >
                <ListOrdered size={14} />
              </button>

              <button
                type="button"
                data-testid="toggle-album-cover"
                onClick={() => {
                  if (isFullBleedVisualizer) setIsFullBleedVisualizer(false);
                  setNowPlayingLayout('split');
                }}
                className="w-8 h-8 rounded-lg flex items-center justify-center bg-white/[0.06] text-white/70 hover:text-white hover:bg-white/15 transition-all cursor-pointer active:scale-95"
                title="Show Album Cover (Split View)"
                aria-label="Show Album Cover"
              >
                <PanelLeft size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Glassmorphic Visualizer & Lyrics Right-Click Context Menu */}
      <VisualizerContextMenu
        isOpen={vizContextMenu.isOpen}
        x={vizContextMenu.x}
        y={vizContextMenu.y}
        onClose={handleCloseVizContextMenu}
        isFullBleed={isFullBleedStage}
        onToggleFullBleed={handleToggleFullBleed}
        onOpenLrcEditor={() => setIsLrcEditorOpen(true)}
        context="now-playing"
      />

      <LrcEditorModal
        isOpen={isLrcEditorOpen}
        onClose={() => setIsLrcEditorOpen(false)}
        track={currentTrack}
        currentLyrics={lyricsData}
        currentPositionMs={usePlayerStore.getState().audioEngine?.getCurrentPositionMs() ?? usePlayerStore.getState().positionMs}
      />
    </div>
  );
});

NowPlayingScreen.displayName = 'NowPlayingScreen';
