// src/models/Party.ts
// Listen Together party models conforming to backend/ specifications

export type PartyControlMode = 'host-only' | 'collaborative';
export type PartyTransportMode = 'internet' | 'lan' | 'relay';
export type PartyConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'syncing'
  | 'reconnecting';

export interface PartyTrack {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  durationMs: number;
  durationSec?: number;
  artworkUrl?: string;
  isrc?: string;
  requestedBy?: string;
  addedBy?: string;
  addedAtMs?: number;
  upvotes?: number;
  upvotedBy?: string[];
}

export interface PartyMember {
  id: string;
  name: string;
  role: 'host' | 'guest' | string;
  avatarUrl?: string;
  isReady: boolean;
  isHost: boolean;
  activeAt?: string;
}

export interface PartyPlayback {
  isPlaying: boolean;
  positionMs: number;
  anchorMs?: number;
  updatedAtMs?: number;
  speed: number;
  currentTrack: PartyTrack | null;
  lastControllerId?: string;
}

export interface PartyQueue {
  tracks: PartyTrack[];
  currentIndex: number;
}

export interface PartyChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestampMs: number;
  isSystem?: boolean;
}

export interface PartyReactionEvent {
  id: string;
  senderId: string;
  senderName: string;
  emoji: string;
  timestampMs: number;
}

export interface PartySnapshot {
  roomId?: string;                      // UI shorthand alias for partyCode
  partyCode: string;                    // 6-character room code
  partyName?: string;
  hostId: string;
  controlMode?: PartyControlMode;
  currentTrack?: PartyTrack | null;     // Direct convenience accessor
  positionMs?: number;                  // Direct convenience accessor
  timestamp?: number;                   // Direct convenience accessor
  isPlaying?: boolean;
  participants?: PartyMember[];         // Convenience alias for members
  members: PartyMember[];
  playback: PartyPlayback;
  queue: PartyQueue;
  revision: number;                     // Monotonically increasing state version
}

export interface PartyControlMessage {
  type: 'control';
  action:
    | 'play'
    | 'pause'
    | 'seek'
    | 'setTrack'
    | 'setQueue'
    | 'queueAdd'
    | 'queueMove'
    | 'queueUpvote'
    | 'setControlMode';
  positionMs?: number;
  isPlaying?: boolean;
  track?: PartyTrack;
  videoId?: string;
  queueIndex?: number;
  queue?: PartyTrack[];
  currentIndex?: number;
  fromIndex?: number;
  toIndex?: number;
  controlMode?: PartyControlMode;
}

export interface PartyWelcomeMessage {
  type: 'welcome';
  you: {
    memberId: string;
    name: string;
    isHost: boolean;
  };
  party: PartySnapshot;
  controlMode?: PartyControlMode;
  serverMs: number;
}

export interface PartyStateMessage {
  type: 'state';
  seq: number;
  playback: PartyPlayback;
}

export interface PartyQueueMessage {
  type: 'queue';
  seq: number;
  queue: PartyQueue;
}

export interface PartyMembersMessage {
  type: 'members';
  members: PartyMember[];
}

export interface PartyChatMessageFrame {
  type: 'chat';
  message: PartyChatMessage;
}

export interface PartyReactionFrame {
  type: 'reaction';
  reaction: PartyReactionEvent;
}

export interface PartyControlModeFrame {
  type: 'controlMode';
  controlMode: PartyControlMode;
}

export interface PartyPingMessage {
  type: 'ping';
  clientMs: number;
}

export interface PartyPongMessage {
  type: 'pong';
  clientMs: number;
  serverMs: number;
}

export type PartyInboundFrame =
  | PartyWelcomeMessage
  | PartyStateMessage
  | PartyQueueMessage
  | PartyMembersMessage
  | PartyChatMessageFrame
  | PartyReactionFrame
  | PartyControlModeFrame
  | PartyPongMessage;

function getTrackVoteCount(track: PartyTrack): number {
  if (Array.isArray(track.upvotedBy) && (track.upvotedBy.length > 0 || typeof track.upvotes !== 'number')) {
    return track.upvotedBy.length;
  }
  return typeof track.upvotes === 'number' && Number.isFinite(track.upvotes)
    ? Math.max(0, Math.round(track.upvotes))
    : 0;
}

/**
 * Deterministically reorders queued tracks by vote count descending, breaking ties FIFO (`addedAtMs` asc, then original index),
 * while optionally keeping `0..pinnedCount-1` tracks pinned in place.
 */
export function reorderPartyQueueByVotes(queue: PartyQueue, pinnedCount = 0): PartyQueue {
  const tracks = Array.isArray(queue?.tracks) ? queue.tracks : [];
  if (tracks.length <= 1) {
    return {
      tracks: tracks.map((t) => ({
        ...t,
        upvotes: getTrackVoteCount(t),
        ...(Array.isArray(t.upvotedBy) ? { upvotedBy: [...t.upvotedBy] } : {}),
      })),
      currentIndex: typeof queue?.currentIndex === 'number' ? queue.currentIndex : 0,
    };
  }

  const safePinned = Math.max(0, Math.min(tracks.length, Math.floor(pinnedCount)));
  const pinned = tracks.slice(0, safePinned).map((t) => ({
    ...t,
    upvotes: getTrackVoteCount(t),
    ...(Array.isArray(t.upvotedBy) ? { upvotedBy: [...t.upvotedBy] } : {}),
  }));
  const sortable = tracks.slice(safePinned).map((t, idx) => ({
    track: {
      ...t,
      upvotes: getTrackVoteCount(t),
      ...(Array.isArray(t.upvotedBy) ? { upvotedBy: [...t.upvotedBy] } : {}),
    },
    origIdx: idx,
  }));

  sortable.sort((a, b) => {
    const vDiff = getTrackVoteCount(b.track) - getTrackVoteCount(a.track);
    if (vDiff !== 0) return vDiff;
    const tA = typeof a.track.addedAtMs === 'number' ? a.track.addedAtMs : Number.MAX_SAFE_INTEGER;
    const tB = typeof b.track.addedAtMs === 'number' ? b.track.addedAtMs : Number.MAX_SAFE_INTEGER;
    if (tA !== tB) return tA - tB;
    return a.origIdx - b.origIdx;
  });

  return {
    tracks: [...pinned, ...sortable.map((s) => s.track)],
    currentIndex: typeof queue?.currentIndex === 'number' ? queue.currentIndex : 0,
  };
}

/**
 * Appends a track to the collaborative party queue (skipping duplicate videoId), stamps `addedBy`/`addedAtMs`,
 * and maintains deterministic vote ordering.
 */
export function applyPartyQueueAdd(
  queue: PartyQueue,
  track: PartyTrack,
  addedBy?: string,
  requestedBy?: string,
  nowMs = Date.now(),
  pinnedCount = 0
): PartyQueue {
  if (!track || !track.videoId) return queue;
  const existingTracks = Array.isArray(queue?.tracks) ? queue.tracks : [];
  if (existingTracks.some((t) => t.videoId === track.videoId)) {
    return queue;
  }
  const voters = Array.isArray(track.upvotedBy) ? Array.from(new Set(track.upvotedBy)) : [];
  const enriched: PartyTrack = {
    ...track,
    requestedBy: track.requestedBy || requestedBy || addedBy,
    addedBy: track.addedBy || addedBy || requestedBy,
    addedAtMs: typeof track.addedAtMs === 'number' ? track.addedAtMs : nowMs,
    upvotedBy: voters,
    upvotes: typeof track.upvotes === 'number' && voters.length === 0 ? Math.max(0, track.upvotes) : voters.length,
  };
  return reorderPartyQueueByVotes(
    {
      tracks: [...existingTracks, enriched],
      currentIndex: typeof queue?.currentIndex === 'number' ? queue.currentIndex : 0,
    },
    pinnedCount
  );
}

/**
 * Toggles `voterId`'s upvote on the queued track matching `videoId` and reorders by vote count + FIFO tie-break.
 */
export function togglePartyTrackUpvote(
  queue: PartyQueue,
  videoId: string,
  voterId: string,
  pinnedCount = 0
): PartyQueue {
  const existingTracks = Array.isArray(queue?.tracks) ? queue.tracks : [];
  const cleanVoter = String(voterId || '').trim();
  if (!videoId || !cleanVoter) return queue;

  let found = false;
  const nextTracks = existingTracks.map((t) => {
    if (t.videoId !== videoId) return t;
    found = true;
    const prevSet = Array.isArray(t.upvotedBy) ? t.upvotedBy : [];
    const hasVoted = prevSet.includes(cleanVoter);
    const nextVoters = hasVoted ? prevSet.filter((v) => v !== cleanVoter) : [...prevSet, cleanVoter];
    return {
      ...t,
      upvotedBy: nextVoters,
      upvotes: nextVoters.length,
    };
  });

  if (!found) return queue;
  return reorderPartyQueueByVotes(
    {
      tracks: nextTracks,
      currentIndex: typeof queue?.currentIndex === 'number' ? queue.currentIndex : 0,
    },
    pinnedCount
  );
}
