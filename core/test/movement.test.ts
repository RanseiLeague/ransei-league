// Movement blocks from abilities: ability 0x57 (can-move test) and ability 0x69 (range limit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameData, BattleState } from '../src/index.ts';
import { newBattle, reachableCells, validate, legalActions, chargeAllowed, canMove, effectiveRange, ABILITY } from '../src/index.ts';
import { fixtureData, T_PLAIN, flatMap, makeSetup, unit } from './fixture.ts';

const moves = [...fixtureData.moves, { id: 5, name: 'Spin', type: 0, power: 25, acc: 100, shape: 3, movement: 0, land: 1 },
  { id: 6, name: 'Rage', type: 0, power: 25, acc: 100, shape: 0, effects: [{ id: 24, chance: 0 }] }];
const species = [...fixtureData.species, { ...fixtureData.species[0], id: 5, name: 'S5', move: 5, mov: 3 }, { ...fixtureData.species[0], id: 6, name: 'S6', move: 6, mov: 3 }];
const D: GameData = { ...fixtureData, realMovement: true, moves, species };

// unit 0 (army 0, the charge species) on (4, 6); others [id, side, x, y]
function battle(others: [number, number, number, number][], edit?: (cells: { h: number; t: number }[]) => void): BattleState {
  const map = flatMap(9, 9, edit ? (m) => edit(m.cells) : undefined);
  const s = makeSetup(map, [unit(0, 0, 5, 4, 6), ...others.map(([id, side, x, y]) => unit(id, side, 0, x, y))]);
  return newBattle({ ...s, data: D }, 1);
}
const give = (s: BattleState, id: number, ab: number): void => { s.units.find((v) => v.id === id)!.ability = ab; };

test('ability 87: an enemy with ability 0x57 orthogonally next to the unit stops it moving (no move action, no charge facing)', () => {
  const s = battle([[1, 1, 4, 5]]);
  assert.ok(reachableCells(s, 0).length > 1);
  give(s, 1, ABILITY.ABILITY_87);
  assert.equal(canMove(s, s.units[0]), false);
  assert.deepEqual(reachableCells(s, 0), []);
  assert.equal((validate(s, { type: 'move', unit: 0, to: { x: 4, y: 7 } }) as { reason: string }).reason, 'cannot_move');
  assert.equal(legalActions(s).some((a) => a.type === 'move' && a.unit === 0), false);
  assert.equal(chargeAllowed(s, s.units[0], 4, 6, 2), false);   // the charge test runs the same can-move test (reach mode 7)
});

test('ability 87: not from an ally, a diagonal enemy, an enemy over 3 height units away or one with flag +0xC bit 0', () => {
  const ally = battle([[1, 0, 4, 5], [2, 1, 0, 0]]); give(ally, 1, ABILITY.ABILITY_87);
  assert.equal(canMove(ally, ally.units[0]), true);
  const diag = battle([[1, 1, 5, 5]]); give(diag, 1, ABILITY.ABILITY_87);
  assert.equal(canMove(diag, diag.units[0]), true);
  const high = battle([[1, 1, 4, 5]], (c) => { c[5 * 9 + 4].h = 400; }); give(high, 1, ABILITY.ABILITY_87);
  assert.equal(canMove(high, high.units[0]), true);           // 4.0 above: outside -3..3
  const near = battle([[1, 1, 4, 5]], (c) => { c[5 * 9 + 4].h = 300; }); give(near, 1, ABILITY.ABILITY_87);
  assert.equal(canMove(near, near.units[0]), false);          // 3.0 above: still within
  const flagged = battle([[1, 1, 4, 5]]); give(flagged, 1, ABILITY.ABILITY_87); flagged.units[1].noStatusKill = true;
  assert.equal(canMove(flagged, flagged.units[0]), true);
});

test('ability 0x69: an adjacent enemy limits the range to 1 for movement and the charge test; ability 87 does not apply in mode 2', () => {
  const s = battle([[1, 1, 3, 6]]);
  assert.equal(effectiveRange(s, s.units[0]), 3);
  give(s, 1, ABILITY.HOLD_TO_ONE);
  assert.equal(effectiveRange(s, s.units[0]), 1);
  assert.equal(effectiveRange(s, s.units[0], 7), 1);
  assert.deepEqual(reachableCells(s, 0).map((c) => `${c.x},${c.y}`).sort(), ['4,5', '4,6', '4,7', '5,6']);
  // the 0x69 test does not skip a neighbour with flag +0xC bit 0 (tests only off-field)
  s.units[1].noStatusKill = true;
  assert.equal(effectiveRange(s, s.units[0]), 1);
  const bh = battle([[1, 1, 3, 6]]); give(bh, 1, ABILITY.ABILITY_87);
  assert.equal(canMove(bh, bh.units[0], 2), true);
});

test('can-move test order: a frozen Flame Wheel user passes in mode 7 before the ability 87 loop; asleep never moves', () => {
  const s = battle([[1, 1, 4, 5]]); give(s, 1, ABILITY.ABILITY_87);
  s.data = { ...s.data, species: s.data.species.map((p) => (p.id === 5 ? { ...p, move: 15 } : p)) };
  s.units[0].status = 7;
  assert.equal(canMove(s, s.units[0], 7), true);
  assert.equal(canMove(s, s.units[0], 1), false);
  s.units[0].status = 2;
  assert.equal(canMove(s, s.units[0], 7), false);
});

test('can-move: unit flag +0xC bit 0 blocks every mode (after the frozen Flame Wheel exit), and such a unit never blocks a step', () => {
  const s = battle([[1, 1, 4, 5]]);
  s.units[0].noStatusKill = true;
  for (const m of [1, 2, 3, 4, 7]) assert.equal(canMove(s, s.units[0], m), false);
  assert.deepEqual(reachableCells(s, 0), []);
  // an enemy with the flag on (4,5): the unit at (4,6) walks through it (Testmon, range 3)
  const t = battle([[1, 1, 4, 5]]);
  assert.equal(reachableCells(t, 0).some((c) => c.x === 4 && c.y === 4), false);
  t.units[1].noStatusKill = true;
  assert.equal(reachableCells(t, 0).some((c) => c.x === 4 && c.y === 4), true);
});

test('can-move: a running move pair timer from a unit whose move has effect 24 (Outrage / Petal Dance) blocks moving', () => {
  const s = battle([[1, 1, 0, 0]]);
  s.units[1].species = 6;
  s.units[0].relations = [{ from: 1, kind: 2, value: 1, effect: 30 }];          // a timer from a unit whose move has effect 24
  assert.equal(canMove(s, s.units[0]), false);
  s.units[0].relations = [{ from: 1, kind: 2, value: 0, effect: 30 }];          // run out
  assert.equal(canMove(s, s.units[0]), true);
  s.units[0].relations = [{ from: 1, kind: 0, value: 2 }];                       // an ability relation is not a move timer
  assert.equal(canMove(s, s.units[0]), true);
  const self = battle([[1, 1, 0, 0]]); self.units[0].species = 6;
  self.units[0].relations = [{ from: 0, kind: 2, value: 2, effect: 24 }];      // the user's own timer after its hit
  assert.equal(canMove(self, self.units[0]), false);
  assert.equal(canMove(self, self.units[0], 2), true);                         // not tested in mode 2
});

test('Lava (terrain 1, pass class 3): a Water unit cannot end or path over it, a Fire unit can; a burnt pillar (class 0) is plain ground', () => {
  const lava = (c: { h: number; t: number }[]): void => { for (let y = 0; y < 9; y++) c[y * 9 + 5].t = 1; };
  const reachX = (s: BattleState): number[] => reachableCells(s, 0).map((r) => r.x);
  const water = battle([[1, 1, 0, 0]], lava);
  water.units[0].species = 2;                                 // Water / Normal, mov 5
  assert.ok(reachX(water).length > 1);
  assert.ok(!reachX(water).some((x) => x >= 5), 'Water unit is stopped by the lava column');
  const fire = battle([[1, 1, 0, 0]], lava);
  fire.units[0].species = 1;                                  // Fire, mov 3: reaches x 5 from x 4
  assert.ok(reachX(fire).includes(5));
  const burnt = battle([[1, 1, 0, 0]], (c) => { lava(c); for (let y = 0; y < 9; y++) { c[y * 9 + 5].t = 0; } });
  burnt.units[0].species = 2;                                 // burnt pillar: terrain 27 / class 0 = plain ground (fixture has no terrain 27)
  assert.ok(reachX(burnt).includes(5));
});

test('Occupied cells are not end cells (clear pass); an ally is walked through, cells behind it stay', () => {
  const s = battle([[1, 0, 4, 5]]);                      // ally right above the unit
  const set = reachableCells(s, 0).map((c) => `${c.x},${c.y}`);
  assert.ok(!set.includes('4,5'), 'ally cell excluded');
  assert.ok(set.includes('4,4'), 'cell behind the ally reachable');
});

test('DESIGN_BLOCKED_CELLS (design choice, not ROM): the 11_01 mesh-rock cells are impassable; other map ids unaffected', async () => {
  const { mapFromGrid, DESIGN_BLOCKED_CELLS, passClass } = await import('../src/index.ts');
  const g = { w: 9, h: 9, cells: Array.from({ length: 81 }, (_, i) => ({ x: i % 9, y: Math.floor(i / 9), top: 0, terrain: T_PLAIN })) };
  const a = mapFromGrid(g, 25, undefined, '11_01'), b = mapFromGrid(g, 25, undefined, '11_00');
  for (const [x, y] of DESIGN_BLOCKED_CELLS['11_01']) { assert.equal(passClass(a.cells[y * 9 + x]), 1); assert.equal(passClass(b.cells[y * 9 + x]), 0); }
  const s = makeSetup(a, [unit(0, 0, 5, 3, 6)]);
  const st = newBattle({ ...s, data: D }, 1);
  const reach = reachableCells(st, 0).map((c: { x: number; y: number }) => `${c.x},${c.y}`);
  assert.equal(reach.includes('3,7'), false);
  assert.equal(reach.includes('2,6'), true);
});
