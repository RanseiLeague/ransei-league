// (design choice, not ROM): Sucker Punch (target must be about to attack) and Quash (target acts last). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, chooseActions, hashState, cloneState, streamOf, defaultRng } from '../src/index.ts';
import { moveUsable } from '../src/locks.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120) };
const row = (id: string, category: string, power: number, accuracy: number, extra: object, shape = 1) => ({ id, name: id, type: 'Normal', category, power, accuracy, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, 100, {}),
  row('sucker', 'physical', 80, 100, { side_effects: [{ kind: 'priority', after_move: 2 }, { kind: 'sucker' }] }),
  row('quash', 'status', 0, 100, { effect: { kind: 'quash' } }),
  row('growly', 'status', 0, 100, { effect: { kind: 'stat_stage', stat: 'atk', stages: -1, target: 'enemy', chance: 100 } }),
  row('badq', 'physical', 40, 100, { side_effects: [{ kind: 'quash' }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const u0 = (extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, ...extra });
const foe = (id = 1, x = 1, y = 2, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp: 900, ...extra });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const unitOf = (st: { units: { id: number }[] }, id: number) => st.units.find(x => x.id === id) as any;
const END_T = { type: 'endTurn' } as const;

test('parse: sucker / quash set the fx flags; a quash row on a damaging move is not a power-0 effect but still parses', () => {
  assert.equal(data.moves[K.sucker].fx?.sucker, true); assert.equal(data.moves[K.sucker].fx?.priority?.afterMove, 2);
  assert.equal(data.moves[K.quash].fx?.quash, true);
});

test('Sucker Punch: hits a target that has not acted yet and knows a damaging move, and still grants the move afterwards (priority)', () => {
  const s = lv([u0({ moves: ['sucker'] }), foe(1, 1, 2, { moves: ['plain'] })]);
  const r = step(s, south, { rng: rngConst(0xffffffff) });
  assert.equal(kinds(r.events, 'moveFailed').length, 0); assert.equal(kinds(r.events, 'damaged').length, 1); assert.equal(kinds(r.events, 'afterMoveReady').length, 1);
});
test('Sucker Punch: fails (not_attacking) against a target that knows only status moves, and the AI never picks it then; it uses the action up', () => {
  const s = lv([u0({ moves: ['sucker'] }), foe(1, 1, 2, { moves: ['growly'] })]);
  const hp = unitOf(s, 1).hp, r = step(s, south, { rng: rngConst(0) });
  assert.deepEqual(kinds(r.events, 'moveFailed').map(e => e.reason), ['not_attacking']);
  assert.equal(kinds(r.events, 'damaged').length, 0); assert.equal(unitOf(r.state, 1).hp, hp); assert.equal(unitOf(r.state, 0).hasActed, true); assert.equal(kinds(r.events, 'afterMoveReady').length, 0);
  assert.equal(moveUsable(s, unitOf(s, 0), K.sucker), false);
  assert.equal(chooseActions(s, 0, streamOf(defaultRng, defaultRng.init(3))).filter(a => a.type === 'attack').length, 0);
  assert.equal(moveUsable(lv([u0({ moves: ['sucker'] }), foe(1, 1, 2, { moves: ['plain'] })]), unitOf(s, 0), K.sucker), true);
});
test('Sucker Punch: an enemy using it on a player unit that already had its phase this round fails (the target has acted)', () => {
  let s = lv([u0({ moves: ['plain'] }), foe(1, 1, 2, { moves: ['sucker'] })]);
  s = step(s, END_T, { rng: rngConst(0) }).state;   // the player army is done: the enemy phase
  const r = step(s, { type: 'attack', unit: 1, dir: 0, moveSlot: 0 }, { rng: rngConst(0) });
  assert.deepEqual(kinds(r.events, 'moveFailed').map(e => e.reason), ['not_attacking']);
});

test('Quash: marks an enemy that has not acted; it can attack only after its army mates acted; the mark ends with its phase; the AI plays it last', () => {
  let s = lv([u0({ moves: ['quash'] }), foe(1, 1, 2, { moves: ['plain'] }), foe(2, 6, 6, { moves: ['plain'] })]);
  const h0 = hashState(s);
  const r = step(s, south, { rng: rngConst(0) });
  assert.equal(kinds(r.events, 'quashed').length, 1); assert.equal(unitOf(r.state, 1).quashed, true); assert.notEqual(hashState(r.state), h0);
  assert.equal(unitOf(cloneState(r.state), 1).quashed, true);
  s = step(r.state, END_T, { rng: rngConst(0) }).state;   // enemy phase
  const atk = { type: 'attack', unit: 1, dir: 0, moveSlot: 0 } as const;
  assert.equal(validate(s, atk).ok, false);   // unit 2 has not acted yet
  const plan = chooseActions(s, 1, streamOf(defaultRng, defaultRng.init(3)));
  const firstOf = (id: number) => plan.findIndex(a => 'unit' in a && a.unit === id);
  assert.ok(firstOf(2) >= 0 && firstOf(2) < firstOf(1) || firstOf(1) < 0);
  s = step(s, { type: 'wait', unit: 2 }, { rng: rngConst(0) }).state;
  assert.equal(validate(s, atk).ok, true);
  s = step(s, END_T, { rng: rngConst(0) }).state; s = step(s, END_T, { rng: rngConst(0) }).state;
  assert.equal(unitOf(s, 1).quashed, undefined);
});
test('Quash: fails (acted) on a target that already had its phase this round, and (already) when it is marked twice', () => {
  let s = lv([u0({ moves: ['plain'] }), foe(1, 1, 2, { moves: ['quash'] })]);
  s = step(s, END_T, { rng: rngConst(0) }).state;
  const r = step(s, { type: 'attack', unit: 1, dir: 0, moveSlot: 0 }, { rng: rngConst(0) });
  assert.deepEqual(kinds(r.events, 'moveFailed').map(e => e.reason), ['acted']);
  const t = lv([u0({ moves: ['quash', 'quash'] }), foe(1, 1, 2, { moves: ['plain'] })]);
  unitOf(t, 1).quashed = true;
  assert.deepEqual(kinds(step(t, south, { rng: rngConst(0) }).events, 'moveFailed').map(e => e.reason), ['already']);
});
