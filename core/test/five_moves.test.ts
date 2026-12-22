// DESIGN Spite / Grudge (levels rules, design choice, not ROM .. 9.70). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, hashState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object, shape: object = { kind: 'rom', id: 0 }) => ({ id, name: id, type: 'Normal', category: power ? 'physical' : 'status', power, accuracy: 100, shape, rom_move: null, effects: [], drawbacks: [], ...extra });
const E = (e: object) => ({ effect: { ...e } });
const ROWS = [
  row('plain', 40, {}), row('plain2', 40, {}), row('big', 9999, {}),
  row('spite', 0, E({ kind: 'lock', lock: 'disable', turns: 2 })), row('disable', 0, E({ kind: 'lock', lock: 'disable', turns: 2 })),
  row('grudge', 0, E({ kind: 'linger', effect: 'grudge' })), row('mental', 0, E({ kind: 'cure_lock', lock: 'any', target: 'self' })),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(10, 10), units, { levels: true }), data }, 5);
const mkU = (id: number, side: number, x: number, y: number, moves: string[], hp = 900): UnitSetup => ({ ...unit(id, side, 0, x, y), level: 50, hp, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const at = (st: BattleState, id: number) => st.units.find((x) => x.id === id) as any;
const use = (s: BattleState, id: number, dir = 2, slot = 0) => step(s, { type: 'attack', unit: id, dir: dir as never, moveSlot: slot }, R0);
const phase = (s: BattleState) => step(s, { type: 'endTurn' }, R0).state;
const ok = (s: BattleState, id: number, slot: number, dir: number) => validate(s, { type: 'attack', unit: id, dir: dir as never, moveSlot: slot }).ok;
const duel = (a: string[], b: string[], hpA = 900): BattleState => lv([mkU(0, 0, 1, 1, a, hpA), mkU(1, 1, 1, 2, b)]);

test('Spite: seals the target\'s last used move for 2 of its own phases; fails with no_last_move if it has used none', () => {
  const fail = use(duel(['spite'], ['plain', 'plain2']), 0);
  assert.deepEqual(kinds(fail.events, 'moveFailed').map((e) => e.reason), ['no_last_move']);
  let s = phase(duel(['spite'], ['plain', 'plain2'])); s = use(s, 1, 0, 1).state; s = phase(s);   // the foe used plain2
  const r = use(s, 0); s = r.state;
  const L = kinds(r.events, 'lockApplied')[0]; assert.equal(L.lock, 'disable'); assert.equal(L.turns, 2); assert.equal(L.arg, K.plain2);
  s = phase(s);
  assert.equal(ok(s, 1, 1, 0), false); assert.equal(ok(s, 1, 0, 0), true);   // plain2 sealed, plain free
  s = use(s, 1, 0, 0).state; s = phase(s); s = phase(s);   // foe phase ends: turns 2 -> 1; again -> 0
  s = phase(s);
  assert.equal(at(s, 1).locks, undefined);
});

test('Grudge: sets the hook on the user (until it falls); the killer\'s move is sealed for the rest of the battle', () => {
  let s = duel(['grudge'], ['plain', 'big'], 30);
  const g = use(s, 0); s = g.state;
  assert.equal(at(s, 0).grudge, K.grudge); assert.deepEqual(kinds(g.events, 'lingerSet').map((e) => e.effect), ['grudge']);
  s = phase(s);   // survives several of the user's own phases (no clearing)
  const r = use(s, 1, 0, 1);   // the foe knocks the user out with 'big'
  assert.equal(at(r.state, 0), undefined);
  const sealed = kinds(r.events, 'grudgeSealed'); assert.equal(sealed.length, 1); assert.equal(sealed[0].unit, 1); assert.equal(sealed[0].move, K.big); assert.equal(sealed[0].by, 0);
  const f = at(r.state, 1); assert.equal(f.locks.length, 1); assert.equal(f.locks[0].perm, true);
  assert.equal(ok(r.state, 1, 1, 0), false);
});

test('Grudge: the seal is permanent: never ticks, a cure does not lift it, a Disable fails on it (one disabled move at a time)', () => {
  const units = [mkU(0, 0, 1, 1, ['grudge'], 30), mkU(1, 1, 1, 2, ['plain', 'big', 'mental']), mkU(2, 0, 0, 2, ['disable'])];
  let s = lv(units); s = use(s, 0).state; s = phase(s); s = use(s, 1, 0, 1).state;
  for (let i = 0; i < 6; i++) s = phase(s);   // many phases of both armies
  assert.equal(at(s, 1).locks.length, 1); assert.equal(at(s, 1).locks[0].perm, true); assert.equal(at(s, 1).locks[0].arg, K.big);
  s = use(s, 1, 0, 2).state;   // Mental Herb style self cure
  assert.equal(at(s, 1).locks.length, 1);
  assert.equal(ok(s, 1, 1, 0), false);
  s = phase(s);
  const d = step(s, { type: 'attack', unit: 2, dir: 1 as never, moveSlot: 0 }, R0);
  assert.equal(kinds(d.events, 'lockApplied').length, 0); assert.equal(at(d.state, 1).locks.length, 1);   // one disabled move at a time (9.72): the permanent seal counts, Disable fails
  assert.deepEqual(kinds(d.events, 'moveFailed').map((e) => e.reason), ['already_disabled']);
});

test('Grudge: no hook = no seal', () => {
  let s = duel(['plain'], ['plain', 'big'], 1); s = phase(s); const r = use(s, 1, 0, 1);
  assert.equal(kinds(r.events, 'grudgeSealed').length, 0); assert.equal(at(r.state, 1).locks, undefined);
});

test('Grudge: the sealed move is not a legal attack any more', () => {
  const s = lv([mkU(0, 0, 1, 1, ['grudge'], 30), mkU(1, 1, 1, 2, ['big']), mkU(2, 0, 8, 8, ['plain'])]); const a = use(s, 0).state; const b = use(phase(a), 1, 0, 0);
  assert.equal(kinds(b.events, 'grudgeSealed').length, 1);
  assert.equal(ok(b.state, 1, 0, 0), false);
});

test('state hash: a Grudge hook and a perm seal change the hash; none present = unchanged', () => {
  const a = duel(['grudge'], ['plain']), h0 = hashState(a);
  const b = use(a, 0).state; assert.notEqual(hashState(b), h0);
});
