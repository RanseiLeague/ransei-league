// Golden test: the TypeScript battle-FX steps (effects, attackmotion, reach, cutin) equal the Python reference under _out/viewer:
// JSON deep-equal, PNG pixel-identical (decoded RGBA). Skips without a ROM or without the Python output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { ROOT, decodePng, findRom, walkDir } from './helpers.ts';

const romPath = findRom();
// free-text annotation keys of the reference output are not part of the comparison
const dropNotes = (k: string, v: unknown): unknown => (k === 'note' || k === 'doc' || k === 'setcell' || k === 'when' || k === 'verified' ? undefined : v);
const V = path.join(ROOT, '_out', 'viewer');
const DIRS = ['effects', 'cutin'];
const FILES = ['attackmotion.json', 'reach.json'];
if (!romPath || DIRS.some((d) => !fs.existsSync(path.join(V, d))) || FILES.some((f) => !fs.existsSync(path.join(V, f)))) {
  test('fx golden', { skip: 'no ROM or no _out/viewer/{effects,cutin,attackmotion.json,reach.json}' }, () => {});
} else {
  describe('battle FX vs Python reference', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const t0 = Date.now();
    const { files } = await buildPackAll(rom, undefined, { only: ['effects', 'attackmotion', 'reach', 'cutin'] });
    console.log(`# fx steps built in ${Date.now() - t0} ms, ${files.length} files`);
    const ts = new Map(files.map((f) => [f.path, f.bytes]));
    const compare = (rel: string): void => {
      const mine = ts.get(rel);
      assert.ok(mine, 'not produced: ' + rel);
      const py = fs.readFileSync(path.join(V, rel));
      if (rel.endsWith('.json')) assert.deepEqual(JSON.parse(Buffer.from(mine).toString(), dropNotes), JSON.parse(py.toString(), dropNotes));
      else {
        const a = decodePng(mine), b = decodePng(py);
        assert.equal(`${a.w}x${a.h}`, `${b.w}x${b.h}`);
        assert.ok(Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0, 'pixels differ');
      }
    };
    for (const d of DIRS) {
      const pyFiles = walkDir(path.join(V, d));
      test(`${d}: same file list`, () => assert.deepEqual([...ts.keys()].filter((p) => p.startsWith(d + '/')).sort(), pyFiles.map((f) => `${d}/${f}`).sort()));
      for (const f of pyFiles) test(`${d}/${f}`, () => compare(`${d}/${f}`));
    }
    for (const f of FILES) test(f, () => compare(f));
  });
}
