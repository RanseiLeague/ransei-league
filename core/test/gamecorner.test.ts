// GAME CORNER (core/src/gamecorner.ts): deterministic stored rolls, 3-round cap, cash out, loss, leaveNode cash-out, save round trip, ~50 % odds, map marking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openNode, leaveNode, generateRouteMap, DEFAULT_ROUTE_RULES, parseRouteRules, encodeSave, decodeSave, gameCornerStart, gameCornerPick, gameCornerCashOut, gameCornerStakes, gameCornerCanPlay, gameCornerNet, GC_MAX_ROUNDS } from '../src/index.ts';
import type { RunState, RunData, GameCornerState } from '../src/index.ts';

const D = {} as RunData;
/** a levels run standing on the first Game Corner of the generated map of `seed` (no army needed) */
function atCorner(seed: number, money = 1000): RunState {
  const nodes = generateRouteMap(seed);
  for (let s = 0; s < nodes.length; s++) { const i = nodes[s].findIndex(n => n.gc); if (i >= 0) {
    const run = { version: 1, seed, phase: 'map', status: 'active', stage: s, node: i, nodes, trail: nodes.map(() => []), army: [], nextUid: 1, items: {}, money, pending: null, start: { triple: [], starter: 0, warriors: [] }, battles: 0, log: [], levels: true, warriors: [] } as unknown as RunState;
    openNode(run, D); return run; } }
  throw new Error('no game corner in seed ' + seed);
}
const seedWithCorner = (from = 1): number => { for (let s = from; ; s++) if (generateRouteMap(s).flat().some(n => n.gc)) return s; };
const gcOf = (r: RunState) => r.pending as GameCornerState;

test('map: Game Corners are marked on plain events only (never camps / rivals), within min..max, same seed = same map, other nodes unchanged', () => {
  const off = parseRouteRules({ ...DEFAULT_ROUTE_RULES, gameCorner: { share: 0, min: 0, max: 0 } });
  let withGc = 0;
  for (let seed = 1; seed < 400; seed++) {
    const a = generateRouteMap(seed), b = generateRouteMap(seed), plain = generateRouteMap(seed, off);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    const gcs = a.flat().filter(n => n.gc); withGc += gcs.length ? 1 : 0;
    assert.ok(gcs.length <= DEFAULT_ROUTE_RULES.gameCorner.max);
    assert.ok(gcs.every(n => n.type === 'event' && !n.camp && n.rival === undefined));
    assert.equal(JSON.stringify(a.map(s => s.map(n => { const { gc, ev, ...rest } = n; return rest; }))), JSON.stringify(plain.map(s => s.map(({ ev, ...n }) => n))));   // only the gc flag differs
    assert.equal(generateRouteMap(seed, DEFAULT_ROUTE_RULES, false).flat().some(n => n.gc), false);   // ROM-rules runs never have one
  }
  assert.ok(withGc > 100 && withGc < 399, 'a rare event: some maps have one, not all (' + withGc + ' / 399)');
});

test('open: pending state with 3 stored rolls; the stake screen first; the rolls are the same for the same node (reload safe)', () => {
  const s = seedWithCorner(), a = atCorner(s), b = atCorner(s);
  assert.equal(gcOf(a).phase, 'stake'); assert.equal(gcOf(a).rolls.length, 3); assert.deepEqual(gcOf(a).rolls, gcOf(b).rolls);
  assert.ok(gcOf(a).rolls.every(x => x === 0 || x === 1));
});

test('stake presets 25 / 50 / 100 % (rounded down, no duplicates); start validates the stake and moves it into the pot', () => {
  const r = atCorner(seedWithCorner(), 1000);
  assert.deepEqual(gameCornerStakes(r), [{ pct: 25, gold: 250 }, { pct: 50, gold: 500 }, { pct: 100, gold: 1000 }]);
  r.money = 1; assert.deepEqual(gameCornerStakes(r), [{ pct: 25, gold: 1 }]); r.money = 0; assert.deepEqual(gameCornerStakes(r), []);
  r.money = 1000;
  assert.throws(() => gameCornerPick(r, 0), /no round/);
  for (const bad of [0, -5, 1.5, 1001, NaN]) assert.throws(() => gameCornerStart(r, bad), /bad stake/);
  gameCornerStart(r, 400); assert.equal(r.money, 600); assert.equal(gcOf(r).pot, 400);
  assert.throws(() => gameCornerStart(r, 100), /already started/);
});

test('win doubles the pot, loss empties it and ends the game; rounds are capped at 3; cash out pays the pot', () => {
  const r = atCorner(seedWithCorner(), 1000); const g = gcOf(r); gameCornerStart(r, 100);
  const rolls = [...g.rolls]; let pot = 100;
  for (let i = 0; i < GC_MAX_ROUNDS; i++) {
    assert.ok(gameCornerCanPlay(g)); const o = gameCornerPick(r, rolls[i]);   // always the winning side
    pot *= 2; assert.deepEqual([o.win, o.pot, o.round, o.final], [true, pot, i + 1, i === 2]);
  }
  assert.equal(pot, 800); assert.ok(!gameCornerCanPlay(g)); assert.throws(() => gameCornerPick(r, 0), /no round/);
  assert.equal(r.money, 900); assert.equal(gameCornerNet(g), 700);
  assert.equal(gameCornerCashOut(r), 800); assert.equal(r.money, 1700); assert.equal(gameCornerCashOut(r), 800); assert.equal(r.money, 1700, 'a second cash-out pays nothing');
  assert.equal(g.phase, 'cashed');
  // loss
  const l = atCorner(seedWithCorner(), 1000); gameCornerStart(l, 1000); const lo = gameCornerPick(l, (1 - gcOf(l).rolls[0]) as 0 | 1);
  assert.deepEqual([lo.win, lo.pot, lo.final], [false, 0, true]); assert.equal(l.money, 0); assert.equal(gcOf(l).phase, 'lost');
  assert.throws(() => gameCornerPick(l, 0), /no round/); assert.equal(gameCornerCashOut(l), 0); assert.equal(l.money, 0);
});

test('cash out after one win; leaveNode with a live pot cashes it out (walking away keeps the pot); leaving unstaked / after a loss is free', () => {
  const r = atCorner(seedWithCorner(), 1000); gameCornerStart(r, 500); gameCornerPick(r, gcOf(r).rolls[0]);   // pot 1000, purse 500
  const st = r.stage, nd = r.node; leaveNode(r);
  assert.equal(r.money, 1500); assert.equal(r.pending, null); assert.ok(r.trail[st].includes(nd));
  const u = atCorner(seedWithCorner(), 300); leaveNode(u); assert.equal(u.money, 300);
  const l = atCorner(seedWithCorner(), 300); gameCornerStart(l, 300); gameCornerPick(l, (1 - gcOf(l).rolls[0]) as 0 | 1); leaveNode(l); assert.equal(l.money, 0);
  assert.ok(r.log.some(x => x.startsWith('Game Corner')));
});

test('save round trip keeps the pending game (rolls, pot, picks); a corrupt pending is rejected; old saves without it decode', () => {
  const r = atCorner(seedWithCorner(), 1000); gameCornerStart(r, 250); gameCornerPick(r, gcOf(r).rolls[0]);
  const d = decodeSave(encodeSave(r, { screen: 'gamecorner' })); assert.ok(d.ok, JSON.stringify(d));
  if (d.ok) { assert.deepEqual(d.save.run.pending, r.pending); assert.equal(d.save.run.money, r.money); }
  const bad = JSON.parse(JSON.stringify(r)); bad.pending.rolls = [0, 2, 1]; const e = decodeSave(encodeSave(bad, { screen: 'gamecorner' })); assert.ok(!e.ok);
  const plain = atCorner(seedWithCorner(), 5); plain.pending = null; assert.ok(decodeSave(encodeSave(plain, { screen: 'map' })).ok);
});

test('odds: over thousands of seeds the picked side wins ~50 % (each side, each round), and 3 straight wins ~12.5 %', () => {
  let n = 0, wins = [0, 0, 0], left = 0, all3 = 0;
  for (let s = 1; s < 6000; s++) {
    const nodes = generateRouteMap(s); const c = nodes.flat().find(x => x.gc); if (!c) continue;
    const r = atCorner(s, 100); const g = gcOf(r); n++; g.rolls.forEach((x, i) => { wins[i] += x === 0 ? 1 : 0; }); left += g.rolls[0] === 0 ? 1 : 0; all3 += g.rolls.every(x => x === 0) ? 1 : 0;
  }
  assert.ok(n > 2000, 'corners sampled: ' + n);
  for (const w of wins) assert.ok(Math.abs(w / n - 0.5) < 0.04, 'left wins ' + (w / n).toFixed(3));
  assert.ok(Math.abs(all3 / n - 0.125) < 0.03, 'three lefts ' + (all3 / n).toFixed(3));
});

test('map: a Game Corner is never on Gym 1 (stage 0), over 600 seeds', () => {
  let seen = 0;
  for (let seed = 1; seed <= 600; seed++) { const m = generateRouteMap(seed, DEFAULT_ROUTE_RULES, true); assert.ok(!m[0].some(n => n.gc), 'seed ' + seed); seen += m.flat().filter(n => n.gc).length; }
  assert.ok(seen > 300, 'Game Corners still appear later');
});
