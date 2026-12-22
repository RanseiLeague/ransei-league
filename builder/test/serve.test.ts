// Output adapter: build a pack from the local ROM and check what the `_out/` URLs of the single-player title resolve to.
// Dev machine only (skipped without a ROM). Text and tables are compared with the Python output under _out/ when present.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/pack.ts';
import { createMemoryStore } from '../src/storage.ts';
import { resolveOut, missingForLaunch, missingForRun, TITLE_FETCHES } from '../src/serve.ts';
import { findRom, ROOT } from './helpers.ts';

const rom = findRom();
test('adapter serves what is built and lists what is missing', { skip: rom ? false : 'no ROM (set CONQUEST_ROM or put it in _rom/)' }, async () => {
  const { files, manifest } = await buildPackAll(new Uint8Array(fs.readFileSync(rom!)));
  const store = createMemoryStore();
  for (const f of files) await store.write(f.path, f.bytes);
  const missing = new Set(missingForLaunch(manifest).map((m) => m.path));
  let served = 0;
  for (const t of TITLE_FETCHES) {
    const r = await resolveOut(store, t.path);
    assert.equal(!!r, !missing.has(t.path), 'serve vs missing disagree for ' + t.path);
    if (r) served++;
  }
  assert.ok(served >= 42, 'served ' + served);
  for (const must of ['data/decoded/Pokemon.json', 'data/rules.json', 'fs/data/Pokemon.dat', 'text/msg_00.txt', 'viewer/index.json']) assert.ok(!missing.has(must), must + ' must be served');
  // byte-compare with the Python tree where it exists
  for (const rel of ['text/msg_00.txt', 'text/msg_03.txt', 'fs/data/Pokemon.dat', 'data/rules.json']) {
    const py = path.join(ROOT, '_out', rel);
    if (!fs.existsSync(py)) continue;
    const got = (await resolveOut(store, rel))!.bytes;
    if (rel.endsWith('rules.json')) assert.deepEqual(JSON.parse(Buffer.from(got).toString()), JSON.parse(fs.readFileSync(py, 'utf8')), rel);
    else assert.ok(Buffer.compare(Buffer.from(got), fs.readFileSync(py)) === 0, rel + ' differs from the Python output');
  }
  for (const must of ['viewer/font/font.json', 'viewer/hud/hud.json', 'viewer/hud/types/16.png', 'viewer/uiart/uiart.json', 'viewer/uiart/bg_usual_lo.png']) assert.ok(!missing.has(must), must + ' must be served');
  assert.ok(await resolveOut(store, 'viewer/minimap/minimap.json'));
  for (const rel of ['viewer/stills/stills.json', 'stills/stills/stl_event_bg/023.png', 'viewer/stills/stl_pokemon_l/000.png', 'viewer/castles/castles.json', 'viewer/castles/16.png', 'viewer/hud/waza_16_L.png', 'viewer/strategyart/strategyart.json']) assert.ok(await resolveOut(store, rel), rel + ' must be served');
  const stillMissing = missingForRun(manifest).map((m) => m.path);
  for (const rel of ['viewer/effects/effects.json', 'viewer/effects/tex_07.png', 'viewer/effects/tex_a5i3.png', 'viewer/attackmotion.json', 'viewer/reach.json', 'viewer/cutin/cutin.json']) {
    assert.ok(await resolveOut(store, rel), rel + ' must be served');
    assert.ok(!stillMissing.includes(rel), rel + ' must not be listed missing');
  }
  assert.equal(missing.size, 0, 'title screen still missing: ' + [...missing].join(', '));
  assert.deepEqual(missingForRun(manifest).map((m) => m.path), [], 'single-player run still missing files');
  console.log('run-time files still missing: ' + missingForRun(manifest).map((m) => m.path).join(', '));
  console.log('served ' + served + ' / ' + TITLE_FETCHES.length + ' title fetches; missing: ' + [...missing].length);
});
