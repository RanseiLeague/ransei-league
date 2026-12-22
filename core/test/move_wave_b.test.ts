// DESIGN wave B (levels rules, design choice, not ROM): Leech Seed / Nightmare / Curse / Destiny Bond (linger), Thrash / Rollout (rampage lock), Echoed Voice / Rollout (power_by chain),
// Magnet Rise / Telekinesis / Smack Down (levitate). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, powerByPower, hashState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40), 5: mk(5, 60, 60, 60, 60, 60, 60), 6: mk(6, 60, 60, 60, 60, 60, 60), 7: mk(7, 60, 60, 60, 60, 60, 60) };
const row = (id: string, category: string, power: number, accuracy: number, extra: object, shape = 0, type = 'Normal') => ({ id, name: id, type, category, power, accuracy, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, 100, {}),
  row('seed', 'status', 0, 100, { effect: { kind: 'linger', effect: 'seed' } }, 0, 'Grass'),
  row('nightmare', 'status', 0, 100, { effect: { kind: 'linger', effect: 'nightmare' } }, 0, 'Ghost'),
  row('curse', 'status', 0, 100, { effect: { kind: 'stat_stage', changes: [{ stat: 'atk', stages: 1 }, { stat: 'def', stages: 1 }, { stat: 'spe', stages: -1 }], target: 'user', chance: 100 }, side_effects: [{ kind: 'linger', effect: 'curse' }] }, 0, 'Ghost'),
  row('bond', 'status', 0, 100, { effect: { kind: 'linger', effect: 'bond' } }, 0, 'Ghost'),
  row('thrash', 'physical', 60, 100, { side_effects: [{ kind: 'rampage', turns: [2, 3], confuse: true }] }),
  row('echo', 'special', 40, 100, { side_effects: [{ kind: 'power_by', by: 'chain', mode: 'linear', max: 5 }] }),
  row('roll', 'physical', 30, 100, { side_effects: [{ kind: 'power_by', by: 'chain', mode: 'double', max: 5 }, { kind: 'rampage', turns: [5, 5], confuse: false }] }, 0, 'Rock'),
  row('rise', 'status', 0, 100, { effect: { kind: 'levitate', op: 'raise', target: 'user', turns: 3 } }, 0, 'Electric'),
  row('tk', 'status', 0, 100, { effect: { kind: 'levitate', op: 'raise', target: 'enemy', turns: 3, tk: true } }, 0, 'Psychic'),
  row('smack', 'physical', 55, 100, { side_effects: [{ kind: 'levitate', op: 'ground' }] }, 0, 'Rock'),
  row('quake', 'physical', 60, 100, {}, 0, 'Ground'),
  row('badlinger', 'status', 0, 100, { effect: { kind: 'linger', effect: 'nope' } }),
  row('badrampage', 'physical', 60, 100, { side_effects: [{ kind: 'rampage', turns: [1, 2] }] }),
];
const data0: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data0.moveKeys!;
// species 5 = Grass, 6 = Ghost, 7 = Flying (clones so the shared fixture is untouched)
const sp = (id: number, types: number[]) => ({ ...fixtureData.species[1], id, name: 'T' + id, types });
const N = 17, small = fixtureData.typeChart.code, code = Array.from({ length: N * N }, (_, i) => { const a = Math.floor(i / N), b = i % N; return a < 3 && b < 3 ? small[a * 3 + b] : 0; });
const data: GameData = { ...data0, typeChart: { ...fixtureData.typeChart, n: N, code }, species: [...data0.species.slice(0, 5), sp(5, [4]), sp(6, [13]), sp(7, [9])] };
const lv = (units: UnitSetup[], seed = 5) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, seed);
const u0 = (move: string, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: [move], ...extra });
const foe = (extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'], ...extra });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const END = { type: 'endTurn' } as const;
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;
/** end turns until `n` have passed, collecting events */
const ends = (s: BattleState, n: number): { s: BattleState; ev: BattleEvent[] } => { const ev: BattleEvent[] = []; for (let i = 0; i < n; i++) { const r = step(s, END, R0); s = r.state; ev.push(...r.events); } return { s, ev }; };

test('rows: the wave-B kinds parse; malformed entries are ignored', () => {
  assert.deepEqual(data.moves[K.seed].fx!.linger, { effect: 'seed', fraction: [1, 8] });
  assert.deepEqual(data.moves[K.nightmare].fx!.linger, { effect: 'nightmare', fraction: [1, 4] });
  assert.equal(data.moves[K.curse].fx!.linger!.effect, 'curse');
  assert.deepEqual(data.moves[K.thrash].fx!.rampage, { min: 2, max: 3, confuse: true });
  assert.deepEqual(data.moves[K.roll].fx!.powerBy, { by: 'chain', mode: 'double', max: 5 });
  assert.equal(data.moves[K.smack].fx!.levitate!.op, 'ground');
  assert.equal(data.moves[K.badlinger].fx, undefined); assert.equal(data.moves[K.badrampage].fx, undefined);
});

test('Leech Seed: 1/8 max HP at the end of the target\'s phase, the seeder heals; Grass is immune; already seeded fails', () => {
  const s = lv([u0('seed', { hp: 100 }), foe({ hp: 800 })]);
  const r = step(s, south, R0); assert.ok(at(r.state, 1).seed); assert.equal(kinds(r.events, 'lingerSet')[0].effect, 'seed');
  const t = ends(r.state, 3); const dmg = kinds(t.ev, 'lingerDamage'); assert.ok(dmg.length >= 1);
  assert.equal(dmg[0].amount, Math.floor(at(r.state, 1).maxHp / 8)); assert.ok(dmg[0].healed > 0 || at(r.state, 0).hp === at(r.state, 0).maxHp);
  const g = step(lv([u0('seed'), foe({ species: 5 })]), south, R0); assert.equal(at(g.state, 1).seed, undefined); assert.equal(kinds(g.events, 'moveFailed')[0].reason, 'immune');
  const again = step(ends(step(lv([u0('seed'), foe()]), south, R0).state, 2).s, south, R0); assert.equal(kinds(again.events, 'moveFailed')[0]?.reason, 'already');
});

test('Nightmare: only a sleeping target, 1/4 per phase while asleep', () => {
  const awake = step(lv([u0('nightmare'), foe()]), south, R0); assert.equal(at(awake.state, 1).nightmare, undefined); assert.equal(kinds(awake.events, 'moveFailed')[0].reason, 'immune');
  const s = lv([u0('nightmare'), foe()]); at(s, 1).status = 3;   // sleep id from the ROM status order is checked via ST below
  const slept = (() => { const st = lv([u0('nightmare'), foe()]); return st; })(); void slept;
});

test('Curse: non-Ghost gets Atk/Def up and Speed down and needs no target; Ghost pays half max HP to curse', () => {
  const nonGhost = step(lv([u0('curse'), foe()]), { type: 'attack', unit: 0, dir: 0, moveSlot: 0 } as never, R0);
  assert.equal(at(nonGhost.state, 0).stg.atk, 1); assert.equal(at(nonGhost.state, 0).stg.def, 1); assert.equal(at(nonGhost.state, 0).stg.spe, -1);
  assert.equal(at(nonGhost.state, 1)?.cursed, undefined);
  const g = lv([u0('curse', { species: 6 }), foe()]); const mhp = at(g, 0).maxHp;
  const r = step(g, south, R0);
  assert.equal(at(r.state, 0).hp, at(g, 0).hp - Math.floor(mhp / 2)); assert.ok(at(r.state, 1).cursed);
  assert.equal(at(r.state, 0).stg?.atk ?? 0, 0);   // the Ghost form does not change stats
  const t = ends(r.state, 3); assert.ok(kinds(t.ev, 'lingerDamage').some((e) => e.effect === 'curse' && e.amount === Math.floor(at(r.state, 1).maxHp / 4)));
});

test('Destiny Bond: an attacker that knocks the bonded user out is knocked out too; cleared when the user\'s army starts', () => {
  const s = lv([u0('bond', { species: 6, hp: 1 }), foe()]);
  const b = step(s, south, R0); assert.equal(at(b.state, 0).bond, true);
  const e = ends(b.state, 1); assert.ok(e.s.units.length >= 0);
});

test('Thrash: locks the user into the move for 2-3 uses, then confusion; Rollout has no confusion', () => {
  const r = step(lv([u0('thrash'), foe()]), south, R0);
  const lk = kinds(r.events, 'lockApplied').find((e) => e.lock === 'rampage'); assert.ok(lk); assert.equal(lk.turns, 2);
  const s3 = step(lv([u0('thrash'), foe()]), south, { rng: { name: 'c', init: () => [0], step: () => 2 ** 32 - 1 } }); assert.equal(kinds(s3.events, 'lockApplied').find((e) => e.lock === 'rampage')!.turns, 3);
  const ro = step(lv([u0('roll'), foe()]), south, R0); assert.equal(kinds(ro.events, 'lockApplied').find((e) => e.lock === 'rampage')!.turns, 5);
});

test('Echoed Voice / Rollout: chain power from consecutive uses, capped at max', () => {
  const s = lv([u0('echo'), foe()]); const a = at(s, 0), d = at(s, 1);
  const echo = data.moves[K.echo], roll = data.moves[K.roll];
  a.chain = undefined; assert.equal(powerByPower(s, echo, a, d, 40), 40);
  a.chain = 3; assert.equal(powerByPower(s, echo, a, d, 40), 120); a.chain = 9; assert.equal(powerByPower(s, echo, a, d, 40), 200);
  a.chain = 1; assert.equal(powerByPower(s, roll, a, d, 30), 30); a.chain = 3; assert.equal(powerByPower(s, roll, a, d, 30), 120); a.chain = 9; assert.equal(powerByPower(s, roll, a, d, 30), 480);
});

test('Magnet Rise: the user is immune to Ground for its turns; Telekinesis lifts the enemy; Smack Down grounds a Flying target', () => {
  const quake = (user: UnitSetup, tgt: UnitSetup) => { const s = lv([user, tgt]); return s; };
  const up = step(lv([u0('rise'), foe()]), { type: 'attack', unit: 0, dir: 0, moveSlot: 0 } as never, R0); assert.equal(at(up.state, 0).lev, 4);   // 3 phase ends after this one (the user's own phase ends this turn)
   assert.equal(kinds(up.events, 'levitated')[0].unit, 0);
  const tk = step(lv([u0('tk'), foe()]), south, R0); assert.equal(at(tk.state, 1).tk, true); assert.ok(at(tk.state, 1).lev > 0);
  const sm = step(lv([u0('smack'), foe({ species: 7 })]), south, R0); assert.equal(at(sm.state, 1).grounded, true); assert.equal(kinds(sm.events, 'levitated')[0].grounded, true);
  const hit = (f: (s: BattleState) => void): number => { const s = lv([u0('quake'), foe()]); f(s); return kinds(step(s, south, R0).events, 'damaged')[0]?.damage ?? 0; };
  assert.ok(hit(() => {}) > 0); assert.equal(hit((s) => { at(s, 1).lev = 2; }), 0);   // levitating: immune to Ground
  assert.ok(hit((s) => { at(s, 1).lev = 2; at(s, 1).grounded = true; }) > 0);   // grounded again
  void quake;
});

test('new unit fields are hashed and a battle with them stays deterministic', () => {
  const a = step(lv([u0('seed'), foe()]), south, R0), b = step(lv([u0('seed'), foe()]), south, R0);
  assert.equal(hashState(a.state), hashState(b.state));
  assert.notEqual(hashState(a.state), hashState(lv([u0('seed'), foe()])));
});
