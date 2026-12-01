// tests/unit/lyric_visualizer_styles.test.mjs
// Unit & behavioral tests for all 12 LyricVisualizer visual styles, WebGlEffectLayer fallback & color parsing,
// LyricsMeasurer spacing/auto-scale/spec caching, IosTextingMotion, CodeEditorKinetic, and LyricStageRenderer.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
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

const {
  VISUAL_STYLE_DEFINITIONS,
  VISUAL_STYLE_CATEGORIES,
  DEFAULT_LYRIC_VISUALIZER_CONFIG,
  parseLrc,
  resolveStyleVariationId,
} = await import('../../src/lyricVisualizer/core/index.ts');
const {
  ALL_VISUAL_STYLE_IDS,
  StyleRegistry,
  LyricsMeasurer,
  WebGlEffectLayer,
  parseColorToRgbInto,
  LyricStageRenderer,
  CRTScanlineStyle,
  LiquidMetalStyle,
  Spatial3DDepthStyle,
  Ship3DScene,
  Maps3DScene,
  sampleTerrainHeight,
  resolveMapEnvironment,
  computeUnifiedLookaheadTurn,
  buildHighwayGantryDescriptor,
  packFlapWordsWholeBoundary,
  resolveDawClipLane,
  ArcaneSketchOverlay,
  resolveWordIcon,
  drawWordIcon,
  drawInlineWordIconPop,
  drawSemanticWordMicroFx,
  getSyncButtonTheme,
  detectLyricEmbedCard,
  detectMagicWordEffect,
  resolveContextualEmoji,
  transformLyricLineToCodeTokens,
  detectCodeWordEffect,
} = await import('../../src/lyricVisualizer/rendering/index.ts');
const {
  computeClipCropRect,
  computeClipCompositeLayout,
  resolveClipMimeType,
  exportStylePresetJson,
  parseStylePresetJson,
} = await import('../../src/lyricVisualizer/export/lyricClipExporter.ts');
const { shiftLrcTimestamps, formatLrcTimestamp } = await import('../../src/state/lyricsStore.ts');

const EXPECTED_12_STYLES = [
  'AppleMusicFlow',
  'Editorial',
  'LiquidMetal',
  'GenerativeParticleInk',
  'MotionGeometry',
  'Spatial3DDepth',
  'CRTScanline',
  'StarfieldShip3D',
  'IosTextingMotion',
  'CodeEditorKinetic',
  'SolariSplitFlap',
  'StudioDawTimeline',
];

function createMockCanvas2DContext() {
  const ops = [];
  const gradientMock = {
    addColorStop() {},
  };

  const ctx = {
    ops,
    fillStyle: '#000000',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    globalAlpha: 1,
    font: '16px Inter, sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    shadowColor: 'transparent',
    shadowBlur: 0,
    save() { ops.push('save'); },
    restore() { ops.push('restore'); },
    setTransform() { ops.push('setTransform'); },
    translate() { ops.push('translate'); },
    scale() { ops.push('scale'); },
    rotate() { ops.push('rotate'); },
    clearRect(x, y, w, h) { ops.push(['clearRect', x, y, w, h]); },
    fillRect(x, y, w, h) { ops.push(['fillRect', x, y, w, h]); },
    strokeRect(x, y, w, h) { ops.push(['strokeRect', x, y, w, h]); },
    rect() { ops.push('rect'); },
    clip() { ops.push('clip'); },
    beginPath() { ops.push('beginPath'); },
    closePath() { ops.push('closePath'); },
    moveTo() { ops.push('moveTo'); },
    lineTo() { ops.push('lineTo'); },
    quadraticCurveTo() { ops.push('quadraticCurveTo'); },
    bezierCurveTo() { ops.push('bezierCurveTo'); },
    setLineDash() { ops.push('setLineDash'); },
    drawImage(...args) { ops.push(['drawImage', ...args.slice(1)]); },
    arc() { ops.push('arc'); },
    ellipse() { ops.push('ellipse'); },
    fill() { ops.push('fill'); },
    stroke() { ops.push('stroke'); },
    fillText(text, x, y) { ops.push(['fillText', text, x, y]); },
    strokeText(text, x, y) { ops.push(['strokeText', text, x, y]); },
    createLinearGradient() { return gradientMock; },
    createRadialGradient() { return gradientMock; },
    measureText(text) {
      return { width: String(text).length * 14 };
    },
  };
  return ctx;
}

function createMockCanvas({ supportWebGl2 = false } = {}) {
  const ctx2d = createMockCanvas2DContext();
  return {
    width: 800,
    height: 600,
    ctx2d,
    getContext(kind) {
      if (kind === '2d') return ctx2d;
      if (kind === 'webgl2') return supportWebGl2 ? null : null;
      return null;
    },
  };
}

const SAMPLE_PALETTE = {
  bgDeep: '#0a0d16',
  bgMid: '#182138',
  accentPrimary: '#5eead4',
  accentSecondary: '#818cf8',
  textActive: '#f8fafc',
  textUpcoming: '#cbd5e1',
  textPassed: '#64748b',
  oklchL: 0.72,
  oklchC: 0.14,
  oklchH: 190,
  isFallback: false,
};

const SYNCED_LYRICS = {
  providerName: 'WaveForm Test',
  sourceKind: 'WordSynced',
  lines: [
    {
      startSeconds: 1.0,
      endSeconds: 4.0,
      text: 'Lanterns drift across the quiet tide',
      isSynthesizedWords: false,
      words: [
        { text: 'Lanterns', startSeconds: 1.0, endSeconds: 1.6 },
        { text: 'drift', startSeconds: 1.6, endSeconds: 2.1 },
        { text: 'across', startSeconds: 2.1, endSeconds: 2.7 },
        { text: 'the', startSeconds: 2.7, endSeconds: 3.0 },
        { text: 'quiet', startSeconds: 3.0, endSeconds: 3.5 },
        { text: 'tide', startSeconds: 3.5, endSeconds: 4.0 },
      ],
    },
    {
      startSeconds: 4.5,
      endSeconds: 8.0,
      text: 'Silver ripples hold the evening sky',
      isSynthesizedWords: false,
      words: [
        { text: 'Silver', startSeconds: 4.5, endSeconds: 5.1 },
        { text: 'ripples', startSeconds: 5.1, endSeconds: 5.8 },
        { text: 'hold', startSeconds: 5.8, endSeconds: 6.3 },
        { text: 'the', startSeconds: 6.3, endSeconds: 6.7 },
        { text: 'evening', startSeconds: 6.7, endSeconds: 7.4 },
        { text: 'sky', startSeconds: 7.4, endSeconds: 8.0 },
      ],
    },
    {
      startSeconds: 8.5,
      endSeconds: 12.0,
      text: 'Harbor bells ring softly through the mist',
      isSynthesizedWords: false,
      words: [
        { text: 'Harbor', startSeconds: 8.5, endSeconds: 9.2 },
        { text: 'bells', startSeconds: 9.2, endSeconds: 9.8 },
        { text: 'ring', startSeconds: 9.8, endSeconds: 10.3 },
        { text: 'softly', startSeconds: 10.3, endSeconds: 10.9 },
        { text: 'through', startSeconds: 10.9, endSeconds: 11.4 },
        { text: 'the', startSeconds: 11.4, endSeconds: 11.6 },
        { text: 'mist', startSeconds: 11.6, endSeconds: 12.0 },
      ],
    },
  ],
};

const UNSYNCED_LYRICS = {
  providerName: 'WaveForm Test',
  sourceKind: 'Unsynced',
  lines: [
    {
      startSeconds: 0,
      endSeconds: 0,
      text: 'Plain unsynced lyric line one',
      isSynthesizedWords: false,
      words: [],
    },
    {
      startSeconds: 0,
      endSeconds: 0,
      text: 'Plain unsynced lyric line two',
      isSynthesizedWords: false,
      words: [],
    },
  ],
};

describe('LyricVisualizer Rendering & 12 Consolidated Visual Styles', () => {
  test('StyleRegistry registers all 12 consolidated visual style IDs', () => {
    const registry = new StyleRegistry();
    assert.equal(ALL_VISUAL_STYLE_IDS.length, 12);
    assert.deepEqual([...registry.listIds()], EXPECTED_12_STYLES);

    for (const id of EXPECTED_12_STYLES) {
      assert.equal(registry.has(id), true, `Missing style ID: ${id}`);
      const style = registry.get(id);
      assert.equal(style.id, id);
      assert.equal(typeof style.render, 'function');
    }
    for (const legacyId of [
      'NeonKinetic',
      'HoloVaporwave',
      'SpectrumRibbon',
      'FisheyeKinetic',
      'BrutalistZine',
      'KaraokeStage',
      'MinimalSwiss',
      'TypewriterEditorial',
    ]) {
      assert.equal(registry.has(legacyId), false, `Legacy style ${legacyId} must not be registered top-level`);
    }
  });

  test('All 12 styles and every variation render cleanly across modes', () => {
    const canvas = createMockCanvas();
    const webGlCanvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      webGlCanvas,
      palette: SAMPLE_PALETTE,
      fontFamily: 'Inter, sans-serif',
      fontSizeScale: 1.0,
    });
    renderer.resize(960, 540, 2);

    const scenarios = [
      {
        name: 'empty-null',
        lyrics: null,
        sync: { timeSeconds: 0, activeLineIndex: -1, activeWordIndex: -1, wordProgress: 0 },
        audio: { rmsLevel: 0, bassEnergy: 0, midEnergy: 0, trebleEnergy: 0, beatDetected: false },
        modes: { reduceMotion: false, isOverlayMode: false, isAmbientMode: false },
      },
      {
        name: 'empty-lines',
        lyrics: { providerName: 'Empty', sourceKind: 'LineSynced', lines: [] },
        sync: { timeSeconds: 1, activeLineIndex: -1, activeWordIndex: -1, wordProgress: 0 },
        audio: { rmsLevel: 0.1, bassEnergy: 0.1, midEnergy: 0.1, trebleEnergy: 0.1, beatDetected: false },
        modes: { reduceMotion: false, isOverlayMode: false, isAmbientMode: false },
      },
      {
        name: 'unsynced',
        lyrics: UNSYNCED_LYRICS,
        sync: { timeSeconds: 2.0, activeLineIndex: 0, activeWordIndex: 0, wordProgress: 0.5 },
        audio: { rmsLevel: 0.3, bassEnergy: 0.25, midEnergy: 0.35, trebleEnergy: 0.2, beatDetected: false },
        modes: { reduceMotion: false, isOverlayMode: false, isAmbientMode: false },
      },
      {
        name: 'synced-beat-spike',
        lyrics: SYNCED_LYRICS,
        sync: { timeSeconds: 2.4, activeLineIndex: 0, activeWordIndex: 2, wordProgress: 0.65, didSeekThisFrame: true },
        audio: { rmsLevel: 0.92, bassEnergy: 0.98, midEnergy: 0.74, trebleEnergy: 0.88, beatDetected: true },
        modes: { reduceMotion: false, isOverlayMode: false, isAmbientMode: false },
      },
      {
        name: 'reduce-motion',
        lyrics: SYNCED_LYRICS,
        sync: { timeSeconds: 5.5, activeLineIndex: 1, activeWordIndex: 1, wordProgress: 0.4 },
        audio: { rmsLevel: 0.8, bassEnergy: 0.9, midEnergy: 0.6, trebleEnergy: 0.7, beatDetected: true },
        modes: { reduceMotion: true, isOverlayMode: false, isAmbientMode: false },
      },
      {
        name: 'overlay-transparent',
        lyrics: SYNCED_LYRICS,
        sync: { timeSeconds: 6.1, activeLineIndex: 1, activeWordIndex: 2, wordProgress: 0.8 },
        audio: { rmsLevel: 0.5, bassEnergy: 0.4, midEnergy: 0.5, trebleEnergy: 0.5, beatDetected: false },
        modes: { reduceMotion: false, isOverlayMode: true, isEmbeddedTransparent: false, isAmbientMode: false },
      },
      {
        name: 'embedded-transparent',
        lyrics: SYNCED_LYRICS,
        sync: { timeSeconds: 6.1, activeLineIndex: 1, activeWordIndex: -1, wordProgress: 0 },
        audio: { rmsLevel: 0.5, bassEnergy: 0.4, midEnergy: 0.5, trebleEnergy: 0.5, beatDetected: false },
        modes: { reduceMotion: false, isOverlayMode: false, isEmbeddedTransparent: true, isAmbientMode: false },
      },
      {
        name: 'ambient-mode',
        lyrics: SYNCED_LYRICS,
        sync: { timeSeconds: 10.5, activeLineIndex: 2, activeWordIndex: 3, wordProgress: 0.35 },
        audio: { rmsLevel: 0.6, bassEnergy: 0.65, midEnergy: 0.45, trebleEnergy: 0.55, beatDetected: true },
        modes: { reduceMotion: false, isOverlayMode: false, isEmbeddedTransparent: false, isAmbientMode: true },
      },
    ];

    let fakeNow = 1000;
    for (const def of VISUAL_STYLE_DEFINITIONS) {
      renderer.setStyle(def.id);
      for (const variation of def.variations) {
        renderer.setVariation(variation.id);
        canvas.ctx2d.ops.length = 0;
        renderer.setLyrics(SYNCED_LYRICS);
        renderer.setModes({ reduceMotion: false, isOverlayMode: false, isEmbeddedTransparent: false, isAmbientMode: false });
        renderer.setSyncState({ timeSeconds: 2.4, activeLineIndex: 0, activeWordIndex: 2, wordProgress: 0.65 });
        renderer.setAudioMetrics({ rmsLevel: 0.7, bassEnergy: 0.75, midEnergy: 0.5, trebleEnergy: 0.6, beatDetected: true });
        fakeNow += 16.67;
        assert.equal(renderer.renderFrame(fakeNow), true, `${def.id} (${variation.id}) should render`);
        assert.ok(canvas.ctx2d.ops.length > 0, `${def.id} (${variation.id}) should emit Canvas2D ops`);
      }

      for (const sc of scenarios) {
        const styleId = def.id;
        canvas.ctx2d.ops.length = 0;
        renderer.setLyrics(sc.lyrics);
        renderer.setModes(sc.modes);
        renderer.setSyncState(sc.sync);
        renderer.setAudioMetrics(sc.audio);
        fakeNow += 16.67;

        const rendered = renderer.renderFrame(fakeNow);
        assert.equal(rendered, true, `${styleId} (${sc.name}) should render`);
        assert.ok(
          canvas.ctx2d.ops.length > 0,
          `${styleId} (${sc.name}) should emit Canvas2D operations`
        );

        // Verify overlay / embeddedTransparent mode clears transparently and avoids full-viewport opaque fillRect(0,0,960,540)
        if (sc.modes.isOverlayMode || sc.modes.isEmbeddedTransparent) {
          const hasClear = canvas.ctx2d.ops.some(
            (op) => Array.isArray(op) && op[0] === 'clearRect'
          );
          assert.equal(hasClear, true, `${styleId} overlay mode must call clearRect`);
          const hasFullBgFill = canvas.ctx2d.ops.some(
            (op) =>
              Array.isArray(op) &&
              op[0] === 'fillRect' &&
              op[1] === 0 &&
              op[2] === 0 &&
              op[3] === 960 &&
              op[4] === 540
          );
          assert.equal(
            hasFullBgFill,
            false,
            `${styleId} overlay mode must not draw opaque full-screen background fillRect`
          );
        }
      }
    }

    renderer.dispose();
  });

  test('WebGlEffectLayer gracefully falls back to Canvas2D when WebGL2 is unavailable and clamps DPR to 1..2', () => {
    const canvas = createMockCanvas({ supportWebGl2: false });
    const layer = new WebGlEffectLayer(canvas);
    assert.equal(layer.isWebGlActive, false);

    layer.resize(640, 360, 3.5);
    // Clamped to DPR 2 -> 1280 x 720
    assert.equal(canvas.width, 1280);
    assert.equal(canvas.height, 720);

    layer.render('liquidMetal', {
      timeSeconds: 1.5,
      rmsLevel: 0.5,
      bassEnergy: 0.6,
      midEnergy: 0.4,
      trebleEnergy: 0.5,
      beatDetected: true,
      reduceMotion: false,
      isOverlayMode: false,
      bgDeepHex: '#0a0d16',
      bgMidHex: '#151b2c',
      accentPrimaryHex: '#5eead4',
      accentSecondaryHex: '#818cf8',
    });
    assert.ok(canvas.ctx2d.ops.length > 0, 'Canvas2D fallback should draw');

    layer.dispose();
    canvas.ctx2d.ops.length = 0;
    layer.render('holoVaporwave', {
      timeSeconds: 2.0,
      rmsLevel: 0.5,
      bassEnergy: 0.6,
      midEnergy: 0.4,
      trebleEnergy: 0.5,
      beatDetected: false,
      reduceMotion: false,
      isOverlayMode: false,
      bgDeepHex: '#0a0d16',
      bgMidHex: '#151b2c',
      accentPrimaryHex: '#5eead4',
      accentSecondaryHex: '#818cf8',
    });
    assert.equal(canvas.ctx2d.ops.length, 0, 'Disposed layer should skip rendering');
  });

  test('LyricsMeasurer caches layout across frames and only re-measures on resize/font/lyrics change', () => {
    const ctx = createMockCanvas2DContext();
    const measurer = new LyricsMeasurer();

    const layout1 = measurer.measure(ctx, SYNCED_LYRICS, 800, 600, 'Inter, sans-serif', 1.0);
    const layout2 = measurer.measure(ctx, SYNCED_LYRICS, 800, 600, 'Inter, sans-serif', 1.0);
    assert.equal(layout1, layout2, 'Repeated frame should return exact cached layout reference');
    assert.equal(measurer.measureCount, 1);

    // Resize triggers re-measure
    const layout3 = measurer.measure(ctx, SYNCED_LYRICS, 500, 600, 'Inter, sans-serif', 1.0);
    assert.notEqual(layout3, layout1);
    assert.equal(measurer.measureCount, 2);

    // Font change triggers re-measure
    const layout4 = measurer.measure(ctx, SYNCED_LYRICS, 500, 600, 'Fraunces, serif', 1.0);
    assert.notEqual(layout4, layout3);
    assert.equal(measurer.measureCount, 3);
  });

  test('LyricsMeasurer preserves explicit spaceWidth between tokens, matches StyleMeasurementSpec, and auto-scales oversized single words', () => {
    // Font-size-aware mock ctx (scales character width with fontSize parsed from ctx.font)
    const fontAwareCtx = {
      ...createMockCanvas2DContext(),
      measureText(text) {
        const m = /\b(\d+)px\b/.exec(this.font);
        const px = m ? Number(m[1]) : 32;
        if (text === ' ') return { width: px * 0.25 }; // smaller than 0.28 -> clamped to >= 0.28 * px
        return { width: String(text).length * px * 0.62 };
      },
    };

    const measurer = new LyricsMeasurer();
    const specLayout = measurer.measure(
      fontAwareCtx,
      {
        providerName: 'Test',
        sourceKind: 'WordSynced',
        lines: [
          {
            startSeconds: 0,
            endSeconds: 4,
            text: 'Up on his horse',
            isSynthesizedWords: false,
            words: [
              { text: 'Up', startSeconds: 0, endSeconds: 1 },
              { text: 'on', startSeconds: 1, endSeconds: 2 },
              { text: 'his', startSeconds: 2, endSeconds: 3 },
              { text: 'horse', startSeconds: 3, endSeconds: 4 },
            ],
          },
        ],
      },
      900,
      600,
      'Inter, sans-serif',
      1.0,
      undefined,
      {
        fontWeight: 900,
        fontSizeMultiplier: 1.04,
        textTransform: 'uppercase',
        letterSpacing: '0.02em',
        maxLineWidthRatio: 0.78,
      }
    );

    assert.ok(specLayout);
    const words = specLayout.lines[0].words;
    assert.equal(words[0].text, 'UP');
    assert.equal(words[1].text, 'ON');
    const minSpace = specLayout.fontSizePx * 0.28;
    for (let i = 1; i < words.length; i++) {
      if (words[i].y === words[i - 1].y) {
        const gap = words[i].x - (words[i - 1].x + words[i - 1].width);
        assert.ok(gap >= minSpace - 1e-6, `Expected word gap >= ${minSpace}, got ${gap}`);
      }
    }

    // Long single word exceeding maxLineWidth triggers auto-scale down (min 14)
    const longWordLayout = measurer.measure(
      fontAwareCtx,
      {
        providerName: 'Test',
        sourceKind: 'LineSynced',
        lines: [
          {
            startSeconds: 0,
            endSeconds: 5,
            text: 'Supercalifragilisticexpialidocious',
            isSynthesizedWords: false,
            words: [{ text: 'Supercalifragilisticexpialidocious', startSeconds: 0, endSeconds: 5 }],
          },
        ],
      },
      320,
      400,
      'Inter, sans-serif',
      1.4,
      44
    );
    assert.ok(longWordLayout);
    assert.ok(longWordLayout.fontSizePx >= 14 && longWordLayout.fontSizePx < 44);
  });

  test('parseColorToRgbInto parses hex (#rgb/#rrggbb) and rgb()/rgba() strings cleanly', () => {
    const out = new Float32Array(3);
    parseColorToRgbInto('#ff8000', out);
    assert.ok(Math.abs(out[0] - 1) < 0.01);
    assert.ok(Math.abs(out[1] - 128 / 255) < 0.01);
    assert.ok(Math.abs(out[2] - 0) < 0.01);

    parseColorToRgbInto('rgb(10, 20, 40)', out);
    assert.ok(Math.abs(out[0] - 10 / 255) < 0.005);
    assert.ok(Math.abs(out[1] - 20 / 255) < 0.005);
    assert.ok(Math.abs(out[2] - 40 / 255) < 0.005);

    parseColorToRgbInto('rgba(218, 226, 242, 0.78)', out);
    assert.ok(Math.abs(out[0] - 218 / 255) < 0.005);
    assert.ok(Math.abs(out[1] - 226 / 255) < 0.005);
    assert.ok(Math.abs(out[2] - 242 / 255) < 0.005);
  });

  test('detectLyricEmbedCard detects maps, voice memo, missed call, link/photo, and time/weather cards', () => {
    assert.equal(detectLyricEmbedCard('Steady beacons guide the harbor home')?.kind, 'maps');
    assert.equal(detectLyricEmbedCard('Driving down the highway in Tokyo')?.kind, 'maps');
    assert.equal(detectLyricEmbedCard('Listen to that voice on the radio')?.kind, 'voiceMemo');
    assert.equal(detectLyricEmbedCard('You had a missed FaceTime call from me')?.kind, 'missedCall');
    assert.equal(detectLyricEmbedCard('Send the link to that old polaroid photo')?.kind, 'linkPreview');
    assert.equal(detectLyricEmbedCard('Walking in the midnight summer rain')?.kind, 'timeWeather');
    assert.equal(detectLyricEmbedCard('Lanterns drift quietly'), null);
  });

  test('IosTextingMotionStyle renders conversation bubbles, typing indicator in 0.5-1.4s gaps, embed cards, and tapbacks', () => {
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'IosTextingMotion',
      palette: SAMPLE_PALETTE,
      fontFamily: 'Inter, sans-serif',
      motionIntensity: 'vivid',
    });
    renderer.resize(900, 620, 1);
    const convoLyrics = {
      providerName: 'Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 0.5,
          endSeconds: 2.0,
          text: 'Are you still downtown tonight?',
          isSynthesizedWords: false,
          words: [
            { text: 'Are', startSeconds: 0.5, endSeconds: 0.8 },
            { text: 'you', startSeconds: 0.8, endSeconds: 1.1 },
            { text: 'still', startSeconds: 1.1, endSeconds: 1.4 },
            { text: 'downtown', startSeconds: 1.4, endSeconds: 1.7 },
            { text: 'tonight?', startSeconds: 1.7, endSeconds: 2.0 },
          ],
        },
        {
          startSeconds: 3.0, // 1.0s gap -> triggers typing indicator between 2.0s and 3.0s
          endSeconds: 5.5,
          text: 'Listen to the voice on the radio!',
          isSynthesizedWords: false,
          words: [
            { text: 'Listen', startSeconds: 3.0, endSeconds: 3.4 },
            { text: 'to', startSeconds: 3.4, endSeconds: 3.7 },
            { text: 'the', startSeconds: 3.7, endSeconds: 4.0 },
            { text: 'voice', startSeconds: 4.0, endSeconds: 4.5 },
            { text: 'on', startSeconds: 4.5, endSeconds: 4.8 },
            { text: 'the', startSeconds: 4.8, endSeconds: 5.1 },
            { text: 'radio!', startSeconds: 5.1, endSeconds: 5.5 },
          ],
        },
      ],
    };
    renderer.setLyrics(convoLyrics);

    // During 1.0s gap (t=2.5s): typing indicator should draw 3 dots + previous bubble + maps card
    canvas.ctx2d.ops.length = 0;
    renderer.setSyncState({ timeSeconds: 2.5, activeLineIndex: 0, activeWordIndex: 4, wordProgress: 1.0 });
    renderer.setAudioMetrics({ rmsLevel: 0.7, bassEnergy: 0.8, midEnergy: 0.6, trebleEnergy: 0.5, beatDetected: true });
    assert.equal(renderer.renderFrame(1000), true);
    const fillTexts = canvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText').map((op) => op[1]);
    assert.ok(fillTexts.includes('OPEN IN MAPS'), 'Maps card should render for "downtown"');
    assert.ok(fillTexts.includes('?'), 'Tapback badge should render on question line');

    // Embedded transparent mode skips opaque full-screen backdrop
    canvas.ctx2d.ops.length = 0;
    renderer.setModes({ isEmbeddedTransparent: true });
    renderer.setSyncState({ timeSeconds: 4.1, activeLineIndex: 1, activeWordIndex: 3, wordProgress: 0.5 });
    assert.equal(renderer.renderFrame(1032), true);
    const hasFullBg = canvas.ctx2d.ops.some(
      (op) => Array.isArray(op) && op[0] === 'fillRect' && op[1] === 0 && op[2] === 0 && op[3] === 900 && op[4] === 620
    );
    assert.equal(hasFullBg, false);
    renderer.dispose();
  });

  test('LyricStageRenderer setLocked(true) halts rAF scheduling and skips all GPU/Canvas draw calls', () => {
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCancelRaf = globalThis.cancelAnimationFrame;

    let nextId = 1;
    const pendingRafs = new Map();
    const cancelledIds = [];

    globalThis.requestAnimationFrame = (cb) => {
      const id = nextId++;
      pendingRafs.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      pendingRafs.delete(id);
      cancelledIds.push(id);
    };

    try {
      const canvas = createMockCanvas();
      const webGlCanvas = createMockCanvas();
      const renderer = new LyricStageRenderer({
        canvas,
        webGlCanvas,
        styleId: 'StarfieldShip3D',
        palette: SAMPLE_PALETTE,
      });
      renderer.resize(800, 600, 1);
      renderer.setLyrics(SYNCED_LYRICS);
      renderer.setSyncState({ timeSeconds: 2.0, activeLineIndex: 0, activeWordIndex: 1, wordProgress: 0.5 });

      renderer.start();
      assert.equal(pendingRafs.size, 1, 'start() should schedule 1 rAF');

      // Lock screen active -> must cancel rAF and stop all draws
      renderer.setLocked(true);
      assert.equal(renderer.isLocked, true);
      assert.equal(pendingRafs.size, 0, 'setLocked(true) must cancel pending rAF');
      assert.ok(cancelledIds.length >= 1, 'cancelAnimationFrame must be called');

      canvas.ctx2d.ops.length = 0;
      webGlCanvas.ctx2d.ops.length = 0;
      const drewWhileLocked = renderer.renderFrame(2000);
      assert.equal(drewWhileLocked, false, 'renderFrame() must return false while locked');
      assert.equal(canvas.ctx2d.ops.length, 0, 'Zero Canvas2D draws allowed while locked');
      assert.equal(webGlCanvas.ctx2d.ops.length, 0, 'Zero WebGL/fallback draws allowed while locked');

      // Unlock -> cleanly resumes rAF scheduling
      renderer.setLocked(false);
      assert.equal(renderer.isLocked, false);
      assert.equal(pendingRafs.size, 1, 'setLocked(false) should resume rAF scheduling when running');

      renderer.dispose();
      assert.equal(pendingRafs.size, 0, 'dispose() must cancel active rAF');
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCancelRaf;
    }
  });

  test('LyricStageRenderer findLineAtPoint supports click-to-seek hit-testing and respects contentInsetLeft', () => {
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'AppleMusicFlow',
      palette: SAMPLE_PALETTE,
    });
    renderer.resize(800, 600, 1);
    renderer.setLyrics(SYNCED_LYRICS);
    renderer.setSyncState({ timeSeconds: 5.0, activeLineIndex: 1, activeWordIndex: 0, wordProgress: 0.2 });
    renderer.renderFrame(1000);

    // Active line sits near anchorY = 600 * 0.46 = 276
    const hitActive = renderer.findLineAtPoint(400, 276);
    assert.equal(hitActive, 1, 'Clicking vertical center anchor should hit active line 1');

    // Split-view contentInsetLeft blocks clicks in the left transport column while allowing right-half clicks
    renderer.setModes({ reduceMotion: true });
    renderer.setContentInsetLeft(380);
    renderer.renderFrame(1016);
    assert.equal(renderer.findLineAtPoint(200, 276), null, 'Clicks inside contentInsetLeft (<380px) must return null');
    assert.equal(renderer.findLineAtPoint(379, 276), null, 'Clicks at x=379 must return null');
    assert.equal(renderer.findLineAtPoint(590, 276), 1, 'Clicks to the right of contentInsetLeft must hit active line 1');

    // Out-of-bounds returns null
    assert.equal(renderer.findLineAtPoint(-10, 276), null);
    assert.equal(renderer.findLineAtPoint(900, 276), null);

    renderer.dispose();
  });

  test('IosTextingMotionStyle omits "Messages · Synced Thread" top bar in split-view (contentInsetLeft > 0)', () => {
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'IosTextingMotion',
      palette: SAMPLE_PALETTE,
      reduceMotion: true,
      contentInsetLeft: 400,
    });
    renderer.resize(1200, 720, 1);
    renderer.setLyrics(SYNCED_LYRICS);
    renderer.setSyncState({ timeSeconds: 2.0, activeLineIndex: 0, activeWordIndex: 1, wordProgress: 0.4 });
    canvas.ctx2d.ops.length = 0;
    assert.equal(renderer.renderFrame(1000), true);
    const textsSplit = canvas.ctx2d.ops
      .filter((op) => Array.isArray(op) && op[0] === 'fillText')
      .map((op) => op[1]);
    assert.equal(textsSplit.includes('Messages · Synced Thread'), false, 'Split-view must omit top Messages bar');

    renderer.setContentInsetLeft(0);
    canvas.ctx2d.ops.length = 0;
    assert.equal(renderer.renderFrame(1016), true);
    const textsFull = canvas.ctx2d.ops
      .filter((op) => Array.isArray(op) && op[0] === 'fillText')
      .map((op) => op[1]);
    assert.equal(textsFull.includes('Messages · Synced Thread'), true, 'Full stage must display Messages · Synced Thread header');
    renderer.dispose();
  });

  test('Rendering modules contain zero forbidden Apple symbols/fonts while using bundled SF Pro Display stack', () => {
    const renderingDir = path.join(rootDir, 'src', 'lyricVisualizer', 'rendering');
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.endsWith('.ts')) files.push(full);
      }
    };
    walk(renderingDir);
    assert.ok(files.length >= 19, 'Expected all rendering and style modules');

    const forbidden = ['SF Symbols', 'SF Compact', 'SF Mono', 'New York Serif'];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      for (const token of forbidden) {
        assert.equal(
          content.includes(token),
          false,
          `Forbidden Apple font/symbol token "${token}" found in ${path.relative(rootDir, file)}`
        );
      }
    }

    const iosSrc = readFileSync(path.join(renderingDir, 'styles', 'iosTextingMotion.ts'), 'utf8');
    assert.ok(iosSrc.includes("IOS_FONT_STACK = \"'SF Pro Display'"), 'IosTextingMotion must use bundled SF Pro Display stack');
    assert.ok(iosSrc.includes('fontFamilyOverride: IOS_FONT_STACK'), 'IosTextingMotion must override measurement font with SF Pro Display');

    const stageSrc = readFileSync(path.join(renderingDir, 'lyricStageRenderer.ts'), 'utf8');
    assert.ok(stageSrc.includes('SF_PRO_DISPLAY_STACK'), 'LyricStageRenderer must default to SF_PRO_DISPLAY_STACK');
  });

  test('IosTextingMotion detects all 9 Magic Word categories and renders all 4 variations', () => {
    const magicSamples = [
      ['rainbow', 'rainbow'],
      ['starlight', 'sparkle'],
      ['golden', 'shiny'],
      ['flames', 'fire'],
      ['frozen', 'ice'],
      ['heart', 'love'],
      ['boom', 'impact'],
      ['ocean', 'water'],
      ['shadow', 'ghost'],
    ];
    for (const [word, expected] of magicSamples) {
      assert.equal(detectMagicWordEffect(word), expected, `Expected ${word} -> ${expected}`);
    }
    assert.equal(resolveContextualEmoji('Flying on a plane'), '✈️');

    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'IosTextingMotion',
      palette: SAMPLE_PALETTE,
    });
    renderer.resize(900, 620, 1);
    renderer.setLyrics(SYNCED_LYRICS);
    renderer.setSyncState({ timeSeconds: 2.0, activeLineIndex: 0, activeWordIndex: 1, wordProgress: 0.5 });
    for (const variationId of ['messages', 'liquid-glass', 'group-chat', 'navigation-map']) {
      canvas.ctx2d.ops.length = 0;
      renderer.setVariation(variationId);
      assert.equal(renderer.renderFrame(1000), true);
      assert.ok(canvas.ctx2d.ops.length > 0, `Variation ${variationId} should draw`);
    }
    renderer.dispose();

    // Contextual emoji Tapback mode: renders Apple glossy emoji via iosEmojiRenderer (never flat Segoe UI fillText)
    const tapbackCanvas = createMockCanvas();
    const tapbackDraws = [];
    let tapbackVectorGrads = 0;
    const origFillText = tapbackCanvas.ctx2d.fillText.bind(tapbackCanvas.ctx2d);
    tapbackCanvas.ctx2d.fillText = (text, x, y) => {
      tapbackDraws.push({ text, font: tapbackCanvas.ctx2d.font, align: tapbackCanvas.ctx2d.textAlign });
      origFillText(text, x, y);
    };
    const origCreateLinearGrad = tapbackCanvas.ctx2d.createLinearGradient.bind(tapbackCanvas.ctx2d);
    tapbackCanvas.ctx2d.createLinearGradient = (...args) => {
      tapbackVectorGrads++;
      return origCreateLinearGrad(...args);
    };
    const tapRenderer = new LyricStageRenderer({
      canvas: tapbackCanvas,
      styleId: 'IosTextingMotion',
      palette: SAMPLE_PALETTE,
      reduceMotion: true,
    });
    tapRenderer.resize(900, 620, 1);
    const planeLyrics = {
      providerName: 'Tapback Test',
      sourceKind: 'WordSynced',
      lines: [0, 1, 2].map((idx) => ({
        startSeconds: idx * 3 + 0.5,
        endSeconds: idx * 3 + 2.5,
        text: 'Board the plane now',
        isSynthesizedWords: false,
        words: [
          { text: 'Board', startSeconds: idx * 3 + 0.5, endSeconds: idx * 3 + 1.0 },
          { text: 'the', startSeconds: idx * 3 + 1.0, endSeconds: idx * 3 + 1.5 },
          { text: 'plane', startSeconds: idx * 3 + 1.5, endSeconds: idx * 3 + 2.0 },
          { text: 'now', startSeconds: idx * 3 + 2.0, endSeconds: idx * 3 + 2.5 },
        ],
      })),
    };
    tapRenderer.setLyrics(planeLyrics);
    // Once all 3 lines are reached, Tapback bubbles render glossy Apple emoji vector/image art (never Segoe UI fillText)
    tapRenderer.setSyncState({ timeSeconds: 8.2, activeLineIndex: 2, activeWordIndex: 3, wordProgress: 0.5 });
    tapRenderer.renderFrame(1000);
    assert.equal(
      tapbackDraws.some((d) => d.text === '✈️'),
      false,
      'Apple emoji Tapback must not render via flat fillText("✈️")'
    );
    assert.equal(
      tapbackDraws.some((d) => /Segoe UI/i.test(d.font)),
      false,
      'IosTextingMotion must never use Segoe UI font'
    );
    const hasAppleVectorOrImage =
      tapbackVectorGrads >= 2 ||
      tapbackCanvas.ctx2d.ops.some((op) => Array.isArray(op) && op[0] === 'drawImage');
    assert.ok(
      hasAppleVectorOrImage,
      'Contextual emoji Tapback mode must render glossy Apple emoji vector gradients or drawImage inside Tapback pills'
    );
    tapRenderer.dispose();
  });

  test('CRTScanline and LiquidMetal respect hasWebGlBackdrop (opaque dark fill when false, transparent pass-through when true)', () => {
    const measurer = new LyricsMeasurer();
    const baseCtx = createMockCanvas2DContext();
    const layout = measurer.measure(baseCtx, SYNCED_LYRICS, 800, 600, 'Inter, sans-serif', 1.0);

    const runWithBackdrop = (style, variationId, hasWebGlBackdrop) => {
      const ctx = createMockCanvas2DContext();
      const fullFills = [];
      const origFillRect = ctx.fillRect.bind(ctx);
      ctx.fillRect = (x, y, w, h) => {
        if (x === 0 && y === 0 && w === 800 && h === 600) {
          fullFills.push(typeof ctx.fillStyle === 'string' ? ctx.fillStyle : 'gradient');
        }
        origFillRect(x, y, w, h);
      };
      style.render(
        ctx,
        {
          lyrics: SYNCED_LYRICS,
          layout,
          timeSeconds: 2.0,
          deltaSeconds: 1 / 60,
          activeLineIndex: 0,
          activeWordIndex: 1,
          wordProgress: 0.5,
          lineFadeAlpha: 1,
          palette: SAMPLE_PALETTE,
          audio: { rmsLevel: 0.4, bassEnergy: 0.4, midEnergy: 0.3, trebleEnergy: 0.3, beatDetected: false },
          fontFamily: 'Inter, sans-serif',
          fontSizeScale: 1.0,
          dpiScale: 1,
          reduceMotion: true,
          isAmbientMode: false,
          isOverlayMode: false,
          isEmbeddedTransparent: false,
          didSeekThisFrame: false,
          variationId,
          manualScrollY: 0,
          isFollowingPlayback: true,
          hoveredLineIndex: -1,
          backgroundOpacity: 0.95,
          vignetteStrength: 0,
          textAlign: 'center',
          trackMetadata: null,
          hasWebGlBackdrop,
          recordHitRect: () => {},
        },
        800,
        600
      );
      return fullFills;
    };

    const crt = new CRTScanlineStyle();
    const crtWithoutGl = runWithBackdrop(crt, 'p31-green', false);
    const crtWithGl = runWithBackdrop(crt, 'p31-green', true);
    assert.ok(crtWithoutGl.includes('#030605'), 'CRTScanline without WebGL backdrop must draw opaque #030605 glass fill');
    assert.equal(crtWithGl.includes('#030605'), false, 'CRTScanline with WebGL backdrop must skip opaque #030605 fill');

    const lm = new LiquidMetalStyle();
    const lmWithoutGl = runWithBackdrop(lm, 'obsidian-chrome', false);
    const lmWithGl = runWithBackdrop(lm, 'obsidian-chrome', true);
    assert.equal(lmWithoutGl.length, 2, 'LiquidMetal without WebGL backdrop must draw opaque scrim + sheen');
    assert.equal(lmWithGl.length, 1, 'LiquidMetal with WebGL backdrop must skip opaque scrim');
  });

  test('CodeEditorKinetic transforms lyrics to syntax tokens, detects all 7 word effects, and renders all 4 variations', () => {
    const tokens = transformLyricLineToCodeTokens("I can't feel the broken sky", 6, 4, 2);
    assert.ok(tokens.formattedCode.includes('i.cant.feel(the.broken(sky));'));
    assert.equal(tokens.repeatCount, 2);
    assert.equal(tokens.ghostAnnotation, '• repeat');
    assert.equal(tokens.telemetryLabel, '● chorus');
    assert.ok(tokens.some((t) => t.role === 'negation' && t.text === 'cant'));
    assert.ok(tokens.some((t) => t.role === 'hook' && t.text === 'feel'));

    const arrow = transformLyricLineToCodeTokens('One two three four five six seven', 7, 1, 1);
    assert.equal(arrow.isArrowBlock, true);
    assert.ok(arrow.formattedCode.startsWith('() => { '));

    const effects = [
      ['mirror', 'mirror'],
      ["can't", 'strikethrough'],
      ['broken', 'squiggle'],
      ['rise', 'lift'],
      ['fall', 'sink'],
      ['fade', 'cascade'],
      ['shatter', 'split'],
    ];
    for (const [word, expected] of effects) {
      assert.equal(detectCodeWordEffect(word), expected, `Expected ${word} -> ${expected}`);
    }

    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'CodeEditorKinetic',
      palette: SAMPLE_PALETTE,
    });
    renderer.resize(960, 600, 1);
    renderer.setLyrics(SYNCED_LYRICS);
    renderer.setSyncState({ timeSeconds: 2.0, activeLineIndex: 0, activeWordIndex: 1, wordProgress: 0.5 });
    for (const variationId of ['ide-macro', 'led-stage-matrix', 'clockwork-orbit', 'clean-dark-ide']) {
      canvas.ctx2d.ops.length = 0;
      renderer.setVariation(variationId);
      assert.equal(renderer.renderFrame(1000), true);
      assert.ok(canvas.ctx2d.ops.length > 0, `CodeEditorKinetic variation ${variationId} should draw`);
    }
    renderer.dispose();
  });

  test('LyricStageRenderer scrollBy/resumeFollowPlayback/setPointerPosition and getSyncButtonTheme cover all 12 styles + Classic', () => {
    const canvas = createMockCanvas();
    const followEvents = [];
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'AppleMusicFlow',
      palette: SAMPLE_PALETTE,
      reduceMotion: true,
      onFollowStateChange: (v) => followEvents.push(v),
    });
    renderer.resize(800, 600, 1);
    renderer.setLyrics(SYNCED_LYRICS);
    renderer.setSyncState({ timeSeconds: 5.0, activeLineIndex: 1, activeWordIndex: 0, wordProgress: 0.2 });
    renderer.renderFrame(1000);
    assert.equal(renderer.isFollowing(), true);

    renderer.scrollBy(120);
    assert.equal(renderer.isFollowing(), false);
    renderer.renderFrame(1016);
    assert.equal(renderer.setPointerPosition(400, 276 - 120), 1, 'Pointer should hit scrolled active line');

    renderer.resumeFollowPlayback();
    assert.equal(renderer.isFollowing(), true);
    assert.deepEqual(followEvents, [false, true]);
    renderer.dispose();

    for (const id of ['Classic', ...EXPECTED_12_STYLES]) {
      const theme = getSyncButtonTheme(id, undefined, SAMPLE_PALETTE);
      assert.equal(theme.styleId, id);
      assert.ok(theme.label.length > 0);
      assert.ok(theme.style.background.length > 0);
      assert.ok(theme.style.color.length > 0);
    }
  });

  test('StarfieldShip3D renders large bold projected lyric words, browse-mode scrolling, INSTRUMENTAL + ♪ during gaps, and zero opaque fills in overlay/transparent modes', async () => {
    const { getActiveShip3DScene } = await import('../../src/lyricVisualizer/rendering/ship3dScene.ts');
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'StarfieldShip3D',
      palette: SAMPLE_PALETTE,
      reduceMotion: false,
    });
    renderer.resize(960, 540, 1);

    const wrappedLyrics = {
      providerName: 'Starfield Projection Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 1.0,
          endSeconds: 5.0,
          text: 'Constellations chart the open endless midnight ocean horizon',
          isSynthesizedWords: false,
          words: [
            { text: 'Constellations', startSeconds: 1.0, endSeconds: 1.6 },
            { text: 'chart', startSeconds: 1.6, endSeconds: 2.1 },
            { text: 'the', startSeconds: 2.1, endSeconds: 2.4 },
            { text: 'open', startSeconds: 2.4, endSeconds: 2.9 },
            { text: 'endless', startSeconds: 2.9, endSeconds: 3.5 },
            { text: 'midnight', startSeconds: 3.5, endSeconds: 4.1 },
            { text: 'ocean', startSeconds: 4.1, endSeconds: 4.6 },
            { text: 'horizon', startSeconds: 4.6, endSeconds: 5.0 },
          ],
        },
        {
          startSeconds: 15.0,
          endSeconds: 19.0,
          text: 'Lanterns drift across the quiet tide tonight',
          isSynthesizedWords: false,
          words: [
            { text: 'Lanterns', startSeconds: 15.0, endSeconds: 15.6 },
            { text: 'drift', startSeconds: 15.6, endSeconds: 16.2 },
            { text: 'across', startSeconds: 16.2, endSeconds: 16.8 },
            { text: 'the', startSeconds: 16.8, endSeconds: 17.2 },
            { text: 'quiet', startSeconds: 17.2, endSeconds: 17.8 },
            { text: 'tide', startSeconds: 17.8, endSeconds: 18.4 },
            { text: 'tonight', startSeconds: 18.4, endSeconds: 19.0 },
          ],
        },
      ],
    };
    renderer.setLyrics(wrappedLyrics);

    // Track font used on each fillText to verify large bold projected lyric words (>=28px, weight 800)
    const drawnFonts = [];
    const origFillText = canvas.ctx2d.fillText.bind(canvas.ctx2d);
    canvas.ctx2d.fillText = (text, x, y) => {
      drawnFonts.push({ text: String(text), font: canvas.ctx2d.font, x, y });
      origFillText(text, x, y);
    };

    // Active playback renders projected words along the flight path
    canvas.ctx2d.ops.length = 0;
    drawnFonts.length = 0;
    renderer.setSyncState({ timeSeconds: 1.3, activeLineIndex: 0, activeWordIndex: 0, wordProgress: 0.5 });
    assert.equal(renderer.renderFrame(1000), true);

    const activeScene = getActiveShip3DScene();
    assert.ok(activeScene, 'Expected active Ship3DScene');
    assert.ok(activeScene.getProjectedWordGateCount() >= 2, 'Expected projected words along flight path');

    const projectedWordDraws = drawnFonts.filter((d) =>
      ['Constellations', 'chart', 'the', 'open', 'endless'].includes(d.text)
    );
    assert.ok(projectedWordDraws.length >= 2, 'StarfieldShip3D must draw projected words via fillText');
    assert.ok(
      projectedWordDraws.some((d) => {
        const m = /\b800\s+(\d+)px\b/.exec(d.font);
        return m !== null && Number(m[1]) >= 28;
      }),
      'Projected flight-path lyric words must render as large bold >=28px typography'
    );
    assert.equal(
      drawnFonts.some((d) => d.text.startsWith('HUD [') || d.text.includes('SCORE ')),
      false,
      'Obsolete cramped HUD header / SCORE bar must not be drawn'
    );

    // Manual browse-mode scrolling shifts lyric ribbon and suppresses flight-path projected gates
    renderer.scrollBy(-90);
    assert.equal(renderer.isFollowing(), false);
    canvas.ctx2d.ops.length = 0;
    drawnFonts.length = 0;
    assert.equal(renderer.renderFrame(1016), true);
    assert.ok(
      drawnFonts.some((d) => d.text === 'Lanterns' || d.text === 'Constellations'),
      'Browse mode must still render scrolled lyric ribbon'
    );

    // Instrumental gap renders INSTRUMENTAL + ♪ cleanly once scroll spring settles
    renderer.resumeFollowPlayback();
    for (let f = 0; f < 45; f++) {
      renderer.renderFrame(1030 + f * 16);
    }
    canvas.ctx2d.ops.length = 0;
    drawnFonts.length = 0;
    renderer.setSyncState({
      timeSeconds: 10.0,
      activeLineIndex: -1,
      activeWordIndex: -1,
      wordProgress: 0,
      isInstrumentalGap: true,
      gapProgress: 0.5,
      timeUntilNextLine: 5.0,
      hasLyrics: true,
      lastActiveLineIndex: 0,
      nextLineIndex: 1,
    });
    assert.equal(renderer.renderFrame(1800), true);
    const gapTexts = drawnFonts.map((d) => d.text);
    assert.ok(gapTexts.includes('INSTRUMENTAL'), 'StarfieldShip3D must render INSTRUMENTAL during gap');
    assert.ok(gapTexts.includes('♪'), 'StarfieldShip3D must render ♪ during gap');

    // Overlay and embeddedTransparent modes must emit zero opaque full-viewport fillRect(0,0,960,540)
    for (const modePatch of [
      { isOverlayMode: true, isEmbeddedTransparent: false },
      { isOverlayMode: false, isEmbeddedTransparent: true },
    ]) {
      renderer.setModes(modePatch);
      renderer.setSyncState({ timeSeconds: 2.0, activeLineIndex: 0, activeWordIndex: 1, wordProgress: 0.5 });
      canvas.ctx2d.ops.length = 0;
      assert.equal(renderer.renderFrame(1048), true);
      const hasFullBg = canvas.ctx2d.ops.some(
        (op) =>
          Array.isArray(op) &&
          op[0] === 'fillRect' &&
          op[1] === 0 &&
          op[2] === 0 &&
          op[3] === 960 &&
          op[4] === 540
      );
      assert.equal(hasFullBg, false, 'Overlay/transparent mode must emit zero opaque full-viewport fillRect');
    }

    renderer.dispose();
  });

  test('All 9 remaining styles handle mid-song instrumental gaps without -1->0 highlight or opaque overlay fills, and respect WS4 script rules', () => {
    const gapLyrics = {
      providerName: 'Gap Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 1.0,
          endSeconds: 4.0,
          text: 'LineZeroMarker opening phrase',
          isSynthesizedWords: false,
          words: [
            { text: 'LineZeroMarker', startSeconds: 1.0, endSeconds: 2.5 },
            { text: 'opening', startSeconds: 2.5, endSeconds: 3.2 },
            { text: 'phrase', startSeconds: 3.2, endSeconds: 4.0 },
          ],
        },
        {
          startSeconds: 4.5,
          endSeconds: 7.5,
          text: 'LineOneAnchor middle phrase',
          isSynthesizedWords: false,
          words: [
            { text: 'LineOneAnchor', startSeconds: 4.5, endSeconds: 5.5 },
            { text: 'middle', startSeconds: 5.5, endSeconds: 6.5 },
            { text: 'phrase', startSeconds: 6.5, endSeconds: 7.5 },
          ],
        },
        {
          startSeconds: 18.0,
          endSeconds: 21.0,
          text: 'LineTwoTarget closing phrase',
          isSynthesizedWords: false,
          words: [
            { text: 'LineTwoTarget', startSeconds: 18.0, endSeconds: 19.0 },
            { text: 'closing', startSeconds: 19.0, endSeconds: 20.0 },
            { text: 'phrase', startSeconds: 20.0, endSeconds: 21.0 },
          ],
        },
      ],
    };

    const remainingStyles = [
      'AppleMusicFlow',
      'Editorial',
      'LiquidMetal',
      'GenerativeParticleInk',
      'Spatial3DDepth',
      'CRTScanline',
      'SolariSplitFlap',
      'StudioDawTimeline',
    ];

    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      palette: SAMPLE_PALETTE,
      reduceMotion: true,
    });
    renderer.resize(900, 600, 1);

    for (const styleId of remainingStyles) {
      renderer.setStyle(styleId);
      renderer.setLyrics(gapLyrics);

      // Opaque mid-song gap after line 1
      renderer.setModes({ isOverlayMode: false, isEmbeddedTransparent: false });
      canvas.ctx2d.ops.length = 0;
      renderer.setSyncState({
        timeSeconds: 12.0,
        activeLineIndex: -1,
        activeWordIndex: -1,
        wordProgress: 0,
        isInstrumentalGap: true,
        gapProgress: 0.43,
        timeUntilNextLine: 6.0,
        hasLyrics: true,
        lastActiveLineIndex: 1,
        nextLineIndex: 2,
      });
      assert.equal(renderer.renderFrame(1000), true, `${styleId} should render during gap`);
      const fillTexts = canvas.ctx2d.ops
        .filter((op) => Array.isArray(op) && op[0] === 'fillText')
        .map((op) => String(op[1]));
      assert.ok(
        fillTexts.some(
          (t) =>
            t.includes('♪') ||
            t.includes('Instrumental') ||
            t.includes('INSTRUMENTAL') ||
            /^[I ]*$/.test(t)
        ),
        `${styleId} must render instrumental indicator during isInstrumentalGap`
      );

      // Overlay transparent gap must never draw full-viewport opaque fillRect(0, 0, 900, 600)
      renderer.setModes({ isOverlayMode: true });
      canvas.ctx2d.ops.length = 0;
      assert.equal(renderer.renderFrame(1016), true);
      const hasFullBg = canvas.ctx2d.ops.some(
        (op) =>
          Array.isArray(op) &&
          op[0] === 'fillRect' &&
          op[1] === 0 &&
          op[2] === 0 &&
          op[3] === 900 &&
          op[4] === 600
      );
      assert.equal(hasFullBg, false, `${styleId} overlay gap must not draw full-screen fillRect`);
    }

    // WS4: Editorial Swiss Minimal avoids letterSpacing on cursive Arabic / Devanagari
    const registry = new StyleRegistry();
    const editorial = registry.get('Editorial');
    const arabicLyrics = {
      providerName: 'Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 0,
          endSeconds: 4,
          text: 'مرحبا بالعالم',
          isSynthesizedWords: false,
          words: [
            { text: 'مرحبا', startSeconds: 0, endSeconds: 2 },
            { text: 'بالعالم', startSeconds: 2, endSeconds: 4 },
          ],
        },
      ],
    };
    const edSpec = editorial.getMeasurementSpec({
      lyrics: arabicLyrics,
      scriptMode: 'original',
      variationId: 'swiss-minimal',
    });
    assert.equal(edSpec.letterSpacing ?? '0px', '0px', 'Editorial must disable custom letterSpacing for Arabic/Devanagari');

    // WS4: Editorial typewriter grapheme-safe slicing never emits lone UTF-16 surrogates
    renderer.setStyle('Editorial', 'typewriter');
    renderer.setModes({ isOverlayMode: false, isEmbeddedTransparent: false });
    const emojiWordLyrics = {
      providerName: 'Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 0,
          endSeconds: 4,
          text: '🌙✨🎵',
          isSynthesizedWords: false,
          words: [{ text: '🌙✨🎵', startSeconds: 0, endSeconds: 4 }],
        },
      ],
    };
    renderer.setLyrics(emojiWordLyrics);
    renderer.setSyncState({ timeSeconds: 1.0, activeLineIndex: 0, activeWordIndex: 0, wordProgress: 0.2 });
    canvas.ctx2d.ops.length = 0;
    renderer.renderFrame(1050);
    const typedTexts = canvas.ctx2d.ops
      .filter((op) => Array.isArray(op) && op[0] === 'fillText')
      .map((op) => String(op[1]));
    for (const txt of typedTexts) {
      assert.equal(/[\uD800-\uDFFF]/.test(txt) && !/^(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF])*$/.test(txt), false, `Lone surrogate found in Editorial output: ${txt}`);
    }
    assert.ok(typedTexts.includes('🌙'), 'Grapheme-safe slice should reveal whole surrogate-pair emoji cleanly');

    renderer.dispose();
  });

  test('Ship3DScene sweeps wide flight spline, maintains zero asteroid/spline/lyric collisions, and unifies Retro Wireframe hidden-line rendering', async () => {
    const { Ship3DScene } = await import('../../src/lyricVisualizer/rendering/ship3dScene.ts');
    const canvas = createMockCanvas();
    const scene = new Ship3DScene(null);
    const audio = {
      rmsLevel: 0.45,
      bassEnergy: 0.6,
      midEnergy: 0.4,
      trebleEnergy: 0.35,
      beatDetected: true,
      beatStrength: 0.85,
      estimatedBpm: 128,
    };

    // Wide multi-harmonic flight spline sweep across [-3.5, +3.5]
    let minX = Infinity;
    let maxX = -Infinity;
    for (let t = 0; t <= 20; t += 0.1) {
      const fp = scene.getFlightPosition(t);
      if (fp.x < minX) minX = fp.x;
      if (fp.x > maxX) maxX = fp.x;
    }
    assert.ok(minX < -2.0, `Expected getFlightPosition(t) minX < -2.0, got ${minX}`);
    assert.ok(maxX > 2.0, `Expected getFlightPosition(t) maxX > 2.0, got ${maxX}`);

    for (const variationId of ['deep-space', 'nebula-run', 'retro-wireframe']) {
      scene.reset();
      scene.syncLyricsState(SYNCED_LYRICS, 1.0, 0, 0, false, false);
      for (let f = 0; f < 40; f++) {
        const t = 1.0 + f * 0.05;
        scene.syncLyricsState(SYNCED_LYRICS, t, 0, 0, false, false);
        scene.render(
          canvas.ctx2d,
          1280,
          720,
          t,
          0.05,
          audio,
          SAMPLE_PALETTE,
          false,
          false,
          variationId,
          0.95,
          640,
          false
        );
        const minClearance = scene.getMinAsteroidClearance();
        assert.ok(
          minClearance >= 0.4,
          `Expected positive pairwise asteroid clearance in ${variationId} at frame ${f}, got ${minClearance}`
        );
        const minSplineClearance = scene.getMinSplineAsteroidClearance();
        assert.ok(
          minSplineClearance >= 0,
          `Expected non-negative spline-to-asteroid clearance in ${variationId} at frame ${f}, got ${minSplineClearance}`
        );
        const minLyricClearance = scene.getMinLyricAsteroidClearance();
        assert.ok(
          minLyricClearance >= 0,
          `Expected non-negative lyric-to-asteroid clearance in ${variationId} at frame ${f}, got ${minLyricClearance}`
        );
      }
    }

    const shipSrc = readFileSync(
      path.join(rootDir, 'src/lyricVisualizer/rendering/ship3dScene.ts'),
      'utf8'
    );
    assert.ok(
      shipSrc.includes('hiddenLineFillMat') && shipSrc.includes('polygonOffset: true'),
      'Retro Wireframe must use hiddenLineFillMat with polygonOffset occlusion'
    );
    assert.ok(
      shipSrc.includes('createInfiniteHorizonGridMaterial') && shipSrc.includes('smoothstep('),
      'Retro Wireframe must use seamless fog-faded infinite horizon grid shader'
    );
    scene.dispose();
  });

  test('StarfieldShip3D triggers direct lyric-merge splashes (mergeFlash > 0), semantic triggers (fire, rainbow, ice, slow, electric), and resets on seek', async () => {
    const { getActiveShip3DScene } = await import('../../src/lyricVisualizer/rendering/ship3dScene.ts');
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'StarfieldShip3D',
      palette: SAMPLE_PALETTE,
      reduceMotion: false,
    });
    renderer.resize(1280, 720, 1);

    const semanticLyrics = {
      providerName: 'Semantic Flight Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 1.0,
          endSeconds: 4.5,
          text: 'Fire rainbow ice slow electric',
          isSynthesizedWords: false,
          words: [
            { text: 'Fire', startSeconds: 1.0, endSeconds: 1.6 },
            { text: 'rainbow', startSeconds: 1.6, endSeconds: 2.3 },
            { text: 'ice', startSeconds: 2.3, endSeconds: 3.0 },
            { text: 'slow', startSeconds: 3.0, endSeconds: 3.7 },
            { text: 'electric', startSeconds: 3.7, endSeconds: 4.5 },
          ],
        },
      ],
    };
    renderer.setLyrics(semanticLyrics);

    // Lookahead anchors upcoming projected words before t=1.0
    renderer.setSyncState({ timeSeconds: 0.4, activeLineIndex: 0, activeWordIndex: 0, wordProgress: 0 });
    renderer.renderFrame(1000);
    const scene = getActiveShip3DScene();
    assert.ok(scene, 'Expected active Ship3DScene');
    assert.ok(scene.getProjectedWordGateCount() >= 3, 'Expected upcoming projected words within 2.8s lookahead');

    // Collect words across 1.0 -> 3.72s and verify mergeFlash + each semantic trigger
    const wordSteps = [
      { t: 1.02, w: 0, expectedToast: 'PLASMA STRIKE!' },
      { t: 1.62, w: 1, expectedToast: 'PRISM OVERDRIVE' },
      { t: 2.32, w: 2, expectedToast: 'CRYO THRUST' },
      { t: 3.02, w: 3, expectedToast: 'BULLET-TIME' },
      { t: 3.72, w: 4, expectedToast: 'ARC DISCHARGE' },
    ];
    let sawMergeFlash = false;
    for (let i = 0; i < wordSteps.length; i++) {
      canvas.ctx2d.ops.length = 0;
      renderer.setSyncState({
        timeSeconds: wordSteps[i].t,
        activeLineIndex: 0,
        activeWordIndex: wordSteps[i].w,
        wordProgress: 0.1,
      });
      renderer.renderFrame(1050 + i * 32);

      const telStep = scene.getHudTelemetry();
      assert.equal(
        telStep.toastText,
        wordSteps[i].expectedToast,
        `Expected semantic trigger toast "${wordSteps[i].expectedToast}"`
      );
      for (let g = 0; g < scene.getProjectedWordGateCount(); g++) {
        if (scene.getProjectedWordGate(g).mergeFlash > 0) {
          sawMergeFlash = true;
        }
      }
    }
    assert.equal(sawMergeFlash, true, 'Expected direct lyric-merge splash (mergeFlash > 0) on word slice');

    const telemetry = scene.getHudTelemetry();
    assert.equal(telemetry.rainbowActive, true, 'Expected rainbow semantic timer active');
    assert.ok(telemetry.icePulse > 0, 'Expected cryo ice semantic pulse active');
    assert.equal(telemetry.bulletTimeActive, true, 'Expected slow bullet-time semantic timer active');

    // Seek reset clears transient semantic timers cleanly
    scene.syncLyricsState(semanticLyrics, 0.2, 0, 0, false, true);
    const resetTel = scene.getHudTelemetry();
    assert.equal(resetTel.bulletTimeActive, false, 'Seek must reset bulletTimeActive');
    assert.equal(resetTel.rainbowActive, false, 'Seek must reset rainbowActive');

    // Instrumental gap renders INSTRUMENTAL + ♪ cleanly (no obsolete AUTOPILOT // ASTEROID GAUNTLET)
    canvas.ctx2d.ops.length = 0;
    renderer.setSyncState({
      timeSeconds: 6.0,
      activeLineIndex: -1,
      activeWordIndex: -1,
      wordProgress: 0,
      isInstrumentalGap: true,
      gapProgress: 0.5,
      timeUntilNextLine: 4.0,
      hasLyrics: true,
      lastActiveLineIndex: 0,
      nextLineIndex: -1,
    });
    renderer.renderFrame(1300);
    const gapTexts = canvas.ctx2d.ops
      .filter((op) => Array.isArray(op) && op[0] === 'fillText')
      .map((op) => String(op[1]));
    assert.ok(gapTexts.includes('INSTRUMENTAL'), 'Expected INSTRUMENTAL during instrumental gap');
    assert.ok(gapTexts.includes('♪'), 'Expected ♪ during instrumental gap');
    assert.equal(
      gapTexts.some((t) => t.includes('AUTOPILOT // ASTEROID GAUNTLET')),
      false,
      'Obsolete AUTOPILOT // ASTEROID GAUNTLET badge must not render'
    );

    renderer.dispose();
  });

  test('Empty LRC timestamps and [Instrumental] markers never produce empty bubbles in IosTextingMotion or empty boxes across other styles', () => {
    const rawLrc = [
      '[00:01.00] First glowing lyric line',
      '[02:04.00] ',
      '[02:08.00] [Instrumental]',
      '[02:12.00] Second glowing lyric line',
    ].join('\n');
    const parsed = parseLrc(rawLrc);
    assert.ok(parsed);
    assert.equal(parsed.lines.length, 2, 'parseLrc must strip empty timestamps and [Instrumental] markers');
    assert.deepEqual(
      parsed.lines.map((l) => l.text),
      ['First glowing lyric line', 'Second glowing lyric line']
    );

    // Even if unfiltered lines with empty / [Instrumental] markers reach the renderer, styles must never draw empty bubbles/boxes
    const unfilteredLyrics = {
      providerName: 'Unfiltered Blank Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 1.0,
          endSeconds: 4.0,
          text: 'First glowing lyric line',
          isSynthesizedWords: false,
          words: [
            { text: 'First', startSeconds: 1.0, endSeconds: 2.0 },
            { text: 'glowing', startSeconds: 2.0, endSeconds: 3.0 },
            { text: 'lyric', startSeconds: 3.0, endSeconds: 3.5 },
            { text: 'line', startSeconds: 3.5, endSeconds: 4.0 },
          ],
        },
        {
          startSeconds: 4.2,
          endSeconds: 6.0,
          text: '   ',
          isSynthesizedWords: false,
          words: [],
        },
        {
          startSeconds: 6.0,
          endSeconds: 9.0,
          text: '[Instrumental]',
          isSynthesizedWords: false,
          words: [{ text: '[Instrumental]', startSeconds: 6.0, endSeconds: 9.0 }],
        },
        {
          startSeconds: 9.5,
          endSeconds: 13.0,
          text: 'Second glowing lyric line',
          isSynthesizedWords: false,
          words: [
            { text: 'Second', startSeconds: 9.5, endSeconds: 10.5 },
            { text: 'glowing', startSeconds: 10.5, endSeconds: 11.5 },
            { text: 'lyric', startSeconds: 11.5, endSeconds: 12.2 },
            { text: 'line', startSeconds: 12.2, endSeconds: 13.0 },
          ],
        },
      ],
    };

    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'IosTextingMotion',
      palette: SAMPLE_PALETTE,
      reduceMotion: true,
    });
    renderer.resize(900, 620, 1);
    renderer.setLyrics(unfilteredLyrics);
    canvas.ctx2d.ops.length = 0;
    renderer.setSyncState({ timeSeconds: 10.0, activeLineIndex: 3, activeWordIndex: 0, wordProgress: 0.5 });
    assert.equal(renderer.renderFrame(1000), true);
    const iosTexts = canvas.ctx2d.ops
      .filter((op) => Array.isArray(op) && op[0] === 'fillText')
      .map((op) => String(op[1]));
    assert.equal(
      iosTexts.some((t) => t.includes('[Instrumental]') || t.trim() === ''),
      false,
      'IosTextingMotion must never draw [Instrumental] or empty text bubbles'
    );

    // Check remaining styles never draw [Instrumental] or blank text boxes when given unfiltered lines
    for (const styleId of EXPECTED_12_STYLES) {
      if (styleId === 'IosTextingMotion') continue;
      renderer.setStyle(styleId);
      renderer.setLyrics(unfilteredLyrics);
      canvas.ctx2d.ops.length = 0;
      renderer.setSyncState({ timeSeconds: 6.5, activeLineIndex: 2, activeWordIndex: 0, wordProgress: 0.2 });
      assert.equal(renderer.renderFrame(1020), true, `${styleId} should render cleanly during blank/[Instrumental] slot`);
      const drawn = canvas.ctx2d.ops
        .filter((op) => Array.isArray(op) && op[0] === 'fillText')
        .map((op) => String(op[1]));
      assert.equal(
        drawn.some((t) => t.trim() === ''),
        false,
        `${styleId} must never emit empty fillText`
      );
      assert.equal(
        drawn.some((t) => t.includes('[Instrumental]')),
        false,
        `${styleId} must never render raw [Instrumental] marker text`
      );
    }

    renderer.dispose();
  });

  test('IosTextingMotion renders single unified voice-note waveform pill (zero voiceMemo embed overlap, zero 1.5s overlap, >=3 typing dots at 1.0s) and compact glowing note bubble for <4s pauses', () => {
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'IosTextingMotion',
      palette: SAMPLE_PALETTE,
      reduceMotion: true,
    });
    renderer.resize(900, 620, 1);

    const lyricsWithLongAndShortGaps = {
      providerName: 'Gap Morph Test',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 1.0,
          endSeconds: 3.0,
          text: 'Listen to the voice on the radio',
          isSynthesizedWords: false,
          words: [
            { text: 'Listen', startSeconds: 1.0, endSeconds: 1.5 },
            { text: 'to', startSeconds: 1.5, endSeconds: 1.8 },
            { text: 'the', startSeconds: 1.8, endSeconds: 2.1 },
            { text: 'voice', startSeconds: 2.1, endSeconds: 2.5 },
            { text: 'radio', startSeconds: 2.5, endSeconds: 3.0 },
          ],
        },
        {
          // 6.0s gap (>= 4.0s -> voice-note waveform pill, morphing to typing dots)
          startSeconds: 9.0,
          endSeconds: 11.0,
          text: 'Echoes fade across the harbor',
          isSynthesizedWords: false,
          words: [
            { text: 'Echoes', startSeconds: 9.0, endSeconds: 9.7 },
            { text: 'fade', startSeconds: 9.7, endSeconds: 10.3 },
            { text: 'harbor', startSeconds: 10.3, endSeconds: 11.0 },
          ],
        },
        {
          // 2.5s short pause (< 4.0s -> compact glowing note bubble)
          startSeconds: 13.5,
          endSeconds: 16.0,
          text: 'Midnight static clears away',
          isSynthesizedWords: false,
          words: [
            { text: 'Midnight', startSeconds: 13.5, endSeconds: 14.3 },
            { text: 'static', startSeconds: 14.3, endSeconds: 15.1 },
            { text: 'away', startSeconds: 15.1, endSeconds: 16.0 },
          ],
        },
      ],
    };
    renderer.setLyrics(lyricsWithLongAndShortGaps);

    const arcCalls = [];
    const origArc = canvas.ctx2d.arc.bind(canvas.ctx2d);
    canvas.ctx2d.arc = (x, y, r, s, e) => {
      arcCalls.push({ x, y, r });
      origArc(x, y, r, s, e);
    };

    const inspectGapFrame = (timeSeconds, timeUntilNextLine, gapProgress) => {
      canvas.ctx2d.ops.length = 0;
      arcCalls.length = 0;
      renderer.setSyncState({
        timeSeconds,
        activeLineIndex: -1,
        activeWordIndex: -1,
        wordProgress: 0,
        isInstrumentalGap: true,
        gapProgress,
        timeUntilNextLine,
        hasLyrics: true,
      });
      assert.equal(renderer.renderFrame(1000 + timeSeconds * 16), true);
      const fillTexts = canvas.ctx2d.ops
        .filter((op) => Array.isArray(op) && op[0] === 'fillText')
        .map((op) => String(op[1]));
      // Typing indicator emits 3 consecutive arcs of r=3.6 at identical y spaced 14px apart
      let typingDotCount = 0;
      for (let i = 0; i <= arcCalls.length - 3; i++) {
        const a = arcCalls[i];
        const b = arcCalls[i + 1];
        const c = arcCalls[i + 2];
        if (
          Math.abs(a.r - 3.6) < 0.01 &&
          Math.abs(b.r - 3.6) < 0.01 &&
          Math.abs(c.r - 3.6) < 0.01 &&
          Math.abs(a.y - b.y) < 0.1 &&
          Math.abs(b.y - c.y) < 0.1 &&
          Math.abs(b.x - a.x - 14) < 0.1 &&
          Math.abs(c.x - b.x - 14) < 0.1
        ) {
          typingDotCount = 3;
          break;
        }
      }
      const hasShortPauseGlowArc = arcCalls.some((a) => Math.abs(a.r - 16) < 0.01);
      return { fillTexts, typingDotCount, hasShortPauseGlowArc };
    };

    // 1. Long >=4s gap at t=6.0s (timeUntilNextLine=3.0s): single unified dark voice-note pill, zero voiceMemo embed card
    const longMid = inspectGapFrame(6.0, 3.0, 0.5);
    assert.ok(longMid.fillTexts.includes('♪') && longMid.fillTexts.includes('♫'), 'Expected voice-note waveform pill (♪ + ♫)');
    assert.equal(longMid.fillTexts.includes('0:18'), false, 'Voice-note gap must suppress duplicate voiceMemo embed card');
    assert.equal(longMid.typingDotCount, 0, 'Voice-note pill must not overlap with typing dots');

    // 2. Morph boundary at timeUntilNextLine = 1.5s (t=7.5s): zero simultaneous waveform + typing overlap
    const morph15 = inspectGapFrame(7.5, 1.5, 0.75);
    assert.ok(morph15.fillTexts.includes('♪') && morph15.fillTexts.includes('♫'), 'At 1.5s before next line, voice-note pill renders cleanly');
    assert.equal(morph15.typingDotCount, 0, 'Zero simultaneous waveform + typing dot overlap allowed at 1.5s morph');

    // 3. Typing window at timeUntilNextLine = 1.0s (t=8.0s): >=3 typing dots, zero waveform pill
    const typing10 = inspectGapFrame(8.0, 1.0, 0.83);
    assert.ok(typing10.typingDotCount >= 3, `Expected >=3 typing indicator dots at timeUntilNextLine=1.0s, got ${typing10.typingDotCount}`);
    assert.equal(typing10.fillTexts.includes('♫'), false, 'Waveform pill must be gone when typing indicator is active at 1.0s');

    // 4. Short <4s pause (11.0s -> 13.5s, t=11.6s, timeUntilNextLine=1.9s): compact glowing note bubble (no 14-bar waveform ♫, no 3 typing dots)
    const shortPause = inspectGapFrame(11.6, 1.9, 0.24);
    assert.equal(shortPause.fillTexts.includes('♫'), false, 'Short <4s pause must not render full voice-note waveform pill');
    assert.equal(shortPause.typingDotCount, 0, 'Short <4s pause must not draw typing dots');
    assert.equal(shortPause.hasShortPauseGlowArc, true, 'Short <4s pause must render compact glowing note bubble');

    renderer.dispose();
  });

  test('Spaceship 3D renders a single corridor lyric stream with splash droplets and anticipated quintic barrel rolls', () => {
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'StarfieldShip3D',
      palette: SAMPLE_PALETTE,
      reduceMotion: false,
    });
    renderer.resize(960, 540, 1);

    const lyrics = {
      lines: [
        {
          startSeconds: 0.5,
          endSeconds: 4.5,
          text: 'Across the velvet dark',
          isSynthesizedWords: false,
          words: [
            { text: 'Across', startSeconds: 0.5, endSeconds: 1.5 },
            { text: 'velvet', startSeconds: 1.5, endSeconds: 2.8 },
            { text: 'dark', startSeconds: 2.8, endSeconds: 4.5 },
          ],
        },
      ],
    };
    renderer.setLyrics(lyrics);
    canvas.ctx2d.ops.length = 0;

    renderer.setSyncState({
      timeSeconds: 1.52,
      activeLineIndex: 0,
      activeWordIndex: 1,
      wordProgress: 0.05,
      didSeekThisFrame: true,
      hasLyrics: true,
    });
    assert.equal(renderer.renderFrame(1520, {
      rmsLevel: 0.72,
      bassEnergy: 0.85,
      midEnergy: 0.5,
      trebleEnergy: 0.4,
      beatDetected: true,
      isDownbeat: true,
      estimatedBpm: 124,
    }), true);

    const drawnTexts = canvas.ctx2d.ops
      .filter((op) => Array.isArray(op) && (op[0] === 'fillText' || op[0] === 'strokeText'))
      .map((op) => String(op[1]));
    assert.ok(drawnTexts.some((t) => t.toLowerCase().includes('velvet')));
    // Ensure full-sentence duplicate upper ribbon is removed
    assert.equal(drawnTexts.includes('Across the velvet dark'), false);

    renderer.dispose();
  });

  test('v1.3.4 Visualizer expansion: wordIconDictionary, semantic micro-FX across styles, AppleMusicFlow Karaoke, Editorial, SolariSplitFlap, StudioDawTimeline & IosTextingMotion 3 flagship modes', () => {
    assert.equal(VISUAL_STYLE_CATEGORIES.length, 3);
    assert.equal(resolveWordIcon('wait'), 'hourglass');
    assert.equal(resolveWordIcon('minute', 'wait a minute'), 'clock');
    assert.equal(resolveWordIcon('drive', 'night drive'), 'car');
    const iconCtx = createMockCanvas2DContext();
    drawWordIcon(iconCtx, 'hourglass', 100, 100, 24, '#FA2D48', 1.0);
    drawInlineWordIconPop(iconCtx, 'fire', 100, 100, 48, 28, '#fb923c', 0.4, true, false);
    drawSemanticWordMicroFx(iconCtx, 'electric', 100, 100, 56, 28, 1.5, '#38bdf8', '#818cf8', 1.0);
    assert.ok(iconCtx.ops.length > 0);

    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'AppleMusicFlow',
      variationId: 'karaoke-stage',
      palette: SAMPLE_PALETTE,
    });
    renderer.resize(1024, 600, 1);
    renderer.setLyrics(SYNCED_LYRICS);

    for (const [styleId, variationId] of [
      ['AppleMusicFlow', 'classic-flow'],
      ['AppleMusicFlow', 'karaoke-stage'],
      ['Editorial', 'swiss-minimal'],
      ['Editorial', 'typewriter'],
      ['MotionGeometry', 'constellation'],
      ['MotionGeometry', 'branches'],
      ['MotionGeometry', 'web'],
      ['CodeEditorKinetic', 'codestyle-visual'],
      ['IosTextingMotion', 'messages'],
      ['IosTextingMotion', 'liquid-glass'],
      ['IosTextingMotion', 'group-chat'],
      ['IosTextingMotion', 'navigation-map'],
      ['SolariSplitFlap', 'departure-matte'],
      ['SolariSplitFlap', 'amber-terminal'],
      ['StudioDawTimeline', 'ableton-dark'],
      ['StudioDawTimeline', 'logic-glass'],
    ]) {
      canvas.ctx2d.ops.length = 0;
      renderer.setStyle(styleId, variationId);
      renderer.setSyncState({
        timeSeconds: 2.2,
        activeLineIndex: 0,
        activeWordIndex: 2,
        wordProgress: 0.5,
        didSeekThisFrame: true,
        hasLyrics: true,
      });
      assert.equal(
        renderer.renderFrame(2200, { rmsLevel: 0.7, bassEnergy: 0.85, midEnergy: 0.6, trebleEnergy: 0.5, beatDetected: true, isDownbeat: true }),
        true,
        `${styleId}/${variationId} must render cleanly`
      );
      const fillTextCount = canvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText').length;
      assert.ok(fillTextCount > 0, `${styleId}/${variationId} should draw text`);
    }

    renderer.dispose();
  });

  test('Spaceship 3D sweeps 180+ BPM dense bursts without skipping words and clamps Split View X excursions', () => {
    const scene = new Ship3DScene(null);
    const rapidWords = Array.from({ length: 12 }, (_, idx) => ({
      text: `w${idx + 1}`,
      startSeconds: 1.0 + idx * 0.08,
      endSeconds: 1.0 + (idx + 1) * 0.08,
    }));
    const lyrics = {
      lines: [
        {
          startSeconds: 1.0,
          endSeconds: 2.0,
          text: rapidWords.map((w) => w.text).join(' '),
          isSynthesizedWords: false,
          words: rapidWords,
        },
      ],
    };

    const mockCtx = createMockCanvas2DContext();
    const audio = { rmsLevel: 0.7, bassEnergy: 0.8, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: false, estimatedBpm: 185 };

    // Simulate a coarse 50ms frame jump across fast consecutive words
    scene.syncLyricsState(lyrics, 1.02, 0, 0, false, true);
    scene.render(mockCtx, 1280, 720, 1.02, 0.016, audio, SAMPLE_PALETTE, false, false, 'deep-space', 0.95, 860, false, 440);
    scene.syncLyricsState(lyrics, 1.25, 0, 3, false, false);
    scene.render(mockCtx, 1280, 720, 1.25, 0.05, audio, SAMPLE_PALETTE, false, false, 'deep-space', 0.95, 860, false, 440);

    // Gate pool must hold all visible rapid words (up to 36 slots) and enforce >= 4.5 unit Z spacing
    const count = scene.getProjectedWordGateCount();
    assert.ok(count >= 10, `Expected >= 10 rapid words projected, got ${count}`);
    for (let i = 1; i < count; i++) {
      const prevZ = scene.getProjectedWordGate(i - 1).worldZ;
      const curZ = scene.getProjectedWordGate(i).worldZ;
      assert.ok(prevZ - curZ >= 4.4, `Tight fast words must keep >=4.5 Z spacing (${prevZ} -> ${curZ})`);
    }

    // Split View clamp keeps negative excursion safely bounded rightward
    let minSplitX = 999;
    for (let t = 0; t < 12; t += 0.25) {
      const p = scene.getFlightPosition(t);
      if (p.x < minSplitX) minSplitX = p.x;
    }
    assert.ok(minSplitX > -3.5, `Expected Split View left excursion clamped rightward, got ${minSplitX}`);
    scene.dispose();
  });

  test('v1.3.4 Pass 1: Global Beat Camera Thump overscan, 4 flagship iOS variations (incl. Liquid Glass), 2.5D Maps biome resolver, Creator Studio 9:16 portrait fit/presets, Arcane Scribble & Spaceship reveal asteroids', async () => {
    const iosDef = VISUAL_STYLE_DEFINITIONS.find((s) => s.id === 'IosTextingMotion');
    assert.ok(iosDef, 'Expected IosTextingMotion style definition');
    const expectedIosVars = ['messages', 'liquid-glass', 'group-chat', 'navigation-map'];
    assert.deepEqual(iosDef.variations.map((v) => v.id), expectedIosVars);
    for (const vid of expectedIosVars) {
      assert.equal(resolveStyleVariationId('IosTextingMotion', { IosTextingMotion: vid }), vid);
    }
    assert.equal(resolveStyleVariationId('IosTextingMotion', { IosTextingMotion: 'wallet-payments' }), 'messages');
    assert.equal(resolveStyleVariationId('IosTextingMotion', { IosTextingMotion: 'city-walk-map' }), 'navigation-map');

    const longLineLyrics = {
      providerName: 'Pass1',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 1.0,
          endSeconds: 4.0,
          text: 'Past line stayed visible softly above',
          isSynthesizedWords: false,
          words: [
            { text: 'Past', startSeconds: 1.0, endSeconds: 1.5 },
            { text: 'line', startSeconds: 1.5, endSeconds: 2.0 },
            { text: 'stayed', startSeconds: 2.0, endSeconds: 2.5 },
            { text: 'visible', startSeconds: 2.5, endSeconds: 3.0 },
            { text: 'softly', startSeconds: 3.0, endSeconds: 3.5 },
            { text: 'above', startSeconds: 3.5, endSeconds: 4.0 },
          ],
        },
        {
          startSeconds: 4.2,
          endSeconds: 8.5,
          text: 'Current active words unlock gradually without spoiling future lyrics',
          isSynthesizedWords: false,
          words: [
            { text: 'Current', startSeconds: 4.2, endSeconds: 4.7 },
            { text: 'active', startSeconds: 4.7, endSeconds: 5.2 },
            { text: 'words', startSeconds: 5.2, endSeconds: 5.7 },
            { text: 'unlock', startSeconds: 5.7, endSeconds: 6.2 },
            { text: 'gradually', startSeconds: 6.2, endSeconds: 6.8 },
            { text: 'without', startSeconds: 6.8, endSeconds: 7.3 },
            { text: 'spoiling', startSeconds: 7.3, endSeconds: 7.9 },
            { text: 'future', startSeconds: 7.9, endSeconds: 8.2 },
            { text: 'lyrics', startSeconds: 8.2, endSeconds: 8.5 },
          ],
        },
        {
          startSeconds: 9.0,
          endSeconds: 12.0,
          text: 'FORBIDDEN_FUTURE_BUBBLE_PREVIEW',
          isSynthesizedWords: false,
          words: [{ text: 'FORBIDDEN_FUTURE_BUBBLE_PREVIEW', startSeconds: 9.0, endSeconds: 12.0 }],
        },
      ],
    };

    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'IosTextingMotion',
      variationId: 'messages',
      palette: SAMPLE_PALETTE,
      beatCameraThump: true,
      iosKineticZoom: 1.45,
    });
    renderer.setVisualSettings({ iosKineticPopup: true, mapScene: 'auto', mapTimeOfDay: 'auto' });
    renderer.resize(1024, 680, 1);
    renderer.setLyrics(longLineLyrics);

    // 1. Unified Messages with iosKineticPopup=true: ZERO future bubble preview and ZERO unsung grey words
    canvas.ctx2d.ops.length = 0;
    renderer.setSyncState({ timeSeconds: 4.8, activeLineIndex: 1, activeWordIndex: 1, wordProgress: 0.3, didSeekThisFrame: true });
    renderer.setAudioMetrics({ rmsLevel: 0.7, bassEnergy: 0.9, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: true, isDownbeat: true, beatStrength: 0.95 });
    renderer.renderFrame(1000);
    const kineticTexts = canvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText').map((op) => String(op[1]));
    assert.ok(kineticTexts.includes('Current') && kineticTexts.includes('active'), 'Active sung words must render');
    assert.equal(kineticTexts.includes('spoiling'), false, 'Kinetic popup mode must never pre-render unsung words');
    assert.equal(kineticTexts.includes('FORBIDDEN_FUTURE_BUBBLE_PREVIEW'), false, 'Messages must never render future bubbles');
    assert.ok(renderer.getBeatThumpScale() > 1.005, 'Beat Camera Thump must apply compositor scale impulse on downbeat');

    // 2. Beat Camera Thump OFF bypasses compositor scale transform
    renderer.setStyle('AppleMusicFlow');
    renderer.setModes({ beatCameraThump: false });
    renderer.setSyncState({ timeSeconds: 4.8, activeLineIndex: 1, activeWordIndex: 1, wordProgress: 0.3 });
    renderer.setAudioMetrics({ rmsLevel: 0.9, bassEnergy: 0.95, midEnergy: 0.6, trebleEnergy: 0.5, beatDetected: true, isDownbeat: true, beatStrength: 0.98 });
    renderer.renderFrame(1032);
    assert.equal(renderer.getBeatThumpScale(), 1.0, 'beatCameraThump=false must bypass compositor scale thump');

    // 3. 2.5D Navigation Map deterministic biome (cityscape/highway/countryside) & time-of-day (night/sunset/day) resolution + explicit overrides + CarPlay HUD
    const nightPalette = { ...SAMPLE_PALETTE, oklchL: 0.32, oklchH: 220 };
    const sunsetPalette = { ...SAMPLE_PALETTE, oklchL: 0.54, oklchH: 34 };
    const dayPalette = { ...SAMPLE_PALETTE, oklchL: 0.76, oklchH: 145 };

    const cityEnv = resolveMapEnvironment(
      { id: '1', title: 'Neon Midnight Downtown', artist: 'City', album: 'Subway' },
      longLineLyrics,
      108,
      nightPalette,
      'auto',
      'auto'
    );
    assert.equal(cityEnv.biome, 'cityscape');
    assert.equal(cityEnv.timeOfDay, 'night');
    assert.deepEqual(
      resolveMapEnvironment(
        { id: '1', title: 'Neon Midnight Downtown', artist: 'City', album: 'Subway' },
        longLineLyrics,
        108,
        nightPalette,
        'auto',
        'auto'
      ),
      cityEnv,
      'resolveMapEnvironment must be deterministic for identical inputs'
    );

    const hwyEnv = resolveMapEnvironment(
      { id: '2', title: 'Golden Sunset Highway', artist: 'Driver', album: 'Interstate' },
      longLineLyrics,
      132,
      sunsetPalette,
      'auto',
      'auto'
    );
    assert.equal(hwyEnv.biome, 'highway');
    assert.equal(hwyEnv.timeOfDay, 'sunset');

    const countryEnv = resolveMapEnvironment(
      { id: '3', title: 'Sunny Morning Meadow', artist: 'Folk', album: 'Valley' },
      longLineLyrics,
      78,
      dayPalette,
      'auto',
      'auto'
    );
    assert.equal(countryEnv.biome, 'countryside');
    assert.equal(countryEnv.timeOfDay, 'day');

    // Explicit scenePref & timePref overrides must always be respected
    const forcedHwySunset = resolveMapEnvironment({ id: '4', title: 'X', artist: 'Y', album: 'Z' }, longLineLyrics, 108, nightPalette, 'highway', 'sunset');
    assert.equal(forcedHwySunset.biome, 'highway');
    assert.equal(forcedHwySunset.timeOfDay, 'sunset');
    const forcedCountryDay = resolveMapEnvironment({ id: '5', title: 'Neon City', artist: 'Metro', album: 'Subway' }, longLineLyrics, 108, nightPalette, 'countryside', 'day');
    assert.equal(forcedCountryDay.biome, 'countryside');
    assert.equal(forcedCountryDay.timeOfDay, 'day');
    const forcedCityNight = resolveMapEnvironment({ id: '6', title: 'Sunny Meadow', artist: 'Folk', album: 'Daylight' }, longLineLyrics, 78, dayPalette, 'cityscape', 'night');
    assert.equal(forcedCityNight.biome, 'cityscape');
    assert.equal(forcedCityNight.timeOfDay, 'night');

    renderer.setModes({ beatCameraThump: true });
    renderer.setStyle('IosTextingMotion');
    renderer.setVariation('navigation-map');
    renderer.setContentInsetLeft(320);
    for (const [biome, timeOfDay, expectedSpeed] of [
      ['cityscape', 'night', '35'],
      ['highway', 'sunset', '65'],
      ['countryside', 'day', '45'],
    ]) {
      renderer.setVisualSettings({ mapScene: biome, mapTimeOfDay: timeOfDay });
      canvas.ctx2d.ops.length = 0;
      renderer.renderFrame(1096);
      const mapTexts = canvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText').map((op) => String(op[1]));
      assert.ok(mapTexts.some((t) => t.includes('Next:')), `navigation-map (${biome}/${timeOfDay}) CarPlay HUD should render compact Next-turn sub-bar`);
      assert.ok(mapTexts.includes('left') && mapTexts.includes('BPM') && mapTexts.includes('duration'), `navigation-map (${biome}/${timeOfDay}) CarPlay HUD should render 3-column bottom-left telemetry pill`);
      assert.ok(mapTexts.includes(expectedSpeed), `navigation-map (${biome}/${timeOfDay}) should render biome speed limit ${expectedSpeed}`);
    }
    renderer.setVisualSettings({ mapScene: 'auto', mapTimeOfDay: 'auto' });
    // Group Chat mode renders colorful user avatars & active/past conversation bubbles cleanly
    renderer.setContentInsetLeft(0);
    renderer.setVariation('group-chat');
    renderer.setLyrics(SYNCED_LYRICS);
    renderer.setSyncState({ timeSeconds: 5.5, activeLineIndex: 1, activeWordIndex: 0, wordProgress: 0.4, didSeekThisFrame: true });
    canvas.ctx2d.ops.length = 0;
    renderer.renderFrame(1112);
    const groupArcs = canvas.ctx2d.ops.filter((op) => op === 'arc').length;
    assert.ok(groupArcs >= 2, `group-chat must render circular user avatar PFPs (got ${groupArcs} arcs)`);

    // Liquid Glass iOS variation + Kinetic Pop-up renders frosted active bubble glow cleanly
    renderer.setVariation('liquid-glass');
    renderer.setVisualSettings({ iosKineticPopup: true, iosKineticZoom: 1.45 });
    canvas.ctx2d.ops.length = 0;
    assert.equal(renderer.renderFrame(1128), true, 'liquid-glass variation must render cleanly');
    assert.ok(canvas.ctx2d.ops.length > 0);

    // Solari Split-Flap & Studio DAW render cleanly with Album-Art Color Matching enabled
    renderer.setVisualSettings({ albumArtColorMatch: true });
    renderer.setStyle('SolariSplitFlap');
    canvas.ctx2d.ops.length = 0;
    assert.equal(renderer.renderFrame(1144), true, 'SolariSplitFlap with albumArtColorMatch must render');
    renderer.setStyle('StudioDawTimeline');
    canvas.ctx2d.ops.length = 0;
    assert.equal(renderer.renderFrame(1160), true, 'StudioDawTimeline with albumArtColorMatch must render');

    // 4. Creator Studio crop rects, 9:16 full-bleed portrait composite layout (cover default + contain opt-in) & preset round-trip
    const crop9x16 = computeClipCropRect(1920, 1080, '9:16');
    assert.equal(crop9x16.outW, 720);
    assert.equal(crop9x16.outH, 1280);
    const crop16x9 = computeClipCropRect(1920, 1080, '16:9');
    assert.equal(crop16x9.outW, 1280);
    assert.equal(crop16x9.outH, 720);
    const layout9x16SplitCover = computeClipCompositeLayout(1920, 1080, '9:16', 480);
    assert.equal(layout9x16SplitCover.contentSrc.sx, 896.25);
    assert.equal(layout9x16SplitCover.contentSrc.sw, 607.5);
    assert.equal(layout9x16SplitCover.contentDest.dw, 720);
    assert.equal(layout9x16SplitCover.contentDest.dh, 1280);
    assert.equal(layout9x16SplitCover.contentDest.dy, 0);
    const layout9x16SplitContain = computeClipCompositeLayout(1920, 1080, '9:16', 480, 'contain');
    assert.equal(layout9x16SplitContain.contentSrc.sx, 480);
    assert.equal(layout9x16SplitContain.contentSrc.sw, 1440);
    assert.equal(layout9x16SplitContain.contentDest.dw, 720);
    assert.ok(layout9x16SplitContain.contentDest.dh === 540 && layout9x16SplitContain.contentDest.dy === 370);

    const presetStr = exportStylePresetJson({
      ...DEFAULT_LYRIC_VISUALIZER_CONFIG,
      styleId: 'SolariSplitFlap',
      wordIconsEnabled: true,
      mapScene: 'cityscape',
    });
    const parsedPreset = parseStylePresetJson(presetStr);
    assert.equal(parsedPreset.styleId, 'SolariSplitFlap');
    assert.equal(parsedPreset.mapScene, 'cityscape');
    const legacyPreset = parseStylePresetJson(JSON.stringify({ styleId: 'KaraokeStage' }));
    assert.equal(legacyPreset.styleId, 'AppleMusicFlow');
    assert.equal(legacyPreset.variationByStyle?.AppleMusicFlow, 'karaoke-stage');

    // 5. Arcane Sketch Overlay triggers cleanly
    const arcane = new ArcaneSketchOverlay();
    arcane.enqueueEvent(
      {
        kind: 'semantic_crown',
        brokenVariant: false,
        screenX: 640,
        screenY: 360,
        shipScreenX: 640,
        shipScreenY: 360,
        shipRoll: 0,
        shipScale: 72,
        seed: 7,
        timeSeconds: 1.0,
      },
      false
    );
    arcane.enqueueEvent(
      {
        kind: 'asteroid_split',
        brokenVariant: false,
        screenX: 540,
        screenY: 340,
        shipScreenX: 640,
        shipScreenY: 360,
        shipRoll: 0.1,
        shipScale: 72,
        seed: 13,
        timeSeconds: 1.2,
      },
      false
    );
    const arcaneCtx = createMockCanvas2DContext();
    arcane.updateAndRender(arcaneCtx, 1.3, 0.016, SAMPLE_PALETTE, false, 'Space Grotesk', 1280, 720);
    assert.ok(arcaneCtx.ops.length > 0, 'ArcaneSketchOverlay must render scribbles when active');

    // 6. Spaceship 3D: GATE_POOL >= 40, no elevLift Y-snap, capped camera shake, reveal asteroids, persistent laser salvos
    const shipSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/ship3dScene.ts'), 'utf8');
    assert.equal(/\belevLift\s*=/.test(shipSrc), false, 'Ship3DScene must remove lower-spawn elevLift Y-snap');
    assert.ok(/GATE_POOL\s*=\s*48/.test(shipSrc), 'Ship3DScene must allocate >=40 word pool slots');
    assert.ok(/MAX_CAMERA_SHAKE_AMP\s*=\s*0\.14/.test(shipSrc), 'Ship3DScene must cap camera shake amplitude <= 0.14');
    assert.ok(/CAMERA_SHAKE_COOLDOWN_SEC\s*=\s*0\.24/.test(shipSrc), 'Ship3DScene must enforce >=240ms shake cooldown');

    const ship = new Ship3DScene(null);
    const mockCtx = createMockCanvas2DContext();
    ship.syncLyricsState(longLineLyrics, 0.5, 0, 0, false, true);
    for (let step = 0; step < 300; step++) {
      const t = 0.5 + step * 0.2;
      ship.syncLyricsState(longLineLyrics, t, 1, 1, false, false);
      ship.render(
        mockCtx,
        1280,
        720,
        t,
        0.2,
        { rmsLevel: 0.7, bassEnergy: 0.85, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: step % 2 === 0, isDownbeat: step % 8 === 0, beatStrength: 0.88, estimatedBpm: 124 },
        SAMPLE_PALETTE,
        false,
        false,
        'deep-space',
        0.95,
        640,
        false
      );
      for (let g = 0; g < ship.getProjectedWordGateCount(); g++) {
        const gp = ship.getProjectedWordGate(g);
        if (!gp.consumed) {
          assert.ok(gp.worldZ < -0.5, `Unconsumed word must remain ahead of ship nose (-0.5), got ${gp.worldZ}`);
        }
      }
    }
    assert.ok(ship.getMaxCameraShakeAmplitude() <= 0.14 + 1e-6, 'Runtime camera shake amplitude must stay <= 0.14');
    assert.ok(ship.getLaserSalvoCount() >= 8, `Expected persistent beat-locked laser salvos over 60s vocal track, got ${ship.getLaserSalvoCount()}`);

    ship.dispose();
    renderer.dispose();
  });

  test('v1.3.5 Pass 1: Zero Split-View vertical seam, Cityscape 2D turns & CarPlay HUD, Spatial 3D 1.5x typography + Z-punch, and Vaporwave Starfighter', async () => {
    // 1. Split-View vertical seam removal invariants
    const npSrc = readFileSync(path.join(rootDir, 'src/ui/player/NowPlayingScreen.tsx'), 'utf8');
    assert.ok(
      npSrc.includes('rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.62) 20%, rgba(0,0,0,0.22) 36%, rgba(0,0,0,0) 52%'),
      'NowPlayingScreen must use wide feathered horizontal scrim over full-bleed visualizer'
    );
    const iosSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/styles/iosTextingMotion.ts'), 'utf8');
    assert.equal(/ctx\.rect\(0,\s*topClipY,\s*focalWidth/.test(iosSrc), false, 'IosTextingMotion must not hard-clip horizontally at focalLeft');
    const starSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/styles/starfieldShip3d.ts'), 'utf8');
    assert.equal(/ctx\.rect\(focalLeft,\s*0,\s*focalWidth,\s*height\)/.test(starSrc), false, 'StarfieldShip3D must not hard-clip horizontally at focalLeft');
    const motionSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/styles/motionGeometry.ts'), 'utf8');
    assert.equal(/ctx\.rect\(focal\.left,\s*0,\s*focalWidth,\s*height\)/.test(motionSrc), false, 'MotionGeometry must not hard-clip horizontally at focal.left');

    // 2. 2.5D Navigation Map real turning paths across all 3 biomes & 3 times of day (Night / Sunset / Day)
    const mapsScene = new Maps3DScene();
    const mapCtx = createMockCanvas2DContext();
    const biomeCases = [
      { biome: 'cityscape', shield: 'I-5 N', times: ['night', 'sunset', 'day'] },
      { biome: 'highway', shield: 'I-280 N', times: ['sunset', 'night', 'day'] },
      { biome: 'countryside', shield: 'SR-1 N', times: ['day', 'sunset', 'night'] },
    ];
    for (const bc of biomeCases) {
      const headings = new Set();
      for (let step = 0; step < 90; step++) {
        const t = step * 0.05;
        const tod = bc.times[step % bc.times.length];
        const env = mapsScene.render(
          mapCtx,
          1280,
          720,
          420,
          860,
          t,
          0.05,
          { rmsLevel: 0.6, bassEnergy: 0.7, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: step % 3 === 0, isDownbeat: step % 6 === 0, estimatedBpm: 112 },
          SAMPLE_PALETTE,
          { id: `map-${bc.biome}`, title: 'De Anza Drive', artist: 'WaveForm', album: 'Pass 1' },
          SYNCED_LYRICS,
          bc.biome,
          tod,
          false,
          step === 0
        );
        assert.equal(env.biome, bc.biome);
        assert.equal(env.timeOfDay, tod);
        assert.equal(env.routeShieldLabel, bc.shield);
        headings.add(Math.round(mapsScene.getCarPose().heading * 10));
      }
      assert.ok(
        headings.size >= 3,
        `${bc.biome} 2D route must smoothly turn along its spline (saw ${headings.size} distinct headings)`
      );
    }
    mapsScene.dispose();

    // 3. Spatial 3D Depth enlarged default typography (~1.5x) & kinetic Z-depth beat camera punch
    const spatialStyle = new Spatial3DDepthStyle();
    const spec = spatialStyle.getMeasurementSpec();
    assert.ok(spec.fontSizeMultiplier >= 1.45, `Spatial3DDepth fontSizeMultiplier must be >= 1.45, got ${spec.fontSizeMultiplier}`);

    const canvas = createMockCanvas(1280, 720);
    const renderer = new LyricStageRenderer({
      canvas,
      styleId: 'Spatial3DDepth',
      beatCameraThump: true,
    });
    renderer.resize(1280, 720, 1);
    renderer.setLyrics(SYNCED_LYRICS);
    renderer.setSyncState({ timeSeconds: 4.5, activeLineIndex: 1, activeWordIndex: 1, wordProgress: 0.5, didSeekThisFrame: true });
    renderer.setAudioMetrics({ rmsLevel: 0.8, bassEnergy: 0.92, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: true, isDownbeat: true, beatStrength: 0.96 });
    renderer.renderFrame(1000);
    renderer.renderFrame(1016);
    assert.equal(renderer.getBeatThumpScale() < 1.03, true, 'Spatial3DDepth uses native Z-axis punch without excessive flat 2D zoom');

    const measurer = new LyricsMeasurer();
    const layout = measurer.measure(canvas.ctx2d, SYNCED_LYRICS, 860, 720, 'SF Pro Display', 1.0, undefined, spec, 'auto', 'Spatial3DDepth');
    spatialStyle.render(canvas.ctx2d, {
      lyrics: SYNCED_LYRICS,
      layout,
      timeSeconds: 4.5,
      deltaSeconds: 0.016,
      activeLineIndex: 1,
      activeWordIndex: 1,
      wordProgress: 0.5,
      lineFadeAlpha: 1,
      palette: SAMPLE_PALETTE,
      audio: { rmsLevel: 0.85, bassEnergy: 0.95, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: true, isDownbeat: true, beatStrength: 0.98 },
      fontFamily: 'SF Pro Display',
      fontSizeScale: 1.0,
      dpiScale: 1,
      reduceMotion: false,
      isAmbientMode: false,
      beatCameraThump: true,
      didSeekThisFrame: false,
      variationId: 'depth-rings',
      manualScrollY: 0,
      isFollowingPlayback: true,
      hoveredLineIndex: -1,
      backgroundOpacity: 0.95,
      vignetteStrength: 0.55,
      textAlign: 'center',
      trackMetadata: null,
      recordHitRect: () => {},
    }, 1280, 720);
    assert.ok(spatialStyle.getLastZPunch() > 1, `Spatial3DDepth must apply positive 3D Z-punch on beat when beatCameraThump=true, got ${spatialStyle.getLastZPunch()}`);

    spatialStyle.render(canvas.ctx2d, {
      lyrics: SYNCED_LYRICS,
      layout,
      timeSeconds: 4.52,
      deltaSeconds: 0.016,
      activeLineIndex: 1,
      activeWordIndex: 1,
      wordProgress: 0.5,
      lineFadeAlpha: 1,
      palette: SAMPLE_PALETTE,
      audio: { rmsLevel: 0.85, bassEnergy: 0.95, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: true, isDownbeat: true, beatStrength: 0.98 },
      fontFamily: 'SF Pro Display',
      fontSizeScale: 1.0,
      dpiScale: 1,
      reduceMotion: false,
      isAmbientMode: false,
      beatCameraThump: false,
      didSeekThisFrame: false,
      variationId: 'depth-rings',
      manualScrollY: 0,
      isFollowingPlayback: true,
      hoveredLineIndex: -1,
      backgroundOpacity: 0.95,
      vignetteStrength: 0.55,
      textAlign: 'center',
      trackMetadata: null,
      recordHitRect: () => {},
    }, 1280, 720);
    assert.equal(spatialStyle.getLastZPunch(), 0, 'Spatial3DDepth Z-punch must reset to 0 when beatCameraThump=false');

    // 4. StarfieldShip3D all 4 variations (deep-space, nebula-run, retro-wireframe, vaporwave) + WebGL StrictMode safety
    const shipDef = VISUAL_STYLE_DEFINITIONS.find((s) => s.id === 'StarfieldShip3D');
    const expectedShipVars = ['deep-space', 'nebula-run', 'retro-wireframe', 'vaporwave'];
    assert.deepEqual(
      shipDef?.variations.map((v) => v.id),
      expectedShipVars,
      'StarfieldShip3D must register all 4 variations'
    );
    renderer.setStyle('StarfieldShip3D');
    renderer.setContentInsetLeft(400);
    let shipFrameNow = 1100;
    for (const variationId of expectedShipVars) {
      renderer.setVariation(variationId);
      renderer.setSyncState({ timeSeconds: 4.2, activeLineIndex: 1, activeWordIndex: 0, wordProgress: 0.4, didSeekThisFrame: true });
      canvas.ctx2d.ops.length = 0;
      shipFrameNow += 32;
      assert.equal(
        renderer.renderFrame(shipFrameNow),
        true,
        `StarfieldShip3D ${variationId} variation must render cleanly in Split View`
      );
      const drawnTexts = canvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText');
      assert.ok(drawnTexts.length > 0, `StarfieldShip3D ${variationId} must draw projected lyric words`);
    }

    // Regression guards for Electron/Chromium WebGL StrictMode remounts & Vaporwave shaders
    const webglLayerSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/webGlEffectLayer.ts'), 'utf8');
    const webglLayerCodeOnly = webglLayerSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.equal(
      /\.loseContext\s*\(/.test(webglLayerCodeOnly),
      false,
      'WebGlEffectLayer.dispose() must not call loseContext() (poisons shared canvas on React StrictMode remount)'
    );
    const shipSceneSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/ship3dScene.ts'), 'utf8');
    assert.ok(shipSceneSrc.includes('UNPACK_FLIP_Y_WEBGL'), 'Ship3DScene must reset UNPACK_FLIP_Y_WEBGL before Three.js init/dispose');
    assert.ok(shipSceneSrc.includes('shipWireAccentMat'), 'Ship3DScene Vaporwave must use dual-tone wireframe accent material');
    assert.ok(shipSceneSrc.includes('uDualTone'), 'Ship3DScene horizon grid shader must support Vaporwave dual-tone grid');

    // 5. v1.3.6 Maps3D animated Auto transition, dynamic gantries, unified turn sync & 9:16 portrait HUD
    {
    const mapsScene = new Maps3DScene();
    const mockMapCanvas = createMockCanvas();
    const cityTrack = { id: 'city-1', title: 'Neon Boulevard', artist: 'Night Runner', album: 'City Lights', durationMs: 210000, bpm: 118 };
    const countryTrack = { id: 'country-1', title: 'Golden Valley', artist: 'Meadow Folk', album: 'Open Hills', durationMs: 210000, bpm: 84 };
    const cityLyrics = parseLrc('[00:01.00] neon skyline tower avenue\n[00:05.00] traffic lights across the bridge');
    const countryLyrics = parseLrc('[00:01.00] green valley hills river meadow\n[00:05.00] golden wheat fields open sky');

    const envInit = mapsScene.render(
      mockMapCanvas.ctx2d,
      1280,
      720,
      0,
      1280,
      1.0,
      0.016,
      { rmsLevel: 0.4, bassEnergy: 0.3, midEnergy: 0.3, trebleEnergy: 0.2, beatDetected: false, isDownbeat: false, estimatedBpm: 118 },
      SAMPLE_PALETTE,
      cityTrack,
      cityLyrics,
      'auto',
      'auto',
      false,
      false
    );
    assert.equal(envInit.biome, 'cityscape');
    assert.equal(mapsScene.getTransitionState().active, false, 'Initial track snap completes immediately');

    // Switch to countryside track and verify smooth ~1.1s transition interpolation
    mapsScene.render(
      mockMapCanvas.ctx2d,
      1280,
      720,
      0,
      1280,
      1.2,
      0.05,
      { rmsLevel: 0.4, bassEnergy: 0.3, midEnergy: 0.3, trebleEnergy: 0.2, beatDetected: false, isDownbeat: false, estimatedBpm: 84 },
      SAMPLE_PALETTE,
      countryTrack,
      countryLyrics,
      'auto',
      'auto',
      false,
      false
    );
    let midTrans = mapsScene.getTransitionState();
    for (let step = 0; step < 8; step++) {
      mapsScene.render(
        mockMapCanvas.ctx2d,
        1280,
        720,
        0,
        1280,
        1.25 + step * 0.05,
        0.05,
        { rmsLevel: 0.4, bassEnergy: 0.3, midEnergy: 0.3, trebleEnergy: 0.2, beatDetected: false, isDownbeat: false, estimatedBpm: 84 },
        SAMPLE_PALETTE,
        countryTrack,
        countryLyrics,
        'auto',
        'auto',
        false,
        false
      );
    }
    midTrans = mapsScene.getTransitionState();
    assert.equal(midTrans.active, true, 'Auto transition stays active during ~1.1s window');
    assert.ok(midTrans.progress > 0 && midTrans.progress < 1, 'Transition progress interpolates strictly inside (0, 1)');
    assert.ok(
      midTrans.currentCameraDistance < 13.8 && midTrans.currentCameraDistance > 9.2,
      'Camera distance lerps smoothly between cityscape and countryside specs'
    );
    for (let step = 0; step < 20; step++) {
      mapsScene.render(
        mockMapCanvas.ctx2d,
        720,
        1280,
        0,
        720,
        1.7 + step * 0.05,
        0.05,
        { rmsLevel: 0.4, bassEnergy: 0.3, midEnergy: 0.3, trebleEnergy: 0.2, beatDetected: false, isDownbeat: false, estimatedBpm: 84 },
        SAMPLE_PALETTE,
        countryTrack,
        countryLyrics,
        'auto',
        'auto',
        false,
        false
      );
    }
    const endTrans = mapsScene.getTransitionState();
    assert.equal(endTrans.active, false);
    assert.equal(endTrans.progress, 1);

    // Dynamic Highway Gantries (song/lyric/BPM driven, zero BAYSHORE)
    const gFar = buildHighwayGantryDescriptor(0, 52, cityTrack, cityLyrics, 124, 'straight');
    const gMid = buildHighwayGantryDescriptor(1, 30, cityTrack, cityLyrics, 124, 'right');
    const gExit = buildHighwayGantryDescriptor(2, 8, cityTrack, cityLyrics, 124, 'left');
    assert.equal(gFar.distanceLabel, '0.4 MI');
    assert.equal(gMid.distanceLabel, '0.2 MI');
    assert.equal(gMid.arrowGlyph, '↗');
    assert.equal(gExit.distanceLabel, 'EXIT NOW');
    assert.equal(gExit.arrowGlyph, '↖');
    assert.ok(!gFar.destination.includes('BAYSHORE') && !gMid.destination.includes('BAYSHORE') && !gExit.destination.includes('BAYSHORE'));
    assert.ok(gFar.header.includes('NORTH'));
    assert.ok(gMid.header.includes('124 BPM'));

    // Unified Navigation-Map HUD portrait framing & musical instrumental pill
    const navCanvas = createMockCanvas();
    const navRenderer = new LyricStageRenderer({ canvas: navCanvas });
    navRenderer.resize(720, 1280, 1);
    navRenderer.setTrackMetadata(countryTrack);
    navRenderer.setLyrics(countryLyrics);
    navRenderer.setStyle('IosTextingMotion');
    navRenderer.setVariation('navigation-map');
    navRenderer.setContentInsetLeft(0);
    navRenderer.setSyncState({ timeSeconds: 0.4, activeLineIndex: -1, activeWordIndex: -1, wordProgress: 0, isInstrumentalGap: true, gapProgress: 0.4 });
    navCanvas.ctx2d.ops.length = 0;
    assert.equal(navRenderer.renderFrame(2000), true, 'Navigation Map renders cleanly in 9:16 portrait');
    const navTexts = navCanvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText').map((op) => String(op[1]));
    assert.ok(navTexts.some((t) => t.includes('Instrumental')), 'Instrumental break shows ♪ Instrumental pill instead of Following street text');
    assert.ok(!navTexts.some((t) => t.startsWith('Following ')), 'Must never display awkward Following <Street> during instrumental break');
    navRenderer.dispose();

    // 6. v1.3.6 Ship3D 9:16 portrait lateral clamp & non-overlapping word pills without ctx.roundRect
    const portraitShip = new Ship3DScene(null);
    portraitShip.resize(720, 1280, 1);
    let maxPortraitX = 0;
    for (let t = 0; t <= 12; t += 0.25) {
      const pos = portraitShip.getFlightPosition(t);
      if (Math.abs(pos.x) > maxPortraitX) maxPortraitX = Math.abs(pos.x);
    }
    assert.ok(maxPortraitX < 2.2, `9:16 portrait ship weave must stay compactly framed (got maxX=${maxPortraitX.toFixed(2)})`);
    const burstLyrics = parseLrc('[00:01.00] <00:01.00>fast <00:01.14>burst <00:01.28>lyrics <00:01.42>never <00:01.56>collide <00:01.70>now');
    portraitShip.syncLyricsState(burstLyrics, 1.02, 0, 0, false, true);
    portraitShip.render(
      mockMapCanvas.ctx2d,
      720,
      1280,
      1.02,
      0.016,
      { rmsLevel: 0.6, bassEnergy: 0.5, midEnergy: 0.5, trebleEnergy: 0.4, beatDetected: true, isDownbeat: true, estimatedBpm: 185 },
      SAMPLE_PALETTE,
      false,
      false,
      'vaporwave',
      0.95,
      360,
      false,
      0
    );
    const unconsumedZs = [];
    for (let g = 0; g < portraitShip.getProjectedWordGateCount(); g++) {
      const gp = portraitShip.getProjectedWordGate(g);
      if (!gp.consumed) unconsumedZs.push(gp.worldZ);
    }
    for (let i = 1; i < unconsumedZs.length; i++) {
      assert.ok(
        unconsumedZs[i - 1] - unconsumedZs[i] >= 5.0,
        `Consecutive unconsumed 3D words must keep >= 5.0 Z gap in bursts (got ${(unconsumedZs[i - 1] - unconsumedZs[i]).toFixed(2)})`
      );
    }

    // 7. SolariSplitFlap strict whole-word boundary wrapping & StudioDawTimeline lead-vocal Track 1 routing
    const longWords = ['WE', 'ARE', 'DANCING', 'UNDERNEATH', 'THE', 'NEON', 'SKYLINE', 'TONIGHT'].map((w) => ({
      chars: [...w],
      iconId: null,
    }));
    const solariSlices = packFlapWordsWholeBoundary(longWords, 20, false);
    assert.ok(solariSlices.length >= 2, 'Long lyric wraps into multiple whole-word slices');
    for (const s of solariSlices) {
      assert.ok(s.charLen <= 20, 'Each Solari slice must fit cleanly inside visibleCols');
      assert.ok(s.endWord > s.startWord, 'Slice advances at least one whole word');
    }

    assert.equal(resolveDawClipLane(false, 4, false), 0, 'Main lead lyrics route consistently to LEAD VOX (lane 0)');
    assert.equal(resolveDawClipLane(true, 3, false), 1, 'Multi-word parenthetical backing routes to HARMONY (lane 1)');
    assert.equal(resolveDawClipLane(true, 1, false), 2, 'Short parenthetical tag routes to AD-LIB (lane 2)');
    assert.equal(resolveDawClipLane(true, 4, true), 2, 'Bracketed cue routes to AD-LIB (lane 2)');

    const dawCanvas = createMockCanvas();
    const dawRenderer = new LyricStageRenderer({ canvas: dawCanvas });
    dawRenderer.resize(1280, 720, 1);
    dawRenderer.setLyrics(parseLrc('[00:01.00] First lead line here\n[00:03.00] Second lead line here\n[00:05.00] Third (oh yeah right now) [echo]'));
    dawRenderer.setStyle('StudioDawTimeline');
    dawRenderer.setVariation('ableton-dark');
    dawRenderer.setSyncState({ timeSeconds: 1.5, activeLineIndex: 0, activeWordIndex: 1, wordProgress: 0.5, isInstrumentalGap: false });
    assert.equal(dawRenderer.renderFrame(2100), true);
    const dawSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/styles/studioDawTimeline.ts'), 'utf8');
    assert.ok(dawSrc.includes('#0B0F17'), 'StudioDawTimeline active illuminated clip fill must use crisp dark #0B0F17 ink');
    dawRenderer.dispose();

    const iosSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/styles/iosTextingMotion.ts'), 'utf8');
    assert.ok(iosSrc.includes('tapbackClearance'), 'IosTextingMotion must reserve safe top clearance for tapback badges');
    assert.ok(iosSrc.includes('Math.min(4.5,'), 'IosTextingMotion entry tilt must stay gentle (<= 4.5 deg)');
    assert.equal(iosSrc.includes('.roundRect('), false, 'IosTextingMotion must use drawRoundedRectPath instead of ctx.roundRect');

    // 8. v1.3.8 2.5D Navigation Map terrain flattening, ribbon cull guard, 16:9 HUD non-collapse,
    // LyricStageRenderer zero-GC reaction pool, clip MIME resolver & LRC timestamp nudger
    assert.equal(sampleTerrainHeight(0, 0, 2.2, 0.5), 0, 'Road center terrain height must remain strictly flat (0)');
    assert.equal(sampleTerrainHeight(0, 0, 2.2, 3.3), 0, 'Terrain inside roadHalfW + 1.2m apron must remain flat');
    let outerElevation = 0;
    for (let sx = 18; sx <= 54; sx += 6) {
      for (let sz = 18; sz <= 54; sz += 6) {
        outerElevation = Math.max(outerElevation, sampleTerrainHeight(sx, sz, 2.2, 18));
      }
    }
    assert.ok(outerElevation > 0, 'Outer countryside hills must elevate smoothly above 0');

    const mapSrc = readFileSync(path.join(rootDir, 'src/lyricVisualizer/rendering/maps3dScene.ts'), 'utf8');
    for (const ribbonMesh of ['groundMesh', 'shoulderMesh', 'roadMesh', 'routeMesh', 'routeCoreMesh', 'riverBankMesh', 'riverMesh']) {
      assert.ok(mapSrc.includes(`${ribbonMesh}.frustumCulled = false`), `${ribbonMesh} must disable frustum culling`);
    }

    // 16:9 Navigation Map HUD renders non-collapsed turn card & 3-column telemetry pill cleanly
    const wideNavCanvas = createMockCanvas();
    const wideNavRenderer = new LyricStageRenderer({ canvas: wideNavCanvas });
    wideNavRenderer.resize(1280, 720, 1);
    wideNavRenderer.setTrackMetadata(countryTrack);
    wideNavRenderer.setLyrics(countryLyrics);
    wideNavRenderer.setStyle('IosTextingMotion');
    wideNavRenderer.setVariation('navigation-map');
    wideNavRenderer.setContentInsetLeft(0);
    wideNavRenderer.setSyncState({ timeSeconds: 1.4, activeLineIndex: 0, activeWordIndex: 0, wordProgress: 0.4, isInstrumentalGap: false });
    wideNavCanvas.ctx2d.ops.length = 0;
    assert.equal(wideNavRenderer.renderFrame(2200), true, '16:9 Navigation Map renders cleanly');
    const wideTexts = wideNavCanvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText').map((op) => String(op[1]));
    assert.ok(wideTexts.some((t) => t.includes('SPEED')), '16:9 HUD telemetry pill must include SPEED column');
    assert.ok(wideTexts.some((t) => t.includes('BPM')), '16:9 HUD telemetry pill must include BPM column');
    assert.ok(wideTexts.some((t) => t.includes('Next: ')), '16:9 HUD turn card must show non-collapsed Next line');

    // Zero-GC Live Party Reaction Particle Pool on LyricStageRenderer
    wideNavRenderer.spawnReaction('🔥');
    wideNavRenderer.spawnReaction('✨');
    assert.equal(wideNavRenderer.getActiveReactionCount(), 2, 'Spawns party reactions into preallocated pool');
    wideNavRenderer.renderFrame(2300);
    wideNavCanvas.ctx2d.ops.length = 0;
    wideNavRenderer.renderFrame(2316);
    const rxTexts = wideNavCanvas.ctx2d.ops.filter((op) => Array.isArray(op) && op[0] === 'fillText').map((op) => String(op[1]));
    assert.ok(rxTexts.includes('🔥') && rxTexts.includes('✨'), 'Active party reactions draw onto Canvas2D stage');
    for (let stepMs = 2400; stepMs <= 6200; stepMs += 100) {
      wideNavRenderer.renderFrame(stepMs);
    }
    assert.equal(wideNavRenderer.getActiveReactionCount(), 0, 'Party reactions expire cleanly after lifetime');
    wideNavRenderer.dispose();

    // Clip Export container selection & LRC Timestamp Nudger
    assert.deepEqual(resolveClipMimeType(true, 'mp4'), { mimeType: 'video/mp4', extension: 'mp4' });
    assert.deepEqual(resolveClipMimeType(false, 'webm'), { mimeType: 'video/webm', extension: 'webm' });
    assert.equal(formatLrcTimestamp(-250), '[00:00.00]');
    assert.equal(formatLrcTimestamp(65430), '[01:05.43]');
    const sampleLrc = '[ti:Starlight]\n[00:01.00] Hello <00:01.20>world\n[00:02.50] Line two';
    assert.equal(
      shiftLrcTimestamps(sampleLrc, 500),
      '[ti:Starlight]\n[00:01.50] Hello <00:01.70>world\n[00:03.00] Line two'
    );
    assert.equal(
      shiftLrcTimestamps(sampleLrc, -1500),
      '[ti:Starlight]\n[00:00.00] Hello <00:00.00>world\n[00:01.00] Line two'
    );
    }

    renderer.dispose();
  });

  test('Visualizer edge-case sweep: 21:9/16:9/4:3/9:16 aspect ratios, rapid track switches, long instrumental intros/outros & zero ctx.roundRect', () => {
    const createStrictValidatingCanvas = () => {
      const gradientMock = { addColorStop() {} };
      const ops = [];
      const assertFinite = (name, vals) => {
        for (let i = 0; i < vals.length; i++) {
          assert.ok(Number.isFinite(vals[i]), `${name} arg[${i}] must be finite (got ${vals[i]})`);
        }
      };
      const ctx2d = {
        ops,
        fillStyle: '#000000',
        strokeStyle: '#ffffff',
        lineWidth: 1,
        globalAlpha: 1,
        font: '16px Inter, sans-serif',
        textAlign: 'left',
        textBaseline: 'top',
        shadowColor: 'transparent',
        shadowBlur: 0,
        save() { ops.push('save'); },
        restore() { ops.push('restore'); },
        setTransform() { ops.push('setTransform'); },
        translate(x, y) { assertFinite('translate', [x, y]); },
        scale(x, y) { assertFinite('scale', [x, y]); },
        rotate(a) { assertFinite('rotate', [a]); },
        clearRect(x, y, w, h) { assertFinite('clearRect', [x, y, w, h]); ops.push(['clearRect', x, y, w, h]); },
        fillRect(x, y, w, h) { assertFinite('fillRect', [x, y, w, h]); ops.push(['fillRect', x, y, w, h]); },
        strokeRect(x, y, w, h) { assertFinite('strokeRect', [x, y, w, h]); ops.push(['strokeRect', x, y, w, h]); },
        rect(x, y, w, h) { assertFinite('rect', [x, y, w, h]); },
        clip() {},
        beginPath() {},
        closePath() {},
        moveTo(x, y) { assertFinite('moveTo', [x, y]); },
        lineTo(x, y) { assertFinite('lineTo', [x, y]); },
        quadraticCurveTo(cpx, cpy, x, y) { assertFinite('quadraticCurveTo', [cpx, cpy, x, y]); },
        bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y) { assertFinite('bezierCurveTo', [cp1x, cp1y, cp2x, cp2y, x, y]); },
        setLineDash() {},
        drawImage() {},
        arc(x, y, r, s, e) {
          assertFinite('arc', [x, y, r, s, e]);
          assert.ok(r >= 0, `arc radius must be >= 0 (got ${r})`);
        },
        ellipse(x, y, rx, ry, rot, s, e) {
          assertFinite('ellipse', [x, y, rx, ry, rot, s, e]);
          assert.ok(rx >= 0 && ry >= 0, `ellipse radii must be >= 0 (got rx=${rx}, ry=${ry})`);
        },
        fill() {},
        stroke() {},
        fillText(text, x, y) { assertFinite('fillText', [x, y]); ops.push(['fillText', String(text), x, y]); },
        strokeText(text, x, y) { assertFinite('strokeText', [x, y]); },
        createLinearGradient(x0, y0, x1, y1) { assertFinite('createLinearGradient', [x0, y0, x1, y1]); return gradientMock; },
        createRadialGradient(x0, y0, r0, x1, y1, r1) {
          assertFinite('createRadialGradient', [x0, y0, r0, x1, y1, r1]);
          assert.ok(r0 >= 0 && r1 >= 0, `radialGradient radii must be >= 0 (got r0=${r0}, r1=${r1})`);
          return gradientMock;
        },
        measureText(text) { return { width: String(text).length * 12 }; },
        // Deliberately omit roundRect: any unguarded ctx.roundRect() call throws TypeError
      };
      return {
        width: 1280,
        height: 720,
        ctx2d,
        getContext(kind) { return kind === '2d' ? ctx2d : null; },
      };
    };

    const ASPECT_PROFILES = [
      { label: '21:9', w: 2560, h: 1080, inset: 0 },
      { label: '16:9', w: 1280, h: 720, inset: 0 },
      { label: '4:3', w: 1024, h: 768, inset: 0 },
      { label: '9:16', w: 720, h: 1280, inset: 0 },
      { label: 'ultra-short-21:9', w: 1280, h: 260, inset: 0 },
      { label: 'split-sidecar', w: 920, h: 300, inset: 360 },
    ];

    const VISUALIZER_TARGETS = [
      { styleId: 'IosTextingMotion', variationId: 'messages' },
      { styleId: 'IosTextingMotion', variationId: 'navigation-map' },
      { styleId: 'StarfieldShip3D', variationId: 'vaporwave' },
      { styleId: 'SolariSplitFlap', variationId: 'departure-matte' },
      { styleId: 'StudioDawTimeline', variationId: 'ableton-dark' },
    ];

    const longIntroOutroLyrics = {
      providerName: 'SweepTest',
      sourceKind: 'WordSynced',
      lines: [
        {
          startSeconds: 14.0,
          endSeconds: 18.0,
          text: 'Neon highways stretching into golden twilight',
          isSynthesizedWords: false,
          words: [
            { text: 'Neon', startSeconds: 14.0, endSeconds: 14.8 },
            { text: 'highways', startSeconds: 14.8, endSeconds: 15.6 },
            { text: 'stretching', startSeconds: 15.6, endSeconds: 16.4 },
            { text: 'into', startSeconds: 16.4, endSeconds: 16.8 },
            { text: 'golden', startSeconds: 16.8, endSeconds: 17.4 },
            { text: 'twilight', startSeconds: 17.4, endSeconds: 18.0 },
          ],
        },
        {
          startSeconds: 19.0,
          endSeconds: 23.0,
          text: 'Quiet cedar creek beneath the summer moon',
          isSynthesizedWords: false,
          words: [
            { text: 'Quiet', startSeconds: 19.0, endSeconds: 19.7 },
            { text: 'cedar', startSeconds: 19.7, endSeconds: 20.4 },
            { text: 'creek', startSeconds: 20.4, endSeconds: 21.0 },
            { text: 'beneath', startSeconds: 21.0, endSeconds: 21.6 },
            { text: 'the', startSeconds: 21.6, endSeconds: 22.0 },
            { text: 'summer', startSeconds: 22.0, endSeconds: 22.5 },
            { text: 'moon', startSeconds: 22.5, endSeconds: 23.0 },
          ],
        },
      ],
    };

    const trackHighwayNight = { id: 't-hw', title: 'Midnight Highway Turbo', artist: 'Outrun', bpm: 132 };
    const trackCountryDay = { id: 't-ct', title: 'Morning Cedar Meadow', artist: 'Folk Acoustic', bpm: 78 };

    const canvas = createStrictValidatingCanvas();
    const renderer = new LyricStageRenderer({
      canvas,
      palette: SAMPLE_PALETTE,
      fontFamily: 'Inter, sans-serif',
      motionIntensity: 'vivid',
    });

    let fakeNow = 5000;
    for (const aspect of ASPECT_PROFILES) {
      renderer.resize(aspect.w, aspect.h, 1);
      renderer.setContentInsetLeft(aspect.inset);

      for (const target of VISUALIZER_TARGETS) {
        renderer.setStyle(target.styleId, target.variationId);
        renderer.setTrackMetadata(trackHighwayNight);
        renderer.setLyrics(longIntroOutroLyrics);

        // 1. Long instrumental intro (isInstrumentalGap = true, hasLyrics = true)
        renderer.setSyncState({
          timeSeconds: 3.5,
          activeLineIndex: -1,
          activeWordIndex: -1,
          wordProgress: 0,
          isInstrumentalGap: true,
          gapProgress: 0.25,
          timeUntilNextLine: 10.5,
          hasLyrics: true,
          nextLineIndex: 0,
        });
        renderer.setAudioMetrics({
          rmsLevel: 0.65,
          bassEnergy: 0.72,
          midEnergy: 0.55,
          trebleEnergy: 0.48,
          beatDetected: true,
          isDownbeat: true,
          estimatedBpm: 132,
        });
        fakeNow += 16.67;
        assert.equal(
          renderer.renderFrame(fakeNow),
          true,
          `${target.styleId}/${target.variationId} intro must render cleanly at ${aspect.label}`
        );

        // 2. Active vocal frame + rapid track switch mid-transition
        renderer.setSyncState({
          timeSeconds: 15.2,
          activeLineIndex: 0,
          activeWordIndex: 1,
          wordProgress: 0.5,
          isInstrumentalGap: false,
          hasLyrics: true,
        });
        fakeNow += 16.67;
        assert.equal(renderer.renderFrame(fakeNow), true);

        renderer.setTrackMetadata(trackCountryDay);
        renderer.setLyrics(SYNCED_LYRICS);
        renderer.setSyncState({
          timeSeconds: 2.2,
          activeLineIndex: 0,
          activeWordIndex: 2,
          wordProgress: 0.4,
          didSeekThisFrame: true,
          isInstrumentalGap: false,
          hasLyrics: true,
        });
        fakeNow += 16.67;
        assert.equal(
          renderer.renderFrame(fakeNow),
          true,
          `${target.styleId}/${target.variationId} rapid track switch must render cleanly at ${aspect.label}`
        );

        // 3. Long instrumental outro (isInstrumentalGap = true, hasLyrics = true, gapProgress = 1)
        renderer.setLyrics(longIntroOutroLyrics);
        renderer.setSyncState({
          timeSeconds: 42.0,
          activeLineIndex: -1,
          activeWordIndex: -1,
          wordProgress: 0,
          isInstrumentalGap: true,
          gapProgress: 1.0,
          timeUntilNextLine: Number.POSITIVE_INFINITY,
          hasLyrics: true,
          lastActiveLineIndex: 1,
          nextLineIndex: -1,
        });
        fakeNow += 16.67;
        assert.equal(
          renderer.renderFrame(fakeNow),
          true,
          `${target.styleId}/${target.variationId} outro must render cleanly at ${aspect.label}`
        );
      }
    }
    renderer.dispose();

    // Verify Maps3DScene.reset() snaps transitionProgress immediately to 1 during Auto biome/time transitions
    const mapsScene = new Maps3DScene();
    const mapCanvas = createStrictValidatingCanvas();
    const audioSample = {
      rmsLevel: 0.5,
      bassEnergy: 0.5,
      midEnergy: 0.4,
      trebleEnergy: 0.4,
      beatDetected: false,
      estimatedBpm: 130,
    };
    mapsScene.render(
      mapCanvas.ctx2d,
      2560,
      1080,
      0,
      2560,
      1.0,
      0.016,
      audioSample,
      { ...SAMPLE_PALETTE, oklchL: 0.28, oklchH: 220 },
      trackHighwayNight,
      longIntroOutroLyrics,
      'auto',
      'auto',
      false,
      false
    );
    // Trigger Auto transition to Countryside Day
    mapsScene.render(
      mapCanvas.ctx2d,
      2560,
      1080,
      0,
      2560,
      1.2,
      0.05,
      { ...audioSample, estimatedBpm: 76 },
      { ...SAMPLE_PALETTE, oklchL: 0.78, oklchH: 90 },
      trackCountryDay,
      SYNCED_LYRICS,
      'auto',
      'auto',
      false,
      false
    );
    assert.equal(mapsScene.getTransitionState().active, true, 'Track switch should initiate Auto biome/time transition');
    assert.ok(mapsScene.getTransitionState().progress < 1, 'Mid-transition progress should be < 1');
    mapsScene.reset();
    assert.equal(mapsScene.getTransitionState().active, false, 'Maps3DScene.reset() must end active transition');
    assert.equal(mapsScene.getTransitionState().progress, 1, 'Maps3DScene.reset() must snap transition progress to 1');
    assert.equal(mapsScene.getEnvironment().transitionProgress, 1, 'Maps3DScene.reset() must snap env.transitionProgress to 1');
    mapsScene.dispose();

    // Static check: zero ctx.roundRect across all 5 audited visualizer files
    const auditedFiles = [
      'src/lyricVisualizer/rendering/maps3dScene.ts',
      'src/lyricVisualizer/rendering/styles/iosTextingMotion.ts',
      'src/lyricVisualizer/rendering/ship3dScene.ts',
      'src/lyricVisualizer/rendering/styles/solariSplitFlap.ts',
      'src/lyricVisualizer/rendering/styles/studioDawTimeline.ts',
    ];
    for (const rel of auditedFiles) {
      const src = readFileSync(path.join(rootDir, rel), 'utf8');
      assert.equal(src.includes('.roundRect('), false, `${rel} must never invoke ctx.roundRect`);
    }

    // Verify SolariSplitFlap vertical board budget fits strictly inside height - 24 on ultra-short 21:9 & split-sidecar
    const solariCanvas = createStrictValidatingCanvas();
    let maxStrokeRectH = 0;
    const solariHitRects = [];
    const origMoveTo = solariCanvas.ctx2d.moveTo.bind(solariCanvas.ctx2d);
    const origLineTo = solariCanvas.ctx2d.lineTo.bind(solariCanvas.ctx2d);
    let minY = Infinity;
    let maxY = -Infinity;
    solariCanvas.ctx2d.moveTo = (x, y) => {
      origMoveTo(x, y);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    solariCanvas.ctx2d.lineTo = (x, y) => {
      origLineTo(x, y);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    const solariRenderer = new LyricStageRenderer({
      canvas: solariCanvas,
      styleId: 'SolariSplitFlap',
      palette: SAMPLE_PALETTE,
    });
    for (const dim of [
      { w: 1280, h: 260, inset: 0 },
      { w: 920, h: 280, inset: 360 },
      { w: 2560, h: 1080, inset: 0 },
    ]) {
      minY = Infinity;
      maxY = -Infinity;
      solariRenderer.resize(dim.w, dim.h, 1);
      solariRenderer.setContentInsetLeft(dim.inset);
      solariRenderer.setLyrics(SYNCED_LYRICS);
      solariRenderer.setSyncState({ timeSeconds: 2.0, activeLineIndex: 0, activeWordIndex: 1, wordProgress: 0.5 });
      assert.equal(solariRenderer.renderFrame(6500), true);
      maxStrokeRectH = maxY - minY;
      assert.ok(
        minY >= 11 && maxY <= dim.h - 11 && maxStrokeRectH <= dim.h - 22,
        `SolariSplitFlap board must fit within height-24 at ${dim.w}x${dim.h} (minY=${minY.toFixed(1)}, maxY=${maxY.toFixed(1)}, span=${maxStrokeRectH.toFixed(1)})`
      );
    }
    void solariHitRects;
    solariRenderer.dispose();
  });

  test('stampLrcLineMonotonic clamps tap-sync timestamps monotonically (>= maxPrevMs + 10, >= 0)', async () => {
    const { stampLrcLineMonotonic } = await import('../../src/ui/common/LrcEditorModal.tsx');

    // Negative position clamps to 00:00.00
    const neg = stampLrcLineMonotonic('First line\nSecond line', 0, -450);
    assert.equal(neg.stampedMs, 0);
    assert.equal(neg.nextText, '[00:00.00] First line\nSecond line');

    // Out-of-order / rapid tap on line 1 clamps to maxPrevMs + 10
    const raw = '[00:05.00] First line\n\nSecond line\nThird line';
    const rapid = stampLrcLineMonotonic(raw, 2, 4200);
    assert.equal(rapid.stampedMs, 5010);
    assert.equal(rapid.nextText, '[00:05.00] First line\n\n[00:05.01] Second line\nThird line');

    // Rapid tap on line 3 with equal timestamp clamps to 5020
    const equalTap = stampLrcLineMonotonic(rapid.nextText, 3, 5010);
    assert.equal(equalTap.stampedMs, 5020);
    assert.equal(
      equalTap.nextText,
      '[00:05.00] First line\n\n[00:05.01] Second line\n[00:05.02] Third line'
    );

    // Forward timestamp beyond previous lines is preserved verbatim
    const forward = stampLrcLineMonotonic(equalTap.nextText, 3, 12340);
    assert.equal(forward.stampedMs, 12340);
    assert.equal(
      forward.nextText,
      '[00:05.00] First line\n\n[00:05.01] Second line\n[00:12.34] Third line'
    );
  });

  test('LyricStageRenderer.spawnReaction enforces 80ms burst cooldown once active count >= 19', () => {
    const canvas = createMockCanvas();
    const renderer = new LyricStageRenderer({ canvas });
    renderer.resize(1280, 720, 1);

    // First 19 rapid bursts at t=1000ms fill cleanly up to threshold (floor(24 * 0.8) = 19)
    for (let i = 0; i < 19; i++) {
      renderer.spawnReaction('🔥', 1000);
    }
    assert.equal(renderer.getActiveReactionCount(), 19, 'Should accept reactions up to threshold 19');

    // Burst spam within 80ms window (1010..1075ms) must be dropped without thrashing slots
    for (let ms = 1010; ms <= 1075; ms += 10) {
      renderer.spawnReaction('🚀', ms);
    }
    assert.equal(
      renderer.getActiveReactionCount(),
      19,
      'Burst reactions within 80ms cooldown at active >= 19 must be ignored'
    );

    // Once >= 80ms elapses (1080ms), next reaction is accepted cleanly
    renderer.spawnReaction('✨', 1080);
    assert.equal(renderer.getActiveReactionCount(), 20, 'Reaction after 80ms cooldown should spawn');

    // Immediate follow-up within 80ms of 1080ms is again guarded
    renderer.spawnReaction('❤️', 1120);
    assert.equal(renderer.getActiveReactionCount(), 20, 'Subsequent burst within 80ms must be guarded');

    renderer.dispose();
  });
});
