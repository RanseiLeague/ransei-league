// DESIGN `aoe_mode` (levels rules, design choice, not ROM; attack.ts aoeModeOf / splitDamage, battle.ts damage loop, ai.ts). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, chooseActions, splitDamage, aoeModeOf, hashState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
// shape 2 = the 3-wide arc (front, front-right, front-left), shape 0 = the single front cell
const row = (id: string, power: number, extra: object, shape = 2) => ({ id, name: id, type: 'Normal', category: 'physical', power, accuracy: 100, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 60, {}), row('splitter', 60, { aoe_mode: 'split' }), row('roller', 60, { aoe_mode: 'random' }),
  row('splitone', 60, { aoe_mode: 'split' }, 0), row('rollone', 60, { aoe_mode: 'random' }, 0),
  row('splitmulti', 40, { aoe_mode: 'split', side_effects: [{ kind: 'multi_hit', min: 3, max: 3 }] }),
  row('multi', 40, { side_effects: [{ kind: 'multi_hit', min: 3, max: 3 }] }),
  row('rollmulti', 40, { aoe_mode: 'random', side_effects: [{ kind: 'multi_hit', min: 3, max: 3 }] }),
  row('rollburn', 60, { aoe_mode: 'random', side_effects: [{ kind: 'ailment', status: 'burn', chance: 100, target: 'enemy' }] }),
  row('badmode', 60, { aoe_mode: 'everyone' }), row('allmode', 60, { aoe_mode: 'all' }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5);
const u0 = (move: string): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: [move] });
const foe = (id: number, x: number, y: number, side = 1): UnitSetup => ({ ...unit(id, side, 1, x, y), level: 50, hp: 900 });
// facing south from (1,1): front (1,2), (2,2), (0,2)
const three = (move: string, rules?: object) => lv([u0(move), foe(1, 1, 2), foe(2, 2, 2), foe(3, 0, 2)], rules);
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const rngConst = (u: number) => ({ rng: { name: 'c', init: () => [0], step: () => u } });   // Deps: every draw returns u
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const hp = (st: BattleState, id: number) => (st.units.find(x => x.id === id) as any).hp;
const lost = (st: BattleState, id: number) => 900 - hp(st, id);

test('rows: aoe_mode split / random become MoveDef.aoeMode; all and unknown values are omitted', () => {
  assert.equal(data.moves[K.splitter].aoeMode, 'split'); assert.equal(data.moves[K.roller].aoeMode, 'random');
  assert.equal(data.moves[K.plain].aoeMode, undefined); assert.equal(data.moves[K.allmode].aoeMode, undefined); assert.equal(data.moves[K.badmode].aoeMode, undefined);
});

test('splitDamage: ceil(damage / N), at least 1, 0 stays 0, N = 1 unchanged', () => {
  assert.equal(splitDamage(30, 3), 10); assert.equal(splitDamage(31, 3), 11); assert.equal(splitDamage(1, 4), 1); assert.equal(splitDamage(0, 3), 0); assert.equal(splitDamage(17, 1), 17);
});

const fullOf = (move: string, rules?: object, u = 0): Record<number, number> => { const r = step(three(move, rules), south, rngConst(u)); return { 1: lost(r.state, 1), 2: lost(r.state, 2), 3: lost(r.state, 3) }; };   // per-unit damage differs by flank

test('mode all (default): every unit in the shape takes full damage, no aoeResult', () => {
  const r = step(three('plain'), south, rngConst(0)), f = fullOf('plain');
  assert.ok(f[1] > 3 && f[2] > 3 && f[3] > 3); assert.equal(kinds(r.events, 'aoeResult').length, 0);
  assert.deepEqual(fullOf('allmode'), f);
});

test('split: each of the N units takes ceil(its full damage / N); aoeResult lists the N units', () => {
  const f = fullOf('plain'), r = step(three('splitter'), south, rngConst(0));
  for (const id of [1, 2, 3]) assert.equal(lost(r.state, id), Math.ceil(f[id] / 3));
  const ev = kinds(r.events, 'aoeResult'); assert.equal(ev.length, 1); assert.equal(ev[0].mode, 'split'); assert.deepEqual([...ev[0].targets].sort(), [1, 2, 3]); assert.equal(ev[0].chosen, undefined);
  assert.equal(kinds(r.events, 'damaged').length, 3);
});

test('random: exactly one unit takes its full damage (the seeded pick), the rest are untouched; aoeResult names it', () => {
  const f = fullOf('plain'), first = step(three('roller'), south, rngConst(0)), last = step(three('roller'), south, rngConst(0xffffffff));
  const ea = kinds(first.events, 'aoeResult')[0], eb = kinds(last.events, 'aoeResult')[0];
  assert.equal(ea.chosen, ea.targets[0]); assert.equal(eb.chosen, eb.targets[2]); assert.notEqual(ea.chosen, eb.chosen);
  for (const id of [1, 2, 3]) assert.equal(lost(first.state, id), id === ea.chosen ? f[id] : 0);
  assert.equal(kinds(first.events, 'damaged').length, 1); assert.deepEqual([...ea.targets].sort(), [1, 2, 3]);
});

test('random: deterministic for one seed, and the pick varies across seeds', () => {
  const a = step(three('roller'), south), b = step(three('roller'), south);
  assert.equal(hashState(a.state), hashState(b.state)); assert.deepEqual(a.events, b.events);
  const picks = new Set<number>();
  for (let seed = 1; seed <= 40; seed++) { const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0('roller'), foe(1, 1, 2), foe(2, 2, 2), foe(3, 0, 2)], { levels: true }), data }, seed); picks.add(kinds(step(s, south).events, 'aoeResult')[0].chosen); }
  assert.equal(picks.size, 3);
});

test('N = 1: both modes behave exactly like all (no draw, no aoeResult)', () => {
  const s = (m: string) => lv([u0(m), foe(1, 1, 2)]);
  const base = step(s('plain'), south, rngConst(0));
  for (const m of ['splitone', 'rollone', 'splitter', 'roller']) {
    const r = step(s(m), south, rngConst(0)); assert.equal(lost(r.state, 1), lost(base.state, 1), m); assert.equal(kinds(r.events, 'aoeResult').length, 0, m);
  }
});

test('empty shape: no damage, no aoeResult (allowEmptyAttack)', () => {
  const r = step(lv([u0('roller'), foe(1, 5, 5)], { levels: true, allowEmptyAttack: true }), south, rngConst(0));
  assert.equal(kinds(r.events, 'damaged').length, 0); assert.equal(kinds(r.events, 'aoeResult').length, 0);
});

test('friendly fire: an ally in the shape counts in N (split) and can be the random pick; without it allies are not targets', () => {
  const ff = { levels: true };
  const mixed = (m: string, rules: object) => lv([u0(m), foe(1, 1, 2), foe(2, 2, 2, 0)], rules);
  const full = lost(step(mixed('plain', ff), south, rngConst(0)).state, 1);
  const sp = step(mixed('splitter', ff), south, rngConst(0));
  assert.equal(lost(sp.state, 1), Math.ceil(full / 2)); assert.equal(lost(sp.state, 2) > 0, true); assert.deepEqual(kinds(sp.events, 'aoeResult')[0].targets, [1, 2]);
  const noff = step(mixed('splitter', { levels: true, friendlyFire: false }), south, rngConst(0));
  assert.equal(lost(noff.state, 1), full); assert.equal(lost(noff.state, 2), 0); assert.equal(kinds(noff.events, 'aoeResult').length, 0);   // only one valid target: N = 1
  const rr = step(mixed('roller', ff), south, rngConst(0xffffffff)); assert.equal(kinds(rr.events, 'aoeResult')[0].chosen, 2); assert.equal(lost(rr.state, 1), 0);
});

test('secondary effects apply only to units that took damage: random burn hits the chosen unit alone', () => {
  const r = step(three('rollburn'), south, rngConst(0));
  const touched = r.events.filter(e => e.type === 'statusInflicted' || e.type === 'statusBlocked').map(e => (e as any).unit);   // the burn rolls only for the unit that took damage (blocked by the fixture type or not)
  assert.deepEqual(touched, [kinds(r.events, 'aoeResult')[0].chosen]);
});

test('multi-hit: split divides every hit by N; random re-picks for each hit', () => {
  const fm = fullOf('multi');   // three full hits per unit (they differ by flank)
  const sp = step(three('splitmulti'), south, rngConst(0));
  assert.equal(kinds(sp.events, 'damaged').length, 9);
  for (const id of [1, 2, 3]) assert.equal(lost(sp.state, id), 3 * Math.ceil(fm[id] / 3 / 3));
  const rm = step(three('rollmulti'), south, rngConst(0xffffffff));   // always the last of the units standing: the same unit takes all three hits
  assert.equal(kinds(rm.events, 'damaged').length, 3); assert.equal(lost(rm.state, 3), fullOf('multi', undefined, 0xffffffff)[3]);
  let spread = 0; for (let seed = 1; seed <= 20; seed++) { const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0('rollmulti'), foe(1, 1, 2), foe(2, 2, 2), foe(3, 0, 2)], { levels: true }), data }, seed); const r = step(s, south); const t = new Set(kinds(r.events, 'damaged').map(e => e.target)); if (t.size > 1) spread++; assert.equal(kinds(r.events, 'damaged').length, 3); }
  assert.ok(spread > 0);
});

test('aoeModeOf: the mode only counts under the levels rules and for a damaging move', () => {
  const s = three('roller'); assert.equal(aoeModeOf(s, s.units[0]), 'random');
  const c = { ...s, rules: { ...s.rules, levels: false } } as BattleState; assert.equal(aoeModeOf(c, c.units[0]), 'all');
});

test('AI: the planner runs with split and random moves and still picks an attack', () => {
  for (const m of ['splitter', 'roller']) {
    const acts = chooseActions(three(m), 0, { u32: () => 12345 }); assert.ok(acts.length > 0);
  }
});
