// Style: Editorial (consolidates Minimal Swiss + Typewriter Editorial + Halftone Analogue)
// Variations:
//  0: 'swiss-minimal' (default) - asymmetric Swiss 12-column hairline grid + micro-timestamps
//  1: 'typewriter'              - literary serif manuscript spotlight with animated cursor & ink reveal
//  2: 'halftone-analogue'       - Ink (dark) / Pulp (light) synced newsprint sheet + Ben-Day halftone field
//  3: 'halftone-ink'            - explicit Ink Dark (#111110 / #E8E4DC)
//  4: 'halftone-pulp'           - explicit Pulp Light (#F2EDE3 / #171614)

import type { StyleFrameContext } from '../../core/models';
import { isBlankOrInstrumentalLineText } from '../../core/lrcParser';
import {
  clamp01,
  drawEmptyState,
  drawInstrumentalIndicator,
  drawRoundedRectPath,
  formatTimestamp,
  getFocalRect,
  isTransparentStage,
  isUnsyncedLyrics,
  resolveDisplayLine,
  type ILyricVisualStyle,
  type StyleMeasurementSpec,
} from '../styleInterface';
import { detectMagicWordEffect } from '../lyricSemantics';
import {
  drawInlineWordIconPop,
  drawSemanticWordMicroFx,
  resolveWordIcon,
} from '../wordIconDictionary';

function resolveSerifFamily(fontFamily: string): string {
  return fontFamily.includes('serif')
    ? fontFamily
    : `"Instrument Serif", Fraunces, ${fontFamily}`;
}

function sliceCodePointsZeroAlloc(text: string, wordProgress: number): string {
  let cpCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    cpCount++;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
  }
  const targetCp = Math.max(
    1,
    Math.min(cpCount, Math.ceil(cpCount * Math.max(0.15, wordProgress)))
  );
  let seen = 0;
  let endIdx = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    seen++;
    if (seen >= targetCp) {
      endIdx = i + 1;
      break;
    }
  }
  return text.slice(0, endIdx);
}

// Precomputed deterministic archival paper-grain offsets (zero per-frame allocations)
const PAPER_GRAIN_TABLE = (() => {
  const pts: number[] = [];
  let seed = 0x51a7b3c9;
  for (let i = 0; i < 160; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pts.push((seed & 0xffff) / 65536);
  }
  return pts;
})();

function isAppLightModeActive(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.documentElement?.classList?.contains('light'));
}

function drawCropMark(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  const r = 4.5;
  const arm = 8;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.moveTo(cx - arm, cy);
  ctx.lineTo(cx + arm, cy);
  ctx.moveTo(cx, cy - arm);
  ctx.lineTo(cx, cy + arm);
  ctx.stroke();
}

export class EditorialStyle implements ILyricVisualStyle {
  readonly id = 'Editorial' as const;
  readonly name = 'Editorial';
  readonly webGlEffect = 'none' as const;

  private scrollY = 0;
  private initialized = false;
  private lastKnownActiveIdx = -1;
  private beatPulseEnvelope = 0;

  getVariationIndex(variationId?: string): 0 | 1 | 2 | 3 | 4 {
    if (variationId === 'typewriter' || variationId === 'dark-slate' || variationId === 'warm-ink') {
      return 1;
    }
    if (variationId === 'halftone-analogue') return 2;
    if (variationId === 'halftone-ink') return 3;
    if (variationId === 'halftone-pulp') return 4;
    return 0;
  }

  getMeasurementSpec(frame: StyleFrameContext): StyleMeasurementSpec {
    const varIdx = this.getVariationIndex(frame?.variationId);
    if (varIdx === 1) {
      return {
        fontWeight: 600,
        fontSizeMultiplier: 1.06,
        fontFamilyOverride: resolveSerifFamily(frame.fontFamily),
        maxLineWidthRatio: 0.76,
        scriptMode: frame?.scriptMode ?? 'auto',
        styleId: this.id,
      };
    }
    if (varIdx >= 2) {
      return {
        fontWeight: 600,
        fontSizeMultiplier: 0.98,
        maxLineWidthRatio: 0.76,
        scriptMode: frame?.scriptMode ?? 'auto',
        styleId: this.id,
      };
    }
    return {
      fontWeight: 700,
      fontSizeMultiplier: 0.96,
      maxLineWidthRatio: 0.72,
      scriptMode: frame?.scriptMode ?? 'auto',
      styleId: this.id,
    };
  }

  reset(): void {
    this.scrollY = 0;
    this.initialized = false;
    this.lastKnownActiveIdx = -1;
    this.beatPulseEnvelope = 0;
  }

  render(
    ctx: CanvasRenderingContext2D,
    frame: StyleFrameContext,
    width: number,
    height: number
  ): void {
    const isTransparent = isTransparentStage(frame);
    const varIdx = this.getVariationIndex(frame.variationId);
    const iconsEnabled = frame.wordIconsEnabled !== false;
    const motionScale = frame.reduceMotion
      ? 0
      : frame.motionIntensity === 'vivid'
      ? 1.3
      : frame.motionIntensity === 'subtle'
      ? 0.55
      : 1.0;

    if (varIdx >= 2) {
      const isPulp = varIdx === 4 || (varIdx === 2 && isAppLightModeActive());
      this.renderHalftoneAnalogue(ctx, frame, width, height, isTransparent, motionScale, isPulp);
      return;
    }

    if (varIdx === 1) {
      this.renderTypewriter(ctx, frame, width, height, isTransparent, iconsEnabled, motionScale);
      return;
    }
    this.renderSwissMinimal(ctx, frame, width, height, isTransparent, iconsEnabled, motionScale);
  }

  private renderSwissMinimal(
    ctx: CanvasRenderingContext2D,
    frame: StyleFrameContext,
    width: number,
    height: number,
    isTransparent: boolean,
    iconsEnabled: boolean,
    motionScale: number
  ): void {
    const focal = getFocalRect(frame, width);
    const isCenterAlign = frame.textAlign === 'center';
    const fgGutterX = Math.max(92, Math.round(focal.width * (isCenterAlign ? 0.18 : 0.14)));
    const globalGutterX = focal.left + fgGutterX;

    const bgAlpha =
      typeof frame.backgroundOpacity === 'number' && Number.isFinite(frame.backgroundOpacity)
        ? clamp01(frame.backgroundOpacity)
        : 0.95;
    const vigStrength =
      typeof frame.vignetteStrength === 'number' && Number.isFinite(frame.vignetteStrength)
        ? clamp01(frame.vignetteStrength)
        : 0.55;

    if (!isTransparent) {
      ctx.save();
      ctx.globalAlpha = bgAlpha;
      ctx.fillStyle = frame.palette.bgDeep;
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (focal.left <= 2) {
        ctx.moveTo(globalGutterX - 18, 0);
        ctx.lineTo(globalGutterX - 18, height);
      }
      ctx.moveTo(focal.left + focal.width * 0.88, 0);
      ctx.lineTo(focal.left + focal.width * 0.88, height);
      ctx.moveTo(0, height * 0.14);
      ctx.lineTo(width, height * 0.14);
      ctx.stroke();

      if (vigStrength > 0.01) {
        const vig = ctx.createRadialGradient(
          width * 0.5,
          height * 0.5,
          Math.min(width, height) * 0.28,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.8
        );
        vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
        vig.addColorStop(1, `rgba(2, 3, 6, ${(0.7 * vigStrength).toFixed(3)})`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }

    const layout = frame.layout;
    if (!layout || layout.lines.length === 0) {
      if (frame.isInstrumentalGap) {
        drawInstrumentalIndicator(ctx, frame, width, height, frame.palette.accentPrimary);
      } else {
        drawEmptyState(ctx, frame, width, height, 'NO LYRIC TRACK');
      }
      return;
    }

    const isLineBlank = (idx: number): boolean =>
      idx < 0 ||
      idx >= layout.lines.length ||
      isBlankOrInstrumentalLineText(frame.lyrics?.lines[idx]?.text ?? layout.lines[idx].text);

    let firstNonBlankIdx = -1;
    for (let i = 0; i < layout.lines.length; i++) {
      if (!isLineBlank(i)) {
        firstNonBlankIdx = i;
        break;
      }
    }
    if (firstNonBlankIdx < 0) {
      drawInstrumentalIndicator(ctx, frame, width, height, frame.palette.accentPrimary);
      return;
    }

    const activeLineIsBlank =
      frame.activeLineIndex >= 0 &&
      frame.activeLineIndex < layout.lines.length &&
      isLineBlank(frame.activeLineIndex);
    const hasActiveLine =
      frame.activeLineIndex >= 0 &&
      frame.activeLineIndex < layout.lines.length &&
      !activeLineIsBlank;
    if (hasActiveLine) {
      this.lastKnownActiveIdx = frame.activeLineIndex;
    }
    const fallbackIdx =
      typeof frame.lastActiveLineIndex === 'number' &&
      frame.lastActiveLineIndex >= 0 &&
      !isLineBlank(frame.lastActiveLineIndex)
        ? frame.lastActiveLineIndex
        : this.lastKnownActiveIdx >= 0 && !isLineBlank(this.lastKnownActiveIdx)
        ? this.lastKnownActiveIdx
        : firstNonBlankIdx;
    let scrollIdx = Math.max(
      0,
      Math.min(layout.lines.length - 1, hasActiveLine ? frame.activeLineIndex : fallbackIdx)
    );
    while (scrollIdx > 0 && isLineBlank(scrollIdx)) scrollIdx--;
    if (isLineBlank(scrollIdx)) scrollIdx = firstNonBlankIdx;
    const activeLine = layout.lines[scrollIdx];
    const targetScrollY = activeLine.y;

    if (!this.initialized || frame.didSeekThisFrame || frame.reduceMotion) {
      this.scrollY = targetScrollY;
      this.initialized = true;
    } else {
      const rate = Math.min(1, Math.max(0.016, frame.deltaSeconds) * 8.5);
      this.scrollY += (targetScrollY - this.scrollY) * rate;
    }

    const manualScroll =
      typeof frame.manualScrollY === 'number' && Number.isFinite(frame.manualScrollY)
        ? frame.manualScrollY
        : 0;
    const effectiveScrollY = this.scrollY + manualScroll;
    const isBrowsing = frame.isFollowingPlayback === false || Math.abs(manualScroll) > 3;

    const anchorY = height * 0.44;
    const fontSize = layout.fontSizePx;
    const unsyncedOrLineLevel = isUnsyncedLyrics(frame) || frame.activeWordIndex < 0;
    const hoveredIdx = typeof frame.hoveredLineIndex === 'number' ? frame.hoveredLineIndex : -1;

    ctx.save();
    if (focal.left > 0) {
      ctx.translate(focal.left, 0);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    if (!isTransparent) {
      ctx.font = `600 11px "JetBrains Mono", monospace`;
      ctx.fillStyle = frame.palette.accentPrimary;
      ctx.globalAlpha = 0.88;
      const idxLabel = hasActiveLine ? String(scrollIdx + 1).padStart(2, '0') : '--';
      ctx.fillText(
        `INDEX ${idxLabel}/${String(layout.lines.length).padStart(2, '0')}`,
        fgGutterX,
        Math.max(18, height * 0.08)
      );
    }

    const timestampLocalX = Math.max(14, fgGutterX - 72);
    const showInstrumental = Boolean(frame.isInstrumentalGap || activeLineIsBlank);

    for (let i = 0; i < layout.lines.length; i++) {
      const line = layout.lines[i];
      if (isLineBlank(i)) continue;
      const gapOffset =
        showInstrumental && !isBrowsing && !hasActiveLine
          ? i <= scrollIdx
            ? -58
            : 58
          : 0;
      const y = anchorY + (line.y - effectiveScrollY) + gapOffset;
      if (y + line.height < -60 || y > height + 60) continue;

      const isActive = hasActiveLine && i === frame.activeLineIndex;
      const isPast = hasActiveLine
        ? i < frame.activeLineIndex
        : i <= scrollIdx && (frame.lyrics?.lines[i]?.endSeconds ?? 0) <= frame.timeSeconds;
      const isHovered = i === hoveredIdx;
      const rawLine = frame.lyrics?.lines[i];
      const resolved = rawLine ? resolveDisplayLine(rawLine, frame.scriptMode, this.id) : null;
      const secondaryText = line.secondaryText ?? resolved?.secondaryText ?? null;

      const hitLocalX = timestampLocalX;
      const hitW = Math.min(
        focal.width - hitLocalX - 10,
        Math.max(fgGutterX - hitLocalX + line.width + 28, 220)
      );
      frame.recordHitRect?.(i, focal.left + hitLocalX, y - 6, hitW, line.height + 12);

      if (isHovered) {
        ctx.save();
        drawRoundedRectPath(ctx, hitLocalX - 4, y - 5, hitW + 8, line.height + 10, 6);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
        ctx.fill();
        ctx.strokeStyle = frame.palette.accentPrimary;
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      ctx.font = `500 12px "JetBrains Mono", monospace`;
      ctx.fillStyle =
        isActive || isHovered ? frame.palette.accentPrimary : frame.palette.textPassed;
      ctx.globalAlpha = isActive ? 0.96 : isHovered ? 0.8 : 0.42;
      ctx.fillText(formatTimestamp(line.startSeconds), timestampLocalX, y + 8);

      if (isActive && frame.isFollowingPlayback === false) {
        const pulse = frame.reduceMotion
          ? 0.9
          : 0.55 + 0.45 * Math.sin(frame.timeSeconds * 5.2);
        ctx.save();
        ctx.fillStyle = frame.palette.accentPrimary;
        ctx.globalAlpha = pulse;
        ctx.shadowColor = frame.palette.accentPrimary;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(timestampLocalX - 8, y + 14, frame.reduceMotion ? 3.5 : 3.2 + 0.8 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (isActive || isHovered) {
        ctx.globalAlpha = isActive ? 1.0 : 0.55;
        ctx.fillStyle = frame.palette.accentPrimary;
        const barH = Math.max(fontSize, line.height - 6);
        ctx.fillRect(fgGutterX - 20, y + 2, 5, barH);
      }

      ctx.font = `${isActive ? 700 : 500} ${fontSize}px ${frame.fontFamily}`;
      for (let w = 0; w < line.words.length; w++) {
        const word = line.words[w];
        const wx = fgGutterX + word.x;
        const wy = y + word.y;
        const isWordCurrent = isActive && !unsyncedOrLineLevel && w === frame.activeWordIndex;
        const isWordPassed = isActive && !unsyncedOrLineLevel && w < frame.activeWordIndex;

        if (isActive) {
          if (unsyncedOrLineLevel) {
            ctx.fillStyle = frame.palette.textActive;
            ctx.globalAlpha = frame.lineFadeAlpha;
          } else {
            ctx.fillStyle = isWordCurrent
              ? frame.palette.accentPrimary
              : isWordPassed
              ? frame.palette.textActive
              : frame.palette.textUpcoming;
            ctx.globalAlpha = (isWordCurrent || isWordPassed ? 1.0 : 0.56) * frame.lineFadeAlpha;
          }
        } else {
          ctx.fillStyle = isHovered
            ? frame.palette.textActive
            : isPast
            ? frame.palette.textPassed
            : frame.palette.textUpcoming;
          ctx.globalAlpha = isHovered
            ? 0.85
            : Math.max(0.18, 0.48 - Math.abs(i - scrollIdx) * 0.1);
        }
        ctx.fillText(word.text, wx, wy);

        if (isWordCurrent || (isActive && unsyncedOrLineLevel && w === 0)) {
          const magic = detectMagicWordEffect(word.text);
          if (magic) {
            drawSemanticWordMicroFx(
              ctx,
              magic,
              wx,
              wy,
              word.width,
              word.height,
              frame.timeSeconds,
              frame.palette.accentPrimary,
              frame.palette.accentSecondary,
              motionScale
            );
          }
        }
        if (iconsEnabled && isActive && (isWordCurrent || isWordPassed || unsyncedOrLineLevel)) {
          const iconId = resolveWordIcon(word.text, line.text);
          if (iconId) {
            drawInlineWordIconPop(
              ctx,
              iconId,
              wx,
              wy,
              word.width,
              word.height,
              isWordCurrent ? frame.palette.accentPrimary : frame.palette.textActive,
              frame.wordProgress,
              isWordCurrent,
              frame.reduceMotion
            );
          }
        }
      }

      if (isActive && secondaryText) {
        const secFont = Math.max(12, Math.round(fontSize * 0.42));
        ctx.save();
        ctx.font = `500 ${secFont}px ${frame.fontFamily}`;
        ctx.fillStyle = frame.palette.textUpcoming;
        ctx.globalAlpha = 0.72 * frame.lineFadeAlpha;
        ctx.fillText(secondaryText, fgGutterX, y + line.height + 4);
        ctx.restore();
      }
    }

    ctx.restore();

    if (showInstrumental && !isBrowsing) {
      drawInstrumentalIndicator(ctx, frame, width, height, frame.palette.accentPrimary);
    }
  }

  private renderTypewriter(
    ctx: CanvasRenderingContext2D,
    frame: StyleFrameContext,
    width: number,
    height: number,
    isTransparent: boolean,
    iconsEnabled: boolean,
    motionScale: number
  ): void {
    const focal = getFocalRect(frame, width);
    const marginX = Math.max(36, Math.round(focal.width * 0.1));
    const globalLeftMargin = focal.left + marginX;

    const bgAlpha =
      typeof frame.backgroundOpacity === 'number' && Number.isFinite(frame.backgroundOpacity)
        ? clamp01(frame.backgroundOpacity)
        : 0.95;
    const vigStrength =
      typeof frame.vignetteStrength === 'number' && Number.isFinite(frame.vignetteStrength)
        ? clamp01(frame.vignetteStrength)
        : 0.55;

    if (!isTransparent) {
      ctx.save();
      ctx.globalAlpha = bgAlpha;
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, '#0b0e14');
      bg.addColorStop(1, '#111622');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = 'rgba(203, 213, 225, 0.065)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (focal.left <= 2) {
        ctx.moveTo(globalLeftMargin, 24);
        ctx.lineTo(globalLeftMargin, height - 24);
      }
      ctx.moveTo(width - marginX, 24);
      ctx.lineTo(width - marginX, height - 24);
      const ruleStart = focal.left > 2 ? marginX : globalLeftMargin;
      const ruleStep = 44;
      for (let y = 64; y < height - 40; y += ruleStep) {
        ctx.moveTo(ruleStart, y);
        ctx.lineTo(width - marginX, y);
      }
      ctx.stroke();

      if (vigStrength > 0.01) {
        const vig = ctx.createRadialGradient(
          width * 0.5,
          height * 0.5,
          Math.min(width, height) * 0.28,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.78
        );
        vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
        vig.addColorStop(1, `rgba(4, 5, 8, ${(0.72 * vigStrength).toFixed(3)})`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }

    const layout = frame.layout;
    if (!layout || layout.lines.length === 0) {
      if (frame.isInstrumentalGap) {
        drawInstrumentalIndicator(ctx, frame, width, height, frame.palette.accentPrimary);
      } else {
        drawEmptyState(ctx, frame, width, height, 'Awaiting manuscript...');
      }
      return;
    }

    const isLineBlank = (idx: number): boolean =>
      idx < 0 ||
      idx >= layout.lines.length ||
      isBlankOrInstrumentalLineText(frame.lyrics?.lines[idx]?.text ?? layout.lines[idx].text);

    let firstNonBlankIdx = -1;
    for (let i = 0; i < layout.lines.length; i++) {
      if (!isLineBlank(i)) {
        firstNonBlankIdx = i;
        break;
      }
    }
    if (firstNonBlankIdx < 0) {
      drawInstrumentalIndicator(ctx, frame, width, height, frame.palette.accentPrimary);
      return;
    }

    const activeLineIsBlank =
      frame.activeLineIndex >= 0 &&
      frame.activeLineIndex < layout.lines.length &&
      isLineBlank(frame.activeLineIndex);
    const hasActiveLine =
      frame.activeLineIndex >= 0 &&
      frame.activeLineIndex < layout.lines.length &&
      !activeLineIsBlank;
    if (hasActiveLine) {
      this.lastKnownActiveIdx = frame.activeLineIndex;
    }
    const fallbackIdx =
      typeof frame.lastActiveLineIndex === 'number' &&
      frame.lastActiveLineIndex >= 0 &&
      !isLineBlank(frame.lastActiveLineIndex)
        ? frame.lastActiveLineIndex
        : this.lastKnownActiveIdx >= 0 && !isLineBlank(this.lastKnownActiveIdx)
        ? this.lastKnownActiveIdx
        : firstNonBlankIdx;
    let scrollIdx = Math.max(
      0,
      Math.min(layout.lines.length - 1, hasActiveLine ? frame.activeLineIndex : fallbackIdx)
    );
    while (scrollIdx > 0 && isLineBlank(scrollIdx)) scrollIdx--;
    if (isLineBlank(scrollIdx)) scrollIdx = firstNonBlankIdx;
    const activeLine = layout.lines[scrollIdx];
    const targetScrollY = activeLine.y + activeLine.height * 0.5;

    if (!this.initialized || frame.didSeekThisFrame || frame.reduceMotion) {
      this.scrollY = targetScrollY;
      this.initialized = true;
    } else {
      const rate = Math.min(1, Math.max(0.016, frame.deltaSeconds) * 8.0);
      this.scrollY += (targetScrollY - this.scrollY) * rate;
    }

    const manualScroll =
      typeof frame.manualScrollY === 'number' && Number.isFinite(frame.manualScrollY)
        ? frame.manualScrollY
        : 0;
    const effectiveScrollY = this.scrollY + manualScroll;
    const isBrowsing = frame.isFollowingPlayback === false || Math.abs(manualScroll) > 3;

    const serifFamily = resolveSerifFamily(frame.fontFamily);
    const fontSize = layout.fontSizePx;
    const focalMarginX = focal.left > 0 ? Math.max(20, Math.round(focal.width * 0.08)) : marginX;
    const leftContentX = focalMarginX + 20;
    const centerY = height * 0.48;
    const unsyncedOrLineLevel = isUnsyncedLyrics(frame) || frame.activeWordIndex < 0;
    const isCenterAlign = frame.textAlign === 'center';
    const hoveredIdx = typeof frame.hoveredLineIndex === 'number' ? frame.hoveredLineIndex : -1;

    const inkBright = '#f8fafc';
    const inkPast = '#e2e8f0';
    const inkGhost = '#94a3b8';

    ctx.save();
    if (focal.left > 0) {
      ctx.translate(focal.left, 0);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.font = `500 12px "JetBrains Mono", monospace`;
    ctx.fillStyle = frame.palette.accentPrimary;
    ctx.globalAlpha = 0.76;
    const lineNumLabel = hasActiveLine ? String(scrollIdx + 1).padStart(2, '0') : '--';
    ctx.fillText(
      `FOLIO // EDITORIAL  ·  LINE ${lineNumLabel}  /  ${formatTimestamp(activeLine.startSeconds)}`,
      leftContentX,
      Math.max(26, height * 0.12)
    );

    const showInstrumental = Boolean(frame.isInstrumentalGap || activeLineIsBlank);
    for (let i = 0; i < layout.lines.length; i++) {
      const line = layout.lines[i];
      if (isLineBlank(i)) continue;
      const lineCenterOffset = line.y + line.height * 0.5 - effectiveScrollY;
      const gapOffset =
        showInstrumental && !isBrowsing && !hasActiveLine
          ? i <= scrollIdx
            ? -58
            : 58
          : 0;
      const screenY = centerY + lineCenterOffset - line.height * 0.5 + gapOffset;

      if (screenY + line.height < -60 || screenY > height + 60) continue;
      if (!isBrowsing && Math.abs(i - scrollIdx) > 1) continue;

      const isActive = hasActiveLine && i === frame.activeLineIndex;
      const isHovered = i === hoveredIdx;
      const rawLine = frame.lyrics?.lines[i];
      const resolved = rawLine ? resolveDisplayLine(rawLine, frame.scriptMode, this.id) : null;
      const secondaryText = line.secondaryText ?? resolved?.secondaryText ?? null;
      const lineBaseX = isCenterAlign ? Math.max(leftContentX, line.x) : leftContentX;

      const hitLocalX = Math.max(12, lineBaseX - 16);
      const hitW = Math.min(focal.width - hitLocalX - 12, Math.max(line.width + 32, 180));
      frame.recordHitRect?.(i, focal.left + hitLocalX, screenY - 6, hitW, line.height + 12);

      if (isHovered) {
        ctx.save();
        drawRoundedRectPath(ctx, hitLocalX, screenY - 6, hitW, line.height + 12, 8);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.1)';
        ctx.fill();
        ctx.strokeStyle = frame.palette.accentPrimary;
        ctx.globalAlpha = 0.42;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      if (isActive) {
        ctx.font = `600 ${fontSize}px ${serifFamily}`;
        let cursorX = lineBaseX;
        let cursorY = screenY;

        for (let w = 0; w < line.words.length; w++) {
          const word = line.words[w];
          const wx = lineBaseX + word.x;
          const wy = screenY + word.y;
          const isWordCurrent = !unsyncedOrLineLevel && w === frame.activeWordIndex;
          const isWordPassed = !unsyncedOrLineLevel && w < frame.activeWordIndex;

          if (unsyncedOrLineLevel || isWordPassed) {
            ctx.globalAlpha = 0.96 * frame.lineFadeAlpha;
            ctx.fillStyle = inkPast;
            ctx.fillText(word.text, wx, wy);
            cursorX = wx + word.width + 6;
            cursorY = wy;
          } else if (isWordCurrent) {
            const p = clamp01(frame.wordProgress);
            const revealed = p < 0.999 ? sliceCodePointsZeroAlloc(word.text, p) : word.text;
            ctx.globalAlpha = frame.lineFadeAlpha;
            ctx.fillStyle = inkBright;
            ctx.fillText(revealed, wx, wy);

            const revealedW = ctx.measureText(revealed).width || word.width * p;
            cursorX = wx + revealedW + 3;
            cursorY = wy;

            const magic = detectMagicWordEffect(word.text);
            if (magic) {
              drawSemanticWordMicroFx(
                ctx,
                magic,
                wx,
                wy,
                word.width,
                word.height,
                frame.timeSeconds,
                frame.palette.accentPrimary,
                frame.palette.accentSecondary,
                motionScale
              );
            }
          } else {
            ctx.globalAlpha = (isHovered ? 0.48 : 0.28) * frame.lineFadeAlpha;
            ctx.fillStyle = inkGhost;
            ctx.fillText(word.text, wx, wy);
          }

          if (iconsEnabled && (isWordCurrent || isWordPassed || unsyncedOrLineLevel)) {
            const iconId = resolveWordIcon(word.text, line.text);
            if (iconId) {
              drawInlineWordIconPop(
                ctx,
                iconId,
                wx,
                wy,
                word.width,
                word.height,
                isWordCurrent ? frame.palette.accentPrimary : inkPast,
                frame.wordProgress,
                isWordCurrent,
                frame.reduceMotion
              );
            }
          }
        }

        const blinkOn = frame.reduceMotion || Math.sin(frame.timeSeconds * 7.5) >= -0.2;
        if (blinkOn) {
          ctx.globalAlpha = 0.92;
          ctx.fillStyle = frame.palette.accentPrimary;
          ctx.fillRect(cursorX, cursorY + 4, 3, Math.max(18, fontSize * 0.95));
        }

        if (secondaryText) {
          const secFont = Math.max(12, Math.round(fontSize * 0.42));
          ctx.save();
          ctx.font = `400 italic ${secFont}px ${serifFamily}`;
          ctx.fillStyle = inkGhost;
          ctx.globalAlpha = 0.78 * frame.lineFadeAlpha;
          ctx.fillText(secondaryText, lineBaseX, screenY + line.height + 4);
          ctx.restore();
        }
      } else {
        const subScale = isBrowsing ? 0.85 : 0.66;
        const subFont = Math.max(14, Math.round(fontSize * subScale));
        ctx.save();
        ctx.font = `400 ${subFont}px ${serifFamily}`;
        ctx.fillStyle = inkGhost;
        ctx.globalAlpha = isHovered ? 0.78 : 0.36;
        for (let w = 0; w < line.words.length; w++) {
          const word = line.words[w];
          ctx.fillText(word.text, lineBaseX + word.x * subScale, screenY + word.y * subScale);
        }
        ctx.restore();
      }
    }

    ctx.restore();

    if (showInstrumental && !isBrowsing) {
      drawInstrumentalIndicator(ctx, frame, width, height, frame.palette.accentPrimary);
    }
  }

  private renderHalftoneAnalogue(
    ctx: CanvasRenderingContext2D,
    frame: StyleFrameContext,
    width: number,
    height: number,
    isTransparent: boolean,
    motionScale: number,
    isPulp: boolean
  ): void {
    const groundHex = isPulp ? '#F2EDE3' : '#111110';
    const elevatedHex = isPulp ? '#EAE3D5' : '#171715';
    const inkPrimary = isPulp ? '#171614' : '#E8E4DC';
    const inkSecondary = isPulp ? '#5C5850' : '#9D978C';
    const inkTertiary = isPulp ? '#827C71' : '#6E6960';
    const hairlineColor = isPulp ? 'rgba(23, 22, 20, 0.16)' : 'rgba(232, 228, 220, 0.14)';
    const dotInkColor = isPulp ? 'rgba(23, 22, 20, 0.13)' : 'rgba(232, 228, 220, 0.12)';
    const grainColor = isPulp ? 'rgba(23, 22, 20, 0.045)' : 'rgba(232, 228, 220, 0.04)';
    const accentHex = frame.palette.accentPrimary || (isPulp ? '#B8332A' : '#E8E4DC');

    const focal = getFocalRect(frame, width);
    const padX = Math.max(28, Math.round(focal.width * 0.08));
    const margin = 16;

    const bgAlpha =
      typeof frame.backgroundOpacity === 'number' && Number.isFinite(frame.backgroundOpacity)
        ? clamp01(frame.backgroundOpacity)
        : 0.96;

    const dt = Math.max(0.008, Math.min(0.08, frame.deltaSeconds || 1 / 60));
    if (frame.reduceMotion || motionScale === 0) {
      this.beatPulseEnvelope = 0;
    } else {
      const targetBeat = frame.audio.beatDetected
        ? Math.max(0.75, frame.audio.beatStrength ?? 0.85)
        : 0;
      if (targetBeat > this.beatPulseEnvelope) {
        this.beatPulseEnvelope = targetBeat;
      } else {
        this.beatPulseEnvelope *= Math.exp(-dt * 9.0);
      }
    }
    const bass = clamp01(frame.audio.bassEnergy ?? 0);
    const energy = clamp01(bass * 0.72 + this.beatPulseEnvelope * 0.55) * (frame.reduceMotion ? 0 : 1);

    if (!isTransparent) {
      ctx.save();
      ctx.globalAlpha = bgAlpha;
      ctx.fillStyle = groundHex;
      ctx.fillRect(0, 0, width, height);

      // Zero-GC procedural Ben-Day halftone dot lattice driven smoothly by bass & downbeat energy
      const stepX = 28;
      const stepY = 24;
      const cxStage = focal.centerX;
      const cyStage = height * 0.5;
      const maxDist = Math.max(1, Math.hypot(focal.width * 0.65, height * 0.65));

      ctx.fillStyle = dotInkColor;
      let rowIdx = 0;
      for (let y = margin + 10; y < height - margin - 10; y += stepY) {
        const stagger = (rowIdx & 1) === 1 ? stepX * 0.5 : 0;
        for (let x = Math.max(margin + 10, focal.left + 8) + stagger; x < width - margin - 10; x += stepX) {
          const distNorm = Math.hypot(x - cxStage, y - cyStage) / maxDist;
          const radialBias = Math.max(0.15, 1.0 - distNorm * 0.65);
          const wave = frame.reduceMotion
            ? 0
            : Math.sin((x + y) * 0.014 - frame.timeSeconds * 1.4) * 0.25;
          const r = Math.max(0.7, (1.05 + radialBias * (energy * 2.1 + Math.max(0, wave))) * 0.95);
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        rowIdx++;
      }

      // Subtle restrained duotone accent halftone band at lower third on kick energy
      if (energy > 0.08) {
        ctx.fillStyle = accentHex;
        ctx.globalAlpha = bgAlpha * (0.045 + energy * 0.07);
        for (let y = Math.round(height * 0.72); y < height - margin - 26; y += stepY) {
          for (let x = focal.left + padX; x < width - padX; x += stepX * 2) {
            ctx.beginPath();
            ctx.arc(x, y, 1.3 + energy * 1.6, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Deterministic paper-grain flecks
      ctx.globalAlpha = bgAlpha;
      ctx.fillStyle = grainColor;
      for (let i = 0; i + 1 < PAPER_GRAIN_TABLE.length; i += 2) {
        const gx = Math.floor(PAPER_GRAIN_TABLE[i] * width);
        const gy = Math.floor(PAPER_GRAIN_TABLE[i + 1] * height);
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }

      // Crisp 1px perimeter sheet hairline + 4 registration crop marks (⊕)
      ctx.strokeStyle = hairlineColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(margin, margin, Math.max(10, width - margin * 2), Math.max(10, height - margin * 2));

      ctx.strokeStyle = inkTertiary;
      ctx.globalAlpha = 0.75 * bgAlpha;
      const markLeft = Math.max(margin, focal.left + 14);
      const markRight = width - margin;
      drawCropMark(ctx, markLeft, margin);
      drawCropMark(ctx, markRight, margin);
      drawCropMark(ctx, markLeft, height - margin);
      drawCropMark(ctx, markRight, height - margin);

      ctx.restore();
    }

    const layout = frame.layout;
    if (!layout || layout.lines.length === 0) {
      if (frame.isInstrumentalGap) {
        drawInstrumentalIndicator(ctx, frame, width, height, accentHex);
      } else {
        drawEmptyState(ctx, frame, width, height, 'HALFTONE // AWAITING TEXT');
      }
      return;
    }

    const isLineBlank = (idx: number): boolean =>
      idx < 0 ||
      idx >= layout.lines.length ||
      isBlankOrInstrumentalLineText(frame.lyrics?.lines[idx]?.text ?? layout.lines[idx].text);

    let firstNonBlankIdx = -1;
    for (let i = 0; i < layout.lines.length; i++) {
      if (!isLineBlank(i)) {
        firstNonBlankIdx = i;
        break;
      }
    }
    if (firstNonBlankIdx < 0) {
      drawInstrumentalIndicator(ctx, frame, width, height, accentHex);
      return;
    }

    const activeLineIsBlank =
      frame.activeLineIndex >= 0 &&
      frame.activeLineIndex < layout.lines.length &&
      isLineBlank(frame.activeLineIndex);
    const hasActiveLine =
      frame.activeLineIndex >= 0 &&
      frame.activeLineIndex < layout.lines.length &&
      !activeLineIsBlank;
    if (hasActiveLine) {
      this.lastKnownActiveIdx = frame.activeLineIndex;
    }
    const fallbackIdx =
      typeof frame.lastActiveLineIndex === 'number' &&
      frame.lastActiveLineIndex >= 0 &&
      !isLineBlank(frame.lastActiveLineIndex)
        ? frame.lastActiveLineIndex
        : this.lastKnownActiveIdx >= 0 && !isLineBlank(this.lastKnownActiveIdx)
        ? this.lastKnownActiveIdx
        : firstNonBlankIdx;
    let scrollIdx = Math.max(
      0,
      Math.min(layout.lines.length - 1, hasActiveLine ? frame.activeLineIndex : fallbackIdx)
    );
    while (scrollIdx > 0 && isLineBlank(scrollIdx)) scrollIdx--;
    if (isLineBlank(scrollIdx)) scrollIdx = firstNonBlankIdx;

    const activeLine = layout.lines[scrollIdx];
    const targetScrollY = activeLine.y;

    if (!this.initialized || frame.didSeekThisFrame || frame.reduceMotion) {
      this.scrollY = targetScrollY;
      this.initialized = true;
    } else {
      const rate = Math.min(1, Math.max(0.016, frame.deltaSeconds) * 9.0);
      this.scrollY += (targetScrollY - this.scrollY) * rate;
    }

    const manualScroll =
      typeof frame.manualScrollY === 'number' && Number.isFinite(frame.manualScrollY)
        ? frame.manualScrollY
        : 0;
    const effectiveScrollY = this.scrollY + manualScroll;
    const isBrowsing = frame.isFollowingPlayback === false || Math.abs(manualScroll) > 3;

    const anchorY = height * 0.45;
    const fontSize = layout.fontSizePx;
    const unsyncedOrLineLevel = isUnsyncedLyrics(frame) || frame.activeWordIndex < 0;
    const hoveredIdx = typeof frame.hoveredLineIndex === 'number' ? frame.hoveredLineIndex : -1;
    const isCenterAlign = frame.textAlign === 'center';

    ctx.save();
    if (focal.left > 0) {
      ctx.translate(focal.left, 0);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    if (!isTransparent) {
      const topY = margin + 12;
      ctx.font = `600 10.5px "JetBrains Mono", monospace`;
      ctx.fillStyle = inkSecondary;
      ctx.globalAlpha = 0.88;
      const idxLabel = hasActiveLine ? String(scrollIdx + 1).padStart(2, '0') : '--';
      const totalLabel = String(layout.lines.length).padStart(2, '0');
      const trackLabel = frame.trackMetadata?.title
        ? `${frame.trackMetadata.title.toUpperCase()} — ${(frame.trackMetadata.artist || '').toUpperCase()}`
        : 'EDITION // ARCHIVAL PRESS';
      ctx.fillText(`PLATE ${idxLabel}/${totalLabel} · ${trackLabel}`, padX, topY);

      ctx.fillStyle = hairlineColor;
      ctx.fillRect(padX, topY + 18, Math.max(40, focal.width - padX * 2), 1);
    }

    const showInstrumental = Boolean(frame.isInstrumentalGap || activeLineIsBlank);
    for (let i = 0; i < layout.lines.length; i++) {
      const line = layout.lines[i];
      if (isLineBlank(i)) continue;
      const gapOffset =
        showInstrumental && !isBrowsing && !hasActiveLine
          ? i <= scrollIdx
            ? -56
            : 56
          : 0;
      const y = anchorY + (line.y - effectiveScrollY) + gapOffset;
      if (y + line.height < margin + 32 || y > height - margin - 34) continue;

      const isActive = hasActiveLine && i === frame.activeLineIndex;
      const isPast = hasActiveLine
        ? i < frame.activeLineIndex
        : i <= scrollIdx && (frame.lyrics?.lines[i]?.endSeconds ?? 0) <= frame.timeSeconds;
      const isHovered = i === hoveredIdx;
      const rawLine = frame.lyrics?.lines[i];
      const resolved = rawLine ? resolveDisplayLine(rawLine, frame.scriptMode, this.id) : null;
      const secondaryText = line.secondaryText ?? resolved?.secondaryText ?? null;
      const lineBaseX = isCenterAlign
        ? Math.max(padX, (focal.width - line.width) * 0.5)
        : padX;

      const hitLocalX = Math.max(12, lineBaseX - 16);
      const hitW = Math.min(focal.width - hitLocalX - 12, Math.max(line.width + 32, 180));
      frame.recordHitRect?.(i, focal.left + hitLocalX, y - 6, hitW, line.height + 12);

      if (isHovered) {
        ctx.save();
        ctx.fillStyle = elevatedHex;
        ctx.fillRect(hitLocalX, y - 4, hitW, line.height + 8);
        ctx.strokeStyle = inkPrimary;
        ctx.lineWidth = 1;
        ctx.strokeRect(hitLocalX, y - 4, hitW, line.height + 8);
        ctx.restore();
      }

      if (isActive && !isTransparent) {
        // Ink-stamped left register tick & crisp hairline rule beneath active stanza
        ctx.save();
        ctx.fillStyle = accentHex;
        ctx.globalAlpha = frame.lineFadeAlpha;
        ctx.fillRect(Math.max(12, lineBaseX - 14), y + 4, 3, Math.max(16, line.height - 8));
        ctx.restore();
      }

      ctx.font = `${isActive ? 700 : 500} ${fontSize}px ${frame.fontFamily}`;
      for (let w = 0; w < line.words.length; w++) {
        const word = line.words[w];
        const wx = lineBaseX + word.x;
        const wy = y + word.y;
        const isWordCurrent = isActive && !unsyncedOrLineLevel && w === frame.activeWordIndex;
        const isWordPassed = isActive && !unsyncedOrLineLevel && w < frame.activeWordIndex;

        if (isActive) {
          if (isWordCurrent) {
            // Sharp ink-press underline rule on the current stamped word
            const p = clamp01(frame.wordProgress);
            ctx.fillStyle = accentHex;
            ctx.globalAlpha = 0.85 * frame.lineFadeAlpha;
            ctx.fillRect(wx, wy + word.height - 2, Math.max(4, word.width * p), 2);
            ctx.fillStyle = inkPrimary;
            ctx.globalAlpha = frame.lineFadeAlpha;
          } else if (isWordPassed || unsyncedOrLineLevel) {
            ctx.fillStyle = inkPrimary;
            ctx.globalAlpha = frame.lineFadeAlpha;
          } else {
            ctx.fillStyle = inkSecondary;
            ctx.globalAlpha = 0.62 * frame.lineFadeAlpha;
          }
        } else {
          ctx.fillStyle = isHovered ? inkPrimary : isPast ? inkTertiary : inkSecondary;
          ctx.globalAlpha = isHovered
            ? 0.92
            : Math.max(0.24, 0.56 - Math.abs(i - scrollIdx) * 0.1);
        }
        ctx.fillText(word.text, wx, wy);
      }

      if (isActive && secondaryText) {
        const secFont = Math.max(12, Math.round(fontSize * 0.42));
        ctx.save();
        ctx.font = `500 ${secFont}px ${frame.fontFamily}`;
        ctx.fillStyle = inkSecondary;
        ctx.globalAlpha = 0.86 * frame.lineFadeAlpha;
        ctx.fillText(secondaryText, lineBaseX, y + line.height + 4);
        ctx.restore();
      }
    }

    // Bottom Colophon Stamp: HALFTONE // PRESS 001 + BPM / codec telemetry
    if (!isTransparent) {
      const footerY = height - margin - 20;
      ctx.fillStyle = hairlineColor;
      ctx.fillRect(padX, footerY - 8, Math.max(40, focal.width - padX * 2), 1);

      ctx.font = `600 10px "JetBrains Mono", monospace`;
      ctx.fillStyle = inkSecondary;
      ctx.globalAlpha = 0.9;
      ctx.fillText('HALFTONE // PRESS 001', padX, footerY);

      const bpmText =
        typeof frame.trackMetadata?.bpm === 'number' && frame.trackMetadata.bpm > 0
          ? `${Math.round(frame.trackMetadata.bpm)} BPM`
          : '-- BPM';
      const codecText = (frame.trackMetadata?.codecLabel || 'PCM').toUpperCase();
      const rightStamp = `${codecText} · ${bpmText} · ${formatTimestamp(frame.timeSeconds)}`;
      const rightW = ctx.measureText(rightStamp).width;
      ctx.fillStyle = inkSecondary;
      ctx.fillText(rightStamp, Math.max(padX + 160, focal.width - padX - rightW), footerY);
    }

    ctx.restore();

    if (showInstrumental && !isBrowsing) {
      drawInstrumentalIndicator(ctx, frame, width, height, accentHex);
    }
  }
}
