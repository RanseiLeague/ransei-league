// node --test labs/shared/mapprovider_fit.test.mjs : the map provider never hands the battle an ORIGINAL arena the engine table (core.ARENAS) cannot start for that many units.
// Regression for 'No battleground fits this squad.' (squad.js planBattle): the review band counted playable cells only (32_00 band 2-4 but maxArmy 3; 34_01 maxArmy 0), and a pick saved
// for a smaller predicted army (arenaservice.prefetch) was reused unchanged for a bigger squad. Needs the player's local _out/mapbuilder rows (skipped without them).
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync, existsSync } from 'node:fs';
import * as core from '../../core/src/index.ts';
import { createMapProvider, buildOriginals, fitToEngine, lastResortArenas, FIGHT_TYPES } from './mapprovider.js';

const rowsPath = new URL('../../_out/mapbuilder/originals_rows.json', import.meta.url), have = existsSync(rowsPath);
const dec = JSON.parse(readFileSync(new URL('../../data/design/map_originals.json', import.meta.url))).decisions;
const raw = have ? buildOriginals(JSON.parse(readFileSync(rowsPath)).rows, dec) : [];
const fits = (id, n) => { const a = core.ARENAS.find(x => x.id === id); return !!a && a.slots >= n && a.maxArmy >= n; };

test('fitToEngine clamps the band to the engine table and drops arenas that fit nothing', () => {
  const arenas = [{ id: 'a', slots: 6, maxArmy: 3 }, { id: 'b', slots: 6, maxArmy: 0 }, { id: 'c', slots: 6, maxArmy: 6 }];
  const out = fitToEngine([{ id: 'a', band: [2, 4] }, { id: 'b', band: [2, 4] }, { id: 'c', band: [2, 4] }, { id: 'x', band: [1, 2] }], arenas);
  assert.deepEqual(out.map(o => [o.id, o.band]), [['a', [2, 3]], ['c', [2, 4]]]);
});

test('every original the provider picks starts for every unit count 1..6 (all fight kinds, many seeds and stages)', { skip: !have }, () => {
  const mp = createMapProvider(core, { originals: raw }); let origs = 0;
  for (let seed = 1; seed <= 40; seed++) for (let stage = 0; stage < 8; stage++) for (const type of FIGHT_TYPES) for (let units = 1; units <= 6; units++) {
    const run = { seed: seed * 7919 }, node = { type, id: 1, seed: seed * 31 + stage };
    const { pick } = mp.pick(run, stage, node, units, { fresh: true });
    if (pick.kind === 'original') { origs++; assert.ok(fits(pick.id, units), `${pick.id} for ${units} units (${type}, seed ${seed}, stage ${stage}) is not startable in core.ARENAS`); }
  }
  assert.ok(origs > 100, 'the sweep exercised original arenas');
});

test('a pick saved for a smaller squad is redrawn when the squad has grown', { skip: !have }, () => {
  const mp = createMapProvider(core, { originals: raw }); let redrawn = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const run = { seed: seed * 104729 }, node = { type: 'trainer', id: 2, seed: seed }, small = mp.pick(run, 1, node, 2, { fresh: true }).pick;
    run.arenaLog = mp.enter(run, 1, node, small);
    const big = mp.pick(run, 1, node, 6);
    if (small.kind === 'original' && !fits(small.id, 6)) { redrawn++; assert.equal(big.saved, false); }
    if (big.pick.kind === 'original') assert.ok(fits(big.pick.id, 6));
    run.arenaLog = mp.enter(run, 1, node, big.pick); assert.equal(mp.pick(run, 1, node, 6).saved, true, 'the redrawn pick is the saved one');
  }
  assert.ok(redrawn > 0, 'some seed saved an original too small for 6');
});

test('last resort: a fight always has a board, the roomiest start-able original', () => {
  for (let n = 1; n <= 6; n++) { const f = lastResortArenas(core.ARENAS, n); assert.ok(f.length > 0, `size ${n}`); assert.ok(f.every(a => a.slots >= n && a.maxArmy >= n)); }
  const f = lastResortArenas([{ id: 'a', slots: 6, maxArmy: 2 }, { id: 'b', slots: 6, maxArmy: 3 }, { id: 'c', slots: 4, maxArmy: 9 }], 5);
  assert.deepEqual(f.map(a => a.id), ['b'], 'too few slots excluded; none holds 5, so the largest maxArmy');
});
