// src/ui/common/LrcEditorModal.tsx
// Interactive LRC editor, tap-to-sync timestamper, file importer, and live per-track offset modal

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Layers, RotateCcw, Save, Upload, Wand2, X } from 'lucide-react';
import type { Song } from '../../models/Song';
import type { ParsedLyrics } from '../../services/LyricsService';
import * as LyricsServiceModule from '../../services/LyricsService';
import { formatLrcTimestamp, shiftLrcTimestamps, useLyricsStore } from '../../state/lyricsStore';
import { useLyricVisualizerStore } from '../../lyricVisualizer/state/lyricVisualizerStore';
import { getPlatformBridge, hasPlatformBridge } from '../../platform/index';

const { LyricsService } = LyricsServiceModule;

const FALLBACK_LYRIC_PROVIDERS = [
  'BetterLyrics',
  'PaxSenix',
  'LyricsPlus',
  'SimpMusic',
  'lrclib',
  'NetEase',
  'KuGou',
  'InnerTube',
] as const;

const LRC_LINE_STAMP_RE = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/;
const LRC_LEADING_STAMPS_RE = /^(\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*)+/;

function parseLeadingLrcMs(line: string): number | null {
  const m = LRC_LINE_STAMP_RE.exec(line.trim());
  if (!m) return null;
  const mins = parseInt(m[1], 10) || 0;
  const secs = parseInt(m[2], 10) || 0;
  const fracStr = m[3];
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
 * Stamps `lineIndex` with a monotonically non-decreasing LRC timestamp by clamping
 * against the maximum preceding non-empty line timestamp (`>= maxPrevMs + 10`, `>= 0`).
 */
export function stampLrcLineMonotonic(
  rawText: string,
  lineIndex: number,
  positionMs: number
): { nextText: string; stampedMs: number } {
  const lines = rawText.split(/\r?\n/);
  const clampedPosMs = Math.max(0, Math.round(Number.isFinite(positionMs) ? positionMs : 0));
  if (lines.length === 0 || lineIndex < 0 || lineIndex >= lines.length) {
    return { nextText: rawText, stampedMs: clampedPosMs };
  }

  let maxPrevMs = -1;
  for (let i = 0; i < lineIndex; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const prevMs = parseLeadingLrcMs(trimmed);
    if (prevMs !== null && prevMs > maxPrevMs) {
      maxPrevMs = prevMs;
    }
  }

  const stampedMs = maxPrevMs >= 0 ? Math.max(clampedPosMs, maxPrevMs + 10) : clampedPosMs;
  const stripped = lines[lineIndex].replace(LRC_LEADING_STAMPS_RE, '').trim();
  const stamp = formatLrcTimestamp(stampedMs);
  lines[lineIndex] = stripped ? `${stamp} ${stripped}` : stamp;
  return { nextText: lines.join('\n'), stampedMs };
}

export interface LrcEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  track: Song | null;
  currentLyrics: ParsedLyrics | null;
  currentPositionMs: number;
}

export const MIN_LRC_EDITOR_OFFSET_MS = -60000;
export const MAX_LRC_EDITOR_OFFSET_MS = 60000;

function formatOffsetLabel(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.round(ms) : 0;
  const sign = safe > 0 ? '+' : '';
  if (Math.abs(safe) >= 1000) {
    return `${sign}${(safe / 1000).toFixed(1)}s (${sign}${safe}ms)`;
  }
  return `${sign}${safe}ms`;
}

function formatLrcStamp(ms: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0));
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const centis = Math.floor((safe % 1000) / 10);
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

function serializeParsedLyricsToLrc(lyrics: ParsedLyrics | null): string {
  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) return '';
  const hasTiming = lyrics.isSynced !== false && lyrics.type !== 'UNSYNCED';
  return lyrics.lines
    .map((line) => {
      const txt = (line.text || '').trim();
      if (!hasTiming) return txt;
      return `${formatLrcStamp(line.startTimeMs)} ${txt}`;
    })
    .filter(Boolean)
    .join('\n');
}

export const LrcEditorModal: React.FC<LrcEditorModalProps> = ({
  isOpen,
  onClose,
  track,
  currentLyrics,
  currentPositionMs,
}) => {
  const trackKey = track?.videoId || track?.id || '';
  const perSongOffsetsMs = useLyricVisualizerStore((s) => s.perSongOffsetsMs);
  const setSongOffsetMs = useLyricVisualizerStore((s) => s.setSongOffsetMs);
  const resetSongOffsetMs = useLyricVisualizerStore((s) => s.resetSongOffsetMs);
  const reloadLyricsForTrack = useLyricsStore((s) => s.reloadLyricsForTrack);
  const pinnedProvider = useLyricsStore(
    (s) => ((s as unknown as { pinnedProvider?: string | null }).pinnedProvider ?? null)
  );
  const setPinnedProviderForTrack = useLyricsStore(
    (s) =>
      (
        s as unknown as {
          setPinnedProviderForTrack?: (targetTrack: Song, provider: string | null) => Promise<void>;
        }
      ).setPinnedProviderForTrack
  );
  const setOffsetForTrack = useLyricsStore(
    (s) =>
      (
        s as unknown as {
          setOffsetForTrack?: (targetTrackKey: string, offsetMs: number) => Promise<void> | void;
        }
      ).setOffsetForTrack
  );
  const resetLyricsSyncForTrack = useLyricsStore(
    (s) =>
      (
        s as unknown as {
          resetLyricsSyncForTrack?: (targetTrack: Song) => Promise<void>;
        }
      ).resetLyricsSyncForTrack
  );

  const providerChoices = useMemo<readonly string[]>(() => {
    const chain = (LyricsServiceModule as unknown as { LYRIC_PROVIDER_CHAIN?: readonly string[] })
      .LYRIC_PROVIDER_CHAIN;
    return Array.isArray(chain) && chain.length > 0 ? chain : FALLBACK_LYRIC_PROVIDERS;
  }, []);

  const currentOffsetMs = trackKey ? perSongOffsetsMs[trackKey] ?? 0 : 0;

  const [rawText, setRawText] = useState('');
  const [initialRawText, setInitialRawText] = useState('');
  const [globalShiftMs, setGlobalShiftMs] = useState(0);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [tapSyncActive, setTapSyncActive] = useState(false);
  const [tapLineIndex, setTapLineIndex] = useState(0);
  const [tapHistory, setTapHistory] = useState<Array<{ idx: number; prevLine: string }>>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeTapRowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen || !trackKey) return;
    let cancelled = false;
    setStatusMessage(null);
    setGlobalShiftMs(0);
    setShowDiscardConfirm(false);
    setTapSyncActive(false);
    setTapLineIndex(0);
    setTapHistory([]);

    const setLoadedText = (text: string) => {
      setRawText(text);
      setInitialRawText(text);
    };

    if (hasPlatformBridge('getCustomLyrics')) {
      Promise.resolve(getPlatformBridge().getCustomLyrics(trackKey))
        .then((rec) => {
          if (cancelled) return;
          if (rec?.rawText) {
            setLoadedText(rec.rawText);
            if (typeof rec.offsetMs === 'number') {
              setSongOffsetMs(rec.offsetMs, trackKey);
            }
          } else {
            setLoadedText(serializeParsedLyricsToLrc(currentLyrics));
          }
        })
        .catch(() => {
          if (!cancelled) setLoadedText(serializeParsedLyricsToLrc(currentLyrics));
        });
    } else {
      setLoadedText(serializeParsedLyricsToLrc(currentLyrics));
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, trackKey, currentLyrics, setSongOffsetMs]);

  const editorLines = useMemo(() => rawText.split(/\r?\n/), [rawText]);
  const isDirty = initialRawText !== rawText || globalShiftMs !== 0;

  const applyOffset = (nextOffsetMs: number) => {
    if (!trackKey) return;
    const clamped = Math.max(
      MIN_LRC_EDITOR_OFFSET_MS,
      Math.min(MAX_LRC_EDITOR_OFFSET_MS, Math.round(nextOffsetMs))
    );
    if (typeof setOffsetForTrack === 'function') {
      void Promise.resolve(setOffsetForTrack(trackKey, clamped)).catch(() => {});
    } else {
      setSongOffsetMs(clamped, trackKey);
      if (hasPlatformBridge('setCustomLyricsOffset')) {
        void getPlatformBridge().setCustomLyricsOffset(trackKey, clamped).catch(() => {});
      }
    }
  };

  const applyGlobalTimestampShift = (deltaMs: number) => {
    setRawText((prev) => shiftLrcTimestamps(prev, deltaMs));
    setGlobalShiftMs((prev) => prev + Math.round(deltaMs));
    setStatusMessage(
      `Shifted LRC timestamps by ${deltaMs > 0 ? `+${deltaMs}` : deltaMs}ms — click Save Override to apply.`
    );
  };

  const handleStampLine = () => {
    const lines = rawText.split(/\r?\n/);
    if (lines.length === 0) return;
    let idx = Math.max(0, Math.min(lines.length - 1, tapLineIndex));
    while (idx < lines.length && !lines[idx].trim()) {
      idx++;
    }
    if (idx >= lines.length) {
      setTapSyncActive(false);
      setStatusMessage('All lines timestamped.');
      return;
    }
    const prevLine = lines[idx];
    const { nextText } = stampLrcLineMonotonic(rawText, idx, currentPositionMs);
    setTapHistory((h) => [...h.slice(-63), { idx, prevLine }]);
    setRawText(nextText);
    const nextIdx = Math.min(lines.length, idx + 1);
    setTapLineIndex(nextIdx);
    if (nextIdx >= lines.length) {
      setTapSyncActive(false);
      setStatusMessage('Reached end of lyrics.');
    }
  };

  const handleUndoStamp = () => {
    if (tapHistory.length === 0) return;
    const last = tapHistory[tapHistory.length - 1];
    const lines = rawText.split(/\r?\n/);
    if (last.idx >= 0 && last.idx < lines.length) {
      lines[last.idx] = last.prevLine;
      setRawText(lines.join('\n'));
      setTapLineIndex(last.idx);
    }
    setTapHistory((h) => h.slice(0, -1));
  };

  useEffect(() => {
    if (tapSyncActive) {
      activeTapRowRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
  }, [tapSyncActive, tapLineIndex]);

  useEffect(() => {
    if (!isOpen || !tapSyncActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        handleStampLine();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleUndoStamp();
      } else if (e.key === 'Escape') {
        setTapSyncActive(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!isOpen || !track) return null;

  const handleRequestClose = () => {
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    setShowDiscardConfirm(false);
    onClose();
  };

  const handleConfirmDiscard = () => {
    setShowDiscardConfirm(false);
    onClose();
  };

  const handleImportFile = async (file: File) => {
    try {
      const content = await file.text();
      setRawText(content.replace(/\r\n/g, '\n'));
      setTapLineIndex(0);
      setStatusMessage(`Loaded ${file.name} — click Save Override to apply.`);
    } catch {
      setStatusMessage('Could not read selected file.');
    }
  };

  const handleSelectProvider = async (nextValue: string) => {
    if (!trackKey) return;
    const targetProvider = nextValue === 'auto' ? null : nextValue;
    setIsSaving(true);
    try {
      if (typeof setPinnedProviderForTrack === 'function') {
        await setPinnedProviderForTrack(track, targetProvider);
      } else {
        LyricsService.clearCache();
        await reloadLyricsForTrack(track);
      }
      setStatusMessage(
        targetProvider ? `Lyrics source set to ${targetProvider}.` : 'Lyrics source set to Auto.'
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to switch lyrics provider.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetSync = async () => {
    if (!trackKey) return;
    setIsSaving(true);
    try {
      if (typeof resetLyricsSyncForTrack === 'function') {
        await resetLyricsSyncForTrack(track);
      } else {
        resetSongOffsetMs(trackKey);
        if (hasPlatformBridge('setCustomLyricsOffset')) {
          await getPlatformBridge().setCustomLyricsOffset(trackKey, 0).catch(() => {});
        }
        LyricsService.clearCache();
        await reloadLyricsForTrack(track);
      }
      setGlobalShiftMs(0);
      setShowDiscardConfirm(false);
      setStatusMessage('Reset lyrics sync & provider preference.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to reset lyrics sync.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveOverride = async () => {
    if (!trackKey) return;
    setIsSaving(true);
    try {
      if (hasPlatformBridge('saveCustomLyrics')) {
        await getPlatformBridge().saveCustomLyrics(trackKey, rawText, currentOffsetMs);
      }
      await reloadLyricsForTrack(track);
      setInitialRawText(rawText);
      setGlobalShiftMs(0);
      setShowDiscardConfirm(false);
      setStatusMessage('Saved custom lyrics override.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save override.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetToProvider = async () => {
    if (!trackKey) return;
    setIsSaving(true);
    try {
      if (hasPlatformBridge('deleteCustomLyrics')) {
        await getPlatformBridge().deleteCustomLyrics(trackKey);
      }
      if (typeof resetLyricsSyncForTrack === 'function') {
        await resetLyricsSyncForTrack(track);
      } else {
        resetSongOffsetMs(trackKey);
        LyricsService.clearCache();
        await reloadLyricsForTrack(track);
      }
      setGlobalShiftMs(0);
      setShowDiscardConfirm(false);
      setStatusMessage('Reset to provider lyrics.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to reset lyrics.');
    } finally {
      setIsSaving(false);
    }
  };

  const nextLinePreview =
    tapLineIndex < editorLines.length
      ? editorLines[tapLineIndex]?.replace(LRC_LEADING_STAMPS_RE, '').trim() || '(blank line)'
      : 'End of lyrics';

  return (
    <div
      data-testid="lrc-editor-modal"
      onClick={handleRequestClose}
      className="fixed inset-0 z-[95] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="liquid-glass-capsule w-full max-w-2xl rounded-2xl border border-white/15 bg-[#12131c]/95 text-white shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="text-sm font-bold truncate">Lyrics Editor & Sync Timing</h2>
            <p className="text-[11px] text-white/60 truncate">
              {track.title} — {track.artist}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRequestClose}
            className="p-1.5 rounded-full hover:bg-white/10 text-white/70 hover:text-white cursor-pointer"
            aria-label="Close Lyrics Editor"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Provider Switcher & Reset Sync */}
          <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs min-w-0">
              <Layers size={14} className="text-emerald-300 shrink-0" />
              <span className="font-semibold">Lyrics Source:</span>
              {currentLyrics?.provider && (
                <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/10 text-[10px] font-mono text-white/80 truncate">
                  {currentLyrics.provider}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Lyrics Provider"
                data-testid="lrc-provider-select"
                value={pinnedProvider ?? 'auto'}
                disabled={isSaving}
                onChange={(e) => void handleSelectProvider(e.target.value)}
                className="px-2.5 py-1 rounded-lg bg-black/50 border border-white/15 text-xs text-white outline-none cursor-pointer disabled:opacity-50"
              >
                <option value="auto">Auto</option>
                {providerChoices.map((provider) => (
                  <option key={provider} value={provider}>
                    {provider}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleResetSync()}
                data-testid="lrc-reset-sync-btn"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-50 text-[11px] font-semibold text-white/90 cursor-pointer"
              >
                <RotateCcw size={12} />
                <span>Reset Sync</span>
              </button>
            </div>
          </div>
          {/* Interactive Timing Offset (-60s..+60s) */}
          <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <Clock size={14} className="text-cyan-300" />
                <span className="font-semibold">Live Sync Offset:</span>
                <span className="font-mono text-cyan-300 font-bold">
                  {formatOffsetLabel(currentOffsetMs)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => applyOffset(currentOffsetMs - 5000)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                >
                  -5s
                </button>
                <button
                  type="button"
                  onClick={() => applyOffset(currentOffsetMs - 1000)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                >
                  -1s
                </button>
                <button
                  type="button"
                  onClick={() => applyOffset(currentOffsetMs - 100)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                >
                  -100ms
                </button>
                <button
                  type="button"
                  onClick={() => applyOffset(currentOffsetMs + 100)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                >
                  +100ms
                </button>
                <button
                  type="button"
                  onClick={() => applyOffset(currentOffsetMs + 1000)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                >
                  +1s
                </button>
                <button
                  type="button"
                  onClick={() => applyOffset(currentOffsetMs + 5000)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                >
                  +5s
                </button>
                <button
                  type="button"
                  onClick={() => applyOffset(0)}
                  className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-white/75 cursor-pointer"
                >
                  0ms
                </button>
              </div>
            </div>
            <input
              aria-label="Live Sync Offset Slider"
              type="range"
              min={MIN_LRC_EDITOR_OFFSET_MS}
              max={MAX_LRC_EDITOR_OFFSET_MS}
              step={100}
              value={Math.max(MIN_LRC_EDITOR_OFFSET_MS, Math.min(MAX_LRC_EDITOR_OFFSET_MS, currentOffsetMs))}
              onChange={(e) => applyOffset(parseInt(e.target.value, 10))}
              className="w-full h-1.5 accent-cyan-400 bg-white/20 rounded-lg cursor-pointer"
            />
          </div>

          {/* Global LRC Timestamp Nudger */}
          <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <Clock size={14} className="text-amber-300" />
              <span className="font-semibold">Shift All Timestamps:</span>
              <span className="font-mono text-amber-300 font-bold">
                {globalShiftMs > 0 ? `+${globalShiftMs}ms` : `${globalShiftMs}ms`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => applyGlobalTimestampShift(-500)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                -500ms
              </button>
              <button
                type="button"
                onClick={() => applyGlobalTimestampShift(-100)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                -100ms
              </button>
              <button
                type="button"
                onClick={() => applyGlobalTimestampShift(100)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                +100ms
              </button>
              <button
                type="button"
                onClick={() => applyGlobalTimestampShift(500)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                +500ms
              </button>
            </div>
          </div>

          {/* Tap-to-Sync Toolbar */}
          <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Wand2 size={14} className="text-[#FA2D48]" />
                  <span>Tap-to-Sync ({formatLrcStamp(currentPositionMs)})</span>
                </div>
                <p className="text-[11px] text-white/65 truncate">
                  Line {Math.min(tapLineIndex + 1, Math.max(1, editorLines.length))}/{Math.max(1, editorLines.length)}: {nextLinePreview}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setTapLineIndex(0);
                    setTapHistory([]);
                    setTapSyncActive((prev) => !prev);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    tapSyncActive
                      ? 'bg-[#FA2D48] text-white'
                      : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                >
                  {tapSyncActive ? 'Stop Tap Mode (Esc)' : 'Start Tap-to-Sync'}
                </button>
                {tapSyncActive && (
                  <>
                    <button
                      type="button"
                      disabled={tapHistory.length === 0}
                      onClick={handleUndoStamp}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-xs font-semibold cursor-pointer"
                    >
                      Undo
                    </button>
                    <button
                      type="button"
                      onClick={handleStampLine}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/80 hover:bg-cyan-500 text-black text-xs font-bold cursor-pointer"
                    >
                      Stamp Line (Space)
                    </button>
                  </>
                )}
              </div>
            </div>

            {tapSyncActive && (
              <div className="max-h-36 overflow-y-auto rounded-lg bg-black/45 border border-white/10 divide-y divide-white/5">
                {editorLines.map((lineText, idx) => {
                  const isActive = idx === tapLineIndex;
                  return (
                    <button
                      key={idx}
                      ref={isActive ? activeTapRowRef : undefined}
                      type="button"
                      onClick={() => setTapLineIndex(idx)}
                      className={`w-full text-left px-3 py-1.5 text-xs font-mono truncate cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#FA2D48]/30 text-white font-bold'
                          : idx < tapLineIndex
                          ? 'text-emerald-300/80 hover:bg-white/5'
                          : 'text-white/60 hover:bg-white/5'
                      }`}
                    >
                      <span className="inline-block w-7 text-[10px] opacity-60">{idx + 1}.</span>
                      {lineText || '(blank)'}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Raw LRC Textarea */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-white/65">
              <span>Raw .lrc / plain .txt content (or drag & drop a file onto Now Playing)</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".lrc,.txt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white cursor-pointer"
              >
                <Upload size={12} />
                <span>Import .lrc / .txt</span>
              </button>
            </div>
            <textarea
              aria-label="Raw LRC Lyrics Editor"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={11}
              spellCheck={false}
              placeholder="[00:12.34] Enter LRC lines or plain lyrics..."
              className="w-full p-3 rounded-xl bg-black/50 border border-white/15 focus:border-cyan-400/60 focus:outline-none text-xs font-mono leading-relaxed text-white resize-y"
            />
          </div>

          {statusMessage && (
            <div className="text-xs text-cyan-300 font-medium">{statusMessage}</div>
          )}
        </div>

        {/* Unsaved Changes Inline Confirmation Bar */}
        {showDiscardConfirm && isDirty && (
          <div
            data-testid="lrc-discard-confirm"
            role="alertdialog"
            aria-label="Discard unsaved lyrics changes"
            className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 bg-amber-500/15 border-t border-amber-400/35 text-xs text-amber-100"
          >
            <span className="font-semibold">Discard unsaved lyrics changes?</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDiscardConfirm(false)}
                className="px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-white font-semibold cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={handleConfirmDiscard}
                className="px-3 py-1 rounded-full bg-rose-500/85 hover:bg-rose-500 text-white font-bold cursor-pointer"
              >
                Confirm Discard
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-white/10 bg-black/30">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleResetToProvider()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs font-semibold text-white/85 cursor-pointer"
          >
            <RotateCcw size={13} />
            <span>Reset to Provider</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRequestClose}
              className="px-3.5 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-xs font-semibold text-white/75 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSaveOverride()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#FA2D48] hover:brightness-110 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
            >
              <Save size={13} />
              <span>{isSaving ? 'Saving...' : 'Save Override'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
