// src/ui/player/WaveformCanvasSeekbar.tsx
// 68-Bar interactive canvas seekbar with exact reverse-engineered geometry (66% crest / 34% trough)
// Decoupled 60fps/120fps continuous RAF loop, sub-pixel playhead interpolation, and crisp high-DPI scaling

import React, { useRef, useEffect, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import type { AudioEngine } from '../../audio/AudioEngine';
import type { SeekbarStyleId } from '../../models/Settings';
import { usePlayerStore } from '../../state/playerStore';
import { useSettingsStore } from '../../state/settingsStore';
import { useThemeStore } from '../theme/Theme';

export const SEEKBAR_STYLE_OPTIONS: readonly {
  id: SeekbarStyleId;
  label: string;
  description: string;
}[] = [
  {
    id: 'classic_waveform',
    label: '68-Bar Waveform',
    description: '68-bar acoustic amplitude crest with glow playhead (default)',
  },
  {
    id: 'halftone_spectrum_ticks',
    label: 'Halftone Spectrum Ticks',
    description: 'Precision vertical press ticks with hairline scrubber',
  },
  {
    id: 'benday_dot_matrix',
    label: 'Ben-Day Dot Matrix',
    description: 'Print-inspired perforated dot columns tracking envelope energy',
  },
  {
    id: 'live_oscilloscope',
    label: 'Live Oscilloscope',
    description: 'Continuous live PCM & amplitude oscilloscope trace',
  },
  {
    id: 'studio_vernier',
    label: 'Studio Vernier',
    description: 'Calibrated tape-deck ruler scale with sliding vernier cursor',
  },
  {
    id: 'minimal_glass_pill',
    label: 'Minimal Pill Track',
    description: 'Clean slim progress rail with crisp interactive thumb',
  },
];

export interface SeekbarPaletteColors {
  accent: string;
  inkPrimary: string;
  inkMuted: string;
  unplayedBar: string;
  transitionBar: string;
  isAnalogue: boolean;
  isLight: boolean;
}

export interface SeekbarRenderParams {
  width: number;
  height: number;
  bars68: Float32Array;
  dynamicAmps: Float32Array;
  progress: number;
  animPhase: number;
  playPulse: number;
  isHovered: boolean;
  isDragging: boolean;
  liveBands?: Float32Array | null;
  liveRms: number;
  transitionWindow?: [number, number];
  abLoop?: {
    startMs: number | null;
    endMs: number | null;
    active: boolean;
  };
  barTimestampsSec?: readonly number[];
  effectiveDurationMs: number;
  colors: SeekbarPaletteColors;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const safeR = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  const anyCtx = ctx as CanvasRenderingContext2D & {
    roundRect?: (x: number, y: number, w: number, h: number, radii?: number) => void;
  };
  if (typeof anyCtx.roundRect === 'function') {
    anyCtx.roundRect(x, y, w, h, safeR);
    return;
  }
  ctx.moveTo(x + safeR, y);
  ctx.lineTo(x + w - safeR, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + safeR);
  ctx.lineTo(x + w, y + h - safeR);
  ctx.quadraticCurveTo(x + w, y + h, x + w - safeR, y + h);
  ctx.lineTo(x + safeR, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - safeR);
  ctx.lineTo(x, y + safeR);
  ctx.quadraticCurveTo(x, y, x + safeR, y);
  ctx.closePath();
}

export function renderSeekbarStyle(
  ctx: CanvasRenderingContext2D,
  style: SeekbarStyleId,
  params: SeekbarRenderParams
): void {
  const {
    width,
    height: h,
    bars68,
    dynamicAmps,
    progress,
    animPhase,
    playPulse,
    isHovered,
    isDragging,
    liveBands,
    liveRms,
    transitionWindow,
    abLoop,
    barTimestampsSec,
    effectiveDurationMs,
    colors,
  } = params;

  const axisY = h * 0.56;
  const upperShare = 0.66;
  const maxBarH = isDragging || isHovered ? 28 : 22;
  const playheadX = Math.max(0, Math.min(width, progress * width));

  // Shared subtle neural bar ticks along bottom baseline
  if (barTimestampsSec && barTimestampsSec.length > 0 && effectiveDurationMs > 0) {
    ctx.fillStyle = colors.isLight ? 'rgba(23, 22, 20, 0.22)' : 'rgba(255, 255, 255, 0.24)';
    const durSec = effectiveDurationMs / 1000;
    for (let bIdx = 0; bIdx < barTimestampsSec.length; bIdx++) {
      const barSec = barTimestampsSec[bIdx];
      if (barSec <= 0 || barSec >= durSec) continue;
      const bx = (barSec / durSec) * width;
      ctx.fillRect(bx - 0.5, h - 4, 1, 3.5);
    }
  }

  // Shared A-B loop region shading
  const loopA = abLoop?.startMs;
  const loopB = abLoop?.endMs;
  const hasLoopA = typeof loopA === 'number' && Number.isFinite(loopA) && effectiveDurationMs > 0;
  const hasLoopB = typeof loopB === 'number' && Number.isFinite(loopB) && effectiveDurationMs > 0;
  if (hasLoopA && hasLoopB && loopB > loopA) {
    const ax = Math.max(0, Math.min(width, (loopA / effectiveDurationMs) * width));
    const bx = Math.max(ax, Math.min(width, (loopB / effectiveDurationMs) * width));
    ctx.fillStyle = abLoop?.active
      ? 'rgba(56, 189, 248, 0.20)'
      : colors.isLight
      ? 'rgba(23, 22, 20, 0.08)'
      : 'rgba(255, 255, 255, 0.10)';
    ctx.fillRect(ax, 2, Math.max(2, bx - ax), h - 4);
  }

  if (style === 'halftone_spectrum_ticks') {
    const tickCount = 96;
    const step = width / tickCount;
    const tickW = Math.max(1, Math.min(2, step * 0.48));
    const baseAxis = h * 0.64;
    ctx.fillStyle = colors.unplayedBar;
    ctx.fillRect(0, baseAxis, width, 1);

    for (let i = 0; i < tickCount; i++) {
      const srcIdx = Math.min(bars68.length - 1, Math.floor((i / tickCount) * bars68.length));
      const amp = dynamicAmps[srcIdx] ?? bars68[srcIdx] ?? 0.25;
      const tickH = Math.max(3, Math.min(h - 8, amp * maxBarH * 1.05));
      const x = i * step;
      const played = i / tickCount <= progress;
      ctx.fillStyle = played ? colors.accent : colors.unplayedBar;
      ctx.fillRect(x, baseAxis - tickH * 0.78, tickW, tickH * 0.78);
      ctx.fillRect(x, baseAxis + 1, tickW, Math.max(1.5, tickH * 0.2));
    }

    // Crisp hairline needle + top diamond cap
    ctx.fillStyle = colors.inkPrimary;
    ctx.fillRect(playheadX - 0.75, 2, 1.5, h - 4);
    ctx.beginPath();
    ctx.moveTo(playheadX, 1);
    ctx.lineTo(playheadX + 3.5, 4.5);
    ctx.lineTo(playheadX, 8);
    ctx.lineTo(playheadX - 3.5, 4.5);
    ctx.closePath();
    ctx.fill();
  } else if (style === 'benday_dot_matrix') {
    const cols = 48;
    const rows = 5;
    const colStep = width / cols;
    const rowStep = Math.max(4, (h - 8) / rows);
    const radius = Math.max(1.2, Math.min(2.4, Math.min(colStep * 0.24, rowStep * 0.34)));

    for (let c = 0; c < cols; c++) {
      const srcIdx = Math.min(bars68.length - 1, Math.floor((c / cols) * bars68.length));
      const amp = Math.max(0.15, Math.min(1, dynamicAmps[srcIdx] ?? bars68[srcIdx] ?? 0.3));
      const activeRows = Math.max(1, Math.round(amp * rows));
      const cx = (c + 0.5) * colStep;
      const isPlayed = c / cols <= progress;

      for (let r = 0; r < rows; r++) {
        const rowFromBottom = rows - 1 - r;
        const lit = rowFromBottom < activeRows;
        const cy = 4 + (r + 0.5) * rowStep;
        ctx.beginPath();
        ctx.arc(cx, cy, lit ? radius : radius * 0.55, 0, Math.PI * 2);
        if (lit) {
          ctx.fillStyle = isPlayed ? colors.accent : colors.inkMuted;
        } else {
          ctx.fillStyle = colors.unplayedBar;
        }
        ctx.fill();
      }
    }

    // Tactile ink ring playhead
    ctx.strokeStyle = colors.inkPrimary;
    ctx.lineWidth = isDragging ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(playheadX, 2);
    ctx.lineTo(playheadX, h - 2);
    ctx.stroke();
  } else if (style === 'live_oscilloscope') {
    const midY = h * 0.52;
    ctx.strokeStyle = colors.unplayedBar;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    const points = 68;
    const maxSwing = Math.max(6, (h - 10) * 0.46);
    const drawTrace = (maxX: number, stroke: string, lineWidth: number, startIdx: number, endIdx: number) => {
      if (endIdx <= startIdx) return;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = startIdx; i <= endIdx; i++) {
        const t = i / (points - 1);
        const x = Math.min(maxX, t * width);
        const env = dynamicAmps[i] ?? bars68[i] ?? 0.3;
        const band = liveBands && liveBands.length > 0 ? liveBands[i % liveBands.length] : env * 0.5;
        const wave = Math.sin(animPhase * 1.8 + i * 0.55) * (0.45 + 0.55 * playPulse) * (0.55 + band * 0.7);
        const y = midY + wave * env * maxSwing;
        if (i === startIdx) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    const splitIdx = Math.max(0, Math.min(points - 1, Math.floor(progress * (points - 1))));
    drawTrace(width, colors.unplayedBar, 1.35, splitIdx, points - 1);
    drawTrace(playheadX, colors.accent, 2.0, 0, splitIdx);

    ctx.fillStyle = colors.inkPrimary;
    ctx.beginPath();
    ctx.arc(playheadX, midY, isDragging ? 4.5 : 3.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === 'studio_vernier') {
    const datumY = Math.round(h * 0.58);
    // Graduated tape-deck tick ruler
    const minorStep = 6;
    const majorEvery = 5;
    let tickIdx = 0;
    for (let x = 0; x <= width; x += minorStep, tickIdx++) {
      const isMajor = tickIdx % majorEvery === 0;
      const tickTop = isMajor ? datumY - 9 : datumY - 5;
      const tickH = isMajor ? 14 : 8;
      ctx.fillStyle = x <= playheadX ? colors.accent : colors.unplayedBar;
      ctx.fillRect(x, tickTop, isMajor ? 1.25 : 0.75, tickH);
    }

    // Center datum track + played fill
    ctx.fillStyle = colors.unplayedBar;
    ctx.fillRect(0, datumY - 1, width, 2);
    ctx.fillStyle = colors.accent;
    ctx.fillRect(0, datumY - 1.5, playheadX, 3);

    // Vernier needle & triangle top pointer
    ctx.fillStyle = colors.inkPrimary;
    ctx.fillRect(playheadX - 0.75, 4, 1.5, h - 8);
    ctx.beginPath();
    ctx.moveTo(playheadX - 4, 3);
    ctx.lineTo(playheadX + 4, 3);
    ctx.lineTo(playheadX, 9);
    ctx.closePath();
    ctx.fill();
  } else if (style === 'minimal_glass_pill') {
    const railH = isDragging || isHovered ? 6 : 4;
    const railTop = (h - railH) / 2;
    ctx.fillStyle = colors.unplayedBar;
    ctx.beginPath();
    drawRoundedRectPath(ctx, 0, railTop, width, railH, railH / 2);
    ctx.fill();

    if (playheadX > 0.5) {
      ctx.fillStyle = colors.accent;
      ctx.beginPath();
      drawRoundedRectPath(ctx, 0, railTop, Math.max(railH, playheadX), railH, railH / 2);
      ctx.fill();
    }

    const thumbR = isDragging ? 6 : isHovered ? 5 : 3.5;
    ctx.fillStyle = colors.inkPrimary;
    ctx.beginPath();
    ctx.arc(playheadX, h / 2, thumbR, 0, Math.PI * 2);
    ctx.fill();
    if (colors.isAnalogue) {
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  } else {
    // classic_waveform (default)
    const totalBars = 68;
    const gap = 1.35;
    const barWidth = Math.max(1.5, (width - (totalBars - 1) * gap) / totalBars);
    const cornerRadius = barWidth / 2;
    const effectivePlayheadBar = progress * totalBars;

    for (let i = 0; i < totalBars; i++) {
      const barLeft = i * (barWidth + gap);
      const dynamicAmp = dynamicAmps[i] ?? bars68[i] ?? 0.25;
      const barH = Math.max(barWidth * 1.15, Math.min(h - 6, dynamicAmp * maxBarH));
      const barTop = axisY - barH * upperShare;

      let barColor = colors.unplayedBar;
      if (i <= Math.floor(effectivePlayheadBar)) {
        barColor = colors.accent;
      } else if (
        transitionWindow &&
        i / totalBars >= transitionWindow[0] &&
        i / totalBars <= transitionWindow[1]
      ) {
        barColor = colors.inkMuted;
      }

      ctx.fillStyle = barColor;
      ctx.beginPath();
      drawRoundedRectPath(ctx, barLeft, barTop, barWidth, barH, cornerRadius);
      ctx.fill();
    }

    if (!colors.isAnalogue && typeof ctx.createRadialGradient === 'function') {
      const glowRadius = isDragging ? 24 : 15;
      const glowAlpha = isDragging ? 0.45 : 0.22 + 0.1 * playPulse * (liveRms || 0);
      const radialGlow = ctx.createRadialGradient(
        playheadX,
        axisY - 2,
        0,
        playheadX,
        axisY - 2,
        glowRadius
      );
      radialGlow.addColorStop(0, `rgba(255, 255, 255, ${glowAlpha})`);
      radialGlow.addColorStop(0.4, `rgba(250, 45, 72, ${glowAlpha * 0.4})`);
      radialGlow.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = radialGlow;
      ctx.beginPath();
      ctx.arc(playheadX, axisY - 2, glowRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    const pillWidth = isDragging ? Math.max(3.5, barWidth * 1.5) : Math.max(2.5, barWidth * 1.15);
    const pillHeight = Math.min(h - 4, maxBarH + (isDragging ? 5 : 2));
    const pillLeft = playheadX - pillWidth / 2;
    const pillTop = Math.max(2, axisY - pillHeight * upperShare);

    if (!colors.isAnalogue && typeof ctx.createLinearGradient === 'function') {
      const verticalGrad = ctx.createLinearGradient(0, pillTop, 0, pillTop + pillHeight);
      verticalGrad.addColorStop(0, isDragging ? 'rgba(255, 255, 255, 0.98)' : 'rgba(255, 255, 255, 0.92)');
      verticalGrad.addColorStop(1, isDragging ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.56)');
      ctx.fillStyle = verticalGrad;
    } else {
      ctx.fillStyle = colors.inkPrimary;
    }

    ctx.beginPath();
    drawRoundedRectPath(ctx, pillLeft, pillTop, pillWidth, pillHeight, pillWidth / 2);
    ctx.fill();

    if (!colors.isAnalogue) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }
  }

  // Shared draggable glowing/crisp A / B Loop Handles
  if (hasLoopA) {
    const ax = Math.max(2, Math.min(width - 2, ((loopA as number) / effectiveDurationMs) * width));
    ctx.save();
    ctx.strokeStyle = abLoop?.active ? '#38bdf8' : 'rgba(186, 230, 253, 0.78)';
    ctx.lineWidth = 2;
    if (!colors.isAnalogue) {
      ctx.shadowColor = abLoop?.active ? 'rgba(56, 189, 248, 0.85)' : 'rgba(56, 189, 248, 0.35)';
      ctx.shadowBlur = 7;
    }
    ctx.beginPath();
    ctx.moveTo(ax, 2);
    ctx.lineTo(ax, h - 2);
    ctx.stroke();
    ctx.fillStyle = abLoop?.active ? '#38bdf8' : '#7dd3fc';
    ctx.beginPath();
    drawRoundedRectPath(ctx, ax - 5, 1, 10, 10, 3);
    ctx.fill();
    ctx.fillStyle = '#04121d';
    ctx.font = 'bold 7.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('A', ax, 6.2);
    ctx.restore();
  }
  if (hasLoopB) {
    const bx = Math.max(2, Math.min(width - 2, ((loopB as number) / effectiveDurationMs) * width));
    ctx.save();
    ctx.strokeStyle = abLoop?.active ? '#38bdf8' : 'rgba(186, 230, 253, 0.78)';
    ctx.lineWidth = 2;
    if (!colors.isAnalogue) {
      ctx.shadowColor = abLoop?.active ? 'rgba(56, 189, 248, 0.85)' : 'rgba(56, 189, 248, 0.35)';
      ctx.shadowBlur = 7;
    }
    ctx.beginPath();
    ctx.moveTo(bx, 2);
    ctx.lineTo(bx, h - 2);
    ctx.stroke();
    ctx.fillStyle = abLoop?.active ? '#38bdf8' : '#7dd3fc';
    ctx.beginPath();
    drawRoundedRectPath(ctx, bx - 5, 1, 10, 10, 3);
    ctx.fill();
    ctx.fillStyle = '#04121d';
    ctx.font = 'bold 7.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('B', bx, 6.2);
    ctx.restore();
  }
}

export interface WaveformCanvasSeekbarProps {
  amplitudes: Float32Array | null; // 200 raw buckets or 68 bars
  currentPositionMs?: number;      // Authoritative position from parent
  durationMs: number;
  isPlaying: boolean;
  onSeek: (positionMs: number) => void;
  audioEngine?: AudioEngine | null;
  getPositionMs?: () => number;
  liveBands?: Float32Array | null; // 32 bands
  liveRms?: number;
  liveBass?: number;
  liveMid?: number;
  liveHigh?: number;
  transitionWindow?: [number, number];
  abLoop?: {
    startMs: number | null;
    endMs: number | null;
    active: boolean;
  };
  barTimestampsSec?: readonly number[];
  onChangeAbLoop?: (startMs: number | null, endMs: number | null) => void;
  styleOverride?: SeekbarStyleId;
  height?: number;
  className?: string;
}

// 65% Peak + 35% RMS resampling algorithm from 200 to 68 bars (Survey 2 §6.2)
export function resampleTo68Bars(buckets200: Float32Array | null): Float32Array {
  const targetBars = 68;
  const out = new Float32Array(targetBars);
  if (!buckets200 || buckets200.length === 0) {
    for (let i = 0; i < targetBars; i++) {
      const x = i / targetBars;
      out[i] = 0.22 + 0.45 * Math.abs(Math.sin(x * Math.PI * 4) + 0.3 * Math.cos(x * Math.PI * 8));
    }
    return out;
  }

  if (buckets200.length === targetBars) {
    return new Float32Array(buckets200);
  }

  const srcSize = buckets200.length;
  const pooled = new Float32Array(targetBars);

  for (let i = 0; i < targetBars; i++) {
    const startIdx = Math.min(Math.floor((i / targetBars) * srcSize), srcSize - 1);
    const endIdx = Math.min(Math.max(Math.floor(((i + 1) / targetBars) * srcSize), startIdx + 1), srcSize);

    let peak = 0;
    let sumSq = 0;
    const count = endIdx - startIdx;

    for (let j = startIdx; j < endIdx; j++) {
      const v = Math.abs(buckets200[j]);
      if (v > peak) peak = v;
      sumSq += v * v;
    }

    const rms = count > 0 ? Math.sqrt(sumSq / count) : peak;
    pooled[i] = 0.65 * peak + 0.35 * rms;
  }

  let maxVal = 0;
  for (let i = 0; i < targetBars; i++) {
    if (pooled[i] > maxVal) maxVal = pooled[i];
  }

  if (maxVal > 0.001) {
    const invMax = 1.0 / maxVal;
    for (let i = 0; i < targetBars; i++) {
      const norm = Math.max(0, Math.min(1.0, pooled[i] * invMax));
      out[i] = 0.14 + 0.61 * norm;
    }
  } else {
    out.fill(0.18);
  }

  return out;
}

function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function resolveEffectiveDurationMs(
  durationMs: number,
  propEngine?: AudioEngine | null
): number {
  const engine = propEngine ?? usePlayerStore.getState().audioEngine;
  const engineDur =
    engine && typeof engine.getCurrentDurationMs === 'function'
      ? engine.getCurrentDurationMs() || 0
      : 0;
  return Math.max(durationMs || 0, engineDur);
}

export const WaveformCanvasSeekbar: React.FC<WaveformCanvasSeekbarProps> = React.memo(({
  amplitudes,
  currentPositionMs = 0,
  durationMs,
  isPlaying,
  onSeek,
  audioEngine,
  getPositionMs,
  liveBands,
  liveRms = 0,
  liveBass = 0,
  liveMid = 0,
  liveHigh = 0,
  transitionWindow,
  abLoop,
  barTimestampsSec,
  onChangeAbLoop,
  styleOverride,
  height = 36,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const styleMenuRef = useRef<HTMLDivElement>(null);
  const settingsSeekbarStyle = useSettingsStore(
    (s) => s.settings['appearance.seekbarStyle'] || 'classic_waveform'
  );
  const activeSeekbarStyle: SeekbarStyleId = styleOverride ?? settingsSeekbarStyle;
  const themeMode = useThemeStore((s) => s.mode);
  const surfaceMode = useThemeStore((s) => s.surfaceMode);
  const themeTokens = useThemeStore((s) => s.tokens);
  const [styleMenuPos, setStyleMenuPos] = useState<{ x: number; y: number } | null>(null);

  // High-performance mutable interaction state held in ref (avoids React re-renders during drag)
  const interactionRef = useRef({
    isHovered: false,
    isDragging: false,
    scrubPositionMs: null as number | null,
    hoverX: 0,
    hasMoved: false,
  });

  // Hover tooltip state for UI display only
  const [tooltipState, setTooltipState] = useState<{ visible: boolean; x: number; timeMs: number } | null>(null);

  // High-precision playhead clock state
  const clockRef = useRef({
    basePositionMs: currentPositionMs,
    baseTimestamp: performance.now(),
    interpolatedMs: currentPositionMs,
    optimisticSeekMs: null as number | null,
    optimisticSeekTime: 0,
  });

  // Cached layout dimensions
  const layoutRef = useRef({
    width: 600,
    height: height,
    dpr: (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1,
  });

  // Resampled 68 bars (memoized on amplitudes change only)
  const bars68 = useMemo(() => resampleTo68Bars(amplitudes), [amplitudes]);
  const dynamicAmpsRef = useRef(new Float32Array(68));

  const resolvedColors: SeekbarPaletteColors = useMemo(() => {
    const isLight = themeMode === 'light';
    const isAnalogue = surfaceMode === 'analogue';
    let accent = themeTokens.accent || '#FA2D48';
    if (typeof document !== 'undefined' && typeof getComputedStyle === 'function') {
      const cssAccent = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim();
      if (cssAccent) accent = cssAccent;
    }
    return {
      accent,
      inkPrimary: isAnalogue
        ? themeTokens.textPrimary
        : isLight
        ? '#171614'
        : '#FFFFFF',
      inkMuted: isAnalogue
        ? themeTokens.textSecondary
        : isLight
        ? 'rgba(23, 22, 20, 0.55)'
        : 'rgba(255, 255, 255, 0.55)',
      unplayedBar: isLight
        ? 'rgba(23, 22, 20, 0.24)'
        : 'rgba(255, 255, 255, 0.26)',
      transitionBar: isLight
        ? 'rgba(23, 22, 20, 0.45)'
        : 'rgba(255, 255, 255, 0.55)',
      isAnalogue,
      isLight,
    };
  }, [themeMode, surfaceMode, themeTokens]);

  // Synchronize mutable props into refs for the persistent RAF loop
  const propsRef = useRef({
    bars68,
    durationMs,
    isPlaying,
    onSeek,
    audioEngine,
    getPositionMs,
    liveBands,
    liveRms,
    liveBass,
    liveMid,
    liveHigh,
    transitionWindow,
    abLoop,
    barTimestampsSec,
    onChangeAbLoop,
    seekbarStyle: activeSeekbarStyle,
    colors: resolvedColors,
    height,
  });

  propsRef.current = {
    bars68,
    durationMs,
    isPlaying,
    onSeek,
    audioEngine,
    getPositionMs,
    liveBands,
    liveRms,
    liveBass,
    liveMid,
    liveHigh,
    transitionWindow,
    abLoop,
    barTimestampsSec,
    onChangeAbLoop,
    seekbarStyle: activeSeekbarStyle,
    colors: resolvedColors,
    height,
  };

  useEffect(() => {
    if (!styleMenuPos || typeof document === 'undefined') return;
    const onDown = (ev: MouseEvent) => {
      if (styleMenuRef.current && !styleMenuRef.current.contains(ev.target as Node)) {
        setStyleMenuPos(null);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setStyleMenuPos(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [styleMenuPos]);

  // Synchronize external currentPositionMs prop updates into clockRef
  useEffect(() => {
    const clock = clockRef.current;
    const now = performance.now();

    // If an optimistic seek is active (< 250ms), ignore stale external positions
    if (clock.optimisticSeekMs !== null) {
      if (now - clock.optimisticSeekTime < 250 && Math.abs(currentPositionMs - clock.optimisticSeekMs) > 150) {
        return;
      }
      clock.optimisticSeekMs = null;
    }

    const drift = currentPositionMs - clock.interpolatedMs;
    if (Math.abs(drift) > 150 || drift < -40) {
      // Hard snap on large seek / jump
      clock.basePositionMs = currentPositionMs;
      clock.baseTimestamp = now;
      clock.interpolatedMs = currentPositionMs;
    } else {
      // Soft drift alignment
      clock.basePositionMs = currentPositionMs;
      clock.baseTimestamp = now;
    }
  }, [currentPositionMs]);

  // Track container sizing via ResizeObserver
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateDimensions = () => {
      const rect = container.getBoundingClientRect();
      layoutRef.current = {
        width: rect.width > 0 ? rect.width : 600,
        height: height,
        dpr: (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1,
      };
    };

    updateDimensions();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        updateDimensions();
      });
      observer.observe(container);
      return () => observer.disconnect();
    }
  }, [height]);

  // Compute dynamic amplitude with live PCM modulation and soft-knee headroom limiter
  const computeDynamicAmp = (
    baseAmp: number,
    index: number,
    totalBars: number,
    progress: number,
    phase: number,
    pulse: number,
    p: typeof propsRef.current
  ): number => {
    if (pulse <= 0.01) return baseAmp;

    const normIndex = index / Math.max(1, totalBars - 1);
    const playheadFocus = 1.0 - Math.min(1.0, Math.max(0.0, Math.abs(normIndex - progress) / 0.22));

    // Spectral mix from live PCM bands
    let spectralMix = 0;
    if (Math.abs(normIndex - progress) < 0.14) {
      spectralMix = 0.5 * (p.liveBass || 0) + 0.35 * (p.liveMid || 0) + 0.15 * (p.liveRms || 0);
    } else if (index % 3 === 0) {
      spectralMix = 0.75 * (p.liveBass || 0) + 0.2 * (p.liveRms || 0);
    } else if (index % 3 === 1) {
      spectralMix = 0.75 * (p.liveMid || 0) + 0.2 * (p.liveRms || 0);
    } else {
      spectralMix = 0.8 * (p.liveHigh || 0) + 0.2 * (p.liveMid || 0);
    }

    const bandEnergy = p.liveBands && index < p.liveBands.length ? p.liveBands[index % p.liveBands.length] : 0;
    const rawBounce =
      (0.45 * bandEnergy + 0.35 * spectralMix + 0.05 * Math.sin(phase * 2 + index * 0.07)) *
        (1 + 0.25 * playheadFocus) -
      0.12;

    const modulation = Math.max(-0.3, Math.min(0.45, 0.45 * rawBounce * pulse + 0.2 * (bandEnergy - 0.22) * pulse));
    const modAmp = baseAmp * (1 + 0.55 * modulation) + 0.08 * rawBounce * pulse;

    if (modAmp <= 0.8) {
      return Math.max(0.08, modAmp);
    }
    const excess = (modAmp - 0.8) / 0.25;
    return 0.8 + 0.15 * (excess / (1 + excess));
  };

  // Continuous Isolated RAF Render Loop (Mounted ONCE on component lifecycle)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let isRunning = true;
    let animPhase = 0;
    let playPulse = propsRef.current.isPlaying ? 1.0 : 0.0;
    let rafId: number | null = null;

    const render = () => {
      if (!isRunning) return;

      const p = propsRef.current;
      const interaction = interactionRef.current;
      const clock = clockRef.current;
      const now = performance.now();

      // 1. High-DPI Canvas Buffer Geometry Sync
      const currentDpr = (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
      const width = layoutRef.current.width;
      const h = p.height || 36;
      const physicalWidth = Math.max(1, Math.round(width * currentDpr));
      const physicalHeight = Math.max(1, Math.round(h * currentDpr));

      if (canvas.width !== physicalWidth || canvas.height !== physicalHeight) {
        canvas.width = physicalWidth;
        canvas.height = physicalHeight;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${h}px`;
      }

      ctx.save();
      // Exact physical pixel scaling matrix (eliminates fractional 1px blur)
      ctx.scale(physicalWidth / width, physicalHeight / h);
      ctx.clearRect(0, 0, width, h);

      // 2. Play Pulse and Animation Phase Updates
      const targetPulse = p.isPlaying ? 1.0 : 0.0;
      playPulse += (targetPulse - playPulse) * 0.12;
      animPhase += 0.035;

      // 3. Sub-Pixel Playhead Position Resolution
      let activeMs: number;
      const effectiveDurationMs = resolveEffectiveDurationMs(p.durationMs, p.audioEngine);
      const safeDuration = effectiveDurationMs > 0 ? effectiveDurationMs : 1;
      const liveEngine = p.audioEngine ?? usePlayerStore.getState().audioEngine;

      if (interaction.isDragging && interaction.scrubPositionMs !== null) {
        // Zero-latency drag tracking
        activeMs = interaction.scrubPositionMs;
        clock.basePositionMs = activeMs;
        clock.baseTimestamp = now;
        clock.interpolatedMs = activeMs;
        clock.optimisticSeekMs = null;
      } else {
        // Sample real-time AudioEngine accessor if available
        let authoritativePos: number | null = null;
        if (p.getPositionMs) {
          authoritativePos = p.getPositionMs();
        } else if (liveEngine) {
          authoritativePos = liveEngine.getCurrentPositionMs();
        }

        if (authoritativePos !== null && authoritativePos >= 0) {
          // Check optimistic seek latch (ignore old pre-seek positions for 250ms)
          if (clock.optimisticSeekMs !== null) {
            if (now - clock.optimisticSeekTime < 250 && Math.abs(authoritativePos - clock.optimisticSeekMs) > 150) {
              authoritativePos = clock.optimisticSeekMs;
            } else {
              clock.optimisticSeekMs = null;
            }
          }

          const engineDrift = authoritativePos - clock.interpolatedMs;
          if (Math.abs(engineDrift) > 150 || engineDrift < -40) {
            clock.basePositionMs = authoritativePos;
            clock.baseTimestamp = now;
            clock.interpolatedMs = authoritativePos;
          } else {
            clock.basePositionMs = authoritativePos;
            clock.baseTimestamp = now;
          }
        }

        // Sub-pixel continuous extrapolation
        const isEngineSeeking = Boolean((liveEngine as any)?.isSeeking?.());
        if (p.isPlaying && !isEngineSeeking) {
          const dt = Math.max(0, now - clock.baseTimestamp);
          const targetMs = Math.min(safeDuration, clock.basePositionMs + dt);
          clock.interpolatedMs += (targetMs - clock.interpolatedMs) * 0.22;
        } else {
          clock.interpolatedMs = clock.basePositionMs;
        }

        activeMs = Math.max(0, Math.min(safeDuration, clock.interpolatedMs));
      }

      const progress = Math.max(0, Math.min(1.0, activeMs / safeDuration));

      const dynamicAmps = dynamicAmpsRef.current;
      for (let i = 0; i < 68; i++) {
        dynamicAmps[i] = computeDynamicAmp(
          p.bars68[i],
          i,
          68,
          progress,
          animPhase,
          playPulse,
          p
        );
      }

      renderSeekbarStyle(ctx, p.seekbarStyle, {
        width,
        height: h,
        bars68: p.bars68,
        dynamicAmps,
        progress,
        animPhase,
        playPulse,
        isHovered: interaction.isHovered,
        isDragging: interaction.isDragging,
        liveBands: p.liveBands,
        liveRms: p.liveRms || 0,
        transitionWindow: p.transitionWindow,
        abLoop: p.abLoop,
        barTimestampsSec: p.barTimestampsSec,
        effectiveDurationMs,
        colors: p.colors,
      });

      ctx.restore();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      isRunning = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, []); // Run ONCE on mount; clean up ONCE on unmount!

  // Unified Mouse & Drag Interactions
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      if (interactionRef.current.isDragging) {
        interactionRef.current.isDragging = false;
        interactionRef.current.scrubPositionMs = null;
        usePlayerStore.getState().setIsScrubbing(false);
      }
    };
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!containerRef.current) return;

    dragCleanupRef.current?.();

    const rect = containerRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const effectiveDuration = resolveEffectiveDurationMs(
      propsRef.current.durationMs,
      propsRef.current.audioEngine
    );
    const localStartX = startX - rect.left;
    const loopStartMs = propsRef.current.abLoop?.startMs;
    const loopEndMs = propsRef.current.abLoop?.endMs;
    let draggingHandle: 'A' | 'B' | null = null;
    if (propsRef.current.onChangeAbLoop && effectiveDuration > 0 && rect.width > 0) {
      const ax = typeof loopStartMs === 'number' ? (loopStartMs / effectiveDuration) * rect.width : null;
      const bx = typeof loopEndMs === 'number' ? (loopEndMs / effectiveDuration) * rect.width : null;
      if (ax !== null && Math.abs(localStartX - ax) <= 10) {
        draggingHandle = 'A';
      } else if (bx !== null && Math.abs(localStartX - bx) <= 10) {
        draggingHandle = 'B';
      }
    }

    const calcPositionMs = (clientX: number): number => {
      const dur = resolveEffectiveDurationMs(
        propsRef.current.durationMs,
        propsRef.current.audioEngine
      );
      const x = clientX - rect.left;
      const fraction = rect.width > 0 ? Math.max(0, Math.min(1.0, x / rect.width)) : 0;
      return Math.round(fraction * dur);
    };

    if (draggingHandle && propsRef.current.onChangeAbLoop) {
      const handleBracketMove = (moveEvent: MouseEvent) => {
        const ms = calcPositionMs(moveEvent.clientX);
        const curA = propsRef.current.abLoop?.startMs ?? 0;
        const curB = propsRef.current.abLoop?.endMs ?? effectiveDuration;
        if (draggingHandle === 'A') {
          const nextA = Math.min(ms, Math.max(0, curB - 250));
          propsRef.current.onChangeAbLoop?.(nextA, curB);
          setTooltipState({
            visible: true,
            x: Math.max(28, Math.min(rect.width - 28, moveEvent.clientX - rect.left)),
            timeMs: nextA,
          });
        } else {
          const nextB = Math.max(ms, curA + 250);
          propsRef.current.onChangeAbLoop?.(curA, nextB);
          setTooltipState({
            visible: true,
            x: Math.max(28, Math.min(rect.width - 28, moveEvent.clientX - rect.left)),
            timeMs: nextB,
          });
        }
      };
      const cleanupBracketListeners = () => {
        window.removeEventListener('mousemove', handleBracketMove);
        window.removeEventListener('mouseup', handleBracketUp);
        if (dragCleanupRef.current === cleanupBracketListeners) {
          dragCleanupRef.current = null;
        }
      };
      const handleBracketUp = () => {
        cleanupBracketListeners();
        setTooltipState(null);
      };
      dragCleanupRef.current = cleanupBracketListeners;
      window.addEventListener('mousemove', handleBracketMove);
      window.addEventListener('mouseup', handleBracketUp);
      return;
    }

    interactionRef.current.isDragging = true;
    interactionRef.current.hasMoved = false;
    usePlayerStore.getState().setIsScrubbing(true);

    const initialMs = calcPositionMs(startX);
    interactionRef.current.scrubPositionMs = initialMs;

    const handleMouseMoveWindow = (moveEvent: MouseEvent) => {
      if (Math.abs(moveEvent.clientX - startX) > 2) {
        interactionRef.current.hasMoved = true;
      }
      const ms = calcPositionMs(moveEvent.clientX);
      interactionRef.current.scrubPositionMs = ms;

      // Update hover tooltip (clamped within [28, width - 28])
      const rawX = moveEvent.clientX - rect.left;
      const x = rect.width > 56 ? Math.max(28, Math.min(rect.width - 28, rawX)) : Math.max(0, rawX);
      setTooltipState({
        visible: true,
        x,
        timeMs: ms,
      });
    };

    const cleanupDragListeners = () => {
      window.removeEventListener('mousemove', handleMouseMoveWindow);
      window.removeEventListener('mouseup', handleMouseUpWindow);
      if (dragCleanupRef.current === cleanupDragListeners) {
        dragCleanupRef.current = null;
      }
    };

    const handleMouseUpWindow = (upEvent: MouseEvent) => {
      cleanupDragListeners();

      const targetMs = calcPositionMs(upEvent.clientX);

      // Optimistic seek latch
      clockRef.current.optimisticSeekMs = targetMs;
      clockRef.current.optimisticSeekTime = performance.now();
      clockRef.current.basePositionMs = targetMs;
      clockRef.current.baseTimestamp = performance.now();
      clockRef.current.interpolatedMs = targetMs;

      interactionRef.current.isDragging = false;
      interactionRef.current.scrubPositionMs = null;
      usePlayerStore.getState().setIsScrubbing(false);

      // Dispatch single seek event
      propsRef.current.onSeek(targetMs);
    };

    dragCleanupRef.current = cleanupDragListeners;
    window.addEventListener('mousemove', handleMouseMoveWindow);
    window.addEventListener('mouseup', handleMouseUpWindow);
  };

  // Mouse wheel scrubbing (±5000ms)
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const duration = resolveEffectiveDurationMs(
      propsRef.current.durationMs,
      propsRef.current.audioEngine
    );
    const deltaMs = e.deltaY < 0 ? 5000 : -5000;
    const currentMs = clockRef.current.interpolatedMs;
    const rawTarget = currentMs + deltaMs;
    const targetMs = Math.round(
      duration > 0 ? Math.max(0, Math.min(duration, rawTarget)) : Math.max(0, rawTarget)
    );

    clockRef.current.optimisticSeekMs = targetMs;
    clockRef.current.optimisticSeekTime = performance.now();
    clockRef.current.basePositionMs = targetMs;
    clockRef.current.baseTimestamp = performance.now();
    clockRef.current.interpolatedMs = targetMs;

    propsRef.current.onSeek(targetMs);
  };

  const handleMouseMoveHover = (e: React.MouseEvent<HTMLDivElement>) => {
    if (interactionRef.current.isDragging || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const rawX = e.clientX - rect.left;
    const x = rect.width > 56 ? Math.max(28, Math.min(rect.width - 28, rawX)) : Math.max(0, rawX);
    const fraction = rect.width > 0 ? Math.max(0, Math.min(1.0, rawX / rect.width)) : 0;
    const effectiveDuration = resolveEffectiveDurationMs(
      propsRef.current.durationMs,
      propsRef.current.audioEngine
    );
    const timeMs = fraction * effectiveDuration;

    interactionRef.current.hoverX = x;
    setTooltipState({
      visible: true,
      x,
      timeMs,
    });
  };

  const handleMouseEnter = () => {
    interactionRef.current.isHovered = true;
  };

  const handleMouseLeave = () => {
    interactionRef.current.isHovered = false;
    if (!interactionRef.current.isDragging) {
      setTooltipState(null);
    }
  };

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        handleMouseDown(e);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
        setStyleMenuPos({
          x: Math.max(8, Math.min(winW - 230, e.clientX)),
          y: Math.max(8, Math.min(winH - 250, e.clientY)),
        });
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseMove={handleMouseMoveHover}
      onWheel={handleWheel}
      className={`relative w-full cursor-pointer select-none group flex items-center ${className}`}
      style={{ height: `${height}px` }}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block"
        style={{ height: `${height}px` }}
      />

      {/* Hover Timestamp Tooltip */}
      {tooltipState && tooltipState.visible && (
        <div
          style={{
            transform: `translateX(${
              layoutRef.current.width > 56
                ? Math.max(28, Math.min(layoutRef.current.width - 28, tooltipState.x))
                : Math.max(0, tooltipState.x)
            }px) translateX(-50%)`,
          }}
          className="absolute -top-7 left-0 px-2 py-0.5 rounded-md bg-[var(--color-surface)] border border-[var(--color-outline)] text-[10px] font-mono text-[var(--color-primary)] shadow-lg pointer-events-none z-30"
        >
          {formatTime(tooltipState.timeMs)}
        </div>
      )}

      {styleMenuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={styleMenuRef}
            role="menu"
            data-testid="seekbar-style-context-menu"
            style={{ top: `${styleMenuPos.y}px`, left: `${styleMenuPos.x}px` }}
            className="fixed z-[120] w-56 rounded-xl bg-[var(--color-surface)] border border-[var(--color-outline)] text-[var(--color-text-primary)] p-1.5 shadow-2xl space-y-0.5"
          >
            <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Seekbar Style
            </div>
            {SEEKBAR_STYLE_OPTIONS.map((opt) => {
              const selected = activeSeekbarStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    void useSettingsStore
                      .getState()
                      .updateSettings({ 'appearance.seekbarStyle': opt.id });
                    setStyleMenuPos(null);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[var(--color-accent)] text-[var(--color-accent-contrast,white)] font-semibold'
                      : 'hover:bg-[var(--color-surface-variant)] text-[var(--color-text-primary)]'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {selected && <Check size={12} className="shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
});

WaveformCanvasSeekbar.displayName = 'WaveformCanvasSeekbar';
