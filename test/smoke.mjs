import assert from 'node:assert';
import { createCommandSource } from '@shapeshift-labs/frontier-realtime';
import {
  createRateLimiter,
  createRealtimeRoom,
  createRealtimeSessionStore,
  createSnapshotHistory
} from '../dist/index.js';
import {
  appendRealtimeStepToEventLog,
  createRealtimeEventLog,
  createRealtimeEventLog as createRealtimeEventLogSubpath
} from '../dist/event-log.js';
import { createSnapshotHistory as createSnapshotHistorySubpath } from '../dist/history.js';
import { createRateLimiter as createRateLimiterSubpath } from '../dist/rate-limit.js';
import { createRealtimeRoom as createRealtimeRoomSubpath } from '../dist/room.js';
import { createRealtimeSessionStore as createRealtimeSessionStoreSubpath } from '../dist/session.js';

assert.strictEqual(createSnapshotHistorySubpath, createSnapshotHistory);
assert.strictEqual(createRateLimiterSubpath, createRateLimiter);
assert.strictEqual(createRealtimeRoomSubpath, createRealtimeRoom);
assert.strictEqual(createRealtimeSessionStoreSubpath, createRealtimeSessionStore);
assert.strictEqual(createRealtimeEventLogSubpath, createRealtimeEventLog);

{
  let now = 1000;
  const room = createRealtimeRoom({
    roomId: 'room-1',
    initialState: { x: 0 },
    tickRate: 20,
    now: () => now += 10,
    applyCommand: (state, command) => ({ x: state.x + command.payload.dx }),
    validateCommand: (_state, command) => command.payload.dx <= 10 || 'too fast',
    maxCommandsPerClientPerTick: 2
  });
  const source = createCommandSource({ clientId: 'client-a', now: () => now });
  const welcome = room.join('client-a');

  assert.strictEqual(welcome.type, 'welcome');
  assert.ok(welcome.sessionId);
  assert.ok(welcome.resumeToken);
  assert.strictEqual(welcome.snapshot.state.x, 0);
  assert.strictEqual(room.getStats().clients, 1);

  const first = source.create('move', { dx: 2 }, { roomId: 'room-1' });
  const second = source.create('move', { dx: 3 }, { roomId: 'room-1' });
  const third = source.create('move', { dx: 4 }, { roomId: 'room-1' });

  assert.deepStrictEqual(room.enqueue(first), { accepted: true, queued: true });
  assert.deepStrictEqual(room.enqueue(second), { accepted: true, queued: true });
  assert.strictEqual(room.enqueue(third).rejection.reason, 'rate limit');

  const step = room.step();
  assert.deepStrictEqual(step.state, { x: 5 });
  assert.strictEqual(step.accepted.length, 2);
  assert.strictEqual(step.rejected.length, 0);
  assert.strictEqual(step.snapshot.lastCommandSeqByClient['client-a'], 2);
  assert.strictEqual(step.messages[0].type, 'snapshot');
  assert.strictEqual(room.client('client-a').lastCommandSeq, 2);
  assert.strictEqual(room.snapshotWindow(0).at(-1).tick, step.tick);
  assert.strictEqual(room.getStats().acceptedCommands, 2);

  assert.strictEqual(room.enqueue(first).rejection.reason, 'duplicate or old command');

  const rejected = source.create('move', { dx: 99 }, { roomId: 'room-1' });
  assert.deepStrictEqual(room.enqueue(rejected), { accepted: true, queued: true });
  const rejectedStep = room.step();
  assert.strictEqual(rejectedStep.rejected[0].reason, 'too fast');
  assert.deepStrictEqual(rejectedStep.state, { x: 5 });
  assert.strictEqual(rejectedStep.snapshot.lastCommandSeqByClient['client-a'], rejected.seq);
  assert.strictEqual(room.enqueue(rejected).rejection.reason, 'duplicate or old command');

  assert.strictEqual(room.leave('client-a'), true);
  const resumed = room.join('client-a', {
    sessionId: welcome.sessionId,
    resumeToken: welcome.resumeToken,
    lastSeenTick: step.tick
  });
  assert.strictEqual(resumed.resumed, true);
  assert.strictEqual(room.client('client-a').lastCommandSeq, rejected.seq);
  assert.strictEqual(room.leave('client-a'), true);
  assert.strictEqual(room.enqueue(source.create('move', { dx: 1 }, { roomId: 'room-1' })).rejection.reason, 'unknown client');
}

{
  const history = createSnapshotHistory({ capacity: 3 });
  history.push({ tick: 1, state: { x: 1 } });
  history.push({ tick: 3, state: { x: 3 } });
  history.push({ tick: 2, state: { x: 2 } });
  history.push({ tick: 4, state: { x: 4 } });

  assert.strictEqual(history.size, 3);
  assert.strictEqual(history.firstTick, 2);
  assert.strictEqual(history.latest().tick, 4);
  assert.strictEqual(history.atOrBefore(3).state.x, 3);
  assert.deepStrictEqual(history.window(2, 3).map((snapshot) => snapshot.tick), [2, 3]);
}

{
  let now = 0;
  const limiter = createRateLimiter({ capacity: 2, refillPerSecond: 1, now: () => now });
  assert.strictEqual(limiter.allow('client-a').allowed, true);
  assert.strictEqual(limiter.allow('client-a').allowed, true);
  const denied = limiter.allow('client-a');
  assert.strictEqual(denied.allowed, false);
  assert.ok(denied.retryAfterMs > 0);
  now = 1000;
  assert.strictEqual(limiter.allow('client-a').allowed, true);
  limiter.reset('client-a');
  assert.strictEqual(limiter.allow('client-a', 2).allowed, true);
}

{
  let now = 10;
  const store = createRealtimeSessionStore({ now: () => now, ttlMs: 100 });
  const session = store.create('a', 'room', 1, 7);
  const resumed = store.resume({ clientId: 'a', roomId: 'room', sessionId: session.sessionId, resumeToken: session.resumeToken });
  assert.strictEqual(resumed.resumed, true);
  assert.strictEqual(resumed.session.lastCommandSeq, 7);
  now = 1000;
  assert.strictEqual(store.sweep(), 1);
}

{
  const log = createRealtimeEventLog({ capacity: 8 });
  const room = createRealtimeRoom({
    roomId: 'events',
    initialState: { x: 0 },
    applyCommand: (state) => state
  });
  room.join('client-a');
  const records = appendRealtimeStepToEventLog(log, 'events', room.step());
  assert.strictEqual(records.length, 1);
  assert.strictEqual(log.read(0).records[0].value.kind, 'realtime-snapshot');
}

console.log('frontier realtime server smoke passed');
