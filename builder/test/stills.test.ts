// Golden test: the stills / castles / strategyart steps equal the Python reference under _out/viewer/{stills,castles,strategyart}:
// JSON deep-equal, PNG pixel-identical (decoded RGBA). Skips without a ROM or without the Python output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { ROOT, decodePng, findRom, walkDir } from './helpers.ts';

// the free-text `doc` label of the reference output is not part of the comparison
const dropDoc = (k: string, v: unknown): unknown => (k === 'doc' ? undefined : v);
const romPath = findRom();
const V = path.join(ROOT, '_out', 'viewer');
const DIRS = ['stills', 'castles', 'strategyart'];
if (!romPath || DIRS.some((d) => !fs.existsSync(path.join(V, d)))) {
  test('stills golden', { skip: 'no ROM or no _out/viewer/{stills,castles,strategyart}' }, () => {});
} else {
  describe('stills, castles, strategy art vs Python reference', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const t0 = Date.now();
    const { files } = await buildPackAll(rom, undefined, { only: ['castles', 'strategyart', 'stills'] });
    console.log(`stills+castles+strategyart: ${files.length} files in ${Date.now() - t0} ms, ${(files.reduce((a, f) => a + f.bytes.length, 0) / 1e6).toFixed(1)} MB`);
    const ts = new Map(files.map((f) => [f.path, f.bytes]));
    for (const d of DIRS) {
      const pyFiles = walkDir(path.join(V, d));
      test(`${d}: same file list`, () => assert.deepEqual([...ts.keys()].filter((p) => p.startsWith(d + '/')).sort(), pyFiles.map((f) => `${d}/${f}`).sort()));
      for (const f of pyFiles) {
        test(`${d}/${f}`, () => {
          const mine = ts.get(`${d}/${f}`);
          assert.ok(mine, 'not produced');
          const py = fs.readFileSync(path.join(V, d, f));
          if (f.endsWith('.json')) assert.deepEqual(JSON.parse(Buffer.from(mine).toString(), dropDoc), JSON.parse(py.toString(), dropDoc));
          else {
            const a = decodePng(mine), b = decodePng(py);
            assert.equal(`${a.w}x${a.h}`, `${b.w}x${b.h}`);
            assert.ok(Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0, 'pixels differ');
          }
        });
      }
    }

  // Art coverage: everything a run can show (a species 0..199, a warlord 0..251) must resolve to a file the pack contains.
  describe('every species and warlord resolves to an existing image', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const { files } = await buildPackAll(rom, undefined, { only: ['sprites', 'stills'] });
    const have = new Map(files.map((f) => [f.path, f.bytes]));
    const json = (p: string): any => JSON.parse(Buffer.from(have.get(p)!).toString());
    const pad = (n: number): string => String(n).padStart(3, '0');
    test('index.json lists a sprite for all 200 species (index = species + 1, Rayquaza is the last LINK entry)', () => {
      const idx = json('index.json').pokemon as { index: number; sheet: string }[];
      assert.deepEqual(idx.map((e) => e.index), Array.from({ length: 200 }, (_, i) => i + 1));
      for (const e of idx) assert.ok(have.has(e.sheet), e.sheet);
    });
    test('every species has big art, cut-in, icons', () => {
      for (const set of ['stl_pokemon_l', 'stl_pokemon_ci', 'stl_pokemon_b', 'stl_pokemon_m', 'stl_pokemon_s', 'stl_pokemon_sr'])
        for (let sp = 0; sp < 200; sp++) assert.ok(have.has(`stills/${set}/${pad(sp)}.png`), `${set}/${pad(sp)}`);
    });
    test('every warlord id resolves (busho_record) to an existing bust / cut-in / head image; the 7 portrait-100 warlords show record 079', () => {
      const m = json('stills/stills.json').mapping;
      assert.equal(m.busho_record.length, 252);
      m.busho_record.forEach((r: number, id: number) => {
        for (const set of ['stl_busho_b', 'stl_busho_ci', 'stl_busho_m', 'stl_busho_s']) assert.ok(have.has(`stills/${set}/${pad(r)}.png`), `warlord ${id}: ${set}/${pad(r)}`);
      });
      const p100 = m.busho_portrait.map((p: number, id: number) => (p === 100 ? id : -1)).filter((id: number) => id >= 0);
      assert.deepEqual(p100, [123, 147, 160, 163, 169, 193, 214]);
      for (const id of p100) assert.equal(m.busho_record[id], 79);
    });
  });
  });
}
