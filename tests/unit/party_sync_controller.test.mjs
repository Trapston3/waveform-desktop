// tests/unit/party_sync_controller.test.mjs
// Unit tests for Listen Together 5-sample median NTP estimator and 3-zone zero-loop drift controller

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const rootDir = path.resolve('.');
const resolverHook = `
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
const require = createRequire(${JSON.stringify(pathToFileURL(path.join(rootDir, 'package.json')).href)});
export async function resolve(specifier, context, nextResolve) {
  try { return await nextResolve(specifier, context); } catch (err) {
    if (specifier.startsWith('.')) {
      for (const sfx of ['.ts', '.tsx', '/index.ts']) {
        try { return await nextResolve(specifier + sfx, context); } catch {}
      }
    }
    throw err;
  }
}
`;
register(`data:text/javascript,${encodeURIComponent(resolverHook)}`, import.meta.url);

const { PartyDriftController, PartySyncClient, MockPartyBroadcastServer, usePartyStore } = await import(
  '../../src/services/PartySyncClient.ts'
);
const { PartyLanServer } = await import('../../electron/partyLanServer.ts');
const { applyPartyQueueAdd, togglePartyTrackUpvote, reorderPartyQueueByVotes } = await import(
  '../../src/models/Party.ts'
);

describe('Listen Together 5-Sample NTP & 3-Zone Zero-Loop Sync Controller', () => {
  test('5-sample median RTT/offset rejects transient network spikes cleanly', () => {
    const ctrl = new PartyDriftController();
    // 4 clean samples around +100ms offset, RTT 40ms; 1 huge RTT outlier spike (900ms)
    ctrl.recordPong(1000, 1120, 1040); // rtt 40, off +100
    ctrl.recordPong(2000, 2118, 2042); // rtt 42, off +97
    ctrl.recordPong(3000, 3050, 3900); // rtt 900 outlier, off -400
    ctrl.recordPong(4000, 4122, 4040); // rtt 40, off +102
    const telemetry = ctrl.recordPong(5000, 5119, 5041); // rtt 41, off +99

    assert.equal(telemetry.isClockSynced, true);
    assert.equal(telemetry.rttMs, 41);
    assert.equal(telemetry.clockOffsetMs, 99);
  });

  test('Zone 1 deadzone (<150ms) stays locked at 1.00x with zero seeks', () => {
    const ctrl = new PartyDriftController();
    const a1 = ctrl.evaluate(10080, 10000, 1000);
    assert.equal(a1.action, 'none');
    assert.equal(a1.playbackRate, 1.0);
    assert.equal(a1.zone, 'locked');

    const a2 = ctrl.evaluate(9880, 10000, 2000);
    assert.equal(a2.action, 'none');
    assert.equal(a2.playbackRate, 1.0);
  });

  test('Zone 2 (0.15s-2.2s) uses pitch-preserving rate catchup with zero seeks and settles under 80ms', () => {
    const ctrl = new PartyDriftController();
    // Guest ahead by +800ms -> slow to 0.94x (no seek!)
    const ahead = ctrl.evaluate(20800, 20000, 1000);
    assert.equal(ahead.action, 'rate');
    assert.equal(ahead.playbackRate, 0.94);
    assert.equal(ahead.zone, 'rate_catchup');

    // Hysteresis keeps rate while still 100ms (> 80ms settle threshold)
    const midSettle = ctrl.evaluate(20100, 20000, 2000);
    assert.equal(midSettle.action, 'rate');
    assert.equal(midSettle.playbackRate, 0.94);

    // Once within +/-80ms, resets back to 1.00x
    const settled = ctrl.evaluate(20050, 20000, 3000);
    assert.equal(settled.action, 'rate');
    assert.equal(settled.playbackRate, 1.0);
    assert.equal(settled.zone, 'locked');

    // Guest behind by -900ms -> speed up to 1.06x
    const behind = ctrl.evaluate(29100, 30000, 4000);
    assert.equal(behind.action, 'rate');
    assert.equal(behind.playbackRate, 1.06);
  });

  test('Zone 3 ahead (2.2s-4.5s) pauses cleanly to wait for host and never seeks backward in a loop', () => {
    const ctrl = new PartyDriftController();
    const wait1 = ctrl.evaluate(43000, 40000, 1000); // +3.0s ahead
    assert.equal(wait1.action, 'pause_wait');
    assert.equal(wait1.zone, 'pause_wait');

    // Still ahead by 500ms -> stays waiting
    const wait2 = ctrl.evaluate(43000, 42500, 3500);
    assert.equal(wait2.action, 'pause_wait');

    // Host arrives within <=120ms -> resumes cleanly at 1.0x
    const resume = ctrl.evaluate(43000, 42940, 3940);
    assert.equal(resume.action, 'resume');
    assert.equal(resume.playbackRate, 1.0);
    assert.equal(resume.zone, 'locked');
  });

  test('Zone 3 behind/extreme desync fires ONE +350ms lead-compensated seek and locks a 4.5s cooldown latch', () => {
    const client = new PartySyncClient();
    const seeks = [];
    const rates = [];
    const pauses = [];
    client.setCallbacks({
      onSeek: (pos) => seeks.push(pos),
      onPlaybackRateRequested: (r) => rates.push(r),
      onPauseWaitChanged: (w) => pauses.push(w),
    });

    // Establish ~0ms offset via pong using current wall clock
    const now = Date.now();
    client.handleFrame({ type: 'pong', clientMs: now, serverMs: now });
    const playback = {
      isPlaying: true,
      positionMs: 50000,
      anchorMs: now,
      speed: 1.0,
      currentTrack: { videoId: 'v1', title: 'T', artist: 'A', durationMs: 180000 },
    };

    // Guest behind by 3.5s -> single lead-compensated seek (+350ms -> ~50350ms)
    const triggered = client.checkDrift(46500, playback, now);
    assert.equal(triggered, true);
    assert.equal(seeks.length, 1);
    assert.ok(seeks[0] >= 50300 && seeks[0] <= 50450, `Expected ~50350ms, got ${seeks[0]}`);

    // 1.0s later during 4.5s cooldown latch: even if buffer still lags, ZERO repeated seeks!
    client.checkDrift(47200, playback, now + 1000);
    assert.equal(seeks.length, 1, 'Seek cooldown latch must prevent repeated seek loops');
  });

  test('Collaborative queue add, vote ranking with FIFO tie-break, toggle unvote & pinnedCount', () => {
    const t1 = { videoId: 'a1', title: 'Alpha', artist: 'Artist 1', durationMs: 180000 };
    const t2 = { videoId: 'b2', title: 'Beta', artist: 'Artist 2', durationMs: 200000 };
    const t3 = { videoId: 'c3', title: 'Gamma', artist: 'Artist 3', durationMs: 210000 };

    let q = { tracks: [], currentIndex: 0 };
    q = applyPartyQueueAdd(q, t1, 'Alice', 'Alice', 1000);
    q = applyPartyQueueAdd(q, t2, 'Bob', 'Bob', 2000);
    q = applyPartyQueueAdd(q, t3, 'Cara', 'Cara', 3000);
    // Duplicate videoId ignored
    q = applyPartyQueueAdd(q, t2, 'DupUser', 'DupUser', 4000);

    assert.equal(q.tracks.length, 3);
    assert.deepEqual(
      q.tracks.map((t) => [t.videoId, t.addedBy, t.addedAtMs]),
      [
        ['a1', 'Alice', 1000],
        ['b2', 'Bob', 2000],
        ['c3', 'Cara', 3000],
      ]
    );

    // 1 upvote on Gamma moves it to the top
    q = togglePartyTrackUpvote(q, 'c3', 'voter_1');
    assert.deepEqual(q.tracks.map((t) => t.videoId), ['c3', 'a1', 'b2']);
    assert.equal(q.tracks[0].upvotes, 1);

    // 1 upvote on Beta: tied at 1 vote with Gamma, FIFO (b2 addedAt 2000 < c3 addedAt 3000) puts b2 ahead of c3
    q = togglePartyTrackUpvote(q, 'b2', 'voter_2');
    assert.deepEqual(q.tracks.map((t) => t.videoId), ['b2', 'c3', 'a1']);

    // Second upvote on Gamma puts it strictly ahead (2 > 1)
    q = togglePartyTrackUpvote(q, 'c3', 'voter_2');
    assert.deepEqual(q.tracks.map((t) => t.videoId), ['c3', 'b2', 'a1']);
    assert.equal(q.tracks[0].upvotes, 2);

    // Toggle voter_1 off on Gamma -> back to 1 vote, behind Beta via FIFO
    q = togglePartyTrackUpvote(q, 'c3', 'voter_1');
    assert.deepEqual(q.tracks.map((t) => t.videoId), ['b2', 'c3', 'a1']);

    // pinnedCount=1 keeps index 0 anchored while sorting tail
    const pinned = reorderPartyQueueByVotes(
      {
        tracks: [
          { ...t1, upvotes: 0, addedAtMs: 5000 },
          { ...t2, upvotes: 1, addedAtMs: 2000 },
          { ...t3, upvotes: 3, addedAtMs: 3000 },
        ],
        currentIndex: 0,
      },
      1
    );
    assert.deepEqual(pinned.tracks.map((t) => t.videoId), ['a1', 'c3', 'b2']);
  });

  test('MockPartyBroadcastServer queue control and PartySyncClient reaction deduplication', () => {
    const server = new MockPartyBroadcastServer('WAVE-8888', 'host_1');
    server.addMember('host_1', 'Host', true);
    server.addMember('guest_1', 'Guest', false);

    const client = new PartySyncClient();
    const receivedQueues = [];
    const receivedReactions = [];
    client.setCallbacks({
      onQueueUpdate: (q) => receivedQueues.push(q),
      onReaction: (rx) => receivedReactions.push(rx),
    });

    const f1 = server.handleControl('queueAdd', {
      track: { videoId: 'v1', title: 'Track 1', artist: 'Art', durationMs: 120000 },
      addedBy: 'Guest',
    });
    const f2 = server.handleControl('queueAdd', {
      track: { videoId: 'v2', title: 'Track 2', artist: 'Art', durationMs: 120000 },
      addedBy: 'Host',
    });
    const f3 = server.handleControl('queueUpvote', { videoId: 'v2', voterId: 'guest_1' });
    assert.equal(f3.type, 'queue');
    client.handleFrame(f1);
    client.handleFrame(f2);
    client.handleFrame(f3);

    assert.equal(receivedQueues.length, 3);
    assert.deepEqual(receivedQueues[2].tracks.map((t) => t.videoId), ['v2', 'v1']);

    const rxFrame = {
      type: 'reaction',
      id: 'rx_dup_1',
      senderId: 'guest_1',
      senderName: 'Guest',
      emoji: '🔥',
      timestamp: Date.now(),
    };
    client.handleFrame(rxFrame);
    client.handleFrame(rxFrame);
    assert.equal(receivedReactions.length, 1);
    assert.equal(receivedReactions[0].emoji, '🔥');
  });

  test('PartySyncClient.publishReaction burst-rate-limits at 5 reactions per 3s window and resumes after window elapses', () => {
    const client = new PartySyncClient();
    const sentFrames = [];
    client.setInternetSendHook((f) => sentFrames.push(f));

    const t0 = 1_000_000;
    for (let i = 0; i < 8; i++) {
      const allowed = client.publishReaction('🔥', 'Listener', t0 + i * 50);
      assert.equal(allowed, i < 5, `Reaction #${i + 1} expected allowed=${i < 5}`);
    }
    assert.equal(sentFrames.length, 5);

    const afterWindow = client.publishReaction('🎧', 'Listener', t0 + 3100);
    assert.equal(afterWindow, true);
    assert.equal(sentFrames.length, 6);
  });

  test('PartyLanServer loopback reconnect hydrates queue votes, rate-limits bursts, and host disconnect keeps local playback alive', async () => {
    const server = new PartyLanServer();
    const info = await server.start({
      partyCode: 'RECON1',
      port: 0,
      hostName: 'Host',
      controlMode: 'collaborative',
    });

    const hostClient = new PartySyncClient();
    const guestClient = new PartySyncClient();

    try {
      const hostOk = await hostClient.connect('RECON1', info.hostToken, info.localWsUrl, {
        autoReconnect: false,
        memberName: 'Host',
      });
      assert.equal(hostOk, true);

      let guestMemberId = null;
      let guestStatusHistory = [];
      let guestQueues = [];
      let hostReactions = [];
      let localPlaybackPlaying = true; // Must NEVER be paused on host disconnect

      hostClient.setCallbacks({
        onReaction: (rx) => hostReactions.push(rx),
      });

      guestClient.setCallbacks({
        onStatusChange: (st) => guestStatusHistory.push(st),
        onQueueUpdate: (q) => guestQueues.push(q),
        onPlayStateChange: (isPlaying) => {
          localPlaybackPlaying = isPlaying;
        },
        onSnapshotUpdate: (snap) => {
          if (snap?.queue) guestQueues.push(snap.queue);
        },
      });

      const gOk1 = await guestClient.connect('RECON1', 'guest_token', info.localWsUrl, {
        autoReconnect: true,
        memberName: 'GuestOne',
      });
      assert.equal(gOk1, true);
      await new Promise((r) => setTimeout(r, 60));

      guestMemberId = guestClient.getMemberId();
      assert.ok(guestMemberId);

      // Host adds 2 tracks and guest upvotes the second track
      hostClient.publishQueueAdd(
        { videoId: 't_alpha', title: 'Alpha', artist: 'Artist A', durationMs: 120000 },
        'Host'
      );
      hostClient.publishQueueAdd(
        { videoId: 't_beta', title: 'Beta', artist: 'Artist B', durationMs: 120000 },
        'Host'
      );
      await new Promise((r) => setTimeout(r, 60));
      guestClient.publishQueueUpvote('t_beta');
      await new Promise((r) => setTimeout(r, 80));

      // Simulate unexpected socket drop with preserved memberId -> auto-reconnect hydrates votes
      const beforeReconnectCount = guestQueues.length;
      guestClient.ws?.close();
      await new Promise((r) => setTimeout(r, 1400));

      assert.ok(guestQueues.length > beforeReconnectCount, 'Reconnected guest must receive hydrated queue');
      const latestQueue = guestQueues[guestQueues.length - 1];
      assert.equal(latestQueue.tracks[0].videoId, 't_beta');
      assert.equal(latestQueue.tracks[0].upvotes, 1);
      assert.ok(
        Array.isArray(latestQueue.tracks[0].upvotedBy) &&
          latestQueue.tracks[0].upvotedBy.includes(guestMemberId),
        'Reconnected guest vote identity must persist in upvotedBy'
      );

      // Server-side rate limit: 8 raw reaction frames in a burst -> at most 5 broadcast
      hostReactions.length = 0;
      for (let i = 0; i < 8; i++) {
        guestClient.ws?.send(
          JSON.stringify({ type: 'reaction', id: `burst_${i}`, emoji: '🎉' })
        );
      }
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(
        hostReactions.length <= 5,
        `Expected server reaction rate limit <= 5, got ${hostReactions.length}`
      );

      // Host disconnects/stops server while guest local playback is playing
      usePartyStore.setState({ status: 'connected', isHost: false });
      await server.stop();
      await new Promise((r) => setTimeout(r, 80));

      assert.equal(localPlaybackPlaying, true, 'Host disconnect MUST NOT interrupt guest local playback');
      assert.ok(
        guestStatusHistory.includes('reconnecting') || guestStatusHistory.includes('disconnected')
      );
    } finally {
      guestClient.disconnect();
      hostClient.disconnect();
      await server.stop();
      usePartyStore.setState({ status: 'disconnected', error: null });
    }
  });
});
