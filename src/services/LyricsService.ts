// src/services/LyricsService.ts
// LRC & TTML syllable-synced lyrics parser and active word tracker conforming to Feature 16 & 22

import { universalFetch, InnerTubeClient } from './InnerTubeClient';
import { TrackMatcher } from './TrackMatcher';
import {
  hasNonLatinScript,
  mapRomanizedWords,
  translateLinesToEnglish,
  transliterateToLatin,
} from '../utils/transliterate';
import { isBlankOrInstrumentalLineText } from '../lyricVisualizer/core/lrcParser';
import { getPlatformBridge, hasPlatformBridge } from '../platform/index';

export const LYRIC_PROVIDER_CHAIN = [
  'BetterLyrics',
  'PaxSenix',
  'LyricsPlus',
  'SimpMusic',
  'lrclib',
  'NetEase',
  'KuGou',
  'InnerTube',
] as const;

export type LyricProviderId = (typeof LYRIC_PROVIDER_CHAIN)[number];

export interface LyricSyllable {
  text: string;
  startTimeMs: number;
  endTimeMs: number;
  startChar?: number;
  endChar?: number;
}

export interface LyricLine {
  lineIndex?: number;
  startTimeMs: number;
  endTimeMs: number;
  text: string;
  syllables?: LyricSyllable[];
  isBackground?: boolean;
  backgroundLine?: LyricLine;
  alignment?: 'start' | 'end';
  romanization?: string;
  romanizedText?: string;
  romanizedWords?: LyricSyllable[];
  translation?: string;
  translatedText?: string;
  isRtl?: boolean;
}

export function normalizeSyncedLines(lines: LyricLine[]): LyricLine[] {
  const sorted = [...(lines || [])]
    .filter((l) => l && Number.isFinite(l.startTimeMs))
    .sort((a, b) => a.startTimeMs - b.startTimeMs);

  const seen = new Set<string>();
  const deduped = sorted.filter((l) => {
    const key = `${Math.round(l.startTimeMs)}\0${(l.text || '').trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return deduped.map((l, i, all) => {
    const startMs = Math.max(0, Math.round(l.startTimeMs));
    let nextDistinctStartMs: number | null = null;
    for (let k = i + 1; k < all.length; k++) {
      const candidateStart = Math.max(startMs, Math.round(all[k].startTimeMs));
      if (candidateStart > startMs + 50) {
        nextDistinctStartMs = candidateStart;
        break;
      }
    }
    const fallbackEnd = nextDistinctStartMs ?? startMs + 5000;
    let endMs =
      Number.isFinite(l.endTimeMs) && l.endTimeMs > startMs ? Math.round(l.endTimeMs) : fallbackEnd;
    endMs = Math.max(startMs + 50, endMs);
    if (nextDistinctStartMs !== null && endMs > nextDistinctStartMs) {
      endMs = nextDistinctStartMs;
    }

    let syllables: LyricSyllable[] | undefined;
    if (Array.isArray(l.syllables) && l.syllables.length > 0) {
      const sortedSyls = l.syllables
        .filter((s) => s && Number.isFinite(s.startTimeMs))
        .slice()
        .sort((a, b) => a.startTimeMs - b.startTimeMs);

      const cleaned: LyricSyllable[] = [];
      for (let j = 0; j < sortedSyls.length; j++) {
        const cur = sortedSyls[j];
        const curStart = Math.max(startMs, Math.round(cur.startTimeMs));
        const rawText = typeof cur.text === 'string' ? cur.text : '';
        if (!rawText.trim()) {
          if (cleaned.length > 0) {
            const prev = cleaned[cleaned.length - 1];
            prev.endTimeMs = Math.max(prev.startTimeMs + 1, Math.min(endMs, curStart));
          }
          continue;
        }

        const nextSylStart =
          j + 1 < sortedSyls.length
            ? Math.max(curStart + 1, Math.round(sortedSyls[j + 1].startTimeMs))
            : endMs;
        const maxBound = Math.max(curStart + 1, Math.min(endMs, nextSylStart));
        const rawSylEnd =
          Number.isFinite(cur.endTimeMs) && cur.endTimeMs > curStart
            ? Math.round(cur.endTimeMs)
            : maxBound;
        const clampedEnd = Math.max(curStart + 1, Math.min(maxBound, rawSylEnd));

        cleaned.push({
          ...cur,
          text: rawText,
          startTimeMs: curStart,
          endTimeMs: clampedEnd,
        });
      }
      if (cleaned.length > 0) {
        syllables = cleaned;
      }
    }

    return {
      ...l,
      lineIndex: i,
      startTimeMs: startMs,
      endTimeMs: endMs,
      ...(syllables ? { syllables } : {}),
    };
  });
}

export type LyricSyncType = 'word' | 'line' | 'plain' | 'none';

export interface LyricsData {
  type: 'LINE_SYNCED' | 'SYLLABLE_SYNCED' | 'UNSYNCED';
  syncType?: LyricSyncType;
  provider: string; // 'AppleMusic' | 'LrcLib' | 'NetEase' | 'KuGou' | 'Local' | 'Embedded' | 'innertube'
  language?: string;
  isRtl?: boolean;
  lines: LyricLine[];
  isSynced?: boolean;
  sourceAttribution?: string;
}

export function detectSyncType(lyrics: Partial<LyricsData> | null | undefined): LyricSyncType {
  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) return 'none';
  if (lyrics.type === 'UNSYNCED' || lyrics.isSynced === false) return 'plain';
  if (
    lyrics.type === 'SYLLABLE_SYNCED' ||
    lyrics.lines.some((l) => Array.isArray(l.syllables) && l.syllables.length > 0)
  ) {
    return 'word';
  }
  return 'line';
}

function normalizeMatchToken(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapScore(a: string, b: string): number {
  const na = normalizeMatchToken(a);
  const nb = normalizeMatchToken(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1.0;
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  const wordsA = new Set(na.split(' '));
  const wordsB = nb.split(' ');
  let hit = 0;
  for (const w of wordsB) {
    if (wordsA.has(w)) hit++;
  }
  return hit / Math.max(wordsA.size, wordsB.length, 1);
}

export function scoreLrclibCandidate(
  item: any,
  targetTitle: string,
  targetArtist: string,
  targetDurationSec?: number
): number {
  if (!item || (!item.syncedLyrics && !item.plainLyrics)) return -1;
  const candidateTitle = String(item.trackName || item.name || '');
  const candidateArtist = String(item.artistName || '');
  const titleSim = tokenOverlapScore(candidateTitle, targetTitle);
  let artistSim = targetArtist
    ? tokenOverlapScore(candidateArtist, targetArtist)
    : 0.5;
  if (targetArtist && candidateArtist && TrackMatcher.sharesArtist(targetArtist, candidateArtist)) {
    artistSim = Math.max(artistSim, 0.85);
  }
  // Require reasonable title and artist affinity so unrelated songs never match falsely
  const minTitleSim = targetArtist ? 0.35 : 0.6;
  if (titleSim < minTitleSim || (targetArtist && artistSim < 0.3)) return -1;

  // Reject version mismatches (live/remix/acoustic/karaoke/slowed vs studio or vice versa)
  const wantedParts = TrackMatcher.parseTitle(targetTitle, targetArtist);
  const candidateParts = TrackMatcher.parseTitle(candidateTitle, candidateArtist);
  const wantedVersions = Array.from(wantedParts.versions).sort().join(',');
  const candidateVersions = Array.from(candidateParts.versions).sort().join(',');
  if (wantedVersions !== candidateVersions) {
    return -1;
  }

  let score = titleSim * 45 + artistSim * 35;
  if (typeof item.syncedLyrics === 'string' && /\[\d{1,3}:\d{2}/.test(item.syncedLyrics)) {
    score += 30;
  }
  if (
    targetDurationSec &&
    targetDurationSec > 0 &&
    typeof item.duration === 'number' &&
    Number.isFinite(item.duration) &&
    item.duration > 0
  ) {
    const diff = Math.abs(item.duration - targetDurationSec);
    if (diff > 15) return -1;
    if (diff <= 2) score += 35;
    else if (diff <= 5) score += 25;
    else if (diff <= 10) score += 10;
  }
  return score;
}

export interface LyricsQueryPair {
  readonly title: string;
  readonly artist: string;
}

const MUSICAL_VERSION_QUALIFIER_RE =
  /\b(?:reprise|unplugged|acoustic|lo-?fi|slowed(?:\s*(?:\+|&|and)\s*reverb)?|reverb|remix|female\s+version|male\s+version|duet(?:\s+version)?|live(?:\s+(?:at|from|in|on|version|session|performance)\b[^\)\]]*)?|mashup|cover)\b/i;

const LABEL_CHANNEL_RE =
  /^(?:t[\s-]*series(?:\s+(?:apna\s+punjab|bhakti\s+sagar|bollywood|music|regional|kids|hamaar\s+bhojpuri))?|zee\s*music(?:\s+company)?|sony\s*music(?:\s+(?:india|south|marathi|north|entertainment))?|yrf(?:\s+music)?|yash\s+raj\s+films|tips(?:\s+(?:official|music|industries|films))?|saregama(?:\s+(?:music|carvaan|bengali|tamil|telugu|punjabi|marathi|malayalam))?|shemaroo(?:\s+(?:filmi\s+gaane|entertainment|music|me))?|eros\s*now(?:\s+music)?|speed\s*records|vevo(?:\s+[a-z0-9]+)?)$/i;

const TRAILING_LABEL_REGEX =
  /\s*[|\-–—]\s*(?:t[\s-]*series(?:\s+(?:apna\s+punjab|bhakti\s+sagar|bollywood|music|regional|kids))?|zee\s*music(?:\s+company)?|sony\s*music(?:\s+(?:india|south|marathi|north|entertainment))?|yrf(?:\s+music)?|yash\s+raj\s+films|tips(?:\s+(?:official|music|industries|films))?|saregama(?:\s+(?:music|carvaan|bengali|tamil|telugu|punjabi|marathi|malayalam))?|shemaroo(?:\s+(?:filmi\s+gaane|entertainment|music|me))?|eros\s*now(?:\s+music)?|speed\s*records|vevo(?:\s+[a-z0-9]+)?|topic)$/i;

const BRACKET_NOISE_RE =
  /^(?:from\s+.+|(?:official\s*)?(?:full\s*)?(?:music\s*)?(?:lyrical?\s*|lyrics?\s*)?(?:video|audio|song|visualizer|clip\s*officiel|clip|videoclip)(?:\s*(?:song|video|audio|hd|4k|ultra\s*hd|full\s*hd))?|(?:with\s+)?lyrics?|lyrical|full\s+song|hd|full\s*hd|hq|ultra\s*hd|4k(?:\s*(?:60fps|ultra\s*hd|video))?|8k|1080p|720p|(?:(?:4k\s*[\/\-]\s*)?(?:\d{4}\s*)?remaster(?:ed)?(?:\s*(?:version|\d{4}))?|4k\s*remaster(?:ed)?)|(?:feat\.?|ft\.?|featuring|with)\s+.+)$/i;

const TRAILING_HYPHEN_NOISE_RE =
  /\s*[-–—]\s*(?:(?:official\s*)?(?:full\s*)?(?:music\s*)?(?:lyrical?\s*|lyrics?\s*)?(?:video|audio|song|visualizer|clip)(?:\s*(?:song|video|audio|hd|4k))?|(?:with\s+)?lyrics?|lyrical|4k(?:\s*video)?|hd|full\s*hd|(?:\d{4}\s*)?remaster(?:ed)?(?:\s*(?:version|\d{4}))?)$/i;

const TRAILING_BARE_NOISE_RE =
  /\s+(?:official\s+(?:music\s+)?(?:video|audio|lyrical?\s+video|visualizer)|full\s+(?:video\s+song|video|lyrical\s+video|audio\s+song|song\s+video|song)|lyrical\s+video|lyric\s+video|4k\s+video)$/i;

function cleanLabelFromArtistString(rawArtist: string): string {
  let artist = (rawArtist || '')
    .replace(/[\u00A0\u200B]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!artist) return '';

  for (let pass = 0; pass < 3; pass++) {
    const next = artist
      .replace(/\s*-\s*topic$/i, '')
      .replace(/\s*vevo$/i, '')
      .replace(TRAILING_LABEL_REGEX, '')
      .trim();
    if (next === artist) break;
    artist = next;
  }

  if (LABEL_CHANNEL_RE.test(artist)) {
    return '';
  }

  // Strip embedded label credits from multi-artist lists (e.g. "Arijit Singh, T-Series")
  if (artist.includes(',') || artist.includes('|')) {
    const sep = artist.includes('|') && !artist.includes(',') ? '|' : ',';
    const filtered = artist
      .split(sep)
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !LABEL_CHANNEL_RE.test(part));
    artist = filtered.join(', ');
  }

  return artist.replace(/\s+/g, ' ').trim();
}

function extractFeaturedArtistsFromTitle(rawTitle: string): string[] {
  const found: string[] = [];
  if (!rawTitle || typeof rawTitle !== 'string') return found;
  const re = /[\(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^\)\]]+)[\)\]]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawTitle)) !== null) {
    if (m[1]) found.push(m[1].trim());
  }
  const trailing = /\s+(?:feat\.?|ft\.?|featuring)\s+([^-()\[\]|]+)$/i.exec(rawTitle);
  if (trailing?.[1]) {
    found.push(trailing[1].trim());
  }
  return found;
}

export type ParsedLyrics = LyricsData;

export class LyricsService {
  private static readonly RTL_REGEX =
    /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

  public static isRtlText(text: string): boolean {
    return this.RTL_REGEX.test(text);
  }

  public static parseClockTime(raw: string): number {
    if (!raw || typeof raw !== 'string') return 0;
    const trimmed = raw.trim();
    if (!trimmed) return 0;

    if (trimmed.endsWith('ms')) {
      const val = parseFloat(trimmed.slice(0, -2));
      return Number.isFinite(val) ? val : 0;
    }
    if (trimmed.endsWith('s')) {
      const val = parseFloat(trimmed.slice(0, -1));
      return Number.isFinite(val) ? Math.round(val * 1000) : 0;
    }

    const parts = trimmed.split(':');
    if (parts.length === 1) {
      const val = parseFloat(parts[0]);
      return Number.isFinite(val) ? Math.round(val * 1000) : 0;
    } else if (parts.length === 2) {
      const min = parseInt(parts[0], 10);
      const sec = parseFloat(parts[1]);
      if (Number.isFinite(min) && Number.isFinite(sec)) {
        return Math.round((min * 60 + sec) * 1000);
      }
      return 0;
    } else if (parts.length === 3) {
      const hr = parseInt(parts[0], 10);
      const min = parseInt(parts[1], 10);
      const sec = parseFloat(parts[2]);
      if (Number.isFinite(hr) && Number.isFinite(min) && Number.isFinite(sec)) {
        return Math.round((hr * 3600 + min * 60 + sec) * 1000);
      }
      return 0;
    }
    return 0;
  }

  /**
   * Parses standard line-synced and ELRC word-synced LRC text into structured LyricsData.
   */
  public static parseLrc(lrcText: string, provider = 'LrcLib'): LyricsData {
    const lines: LyricLine[] = [];
    const breakTimestampsMs: number[] = [];
    const regex = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\](.*)/;
    const inlineStampRe = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;
    const rawLines = lrcText.split('\n');

    let isRtl = false;
    for (const raw of rawLines) {
      const match = raw.trim().match(regex);
      if (match) {
        const min = parseInt(match[1], 10);
        const sec = parseInt(match[2], 10);
        const frac = match[3] ? parseInt(match[3].padEnd(3, '0').slice(0, 3), 10) : 0;
        const startTimeMs = min * 60000 + sec * 1000 + frac;
        const rawText = match[4].trim();
        const stamps = [...rawText.matchAll(inlineStampRe)];
        const text = rawText.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
        if (isBlankOrInstrumentalLineText(text)) {
          breakTimestampsMs.push(startTimeMs);
          continue;
        }
        if (this.isRtlText(text)) isRtl = true;

        const syllables: LyricSyllable[] = [];
        if (stamps.length > 0) {
          const firstIndex = stamps[0].index ?? 0;
          if (firstIndex > 0) {
            const leadText = rawText.slice(0, firstIndex);
            if (leadText.trim()) {
              syllables.push({ text: leadText, startTimeMs, endTimeMs: 0 });
            }
          }
          for (const s of stamps) {
            const sMin = Number(s[1]);
            const sSec = Number(s[2]);
            const sFrac = s[3] ? Number(s[3].padEnd(3, '0').slice(0, 3)) : 0;
            const sStartMs = sMin * 60000 + sSec * 1000 + sFrac;
            syllables.push({
              text: s[4],
              startTimeMs: sStartMs,
              endTimeMs: 0,
            });
          }
        }

        lines.push({
          lineIndex: lines.length,
          startTimeMs,
          endTimeMs: 0,
          text,
          ...(syllables.length > 0 ? { syllables } : {}),
        });
      }
    }

    // Sort chronologically by start time
    lines.sort((a, b) => a.startTimeMs - b.startTimeMs);
    breakTimestampsMs.sort((a, b) => a - b);

    // Calculate end times from subsequent line start times, clamped to any break boundary
    let breakPtr = 0;
    for (let i = 0; i < lines.length; i++) {
      lines[i].lineIndex = i;
      let endTimeMs = i < lines.length - 1 ? lines[i + 1].startTimeMs : lines[i].startTimeMs + 5000;
      while (breakPtr < breakTimestampsMs.length && breakTimestampsMs[breakPtr] <= lines[i].startTimeMs + 50) {
        breakPtr++;
      }
      if (breakPtr < breakTimestampsMs.length && breakTimestampsMs[breakPtr] < endTimeMs) {
        endTimeMs = Math.max(lines[i].startTimeMs + 50, breakTimestampsMs[breakPtr]);
      }
      lines[i].endTimeMs = endTimeMs;
    }

    const normalizedLines = normalizeSyncedLines(lines);
    const hasSyllables = normalizedLines.some((l) => Array.isArray(l.syllables) && l.syllables.length > 0);
    return {
      type: hasSyllables ? 'SYLLABLE_SYNCED' : 'LINE_SYNCED',
      syncType: hasSyllables ? 'word' : 'line',
      isSynced: true,
      provider,
      isRtl,
      lines: normalizedLines,
    };
  }

  /**
   * Parses Apple Music style TTML XML into syllable-synchronized LyricsData.
   */
  public static parseTtml(ttmlXml: string, provider = 'AppleMusic'): LyricsData {
    const lines: LyricLine[] = [];
    const breakTimestampsMs: number[] = [];
    let isRtl = false;

    // Support arbitrary XML attribute order for <p> and <span>
    const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;

    const extractAttr = (attrs: string, name: string): string | null => {
      const match = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`, 'i'));
      return match ? match[1] : null;
    };

    let pMatch: RegExpExecArray | null;
    let lineIdx = 0;

    while ((pMatch = pRegex.exec(ttmlXml)) !== null) {
      const pAttrs = pMatch[1];
      const innerContent = pMatch[2];

      const beginStr = extractAttr(pAttrs, 'begin');
      const endStr = extractAttr(pAttrs, 'end');

      const pBeginMs = beginStr ? this.parseClockTime(beginStr) : 0;
      const pEndMs = endStr ? this.parseClockTime(endStr) : pBeginMs + 4000;

      const syllables: LyricSyllable[] = [];
      let sMatch: RegExpExecArray | null;

      while ((sMatch = spanRegex.exec(innerContent)) !== null) {
        const sAttrs = sMatch[1];
        const sText = sMatch[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
        const sBeginStr = extractAttr(sAttrs, 'begin');
        const sEndStr = extractAttr(sAttrs, 'end');

        const sBeginMs = sBeginStr ? this.parseClockTime(sBeginStr) : pBeginMs;
        const sEndMs = sEndStr ? this.parseClockTime(sEndStr) : sBeginMs + 500;
        if (this.isRtlText(sText)) isRtl = true;

        syllables.push({
          text: sText,
          startTimeMs: sBeginMs,
          endTimeMs: sEndMs,
        });
      }

      const fullText = (
        syllables.map((s) => s.text).join('') ||
        innerContent.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
      );

      if (isBlankOrInstrumentalLineText(fullText)) {
        breakTimestampsMs.push(pBeginMs);
        continue;
      }

      lines.push({
        lineIndex: lineIdx++,
        startTimeMs: pBeginMs,
        endTimeMs: pEndMs,
        text: fullText,
        syllables: syllables.length > 0 ? syllables : undefined,
      });
    }

    if (breakTimestampsMs.length > 0 && lines.length > 0) {
      breakTimestampsMs.sort((a, b) => a - b);
      let breakPtr = 0;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        while (breakPtr < breakTimestampsMs.length && breakTimestampsMs[breakPtr] <= line.startTimeMs + 50) {
          breakPtr++;
        }
        if (breakPtr < breakTimestampsMs.length && breakTimestampsMs[breakPtr] < line.endTimeMs) {
          const clampedEnd = Math.max(line.startTimeMs + 50, breakTimestampsMs[breakPtr]);
          line.endTimeMs = clampedEnd;
          if (line.syllables && line.syllables.length > 0) {
            for (const syl of line.syllables) {
              if (syl.endTimeMs > clampedEnd) {
                syl.endTimeMs = Math.max(syl.startTimeMs + 20, clampedEnd);
              }
            }
          }
        }
      }
    }

    const normalizedLines = normalizeSyncedLines(lines);
    const hasSyllables = normalizedLines.some((l) => l.syllables && l.syllables.length > 0);
    return {
      type: hasSyllables ? 'SYLLABLE_SYNCED' : 'LINE_SYNCED',
      syncType: hasSyllables ? 'word' : 'line',
      isSynced: true,
      provider,
      isRtl,
      lines: normalizedLines,
    };
  }

  /**
   * Fast O(log N) binary search active line index.
   */
  public static getActiveLineIndex(lyrics: LyricsData | LyricLine[] | null, currentPosMs: number): number {
    if (!lyrics) return -1;
    const lines = Array.isArray(lyrics) ? lyrics : lyrics.lines;
    if (!lines || lines.length === 0) return -1;

    let low = 0;
    let high = lines.length - 1;
    let candidate = -1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const line = lines[mid];

      if (currentPosMs >= line.startTimeMs && currentPosMs <= line.endTimeMs) {
        return mid;
      } else if (currentPosMs < line.startTimeMs) {
        high = mid - 1;
      } else {
        candidate = mid;
        low = mid + 1;
      }
    }
    return candidate;
  }

  /**
   * Finds active word/syllable and progress fraction (0.0 to 1.0).
   */
  public static getActiveWord(
    line: LyricLine | null,
    currentPosMs: number
  ): {
    activeSyllable: LyricSyllable | null;
    syllableIndex: number;
    progress: number;
  } {
    if (!line || !line.syllables || line.syllables.length === 0) {
      return { activeSyllable: null, syllableIndex: -1, progress: 0 };
    }

    for (let i = 0; i < line.syllables.length; i++) {
      const syl = line.syllables[i];
      if (currentPosMs >= syl.startTimeMs && currentPosMs <= syl.endTimeMs) {
        const span = Math.max(1, syl.endTimeMs - syl.startTimeMs);
        const progress = Math.min(1.0, Math.max(0.0, (currentPosMs - syl.startTimeMs) / span));
        return { activeSyllable: syl, syllableIndex: i, progress };
      }
    }
    return { activeSyllable: null, syllableIndex: -1, progress: 0 };
  }

  /**
   * Multi-stage track title and artist cleaner for YouTube / Bollywood / metadata noise tokens
   * while strictly preserving musical version qualifiers (Reprise, Unplugged, Acoustic, Lo-Fi,
   * Slowed + Reverb, Remix, Female/Male Version, Duet, Live, Mashup, Cover).
   */
  public static cleanTrackMetadata(rawTitle: string, rawArtist?: string): { title: string; artist: string } {
    let title = (rawTitle || '')
      .replace(/[\u00A0\u200B]+/g, ' ')
      .replace(/[（【]/g, '(')
      .replace(/[）】]/g, ')')
      .trim();
    let artist = cleanLabelFromArtistString(rawArtist || '');

    // Stage 1: Handle pipe-delimited YouTube / Bollywood titles:
    // e.g. "Kesariya (Full Video) | Brahmastra | Ranbir Kapoor | Pritam | Arijit Singh | Sony Music India"
    // Preserve any pipe segment that is a pure musical version qualifier.
    if (title.includes('|')) {
      const pipeParts = title
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean);
      if (pipeParts.length > 0) {
        let headIdx = 0;
        if (pipeParts.length > 1 && LABEL_CHANNEL_RE.test(pipeParts[0])) {
          headIdx = 1;
        }
        let primary = pipeParts[headIdx];
        const preservedQualifiers: string[] = [];
        for (let i = headIdx + 1; i < pipeParts.length; i++) {
          const seg = pipeParts[i];
          if (LABEL_CHANNEL_RE.test(seg)) continue;
          // Only preserve short standalone musical version segments (e.g., "| Unplugged", "| Slowed + Reverb")
          if (
            seg.length <= 36 &&
            MUSICAL_VERSION_QUALIFIER_RE.test(seg) &&
            !primary.toLowerCase().includes(seg.toLowerCase())
          ) {
            preservedQualifiers.push(seg);
          }
        }
        if (preservedQualifiers.length > 0) {
          primary = `${primary} (${preservedQualifiers.join(' ')})`;
        }
        title = primary;
      }
    }

    // Stage 2: Strip trailing label / video / remaster noise with hyphens BEFORE testing 'Artist - Title'
    for (let pass = 0; pass < 4; pass++) {
      const before = title;
      title = title.replace(TRAILING_LABEL_REGEX, '').trim();
      const hyphenMatch = TRAILING_HYPHEN_NOISE_RE.exec(title);
      if (hyphenMatch && !MUSICAL_VERSION_QUALIFIER_RE.test(hyphenMatch[0])) {
        title = title.slice(0, hyphenMatch.index).trim();
      }
      if (title === before) break;
    }

    // Stage 3: Handle 'Artist - Title' format if title contains ' - '
    // Do NOT split when the right-hand side is a musical version qualifier (e.g. "Channa Mereya - Unplugged")
    if (title.includes(' - ')) {
      const parts = title.split(' - ');
      if (parts.length === 2) {
        const p0 = parts[0].trim();
        const p1 = parts[1].trim();
        const rhsIsVersion = MUSICAL_VERSION_QUALIFIER_RE.test(p1);
        if (
          p0 &&
          p1 &&
          !rhsIsVersion &&
          (!artist || artist === 'Unknown Artist' || artist.toLowerCase() === p0.toLowerCase())
        ) {
          artist = cleanLabelFromArtistString(p0);
          title = p1;
        }
      }
    }

    // Stage 4: Remove bracketed / parenthesized noise tokens (nested-safe, up to 3 passes)
    // Strictly preserves musical version qualifiers.
    for (let pass = 0; pass < 3; pass++) {
      const next = title.replace(/\s*[\(\[]([^\(\)\[\]]*)[\)\]]/g, (full, rawInner: string) => {
        const inner = (rawInner || '').trim();
        if (!inner) return '';
        if (/^from\s+/i.test(inner)) return '';
        if (LABEL_CHANNEL_RE.test(inner)) return '';
        if (MUSICAL_VERSION_QUALIFIER_RE.test(inner)) {
          return full;
        }
        if (BRACKET_NOISE_RE.test(inner)) {
          return '';
        }
        return full;
      });
      if (next === title) break;
      title = next;
    }

    // Strip unparenthesized trailing feat & bare video/lyrical/4K suffixes (never stripping version qualifiers)
    for (let pass = 0; pass < 3; pass++) {
      const before = title;
      title = title
        .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+[^-()\[\]]+$/i, '')
        .replace(TRAILING_LABEL_REGEX, '')
        .trim();
      const bareNoise = TRAILING_BARE_NOISE_RE.exec(title);
      if (bareNoise && bareNoise.index > 0 && !MUSICAL_VERSION_QUALIFIER_RE.test(bareNoise[0])) {
        title = title.slice(0, bareNoise.index).trim();
      }
      const hyphenMatch = TRAILING_HYPHEN_NOISE_RE.exec(title);
      if (hyphenMatch && hyphenMatch.index > 0 && !MUSICAL_VERSION_QUALIFIER_RE.test(hyphenMatch[0])) {
        title = title.slice(0, hyphenMatch.index).trim();
      }
      if (title === before) break;
    }

    title = title.replace(/\s+/g, ' ').trim();
    artist = cleanLabelFromArtistString(artist);

    return { title, artist };
  }

  /**
   * Builds ordered multi-credit query fallback pairs for Bollywood / Indian / multi-artist tracks:
   * 1. Lead artist first
   * 2. Secondary singer / composer credits (up to 3 credited artists, including featured artists)
   * 3. Clean title-only fallback (`artist: ''`)
   */
  public static buildArtistQueryPairs(rawTitle: string, rawArtist?: string): LyricsQueryPair[] {
    const { title, artist } = this.cleanTrackMetadata(rawTitle, rawArtist);
    if (!title) return [];

    const rawSources: string[] = [];
    if (artist) rawSources.push(artist);
    for (const feat of extractFeaturedArtistsFromTitle(rawTitle || '')) {
      rawSources.push(feat);
    }

    const credits: string[] = [];
    const seen = new Set<string>();
    const addCredit = (candidate: string) => {
      const cleaned = cleanLabelFromArtistString(candidate);
      if (!cleaned || cleaned.length < 2) return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      credits.push(cleaned);
    };

    for (const src of rawSources) {
      const parts = src.split(
        /\s*(?:[,&;/|·•×]|\band\b|\bx\b|\bvs\.?\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b)\s*/i
      );
      for (const part of parts) {
        addCredit(part);
      }
    }

    const pairs: LyricsQueryPair[] = [];
    const maxArtistFallbacks = Math.min(3, credits.length);
    for (let i = 0; i < maxArtistFallbacks; i++) {
      pairs.push({ title, artist: credits[i] });
    }
    // Always include clean title-only fallback last
    pairs.push({ title, artist: '' });

    return pairs;
  }

  /**
   * Converts plain text lyrics into standard UNSYNCED LyricsData.
   */
  public static parsePlainText(plainText: string, provider = 'YouTubeMusic'): LyricsData {
    const rawLines = plainText.split(/\r?\n/);
    const lines: LyricLine[] = [];
    let isRtl = false;

    for (let i = 0; i < rawLines.length; i++) {
      const lineText = rawLines[i].trim();
      if (!lineText || isBlankOrInstrumentalLineText(lineText)) continue;
      if (this.isRtlText(lineText)) isRtl = true;
      lines.push({
        lineIndex: lines.length,
        startTimeMs: 0,
        endTimeMs: 0,
        text: lineText,
      });
    }

    return {
      type: 'UNSYNCED',
      syncType: 'plain',
      isSynced: false,
      provider,
      isRtl,
      lines,
    };
  }

  /**
   * Interpolates word-level syllables for line-synced lyrics without capturing whitespace.
   */
  public static interpolateLineSyllables(line: LyricLine): LyricLine {
    if (!line.text || (line.syllables && line.syllables.length > 0)) {
      return line;
    }

    const words = line.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return line;

    const totalChars = words.reduce((acc, w) => acc + Math.max(2, w.length), 0);
    const spanMs = Math.max(500, line.endTimeMs - line.startTimeMs);

    let currentStart = line.startTimeMs;
    const syllables: LyricSyllable[] = [];

    for (let idx = 0; idx < words.length; idx++) {
      const word = words[idx];
      const weight = Math.max(2, word.length) / totalChars;
      const wordDur = Math.round(spanMs * weight);
      const end =
        idx === words.length - 1
          ? line.endTimeMs
          : Math.min(line.endTimeMs, currentStart + wordDur);

      syllables.push({
        text: word,
        startTimeMs: currentStart,
        endTimeMs: Math.max(currentStart + 50, end),
      });

      currentStart = end;
    }

    return {
      ...line,
      syllables,
    };
  }

  private static readonly lyricsCache = new Map<string, LyricsData>();
  private static readonly pendingFetches = new Map<string, Promise<LyricsData | null>>();
  private static readonly translationCache = new Map<string, string[]>();
  private static readonly pendingTranslations = new Map<string, Promise<LyricsData>>();
  private static readonly MAX_CACHE_SIZE = 100;
  private static readonly TRANSLATE_TIMEOUT_MS = 4000;

  private static enrichLineNonLatin(line: LyricLine): LyricLine {
    const existingRom = (line.romanizedText || line.romanization || '').trim();
    const existingTrans = (line.translatedText || line.translation || '').trim();

    let romText = existingRom;
    if (!romText && hasNonLatinScript(line.text)) {
      const candidate = transliterateToLatin(line.text).trim();
      if (candidate && candidate !== line.text.trim()) {
        romText = candidate;
      }
    }

    let nextBgLine = line.backgroundLine;
    let bgChanged = false;
    if (line.backgroundLine) {
      const enrichedBg = this.enrichLineNonLatin(line.backgroundLine);
      if (enrichedBg !== line.backgroundLine) {
        nextBgLine = enrichedBg;
        bgChanged = true;
      }
    }

    const hasExistingRomWords = Array.isArray(line.romanizedWords) && line.romanizedWords.length > 0;
    let nextRomWords = line.romanizedWords;
    if (romText && !hasExistingRomWords) {
      const sourceWords = (line.syllables || [])
        .filter((s) => typeof s.text === 'string' && s.text.trim().length > 0)
        .map((s) => ({
          text: s.text.trim(),
          startSeconds: Math.max(0, s.startTimeMs / 1000),
          endSeconds: Math.max(Math.max(0, s.startTimeMs / 1000) + 0.02, s.endTimeMs / 1000),
        }));
      const lineStartSec = Math.max(0, line.startTimeMs / 1000);
      const lineEndSec = Math.max(lineStartSec + 0.05, line.endTimeMs / 1000);
      const mapped = mapRomanizedWords(sourceWords, romText, lineStartSec, lineEndSec);
      if (mapped.length > 0) {
        nextRomWords = mapped.map((w) => ({
          text: w.text,
          startTimeMs: Math.round(w.startSeconds * 1000),
          endTimeMs: Math.round(w.endSeconds * 1000),
        }));
      }
    }

    const romNeedsSync = Boolean(romText) && (line.romanizedText !== romText || line.romanization !== romText);
    const transNeedsSync = Boolean(existingTrans) && (line.translatedText !== existingTrans || line.translation !== existingTrans);
    const wordsChanged = nextRomWords !== line.romanizedWords;

    if (!romNeedsSync && !transNeedsSync && !wordsChanged && !bgChanged) {
      return line;
    }

    return {
      ...line,
      ...(romText ? { romanization: romText, romanizedText: romText } : {}),
      ...(nextRomWords ? { romanizedWords: nextRomWords } : {}),
      ...(existingTrans ? { translation: existingTrans, translatedText: existingTrans } : {}),
      ...(bgChanged ? { backgroundLine: nextBgLine } : {}),
    };
  }

  /**
   * Synchronously enriches non-Latin lyrics with deterministic offline romanization
   * and proportional word-level timing, keeping romanization/romanizedText and
   * translation/translatedText synchronized.
   */
  public static enrichNonLatinLyrics(parsed: LyricsData): LyricsData {
    if (!parsed || !Array.isArray(parsed.lines) || parsed.lines.length === 0) {
      return parsed;
    }
    let changed = false;
    const nextLines = parsed.lines.map((line) => {
      const enriched = this.enrichLineNonLatin(line);
      if (enriched !== line) changed = true;
      return enriched;
    });
    return changed ? { ...parsed, lines: nextLines } : parsed;
  }

  /**
   * Lightweight cached async translation enrichment via Google Translate GTX endpoint
   * with a strict 4s timeout and graceful offline fallback.
   */
  public static async translateLyricsLines(parsed: LyricsData, targetLang = 'en'): Promise<LyricsData> {
    if (!parsed || !Array.isArray(parsed.lines) || parsed.lines.length === 0) {
      return parsed;
    }

    const targetIndices: number[] = [];
    for (let i = 0; i < parsed.lines.length; i++) {
      const line = parsed.lines[i];
      const text = (line.text || '').trim();
      const existingTrans = (line.translatedText || line.translation || '').trim();
      if (!text || existingTrans) continue;
      if (/^(source|written by|lyrics licensed by|provided by):/i.test(text)) continue;
      targetIndices.push(i);
    }

    if (targetIndices.length === 0) {
      return parsed;
    }

    const sourceTexts = targetIndices.map((idx) => parsed.lines[idx].text.replace(/[\r\n]+/g, ' ').trim());
    const cacheKey = `${targetLang}:${sourceTexts.join('\n')}`;

    const applyTranslations = (translations: string[]): LyricsData => {
      let changed = false;
      const nextLines = parsed.lines.slice();
      for (let k = 0; k < targetIndices.length; k++) {
        const lineIdx = targetIndices[k];
        const orig = sourceTexts[k];
        const tr = (translations[k] || '').trim();
        if (!tr || tr.toLowerCase() === orig.toLowerCase()) continue;
        nextLines[lineIdx] = {
          ...nextLines[lineIdx],
          translation: tr,
          translatedText: tr,
        };
        changed = true;
      }
      return changed ? { ...parsed, lines: nextLines } : parsed;
    };

    if (this.translationCache.has(cacheKey)) {
      const cached = this.translationCache.get(cacheKey)!;
      this.translationCache.delete(cacheKey);
      this.translationCache.set(cacheKey, cached);
      return applyTranslations(cached);
    }

    if (this.pendingTranslations.has(cacheKey)) {
      return this.pendingTranslations.get(cacheKey)!;
    }

    const translatePromise = (async (): Promise<LyricsData> => {
      try {
        const translatedAll = await translateLinesToEnglish(sourceTexts, {
          targetLang,
          timeoutMs: this.TRANSLATE_TIMEOUT_MS,
          fetchFn: (url) => universalFetch(url, { method: 'GET' }),
        });

        const receivedAny = translatedAll.some(
          (t, i) => Boolean(t && t.trim() && t.trim().toLowerCase() !== sourceTexts[i].toLowerCase())
        );

        if (!receivedAny) {
          return parsed;
        }

        if (this.translationCache.size >= this.MAX_CACHE_SIZE) {
          const oldestKey = this.translationCache.keys().next().value;
          if (oldestKey !== undefined) this.translationCache.delete(oldestKey);
        }
        this.translationCache.set(cacheKey, translatedAll);
        return applyTranslations(translatedAll);
      } catch {
        return parsed;
      }
    })();

    this.pendingTranslations.set(cacheKey, translatePromise);
    try {
      return await translatePromise;
    } finally {
      this.pendingTranslations.delete(cacheKey);
    }
  }

  private static async fetchJsonWithTimeout<T>(url: string, timeoutMs = 2500): Promise<T | null> {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    try {
      const timeoutPromise = new Promise<null>((resolve) => {
        timerId = setTimeout(() => resolve(null), timeoutMs);
        (timerId as any)?.unref?.();
      });
      const res = await Promise.race([
        universalFetch(url, { method: 'GET' }),
        timeoutPromise,
      ]);
      if (!res || !res.ok) return null;
      return await res.json<T>();
    } catch {
      return null;
    } finally {
      if (timerId !== null) clearTimeout(timerId);
    }
  }

  private static buildSyncedLrc(lrc: string, provider: string): LyricsData | null {
    const parsed = this.parseLrc(lrc, provider);
    if (parsed.lines.length === 0) return null;
    const hasWord = parsed.type === 'SYLLABLE_SYNCED' || /<\d{1,3}:\d{2}/.test(lrc);
    parsed.lines = normalizeSyncedLines(parsed.lines.map((l) => this.interpolateLineSyllables(l)));
    parsed.type = hasWord ? 'SYLLABLE_SYNCED' : 'LINE_SYNCED';
    parsed.syncType = hasWord ? 'word' : 'line';
    parsed.isSynced = true;
    return parsed;
  }

  private static parseWordArrayLyrics(
    items: any[],
    provider: string,
    mode: 'paxsenix' | 'lyricsplus'
  ): LyricsData | null {
    const lines: LyricLine[] = [];
    let isRtl = false;

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (mode === 'lyricsplus') {
        const startTimeMs = Math.max(0, Math.round(Number(item.time) || 0));
        const durMs = Math.max(50, Math.round(Number(item.duration) || 4000));
        const rawSyls = Array.isArray(item.syllabus) ? item.syllabus : [];
        const syllables: LyricSyllable[] = [];
        for (const s of rawSyls) {
          const txt = typeof s?.text === 'string' ? s.text : '';
          if (!txt) continue;
          const sStart = Math.max(startTimeMs, Math.round(Number(s.time) || startTimeMs));
          const sDur = Math.max(20, Math.round(Number(s.duration) || 250));
          syllables.push({ text: txt, startTimeMs: sStart, endTimeMs: sStart + sDur });
        }
        const text = (
          typeof item.text === 'string' && item.text.trim()
            ? item.text
            : syllables.map((s) => s.text).join('')
        ).trim();
        if (!text || isBlankOrInstrumentalLineText(text)) continue;
        if (this.isRtlText(text)) isRtl = true;
        lines.push({
          lineIndex: lines.length,
          startTimeMs,
          endTimeMs: startTimeMs + durMs,
          text,
          ...(syllables.length > 0 ? { syllables } : {}),
        });
      } else {
        const rawSegments = Array.isArray(item.text) ? item.text : null;
        const syllables: LyricSyllable[] = [];
        if (rawSegments) {
          for (const seg of rawSegments) {
            const txt = typeof seg?.text === 'string' ? seg.text : '';
            if (!txt) continue;
            const segStart = Math.max(0, Math.round(Number(seg.timestamp ?? seg.startTimeMs ?? item.timestamp) || 0));
            const segEnd = Math.max(segStart + 20, Math.round(Number(seg.endtime ?? seg.endTimeMs) || segStart + 300));
            syllables.push({ text: txt, startTimeMs: segStart, endTimeMs: segEnd });
          }
        }
        const startTimeMs = Math.max(
          0,
          Math.round(Number(item.timestamp ?? item.startTimeMs ?? syllables[0]?.startTimeMs) || 0)
        );
        const endTimeMs = Math.max(
          startTimeMs + 50,
          Math.round(
            Number(item.endtime ?? item.endTimeMs ?? syllables[syllables.length - 1]?.endTimeMs) ||
              startTimeMs + 4000
          )
        );
        const text = (
          typeof item.text === 'string'
            ? item.text
            : syllables.map((s) => s.text).join('')
        ).trim();
        if (!text || isBlankOrInstrumentalLineText(text)) continue;
        if (this.isRtlText(text)) isRtl = true;
        lines.push({
          lineIndex: lines.length,
          startTimeMs,
          endTimeMs,
          text,
          ...(syllables.length > 0 ? { syllables } : {}),
        });
      }
    }

    if (lines.length === 0) return null;
    const normalizedLines = normalizeSyncedLines(lines);
    const hasSyllables = normalizedLines.some((l) => Array.isArray(l.syllables) && l.syllables.length > 0);
    return {
      type: hasSyllables ? 'SYLLABLE_SYNCED' : 'LINE_SYNCED',
      syncType: hasSyllables ? 'word' : 'line',
      isSynced: true,
      provider,
      isRtl,
      lines: normalizedLines,
    };
  }

  private static async fetchBetterLyrics(
    title: string,
    artist: string,
    durationSec?: number
  ): Promise<LyricsData | null> {
    if (!title || !artist) return null;
    const durParam = durationSec && durationSec > 0 ? `&d=${Math.round(durationSec)}` : '';
    const url = `https://lyrics-api.boidu.dev/getLyrics?s=${encodeURIComponent(title)}&a=${encodeURIComponent(artist)}${durParam}`;
    const data = await this.fetchJsonWithTimeout<any>(url);
    if (!data || typeof data !== 'object') return null;

    if (typeof data.ttml === 'string' && /<p\b/i.test(data.ttml)) {
      const parsed = this.parseTtml(data.ttml, 'BetterLyrics');
      if (parsed.lines.length > 0) return parsed;
    }
    const rawLrc = typeof data.syncedLyrics === 'string' ? data.syncedLyrics : typeof data.lyrics === 'string' ? data.lyrics : '';
    if (rawLrc && /\[\d{1,3}:\d{2}/.test(rawLrc)) {
      return this.buildSyncedLrc(rawLrc, 'BetterLyrics');
    }
    return null;
  }

  private static async fetchPaxSenixLyrics(
    title: string,
    artist: string
  ): Promise<LyricsData | null> {
    if (!title || !artist) return null;
    const url = `https://lyrics.paxsenix.org/apple-music/lyrics?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`;
    const data = await this.fetchJsonWithTimeout<any>(url);
    if (!data) return null;

    if (typeof data?.ttml === 'string' && /<p\b/i.test(data.ttml)) {
      const parsed = this.parseTtml(data.ttml, 'PaxSenix');
      if (parsed.lines.length > 0) return parsed;
    }
    const rawLrc =
      typeof data?.elrc === 'string'
        ? data.elrc
        : typeof data?.syncedLyrics === 'string'
        ? data.syncedLyrics
        : typeof data?.lrc === 'string'
        ? data.lrc
        : '';
    if (rawLrc && /\[\d{1,3}:\d{2}/.test(rawLrc)) {
      return this.buildSyncedLrc(rawLrc, 'PaxSenix');
    }
    const contentArr = Array.isArray(data?.content) ? data.content : Array.isArray(data) ? data : null;
    if (contentArr && contentArr.length > 0) {
      return this.parseWordArrayLyrics(contentArr, 'PaxSenix', 'paxsenix');
    }
    return null;
  }

  private static async fetchLyricsPlus(
    title: string,
    artist: string,
    durationSec?: number
  ): Promise<LyricsData | null> {
    if (!title || !artist) return null;
    const durParam = durationSec && durationSec > 0 ? `&duration=${Math.round(durationSec)}` : '';
    const url = `https://lyricsplus.prjktla.workers.dev/v2/lyrics/get?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}${durParam}`;
    const data = await this.fetchJsonWithTimeout<any>(url);
    if (!data || typeof data !== 'object') return null;

    if (typeof data.ttml === 'string' && /<p\b/i.test(data.ttml)) {
      const parsed = this.parseTtml(data.ttml, 'LyricsPlus');
      if (parsed.lines.length > 0) return parsed;
    }
    if (Array.isArray(data.lyrics) && data.lyrics.length > 0) {
      return this.parseWordArrayLyrics(data.lyrics, 'LyricsPlus', 'lyricsplus');
    }
    return null;
  }

  private static async fetchSimpMusicLyrics(
    songId: string
  ): Promise<{ synced: LyricsData | null; plain?: string }> {
    if (!songId) return { synced: null };
    const url = `https://api-lyrics.simpmusic.org/v1/${encodeURIComponent(songId)}`;
    const data = await this.fetchJsonWithTimeout<any>(url);
    if (!data || typeof data !== 'object') return { synced: null };

    const entry = Array.isArray(data.data) ? data.data[0] : data.data ?? data;
    if (!entry || typeof entry !== 'object') return { synced: null };

    const richOrSynced =
      typeof entry.richSyncLyrics === 'string' && entry.richSyncLyrics.trim()
        ? entry.richSyncLyrics
        : typeof entry.syncedLyrics === 'string' && entry.syncedLyrics.trim()
        ? entry.syncedLyrics
        : typeof entry.lrc === 'string' && entry.lrc.trim()
        ? entry.lrc
        : '';
    if (richOrSynced && /\[\d{1,3}:\d{2}/.test(richOrSynced)) {
      const built = this.buildSyncedLrc(richOrSynced, 'SimpMusic');
      if (built) return { synced: built };
    }
    if (typeof entry.plainLyrics === 'string' && entry.plainLyrics.trim()) {
      return { synced: null, plain: entry.plainLyrics };
    }
    return { synced: null };
  }

  /**
   * Centralized lyrics fetcher with in-memory bounded LRU cache, in-flight deduplication,
   * and syllable-first multi-tier provider hierarchy with optional per-track pinned provider override.
   */
  public static async fetchLyrics(
    songIdOrTitle: string,
    titleOrArtist?: string,
    artistOrAlbum?: string,
    albumOrDuration?: string | number,
    durationSec?: number,
    embeddedPlainFallback?: { text: string; provider: string } | null,
    options?: {
      pinnedProvider?: string | null;
      bypassCache?: boolean;
      resolvedDurationSec?: number | null;
    }
  ): Promise<LyricsData | null> {
    let songId = '';
    let rawTitle = '';
    let rawArtist = '';
    let rawDuration: number | undefined;

    if (durationSec !== undefined) {
      songId = songIdOrTitle;
      rawTitle = titleOrArtist || '';
      rawArtist = artistOrAlbum || '';
      rawDuration = durationSec;
    } else if (typeof albumOrDuration === 'number' && artistOrAlbum !== undefined) {
      songId = songIdOrTitle;
      rawTitle = titleOrArtist || '';
      rawArtist = artistOrAlbum;
      rawDuration = albumOrDuration;
    } else if (typeof albumOrDuration === 'number') {
      rawTitle = songIdOrTitle;
      rawArtist = titleOrArtist || '';
      rawDuration = albumOrDuration;
    } else if (typeof artistOrAlbum === 'number') {
      rawTitle = songIdOrTitle;
      rawArtist = titleOrArtist || '';
      rawDuration = artistOrAlbum;
    } else if (artistOrAlbum !== undefined) {
      songId = songIdOrTitle;
      rawTitle = titleOrArtist || '';
      rawArtist = artistOrAlbum;
    } else {
      rawTitle = songIdOrTitle;
      rawArtist = titleOrArtist || '';
    }

    const { title, artist } = this.cleanTrackMetadata(rawTitle, rawArtist);
    if (!title && !songId) return null;

    const resolvedDur =
      typeof options?.resolvedDurationSec === 'number' &&
      Number.isFinite(options.resolvedDurationSec) &&
      options.resolvedDurationSec > 0
        ? options.resolvedDurationSec
        : undefined;
    const effectiveDuration =
      resolvedDur ??
      (typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
        ? rawDuration
        : undefined);

    const queryPairs = this.buildArtistQueryPairs(rawTitle, rawArtist);
    const artistPairs = queryPairs.filter((p) => p.artist.length > 0);

    const pinNorm = typeof options?.pinnedProvider === 'string' ? options.pinnedProvider.trim().toLowerCase() : '';
    const durKey = resolvedDur ? `:${Math.round(resolvedDur)}` : '';
    const cacheKey = `${songId || ''}:${title.toLowerCase()}:${artist.toLowerCase()}:${pinNorm}${durKey}`;

    // 1. Check bounded LRU Cache
    if (!options?.bypassCache && this.lyricsCache.has(cacheKey)) {
      const cached = this.lyricsCache.get(cacheKey)!;
      // Refresh LRU recency
      this.lyricsCache.delete(cacheKey);
      this.lyricsCache.set(cacheKey, cached);
      return cached;
    }

    // 2. Check Pending Fetches (in-flight request deduplication)
    if (!options?.bypassCache && this.pendingFetches.has(cacheKey)) {
      return this.pendingFetches.get(cacheKey)!;
    }

    const providerOrder: LyricProviderId[] = [...LYRIC_PROVIDER_CHAIN];
    if (pinNorm) {
      const pinIdx = providerOrder.findIndex((p) => p.toLowerCase() === pinNorm);
      if (pinIdx > 0) {
        const [pinned] = providerOrder.splice(pinIdx, 1);
        providerOrder.unshift(pinned);
      }
    }

    const fetchPromise = (async (): Promise<LyricsData | null> => {
      let plainFallback: { text: string; provider: string } | null = embeddedPlainFallback ?? null;
      let plainParsedFallback: LyricsData | null = null;

      for (const providerId of providerOrder) {
        if (providerId === 'BetterLyrics') {
          for (const pair of artistPairs) {
            const res = await this.fetchBetterLyrics(pair.title, pair.artist, effectiveDuration);
            if (res) return res;
          }
        } else if (providerId === 'PaxSenix') {
          for (const pair of artistPairs) {
            const res = await this.fetchPaxSenixLyrics(pair.title, pair.artist);
            if (res) return res;
          }
        } else if (providerId === 'LyricsPlus') {
          for (const pair of artistPairs) {
            const res = await this.fetchLyricsPlus(pair.title, pair.artist, effectiveDuration);
            if (res) return res;
          }
        } else if (providerId === 'SimpMusic') {
          const res = await this.fetchSimpMusicLyrics(songId);
          if (res.synced) return res.synced;
          if (res.plain && !plainFallback) {
            plainFallback = { text: res.plain, provider: 'SimpMusic' };
          }
        } else if (providerId === 'lrclib') {
          // Tier A: LRCLIB Exact GET across multi-credit artist fallback pairs (lead first, then secondary)
          for (const pair of artistPairs) {
            try {
              const durParam =
                effectiveDuration && effectiveDuration > 0
                  ? `&duration=${Math.round(effectiveDuration)}`
                  : '';
              const exactUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(
                pair.title
              )}&artist_name=${encodeURIComponent(pair.artist)}${durParam}`;
              const res = await universalFetch(exactUrl, { method: 'GET' });
              if (res.ok) {
                const data = await res.json<any>();
                const durationMismatch =
                  effectiveDuration &&
                  effectiveDuration > 0 &&
                  typeof data?.duration === 'number' &&
                  data.duration > 0 &&
                  Math.abs(data.duration - effectiveDuration) > 15;
                if (!durationMismatch) {
                  if (data?.syncedLyrics && /\[\d{1,3}:\d{2}/.test(data.syncedLyrics)) {
                    const built = this.buildSyncedLrc(data.syncedLyrics, 'lrclib');
                    if (built) return built;
                  }
                  if (data?.plainLyrics && !plainFallback) {
                    plainFallback = { text: data.plainLyrics, provider: 'lrclib' };
                  }
                }
              }
            } catch {}
          }

          // Tier B: LRCLIB Fuzzy Search across multi-credit artist pairs + clean title-only fallback
          for (const pair of queryPairs) {
            if (!pair.title) continue;
            try {
              const q = `${pair.title} ${pair.artist}`.trim();
              const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
              const res = await universalFetch(searchUrl, { method: 'GET' });
              if (res.ok) {
                const items = await res.json<any[]>();
                if (Array.isArray(items) && items.length > 0) {
                  let bestSynced: any = null;
                  let bestSyncedScore = -1;
                  let bestPlain: any = null;
                  let bestPlainScore = -1;
                  for (const item of items) {
                    const sc = scoreLrclibCandidate(
                      item,
                      pair.title,
                      pair.artist,
                      effectiveDuration
                    );
                    if (sc < 0) continue;
                    if (item.syncedLyrics && /\[\d{1,3}:\d{2}/.test(item.syncedLyrics)) {
                      if (sc > bestSyncedScore) {
                        bestSyncedScore = sc;
                        bestSynced = item;
                      }
                    } else if (item.plainLyrics && sc > bestPlainScore) {
                      bestPlainScore = sc;
                      bestPlain = item;
                    }
                  }
                  if (bestSynced?.syncedLyrics) {
                    const built = this.buildSyncedLrc(bestSynced.syncedLyrics, 'lrclib');
                    if (built) return built;
                  }
                  if (bestPlain?.plainLyrics && !plainFallback) {
                    plainFallback = { text: bestPlain.plainLyrics, provider: 'lrclib' };
                  }
                }
              }
            } catch {}
          }
        } else if (providerId === 'NetEase') {
          if (title && hasPlatformBridge('searchNetEaseLyrics')) {
            const bridgePairs = artistPairs.length > 0 ? artistPairs : [{ title, artist: '' }];
            for (const pair of bridgePairs) {
              try {
                const ne = await getPlatformBridge().searchNetEaseLyrics({
                  title: pair.title,
                  artist: pair.artist,
                  durationSec: effectiveDuration,
                });
                if (ne?.syncedLyrics && /\[\d{1,3}:\d{2}/.test(ne.syncedLyrics)) {
                  const built = this.buildSyncedLrc(ne.syncedLyrics, 'NetEase');
                  if (built) return built;
                } else if (ne?.plainLyrics && !plainFallback) {
                  plainFallback = { text: ne.plainLyrics, provider: 'NetEase' };
                }
              } catch {}
            }
          }
        } else if (providerId === 'KuGou') {
          if (title && hasPlatformBridge('searchKugouLyrics')) {
            const bridgePairs = artistPairs.length > 0 ? artistPairs : [{ title, artist: '' }];
            for (const pair of bridgePairs) {
              try {
                const kg = await getPlatformBridge().searchKugouLyrics({
                  title: pair.title,
                  artist: pair.artist,
                  durationSec: effectiveDuration,
                });
                if (kg?.syncedLyrics && /\[\d{1,3}:\d{2}/.test(kg.syncedLyrics)) {
                  const built = this.buildSyncedLrc(kg.syncedLyrics, 'KuGou');
                  if (built) return built;
                } else if (kg?.plainLyrics && !plainFallback) {
                  plainFallback = { text: kg.plainLyrics, provider: 'KuGou' };
                }
              } catch {}
            }
          }
        } else if (providerId === 'InnerTube') {
          if (songId) {
            try {
              const innerTube = new InnerTubeClient();
              const innerTubeLyrics = await innerTube.fetchTrackLyrics(songId);
              if (innerTubeLyrics && innerTubeLyrics.lines && innerTubeLyrics.lines.length > 0) {
                const syncType = detectSyncType(innerTubeLyrics);
                if (syncType === 'word' || syncType === 'line') {
                  return {
                    ...innerTubeLyrics,
                    lines: normalizeSyncedLines(innerTubeLyrics.lines),
                    syncType,
                    isSynced: true,
                  };
                }
                if (!plainFallback && !plainParsedFallback) {
                  plainParsedFallback = {
                    ...innerTubeLyrics,
                    type: 'UNSYNCED',
                    syncType: 'plain',
                    isSynced: false,
                  };
                }
              }
            } catch {}
          }
        }
      }

      // Only after ALL synced providers fail, return plain unsynced lyrics with zero fake timestamps
      if (plainFallback) {
        return this.parsePlainText(plainFallback.text, plainFallback.provider);
      }
      if (plainParsedFallback) {
        return plainParsedFallback;
      }

      return null;
    })();

    this.pendingFetches.set(cacheKey, fetchPromise);

    try {
      const result = await fetchPromise;
      if (result) {
        if (this.lyricsCache.size >= this.MAX_CACHE_SIZE) {
          const oldestKey = this.lyricsCache.keys().next().value;
          if (oldestKey !== undefined) this.lyricsCache.delete(oldestKey);
        }
        this.lyricsCache.set(cacheKey, result);
      }
      return result;
    } finally {
      this.pendingFetches.delete(cacheKey);
    }
  }

  public static clearCache(): void {
    this.lyricsCache.clear();
    this.pendingFetches.clear();
    this.translationCache.clear();
    this.pendingTranslations.clear();
  }

  public static getCacheSize(): number {
    return this.lyricsCache.size;
  }
}

export function enrichNonLatinLyrics(parsed: LyricsData): LyricsData {
  return LyricsService.enrichNonLatinLyrics(parsed);
}

export function buildLyricsQueryPairs(rawTitle: string, rawArtist?: string): LyricsQueryPair[] {
  return LyricsService.buildArtistQueryPairs(rawTitle, rawArtist);
}
