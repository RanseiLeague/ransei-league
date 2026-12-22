// MAP PROVIDER (labs/shared/mapprovider.js): every fight node of a simulated run gets a legal arena; deterministic; no repeats. Invented data, no ROM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRun, nextOf, placeOfStage, homeOf, streamFrom, mixSeed, randInt } from '../src/index.ts';
import type { RunData } from '../src/index.ts';
// @ts-ignore plain JS shared modules
import { createMapProvider, newArenaLog, FIGHT_TYPES } from '../../labs/shared/mapprovider.js';
// @ts-ignore
import { bandOf, GENERATABLE, neverFight } from '../../labs/mapbuilder/arenapick.js';

const species: any[] = [];
for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90 + s * 20, atk: 90 + s * 20, def: 90 + s * 20, spd: 90 + s * 20, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
const data = { species, warlords: Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map(() => 60) })), items: [] } as any as RunData;
const core = { streamFrom, mixSeed, randInt, placeOfStage, homeOf, nextOf };
// invented originals pool: ids and bands only (the real list is built from the player's own data at run time)
const originals = [['00_00', '35', [1, 3]], ['04_00', '38', [3, 6]], ['05_00', '37', [4, 6]], ['09_00', '38', [2, 6]], ['12_00', '36', [3, 6]], ['30_00', '-', [1, 6]], ['08_00', 'gym-desert', [3, 6]], ['02_00', '32', [2, 6]]]
  .map(([id, family, band], i) => ({ id, family, band, pool: i % 2 ? 'both' : 'approved' }));

/** plays a whole run: the default path of every stage, the army grows 1..6 with the stage */
function simulate(seed: number, provider: any) {
  const run: any = newRun(data, seed); run.arenaLog = newArenaLog(); const picks: any[] = [];
  run.nodes.forEach((seg: any[], stage: number) => {
    for (let cur = 0, go = true; go;) {
      const node = { ...seg[cur], id: cur };
      if (FIGHT_TYPES.has(node.type)) {
        const units = Math.min(6, 1 + Math.floor(stage / 2) + (cur % 2));
        const { pick, saved } = provider.pick(run, stage, node, units); assert.equal(saved, false);
        picks.push({ stage, node, units, pick }); run.arenaLog = provider.enter(run, stage, node, pick);
        // rule 1: same squad on re-entry -> the saved pick, unchanged
        const same = provider.pick(run, stage, node, units); assert.equal(same.saved, true, 're-entering a node with an unchanged squad returns the saved pick'); assert.equal(same.pick.key, pick.key);
        // rule 2: a larger squad keeps the pick only while it still fits (original: band upper bound; generated: recipe band); otherwise it is redrawn
        const big = provider.pick(run, stage, node, units + 1), up = Math.min(6, units + 1), fitsBigger = pick.kind === 'original' ? up <= originals.find(o => o.id === pick.id)!.band[1] : !pick.recipe?.band || up <= pick.recipe.band[1];
        assert.equal(big.saved, fitsBigger, 'a saved pick is reused for a larger squad only if it still fits'); if (fitsBigger) assert.equal(big.pick.key, pick.key);
      }
      const nx = nextOf(seg, cur); if (!nx.length) go = false; else cur = nx[0];
    }
  });
  return { run, picks };
}
test('a simulated run: every fight node gets a legal arena, no repeats, size band fits', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const mp = createMapProvider(core, { originals }), { picks, run } = simulate(seed, mp);
    assert.ok(picks.length >= 13, 'fights in the run: ' + picks.length);
    const keys = picks.map(p => p.pick.key), used: string[] = [];
    for (const { pick, units, node } of picks) {
      assert.ok(pick.kind === 'original' || pick.kind === 'generated');
      assert.equal(pick.tier, ['gym', 'elite', 'champion'].includes(node.type) ? 'boss' : 'general');
      if (pick.kind === 'original') { assert.ok(!neverFight(pick.id)); assert.ok(!used.includes(pick.id), 'original used twice in one run: ' + pick.id); used.push(pick.id); const o = originals.find(x => x.id === pick.id)!; assert.ok(units >= o.band[0] && units <= o.band[1], 'army band'); assert.ok(pick.tier === 'boss' ? ['boss', 'both'].includes(o.pool) : ['approved', 'both'].includes(o.pool)); }
      else { const r = pick.recipe, b = bandOf(Math.max(units, pick.tier === 'boss' ? 4 : 1)); assert.ok(GENERATABLE.includes(r.family) || r.family, 'family'); assert.ok(r.w >= 9 && r.h >= 9); assert.ok(Math.max(r.w, r.h) >= (b.rep >= 6 ? 14 : 9)); }
    }
    for (let i = 1; i < keys.length; i++) assert.notEqual(keys[i], keys[i - 1], 'same arena twice in a row');
    assert.equal(Object.keys(run.arenaLog.picks).length, picks.length);
    // determinism: same seed, same maps; the log survives JSON (it is saved with the run)
    const again = simulate(seed, createMapProvider(core, { originals })).picks.map(p => p.pick.key); assert.deepEqual(again, keys);
    assert.deepEqual(JSON.parse(JSON.stringify(run.arenaLog)), run.arenaLog);
  }
});
test('different seeds give different maps; the original share is near 1 in 5 over many runs', () => {
  let orig = 0, tot = 0; const sets = new Set<string>();
  for (let seed = 100; seed < 160; seed++) { const { picks } = simulate(seed, createMapProvider(core, { originals })); sets.add(picks.map(p => p.pick.key).join()); for (const p of picks) { tot++; if (p.pick.kind === 'original') orig++; } }
  assert.ok(sets.size > 55); assert.ok(orig / tot > 0.08 && orig / tot < 0.3, 'original share ' + orig / tot);
});

// ---- generation pool + arena service with a fake worker (no ROM, no real generator)
// @ts-ignore
import { createGenPool } from '../../labs/shared/genpool.js';
// @ts-ignore
import { createArenaService } from '../../labs/shared/arenaservice.js';
function fakePool(behaviour: (r: any) => any, n = 1) {
  const makeWorker = () => { const w: any = { postMessage(m: any) { setTimeout(() => { if (m.type === 'init') w.onmessage({ data: { type: 'ready' } }); else { const g = behaviour(m.recipe); if (g === 'error') w.onmessage({ data: { type: 'error', id: m.id, message: 'boom' } }); else w.onmessage({ data: { type: 'done', id: m.id, result: { g, fell: null, ms: 1 } } }); } }, 1); }, terminate() {} }; return w; };
  return createGenPool({ makeWorker, init: { type: 'init' }, n });
}
const okBoard = { board: [['a']], W: 9, H: 9, ok: true };
test('pool: queues, caches per recipe, failed job has no board; service falls back to a READY legal board, then a legal original; never an illegal stage', async () => {
  let bad = new Set<number>();
  const pool = fakePool(r => (bad.has(r.seed) ? { board: null, fail: 'no map' } : okBoard));
  const mp = createMapProvider(core, { originals }), svc = createArenaService({ provider: mp, pool, waitMs: 500 });
  const run: any = newRun(data, 7); run.arenaLog = newArenaLog(); run.army = [1, 2, 3].map(uid => ({ uid }));
  const ents = svc.prefetch(run, 0); assert.ok(ents.length >= 1); assert.equal(pool.request(ents[0].recipe), ents[0], 'idempotent per recipe');
  await Promise.all(ents.map(e => pool.whenDone(e))); assert.ok(ents.every(e => e.state === 'ready'));
  const seg = run.nodes[0]; const id = seg.findIndex((n: any) => FIGHT_TYPES.has(n.type)); const node = { ...seg[id], id };
  const r1 = await svc.resolve(run, 0, node, 3); assert.equal(r1.loading, false);
  // a recipe whose job fails: nearest ready board of the same tier / band (a different generated board), never nothing
  const run2: any = newRun(data, 8); run2.arenaLog = newArenaLog(); const seg2 = run2.nodes[0], id2 = seg2.findIndex((n: any) => n.type === 'trainer'), node2 = { ...seg2[id2], id: id2 };
  const want = mp.pick(run2, 0, node2, 3).pick; if (want.kind === 'generated') {
    const ready = svc.prefetch(run, 1, 3); await Promise.all(ready.map(e => pool.whenDone(e)));
    bad.add(want.recipe.seed); const r = await svc.resolve(run2, 0, node2, 3);
    assert.ok(r.fallback === 'ready-board' || r.fallback === 'original' || r.loading, 'fallback chosen: ' + r.fallback);
    if (r.fallback === 'ready-board') { assert.equal(r.pick.tier, want.tier); assert.ok(3 >= r.pick.recipe.band[0] && 3 <= r.pick.recipe.band[1]); }
    if (r.fallback === 'original') assert.ok(mp.legalIds(want.recipe).includes(r.pick.id));
  }
});

test('prefetch queues the boss board FIRST (it is the slowest), the other nodes in route order; entries come back in route order', async () => {
  const order: any[] = [], makeWorker = () => { const w: any = { postMessage(m: any) { setTimeout(() => { if (m.type === 'init') w.onmessage({ data: { type: 'ready' } }); else { order.push(m.recipe); w.onmessage({ data: { type: 'done', id: m.id, result: { g: okBoard, fell: null } } }); } }, 0); }, terminate() {} }; return w; };
  const pool = createGenPool({ makeWorker, init: { type: 'init' }, n: 1 }), mp = createMapProvider(core, { originals }), svc = createArenaService({ provider: mp, pool, waitMs: 500 });
  let found = 0; for (let seed = 1; seed <= 12 && !found; seed++) for (let stage = 0; stage < 4 && !found; stage++) {
    order.length = 0; const run: any = newRun(data, seed); run.arenaLog = newArenaLog(); run.army = [1, 2, 3, 4].map(uid => ({ uid })); const ents = svc.prefetch(run, stage); if (ents.length < 2) continue;
    await Promise.all(ents.map(e => pool.whenDone(e))); const tiers = ents.map(e => e.recipe.tier);
    if (!tiers.includes('boss') || tiers.every(t => t === 'boss')) continue; found++;
    assert.equal(order[0].tier, 'boss', 'the boss job is dispatched first'); assert.deepEqual(order.map(r => r.tier).filter(t => t !== 'boss'), tiers.filter(t => t !== 'boss'), 'the others keep route order'); assert.equal(ents.length, order.length);
  }
  assert.ok(found, 'a stage with a boss and other fights was found');
});

// ---- generated board -> grid.json shape + core map
// @ts-ignore
import { gridFromBoard } from '../../labs/shared/boardgrid.js';
import { mapFromGrid } from '../src/index.ts';
test('gridFromBoard: start slots 0..5 / 6..11 from the zones, facing the other zone, objects as placements; core loads it', () => {
  const W = 9, H = 9, cells: any[] = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells.push({ x, y, h: Array(9).fill(50), top: 50, terrain: 27, obj: null, cls: 0, lift: 0, start: null, margin: x === 0 || y === 0 || x === W - 1 || y === H - 1 ? 1 : 0 });
  const base = { id: 't', w: W, h: H, transform: { cell_size: 100 }, cells, starts: [], objects: [] };
  const zA = [1, 2, 3].map(x => 7 * W + x + 1), zB = [1, 2, 3].map(x => 1 * W + x + 1);   // bottom and top rows
  const { grid, placements, slots } = gridFromBoard(base, { layout: { zones: [zA, zB] }, objects: [{ type: 28, x: 4, y: 4, facing: null, mode: 0 }] });
  assert.deepEqual(slots, [3, 3]); assert.deepEqual(grid.starts.map((s: any) => s.slot), [0, 1, 2, 6, 7, 8]); assert.equal(grid.starts[0].side, 0); assert.equal(grid.starts[3].side, 2);
  assert.equal(placements.length, 1); const m = mapFromGrid(grid, 25, undefined, 'gen'); assert.equal(m.w, W);
  assert.throws(() => gridFromBoard(base, { layout: { zones: [[0], zB] } }), /not playable/); assert.throws(() => gridFromBoard(base, { layout: {} }), /no start zones/);
});
