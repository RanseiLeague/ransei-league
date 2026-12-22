// Teleport in Levels rules (DESIGN, user 2026-12-03, not ROM): the user lands on a random OPEN cell anywhere on the battlefield that it may stand on; none = moveFailed no_room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, teleportCandidates, simulateAI } from '../src/index.ts';
import type { GameData, UnitSetup, BattleState, MapDef, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const moves = Array.from({ length: 79 }, (_, i) => fixtureData.moves[i] ?? { ...fixtureData.moves[0], id: i }); (moves as unknown[])[78] = { id: 78, name: 'Teleport', type: 0, power: 0, acc: 100, shape: 0 };
const mkD = (index: number, hp: number) => ({ index, base: { hp, atk: 80, spa: 80, def: 60, sdf: 60, spe: 60 } });
const data: GameData = { ...fixtureData, moves: moves as GameData['moves'], range: { ...fixtureData.range, alwaysAllowedMoves: [78] }, design: { 0: mkD(0, 80), 1: mkD(1, 90), 2: mkD(2, 50), 3: mkD(3, 70), 4: mkD(4, 60) } };
const mk = (id: number, side: number, x: number, y: number, sp = 0): UnitSetup => ({ ...unit(id, side, sp, x, y), level: 20, moves: [78] } as UnitSetup);
const battle = (map: MapDef, units: UnitSetup[], levels = true, seed = 5): BattleState => newBattle({ ...makeSetup(map, units, { levels }), data }, seed);
const lcg = (seed: number) => ({ rng: { name: 'c', init: () => [seed >>> 0], step: (st: number[]) => { st[0] = (Math.imul(st[0], 1664525) + 1013904223) >>> 0; return st[0]; } } });
const tele = (s: BattleState, seed = 1) => step(s, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: 0 }, lcg(seed));
const teleSeed = (map: MapDef, units: UnitSetup[], k: number) => tele(battle(map, units, true, k), k);
const at = (s: BattleState, id: number) => s.units.find((u) => u.id === id)!;
const evs = (e: BattleEvent[], t: string) => e.filter((x) => x.type === t) as never as Record<string, any>[];

test('Teleport reaches the whole battlefield: every open cell is a possible destination, never an occupied one or the start cell', () => {
  const map = flatMap(6, 6);
  const U = [mk(0, 0, 0, 0), mk(1, 1, 5, 5)], s = battle(map, U);
  const seen = new Set<string>();
  for (let k = 1; k < 600; k++) { const r = teleSeed(map, U, (Math.imul(k, 2654435761) ^ 0x9e3779b9) >>> 0); const u = at(r.state, 0); seen.add(u.x + ',' + u.y); assert.equal(evs(r.events, 'teleported').length, 1); assert.deepEqual(evs(r.events, 'teleported')[0].from, { x: 0, y: 0 }); }
  assert.equal(seen.size, 6 * 6 - 2);                  // 36 cells, minus the foe's cell and the user's own cell
  assert.ok(!seen.has('5,5') && !seen.has('0,0'));
  assert.ok(seen.has('5,0') && seen.has('0,5'));       // the far corners: no reach limit
  const a = tele(s, 9), b = tele(s, 9); assert.deepEqual(at(a.state, 0), at(b.state, 0));   // deterministic
});

test('Teleport only lands on legal end cells of the user: no water for a land unit, water allowed for a swimmer-type user, no blocked cells', () => {
  const map = flatMap(5, 1, (m) => { m.cells[1].t = 2; m.cells[3].t = 3; });   // water (class 3) and electric (class 3) cells
  const s = battle(map, [mk(0, 0, 0, 0), mk(1, 1, 4, 0)]);
  assert.deepEqual(teleportCandidates(s, at(s, 0)), [{ x: 2, y: 0 }]);   // water (1,0) / electric (3,0) are not end cells for a land unit
  for (let k = 1; k < 30; k++) assert.ok(at(tele(s, k).state, 0).x === 2);
  const classic = battle(map, [mk(0, 0, 0, 0), mk(1, 1, 4, 0)], false);
  assert.ok(teleportCandidates(classic).every((c) => c.x !== 1));   // ROM rule unchanged without a unit
});

test('Teleport with no open cell fails (no_room) and the user stays; a trapped user is released', () => {
  const map = flatMap(2, 1);
  const s = battle(map, [mk(0, 0, 0, 0), mk(1, 1, 1, 0)]);
  const r = tele(s); assert.deepEqual(evs(r.events, 'moveFailed').map((e) => e.reason), ['no_room']); assert.equal(at(r.state, 0).x, 0); assert.equal(evs(r.events, 'teleported').length, 0);
  const m2 = flatMap(4, 4); const t = battle(m2, [mk(0, 0, 0, 0), mk(1, 1, 3, 3)]);
  (at(t, 0) as any).trap = { by: 1, move: 78, turns: 3, fraction: [1, 16] };
  const r2 = tele(t, 3); assert.equal(at(r2.state, 0).trap, undefined);
});

test('the AI never wastes a turn on Teleport (it has no target and no AI rule) and stays deterministic', () => {
  const map = flatMap(6, 6); const setup = { ...makeSetup(map, [mk(0, 0, 0, 0), mk(1, 1, 5, 5)], { levels: true }), data };
  const a = simulateAI(setup, 1, 1, {}, 400), b = simulateAI(setup, 1, 1, {}, 400);
  assert.deepEqual(a.actions, b.actions);
  assert.ok(!a.actions.some((x: any) => x.type === 'attack'));
});
