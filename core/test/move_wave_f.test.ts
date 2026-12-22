// DESIGN wave F (design choice, not ROM): Magic Room, Tailwind, Gastro Acid. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, itemOf } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe: 60 } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, category: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category, power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, {}),
  row('room', 'status', 0, { effect: { kind: 'room', room: 'magic', turns: 2 } }),
  row('tail', 'status', 0, { effect: { kind: 'side_stage', stat: 'spe', stages: 1, turns: 2 } }),
  row('gastro', 'status', 0, { effect: { kind: 'ability', op: 'set', ability: 'none' } }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (moves: string[], extra: Partial<UnitSetup> = {}) => newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50, moves, ...extra }, { ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'] }, { ...unit(2, 0, 3, 3, 1), level: 50, moves: ['plain'] }], { levels: true }), data }, 5);
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const END = { type: 'endTurn' } as const;
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;
const use = (s: BattleState, dir: number) => step(s, { type: 'attack', unit: 0, dir, moveSlot: 0 } as never, R0);

test('rows parse', () => {
  assert.deepEqual(data.moves[K.room].fx!.room, { room: 'magic', turns: 2 });
  assert.deepEqual(data.moves[K.tail].fx!.sideStage, { stat: 'spe', stages: 1, turns: 2 });
  assert.deepEqual(data.moves[K.gastro].fx!.abilityFx, { op: 'set', id: 511 });
});
test('Magic Room: held items read as none for everyone until the rounds run out', () => {
  const s = lv(['room'], { item: 5 }); assert.equal(itemOf(s, at(s, 0)), 5);
  const r = use(s, 2); assert.equal(kinds(r.events, 'roomStarted').length, 1); assert.equal(itemOf(r.state, at(r.state, 0)), -1);
  let t = r.state, ended = false;
  for (let i = 0; i < 6 && !ended; i++) { const x = step(t, END, R0); t = x.state; ended = kinds(x.events, 'roomEnded').length > 0; }
  assert.ok(ended); assert.equal(itemOf(t, at(t, 0)), 5); assert.equal(t.magicRoom, undefined);
});
test('Tailwind: Speed +1 for the whole user side, taken back after its rounds; the enemy side is untouched', () => {
  const r = use(lv(['tail']), 2);
  assert.equal(at(r.state, 0).stg.spe, 1); assert.equal(at(r.state, 2).stg.spe, 1); assert.equal(at(r.state, 1).stg?.spe ?? 0, 0);
  let t = r.state, ended = false;
  for (let i = 0; i < 6 && !ended; i++) { const x = step(t, END, R0); t = x.state; ended = kinds(x.events, 'sideStageEnded').length > 0; }
  assert.ok(ended); assert.equal(at(t, 0).stg.spe, 0); assert.equal(at(t, 2).stg.spe, 0);
});
test('Gastro Acid suppresses the target ability for the rest of the battle', () => {
  const s = lv(['gastro']); const before = at(s, 1).ability;
  const r = use(s, 2); assert.equal(at(r.state, 1).ability, 511); assert.notEqual(before, 511);
});
