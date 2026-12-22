// LEVEL RULES, move learning (design choice, not ROM): multi-level gains, evolution catch-up, save round trip. Invented species / moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addXp, xpForLevel, resolveMovePrompt, offerEvolutionMoves, applyEvolution, offerEvolutionMovesFor, parseLearnsets, encodeSave, decodeSave, newRun, pickStarter, pickWarrior } from '../src/index.ts';
import type { LevelProgress, SpeciesDesign, Learnset } from '../src/index.ts';

const mk = (index: number, dex: number): SpeciesDesign => ({ index, dex, base: { hp: 60, atk: 60, spa: 60, def: 60, sdf: 60, spe: 60 } });
const design: Record<number, SpeciesDesign> = { 0: mk(0, 10), 1: mk(1, 11), 2: mk(2, 12) };
const ls = parseLearnsets({ data: [
  { dex: 10, level: [{ lv: 1, move: 'a1' }, { lv: 5, move: 'a5' }, { lv: 6, move: 'a6' }, { lv: 7, move: 'a7' }, { lv: 9, move: 'shared9' }] },
  { dex: 11, level: [{ lv: 1, move: 'a1' }, { lv: 5, move: 'a5' }, { lv: 9, move: 'shared9' }, { lv: 12, move: 'b12' }, { lv: 14, move: 'b14' }, { lv: 15, move: 'b15' }, { lv: 30, move: 'b30' }] },
  { dex: 12, level: [{ lv: 1, move: 'a1' }, { lv: 12, move: 'b12' }, { lv: 14, move: 'c14' }] },
] });
const ctx = { data: { design }, learnsets: ls };
const unit = (level: number, moves: (string | null)[], extra: Partial<LevelProgress> = {}): LevelProgress => ({ species: 0, bonus: [15, 15, 15, 15], level, xp: xpForLevel(level), moves: [...moves, null, null, null, null].slice(0, 4), ...extra });
const pend = (u: LevelProgress) => (u.pendingMoves ?? []).map((p) => p.move);

test('PART 1: 3 levels in one addXp with a full moveset queue every move of (old, new], in order, nothing lost', () => {
  const u = unit(4, ['x1', 'x2', 'x3', 'x4']);
  const r = addXp(u, xpForLevel(10) - u.xp, ctx);
  assert.equal(u.level, 10); assert.equal(r.gained, 6);
  assert.deepEqual(pend(u), ['a5', 'a6', 'a7', 'shared9']);
  assert.deepEqual(r.events.flatMap((e) => e.prompts), ['a5', 'a6', 'a7', 'shared9']);
});
test('PART 1: free slots learn at once, the rest queue; known moves and moves already pending are skipped; a second gain does not duplicate', () => {
  const u = unit(4, ['a6', 'x2', 'x3']);   // one free slot, knows a6
  addXp(u, xpForLevel(8) - u.xp, ctx);
  assert.deepEqual(u.moves, ['a6', 'x2', 'x3', 'a5']); assert.deepEqual(pend(u), ['a7']);
  addXp(u, xpForLevel(10) - u.xp, ctx);
  assert.deepEqual(pend(u), ['a7', 'shared9']);
});
test('PART 1: XP carrying over two thresholds (one huge pot) and the level cap give the same set as level by level', () => {
  const a = unit(4, ['x1', 'x2', 'x3', 'x4']), b = unit(4, ['x1', 'x2', 'x3', 'x4']);
  addXp(a, 5000000, ctx);
  for (let l = 5; l <= 100; l++) addXp(b, xpForLevel(l) - b.xp, ctx);
  assert.deepEqual(pend(a), pend(b)); assert.equal(a.level, 100);
});
test('PART 1: several units level in one battle, each keeps its own queue and resolving one does not touch the other', () => {
  const a = unit(4, ['x1', 'x2', 'x3', 'x4']), b = unit(4, ['y1', 'y2', 'y3', 'y4']);
  addXp(a, xpForLevel(7) - a.xp, ctx); addXp(b, xpForLevel(6) - b.xp, ctx);
  assert.deepEqual(pend(a), ['a5', 'a6', 'a7']); assert.deepEqual(pend(b), ['a5', 'a6']);
  assert.equal(resolveMovePrompt(a, 'a5', 0), true); assert.deepEqual(pend(a), ['a6', 'a7']); assert.deepEqual(pend(b), ['a5', 'a6']);
  assert.equal(resolveMovePrompt(a, 'a6', null), true); assert.equal(resolveMovePrompt(a, 'a7', 1), true); assert.equal(a.pendingMoves, undefined);
  assert.equal(a.moves[0], 'a5'); assert.equal(a.moves[1], 'a7'); assert.deepEqual(a.forgotten, ['x1', 'x2']);
});

test('PART 2: evolution queues the new line moves <= level that the pre-evolution list did not give; shared / old-list moves are not re-offered', () => {
  const u = unit(15, ['x1', 'x2', 'x3', 'x4'], { species: 1 });
  const r = offerEvolutionMoves(u, ls[11], ls[10]);
  assert.deepEqual(r.queued, ['b12', 'b14', 'b15']);   // not shared9 / a5 / a1 (old list <= 15), not b30 (> level)
  assert.deepEqual(pend(u), ['b12', 'b14', 'b15']);
});
test('PART 2: evolution at a high level queues the whole stretch, ordered by learn level; free slots learn at once', () => {
  const u = unit(40, ['a1', 'b12', null, null], { species: 1 });
  const r = offerEvolutionMoves(u, ls[11], ls[10]);
  assert.deepEqual(r.learned, ['b14', 'b15']); assert.deepEqual(r.queued, ['b30']); assert.deepEqual(u.moves, ['a1', 'b12', 'b14', 'b15']);
});
test('PART 2: declined / forgotten moves are not re-offered, known and already pending ones are not duplicated, running it twice adds nothing', () => {
  const u = unit(15, ['x1', 'x2', 'x3', 'x4'], { species: 1, forgotten: ['b12'], pendingMoves: [{ move: 'b14', lv: 14 }] });
  offerEvolutionMoves(u, ls[11], ls[10]);
  assert.deepEqual(pend(u), ['b14', 'b15']);
  offerEvolutionMoves(u, ls[11], ls[10]); assert.deepEqual(pend(u), ['b14', 'b15']);
});
test('PART 2: multi-evolution chain 0 -> 1 -> 2 queues for each step; no level data or no learnset is a no-op', () => {
  const u = unit(15, ['x1', 'x2', 'x3', 'x4'], { species: 0 });
  assert.deepEqual(offerEvolutionMoves(u, ls[11], ls[10]).queued, ['b12', 'b14', 'b15']);
  assert.deepEqual(offerEvolutionMoves(u, ls[12], ls[11]).queued, ['c14']);   // b12 pending already / on the old list; c14 is new
  assert.deepEqual(offerEvolutionMoves(u, undefined, ls[11]), { learned: [], queued: [] });
  assert.deepEqual(offerEvolutionMovesFor({ species: [], warlords: [], items: [] } as any, u as any, 0), { learned: [], queued: [] });
});
test('PART 2: applyEvolution (levels run) queues the catch-up moves on the unit', () => {
  const data: any = { levels: { design, learnsets: ls, evolutions: [] } };
  const u: any = { uid: 5, species: 0, level: 15, xp: xpForLevel(15), moves: ['x1', 'x2', 'x3', 'x4'] };
  const run: any = { levels: true, army: [u], evolutions: [{ uid: 5, from: 0, to: 1, why: ['level'] }] };
  applyEvolution(run, data, 5);
  assert.equal(u.species, 1); assert.deepEqual(pend(u), ['b12', 'b14', 'b15']);
});
