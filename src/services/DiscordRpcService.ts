// src/services/DiscordRpcService.ts
// Sandboxed-renderer-safe Discord Rich Presence service forwarding via Electron Main IPC,
// plus pure framing & activity payload helpers matching Discord IPC specifications.

import type { Song } from '../models/Song';
import { getPlatformBridge, hasPlatformBridge } from '../platform/index';

export const DISCORD_DEFAULT_CLIENT_ID = '1574112665163530280';
export const GET_WAVEFORM_URL = 'https://github.com/trapston3/waveform-desktop';

export type DiscordDisplayFormat =
  | 'song_on_waveform'
  | 'song_title'
  | 'artist'
  | 'waveform';
export type DiscordPresenceMode = 'playing' | 'paused' | 'browsing' | 'idle';

export const DISCORD_PAUSE_TO_BROWSING_MS = 120_000;
export const DISCORD_IDLE_CLEAR_MS = 300_000;
export const DISCORD_MIN_UPDATE_INTERVAL_MS = 1_500;

export function evaluateDiscordPresenceState(input: {
  enabled: boolean;
  hasTrack: boolean;
  isPlaying: boolean;
  pausedDurationMs: number;
  idleDurationMs: number;
  windowHiddenAndIdle: boolean;
}): DiscordPresenceMode {
  if (!input.enabled) return 'idle';
  if (input.hasTrack && input.isPlaying) return 'playing';
  if (input.idleDurationMs >= DISCORD_IDLE_CLEAR_MS || input.windowHiddenAndIdle) {
    return 'idle';
  }
  if (!input.hasTrack || input.pausedDurationMs >= DISCORD_PAUSE_TO_BROWSING_MS) {
    return 'browsing';
  }
  return 'paused';
}

export function formatDiscordTimestamp(ms: number): string {
  const seconds = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatDiscordPausedBar(
  positionMs: number,
  durationMs: number,
  width = 8
): string {
  const pos = Math.max(0, Number.isFinite(positionMs) ? positionMs : 0);
  if (!(durationMs > 0)) {
    return `⏸ Paused · ${formatDiscordTimestamp(pos)}`;
  }
  const size = Math.max(1, Math.floor(width));
  const clampedPos = Math.min(durationMs, pos);
  const filled =
    size <= 1
      ? 0
      : Math.min(size - 1, Math.max(0, Math.floor((clampedPos / durationMs) * (size - 1))));
  const remaining = Math.max(0, size - 1 - filled);
  return `⏸ Paused · ${formatDiscordTimestamp(clampedPos)} ${'━'.repeat(filled)}●${'━'.repeat(remaining)} ${formatDiscordTimestamp(durationMs)}`;
}

export function mapNavigationToBrowsingText(
  target: any,
  modals?: { isSettingsOpen?: boolean; isEqualizerOpen?: boolean; inPartyRoom?: boolean }
): string {
  if (
    modals?.isSettingsOpen ||
    modals?.isEqualizerOpen ||
    (target?.type === 'tab' && target.tab === 'equalizer')
  ) {
    return 'Tuning audio & settings';
  }
  if (
    modals?.inPartyRoom ||
    (target?.type === 'tab' &&
      target.tab === 'library' &&
      /radio|party/i.test(String(target.subView || '')))
  ) {
    return 'In Listen Together';
  }
  if (target?.type === 'tab' && target.tab === 'search') return 'Exploring the catalogue';
  if (target?.type === 'tab' && (target.tab === 'home' || target.tab === 'explore')) {
    return 'Browsing recommendations';
  }
  if (target?.type === 'tab' && target.tab === 'library') return 'Browsing the library';
  if (target?.type === 'release') return 'Exploring an album';
  if (target?.type === 'artist') return 'Exploring an artist';
  return 'Browsing recommendations';
}

export interface DiscordRpcActivity {
  type: 2;
  status_display_type?: 0 | 1 | 2;
  state: string;
  details: string;
  timestamps?: { start?: number; end?: number };
  assets: {
    large_image: string;
    large_text?: string;
    small_image?: string;
    small_text?: string;
  };
  buttons?: Array<{ label: string; url: string }>;
  instance?: boolean;
}

export type DiscordRpcStatus = 'CONNECTED' | 'DISCONNECTED' | 'CONNECTING';

export interface DiscordRpcConfig {
  enabled?: boolean;
  clientId?: string;
  displayFormat?: DiscordDisplayFormat;
  showTimeRemaining?: boolean;
  showAlbumArt?: boolean;
  showButtons?: boolean;
}

export interface DiscordActivityInput {
  presenceMode?: DiscordPresenceMode;
  browsingText?: string | null;
  videoId?: string;
  title?: string;
  artist?: string;
  albumName?: string | null;
  thumbnailUrl?: string | null;
  artworkUrl?: string | null;
  sourceQuality?: string | null;
  isLocal?: boolean;
  playbackSourceType?: string;
  durationSec?: number;
  durationMs?: number;
  positionMs?: number;
  isPlaying?: boolean;
  playbackSpeed?: number;
  partyCode?: string | null;
  partyUrl?: string | null;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeDiscordFrame(opcode: number, payload: unknown): Uint8Array {
  const json = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  const body = textEncoder.encode(json);
  const frame = new Uint8Array(8 + body.byteLength);
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  view.setUint32(0, opcode >>> 0, true);
  view.setUint32(4, body.byteLength >>> 0, true);
  frame.set(body, 8);
  return frame;
}

export function decodeDiscordFrames(buffer: Uint8Array): {
  frames: Array<{ opcode: number; payload: any }>;
  remaining: Uint8Array;
} {
  const frames: Array<{ opcode: number; payload: any }> = [];
  let offset = 0;

  while (offset + 8 <= buffer.byteLength) {
    const view = new DataView(
      buffer.buffer,
      buffer.byteOffset + offset,
      buffer.byteLength - offset
    );
    const opcode = view.getUint32(0, true);
    const length = view.getUint32(4, true);

    if (length > 4 * 1024 * 1024) {
      offset = buffer.byteLength;
      break;
    }
    if (offset + 8 + length > buffer.byteLength) {
      break;
    }

    const rawJson = textDecoder.decode(buffer.subarray(offset + 8, offset + 8 + length));
    let parsed: any = {};
    if (rawJson.length > 0) {
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        parsed = rawJson;
      }
    }

    frames.push({ opcode, payload: parsed });
    offset += 8 + length;
  }

  return {
    frames,
    remaining: offset < buffer.byteLength ? buffer.slice(offset) : new Uint8Array(0),
  };
}

export function clampDiscord(
  value: string | undefined | null,
  minLen = 2,
  maxLen = 128
): string {
  const safeMax = Math.max(minLen, maxLen);
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    return '-'.repeat(Math.max(2, minLen)).slice(0, safeMax);
  }
  if (trimmed.length < minLen) {
    return trimmed.padEnd(minLen, '\u200B');
  }
  if (trimmed.length > safeMax) {
    return `${trimmed.slice(0, safeMax - 1)}…`;
  }
  return trimmed;
}

export function sanitizeDiscordLargeText(
  rawText: string | undefined | null,
  details: string,
  state: string
): string | undefined {
  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
  if (!trimmed) return undefined;

  const normalized = trimmed.toLowerCase();
  if (
    [details, state, 'WaveForm', 'WaveForm Desktop'].some(
      (value) => normalized === value.toLowerCase()
    )
  ) {
    return undefined;
  }

  return clampDiscord(trimmed, 2, 128);
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '[::1]' ||
    h.endsWith('.local')
  ) {
    return true;
  }
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
}

export function resolveDiscordSafeArtworkUrl(
  rawUrl?: string | null,
  videoId?: string | null,
  isLocal = false
): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (!isPrivateOrLoopbackHost(parsed.hostname)) {
        const host = parsed.hostname.toLowerCase();
        if (
          (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
          (host.endsWith('ytimg.com') || host === 'img.youtube.com')
        ) {
          const match = /\/(?:vi|vi_webp)\/([^/]+)\//.exec(parsed.pathname);
          const ytId = match?.[1] || (videoId && !isLocal ? videoId : '');
          if (ytId) {
            return `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`;
          }
          parsed.protocol = 'https:';
          return parsed.toString();
        }
        if (parsed.protocol === 'https:') {
          return parsed.toString();
        }
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  if (!isLocal && typeof videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
  }

  return 'waveform_logo';
}

function isNonLocalTrack(input: DiscordActivityInput): boolean {
  if (input.isLocal || input.playbackSourceType === 'LOCAL') return false;
  const vid = typeof input.videoId === 'string' ? input.videoId.trim() : '';
  if (!vid) return false;
  if (/^(local|file|jiosaavn)[_:-]/i.test(vid)) return false;
  return /^[A-Za-z0-9_-]{4,64}$/.test(vid);
}

function buildDiscordButtons(
  input: DiscordActivityInput,
  includeTrackLink: boolean
): Array<{ label: string; url: string }> {
  const buttons: Array<{ label: string; url: string }> = [];
  const partyCode = typeof input.partyCode === 'string' ? input.partyCode.trim() : '';
  if (partyCode) {
    const partyUrl =
      typeof input.partyUrl === 'string' && input.partyUrl.startsWith('https://')
        ? input.partyUrl
        : `${GET_WAVEFORM_URL}?party=${encodeURIComponent(partyCode)}`;
    buttons.push({
      label: clampDiscord(`Listen Together (${partyCode})`, 2, 32),
      url: partyUrl,
    });
  }
  if (includeTrackLink && isNonLocalTrack(input) && input.videoId) {
    buttons.push({
      label: 'Listen on YouTube Music',
      url: `https://music.youtube.com/watch?v=${encodeURIComponent(input.videoId)}`,
    });
  }
  buttons.push({
    label: 'Get WaveForm',
    url: GET_WAVEFORM_URL,
  });
  return buttons.slice(0, 2);
}

export function buildDiscordActivityPayload(
  input: DiscordActivityInput,
  options: {
    displayFormat?: DiscordDisplayFormat;
    showTimeRemaining?: boolean;
    showAlbumArt?: boolean;
    showButtons?: boolean;
    includeStatusDisplayType?: boolean;
    nowMs?: number;
  } = {}
): DiscordRpcActivity {
  const format = options.displayFormat || 'song_on_waveform';
  const showTimeRemaining = options.showTimeRemaining !== false;
  const showAlbumArt = options.showAlbumArt !== false;
  const showButtons = options.showButtons !== false;
  const includeStatusDisplayType = options.includeStatusDisplayType !== false;

  const mode: DiscordPresenceMode =
    input.presenceMode ?? (input.isPlaying ? 'playing' : 'paused');

  if (mode === 'browsing') {
    const browsingDetails = clampDiscord(
      input.browsingText || 'Browsing recommendations',
      2,
      128
    );
    const browsingState = 'WaveForm Desktop';
    const browsingLargeText = sanitizeDiscordLargeText(
      'WaveForm Desktop',
      browsingDetails,
      browsingState
    );
    const activity: DiscordRpcActivity = {
      type: 2,
      ...(includeStatusDisplayType ? { status_display_type: 0 as const } : {}),
      details: browsingDetails,
      state: browsingState,
      assets: {
        large_image: 'waveform_logo',
        ...(browsingLargeText ? { large_text: browsingLargeText } : {}),
      },
      instance: false,
    };
    if (showButtons) {
      activity.buttons = buildDiscordButtons(input, false);
    }
    return activity;
  }

  const isPlayingMode = mode === 'playing';
  const statusDisplayType: 0 | 1 | 2 = !isPlayingMode
    ? 0
    : format === 'waveform'
    ? 0
    : format === 'artist'
    ? 1
    : 2;

  const title = (input.title || 'WaveForm').trim() || 'WaveForm';
  const artist = (input.artist || 'Unknown Artist').trim() || 'Unknown Artist';
  const rawDurSec =
    typeof input.durationSec === 'number' && input.durationSec > 0
      ? input.durationSec
      : typeof input.durationMs === 'number' && input.durationMs > 0
      ? input.durationMs / 1000
      : 0;
  const durMs = Math.round(rawDurSec * 1000);
  const posSec = Math.max(0, (Number(input.positionMs) || 0) / 1000);
  const posMs = Math.round(posSec * 1000);
  const safeSpeed =
    typeof input.playbackSpeed === 'number' && input.playbackSpeed > 0
      ? input.playbackSpeed
      : 1.0;

  const detailsRaw = format === 'song_on_waveform' ? `${title} on WaveForm` : title;
  const stateRaw = `by ${artist}`;

  const largeImage = showAlbumArt
    ? resolveDiscordSafeArtworkUrl(
        input.thumbnailUrl || input.artworkUrl,
        input.videoId,
        Boolean(input.isLocal)
      )
    : 'waveform_logo';

  const quality = (input.sourceQuality || 'Hi-Fi').trim() || 'Hi-Fi';
  const details = clampDiscord(detailsRaw, 2, 128);
  const state = clampDiscord(stateRaw, 2, 128);
  const largeText = isPlayingMode
    ? typeof input.albumName === 'string' && input.albumName.trim().toLowerCase() === title.toLowerCase()
      ? undefined
      : sanitizeDiscordLargeText(input.albumName, details, state)
    : sanitizeDiscordLargeText(formatDiscordPausedBar(posMs, durMs), details, state);

  const assets: DiscordRpcActivity['assets'] = isPlayingMode
    ? {
        large_image: largeImage,
        ...(largeText ? { large_text: largeText } : {}),
        small_image: 'waveform_play',
        small_text: clampDiscord(`${quality} • WaveForm`, 2, 128),
      }
    : {
        large_image: largeImage,
        ...(largeText ? { large_text: largeText } : {}),
        small_image: 'waveform_pause',
        small_text: clampDiscord(
          durMs > 0
            ? `Paused at ${formatDiscordTimestamp(posMs)} / ${formatDiscordTimestamp(durMs)}`
            : 'Paused • WaveForm',
          2,
          128
        ),
      };

  const activity: DiscordRpcActivity = {
    type: 2,
    ...(includeStatusDisplayType ? { status_display_type: statusDisplayType } : {}),
    details,
    state,
    assets,
    instance: false,
  };

  if (isPlayingMode && rawDurSec > 0 && showTimeRemaining) {
    const nowSec = (options.nowMs ?? Date.now()) / 1000;
    const clampedPosSec = Math.min(rawDurSec, posSec);
    const start = Math.floor(nowSec - clampedPosSec / safeSpeed);
    const end = Math.floor(nowSec + Math.max(0, rawDurSec - clampedPosSec) / safeSpeed);
    activity.timestamps = { start, end };
  }

  if (showButtons) {
    activity.buttons = buildDiscordButtons(input, true);
  }

  return activity;
}

function getElectronDiscordApi(): {
  discordRpcUpdate?: (payload: Record<string, any>) => Promise<boolean>;
  discordRpcClear?: () => Promise<boolean>;
  discordRpcGetStatus?: () => Promise<{ status?: DiscordRpcStatus; connected?: boolean }>;
  discordRpcConfigure?: (config: Record<string, any>) => Promise<{ status?: DiscordRpcStatus }>;
} | null {
  return hasPlatformBridge() ? (getPlatformBridge() as any) : null;
}

export class DiscordRpcService {
  private static readonly CLIENT_ID = DISCORD_DEFAULT_CLIENT_ID;
  private status: DiscordRpcStatus = 'DISCONNECTED';
  private config: DiscordRpcConfig = {
    enabled: true,
    clientId: DiscordRpcService.CLIENT_ID,
    displayFormat: 'song_on_waveform',
    showTimeRemaining: true,
    showAlbumArt: true,
    showButtons: true,
  };
  private partyCode: string | null = null;
  private partyUrl: string | null = null;
  private currentSong: Song | null = null;
  private lastActivity: DiscordRpcActivity | null = null;
  private presenceMode: DiscordPresenceMode = 'idle';
  private lastSentAtMs = 0;
  private lastSignature = '';

  public getStatus(): DiscordRpcStatus {
    return this.status;
  }

  public isConnected(): boolean {
    return this.status === 'CONNECTED';
  }

  public getLastActivity(): DiscordRpcActivity | null {
    return this.lastActivity;
  }

  public getPresenceMode(): DiscordPresenceMode {
    return this.presenceMode;
  }

  public configure(config: DiscordRpcConfig): void {
    this.config = { ...this.config, ...config };
    const api = getElectronDiscordApi();
    if (api?.discordRpcConfigure) {
      void api
        .discordRpcConfigure(this.config)
        .then((snap) => {
          if (snap?.status) this.status = snap.status;
        })
        .catch(() => {});
    }
  }

  public setPartyState(partyCode: string | null, partyUrl?: string | null): void {
    this.partyCode = partyCode ? partyCode.trim() : null;
    this.partyUrl = partyUrl || null;
  }

  public async connect(): Promise<boolean> {
    const api = getElectronDiscordApi();
    if (!api?.discordRpcConfigure) {
      this.status = 'DISCONNECTED';
      return false;
    }

    this.status = 'CONNECTING';
    try {
      const snap = await api.discordRpcConfigure({
        ...this.config,
        enabled: true,
      });
      if (snap?.status === 'CONNECTED') {
        this.status = 'CONNECTED';
        return true;
      }
      if (api.discordRpcGetStatus) {
        const latest = await api.discordRpcGetStatus();
        this.status = latest?.status || 'DISCONNECTED';
        return this.status === 'CONNECTED';
      }
    } catch {
      // Non-fatal graceful fallback
    }
    this.status = 'DISCONNECTED';
    return false;
  }

  public disconnect(): void {
    this.presenceMode = 'idle';
    this.lastSignature = 'idle';
    this.lastActivity = null;
    const api = getElectronDiscordApi();
    if (api?.discordRpcClear) {
      void api.discordRpcClear().catch(() => {});
    }
    if (api?.discordRpcConfigure) {
      void api.discordRpcConfigure({ enabled: false }).catch(() => {});
    }
    this.status = 'DISCONNECTED';
  }

  public clearActivity(): void {
    this.currentSong = null;
    this.lastActivity = null;
    this.presenceMode = 'idle';
    this.lastSignature = 'idle';
    const api = getElectronDiscordApi();
    if (api?.discordRpcClear) {
      void api.discordRpcClear().catch(() => {});
    }
  }

  private dispatchRpcUpdate(payloadInput: DiscordActivityInput): void {
    this.lastActivity = buildDiscordActivityPayload(payloadInput, {
      displayFormat: this.config.displayFormat,
      showTimeRemaining: this.config.showTimeRemaining,
      showAlbumArt: this.config.showAlbumArt,
      showButtons: this.config.showButtons,
    });

    const api = getElectronDiscordApi();
    if (api?.discordRpcUpdate && this.config.enabled !== false) {
      void api
        .discordRpcUpdate(payloadInput)
        .then((connected) => {
          this.status = connected ? 'CONNECTED' : 'DISCONNECTED';
        })
        .catch(() => {
          this.status = 'DISCONNECTED';
        });
    }
  }

  public updateBrowsing(browsingText: string): void {
    const cleanText = browsingText || 'Browsing recommendations';
    const payloadInput: DiscordActivityInput = {
      presenceMode: 'browsing',
      browsingText: cleanText,
      isPlaying: false,
      partyCode: this.partyCode,
      partyUrl: this.partyUrl,
    };
    this.presenceMode = 'browsing';
    this.lastSentAtMs = Date.now();
    this.dispatchRpcUpdate(payloadInput);
  }

  public updatePlayback(
    song: Song,
    currentPlaybackMs: number,
    durationMs: number,
    isPlaying: boolean,
    playbackSpeed = 1.0
  ): void {
    this.currentSong = song;
    const durSec =
      typeof song.durationSec === 'number' && song.durationSec > 0
        ? song.durationSec
        : durationMs > 0
        ? durationMs / 1000
        : 0;

    const mode: DiscordPresenceMode = isPlaying ? 'playing' : 'paused';
    const payloadInput: DiscordActivityInput = {
      presenceMode: mode,
      videoId: song.videoId,
      title: song.title,
      artist: song.artist,
      albumName: song.albumName || song.album || null,
      thumbnailUrl: song.thumbnailUrl || song.artworkUrl || null,
      sourceQuality: song.sourceQuality || song.audioQuality || null,
      isLocal: Boolean(song.isLocal || song.playbackSourceType === 'LOCAL'),
      playbackSourceType: song.playbackSourceType,
      durationSec: durSec,
      durationMs,
      positionMs: currentPlaybackMs,
      isPlaying,
      playbackSpeed,
      partyCode: this.partyCode,
      partyUrl: this.partyUrl,
    };

    this.presenceMode = mode;
    this.lastSentAtMs = Date.now();
    this.dispatchRpcUpdate(payloadInput);
  }

  public syncLifecycle(params: {
    enabled: boolean;
    song?: Song | null;
    positionMs?: number;
    durationMs?: number;
    isPlaying: boolean;
    playbackSpeed?: number;
    pausedDurationMs: number;
    idleDurationMs: number;
    windowHiddenAndIdle: boolean;
    browsingText?: string | null;
    nowMs?: number;
    force?: boolean;
  }): DiscordPresenceMode {
    const nextMode = evaluateDiscordPresenceState({
      enabled: params.enabled,
      hasTrack: Boolean(params.song),
      isPlaying: params.isPlaying,
      pausedDurationMs: params.pausedDurationMs,
      idleDurationMs: params.idleDurationMs,
      windowHiddenAndIdle: params.windowHiddenAndIdle,
    });
    const now = params.nowMs ?? Date.now();

    if (nextMode === 'idle') {
      if (this.presenceMode !== 'idle' || this.lastActivity !== null || params.force) {
        this.clearActivity();
        this.lastSentAtMs = now;
      }
      return 'idle';
    }

    const posMs = Math.max(0, Math.round(params.positionMs ?? 0));
    const durMs = Math.max(0, Math.round(params.durationMs ?? 0));
    const roundedPosSec = Math.floor(posMs / 1000);
    const browsingText = params.browsingText || 'Browsing recommendations';
    const signature =
      nextMode === 'browsing'
        ? `browsing|${browsingText}|${this.partyCode || ''}`
        : `${nextMode}|${params.song?.videoId || ''}|${params.song?.title || ''}|${
            params.song?.sourceQuality || ''
          }|${roundedPosSec}|${durMs}|${this.partyCode || ''}`;

    const modeChanged = nextMode !== this.presenceMode;
    if (!modeChanged && !params.force) {
      if (signature === this.lastSignature || now - this.lastSentAtMs < DISCORD_MIN_UPDATE_INTERVAL_MS) {
        return nextMode;
      }
    }

    if (nextMode === 'browsing') {
      this.updateBrowsing(browsingText);
    } else if (params.song) {
      this.updatePlayback(
        params.song,
        posMs,
        durMs,
        nextMode === 'playing',
        params.playbackSpeed ?? 1.0
      );
    }

    this.lastSentAtMs = now;
    this.lastSignature = signature;
    return nextMode;
  }
}
