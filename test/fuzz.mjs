import assert from 'node:assert';
import { createCommandSource } from '@shapeshift-labs/frontier-realtime';
import { createRealtimeRoom } from '../dist/index.js';

const args = parseArgs(process.argv.slice(2));
const cases = readPositiveInt(args.cases, 500);
const steps = readPositiveInt(args.steps, 64);
const seed = readPositiveInt(args.seed, 0x5e9e7);
const rng = mulberry32(seed);

for (let caseId = 0; caseId < cases; caseId++) {
  runCase(caseId, mulberry32((rng() * 0xffffffff) >>> 0));
}

console.log('frontier realtime server fuzz passed cases=' + cases + ' steps=' + steps + ' seed=' + seed);

function runCase(caseId, rng) {
  let now = 1000;
  const clientCount = 1 + randomInt(rng, 4);
  const room = createRealtimeRoom({
    roomId: 'room-' + caseId,
    initialState: { total: 0 },
    now: () => now++,
    tickRate: 30,
    historyCapacity: 32,
    maxCommandsPerClientPerTick: 8,
    applyCommand: (state, command) => ({ total: state.total + command.payload.delta }),
    validateCommand: (_state, command) => command.payload.delta >= 0 && command.payload.delta <= 5 || 'invalid delta'
  });
  const sources = new Array(clientCount);
  const acceptedTotals = new Map();

  for (let index = 0; index < clientCount; index++) {
    const clientId = 'client-' + caseId + '-' + index;
    sources[index] = createCommandSource({ clientId, now: () => now });
    acceptedTotals.set(clientId, 0);
    room.join(clientId);
  }

  let expectedTotal = 0;
  for (let step = 0; step < steps; step++) {
    const enqueued = [];
    const count = randomInt(rng, clientCount * 2 + 1);
    for (let i = 0; i < count; i++) {
      const source = sources[randomInt(rng, sources.length)];
      const delta = randomInt(rng, 8);
      const command = source.create('add', { delta }, { roomId: room.roomId });
      const result = room.enqueue(command);
      if (result.accepted) enqueued.push(command);
    }

    const result = room.step();
    const acceptedKeys = new Set(result.accepted.map((ack) => ack.clientId + ':' + ack.seq));
    for (const command of enqueued) {
      if (acceptedKeys.has(command.clientId + ':' + command.seq)) {
        expectedTotal += command.payload.delta;
        acceptedTotals.set(command.clientId, command.seq);
      }
    }

    assert.deepStrictEqual(result.state, { total: expectedTotal });
    assert.strictEqual(room.state.total, expectedTotal);
    for (const [clientId, lastSeq] of acceptedTotals) {
      assert.ok(result.snapshot.lastCommandSeqByClient[clientId] >= lastSeq);
    }
    assert.ok(result.processed >= result.accepted.length);
    assert.ok(result.messages.length >= 1);
  }
}

function randomInt(rng, max) {
  return Math.floor(rng() * max);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--cases') out.cases = argv[++i];
    else if (arg === '--steps') out.steps = argv[++i];
    else if (arg === '--seed') out.seed = argv[++i];
    else throw new Error('unknown argument: ' + arg);
  }
  return out;
}

function readPositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function mulberry32(seed) {
  let value = seed >>> 0;
  return function next() {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
