import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { createCommandSource } from '@shapeshift-labs/frontier-realtime';
import {
  createRateLimiter,
  createRealtimeRoom,
  createSnapshotHistory
} from '../dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const args = parseArgs(process.argv.slice(2));
const rounds = readPositiveInt(args.rounds, 9);
const outPath = args.out ? path.resolve(rootDir, args.out) : null;
let sink = 0;

const rows = [
  runRow('Room enqueue/process 128 commands', 3000, () => {
    const source = createCommandSource({ clientId: 'bench', now: () => 1 });
    const room = createRoom();
    room.join('bench');
    for (let i = 0; i < 128; i++) room.enqueue(source.create('add', { delta: 1 }, { roomId: 'bench-room' }));
    sink += room.step().state.total;
  }),
  runRow('Room idle step', 12000, () => {
    const room = createRoom();
    sink += room.step().tick;
  }),
  runRow('Snapshot history push/query', 10000, () => {
    const history = createSnapshotHistory({ capacity: 64 });
    for (let i = 0; i < 64; i++) history.push({ tick: i, state: { total: i } });
    sink += history.atOrBefore(48)?.state.total ?? 0;
  }),
  runRow('Token bucket allow 128 commands', 10000, () => {
    const limiter = createRateLimiter({ capacity: 256, refillPerSecond: 256, now: () => 1 });
    for (let i = 0; i < 128; i++) sink += limiter.allow('bench').allowed ? 1 : 0;
  })
];

finish('@shapeshift-labs/frontier-realtime-server', rows);

function createRoom() {
  return createRealtimeRoom({
    roomId: 'bench-room',
    initialState: { total: 0 },
    tickRate: 30,
    now: () => 1,
    applyCommand: (state, command) => ({ total: state.total + command.payload.delta }),
    validateCommand: (_state, command) => command.payload.delta >= 0 || 'invalid'
  });
}

function measure(fn, inner) {
  for (let i = 0; i < inner; i++) fn();
  const samples = new Array(rounds);
  for (let roundIndex = 0; roundIndex < rounds; roundIndex++) {
    const start = performance.now();
    for (let i = 0; i < inner; i++) fn();
    samples[roundIndex] = ((performance.now() - start) * 1000) / inner;
  }
  samples.sort((left, right) => left - right);
  return { median: percentile(samples, 0.5), p95: percentile(samples, 0.95) };
}

function runRow(name, inner, fn, extra = {}) {
  const timing = measure(fn, inner);
  return { fixture: name, medianUs: round(timing.median), p95Us: round(timing.p95), ...extra };
}

function finish(packageName, rows) {
  const report = {
    package: packageName,
    version: readPackageVersion(),
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform + ' ' + process.arch,
    rounds,
    rows
  };
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  }
  printReport(report);
  if (sink === 42) console.log('sink=' + sink);
}

function printReport(report) {
  console.log(report.package + ' package benchmark');
  console.log('Node ' + report.node + ' on ' + report.platform + ', rounds=' + rounds);
  console.log('These are Frontier-only package measurements, not competitor comparisons.');
  console.log('');
  console.log(padRight('Fixture', 38) + padLeft('Median', 12) + padLeft('p95', 11));
  for (const row of report.rows) {
    console.log(padRight(row.fixture, 38) + padLeft(formatUs(row.medianUs), 12) + padLeft(formatUs(row.p95Us), 11));
  }
  if (outPath) console.log('\nwrote ' + path.relative(rootDir, outPath));
}

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
}

function readPackageVersion() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rounds') out.rounds = argv[++i];
    else if (arg === '--out') out.out = argv[++i];
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: npm run bench -- [--rounds 9] [--out benchmarks/results/package-bench.json]');
      process.exit(0);
    } else {
      throw new Error('unknown argument: ' + arg);
    }
  }
  return out;
}

function readPositiveInt(value, fallback) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error('expected positive integer, got ' + value);
  return number;
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function formatUs(value) {
  return value >= 1000 ? (value / 1000).toFixed(2) + ' ms' : value.toFixed(2) + ' us';
}

function padRight(value, width) {
  return String(value).padEnd(width);
}

function padLeft(value, width) {
  return String(value).padStart(width);
}
