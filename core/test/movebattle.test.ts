// MOVE PER BATTLE (design choice, not ROM; src/movebattle.ts): rule C on pooled battle-start Speed stats, stored thresholds, ROM rules untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveBands, moveForSpeed, battleMoves, newBattle, moveRange, moveRangePending, moveRecalc, setMoveReverse, step, cloneState, hashState, levelStats, ST } from '../src/index.ts';
import type { GameData, SpeciesDesign } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mv = (sp: number[]): number[] => { const b = moveBands(sp); return sp.map((s) => moveForSpeed(s, b)); };

test('1 unit = 3; 2 identical = 3 3; 3 identical = 3 3 3; near-equal pair = 3 3', () => {
  assert.deepEqual(mv([100]), [3]); assert.deepEqual(mv([80, 80]), [3, 3]); assert.deepEqual(mv([60, 60, 60]), [3, 3, 3]); assert.deepEqual(mv([80, 88]), [3, 3]);
});
test('2 units: Speed decides when the ratio reaches 1.5 (rule A step 1.5)', () => {
  assert.deepEqual(mv([50, 100]), [2, 4]); assert.deepEqual(mv([100, 50]), [4, 2]); assert.deepEqual(mv([100, 66]), [4, 2]); assert.deepEqual(mv([100, 67]), [3, 3]); assert.deepEqual(mv([90, 60]), [4, 2]);
  assert.deepEqual(mv([100, 70]), [3, 3]);
});
test('3+ units: natural breaks, ties never split, design tables', () => {
  assert.deepEqual(mv([40, 41, 90, 91]), [2, 2, 4, 4]);
  assert.deepEqual(mv([20, 22, 40, 45, 80, 85]), [2, 2, 3, 3, 4, 4]);
  assert.deepEqual(mv([40, 55, 70, 85, 100]), [2, 2, 3, 4, 4]);
  const same = mv([60, 60, 61, 100, 100, 20]); assert.equal(same[0], same[1]); assert.equal(same[3], same[4]); assert.equal(same[0], same[2]);
});
test('mean about 3 and order preserving over random pools; thresholds consistent', () => {
  let s = 12345; const R = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296; let tot = 0, n = 0;
  for (let i = 0; i < 300; i++) {
    const k = 3 + Math.floor(R() * 10), sp = Array.from({ length: k }, () => 20 + Math.floor(R() * 120)), m = mv(sp);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) if (sp[a] <= sp[b]) assert.ok(m[a] <= m[b]);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) if (sp[a] === sp[b]) assert.equal(m[a], m[b]);
    m.forEach((x) => { assert.ok(x >= 2 && x <= 4); tot += x; n++; });
  }
  assert.ok(Math.abs(tot / n - 3) < 0.15, 'mean ' + tot / n);
});
test('lopsided: slow side almost all 2, fast side almost all 4 (accepted full split)', () => {
  const [a, b] = battleMoves([[100, 105, 98, 110, 102, 99], [30, 32, 29, 31, 28, 33]]);
  assert.ok(a.every((x) => x >= 3) && b.every((x) => x === 2));
});
test('deterministic and order independent', () => {
  assert.deepEqual(moveBands([85, 20, 45, 40, 80, 22]), moveBands([20, 22, 40, 45, 80, 85]));
});

// ---- integrated in newBattle
const mk = (index: number, spe: number): SpeciesDesign => ({ index, base: { hp: 60, atk: 60, spa: 60, def: 60, sdf: 60, spe } });
const design: Record<number, SpeciesDesign> = { 0: mk(0, 30), 1: mk(1, 60), 2: mk(2, 120), 3: mk(3, 60), 4: mk(4, 60) };
const data: GameData = { ...fixtureData, design };
const lvl = (units: ReturnType<typeof unit>[], extra: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units.map((u) => ({ ...u, level: u.level ?? 30 })), extra), data }, 5);
const U = (id: number, side: number, sp: number, x: number, lv = 30) => ({ ...unit(id, side, sp, x, 0), level: lv });

test('newBattle (levels): moveBase from pooled Speed, stored cuts, moveRange reads it', () => {
  const s = lvl([U(0, 0, 0, 0), U(1, 0, 1, 1), U(2, 1, 2, 5), U(3, 1, 0, 6)]);
  const sp = s.units.map((u) => levelStats(design[u.species], u.level as number, u.bonus).spe), b = moveBands(sp);
  assert.equal(s.moveCut2, b.cut2); assert.equal(s.moveCut4, b.cut4);
  s.units.forEach((u, i) => { assert.equal(u.moveBase, moveForSpeed(sp[i], b)); assert.equal(moveRange(s, u), u.moveBase); });
  assert.ok(s.units[2].moveBase! >= s.units[1].moveBase! && s.units[1].moveBase! >= s.units[0].moveBase!);
});
test('moveMod stacks on the base Move, clamp 1..6; stages / status do not change moveBase', () => {
  const s = lvl([U(0, 0, 0, 0), U(1, 1, 2, 5)]);
  const u = s.units[0], base = u.moveBase!; u.moveMod = 2; assert.equal(moveRange(s, u), Math.min(6, base + 2)); u.moveMod = 0;
  u.stages = [6, 6, 6]; assert.equal(moveRange(s, u), base);   // no recalculation has run yet: moveRange only reads the stored base (recalculation tests below)
});
test('ROM rules: moveBase / cuts absent, moveRange = species mov', () => {
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [unit(0, 0, 0, 0, 0), unit(1, 1, 1, 5, 0)]), data }, 5);
  assert.equal(s.moveCut2, undefined); s.units.forEach((u) => { assert.equal(u.moveBase, undefined); assert.equal(moveRange(s, u), Math.max(1, Math.min(6, data.species[u.species].mov))); });
});
test('hash and clone carry moveBase / cuts / pending; a changed base changes the hash', () => {
  const s = lvl([U(0, 0, 0, 0), U(1, 0, 1, 1), U(2, 1, 2, 5)]), c = cloneState(s);
  assert.equal(hashState(s), hashState(c)); assert.equal(c.moveCut2, s.moveCut2); assert.equal(c.units[0].moveBase, s.units[0].moveBase);
  c.units[0].moveBase = c.units[0].moveBase === 2 ? 3 : 2; assert.notEqual(hashState(s), hashState(c));
});
test('same setup, same seed: identical Move (no RNG)', () => {
  const a = lvl([U(0, 0, 0, 0), U(1, 1, 2, 5), U(2, 1, 1, 6)]), b = lvl([U(0, 0, 0, 0), U(1, 1, 2, 5), U(2, 1, 1, 6)]);
  assert.deepEqual(a.units.map((u) => u.moveBase), b.units.map((u) => u.moveBase)); assert.equal(hashState(a), hashState(b));
});

// ---- recalculation after every Speed change
// side 0: A (species 0, Speed 30 base), B (species 1, 60); side 1: C (species 2, 120), D (species 3, 60). Order of Speed: A < B = D < C.
const world = () => lvl([U(0, 0, 0, 0), U(1, 0, 1, 1), U(2, 1, 2, 5), U(3, 1, 3, 6)]);
const moves = (s: ReturnType<typeof world>) => s.units.map((u) => u.moveBase);
const endTurn = (s: ReturnType<typeof world>) => step(s, { type: 'endTurn' }).state;
test('recalc: nothing changed = nothing happens; a faint alone changes nothing', () => {
  const s = world(), h = hashState(s), before = moves(s); moveRecalc(s, 0); assert.equal(hashState(s), h);
  s.units.splice(3, 1); moveRecalc(s, 0); assert.ok(s.units.every((u) => u.movePend === undefined && u.moveSpd !== undefined));   // the pool is only re-read on a Speed change: nobody moves
  assert.deepEqual(s.units.map((u) => u.moveBase), before.slice(0, 3));
  assert.ok(s.units.every((u) => u.movePend === undefined));
});
test('recalc: + Move applies at once; the teammate it pushes down waits for the END of the causing side round', () => {
  const s = world(), before = moves(s);
  s.units[0].stg = { spe: 6 };   // A (slowest) becomes the fastest of all: it rises now, the others drop a class
  moveRecalc(s, 0);
  assert.equal(s.units[0].moveBase, 4); assert.ok(s.units[0].moveBase! > before[0]!);
  const pend = s.units.filter((u) => u.movePend); assert.ok(pend.length > 0, 'someone is pushed down');
  for (const u of pend) { assert.equal(u.moveBase, before[s.units.indexOf(u)]); assert.equal(u.movePend!.by, 0); assert.ok(moveRangePending(s, u)! < moveRange(s, u)); }   // still the old Move this turn
  const e = endTurn(s);   // side 0 ends its round: its drops land, before side 1 acts
  for (const u of pend) { const m = e.units.find((x) => x.id === u.id)!; assert.equal(m.moveBase, u.movePend!.to); assert.equal(m.movePend, undefined); }
});
test('recalc: a unit slowed by the ENEMY loses Move at the end of the enemy round = on its own turn', () => {
  const s = world(), c = s.units[2], base = c.moveBase!;   // C is the fastest, Move 4; side 0 is acting
  assert.equal(base, 4);
  s.units[2].stg = { spe: -6 };   // my side (0) slows C
  moveRecalc(s, 0);
  assert.equal(s.units[2].moveBase, 4); assert.deepEqual(s.units[2].movePend, { to: s.units[2].movePend!.to, by: 0 }); assert.ok(s.units[2].movePend!.to < 4);
  const e = endTurn(s);   // end of side 0 round: C is slowed before side 1 starts
  assert.equal(e.side, 1); assert.ok(e.units[2].moveBase! < 4); assert.equal(moveRange(e, e.units[2]), e.units[2].moveBase);
});
test('recalc: paralysis and its cure move the Move too (quartered Speed; cure restores)', () => {
  const s = world(); const c = s.units[2], base = c.moveBase!;
  c.status = ST.PARALYSIS; moveRecalc(s, 0); assert.ok(c.movePend && c.movePend.to < base);
  c.status = ST.NONE; moveRecalc(s, 0); assert.equal(c.movePend, undefined); assert.equal(c.moveBase, base);   // cured before the drop landed: cancelled
  c.status = ST.PARALYSIS; moveRecalc(s, 0); const e = endTurn(s); assert.ok(e.units[2].moveBase! < base);
  const f = e.units[2]; f.status = ST.NONE; moveRecalc(e, 1); assert.equal(f.moveBase, base);   // the cure restores at once (a rise)
});
test('recalc: a pending drop is re-evaluated; it is dropped when the ranking moves back', () => {
  const s = world(), b = s.units[1], base = b.moveBase!;
  s.units[0].stg = { spe: 6 }; moveRecalc(s, 0); const was = b.movePend;
  s.units[0].stg = {}; moveRecalc(s, 0);   // the buff ends again before the round ends
  assert.equal(b.moveBase, base); assert.equal(b.movePend, undefined); assert.ok(was === undefined || was.to < base);
});
test('recalc: reverse flag (Trick Room hook) inverts the classes; rises at once, drops pending', () => {
  const s = world(), before = moves(s);
  setMoveReverse(s, true, 0);
  s.units.forEach((u, i) => { const target = u.movePend ? u.movePend.to : u.moveBase!; assert.equal(target, 6 - before[i]!); });
  const e = endTurn(s); e.units.forEach((u, i) => assert.equal(u.moveBase, 6 - before[i]!));
  setMoveReverse(e, false, 1); e.units.forEach((u, i) => assert.equal(u.movePend ? u.movePend.to : u.moveBase, before[i]));
});
test('recalc: deterministic, hashed, cloned (pending included), ROM rules untouched', () => {
  const a = world(), b = world(); for (const s of [a, b]) { s.units[0].stg = { spe: 6 }; moveRecalc(s, 0); }
  assert.equal(hashState(a), hashState(b)); assert.deepEqual(a.units.map((u) => u.movePend), b.units.map((u) => u.movePend));
  const c = cloneState(a); assert.equal(hashState(c), hashState(a));
  c.units.forEach((u) => { if (u.movePend) u.movePend.to = 9; }); assert.ok(a.units.every((u) => !u.movePend || u.movePend.to !== 9));   // no shared objects
  const h = hashState(a); a.units.find((u) => u.movePend)!.movePend!.by = 1; assert.notEqual(hashState(a), h);
  const rom = newBattle({ ...makeSetup(flatMap(8, 8), [unit(0, 0, 0, 0, 0), unit(1, 1, 1, 5, 0)]), data }, 5); rom.units[0].stg = { spe: 6 }; const e = endTurn(rom as never); assert.ok(e.units.every((u) => u.moveBase === undefined && u.movePend === undefined));
});
