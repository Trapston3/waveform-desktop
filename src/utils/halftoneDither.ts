// src/utils/halftoneDither.ts
// Ordered Bayer 4x4 / 8x8 duotone dithering for cover artwork with bounded LRU caching
// and CORS-safe fallback via Electron main-process pixel extraction.

import { useEffect, useState } from 'react';
import { getPlatformBridge, hasPlatformBridge } from '../platform/index';
import { useThemeStore } from '../ui/theme/Theme';

export type RgbTuple = readonly [number, number, number];

export const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

export const BAYER_8X8: readonly (readonly number[])[] = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
];

function hslToRgbTuple(hDeg: number, sPct: number, lPct: number): RgbTuple {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(1, sPct / 100));
  const l = Math.max(0, Math.min(1, lPct / 100));
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let u = t;
    if (u < 0) u += 1;
    if (u > 1) u -= 1;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

export function parseCssColorToRgb(color: string | null | undefined): RgbTuple | null {
  if (!color || typeof color !== 'string') return null;
  const raw = color.trim();
  if (!raw) return null;

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
    return null;
  }

  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i.exec(raw);
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
    ];
  }

  const hslMatch = /^hsla?\(\s*([\d.-]+)\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%/i.exec(raw);
  if (hslMatch) {
    return hslToRgbTuple(Number(hslMatch[1]), Number(hslMatch[2]), Number(hslMatch[3]));
  }

  return null;
}

/**
 * Apply ordered Bayer (4x4 or 8x8) duotone dithering to an interleaved RGBA pixel buffer.
 * Dark regions map to `shadowRgb` and bright regions map to `highlightRgb`, preserving alpha.
 */
export function applyBayerDuotoneDither(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  shadowRgb: RgbTuple,
  highlightRgb: RgbTuple,
  matrixSize: 4 | 8 = 4
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const matrix = matrixSize === 8 ? BAYER_8X8 : BAYER_4X4;
  const mask = matrixSize - 1;
  const denom = matrixSize * matrixSize;
  const [sr, sg, sb] = shadowRgb;
  const [hr, hg, hb] = highlightRgb;

  for (let y = 0; y < height; y++) {
    const row = matrix[y & mask];
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const idx = (rowOffset + x) * 4;
      const lum = (0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2]) / 255;
      const threshold = (row[x & mask] + 0.5) / denom;
      if (lum > threshold) {
        out[idx] = hr;
        out[idx + 1] = hg;
        out[idx + 2] = hb;
      } else {
        out[idx] = sr;
        out[idx + 1] = sg;
        out[idx + 2] = sb;
      }
      out[idx + 3] = rgba[idx + 3];
    }
  }
  return out;
}

export function makeDitherCacheKey(coverUrl: string, primaryHex: string, surfaceHex: string): string {
  return `${coverUrl}|${primaryHex.trim().toLowerCase()}|${surfaceHex.trim().toLowerCase()}`;
}

export class HalftoneDitherCache {
  private readonly maxEntries: number;
  private readonly store = new Map<string, string>();

  constructor(maxEntries = 64) {
    this.maxEntries = Math.max(4, Math.floor(maxEntries));
  }

  get size(): number {
    return this.store.size;
  }

  has(key: string): boolean {
    return this.store.has(key);
  }

  get(key: string): string | undefined {
    const val = this.store.get(key);
    if (val === undefined) return undefined;
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, val);
    return val;
  }

  set(key: string, value: string): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) {
        this.store.delete(oldest);
      }
    }
    this.store.set(key, value);
  }

  clear(): void {
    this.store.clear();
  }
}

export const sharedHalftoneDitherCache = new HalftoneDitherCache(64);
const inFlightDither = new Map<string, Promise<string>>();

export interface DitherArtworkOptions {
  matrixSize?: 4 | 8;
  maxDimension?: number;
  cache?: HalftoneDitherCache;
}

function loadCorsImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = url;
  });
}

function ditherRgbaBufferToDataUrl(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  shadowRgb: RgbTuple,
  highlightRgb: RgbTuple,
  matrixSize: 4 | 8,
  maxDimension: number
): string | null {
  if (typeof document === 'undefined') return null;
  const scale = Math.min(1, maxDimension / Math.max(1, srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return null;
  const srcImgData = srcCtx.createImageData(srcW, srcH);
  srcImgData.data.set(rgba);
  srcCtx.putImageData(srcImgData, 0, 0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;
  outCtx.drawImage(srcCanvas, 0, 0, w, h);

  const imgData = outCtx.getImageData(0, 0, w, h);
  const dithered = applyBayerDuotoneDither(
    imgData.data,
    w,
    h,
    shadowRgb,
    highlightRgb,
    matrixSize
  );
  imgData.data.set(dithered);
  outCtx.putImageData(imgData, 0, 0);
  return outCanvas.toDataURL('image/png');
}

/**
 * Produce an ordered-Bayer duotone dithered data URL for `coverUrl` mapping shadows to `surfaceHex`
 * and highlights to `primaryHex`. Safely falls back to original `coverUrl` on any CORS or decode error.
 */
export async function ditherArtworkUrl(
  coverUrl: string,
  primaryHex: string,
  surfaceHex: string,
  options?: DitherArtworkOptions
): Promise<string> {
  if (!coverUrl || typeof coverUrl !== 'string') return coverUrl;
  const cache = options?.cache ?? sharedHalftoneDitherCache;
  const matrixSize = options?.matrixSize ?? 4;
  const maxDimension = Math.max(32, Math.min(512, options?.maxDimension ?? 224));
  const cacheKey = makeDitherCacheKey(coverUrl, primaryHex, surfaceHex);

  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const existingFlight = inFlightDither.get(cacheKey);
  if (existingFlight) return existingFlight;

  const shadowRgb = parseCssColorToRgb(surfaceHex) ?? [17, 17, 16];
  const highlightRgb = parseCssColorToRgb(primaryHex) ?? [232, 228, 220];

  const promise = (async () => {
    try {
      if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
        try {
          const img = await loadCorsImage(coverUrl);
          const naturalW = img.naturalWidth || img.width || 0;
          const naturalH = img.naturalHeight || img.height || 0;
          if (naturalW > 0 && naturalH > 0) {
            const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH));
            const w = Math.max(1, Math.round(naturalW * scale));
            const h = Math.max(1, Math.round(naturalH * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h); // throws SecurityError if CORS-tainted
              const dithered = applyBayerDuotoneDither(
                imgData.data,
                w,
                h,
                shadowRgb,
                highlightRgb,
                matrixSize
              );
              imgData.data.set(dithered);
              ctx.putImageData(imgData, 0, 0);
              const outUrl = canvas.toDataURL('image/png');
              cache.set(cacheKey, outUrl);
              return outUrl;
            }
          }
        } catch {
          // CORS-tainted or canvas blocked: try Electron main-process pixel extraction below
        }
      }

      if (hasPlatformBridge('getArtworkPixels')) {
        const px = await getPlatformBridge().getArtworkPixels(coverUrl);
        if (px && px.width > 0 && px.height > 0 && px.rgba?.length) {
          const outUrl = ditherRgbaBufferToDataUrl(
            new Uint8ClampedArray(px.rgba),
            px.width,
            px.height,
            shadowRgb,
            highlightRgb,
            matrixSize,
            maxDimension
          );
          if (outUrl) {
            cache.set(cacheKey, outUrl);
            return outUrl;
          }
        }
      }
    } catch {
      // Never break artwork rendering
    }
    return coverUrl;
  })();

  inFlightDither.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inFlightDither.delete(cacheKey);
  }
}

function readActiveThemeColors(): { primaryHex: string; surfaceHex: string } {
  const state = useThemeStore.getState();
  const isDark = state.isDark;
  let primaryHex =
    state.accentColorMode === 'dynamic' && state.artworkPalette?.vibrantAccent
      ? state.artworkPalette.vibrantAccent
      : state.customAccent || '#FA2D48';
  let surfaceHex =
    state.surfaceMode === 'analogue'
      ? isDark
        ? '#111110'
        : '#F2EDE3'
      : isDark
      ? '#0A0A0D'
      : '#F5F5F7';

  if (typeof document !== 'undefined' && typeof getComputedStyle === 'function') {
    const cs = getComputedStyle(document.documentElement);
    const accentVar = cs.getPropertyValue('--color-accent').trim();
    const bgVar = cs.getPropertyValue('--color-bg').trim();
    if (accentVar) primaryHex = accentVar;
    if (bgVar) surfaceHex = bgVar;
  }
  return { primaryHex, surfaceHex };
}

/**
 * React hook returning either the cached Bayer-duotone dithered artwork URL or original URL when disabled/pending.
 */
export function useDitheredArtwork(
  coverUrl: string | null | undefined,
  enabled: boolean,
  explicitPrimaryHex?: string,
  explicitSurfaceHex?: string
): string | null | undefined {
  const themeSig = useThemeStore(
    (s) =>
      `${s.isDark}|${s.surfaceMode}|${s.palettePreset}|${s.accentColorMode}|${s.customAccent}|${s.artworkPalette?.vibrantAccent || ''}`
  );
  const [resolvedUrl, setResolvedUrl] = useState<string | null | undefined>(coverUrl);

  useEffect(() => {
    if (!enabled || !coverUrl) {
      setResolvedUrl(coverUrl);
      return;
    }
    const { primaryHex, surfaceHex } =
      explicitPrimaryHex && explicitSurfaceHex
        ? { primaryHex: explicitPrimaryHex, surfaceHex: explicitSurfaceHex }
        : readActiveThemeColors();

    const cacheKey = makeDitherCacheKey(coverUrl, primaryHex, surfaceHex);
    const cached = sharedHalftoneDitherCache.get(cacheKey);
    if (cached) {
      setResolvedUrl(cached);
      return;
    }

    let cancelled = false;
    setResolvedUrl(coverUrl);
    ditherArtworkUrl(coverUrl, primaryHex, surfaceHex).then((result) => {
      if (!cancelled) {
        setResolvedUrl(result || coverUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [coverUrl, enabled, explicitPrimaryHex, explicitSurfaceHex, themeSig]);

  return enabled ? resolvedUrl : coverUrl;
}
