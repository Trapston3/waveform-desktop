// src/state/lyricsStore.ts
// Centralized state store for dynamic lyrics retrieval, caching, romanization, and async translation

import { create } from 'zustand';
import type { Song } from '../models/Song';
import type { ParsedLyrics } from '../services/LyricsService';
import { LYRIC_PROVIDER_CHAIN, LyricsService } from '../services/LyricsService';
import { StorageService } from '../services/StorageService';
import { hasNonLatinScript } from '../utils/transliterate';
import { useSettingsStore } from './settingsStore';
import { useLyricVisualizerStore } from '../lyricVisualizer/state/lyricVisualizerStore';
import { MlAudioService } from '../services/MlAudioService';
import { getPlatformBridge, hasPlatformBridge } from '../platform/index';

const defaultLyricsPrefStorage = new StorageService();
let lyricsPrefStorage = defaultLyricsPrefStorage;

export function setLyricsPreferenceStorageForTests(storage: StorageService | null): void {
  lyricsPrefStorage = storage ?? defaultLyricsPrefStorage;
}

export type LyricsStatus = 'idle' | 'loading' | 'found' | 'not_found' | 'empty' | 'error';

/**
 * Formats milliseconds as `[mm:ss.xx]` clamped at `00:00.00`.
 */
export function formatLrcTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0));
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const centis = Math.floor((safe % 1000) / 10);
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

function parseLrcStampToMs(minsStr: string, secsStr: string, fracStr?: string): number {
  const mins = parseInt(minsStr, 10) || 0;
  const secs = parseInt(secsStr, 10) || 0;
  const fracRaw = fracStr ? parseInt(fracStr, 10) || 0 : 0;
  const fracMs = fracStr
    ? fracStr.length === 1
      ? fracRaw * 100
      : fracStr.length === 2
      ? fracRaw * 10
      : fracRaw
    : 0;
  return (mins * 60 + secs) * 1000 + fracMs;
}

/**
 * Shifts all `[mm:ss.xx]` line timestamps and inline `<mm:ss.xx>` enhanced timestamps by `deltaMs`,
 * preserving metadata tags (`[ar:]`, `[ti:]`, `[offset:]`, etc.) and clamping at `00:00.00`.
 */
export function shiftLrcTimestamps(rawLrc: string, deltaMs: number): string {
  if (!rawLrc || !Number.isFinite(deltaMs) || Math.round(deltaMs) === 0) return rawLrc;
  const shift = Math.round(deltaMs);
  return rawLrc
    .replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, (_match, m, s, f) => {
      return formatLrcTimestamp(parseLrcStampToMs(m, s, f) + shift);
    })
    .replace(/<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g, (_match, m, s, f) => {
      const shifted = formatLrcTimestamp(parseLrcStampToMs(m, s, f) + shift);
      return `<${shifted.slice(1, -1)}>`;
    });
}

export interface FetchLyricsOptions {
  bypassCache?: boolean;
  pinnedProviderOverride?: string | null;
}

export interface LyricsState {
  currentTrackId: string | null;
  lyricsData: ParsedLyrics | null;
  isLoading: boolean;
  status: LyricsStatus;
  error: string | null;
  pinnedProvider: string | null;
  availableProviders: readonly string[];

  fetchLyricsForTrack: (track: Song | null, options?: FetchLyricsOptions) => Promise<void>;
  reloadLyricsForTrack: (track: Song | null) => Promise<void>;
  refetchWithResolvedDuration: (track: Song, actualDurationSec: number) => Promise<void>;
  setPinnedProviderForTrack: (track: Song, provider: string | null) => Promise<void>;
  setOffsetForTrack: (trackKey: string, offsetMs: number) => Promise<void>;
  syncLineToNow: (
    trackKey: string,
    lineStartMs: number,
    currentPlaybackMs: number
  ) => Promise<number>;
  autoAlignToVocals: (
    track: Song | null,
    audioUrl?: string | null
  ) => Promise<{ offsetMs: number; confidence: number } | null>;
  resetLyricsSyncForTrack: (track: Song) => Promise<void>;
  clearLyrics: () => void;
  setLyricsData: (lyrics: ParsedLyrics | null) => void;
}

function deriveSettledStatus(lyrics: ParsedLyrics | null): LyricsStatus {
  if (!lyrics) return 'not_found';
  return Array.isArray(lyrics.lines) && lyrics.lines.length > 0 ? 'found' : 'empty';
}

function shouldEnrichTranslations(lyrics: ParsedLyrics): boolean {
  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) return false;
  const needsTranslation = lyrics.lines.some(
    (l) => Boolean(l.text?.trim()) && !(l.translatedText || l.translation)?.trim()
  );
  if (!needsTranslation) return false;

  const settings = useSettingsStore.getState()?.settings;
  const scriptMode = settings?.['lyrics.scriptMode'];
  const translationEnabled =
    Boolean(settings?.['lyrics.translationEnabled']) ||
    scriptMode === 'english' ||
    scriptMode === 'romanized_translation' ||
    scriptMode === 'original_translation';
  const hasNonLatin = lyrics.lines.some((l) => hasNonLatinScript(l.text));

  return translationEnabled || hasNonLatin;
}

function scheduleAsyncTranslation(
  trackId: string,
  enriched: ParsedLyrics,
  get: () => LyricsState,
  set: (partial: Partial<LyricsState>) => void,
  cacheKeyArg?: { artist: string; title: string; durationSec?: number },
  api?: any
): void {
  if (!shouldEnrichTranslations(enriched)) return;

  LyricsService.translateLyricsLines(enriched)
    .then((translated) => {
      if (get().currentTrackId !== trackId) return;
      if (translated && translated !== enriched) {
        set({ lyricsData: translated, status: deriveSettledStatus(translated) });
        if (cacheKeyArg && typeof api?.setMetadataCache === 'function') {
          Promise.resolve(api.setMetadataCache(cacheKeyArg, { lyrics: translated })).catch(() => {});
        }
      }
    })
    .catch(() => {});
}

export const useLyricsStore = create<LyricsState>((set, get) => ({
  currentTrackId: null,
  lyricsData: null,
  isLoading: false,
  status: 'idle',
  error: null,
  pinnedProvider: null,
  availableProviders: LYRIC_PROVIDER_CHAIN,

  fetchLyricsForTrack: async (track: Song | null, options?: FetchLyricsOptions) => {
    if (!track) {
      set({
        currentTrackId: null,
        lyricsData: null,
        isLoading: false,
        status: 'idle',
        error: null,
        pinnedProvider: null,
      });
      return;
    }

    const trackId = track.videoId || track.id || 'unknown';
    const bypassCache = Boolean(options?.bypassCache);

    // If already loaded for this track, avoid re-fetching unless explicitly requested
    const current = get();
    if (
      !bypassCache &&
      options?.pinnedProviderOverride === undefined &&
      current.currentTrackId === trackId &&
      current.lyricsData !== null
    ) {
      const nextStatus = deriveSettledStatus(current.lyricsData);
      if (current.status !== nextStatus) {
        set({ status: nextStatus });
      }
      return;
    }

    let persistedPref: { offsetMs?: number; pinnedProvider?: string | null } | null = null;
    try {
      persistedPref = await lyricsPrefStorage.getTrackLyricsPreference(trackId);
    } catch {
      persistedPref = null;
    }

    const activePinnedProvider =
      options?.pinnedProviderOverride !== undefined
        ? options.pinnedProviderOverride
        : persistedPref?.pinnedProvider ?? null;

    // Set loading state (suppresses "No lyrics" flash)
    set({
      currentTrackId: trackId,
      lyricsData: null,
      isLoading: true,
      status: 'loading',
      error: null,
      pinnedProvider: activePinnedProvider,
    });

    if (typeof persistedPref?.offsetMs === 'number' && Number.isFinite(persistedPref.offsetMs)) {
      useLyricVisualizerStore.getState().setSongOffsetMs(persistedPref.offsetMs, trackId);
    }

    const api = hasPlatformBridge() ? getPlatformBridge() : undefined;
    const cacheKeyArg = {
      artist: track.artist || '',
      title: track.title || '',
      durationSec: track.durationSec,
    };

    try {
      // Check per-track custom .lrc/.txt override & persisted offset first
      if (typeof api?.getCustomLyrics === 'function') {
        try {
          const customRec = await api.getCustomLyrics(trackId);
          if (get().currentTrackId !== trackId) return;
          if (customRec && typeof customRec.rawText === 'string' && customRec.rawText.trim()) {
            const isLrc = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(customRec.rawText);
            const parsedCustom = isLrc
              ? LyricsService.parseLrc(customRec.rawText, 'Custom')
              : LyricsService.parsePlainText(customRec.rawText, 'Custom');
            if (isLrc) {
              parsedCustom.lines = parsedCustom.lines.map((l) =>
                LyricsService.interpolateLineSyllables(l)
              );
              parsedCustom.isSynced = true;
            }
            const enrichedCustom = LyricsService.enrichNonLatinLyrics(parsedCustom);
            set({
              lyricsData: enrichedCustom,
              isLoading: false,
              status: deriveSettledStatus(enrichedCustom),
              error: null,
              pinnedProvider: activePinnedProvider,
            });
            if (typeof customRec.offsetMs === 'number' && Number.isFinite(customRec.offsetMs)) {
              useLyricVisualizerStore.getState().setSongOffsetMs(customRec.offsetMs, trackId);
            }
            scheduleAsyncTranslation(trackId, enrichedCustom, get, set, cacheKeyArg, api);
            return;
          }
        } catch {
          // Non-fatal custom lyrics read failure
        }
      }

      if (persistedPref?.offsetMs === undefined && typeof api?.getCustomLyricsOffset === 'function') {
        try {
          const savedOffset = await api.getCustomLyricsOffset(trackId);
          if (typeof savedOffset === 'number' && Number.isFinite(savedOffset) && savedOffset !== 0) {
            useLyricVisualizerStore.getState().setSongOffsetMs(savedOffset, trackId);
          }
        } catch {
          // Non-fatal offset read failure
        }
      }

      // Check embedded track metadata first
      const rawLyricsValue = (track as any).lyrics;
      let rawLyrics: string | null = null;
      if (typeof rawLyricsValue === 'string' && rawLyricsValue.trim()) {
        rawLyrics = rawLyricsValue.trim();
      } else if (Array.isArray(rawLyricsValue) && rawLyricsValue.length > 0) {
        const joined = rawLyricsValue
          .map((item) => (typeof item === 'string' ? item : item?.text || ''))
          .filter(Boolean)
          .join('\n')
          .trim();
        if (joined) rawLyrics = joined;
      }

      let embeddedPlainFallback: { text: string; provider: string } | null = null;
      if (rawLyrics) {
        if (rawLyrics.includes('<tt') || rawLyrics.includes('<span')) {
          const parsed = LyricsService.parseTtml(rawLyrics, 'Embedded');
          const enriched = LyricsService.enrichNonLatinLyrics(parsed);
          if (get().currentTrackId === trackId) {
            set({
              lyricsData: enriched,
              isLoading: false,
              status: deriveSettledStatus(enriched),
              error: null,
              pinnedProvider: activePinnedProvider,
            });
            scheduleAsyncTranslation(trackId, enriched, get, set);
          }
          return;
        } else if (/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(rawLyrics)) {
          const parsed = LyricsService.parseLrc(rawLyrics, 'Embedded');
          const enriched = LyricsService.enrichNonLatinLyrics(parsed);
          if (get().currentTrackId === trackId) {
            set({
              lyricsData: enriched,
              isLoading: false,
              status: deriveSettledStatus(enriched),
              error: null,
              pinnedProvider: activePinnedProvider,
            });
            scheduleAsyncTranslation(trackId, enriched, get, set);
          }
          return;
        } else {
          // Embedded plain text only: preserve as fallback and continue searching synced providers
          embeddedPlainFallback = { text: rawLyrics, provider: 'Embedded' };
        }
      }

      // Check persistent disk cache before hitting network (return immediately only if synced & matches pin)
      let cachedPlainFallback: ParsedLyrics | null = null;
      if (!bypassCache && typeof api?.getMetadataCache === 'function') {
        try {
          const cached = await api.getMetadataCache(cacheKeyArg);
          if (get().currentTrackId !== trackId) return;
          if (cached?.lyrics) {
            const enriched = LyricsService.enrichNonLatinLyrics(cached.lyrics as ParsedLyrics);
            const providerMatchesPin =
              !activePinnedProvider ||
              (enriched.provider || '').toLowerCase() === activePinnedProvider.toLowerCase();
            const isCachedSynced =
              enriched.isSynced !== false && enriched.type !== 'UNSYNCED' && enriched.syncType !== 'plain';
            if (isCachedSynced && providerMatchesPin) {
              set({
                lyricsData: enriched,
                isLoading: false,
                status: deriveSettledStatus(enriched),
                error: null,
                pinnedProvider: activePinnedProvider,
              });
              scheduleAsyncTranslation(trackId, enriched, get, set, cacheKeyArg, api);
              return;
            }
            if (providerMatchesPin) {
              cachedPlainFallback = enriched;
            }
          }
        } catch {
          // Cache read failure is non-fatal
        }
      }

      const parsed = await LyricsService.fetchLyrics(
        trackId,
        track.title || '',
        track.artist || '',
        track.albumName || track.album || undefined,
        track.durationSec,
        embeddedPlainFallback,
        { pinnedProvider: activePinnedProvider, bypassCache }
      );

      // Guard against track changing while fetch was in-flight
      if (get().currentTrackId !== trackId) return;

      const resolvedLyrics = parsed ?? cachedPlainFallback;
      if (resolvedLyrics) {
        const enriched = LyricsService.enrichNonLatinLyrics(resolvedLyrics);
        set({
          lyricsData: enriched,
          isLoading: false,
          status: deriveSettledStatus(enriched),
          error: null,
          pinnedProvider: activePinnedProvider,
        });
        if (typeof api?.setMetadataCache === 'function') {
          Promise.resolve(api.setMetadataCache(cacheKeyArg, { lyrics: enriched })).catch(() => {});
        }
        scheduleAsyncTranslation(trackId, enriched, get, set, cacheKeyArg, api);
      } else {
        set({
          lyricsData: null,
          isLoading: false,
          status: 'not_found',
          error: 'NO_LYRICS',
          pinnedProvider: activePinnedProvider,
        });
      }
    } catch (err: any) {
      if (get().currentTrackId === trackId) {
        set({
          lyricsData: null,
          isLoading: false,
          status: 'error',
          error: err?.message || 'FETCH_FAILED',
          pinnedProvider: activePinnedProvider,
        });
      }
    }
  },

  reloadLyricsForTrack: async (track: Song | null) => {
    set({ currentTrackId: null, lyricsData: null, isLoading: false, status: 'idle', error: null });
    if (track) {
      await get().fetchLyricsForTrack(track, { bypassCache: true });
    }
  },

  setPinnedProviderForTrack: async (track: Song, provider: string | null) => {
    const trackId = track.videoId || track.id || 'unknown';
    const normalizedProvider =
      typeof provider === 'string' && provider.trim() ? provider.trim() : null;
    try {
      await lyricsPrefStorage.saveTrackLyricsPreference(trackId, {
        pinnedProvider: normalizedProvider,
      });
    } catch {
      // Non-fatal persistence failure
    }
    set({ pinnedProvider: normalizedProvider });
    LyricsService.clearCache();
    await get().fetchLyricsForTrack(track, {
      bypassCache: true,
      pinnedProviderOverride: normalizedProvider,
    });
  },

  setOffsetForTrack: async (trackKey: string, offsetMs: number) => {
    const cleanKey = String(trackKey || '').trim();
    if (!cleanKey) return;
    const raw = Number.isFinite(offsetMs) ? Math.round(offsetMs) : 0;
    const safeOffset = Math.max(-60000, Math.min(60000, raw));
    useLyricVisualizerStore.getState().setSongOffsetMs(safeOffset, cleanKey);
    try {
      await lyricsPrefStorage.saveTrackLyricsPreference(cleanKey, { offsetMs: safeOffset });
    } catch {
      // Non-fatal persistence failure
    }
    const api = hasPlatformBridge() ? getPlatformBridge() : undefined;
    if (typeof api?.setCustomLyricsOffset === 'function') {
      try {
        await api.setCustomLyricsOffset(cleanKey, safeOffset);
      } catch {
        // Non-fatal IPC failure
      }
    }
  },

  syncLineToNow: async (trackKey: string, lineStartMs: number, currentPlaybackMs: number) => {
    const cleanKey = String(trackKey || '').trim();
    if (!cleanKey) return 0;
    const raw = Math.round((Number(lineStartMs) || 0) - (Number(currentPlaybackMs) || 0));
    const safeOffset = Math.max(-60000, Math.min(60000, raw));
    await get().setOffsetForTrack(cleanKey, safeOffset);
    return safeOffset;
  },

  autoAlignToVocals: async (track: Song | null, audioUrl?: string | null) => {
    if (!track) return null;
    const trackKey = track.videoId || track.id || '';
    const lyrics = get().lyricsData;
    if (!trackKey || !lyrics?.lines?.length) return null;
    const starts = lyrics.lines
      .filter((l) => Boolean(l.text?.trim()))
      .map((l) => l.startTimeMs / 1000);
    if (starts.length === 0) return null;
    const url =
      audioUrl ||
      track.streamUrl ||
      (track.localFilePath ? `local://${track.localFilePath}` : null);
    try {
      const beatInfo =
        (await MlAudioService.getCachedTrackBeats(trackKey)) ||
        (url ? await MlAudioService.analyzeTrackBeats(trackKey, url) : null);
      if (!beatInfo?.vocalEnvelope?.length) return null;
      const res = await MlAudioService.autoSyncLyrics(
        beatInfo.vocalEnvelope,
        beatInfo.envelopeFps || 10,
        starts
      );
      if (!res || !Number.isFinite(res.offsetMs)) return null;
      // FIXED SIGN: SyncEngine adds autoSyncOffsetMs (`effective = audioTime + offsetMs/1000`),
      // whereas autoSyncLyrics returns `deltaMs = audioTime - lyricTime`, so negate here!
      const appliedOffsetMs = Math.max(
        -60000,
        Math.min(60000, Math.round(-res.offsetMs))
      );
      useLyricVisualizerStore.getState().setAutoSyncOffsetMs(appliedOffsetMs, trackKey);
      return { offsetMs: appliedOffsetMs, confidence: res.confidence };
    } catch {
      return null;
    }
  },

  refetchWithResolvedDuration: async (track: Song, actualDurationSec: number) => {
    if (!track || !Number.isFinite(actualDurationSec) || actualDurationSec <= 10) return;
    const trackId = track.videoId || track.id || '';
    if (!trackId || get().currentTrackId !== trackId) return;
    const prevDur = typeof track.durationSec === 'number' ? track.durationSec : 0;
    if (prevDur > 0 && Math.abs(actualDurationSec - prevDur) <= 6) return;
    const updatedTrack: Song = { ...track, durationSec: Math.round(actualDurationSec) };
    await get().fetchLyricsForTrack(updatedTrack, { bypassCache: true });
  },

  resetLyricsSyncForTrack: async (track: Song) => {
    const trackId = track.videoId || track.id || 'unknown';
    try {
      await lyricsPrefStorage.clearTrackLyricsPreference(trackId);
    } catch {
      // Non-fatal persistence failure
    }
    useLyricVisualizerStore.getState().resetSongOffsetMs(trackId);
    const api = hasPlatformBridge() ? getPlatformBridge() : undefined;
    if (typeof api?.setCustomLyricsOffset === 'function') {
      try {
        await api.setCustomLyricsOffset(trackId, 0);
      } catch {
        // Non-fatal IPC failure
      }
    }
    set({ pinnedProvider: null });
    LyricsService.clearCache();
    await get().fetchLyricsForTrack(track, {
      bypassCache: true,
      pinnedProviderOverride: null,
    });
  },

  clearLyrics: () => {
    set({
      currentTrackId: null,
      lyricsData: null,
      isLoading: false,
      status: 'idle',
      error: null,
      pinnedProvider: null,
    });
  },

  setLyricsData: (lyrics: ParsedLyrics | null) => {
    const enriched = lyrics ? LyricsService.enrichNonLatinLyrics(lyrics) : null;
    set({
      lyricsData: enriched,
      isLoading: false,
      status: enriched ? deriveSettledStatus(enriched) : 'idle',
      error: null,
    });
  },
}));

// If user turns on translation or switches to a translation scriptMode mid-track, enrich live
useSettingsStore.subscribe((state, prevState) => {
  const prevMode = prevState?.settings?.['lyrics.scriptMode'];
  const nextMode = state?.settings?.['lyrics.scriptMode'];
  const prevEnabled = Boolean(prevState?.settings?.['lyrics.translationEnabled']);
  const nextEnabled = Boolean(state?.settings?.['lyrics.translationEnabled']);

  const wantsTranslation =
    nextEnabled ||
    nextMode === 'english' ||
    nextMode === 'romanized_translation' ||
    nextMode === 'original_translation';
  const previouslyWanted =
    prevEnabled ||
    prevMode === 'english' ||
    prevMode === 'romanized_translation' ||
    prevMode === 'original_translation';

  if (wantsTranslation && !previouslyWanted) {
    const { currentTrackId, lyricsData } = useLyricsStore.getState();
    if (currentTrackId && lyricsData) {
      scheduleAsyncTranslation(
        currentTrackId,
        lyricsData,
        useLyricsStore.getState,
        useLyricsStore.setState
      );
    }
  }
});
