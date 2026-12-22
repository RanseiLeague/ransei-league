// Golden test: the TypeScript UI-art steps (font, hud, uiart, minimap) equal the Python reference under _out/viewer/{font,hud,uiart,minimap}:
// JSON deep-equal, PNG pixel-identical (decoded RGBA). Skips without a ROM or without the Python output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { buildPackAll } from '../src/index.ts';
import { WORLD_MAP_BGS } from '../src/uiart.ts';
import { ROOT, decodePng, findRom, walkDir } from './helpers.ts';

const romPath = findRom();
const V = path.join(ROOT, '_out', 'viewer');
const DIRS = ['font', 'hud', 'uiart', 'minimap'];
if (!romPath || DIRS.some((d) => !fs.existsSync(path.join(V, d)))) {
  test('ui art golden', { skip: 'no ROM or no _out/viewer/{font,hud,uiart,minimap}' }, () => {});
} else {
  describe('ui art vs Python reference', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const { files } = await buildPackAll(rom, undefined, { only: ['font', 'hud', 'uiart', 'minimap'] });
    const ts = new Map(files.map((f) => [f.path, f.bytes]));
    const wm = new Set(WORLD_MAP_BGS.map(([k]) => `uiart/${k}.png`));   // TS-only (user answer Q4): not in the reference output, checked below against _out/png
    // Local-only extra: a player-side file written next to the uiart output; it is deliberately NOT in the browser pack (commit 65beec18), so it is neither expected from nor compared against the builder.
    const localOnly = new Set(['uiart/world_roads_traced.json']);
    for (const d of DIRS) {
      const pyFiles = walkDir(path.join(V, d)).filter((f) => !wm.has(`${d}/${f}`) && !localOnly.has(`${d}/${f}`));   // the world-map pictures may be on disk too
      test(`${d}: same file list`, () => assert.deepEqual([...ts.keys()].filter((p) => p.startsWith(d + '/') && !wm.has(p)).sort(), pyFiles.map((f) => `${d}/${f}`).sort()));
      for (const f of pyFiles) {
        test(`${d}/${f}`, () => {
          const mine = ts.get(`${d}/${f}`);
          assert.ok(mine, 'not produced');
          const py = fs.readFileSync(path.join(V, d, f));
          if (f.endsWith('.json')) assert.deepEqual(JSON.parse(Buffer.from(mine).toString()), JSON.parse(py.toString()));
          else {
            const a = decodePng(mine), b = decodePng(py);
            assert.equal(`${a.w}x${a.h}`, `${b.w}x${b.h}`);
            assert.ok(Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0, 'pixels differ');
          }
        });
      }
    }
    test('world-map pictures: 18 files, sizes, not in uiart.json', () => {
      assert.equal(WORLD_MAP_BGS.length, 18);
      for (const [k] of WORLD_MAP_BGS) {
        const b = ts.get(`uiart/${k}.png`);
        assert.ok(b, k + ' missing');
        const { w, h } = decodePng(b);
        assert.equal(`${w}x${h}`, k.startsWith('bg_ransemap') ? '544x448' : '272x208', k);
      }
      assert.ok(!('bg_ransemap_01_lo' in JSON.parse(Buffer.from(ts.get('uiart/uiart.json')!).toString()).atlases));
    });
    test('the local lab tool writes the 18 pictures byte-identical to the builder output (local lab server path)', () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wmart-'));
      execFileSync(process.execPath, [path.join(ROOT, 'tools', 'world_map_art.mjs'), '--rom', romPath, '--out', tmp]);
      for (const [k] of WORLD_MAP_BGS) assert.ok(Buffer.compare(fs.readFileSync(path.join(tmp, 'uiart', `${k}.png`)), Buffer.from(ts.get(`uiart/${k}.png`)!)) === 0, k);
      fs.rmSync(tmp, { recursive: true });
    });
    const onDisk = path.join(V, 'uiart', 'bg_ransemap_01_lo.png');
    test('the local _out/viewer/uiart copies equal the builder output', { skip: fs.existsSync(onDisk) ? false : 'not written yet' }, () => {
      for (const [k] of WORLD_MAP_BGS) assert.ok(Buffer.compare(fs.readFileSync(path.join(V, 'uiart', `${k}.png`)), Buffer.from(ts.get(`uiart/${k}.png`)!)) === 0, k);
    });
    const gp = path.join(ROOT, '_out', 'png', 'graphics', 'strategy');
    for (const [k, rp] of WORLD_MAP_BGS) {
      const ref = path.join(gp, rp.replace('graphics/strategy/', '') + '.png');
      test(`world map ${k} pixel-identical to the generic _out/png dump`, { skip: fs.existsSync(ref) ? false : 'no _out/png' }, () => {
        const a = decodePng(ts.get(`uiart/${k}.png`)!), b = decodePng(fs.readFileSync(ref));
        assert.equal(`${a.w}x${a.h}`, `${b.w}x${b.h}`);
        assert.ok(Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0, 'pixels differ');
      });
    }
  });
}
