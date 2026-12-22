// threatRange: move cells = reachableCells minus origin; attack cells = union of the move's area from every reachable cell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, reachableCells, attackCells, threatRange } from '../src/index.ts';
import { fixtureData, flatMap, makeSetup, unit } from './fixture.ts';

test('threatRange covers the walk set and the union of attack areas', () => {
  const s = newBattle({ ...makeSetup(flatMap(9, 9), [unit(0, 0, 0, 4, 4), unit(1, 1, 0, 1, 1)]), data: fixtureData }, 1);
  const t = threatRange(s, 1), reach = reachableCells(s, 1).filter((c) => c.x !== 1 || c.y !== 1);
  assert.equal(t.move.length, reach.length);
  const u = s.units.find((v) => v.id === 1)!;
  const here = new Set(attackCells(s, u, u.x, u.y, u.dir).map((p) => p.x + ',' + p.y));
  const all = new Set(t.attack.map((p) => p.x + ',' + p.y));
  assert.equal(all.size, t.attack.length);
  for (const k of here) assert.ok(all.has(k));
  assert.ok(t.attack.length > here.size);
});

// LEVELS (design choice, not ROM): threat = union over ALL usable moves, not only the active one.
import { resolveLevelsConfig } from '../src/index.ts';
import type { GameData, SpeciesDesign } from '../src/index.ts';
const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 60, sdf: 60, spe: 60 } });
const ldata: GameData = { ...fixtureData, design: { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) }, moveKeys: { tackle: 0, zap: 1, sweep: 2, bolt: 3, blast: 4 } };
const lvl = (moves: (number | string)[], extra: object = {}) => newBattle({ ...makeSetup(flatMap(15, 15), [{ ...unit(0, 0, 0, 1, 1), level: 50 }, { ...unit(1, 1, 1, 7, 7), level: 50, moves }], { levels: true, ...extra }), data: ldata }, 5);
const keys = (a: { x: number; y: number }[]) => new Set(a.map((p) => p.x + ',' + p.y));
const only = (s: ReturnType<typeof lvl>, id: number, m: number) => { const u = s.units.find((v) => v.id === id)!; const prev = u.moves; u.moves = [m, null, null, null]; u.moveId = m; const t = threatRange(s, id); u.moves = prev; return t; };

test('levels: threat is the union of every move slot (melee + long range), red extends beyond the active move alone', () => {
  const s = lvl([0, 3]);                                   // 0 adjacent, 3 two cells away (see multimove tests)
  const t = threatRange(s, 1), a = keys(only(s, 1, 0).attack), b = keys(only(s, 1, 3).attack), all = keys(t.attack);
  assert.ok(b.size > 0 && a.size > 0);
  for (const k of a) assert.ok(all.has(k));
  for (const k of b) assert.ok(all.has(k));
  assert.ok(all.size > a.size);                            // the second slot adds cells
});

test('levels: a first slot with nothing to aim does not hide the other slots; empty slots are ignored', () => {
  const s = lvl([3]);
  s.units[1].moves = [null, 3, null, null];                // active move empty, usable move in slot 1
  assert.ok(threatRange(s, 1).attack.length > 0);
  assert.deepEqual(keys(threatRange(s, 1).attack), keys(only(s, 1, 3).attack));
});

test('levels: an immobile unit (stuck at its cell) still threatens its moves\' areas; the cells are the move areas from its own cell', () => {
  const s = lvl([0, 3]);
  const u = s.units[1]; u.hasMoved = true;
  const t = threatRange(s, 1);
  assert.ok(t.attack.length > 0);
});
