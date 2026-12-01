// tests/unit/lyrics_waterfall_and_plain.test.mjs
// Unit tests for strict synced-first multi-provider lyrics waterfall, plain lyrics fallback, and zero fake timestamps.

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import { register } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../..');

const resolverHook = `
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.tsx') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
      for (const suffix of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
        try {
          return await nextResolve(specifier + suffix, context);
        } catch {}
      }
    }
    throw err;
  }
}
`;
register(`data:text/javascript,${encodeURIComponent(resolverHook)}`, import.meta.url);

const {
  LyricsService,
  LYRIC_PROVIDER_CHAIN,
  normalizeSyncedLines,
  detectSyncType,
  scoreLrclibCandidate,
  buildLyricsQueryPairs,
} = await import(pathToFileURL(path.join(rootDir, 'src/services/LyricsService.ts')).href);
const { TrackMatcher } = await import(
  pathToFileURL(path.join(rootDir, 'src/services/TrackMatcher.ts')).href
);
const { StorageService } = await import(
  pathToFileURL(path.join(rootDir, 'src/services/StorageService.ts')).href
);
const { useLyricsStore, setLyricsPreferenceStorageForTests } = await import(
  pathToFileURL(path.join(rootDir, 'src/state/lyricsStore.ts')).href
);
const { SyncEngine } = await import(
  pathToFileURL(path.join(rootDir, 'src/lyricVisualizer/core/syncEngine.ts')).href
);
const { parseLrc } = await import(
  pathToFileURL(path.join(rootDir, 'src/lyricVisualizer/core/lrcParser.ts')).href
);

describe('Synced-First Multi-Provider Lyrics Waterfall & Plain Fallback', () => {
  beforeEach(() => {
    LyricsService.clearCache();
  });

  test('detectSyncType & scoreLrclibCandidate rank synced + duration-matched candidates cleanly', () => {
    const lineSynced = LyricsService.parseLrc('[00:05.00] First line\n[00:10.00] Second line', 'LrcLib');
    assert.equal(detectSyncType(lineSynced), 'line');
    assert.equal(lineSynced.syncType, 'line');

    const plain = LyricsService.parsePlainText('Line one\nLine two', 'LrcLib');
    assert.equal(detectSyncType(plain), 'plain');
    assert.equal(plain.syncType, 'plain');
    assert.equal(plain.isSynced, false);
    assert.equal(plain.lines[0].startTimeMs, 0);
    assert.equal(plain.lines[1].endTimeMs, 0);

    const badMatch = scoreLrclibCandidate(
      { trackName: 'Unrelated Song', artistName: 'Nobody', syncedLyrics: '[00:01.00] hi', duration: 200 },
      'Midnight City',
      'M83',
      243
    );
    assert.equal(badMatch, -1);

    const exactDurSynced = scoreLrclibCandidate(
      { trackName: 'Midnight City', artistName: 'M83', syncedLyrics: '[00:01.00] Waiting', duration: 243 },
      'Midnight City',
      'M83',
      243
    );
    const plainOnly = scoreLrclibCandidate(
      { trackName: 'Midnight City', artistName: 'M83', plainLyrics: 'Waiting in a car', duration: 243 },
      'Midnight City',
      'M83',
      243
    );
    assert.ok(exactDurSynced > plainOnly, 'Synced candidate must outrank plain-only candidate');
  });

  test('LyricsService skips plain LRCLIB responses and keeps querying until NetEase/Kugou returns synced LRC', async () => {
    const prevFetch = globalThis.fetch;
    const prevWindow = globalThis.window;

    try {
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('lrclib.net/api/get')) {
          return new Response(JSON.stringify({ plainLyrics: 'Plain LRCLIB verse 1\nPlain LRCLIB verse 2' }), { status: 200 });
        }
        if (u.includes('lrclib.net/api/search')) {
          return new Response(
            JSON.stringify([{ trackName: 'Starlight', artistName: 'Muse', plainLyrics: 'Plain search verse' }]),
            { status: 200 }
          );
        }
        return new Response('', { status: 404 });
      };

      let neteaseCalled = 0;
      globalThis.window = {
        electronAPI: {
          searchNetEaseLyrics: async () => {
            neteaseCalled++;
            return {
              syncedLyrics: '[00:02.00] Far away\n[00:05.50] This ship has taken me far away',
              plainLyrics: null,
            };
          },
        },
      };

      const res = await LyricsService.fetchLyrics('vid-sl-1', 'Starlight', 'Muse', 'Black Holes', 240);
      assert.equal(neteaseCalled, 1);
      assert.ok(res);
      assert.equal(res.provider, 'NetEase');
      assert.equal(res.isSynced, true);
      assert.ok(res.syncType === 'line' || res.syncType === 'word');
      assert.equal(res.lines[0].startTimeMs, 2000);
    } finally {
      globalThis.fetch = prevFetch;
      globalThis.window = prevWindow;
    }
  });

  test('Plain fallback returns syncType plain without fabricating timestamps, and parseLrc preserves 0s for plain text', async () => {
    const prevFetch = globalThis.fetch;
    const prevWindow = globalThis.window;
    try {
      globalThis.fetch = async (url) => {
        if (String(url).includes('lrclib.net/api/get')) {
          return new Response(JSON.stringify({ plainLyrics: 'Line alpha\nLine beta' }), { status: 200 });
        }
        return new Response('[]', { status: 200 });
      };
      globalThis.window = {};

      const res = await LyricsService.fetchLyrics('', 'Unique Plain Track 99123', 'Unknown Indie Band', '', 210);
      assert.ok(res);
      assert.equal(res.type, 'UNSYNCED');
      assert.equal(res.syncType, 'plain');
      assert.equal(res.isSynced, false);
      assert.equal(res.lines[0].startTimeMs, 0);
      assert.equal(res.lines[1].startTimeMs, 0);

      const coreParsed = parseLrc('Line alpha\nLine beta', { trackDurationSeconds: 210 });
      assert.ok(coreParsed);
      assert.equal(coreParsed.sourceKind, 'Unsynced');
      assert.equal(coreParsed.lines[0].startSeconds, 0);
      assert.equal(coreParsed.lines[1].endSeconds, 0);
    } finally {
      globalThis.fetch = prevFetch;
      globalThis.window = prevWindow;
    }
  });

  test('TrackMatcher prefers MUSIC_VIDEO_TYPE_ATV over MUSIC_VIDEO_TYPE_OMV and scoreLyricsCandidate rejects >15s drift and version mismatches', () => {
    const omv = {
      videoId: 'omv11111111',
      title: 'Blinding Lights (Official Music Video)',
      artist: 'The Weeknd',
      channelTitle: 'TheWeekndVEVO',
      durationSec: 201,
      musicVideoType: 'MUSIC_VIDEO_TYPE_OMV',
    };
    const atv = {
      videoId: 'atv22222222',
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      channelTitle: 'The Weeknd - Topic',
      durationSec: 200,
      musicVideoType: 'MUSIC_VIDEO_TYPE_ATV',
    };
    const ranked = TrackMatcher.rankCandidates([omv, atv], {
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      durationSec: 200,
      preferMusicOnly: true,
    });
    assert.equal(ranked[0].videoId, 'atv22222222');

    assert.equal(
      TrackMatcher.scoreLyricsCandidate(
        { title: 'Blinding Lights (Remix)', artist: 'The Weeknd', durationSec: 200 },
        { title: 'Blinding Lights', artist: 'The Weeknd', durationSec: 200 }
      ),
      null
    );
    assert.equal(
      TrackMatcher.scoreLyricsCandidate(
        { title: 'Blinding Lights', artist: 'The Weeknd', durationSec: 220 },
        { title: 'Blinding Lights', artist: 'The Weeknd', durationSec: 200 }
      ),
      null
    );
    const exactScore = TrackMatcher.scoreLyricsCandidate(
      { title: 'Blinding Lights', artist: 'The Weeknd', album: 'After Hours', durationSec: 200 },
      { title: 'Blinding Lights', artist: 'The Weeknd', album: 'After Hours', durationSec: 200 }
    );
    assert.ok(exactScore !== null && exactScore > 150);
  });

  test('LyricsService.parseLrc parses ELRC <mm:ss.xx> tags as SYLLABLE_SYNCED and normalizeSyncedLines deduplicates & sorts ascending', () => {
    const elrc = [
      '[00:12.00] <00:12.00>Second <00:12.60>line<00:13.20>',
      '[00:05.00] <00:05.00>First <00:05.50>word <00:06.10>here<00:06.80>',
      '[00:05.00] <00:05.00>First <00:05.50>word <00:06.10>here<00:06.80>',
    ].join('\n');

    const parsed = LyricsService.parseLrc(elrc, 'PaxSenix');
    assert.equal(parsed.type, 'SYLLABLE_SYNCED');
    assert.equal(parsed.syncType, 'word');
    assert.equal(parsed.lines.length, 2);
    assert.equal(parsed.lines[0].startTimeMs, 5000);
    assert.equal(parsed.lines[0].syllables?.length, 3);
    assert.equal(parsed.lines[0].syllables?.[0].startTimeMs, 5000);
    assert.equal(parsed.lines[0].syllables?.[0].endTimeMs, 5500);
    assert.equal(parsed.lines[0].syllables?.[2].text, 'here');
    assert.equal(parsed.lines[0].syllables?.[2].endTimeMs, 6800);
    assert.equal(parsed.lines[1].startTimeMs, 12000);

    const normalized = normalizeSyncedLines([
      { startTimeMs: 3000, endTimeMs: 3010, text: 'B' },
      { startTimeMs: 1000, endTimeMs: 9000, text: 'A' },
      { startTimeMs: 1000, endTimeMs: 9000, text: 'A' },
    ]);
    assert.equal(normalized.length, 2);
    assert.equal(normalized[0].text, 'A');
    assert.equal(normalized[0].endTimeMs, 3000);
    assert.equal(normalized[1].endTimeMs, 3050);
  });

  test('LYRIC_PROVIDER_CHAIN prioritizes syllable providers before LRCLIB and respects pinnedProvider override', async () => {
    assert.deepEqual(LYRIC_PROVIDER_CHAIN.slice(0, 5), [
      'BetterLyrics',
      'PaxSenix',
      'LyricsPlus',
      'SimpMusic',
      'lrclib',
    ]);

    const prevFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('lyrics-api.boidu.dev')) {
          return new Response(
            JSON.stringify({
              ttml: '<p begin="1.0s" end="4.0s"><span begin="1.0s" end="2.0s">Word </span><span begin="2.0s" end="4.0s">Synced</span></p>',
            }),
            { status: 200 }
          );
        }
        if (u.includes('lrclib.net/api/get')) {
          return new Response(
            JSON.stringify({
              syncedLyrics: '[00:01.00] Line only',
              duration: 180,
            }),
            { status: 200 }
          );
        }
        return new Response('', { status: 404 });
      };

      const syllableWinner = await LyricsService.fetchLyrics(
        'vid-syllable-1',
        'Word Track',
        'Word Artist',
        'Album',
        180
      );
      assert.ok(syllableWinner);
      assert.equal(syllableWinner.provider, 'BetterLyrics');
      assert.equal(syllableWinner.type, 'SYLLABLE_SYNCED');

      const pinnedResult = await LyricsService.fetchLyrics(
        'vid-syllable-1',
        'Word Track',
        'Word Artist',
        'Album',
        180,
        null,
        { pinnedProvider: 'lrclib', bypassCache: true }
      );
      assert.ok(pinnedResult);
      assert.equal(pinnedResult.provider, 'lrclib');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  test('StorageService & useLyricsStore persist per-track pinnedProvider and offsetMs and resetLyricsSyncForTrack clears both', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wf-lyrics-pref-'));
    const storage = new StorageService(tmpDir);
    const prevFetch = globalThis.fetch;

    setLyricsPreferenceStorageForTests(storage);
    useLyricsStore.getState().clearLyrics();

    try {
      await storage.saveTrackLyricsPreference('trk-pref-1', { offsetMs: -250 });
      await storage.saveTrackLyricsPreference('trk-pref-1', { pinnedProvider: 'lrclib' });
      const loaded = await storage.getTrackLyricsPreference('trk-pref-1');
      assert.equal(loaded?.offsetMs, -250);
      assert.equal(loaded?.pinnedProvider, 'lrclib');

      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('lyrics-api.boidu.dev')) {
          return new Response(
            JSON.stringify({
              ttml: '<p begin="2.0s" end="5.0s"><span begin="2.0s" end="5.0s">BetterWords</span></p>',
            }),
            { status: 200 }
          );
        }
        if (u.includes('lrclib.net/api/get')) {
          return new Response(
            JSON.stringify({ syncedLyrics: '[00:02.00] LrclibLine', duration: 200 }),
            { status: 200 }
          );
        }
        return new Response('', { status: 404 });
      };

      const track = {
        videoId: 'trk-pref-store-1',
        title: 'Resettable Song',
        artist: 'Sync Artist',
        durationSec: 200,
        artists: [{ id: null, name: 'Sync Artist' }],
        artistIds: [],
        totalPlayTimeMs: 200000,
        playCount: 0,
        liked: false,
        isExplicit: false,
      };

      await useLyricsStore.getState().setOffsetForTrack(track.videoId, 350);
      await useLyricsStore.getState().setPinnedProviderForTrack(track, 'lrclib');

      let st = useLyricsStore.getState();
      assert.equal(st.pinnedProvider, 'lrclib');
      assert.equal(st.lyricsData?.provider, 'lrclib');

      await useLyricsStore.getState().resetLyricsSyncForTrack(track);
      st = useLyricsStore.getState();
      assert.equal(st.pinnedProvider, null);
      assert.equal(st.lyricsData?.provider, 'BetterLyrics');
      const afterResetPref = await storage.getTrackLyricsPreference(track.videoId);
      assert.equal(afterResetPref, null);
    } finally {
      globalThis.fetch = prevFetch;
      setLyricsPreferenceStorageForTests(null);
      useLyricsStore.getState().clearLyrics();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('SyncEngine compensates hardware audioLatencySeconds clamped to [0, 0.75]', () => {
    const eng = new SyncEngine();
    const resNormal = eng.update(
      {
        track: { id: 't1', title: 'T', artist: 'A', durationSeconds: 100 },
        positionSeconds: 10.0,
        isPlaying: false,
        playbackRate: 1.0,
        timestampMs: 1000,
        audioLatencySeconds: 0.25,
      },
      null,
      1000
    );
    assert.ok(Math.abs(resNormal.timeSeconds - 9.75) < 1e-6);

    const engClamped = new SyncEngine();
    const resClamped = engClamped.update(
      {
        track: { id: 't1', title: 'T', artist: 'A', durationSeconds: 100 },
        positionSeconds: 10.0,
        isPlaying: false,
        playbackRate: 1.0,
        timestampMs: 1000,
        audioLatencySeconds: 3.5,
      },
      null,
      1000
    );
    assert.ok(Math.abs(resClamped.timeSeconds - 9.25) < 1e-6);
  });

  test('buildLyricsQueryPairs cleans Bollywood soundtrack bloat while preserving Reprise/Unplugged and multi-artist credits', () => {
    const pairs = buildLyricsQueryPairs(
      'Tum Hi Ho (From "Aashiqui 2") [Reprise] - Full Video 4K',
      'Arijit Singh & Mithoon feat. Tulsi Kumar'
    );
    assert.ok(pairs.length >= 2);
    assert.ok(
      pairs.some((p) => /tum hi ho/i.test(p.title) && /reprise/i.test(p.title)),
      'Version marker (Reprise) must be preserved when cleaning soundtrack bloat'
    );
    assert.ok(
      pairs.every((p) => !/full video|4k|aashiqui/i.test(p.title)),
      'Movie tag and video spam must be stripped from cleaned title'
    );
    assert.ok(
      pairs.some((p) => p.artist.toLowerCase() === 'arijit singh'),
      'Individual artist query candidate must be emitted for collaborations'
    );
  });

  test('lyricsStore.syncLineToNow and setOffsetForTrack support +/-60000ms offset range', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'waveform-lyrics-60s-'));
    try {
      const storage = new StorageService(path.join(tmpDir, 'db.sqlite'));
      setLyricsPreferenceStorageForTests(storage);

      const offsetApplied = await useLyricsStore
        .getState()
        .syncLineToNow('trk-sync-now', 18000, 12500);
      assert.equal(offsetApplied, 5500);

      const clampedHigh = await useLyricsStore
        .getState()
        .syncLineToNow('trk-sync-now', 90000, 10000);
      assert.equal(clampedHigh, 60000);

      await useLyricsStore.getState().setOffsetForTrack('trk-sync-now', -90000);
      const pref = await storage.getTrackLyricsPreference('trk-sync-now');
      assert.equal(pref?.offsetMs, -60000);
    } finally {
      setLyricsPreferenceStorageForTests(null);
      useLyricsStore.getState().clearLyrics();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
