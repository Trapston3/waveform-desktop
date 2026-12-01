// Procedural 2.5D Apple Maps Driving Engine (Three.js + Canvas2D Software Fallback).
// Supports 3 flagship biomes (Cityscape, Highway, Countryside) and 3 times of day
// (Night, Sunset, Day) with deterministic genre/BPM/lyrics/palette auto-resolution
// and explicit user overrides.
//
// All 3 biomes drive along high-fidelity C1-continuous 2D XZ turning route graphs
// with biome-specific curvature, road widths, orbiting chase camera, Split-View
// setViewOffset framing, sleek white CarPlay sedan with blinking turn signals &
// route shield pill, and crisp Apple Maps palettes.
//
// Strict 60fps zero-GC rendering: all Three.js geometries, materials, instanced pools,
// textures, typed arrays, and scratch vectors are pre-allocated once on init.
// Preserves matching headless Canvas2D 2.5D perspective fallback for all 3 biomes x 3 times.

import * as THREE from 'three';
import type {
  AudioFrameMetrics,
  LyricPalette,
  Lyrics,
  MapBiomeKind,
  MapScenePreference,
  MapTimeOfDay,
  MapTimePreference,
  StyleTrackMetadata,
  TrackInfo,
} from '../core/models';
import { clamp01, drawRoundedRectPath } from './styleInterface';

export type UpcomingTurnDirection = 'straight' | 'left' | 'right';

export interface MapEnvironment {
  readonly biome: MapBiomeKind;
  readonly timeOfDay: MapTimeOfDay;
  readonly cameraDistance: number;
  readonly cameraHeight: number;
  readonly cameraFov: number;
  readonly upcomingTurn?: UpcomingTurnDirection;
  readonly distanceToTurnMeters?: number;
  readonly upcomingStreetName?: string;
  readonly routeShieldLabel?: string;
  readonly transitionProgress?: number;
  readonly previousBiome?: MapBiomeKind;
  readonly previousTimeOfDay?: MapTimeOfDay;
}

export interface MapTransitionState {
  readonly active: boolean;
  readonly progress: number;
  readonly fromBiome: MapBiomeKind;
  readonly toBiome: MapBiomeKind;
  readonly fromTimeOfDay: MapTimeOfDay;
  readonly toTimeOfDay: MapTimeOfDay;
  readonly currentCameraDistance: number;
  readonly currentCameraHeight: number;
  readonly currentCameraFov: number;
}

export interface HighwayGantryDescriptor {
  readonly shield: string;
  readonly header: string;
  readonly destination: string;
  readonly distanceLabel: string;
  readonly arrowGlyph: string;
}

export interface MapRoadMilestone {
  readonly lineIndex: number;
  readonly triggerSec: number;
  readonly label: string;
  readonly sublabel: string;
  readonly badgeColor: string;
  readonly iconGlyph: string;
  readonly isExitBubble: boolean;
  readonly sideSign: -1 | 1;
}

interface BiomeCameraSpec {
  readonly distance: number;
  readonly height: number;
  readonly fov: number;
  readonly lookAhead: number;
  readonly lookY: number;
  readonly roadHalfW: number;
  readonly shoulderExtraW: number;
  readonly routeHalfW: number;
  readonly shieldLabel: string;
  readonly defaultStreet: string;
  readonly speedScale: number;
}

const BIOME_CAMERA_SPECS: Record<MapBiomeKind, BiomeCameraSpec> = {
  cityscape: {
    distance: 13.4,
    height: 10.2,
    fov: 44,
    lookAhead: 12.0,
    lookY: 0.65,
    roadHalfW: 3.6,
    shoulderExtraW: 0.95,
    routeHalfW: 1.02,
    shieldLabel: 'I-5 N',
    defaultStreet: 'De Anza Blvd',
    speedScale: 1.0,
  },
  highway: {
    distance: 14.8,
    height: 10.6,
    fov: 45,
    lookAhead: 13.8,
    lookY: 0.55,
    roadHalfW: 5.2,
    shoulderExtraW: 1.25,
    routeHalfW: 1.28,
    shieldLabel: 'I-280 N',
    defaultStreet: 'I-280 N',
    speedScale: 1.48,
  },
  countryside: {
    distance: 11.4,
    height: 8.8,
    fov: 44,
    lookAhead: 11.0,
    lookY: 0.54,
    roadHalfW: 2.75,
    shoulderExtraW: 0.72,
    routeHalfW: 0.95,
    shieldLabel: 'SR-1 N',
    defaultStreet: 'Cedar Creek Rd',
    speedScale: 0.92,
  },
};

interface MapPaletteSpec {
  readonly skyTop: string;
  readonly skyMid: string;
  readonly skyHorizon: string;
  readonly fogHex: number;
  readonly fogDensity: number;
  readonly groundHex: number;
  readonly groundCss: string;
  readonly highwayGroundHex: number;
  readonly highwayGroundCss: string;
  readonly countryGroundHex: number;
  readonly countryGroundCss: string;
  readonly meadowAltHex: number;
  readonly meadowAltCss: string;
  readonly roadHex: number;
  readonly roadCss: string;
  readonly shoulderHex: number;
  readonly shoulderCss: string;
  readonly laneDashHex: number;
  readonly laneDashCss: string;
  readonly crosswalkHex: number;
  readonly crosswalkCss: string;
  readonly routePrimaryHex: number;
  readonly routePrimaryCss: string;
  readonly routeGlowHex: number;
  readonly routeGlowCss: string;
  readonly buildingHex: number;
  readonly buildingAltHex: number;
  readonly buildingCss: string;
  readonly buildingShadedCss: string;
  readonly buildingRoofCss: string;
  readonly parkHex: number;
  readonly parkCss: string;
  readonly treeFoliageHex: number;
  readonly treeFoliageCss: string;
  readonly treeTrunkHex: number;
  readonly hillHex: number;
  readonly hillTopHex: number;
  readonly hillCss: string;
  readonly hillTopCss: string;
  readonly waterHex: number;
  readonly waterCss: string;
  readonly riverBankHex: number;
  readonly fenceHex: number;
  readonly fenceCss: string;
  readonly barnHex: number;
  readonly barnCss: string;
  readonly barnRoofHex: number;
  readonly barnRoofCss: string;
  readonly overpassHex: number;
  readonly overpassCss: string;
  readonly overpassRailHex: number;
  readonly overpassRailCss: string;
  readonly sunLightHex: number;
  readonly sunIntensity: number;
  readonly hemiSkyHex: number;
  readonly hemiGroundHex: number;
  readonly hemiIntensity: number;
  readonly windowGlow: number;
  readonly windowColorHex: number;
  readonly headlightIntensity: number;
  readonly taillightIntensity: number;
  readonly calloutBg: string;
  readonly calloutText: string;
  readonly calloutBorder: string;
}

// Crisp Apple Maps / CarPlay palettes across Night, Sunset, and Day (zero muddy brown/black slabs)
const MAP_PALETTES: Record<MapTimeOfDay, MapPaletteSpec> = {
  night: {
    skyTop: '#121928',
    skyMid: '#172033',
    skyHorizon: '#1b2538',
    fogHex: 0x1b2538,
    fogDensity: 0.0112,
    groundHex: 0x131926,
    groundCss: '#131926',
    highwayGroundHex: 0x142030,
    highwayGroundCss: '#142030',
    countryGroundHex: 0x162d2a,
    countryGroundCss: '#162d2a',
    meadowAltHex: 0x1e3c36,
    meadowAltCss: '#1e3c36',
    roadHex: 0x222c3c,
    roadCss: '#222c3c',
    shoulderHex: 0x2c384d,
    shoulderCss: '#2c384d',
    laneDashHex: 0xdbe4f0,
    laneDashCss: 'rgba(219, 228, 240, 0.80)',
    crosswalkHex: 0xe2e8f0,
    crosswalkCss: 'rgba(226, 232, 240, 0.78)',
    routePrimaryHex: 0x0a84ff,
    routePrimaryCss: '#0A84FF',
    routeGlowHex: 0x5ce1ff,
    routeGlowCss: '#5CE1FF',
    buildingHex: 0x2f3c52,
    buildingAltHex: 0x232f44,
    buildingCss: '#2f3c52',
    buildingShadedCss: '#232f44',
    buildingRoofCss: '#384760',
    parkHex: 0x1f6f58,
    parkCss: '#1f6f58',
    treeFoliageHex: 0x4f8a4b,
    treeFoliageCss: '#4f8a4b',
    treeTrunkHex: 0x4b3b30,
    hillHex: 0x1c3d38,
    hillTopHex: 0x254f46,
    hillCss: '#1c3d38',
    hillTopCss: '#254f46',
    waterHex: 0x123862,
    waterCss: '#123862',
    riverBankHex: 0x1d4245,
    fenceHex: 0x705d4f,
    fenceCss: '#705d4f',
    barnHex: 0x8d3a44,
    barnCss: '#8d3a44',
    barnRoofHex: 0x334155,
    barnRoofCss: '#334155',
    overpassHex: 0x3b4960,
    overpassCss: '#3b4960',
    overpassRailHex: 0xe2e8f0,
    overpassRailCss: '#e2e8f0',
    sunLightHex: 0xdbeafe,
    sunIntensity: 1.38,
    hemiSkyHex: 0x5c7aa8,
    hemiGroundHex: 0x182233,
    hemiIntensity: 0.96,
    windowGlow: 0.58,
    windowColorHex: 0xe2e8f0,
    headlightIntensity: 0.92,
    taillightIntensity: 1.0,
    calloutBg: 'rgba(22, 30, 44, 0.92)',
    calloutText: '#f8fafc',
    calloutBorder: 'rgba(56, 189, 248, 0.55)',
  },
  sunset: {
    skyTop: '#24234a',
    skyMid: '#7d4467',
    skyHorizon: '#f4a261',
    fogHex: 0x6c485f,
    fogDensity: 0.0098,
    groundHex: 0x2b2d42,
    groundCss: '#2b2d42',
    highwayGroundHex: 0x282d3f,
    highwayGroundCss: '#282d3f',
    countryGroundHex: 0x314a3e,
    countryGroundCss: '#314a3e',
    meadowAltHex: 0x3b5848,
    meadowAltCss: '#3b5848',
    roadHex: 0x34384c,
    roadCss: '#34384c',
    shoulderHex: 0x4d4e66,
    shoulderCss: '#4d4e66',
    laneDashHex: 0xfff3d1,
    laneDashCss: 'rgba(255, 243, 209, 0.85)',
    crosswalkHex: 0xfff7e0,
    crosswalkCss: 'rgba(255, 247, 224, 0.84)',
    routePrimaryHex: 0x0a84ff,
    routePrimaryCss: '#0A84FF',
    routeGlowHex: 0x60a5fa,
    routeGlowCss: '#60A5FA',
    buildingHex: 0x3b3f5a,
    buildingAltHex: 0x545472,
    buildingCss: '#3b3f5a',
    buildingShadedCss: '#2d3149',
    buildingRoofCss: '#656280',
    parkHex: 0x2e6150,
    parkCss: '#2e6150',
    treeFoliageHex: 0x315c45,
    treeFoliageCss: '#315c45',
    treeTrunkHex: 0x5f4536,
    hillHex: 0x3d5c48,
    hillTopHex: 0x557653,
    hillCss: '#3d5c48',
    hillTopCss: '#557653',
    waterHex: 0x40547c,
    waterCss: '#40547c',
    riverBankHex: 0x536652,
    fenceHex: 0x9c7656,
    fenceCss: '#9c7656',
    barnHex: 0xb84c45,
    barnCss: '#b84c45',
    barnRoofHex: 0x475569,
    barnRoofCss: '#475569',
    overpassHex: 0x6b677e,
    overpassCss: '#6b677e',
    overpassRailHex: 0xfef3c7,
    overpassRailCss: '#fef3c7',
    sunLightHex: 0xffb36b,
    sunIntensity: 1.92,
    hemiSkyHex: 0xfba96c,
    hemiGroundHex: 0x2b2940,
    hemiIntensity: 1.04,
    windowGlow: 0.52,
    windowColorHex: 0xfde68a,
    headlightIntensity: 0.55,
    taillightIntensity: 0.9,
    calloutBg: 'rgba(34, 30, 48, 0.91)',
    calloutText: '#fffbeb',
    calloutBorder: 'rgba(251, 191, 36, 0.58)',
  },
  day: {
    skyTop: '#b7d4ec',
    skyMid: '#cfe3f4',
    skyHorizon: '#dce6f2',
    fogHex: 0xdce6f2,
    fogDensity: 0.0092,
    groundHex: 0xe4e9ef,
    groundCss: '#e4e9ef',
    highwayGroundHex: 0xdde5e2,
    highwayGroundCss: '#dde5e2',
    countryGroundHex: 0x9bc28a,
    countryGroundCss: '#9bc28a',
    meadowAltHex: 0x87b377,
    meadowAltCss: '#87b377',
    roadHex: 0x4a5260,
    roadCss: '#4a5260',
    shoulderHex: 0xcbd5e1,
    shoulderCss: '#cbd5e1',
    laneDashHex: 0xffffff,
    laneDashCss: 'rgba(255, 255, 255, 0.92)',
    crosswalkHex: 0xffffff,
    crosswalkCss: 'rgba(255, 255, 255, 0.90)',
    routePrimaryHex: 0x0a84ff,
    routePrimaryCss: '#0A84FF',
    routeGlowHex: 0x60a5fa,
    routeGlowCss: '#60A5FA',
    buildingHex: 0xc6cfdb,
    buildingAltHex: 0xdce2ea,
    buildingCss: '#c6cfdb',
    buildingShadedCss: '#b4bfd0',
    buildingRoofCss: '#dce2ea',
    parkHex: 0x7cb56b,
    parkCss: '#7cb56b',
    treeFoliageHex: 0x467948,
    treeFoliageCss: '#467948',
    treeTrunkHex: 0x7b5e46,
    hillHex: 0x6f9e64,
    hillTopHex: 0x598752,
    hillCss: '#6f9e64',
    hillTopCss: '#598752',
    waterHex: 0x5daee8,
    waterCss: '#5daee8',
    riverBankHex: 0x8fb97d,
    fenceHex: 0xb08962,
    fenceCss: '#b08962',
    barnHex: 0xc94a42,
    barnCss: '#c94a42',
    barnRoofHex: 0x475569,
    barnRoofCss: '#475569',
    overpassHex: 0xdbe2ea,
    overpassCss: '#dbe2ea',
    overpassRailHex: 0xffffff,
    overpassRailCss: '#ffffff',
    sunLightHex: 0xfffaf0,
    sunIntensity: 1.88,
    hemiSkyHex: 0xeaf4ff,
    hemiGroundHex: 0x9ab0c2,
    hemiIntensity: 1.12,
    windowGlow: 0.0,
    windowColorHex: 0xe2e8f0,
    headlightIntensity: 0.0,
    taillightIntensity: 0.45,
    calloutBg: 'rgba(255, 255, 255, 0.94)',
    calloutText: '#0f172a',
    calloutBorder: 'rgba(10, 132, 255, 0.48)',
  },
};

// Regex matchers for deterministic biome & time-of-day inference
const CITY_RE =
  /\b(hip[\s-]?hop|rap|r&b|rnb|pop|electronic|dance|house|techno|trap|urban|city|downtown|skyline|tower|towers|subway|metro|street|streets|avenue|boulevard|blvd|club|neon|traffic|block|concrete|tokyo|shibuya|nyc|new york|manhattan|brooklyn|london|paris|miami|chicago|la|los angeles)\b/gi;
const HIGHWAY_RE =
  /\b(rock|alternative|punk|metal|synthwave|outrun|highway|freeway|expressway|interstate|overpass|asphalt|drive|driving|driver|fast|speed|speeding|turbo|engine|lane|lanes|exit|pedal|wheel|wheels|throttle|gas|burnout|convertible|porsche|ferrari|lamborghini|midnight drive)\b/gi;
const COUNTRY_RE =
  /\b(country|acoustic|folk|indie|lo[\s-]?fi|lofi|ballad|meadow|valley|hills?|river|harbor|harbour|coast|coastal|ocean|sea|tide|woods?|forest|pine|cedar|barn|cottage|farm|field|fields|lake|mountain|mountains|breeze|wildflower|porch|cabin|gravel|dirt road|lanterns?)\b/gi;

const NIGHT_RE =
  /\b(night|midnight|moon|moonlight|neon|dark|darkness|shadow|shadows|star|stars|starlight|3\s*am|after\s+hours|blackout|club|lanterns?|constellations?|nocturne|sleep|dream)\b/gi;
const DAY_RE =
  /\b(sun|sunshine|sunlight|morning|bright|daylight|noon|summer|blue\s+sky|clear\s+sky|afternoon|awake|daytime|radiant|sunny)\b/gi;
const SUNSET_RE =
  /\b(sunset|evening|golden|amber|dusk|horizon|glow|warm|nostalgic|acoustic|autumn|copper|coral|twilight|fade|sundown|violet\s+sky)\b/gi;

function countMatches(text: string, re: RegExp): number {
  re.lastIndex = 0;
  let count = 0;
  while (re.exec(text) !== null) {
    count++;
    if (count >= 24) break;
  }
  return count;
}

/**
 * Resolve biome (cityscape | highway | countryside), time-of-day (night | sunset | day),
 * and camera preset deterministically from track metadata, lyrics, BPM, album-art OKLCH
 * palette, and explicit user overrides.
 */
export function resolveMapEnvironment(
  track: StyleTrackMetadata | TrackInfo | null | undefined,
  lyrics: Lyrics | null | undefined,
  bpm: number | undefined,
  palette: LyricPalette | null | undefined,
  scenePref?: MapScenePreference,
  timePref?: MapTimePreference
): MapEnvironment {
  let corpus = '';
  if (track) {
    corpus += `${track.title ?? ''} ${track.artist ?? ''} ${track.album ?? ''} `;
  }
  if (lyrics && lyrics.lines.length > 0) {
    const limit = Math.min(36, lyrics.lines.length);
    for (let i = 0; i < limit; i++) {
      corpus += lyrics.lines[i].text;
      corpus += ' ';
    }
  }

  const effectiveBpm =
    typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0
      ? bpm
      : typeof track?.bpm === 'number' && Number.isFinite(track.bpm) && track.bpm > 0
      ? track.bpm
      : 108;

  // 1. Resolve Biome
  let biome: MapBiomeKind;
  if (scenePref === 'cityscape' || scenePref === 'highway' || scenePref === 'countryside') {
    biome = scenePref;
  } else {
    let cityScore = countMatches(corpus, CITY_RE) * 2.1;
    let highwayScore = countMatches(corpus, HIGHWAY_RE) * 2.2;
    let countryScore = countMatches(corpus, COUNTRY_RE) * 2.2;

    if (effectiveBpm > 116) {
      highwayScore += 3.2;
      if (effectiveBpm >= 126) highwayScore += 1.4;
    } else if (effectiveBpm < 95) {
      countryScore += 3.2;
      if (effectiveBpm <= 84) countryScore += 1.2;
    } else {
      cityScore += 1.6;
    }

    if (highwayScore > cityScore && highwayScore > countryScore) {
      biome = 'highway';
    } else if (countryScore > cityScore && countryScore >= highwayScore) {
      biome = 'countryside';
    } else {
      biome = 'cityscape';
    }
  }

  // 2. Resolve Time of Day
  let timeOfDay: MapTimeOfDay;
  if (timePref === 'night' || timePref === 'sunset' || timePref === 'day') {
    timeOfDay = timePref;
  } else {
    let nightScore = countMatches(corpus, NIGHT_RE) * 2.4;
    let dayScore = countMatches(corpus, DAY_RE) * 2.4;
    let sunsetScore = countMatches(corpus, SUNSET_RE) * 2.3;

    if (biome === 'countryside' && effectiveBpm < 98) {
      sunsetScore += 0.9;
    }

    if (palette) {
      const l = Number.isFinite(palette.oklchL) ? palette.oklchL : 0.45;
      const h = Number.isFinite(palette.oklchH) ? ((palette.oklchH % 360) + 360) % 360 : 220;
      const isWarmHue = (h >= 12 && h <= 86) || h >= 332;

      if (l < 0.44) {
        nightScore += 2.6;
      } else if (l > 0.65) {
        dayScore += 2.6;
      } else if (isWarmHue) {
        sunsetScore += 2.2;
      } else {
        nightScore += 0.8;
      }
      if (isWarmHue && l >= 0.36 && l <= 0.68) {
        sunsetScore += 1.2;
      }
    } else {
      nightScore += 0.6;
    }

    if (dayScore > nightScore && dayScore > sunsetScore) {
      timeOfDay = 'day';
    } else if (sunsetScore > nightScore && sunsetScore >= dayScore) {
      timeOfDay = 'sunset';
    } else {
      timeOfDay = 'night';
    }
  }

  const cam = BIOME_CAMERA_SPECS[biome];
  return {
    biome,
    timeOfDay,
    cameraDistance: cam.distance,
    cameraHeight: cam.height,
    cameraFov: cam.fov,
    upcomingTurn: 'straight',
    distanceToTurnMeters: 120,
    upcomingStreetName: cam.defaultStreet,
    routeShieldLabel: cam.shieldLabel,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Semantic Road Callout & POI Milestone Builder (Precomputed Once)
// ---------------------------------------------------------------------------

interface SemanticMilestoneRule {
  readonly re: RegExp;
  readonly label: string;
  readonly sublabel: string;
  readonly badgeColor: string;
  readonly iconGlyph: string;
  readonly isExitBubble: boolean;
}

const SEMANTIC_MILESTONE_RULES: readonly SemanticMilestoneRule[] = [
  { re: /\b(fire|burn|burning|flame|blaze|hot)\b/i, label: 'Burn Blvd', sublabel: 'Thermal', badgeColor: '#F97316', iconGlyph: '🔥', isExitBubble: true },
  { re: /\b(electric|lightning|thunder|shock|spark|volt)\b/i, label: 'Electric Ave', sublabel: 'Power Grid', badgeColor: '#38BDF8', iconGlyph: '⚡', isExitBubble: true },
  { re: /\b(midnight|moon|moonlight|night|starlight|stars)\b/i, label: 'Midnight Sq', sublabel: 'Overlook', badgeColor: '#6366F1', iconGlyph: '🌙', isExitBubble: true },
  { re: /\b(ocean|sea|wave|waves|tide|harbor|harbour|coast)\b/i, label: 'Harbor Pkwy', sublabel: 'Waterfront', badgeColor: '#0EA5E9', iconGlyph: '🌊', isExitBubble: true },
  { re: /\b(heart|love|kiss|lover|forever)\b/i, label: 'Goat Hill Park', sublabel: 'Landmark', badgeColor: '#10B981', iconGlyph: '♣', isExitBubble: false },
  { re: /\b(crown|king|queen|royal|gold|diamond)\b/i, label: 'Crown Sq', sublabel: 'District', badgeColor: '#F59E0B', iconGlyph: '★', isExitBubble: false },
  { re: /\b(sun|sunrise|sunshine|morning|golden|amber)\b/i, label: 'Sunrise Park', sublabel: 'Scenic', badgeColor: '#10B981', iconGlyph: '☀', isExitBubble: false },
  { re: /\b(rain|storm|tears|cloud|sky)\b/i, label: 'Skyline Way', sublabel: 'Vista', badgeColor: '#60A5FA', iconGlyph: '✦', isExitBubble: true },
  { re: /\b(home|house|door|room|back)\b/i, label: 'Seneca St', sublabel: '0.1 mi', badgeColor: '#10B981', iconGlyph: '⌂', isExitBubble: true },
  { re: /\b(city|downtown|neon|tokyo|street|club)\b/i, label: 'Neon District', sublabel: 'Midtown', badgeColor: '#A855F7', iconGlyph: '◈', isExitBubble: false },
  { re: /\b(drive|highway|road|fast|speed|car)\b/i, label: 'I-280 Express', sublabel: 'I-280 N', badgeColor: '#0A84FF', iconGlyph: '↱', isExitBubble: true },
  { re: /\b(music|song|rhythm|dance|beat|melody)\b/i, label: 'Soundstage', sublabel: 'Live Venue', badgeColor: '#EC4899', iconGlyph: '♪', isExitBubble: false },
];

const BIOME_STREETS: Record<MapBiomeKind, readonly string[]> = {
  cityscape: [
    'De Anza Blvd',
    'Seneca St',
    'Market St',
    'Howard St',
    'Embarcadero',
    'Valencia St',
    'Castro Ave',
    'Junipero Blvd',
  ],
  highway: [
    'I-280 N',
    'US-101 N',
    'I-5 Express',
    'Bayshore Fwy',
    'Skyway 80',
    'Coast Hwy 1',
  ],
  countryside: [
    'Cedar Creek Rd',
    'Pine Ridge Way',
    'Meadow Ln',
    'Old Mill Rd',
    'Harbor Bluff Rd',
    'Valley View Rd',
  ],
};

const BIOME_AMBIENT_EXITS: Record<MapBiomeKind, readonly string[]> = {
  cityscape: ['Exit 11', 'Seneca St', 'Goat Hill Park', 'Exit 47', 'Market St', 'De Anza Blvd'],
  highway: ['Exit 42 · I-280', 'US-101 North', 'Bay Bridge', 'Skyway Exit', 'Summit Rd', 'Coast Hwy'],
  countryside: ['Cedar Creek', 'Pine Ridge', 'Harbor Overlook', 'Meadow Ln', 'Old Mill', 'Vista Pt'],
};

function hashUint(n: number): number {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Continuous rolling Countryside terrain height field that smoothly flattens to 0 across the road bed.
 */
export function sampleTerrainHeight(
  x: number,
  z: number,
  roadHalfWidth = 3.6,
  distToRoute = 20
): number {
  const edge0 = roadHalfWidth + 1.8;
  const edge1 = roadHalfWidth + 9.5;
  const u = Math.max(0, Math.min(1, (distToRoute - edge0) / Math.max(0.01, edge1 - edge0)));
  const blend = u * u * (3 - 2 * u);
  if (blend <= 0) return 0;
  const wave =
    0.55 +
    0.45 * Math.sin(x * 0.065 + 0.7) * Math.cos(z * 0.058 - 0.4) +
    0.26 * Math.sin((x + z) * 0.11);
  return Math.max(0, wave * 0.92 * blend);
}

// ---------------------------------------------------------------------------
// C1-Continuous 2D XZ Biome Route Graph (Real Turns & Sweeping Curves, Zero-GC)
// ---------------------------------------------------------------------------

type RouteSegKind = 'straight' | 'turnLeft90' | 'turnRight90' | 'sweepLeft' | 'sweepRight';

interface RouteSegment {
  readonly index: number;
  readonly kind: RouteSegKind;
  readonly startS: number;
  readonly endS: number;
  readonly length: number;
  readonly startX: number;
  readonly startZ: number;
  readonly startHeading: number;
  readonly radius: number;
  readonly turnAngle: number;
  readonly streetName: string;
}

interface RouteSample {
  x: number;
  z: number;
  heading: number;
  tx: number;
  tz: number;
  curvature: number;
  segIdx: number;
  streetName: string;
}

const MAX_ROUTE_SEGMENTS = 512;

class BiomeRouteGraph {
  private readonly biome: MapBiomeKind;
  private readonly segments: RouteSegment[] = [];
  private totalLength = 0;

  constructor(biome: MapBiomeKind) {
    this.biome = biome;
    this.ensureLength(240);
  }

  getSegmentCount(): number {
    return this.segments.length;
  }

  getSegment(idx: number): RouteSegment {
    return this.segments[idx];
  }

  ensureLength(targetS: number): void {
    const needed = Math.max(240, targetS + 180);
    const streets = BIOME_STREETS[this.biome];
    const seedSalt = this.biome === 'cityscape' ? 97 : this.biome === 'highway' ? 313 : 719;

    while (this.totalLength < needed && this.segments.length < MAX_ROUTE_SEGMENTS) {
      const idx = this.segments.length;
      const prev = idx > 0 ? this.segments[idx - 1] : null;
      const startS = prev ? prev.endS : 0;
      let startX = 0;
      let startZ = 18;
      let startHeading = 0;

      if (prev) {
        const endPos = this.evalSegmentEnd(prev);
        startX = endPos.x;
        startZ = endPos.z;
        startHeading = endPos.heading;
      }

      const h = hashUint(idx * 48271 + seedSalt);
      const isTurn = idx % 2 === 1;
      let kind: RouteSegKind = 'straight';
      let radius = 0;
      let turnAngle = 0;
      let length = 40;

      if (this.biome === 'cityscape') {
        // Exact Pass 1 Cityscape 90-degree & sweeping avenue turn profile
        if (!isTurn) {
          length = idx === 0 ? 20 : 34 + (h % 3) * 10;
        } else {
          const turnChoice = idx === 1 ? 0 : h % 4;
          if (turnChoice === 0) {
            kind = 'turnRight90';
            radius = 14.5;
            turnAngle = Math.PI * 0.5;
          } else if (turnChoice === 1) {
            kind = 'turnLeft90';
            radius = 14.5;
            turnAngle = -Math.PI * 0.5;
          } else if (turnChoice === 2) {
            kind = 'sweepRight';
            radius = 25.0;
            turnAngle = Math.PI * 0.28;
          } else {
            kind = 'sweepLeft';
            radius = 25.0;
            turnAngle = -Math.PI * 0.28;
          }
          length = Math.abs(turnAngle) * radius;
        }
      } else if (this.biome === 'highway') {
        // Sweeping curved multi-lane expressway with long fast straights & wide banked arcs
        if (!isTurn) {
          length = idx === 0 ? 26 : 38 + (h % 4) * 9;
        } else {
          const goRight = idx === 1 ? true : (h & 1) === 0;
          kind = goRight ? 'sweepRight' : 'sweepLeft';
          radius = 38.0 + ((h >> 2) % 4) * 5.5;
          const arcMag = Math.PI * (0.24 + ((h >> 5) % 4) * 0.045);
          turnAngle = goRight ? arcMag : -arcMag;
          length = Math.abs(turnAngle) * radius;
        }
      } else {
        // Countryside: picturesque winding 2-lane road with frequent gentle & sweeping bends
        if (!isTurn) {
          length = idx === 0 ? 18 : 18 + (h % 3) * 7;
        } else {
          const goRight = idx === 1 ? false : ((idx >> 1) + (h & 1)) % 2 === 0;
          kind = goRight ? 'sweepRight' : 'sweepLeft';
          radius = 20.5 + ((h >> 2) % 4) * 3.2;
          const arcMag = Math.PI * (0.30 + ((h >> 5) % 4) * 0.055);
          turnAngle = goRight ? arcMag : -arcMag;
          length = Math.abs(turnAngle) * radius;
        }
      }

      const streetName = streets[(Math.floor(idx / 2) + (h & 3)) % streets.length];
      const seg: RouteSegment = {
        index: idx,
        kind,
        startS,
        endS: startS + length,
        length,
        startX,
        startZ,
        startHeading,
        radius,
        turnAngle,
        streetName,
      };
      this.segments.push(seg);
      this.totalLength = seg.endS;
    }
  }

  private evalSegmentEnd(seg: RouteSegment): { x: number; z: number; heading: number } {
    if (seg.kind === 'straight') {
      return {
        x: seg.startX + Math.sin(seg.startHeading) * seg.length,
        z: seg.startZ - Math.cos(seg.startHeading) * seg.length,
        heading: seg.startHeading,
      };
    }
    const endHeading = seg.startHeading + seg.turnAngle;
    if (seg.turnAngle > 0) {
      const cx = seg.startX + seg.radius * Math.cos(seg.startHeading);
      const cz = seg.startZ + seg.radius * Math.sin(seg.startHeading);
      return {
        x: cx - seg.radius * Math.cos(endHeading),
        z: cz - seg.radius * Math.sin(endHeading),
        heading: endHeading,
      };
    }
    const cx = seg.startX - seg.radius * Math.cos(seg.startHeading);
    const cz = seg.startZ - seg.radius * Math.sin(seg.startHeading);
    return {
      x: cx + seg.radius * Math.cos(endHeading),
      z: cz + seg.radius * Math.sin(endHeading),
      heading: endHeading,
    };
  }

  sampleAt(sRaw: number, out: RouteSample): void {
    const s = Math.max(0, sRaw);
    this.ensureLength(s);

    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.segments[mid].endS < s) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const seg = this.segments[lo];
    const localS = Math.max(0, Math.min(seg.length, s - seg.startS));

    if (seg.kind === 'straight' || seg.radius <= 0.01) {
      const h = seg.startHeading;
      const tx = Math.sin(h);
      const tz = -Math.cos(h);
      out.x = seg.startX + tx * localS;
      out.z = seg.startZ + tz * localS;
      out.heading = h;
      out.tx = tx;
      out.tz = tz;
      out.curvature = 0;
      out.segIdx = seg.index;
      out.streetName = seg.streetName;
      return;
    }

    const u = localS / seg.length;
    const h = seg.startHeading + seg.turnAngle * u;
    if (seg.turnAngle > 0) {
      const cx = seg.startX + seg.radius * Math.cos(seg.startHeading);
      const cz = seg.startZ + seg.radius * Math.sin(seg.startHeading);
      out.x = cx - seg.radius * Math.cos(h);
      out.z = cz - seg.radius * Math.sin(h);
      out.curvature = 1 / seg.radius;
    } else {
      const cx = seg.startX - seg.radius * Math.cos(seg.startHeading);
      const cz = seg.startZ - seg.radius * Math.sin(seg.startHeading);
      out.x = cx + seg.radius * Math.cos(h);
      out.z = cz + seg.radius * Math.sin(h);
      out.curvature = -1 / seg.radius;
    }
    out.heading = h;
    out.tx = Math.sin(h);
    out.tz = -Math.cos(h);
    out.segIdx = seg.index;
    out.streetName = seg.streetName;
  }

  findUpcomingTurn(
    sRaw: number
  ): { direction: UpcomingTurnDirection; distanceMeters: number; streetName: string } {
    return computeUnifiedLookaheadTurn(this, sRaw);
  }
}

const _lookSampleNear: RouteSample = {
  x: 0,
  z: 0,
  heading: 0,
  tx: 0,
  tz: -1,
  curvature: 0,
  segIdx: 0,
  streetName: '',
};
const _lookSampleFar: RouteSample = {
  x: 0,
  z: 0,
  heading: 0,
  tx: 0,
  tz: -1,
  curvature: 0,
  segIdx: 0,
  streetName: '',
};

export function computeUnifiedLookaheadTurn(
  route: BiomeRouteGraph,
  sRaw: number
): { direction: UpcomingTurnDirection; distanceMeters: number; streetName: string } {
  const s = Math.max(0, sRaw);
  route.ensureLength(s + 140);
  const segCount = route.getSegmentCount();
  let lo = 0;
  let hi = Math.max(0, segCount - 1);
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (route.getSegment(mid).endS < s) lo = mid + 1;
    else hi = mid;
  }

  const cur = route.getSegment(lo);
  const nextSeg = route.getSegment(Math.min(segCount - 1, lo + 1));

  if (cur.kind !== 'straight') {
    const remainingCurve = cur.endS - s;
    if (remainingCurve > 2.0) {
      return {
        direction: cur.turnAngle < 0 ? 'left' : 'right',
        distanceMeters: Math.max(5, Math.round(remainingCurve * 2)),
        streetName: nextSeg ? nextSeg.streetName : cur.streetName,
      };
    }
  }

  // Scan further ahead along upcoming segments (up to 68m) so turn arrows anticipate curves cleanly
  for (let i = lo + 1; i < segCount; i++) {
    const cand = route.getSegment(i);
    const dist = Math.max(0, cand.startS - s);
    if (dist > 68) break;
    if (cand.kind !== 'straight') {
      const afterTurn = route.getSegment(Math.min(segCount - 1, i + 1));
      return {
        direction: cand.turnAngle < 0 ? 'left' : 'right',
        distanceMeters: Math.max(10, Math.round(dist * 4)),
        streetName: afterTurn ? afterTurn.streetName : cand.streetName,
      };
    }
  }

  // Tangent lookahead safety check so visible forward road bends always agree with HUD arrow
  route.sampleAt(s + 4, _lookSampleNear);
  route.sampleAt(s + 48, _lookSampleFar);
  const deltaHeading = wrapAngle(_lookSampleFar.heading - _lookSampleNear.heading);
  if (Math.abs(deltaHeading) > 0.14) {
    return {
      direction: deltaHeading < 0 ? 'left' : 'right',
      distanceMeters: 80,
      streetName: nextSeg ? nextSeg.streetName : cur.streetName,
    };
  }

  if (nextSeg && nextSeg.kind !== 'straight') {
    const dist = Math.max(0, nextSeg.startS - s);
    return {
      direction: 'straight',
      distanceMeters: Math.max(40, Math.round(dist * 4)),
      streetName: cur.streetName,
    };
  }

  return {
    direction: 'straight',
    distanceMeters: 150,
    streetName: nextSeg && cur.kind !== 'straight' ? nextSeg.streetName : cur.streetName,
  };
}

const GANTRY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'into', 'your', 'you',
  'are', 'was', 'were', 'been', 'have', 'just', 'like', 'when', 'what', 'where',
  'here', 'there', 'they', 'them', 'then', 'than', 'will', 'would', 'could',
  'should', 'about', 'around', 'through', 'under', 'over', 'again', 'still',
  'even', 'only', 'very', 'much', 'more', 'most', 'some', 'such', 'every',
  'each', 'all', 'not', 'but', 'out', 'off', 'now', 'its', 'our', 'his', 'her',
  'she', 'him', 'cant', 'dont', 'wont', 'into', 'onto', 'upon',
]);

function extractLyricSectionAndKeywords(
  lyrics: Lyrics | null | undefined,
  gantryIndex: number
): { section: string; primaryKeyword: string; secondaryKeyword: string } {
  let section = gantryIndex % 3 === 0 ? 'CHORUS' : gantryIndex % 3 === 1 ? 'VERSE' : 'BRIDGE';
  let primaryKeyword = '';
  let secondaryKeyword = '';

  if (lyrics && lyrics.lines.length > 0) {
    const freq = new Map<string, number>();
    const keywords: string[] = [];
    const seenKw = new Set<string>();
    const lineLimit = Math.min(48, lyrics.lines.length);

    for (let i = 0; i < lineLimit; i++) {
      const raw = (lyrics.lines[i].text || '').trim();
      if (!raw) continue;
      const lower = raw.toLowerCase();
      freq.set(lower, (freq.get(lower) ?? 0) + 1);

      const tokens = raw.replace(/[^a-z0-9\s'-]/gi, ' ').split(/\s+/);
      for (let t = 0; t < tokens.length; t++) {
        const clean = tokens[t].trim();
        const lc = clean.toLowerCase();
        if (clean.length >= 4 && !GANTRY_STOP_WORDS.has(lc) && !seenKw.has(lc)) {
          seenKw.add(lc);
          keywords.push(clean.toUpperCase());
        }
      }
    }

    const lineSample = lyrics.lines[((gantryIndex % lineLimit) + lineLimit) % lineLimit];
    if (lineSample) {
      const count = freq.get((lineSample.text || '').trim().toLowerCase()) ?? 1;
      if (count >= 2) section = 'CHORUS';
      else if (gantryIndex % 5 === 4) section = 'BRIDGE';
      else section = `VERSE ${((gantryIndex % 2) + 1)}`;
    }

    if (keywords.length > 0) {
      const i1 = ((gantryIndex % keywords.length) + keywords.length) % keywords.length;
      const i2 = ((gantryIndex + 2) % keywords.length + keywords.length) % keywords.length;
      primaryKeyword = keywords[i1];
      secondaryKeyword = keywords[i2];
      if (i1 + 1 < keywords.length && primaryKeyword.length <= 8 && keywords[i1 + 1].length <= 8) {
        primaryKeyword = `${primaryKeyword} ${keywords[i1 + 1]}`;
      }
    }
  }

  return { section, primaryKeyword, secondaryKeyword };
}

export function buildHighwayGantryDescriptor(
  gantryIndex: number,
  distAhead: number,
  track: StyleTrackMetadata | null | undefined,
  lyrics: Lyrics | null | undefined,
  bpm: number,
  turnDirection: UpcomingTurnDirection
): HighwayGantryDescriptor {
  const safeDist = Number.isFinite(distAhead) ? Math.max(0, distAhead) : 32;
  const distanceLabel =
    safeDist > 68
      ? '0.8 MI'
      : safeDist > 46
      ? '0.4 MI'
      : safeDist > 24
      ? '0.2 MI'
      : safeDist > 10
      ? '0.1 MI'
      : 'EXIT NOW';
  const arrowGlyph =
    turnDirection === 'left' ? '↖' : turnDirection === 'right' ? '↗' : '↑';

  const roundedBpm = Math.max(
    50,
    Math.min(
      240,
      Math.round(
        Number.isFinite(bpm) && bpm > 0
          ? bpm
          : typeof track?.bpm === 'number' && Number.isFinite(track.bpm) && track.bpm > 0
          ? track.bpm
          : 120
      )
    )
  );
  const rawTitle = (track?.title || '').trim();
  const rawArtist = (track?.artist || '').trim();
  const rawAlbum = (track?.album || '').trim();
  const trackTitleUpper = (rawTitle || 'NIGHT DRIVE').toUpperCase().slice(0, 22);
  const artistUpper = (rawArtist || rawAlbum || 'LIVE ROUTE').toUpperCase().slice(0, 22);

  const { section, primaryKeyword, secondaryKeyword } = extractLyricSectionAndKeywords(
    lyrics,
    Math.max(0, gantryIndex)
  );
  const exitNum = 12 + ((Math.max(0, gantryIndex) * 7) % 80);
  const mode = ((gantryIndex % 4) + 4) % 4;

  if (mode === 0) {
    return {
      shield: 'I-280',
      header: `NORTH · ${section}`,
      destination: trackTitleUpper,
      distanceLabel,
      arrowGlyph,
    };
  }
  if (mode === 1) {
    return {
      shield: 'US 101',
      header: `EXPRESS · ${roundedBpm} BPM`,
      destination: artistUpper,
      distanceLabel,
      arrowGlyph,
    };
  }
  if (mode === 2) {
    return {
      shield: 'I-280',
      header: `${section} · EXIT ${exitNum}`,
      destination: (primaryKeyword || rawAlbum.toUpperCase() || trackTitleUpper).slice(0, 22),
      distanceLabel,
      arrowGlyph,
    };
  }
  return {
    shield: 'SR-1',
    header: `NEXT · ${roundedBpm} BPM`,
    destination: (secondaryKeyword || trackTitleUpper).slice(0, 22),
    distanceLabel,
    arrowGlyph,
  };
}

// ---------------------------------------------------------------------------
// Pre-allocated Pool Constants
// ---------------------------------------------------------------------------

const ROAD_SEGMENTS = 128;
const ROAD_LOOK_BACK = 22.0;
const ROAD_LOOK_AHEAD = 235.0;
const ROAD_SPAN = ROAD_LOOK_BACK + ROAD_LOOK_AHEAD;

const LANE_DASH_COUNT = 84; // up to 4 lanes x 21 dashes
const CHEVRON_COUNT = 20;
const CROSSWALK_STRIPE_COUNT = 48;
const TRAFFIC_LIGHT_COUNT = 16;

// Cityscape pools
const CITY_GRID_RADIUS = 6;
const CITY_BLOCK_COUNT = 220;
const CITY_WINDOW_COUNT = 240;
const CITY_PARK_COUNT = 44;
const CITY_TREE_COUNT = 104;
const CITY_SIDEWALK_COUNT = 84;
const CITY_LAMP_COUNT = 48;
const NIGHT_STAR_COUNT = 120;

// Highway pools
const HIGHWAY_OVERPASS_COUNT = 4;
const HIGHWAY_SIGN_COUNT = 4;
const HIGHWAY_EXIT_RAMP_COUNT = 4;
const HIGHWAY_GUARD_COUNT = 64;
const HIGHWAY_TREE_COUNT = 96;

// Countryside pools
const COUNTRY_HILL_COUNT = 48;
const COUNTRY_MEADOW_COUNT = 44;
const COUNTRY_TREE_COUNT = 144;
const COUNTRY_FENCE_COUNT = 72;
const COUNTRY_COTTAGE_COUNT = 16;

const ROUTE_CLEARANCE_SAMPLES = 52;
const MAX_PROJECTED_CALLOUTS = 4;
const HIGHWAY_LANE_OFFSETS: readonly number[] = [-3.25, -1.75, 1.75, 3.25];

interface ThreeMapsState {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly fog: THREE.FogExp2;
  readonly camera: THREE.PerspectiveCamera;
  readonly skyTextures: Record<MapTimeOfDay, THREE.CanvasTexture | null>;
  readonly dynamicSkyCanvas: HTMLCanvasElement | null;
  readonly dynamicSkyCtx: CanvasRenderingContext2D | null;
  readonly dynamicSkyTexture: THREE.CanvasTexture | null;
  readonly nightStarsPoints: THREE.Points;
  readonly nightStarsMat: THREE.PointsMaterial;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly groundMesh: THREE.Mesh;
  readonly groundMat: THREE.MeshLambertMaterial;
  readonly roadMesh: THREE.Mesh;
  readonly roadGeo: THREE.BufferGeometry;
  readonly roadPosArr: Float32Array;
  readonly roadMat: THREE.MeshLambertMaterial;
  readonly shoulderMesh: THREE.Mesh;
  readonly shoulderGeo: THREE.BufferGeometry;
  readonly shoulderPosArr: Float32Array;
  readonly shoulderMat: THREE.MeshLambertMaterial;
  readonly routeMesh: THREE.Mesh;
  readonly routeGeo: THREE.BufferGeometry;
  readonly routePosArr: Float32Array;
  readonly routeMat: THREE.MeshBasicMaterial;
  readonly routeCoreMesh: THREE.Mesh;
  readonly routeCoreGeo: THREE.BufferGeometry;
  readonly routeCorePosArr: Float32Array;
  readonly routeCoreMat: THREE.MeshBasicMaterial;
  readonly laneDashMesh: THREE.InstancedMesh;
  readonly laneDashMat: THREE.MeshBasicMaterial;
  readonly chevronMesh: THREE.InstancedMesh;
  readonly chevronMat: THREE.MeshBasicMaterial;
  // Sleek White CarPlay Sedan + Grounded Pivot + Route Shield Pill
  readonly carGroup: THREE.Group;
  readonly carBodyPivot: THREE.Group;
  readonly headlightPoolMesh: THREE.Mesh;
  readonly carHeadlightBeamMat: THREE.MeshBasicMaterial;
  readonly carTaillightMat: THREE.MeshBasicMaterial;
  readonly carTurnLeftMat: THREE.MeshBasicMaterial;
  readonly carTurnRightMat: THREE.MeshBasicMaterial;
  readonly carHaloMesh: THREE.Mesh;
  readonly carHaloMat: THREE.MeshBasicMaterial;
  readonly shieldMat: THREE.MeshBasicMaterial;
  readonly shieldTextures: Record<MapBiomeKind, THREE.CanvasTexture | null>;
  // Biome 1: Cityscape
  readonly cityGroup: THREE.Group;
  readonly crosswalkMesh: THREE.InstancedMesh;
  readonly crosswalkMat: THREE.MeshBasicMaterial;
  readonly citySidewalkMesh: THREE.InstancedMesh;
  readonly citySidewalkMat: THREE.MeshLambertMaterial;
  readonly cityLampPoleMesh: THREE.InstancedMesh;
  readonly cityLampGlowMesh: THREE.InstancedMesh;
  readonly cityBlocksMesh: THREE.InstancedMesh;
  readonly cityBlocksMat: THREE.MeshLambertMaterial;
  readonly citySetbacksMesh: THREE.InstancedMesh;
  readonly citySetbacksMat: THREE.MeshLambertMaterial;
  readonly cityRoofsMesh: THREE.InstancedMesh;
  readonly cityRoofsMat: THREE.MeshLambertMaterial;
  readonly cityWindowsMesh: THREE.InstancedMesh;
  readonly cityWindowsMat: THREE.MeshBasicMaterial;
  readonly cityParksMesh: THREE.InstancedMesh;
  readonly cityParksMat: THREE.MeshLambertMaterial;
  readonly cityTreeTrunksMesh: THREE.InstancedMesh;
  readonly cityTreesMesh: THREE.InstancedMesh;
  readonly cityTreesMat: THREE.MeshLambertMaterial;
  readonly trafficPoleMesh: THREE.InstancedMesh;
  readonly trafficGlowMesh: THREE.InstancedMesh;
  readonly trafficGlowMat: THREE.MeshBasicMaterial;
  // Biome 2: Highway
  readonly highwayGroup: THREE.Group;
  readonly overpassDeckMesh: THREE.InstancedMesh;
  readonly overpassDeckMat: THREE.MeshLambertMaterial;
  readonly overpassRailMesh: THREE.InstancedMesh;
  readonly overpassRailMat: THREE.MeshLambertMaterial;
  readonly overpassPillarMesh: THREE.InstancedMesh;
  readonly highwayGantryBeamMesh: THREE.InstancedMesh;
  readonly highwaySignPoles: THREE.InstancedMesh;
  readonly highwaySignBoardMeshes: THREE.Mesh[];
  readonly highwaySignBoardMats: THREE.MeshBasicMaterial[];
  readonly highwaySignCanvases: Array<HTMLCanvasElement | null>;
  readonly highwaySignCtxs: Array<CanvasRenderingContext2D | null>;
  readonly highwaySignTextures: Array<THREE.CanvasTexture | null>;
  readonly highwaySignKeys: string[];
  readonly highwayExitRampMesh: THREE.InstancedMesh;
  readonly highwayExitRailMesh: THREE.InstancedMesh;
  readonly highwayGuardMesh: THREE.InstancedMesh;
  readonly highwayTreesTrunk: THREE.InstancedMesh;
  readonly highwayTreesCrown: THREE.InstancedMesh;
  readonly highwayTreesCrownMat: THREE.MeshLambertMaterial;
  // Biome 3: Countryside
  readonly countryGroup: THREE.Group;
  readonly countryMeadowsMesh: THREE.InstancedMesh;
  readonly countryMeadowsMat: THREE.MeshLambertMaterial;
  readonly riverGeo: THREE.BufferGeometry;
  readonly riverPosArr: Float32Array;
  readonly riverMat: THREE.MeshBasicMaterial;
  readonly riverBankGeo: THREE.BufferGeometry;
  readonly riverBankPosArr: Float32Array;
  readonly riverBankMat: THREE.MeshLambertMaterial;
  readonly countryHillsMesh: THREE.InstancedMesh;
  readonly countryHillsMat: THREE.MeshLambertMaterial;
  readonly countryHillCapsMesh: THREE.InstancedMesh;
  readonly countryHillCapsMat: THREE.MeshLambertMaterial;
  readonly countryTreesTrunk: THREE.InstancedMesh;
  readonly countryTreesCrown: THREE.InstancedMesh;
  readonly countryTreesCrownMat: THREE.MeshLambertMaterial;
  readonly countryFenceMesh: THREE.InstancedMesh;
  readonly countryFenceMat: THREE.MeshLambertMaterial;
  readonly countryBarnBodyMesh: THREE.InstancedMesh;
  readonly countryBarnBodyMat: THREE.MeshLambertMaterial;
  readonly countryBarnRoofMesh: THREE.InstancedMesh;
  readonly countryBarnRoofMat: THREE.MeshLambertMaterial;
  readonly countryBarnWindowMesh: THREE.InstancedMesh;
  readonly countryBarnWindowMat: THREE.MeshBasicMaterial;
  readonly disposables: Array<{ dispose: () => void }>;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpHexIntoColor(hexA: number, hexB: number, t: number, out: THREE.Color): THREE.Color {
  const rA = (hexA >> 16) & 255;
  const gA = (hexA >> 8) & 255;
  const bA = hexA & 255;
  const rB = (hexB >> 16) & 255;
  const gB = (hexB >> 8) & 255;
  const bB = hexB & 255;
  out.setRGB(
    lerpNum(rA, rB, t) / 255,
    lerpNum(gA, gB, t) / 255,
    lerpNum(bA, bB, t) / 255
  );
  return out;
}

function lerpHexCss(hexA: number, hexB: number, t: number): string {
  if (t <= 0.001) return `#${hexA.toString(16).padStart(6, '0')}`;
  if (t >= 0.999) return `#${hexB.toString(16).padStart(6, '0')}`;
  const r = Math.round(lerpNum((hexA >> 16) & 255, (hexB >> 16) & 255, t));
  const g = Math.round(lerpNum((hexA >> 8) & 255, (hexB >> 8) & 255, t));
  const b = Math.round(lerpNum(hexA & 255, hexB & 255, t));
  return `rgb(${r}, ${g}, ${b})`;
}

function parseHexNumber(css: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(css.trim());
  return m ? parseInt(m[1], 16) : 0x1b2538;
}

function paintSkyGradientToCanvas(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  palA: MapPaletteSpec,
  palB: MapPaletteSpec,
  blendT: number,
  timeA: MapTimeOfDay,
  timeB: MapTimeOfDay
): void {
  const topCss = lerpHexCss(parseHexNumber(palA.skyTop), parseHexNumber(palB.skyTop), blendT);
  const midCss = lerpHexCss(parseHexNumber(palA.skyMid), parseHexNumber(palB.skyMid), blendT);
  const horCss = lerpHexCss(parseHexNumber(palA.skyHorizon), parseHexNumber(palB.skyHorizon), blendT);
  const fogCss = lerpHexCss(palA.fogHex, palB.fogHex, blendT);

  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, topCss);
  grad.addColorStop(0.42, midCss);
  grad.addColorStop(0.62, horCss);
  grad.addColorStop(0.76, fogCss);
  grad.addColorStop(1, fogCss);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  const sunsetFactor =
    (timeA === 'sunset' ? 1 - blendT : 0) + (timeB === 'sunset' ? blendT : 0);
  if (sunsetFactor > 0.02) {
    const sunGrad = g.createRadialGradient(w * 0.5, h * 0.58, 2, w * 0.5, h * 0.58, w * 0.54);
    sunGrad.addColorStop(0, `rgba(255, 232, 188, ${(0.72 * sunsetFactor).toFixed(3)})`);
    sunGrad.addColorStop(0.48, `rgba(251, 156, 84, ${(0.30 * sunsetFactor).toFixed(3)})`);
    sunGrad.addColorStop(1, 'rgba(251, 156, 84, 0)');
    g.fillStyle = sunGrad;
    g.fillRect(0, h * 0.25, w, h * 0.62);
  }

  const nightFactor =
    (timeA === 'night' ? 1 - blendT : 0) + (timeB === 'night' ? blendT : 0);
  if (nightFactor > 0.02) {
    g.save();
    g.fillStyle = `rgba(226, 232, 240, ${(0.55 * nightFactor).toFixed(3)})`;
    for (let s = 0; s < 16; s++) {
      const sh = hashUint(s * 97 + 13);
      const sx = (sh % (w - 4)) + 2;
      const sy = ((sh >> 8) % Math.max(8, Math.round(h * 0.44))) + 3;
      const sr = (sh & 1) === 0 ? 1.1 : 0.7;
      g.fillRect(sx, sy, sr, sr);
    }
    // Subtle distant horizon skyline silhouette
    g.fillStyle = `rgba(14, 21, 36, ${(0.45 * nightFactor).toFixed(3)})`;
    const horizonBase = Math.round(h * 0.62);
    for (let b = 0; b < 8; b++) {
      const bh = 4 + (hashUint(b * 37 + 5) % 9);
      const bw = Math.max(4, Math.round(w / 8));
      g.fillRect(b * bw, horizonBase - bh, bw - 1, bh);
    }
    g.restore();
  }
}

function createSkyGradientTexture(
  palette: MapPaletteSpec,
  timeOfDay: MapTimeOfDay
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d');
  if (!g) return null;

  paintSkyGradientToCanvas(g, 64, 128, palette, palette, 1, timeOfDay, timeOfDay);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCityWindowGridTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  if (!g) return null;

  g.fillStyle = '#000000';
  g.fillRect(0, 0, 128, 128);

  const cols = 8;
  const rows = 12;
  const cellW = 128 / cols;
  const cellH = 128 / rows;
  for (let r = 1; r < rows - 1; r++) {
    for (let col = 0; col < cols; col++) {
      const h = hashUint(r * 131 + col * 19 + 7);
      if (h % 5 === 0) continue;
      const lum = 140 + (h % 115);
      g.fillStyle = `rgb(${lum}, ${Math.round(lum * 0.96)}, ${Math.round(lum * 0.88)})`;
      g.fillRect(
        Math.round(col * cellW + 3),
        Math.round(r * cellH + 2.5),
        Math.max(4, Math.round(cellW - 6)),
        Math.max(3, Math.round(cellH - 5))
      );
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRouteShieldTexture(label: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d');
  if (!g) return null;

  g.clearRect(0, 0, 256, 96);
  drawRoundedRectPath(g, 8, 8, 240, 80, 26);
  g.fillStyle = '#0A84FF';
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  g.stroke();

  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = "800 40px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
  g.fillText(label, 128, 50);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintHighwayGantryCanvas(
  g: CanvasRenderingContext2D,
  desc: HighwayGantryDescriptor
): void {
  const w = 512;
  const h = 160;
  g.clearRect(0, 0, w, h);

  drawRoundedRectPath(g, 6, 6, w - 12, h - 12, 16);
  g.fillStyle = '#0b6640';
  g.fill();
  g.lineWidth = 4.5;
  g.strokeStyle = '#f8fafc';
  g.stroke();

  // Interstate shield badge on left (generous vertical clearance)
  drawRoundedRectPath(g, 24, 22, 118, 52, 12);
  g.fillStyle = '#0A84FF';
  g.fill();
  g.lineWidth = 2.5;
  g.strokeStyle = '#ffffff';
  g.stroke();

  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = "800 26px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
  g.fillText(desc.shield, 83, 49, 106);

  // Header row (clean inner vertical clearance from top edge & steel truss)
  g.textAlign = 'left';
  g.fillStyle = '#f8fafc';
  g.font = "800 28px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
  g.fillText(desc.header, 160, 49, 324);

  // Divider hairline
  g.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(24, 88);
  g.lineTo(w - 24, 88);
  g.stroke();

  // Bottom row: Song/Lyric Destination + Arrow + Right-aligned distance badge
  const distText = `${desc.arrowGlyph}  ${desc.distanceLabel}`;
  g.font = "800 24px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
  const distPillW = Math.min(164, Math.max(106, g.measureText(distText).width + 26));
  const distPillX = w - 24 - distPillW;

  drawRoundedRectPath(g, distPillX, 101, distPillW, 38, 10);
  g.fillStyle = 'rgba(15, 23, 42, 0.42)';
  g.fill();

  g.fillStyle = '#fde68a';
  g.textAlign = 'center';
  g.fillText(distText, distPillX + distPillW * 0.5, 121, distPillW - 14);

  g.textAlign = 'left';
  g.fillStyle = '#ffffff';
  g.font = "700 26px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
  g.fillText(desc.destination, 26, 121, Math.max(120, distPillX - 38));
}

function createHeadlightPoolTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g) return null;

  g.clearRect(0, 0, c.width, c.height);
  // Dual soft radial warm cones overlapping cleanly on the road surface ahead of the bumper
  const drawBeam = (bx: number) => {
    const grad = g.createRadialGradient(bx, c.height * 0.88, 6, bx, c.height * 0.44, c.height * 0.56);
    grad.addColorStop(0.0, 'rgba(255, 248, 224, 0.48)');
    grad.addColorStop(0.32, 'rgba(255, 240, 198, 0.24)');
    grad.addColorStop(0.68, 'rgba(255, 228, 175, 0.08)');
    grad.addColorStop(1.0, 'rgba(255, 220, 160, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(bx, c.height * 0.52, c.width * 0.34, c.height * 0.46, 0, 0, Math.PI * 2);
    g.fill();
  };
  drawBeam(c.width * 0.36);
  drawBeam(c.width * 0.64);

  // Soft perimeter feather mask so canvas edges never produce rectangular seams
  g.globalCompositeOperation = 'destination-in';
  const mask = g.createRadialGradient(
    c.width * 0.5,
    c.height * 0.58,
    c.width * 0.14,
    c.width * 0.5,
    c.height * 0.52,
    c.height * 0.48
  );
  mask.addColorStop(0.0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.65, 'rgba(255,255,255,0.72)');
  mask.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = mask;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRibbonGeometry(segments: number): {
  geo: THREE.BufferGeometry;
  pos: Float32Array;
} {
  const vertCount = (segments + 1) * 2;
  const pos = new Float32Array(vertCount * 3);
  const indices = new Uint16Array(segments * 6);
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    const idx = i * 6;
    indices[idx] = a;
    indices[idx + 1] = b;
    indices[idx + 2] = c;
    indices[idx + 3] = b;
    indices[idx + 4] = d;
    indices[idx + 5] = c;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  const normals = new Float32Array(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    normals[i * 3 + 1] = 1;
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return { geo, pos };
}

function pointToSegmentDistSq2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return wx * wx + wz * wz;
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) {
    const dx = px - bx;
    const dz = pz - bz;
    return dx * dx + dz * dz;
  }
  const b = c1 / c2;
  const projX = ax + b * vx;
  const projZ = az + b * vz;
  const dx = px - projX;
  const dz = pz - projZ;
  return dx * dx + dz * dz;
}

export class Maps3DScene {
  private readonly routes: Record<MapBiomeKind, BiomeRouteGraph> = {
    cityscape: new BiomeRouteGraph('cityscape'),
    highway: new BiomeRouteGraph('highway'),
    countryside: new BiomeRouteGraph('countryside'),
  };
  private threeState: ThreeMapsState | null = null;
  private threeAttempted = false;
  private threeActive = false;
  private width = 960;
  private height = 540;
  private dpr = 1;

  private env: MapEnvironment = {
    biome: 'cityscape',
    timeOfDay: 'night',
    cameraDistance: BIOME_CAMERA_SPECS.cityscape.distance,
    cameraHeight: BIOME_CAMERA_SPECS.cityscape.height,
    cameraFov: BIOME_CAMERA_SPECS.cityscape.fov,
    upcomingTurn: 'straight',
    distanceToTurnMeters: 120,
    upcomingStreetName: BIOME_CAMERA_SPECS.cityscape.defaultStreet,
    routeShieldLabel: BIOME_CAMERA_SPECS.cityscape.shieldLabel,
    transitionProgress: 1,
    previousBiome: 'cityscape',
    previousTimeOfDay: 'night',
  };
  private cachedTrackKey = '';
  private cachedLyricsRef: Lyrics | null = null;
  private cachedScenePref: MapScenePreference = 'auto';
  private cachedTimePref: MapTimePreference = 'auto';
  private cachedPaletteL = -1;
  private cachedPaletteH = -1;
  private cachedBpmBucket = -1;
  private appliedBiome: MapBiomeKind | null = null;
  private appliedTimeOfDay: MapTimeOfDay | null = null;
  private appliedFromTimeOfDay: MapTimeOfDay | null = null;
  private appliedTransitionT = -1;
  private activePoseBiome: MapBiomeKind = 'cityscape';

  private hasInitializedEnv = false;
  private transitionActive = false;
  private transitionElapsed = 1.1;
  private readonly transitionDuration = 1.1;
  private fromBiome: MapBiomeKind = 'cityscape';
  private fromTimeOfDay: MapTimeOfDay = 'night';
  private fromCamDist = BIOME_CAMERA_SPECS.cityscape.distance;
  private fromCamHeight = BIOME_CAMERA_SPECS.cityscape.height;
  private fromCamFov = BIOME_CAMERA_SPECS.cityscape.fov;
  private fromLookAhead = BIOME_CAMERA_SPECS.cityscape.lookAhead;
  private fromLookY = BIOME_CAMERA_SPECS.cityscape.lookY;
  private fromRoadHalfW = BIOME_CAMERA_SPECS.cityscape.roadHalfW;
  private fromShoulderExtraW = BIOME_CAMERA_SPECS.cityscape.shoulderExtraW;
  private fromRouteHalfW = BIOME_CAMERA_SPECS.cityscape.routeHalfW;
  private curCamDist = BIOME_CAMERA_SPECS.cityscape.distance;
  private curCamHeight = BIOME_CAMERA_SPECS.cityscape.height;
  private curCamFov = BIOME_CAMERA_SPECS.cityscape.fov;
  private curLookAhead = BIOME_CAMERA_SPECS.cityscape.lookAhead;
  private curLookY = BIOME_CAMERA_SPECS.cityscape.lookY;
  private curRoadHalfW = BIOME_CAMERA_SPECS.cityscape.roadHalfW;
  private curShoulderExtraW = BIOME_CAMERA_SPECS.cityscape.shoulderExtraW;
  private curRouteHalfW = BIOME_CAMERA_SPECS.cityscape.routeHalfW;
  private displayBiome: MapBiomeKind = 'cityscape';
  private currentTrackRef: StyleTrackMetadata | null = null;
  private currentBpmVal = 108;

  private milestones: MapRoadMilestone[] = [];

  // Continuous driving & orbiting chase-camera state (zero GC)
  private travelDistance = 0;
  private smoothedCarX = 0;
  private smoothedCarZ = 18;
  private smoothedCarHeading = 0;
  private smoothedCarBank = 0;
  private smoothedCarPitch = 0;
  private chaseHeading = 0;
  private beatPulse = 0;
  private lastTimeSec = -1;

  // Pre-allocated zero-GC scratch objects & typed arrays
  private readonly countryHillX = new Float32Array(COUNTRY_HILL_COUNT);
  private readonly countryHillZ = new Float32Array(COUNTRY_HILL_COUNT);
  private readonly countryHillR = new Float32Array(COUNTRY_HILL_COUNT);
  private readonly dummy = new THREE.Object3D();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpColorA = new THREE.Color();
  private readonly tmpColorB = new THREE.Color();
  private readonly tmpRouteSample: RouteSample = {
    x: 0,
    z: 18,
    heading: 0,
    tx: 0,
    tz: -1,
    curvature: 0,
    segIdx: 0,
    streetName: 'De Anza Blvd',
  };
  private readonly tmpRouteSampleB: RouteSample = {
    x: 0,
    z: 18,
    heading: 0,
    tx: 0,
    tz: -1,
    curvature: 0,
    segIdx: 0,
    streetName: 'De Anza Blvd',
  };
  private readonly routeClearX = new Float32Array(ROUTE_CLEARANCE_SAMPLES);
  private readonly routeClearZ = new Float32Array(ROUTE_CLEARANCE_SAMPLES);
  private readonly riverClearX = new Float32Array(ROUTE_CLEARANCE_SAMPLES);
  private readonly riverClearZ = new Float32Array(ROUTE_CLEARANCE_SAMPLES);
  // Software fallback pre-allocated buffers (ROAD_SEGMENTS + 1 points)
  private readonly swLeftX = new Float32Array(ROAD_SEGMENTS + 1);
  private readonly swRightX = new Float32Array(ROAD_SEGMENTS + 1);
  private readonly swCenterX = new Float32Array(ROAD_SEGMENTS + 1);
  private readonly swScreenY = new Float32Array(ROAD_SEGMENTS + 1);
  private readonly swScale = new Float32Array(ROAD_SEGMENTS + 1);
  private readonly swDepth = new Float32Array(ROAD_SEGMENTS + 1);
  // Pre-allocated projected callout slot arrays
  private readonly projX = new Float32Array(MAX_PROJECTED_CALLOUTS);
  private readonly projY = new Float32Array(MAX_PROJECTED_CALLOUTS);
  private readonly projScale = new Float32Array(MAX_PROJECTED_CALLOUTS);
  private readonly projAlpha = new Float32Array(MAX_PROJECTED_CALLOUTS);
  private readonly projMilestoneIdx = new Int32Array(MAX_PROJECTED_CALLOUTS);

  private readonly boundContextLost = (e: Event): void => {
    e.preventDefault();
    this.threeActive = false;
  };

  getEnvironment(): MapEnvironment {
    return this.env;
  }

  getTransitionState(): MapTransitionState {
    const rawT = this.transitionActive
      ? clamp01(this.transitionElapsed / Math.max(0.01, this.transitionDuration))
      : 1;
    const progress = rawT * rawT * (3 - 2 * rawT);
    return {
      active: this.transitionActive,
      progress,
      fromBiome: this.fromBiome,
      toBiome: this.env.biome,
      fromTimeOfDay: this.fromTimeOfDay,
      toTimeOfDay: this.env.timeOfDay,
      currentCameraDistance: this.curCamDist,
      currentCameraHeight: this.curCamHeight,
      currentCameraFov: this.curCamFov,
    };
  }

  getCarPose(): { x: number; z: number; heading: number; travelDistance: number } {
    return {
      x: this.smoothedCarX,
      z: this.smoothedCarZ,
      heading: this.smoothedCarHeading,
      travelDistance: this.travelDistance,
    };
  }

  isWebGlActive(): boolean {
    return this.threeActive;
  }

  reset(): void {
    const spec = BIOME_CAMERA_SPECS[this.env.biome];
    this.travelDistance = 0;
    const route = this.routes[this.env.biome];
    route.sampleAt(0, this.tmpRouteSample);
    this.smoothedCarX = this.tmpRouteSample.x;
    this.smoothedCarZ = this.tmpRouteSample.z;
    this.smoothedCarHeading = this.tmpRouteSample.heading;
    this.smoothedCarBank = 0;
    this.smoothedCarPitch = 0;
    this.chaseHeading = this.tmpRouteSample.heading;
    this.activePoseBiome = this.env.biome;
    this.displayBiome = this.env.biome;
    this.fromBiome = this.env.biome;
    this.fromTimeOfDay = this.env.timeOfDay;
    this.fromCamDist = spec.distance;
    this.fromCamHeight = spec.height;
    this.fromCamFov = spec.fov;
    this.fromLookAhead = spec.lookAhead;
    this.fromLookY = spec.lookY;
    this.fromRoadHalfW = spec.roadHalfW;
    this.fromShoulderExtraW = spec.shoulderExtraW;
    this.fromRouteHalfW = spec.routeHalfW;
    this.curCamDist = spec.distance;
    this.curCamHeight = spec.height;
    this.curCamFov = spec.fov;
    this.curLookAhead = spec.lookAhead;
    this.curLookY = spec.lookY;
    this.curRoadHalfW = spec.roadHalfW;
    this.curShoulderExtraW = spec.shoulderExtraW;
    this.curRouteHalfW = spec.routeHalfW;
    this.hasInitializedEnv = false;
    this.transitionActive = false;
    this.transitionElapsed = this.transitionDuration;
    this.appliedTransitionT = -1;
    this.appliedFromTimeOfDay = null;
    this.env = {
      ...this.env,
      cameraDistance: spec.distance,
      cameraHeight: spec.height,
      cameraFov: spec.fov,
      transitionProgress: 1,
      previousBiome: this.env.biome,
      previousTimeOfDay: this.env.timeOfDay,
    };
    this.beatPulse = 0;
    this.lastTimeSec = -1;
    this.cachedTrackKey = '';
    this.cachedLyricsRef = null;
    this.cachedPaletteL = -1;
    this.cachedPaletteH = -1;
    this.cachedBpmBucket = -1;
    this.milestones = [];
  }

  dispose(): void {
    const st = this.threeState;
    if (st) {
      st.canvas.removeEventListener('webglcontextlost', this.boundContextLost);
      for (let i = 0; i < st.disposables.length; i++) {
        st.disposables[i].dispose();
      }
      st.renderer.dispose();
    }
    this.threeState = null;
    this.threeActive = false;
    this.threeAttempted = false;
    this.appliedBiome = null;
    this.appliedTimeOfDay = null;
    this.appliedFromTimeOfDay = null;
    this.appliedTransitionT = -1;
  }

  private ensureThreeInitialized(): void {
    if (this.threeAttempted) return;
    this.threeAttempted = true;

    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      this.threeActive = false;
      return;
    }

    const canvas = document.createElement('canvas');
    if (typeof canvas.addEventListener !== 'function') {
      this.threeActive = false;
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      this.threeActive = false;
      return;
    }

    renderer.setPixelRatio(this.dpr);
    renderer.setSize(this.width, this.height, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;
    canvas.addEventListener('webglcontextlost', this.boundContextLost);

    const disposables: Array<{ dispose: () => void }> = [];
    const trackDisp = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(MAP_PALETTES.night.fogHex, MAP_PALETTES.night.fogDensity);
    scene.fog = fog;

    const skyTextures: Record<MapTimeOfDay, THREE.CanvasTexture | null> = {
      night: createSkyGradientTexture(MAP_PALETTES.night, 'night'),
      sunset: createSkyGradientTexture(MAP_PALETTES.sunset, 'sunset'),
      day: createSkyGradientTexture(MAP_PALETTES.day, 'day'),
    };
    if (skyTextures.night) trackDisp(skyTextures.night);
    if (skyTextures.sunset) trackDisp(skyTextures.sunset);
    if (skyTextures.day) trackDisp(skyTextures.day);

    const dynamicSkyCanvas = document.createElement('canvas');
    dynamicSkyCanvas.width = 64;
    dynamicSkyCanvas.height = 128;
    const dynamicSkyCtx = dynamicSkyCanvas.getContext('2d');
    let dynamicSkyTexture: THREE.CanvasTexture | null = null;
    if (dynamicSkyCtx) {
      paintSkyGradientToCanvas(
        dynamicSkyCtx,
        64,
        128,
        MAP_PALETTES.night,
        MAP_PALETTES.night,
        1,
        'night',
        'night'
      );
      dynamicSkyTexture = new THREE.CanvasTexture(dynamicSkyCanvas);
      dynamicSkyTexture.colorSpace = THREE.SRGBColorSpace;
      dynamicSkyTexture.needsUpdate = true;
      trackDisp(dynamicSkyTexture);
    }
    scene.background = skyTextures.night ?? new THREE.Color(MAP_PALETTES.night.fogHex);

    // Subtle upper-sky starfield visible in Night modes
    const starPositions = new Float32Array(NIGHT_STAR_COUNT * 3);
    for (let i = 0; i < NIGHT_STAR_COUNT; i++) {
      const h = hashUint(i * 199 + 31);
      const az = (((h & 1023) / 1023) * Math.PI * 2);
      const el = 0.24 + (((h >> 10) & 255) / 255) * 0.56;
      const rad = 148 + ((h >> 18) & 15);
      starPositions[i * 3] = Math.cos(az) * Math.cos(el) * rad;
      starPositions[i * 3 + 1] = Math.sin(el) * rad;
      starPositions[i * 3 + 2] = Math.sin(az) * Math.cos(el) * rad;
    }
    const nightStarsGeo = trackDisp(new THREE.BufferGeometry());
    nightStarsGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const nightStarsMat = trackDisp(
      new THREE.PointsMaterial({
        color: 0xe2e8f0,
        size: 1.45,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        fog: false,
      })
    );
    const nightStarsPoints = new THREE.Points(nightStarsGeo, nightStarsMat);
    nightStarsPoints.frustumCulled = false;
    scene.add(nightStarsPoints);

    const initCam = BIOME_CAMERA_SPECS.cityscape;
    const camera = new THREE.PerspectiveCamera(
      initCam.fov,
      this.width / Math.max(1, this.height),
      0.25,
      210
    );
    camera.position.set(0, initCam.height, 18 + initCam.distance);
    camera.lookAt(0, initCam.lookY, 0);

    // Crisp Apple Maps architectural directional + hemisphere lighting
    const sunLight = new THREE.DirectionalLight(MAP_PALETTES.night.sunLightHex, 1.38);
    sunLight.position.set(20, 34, 16);
    scene.add(sunLight);

    const hemiLight = new THREE.HemisphereLight(
      MAP_PALETTES.night.hemiSkyHex,
      MAP_PALETTES.night.hemiGroundHex,
      0.96
    );
    scene.add(hemiLight);

    // Infinite-horizon ground plane centered dynamically under car (zero vertical seam)
    const groundGeo = trackDisp(new THREE.PlaneGeometry(420, 420));
    const groundMat = trackDisp(new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.groundHex }));
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.rotation.x = -Math.PI * 0.5;
    groundMesh.position.set(0, -0.04, 0);
    groundMesh.frustumCulled = false;
    scene.add(groundMesh);

    // Turning 2D XZ Road Shoulder, Asphalt & Glowing Apple Blue Route Ribbon
    const shoulder = createRibbonGeometry(ROAD_SEGMENTS);
    trackDisp(shoulder.geo);
    const shoulderMat = trackDisp(
      new THREE.MeshLambertMaterial({
        color: MAP_PALETTES.night.shoulderHex,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const shoulderMesh = new THREE.Mesh(shoulder.geo, shoulderMat);
    shoulderMesh.frustumCulled = false;
    shoulderMesh.renderOrder = 1;
    scene.add(shoulderMesh);

    const road = createRibbonGeometry(ROAD_SEGMENTS);
    trackDisp(road.geo);
    const roadMat = trackDisp(
      new THREE.MeshLambertMaterial({
        color: MAP_PALETTES.night.roadHex,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const roadMesh = new THREE.Mesh(road.geo, roadMat);
    roadMesh.frustumCulled = false;
    roadMesh.renderOrder = 2;
    scene.add(roadMesh);

    const route = createRibbonGeometry(ROAD_SEGMENTS);
    trackDisp(route.geo);
    const routeMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: MAP_PALETTES.night.routePrimaryHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    const routeMesh = new THREE.Mesh(route.geo, routeMat);
    routeMesh.frustumCulled = false;
    routeMesh.renderOrder = 5;
    scene.add(routeMesh);

    const routeCore = createRibbonGeometry(ROAD_SEGMENTS);
    trackDisp(routeCore.geo);
    const routeCoreMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: MAP_PALETTES.night.routeGlowHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -6,
        polygonOffsetUnits: -6,
      })
    );
    const routeCoreMesh = new THREE.Mesh(routeCore.geo, routeCoreMat);
    routeCoreMesh.frustumCulled = false;
    routeCoreMesh.renderOrder = 6;
    scene.add(routeCoreMesh);

    // Multi-lane dashed lane dividers
    const dashGeo = trackDisp(new THREE.BoxGeometry(0.14, 0.02, 2.1));
    const laneDashMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: MAP_PALETTES.night.laneDashHex,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    const laneDashMesh = new THREE.InstancedMesh(dashGeo, laneDashMat, LANE_DASH_COUNT);
    laneDashMesh.frustumCulled = false;
    laneDashMesh.renderOrder = 3;
    scene.add(laneDashMesh);

    // Animated directional route chevrons
    const chevGeo = trackDisp(new THREE.ConeGeometry(0.42, 0.78, 3));
    chevGeo.rotateX(-Math.PI * 0.5);
    chevGeo.scale(1.0, 0.14, 1.0);
    const chevronMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -7,
        polygonOffsetUnits: -7,
      })
    );
    const chevronMesh = new THREE.InstancedMesh(chevGeo, chevronMat, CHEVRON_COUNT);
    chevronMesh.frustumCulled = false;
    chevronMesh.renderOrder = 7;
    scene.add(chevronMesh);

    // -----------------------------------------------------------------------
    // Sleek White Low-Poly 3D CarPlay Sedan + Grounded Pivot + Soft Headlight Pool
    // -----------------------------------------------------------------------
    const carGroup = new THREE.Group();
    const carBodyPivot = new THREE.Group();
    carGroup.add(carBodyPivot);

    const carBodyMat = trackDisp(
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.24, metalness: 0.22 })
    );
    const carGlassMat = trackDisp(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.65 })
    );
    const carWheelMat = trackDisp(new THREE.MeshLambertMaterial({ color: 0x0f172a }));
    const carShadowMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: 0x040710,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
      })
    );
    const headlightPoolTex = createHeadlightPoolTexture();
    if (headlightPoolTex) trackDisp(headlightPoolTex);
    const carHeadlightBeamMat = trackDisp(
      new THREE.MeshBasicMaterial({
        map: headlightPoolTex ?? undefined,
        color: 0xfff8e6,
        transparent: true,
        opacity: headlightPoolTex ? 0.72 : 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const carTaillightMat = trackDisp(new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
    const carHeadlampMat = trackDisp(new THREE.MeshBasicMaterial({ color: 0xfffbeb }));
    const carTurnLeftMat = trackDisp(new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
    const carTurnRightMat = trackDisp(new THREE.MeshBasicMaterial({ color: 0xf59e0b }));

    const dropShadowGeo = trackDisp(new THREE.PlaneGeometry(1.65, 3.0));
    dropShadowGeo.rotateX(-Math.PI * 0.5);
    const dropShadowMesh = new THREE.Mesh(dropShadowGeo, carShadowMat);
    dropShadowMesh.position.set(0, 0.068, 0.05);
    dropShadowMesh.renderOrder = 4;
    carGroup.add(dropShadowMesh);

    const chassisGeo = trackDisp(new THREE.BoxGeometry(1.24, 0.34, 2.48));
    const chassisMesh = new THREE.Mesh(chassisGeo, carBodyMat);
    chassisMesh.position.set(0, 0.31, 0);
    carBodyPivot.add(chassisMesh);

    const hoodGeo = trackDisp(new THREE.BoxGeometry(1.16, 0.14, 0.72));
    const hoodMesh = new THREE.Mesh(hoodGeo, carBodyMat);
    hoodMesh.position.set(0, 0.44, -0.82);
    hoodMesh.rotation.x = 0.08;
    carBodyPivot.add(hoodMesh);

    const cabinGeo = trackDisp(new THREE.BoxGeometry(1.02, 0.32, 1.28));
    const cabinMesh = new THREE.Mesh(cabinGeo, carGlassMat);
    cabinMesh.position.set(0, 0.6, 0.12);
    carBodyPivot.add(cabinMesh);

    const roofGeo = trackDisp(new THREE.BoxGeometry(0.96, 0.065, 0.94));
    const roofMesh = new THREE.Mesh(roofGeo, carBodyMat);
    roofMesh.position.set(0, 0.77, 0.16);
    carBodyPivot.add(roofMesh);

    // Wheels mounted directly to yaw-only carGroup so tires never dip below y=0 when carBodyPivot rolls
    const wheelGeo = trackDisp(new THREE.CylinderGeometry(0.21, 0.21, 0.16, 10));
    wheelGeo.rotateZ(Math.PI * 0.5);
    const wheelPositions: readonly [number, number, number][] = [
      [-0.63, 0.21, -0.76],
      [0.63, 0.21, -0.76],
      [-0.63, 0.21, 0.76],
      [0.63, 0.21, 0.76],
    ];
    for (let i = 0; i < wheelPositions.length; i++) {
      const wp = wheelPositions[i];
      const wm = new THREE.Mesh(wheelGeo, carWheelMat);
      wm.position.set(wp[0], wp[1], wp[2]);
      carGroup.add(wm);
    }

    const lampGeo = trackDisp(new THREE.BoxGeometry(0.24, 0.09, 0.06));
    const hlLeft = new THREE.Mesh(lampGeo, carHeadlampMat);
    hlLeft.position.set(-0.4, 0.35, -1.24);
    carBodyPivot.add(hlLeft);
    const hlRight = new THREE.Mesh(lampGeo, carHeadlampMat);
    hlRight.position.set(0.4, 0.35, -1.24);
    carBodyPivot.add(hlRight);

    const headlightPoolGeo = trackDisp(new THREE.PlaneGeometry(4.6, 9.2));
    headlightPoolGeo.rotateX(-Math.PI * 0.5);
    const headlightPoolMesh = new THREE.Mesh(headlightPoolGeo, carHeadlightBeamMat);
    headlightPoolMesh.position.set(0, 0.094, -5.1);
    headlightPoolMesh.renderOrder = 5;
    carGroup.add(headlightPoolMesh);

    const tailGeo = trackDisp(new THREE.BoxGeometry(0.26, 0.1, 0.06));
    const tlLeft = new THREE.Mesh(tailGeo, carTaillightMat);
    tlLeft.position.set(-0.42, 0.38, 1.24);
    carBodyPivot.add(tlLeft);
    const tlRight = new THREE.Mesh(tailGeo, carTaillightMat);
    tlRight.position.set(0.42, 0.38, 1.24);
    carBodyPivot.add(tlRight);
    const tailBarGeo = trackDisp(new THREE.BoxGeometry(0.58, 0.045, 0.05));
    const tailBar = new THREE.Mesh(tailBarGeo, carTaillightMat);
    tailBar.position.set(0, 0.39, 1.24);
    carBodyPivot.add(tailBar);

    const turnGeo = trackDisp(new THREE.BoxGeometry(0.11, 0.09, 0.08));
    const turnLeft = new THREE.Mesh(turnGeo, carTurnLeftMat);
    turnLeft.position.set(-0.56, 0.36, 1.23);
    carBodyPivot.add(turnLeft);
    const turnRight = new THREE.Mesh(turnGeo, carTurnRightMat);
    turnRight.position.set(0.56, 0.36, 1.23);
    carBodyPivot.add(turnRight);

    // Pre-allocated biome route shield pill textures ("I-5 N" / "I-280 N" / "SR-1 N")
    const shieldTextures: Record<MapBiomeKind, THREE.CanvasTexture | null> = {
      cityscape: createRouteShieldTexture(BIOME_CAMERA_SPECS.cityscape.shieldLabel),
      highway: createRouteShieldTexture(BIOME_CAMERA_SPECS.highway.shieldLabel),
      countryside: createRouteShieldTexture(BIOME_CAMERA_SPECS.countryside.shieldLabel),
    };
    if (shieldTextures.cityscape) trackDisp(shieldTextures.cityscape);
    if (shieldTextures.highway) trackDisp(shieldTextures.highway);
    if (shieldTextures.countryside) trackDisp(shieldTextures.countryside);

    // Raised & pulled closer behind sedan so route shield stays unclipped in 16:9 & 9:16
    const shieldGeo = trackDisp(new THREE.PlaneGeometry(2.05, 0.76));
    const shieldMat = trackDisp(
      new THREE.MeshBasicMaterial({
        map: shieldTextures.cityscape ?? undefined,
        color: 0xffffff,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      })
    );
    const shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    shieldMesh.position.set(0, 0.56, 1.95);
    shieldMesh.rotation.x = -Math.PI * 0.26;
    shieldMesh.renderOrder = 10;
    carGroup.add(shieldMesh);

    const haloGeo = trackDisp(new THREE.RingGeometry(1.08, 1.52, 28));
    haloGeo.rotateX(-Math.PI * 0.5);
    const carHaloMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      })
    );
    const carHaloMesh = new THREE.Mesh(haloGeo, carHaloMat);
    carHaloMesh.position.set(0, 0.088, 0);
    carHaloMesh.renderOrder = 6;
    carGroup.add(carHaloMesh);
    scene.add(carGroup);

    // Shared wood trunk & metal pole materials
    const trunkGeo = trackDisp(new THREE.CylinderGeometry(0.15, 0.22, 1.05, 6));
    const trunkMat = trackDisp(new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.treeTrunkHex }));
    const poleGeo = trackDisp(new THREE.CylinderGeometry(0.08, 0.09, 3.8, 6));
    const poleMat = trackDisp(new THREE.MeshLambertMaterial({ color: 0x64748b }));

    // -----------------------------------------------------------------------
    // BIOME 1: CITYSCAPE (Continuous Sidewalks, Streetlamps, Slate-Indigo Towers, Parks)
    // -----------------------------------------------------------------------
    const cityGroup = new THREE.Group();

    const sidewalkGeo = trackDisp(new THREE.BoxGeometry(1.75, 0.05, 9.2));
    const citySidewalkMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.shoulderHex })
    );
    const citySidewalkMesh = new THREE.InstancedMesh(sidewalkGeo, citySidewalkMat, CITY_SIDEWALK_COUNT);
    citySidewalkMesh.frustumCulled = false;
    citySidewalkMesh.renderOrder = 1;
    cityGroup.add(citySidewalkMesh);

    const lampPoleGeo = trackDisp(new THREE.CylinderGeometry(0.05, 0.06, 2.8, 6));
    const cityLampPoleMesh = new THREE.InstancedMesh(lampPoleGeo, poleMat, CITY_LAMP_COUNT);
    cityLampPoleMesh.frustumCulled = false;
    cityGroup.add(cityLampPoleMesh);

    const lampHeadGeo = trackDisp(new THREE.SphereGeometry(0.16, 6, 6));
    const lampHeadMat = trackDisp(
      new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.88 })
    );
    const cityLampGlowMesh = new THREE.InstancedMesh(lampHeadGeo, lampHeadMat, CITY_LAMP_COUNT);
    cityLampGlowMesh.frustumCulled = false;
    cityGroup.add(cityLampGlowMesh);

    const cwGeo = trackDisp(new THREE.BoxGeometry(0.46, 0.024, 1.55));
    const crosswalkMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: MAP_PALETTES.night.crosswalkHex,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const crosswalkMesh = new THREE.InstancedMesh(cwGeo, crosswalkMat, CROSSWALK_STRIPE_COUNT);
    crosswalkMesh.frustumCulled = false;
    crosswalkMesh.renderOrder = 3;
    cityGroup.add(crosswalkMesh);

    const cityWindowTex = createCityWindowGridTexture();
    if (cityWindowTex) trackDisp(cityWindowTex);

    const blockGeo = trackDisp(new THREE.BoxGeometry(1, 1, 1));
    const cityBlocksMat = trackDisp(
      new THREE.MeshLambertMaterial({
        color: MAP_PALETTES.night.buildingHex,
        emissive: new THREE.Color(MAP_PALETTES.night.windowColorHex),
        emissiveMap: cityWindowTex ?? undefined,
        emissiveIntensity: 0.72,
      })
    );
    const cityBlocksMesh = new THREE.InstancedMesh(blockGeo, cityBlocksMat, CITY_BLOCK_COUNT);
    cityBlocksMesh.frustumCulled = false;

    const citySetbacksMat = trackDisp(
      new THREE.MeshLambertMaterial({
        color: MAP_PALETTES.night.buildingAltHex,
        emissive: new THREE.Color(MAP_PALETTES.night.windowColorHex),
        emissiveMap: cityWindowTex ?? undefined,
        emissiveIntensity: 0.65,
      })
    );
    const citySetbacksMesh = new THREE.InstancedMesh(blockGeo, citySetbacksMat, CITY_BLOCK_COUNT);
    citySetbacksMesh.frustumCulled = false;

    const roofBevelGeo = trackDisp(new THREE.BoxGeometry(0.9, 0.26, 0.9));
    const cityRoofsMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.buildingAltHex })
    );
    const cityRoofsMesh = new THREE.InstancedMesh(roofBevelGeo, cityRoofsMat, CITY_BLOCK_COUNT);
    cityRoofsMesh.frustumCulled = false;

    for (let i = 0; i < CITY_BLOCK_COUNT; i++) {
      const shade = 0.84 + ((hashUint(i * 73 + 17) & 31) / 31) * 0.24;
      this.tmpColor.setRGB(shade, shade * 1.01, shade * 1.04);
      cityBlocksMesh.setColorAt(i, this.tmpColor);
      citySetbacksMesh.setColorAt(i, this.tmpColor);
      cityRoofsMesh.setColorAt(i, this.tmpColor);
    }
    if (cityBlocksMesh.instanceColor) cityBlocksMesh.instanceColor.needsUpdate = true;
    if (citySetbacksMesh.instanceColor) citySetbacksMesh.instanceColor.needsUpdate = true;
    if (cityRoofsMesh.instanceColor) cityRoofsMesh.instanceColor.needsUpdate = true;

    cityGroup.add(cityBlocksMesh);
    cityGroup.add(citySetbacksMesh);
    cityGroup.add(cityRoofsMesh);

    const winGeo = trackDisp(new THREE.BoxGeometry(1.02, 0.14, 0.76));
    const cityWindowsMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: MAP_PALETTES.night.windowColorHex,
        transparent: true,
        opacity: 0.42,
      })
    );
    const cityWindowsMesh = new THREE.InstancedMesh(winGeo, cityWindowsMat, CITY_WINDOW_COUNT);
    cityWindowsMesh.frustumCulled = false;
    cityGroup.add(cityWindowsMesh);

    const parkGeo = trackDisp(new THREE.BoxGeometry(10.6, 0.14, 10.6));
    const cityParksMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.parkHex })
    );
    const cityParksMesh = new THREE.InstancedMesh(parkGeo, cityParksMat, CITY_PARK_COUNT);
    cityParksMesh.frustumCulled = false;
    cityGroup.add(cityParksMesh);

    const cityTreeTrunksMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, CITY_TREE_COUNT);
    cityTreeTrunksMesh.frustumCulled = false;
    cityGroup.add(cityTreeTrunksMesh);

    const roundedTreeGeo = trackDisp(new THREE.IcosahedronGeometry(0.95, 1));
    const cityTreesMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.treeFoliageHex })
    );
    const cityTreesMesh = new THREE.InstancedMesh(roundedTreeGeo, cityTreesMat, CITY_TREE_COUNT);
    cityTreesMesh.frustumCulled = false;
    cityGroup.add(cityTreesMesh);

    const trafficPoleMesh = new THREE.InstancedMesh(poleGeo, poleMat, TRAFFIC_LIGHT_COUNT);
    trafficPoleMesh.frustumCulled = false;
    cityGroup.add(trafficPoleMesh);

    const tGlowGeo = trackDisp(new THREE.SphereGeometry(0.24, 8, 6));
    const trafficGlowMat = trackDisp(new THREE.MeshBasicMaterial({ color: 0x34d399 }));
    const trafficGlowMesh = new THREE.InstancedMesh(tGlowGeo, trafficGlowMat, TRAFFIC_LIGHT_COUNT);
    trafficGlowMesh.frustumCulled = false;
    cityGroup.add(trafficGlowMesh);
    scene.add(cityGroup);

    // -----------------------------------------------------------------------
    // BIOME 2: HIGHWAY (Sweeping Expressway, White-Railed Overpasses, Dynamic Gantries, Exit Ramps)
    // -----------------------------------------------------------------------
    const highwayGroup = new THREE.Group();

    const deckGeo = trackDisp(new THREE.BoxGeometry(34, 0.8, 4.6));
    const overpassDeckMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.overpassHex })
    );
    const overpassDeckMesh = new THREE.InstancedMesh(deckGeo, overpassDeckMat, HIGHWAY_OVERPASS_COUNT);
    overpassDeckMesh.frustumCulled = false;
    highwayGroup.add(overpassDeckMesh);

    const railGeo = trackDisp(new THREE.BoxGeometry(34, 0.36, 0.24));
    const overpassRailMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.overpassRailHex })
    );
    const overpassRailMesh = new THREE.InstancedMesh(
      railGeo,
      overpassRailMat,
      HIGHWAY_OVERPASS_COUNT * 2
    );
    overpassRailMesh.frustumCulled = false;
    highwayGroup.add(overpassRailMesh);

    const pillarGeo = trackDisp(new THREE.BoxGeometry(1.05, 5.8, 1.2));
    const overpassPillarMesh = new THREE.InstancedMesh(
      pillarGeo,
      overpassDeckMat,
      HIGHWAY_OVERPASS_COUNT * 2
    );
    overpassPillarMesh.frustumCulled = false;
    highwayGroup.add(overpassPillarMesh);

    const gantryBeamGeo = trackDisp(new THREE.BoxGeometry(14.2, 0.30, 0.28));
    const highwayGantryBeamMesh = new THREE.InstancedMesh(
      gantryBeamGeo,
      poleMat,
      HIGHWAY_SIGN_COUNT
    );
    highwayGantryBeamMesh.frustumCulled = false;
    highwayGroup.add(highwayGantryBeamMesh);

    const gantryPoleGeo = trackDisp(new THREE.CylinderGeometry(0.15, 0.18, 6.6, 6));
    const highwaySignPoles = new THREE.InstancedMesh(
      gantryPoleGeo,
      poleMat,
      HIGHWAY_SIGN_COUNT * 2
    );
    highwaySignPoles.frustumCulled = false;
    highwayGroup.add(highwaySignPoles);

    const signBoardGeo = trackDisp(new THREE.BoxGeometry(5.0, 1.52, 0.18));
    const highwaySignBoardMeshes: THREE.Mesh[] = [];
    const highwaySignBoardMats: THREE.MeshBasicMaterial[] = [];
    const highwaySignCanvases: Array<HTMLCanvasElement | null> = [];
    const highwaySignCtxs: Array<CanvasRenderingContext2D | null> = [];
    const highwaySignTextures: Array<THREE.CanvasTexture | null> = [];
    const highwaySignKeys: string[] = [];

    for (let i = 0; i < HIGHWAY_SIGN_COUNT; i++) {
      const sc = document.createElement('canvas');
      sc.width = 512;
      sc.height = 160;
      const sctx = sc.getContext('2d');
      let stex: THREE.CanvasTexture | null = null;
      if (sctx) {
        const initDesc = buildHighwayGantryDescriptor(i, 40, null, null, 120, 'straight');
        paintHighwayGantryCanvas(sctx, initDesc);
        stex = new THREE.CanvasTexture(sc);
        stex.colorSpace = THREE.SRGBColorSpace;
        stex.needsUpdate = true;
        trackDisp(stex);
      }
      const smat = trackDisp(
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          map: stex ?? undefined,
          transparent: true,
        })
      );
      const smesh = new THREE.Mesh(signBoardGeo, smat);
      smesh.renderOrder = 8;
      smesh.frustumCulled = false;
      highwayGroup.add(smesh);

      highwaySignBoardMeshes.push(smesh);
      highwaySignBoardMats.push(smat);
      highwaySignCanvases.push(sc);
      highwaySignCtxs.push(sctx);
      highwaySignTextures.push(stex);
      highwaySignKeys.push('');
    }

    // Sweeping right-hand exit ramp decks & white outer rails
    const exitRampGeo = trackDisp(new THREE.BoxGeometry(4.4, 0.12, 22.0));
    const highwayExitRampMesh = new THREE.InstancedMesh(
      exitRampGeo,
      roadMat,
      HIGHWAY_EXIT_RAMP_COUNT
    );
    highwayExitRampMesh.frustumCulled = false;
    highwayGroup.add(highwayExitRampMesh);

    const exitRailGeo = trackDisp(new THREE.BoxGeometry(0.22, 0.44, 22.0));
    const highwayExitRailMesh = new THREE.InstancedMesh(
      exitRailGeo,
      overpassRailMat,
      HIGHWAY_EXIT_RAMP_COUNT
    );
    highwayExitRailMesh.frustumCulled = false;
    highwayGroup.add(highwayExitRailMesh);

    // Curved roadside guardrail barrier segments along expressway edges
    const guardGeo = trackDisp(new THREE.BoxGeometry(0.16, 0.42, 3.6));
    const highwayGuardMesh = new THREE.InstancedMesh(
      guardGeo,
      overpassRailMat,
      HIGHWAY_GUARD_COUNT
    );
    highwayGuardMesh.frustumCulled = false;
    highwayGroup.add(highwayGuardMesh);

    // Wooded Apple Maps highway shoulders
    const highwayTreesTrunk = new THREE.InstancedMesh(trunkGeo, trunkMat, HIGHWAY_TREE_COUNT);
    highwayTreesTrunk.frustumCulled = false;
    highwayGroup.add(highwayTreesTrunk);

    const highwayTreeGeo = trackDisp(new THREE.IcosahedronGeometry(1.12, 1));
    const highwayTreesCrownMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.treeFoliageHex })
    );
    const highwayTreesCrown = new THREE.InstancedMesh(
      highwayTreeGeo,
      highwayTreesCrownMat,
      HIGHWAY_TREE_COUNT
    );
    highwayTreesCrown.frustumCulled = false;
    highwayGroup.add(highwayTreesCrown);
    scene.add(highwayGroup);

    // -----------------------------------------------------------------------
    // BIOME 3: COUNTRYSIDE (Winding 2-Lane Road, Layered Sage Meadows, Smooth Hills, Paddocks)
    // -----------------------------------------------------------------------
    const countryGroup = new THREE.Group();

    const meadowGeo = trackDisp(new THREE.CircleGeometry(1, 7));
    meadowGeo.rotateX(-Math.PI * 0.5);
    const countryMeadowsMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.meadowAltHex })
    );
    const countryMeadowsMesh = new THREE.InstancedMesh(
      meadowGeo,
      countryMeadowsMat,
      COUNTRY_MEADOW_COUNT
    );
    countryMeadowsMesh.frustumCulled = false;
    for (let i = 0; i < COUNTRY_MEADOW_COUNT; i++) {
      const mShade = 0.85 + ((hashUint(i * 59 + 11) & 31) / 31) * 0.30;
      this.tmpColor.setRGB(mShade * 0.96, mShade * 1.03, mShade * 0.94);
      countryMeadowsMesh.setColorAt(i, this.tmpColor);
    }
    if (countryMeadowsMesh.instanceColor) countryMeadowsMesh.instanceColor.needsUpdate = true;
    countryGroup.add(countryMeadowsMesh);

    const riverBank = createRibbonGeometry(ROAD_SEGMENTS);
    trackDisp(riverBank.geo);
    const riverBankMat = trackDisp(
      new THREE.MeshLambertMaterial({
        color: MAP_PALETTES.night.riverBankHex,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
    );
    const riverBankMesh = new THREE.Mesh(riverBank.geo, riverBankMat);
    riverBankMesh.frustumCulled = false;
    countryGroup.add(riverBankMesh);

    const river = createRibbonGeometry(ROAD_SEGMENTS);
    trackDisp(river.geo);
    const riverMat = trackDisp(
      new THREE.MeshBasicMaterial({
        color: MAP_PALETTES.night.waterHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const riverMesh = new THREE.Mesh(river.geo, riverMat);
    riverMesh.frustumCulled = false;
    countryGroup.add(riverMesh);

    const hillGeo = trackDisp(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52));
    const countryHillsMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.hillHex })
    );
    const countryHillsMesh = new THREE.InstancedMesh(hillGeo, countryHillsMat, COUNTRY_HILL_COUNT);
    countryHillsMesh.frustumCulled = false;
    countryGroup.add(countryHillsMesh);

    const countryHillCapsMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.hillTopHex })
    );
    const countryHillCapsMesh = new THREE.InstancedMesh(
      hillGeo,
      countryHillCapsMat,
      COUNTRY_HILL_COUNT
    );
    countryHillCapsMesh.frustumCulled = false;
    countryGroup.add(countryHillCapsMesh);

    const countryTreesTrunk = new THREE.InstancedMesh(trunkGeo, trunkMat, COUNTRY_TREE_COUNT);
    countryTreesTrunk.frustumCulled = false;
    countryGroup.add(countryTreesTrunk);

    const countryTreesCrownMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: 0xffffff })
    );
    const countryTreesCrown = new THREE.InstancedMesh(
      roundedTreeGeo,
      countryTreesCrownMat,
      COUNTRY_TREE_COUNT
    );
    for (let i = 0; i < COUNTRY_TREE_COUNT; i++) {
      this.tmpColor.setHex((i & 1) === 0 ? 0x4f8a4b : 0x6aa85e);
      countryTreesCrown.setColorAt(i, this.tmpColor);
    }
    if (countryTreesCrown.instanceColor) countryTreesCrown.instanceColor.needsUpdate = true;
    countryTreesCrown.frustumCulled = false;
    countryGroup.add(countryTreesCrown);

    const fenceGeo = trackDisp(new THREE.BoxGeometry(0.14, 0.58, 2.7));
    const countryFenceMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.fenceHex })
    );
    const countryFenceMesh = new THREE.InstancedMesh(
      fenceGeo,
      countryFenceMat,
      COUNTRY_FENCE_COUNT
    );
    countryFenceMesh.frustumCulled = false;
    countryGroup.add(countryFenceMesh);

    const barnBodyGeo = trackDisp(new THREE.BoxGeometry(2.8, 1.9, 3.4));
    const countryBarnBodyMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.barnHex })
    );
    const countryBarnBodyMesh = new THREE.InstancedMesh(
      barnBodyGeo,
      countryBarnBodyMat,
      COUNTRY_COTTAGE_COUNT
    );
    countryBarnBodyMesh.frustumCulled = false;
    countryGroup.add(countryBarnBodyMesh);

    const barnRoofGeo = trackDisp(new THREE.ConeGeometry(2.45, 1.35, 4));
    barnRoofGeo.rotateY(Math.PI * 0.25);
    const countryBarnRoofMat = trackDisp(
      new THREE.MeshLambertMaterial({ color: MAP_PALETTES.night.barnRoofHex })
    );
    const countryBarnRoofMesh = new THREE.InstancedMesh(
      barnRoofGeo,
      countryBarnRoofMat,
      COUNTRY_COTTAGE_COUNT
    );
    countryBarnRoofMesh.frustumCulled = false;
    countryGroup.add(countryBarnRoofMesh);

    const barnWinGeo = trackDisp(new THREE.BoxGeometry(2.86, 0.36, 0.92));
    const countryBarnWindowMat = trackDisp(
      new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.85 })
    );
    const countryBarnWindowMesh = new THREE.InstancedMesh(
      barnWinGeo,
      countryBarnWindowMat,
      COUNTRY_COTTAGE_COUNT
    );
    countryBarnWindowMesh.frustumCulled = false;
    countryGroup.add(countryBarnWindowMesh);
    scene.add(countryGroup);

    this.threeState = {
      canvas,
      renderer,
      scene,
      fog,
      camera,
      skyTextures,
      dynamicSkyCanvas,
      dynamicSkyCtx,
      dynamicSkyTexture,
      nightStarsPoints,
      nightStarsMat,
      sunLight,
      hemiLight,
      groundMesh,
      groundMat,
      roadMesh,
      roadGeo: road.geo,
      roadPosArr: road.pos,
      roadMat,
      shoulderMesh,
      shoulderGeo: shoulder.geo,
      shoulderPosArr: shoulder.pos,
      shoulderMat,
      routeMesh,
      routeGeo: route.geo,
      routePosArr: route.pos,
      routeMat,
      routeCoreMesh,
      routeCoreGeo: routeCore.geo,
      routeCorePosArr: routeCore.pos,
      routeCoreMat,
      laneDashMesh,
      laneDashMat,
      chevronMesh,
      chevronMat,
      carGroup,
      carBodyPivot,
      headlightPoolMesh,
      carHeadlightBeamMat,
      carTaillightMat,
      carTurnLeftMat,
      carTurnRightMat,
      carHaloMesh,
      carHaloMat,
      shieldMat,
      shieldTextures,
      cityGroup,
      crosswalkMesh,
      crosswalkMat,
      citySidewalkMesh,
      citySidewalkMat,
      cityLampPoleMesh,
      cityLampGlowMesh,
      cityBlocksMesh,
      cityBlocksMat,
      citySetbacksMesh,
      citySetbacksMat,
      cityRoofsMesh,
      cityRoofsMat,
      cityWindowsMesh,
      cityWindowsMat,
      cityParksMesh,
      cityParksMat,
      cityTreeTrunksMesh,
      cityTreesMesh,
      cityTreesMat,
      trafficPoleMesh,
      trafficGlowMesh,
      trafficGlowMat,
      highwayGroup,
      overpassDeckMesh,
      overpassDeckMat,
      overpassRailMesh,
      overpassRailMat,
      overpassPillarMesh,
      highwayGantryBeamMesh,
      highwaySignPoles,
      highwaySignBoardMeshes,
      highwaySignBoardMats,
      highwaySignCanvases,
      highwaySignCtxs,
      highwaySignTextures,
      highwaySignKeys,
      highwayExitRampMesh,
      highwayExitRailMesh,
      highwayGuardMesh,
      highwayTreesTrunk,
      highwayTreesCrown,
      highwayTreesCrownMat,
      countryGroup,
      countryMeadowsMesh,
      countryMeadowsMat,
      riverGeo: river.geo,
      riverPosArr: river.pos,
      riverMat,
      riverBankGeo: riverBank.geo,
      riverBankPosArr: riverBank.pos,
      riverBankMat,
      countryHillsMesh,
      countryHillsMat,
      countryHillCapsMesh,
      countryHillCapsMat,
      countryTreesTrunk,
      countryTreesCrown,
      countryTreesCrownMat,
      countryFenceMesh,
      countryFenceMat,
      countryBarnBodyMesh,
      countryBarnBodyMat,
      countryBarnRoofMesh,
      countryBarnRoofMat,
      countryBarnWindowMesh,
      countryBarnWindowMat,
      disposables,
    };
    this.threeActive = true;
  }

  private syncEnvironmentAndMilestones(
    track: StyleTrackMetadata | null,
    lyrics: Lyrics | null,
    bpm: number,
    palette: LyricPalette,
    scenePref: MapScenePreference,
    timePref: MapTimePreference
  ): void {
    this.currentTrackRef = track;
    this.currentBpmVal = bpm;

    const trackKey = track ? `${track.id}:${track.title}:${track.artist}` : '';
    const palL = Math.round((palette.oklchL ?? 0.45) * 20);
    const palH = Math.round((palette.oklchH ?? 220) / 15);
    const bpmBucket = Math.round(bpm / 6);
    const needsRecompute =
      this.cachedTrackKey !== trackKey ||
      this.cachedLyricsRef !== lyrics ||
      this.cachedScenePref !== scenePref ||
      this.cachedTimePref !== timePref ||
      this.cachedPaletteL !== palL ||
      this.cachedPaletteH !== palH ||
      this.cachedBpmBucket !== bpmBucket;

    if (!needsRecompute) return;

    const prevLyrics = this.cachedLyricsRef;
    const prevBiome = this.env.biome;
    const prevTime = this.env.timeOfDay;
    this.cachedTrackKey = trackKey;
    this.cachedLyricsRef = lyrics;
    this.cachedScenePref = scenePref;
    this.cachedTimePref = timePref;
    this.cachedPaletteL = palL;
    this.cachedPaletteH = palH;
    this.cachedBpmBucket = bpmBucket;

    const nextEnv = resolveMapEnvironment(track, lyrics, bpm, palette, scenePref, timePref);
    const targetSpec = BIOME_CAMERA_SPECS[nextEnv.biome];

    if (!this.hasInitializedEnv) {
      this.hasInitializedEnv = true;
      this.fromBiome = nextEnv.biome;
      this.fromTimeOfDay = nextEnv.timeOfDay;
      this.displayBiome = nextEnv.biome;
      this.fromCamDist = targetSpec.distance;
      this.fromCamHeight = targetSpec.height;
      this.fromCamFov = targetSpec.fov;
      this.fromLookAhead = targetSpec.lookAhead;
      this.fromLookY = targetSpec.lookY;
      this.fromRoadHalfW = targetSpec.roadHalfW;
      this.fromShoulderExtraW = targetSpec.shoulderExtraW;
      this.fromRouteHalfW = targetSpec.routeHalfW;
      this.curCamDist = targetSpec.distance;
      this.curCamHeight = targetSpec.height;
      this.curCamFov = targetSpec.fov;
      this.curLookAhead = targetSpec.lookAhead;
      this.curLookY = targetSpec.lookY;
      this.curRoadHalfW = targetSpec.roadHalfW;
      this.curShoulderExtraW = targetSpec.shoulderExtraW;
      this.curRouteHalfW = targetSpec.routeHalfW;
      this.transitionActive = false;
      this.transitionElapsed = this.transitionDuration;
    } else if (prevBiome !== nextEnv.biome || prevTime !== nextEnv.timeOfDay) {
      this.fromBiome = this.displayBiome;
      this.fromTimeOfDay = prevTime;
      this.fromCamDist = this.curCamDist;
      this.fromCamHeight = this.curCamHeight;
      this.fromCamFov = this.curCamFov;
      this.fromLookAhead = this.curLookAhead;
      this.fromLookY = this.curLookY;
      this.fromRoadHalfW = this.curRoadHalfW;
      this.fromShoulderExtraW = this.curShoulderExtraW;
      this.fromRouteHalfW = this.curRouteHalfW;
      this.transitionActive = true;
      this.transitionElapsed = 0;
      this.appliedTransitionT = -1;
    }

    const rawT = this.transitionActive
      ? clamp01(this.transitionElapsed / Math.max(0.01, this.transitionDuration))
      : 1;
    const smoothT = rawT * rawT * (3 - 2 * rawT);

    this.env = {
      biome: nextEnv.biome,
      timeOfDay: nextEnv.timeOfDay,
      cameraDistance: this.curCamDist,
      cameraHeight: this.curCamHeight,
      cameraFov: this.curCamFov,
      upcomingTurn: this.env.upcomingTurn ?? nextEnv.upcomingTurn,
      distanceToTurnMeters: this.env.distanceToTurnMeters ?? nextEnv.distanceToTurnMeters,
      upcomingStreetName: this.env.upcomingStreetName ?? nextEnv.upcomingStreetName,
      routeShieldLabel: targetSpec.shieldLabel,
      transitionProgress: smoothT,
      previousBiome: this.fromBiome,
      previousTimeOfDay: this.fromTimeOfDay,
    };

    if (prevLyrics !== lyrics || prevBiome !== nextEnv.biome || this.milestones.length === 0) {
      this.buildMilestones(lyrics, nextEnv.biome);
    }
  }

  private buildMilestones(lyrics: Lyrics | null, biome: MapBiomeKind): void {
    const built: MapRoadMilestone[] = [];
    const ambientExits = BIOME_AMBIENT_EXITS[biome];

    if (lyrics && lyrics.lines.length > 0) {
      const freq = new Map<string, number>();
      for (let i = 0; i < lyrics.lines.length; i++) {
        const key = lyrics.lines[i].text.trim().toLowerCase();
        if (key.length >= 6) {
          freq.set(key, (freq.get(key) ?? 0) + 1);
        }
      }

      let lastTrigger = -10;
      let exitCounter = biome === 'highway' ? 42 : 11;
      for (let i = 0; i < lyrics.lines.length; i++) {
        const line = lyrics.lines[i];
        if (line.startSeconds - lastTrigger < 5.6) continue;

        const norm = line.text.trim().toLowerCase();
        const isChorus = (freq.get(norm) ?? 0) >= 2 && i > 1;
        let matched: SemanticMilestoneRule | null = null;
        for (let r = 0; r < SEMANTIC_MILESTONE_RULES.length; r++) {
          if (SEMANTIC_MILESTONE_RULES[r].re.test(line.text)) {
            matched = SEMANTIC_MILESTONE_RULES[r];
            break;
          }
        }

        if (isChorus) {
          exitCounter += 4;
          built.push({
            lineIndex: i,
            triggerSec: line.startSeconds,
            label: `Exit ${exitCounter}`,
            sublabel: ambientExits[i % ambientExits.length],
            badgeColor: '#0A84FF',
            iconGlyph: '↱',
            isExitBubble: true,
            sideSign: i % 2 === 0 ? 1 : -1,
          });
          lastTrigger = line.startSeconds;
        } else if (matched) {
          built.push({
            lineIndex: i,
            triggerSec: line.startSeconds,
            label: matched.label,
            sublabel: matched.sublabel,
            badgeColor: matched.badgeColor,
            iconGlyph: matched.iconGlyph,
            isExitBubble: matched.isExitBubble,
            sideSign: i % 2 === 0 ? -1 : 1,
          });
          lastTrigger = line.startSeconds;
        } else if (i % 5 === 0) {
          exitCounter += 3;
          built.push({
            lineIndex: i,
            triggerSec: line.startSeconds,
            label: ambientExits[i % ambientExits.length],
            sublabel: '0.2 mi',
            badgeColor: i % 2 === 0 ? '#0A84FF' : '#10B981',
            iconGlyph: i % 2 === 0 ? '↱' : '♣',
            isExitBubble: i % 2 === 0,
            sideSign: i % 2 === 0 ? 1 : -1,
          });
          lastTrigger = line.startSeconds;
        }
      }
    }

    if (built.length === 0) {
      for (let k = 0; k < 4; k++) {
        built.push({
          lineIndex: -1,
          triggerSec: k * 9,
          label: ambientExits[k % ambientExits.length],
          sublabel: 'Live Route',
          badgeColor: k % 2 === 0 ? '#0A84FF' : '#10B981',
          iconGlyph: k % 2 === 0 ? '↱' : '♣',
          isExitBubble: k % 2 === 0,
          sideSign: k % 2 === 0 ? 1 : -1,
        });
      }
    }

    this.milestones = built;
  }

  private applyBiomeAndPaletteToThree(
    st: ThreeMapsState,
    biome: MapBiomeKind,
    timeOfDay: MapTimeOfDay,
    fromTimeOfDay: MapTimeOfDay,
    blendT: number,
    biomeTransitionPulse: number
  ): void {
    const biomeChanged = this.appliedBiome !== biome;
    const timeChanged =
      this.appliedTimeOfDay !== timeOfDay || this.appliedFromTimeOfDay !== fromTimeOfDay;
    const blendChanged = Math.abs(this.appliedTransitionT - blendT) > 0.008;
    if (!biomeChanged && !timeChanged && !blendChanged && biomeTransitionPulse <= 0.005) {
      return;
    }

    this.appliedBiome = biome;
    this.appliedTimeOfDay = timeOfDay;
    this.appliedFromTimeOfDay = fromTimeOfDay;
    this.appliedTransitionT = blendT;

    st.cityGroup.visible = biome === 'cityscape';
    st.highwayGroup.visible = biome === 'highway';
    st.countryGroup.visible = biome === 'countryside';

    if (biomeChanged) {
      const shieldTex = st.shieldTextures[biome];
      if (shieldTex) {
        st.shieldMat.map = shieldTex;
        st.shieldMat.needsUpdate = true;
      }
    }

    const palA = MAP_PALETTES[fromTimeOfDay];
    const palB = MAP_PALETTES[timeOfDay];

    lerpHexIntoColor(palA.fogHex, palB.fogHex, blendT, st.fog.color);
    const baseDensity = lerpNum(palA.fogDensity, palB.fogDensity, blendT);
    const biomeDensity = biome === 'highway' ? baseDensity * 0.88 : baseDensity;
    st.fog.density = biomeDensity + biomeTransitionPulse * (biome === 'highway' ? 0.008 : 0.011);

    if (blendT >= 0.995 || fromTimeOfDay === timeOfDay) {
      const staticSky = st.skyTextures[timeOfDay];
      if (staticSky) {
        st.scene.background = staticSky;
      } else {
        if (!(st.scene.background instanceof THREE.Color)) {
          st.scene.background = new THREE.Color(palB.fogHex);
        } else {
          st.scene.background.setHex(palB.fogHex);
        }
      }
    } else if (st.dynamicSkyCtx && st.dynamicSkyTexture) {
      paintSkyGradientToCanvas(
        st.dynamicSkyCtx,
        64,
        128,
        palA,
        palB,
        blendT,
        fromTimeOfDay,
        timeOfDay
      );
      st.dynamicSkyTexture.needsUpdate = true;
      st.scene.background = st.dynamicSkyTexture;
    }

    const nightFactor =
      (fromTimeOfDay === 'night' ? 1 - blendT : 0) + (timeOfDay === 'night' ? blendT : 0);
    st.nightStarsPoints.visible = nightFactor > 0.03;
    st.nightStarsMat.opacity = 0.72 * nightFactor;

    lerpHexIntoColor(palA.sunLightHex, palB.sunLightHex, blendT, st.sunLight.color);
    st.sunLight.intensity = lerpNum(palA.sunIntensity, palB.sunIntensity, blendT);

    const sunAx = fromTimeOfDay === 'sunset' ? -22 : fromTimeOfDay === 'day' ? 18 : 20;
    const sunAy = fromTimeOfDay === 'sunset' ? 16 : fromTimeOfDay === 'day' ? 36 : 34;
    const sunAz = fromTimeOfDay === 'sunset' ? -34 : 16;
    const sunBx = timeOfDay === 'sunset' ? -22 : timeOfDay === 'day' ? 18 : 20;
    const sunBy = timeOfDay === 'sunset' ? 16 : timeOfDay === 'day' ? 36 : 34;
    const sunBz = timeOfDay === 'sunset' ? -34 : 16;
    st.sunLight.position.set(
      lerpNum(sunAx, sunBx, blendT),
      lerpNum(sunAy, sunBy, blendT),
      lerpNum(sunAz, sunBz, blendT)
    );

    lerpHexIntoColor(palA.hemiSkyHex, palB.hemiSkyHex, blendT, st.hemiLight.color);
    lerpHexIntoColor(palA.hemiGroundHex, palB.hemiGroundHex, blendT, st.hemiLight.groundColor);
    st.hemiLight.intensity = lerpNum(palA.hemiIntensity, palB.hemiIntensity, blendT);

    const groundAHex =
      biome === 'countryside'
        ? palA.countryGroundHex
        : biome === 'highway'
        ? palA.highwayGroundHex
        : palA.groundHex;
    const groundBHex =
      biome === 'countryside'
        ? palB.countryGroundHex
        : biome === 'highway'
        ? palB.highwayGroundHex
        : palB.groundHex;
    lerpHexIntoColor(groundAHex, groundBHex, blendT, st.groundMat.color);
    lerpHexIntoColor(palA.roadHex, palB.roadHex, blendT, st.roadMat.color);
    lerpHexIntoColor(palA.shoulderHex, palB.shoulderHex, blendT, st.shoulderMat.color);
    lerpHexIntoColor(palA.laneDashHex, palB.laneDashHex, blendT, st.laneDashMat.color);
    lerpHexIntoColor(palA.crosswalkHex, palB.crosswalkHex, blendT, st.crosswalkMat.color);
    lerpHexIntoColor(palA.routePrimaryHex, palB.routePrimaryHex, blendT, st.routeMat.color);
    lerpHexIntoColor(palA.routeGlowHex, palB.routeGlowHex, blendT, st.routeCoreMat.color);

    // Cityscape materials
    const winGlow = lerpNum(palA.windowGlow, palB.windowGlow, blendT);
    lerpHexIntoColor(palA.buildingHex, palB.buildingHex, blendT, st.cityBlocksMat.color);
    lerpHexIntoColor(palA.buildingAltHex, palB.buildingAltHex, blendT, st.citySetbacksMat.color);
    lerpHexIntoColor(palA.buildingAltHex, palB.buildingAltHex, blendT, st.cityRoofsMat.color);
    lerpHexIntoColor(palA.windowColorHex, palB.windowColorHex, blendT, this.tmpColorA);
    st.cityBlocksMat.emissive.copy(this.tmpColorA);
    st.cityBlocksMat.emissiveIntensity = winGlow * 0.85;
    st.citySetbacksMat.emissive.copy(this.tmpColorA);
    st.citySetbacksMat.emissiveIntensity = winGlow * 0.78;
    st.cityWindowsMat.color.copy(this.tmpColorA);
    st.cityWindowsMat.opacity = winGlow * 0.42;
    st.cityWindowsMesh.visible = winGlow > 0.05;
    lerpHexIntoColor(palA.parkHex, palB.parkHex, blendT, st.cityParksMat.color);
    lerpHexIntoColor(palA.treeFoliageHex, palB.treeFoliageHex, blendT, st.cityTreesMat.color);
    lerpHexIntoColor(palA.shoulderHex, palB.shoulderHex, blendT, st.citySidewalkMat.color);

    // Highway materials
    lerpHexIntoColor(palA.overpassHex, palB.overpassHex, blendT, st.overpassDeckMat.color);
    lerpHexIntoColor(palA.overpassRailHex, palB.overpassRailHex, blendT, st.overpassRailMat.color);
    lerpHexIntoColor(palA.treeFoliageHex, palB.treeFoliageHex, blendT, st.highwayTreesCrownMat.color);

    // Countryside materials
    lerpHexIntoColor(palA.meadowAltHex, palB.meadowAltHex, blendT, st.countryMeadowsMat.color);
    lerpHexIntoColor(palA.waterHex, palB.waterHex, blendT, st.riverMat.color);
    lerpHexIntoColor(palA.riverBankHex, palB.riverBankHex, blendT, st.riverBankMat.color);
    lerpHexIntoColor(palA.hillHex, palB.hillHex, blendT, st.countryHillsMat.color);
    lerpHexIntoColor(palA.hillTopHex, palB.hillTopHex, blendT, st.countryHillCapsMat.color);
    const treeLightTint = nightFactor > 0.5 ? 0xd8ead8 : 0xffffff;
    st.countryTreesCrownMat.color.setHex(treeLightTint);
    lerpHexIntoColor(palA.fenceHex, palB.fenceHex, blendT, st.countryFenceMat.color);
    lerpHexIntoColor(palA.barnHex, palB.barnHex, blendT, st.countryBarnBodyMat.color);
    lerpHexIntoColor(palA.barnRoofHex, palB.barnRoofHex, blendT, st.countryBarnRoofMat.color);
    st.countryBarnWindowMesh.visible = winGlow > 0.05;
    st.countryBarnWindowMat.opacity = Math.min(0.92, winGlow * 1.15);

    const headIntensity = lerpNum(palA.headlightIntensity, palB.headlightIntensity, blendT);
    st.carHeadlightBeamMat.opacity = headIntensity * (st.carHeadlightBeamMat.map ? 0.72 : 0.14);
    st.headlightPoolMesh.visible = headIntensity > 0.05;
  }

  private updateRibbons2DXZ(
    st: ThreeMapsState,
    route: BiomeRouteGraph,
    biome: MapBiomeKind,
    travel: number
  ): void {
    const roadHalfW = this.curRoadHalfW;
    const shoulderExtraW = this.curShoulderExtraW;
    const routeHalfW = Math.max(this.curRouteHalfW, roadHalfW * 0.28);
    const routeCoreHalfW = Math.max(routeHalfW * 0.44, roadHalfW * 0.13);

    st.shoulderMesh.visible = true;
    st.roadMesh.visible = true;
    st.routeMesh.visible = true;
    st.routeCoreMesh.visible = true;

    const fill = (
      pos: Float32Array,
      halfW: number,
      y: number,
      lateralOffset = 0,
      meanderAmp = 0
    ): void => {
      for (let i = 0; i <= ROAD_SEGMENTS; i++) {
        const u = i / ROAD_SEGMENTS;
        const s = Math.max(0, travel - ROAD_LOOK_BACK + u * ROAD_SPAN);
        route.sampleAt(s, this.tmpRouteSample);
        const rx = -this.tmpRouteSample.tz;
        const rz = this.tmpRouteSample.tx;
        const lat =
          lateralOffset + (meanderAmp !== 0 ? Math.sin(s * 0.048) * meanderAmp : 0);
        const cx = this.tmpRouteSample.x + rx * lat;
        const cz = this.tmpRouteSample.z + rz * lat;
        const base = i * 6;
        pos[base] = cx - rx * halfW;
        pos[base + 1] = y;
        pos[base + 2] = cz - rz * halfW;
        pos[base + 3] = cx + rx * halfW;
        pos[base + 4] = y;
        pos[base + 5] = cz + rz * halfW;
      }
    };

    fill(st.shoulderPosArr, roadHalfW + shoulderExtraW, 0.010);
    (st.shoulderGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    fill(st.roadPosArr, roadHalfW, 0.032);
    (st.roadGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    fill(st.routePosArr, routeHalfW, 0.082);
    (st.routeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    fill(st.routeCorePosArr, routeCoreHalfW, 0.104);
    (st.routeCoreGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    if (biome === 'countryside') {
      const riverLat = roadHalfW + 8.6;
      fill(st.riverBankPosArr, 4.9, 0.008, riverLat, 2.8);
      (st.riverBankGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

      fill(st.riverPosArr, 3.6, 0.022, riverLat, 2.8);
      (st.riverGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private sampleRouteClearance(
    route: BiomeRouteGraph,
    travel: number,
    includeRiver = false
  ): void {
    const riverBaseLat = BIOME_CAMERA_SPECS.countryside.roadHalfW + 8.6;
    for (let k = 0; k < ROUTE_CLEARANCE_SAMPLES; k++) {
      const s = Math.max(0, travel - 30 + (k / (ROUTE_CLEARANCE_SAMPLES - 1)) * 150);
      route.sampleAt(s, this.tmpRouteSample);
      this.routeClearX[k] = this.tmpRouteSample.x;
      this.routeClearZ[k] = this.tmpRouteSample.z;
      if (includeRiver) {
        const rx = -this.tmpRouteSample.tz;
        const rz = this.tmpRouteSample.tx;
        const lat = riverBaseLat + Math.sin(s * 0.048) * 2.8;
        this.riverClearX[k] = this.tmpRouteSample.x + rx * lat;
        this.riverClearZ[k] = this.tmpRouteSample.z + rz * lat;
      }
    }
  }

  private minDistSqToRiver(wx: number, wz: number): number {
    let minSq = 999999;
    for (let k = 0; k < ROUTE_CLEARANCE_SAMPLES; k++) {
      const dx = wx - this.riverClearX[k];
      const dz = wz - this.riverClearZ[k];
      const dSq = dx * dx + dz * dz;
      if (dSq < minSq) minSq = dSq;
    }
    return minSq;
  }

  private minDistSqToRoute(wx: number, wz: number): number {
    let minSq = 999999;
    for (let k = 0; k < ROUTE_CLEARANCE_SAMPLES; k++) {
      const dx = wx - this.routeClearX[k];
      const dz = wz - this.routeClearZ[k];
      const dSq = dx * dx + dz * dz;
      if (dSq < minSq) minSq = dSq;
    }
    return minSq;
  }

  private updateCityscapeThree(
    st: ThreeMapsState,
    route: BiomeRouteGraph,
    travel: number,
    timeSeconds: number,
    camX: number,
    camZ: number
  ): void {
    const roadHalfW = BIOME_CAMERA_SPECS.cityscape.roadHalfW;

    // Crosswalks & traffic lights at 90-degree intersection entries
    let cwIdx = 0;
    let tlIdx = 0;
    const greenPhase = Math.floor(timeSeconds * 0.45) % 2 === 0;
    st.trafficGlowMat.color.setHex(greenPhase ? 0x34d399 : 0xfbbf24);
    const segCount = route.getSegmentCount();
    for (let si = 0; si < segCount && (cwIdx < CROSSWALK_STRIPE_COUNT || tlIdx < TRAFFIC_LIGHT_COUNT); si++) {
      const seg = route.getSegment(si);
      if (seg.kind !== 'turnLeft90' && seg.kind !== 'turnRight90') continue;
      if (seg.endS < travel - 24 || seg.startS > travel + 106) continue;

      route.sampleAt(Math.max(0, seg.startS - 1.5), this.tmpRouteSample);
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const yaw = -this.tmpRouteSample.heading;

      for (let stp = -2; stp <= 2 && cwIdx < CROSSWALK_STRIPE_COUNT; stp++) {
        if (stp === 0) continue;
        const off = stp * 1.1;
        this.dummy.position.set(
          this.tmpRouteSample.x + rx * off,
          0.044,
          this.tmpRouteSample.z + rz * off
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        st.crosswalkMesh.setMatrixAt(cwIdx++, this.dummy.matrix);
      }

      for (let side = -1; side <= 1 && tlIdx < TRAFFIC_LIGHT_COUNT; side += 2) {
        const px = this.tmpRouteSample.x + rx * side * (roadHalfW + 1.15);
        const pz = this.tmpRouteSample.z + rz * side * (roadHalfW + 1.15);
        this.dummy.position.set(px, 1.9, pz);
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        st.trafficPoleMesh.setMatrixAt(tlIdx, this.dummy.matrix);

        this.dummy.position.set(px - rx * side * 0.45, 3.65, pz - rz * side * 0.45);
        this.dummy.updateMatrix();
        st.trafficGlowMesh.setMatrixAt(tlIdx, this.dummy.matrix);
        tlIdx++;
      }
    }

    let blockIdx = 0;
    let setbackIdx = 0;
    let winIdx = 0;
    let parkIdx = 0;
    let treeIdx = 0;
    let sidewalkIdx = 0;
    let lampIdx = 0;

    // Continuous spline-following roadside sidewalks, streetlamps, pocket parks & setback buildings (eliminates empty voids along avenues & bends)
    const ROADSIDE_STEP = 9.0;
    const baseRoadSlot = Math.floor(Math.max(0, travel - 18) / ROADSIDE_STEP);
    for (let slot = 0; slot < 20; slot++) {
      const slotId = baseRoadSlot + slot;
      const s = slotId * ROADSIDE_STEP;
      route.sampleAt(s, this.tmpRouteSample);
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const yaw = -this.tmpRouteSample.heading;

      for (let side = -1; side <= 1; side += 2) {
        if (sidewalkIdx < CITY_SIDEWALK_COUNT) {
          this.dummy.position.set(
            this.tmpRouteSample.x + rx * side * (roadHalfW + 1.15),
            0.024,
            this.tmpRouteSample.z + rz * side * (roadHalfW + 1.15)
          );
          this.dummy.rotation.set(0, yaw, 0);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          st.citySidewalkMesh.setMatrixAt(sidewalkIdx++, this.dummy.matrix);
        }

        if ((slotId & 1) === 0 && lampIdx < CITY_LAMP_COUNT) {
          const lx = this.tmpRouteSample.x + rx * side * (roadHalfW + 1.65);
          const lz = this.tmpRouteSample.z + rz * side * (roadHalfW + 1.65);
          this.dummy.position.set(lx, 1.4, lz);
          this.dummy.rotation.set(0, yaw, 0);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          st.cityLampPoleMesh.setMatrixAt(lampIdx, this.dummy.matrix);

          this.dummy.position.set(lx - rx * side * 0.25, 2.82, lz - rz * side * 0.25);
          this.dummy.updateMatrix();
          st.cityLampGlowMesh.setMatrixAt(lampIdx, this.dummy.matrix);
          lampIdx++;
        }

        const rh = hashUint(Math.imul(slotId, 2654435761) ^ (side > 0 ? 0x517cc1b7 : 0x27d4eb2f));
        const buildingLat = roadHalfW + 6.4 + (((rh >> 3) & 3) * 0.65);
        const bx = this.tmpRouteSample.x + rx * side * buildingLat;
        const bz = this.tmpRouteSample.z + rz * side * buildingLat;
        const routeDistSq = this.minDistSqToRoute(bx, bz);
        const sightDistSq = pointToSegmentDistSq2D(
          bx,
          bz,
          camX,
          camZ,
          this.smoothedCarX,
          this.smoothedCarZ
        );
        if (routeDistSq < (roadHalfW + 3.2) * (roadHalfW + 3.2) || sightDistSq < 7.2 * 7.2) {
          continue;
        }

        if (rh % 5 === 0 && parkIdx < CITY_PARK_COUNT) {
          this.dummy.position.set(bx, 0.05, bz);
          this.dummy.rotation.set(0, yaw, 0);
          this.dummy.scale.set(0.75, 1, 0.78);
          this.dummy.updateMatrix();
          st.cityParksMesh.setMatrixAt(parkIdx++, this.dummy.matrix);

          for (let t = 0; t < 2 && treeIdx < CITY_TREE_COUNT; t++) {
            const ox = (t === 0 ? -1.4 : 1.5);
            const oz = (t === 0 ? -1.6 : 1.6);
            const tx = bx + rx * ox + this.tmpRouteSample.tx * oz;
            const tz = bz + rz * ox + this.tmpRouteSample.tz * oz;
            const ts = 0.84 + (((rh >> (t * 4)) & 3) * 0.14);
            this.dummy.position.set(tx, 0.45 * ts, tz);
            this.dummy.rotation.set(0, 0, 0);
            this.dummy.scale.set(ts, ts, ts);
            this.dummy.updateMatrix();
            st.cityTreeTrunksMesh.setMatrixAt(treeIdx, this.dummy.matrix);

            this.dummy.position.set(tx, 1.38 * ts, tz);
            this.dummy.scale.set(ts, ts * 1.15, ts);
            this.dummy.updateMatrix();
            st.cityTreesMesh.setMatrixAt(treeIdx, this.dummy.matrix);
            treeIdx++;
          }
        } else if (blockIdx < CITY_BLOCK_COUNT) {
          const bw = 5.4 + ((rh & 7) / 7) * 2.2;
          const bd = 5.8 + (((rh >> 4) & 7) / 7) * 2.4;
          const bh = 4.2 + (((rh >> 8) & 31) / 31) * 9.8;

          this.dummy.position.set(bx, bh * 0.5, bz);
          this.dummy.rotation.set(0, yaw, 0);
          this.dummy.scale.set(bw, bh, bd);
          this.dummy.updateMatrix();
          st.cityBlocksMesh.setMatrixAt(blockIdx, this.dummy.matrix);

          let roofW = bw;
          let roofD = bd;
          let topH = bh;
          if (bh > 6.8 && setbackIdx < CITY_BLOCK_COUNT) {
            const setbackH = bh * (0.26 + (((rh >> 12) & 7) / 7) * 0.16);
            roofW = bw * 0.66;
            roofD = bd * 0.66;
            this.dummy.position.set(bx, bh + setbackH * 0.5, bz);
            this.dummy.rotation.set(0, yaw, 0);
            this.dummy.scale.set(roofW, setbackH, roofD);
            this.dummy.updateMatrix();
            st.citySetbacksMesh.setMatrixAt(setbackIdx++, this.dummy.matrix);
            topH = bh + setbackH;
          }

          this.dummy.position.set(bx, topH + 0.13, bz);
          this.dummy.rotation.set(0, yaw, 0);
          this.dummy.scale.set(roofW, 1.0, roofD);
          this.dummy.updateMatrix();
          st.cityRoofsMesh.setMatrixAt(blockIdx, this.dummy.matrix);
          blockIdx++;

          if (winIdx < CITY_WINDOW_COUNT && (rh & 3) !== 0) {
            const wy = 2.4 + ((rh >> 14) & 3) * 0.85;
            if (wy < bh - 1.0) {
              this.dummy.position.set(bx, wy, bz);
              this.dummy.rotation.set(0, yaw, 0);
              this.dummy.scale.set(bw, 1.0, bd);
              this.dummy.updateMatrix();
              st.cityWindowsMesh.setMatrixAt(winIdx++, this.dummy.matrix);
            }
          }
        }
      }
    }

    const CELL_STEP = 14.0;
    const baseGx = Math.round(this.smoothedCarX / CELL_STEP);
    const baseGz = Math.round(this.smoothedCarZ / CELL_STEP);

    for (let gxOff = -CITY_GRID_RADIUS; gxOff <= CITY_GRID_RADIUS; gxOff++) {
      for (let gzOff = -CITY_GRID_RADIUS; gzOff <= CITY_GRID_RADIUS; gzOff++) {
        const gx = baseGx + gxOff;
        const gz = baseGz + gzOff;
        const wx = gx * CELL_STEP;
        const wz = gz * CELL_STEP;

        const minRouteDistSq = this.minDistSqToRoute(wx, wz);
        const sightDistSq = pointToSegmentDistSq2D(
          wx,
          wz,
          camX,
          camZ,
          this.smoothedCarX,
          this.smoothedCarZ
        );
        if (minRouteDistSq < 13.8 * 13.8 || sightDistSq < 8.4 * 8.4) continue;

        const h = hashUint(Math.imul(gx, 73856093) ^ Math.imul(gz, 19349663));
        const isPark = h % 6 === 0 && parkIdx < CITY_PARK_COUNT;

        if (isPark) {
          this.dummy.position.set(wx, 0.05, wz);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          st.cityParksMesh.setMatrixAt(parkIdx++, this.dummy.matrix);

          for (let t = 0; t < 3 && treeIdx < CITY_TREE_COUNT; t++) {
            const ox = (((h >> (t * 4)) & 7) - 3.5) * 1.05;
            const oz = (((h >> (t * 4 + 12)) & 7) - 3.5) * 1.05;
            const ts = 0.85 + (((h >> (t * 3)) & 3) * 0.16);
            this.dummy.position.set(wx + ox, 0.45 * ts, wz + oz);
            this.dummy.scale.set(ts, ts, ts);
            this.dummy.updateMatrix();
            st.cityTreeTrunksMesh.setMatrixAt(treeIdx, this.dummy.matrix);

            this.dummy.position.set(wx + ox, 1.38 * ts, wz + oz);
            this.dummy.scale.set(ts, ts * 1.15, ts);
            this.dummy.updateMatrix();
            st.cityTreesMesh.setMatrixAt(treeIdx, this.dummy.matrix);
            treeIdx++;
          }
        } else if (blockIdx < CITY_BLOCK_COUNT) {
          const bw = 6.2 + ((h & 15) / 15) * 3.4;
          const bd = 6.2 + (((h >> 4) & 15) / 15) * 3.4;
          const distFactor = Math.min(1.6, Math.sqrt(minRouteDistSq) / 26);
          const bh = 4.6 + (((h >> 8) & 31) / 31) * (11.2 + distFactor * 6.8);

          this.dummy.position.set(wx, bh * 0.5, wz);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.set(bw, bh, bd);
          this.dummy.updateMatrix();
          st.cityBlocksMesh.setMatrixAt(blockIdx, this.dummy.matrix);

          let roofW = bw;
          let roofD = bd;
          let topH = bh;
          if (bh > 7.4 && setbackIdx < CITY_BLOCK_COUNT) {
            const setbackH = bh * (0.28 + (((h >> 12) & 7) / 7) * 0.16);
            roofW = bw * 0.66;
            roofD = bd * 0.66;
            this.dummy.position.set(wx, bh + setbackH * 0.5, wz);
            this.dummy.scale.set(roofW, setbackH, roofD);
            this.dummy.updateMatrix();
            st.citySetbacksMesh.setMatrixAt(setbackIdx++, this.dummy.matrix);
            topH = bh + setbackH;
          }

          this.dummy.position.set(wx, topH + 0.13, wz);
          this.dummy.scale.set(roofW, 1.0, roofD);
          this.dummy.updateMatrix();
          st.cityRoofsMesh.setMatrixAt(blockIdx, this.dummy.matrix);
          blockIdx++;

          if (winIdx < CITY_WINDOW_COUNT && (h & 3) !== 0) {
            const wy = 2.6 + ((h >> 14) & 3) * 0.8;
            if (wy < bh - 1.2) {
              this.dummy.position.set(wx, wy, wz);
              this.dummy.scale.set(bw, 1.0, bd);
              this.dummy.updateMatrix();
              st.cityWindowsMesh.setMatrixAt(winIdx++, this.dummy.matrix);
            }
          }
        }
      }
    }

    this.dummy.position.set(0, -60, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(0.01, 0.01, 0.01);
    this.dummy.updateMatrix();
    for (let i = sidewalkIdx; i < CITY_SIDEWALK_COUNT; i++) {
      st.citySidewalkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = lampIdx; i < CITY_LAMP_COUNT; i++) {
      st.cityLampPoleMesh.setMatrixAt(i, this.dummy.matrix);
      st.cityLampGlowMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = blockIdx; i < CITY_BLOCK_COUNT; i++) {
      st.cityBlocksMesh.setMatrixAt(i, this.dummy.matrix);
      st.cityRoofsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = setbackIdx; i < CITY_BLOCK_COUNT; i++) {
      st.citySetbacksMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = winIdx; i < CITY_WINDOW_COUNT; i++) {
      st.cityWindowsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = parkIdx; i < CITY_PARK_COUNT; i++) {
      st.cityParksMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = treeIdx; i < CITY_TREE_COUNT; i++) {
      st.cityTreeTrunksMesh.setMatrixAt(i, this.dummy.matrix);
      st.cityTreesMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = cwIdx; i < CROSSWALK_STRIPE_COUNT; i++) {
      st.crosswalkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = tlIdx; i < TRAFFIC_LIGHT_COUNT; i++) {
      st.trafficPoleMesh.setMatrixAt(i, this.dummy.matrix);
      st.trafficGlowMesh.setMatrixAt(i, this.dummy.matrix);
    }

    st.citySidewalkMesh.instanceMatrix.needsUpdate = true;
    st.cityLampPoleMesh.instanceMatrix.needsUpdate = true;
    st.cityLampGlowMesh.instanceMatrix.needsUpdate = true;
    st.cityBlocksMesh.instanceMatrix.needsUpdate = true;
    st.citySetbacksMesh.instanceMatrix.needsUpdate = true;
    st.cityRoofsMesh.instanceMatrix.needsUpdate = true;
    st.cityWindowsMesh.instanceMatrix.needsUpdate = true;
    st.cityParksMesh.instanceMatrix.needsUpdate = true;
    st.cityTreeTrunksMesh.instanceMatrix.needsUpdate = true;
    st.cityTreesMesh.instanceMatrix.needsUpdate = true;
    st.crosswalkMesh.instanceMatrix.needsUpdate = true;
    st.trafficPoleMesh.instanceMatrix.needsUpdate = true;
    st.trafficGlowMesh.instanceMatrix.needsUpdate = true;
  }

  private updateHighwayThree(
    st: ThreeMapsState,
    route: BiomeRouteGraph,
    travel: number,
    camX: number,
    camZ: number,
    camFov: number,
    turnDirection: UpcomingTurnDirection
  ): void {
    const roadHalfW = BIOME_CAMERA_SPECS.highway.roadHalfW;

    // 1. Elevated white-railed overpasses spanning the curved expressway
    const overpassStep = 48.0;
    const baseOp = Math.floor(Math.max(0, travel - 18) / overpassStep);
    for (let i = 0; i < HIGHWAY_OVERPASS_COUNT; i++) {
      const s = (baseOp + i) * overpassStep + 14;
      route.sampleAt(s, this.tmpRouteSample);
      const skew = ((baseOp + i) & 1) === 0 ? 0.14 : -0.14;
      const yaw = -this.tmpRouteSample.heading + skew;
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const tx = this.tmpRouteSample.tx;
      const tz = this.tmpRouteSample.tz;

      this.dummy.position.set(this.tmpRouteSample.x, 5.2, this.tmpRouteSample.z);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      st.overpassDeckMesh.setMatrixAt(i, this.dummy.matrix);

      // Front & rear crisp white guardrails on overpass deck
      for (let rSide = -1; rSide <= 1; rSide += 2) {
        const railIdx = i * 2 + (rSide < 0 ? 0 : 1);
        this.dummy.position.set(
          this.tmpRouteSample.x + tx * rSide * 2.18,
          5.76,
          this.tmpRouteSample.z + tz * rSide * 2.18
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        st.overpassRailMesh.setMatrixAt(railIdx, this.dummy.matrix);
      }

      // Flanking concrete bridge pillars outside highway shoulders
      const pillarOut = roadHalfW + 3.2;
      for (let pSide = -1; pSide <= 1; pSide += 2) {
        const pIdx = i * 2 + (pSide < 0 ? 0 : 1);
        this.dummy.position.set(
          this.tmpRouteSample.x + rx * pSide * pillarOut,
          2.6,
          this.tmpRouteSample.z + rz * pSide * pillarOut
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        st.overpassPillarMesh.setMatrixAt(pIdx, this.dummy.matrix);
      }
    }

    // 2. Dynamic song/lyric-driven overhead highway gantries & right-hand exit ramps
    const gantryStep = 44.0;
    const baseG = Math.floor(Math.max(0, travel - 8) / gantryStep);
    const aspect = this.width / Math.max(1, this.height);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camFov * 0.5));
    for (let i = 0; i < HIGHWAY_SIGN_COUNT; i++) {
      const gIdx = baseG + i;
      const s = gIdx * gantryStep + 28;
      const distAhead = s - travel;
      route.sampleAt(s, this.tmpRouteSample);
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const tx = this.tmpRouteSample.tx;
      const tz = this.tmpRouteSample.tz;
      const yaw = -this.tmpRouteSample.heading;

      // Upper steel truss sits at y=6.08 well above sign board top (4.92 + 0.76 = 5.68)
      this.dummy.position.set(this.tmpRouteSample.x, 6.08, this.tmpRouteSample.z);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      st.highwayGantryBeamMesh.setMatrixAt(i, this.dummy.matrix);

      const poleOut = roadHalfW + 1.65;
      for (let side = -1; side <= 1; side += 2) {
        const pIdx = i * 2 + (side < 0 ? 0 : 1);
        this.dummy.position.set(
          this.tmpRouteSample.x + rx * side * poleOut,
          3.2,
          this.tmpRouteSample.z + rz * side * poleOut
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        st.highwaySignPoles.setMatrixAt(pIdx, this.dummy.matrix);
      }

      // Dynamic sign board repaint + frustum scale clamping (max ~52% viewport width, clean fade before camera)
      const boardMesh = st.highwaySignBoardMeshes[i];
      const boardMat = st.highwaySignBoardMats[i];
      const boardCtx = st.highwaySignCtxs[i];
      const boardTex = st.highwaySignTextures[i];
      if (boardMesh && boardMat) {
        const signX = this.tmpRouteSample.x + rx * 1.15;
        const signZ = this.tmpRouteSample.z + rz * 1.15;
        const dCam = Math.max(2.5, Math.hypot(signX - camX, signZ - camZ));
        const projFrac = 5.0 / Math.max(0.5, 2 * dCam * tanHalf * Math.max(0.45, aspect));
        const widthCap = projFrac > 0.52 ? 0.52 / projFrac : 1.0;
        const approachCap = distAhead < 14 ? 0.62 + 0.38 * clamp01((distAhead - 2.2) / 11.8) : 1.0;
        const finalScale = Math.max(0.35, Math.min(1.0, Math.min(widthCap, approachCap)));

        boardMesh.visible = distAhead > 2.2;
        boardMat.opacity = clamp01((distAhead - 2.2) / 7.5);
        boardMesh.position.set(signX, 4.92, signZ);
        boardMesh.rotation.set(0, yaw, 0);
        boardMesh.scale.set(finalScale, finalScale, 1);

        if (boardCtx && boardTex && distAhead > 2.2) {
          const desc = buildHighwayGantryDescriptor(
            gIdx,
            distAhead,
            this.currentTrackRef,
            this.cachedLyricsRef,
            this.currentBpmVal,
            turnDirection
          );
          const key = `${gIdx}|${desc.header}|${desc.destination}|${desc.distanceLabel}|${desc.arrowGlyph}`;
          if (st.highwaySignKeys[i] !== key) {
            st.highwaySignKeys[i] = key;
            paintHighwayGantryCanvas(boardCtx, desc);
            boardTex.needsUpdate = true;
          }
        }
      }

      // Sweeping right-hand exit ramp branching off ahead of gantry
      if (i < HIGHWAY_EXIT_RAMP_COUNT) {
        const rampCenterX = this.tmpRouteSample.x + rx * (roadHalfW + 4.4) + tx * 9.5;
        const rampCenterZ = this.tmpRouteSample.z + rz * (roadHalfW + 4.4) + tz * 9.5;
        const rampYaw = yaw - 0.30;
        const rampRightX = Math.cos(-rampYaw);
        const rampRightZ = Math.sin(-rampYaw);
        this.dummy.position.set(rampCenterX, 0.04, rampCenterZ);
        this.dummy.rotation.set(0, rampYaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        st.highwayExitRampMesh.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(
          rampCenterX + rampRightX * 2.15,
          0.26,
          rampCenterZ + rampRightZ * 2.15
        );
        this.dummy.rotation.set(0, rampYaw, 0);
        this.dummy.updateMatrix();
        st.highwayExitRailMesh.setMatrixAt(i, this.dummy.matrix);
      }
    }

    // 3. Curved white roadside guardrail segments hugging expressway outer shoulders
    const guardStep = 4.2;
    const baseGuard = Math.floor(Math.max(0, travel - ROAD_LOOK_BACK) / guardStep);
    let guardIdx = 0;
    for (let i = 0; i < HIGHWAY_GUARD_COUNT / 2; i++) {
      const s = (baseGuard + i) * guardStep;
      route.sampleAt(s, this.tmpRouteSample);
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const yaw = -this.tmpRouteSample.heading;
      const edgeOff = roadHalfW + 0.95;

      this.dummy.position.set(
        this.tmpRouteSample.x - rx * edgeOff,
        0.24,
        this.tmpRouteSample.z - rz * edgeOff
      );
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      st.highwayGuardMesh.setMatrixAt(guardIdx++, this.dummy.matrix);

      this.dummy.position.set(
        this.tmpRouteSample.x + rx * edgeOff,
        0.24,
        this.tmpRouteSample.z + rz * edgeOff
      );
      this.dummy.updateMatrix();
      st.highwayGuardMesh.setMatrixAt(guardIdx++, this.dummy.matrix);
    }

    // 4. Wooded Apple Maps highway shoulders across wide 2D world grid (route- & sightline-cleared)
    const TREE_CELL = 11.5;
    const baseGx = Math.round(this.smoothedCarX / TREE_CELL);
    const baseGz = Math.round(this.smoothedCarZ / TREE_CELL);
    let treeIdx = 0;
    for (let gxOff = -7; gxOff <= 7 && treeIdx < HIGHWAY_TREE_COUNT; gxOff++) {
      for (let gzOff = -7; gzOff <= 7 && treeIdx < HIGHWAY_TREE_COUNT; gzOff++) {
        const gx = baseGx + gxOff;
        const gz = baseGz + gzOff;
        const h = hashUint(Math.imul(gx, 73856093) ^ Math.imul(gz, 19349663));
        if ((h % 3) === 0) continue;

        const wx = gx * TREE_CELL + (((h & 15) / 15) - 0.5) * 4.5;
        const wz = gz * TREE_CELL + ((((h >> 4) & 15) / 15) - 0.5) * 4.5;
        const minRouteDistSq = this.minDistSqToRoute(wx, wz);
        const sightDistSq = pointToSegmentDistSq2D(
          wx,
          wz,
          camX,
          camZ,
          this.smoothedCarX,
          this.smoothedCarZ
        );
        if (minRouteDistSq < (roadHalfW + 4.8) * (roadHalfW + 4.8) || sightDistSq < 7.2 * 7.2) {
          continue;
        }

        const ts = 0.95 + (((h >> 8) & 7) / 7) * 0.72;
        this.dummy.position.set(wx, 0.52 * ts, wz);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(ts, ts, ts);
        this.dummy.updateMatrix();
        st.highwayTreesTrunk.setMatrixAt(treeIdx, this.dummy.matrix);

        this.dummy.position.set(wx, 1.65 * ts, wz);
        this.dummy.scale.set(ts * 1.05, ts * 1.28, ts * 1.05);
        this.dummy.updateMatrix();
        st.highwayTreesCrown.setMatrixAt(treeIdx, this.dummy.matrix);
        treeIdx++;
      }
    }

    this.dummy.position.set(0, -60, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(0.01, 0.01, 0.01);
    this.dummy.updateMatrix();
    for (let i = treeIdx; i < HIGHWAY_TREE_COUNT; i++) {
      st.highwayTreesTrunk.setMatrixAt(i, this.dummy.matrix);
      st.highwayTreesCrown.setMatrixAt(i, this.dummy.matrix);
    }

    st.overpassDeckMesh.instanceMatrix.needsUpdate = true;
    st.overpassRailMesh.instanceMatrix.needsUpdate = true;
    st.overpassPillarMesh.instanceMatrix.needsUpdate = true;
    st.highwayGantryBeamMesh.instanceMatrix.needsUpdate = true;
    st.highwaySignPoles.instanceMatrix.needsUpdate = true;
    st.highwayExitRampMesh.instanceMatrix.needsUpdate = true;
    st.highwayExitRailMesh.instanceMatrix.needsUpdate = true;
    st.highwayGuardMesh.instanceMatrix.needsUpdate = true;
    st.highwayTreesTrunk.instanceMatrix.needsUpdate = true;
    st.highwayTreesCrown.instanceMatrix.needsUpdate = true;
  }

  private updateCountrysideThree(
    st: ThreeMapsState,
    route: BiomeRouteGraph,
    travel: number,
    camX: number,
    camZ: number
  ): void {
    const roadHalfW = BIOME_CAMERA_SPECS.countryside.roadHalfW;

    // 1. Paddock fence clusters strictly outside road shoulder (|offset| > roadHalfW + 2.2) & flush with terrain
    const fenceStep = 4.0;
    const baseFence = Math.floor(Math.max(0, travel - ROAD_LOOK_BACK) / fenceStep);
    let fenceIdx = 0;
    for (let i = 0; i < COUNTRY_FENCE_COUNT && fenceIdx < COUNTRY_FENCE_COUNT; i++) {
      const slotId = baseFence + i;
      const clusterPhase = ((slotId % 9) + 9) % 9;
      if (clusterPhase > 2) continue;

      const s = slotId * fenceStep;
      route.sampleAt(s, this.tmpRouteSample);
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const yaw = -this.tmpRouteSample.heading;
      const fh = hashUint(Math.imul(Math.floor(slotId / 9), 2654435761));
      const side = (fh & 1) === 0 ? -1 : 1;
      const fenceOff = roadHalfW + 2.55 + (((fh >> 2) & 3) * 0.45);
      const fx = this.tmpRouteSample.x + rx * side * fenceOff;
      const fz = this.tmpRouteSample.z + rz * side * fenceOff;
      const fenceGroundY = sampleTerrainHeight(fx, fz, roadHalfW, fenceOff);

      this.dummy.position.set(fx, fenceGroundY + 0.29, fz);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      st.countryFenceMesh.setMatrixAt(fenceIdx++, this.dummy.matrix);
    }

    // 2. Two-pass zero-GC layout: Pass 1 places hill domes (> roadHalfW + 14.0), Pass 2 seats meadows/cottages/trees flush on terrain
    const CELL_STEP = 16.5;
    const baseGx = Math.round(this.smoothedCarX / CELL_STEP);
    const baseGz = Math.round(this.smoothedCarZ / CELL_STEP);
    let meadowIdx = 0;
    let hillIdx = 0;
    let treeIdx = 0;
    let barnIdx = 0;

    // Pass 1: Place rolling dome hills outside roadHalfW + 14.0 and record footprints
    const hillClearSq = (roadHalfW + 14.2) * (roadHalfW + 14.2);
    for (let gxOff = -6; gxOff <= 6; gxOff++) {
      for (let gzOff = -6; gzOff <= 6; gzOff++) {
        const gx = baseGx + gxOff;
        const gz = baseGz + gzOff;
        const h = hashUint(Math.imul(gx, 73856093) ^ Math.imul(gz, 19349663));
        const wx = gx * CELL_STEP + (((h & 15) / 15) - 0.5) * 4.0;
        const wz = gz * CELL_STEP + ((((h >> 4) & 15) / 15) - 0.5) * 4.0;

        const minRouteDistSq = this.minDistSqToRoute(wx, wz);
        const minRiverDistSq = this.minDistSqToRiver(wx, wz);
        const sightDistSq = pointToSegmentDistSq2D(
          wx,
          wz,
          camX,
          camZ,
          this.smoothedCarX,
          this.smoothedCarZ
        );
        if (minRouteDistSq < hillClearSq || minRiverDistSq < 7.2 * 7.2 || sightDistSq < 8.5 * 8.5) {
          continue;
        }
        const kindMod = h % 10;
        if (kindMod >= 1 && kindMod <= 4 && hillIdx < COUNTRY_HILL_COUNT) {
          const rad = 6.8 + (((h >> 8) & 15) / 15) * 6.0;
          const hh = 2.0 + (((h >> 12) & 15) / 15) * 2.9;
          const aspectX = 0.85 + (((h >> 4) & 7) / 7) * 0.45;
          const hillGroundY = sampleTerrainHeight(wx, wz, roadHalfW, Math.sqrt(minRouteDistSq));

          this.countryHillX[hillIdx] = wx;
          this.countryHillZ[hillIdx] = wz;
          this.countryHillR[hillIdx] = rad * Math.max(1.0, aspectX);

          this.dummy.position.set(wx, hillGroundY - 0.12, wz);
          this.dummy.rotation.set(0, (h & 7) * 0.5, 0);
          this.dummy.scale.set(rad * aspectX, hh, rad);
          this.dummy.updateMatrix();
          st.countryHillsMesh.setMatrixAt(hillIdx, this.dummy.matrix);

          this.dummy.position.set(
            wx + ((h & 1) === 0 ? 1 : -1) * rad * 0.34,
            hillGroundY - 0.14,
            wz + (((h >> 2) & 1) === 0 ? 1 : -1) * rad * 0.28
          );
          this.dummy.scale.set(rad * 0.72, hh * 0.78, rad * 0.82);
          this.dummy.updateMatrix();
          st.countryHillCapsMesh.setMatrixAt(hillIdx, this.dummy.matrix);
          hillIdx++;

          // Lush Apple Maps green tree cluster skirting hill lower slope
          for (let t = 0; t < 3 && treeIdx < COUNTRY_TREE_COUNT; t++) {
            const ox = t === 0 ? -0.52 * rad : t === 1 ? 0.48 * rad : 0.12 * rad;
            const oz = t === 0 ? 0.42 * rad : t === 1 ? -0.44 * rad : 0.58 * rad;
            const tx = wx + ox;
            const tz = wz + oz;
            const tRouteSq = this.minDistSqToRoute(tx, tz);
            if (tRouteSq < (roadHalfW + 5.8) * (roadHalfW + 5.8)) continue;
            const tGroundY = sampleTerrainHeight(tx, tz, roadHalfW, Math.sqrt(tRouteSq)) + hh * 0.18;
            const ts = 0.88 + (((h >> (t * 4 + 14)) & 3) * 0.22);
            this.dummy.position.set(tx, tGroundY + 0.52 * ts, tz);
            this.dummy.rotation.set(0, 0, 0);
            this.dummy.scale.set(ts, ts, ts);
            this.dummy.updateMatrix();
            st.countryTreesTrunk.setMatrixAt(treeIdx, this.dummy.matrix);

            this.dummy.position.set(tx, tGroundY + 1.48 * ts, tz);
            this.dummy.scale.set(ts * 1.18, ts * 1.24, ts * 1.18);
            this.dummy.updateMatrix();
            st.countryTreesCrown.setMatrixAt(treeIdx, this.dummy.matrix);
            treeIdx++;
          }
        }
      }
    }

    // Pass 2: Meadows, cottages (strictly outside hill footprints) & rounded tree clusters seated flush on terrain
    for (let gxOff = -6; gxOff <= 6; gxOff++) {
      for (let gzOff = -6; gzOff <= 6; gzOff++) {
        const gx = baseGx + gxOff;
        const gz = baseGz + gzOff;
        const h = hashUint(Math.imul(gx, 73856093) ^ Math.imul(gz, 19349663));
        const wx = gx * CELL_STEP + (((h & 15) / 15) - 0.5) * 4.0;
        const wz = gz * CELL_STEP + ((((h >> 4) & 15) / 15) - 0.5) * 4.0;

        const minRouteDistSq = this.minDistSqToRoute(wx, wz);
        const minRouteDist = Math.sqrt(minRouteDistSq);
        const minRiverDistSq = this.minDistSqToRiver(wx, wz);
        const sightDistSq = pointToSegmentDistSq2D(
          wx,
          wz,
          camX,
          camZ,
          this.smoothedCarX,
          this.smoothedCarZ
        );

        const groundY = sampleTerrainHeight(wx, wz, roadHalfW, minRouteDist);

        if (
          meadowIdx < COUNTRY_MEADOW_COUNT &&
          minRouteDistSq > 7.4 * 7.4 &&
          minRiverDistSq > 5.4 * 5.4 &&
          (h & 3) !== 0
        ) {
          const mw = 5.8 + (((h >> 6) & 7) / 7) * 5.8;
          const md = 5.4 + (((h >> 9) & 7) / 7) * 5.6;
          this.dummy.position.set(wx, groundY + 0.008, wz);
          this.dummy.rotation.set(0, ((h >> 12) & 7) * 0.45, 0);
          this.dummy.scale.set(mw, 1, md);
          this.dummy.updateMatrix();
          st.countryMeadowsMesh.setMatrixAt(meadowIdx++, this.dummy.matrix);
        }

        if (
          minRouteDistSq < (roadHalfW + 6.4) * (roadHalfW + 6.4) ||
          minRiverDistSq < 6.4 * 6.4 ||
          sightDistSq < 8.0 * 8.0
        ) {
          continue;
        }

        const kindMod = h % 10;
        if (kindMod === 0 && barnIdx < COUNTRY_COTTAGE_COUNT && minRouteDistSq > 14.5 * 14.5) {
          let overlapsHill = false;
          for (let hi = 0; hi < hillIdx; hi++) {
            const dx = wx - this.countryHillX[hi];
            const dz = wz - this.countryHillZ[hi];
            const clearR = this.countryHillR[hi] + 4.5;
            if (dx * dx + dz * dz < clearR * clearR) {
              overlapsHill = true;
              break;
            }
          }
          if (!overlapsHill) {
            const yaw = (((h >> 8) & 15) / 15) * Math.PI * 2;
            const bs = 0.92 + (((h >> 12) & 7) / 7) * 0.35;
            this.dummy.position.set(wx, groundY + 0.95 * bs, wz);
            this.dummy.rotation.set(0, yaw, 0);
            this.dummy.scale.set(bs, bs, bs);
            this.dummy.updateMatrix();
            st.countryBarnBodyMesh.setMatrixAt(barnIdx, this.dummy.matrix);

            this.dummy.position.set(wx, groundY + 2.48 * bs, wz);
            this.dummy.scale.set(bs, bs, bs);
            this.dummy.updateMatrix();
            st.countryBarnRoofMesh.setMatrixAt(barnIdx, this.dummy.matrix);

            this.dummy.position.set(wx, groundY + 1.05 * bs, wz);
            this.dummy.scale.set(bs, bs, bs);
            this.dummy.updateMatrix();
            st.countryBarnWindowMesh.setMatrixAt(barnIdx, this.dummy.matrix);
            barnIdx++;
          }
        } else if ((kindMod > 4 || kindMod === 0) && treeIdx < COUNTRY_TREE_COUNT) {
          const clusterCount = 3 + (h & 1);
          for (let t = 0; t < clusterCount && treeIdx < COUNTRY_TREE_COUNT; t++) {
            const ox = (((h >> (t * 4)) & 7) - 3.5) * 1.15;
            const oz = (((h >> (t * 4 + 9)) & 7) - 3.5) * 1.15;
            const tx = wx + ox;
            const tz = wz + oz;
            const tRouteSq = this.minDistSqToRoute(tx, tz);
            if (tRouteSq < (roadHalfW + 5.0) * (roadHalfW + 5.0) || this.minDistSqToRiver(tx, tz) < 5.6 * 5.6) {
              continue;
            }
            const tGroundY = sampleTerrainHeight(tx, tz, roadHalfW, Math.sqrt(tRouteSq));
            const ts = 0.88 + (((h >> (t * 3 + 16)) & 3) * 0.24);
            this.dummy.position.set(tx, tGroundY + 0.5 * ts, tz);
            this.dummy.rotation.set(0, 0, 0);
            this.dummy.scale.set(ts, ts, ts);
            this.dummy.updateMatrix();
            st.countryTreesTrunk.setMatrixAt(treeIdx, this.dummy.matrix);

            this.dummy.position.set(tx, tGroundY + 1.50 * ts, tz);
            this.dummy.scale.set(ts * 1.18, ts * 1.24, ts * 1.18);
            this.dummy.updateMatrix();
            st.countryTreesCrown.setMatrixAt(treeIdx, this.dummy.matrix);
            treeIdx++;
          }
        }
      }
    }

    this.dummy.position.set(0, -60, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(0.01, 0.01, 0.01);
    this.dummy.updateMatrix();
    for (let i = fenceIdx; i < COUNTRY_FENCE_COUNT; i++) {
      st.countryFenceMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = meadowIdx; i < COUNTRY_MEADOW_COUNT; i++) {
      st.countryMeadowsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = hillIdx; i < COUNTRY_HILL_COUNT; i++) {
      st.countryHillsMesh.setMatrixAt(i, this.dummy.matrix);
      st.countryHillCapsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = treeIdx; i < COUNTRY_TREE_COUNT; i++) {
      st.countryTreesTrunk.setMatrixAt(i, this.dummy.matrix);
      st.countryTreesCrown.setMatrixAt(i, this.dummy.matrix);
    }
    for (let i = barnIdx; i < COUNTRY_COTTAGE_COUNT; i++) {
      st.countryBarnBodyMesh.setMatrixAt(i, this.dummy.matrix);
      st.countryBarnRoofMesh.setMatrixAt(i, this.dummy.matrix);
      st.countryBarnWindowMesh.setMatrixAt(i, this.dummy.matrix);
    }

    st.countryFenceMesh.instanceMatrix.needsUpdate = true;
    st.countryMeadowsMesh.instanceMatrix.needsUpdate = true;
    st.countryHillsMesh.instanceMatrix.needsUpdate = true;
    st.countryHillCapsMesh.instanceMatrix.needsUpdate = true;
    st.countryTreesTrunk.instanceMatrix.needsUpdate = true;
    st.countryTreesCrown.instanceMatrix.needsUpdate = true;
    st.countryBarnBodyMesh.instanceMatrix.needsUpdate = true;
    st.countryBarnRoofMesh.instanceMatrix.needsUpdate = true;
    st.countryBarnWindowMesh.instanceMatrix.needsUpdate = true;
  }

  private updateThreeScene(
    st: ThreeMapsState,
    route: BiomeRouteGraph,
    displayBiome: MapBiomeKind,
    width: number,
    height: number,
    focalCenterX: number,
    timeSeconds: number,
    dt: number,
    audio: AudioFrameMetrics,
    reduceMotion: boolean,
    turnInfo: { direction: UpcomingTurnDirection; distanceMeters: number; streetName: string },
    blendT: number,
    biomeTransitionPulse: number
  ): void {
    const timeOfDay = this.env.timeOfDay;
    this.applyBiomeAndPaletteToThree(
      st,
      displayBiome,
      timeOfDay,
      this.fromTimeOfDay,
      blendT,
      biomeTransitionPulse
    );

    if (this.width !== width || this.height !== height) {
      this.width = width;
      this.height = height;
      st.renderer.setSize(width, height, false);
      st.camera.aspect = width / Math.max(1, height);
      st.camera.updateProjectionMatrix();
    }

    const travel = this.travelDistance;
    route.sampleAt(travel, this.tmpRouteSample);
    const targetX = this.tmpRouteSample.x;
    const targetZ = this.tmpRouteSample.z;
    const targetHeading = this.tmpRouteSample.heading;
    const bankGain = displayBiome === 'highway' ? 2.4 : 1.65;
    const targetBank = Math.max(-0.14, Math.min(0.14, -this.tmpRouteSample.curvature * bankGain));

    // Smooth critically-damped sedan & orbiting chase-camera motion
    const carRate = 1 - Math.exp(-dt * 12.0);
    const chaseRate = 1 - Math.exp(-dt * (displayBiome === 'highway' ? 5.2 : 4.4));
    this.smoothedCarX += (targetX - this.smoothedCarX) * carRate;
    this.smoothedCarZ += (targetZ - this.smoothedCarZ) * carRate;
    this.smoothedCarHeading += wrapAngle(targetHeading - this.smoothedCarHeading) * carRate;
    this.smoothedCarBank += (targetBank - this.smoothedCarBank) * carRate;
    this.chaseHeading += wrapAngle(this.smoothedCarHeading - this.chaseHeading) * chaseRate;

    const bounceY = reduceMotion
      ? 0
      : Math.abs(Math.sin(timeSeconds * 8.0)) * 0.025 + this.beatPulse * 0.045;
    const targetPitch = reduceMotion ? 0 : Math.min(0.035, this.beatPulse * 0.024);
    this.smoothedCarPitch += (targetPitch - this.smoothedCarPitch) * carRate;

    // Grounded carGroup (yaw only, wheels/halo stay flush at y=0) + carBodyPivot for suspension roll/pitch
    st.carGroup.position.set(this.smoothedCarX, 0, this.smoothedCarZ);
    st.carGroup.rotation.set(0, -this.smoothedCarHeading, 0);
    st.carBodyPivot.position.set(0, bounceY, 0);
    st.carBodyPivot.rotation.set(this.smoothedCarPitch, 0, this.smoothedCarBank * 0.55);

    // Blinking turn signals when approaching turn/curve
    const p = MAP_PALETTES[timeOfDay];
    const blinkOn = !reduceMotion && Math.sin(timeSeconds * 11.5) > 0;
    const signalLeft = turnInfo.direction === 'left' && turnInfo.distanceMeters <= 80 && blinkOn;
    const signalRight = turnInfo.direction === 'right' && turnInfo.distanceMeters <= 80 && blinkOn;
    st.carTurnLeftMat.color.setHex(signalLeft ? 0xffbf24 : 0x3b2a14);
    st.carTurnRightMat.color.setHex(signalRight ? 0xffbf24 : 0x3b2a14);

    // Beat-reactive taillight & Apple Maps blue GPS halo pulse
    const haloScale = 1.0 + this.beatPulse * 0.16 + (audio.bassEnergy ?? 0) * 0.08;
    st.carHaloMesh.scale.set(haloScale, haloScale, 1);
    st.carHaloMat.opacity = 0.36 + this.beatPulse * 0.24;
    this.tmpColor.setHex(0xff3b30);
    if (p.taillightIntensity > 0.5) {
      this.tmpColor.offsetHSL(0, 0, this.beatPulse * 0.12);
    }
    st.carTaillightMat.color.copy(this.tmpColor);

    // Orbiting 2.5D chase camera per biome + 16:9 landscape / 9:16 portrait framing + Split-View setViewOffset
    const aspect = width / Math.max(1, height);
    const portraitT = clamp01((0.85 - aspect) / 0.35);
    const landscapeBoost = aspect > 1.35 ? Math.min(0.28, (aspect - 1.25) * 0.42) : 0;
    const landscapeLift = aspect > 1.35 ? Math.min(0.22, (aspect - 1.25) * 0.32) : 0;
    const effDist = this.curCamDist * (1 + portraitT * 0.16 + landscapeBoost);
    const effHeight = this.curCamHeight * (1 + portraitT * 0.12 + landscapeLift);
    const effLookAhead = this.curLookAhead * (aspect > 1.35 ? 0.86 : 1.0);
    const camFov = this.curCamFov + portraitT * 14 + (reduceMotion ? 0 : this.beatPulse * 1.35);
    if (Math.abs(st.camera.fov - camFov) > 0.05) {
      st.camera.fov = camFov;
      st.camera.updateProjectionMatrix();
    }
    if (Math.abs(focalCenterX - width * 0.5) > 1.0) {
      st.camera.setViewOffset(width, height, width * 0.5 - focalCenterX, 0, width, height);
    } else {
      st.camera.clearViewOffset();
    }

    const chaseTx = Math.sin(this.chaseHeading);
    const chaseTz = -Math.cos(this.chaseHeading);
    const camX = this.smoothedCarX - chaseTx * effDist;
    const camZ = this.smoothedCarZ - chaseTz * effDist;
    route.sampleAt(travel + effLookAhead, this.tmpRouteSampleB);
    const lookX =
      this.tmpRouteSampleB.x * 0.48 + (this.smoothedCarX + chaseTx * effLookAhead) * 0.52;
    const lookZ =
      this.tmpRouteSampleB.z * 0.48 + (this.smoothedCarZ + chaseTz * effLookAhead) * 0.52;

    st.camera.position.set(camX, effHeight, camZ);
    st.camera.lookAt(lookX, this.curLookY, lookZ);
    st.camera.updateMatrixWorld();

    // Keep ground plane centered beneath car (zero vertical seam)
    st.groundMesh.position.set(this.smoothedCarX, -0.04, this.smoothedCarZ);

    // Update curved 2D XZ road, shoulder, blue route, and countryside river ribbons
    this.updateRibbons2DXZ(st, route, displayBiome, travel);

    // Lane dashes along curved 2D XZ road
    const dashStep = 5.4;
    const baseDash = Math.floor(Math.max(0, travel - ROAD_LOOK_BACK) / dashStep);
    let dashIdx = 0;
    const lanesPerRow = displayBiome === 'highway' ? 3 : 2;
    const rowCount = Math.floor(LANE_DASH_COUNT / lanesPerRow);
    for (let i = 0; i < rowCount; i++) {
      const s = (baseDash + i) * dashStep;
      route.sampleAt(s, this.tmpRouteSample);
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const yaw = -this.tmpRouteSample.heading;

      if (displayBiome === 'highway') {
        for (let l = 0; l < 3 && dashIdx < LANE_DASH_COUNT; l++) {
          const off = HIGHWAY_LANE_OFFSETS[l];
          this.dummy.position.set(
            this.tmpRouteSample.x + rx * off,
            0.056,
            this.tmpRouteSample.z + rz * off
          );
          this.dummy.rotation.set(0, yaw, 0);
          this.dummy.scale.set(1, 1, 1.25);
          this.dummy.updateMatrix();
          st.laneDashMesh.setMatrixAt(dashIdx++, this.dummy.matrix);
        }
      } else if (displayBiome === 'countryside') {
        // Clean outer-edge asphalt stripes so the center blue navigation ribbon reads crisply
        const off = Math.max(0.75, this.curRoadHalfW - 0.24);
        this.dummy.position.set(
          this.tmpRouteSample.x - rx * off,
          0.056,
          this.tmpRouteSample.z - rz * off
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(0.72, 1, 0.95);
        this.dummy.updateMatrix();
        st.laneDashMesh.setMatrixAt(dashIdx++, this.dummy.matrix);

        this.dummy.position.set(
          this.tmpRouteSample.x + rx * off,
          0.056,
          this.tmpRouteSample.z + rz * off
        );
        this.dummy.updateMatrix();
        st.laneDashMesh.setMatrixAt(dashIdx++, this.dummy.matrix);
      } else {
        const off = 1.75;
        this.dummy.position.set(
          this.tmpRouteSample.x - rx * off,
          0.056,
          this.tmpRouteSample.z - rz * off
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        st.laneDashMesh.setMatrixAt(dashIdx++, this.dummy.matrix);

        this.dummy.position.set(
          this.tmpRouteSample.x + rx * off,
          0.056,
          this.tmpRouteSample.z + rz * off
        );
        this.dummy.updateMatrix();
        st.laneDashMesh.setMatrixAt(dashIdx++, this.dummy.matrix);
      }
    }
    this.dummy.position.set(0, -60, 0);
    this.dummy.scale.set(0.01, 0.01, 0.01);
    this.dummy.updateMatrix();
    for (let i = dashIdx; i < LANE_DASH_COUNT; i++) {
      st.laneDashMesh.setMatrixAt(i, this.dummy.matrix);
    }
    st.laneDashMesh.instanceMatrix.needsUpdate = true;

    // Animated route chevrons gliding ahead along 2D spline + synced unified turn lead-in
    const chevStep = 5.0;
    const chevPhase = (travel * 1.45) % chevStep;
    const turnBiasStrength =
      turnInfo.direction !== 'straight' && turnInfo.distanceMeters <= 70
        ? clamp01(1 - turnInfo.distanceMeters / 70)
        : 0;
    const turnBiasSign = turnInfo.direction === 'left' ? 1 : turnInfo.direction === 'right' ? -1 : 0;
    for (let i = 0; i < CHEVRON_COUNT; i++) {
      const s = travel + 2.4 + i * chevStep - chevPhase;
      route.sampleAt(Math.max(0, s), this.tmpRouteSample);
      const pulseScale = 0.88 + this.beatPulse * 0.22;
      const leadYaw = i >= 1 ? turnBiasSign * 0.14 * turnBiasStrength : 0;
      this.dummy.position.set(this.tmpRouteSample.x, 0.128, this.tmpRouteSample.z);
      this.dummy.rotation.set(0, -this.tmpRouteSample.heading + leadYaw, 0);
      this.dummy.scale.set(pulseScale, 1, pulseScale);
      this.dummy.updateMatrix();
      st.chevronMesh.setMatrixAt(i, this.dummy.matrix);
    }
    st.chevronMesh.instanceMatrix.needsUpdate = true;

    // Populate route & river clearance corridor once for active biome
    this.sampleRouteClearance(route, travel, displayBiome === 'countryside');

    if (displayBiome === 'cityscape') {
      this.updateCityscapeThree(st, route, travel, timeSeconds, camX, camZ);
    } else if (displayBiome === 'highway') {
      this.updateHighwayThree(st, route, travel, camX, camZ, camFov, turnInfo.direction);
    } else {
      this.updateCountrysideThree(st, route, travel, camX, camZ);
    }

    st.renderer.render(st.scene, st.camera);
  }

  // -------------------------------------------------------------------------
  // Canvas2D 2.5D Perspective Software Fallback (All 3 Biomes x 3 Times, Zero-GC)
  // -------------------------------------------------------------------------

  private renderCanvas2DFallback(
    ctx: CanvasRenderingContext2D,
    route: BiomeRouteGraph,
    biome: MapBiomeKind,
    width: number,
    height: number,
    focalLeft: number,
    focalWidth: number,
    timeSeconds: number,
    dt: number,
    audio: AudioFrameMetrics,
    reduceMotion: boolean,
    turnInfo: { direction: UpcomingTurnDirection; distanceMeters: number; streetName: string },
    blendT: number
  ): void {
    const timeOfDay = this.env.timeOfDay;
    const fromTime = this.fromTimeOfDay;
    const palA = MAP_PALETTES[fromTime];
    const p = MAP_PALETTES[timeOfDay];
    const camSpec = BIOME_CAMERA_SPECS[biome];
    const roadHalfW = this.curRoadHalfW;
    const cx = focalLeft + focalWidth * 0.5;
    const isPortrait = focalWidth < height * 0.85;
    const horizonY = height * (biome === 'cityscape' ? 0.36 : biome === 'highway' ? 0.38 : 0.37);
    const travel = this.travelDistance;

    route.sampleAt(travel, this.tmpRouteSample);
    const carRate = 1 - Math.exp(-dt * 12.0);
    const chaseRate = 1 - Math.exp(-dt * (biome === 'highway' ? 5.2 : 4.4));
    this.smoothedCarX += (this.tmpRouteSample.x - this.smoothedCarX) * carRate;
    this.smoothedCarZ += (this.tmpRouteSample.z - this.smoothedCarZ) * carRate;
    this.smoothedCarHeading += wrapAngle(this.tmpRouteSample.heading - this.smoothedCarHeading) * carRate;
    this.smoothedCarBank +=
      (Math.max(-0.14, Math.min(0.14, -this.tmpRouteSample.curvature * 1.8)) -
        this.smoothedCarBank) *
      carRate;
    this.chaseHeading += wrapAngle(this.smoothedCarHeading - this.chaseHeading) * chaseRate;

    const chaseSin = Math.sin(this.chaseHeading);
    const chaseCos = Math.cos(this.chaseHeading);
    const camDist = this.curCamDist * (isPortrait ? 1.12 : 1.0);
    const camX = this.smoothedCarX - chaseSin * camDist;
    const camZ = this.smoothedCarZ - chaseCos * camDist;
    const camHeight = this.curCamHeight * (isPortrait ? 1.08 : 1.0);
    const focalLen = isPortrait
      ? focalWidth * 1.16
      : Math.min(focalWidth, height) * (biome === 'cityscape' ? 0.82 : 0.90);

    const worldToCamX = (wx: number, wz: number): number => {
      const dx = wx - camX;
      const dz = wz - camZ;
      return dx * chaseCos + dz * chaseSin;
    };
    const worldToCamDepth = (wx: number, wz: number): number => {
      const dx = wx - camX;
      const dz = wz - camZ;
      return dx * chaseSin - dz * chaseCos;
    };

    ctx.save();
    // 1. Full-bleed Sky / Horizon Gradient (smoothly blended across Auto transitions)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY + 14);
    skyGrad.addColorStop(
      0,
      lerpHexCss(parseHexNumber(palA.skyTop), parseHexNumber(p.skyTop), blendT)
    );
    skyGrad.addColorStop(
      0.55,
      lerpHexCss(parseHexNumber(palA.skyMid), parseHexNumber(p.skyMid), blendT)
    );
    skyGrad.addColorStop(
      1,
      lerpHexCss(parseHexNumber(palA.skyHorizon), parseHexNumber(p.skyHorizon), blendT)
    );
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, horizonY + 14);

    const sunsetFactor =
      (fromTime === 'sunset' ? 1 - blendT : 0) + (timeOfDay === 'sunset' ? blendT : 0);
    if (sunsetFactor > 0.03) {
      const sunGrad = ctx.createRadialGradient(
        cx,
        horizonY,
        8,
        cx,
        horizonY,
        Math.max(16, focalWidth * 0.42)
      );
      sunGrad.addColorStop(0, `rgba(255, 224, 178, ${(0.78 * sunsetFactor).toFixed(3)})`);
      sunGrad.addColorStop(0.45, `rgba(244, 162, 97, ${(0.32 * sunsetFactor).toFixed(3)})`);
      sunGrad.addColorStop(1, 'rgba(244, 162, 97, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, width, horizonY + 64);
    }

    const nightFactor =
      (fromTime === 'night' ? 1 - blendT : 0) + (timeOfDay === 'night' ? blendT : 0);
    if (nightFactor > 0.03) {
      ctx.fillStyle = `rgba(226, 232, 240, ${(0.55 * nightFactor).toFixed(3)})`;
      for (let s = 0; s < 22; s++) {
        const sh = hashUint(s * 149 + 19);
        const sx = (sh % Math.max(40, width - 20)) + 10;
        const sy = ((sh >> 8) % Math.max(24, Math.round(horizonY * 0.72))) + 10;
        ctx.fillRect(sx, sy, (sh & 1) === 0 ? 1.8 : 1.1, (sh & 1) === 0 ? 1.8 : 1.1);
      }
      ctx.fillStyle = `rgba(14, 21, 36, ${(0.42 * nightFactor).toFixed(3)})`;
      const skyStep = Math.max(26, Math.round(width / 16));
      for (let b = 0; b < 16; b++) {
        const bh = 8 + (hashUint(b * 61 + 7) % 18);
        ctx.fillRect(b * skyStep, horizonY - bh + 2, skyStep - 3, bh);
      }
    }

    // 2. Full-bleed Biome Ground Plane
    const groundAHex =
      biome === 'countryside'
        ? palA.countryGroundHex
        : biome === 'highway'
        ? palA.highwayGroundHex
        : palA.groundHex;
    const groundBHex =
      biome === 'countryside'
        ? p.countryGroundHex
        : biome === 'highway'
        ? p.highwayGroundHex
        : p.groundHex;
    ctx.fillStyle = lerpHexCss(groundAHex, groundBHex, blendT);
    ctx.fillRect(0, horizonY, width, height - horizonY);

    // 3. Project curved 2D XZ road ribbon into chase-camera screen coordinates
    for (let i = 0; i <= ROAD_SEGMENTS; i++) {
      const u = i / ROAD_SEGMENTS;
      const s = Math.max(0, travel - 4 + (1 - u) * 86);
      route.sampleAt(s, this.tmpRouteSample);
      const localX = worldToCamX(this.tmpRouteSample.x, this.tmpRouteSample.z);
      const depth = Math.max(2.6, worldToCamDepth(this.tmpRouteSample.x, this.tmpRouteSample.z));
      const sc = focalLen / depth;
      const sy = horizonY + camHeight * sc * 0.62;
      this.swCenterX[i] = cx + localX * sc;
      this.swLeftX[i] = cx + (localX - roadHalfW) * sc;
      this.swRightX[i] = cx + (localX + roadHalfW) * sc;
      this.swScreenY[i] = sy;
      this.swScale[i] = sc;
      this.swDepth[i] = depth;
    }

    // 4. Pre-road Biome Background Scenery (far to near)
    this.sampleRouteClearance(route, travel);

    if (biome === 'cityscape') {
      const CELL_STEP = 14.0;
      const baseGx = Math.round(this.smoothedCarX / CELL_STEP);
      const baseGz = Math.round(this.smoothedCarZ / CELL_STEP);
      for (let gzOff = CITY_GRID_RADIUS; gzOff >= -CITY_GRID_RADIUS; gzOff--) {
        for (let gxOff = -CITY_GRID_RADIUS; gxOff <= CITY_GRID_RADIUS; gxOff++) {
          const gx = baseGx + gxOff;
          const gz = baseGz + gzOff;
          const wx = gx * CELL_STEP;
          const wz = gz * CELL_STEP;
          const depth = worldToCamDepth(wx, wz);
          if (depth < 8.5 || depth > 95) continue;
          if (this.minDistSqToRoute(wx, wz) < 11.4 * 11.4) continue;

          const sc = focalLen / depth;
          const localX = worldToCamX(wx, wz);
          const sx = cx + localX * sc;
          const sy = horizonY + camHeight * sc * 0.62;
          if (sx < -120 || sx > width + 120 || sy > height + 60) continue;

          const h = hashUint(Math.imul(gx, 73856093) ^ Math.imul(gz, 19349663));
          const bw = (6.4 + ((h & 15) / 15) * 3.0) * sc;
          if (h % 6 === 0) {
            ctx.fillStyle = p.parkCss;
            ctx.fillRect(sx - bw * 0.55, sy - sc * 0.4, bw * 1.1, sc * 1.6);
            ctx.fillStyle = p.treeFoliageCss;
            ctx.beginPath();
            ctx.arc(sx, sy - sc * 1.1, Math.max(2.5, sc * 0.95), 0, Math.PI * 2);
            ctx.fill();
          } else {
            const bh = (5.0 + (((h >> 8) & 31) / 31) * 11.5) * sc;
            ctx.fillStyle = p.buildingCss;
            ctx.fillRect(sx - bw * 0.5, sy - bh, bw * 0.72, bh);
            ctx.fillStyle = p.buildingShadedCss;
            ctx.fillRect(sx + bw * 0.22, sy - bh, bw * 0.28, bh);

            // Multi-tier setback crown
            let topY = sy - bh;
            if (bh > 20) {
              const sH = bh * 0.30;
              ctx.fillStyle = p.buildingRoofCss;
              ctx.fillRect(sx - bw * 0.34, topY - sH, bw * 0.68, sH);
              topY -= sH;
            }
            ctx.fillStyle = p.buildingRoofCss;
            ctx.fillRect(sx - bw * 0.44, topY - sc * 0.18, bw * 0.88, Math.max(1.5, sc * 0.22));
            if (p.windowGlow > 0.05 && bh > 12) {
              ctx.fillStyle =
                timeOfDay === 'sunset' ? 'rgba(253, 230, 138, 0.42)' : 'rgba(226, 232, 240, 0.34)';
              for (let row = 0; row < 4; row++) {
                const wy = sy - bh * (0.22 + row * 0.19);
                for (let col = 0; col < 3; col++) {
                  if (((h >> (row + col)) & 3) === 0) continue;
                  ctx.fillRect(
                    sx - bw * 0.38 + col * (bw * 0.22),
                    wy,
                    Math.max(2, bw * 0.14),
                    Math.max(1.5, sc * 0.16)
                  );
                }
              }
            }
          }
        }
      }
    } else if (biome === 'countryside') {
      // Soft sage meadow strata & horizon mist before road
      ctx.fillStyle = p.meadowAltCss;
      for (let m = 4; m < ROAD_SEGMENTS; m += 10) {
        const sc = this.swScale[m];
        const sy = this.swScreenY[m];
        ctx.beginPath();
        ctx.ellipse(
          this.swLeftX[m] - sc * 7.5,
          sy + sc * 0.4,
          Math.max(0.5, sc * 7.2),
          Math.max(0.5, sc * 1.4),
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      // Curved river bend along right side of scenic road
      ctx.fillStyle = p.waterCss;
      ctx.beginPath();
      for (let i = 0; i <= ROAD_SEGMENTS; i++) {
        const sc = this.swScale[i];
        const rx = this.swRightX[i] + sc * (3.8 + Math.sin(i * 0.24 + travel * 0.05) * 1.4);
        if (i === 0) ctx.moveTo(rx, this.swScreenY[i]);
        else ctx.lineTo(rx, this.swScreenY[i]);
      }
      for (let i = ROAD_SEGMENTS; i >= 0; i--) {
        const sc = this.swScale[i];
        const rx = this.swRightX[i] + sc * (10.4 + Math.sin(i * 0.24 + travel * 0.05) * 1.4);
        ctx.lineTo(rx, this.swScreenY[i]);
      }
      ctx.closePath();
      ctx.fill();

      // Smooth rolling hills, rounded Apple Maps trees, cottages & scattered paddock fences
      for (let i = 2; i < ROAD_SEGMENTS; i += 4) {
        const sc = this.swScale[i];
        const sy = this.swScreenY[i];
        const hW = Math.max(0.5, sc * 9.6);
        const hH = Math.max(0.5, sc * 3.4);
        ctx.fillStyle = p.hillCss;
        ctx.beginPath();
        ctx.ellipse(this.swLeftX[i] - sc * 10.2, sy, hW, hH, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = p.hillTopCss;
        ctx.beginPath();
        ctx.ellipse(
          this.swLeftX[i] - sc * 6.8,
          sy,
          Math.max(0.5, hW * 0.65),
          Math.max(0.5, hH * 0.72),
          0,
          Math.PI,
          Math.PI * 2
        );
        ctx.fill();

        if (i % 12 === 2) {
          const bx = this.swLeftX[i] - sc * 6.4;
          const bw = sc * 2.5;
          const bh = sc * 1.65;
          ctx.fillStyle = p.barnCss;
          ctx.fillRect(bx - bw * 0.5, sy - bh, bw, bh);
          ctx.fillStyle = p.barnRoofCss;
          ctx.beginPath();
          ctx.moveTo(bx - bw * 0.62, sy - bh);
          ctx.lineTo(bx, sy - bh - sc * 1.0);
          ctx.lineTo(bx + bw * 0.62, sy - bh);
          ctx.closePath();
          ctx.fill();
        }

        const trR = Math.max(2.5, sc * 1.05);
        ctx.fillStyle = p.treeFoliageCss;
        ctx.beginPath();
        ctx.arc(this.swLeftX[i] - sc * 3.1, sy - trR * 1.25, trR, 0, Math.PI * 2);
        ctx.arc(this.swLeftX[i] - sc * 4.4, sy - trR * 1.0, trR * 0.85, 0, Math.PI * 2);
        ctx.arc(this.swRightX[i] + sc * 2.4, sy - trR * 1.15, trR * 0.92, 0, Math.PI * 2);
        ctx.fill();

        if ((i % 12) < 4) {
          ctx.fillStyle = p.fenceCss;
          ctx.fillRect(this.swLeftX[i] - sc * 2.1, sy - sc * 0.55, Math.max(1.5, sc * 0.2), sc * 0.55);
        }
      }
    } else {
      for (let i = 2; i < ROAD_SEGMENTS; i += 3) {
        const sc = this.swScale[i];
        const sy = this.swScreenY[i];
        const trR = Math.max(2.5, sc * 1.12);
        ctx.fillStyle = p.treeFoliageCss;
        ctx.beginPath();
        ctx.arc(this.swLeftX[i] - sc * 3.0, sy - trR * 1.3, trR, 0, Math.PI * 2);
        ctx.arc(this.swLeftX[i] - sc * 5.2, sy - trR * 1.1, trR * 0.9, 0, Math.PI * 2);
        ctx.arc(this.swRightX[i] + sc * 3.0, sy - trR * 1.3, trR, 0, Math.PI * 2);
        ctx.arc(this.swRightX[i] + sc * 5.2, sy - trR * 1.1, trR * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Curved Road Shoulder & Asphalt Polygon
    ctx.fillStyle = lerpHexCss(palA.shoulderHex, p.shoulderHex, blendT);
    ctx.beginPath();
    for (let i = 0; i <= ROAD_SEGMENTS; i++) {
      const shW = this.swScale[i] * this.curShoulderExtraW;
      if (i === 0) ctx.moveTo(this.swLeftX[i] - shW, this.swScreenY[i]);
      else ctx.lineTo(this.swLeftX[i] - shW, this.swScreenY[i]);
    }
    for (let i = ROAD_SEGMENTS; i >= 0; i--) {
      const shW = this.swScale[i] * this.curShoulderExtraW;
      ctx.lineTo(this.swRightX[i] + shW, this.swScreenY[i]);
    }
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = lerpHexCss(palA.roadHex, p.roadHex, blendT);
    ctx.beginPath();
    for (let i = 0; i <= ROAD_SEGMENTS; i++) {
      if (i === 0) ctx.moveTo(this.swLeftX[i], this.swScreenY[i]);
      else ctx.lineTo(this.swLeftX[i], this.swScreenY[i]);
    }
    for (let i = ROAD_SEGMENTS; i >= 0; i--) {
      ctx.lineTo(this.swRightX[i], this.swScreenY[i]);
    }
    ctx.closePath();
    ctx.fill();

    // 6. Glowing Cyan / Apple-Blue Navigation Route Ribbon (visible in ALL 3 biomes including Countryside)
    ctx.fillStyle = p.routePrimaryCss;
    ctx.beginPath();
    for (let i = 0; i <= ROAD_SEGMENTS; i++) {
      const rw = this.swScale[i] * this.curRouteHalfW;
      if (i === 0) ctx.moveTo(this.swCenterX[i] - rw, this.swScreenY[i]);
      else ctx.lineTo(this.swCenterX[i] - rw, this.swScreenY[i]);
    }
    for (let i = ROAD_SEGMENTS; i >= 0; i--) {
      const rw = this.swScale[i] * this.curRouteHalfW;
      ctx.lineTo(this.swCenterX[i] + rw, this.swScreenY[i]);
    }
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = p.routeGlowCss;
    ctx.beginPath();
    for (let i = 0; i <= ROAD_SEGMENTS; i++) {
      const rw = this.swScale[i] * (this.curRouteHalfW * 0.42);
      if (i === 0) ctx.moveTo(this.swCenterX[i] - rw, this.swScreenY[i]);
      else ctx.lineTo(this.swCenterX[i] - rw, this.swScreenY[i]);
    }
    for (let i = ROAD_SEGMENTS; i >= 0; i--) {
      const rw = this.swScale[i] * (this.curRouteHalfW * 0.42);
      ctx.lineTo(this.swCenterX[i] + rw, this.swScreenY[i]);
    }
    ctx.closePath();
    ctx.fill();

    // Dashed lane / edge dividers
    ctx.strokeStyle = p.laneDashCss;
    ctx.lineWidth = 2;
    const dashShift = Math.floor((travel * 0.7) % 4);
    for (let i = 2 + dashShift; i < ROAD_SEGMENTS - 2; i += 4) {
      const sc = this.swScale[i];
      const scNext = this.swScale[i + 2];
      const laneFrac = biome === 'countryside' ? 0.88 : 0.52;
      const off = sc * (roadHalfW * laneFrac);
      const offNext = scNext * (roadHalfW * laneFrac);
      ctx.beginPath();
      ctx.moveTo(this.swCenterX[i] - off, this.swScreenY[i]);
      ctx.lineTo(this.swCenterX[i + 2] - offNext, this.swScreenY[i + 2]);
      ctx.moveTo(this.swCenterX[i] + off, this.swScreenY[i]);
      ctx.lineTo(this.swCenterX[i + 2] + offNext, this.swScreenY[i + 2]);
      ctx.stroke();
    }

    // Highway elevated white-railed overpasses & dynamic overhead gantries
    if (biome === 'highway') {
      const opIdx = Math.min(ROAD_SEGMENTS - 8, 22 + Math.floor((travel * 0.45) % 24));
      const sc = this.swScale[opIdx];
      const sy = this.swScreenY[opIdx];
      const deckY = sy - sc * 4.8;
      const spanW = (this.swRightX[opIdx] - this.swLeftX[opIdx]) * 2.1;
      const deckX = this.swCenterX[opIdx] - spanW * 0.5;
      const deckH = Math.max(4, sc * 0.85);

      ctx.fillStyle = p.overpassCss;
      ctx.fillRect(this.swLeftX[opIdx] - sc * 2.2, deckY, Math.max(3, sc * 0.9), sy - deckY);
      ctx.fillRect(this.swRightX[opIdx] + sc * 1.3, deckY, Math.max(3, sc * 0.9), sy - deckY);
      ctx.fillRect(deckX, deckY, spanW, deckH);
      ctx.fillStyle = p.overpassRailCss;
      ctx.fillRect(deckX, deckY - Math.max(2, sc * 0.28), spanW, Math.max(2, sc * 0.28));

      const signIdx = Math.min(ROAD_SEGMENTS - 6, 42 + Math.floor((travel * 0.45) % 18));
      const ssc = this.swScale[signIdx];
      const ssy = this.swScreenY[signIdx];
      const gY = ssy - ssc * 4.9;
      const boardW = Math.min(focalWidth * 0.52, Math.max(54, ssc * 5.2));
      const boardH = boardW * 0.31;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = Math.max(1.5, ssc * 0.22);
      ctx.beginPath();
      ctx.moveTo(this.swLeftX[signIdx] - ssc * 0.8, ssy);
      ctx.lineTo(this.swLeftX[signIdx] - ssc * 0.8, gY - boardH * 0.12);
      ctx.lineTo(this.swRightX[signIdx] + ssc * 0.8, gY - boardH * 0.12);
      ctx.lineTo(this.swRightX[signIdx] + ssc * 0.8, ssy);
      ctx.stroke();

      const swGantryIdx = Math.floor(travel / 44) + 1;
      const swDesc = buildHighwayGantryDescriptor(
        swGantryIdx,
        36 - (travel % 44),
        this.currentTrackRef,
        this.cachedLyricsRef,
        this.currentBpmVal,
        turnInfo.direction
      );
      const bx = this.swCenterX[signIdx] - boardW * 0.5;
      const by = gY + 2;
      drawRoundedRectPath(ctx, bx, by, boardW, boardH, 4);
      ctx.fillStyle = '#0b6640';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (boardW >= 62) {
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${Math.max(8, Math.round(boardH * 0.28))}px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.fillText(`${swDesc.header}`, this.swCenterX[signIdx], by + boardH * 0.34, boardW - 10);
        ctx.fillStyle = '#fde68a';
        ctx.fillText(
          `${swDesc.destination}  ${swDesc.arrowGlyph} ${swDesc.distanceLabel}`,
          this.swCenterX[signIdx],
          by + boardH * 0.72,
          boardW - 10
        );
      }
    }

    // 7. Sleek White Low-Poly CarPlay Sedan + Turning Yaw + Raised Route Shield Pill
    const carY = height * (isPortrait ? 0.69 : 0.73);
    const carBob = reduceMotion ? 0 : Math.sin(timeSeconds * 7.5) * 1.3 - this.beatPulse * 2.2;
    const carRelYaw = wrapAngle(this.smoothedCarHeading - this.chaseHeading);
    const carTilt = Math.max(-0.24, Math.min(0.24, carRelYaw * 0.55 + this.smoothedCarBank * 0.6));
    const carW = Math.max(40, Math.min(62, focalWidth * (isPortrait ? 0.11 : 0.058)));
    const carH = carW * 0.58;

    ctx.save();
    ctx.translate(cx, carY + carBob);
    ctx.rotate(carTilt);

    const safeBass = clamp01(audio?.bassEnergy ?? 0);
    const haloR = Math.max(8, carW * (0.86 + this.beatPulse * 0.14 + safeBass * 0.08));
    ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, carH * 0.26, haloR, Math.max(4, haloR * 0.34), 0, 0, Math.PI * 2);
    ctx.fill();

    if (p.headlightIntensity > 0.05) {
      const beamGrad = ctx.createLinearGradient(0, -carH * 0.4, 0, -carH * 3.1);
      beamGrad.addColorStop(
        0,
        `rgba(255, 248, 214, ${(0.32 * p.headlightIntensity).toFixed(3)})`
      );
      beamGrad.addColorStop(1, 'rgba(255, 248, 214, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(-carW * 0.36, -carH * 0.35);
      ctx.lineTo(-carW * 1.15, -carH * 3.0);
      ctx.lineTo(carW * 1.15, -carH * 3.0);
      ctx.lineTo(carW * 0.36, -carH * 0.35);
      ctx.closePath();
      ctx.fill();
    }

    drawRoundedRectPath(ctx, -carW * 0.5, -carH * 0.32, carW, carH * 0.62, 7);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();

    drawRoundedRectPath(ctx, -carW * 0.38, -carH * 0.64, carW * 0.76, carH * 0.44, 6);
    ctx.fillStyle = '#0f172a';
    ctx.fill();

    drawRoundedRectPath(ctx, -carW * 0.31, -carH * 0.62, carW * 0.62, carH * 0.2, 4);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();

    ctx.fillStyle = '#ff3b30';
    drawRoundedRectPath(ctx, -carW * 0.44, -carH * 0.14, carW * 0.22, carH * 0.16, 2);
    ctx.fill();
    drawRoundedRectPath(ctx, carW * 0.22, -carH * 0.14, carW * 0.22, carH * 0.16, 2);
    ctx.fill();

    const blinkOn = !reduceMotion && Math.sin(timeSeconds * 11.5) > 0;
    if (turnInfo.direction === 'left' && turnInfo.distanceMeters <= 80 && blinkOn) {
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(-carW * 0.5, -carH * 0.14, carW * 0.1, carH * 0.14);
    } else if (turnInfo.direction === 'right' && turnInfo.distanceMeters <= 80 && blinkOn) {
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(carW * 0.4, -carH * 0.14, carW * 0.1, carH * 0.14);
    }

    ctx.restore();

    // Raised road-anchored route shield pill so it never clips the bottom viewport edge
    const pillW = isPortrait ? 64 : 68;
    const pillH = isPortrait ? 20 : 22;
    const pillY = Math.max(12, Math.min(height - pillH - (isPortrait ? 110 : 78), carY + carH * 0.56));
    drawRoundedRectPath(ctx, cx - pillW * 0.5, pillY, pillW, pillH, 8);
    ctx.fillStyle = '#0A84FF';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = "800 11px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(camSpec.shieldLabel, cx, pillY + pillH * 0.5 + 0.5);

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 3D World-Space Road Callouts & Circular POI Milestone Pins
  // -------------------------------------------------------------------------

  private drawProjectedMilestones(
    ctx: CanvasRenderingContext2D,
    route: BiomeRouteGraph,
    displayBiome: MapBiomeKind,
    width: number,
    height: number,
    focalLeft: number,
    focalWidth: number,
    timeSeconds: number
  ): void {
    if (this.milestones.length === 0) return;

    const p = MAP_PALETTES[this.env.timeOfDay];
    const camSpec = BIOME_CAMERA_SPECS[displayBiome];
    const travel = this.travelDistance;
    const cx = focalLeft + focalWidth * 0.5;
    const isPortrait = focalWidth < height * 0.85;
    const horizonY =
      height * (displayBiome === 'cityscape' ? 0.36 : displayBiome === 'highway' ? 0.38 : 0.37);
    const focalLen = isPortrait
      ? focalWidth * 1.16
      : Math.min(focalWidth, height) * (displayBiome === 'cityscape' ? 0.82 : 0.90);
    const st = this.threeActive ? this.threeState : null;
    const chaseSin = Math.sin(this.chaseHeading);
    const chaseCos = Math.cos(this.chaseHeading);
    const effDist = this.curCamDist * (isPortrait ? 1.12 : 1.0);
    const effHeight = this.curCamHeight * (isPortrait ? 1.08 : 1.0);
    const camX = this.smoothedCarX - chaseSin * effDist;
    const camZ = this.smoothedCarZ - chaseCos * effDist;

    let count = 0;
    for (let i = 0; i < this.milestones.length && count < MAX_PROJECTED_CALLOUTS; i++) {
      const m = this.milestones[i];
      const dtToTrigger = m.triggerSec - timeSeconds;
      if (dtToTrigger < -1.1 || dtToTrigger > 4.4) continue;

      const sAlong = Math.max(0, travel + 2.5 + dtToTrigger * 12.5 * camSpec.speedScale);
      route.sampleAt(sAlong, this.tmpRouteSample);
      const rx = -this.tmpRouteSample.tz;
      const rz = this.tmpRouteSample.tx;
      const sideOffset = m.sideSign * (m.isExitBubble ? camSpec.roadHalfW + 1.35 : camSpec.roadHalfW + 2.2);
      const worldX = this.tmpRouteSample.x + rx * sideOffset;
      const worldZ = this.tmpRouteSample.z + rz * sideOffset;
      const worldY = m.isExitBubble ? 1.65 : 2.05;

      let sx = 0;
      let sy = 0;
      let sc = 1;
      if (st) {
        this.tmpVec.set(worldX, worldY, worldZ);
        this.tmpVec.project(st.camera);
        if (this.tmpVec.z > 1.0 || this.tmpVec.z < -1.0) continue;
        sx = (this.tmpVec.x * 0.5 + 0.5) * width;
        sy = (-this.tmpVec.y * 0.5 + 0.5) * height;
        const dist = Math.hypot(worldX - camX, worldZ - camZ);
        sc = clamp01(1 - dist / 74) * 0.52 + 0.56;
      } else {
        const dx = worldX - camX;
        const dz = worldZ - camZ;
        const depth = dx * chaseSin - dz * chaseCos;
        if (depth < 4.0 || depth > 72.0) continue;
        const localX = dx * chaseCos + dz * chaseSin;
        const persp = focalLen / depth;
        sx = cx + localX * persp;
        sy = horizonY + (effHeight - worldY) * persp * 0.62;
        sc = clamp01(1 - depth / 66) * 0.52 + 0.56;
      }

      if (sx < focalLeft + 44 || sx > focalLeft + focalWidth - 44) continue;
      if (sy < 185 || sy > height - 96) continue;

      const fadeIn = clamp01((4.4 - dtToTrigger) / 0.85);
      const fadeOut = clamp01((dtToTrigger + 1.1) / 0.75);
      const alpha = Math.min(fadeIn, fadeOut) * 0.94;
      if (alpha <= 0.04) continue;

      this.projX[count] = sx;
      this.projY[count] = sy;
      this.projScale[count] = sc;
      this.projAlpha[count] = alpha;
      this.projMilestoneIdx[count] = i;
      count++;
    }

    if (count === 0) return;

    ctx.save();
    for (let k = 0; k < count; k++) {
      const m = this.milestones[this.projMilestoneIdx[k]];
      const sx = this.projX[k];
      const sy = this.projY[k];
      const sc = this.projScale[k];
      const alpha = this.projAlpha[k];

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(sx, sy);
      ctx.scale(sc, sc);

      if (m.isExitBubble) {
        ctx.font = "700 12px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
        const labelW = Math.min(168, Math.max(84, ctx.measureText(m.label).width + 26));
        const pillH = 28;
        const px = -labelW * 0.5;
        const py = -pillH - 10;

        ctx.strokeStyle = p.calloutBorder;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(0, 8);
        ctx.stroke();

        ctx.fillStyle = m.badgeColor;
        ctx.beginPath();
        ctx.arc(0, 10, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        drawRoundedRectPath(ctx, px, py, labelW, pillH, 14);
        ctx.fillStyle = p.calloutBg;
        ctx.fill();
        ctx.strokeStyle = p.calloutBorder;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = m.badgeColor;
        ctx.beginPath();
        ctx.arc(px + 12, py + pillH * 0.5, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = p.calloutText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(m.label, px + 21, py + pillH * 0.5, labelW - 28);
      } else {
        ctx.fillStyle = m.badgeColor;
        ctx.beginPath();
        ctx.arc(0, -12, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = m.badgeColor;
        ctx.beginPath();
        ctx.moveTo(-5, -1);
        ctx.lineTo(5, -1);
        ctx.lineTo(0, 7);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = "700 12px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(m.iconGlyph, 0, -12);

        ctx.font = "600 11px 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif";
        const tagW = Math.min(132, Math.max(64, ctx.measureText(m.label).width + 16));
        drawRoundedRectPath(ctx, -tagW * 0.5, 10, tagW, 20, 10);
        ctx.fillStyle = p.calloutBg;
        ctx.fill();
        ctx.strokeStyle = p.calloutBorder;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = p.calloutText;
        ctx.fillText(m.label, 0, 20, tagW - 10);
      }

      ctx.restore();
    }
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Main Entry Point
  // -------------------------------------------------------------------------

  render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    focalLeft: number,
    focalWidth: number,
    timeSeconds: number,
    deltaSeconds: number,
    audio: AudioFrameMetrics,
    palette: LyricPalette,
    track: StyleTrackMetadata | null,
    lyrics: Lyrics | null,
    scenePref: MapScenePreference,
    timePref: MapTimePreference,
    reduceMotion: boolean,
    didSeek: boolean
  ): MapEnvironment {
    const safeW = Math.max(1, Math.round(Number.isFinite(width) ? width : this.width));
    const safeH = Math.max(1, Math.round(Number.isFinite(height) ? height : this.height));
    const safeFocalLeft = Number.isFinite(focalLeft) ? Math.max(0, Math.min(safeW - 1, focalLeft)) : 0;
    const safeFocalW = Math.max(
      1,
      Math.min(safeW - safeFocalLeft, Number.isFinite(focalWidth) ? focalWidth : safeW)
    );
    const safeTimeSec = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
    const bpm =
      typeof audio.estimatedBpm === 'number' && Number.isFinite(audio.estimatedBpm) && audio.estimatedBpm > 40
        ? audio.estimatedBpm
        : typeof track?.bpm === 'number' && Number.isFinite(track.bpm) && track.bpm > 40
        ? track.bpm
        : 108;

    this.syncEnvironmentAndMilestones(track, lyrics, bpm, palette, scenePref, timePref);

    const biome = this.env.biome;
    const targetSpec = BIOME_CAMERA_SPECS[biome];
    const dt = Math.max(0.001, Math.min(0.05, Number.isFinite(deltaSeconds) ? deltaSeconds : 0.016));

    if (this.transitionActive) {
      if (reduceMotion) {
        this.transitionElapsed = this.transitionDuration;
        this.transitionActive = false;
      } else {
        this.transitionElapsed = Math.min(this.transitionDuration, this.transitionElapsed + dt);
        if (this.transitionElapsed >= this.transitionDuration) {
          this.transitionActive = false;
        }
      }
    }
    const rawT = this.transitionActive
      ? clamp01(this.transitionElapsed / Math.max(0.01, this.transitionDuration))
      : 1;
    const blendT = rawT * rawT * (3 - 2 * rawT);

    this.curCamDist = lerpNum(this.fromCamDist, targetSpec.distance, blendT);
    this.curCamHeight = lerpNum(this.fromCamHeight, targetSpec.height, blendT);
    this.curCamFov = lerpNum(this.fromCamFov, targetSpec.fov, blendT);
    this.curLookAhead = lerpNum(this.fromLookAhead, targetSpec.lookAhead, blendT);
    this.curLookY = lerpNum(this.fromLookY, targetSpec.lookY, blendT);
    this.curRoadHalfW = lerpNum(this.fromRoadHalfW, targetSpec.roadHalfW, blendT);
    this.curShoulderExtraW = lerpNum(this.fromShoulderExtraW, targetSpec.shoulderExtraW, blendT);
    this.curRouteHalfW = lerpNum(this.fromRouteHalfW, targetSpec.routeHalfW, blendT);

    const activeBiome = !this.transitionActive || blendT >= 0.5 ? biome : this.fromBiome;
    const biomeTransitionPulse =
      this.fromBiome !== biome && this.transitionActive ? Math.sin(blendT * Math.PI) : 0;
    this.displayBiome = activeBiome;
    const activeCamSpec = BIOME_CAMERA_SPECS[activeBiome];
    const route = this.routes[activeBiome];

    const biomeSwitched = this.activePoseBiome !== activeBiome;
    if (
      didSeek ||
      biomeSwitched ||
      this.lastTimeSec < 0 ||
      Math.abs(safeTimeSec - this.lastTimeSec) > 1.5
    ) {
      this.travelDistance = Math.max(0, safeTimeSec * 10.5 * activeCamSpec.speedScale);
      route.sampleAt(this.travelDistance, this.tmpRouteSample);
      this.smoothedCarX = this.tmpRouteSample.x;
      this.smoothedCarZ = this.tmpRouteSample.z;
      this.smoothedCarHeading = this.tmpRouteSample.heading;
      this.smoothedCarBank = 0;
      this.chaseHeading = this.tmpRouteSample.heading;
      this.activePoseBiome = activeBiome;
    } else if (!reduceMotion) {
      const baseSpeed = (bpm / 100) * 10.2 * activeCamSpec.speedScale;
      const surge = audio.isDownbeat ? 2.4 : audio.beatDetected ? 1.2 : 0;
      this.travelDistance += (baseSpeed + surge) * dt;
    }
    this.lastTimeSec = safeTimeSec;

    if (audio.isDownbeat && !reduceMotion) {
      this.beatPulse = 1.0;
    } else if (audio.beatDetected && !reduceMotion) {
      this.beatPulse = Math.max(this.beatPulse, 0.65);
    } else {
      this.beatPulse = Math.max(0, this.beatPulse - dt * 3.8);
    }

    const turnInfo = computeUnifiedLookaheadTurn(route, this.travelDistance);
    this.env = {
      biome,
      timeOfDay: this.env.timeOfDay,
      cameraDistance: this.curCamDist,
      cameraHeight: this.curCamHeight,
      cameraFov: this.curCamFov,
      upcomingTurn: turnInfo.direction,
      distanceToTurnMeters: turnInfo.distanceMeters,
      upcomingStreetName: turnInfo.streetName,
      routeShieldLabel: targetSpec.shieldLabel,
      transitionProgress: blendT,
      previousBiome: this.fromBiome,
      previousTimeOfDay: this.fromTimeOfDay,
    };

    const focalCenterX = safeFocalLeft + safeFocalW * 0.5;
    this.ensureThreeInitialized();

    if (this.threeActive && this.threeState) {
      this.updateThreeScene(
        this.threeState,
        route,
        activeBiome,
        safeW,
        safeH,
        focalCenterX,
        safeTimeSec,
        dt,
        audio,
        reduceMotion,
        turnInfo,
        blendT,
        biomeTransitionPulse
      );
      if (typeof ctx.drawImage === 'function') {
        ctx.drawImage(this.threeState.canvas, 0, 0, safeW, safeH);
      }
    } else {
      this.renderCanvas2DFallback(
        ctx,
        route,
        activeBiome,
        safeW,
        safeH,
        safeFocalLeft,
        safeFocalW,
        safeTimeSec,
        dt,
        audio,
        reduceMotion,
        turnInfo,
        blendT
      );
    }

    this.drawProjectedMilestones(
      ctx,
      route,
      activeBiome,
      safeW,
      safeH,
      safeFocalLeft,
      safeFocalW,
      safeTimeSec
    );

    return this.env;
  }
}
