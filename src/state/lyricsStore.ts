// src/state/lyricsStore.ts
// Centralized state store for dynamic lyrics retrieval, caching, romanization, and async translation

import { create } from 'zustand';
import type { Song } from '../models/Song';
import type { ParsedLyrics } from '../services/LyricsService';
import { LyricsService } from '../services/LyricsService';
import { hasNonLatinScript } from '../utils/transliterate';
import { useSettingsStore } from './settingsStore';
import { useLyricVisualizerStore } from '../lyricVisualizer/state/lyricVisualizerStore';
import { getPlatformBridge, hasPlatformBridge } from '../platform/index';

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

export interface LyricsState {
  currentTrackId: string | null;
  lyricsData: ParsedLyrics | null;
  isLoading: boolean;
  status: LyricsStatus;
  error: string | null;

  fetchLyricsForTrack: (track: Song | null) => Promise<void>;
  reloadLyricsForTrack: (track: Song | null) => Promise<void>;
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

  fetchLyricsForTrack: async (track: Song | null) => {
    if (!track) {
      set({ currentTrackId: null, lyricsData: null, isLoading: false, status: 'idle', error: null });
      return;
    }

    const trackId = track.videoId || track.id || 'unknown';

    // If already loaded for this track, avoid re-fetching
    const current = get();
    if (current.currentTrackId === trackId && current.lyricsData !== null) {
      const nextStatus = deriveSettledStatus(current.lyricsData);
      if (current.status !== nextStatus) {
        set({ status: nextStatus });
      }
      return;
    }

    // Set loading state (suppresses "No lyrics" flash)
    set({
      currentTrackId: trackId,
      lyricsData: null,
      isLoading: true,
      status: 'loading',
      error: null,
    });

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

      if (typeof api?.getCustomLyricsOffset === 'function') {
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
            });
            scheduleAsyncTranslation(trackId, enriched, get, set);
          }
          return;
        } else {
          // Embedded plain text only: preserve as fallback and continue searching synced providers
          embeddedPlainFallback = { text: rawLyrics, provider: 'Embedded' };
        }
      }

      // Check persistent disk cache before hitting network (return immediately only if synced)
      let cachedPlainFallback: ParsedLyrics | null = null;
      if (typeof api?.getMetadataCache === 'function') {
        try {
          const cached = await api.getMetadataCache(cacheKeyArg);
          if (get().currentTrackId !== trackId) return;
          if (cached?.lyrics) {
            const enriched = LyricsService.enrichNonLatinLyrics(cached.lyrics as ParsedLyrics);
            const isCachedSynced =
              enriched.isSynced !== false && enriched.type !== 'UNSYNCED' && enriched.syncType !== 'plain';
            if (isCachedSynced) {
              set({
                lyricsData: enriched,
                isLoading: false,
                status: deriveSettledStatus(enriched),
                error: null,
              });
              scheduleAsyncTranslation(trackId, enriched, get, set, cacheKeyArg, api);
              return;
            }
            cachedPlainFallback = enriched;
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
        embeddedPlainFallback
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
        });
      }
    } catch (err: any) {
      if (get().currentTrackId === trackId) {
        set({
          lyricsData: null,
          isLoading: false,
          status: 'error',
          error: err?.message || 'FETCH_FAILED',
        });
      }
    }
  },

  reloadLyricsForTrack: async (track: Song | null) => {
    set({ currentTrackId: null, lyricsData: null, isLoading: false, status: 'idle', error: null });
    if (track) {
      await get().fetchLyricsForTrack(track);
    }
  },

  clearLyrics: () => {
    set({ currentTrackId: null, lyricsData: null, isLoading: false, status: 'idle', error: null });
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
    nextEnabled || nextMode === 'romanized_translation' || nextMode === 'original_translation';
  const previouslyWanted =
    prevEnabled || prevMode === 'romanized_translation' || prevMode === 'original_translation';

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
