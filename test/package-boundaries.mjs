import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

const expectedExports = [
  '.',
  './event-log',
  './history',
  './rate-limit',
  './room',
  './session',
  './package.json'
];

assert.deepStrictEqual(Object.keys(pkg.exports).sort(), expectedExports.sort());
assert.strictEqual(pkg.sideEffects, false);
assert.deepStrictEqual(Object.keys(pkg.dependencies), ['@shapeshift-labs/frontier-realtime']);
assert.deepStrictEqual(Object.keys(pkg.peerDependencies), ['@shapeshift-labs/frontier-event-log']);

const rootJs = fs.readFileSync(path.join(rootDir, 'dist/index.js'), 'utf8');
assert.strictEqual(rootJs.includes('frontier-event-log'), false);

for (const [key, value] of Object.entries(pkg.exports)) {
  if (key === './package.json') continue;
  assert.ok(fs.existsSync(path.join(rootDir, value.import)), key + ' import target exists');
  assert.ok(fs.existsSync(path.join(rootDir, value.types)), key + ' types target exists');
  const mod = await import(path.join(rootDir, value.import));
  assert.ok(Object.keys(mod).length > 0, key + ' exports values');
}

console.log('frontier realtime server package boundaries passed');
