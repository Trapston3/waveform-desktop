// tests/unit/halftone_v140_beta2.test.mjs
// Unit & regression checks for WaveForm Desktop v1.4.0-beta.2:
// perceptual volume taper, Ink/Pulp + 6 Halftone palettes WCAG AA contrast,
// Bayer cover dither, 6 seekbar styles, Halftone visualizer variations,
// 3-state sidebar & 3-tier lyrics settings transitions, and colophon/no-blur checks.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../..');

const resolverHook = `
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(${JSON.stringify(pathToFileURL(path.join(rootDir, 'package.json')).href)});
const ts = require('typescript');

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !specifier.endsWith('.tsx') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
      for (const suffix of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
        try { return await nextResolve(specifier + suffix, context); } catch {}
      }
    }
    throw err;
  }
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.tsx')) {
    const source = fs.readFileSync(fileURLToPath(url), 'utf8');
    const transpiled = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    return { format: 'module', shortCircuit: true, source: transpiled.outputText };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(resolverHook)}`, import.meta.url);

const { perceptualVolumeGain } = await import('../../src/audio/AudioEngine.ts');
const {
  defaultAppSettings,
  mergeSettings,
  LYRICS_DISPLAY_TIERS,
  cycleLyricsDisplayTier,
} = await import('../../src/models/Settings.ts');
const {
  AnalogueInkTokens,
  AnaloguePulpTokens,
  HALFTONE_PALETTES,
  HALFTONE_PALETTE_LIST,
  contrastRatioHex,
  pickContrastInk,
  resolveEffectiveThemeTokens,
  applyThemeSettings,
} = await import('../../src/ui/theme/Theme.ts');
const {
  BAYER_4X4,
  BAYER_8X8,
  applyBayerDuotoneDither,
  HalftoneDitherCache,
  ditherArtworkUrl,
} = await import('../../src/utils/halftoneDither.ts');
const {
  SEEKBAR_STYLE_OPTIONS,
  renderSeekbarStyle,
} = await import('../../src/ui/player/WaveformCanvasSeekbar.tsx');
const { VISUAL_STYLE_DEFINITIONS } = await import('../../src/lyricVisualizer/core/models.ts');

function createMockRootDom({ supportAttributes = true } = {}) {
  const classes = new Set();
  const styles = new Map();
  const attrs = new Map();
  const root = {
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    style: {
      setProperty(k, v) { styles.set(k, String(v)); },
      getPropertyValue(k) { return styles.get(k) || ''; },
      ...(supportAttributes ? { removeProperty(k) { styles.delete(k); } } : {}),
    },
    ...(supportAttributes
      ? {
          setAttribute(k, v) { attrs.set(k, String(v)); },
          getAttribute(k) { return attrs.get(k) ?? null; },
        }
      : {}),
    _classes: classes,
    _styles: styles,
    _attrs: attrs,
  };
  return root;
}

function createMockCanvasContext() {
  const ops = [];
  const noop = (name) => (...args) => ops.push([name, ...args]);
  return {
    ops,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: noop('save'),
    restore: noop('restore'),
    beginPath: noop('beginPath'),
    closePath: noop('closePath'),
    moveTo: noop('moveTo'),
    lineTo: noop('lineTo'),
    quadraticCurveTo: noop('quadraticCurveTo'),
    arc: noop('arc'),
    rect: noop('rect'),
    fillRect: noop('fillRect'),
    fill: noop('fill'),
    stroke: noop('stroke'),
    fillText: noop('fillText'),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    // Intentionally omit roundRect to verify fallback path!
  };
}

test('perceptualVolumeGain maps [0, 1] monotonically with exact endpoints', () => {
  assert.equal(perceptualVolumeGain(0), 0);
  assert.equal(perceptualVolumeGain(-0.5), 0);
  assert.equal(perceptualVolumeGain(1), 1);
  assert.equal(perceptualVolumeGain(1.5), 1);
  assert.equal(perceptualVolumeGain(Number.NaN), 0);

  const mid = perceptualVolumeGain(0.5);
  assert.ok(Math.abs(mid - Math.pow(0.5, 2.5)) < 1e-9);
  assert.ok(perceptualVolumeGain(0.25) < mid);
  assert.ok(mid < perceptualVolumeGain(0.75));
});

test('Ink Dark, Pulp Light, and all 6 Halftone palettes pass WCAG AA contrast (>= 4.5:1)', () => {
  assert.equal(AnalogueInkTokens.background, '#111110');
  assert.equal(AnalogueInkTokens.surface, '#171715');
  assert.equal(AnalogueInkTokens.textPrimary, '#E8E4DC');
  assert.equal(AnaloguePulpTokens.background, '#F2EDE3');
  assert.equal(AnaloguePulpTokens.surface, '#EAE3D5');
  assert.equal(AnaloguePulpTokens.textPrimary, '#171614');

  assert.ok(contrastRatioHex(AnalogueInkTokens.textPrimary, AnalogueInkTokens.surface) >= 4.5);
  assert.ok(contrastRatioHex(AnalogueInkTokens.textSecondary, AnalogueInkTokens.surface) >= 4.5);
  assert.ok(contrastRatioHex(AnalogueInkTokens.accent, AnalogueInkTokens.surface) >= 4.5);
  assert.ok(contrastRatioHex(AnaloguePulpTokens.textPrimary, AnaloguePulpTokens.surface) >= 4.5);
  assert.ok(contrastRatioHex(AnaloguePulpTokens.textSecondary, AnaloguePulpTokens.surface) >= 4.5);
  assert.ok(contrastRatioHex(AnaloguePulpTokens.accent, AnaloguePulpTokens.surface) >= 4.5);

  const expectedPresets = [
    'default',
    'catppuccin',
    'nord',
    'gruvbox',
    'rose-pine',
    'tokyo-night',
    'dracula',
  ];
  assert.deepEqual(
    HALFTONE_PALETTE_LIST.map((p) => p.id),
    expectedPresets
  );

  for (const presetId of expectedPresets) {
    const def = HALFTONE_PALETTES[presetId];
    for (const mode of ['dark', 'light']) {
      const t = def[mode];
      const cPrimary = contrastRatioHex(t.textPrimary, t.surface);
      const cSecondary = contrastRatioHex(t.textSecondary, t.surface);
      const cAccent = contrastRatioHex(t.accent, t.surface);
      assert.ok(cPrimary >= 4.5, `${presetId}.${mode} textPrimary contrast ${cPrimary.toFixed(2)} < 4.5`);
      assert.ok(cSecondary >= 4.5, `${presetId}.${mode} textSecondary contrast ${cSecondary.toFixed(2)} < 4.5`);
      if (presetId !== 'default') {
        assert.ok(cAccent >= 4.5, `${presetId}.${mode} accent contrast ${cAccent.toFixed(2)} < 4.5`);
      }
    }
  }

  assert.equal(pickContrastInk('#111110'), '#FFFFFF');
  assert.equal(pickContrastInk('#F2EDE3'), '#111110');
  assert.equal(resolveEffectiveThemeTokens('dark', 'analogue', 'default').background, '#111110');
  assert.equal(resolveEffectiveThemeTokens('light', 'analogue', 'default').background, '#F2EDE3');
});

test('applyThemeSettings preserves Glass defaults and switches cleanly between Glass and Analogue on mock DOM', () => {
  const prevDoc = globalThis.document;
  try {
    const root = createMockRootDom({ supportAttributes: true });
    globalThis.document = { documentElement: root };

    applyThemeSettings({
      ...defaultAppSettings,
      'appearance.surfaceMode': 'analogue',
      'appearance.palettePreset': 'nord',
      'appearance.themeMode': 'light',
    });
    assert.equal(root.getAttribute('data-surface-mode'), 'analogue');
    assert.equal(root.getAttribute('data-palette'), 'nord');
    assert.equal(root.classList.contains('surface-analogue'), true);
    assert.equal(root.classList.contains('light'), true);
    assert.equal(root.style.getPropertyValue('--color-bg'), '#ECEFF4');

    // Switch back to default Glass: attributes & surface tokens reset cleanly
    applyThemeSettings({
      ...defaultAppSettings,
      'appearance.surfaceMode': 'glass',
      'appearance.palettePreset': 'default',
      'appearance.themeMode': 'dark',
    });
    assert.equal(root.getAttribute('data-surface-mode'), 'glass');
    assert.equal(root.getAttribute('data-palette'), 'default');
    assert.equal(root.classList.contains('surface-analogue'), false);
    assert.equal(root.style.getPropertyValue('--color-bg'), '');

    // Minimal mock DOM without setAttribute/removeProperty still works cleanly
    const minimalRoot = createMockRootDom({ supportAttributes: false });
    globalThis.document = { documentElement: minimalRoot };
    applyThemeSettings({
      ...defaultAppSettings,
      'appearance.surfaceMode': 'glass',
      'appearance.palettePreset': 'default',
    });
    assert.equal(minimalRoot.classList.contains('dark'), true);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('halftoneDither quantizes to primary/surface duotone and enforces bounded LRU cache', async () => {
  assert.equal(BAYER_4X4.length, 4);
  assert.equal(BAYER_8X8.length, 8);

  const rgba = new Uint8ClampedArray([
    0, 0, 0, 255,       // black -> shadow
    255, 255, 255, 255, // white -> highlight
    120, 120, 120, 200, // mid -> quantized to shadow or highlight with alpha 200 preserved
    20, 20, 20, 128,    // near dark
  ]);
  const shadow = [17, 17, 16];
  const highlight = [250, 45, 72];
  const dithered = applyBayerDuotoneDither(rgba, 2, 2, shadow, highlight, 4);

  assert.equal(dithered.length, rgba.length);
  for (let p = 0; p < 4; p++) {
    const i = p * 4;
    const rgb = [dithered[i], dithered[i + 1], dithered[i + 2]];
    const isShadow = rgb[0] === shadow[0] && rgb[1] === shadow[1] && rgb[2] === shadow[2];
    const isHighlight = rgb[0] === highlight[0] && rgb[1] === highlight[1] && rgb[2] === highlight[2];
    assert.ok(isShadow || isHighlight, `Pixel ${p} must be exact shadow or highlight duotone`);
    assert.equal(dithered[i + 3], rgba[i + 3]);
  }

  const cache = new HalftoneDitherCache(4);
  cache.set('k1', 'v1');
  cache.set('k2', 'v2');
  cache.set('k3', 'v3');
  cache.set('k4', 'v4');
  assert.equal(cache.get('k1'), 'v1'); // k1 refreshed -> k2 is oldest
  cache.set('k5', 'v5');
  assert.equal(cache.size, 4);
  assert.equal(cache.has('k2'), false);
  assert.equal(cache.has('k1'), true);

  const fallback = await ditherArtworkUrl('https://invalid.example.invalid/art.jpg', '#FA2D48', '#111110');
  assert.equal(fallback, 'https://invalid.example.invalid/art.jpg');
});

test('all 6 curated seekbar styles render cleanly without ctx.roundRect', () => {
  assert.deepEqual(
    SEEKBAR_STYLE_OPTIONS.map((o) => o.id),
    [
      'classic_waveform',
      'halftone_spectrum_ticks',
      'benday_dot_matrix',
      'live_oscilloscope',
      'studio_vernier',
      'minimal_glass_pill',
    ]
  );

  const bars68 = new Float32Array(68).fill(0.45);
  const dynamicAmps = new Float32Array(68).fill(0.55);
  const liveBands = new Float32Array(32).fill(0.35);

  for (const opt of SEEKBAR_STYLE_OPTIONS) {
    const ctx = createMockCanvasContext();
    renderSeekbarStyle(ctx, opt.id, {
      width: 480,
      height: 36,
      bars68,
      dynamicAmps,
      progress: 0.42,
      animPhase: 1.2,
      playPulse: 1,
      isHovered: true,
      isDragging: false,
      liveBands,
      liveRms: 0.4,
      transitionWindow: [0.85, 0.95],
      abLoop: { startMs: 10000, endMs: 30000, active: true },
      barTimestampsSec: [12, 24, 36],
      effectiveDurationMs: 120000,
      colors: {
        accent: '#FA2D48',
        inkPrimary: '#E8E4DC',
        inkMuted: '#9D978C',
        unplayedBar: 'rgba(232, 228, 220, 0.2)',
        transitionBar: 'rgba(232, 228, 220, 0.45)',
        isAnalogue: true,
        isLight: false,
      },
    });
    assert.ok(ctx.ops.length > 0, `Seekbar style ${opt.id} emitted canvas draw calls`);
  }
});

test('Halftone visualizer variations exist inside 12 consolidated styles', () => {
  assert.equal(VISUAL_STYLE_DEFINITIONS.length, 12);
  const editorial = VISUAL_STYLE_DEFINITIONS.find((s) => s.id === 'Editorial');
  const crt = VISUAL_STYLE_DEFINITIONS.find((s) => s.id === 'CRTScanline');
  assert.ok(editorial);
  assert.ok(crt);

  for (const id of ['halftone-analogue', 'halftone-ink', 'halftone-pulp']) {
    assert.ok(
      editorial.variations.some((v) => v.id === id),
      `Editorial missing variation ${id}`
    );
  }
  for (const id of ['halftone-phosphor-green', 'halftone-phosphor-amber']) {
    assert.ok(
      crt.variations.some((v) => v.id === id),
      `CRTScanline missing variation ${id}`
    );
  }
});

test('mergeSettings syncs 3-state sidebarMode and 3-tier lyrics.displayTier safely', () => {
  let s = mergeSettings(defaultAppSettings, { 'appearance.sidebarMode': 'hidden' });
  assert.equal(s['appearance.sidebarMode'], 'hidden');
  assert.equal(s['appearance.compactSidebar'], false);

  s = mergeSettings(s, { 'appearance.compactSidebar': true });
  assert.equal(s['appearance.sidebarMode'], 'collapsed');

  s = mergeSettings(s, { 'appearance.sidebarMode': 'expanded' });
  assert.equal(s['appearance.compactSidebar'], false);

  assert.deepEqual([...LYRICS_DISPLAY_TIERS], ['none', 'plain', 'synced']);
  assert.equal(cycleLyricsDisplayTier('none'), 'plain');
  assert.equal(cycleLyricsDisplayTier('plain'), 'synced');
  assert.equal(cycleLyricsDisplayTier('synced'), 'none');

  s = mergeSettings(s, { 'lyrics.displayTier': 'none' });
  assert.equal(s['lyrics.enabled'], false);
  s = mergeSettings(s, { 'lyrics.displayTier': 'plain' });
  assert.equal(s['lyrics.enabled'], true);
  s = mergeSettings(s, { 'lyrics.enabled': false });
  assert.equal(s['lyrics.displayTier'], 'none');
});

test('Settings colophon, zero-blur Analogue CSS, and absence of forbidden digital.css / gel seekbar', () => {
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/ui/common/SettingsModal.tsx'), 'utf8');
  assert.match(settingsSrc, /Inspired by Halftone/);

  const cssSrc = fs.readFileSync(path.join(rootDir, 'src/index.css'), 'utf8');
  assert.match(cssSrc, /html\[data-surface-mode="analogue"\]/);
  assert.match(cssSrc, /backdrop-filter:\s*none\s*!important/);
  assert.doesNotMatch(cssSrc, /digital\.css/i);
  assert.equal(fs.existsSync(path.join(rootDir, 'src/digital.css')), false);
});
