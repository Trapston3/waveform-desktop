// src/ui/hooks/useAudioController.ts
// Desktop audio controller managing AudioEngine lifecycle, track advancement, DSP sync, and media session

import { useEffect, useRef } from 'react';
import { isDeadOrStaleRestoredStreamUrl } from '../../audio/AudioEngine';
import { TransitionProcessor } from '../../audio/TransitionProcessor';
import { getSharedWaveFormPlaybackBridge } from '../../lyricVisualizer/bridge/waveFormPlaybackBridge';
import { useLyricVisualizerStore } from '../../lyricVisualizer/state/lyricVisualizerStore';
import { MlAudioService } from '../../services/MlAudioService';
import type { AppSettings } from '../../models/Settings';
import {
  DISCORD_DEFAULT_CLIENT_ID,
  DISCORD_PAUSE_TO_BROWSING_MS,
  DiscordRpcService,
  mapNavigationToBrowsingText,
  type DiscordRpcConfig,
} from '../../services/DiscordRpcService';
import { useOfflineCacheStore } from '../../services/OfflineCacheService';
import { usePartyStore } from '../../services/PartySyncClient';
import { ListeningSessionTracker } from '../../services/StorageService';
import { StreamResolver } from '../../services/StreamResolver';
import { useLibraryStore } from '../../state/libraryStore';
import { useNavigationStore } from '../../state/navigationStore';
import { usePlayerStore } from '../../state/playerStore';
import { useQueueStore } from '../../state/queueStore';
import { useLyricsStore } from '../../state/lyricsStore';
import { useSettingsStore, useUpdateStore } from '../../state/settingsStore';
import {
  consumePendingUpdateSession,
  savePendingUpdateSession,
  saveSyncSession,
  type PersistedPlaybackSession,
} from '../../utils/sessionPersistence';
import { getPlatformBridge, hasPlatformBridge } from '../../platform/index';

const DISCORD_SETTING_KEYS = [
  'scrobble.discordRpcEnabled',
  'scrobble.discordClientId',
  'scrobble.discordDisplayFormat',
  'scrobble.discordShowTimeRemaining',
  'scrobble.discordShowAlbumArt',
  'scrobble.discordShowQualityAndButtons',
] as const;

function buildDiscordConfig(settings: AppSettings): DiscordRpcConfig {
  const rawClientId = settings['scrobble.discordClientId'];
  return {
    enabled: Boolean(settings['scrobble.discordRpcEnabled']),
    clientId:
      typeof rawClientId === 'string' && rawClientId.trim()
        ? rawClientId.trim()
        : DISCORD_DEFAULT_CLIENT_ID,
    displayFormat: settings['scrobble.discordDisplayFormat'] || 'song_on_waveform',
    showTimeRemaining: settings['scrobble.discordShowTimeRemaining'] !== false,
    showAlbumArt: settings['scrobble.discordShowAlbumArt'] !== false,
    showButtons: settings['scrobble.discordShowQualityAndButtons'] !== false,
  };
}

function resolveDurationSec(trackDurationSec: unknown, fallbackDurationMs: number): number {
  if (typeof trackDurationSec === 'number' && Number.isFinite(trackDurationSec) && trackDurationSec > 0) {
    return trackDurationSec;
  }
  return fallbackDurationMs > 0 ? fallbackDurationMs / 1000 : 0;
}

function buildSessionSnapshot(): PersistedPlaybackSession {
  const p = usePlayerStore.getState();
  const q = useQueueStore.getState();
  const enginePos = p.audioEngine ? p.audioEngine.getCurrentPositionMs() : p.positionMs;
  const currentPos = enginePos > 0 ? enginePos : (p.pendingResumePositionMs ?? p.positionMs);
  return {
    version: 1,
    savedAt: Date.now(),
    player: {
      currentTrack: p.currentTrack,
      positionMs: currentPos,
      durationMs: p.durationMs,
      volume: p.volume,
      isMuted: p.isMuted,
      preMuteVolume: p.preMuteVolume,
      isShuffle: p.isShuffle,
      repeatMode: p.repeatMode,
      playbackState: 'PAUSED',
    },
    queue: {
      tiers: q.tiers,
      currentSong: q.currentSong,
      currentTier: q.currentTier,
      currentIndex: q.currentIndex,
      history: q.history.slice(0, 50),
      context: q.context,
    },
  };
}

export function useAudioController() {
  const isInitialized = useRef(false);
  const discordRpcRef = useRef<DiscordRpcService | null>(null);
  const sessionTrackerRef = useRef<ListeningSessionTracker>(new ListeningSessionTracker());

  useEffect(() => {
    if (isInitialized.current) return;
    isInitialized.current = true;

    // 1. Initialize AudioEngine on mount
    const player = usePlayerStore.getState();
    player.initEngine();

    // Sync offline cache limit & pinned badges on startup
    const limitMb = Number(useSettingsStore.getState().settings['storage.cacheSizeLimitMb']) || 5120;
    void useOfflineCacheStore
      .getState()
      .setLimitGb(Math.max(1, Math.min(50, Math.round(limitMb / 1024))))
      .catch(() => {});
    void useOfflineCacheStore.getState().refreshStats().catch(() => {});

    const engine = usePlayerStore.getState().audioEngine;
    const bridge = getSharedWaveFormPlaybackBridge();
    if (engine) {
      engine.onResumeResetToZeroCallback = () => {
        usePlayerStore.getState().syncPositionFromEngine(0);
        bridge.forceResync(0);
      };
    }

    // Update-only session restore: normal cold boot clears startup queue,
    // while relaunch after auto-update (--updated-from) seamlessly restores previous queue & position.
    void (async () => {
      try {
        let isUpdateRelaunch = false;
        if (hasPlatformBridge()) {
          const updState = await getPlatformBridge().updaterGetState?.();
          isUpdateRelaunch = Boolean(updState?.updatedFromVersion);
        }
        const restored = consumePendingUpdateSession(isUpdateRelaunch);
        if (!restored?.player?.currentTrack || usePlayerStore.getState().currentTrack) {
          return;
        }
        useQueueStore.getState().restoreSessionSnapshot(restored);
        const restoredTrack = restored.player.currentTrack;
        const restoredPosMs = restored.player.positionMs || 0;
        usePlayerStore.setState({
          currentTrack: restoredTrack,
          positionMs: restoredPosMs,
          pendingResumePositionMs: restoredPosMs > 0 ? restoredPosMs : null,
          durationMs: restored.player.durationMs || 0,
          volume: restored.player.volume ?? 0.85,
          isMuted: Boolean(restored.player.isMuted),
          preMuteVolume: restored.player.preMuteVolume ?? 0.85,
          isShuffle: useQueueStore.getState().isShuffled,
          repeatMode: restored.player.repeatMode || 'off',
          playbackState: 'PAUSED',
        });
        await usePlayerStore.getState().prepareRestoredTrack(restoredTrack, restoredPosMs);
        if (isDeadOrStaleRestoredStreamUrl(restoredTrack.streamUrl)) {
          const resolver = new StreamResolver();
          const resolved = await resolver.resolve(
            restoredTrack.videoId,
            restoredTrack.title,
            restoredTrack.artist,
            restoredTrack.durationSec
          );
          const latest = usePlayerStore.getState();
          if (
            resolved?.url &&
            latest.currentTrack?.videoId === restoredTrack.videoId &&
            latest.playbackState !== 'PLAYING'
          ) {
            const freshTrack = {
              ...latest.currentTrack,
              streamUrl: resolved.url,
              sourceQuality: resolved.quality || latest.currentTrack.sourceQuality,
            };
            usePlayerStore.setState({
              currentTrack: freshTrack,
              activeStreamQuality: freshTrack.sourceQuality || null,
            });
            await engine?.loadTrack(freshTrack as any, 'active');
            if (restoredPosMs > 0 && usePlayerStore.getState().pendingResumePositionMs !== null) {
              engine?.setPendingResumePosition(restoredPosMs / 1000);
              engine?.applyPendingResumeSeek();
            }
          }
        }
      } catch {
        // Non-fatal update session restore guard
      }
    })();

    let savedBeforeUpdate = false;
    const unsubUpdate = useUpdateStore.subscribe((updState) => {
      const status = updState?.state?.status;
      if ((status === 'downloading' || status === 'installing') && !savedBeforeUpdate) {
        savedBeforeUpdate = true;
        savePendingUpdateSession(buildSessionSnapshot());
      } else if (status === 'idle' || status === 'error') {
        savedBeforeUpdate = false;
      }
    });

    if (engine && player.currentTrack) {
      const restoredTrack = player.currentTrack;
      const restoredPosMs = player.pendingResumePositionMs ?? player.positionMs;
      player.prepareRestoredTrack(restoredTrack, restoredPosMs).then(async () => {
        if (!isDeadOrStaleRestoredStreamUrl(restoredTrack.streamUrl)) {
          return;
        }
        try {
          const resolver = new StreamResolver();
          const resolved = await resolver.resolve(
            restoredTrack.videoId,
            restoredTrack.title,
            restoredTrack.artist,
            restoredTrack.durationSec
          );
          const latest = usePlayerStore.getState();
          if (
            !resolved?.url ||
            latest.currentTrack?.videoId !== restoredTrack.videoId ||
            latest.playbackState === 'PLAYING'
          ) {
            return;
          }
          const freshTrack = {
            ...latest.currentTrack,
            streamUrl: resolved.url,
            sourceQuality: resolved.quality || latest.currentTrack.sourceQuality,
          };
          usePlayerStore.setState({
            currentTrack: freshTrack,
            activeStreamQuality: freshTrack.sourceQuality || null,
          });
          await engine.loadTrack(freshTrack as any, 'active');
          if (restoredPosMs > 0 && usePlayerStore.getState().pendingResumePositionMs !== null) {
            engine.setPendingResumePosition(restoredPosMs / 1000);
            engine.applyPendingResumeSeek();
          }
        } catch {
          // Non-fatal: user can still press play to trigger fresh resolution
        }
      });
    }

    // 2. Listen for track completion on audio deck to advance queue
    let unsubEnded: (() => void) | null = null;
    if (engine) {
      unsubEnded = engine.onTrackEnded(() => {
        useQueueStore.getState().advanceQueue();
      });
    }

    // 3. Apply initial persisted DSP / AutoEQ state & subscribe to settingsStore changes
    if (engine) {
      const initialSettings = useSettingsStore.getState().settings;
      try {
        if (Array.isArray(initialSettings['dsp.equalizerBands'])) {
          engine.setEqualizerBands(initialSettings['dsp.equalizerBands']);
        }
      } catch {}
      try {
        engine.setSpatialAudio(
          Boolean(initialSettings['dsp.spatialAudioEnabled']),
          initialSettings['dsp.spatialWidthGain']
        );
      } catch {}
      try {
        const ae = initialSettings.audioEngine;
        if (ae) {
          engine.setAudioBackend?.(ae.backend);
          engine.setExclusiveMode?.(Boolean(ae.exclusiveMode));
          engine.setLoudnessConfig?.({
            enabled: Boolean(ae.loudnessNormalization),
            targetLufs: Number(ae.targetLufs ?? -14),
            truePeakLimiter: Boolean(ae.truePeakLimiter ?? true),
          });
        }
        const ml = initialSettings.mlAudio;
        if (ml) {
          engine.setVocalLevel?.(Number(ml.vocalLevel ?? 1.0), Number(ml.vocalLevel ?? 1.0) >= 1.98);
          engine.setAutomixConfig?.({
            enabled: Boolean(ml.automixEnabled ?? initialSettings['playback.automixEnabled']),
            style: ml.automixStyle ?? 'auto',
            preferredBars: ml.automixTransitionBars ?? 8,
            maxRampBpmPerBar: 2.5,
          });
        }
      } catch {}
      const initialAutoEqEnabled = Boolean(initialSettings['dsp.autoEqEnabled']);
      const initialAutoEqProfile = initialSettings['dsp.autoEqSelectedProfile'];
      const initialBindings = initialSettings['dsp.deviceAutoEqProfiles'];
      const initialAutoSwitch = initialSettings['dsp.autoSwitchAutoEq'] !== false;

      engine.startDeviceMonitoring?.();
      if (initialAutoSwitch && initialBindings && Object.keys(initialBindings).length > 0) {
        void (async () => {
          try {
            const devices = await engine.getOutputDevices?.();
            const activeDev =
              devices?.find((d) => d.deviceId === engine.currentOutputDeviceId) ||
              devices?.[0] || {
                deviceId: engine.currentOutputDeviceId,
                label: engine.currentOutputDeviceLabel,
              };
            const res = await engine.applyAutoEqForDevice?.(
              activeDev,
              initialBindings,
              initialAutoEqEnabled && initialAutoEqProfile ? initialAutoEqProfile : ''
            );
            usePlayerStore.setState({ activeAutoEqProfile: engine.autoEqProfile });
            if (res?.reason === 'matched' && res.profileName) {
              usePlayerStore
                .getState()
                .showStatusToast(`AutoEQ switched to ${res.profileName} for ${res.deviceLabel}`);
            }
          } catch {
            // Non-fatal in headless test environments
          }
        })();
      } else {
        void usePlayerStore
          .getState()
          .loadAutoEqProfile(initialAutoEqEnabled && initialAutoEqProfile ? initialAutoEqProfile : '')
          .catch(() => {});
      }
    }

    const unsubDeviceChange =
      engine?.subscribeOutputDeviceChange?.((dev) => {
        const latestSettings = useSettingsStore.getState().settings;
        if (latestSettings['dsp.autoSwitchAutoEq'] === false) return;
        const bindings = latestSettings['dsp.deviceAutoEqProfiles'];
        const fallback =
          latestSettings['dsp.autoEqEnabled'] && latestSettings['dsp.autoEqSelectedProfile']
            ? latestSettings['dsp.autoEqSelectedProfile']
            : '';
        void engine
          .applyAutoEqForDevice?.(dev, bindings, fallback)
          .then((res) => {
            usePlayerStore.setState({ activeAutoEqProfile: engine.autoEqProfile });
            if (!res) return;
            if (res.reason === 'matched' && res.profileName) {
              usePlayerStore
                .getState()
                .showStatusToast(`AutoEQ switched to ${res.profileName} for ${res.deviceLabel}`);
            } else if (res.reason === 'fallback' && res.profileName) {
              usePlayerStore
                .getState()
                .showStatusToast(`AutoEQ reset to ${res.profileName} for ${res.deviceLabel}`);
            } else {
              usePlayerStore
                .getState()
                .showStatusToast(`AutoEQ bypassed for ${res.deviceLabel}`);
            }
          })
          .catch(() => {});
      }) ?? null;

    const unsubSettings = useSettingsStore.subscribe((state, prevState) => {
      if (!engine) return;

      // Equalizer bands
      if (state.settings['dsp.equalizerBands'] !== prevState?.settings?.['dsp.equalizerBands']) {
        try {
          engine.setEqualizerBands(state.settings['dsp.equalizerBands']);
        } catch {}
      }

      // Spatial Audio
      if (
        state.settings['dsp.spatialAudioEnabled'] !== prevState?.settings?.['dsp.spatialAudioEnabled'] ||
        state.settings['dsp.spatialWidthGain'] !== prevState?.settings?.['dsp.spatialWidthGain']
      ) {
        engine.setSpatialAudio(
          state.settings['dsp.spatialAudioEnabled'],
          state.settings['dsp.spatialWidthGain']
        );
      }

      // AutoEQ profile & enable/disable toggle -> update both audioEngine & playerStore.activeAutoEqProfile
      if (
        state.settings['dsp.autoEqSelectedProfile'] !== prevState?.settings?.['dsp.autoEqSelectedProfile'] ||
        state.settings['dsp.autoEqEnabled'] !== prevState?.settings?.['dsp.autoEqEnabled']
      ) {
        const autoEqEnabled = Boolean(state.settings['dsp.autoEqEnabled']);
        const profile = state.settings['dsp.autoEqSelectedProfile'];
        void usePlayerStore
          .getState()
          .loadAutoEqProfile(autoEqEnabled && profile ? profile : '')
          .catch(() => {});
      }

      if (state.settings.audioEngine !== prevState?.settings?.audioEngine && state.settings.audioEngine) {
        const ae = state.settings.audioEngine;
        engine.setAudioBackend?.(ae.backend);
        engine.setExclusiveMode?.(Boolean(ae.exclusiveMode));
        engine.setLoudnessConfig?.({
          enabled: Boolean(ae.loudnessNormalization),
          targetLufs: Number(ae.targetLufs ?? -14),
          truePeakLimiter: Boolean(ae.truePeakLimiter ?? true),
        });
      }

      if (state.settings.mlAudio !== prevState?.settings?.mlAudio && state.settings.mlAudio) {
        const ml = state.settings.mlAudio;
        engine.setVocalLevel?.(Number(ml.vocalLevel ?? 1.0), Number(ml.vocalLevel ?? 1.0) >= 1.98);
        engine.setAutomixConfig?.({
          enabled: Boolean(ml.automixEnabled),
          style: ml.automixStyle ?? 'auto',
          preferredBars: ml.automixTransitionBars ?? 8,
          maxRampBpmPerBar: 2.5,
        });
      }
    });

    const unsubNative =
      engine?.subscribeNativeState?.((snap: any) => {
        if (!snap) return;
        const p = usePlayerStore.getState();
        if (snap.automix) {
          p.setAutoMixStatus(Boolean(snap.automix.crossfading), snap.automix.incomingTitle || null);
        }
        if (snap.durationMs > 0 && p.currentTrack) {
          void useLyricsStore
            .getState()
            .refetchWithResolvedDuration?.(p.currentTrack, snap.durationMs / 1000);
        }
      }) ?? null;

    const unsubQueueAbort = useQueueStore.subscribe((state, prev) => {
      if (state.isShuffled !== prev?.isShuffled || state.currentSong?.videoId !== prev?.currentSong?.videoId) {
        engine?.abortAutomix?.();
      }
    });

    return () => {
      if (unsubEnded) unsubEnded();
      if (unsubDeviceChange) unsubDeviceChange();
      if (unsubNative) unsubNative();
      unsubQueueAbort();
      unsubUpdate();
      engine?.stopDeviceMonitoring?.();
      unsubSettings();
    };
  }, []);

  // 3B. Listen Together party state sync for Discord Join button + Discord Rich Presence lifecycle
  useEffect(() => {
    const rpc = discordRpcRef.current ?? (discordRpcRef.current = new DiscordRpcService());
    let scrubDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    const initNow = Date.now();
    let pausedSinceMs: number | null =
      usePlayerStore.getState().playbackState === 'PLAYING' ? null : initNow;
    let lastInteractionAtMs = initNow;
    let lastInteractionRecordedAt = 0;
    let lastPush = {
      videoId: null as string | null,
      isPlaying: false,
      posMs: 0,
      pushedAtMs: 0,
    };

    const clearScrubTimer = () => {
      if (scrubDebounceTimer !== null) {
        clearTimeout(scrubDebounceTimer);
        scrubDebounceTimer = null;
      }
    };

    const syncDiscordPresence = (opts?: { overridePosMs?: number; force?: boolean }) => {
      const now = Date.now();
      const settings = useSettingsStore.getState().settings;
      const p = usePlayerStore.getState();
      const nav = useNavigationStore.getState();
      const party = usePartyStore.getState();

      const enabled = Boolean(settings['scrobble.discordRpcEnabled']);
      if (!enabled) {
        lastPush = { videoId: null, isPlaying: false, posMs: 0, pushedAtMs: 0 };
        rpc.syncLifecycle({
          enabled: false,
          song: p.currentTrack,
          isPlaying: false,
          pausedDurationMs: 0,
          idleDurationMs: 0,
          windowHiddenAndIdle: false,
          nowMs: now,
          force: opts?.force,
        });
        return;
      }

      const isPlaying = p.playbackState === 'PLAYING';
      if (isPlaying && p.currentTrack) {
        pausedSinceMs = null;
      } else if (pausedSinceMs === null) {
        pausedSinceMs = now;
      }

      const pausedDurationMs =
        isPlaying || pausedSinceMs === null ? 0 : Math.max(0, now - pausedSinceMs);
      const idleDurationMs = isPlaying ? 0 : Math.max(0, now - lastInteractionAtMs);
      const hasTrack = Boolean(p.currentTrack);
      const isHidden = typeof document !== 'undefined' && Boolean(document.hidden);
      const windowHiddenAndIdle =
        isHidden &&
        (!hasTrack
          ? idleDurationMs >= 60_000
          : pausedDurationMs >= DISCORD_PAUSE_TO_BROWSING_MS);

      const rawPosMs =
        opts?.overridePosMs ??
        (p.isScrubbing
          ? p.positionMs
          : p.audioEngine
          ? p.audioEngine.getCurrentPositionMs()
          : p.positionMs);
      const posMs = Math.max(0, Math.round(Number.isFinite(rawPosMs) ? rawPosMs : 0));
      const engineDurMs = p.audioEngine ? p.audioEngine.getCurrentDurationMs() : 0;
      const durMs = p.currentTrack
        ? engineDurMs > 0
          ? engineDurMs
          : p.durationMs > 0
          ? p.durationMs
          : Math.round(resolveDurationSec(p.currentTrack.durationSec, 0) * 1000)
        : 0;

      const browsingText = mapNavigationToBrowsingText(nav.current, {
        isSettingsOpen: nav.isSettingsOpen,
        isEqualizerOpen: nav.isEqualizerOpen,
        inPartyRoom: party.status === 'connected',
      });

      const trackForRpc = p.currentTrack
        ? {
            ...p.currentTrack,
            sourceQuality: p.activeStreamQuality || p.currentTrack.sourceQuality,
          }
        : null;

      const mode = rpc.syncLifecycle({
        enabled,
        song: trackForRpc,
        positionMs: posMs,
        durationMs: durMs,
        isPlaying,
        playbackSpeed: 1.0,
        pausedDurationMs,
        idleDurationMs,
        windowHiddenAndIdle,
        browsingText,
        nowMs: now,
        force: opts?.force,
      });

      if (mode === 'playing' || mode === 'paused') {
        lastPush = {
          videoId: p.currentTrack?.videoId ?? null,
          isPlaying: mode === 'playing',
          posMs,
          pushedAtMs: now,
        };
      }
    };

    // Initial mount config & party state (usePartyStore already manages player playback sync via attachPlayerStoreSync)
    const initialParty = usePartyStore.getState();
    rpc.setPartyState(
      initialParty.status === 'connected' ? initialParty.partyCode : null,
      initialParty.lanUrl
    );
    const initialConfig = buildDiscordConfig(useSettingsStore.getState().settings);
    rpc.configure(initialConfig);
    syncDiscordPresence({ force: true });

    const recordInteraction = (forceWake = false) => {
      const now = Date.now();
      const wasIdle = rpc.getPresenceMode() === 'idle';
      lastInteractionAtMs = now;
      if (wasIdle || forceWake) {
        lastInteractionRecordedAt = now;
        syncDiscordPresence({ force: wasIdle });
        return;
      }
      if (now - lastInteractionRecordedAt < 2_000) return;
      lastInteractionRecordedAt = now;
    };

    const onInteractionEvent = () => {
      recordInteraction(false);
    };

    const onVisibilityChange = () => {
      const isVisible = typeof document !== 'undefined' ? !document.hidden : true;
      if (isVisible) {
        recordInteraction(true);
      } else {
        syncDiscordPresence();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', onInteractionEvent, { passive: true });
      window.addEventListener('keydown', onInteractionEvent, { passive: true });
      window.addEventListener('wheel', onInteractionEvent, { passive: true });
      window.addEventListener('focus', onInteractionEvent, { passive: true });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    const unsubParty = usePartyStore.subscribe((party, prevParty) => {
      if (
        party.status === prevParty?.status &&
        party.partyCode === prevParty?.partyCode &&
        party.lanUrl === prevParty?.lanUrl
      ) {
        return;
      }
      rpc.setPartyState(party.status === 'connected' ? party.partyCode : null, party.lanUrl);
      if (useSettingsStore.getState().settings['scrobble.discordRpcEnabled']) {
        syncDiscordPresence({ force: true });
      }
    });

    const unsubDiscordSettings = useSettingsStore.subscribe((state, prevState) => {
      const changed = DISCORD_SETTING_KEYS.some(
        (key) => state.settings[key] !== prevState?.settings?.[key]
      );
      if (!changed) return;

      const cfg = buildDiscordConfig(state.settings);
      rpc.configure(cfg);
      if (!cfg.enabled) {
        clearScrubTimer();
        lastPush = { videoId: null, isPlaying: false, posMs: 0, pushedAtMs: 0 };
        rpc.clearActivity();
        return;
      }
      lastInteractionAtMs = Date.now();
      syncDiscordPresence({ force: true });
    });

    const unsubNav = useNavigationStore.subscribe((nav, prevNav) => {
      if (
        nav.current === prevNav?.current &&
        nav.isSettingsOpen === prevNav?.isSettingsOpen &&
        nav.isEqualizerOpen === prevNav?.isEqualizerOpen
      ) {
        return;
      }
      lastInteractionAtMs = Date.now();
      if (usePlayerStore.getState().playbackState !== 'PLAYING') {
        syncDiscordPresence();
      }
    });

    const unsubPlayerRpc = usePlayerStore.subscribe((state, prevState) => {
      const trackChanged = state.currentTrack?.videoId !== prevState?.currentTrack?.videoId;
      const playStateChanged = state.playbackState !== prevState?.playbackState;
      if (playStateChanged) {
        if (state.playbackState === 'PLAYING') {
          pausedSinceMs = null;
          lastInteractionAtMs = Date.now();
        } else {
          pausedSinceMs = Date.now();
        }
      }

      if (!state.currentTrack) {
        if (trackChanged) {
          clearScrubTimer();
          lastPush = { videoId: null, isPlaying: false, posMs: 0, pushedAtMs: 0 };
          syncDiscordPresence({ force: true });
        }
        return;
      }

      if (!useSettingsStore.getState().settings['scrobble.discordRpcEnabled']) {
        return;
      }

      const qualityChanged = state.activeStreamQuality !== prevState?.activeStreamQuality;
      const scrubCompleted = Boolean(prevState?.isScrubbing) && !state.isScrubbing;

      if (trackChanged || playStateChanged || qualityChanged || scrubCompleted) {
        clearScrubTimer();
        syncDiscordPresence({
          overridePosMs: scrubCompleted ? state.positionMs : undefined,
          force: true,
        });
        return;
      }

      if (state.isScrubbing) {
        if (state.positionMs !== prevState?.positionMs) {
          clearScrubTimer();
          scrubDebounceTimer = setTimeout(() => {
            scrubDebounceTimer = null;
            syncDiscordPresence({
              overridePosMs: usePlayerStore.getState().positionMs,
              force: true,
            });
          }, 400);
        }
        return;
      }

      if (state.positionMs !== prevState?.positionMs) {
        const expectedPosMs = lastPush.isPlaying
          ? lastPush.posMs + Math.max(0, Date.now() - lastPush.pushedAtMs)
          : lastPush.posMs;
        if (
          lastPush.videoId !== state.currentTrack.videoId ||
          Math.abs(state.positionMs - expectedPosMs) > 2000
        ) {
          syncDiscordPresence({
            overridePosMs: state.positionMs,
            force: true,
          });
        }
      }
    });

    const lifecycleInterval = setInterval(() => {
      if (usePlayerStore.getState().playbackState !== 'PLAYING') {
        syncDiscordPresence();
      }
    }, 10_000);

    return () => {
      clearScrubTimer();
      clearInterval(lifecycleInterval);
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointerdown', onInteractionEvent);
        window.removeEventListener('keydown', onInteractionEvent);
        window.removeEventListener('wheel', onInteractionEvent);
        window.removeEventListener('focus', onInteractionEvent);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      unsubParty();
      unsubDiscordSettings();
      unsubNav();
      unsubPlayerRpc();
      rpc.clearActivity();
    };
  }, []);

  // 3B-2. Native Last.fm & ListenBrainz Scrobbling lifecycle + Settings sync
  useEffect(() => {
    if (!hasPlatformBridge()) return;
    const api = getPlatformBridge();

    const pushScrobbleConfig = (s: AppSettings) => {
      void api.scrobbleConfigure?.({
        lastFmEnabled: Boolean(s['scrobble.lastFmEnabled']),
        lastFmApiKey: String(s['scrobble.lastFmApiKey'] || ''),
        lastFmApiSecret: String(s['scrobble.lastFmApiSecret'] || ''),
        lastFmSessionKey: String(s['scrobble.lastFmSessionKey'] || ''),
        listenBrainzEnabled: Boolean(s['scrobble.listenBrainzEnabled']),
        listenBrainzToken: String(s['scrobble.listenBrainzToken'] || ''),
      });
    };

    pushScrobbleConfig(useSettingsStore.getState().settings);

    const unsubSettings = useSettingsStore.subscribe((state, prevState) => {
      const keys: (keyof AppSettings)[] = [
        'scrobble.lastFmEnabled',
        'scrobble.lastFmApiKey',
        'scrobble.lastFmApiSecret',
        'scrobble.lastFmSessionKey',
        'scrobble.listenBrainzEnabled',
        'scrobble.listenBrainzToken',
      ];
      if (keys.some((k) => state.settings[k] !== prevState?.settings?.[k])) {
        pushScrobbleConfig(state.settings);
      }
    });

    let activeSession: {
      videoId: string;
      title: string;
      artist: string;
      album?: string;
      durationSec: number;
      startedAtSec: number;
      playedSec: number;
      lastTickMs: number;
      nowPlayingSent: boolean;
      scrobbled: boolean;
    } | null = null;

    const resetSession = (track: NonNullable<ReturnType<typeof usePlayerStore.getState>['currentTrack']>) => {
      const durSec = resolveDurationSec(track.durationSec, usePlayerStore.getState().durationMs);
      activeSession = {
        videoId: track.videoId,
        title: track.title || 'Untitled',
        artist: track.artist || 'Unknown Artist',
        album: track.album || track.albumName || undefined,
        durationSec: durSec,
        startedAtSec: Math.floor(Date.now() / 1000),
        playedSec: 0,
        lastTickMs: Date.now(),
        nowPlayingSent: false,
        scrobbled: false,
      };
    };

    const tickScrobble = () => {
      const state = usePlayerStore.getState();
      const s = useSettingsStore.getState().settings;
      if (!s['scrobble.lastFmEnabled'] && !s['scrobble.listenBrainzEnabled']) return;
      const track = state.currentTrack;
      if (!track || !track.videoId) {
        activeSession = null;
        return;
      }
      if (!activeSession || activeSession.videoId !== track.videoId) {
        resetSession(track);
      }
      if (!activeSession) return;
      const now = Date.now();
      const liveDurSec = resolveDurationSec(track.durationSec, state.durationMs);
      if (liveDurSec > activeSession.durationSec) {
        activeSession.durationSec = liveDurSec;
      }

      if (state.playbackState === 'PLAYING' && !state.isScrubbing) {
        const dtSec = Math.min(2, Math.max(0, (now - activeSession.lastTickMs) / 1000));
        activeSession.playedSec += dtSec;
        if (!activeSession.nowPlayingSent) {
          activeSession.nowPlayingSent = true;
          void api.scrobbleNowPlaying?.({
            trackId: activeSession.videoId,
            title: activeSession.title,
            artist: activeSession.artist,
            album: activeSession.album,
            durationSec: activeSession.durationSec || undefined,
            startedAtSec: activeSession.startedAtSec,
          });
        }
        const dur = activeSession.durationSec;
        const meetsRule =
          (dur >= 30 && (activeSession.playedSec >= 240 || activeSession.playedSec >= dur * 0.5)) ||
          (dur <= 0 && activeSession.playedSec >= 30);
        if (!activeSession.scrobbled && meetsRule) {
          activeSession.scrobbled = true;
          void api.scrobbleSubmit?.({
            trackId: activeSession.videoId,
            title: activeSession.title,
            artist: activeSession.artist,
            album: activeSession.album,
            durationSec: dur || undefined,
            startedAtSec: activeSession.startedAtSec,
          });
        }
      }
      activeSession.lastTickMs = now;
    };

    const unsubPlayer = usePlayerStore.subscribe((state, prevState) => {
      if (state.currentTrack?.videoId !== prevState?.currentTrack?.videoId) {
        if (state.currentTrack?.videoId) {
          resetSession(state.currentTrack);
        } else {
          activeSession = null;
        }
      }
      tickScrobble();
    });

    const timer = setInterval(tickScrobble, 1000);
    return () => {
      clearInterval(timer);
      unsubPlayer();
      unsubSettings();
    };
  }, []);

  // 3B-3. Customizable Global Hotkeys sync & action dispatcher
  useEffect(() => {
    if (!hasPlatformBridge()) return;
    const api = getPlatformBridge();

    const pushHotkeys = (s: AppSettings) => {
      void api.hotkeysConfigure?.({
        enabled: s['hotkeys.enabled'] !== false,
        bindings:
          s['hotkeys.bindings'] && typeof s['hotkeys.bindings'] === 'object'
            ? s['hotkeys.bindings']
            : {},
      });
    };

    pushHotkeys(useSettingsStore.getState().settings);

    const unsubSettings = useSettingsStore.subscribe((state, prevState) => {
      if (
        state.settings['hotkeys.enabled'] !== prevState?.settings?.['hotkeys.enabled'] ||
        state.settings['hotkeys.bindings'] !== prevState?.settings?.['hotkeys.bindings']
      ) {
        pushHotkeys(state.settings);
      }
    });

    const unsubHotkey = api.onHotkeyTriggered?.((action: string) => {
      if (action === 'playPause') {
        usePlayerStore.getState().togglePlay();
      } else if (action === 'nextTrack') {
        useQueueStore.getState().advanceQueue();
      } else if (action === 'prevTrack') {
        useQueueStore.getState().previousTrack();
      } else if (action === 'jumpBack5s') {
        usePlayerStore.getState().seekRelative(-5000);
      } else if (action === 'toggleKaraoke') {
        const eng = usePlayerStore.getState().audioEngine;
        if (eng) {
          const cur = eng.getKaraokeState();
          eng.setKaraokeMode(!cur.enabled, cur.vocalLevel, cur.isolateVocals);
        }
        window.dispatchEvent(new CustomEvent('waveform:toggle-karaoke'));
      } else if (action === 'cycleVisualizerTheme') {
        const viz = useLyricVisualizerStore.getState();
        viz.cycleStyle?.();
      } else if (action === 'toggleFullscreenAmbient') {
        window.dispatchEvent(new CustomEvent('waveform:toggle-ambient-fullscreen'));
      }
    });

    return () => {
      unsubSettings();
      if (typeof unsubHotkey === 'function') unsubHotkey();
    };
  }, []);

  // 3C. Tray playback commands & minimize/close-to-tray behavior sync
  useEffect(() => {
    const api = hasPlatformBridge() ? getPlatformBridge() : undefined;
    const syncTrayBehavior = (settings: AppSettings) => {
      void api?.setTrayBehavior?.({
        minimizeToTray: Boolean(settings['ui.minimizeToTray']),
        closeToTray: Boolean(settings['ui.closeToTray']),
      });
    };

    syncTrayBehavior(useSettingsStore.getState().settings);

    const unsubTraySettings = useSettingsStore.subscribe((state, prevState) => {
      if (
        state.settings['ui.minimizeToTray'] !== prevState?.settings?.['ui.minimizeToTray'] ||
        state.settings['ui.closeToTray'] !== prevState?.settings?.['ui.closeToTray']
      ) {
        syncTrayBehavior(state.settings);
      }
    });

    const unsubMediaCommand = api?.onMediaCommand?.((command: string) => {
      if (command === 'toggle-playback') {
        usePlayerStore.getState().togglePlay();
      } else if (command === 'next-track') {
        useQueueStore.getState().advanceQueue();
      } else if (command === 'prev-track') {
        useQueueStore.getState().previousTrack();
      }
    });

    return () => {
      unsubTraySettings();
      if (typeof unsubMediaCommand === 'function') {
        unsubMediaCommand();
      }
    };
  }, []);

  // 4. Update navigator.mediaSession when currentTrack or playbackState changes
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const playbackState = usePlayerStore((s) => s.playbackState);
  const abLoop = usePlayerStore((s) => s.abLoop);

  // 3B-4. Tight Practice A-B Loop Watcher (jumps back cleanly at B -> A)
  useEffect(() => {
    if (
      playbackState !== 'PLAYING' ||
      !abLoop.active ||
      abLoop.startMs === null ||
      abLoop.endMs === null ||
      abLoop.endMs <= abLoop.startMs
    ) {
      return;
    }
    const timer = setInterval(() => {
      const state = usePlayerStore.getState();
      const engine = state.audioEngine;
      const loop = state.abLoop;
      if (
        !engine ||
        state.playbackState !== 'PLAYING' ||
        state.isScrubbing ||
        !loop.active ||
        loop.startMs === null ||
        loop.endMs === null ||
        loop.endMs <= loop.startMs
      ) {
        return;
      }
      const posMs = engine.getCurrentPositionMs();
      if (posMs >= loop.endMs - 25) {
        engine.seek(loop.startMs);
        state.syncPositionFromEngine(loop.startMs);
        getSharedWaveFormPlaybackBridge().forceResync(loop.startMs / 1000);
      }
    }, 35);
    return () => clearInterval(timer);
  }, [playbackState, abLoop.active, abLoop.startMs, abLoop.endMs]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    if (currentTrack) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title || 'Unknown Title',
        artist: currentTrack.artist || 'Unknown Artist',
        album: currentTrack.album || 'WaveForm',
        artwork: currentTrack.thumbnailUrl
          ? [{ src: currentTrack.thumbnailUrl, sizes: '512x512', type: 'image/jpeg' }]
          : [],
      });
    } else {
      navigator.mediaSession.metadata = null;
    }

    navigator.mediaSession.playbackState =
      playbackState === 'PLAYING'
        ? 'playing'
        : playbackState === 'PAUSED'
        ? 'paused'
        : 'none';

    try {
      navigator.mediaSession.setActionHandler('play', () => {
        usePlayerStore.getState().play();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        usePlayerStore.getState().pause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        useQueueStore.getState().previousTrack();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        useQueueStore.getState().advanceQueue();
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime !== undefined && details.seekTime !== null) {
          usePlayerStore.getState().seek(details.seekTime * 1000);
        }
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        usePlayerStore.getState().pause();
        usePlayerStore.getState().seek(0);
      });
    } catch {}
  }, [currentTrack, playbackState]);

  // 5. Real-media playback progress, continuous 1s listening telemetry & throttled Zustand store synchronization
  useEffect(() => {
    const tracker = sessionTrackerRef.current;
    const flushSessionEntry = (entry: ReturnType<ListeningSessionTracker['flush']>) => {
      if (!entry) return;
      void useLibraryStore.getState().upsertListeningSession(entry).catch(() => {});
    };

    if (playbackState !== 'PLAYING') {
      flushSessionEntry(tracker.pause(Date.now()));
      return;
    }

    let lastStoreSyncTime = Date.now();

    const timer = setInterval(() => {
      const state = usePlayerStore.getState();
      if (state.playbackState !== 'PLAYING' || !state.currentTrack) return;

      const engine = state.audioEngine;
      if (!engine) return;

      const isNativeActive = engine.getActiveAudioBackend?.() === 'native_rust';
      const activeDeck = engine.activeDeckName === 'active' ? engine.deckA : engine.deckB;
      const el = activeDeck.audioElement;
      const isRealMediaPlaying = isNativeActive
        ? state.playbackState === 'PLAYING'
        : !!el && !el.paused && !el.ended && el.readyState >= 2;

      if (isRealMediaPlaying) {
        const engineTimeSec = engine.getCurrentTime();
        const nextPos = Math.round(engineTimeSec * 1000);
        const engineDur = engine.getCurrentDurationMs();
        const nextDur = engineDur > 0 ? engineDur : state.durationMs;
        const storeTimeSec = state.positionMs / 1000;
        const now = Date.now();
        const durSec = resolveDurationSec(state.currentTrack.durationSec, nextDur);

        const flushed = tracker.onTick({
          song: {
            ...state.currentTrack,
            sourceQuality: state.activeStreamQuality || state.currentTrack.sourceQuality,
          },
          isPlaying: true,
          isSeeking: state.isScrubbing || engine.isSeekingActive(),
          engineTimeSec,
          durationSec: durSec,
          nowMs: now,
        });
        for (const entry of flushed) {
          flushSessionEntry(entry);
        }

        // Drift Watchdog: snap store + lyric visualizer if >1.0s out of sync
        if (
          !state.isScrubbing &&
          !engine.isSeekingActive() &&
          Math.abs(storeTimeSec - engineTimeSec) > 1.0
        ) {
          lastStoreSyncTime = now;
          state.syncPositionFromEngine(nextPos);
          if (nextDur !== state.durationMs) {
            usePlayerStore.setState({ durationMs: nextDur });
          }
          getSharedWaveFormPlaybackBridge().forceResync(engineTimeSec);
        } else if (!state.isScrubbing && now - lastStoreSyncTime >= 1000) {
          lastStoreSyncTime = now;
          usePlayerStore.setState({
            positionMs: nextPos,
            durationMs: nextDur,
          });
        }
      } else if (
        el &&
        (el.getAttribute('src') || el.src) &&
        el.paused &&
        !el.ended &&
        !activeDeck.isPlaying &&
        state.playbackState === 'PLAYING'
      ) {
        usePlayerStore.setState({ playbackState: 'PAUSED' });
      }
    }, 250);

    return () => {
      clearInterval(timer);
      flushSessionEntry(tracker.pause(Date.now()));
      const state = usePlayerStore.getState();
      const engine = state.audioEngine;
      if (engine && state.playbackState === 'PAUSED') {
        const pos = engine.getCurrentPositionMs();
        if (pos > 0) {
          usePlayerStore.setState({
            positionMs: pos,
          });
        }
      }
    };
  }, [playbackState, currentTrack?.videoId]);

  // 6. Persist exact state before page reload (F5 / Ctrl+R) or window close
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleUnload = () => {
      const pendingReplay = sessionTrackerRef.current.flush(Date.now());
      if (pendingReplay) {
        try {
          void useLibraryStore.getState().upsertListeningSession(pendingReplay);
        } catch {}
      }
      saveSyncSession(buildSessionSnapshot());
    };

    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
    };
  }, []);

  // 7. Neural beat/downbeat + vocal-silence analysis hook for active tracks
  useEffect(() => {
    const engine = usePlayerStore.getState().audioEngine;
    if (!currentTrack?.videoId) {
      engine?.setTrackBeatAnalysis(null);
      useLyricVisualizerStore.getState().setVocalSilenceRanges([]);
      return;
    }

    let cancelled = false;
    const trackId = currentTrack.videoId;
    const url =
      currentTrack.streamUrl ||
      (currentTrack.localFilePath ? `local://${currentTrack.localFilePath}` : null);

    engine?.setTrackBeatAnalysis(null);
    useLyricVisualizerStore.getState().setVocalSilenceRanges([]);

    void MlAudioService.getCachedTrackBeats(trackId)
      .then((cached) => {
        if (cancelled) return cached;
        if (cached) {
          engine?.setTrackBeatAnalysis(cached);
          useLyricVisualizerStore.getState().setVocalSilenceRanges(cached.vocalSilenceRanges);
          return cached;
        }
        if (url && (currentTrack.localFilePath || currentTrack.isLocal)) {
          return MlAudioService.analyzeTrackBeats(trackId, url).then((fresh) => {
            if (!cancelled && fresh) {
              engine?.setTrackBeatAnalysis(fresh);
              useLyricVisualizerStore.getState().setVocalSilenceRanges(fresh.vocalSilenceRanges);
            }
            return fresh;
          });
        }
        return null;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.videoId, currentTrack?.streamUrl, currentTrack?.localFilePath]);

  // 8. Dual-deck Auto-Mix lookahead & beat-matched / vocal-aware smart crossfade
  useEffect(() => {
    if (playbackState !== 'PLAYING' || !currentTrack?.videoId) return;

    let cancelled = false;
    let preloadedPairKey: string | null = null;
    let standbyReadyPairKey: string | null = null;
    let triggeredTrackId: string | null = null;
    let inFlightPreload = false;
    let cachedOutgoingBeats: Awaited<ReturnType<typeof MlAudioService.getCachedTrackBeats>> | null = null;
    let cachedIncomingBeats: Awaited<ReturnType<typeof MlAudioService.getCachedTrackBeats>> | null = null;

    const peekNextTrack = () => {
      const q = useQueueStore.getState();
      const { repeatMode } = usePlayerStore.getState();
      if (repeatMode === 'one') return null;
      if (q.tiers.USER_QUEUE.length > 0) return q.tiers.USER_QUEUE[0];
      if (q.tiers.CONTEXT.length > 0) {
        const nextIdx = q.currentIndex + 1;
        if (nextIdx < q.tiers.CONTEXT.length) return q.tiers.CONTEXT[nextIdx];
        if (repeatMode === 'all') return q.tiers.CONTEXT[0];
      }
      if (q.autoplayEnabled && q.tiers.AUTOPLAY.length > 0) {
        return q.tiers.AUTOPLAY[0];
      }
      return null;
    };

    const timer = setInterval(async () => {
      if (cancelled) return;
      const settings = useSettingsStore.getState().settings;
      if (!settings['playback.automixEnabled']) return;
      const mode = settings['playback.automixMode'] || 'neural_beat';
      if (mode === 'gapless') return;

      const player = usePlayerStore.getState();
      const engine = player.audioEngine;
      if (!engine || player.playbackState !== 'PLAYING' || player.isCrossfading) return;

      const nextSong = peekNextTrack();
      if (!nextSong || !nextSong.videoId || nextSong.videoId === currentTrack.videoId) return;

      const durMs = player.durationMs || (currentTrack.durationSec ? currentTrack.durationSec * 1000 : 0);
      const posMs = engine.getCurrentPositionMs();
      if (durMs <= 20000 || posMs <= 0) return;

      const durationSec = durMs / 1000;
      const positionSec = posMs / 1000;
      const remainingSec = durationSec - positionSec;
      const pairKey = `${currentTrack.videoId}->${nextSong.videoId}`;

      // ~18s prior to end: resolve stream and preload incoming song onto standby deck
      if (remainingSec <= 18 && preloadedPairKey !== pairKey && !inFlightPreload) {
        inFlightPreload = true;
        preloadedPairKey = pairKey;
        try {
          let readySong = nextSong;
          if (!readySong.streamUrl && !readySong.localFilePath) {
            const resolver = new StreamResolver();
            const resolved = await resolver.resolve(
              nextSong.videoId,
              nextSong.title,
              nextSong.artist,
              nextSong.durationSec
            );
            if (cancelled) return;
            if (resolved?.url) {
              readySong = {
                ...nextSong,
                streamUrl: resolved.url,
                sourceQuality: resolved.quality || nextSong.sourceQuality,
              };
            }
          }
          if (readySong.streamUrl || readySong.localFilePath) {
            await engine.loadTrack(readySong as any, 'standby');
            if (cancelled) return;
            standbyReadyPairKey = pairKey;
            if (mode === 'neural_beat') {
              cachedOutgoingBeats = await MlAudioService.getCachedTrackBeats(currentTrack.videoId);
              cachedIncomingBeats = await MlAudioService.getCachedTrackBeats(nextSong.videoId);
            }
          }
        } catch {
          standbyReadyPairKey = null;
        } finally {
          inFlightPreload = false;
        }
      }

      if (standbyReadyPairKey !== pairKey || triggeredTrackId === currentTrack.videoId) return;

      const rawOverlap = Number(settings['playback.automixOverlapSec']) || 6;
      const overlapSec = Math.max(2, Math.min(12, rawOverlap));
      const avoidVocals = settings['playback.automixAvoidVocalOverlap'] !== false;
      let triggerSec = Math.max(5, durationSec - overlapSec);

      if (mode === 'neural_beat' && cachedOutgoingBeats?.downbeats?.length) {
        const window = TransitionProcessor.findBestDownbeatTransitionWindow(
          cachedOutgoingBeats.downbeats,
          durationSec,
          cachedIncomingBeats?.downbeats ?? [],
          settings['playback.automixTransitionBars'] || 4,
          avoidVocals ? cachedOutgoingBeats.vocalSilenceRanges : [],
          cachedOutgoingBeats.bpm || 120
        );
        triggerSec = Math.min(durationSec - 2.0, Math.max(durationSec * 0.55, window.outgoingStartSec));
      }

      if (positionSec >= triggerSec) {
        triggeredTrackId = currentTrack.videoId;
        player.setAutoMixStatus(true, nextSong.title);
        try {
          await engine.crossfade('standby', overlapSec * 1000);
          if (!cancelled) {
            useQueueStore.getState().advanceQueue({ skipLoad: true });
          }
        } catch {
          // Non-fatal: natural track-end listener handles fallback queue advance
        } finally {
          usePlayerStore.getState().setAutoMixStatus(false, null);
        }
      }
    }, 500);

    return () => {
      cancelled = true;
      clearInterval(timer);
      usePlayerStore.getState().setAutoMixStatus(false, null);
    };
  }, [playbackState, currentTrack?.videoId]);

  return {
    play: usePlayerStore.getState().play,
    pause: usePlayerStore.getState().pause,
    togglePlay: usePlayerStore.getState().togglePlay,
    seek: usePlayerStore.getState().seek,
    setVolume: usePlayerStore.getState().setVolume,
    toggleMute: usePlayerStore.getState().toggleMute,
    nextTrack: useQueueStore.getState().advanceQueue,
    previousTrack: useQueueStore.getState().previousTrack,
  };
}
