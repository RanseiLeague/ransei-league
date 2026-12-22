// Teleport distribution (Levels rules, DESIGN): over many seeds the landing cell is uniform over every open legal cell, with the game's own RNG (mathRand), not a test LCG.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, teleportCandidates } from '../src/index.ts';
import type { GameData, UnitSetup, BattleState, MapDef } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const moves = Array.from({ length: 79 }, (_, i) => fixtureData.moves[i] ?? { ...fixtureData.moves[0], id: i }); (moves as unknown[])[78] = { id: 78, name: 'Teleport', type: 0, power: 0, acc: 100, shape: 0 };
const mkD = (index: number, hp: number) => ({ index, base: { hp, atk: 80, spa: 80, def: 60, sdf: 60, spe: 60 } });
const data: GameData = { ...fixtureData, moves: moves as GameData['moves'], range: { ...fixtureData.range, alwaysAllowedMoves: [78] }, design: { 0: mkD(0, 80), 1: mkD(1, 90), 2: mkD(2, 50), 3: mkD(3, 70), 4: mkD(4, 60) } };
const mk = (id: number, side: number, x: number, y: number): UnitSetup => ({ ...unit(id, side, 0, x, y), level: 20, moves: [78] } as UnitSetup);
const run = (map: MapDef, units: UnitSetup[], seed: number): BattleState => {
  const s = newBattle({ ...makeSetup(map, units, { levels: true }), data }, seed);
  return step(s, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: 0 }).state;
};
const boards: [string, MapDef, UnitSetup[]][] = [
  ['9x9', flatMap(9, 9), [mk(0, 0, 4, 4), mk(1, 1, 8, 8)]],
  ['11x11 corner', flatMap(11, 11), [mk(0, 0, 0, 0), mk(1, 1, 10, 10)]],
  ['8x8 water+height', flatMap(8, 8, (m) => { for (let i = 0; i < m.cells.length; i++) { const x = i % 8, y = (i / 8) | 0; if (x === 3 && y < 6) m.cells[i].t = 2; if (x >= 5 && y >= 5) m.cells[i].h = 4; } }), [mk(0, 0, 1, 1), mk(1, 1, 7, 0)]],
];
for (const [name, map, units] of boards) test(`Teleport distribution ${name}`, () => {
  const s0 = newBattle({ ...makeSetup(map, units, { levels: true }), data }, 1);
  const u0 = s0.units.find((u) => u.id === 0)!;
  const cand = teleportCandidates(s0, u0), keys = new Set(cand.map((c) => c.x + ',' + c.y));
  const N = 200, seen = new Map<string, number>(), dist: number[] = [];
  for (let k = 1; k <= N; k++) { const u = run(map, units, k).units.find((v) => v.id === 0)!; const key = u.x + ',' + u.y; assert.ok(keys.has(key), 'illegal ' + key); seen.set(key, (seen.get(key) ?? 0) + 1); dist.push(Math.abs(u.x - u0.x) + Math.abs(u.y - u0.y)); }
  const mean = dist.reduce((a, b) => a + b, 0) / N, expMean = cand.reduce((a, c) => a + Math.abs(c.x - u0.x) + Math.abs(c.y - u0.y), 0) / cand.length;
  console.log(name, 'candidates', cand.length, 'covered', seen.size, 'max dist', Math.max(...dist), 'mean', mean.toFixed(2), 'uniform mean', expMean.toFixed(2));
  assert.ok(Math.abs(mean - expMean) < expMean * 0.15, 'mean distance biased');
});

test('Teleport is uniform over cells: 3000 seeds on an open 9x9, chi-square per cell within bounds, far cells as likely as near ones', () => {
  const [, map, units] = boards[0];
  const s0 = newBattle({ ...makeSetup(map, units, { levels: true }), data }, 1);
  const cand = teleportCandidates(s0, s0.units.find((u) => u.id === 0)!), N = 3000, hits = new Map<string, number>();
  for (let k = 1; k <= N; k++) { const u = run(map, units, (Math.imul(k, 2654435761) ^ 0x9e3779b9) >>> 0).units.find((v) => v.id === 0)!; hits.set(u.x + ',' + u.y, (hits.get(u.x + ',' + u.y) ?? 0) + 1); }
  const e = N / cand.length; let chi = 0; for (const c of cand) chi += ((hits.get(c.x + ',' + c.y) ?? 0) - e) ** 2 / e;
  assert.ok(chi < cand.length - 1 + 5 * Math.sqrt(2 * (cand.length - 1)), 'chi-square ' + chi.toFixed(1));   // ~ df + 5 sigma
  const near = cand.filter((c) => Math.abs(c.x - 4) + Math.abs(c.y - 4) <= 3), far = cand.filter((c) => Math.abs(c.x - 4) + Math.abs(c.y - 4) > 3);
  const share = (l: typeof cand) => l.reduce((a, c) => a + (hits.get(c.x + ',' + c.y) ?? 0), 0) / N;
  assert.ok(Math.abs(share(near) - near.length / cand.length) < 0.04 && Math.abs(share(far) - far.length / cand.length) < 0.04);
});
