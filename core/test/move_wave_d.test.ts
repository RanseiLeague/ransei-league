// DESIGN wave D (design choice, not ROM): Revenge, Fusion Bolt / Flare. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, powerByPower } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe: 60 } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, category: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category, power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, {}),
  row('revenge', 'physical', 60, { side_effects: [{ kind: 'power_by', by: 'user_damaged', mult: 2 }] }),
  row('bolt', 'physical', 60, { side_effects: [{ kind: 'power_by', by: 'fusion', group: 'bolt', mult: 2 }] }),
  row('flare', 'special', 60, { side_effects: [{ kind: 'power_by', by: 'fusion', group: 'flare', mult: 2 }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const u0 = (move: string): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: [move] });
const foe = (move = 'plain'): UnitSetup => ({ ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: [move] });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const END = { type: 'endTurn' } as const;
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;

test('rows parse', () => {
  assert.deepEqual(data.moves[K.revenge].fx!.powerBy, { by: 'user_damaged', mult: 2 });
  assert.deepEqual(data.moves[K.bolt].fx!.powerBy, { by: 'fusion', group: 'bolt', mult: 2 });
});
test('Revenge: doubles after the user was damaged by an enemy, the flag ends with its own phase', () => {
  const s = lv([u0('revenge'), foe()]); const a = at(s, 0), d = at(s, 1), mv = data.moves[K.revenge];
  assert.equal(powerByPower(s, mv, a, d, 60), 60); a.hurt = true; assert.equal(powerByPower(s, mv, a, d, 60), 120);
  const r = step(lv([u0('plain'), foe()]), south, R0); assert.equal(at(r.state, 1).hurt, true);   // the enemy was hit -> flagged
  const t = step(step(r.state, END, R0).state, END, R0); assert.equal(at(t.state, 1).hurt, undefined);   // its own phase ended
});
test('Fusion Bolt / Flare: doubles only if the other was used in the same round', () => {
  const s = lv([u0('bolt'), foe()]); const a = at(s, 0), d = at(s, 1), mv = data.moves[K.bolt], fl = data.moves[K.flare];
  assert.equal(powerByPower(s, mv, a, d, 60), 60);
  s.fusion = { flare: s.turn }; assert.equal(powerByPower(s, mv, a, d, 60), 120); assert.equal(powerByPower(s, fl, a, d, 60), 60);
  s.fusion = { flare: s.turn - 1 }; assert.equal(powerByPower(s, mv, a, d, 60), 60);
  const r = step(lv([u0('flare'), foe('bolt')]), south, R0); assert.equal(r.state.fusion!.flare, r.state.turn);
});
