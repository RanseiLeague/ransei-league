// Golden test: the TypeScript tables / rules / movement step equals the Python reference. Skips without a ROM or without the Python output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { ROOT, findRom } from './helpers.ts';

const romPath = findRom();
const DEC = path.join(ROOT, '_out', 'data', 'decoded');
if (!romPath || !fs.existsSync(DEC)) {
  test('tables golden', { skip: 'no ROM or no _out/data/decoded' }, () => {});
} else {
  describe('tables / rules vs Python reference', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const { files } = await buildPackAll(rom, undefined, { only: ['tables'] });
    const ts = new Map(files.map((f) => [f.path, JSON.parse(new TextDecoder().decode(f.bytes))]));
    const py = (p: string): unknown => JSON.parse(fs.readFileSync(p, 'utf8'));
    const names = fs.readdirSync(DEC).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
    for (const n of names) {
      test(`${n}.json equals Python`, () => assert.deepEqual(ts.get(`tables/${n}.json`), py(path.join(DEC, n + '.json'))));
    }
    test('rules.json equals Python', (t) => {
      const p = path.join(ROOT, '_out', 'data', 'rules.json');
      if (!fs.existsSync(p)) return t.skip('no _out/data/rules.json');
      assert.deepEqual(ts.get('tables/rules.json'), py(p));
    });
    test('every Python table was produced', () => { for (const n of names) assert.ok(ts.has(`tables/${n}.json`), n); });
  });
}
