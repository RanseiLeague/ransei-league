// Knockback push cells: in the damage loop, reach mode 3 / 4, applied by...
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameData, BattleState, Unit } from '../src/index.ts';
import { newBattle, step, pushCell, reachSet } from '../src/index.ts';
import { fixtureData, flatMap, makeSetup, unit } from './fixture.ts';

// Invented moves hitting the cell in front (fixture shape 0): a push move (movement 2, land 1), a Dragon Tail-like one (+ effect 20), and an ordinary one (movement 3).
const moves = [...fixtureData.moves,
  { id: 5, name: 'Shove', type: 0, power: 10, acc: 100, shape: 0, movement: 2, land: 1 },
  { id: 6, name: 'Tail', type: 0, power: 10, acc: 100, shape: 0, movement: 2, land: 1, effects: [{ id: 20, chance: 0 }] },
  { id: 7, name: 'Tap', type: 0, power: 10, acc: 100, shape: 0, movement: 3, land: 0 },
];
const species = [...fixtureData.species, ...[5, 6, 7].map((m) => ({ ...fixtureData.species[0], id: m, name: 'S' + m, move: m, mov: 3 }))];
const D: GameData = { ...fixtureData, realMovement: true, moves, species };

// attacker 0 (army 0) on (4,6) facing north; others [id, side, x, y]
function battle(sp: number, others: [number, number, number, number][], edit?: (cells: { h: number; t: number; g?: number; e?: number[] }[]) => void): BattleState {
  const map = flatMap(9, 9, edit ? (m) => edit(m.cells) : undefined);
  const s = makeSetup(map, [unit(0, 0, sp, 4, 6), ...others.map(([id, side, x, y]) => unit(id, side, 0, x, y))]);
  return newBattle({ ...s, data: D }, 1);
}
const U = (s: BattleState, id: number): Unit => s.units.find((v) => v.id === id)!;
const push = (s: BattleState, id = 1) => pushCell(s, s.units[0], U(s, id), 0);

test('push move: the target goes `land` cells along the attack facing; none for an ordinary move', () => {
  assert.deepEqual(push(battle(5, [[1, 1, 4, 5]])), { to: { x: 4, y: 4 } });
  assert.equal(push(battle(7, [[1, 1, 4, 5]])), null);
  const e = battle(5, [[1, 1, 5, 6]]);
  assert.deepEqual(pushCell(e, e.units[0], U(e, 1), 1), { to: { x: 6, y: 6 } });
});

test('push: blocked by any unit on the cell, a cell the target may not stand on, the board edge, or flag +0xC bit 0', () => {
  assert.equal(push(battle(5, [[1, 1, 4, 5], [2, 0, 4, 4]])), null);
  assert.equal(push(battle(5, [[1, 1, 4, 5], [2, 1, 4, 4]])), null);
  assert.equal(push(battle(5, [[1, 1, 4, 5]], (c) => { c[4 * 9 + 4].g = 2; })), null);
  const edge = battle(5, [[1, 1, 4, 0]]); edge.units[0].y = 1;
  assert.equal(push(edge), null);
  const flagged = battle(5, [[1, 1, 4, 5]]); U(flagged, 1).noStatusKill = true;
  assert.equal(push(flagged), null);
});

test('push step rule (modes 3 / 4): up at most 1.0 by the centres (rounded up), else the far edges within 0.125; any drop', () => {
  assert.ok(push(battle(5, [[1, 1, 4, 5]], (c) => { c[4 * 9 + 4].h = 100; })));
  assert.equal(push(battle(5, [[1, 1, 4, 5]], (c) => { c[4 * 9 + 4].h = 104; })), null);     // 1.04 -> 2 whole units
  assert.ok(push(battle(5, [[1, 1, 4, 5]], (c) => { c[4 * 9 + 4].h = -800; })));              // 8.0 down
  // 2.0 higher, but the source's south edge and the destination's north edge are level: allowed
  const ramp = (c: { h: number; e?: number[] }[]) => { c[5 * 9 + 4].e = [0, 0, 200, 0]; c[4 * 9 + 4].h = 200; c[4 * 9 + 4].e = [200, 200, 200, 200]; };
  assert.ok(push(battle(5, [[1, 1, 4, 5]], ramp)));
  assert.equal(push(battle(5, [[1, 1, 4, 5]], (c) => { ramp(c); c[5 * 9 + 4].e = [0, 0, 180, 0]; })), null);
});

test('Dragon Tail (effect 20, mode 4): the unit behind swaps cells with the target; no swap when it cannot reach the target\'s cell', () => {
  const s = battle(6, [[1, 1, 4, 5], [2, 1, 4, 4]]);
  assert.deepEqual(push(s), { to: { x: 4, y: 4 }, swap: 2 });
  assert.equal(push(battle(6, [[1, 1, 4, 5], [2, 1, 4, 4]], (c) => { c[5 * 9 + 4].h = 300; })), null);   // 3.0 up for the unit behind
  const held = battle(6, [[1, 1, 4, 5], [2, 1, 4, 4]]); U(held, 2).noStatusKill = true;
  assert.equal(push(held), null);
  assert.equal(reachSet(s, U(s, 1), 4).length, 5);   // range 1, occupied cells kept
});

test('ability 4 (ability 4): an ordinary move pushes 1 cell, a push move land + 1 while the cells stay in the target\'s reach', () => {
  const t = battle(7, [[1, 1, 4, 5]]); t.units[0].ability = 4;
  assert.deepEqual(push(t), { to: { x: 4, y: 4 } });
  const p = battle(5, [[1, 1, 4, 5]]); p.units[0].ability = 4;
  assert.deepEqual(push(p), { to: { x: 4, y: 3 } });
  const stop = battle(5, [[1, 1, 4, 5], [2, 0, 4, 3]]); stop.units[0].ability = 4;
  assert.deepEqual(push(stop), { to: { x: 4, y: 4 } });
});

test('push at execution: the hit target is set on its push cell after the strikes, with a displaced event (push: true)', () => {
  const r = step(battle(5, [[1, 1, 4, 5]]), { type: 'attack', unit: 0, dir: 0 });
  const t = U(r.state, 1);
  const dmg = r.events.find((x) => x.type === 'damaged') as { damage: number; hit: boolean };
  if (dmg.hit && dmg.damage > 0) {
    assert.deepEqual([t.x, t.y], [4, 4]);
    assert.deepEqual(r.events.find((x) => x.type === 'displaced'), { type: 'displaced', unit: 1, by: 0, from: { x: 4, y: 5 }, to: { x: 4, y: 4 }, push: true });
  } else assert.fail("the push move should hit (seed 1)");
  const sw = step(battle(6, [[1, 1, 4, 5], [2, 1, 4, 4]]), { type: 'attack', unit: 0, dir: 0 });
  const hit = (sw.events.find((x) => x.type === 'damaged') as { damage: number; hit: boolean });
  assert.ok(hit.hit && hit.damage > 0);
  {
    assert.deepEqual([U(sw.state, 1).x, U(sw.state, 1).y, U(sw.state, 2).x, U(sw.state, 2).y], [4, 4, 4, 5]);
  }
});
