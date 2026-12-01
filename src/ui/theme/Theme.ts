import { create } from 'zustand';
import type { AppSettings, PalettePresetId, SurfaceMode } from '../../models/Settings';
import { extractPaletteFromArtworkUrl, rgbToHex } from '../../lyricVisualizer/core/oklchPalette';

export type ThemeMode = 'dark' | 'light';

export interface ColorTokens {
  background: string;
  surface: string;
  surfaceVariant: string;
  outline: string;
  onSurfaceVariant: string;
  primary: string;
  onPrimary: string;
  accent: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  scrimAmbient: string;
  glassBg: string;
  glassBorder: string;
  glassPlayer: string;
}

export const DarkThemeTokens: ColorTokens = {
  background: '#000000',
  surface: '#0D0D0F',
  surfaceVariant: '#1C1C1E',
  outline: '#2C2C2E',
  onSurfaceVariant: '#A1A1A6',
  primary: '#FFFFFF',
  onPrimary: '#000000',
  accent: '#FA2D48',
  textPrimary: '#FFFFFF',
  textSecondary: '#A1A1A6',
  textTertiary: '#8E8E93',
  scrimAmbient: 'rgba(0, 0, 0, 0.45)',
  glassBg: 'rgba(18, 18, 22, 0.52)',
  glassBorder: 'rgba(255, 255, 255, 0.16)',
  glassPlayer: 'rgba(22, 22, 26, 0.58)',
};

export const LightThemeTokens: ColorTokens = {
  background: '#FFFFFF',
  surface: '#F7F7F9',
  surfaceVariant: '#F2F2F7',
  outline: '#E5E5EA',
  onSurfaceVariant: '#52525B',
  primary: '#000000',
  onPrimary: '#FFFFFF',
  accent: '#FA2D48',
  textPrimary: '#000000',
  textSecondary: '#52525B',
  textTertiary: '#71717A',
  scrimAmbient: 'rgba(255, 255, 255, 0.70)',
  glassBg: 'rgba(250, 250, 252, 0.62)',
  glassBorder: 'rgba(255, 255, 255, 0.72)',
  glassPlayer: 'rgba(245, 245, 250, 0.68)',
};

export const AnalogueInkTokens: ColorTokens = {
  background: '#111110',
  surface: '#171715',
  surfaceVariant: '#20201D',
  outline: 'rgba(232, 228, 220, 0.13)',
  onSurfaceVariant: '#9D978C',
  primary: '#E8E4DC',
  onPrimary: '#111110',
  accent: '#FA2D48',
  textPrimary: '#E8E4DC',
  textSecondary: '#9D978C',
  textTertiary: '#6E6960',
  scrimAmbient: 'rgba(17, 17, 16, 0.0)',
  glassBg: '#171715',
  glassBorder: 'rgba(232, 228, 220, 0.13)',
  glassPlayer: '#171715',
};

export const AnaloguePulpTokens: ColorTokens = {
  background: '#F2EDE3',
  surface: '#EAE3D5',
  surfaceVariant: '#E1D9C8',
  outline: 'rgba(23, 22, 20, 0.15)',
  onSurfaceVariant: '#5C5850',
  primary: '#171614',
  onPrimary: '#F2EDE3',
  accent: '#B01830',
  textPrimary: '#171614',
  textSecondary: '#5C5850',
  textTertiary: '#827C71',
  scrimAmbient: 'rgba(242, 237, 227, 0.0)',
  glassBg: '#EAE3D5',
  glassBorder: 'rgba(23, 22, 20, 0.15)',
  glassPlayer: '#EAE3D5',
};

export interface HalftonePaletteDefinition {
  id: PalettePresetId;
  label: string;
  description: string;
  dark: ColorTokens;
  light: ColorTokens;
}

export const HALFTONE_PALETTES: Record<PalettePresetId, HalftonePaletteDefinition> = {
  default: {
    id: 'default',
    label: 'WaveForm Default',
    description: 'Signature crimson glass or Ink & Pulp press defaults',
    dark: DarkThemeTokens,
    light: LightThemeTokens,
  },
  catppuccin: {
    id: 'catppuccin',
    label: 'Catppuccin',
    description: 'Mocha dark & Latte paper with warm pastel mauve accent',
    dark: {
      background: '#1E1E2E',
      surface: '#242436',
      surfaceVariant: '#313244',
      outline: 'rgba(205, 214, 244, 0.16)',
      onSurfaceVariant: '#A6ADC8',
      primary: '#CDD6F4',
      onPrimary: '#11111B',
      accent: '#CBA6F7',
      textPrimary: '#CDD6F4',
      textSecondary: '#A6ADC8',
      textTertiary: '#9399B2',
      scrimAmbient: 'rgba(17, 17, 27, 0.42)',
      glassBg: 'rgba(30, 30, 46, 0.72)',
      glassBorder: 'rgba(205, 214, 244, 0.15)',
      glassPlayer: 'rgba(36, 36, 54, 0.84)',
    },
    light: {
      background: '#EFF1F5',
      surface: '#E6E9EF',
      surfaceVariant: '#DCE0E8',
      outline: 'rgba(76, 79, 105, 0.18)',
      onSurfaceVariant: '#5C5F77',
      primary: '#4C4F69',
      onPrimary: '#EFF1F5',
      accent: '#782BE0',
      textPrimary: '#4C4F69',
      textSecondary: '#5C5F77',
      textTertiary: '#6C6F85',
      scrimAmbient: 'rgba(239, 241, 245, 0.65)',
      glassBg: 'rgba(230, 233, 239, 0.82)',
      glassBorder: 'rgba(76, 79, 105, 0.16)',
      glassPlayer: 'rgba(230, 233, 239, 0.88)',
    },
  },
  nord: {
    id: 'nord',
    label: 'Nord',
    description: 'Arctic slate and polar snow storm with frost blue accent',
    dark: {
      background: '#2E3440',
      surface: '#3B4252',
      surfaceVariant: '#434C5E',
      outline: 'rgba(236, 239, 244, 0.15)',
      onSurfaceVariant: '#D8DEE9',
      primary: '#ECEFF4',
      onPrimary: '#242933',
      accent: '#88C0D0',
      textPrimary: '#ECEFF4',
      textSecondary: '#D8DEE9',
      textTertiary: '#A3B0C5',
      scrimAmbient: 'rgba(36, 41, 51, 0.44)',
      glassBg: 'rgba(46, 52, 64, 0.76)',
      glassBorder: 'rgba(236, 239, 244, 0.14)',
      glassPlayer: 'rgba(59, 66, 82, 0.85)',
    },
    light: {
      background: '#ECEFF4',
      surface: '#E5E9F0',
      surfaceVariant: '#D8DEE9',
      outline: 'rgba(46, 52, 64, 0.18)',
      onSurfaceVariant: '#434C5E',
      primary: '#2E3440',
      onPrimary: '#ECEFF4',
      accent: '#2B5B84',
      textPrimary: '#2E3440',
      textSecondary: '#434C5E',
      textTertiary: '#4C566A',
      scrimAmbient: 'rgba(236, 239, 244, 0.68)',
      glassBg: 'rgba(229, 233, 240, 0.82)',
      glassBorder: 'rgba(46, 52, 64, 0.16)',
      glassPlayer: 'rgba(229, 233, 240, 0.88)',
    },
  },
  gruvbox: {
    id: 'gruvbox',
    label: 'Gruvbox',
    description: 'Retro warm dark press & creamy parchment with terracotta orange',
    dark: {
      background: '#1D2021',
      surface: '#282828',
      surfaceVariant: '#32302F',
      outline: 'rgba(235, 219, 178, 0.16)',
      onSurfaceVariant: '#D5C4A1',
      primary: '#EBDBB2',
      onPrimary: '#1D2021',
      accent: '#FE8019',
      textPrimary: '#EBDBB2',
      textSecondary: '#D5C4A1',
      textTertiary: '#A89984',
      scrimAmbient: 'rgba(29, 32, 33, 0.46)',
      glassBg: 'rgba(40, 40, 40, 0.78)',
      glassBorder: 'rgba(235, 219, 178, 0.15)',
      glassPlayer: 'rgba(50, 48, 47, 0.86)',
    },
    light: {
      background: '#FBF1C7',
      surface: '#F2E5BC',
      surfaceVariant: '#EBDBB2',
      outline: 'rgba(40, 40, 40, 0.18)',
      onSurfaceVariant: '#3C3836',
      primary: '#282828',
      onPrimary: '#FBF1C7',
      accent: '#AF3A03',
      textPrimary: '#282828',
      textSecondary: '#3C3836',
      textTertiary: '#504945',
      scrimAmbient: 'rgba(251, 241, 199, 0.68)',
      glassBg: 'rgba(242, 229, 188, 0.84)',
      glassBorder: 'rgba(40, 40, 40, 0.16)',
      glassPlayer: 'rgba(242, 229, 188, 0.90)',
    },
  },
  'rose-pine': {
    id: 'rose-pine',
    label: 'Rose Pine',
    description: 'Soho plum night & linen dawn with rose gold ink accent',
    dark: {
      background: '#191724',
      surface: '#1F1D2E',
      surfaceVariant: '#26233A',
      outline: 'rgba(224, 222, 244, 0.15)',
      onSurfaceVariant: '#C4BFC9',
      primary: '#E0DEF4',
      onPrimary: '#191724',
      accent: '#EB6F92',
      textPrimary: '#E0DEF4',
      textSecondary: '#C4BFC9',
      textTertiary: '#908CAA',
      scrimAmbient: 'rgba(25, 23, 36, 0.46)',
      glassBg: 'rgba(31, 29, 46, 0.76)',
      glassBorder: 'rgba(224, 222, 244, 0.14)',
      glassPlayer: 'rgba(38, 35, 58, 0.86)',
    },
    light: {
      background: '#FAF4ED',
      surface: '#F2E9E1',
      surfaceVariant: '#E9DFD6',
      outline: 'rgba(87, 82, 121, 0.18)',
      onSurfaceVariant: '#575279',
      primary: '#464166',
      onPrimary: '#FAF4ED',
      accent: '#9E3E5A',
      textPrimary: '#464166',
      textSecondary: '#575279',
      textTertiary: '#6E698B',
      scrimAmbient: 'rgba(250, 244, 237, 0.68)',
      glassBg: 'rgba(242, 233, 225, 0.84)',
      glassBorder: 'rgba(87, 82, 121, 0.16)',
      glassPlayer: 'rgba(242, 233, 225, 0.90)',
    },
  },
  'tokyo-night': {
    id: 'tokyo-night',
    label: 'Tokyo Night',
    description: 'Midnight indigo & cool silver day with electric cobalt accent',
    dark: {
      background: '#1A1B26',
      surface: '#24283B',
      surfaceVariant: '#292E42',
      outline: 'rgba(192, 202, 245, 0.16)',
      onSurfaceVariant: '#A9B1D6',
      primary: '#C0CAF5',
      onPrimary: '#16161E',
      accent: '#7AA2F7',
      textPrimary: '#C0CAF5',
      textSecondary: '#A9B1D6',
      textTertiary: '#8E97C2',
      scrimAmbient: 'rgba(22, 22, 30, 0.46)',
      glassBg: 'rgba(36, 40, 59, 0.76)',
      glassBorder: 'rgba(192, 202, 245, 0.14)',
      glassPlayer: 'rgba(41, 46, 66, 0.86)',
    },
    light: {
      background: '#E1E2E7',
      surface: '#D5D6DB',
      surfaceVariant: '#C8CAD1',
      outline: 'rgba(46, 52, 79, 0.18)',
      onSurfaceVariant: '#3E4566',
      primary: '#2E344F',
      onPrimary: '#E1E2E7',
      accent: '#2959AA',
      textPrimary: '#2E344F',
      textSecondary: '#3E4566',
      textTertiary: '#4D5578',
      scrimAmbient: 'rgba(225, 226, 231, 0.68)',
      glassBg: 'rgba(213, 214, 219, 0.84)',
      glassBorder: 'rgba(46, 52, 79, 0.16)',
      glassPlayer: 'rgba(213, 214, 219, 0.90)',
    },
  },
  dracula: {
    id: 'dracula',
    label: 'Dracula',
    description: 'Vampire graphite & warm Alucard paper with ultraviolet accent',
    dark: {
      background: '#21222C',
      surface: '#282A36',
      surfaceVariant: '#343746',
      outline: 'rgba(248, 248, 242, 0.15)',
      onSurfaceVariant: '#D6D8E8',
      primary: '#F8F8F2',
      onPrimary: '#21222C',
      accent: '#BD93F9',
      textPrimary: '#F8F8F2',
      textSecondary: '#D6D8E8',
      textTertiary: '#9EA8C7',
      scrimAmbient: 'rgba(33, 34, 44, 0.46)',
      glassBg: 'rgba(40, 42, 54, 0.78)',
      glassBorder: 'rgba(248, 248, 242, 0.14)',
      glassPlayer: 'rgba(52, 55, 70, 0.86)',
    },
    light: {
      background: '#FFFBEB',
      surface: '#F4EFE0',
      surfaceVariant: '#E9E3D0',
      outline: 'rgba(31, 31, 31, 0.18)',
      onSurfaceVariant: '#46443F',
      primary: '#1F1F1F',
      onPrimary: '#FFFBEB',
      accent: '#644AC9',
      textPrimary: '#1F1F1F',
      textSecondary: '#46443F',
      textTertiary: '#635F56',
      scrimAmbient: 'rgba(255, 251, 235, 0.68)',
      glassBg: 'rgba(244, 239, 224, 0.84)',
      glassBorder: 'rgba(31, 31, 31, 0.16)',
      glassPlayer: 'rgba(244, 239, 224, 0.90)',
    },
  },
};

export const HALFTONE_PALETTE_LIST: HalftonePaletteDefinition[] = [
  HALFTONE_PALETTES.default,
  HALFTONE_PALETTES.catppuccin,
  HALFTONE_PALETTES.nord,
  HALFTONE_PALETTES.gruvbox,
  HALFTONE_PALETTES['rose-pine'],
  HALFTONE_PALETTES['tokyo-night'],
  HALFTONE_PALETTES.dracula,
];

function relativeLuminanceRgb(r: number, g: number, b: number): number {
  const chan = (v: number) => {
    const s = Math.max(0, Math.min(255, v)) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

/**
 * Computes WCAG 2.1 contrast ratio between two hex/rgb colors.
 */
export function contrastRatioHex(colorA: string, colorB: string): number {
  const a = parseColorToRgbTuple(colorA);
  const b = parseColorToRgbTuple(colorB);
  if (!a || !b) return 1;
  const la = relativeLuminanceRgb(a[0], a[1], a[2]);
  const lb = relativeLuminanceRgb(b[0], b[1], b[2]);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Selects high-contrast ink (light vs dark) for a given solid background color.
 */
export function pickContrastInk(
  bgHex: string,
  lightHex = '#FFFFFF',
  darkHex = '#111110'
): string {
  return contrastRatioHex(bgHex, lightHex) >= contrastRatioHex(bgHex, darkHex) ? lightHex : darkHex;
}

export function resolveEffectiveThemeTokens(
  mode: ThemeMode,
  surfaceMode: SurfaceMode = 'glass',
  palettePreset: PalettePresetId = 'default'
): ColorTokens {
  if (palettePreset !== 'default' && palettePreset in HALFTONE_PALETTES) {
    const pal = mode === 'light' ? HALFTONE_PALETTES[palettePreset].light : HALFTONE_PALETTES[palettePreset].dark;
    if (surfaceMode === 'analogue') {
      return {
        ...pal,
        scrimAmbient: 'transparent',
        glassBg: pal.surface,
        glassPlayer: pal.surface,
      };
    }
    return pal;
  }
  if (surfaceMode === 'analogue') {
    return mode === 'light' ? AnaloguePulpTokens : AnalogueInkTokens;
  }
  return mode === 'light' ? LightThemeTokens : DarkThemeTokens;
}

export interface ArtworkPalette {
  dominantHue: number;
  vibrantAccent: string;
  edgeWash: string;
  ambientBackground: string;
  playerTint: string;
  topBandLuminance: number;
  meshColors?: [string, string, string, string];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [Math.round(h * 360), s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, hue + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, hue) * 255),
    Math.round(hue2rgb(p, q, hue - 1 / 3) * 255),
  ];
}

function parseColorToRgbTuple(color: string): [number, number, number] | null {
  const trimmed = (color || '').trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex.split('').map((c) => c + c).join('');
    }
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(trimmed);
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Math.round(parseFloat(rgbMatch[1])))),
      Math.max(0, Math.min(255, Math.round(parseFloat(rgbMatch[2])))),
      Math.max(0, Math.min(255, Math.round(parseFloat(rgbMatch[3])))),
    ];
  }
  return null;
}

function parseColorToHslAndRgb(color: string): { h: number; s: number; l: number; r: number; g: number; b: number } | null {
  const rgbTuple = parseColorToRgbTuple(color);
  if (rgbTuple) {
    const [r, g, b] = rgbTuple;
    const [h, s, l] = rgbToHsl(r, g, b);
    return { h, s, l, r, g, b };
  }
  const trimmed = (color || '').trim();
  const hslMatch = /^hsla?\(\s*([\d.-]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%/i.exec(trimmed);
  if (hslMatch) {
    const h = ((Math.round(parseFloat(hslMatch[1])) % 360) + 360) % 360;
    const s = Math.max(0, Math.min(1, parseFloat(hslMatch[2]) / 100));
    const l = Math.max(0, Math.min(1, parseFloat(hslMatch[3]) / 100));
    const [r, g, b] = hslToRgb(h, s, l);
    return { h, s, l, r, g, b };
  }
  return null;
}

/**
 * Ensures an accent color has readable contrast against dark or light surfaces.
 */
export function ensureReadableAccent(
  color: string,
  isLightMode = false
): { accent: string; hover: string; subtle: string; pillActive: string } {
  const parsed = parseColorToHslAndRgb(color);
  if (!parsed) {
    const fallback = '#FA2D48';
    return {
      accent: fallback,
      hover: '#FB475E',
      subtle: 'rgba(250, 45, 72, 0.15)',
      pillActive: 'rgba(250, 45, 72, 0.92)',
    };
  }

  let { h, s, l, r, g, b } = parsed;
  let adjusted = false;
  const relLum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  if (!isLightMode && (relLum < 0.16 || l < 0.45)) {
    l = Math.max(0.58, l);
    s = Math.max(0.55, s);
    adjusted = true;
  } else if (isLightMode && (relLum > 0.55 || l > 0.52)) {
    l = Math.min(0.44, l);
    adjusted = true;
  }

  if (adjusted) {
    [r, g, b] = hslToRgb(h, s, l);
  }

  const accent = adjusted
    ? `hsl(${h}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
    : color;
  const hoverL = Math.min(0.88, l + (isLightMode ? -0.06 : 0.08));
  const hover = `hsl(${h}, ${Math.round(s * 100)}%, ${Math.round(hoverL * 100)}%)`;
  return {
    accent,
    hover,
    subtle: `rgba(${r}, ${g}, ${b}, 0.15)`,
    pillActive: `rgba(${r}, ${g}, ${b}, 0.92)`,
  };
}

function buildPaletteFromHue(hue: number, edgeHue = hue, topBandLuminance = 0.24): ArtworkPalette {
  const safeHue = ((Math.round(hue) % 360) + 360) % 360;
  const safeEdge = ((Math.round(edgeHue) % 360) + 360) % 360;
  const [vr, vg, vb] = hslToRgb(safeHue, 0.78, 0.58);
  const [er, eg, eb] = hslToRgb(safeEdge, 0.45, 0.18);
  const [ar, ag, ab] = hslToRgb(safeHue, 0.35, 0.08);
  const [pr, pg, pb] = hslToRgb(safeHue, 0.42, 0.24);
  const vibrantAccent = rgbToHex({ r: vr, g: vg, b: vb });
  const edgeOpaque = rgbToHex({ r: er, g: eg, b: eb });
  const ambientBackground = rgbToHex({ r: ar, g: ag, b: ab });
  const playerOpaque = rgbToHex({ r: pr, g: pg, b: pb });
  return {
    dominantHue: safeHue,
    vibrantAccent,
    edgeWash: `rgba(${er}, ${eg}, ${eb}, 0.55)`,
    ambientBackground,
    playerTint: `rgba(${pr}, ${pg}, ${pb}, 0.65)`,
    topBandLuminance,
    meshColors: [vibrantAccent, edgeOpaque, ambientBackground, playerOpaque],
  };
}

const PALETTE_CACHE_MAX = 120;
const paletteCache = new Map<string, ArtworkPalette>();

function setCachedThemePalette(key: string, palette: ArtworkPalette): void {
  if (paletteCache.has(key)) {
    paletteCache.delete(key);
  } else if (paletteCache.size >= PALETTE_CACHE_MAX) {
    const oldest = paletteCache.keys().next().value;
    if (oldest !== undefined) paletteCache.delete(oldest);
  }
  paletteCache.set(key, palette);
}

function cssColorToHex(color: string, fallbackHex: string): string {
  const tuple = parseColorToRgbTuple(color);
  return tuple ? rgbToHex({ r: tuple[0], g: tuple[1], b: tuple[2] }) : fallbackHex;
}

function cssColorToRgba(color: string, alpha: number, fallbackRgba: string): string {
  const tuple = parseColorToRgbTuple(color);
  return tuple ? `rgba(${tuple[0]}, ${tuple[1]}, ${tuple[2]}, ${alpha})` : fallbackRgba;
}

/**
 * Extracts a dynamic ArtworkPalette via shared OKLCH multi-peak extractor (IPC pixel bridge + CORS fallback),
 * falling back deterministically to seedHue when artwork is absent or fails to load.
 */
export async function extractArtworkPaletteFromUrl(
  imageUrl?: string | null,
  seedText = ''
): Promise<ArtworkPalette> {
  const trimmedUrl = typeof imageUrl === 'string' ? imageUrl.trim() : '';
  const key = trimmedUrl || seedText || 'default';
  const cached = paletteCache.get(key);
  if (cached) {
    paletteCache.delete(key);
    paletteCache.set(key, cached);
    return cached;
  }

  // Deterministic seed fallback based on URL/title characters
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  const seedHue = Math.abs(hash) % 360;
  const fallbackPalette = buildPaletteFromHue(seedHue, (seedHue + 28) % 360, 0.25);

  if (!trimmedUrl) {
    setCachedThemePalette(key, fallbackPalette);
    return fallbackPalette;
  }

  try {
    const extracted = await extractPaletteFromArtworkUrl(trimmedUrl);
    if (!extracted.isFallback) {
      const vibrantAccent = cssColorToHex(extracted.accentPrimary, fallbackPalette.vibrantAccent);
      const ambientBackground = cssColorToHex(extracted.bgDeep, fallbackPalette.ambientBackground);
      const bgMidHex = cssColorToHex(extracted.bgMid, ambientBackground);
      const secondaryHex = cssColorToHex(extracted.accentSecondary, vibrantAccent);
      const meshColors: [string, string, string, string] = extracted.meshColors
        ? [
            extracted.meshColors[0],
            extracted.meshColors[1],
            extracted.meshColors[2],
            extracted.meshColors[3],
          ]
        : [vibrantAccent, secondaryHex, ambientBackground, bgMidHex];

      const palette: ArtworkPalette = {
        dominantHue: ((Math.round(extracted.oklchH) % 360) + 360) % 360,
        vibrantAccent,
        edgeWash: cssColorToRgba(meshColors[1], 0.55, fallbackPalette.edgeWash),
        ambientBackground,
        playerTint: cssColorToRgba(extracted.bgMid, 0.65, fallbackPalette.playerTint),
        topBandLuminance: Number(Math.min(0.95, Math.max(0.05, extracted.oklchL * 0.45)).toFixed(3)),
        meshColors,
      };
      setCachedThemePalette(key, palette);
      return palette;
    }
  } catch {
    // Fall through to deterministic seed palette
  }

  setCachedThemePalette(key, fallbackPalette);
  return fallbackPalette;
}

interface ThemeState {
  mode: ThemeMode;
  isDark: boolean;
  surfaceMode: SurfaceMode;
  palettePreset: PalettePresetId;
  accentColorMode: 'custom' | 'dynamic';
  customAccent: string;
  tokens: ColorTokens;
  artworkPalette: ArtworkPalette | null;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
  setArtworkPalette: (palette: ArtworkPalette | null) => void;
}

let activeThemeSettings: Partial<AppSettings> = {
  'appearance.themeMode': 'dark',
  'appearance.accentColor': '#FA2D48',
  'appearance.accentColorMode': 'custom',
  'appearance.surfaceMode': 'glass',
  'appearance.palettePreset': 'default',
};
let attachedWindow: unknown = null;

function resolveEffectiveMode(modeSetting?: 'dark' | 'light' | 'system'): ThemeMode {
  if (modeSetting === 'light') return 'light';
  if (modeSetting === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

function applyAccentTokensToRoot(
  accentColor: string,
  isLightMode: boolean,
  paletteBg?: string
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const { accent, hover, subtle, pillActive } = ensureReadableAccent(accentColor, isLightMode);
  const accentHex = cssColorToHex(accent, paletteBg ? '#FA2D48' : '#FA2D48');
  const contrastInk = pickContrastInk(accentHex);
  root.style.setProperty('--color-accent', accent);
  root.style.setProperty('--am-brand-pink', accent);
  root.style.setProperty('--color-accent-hover', hover);
  root.style.setProperty('--color-accent-subtle', subtle);
  root.style.setProperty('--glass-pill-active', pillActive);
  root.style.setProperty('--color-accent-contrast', contrastInk);
}

const SURFACE_OVERRIDE_VARS = [
  '--color-bg',
  '--color-surface',
  '--color-surface-variant',
  '--color-outline',
  '--color-on-surface-variant',
  '--color-text-primary',
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-text-muted',
  '--color-primary',
  '--color-on-primary',
  '--color-scrim-ambient',
  '--glass-bg',
  '--glass-bg-elevated',
  '--glass-border',
  '--glass-border-subtle',
  '--glass-player',
  '--sidebar-bg',
  '--sidebar-border',
  '--sidebar-item-active',
  '--sidebar-item-hover',
  '--am-acrylic-sidebar',
  '--liquid-acrylic-fill',
  '--liquid-acrylic-border',
  '--liquid-acrylic-hover-fill',
  '--liquid-acrylic-hover-border',
  '--glass-pill-fill',
  '--glass-pill-border',
] as const;

function applySurfaceAndPaletteTokensToRoot(
  root: HTMLElement,
  mode: ThemeMode,
  surfaceMode: SurfaceMode,
  palettePreset: PalettePresetId,
  tokens: ColorTokens
): void {
  const isLight = mode === 'light';
  if (typeof root.setAttribute === 'function') {
    root.setAttribute('data-surface-mode', surfaceMode);
    root.setAttribute('data-palette', palettePreset);
  }
  if (surfaceMode === 'analogue') {
    root.classList.add('surface-analogue');
  } else {
    root.classList.remove('surface-analogue');
  }

  // Signature Glass + Default keeps stock index.css :root/.light tokens 100% untouched.
  if (surfaceMode === 'glass' && palettePreset === 'default') {
    if (typeof root.style?.removeProperty === 'function') {
      for (const cssVar of SURFACE_OVERRIDE_VARS) {
        root.style.removeProperty(cssVar);
      }
    }
    return;
  }

  root.style.setProperty('--color-bg', tokens.background);
  root.style.setProperty('--color-surface', tokens.surface);
  root.style.setProperty('--color-surface-variant', tokens.surfaceVariant);
  root.style.setProperty('--color-outline', tokens.outline);
  root.style.setProperty('--color-on-surface-variant', tokens.onSurfaceVariant);
  root.style.setProperty('--color-text-primary', tokens.textPrimary);
  root.style.setProperty('--color-text-secondary', tokens.textSecondary);
  root.style.setProperty('--color-text-tertiary', tokens.textTertiary);
  root.style.setProperty('--color-text-muted', tokens.textTertiary);
  root.style.setProperty('--color-primary', tokens.primary);
  root.style.setProperty('--color-on-primary', tokens.onPrimary);
  root.style.setProperty('--color-scrim-ambient', tokens.scrimAmbient);
  root.style.setProperty('--glass-bg', tokens.glassBg);
  root.style.setProperty('--glass-bg-elevated', tokens.surfaceVariant);
  root.style.setProperty('--glass-border', tokens.glassBorder);
  root.style.setProperty('--glass-border-subtle', tokens.outline);
  root.style.setProperty('--glass-player', tokens.glassPlayer);
  root.style.setProperty('--sidebar-bg', surfaceMode === 'analogue' ? tokens.surface : tokens.glassBg);
  root.style.setProperty('--sidebar-border', tokens.outline);
  root.style.setProperty('--am-acrylic-sidebar', surfaceMode === 'analogue' ? tokens.surface : tokens.glassBg);

  const hoverInk = isLight ? 'rgba(23, 22, 20, 0.06)' : 'rgba(232, 228, 220, 0.07)';
  const activeInk = isLight ? 'rgba(23, 22, 20, 0.11)' : 'rgba(232, 228, 220, 0.13)';
  root.style.setProperty('--sidebar-item-hover', hoverInk);
  root.style.setProperty('--sidebar-item-active', activeInk);
  root.style.setProperty('--liquid-acrylic-fill', surfaceMode === 'analogue' ? tokens.surface : hoverInk);
  root.style.setProperty('--liquid-acrylic-border', tokens.outline);
  root.style.setProperty('--liquid-acrylic-hover-fill', tokens.surfaceVariant);
  root.style.setProperty('--liquid-acrylic-hover-border', tokens.glassBorder);
  root.style.setProperty('--glass-pill-fill', surfaceMode === 'analogue' ? tokens.surfaceVariant : hoverInk);
  root.style.setProperty('--glass-pill-border', tokens.glassBorder);
}

/**
 * Applies all appearance settings to document.documentElement in real time.
 */
export function applyThemeSettings(
  settings: Partial<AppSettings>,
  paletteOverride?: ArtworkPalette | null
): void {
  activeThemeSettings = { ...activeThemeSettings, ...settings };
  const resolvedMode = resolveEffectiveMode(activeThemeSettings['appearance.themeMode']);
  const isLightMode = resolvedMode === 'light';
  const surfaceMode: SurfaceMode =
    activeThemeSettings['appearance.surfaceMode'] === 'analogue' ? 'analogue' : 'glass';
  const palettePreset: PalettePresetId =
    (activeThemeSettings['appearance.palettePreset'] as PalettePresetId) &&
    (activeThemeSettings['appearance.palettePreset'] as PalettePresetId) in HALFTONE_PALETTES
      ? (activeThemeSettings['appearance.palettePreset'] as PalettePresetId)
      : 'default';
  const effectiveTokens = resolveEffectiveThemeTokens(resolvedMode, surfaceMode, palettePreset);
  const accentColorMode: 'custom' | 'dynamic' =
    activeThemeSettings['appearance.accentColorMode'] === 'dynamic' ||
    activeThemeSettings['appearance.accentColor'] === 'dynamic'
      ? 'dynamic'
      : 'custom';
  const customAccentRaw =
    activeThemeSettings['appearance.accentColor'] &&
    activeThemeSettings['appearance.accentColor'] !== 'dynamic'
      ? String(activeThemeSettings['appearance.accentColor'])
      : '#FA2D48';

  const palette = paletteOverride !== undefined ? paletteOverride : useThemeStore.getState().artworkPalette;
  const rawAccent =
    accentColorMode === 'dynamic' && palette?.vibrantAccent
      ? palette.vibrantAccent
      : palettePreset !== 'default' &&
          customAccentRaw.toUpperCase() === '#FA2D48'
        ? effectiveTokens.accent
        : customAccentRaw;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (isLightMode) {
      root.classList.remove('dark');
      root.classList.add('light');
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
    }

    const toggleClass = (cls: string, disabled: boolean | undefined) => {
      if (disabled) root.classList.add(cls);
      else root.classList.remove(cls);
    };

    toggleClass('no-acrylic-blur', activeThemeSettings['appearance.acrylicBlurEnabled'] === false);
    toggleClass('no-liquid-glass', activeThemeSettings['appearance.liquidGlassControls'] === false);
    toggleClass('no-dynamic-artwork', activeThemeSettings['appearance.dynamicArtworkColor'] === false);
    toggleClass('no-ambient-glow', activeThemeSettings['appearance.ambientBackdropGlow'] === false);
    toggleClass('compact-sidebar', activeThemeSettings['appearance.compactSidebar'] === true);

    if (typeof activeThemeSettings['appearance.acrylicBlurOpacity'] === 'number') {
      root.style.setProperty('--acrylic-opacity', String(activeThemeSettings['appearance.acrylicBlurOpacity']));
    }
    if (activeThemeSettings['appearance.fontFamily']) {
      root.style.setProperty(
        '--font-sans',
        `'${activeThemeSettings['appearance.fontFamily']}', 'Vazirmatn', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
      );
    }

    applySurfaceAndPaletteTokensToRoot(root, resolvedMode, surfaceMode, palettePreset, effectiveTokens);
    applyAccentTokensToRoot(rawAccent, isLightMode, effectiveTokens.background);
  }

  useThemeStore.setState({
    mode: resolvedMode,
    isDark: !isLightMode,
    surfaceMode,
    palettePreset,
    accentColorMode,
    customAccent: rawAccent,
    tokens: effectiveTokens,
  });

  if (
    typeof window !== 'undefined' &&
    attachedWindow !== window &&
    typeof window.matchMedia === 'function'
  ) {
    attachedWindow = window;
    const mql = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => {
      if (activeThemeSettings['appearance.themeMode'] === 'system') {
        applyThemeSettings(activeThemeSettings);
      }
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
    }
  }
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  mode: 'dark',
  isDark: true,
  surfaceMode: 'glass',
  palettePreset: 'default',
  accentColorMode: 'custom',
  customAccent: '#FA2D48',
  tokens: DarkThemeTokens,
  artworkPalette: buildPaletteFromHue(350, 335, 0.22),
  setMode: (mode: ThemeMode) => {
    const nextSurface = get().surfaceMode;
    const nextPalette = get().palettePreset;
    const tokens = resolveEffectiveThemeTokens(mode, nextSurface, nextPalette);
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      if (mode === 'light') {
        root.classList.remove('dark');
        root.classList.add('light');
      } else {
        root.classList.remove('light');
        root.classList.add('dark');
      }
      applySurfaceAndPaletteTokensToRoot(root, mode, nextSurface, nextPalette, tokens);
    }
    set({ mode, isDark: mode === 'dark', tokens });
  },
  toggleMode: () => {
    const nextMode = get().mode === 'dark' ? 'light' : 'dark';
    get().setMode(nextMode);
  },
  setArtworkPalette: (artworkPalette) => {
    if (typeof document !== 'undefined' && artworkPalette) {
      const root = document.documentElement;
      root.style.setProperty('--artwork-hue', String(artworkPalette.dominantHue));
      root.style.setProperty('--artwork-vibrant', artworkPalette.vibrantAccent);
      root.style.setProperty('--artwork-edge-wash', artworkPalette.edgeWash);
      root.style.setProperty('--artwork-ambient-bg', artworkPalette.ambientBackground);
      root.style.setProperty('--artwork-player-tint', artworkPalette.playerTint);

      const isDynamic =
        activeThemeSettings['appearance.accentColorMode'] === 'dynamic' ||
        activeThemeSettings['appearance.accentColor'] === 'dynamic';
      if (isDynamic) {
        applyAccentTokensToRoot(artworkPalette.vibrantAccent, get().mode === 'light');
      }
    }
    set({ artworkPalette });
  },
}));
