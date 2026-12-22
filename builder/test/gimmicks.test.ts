// Golden test: the TypeScript gimmick steps equal the Python reference (_out/data/gimmicks.json, _out/data/gimmick_exclusions.json), JSON deep-equal.
// Skips without a ROM or without the Python output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { ROOT, findRom } from './helpers.ts';

const romPath = findRom();
const G = path.join(ROOT, '_out', 'data', 'gimmicks.json'), X = path.join(ROOT, '_out', 'data', 'gimmick_exclusions.json');
if (!romPath || !fs.existsSync(G) || !fs.existsSync(X)) {
  test('gimmicks golden', { skip: 'no ROM or no _out/data/gimmicks.json / gimmick_exclusions.json' }, () => {});
} else {
  describe('gimmicks vs Python reference', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const { files } = await buildPackAll(rom, undefined, { only: ['gimmicks'] });
    const ts = new Map(files.map((f) => [f.path, JSON.parse(Buffer.from(f.bytes).toString())]));
    const py = JSON.parse(fs.readFileSync(G, 'utf8'));
    const mine = ts.get('gimmicks/gimmicks.json');
    test('gimmicks.json top-level keys', () => assert.deepEqual(Object.keys(mine), Object.keys(py)));
    for (const k of Object.keys(py).filter((k) => k !== 'maps' && k !== 'doc')) test('gimmicks.json ' + k, () => assert.deepEqual(mine[k], py[k]));
    test('gimmicks.json maps list', () => assert.deepEqual(Object.keys(mine.maps), Object.keys(py.maps)));
    test('gimmicks.json maps (every object)', () => assert.deepEqual(mine.maps, py.maps));
    test('gimmick_exclusions.json (every key, draw and outcome)', () => assert.deepEqual(ts.get('gimmicks/exclusions.json'), JSON.parse(fs.readFileSync(X, 'utf8'))));
    test('viewer copy equals data copy', () => assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ROOT, '_out', 'viewer', 'gimmicks.json'), 'utf8')), py));
  });
}
