// 9.71 (levels rules, design choice, not ROM; user decision 2026-12-07): friendly fire applies to the harmful side effects of every move, not only to damage.
// Screech in a shape with an ally: both lose 2 Defense. Switched off (rules.friendlyFire false) allies are skipped as before. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, chooseActions, streamOf, mathRand } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, category: string, power: number, extra: object, shape = 4) => ({ id, name: id, type: 'Normal', category, power, accuracy: 100, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('screech', 'status', 0, { effect: { kind: 'stat_stage', stat: 'def', stages: -2, target: 'enemy', chance: 100 } }),
  row('lull', 'status', 0, { effect: { kind: 'ailment', status: 'sleep', chance: 100, target: 'enemy' } }),
  row('fissure', 'physical', 0, { effect: { kind: 'ohko' } }),
  row('wrap', 'physical', 15, { side_effects: [{ kind: 'trap', turns: [2, 2], fraction: [1, 16] }] }),
  row('block', 'status', 0, { effect: { kind: 'root' } }),
  row('mudslap', 'special', 20, { side_effects: [{ kind: 'stat_stage', stat: 'acc', stages: -1, target: 'enemy', chance: 100 }] }),
  row('plain', 'physical', 15, {}),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const lv = (units: UnitSetup[], rules: object = {}) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true, ...rules }), data }, 5);
const user = (move: string): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, hp: 900, moves: [move] });
const foe: UnitSetup = { ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'] };            // south of the user
const ally: UnitSetup = { ...unit(2, 0, 2, 2, 1), level: 50, hp: 900, moves: ['plain'] };           // east of the user, same army
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });
const R0 = { rng: rngConst(0) };
const go = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;

test('Screech: the enemy AND the ally in the shape lose 2 Defense; the user never targets itself; friendlyFire off skips the ally', () => {
  const on = step(lv([user('screech'), foe, ally]), go, R0);
  assert.equal(at(on.state, 1).stg.def, -2); assert.equal(at(on.state, 2).stg.def, -2); assert.equal(at(on.state, 0).stg?.def ?? 0, 0);
  assert.deepEqual(kinds(on.events, 'statChange').map(e => e.unit).sort(), [1, 2]);
  const off = step(lv([user('screech'), foe, ally], { friendlyFire: false }), go, R0);
  assert.equal(at(off.state, 1).stg.def, -2); assert.equal(at(off.state, 2).stg?.def ?? 0, 0);
});

test('stat drop of a damaging move (secondary effect) also reaches the ally it damaged; off skips it', () => {
  const on = step(lv([user('mudslap'), foe, ally]), go, R0);
  assert.equal(at(on.state, 1).stg.acc, -1); assert.equal(at(on.state, 2).stg.acc, -1);
  const off = step(lv([user('mudslap'), foe, ally], { friendlyFire: false }), go, R0);
  assert.equal(at(off.state, 1).stg.acc, -1); assert.equal(at(off.state, 2).stg?.acc ?? 0, 0);
});

test('ailment (sleep move): the ally in the shape falls asleep too; off skips it', () => {
  const on = step(lv([user('lull'), foe, ally]), go, R0);
  assert.equal(at(on.state, 1).status, 2); assert.equal(at(on.state, 2).status, 2);
  const off = step(lv([user('lull'), foe, ally], { friendlyFire: false }), go, R0);
  assert.equal(at(off.state, 1).status, 2); assert.equal(at(off.state, 2).status, 0);
});

test('ohko: the ally in the shape is hit by the one-hit KO too (when it passes the level rule); off skips it', () => {
  const lo = (u: UnitSetup): UnitSetup => ({ ...u, level: 5 });
  const on = step(lv([{ ...user('fissure'), level: 50 }, lo(foe), lo(ally)]), go, R0);
  assert.equal(on.state.units.some(u => u.id === 2), false);
  const off = step(lv([{ ...user('fissure'), level: 50 }, lo(foe), lo(ally)], { friendlyFire: false }), go, R0);
  assert.equal(off.state.units.some(u => u.id === 2), true);
});

test('trap and root: the ally in the shape is held too; off skips it', () => {
  const t = step(lv([user('wrap'), foe, ally]), go, R0).state;
  assert.equal(at(t, 1).trap.by, 0); assert.equal(at(t, 2).trap.by, 0);
  assert.equal(at(step(lv([user('wrap'), foe, ally], { friendlyFire: false }), go, R0).state, 2).trap, undefined);
  const r = step(lv([user('block'), foe, ally]), go, R0).state;
  assert.equal(at(r, 1).roots[0].by, 0); assert.equal(at(r, 2).roots[0].by, 0);
  assert.equal(at(step(lv([user('block'), foe, ally], { friendlyFire: false }), go, R0).state, 2).roots, undefined);
});

test('AI: a Screech is never aimed through its own unit while a clean placement exists; the ally keeps its Defense', () => {
  const s0 = lv([user('screech'), foe, ally]);
  let s = s0;
  for (const a of chooseActions(s0, 0, streamOf(mathRand, mathRand.init(3))) as any[]) if (s.units.some(u => u.id === a.unit)) s = step(s, a, R0).state;
  assert.equal(at(s, 2).stg?.def ?? 0, 0);
});

test('guards work against friendly fire: an ally behind Mist / Safeguard / Substitute keeps its stats / status; switch off = nothing to guard', () => {
  const withScreen = (kind: string, move: string) => { const s = lv([user(move), foe, ally]); s.screens = [{ side: 0, kind: kind as never, turns: 3, by: 2, move: 0, reduction: [1, 2] }]; return s; };
  const mist = step(withScreen('stats', 'screech'), go, R0).state;
  assert.equal(at(mist, 2).stg?.def ?? 0, 0); assert.equal(at(mist, 1).stg.def, -2);
  const safe = step(withScreen('status', 'lull'), go, R0).state;
  assert.equal(at(safe, 2).status, 0); assert.equal(at(safe, 1).status, 2);
  const sub = lv([user('screech'), foe, { ...ally, sub: 40 } as UnitSetup]);
  (sub.units.find(u => u.id === 2) as any).sub = 40;
  const r = step(sub, go, R0);
  assert.equal(at(r.state, 2).stg?.def ?? 0, 0); assert.equal(kinds(r.events, 'blockedHit').length, 1);
});

test('Snatch on an allied target reflects the friendly-fire drop back to the user', () => {
  const s = lv([user('screech'), foe, ally]); (s.units.find(u => u.id === 2) as any).snatch = true;
  const r = step(s, go, R0).state;
  assert.equal(at(r, 2).stg?.def ?? 0, 0); assert.equal(at(r, 0).stg.def, -2);
});
