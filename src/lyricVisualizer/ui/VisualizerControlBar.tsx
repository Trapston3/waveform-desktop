// src/lyricVisualizer/ui/VisualizerControlBar.tsx
// Hoverable control bar and expandable settings popover for LyricVisualizer:
// 12 visual styles, 8 bundled fonts, typography scale (0.7x..1.8x),
// per-song timing nudge (-60000..+60000ms, fine +/-100ms, coarse +/-1s & +/-5s,
// numeric seconds input, Reset, optional Auto-Align & Sync Line to Now),
// script mode selector (Original | Romanized | English), OKLCH color match,
// audio-reactive toggle, multi-monitor desktop overlay, fullscreen ambient mode,
// and Starlight Harbor sandbox demo controls.

import React, { useEffect, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  Eye,
  Languages,
  Lock,
  Maximize2,
  Monitor,
  Palette,
  Play,
  Pause,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Type,
  Unlock,
  Wand2,
} from 'lucide-react';
import {
  BUNDLED_FONTS,
  type BundledFontId,
  getBundledFontCssFamily,
  getStyleDefinition,
  type LyricsScriptMode,
  MAX_OFFSET_MS,
  MIN_OFFSET_MS,
  resolveStyleVariationId,
  VISUAL_STYLE_DEFINITIONS,
  type VisualStyleId,
} from '../core';
import {
  IDLE_AMBIENT_OPTIONS,
  MAX_BACKGROUND_OPACITY,
  MAX_FONT_SIZE_SCALE,
  MAX_OVERLAY_OPACITY,
  MAX_VIGNETTE_STRENGTH,
  MIN_BACKGROUND_OPACITY,
  MIN_FONT_SIZE_SCALE,
  MIN_OVERLAY_OPACITY,
  MIN_VIGNETTE_STRENGTH,
  useLyricVisualizerStore,
} from '../state/lyricVisualizerStore';
import { getSharedWaveFormPlaybackBridge } from '../bridge/waveFormPlaybackBridge';
import { useSettingsStore } from '../../state/settingsStore';
import { LYRICS_DISPLAY_TIERS, type LyricsDisplayTier } from '../../models/Settings';

export interface VisualizerControlBarProps {
  className?: string;
  compact?: boolean;
  onSwitchToClassic?: () => void;
  onAutoAlign?: () => void;
  onSyncCurrentLine?: () => void;
  isAutoAligning?: boolean;
  scriptMode?: LyricsScriptMode;
  onScriptModeChange?: (mode: LyricsScriptMode) => void;
}

const SCRIPT_MODE_CHOICES: readonly { readonly id: 'original' | 'romanized' | 'english'; readonly label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: 'romanized', label: 'Romanized' },
  { id: 'english', label: 'English' },
] as const;

function formatOffsetDisplay(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.round(ms) : 0;
  const sign = safe > 0 ? '+' : '';
  if (Math.abs(safe) >= 1000) {
    return `${sign}${(safe / 1000).toFixed(1)}s`;
  }
  return `${sign}${safe}ms`;
}

function resolveActiveScriptChoice(mode?: LyricsScriptMode): 'original' | 'romanized' | 'english' {
  if (mode === 'english' || mode === 'original_translation') return 'english';
  if (mode === 'romanized' || mode === 'romanized_translation') return 'romanized';
  return 'original';
}

const IDLE_LABELS: Record<number, string> = {
  0: 'Off',
  30: '30s',
  60: '60s',
  120: '120s',
  300: '300s',
};

export const VisualizerControlBar: React.FC<VisualizerControlBarProps> = ({
  className = '',
  compact = false,
  onSwitchToClassic,
  onAutoAlign,
  onSyncCurrentLine,
  isAutoAligning = false,
  scriptMode: controlledScriptMode,
  onScriptModeChange,
}) => {
  const [expandedPanel, setExpandedPanel] = useState<'none' | 'typography' | 'overlay' | 'ambient'>('none');
  const [sandboxPlaying, setSandboxPlaying] = useState(true);

  const config = useLyricVisualizerStore((s) => s.config);
  const currentSongOffsetMs = useLyricVisualizerStore((s) => s.currentSongOffsetMs);
  const availableMonitors = useLyricVisualizerStore((s) => s.availableMonitors);
  const lyricsDisplayTier = useSettingsStore(
    (s) => (s.settings['lyrics.displayTier'] as LyricsDisplayTier | undefined) || 'synced'
  );
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const [secondsDraft, setSecondsDraft] = useState(() => (currentSongOffsetMs / 1000).toFixed(1));

  const setStyleId = useLyricVisualizerStore((s) => s.setStyleId);
  const setStyleVariation = useLyricVisualizerStore((s) => s.setStyleVariation);
  const cycleStyle = useLyricVisualizerStore((s) => s.cycleStyle);
  const setFontId = useLyricVisualizerStore((s) => s.setFontId);
  const setFontSizeScale = useLyricVisualizerStore((s) => s.setFontSizeScale);
  const setAlbumArtColorMatch = useLyricVisualizerStore((s) => s.setAlbumArtColorMatch);
  const setAudioReactive = useLyricVisualizerStore((s) => s.setAudioReactive);
  const setReduceMotion = useLyricVisualizerStore((s) => s.setReduceMotion);
  const setBackgroundOpacity = useLyricVisualizerStore((s) => s.setBackgroundOpacity);
  const setVignetteStrength = useLyricVisualizerStore((s) => s.setVignetteStrength);
  const setTextAlign = useLyricVisualizerStore((s) => s.setTextAlign);
  const setScriptMode = useLyricVisualizerStore((s) => s.setScriptMode);

  const nudgeSongOffsetMs = useLyricVisualizerStore((s) => s.nudgeSongOffsetMs);
  const setSongOffsetMs = useLyricVisualizerStore((s) => s.setSongOffsetMs);
  const resetSongOffsetMs = useLyricVisualizerStore((s) => s.resetSongOffsetMs);

  const setOverlayEnabled = useLyricVisualizerStore((s) => s.setOverlayEnabled);
  const toggleOverlayMonitor = useLyricVisualizerStore((s) => s.toggleOverlayMonitor);
  const setOverlayOpacity = useLyricVisualizerStore((s) => s.setOverlayOpacity);
  const setOverlayLocked = useLyricVisualizerStore((s) => s.setOverlayLocked);
  const refreshMonitors = useLyricVisualizerStore((s) => s.refreshMonitors);

  const openAmbientMode = useLyricVisualizerStore((s) => s.openAmbientMode);
  const setIdleAmbientSeconds = useLyricVisualizerStore((s) => s.setIdleAmbientSeconds);
  const setKeepAwakeInAmbient = useLyricVisualizerStore((s) => s.setKeepAwakeInAmbient);
  const setGameGuardEnabled = useLyricVisualizerStore((s) => s.setGameGuardEnabled);
  const setSandboxEnabled = useLyricVisualizerStore((s) => s.setSandboxEnabled);

  useEffect(() => {
    refreshMonitors().catch(() => {});
  }, [refreshMonitors]);

  useEffect(() => {
    setSecondsDraft((currentSongOffsetMs / 1000).toFixed(1));
  }, [currentSongOffsetMs]);

  useEffect(() => {
    const bridge = getSharedWaveFormPlaybackBridge();
    setSandboxPlaying(bridge.currentSnapshot.isPlaying);
    const unsub = bridge.onPlaybackStateChanged((playing) => {
      setSandboxPlaying(playing);
    });
    return unsub;
  }, [config.sandboxEnabled]);

  const togglePanel = (panel: 'typography' | 'overlay' | 'ambient') => {
    setExpandedPanel((prev) => (prev === panel ? 'none' : panel));
  };

  const handleSelectScriptMode = (nextMode: 'original' | 'romanized' | 'english') => {
    if (onScriptModeChange) {
      onScriptModeChange(nextMode);
      return;
    }
    setScriptMode(nextMode);
    if (nextMode === 'english' && useLyricVisualizerStore.getState().config.scriptMode !== 'english') {
      setScriptMode('original_translation');
    }
  };

  const commitSecondsInput = (raw: string) => {
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      setSecondsDraft((currentSongOffsetMs / 1000).toFixed(1));
      return;
    }
    const clampedSec = Math.max(MIN_OFFSET_MS / 1000, Math.min(MAX_OFFSET_MS / 1000, parsed));
    const nextMs = Math.round(clampedSec * 1000);
    setSongOffsetMs(nextMs);
    setSecondsDraft((nextMs / 1000).toFixed(1));
  };

  const activeScriptChoice = resolveActiveScriptChoice(controlledScriptMode ?? config.scriptMode);
  const formattedOffset = formatOffsetDisplay(currentSongOffsetMs);

  const activeStyleDef = getStyleDefinition(config.styleId);
  const activeVariationId = resolveStyleVariationId(config.styleId, config.variationByStyle);

  const bridge = getSharedWaveFormPlaybackBridge();

  return (
    <div
      style={{ fontFamily: 'Inter, "Segoe UI", sans-serif' }}
      className={`flex flex-col gap-2 select-none ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Expandable Settings Popover Drawer */}
      {expandedPanel !== 'none' && (
        <div className="rounded-2xl bg-neutral-950/90 border border-white/15 backdrop-blur-2xl p-3.5 text-xs text-white shadow-2xl space-y-3">
          {expandedPanel === 'typography' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="font-semibold text-white/90 flex items-center gap-1.5">
                  <Type size={13} />
                  <span>Typography, Variations & Sync</span>
                </span>
                <span className="text-[10px] text-white/50">{BUNDLED_FONTS.length} Bundled Fonts</span>
              </div>

              {/* Active Style Variation Selector */}
              {activeStyleDef.variations.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] text-white/65">
                    {activeStyleDef.label} Variation
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {activeStyleDef.variations.map((v) => {
                      const active = v.id === activeVariationId;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setStyleVariation(activeStyleDef.id, v.id)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                            active
                              ? 'bg-cyan-500/25 border-cyan-400/60 text-white font-semibold'
                              : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                          }`}
                          title={v.description}
                        >
                          {v.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Font Selector & Size Scale */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-white/65">Font Family (OFL)</span>
                  <select
                    aria-label="Font Family"
                    value={config.fontId}
                    onChange={(e) => setFontId(e.target.value as BundledFontId)}
                    style={{ fontFamily: getBundledFontCssFamily(config.fontId) }}
                    className="bg-white/10 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-white/40 cursor-pointer"
                  >
                    {BUNDLED_FONTS.map((f) => (
                      <option key={f.id} value={f.id} className="bg-neutral-900 text-white">
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] text-white/65">
                    <span>Size Scale</span>
                    <span className="font-mono text-white">{config.fontSizeScale.toFixed(2)}x</span>
                  </div>
                  <input
                    aria-label="Font Size Scale"
                    type="range"
                    min={MIN_FONT_SIZE_SCALE}
                    max={MAX_FONT_SIZE_SCALE}
                    step="0.05"
                    value={config.fontSizeScale}
                    onChange={(e) => setFontSizeScale(parseFloat(e.target.value))}
                    className="w-full h-1.5 accent-cyan-400 bg-white/20 rounded-lg cursor-pointer mt-1.5"
                  />
                </label>
              </div>

              {/* Background Opacity, Vignette Strength & Text Alignment */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-white/10">
                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] text-white/65">
                    <span>Bg Opacity</span>
                    <span className="font-mono text-white">
                      {Math.round(config.backgroundOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    aria-label="Background Opacity"
                    type="range"
                    min={MIN_BACKGROUND_OPACITY}
                    max={MAX_BACKGROUND_OPACITY}
                    step="0.05"
                    value={config.backgroundOpacity}
                    onChange={(e) => setBackgroundOpacity(parseFloat(e.target.value))}
                    className="w-full h-1.5 accent-cyan-400 bg-white/20 rounded-lg cursor-pointer mt-1"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] text-white/65">
                    <span>Vignette</span>
                    <span className="font-mono text-white">
                      {Math.round(config.vignetteStrength * 100)}%
                    </span>
                  </div>
                  <input
                    aria-label="Vignette Strength"
                    type="range"
                    min={MIN_VIGNETTE_STRENGTH}
                    max={MAX_VIGNETTE_STRENGTH}
                    step="0.05"
                    value={config.vignetteStrength}
                    onChange={(e) => setVignetteStrength(parseFloat(e.target.value))}
                    className="w-full h-1.5 accent-cyan-400 bg-white/20 rounded-lg cursor-pointer mt-1"
                  />
                </label>

                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-white/65">Alignment</span>
                  <div className="flex items-center gap-1">
                    {(['center', 'left'] as const).map((align) => (
                      <button
                        key={align}
                        type="button"
                        onClick={() => setTextAlign(align)}
                        className={`flex-1 py-1 rounded-lg border text-[11px] capitalize cursor-pointer transition-colors ${
                          config.textAlign === align
                            ? 'bg-cyan-500/25 border-cyan-400/60 text-white font-semibold'
                            : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                        }`}
                      >
                        {align}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Lyrics Script Mode Selector (Original | Romanized | English) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
                <span className="text-[11px] text-white/65 flex items-center gap-1">
                  <Languages size={12} />
                  <span>Lyrics Script & Translation</span>
                </span>
                <div className="flex items-center gap-1" role="group" aria-label="Lyrics Script Mode">
                  {SCRIPT_MODE_CHOICES.map((choice) => {
                    const active = activeScriptChoice === choice.id;
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() => handleSelectScriptMode(choice.id)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                          active
                            ? 'bg-cyan-500/25 border-cyan-400/60 text-white font-semibold'
                            : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                        }`}
                      >
                        {choice.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Per-Song Timing Offset Nudge (-60000..+60000ms) */}
              <div className="flex flex-col gap-2 pt-1 border-t border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-white/65 flex items-center gap-1">
                    <Clock size={12} />
                    <span>Per-Song Timing Offset (-60.0s to +60.0s)</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      aria-label="Per-Song Timing Offset Seconds"
                      type="number"
                      min={-60}
                      max={60}
                      step={0.1}
                      value={secondsDraft}
                      onChange={(e) => {
                        setSecondsDraft(e.target.value);
                        const parsed = parseFloat(e.target.value);
                        if (Number.isFinite(parsed)) {
                          const clampedMs = Math.max(
                            MIN_OFFSET_MS,
                            Math.min(MAX_OFFSET_MS, Math.round(parsed * 1000))
                          );
                          setSongOffsetMs(clampedMs);
                        }
                      }}
                      onBlur={() => commitSecondsInput(secondsDraft)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitSecondsInput(secondsDraft);
                        }
                      }}
                      className="w-16 px-1.5 py-0.5 rounded-md bg-white/10 border border-white/15 font-mono text-[11px] text-right text-cyan-200 focus:outline-none focus:border-cyan-400/60"
                    />
                    <span className="font-mono text-[11px] text-white/60">s</span>
                    <span className="font-mono text-[11px] font-bold text-cyan-300">
                      ({formattedOffset})
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Per-Song Timing Offset"
                    type="range"
                    min={-60000}
                    max={60000}
                    step={100}
                    value={Math.max(-60000, Math.min(60000, currentSongOffsetMs))}
                    onChange={(e) => setSongOffsetMs(parseInt(e.target.value, 10))}
                    className="flex-1 h-1.5 accent-cyan-400 bg-white/20 rounded-lg cursor-pointer"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => nudgeSongOffsetMs(-5000)}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 font-mono text-[11px] cursor-pointer transition-colors"
                    title="Nudge lyrics 5s earlier"
                  >
                    -5s
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeSongOffsetMs(-1000)}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 font-mono text-[11px] cursor-pointer transition-colors"
                    title="Nudge lyrics 1s earlier"
                  >
                    -1s
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeSongOffsetMs(-100)}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 font-mono text-[11px] cursor-pointer transition-colors"
                    title="Nudge lyrics 100ms earlier"
                  >
                    -100ms
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeSongOffsetMs(100)}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 font-mono text-[11px] cursor-pointer transition-colors"
                    title="Nudge lyrics 100ms later"
                  >
                    +100ms
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeSongOffsetMs(1000)}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 font-mono text-[11px] cursor-pointer transition-colors"
                    title="Nudge lyrics 1s later"
                  >
                    +1s
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeSongOffsetMs(5000)}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 font-mono text-[11px] cursor-pointer transition-colors"
                    title="Nudge lyrics 5s later"
                  >
                    +5s
                  </button>
                  <button
                    type="button"
                    onClick={() => resetSongOffsetMs()}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 text-[11px] flex items-center gap-1 cursor-pointer transition-colors"
                    title="Reset song timing offset to 0ms"
                  >
                    <RotateCcw size={11} />
                    <span>Reset</span>
                  </button>
                  {onAutoAlign && (
                    <button
                      type="button"
                      disabled={isAutoAligning}
                      onClick={onAutoAlign}
                      className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                      title="Auto-align lyrics to detected vocal onset"
                    >
                      <Wand2 size={11} />
                      <span>{isAutoAligning ? 'Aligning...' : 'Auto-Align to Vocals'}</span>
                    </button>
                  )}
                  {onSyncCurrentLine && (
                    <button
                      type="button"
                      onClick={onSyncCurrentLine}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                      title="Anchor current lyric line to playback position"
                    >
                      <Crosshair size={11} />
                      <span>Sync Current Line to Now</span>
                    </button>
                  )}
                </div>
              </div>

              {/* OKLCH Color Match, Audio Reactive & Reduce Motion Toggles */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setAlbumArtColorMatch(!config.albumArtColorMatch)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                    config.albumArtColorMatch
                      ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-200'
                      : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                  }`}
                >
                  <Palette size={12} />
                  <span>Album-Art OKLCH Match</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAudioReactive(!config.audioReactive)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                    config.audioReactive
                      ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                      : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                  }`}
                >
                  <Activity size={12} />
                  <span>Audio-Reactive FFT</span>
                </button>

                <button
                  type="button"
                  onClick={() => setReduceMotion(!config.reduceMotion)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                    config.reduceMotion
                      ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                      : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                  }`}
                >
                  <Eye size={12} />
                  <span>Reduce Motion</span>
                </button>
              </div>
            </div>
          )}

          {expandedPanel === 'overlay' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="font-semibold text-white/90 flex items-center gap-1.5">
                  <Monitor size={13} />
                  <span>Multi-Monitor Desktop Overlay</span>
                </span>
                <button
                  type="button"
                  onClick={() => refreshMonitors()}
                  className="p-1 rounded-md bg-white/10 hover:bg-white/20 text-white/75 hover:text-white cursor-pointer"
                  title="Refresh Connected Displays"
                >
                  <RefreshCw size={12} />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setOverlayEnabled(!config.overlayEnabled)}
                  className={`px-3 py-1.5 rounded-lg border font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
                    config.overlayEnabled
                      ? 'bg-cyan-500/30 border-cyan-400/60 text-cyan-100'
                      : 'bg-white/10 border-white/15 text-white/75 hover:text-white'
                  }`}
                >
                  <Monitor size={13} />
                  <span>{config.overlayEnabled ? 'Desktop Overlay Active' : 'Enable Desktop Overlay'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setOverlayLocked(!config.overlayLocked)}
                  className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
                    config.overlayLocked
                      ? 'bg-amber-500/25 border-amber-400/50 text-amber-100'
                      : 'bg-white/10 border-white/15 text-white/75 hover:text-white'
                  }`}
                  title="When locked, overlay is 100% click-through with zero window chrome"
                >
                  {config.overlayLocked ? <Lock size={13} /> : <Unlock size={13} />}
                  <span>{config.overlayLocked ? 'Click-Through Locked' : 'Unlocked (Interactive)'}</span>
                </button>
              </div>

              {/* Monitor Checkboxes */}
              <div className="space-y-1">
                <span className="text-[11px] text-white/60">Target Displays</span>
                <div className="flex flex-wrap gap-1.5">
                  {availableMonitors.map((m) => {
                    const selected = config.overlayMonitorIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleOverlayMonitor(m.id)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                          selected
                            ? 'bg-cyan-500/25 border-cyan-400/60 text-white'
                            : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                        }`}
                      >
                        {m.label}
                        {m.isPrimary ? ' (Primary)' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Overlay Opacity Slider */}
              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] text-white/65">
                  <span>Overlay Opacity</span>
                  <span className="font-mono text-white">{Math.round(config.overlayOpacity * 100)}%</span>
                </div>
                <input
                  aria-label="Overlay Opacity"
                  type="range"
                  min={MIN_OVERLAY_OPACITY}
                  max={MAX_OVERLAY_OPACITY}
                  step="0.05"
                  value={config.overlayOpacity}
                  onChange={(e) => setOverlayOpacity(parseFloat(e.target.value))}
                  className="w-full h-1.5 accent-cyan-400 bg-white/20 rounded-lg cursor-pointer"
                />
              </label>
            </div>
          )}

          {expandedPanel === 'ambient' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="font-semibold text-white/90 flex items-center gap-1.5">
                  <Maximize2 size={13} />
                  <span>Fullscreen Ambient Mode & Guards</span>
                </span>
                <button
                  type="button"
                  onClick={() => openAmbientMode()}
                  className="px-2.5 py-1 rounded-lg bg-cyan-500/30 hover:bg-cyan-500/40 border border-cyan-400/50 text-cyan-100 font-semibold text-[11px] cursor-pointer"
                >
                  Launch Ambient Takeover
                </button>
              </div>

              {/* Idle Auto-Trigger Selector */}
              <div className="space-y-1">
                <span className="text-[11px] text-white/65">Auto-Open Ambient on System Idle</span>
                <div className="flex flex-wrap gap-1.5">
                  {IDLE_AMBIENT_OPTIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setIdleAmbientSeconds(sec)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                        config.idleAmbientSeconds === sec
                          ? 'bg-cyan-500/25 border-cyan-400/60 text-white font-semibold'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                      }`}
                    >
                      {IDLE_LABELS[sec]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Keep-Awake & Fullscreen Game Guard */}
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setKeepAwakeInAmbient(!config.keepAwakeInAmbient)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                    config.keepAwakeInAmbient
                      ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-100'
                      : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                  }`}
                >
                  <Eye size={12} />
                  <span>Keep Display Awake in Ambient</span>
                </button>

                <button
                  type="button"
                  onClick={() => setGameGuardEnabled(!config.gameGuardEnabled)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                    config.gameGuardEnabled
                      ? 'bg-purple-500/25 border-purple-400/50 text-purple-100'
                      : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                  }`}
                  title="Auto-suspend overlays & idle ambient when a fullscreen D3D game or presentation is active"
                >
                  <Shield size={12} />
                  <span>Fullscreen Game Guard (D3D)</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Primary Compact Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-neutral-950/80 border border-white/15 backdrop-blur-xl shadow-lg">
        {/* Left Cluster: 12 Visual Styles Switcher */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => cycleStyle(-1)}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-white/80 hover:text-white cursor-pointer transition-colors"
            title="Previous Visual Style"
            aria-label="Previous Visual Style"
          >
            <ChevronLeft size={14} />
          </button>

          <select
            aria-label="Visual Style"
            value={config.styleId}
            onChange={(e) => setStyleId(e.target.value as VisualStyleId)}
            className="bg-white/10 hover:bg-white/15 border border-white/15 rounded-lg px-2.5 py-1 text-xs font-semibold text-white focus:outline-none cursor-pointer"
          >
            {VISUAL_STYLE_DEFINITIONS.map((style, idx) => (
              <option key={style.id} value={style.id} className="bg-neutral-900 text-white">
                {idx + 1}. {style.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => cycleStyle(1)}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-white/80 hover:text-white cursor-pointer transition-colors"
            title="Next Visual Style"
            aria-label="Next Visual Style"
          >
            <ChevronRight size={14} />
          </button>
        </div>

        {/* Center/Right Cluster: Quick Action Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Typography & Offset Drawer Toggle */}
          <button
            type="button"
            onClick={() => togglePanel('typography')}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
              expandedPanel === 'typography'
                ? 'bg-white/20 border-white/40 text-white'
                : 'bg-white/5 border-white/10 text-white/75 hover:text-white'
            }`}
            title="Typography, 8 Bundled Fonts & Per-Song Timing Offset"
          >
            <Sliders size={12} />
            {!compact && <span>Style & Sync</span>}
            {currentSongOffsetMs !== 0 && (
              <span className="font-mono text-[10px] text-cyan-300">({formattedOffset})</span>
            )}
          </button>

          {/* Desktop Overlay Drawer Toggle */}
          <button
            type="button"
            onClick={() => togglePanel('overlay')}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
              config.overlayEnabled || expandedPanel === 'overlay'
                ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-100'
                : 'bg-white/5 border-white/10 text-white/75 hover:text-white'
            }`}
            title="Multi-Monitor Transparent Desktop Overlay"
          >
            <Monitor size={12} />
            {!compact && <span>Overlay</span>}
          </button>

          {/* Ambient Mode Drawer Toggle */}
          <button
            type="button"
            onClick={() => togglePanel('ambient')}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
              expandedPanel === 'ambient'
                ? 'bg-white/20 border-white/40 text-white'
                : 'bg-white/5 border-white/10 text-white/75 hover:text-white'
            }`}
            title="Fullscreen Ambient Mode, Idle Trigger & Game Guard"
          >
            <Maximize2 size={12} />
            {!compact && <span>Ambient</span>}
          </button>

          {/* Sandbox "Starlight Harbor" Toggle */}
          <button
            type="button"
            onClick={() => setSandboxEnabled(!config.sandboxEnabled)}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
              config.sandboxEnabled
                ? 'bg-amber-500/30 border-amber-400/60 text-amber-100'
                : 'bg-white/5 border-white/10 text-white/75 hover:text-white'
            }`}
            title='Toggle built-in "Starlight Harbor" Original Sandbox Demo'
          >
            <Sparkles size={12} />
            <span>Sandbox</span>
          </button>

          {/* Sandbox Play/Pause & Restart Controls when active */}
          {config.sandboxEnabled && (
            <div className="flex items-center gap-1 pl-1 border-l border-white/15">
              <button
                type="button"
                onClick={() => bridge.togglePlay()}
                className="p-1 rounded-md bg-amber-500/20 hover:bg-amber-500/35 text-amber-100 cursor-pointer"
                title={sandboxPlaying ? 'Pause Sandbox Demo' : 'Play Sandbox Demo'}
              >
                {sandboxPlaying ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <button
                type="button"
                onClick={() => bridge.seek(0)}
                className="p-1 rounded-md bg-amber-500/20 hover:bg-amber-500/35 text-amber-100 cursor-pointer"
                title="Restart Starlight Harbor Demo"
              >
                <RotateCcw size={12} />
              </button>
            </div>
          )}

          <div
            role="group"
            aria-label="Lyrics display tier"
            data-testid="visualizer-bar-lyrics-tier-toggle"
            className="inline-flex items-center rounded-lg bg-white/10 border border-white/15 p-0.5 text-[10px]"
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
                      : 'text-white/70 hover:text-white'
                  }`}
                >
                  {tier}
                </button>
              );
            })}
          </div>

          {onSwitchToClassic && (
            <button
              type="button"
              onClick={onSwitchToClassic}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] text-white/80 hover:text-white cursor-pointer transition-colors"
              title="Switch to Classic Scrollable Lyrics View"
            >
              Classic View
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
