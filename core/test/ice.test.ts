// Ice slide: ending a move on an ice cell slides the unit on in the direction of its last step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameData, BattleState } from '../src/index.ts';
import { newBattle, step, iceSlide } from '../src/index.ts';
import { fixtureData, flatMap, makeSetup, unit } from './fixture.ts';

const base = fixtureData.species[0];
const species = [...fixtureData.species, { ...base, id: 5, name: 'IceMon', types: [5], mov: 4 }, { ...base, id: 6, name: 'FlyMon', types: [9], mov: 4 }];
const terrains = [...fixtureData.terrains];
for (let i = terrains.length; i < 24; i++) terrains.push({ id: i, name: i === 23 ? 'blocked' : 'plain', blocks: i === 23, water: false });
const affinity = Array.from({ length: 10 }, () => Array.from({ length: 28 }, () => 0));
const D: GameData = { ...fixtureData, realMovement: true, species, terrains, terrainAffinity: affinity,
  typeChart: { ...fixtureData.typeChart, n: 10, code: Array.from({ length: 100 }, () => 0) } };
const ICE = 5;

// row 4 of a 9x9 flat map; ice on x in `ice`, plus `wall` cells (terrain 23 = blocked); unit 0 (species sp) on (1, 4)
function battle(sp: number, ice: number[], others: [number, number, number][] = [], wall: number[] = []): BattleState {
  const map = flatMap(9, 9, (m) => { for (const x of ice) m.cells[4 * 9 + x].t = ICE; for (const x of wall) m.cells[4 * 9 + x].t = 23; });
  const s = makeSetup(map, [unit(0, 0, sp, 1, 4), ...others.map(([id, x, y]) => unit(id, 1, 0, x, y))]);
  return newBattle({ ...s, data: D }, 1);
}
const slide = (s: BattleState, to: number) => iceSlide(s, s.units[0], { x: 1, y: 4 }, { x: to, y: 4 });

test('slides along the corridor to the first non-ice cell (that cell is entered)', () => {
  const s = battle(0, [2, 3, 4], [[1, 8, 0]]);
  assert.deepEqual(slide(s, 2), { x: 5, y: 4 });
  const r = step(s, { type: 'move', unit: 0, to: { x: 2, y: 4 } });
  assert.equal(r.state.units[0].x, 5);
  const mv = r.events.find((e) => e.type === 'moved') as { to: { x: number }; ice?: { x: number } };
  assert.equal(mv.to.x, 5); assert.equal(mv.ice?.x, 2);
});

test('stops on the last ice cell before a unit, a wall and the map edge', () => {
  assert.deepEqual(slide(battle(0, [2, 3, 4, 5], [[1, 5, 4]]), 2), { x: 4, y: 4 });      // a unit on x 5
  assert.deepEqual(slide(battle(0, [2, 3, 4], [], [5]), 2), { x: 4, y: 4 });            // blocked terrain on x 5
  assert.deepEqual(slide(battle(0, [2, 3, 4, 5, 6, 7, 8]), 2), { x: 8, y: 4 });          // map edge
});

test('a non-ice cell or an unslippery unit does not slide', () => {
  assert.deepEqual(slide(battle(0, [3, 4]), 2), { x: 2, y: 4 });
  assert.deepEqual(slide(battle(5, [2, 3, 4]), 2), { x: 2, y: 4 });                      // Ice type
  assert.deepEqual(slide(battle(6, [2, 3, 4]), 2), { x: 2, y: 4 });                      // Flying
});

test('diagonal choice and a start cell away from the unit', () => {
  const s = battle(0, [2, 3, 4]);
  assert.deepEqual(iceSlide(s, s.units[0], { x: 0, y: 3 }, { x: 2, y: 4 }), { x: 2, y: 4 });   // diagonal: stays on the chosen cell
  assert.deepEqual(iceSlide(s, s.units[0], { x: 2, y: 4 }, { x: 3, y: 4 }), { x: 5, y: 4 });   // start != unit cell: still slides from the chosen one
});
