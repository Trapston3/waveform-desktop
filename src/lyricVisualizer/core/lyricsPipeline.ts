import {
  filterBlankAndInstrumentalLines,
  isBlankOrInstrumentalLineText,
  parseLrc,
} from './lrcParser';
import type {
  ILyricsProvider,
  LyricLine,
  Lyrics,
  LyricsScriptMode,
  LyricWord,
  TrackInfo,
} from './models';
import { synthesizeLyricsWords } from './wordSynthesizer';
import {
  hasNonLatinScript,
  mapRomanizedWords,
  translateLinesToEnglish,
  transliterateToLatin,
  type TranslateLinesOptions,
} from '../../utils/transliterate';

export type NormalizedLyricsScriptMode = 'original' | 'romanized' | 'english';

export function normalizeLyricsScriptMode(
  mode?: LyricsScriptMode | string | null
): NormalizedLyricsScriptMode {
  if (mode === 'english' || mode === 'original_translation') {
    return 'english';
  }
  if (mode === 'romanized' || mode === 'romanized_translation') {
    return 'romanized';
  }
  return 'original';
}

export function selectLyricLineText(
  line: LyricLine,
  mode?: LyricsScriptMode | string | null
): string {
  const normalized = normalizeLyricsScriptMode(mode);
  if (normalized === 'english') {
    const trans = typeof line.translatedText === 'string' ? line.translatedText.trim() : '';
    return trans.length > 0 ? trans : line.text;
  }
  if (normalized === 'romanized') {
    const rom = typeof line.romanizedText === 'string' ? line.romanizedText.trim() : '';
    return rom.length > 0 ? rom : line.text;
  }
  return line.text;
}

export async function enrichLyricsTranslation(
  lyrics: Lyrics,
  options: TranslateLinesOptions = {}
): Promise<Lyrics> {
  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) {
    return lyrics;
  }

  const targetIndices: number[] = [];
  const sourceTexts: string[] = [];

  for (let i = 0; i < lyrics.lines.length; i++) {
    const line = lyrics.lines[i];
    const existingTrans = typeof line.translatedText === 'string' ? line.translatedText.trim() : '';
    const text = (line.text || '').trim();
    if (!text || existingTrans || isBlankOrInstrumentalLineText(text)) continue;
    if (/^(source|written by|lyrics licensed by|provided by):/i.test(text)) continue;
    targetIndices.push(i);
    sourceTexts.push(text);
  }

  if (targetIndices.length === 0) {
    return lyrics;
  }

  try {
    const translated = await translateLinesToEnglish(sourceTexts, options);
    let changed = false;
    const nextLines = lyrics.lines.slice();

    for (let k = 0; k < targetIndices.length; k++) {
      const idx = targetIndices[k];
      const orig = sourceTexts[k];
      const tr = (translated[k] || '').trim();
      if (!tr || tr.toLowerCase() === orig.toLowerCase()) continue;
      nextLines[idx] = {
        ...nextLines[idx],
        translatedText: tr,
      };
      changed = true;
    }

    return changed ? { ...lyrics, lines: nextLines } : lyrics;
  } catch {
    return lyrics;
  }
}

export function enrichLyricsRomanization(lyrics: Lyrics): Lyrics {
  let changed = false;
  const nextLines: LyricLine[] = lyrics.lines.map((line) => {
    const existingRom = typeof line.romanizedText === 'string' ? line.romanizedText.trim() : '';
    const computedRom =
      existingRom.length > 0
        ? existingRom
        : hasNonLatinScript(line.text)
        ? transliterateToLatin(line.text)
        : '';

    if (!computedRom) {
      return line;
    }

    const existingRomWords =
      line.romanizedWords && line.romanizedWords.length > 0 ? line.romanizedWords : null;
    const nextRomWords =
      existingRomWords ?? mapRomanizedWords(line.words, computedRom, line.startSeconds, line.endSeconds);

    if (existingRom === computedRom && existingRomWords) {
      return line;
    }

    changed = true;
    return {
      ...line,
      romanizedText: computedRom,
      romanizedWords: nextRomWords,
    };
  });

  return changed ? { ...lyrics, lines: nextLines } : lyrics;
}

export interface LyricsCacheAdapter {
  getCachedLyrics(songKey: string): Promise<Lyrics | null> | Lyrics | null;
  setCachedLyrics(songKey: string, lyrics: Lyrics): Promise<void> | void;
}

export function buildLyricsCacheKey(track: TrackInfo): string {
  if (track.id && track.id.trim().length > 0) {
    return track.id.trim();
  }
  const artist = (track.artist || 'unknown').trim().toLowerCase();
  const title = (track.title || 'unknown').trim().toLowerCase();
  const dur = Math.round(track.durationSeconds || 0);
  return `${artist}::${title}::${dur}`;
}

export class EmbeddedTrackLyricsProvider implements ILyricsProvider {
  readonly name = 'EmbeddedTrack';
  readonly supportedGranularity = 'Word' as const;

  async getLyricsAsync(track: TrackInfo, signal?: AbortSignal): Promise<Lyrics | null> {
    if (signal?.aborted) return null;

    if (track.parsedLyricsLines && track.parsedLyricsLines.length > 0) {
      let hasWordLevel = false;
      const rawMapped: LyricLine[] = [];
      for (const line of track.parsedLyricsLines) {
        const startSeconds = Math.max(0, line.startTimeMs / 1000);
        if (isBlankOrInstrumentalLineText(line.text)) {
          if (rawMapped.length > 0) {
            const prev = rawMapped[rawMapped.length - 1];
            if (startSeconds > prev.startSeconds && startSeconds < prev.endSeconds) {
              const clampedEnd = Math.max(prev.startSeconds + 0.05, Math.min(prev.endSeconds, startSeconds));
              rawMapped[rawMapped.length - 1] = {
                ...prev,
                endSeconds: clampedEnd,
                words: prev.words.map((w) => ({
                  ...w,
                  startSeconds: Math.min(Math.max(prev.startSeconds, clampedEnd - 0.02), w.startSeconds),
                  endSeconds: Math.max(
                    Math.min(Math.max(prev.startSeconds, clampedEnd - 0.02), w.startSeconds) + 0.02,
                    Math.min(clampedEnd, w.endSeconds)
                  ),
                })),
                ...(prev.romanizedWords
                  ? {
                      romanizedWords: prev.romanizedWords.map((w) => ({
                        ...w,
                        startSeconds: Math.min(Math.max(prev.startSeconds, clampedEnd - 0.02), w.startSeconds),
                        endSeconds: Math.max(
                          Math.min(Math.max(prev.startSeconds, clampedEnd - 0.02), w.startSeconds) + 0.02,
                          Math.min(clampedEnd, w.endSeconds)
                        ),
                      })),
                    }
                  : {}),
              };
            }
          }
          continue;
        }

        const endSeconds = Math.max(startSeconds + 0.05, line.endTimeMs / 1000);
        const words: LyricWord[] =
          line.words && line.words.length > 0
            ? line.words.map((w) => ({
                text: w.text,
                startSeconds: Math.max(startSeconds, w.startTimeMs / 1000),
                endSeconds: Math.max(
                  Math.max(startSeconds, w.startTimeMs / 1000) + 0.02,
                  w.endTimeMs / 1000,
                ),
              }))
            : [];

        if (words.length > 0) {
          hasWordLevel = true;
        }

        const romanizedWords: LyricWord[] | undefined =
          line.romanizedWords && line.romanizedWords.length > 0
            ? line.romanizedWords.map((w) => ({
                text: w.text,
                startSeconds: Math.max(startSeconds, w.startTimeMs / 1000),
                endSeconds: Math.max(
                  Math.max(startSeconds, w.startTimeMs / 1000) + 0.02,
                  w.endTimeMs / 1000,
                ),
              }))
            : undefined;

        const compatLine = line as typeof line & {
          romanization?: string;
          translation?: string;
        };
        const resolvedRom = (line.romanizedText || compatLine.romanization || '').trim();
        const resolvedTrans = (line.translatedText || compatLine.translation || '').trim();

        rawMapped.push({
          startSeconds,
          endSeconds,
          text: line.text,
          words,
          isSynthesizedWords: false,
          ...(resolvedRom ? { romanizedText: resolvedRom } : {}),
          ...(romanizedWords ? { romanizedWords } : {}),
          ...(resolvedTrans ? { translatedText: resolvedTrans } : {}),
        });
      }

      if (rawMapped.length > 0) {
        return {
          providerName: this.name,
          sourceKind: hasWordLevel ? 'WordSynced' : 'LineSynced',
          lines: rawMapped,
        };
      }
    }

    if (track.rawSyncedLyrics && track.rawSyncedLyrics.trim().length > 0) {
      return parseLrc(track.rawSyncedLyrics, {
        providerName: this.name,
        trackDurationSeconds: track.durationSeconds,
      });
    }

    return null;
  }
}

export interface LrclibProviderOptions {
  readonly baseUrl?: string;
  readonly fetchFn?: typeof fetch;
}

export class LrclibLyricsProvider implements ILyricsProvider {
  readonly name = 'LRCLIB';
  readonly supportedGranularity = 'Line' as const;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch | undefined;

  constructor(options: LrclibProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'https://lrclib.net/api').replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  }

  async getLyricsAsync(track: TrackInfo, signal?: AbortSignal): Promise<Lyrics | null> {
    if (signal?.aborted || !this.fetchFn) return null;
    if (!track.title || !track.artist) return null;

    try {
      const params = new URLSearchParams({
        track_name: track.title,
        artist_name: track.artist,
      });
      if (track.album) {
        params.set('album_name', track.album);
      }
      if (track.durationSeconds > 0) {
        params.set('duration', String(Math.round(track.durationSeconds)));
      }

      const response = await this.fetchFn(`${this.baseUrl}/get?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });

      if (!response.ok) return null;
      const data = (await response.json()) as {
        syncedLyrics?: string | null;
        plainLyrics?: string | null;
      };

      if (data.syncedLyrics && data.syncedLyrics.trim().length > 0) {
        return parseLrc(data.syncedLyrics, {
          providerName: this.name,
          trackDurationSeconds: track.durationSeconds,
        });
      }

      if (data.plainLyrics && data.plainLyrics.trim().length > 0) {
        return parseLrc(data.plainLyrics, {
          providerName: this.name,
          trackDurationSeconds: track.durationSeconds,
        });
      }

      return null;
    } catch {
      return null;
    }
  }
}

export interface LyricsPipelineOptions {
  readonly providers?: readonly ILyricsProvider[];
  readonly cache?: LyricsCacheAdapter;
  readonly enableLrclibFallback?: boolean;
  readonly enableEnglishTranslation?: boolean;
  readonly translationOptions?: TranslateLinesOptions;
}

export class LyricsPipeline {
  private readonly providers: ILyricsProvider[];
  private cache: LyricsCacheAdapter | undefined;
  private readonly enableEnglishTranslation: boolean;
  private readonly translationOptions: TranslateLinesOptions | undefined;

  constructor(options: LyricsPipelineOptions = {}) {
    if (options.providers) {
      this.providers = [...options.providers];
    } else {
      this.providers = [new EmbeddedTrackLyricsProvider()];
      if (options.enableLrclibFallback) {
        this.providers.push(new LrclibLyricsProvider());
      }
    }
    this.cache = options.cache;
    this.enableEnglishTranslation = Boolean(options.enableEnglishTranslation);
    this.translationOptions = options.translationOptions;
  }

  setCacheAdapter(cache: LyricsCacheAdapter | undefined): void {
    this.cache = cache;
  }

  registerProvider(provider: ILyricsProvider, prepend = false): void {
    if (prepend) {
      this.providers.unshift(provider);
    } else {
      this.providers.push(provider);
    }
  }

  getProviders(): readonly ILyricsProvider[] {
    return this.providers;
  }

  async translateLyricsAsync(
    lyrics: Lyrics,
    options?: TranslateLinesOptions
  ): Promise<Lyrics> {
    return enrichLyricsTranslation(lyrics, {
      ...this.translationOptions,
      ...options,
    });
  }

  async resolveLyricsAsync(track: TrackInfo | null, signal?: AbortSignal): Promise<Lyrics | null> {
    if (!track || signal?.aborted) return null;

    const cacheKey = buildLyricsCacheKey(track);

    if (this.cache) {
      try {
        const cached = await this.cache.getCachedLyrics(cacheKey);
        if (signal?.aborted) return null;
        if (cached && cached.lines.length > 0) {
          let normalized = this.ensureWordTimings(cached);
          if (normalized.lines.length > 0) {
            if (this.enableEnglishTranslation) {
              normalized = await this.translateLyricsAsync(normalized, { signal });
            }
            return normalized;
          }
        }
      } catch {
        // Cache read failure must never crash the lyrics pipeline
      }
    }

    for (const provider of this.providers) {
      if (signal?.aborted) return null;
      try {
        const raw = await provider.getLyricsAsync(track, signal);
        if (signal?.aborted) return null;
        if (raw && raw.lines.length > 0) {
          let normalized = this.ensureWordTimings(raw);
          if (normalized.lines.length > 0) {
            if (this.enableEnglishTranslation) {
              normalized = await this.translateLyricsAsync(normalized, { signal });
            }
            if (this.cache) {
              try {
                await this.cache.setCachedLyrics(cacheKey, normalized);
              } catch {
                // Cache write failure must never crash the pipeline
              }
            }
            return normalized;
          }
        }
      } catch {
        // Individual provider failure falls through to next provider
      }
    }

    return null;
  }

  private ensureWordTimings(lyrics: Lyrics): Lyrics {
    const filteredLines = filterBlankAndInstrumentalLines(lyrics.lines);
    const cleanedLyrics =
      filteredLines === lyrics.lines ? lyrics : { ...lyrics, lines: filteredLines };
    if (cleanedLyrics.lines.length === 0) {
      return cleanedLyrics;
    }
    const withWords =
      cleanedLyrics.sourceKind === 'WordSynced' && cleanedLyrics.lines.every((l) => l.words.length > 0)
        ? cleanedLyrics
        : synthesizeLyricsWords(cleanedLyrics, {
            sourceKind: cleanedLyrics.sourceKind === 'LineSynced' ? 'LineSynced' : 'FallbackSynthesis',
          });
    return enrichLyricsRomanization(withWords);
  }
}
