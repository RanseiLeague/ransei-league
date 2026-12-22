// DIFFICULTY (difficulty.ts; design choice, not ROM). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newRun, pickStarter, pickWarrior, runJumpTo, battleRequest, applyBattleResult, checksum, encodeSave, decodeSave, checkRun, serializeRun, parseRun, SAVE_VERSION, SAVE_VERSIONS_REFUSED, debugJump,
  parseEvolutionRules, parseLearnsets, playerTeam, difficultyParams, xpFactor, NOTCHES, DIFFICULTIES, dynamicSize, enemyBudget, DYNAMIC, isDifficulty, awardBattleXp,
} from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, RunLevelsData, SpeciesDesign, Difficulty } from '../src/index.ts';

function baseFixture(): RunData {
  const species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90 + s * 20, atk: 90 + s * 20, def: 90 + s * 20, spd: 90 + s * 20, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
  const warlords: RunWarlord[] = Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((_, i) => 40 + ((w * 13 + i * 17) % 61)) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  return { species, warlords, items };
}

/** 12 lines x 3 forms: form 1 evolves at level 16, form 2 at level 36 (dex = 100 + index). */
function levelsFixture(): RunData {
  const d = baseFixture();
  const design: Record<number, SpeciesDesign> = {};
  for (const s of d.species) { const f = s.id % 3; design[s.id] = { index: s.id, dex: 100 + s.id, base: { hp: 50 + 20 * f, atk: 50 + 20 * f, spa: 50 + 20 * f, def: 50 + 20 * f, sdf: 50 + 20 * f, spe: 50 + 20 * f } }; }
  const evolutions = parseEvolutionRules({ data: d.species.filter(s => s.id % 3 < 2).map(s => ({ from: 100 + s.id, to: 101 + s.id, kind: 'level', level: s.id % 3 === 0 ? 16 : 36 })) });
  const learnsets = parseLearnsets({ data: d.species.map(s => ({ dex: 100 + s.id, level: [{ lv: 1, move: 'tackle' }, { lv: 12, move: 'm12-' + s.id }, { lv: 13, move: 'm13' }, { lv: 14, move: 'm14' }, { lv: 15, move: 'm15' }], tm: [] })) });
  const levels: RunLevelsData = { design, learnsets, evolutions, damagingMoves: new Set(['tackle', 'm12', 'm13', 'm14', 'm15', ...d.species.map(s => 'm12-' + s.id)]) };
  return { ...d, levels };
}
const D = levelsFixture();
const mkArmy = (g: number, k: number, lv: number, seed = 21, diff?: Difficulty) => { const r = runJumpTo(D, seed, { gym: g, node: 0, army: Array.from({ length: k }, (_, i) => ({ species: i * 3 })) }); (r as { levels?: boolean }).levels = true; r.army.forEach((u, i) => { u.level = lv + (i % 3); }); if (diff) r.difficulty = diff; return r; };
/** Every enemy team (trainer and boss node of each stage) over a grid of stages / team sizes / levels / seeds, as JSON. */
function grid(diff?: Difficulty): string {
  const out: unknown[] = [];
  for (const g of [0, 1, 2, 3, 5, 7, 8, 11, 12]) for (const k of [1, 2, 3, 4, 5, 6]) for (const lv of [5, 20, 45, 80]) for (const seed of [21, 22, 23, 24, 25]) {
    const r = mkArmy(g, k, lv, seed, diff);
    for (const idx of [r.nodes[g].findIndex(n => n.type === 'trainer' && n.rival === undefined), r.nodes[g].length - 1]) { if (idx < 0) continue; r.node = idx; out.push(battleRequest(r, D)); }
  }
  return JSON.stringify(out);
}
// golden of the Normal enemy teams over the grid. Regenerated 2026-12-21 for a design change (enemy levels follow the army by quantile, replacing the 9.16 power budget); before: 'edd3a34bb3c9bde4' (tree at commit 254ac5d). The test still proves that an explicit 'normal' equals the default.
const GOLDEN = 'ce882d9ce3dc94e3';

test('Normal is the identity: enemy teams over 9 stages x 6 sizes x 4 levels x 5 seeds equal the pre-selector golden, with and without an explicit difficulty', () => {
  assert.equal(checksum(grid()), GOLDEN);
  assert.equal(checksum(grid('normal')), GOLDEN);
  for (const st of [0, 1, 2, 3, 7, 12]) assert.deepEqual(difficultyParams('normal', st), { budgetMult: 1, smallerPct: 25, plusPct: 0, liftPct: 0 });
  assert.equal(xpFactor('normal'), 1); assert.equal(xpFactor(undefined), 1);
});

test('notch table and ramp: Easy / Hard effects are halved before Gym 4 and the ceiling lift starts at Gym 4', () => {
  assert.deepEqual(DIFFICULTIES, ['easy', 'normal', 'hard']);
  assert.deepEqual(difficultyParams('easy', 5), { budgetMult: 0.8, smallerPct: 50, plusPct: 0, liftPct: 0 });
  assert.deepEqual(difficultyParams('hard', 5), { budgetMult: 1.2, smallerPct: 0, plusPct: 30, liftPct: 100 });
  const e = difficultyParams('easy', 1), h = difficultyParams('hard', 1);
  assert.ok(Math.abs(e.budgetMult - 0.9) < 1e-9 && e.smallerPct === 38 && Math.abs(h.budgetMult - 1.1) < 1e-9 && h.smallerPct === 13 && h.plusPct === 15 && h.liftPct === 0);
  assert.equal(difficultyParams('hard', 3).liftPct, 100); assert.equal(difficultyParams('hard', 2).liftPct, 0);
  assert.equal(xpFactor('easy'), 1.15); assert.equal(xpFactor('hard'), 0.85);
  assert.ok(isDifficulty('easy') && !isDifficulty('EASY') && !isDifficulty(1));
});

test('team size per notch (same draw, never above 6, the rival never +1, Easy and Normal never +1)', () => {
  const sizes = (kind: 'trainer' | 'gym' | 'elite' | 'champion' | 'rival', N: number, d: Difficulty, st: number) => Array.from({ length: 100 }, (_, roll) => dynamicSize(N, kind, roll, st, d));
  const cnt = (a: number[], v: number) => a.filter(x => x === v).length;
  // trainers, N = 4, full effect (Gym 4+)
  assert.deepEqual([cnt(sizes('trainer', 4, 'easy', 5), 3), cnt(sizes('trainer', 4, 'easy', 5), 4), cnt(sizes('trainer', 4, 'easy', 5), 5)], [50, 50, 0]);
  assert.deepEqual([cnt(sizes('trainer', 4, 'normal', 5), 3), cnt(sizes('trainer', 4, 'normal', 5), 4), cnt(sizes('trainer', 4, 'normal', 5), 5)], [25, 75, 0]);
  assert.deepEqual([cnt(sizes('trainer', 4, 'hard', 5), 3), cnt(sizes('trainer', 4, 'hard', 5), 4), cnt(sizes('trainer', 4, 'hard', 5), 5)], [0, 70, 30]);
  assert.equal(Math.max(...sizes('trainer', 6, 'hard', 5)), 6);
  // bosses: Gym / Elite ceiling 5 (Easy, Normal); Hard lifts it to 6 from Gym 4 on, and not before
  for (const k of ['gym', 'elite'] as const) {
    assert.equal(Math.max(...sizes(k, 6, 'normal', 5)), 5); assert.equal(Math.max(...sizes(k, 6, 'easy', 5)), 5);
    assert.deepEqual(new Set(sizes(k, 6, 'hard', 5)), new Set([6])); assert.equal(Math.max(...sizes(k, 6, 'hard', 2)), 5);
    assert.deepEqual(new Set(sizes(k, 4, 'normal', 5)), new Set([4])); assert.ok(cnt(sizes(k, 4, 'hard', 5), 5) === 30 && cnt(sizes(k, 4, 'hard', 5), 4) === 70);
  }
  assert.deepEqual(new Set(sizes('champion', 6, 'hard', 12)), new Set([6]));
  for (const d of DIFFICULTIES) assert.deepEqual(new Set(sizes('rival', 5, d, 12)), new Set([5]));
});

test('Easy has a smaller enemy budget, Hard a bigger one; the early stages get half the effect; deterministic', () => {
  const r = mkArmy(5, 4, 40), pt = playerTeam(r.army, D.levels!);
  const b = (d: Difficulty, st: number) => enemyBudget(pt, 4, 'gym', st, d);
  assert.equal(b('normal', 5), enemyBudget(pt, 4, 'gym', 5));
  assert.ok(Math.abs(b('easy', 5) / b('normal', 5) - 0.8) < 1e-9 && Math.abs(b('hard', 5) / b('normal', 5) - 1.2) < 1e-9);
  assert.ok(Math.abs(b('easy', 1) / b('normal', 1) - 0.9) < 1e-9 && Math.abs(b('hard', 1) / b('normal', 1) - 1.1) < 1e-9);
  for (const d of DIFFICULTIES) assert.equal(grid(d), grid(d));
  // levels: on average Easy teams sit below Hard teams at the same army / stage
  const mean = (d: Difficulty) => { const q = JSON.parse(grid(d)) as { enemy: { level: number }[] }[]; return q.reduce((a, x) => a + x.enemy.reduce((s, e) => s + e.level, 0) / x.enemy.length, 0) / q.length; };
  assert.ok(mean('easy') < mean('normal') && mean('normal') < mean('hard'), `${mean('easy')} ${mean('normal')} ${mean('hard')}`);
});

test('difficulty never moves the route, the leader draws or the starter triple (own streams)', () => {
  const a = newRun(D, 77, [], { levels: true, difficulty: 'easy' }), b = newRun(D, 77, [], { levels: true, difficulty: 'hard' }), c = newRun(D, 77, [], { levels: true });
  assert.equal(c.difficulty, 'normal');
  for (const r of [a, b]) { assert.equal(JSON.stringify(r.nodes), JSON.stringify(c.nodes)); assert.deepEqual(r.start, c.start); assert.deepEqual(r.world, c.world); }
  assert.throws(() => newRun(D, 1, [], { levels: true, difficulty: 'nightmare' as Difficulty }), /bad difficulty/);
  assert.equal(newRun(D, 1, [], { levels: false }).difficulty, undefined);
});

test('XP: Hard pays x0.85, Easy x1.15, Normal exactly today', () => {
  const base = mkArmy(5, 3, 30, 21); base.node = base.nodes[5].length - 1; const q = battleRequest(base, D);   // ONE request: only the payout differs
  const xpOf = (d?: Difficulty) => { const r = mkArmy(5, 3, 30, 21, d); r.node = base.node; awardBattleXp(r, D, q, { won: true, fielded: r.army.map(u => u.uid) } as never, { next: () => 0 } as never); return r.army.reduce((a, u) => a + (u.xp ?? 0), 0); };
  const n = xpOf('normal'); assert.equal(xpOf(), n);
  assert.ok(xpOf('hard') < n * 0.9 && xpOf('hard') > n * 0.8 && xpOf('easy') > n * 1.1 && xpOf('easy') < n * 1.2, `${xpOf('easy')} ${n} ${xpOf('hard')}`);
});

test('save round trip, validation, version 12, old versions refused, debug jump keeps the difficulty', () => {
  assert.equal(SAVE_VERSION, 13); assert.ok(SAVE_VERSIONS_REFUSED.includes(12));
  for (const d of DIFFICULTIES) {
    const r = newRun(D, 5, [], { levels: true, difficulty: d }); pickStarter(r, D, 0); pickWarrior(r, D, 0);
    assert.equal(checkRun(r), null); assert.equal(parseRun(serializeRun(r)).difficulty, d);
    const dec = decodeSave(encodeSave(r, { screen: 'map' })); assert.ok(dec.ok && dec.save.run.difficulty === d && dec.save.v === 13);
    const o = JSON.parse(encodeSave(r, { screen: 'map' })); o.v = 10; const old = decodeSave(JSON.stringify(o)); assert.ok(!old.ok && old.reason === 'version');
    assert.equal(debugJump(r, D, { stage: 4 }).difficulty, d);
  }
  const bad = newRun(D, 5, [], { levels: true }); (bad as { difficulty?: unknown }).difficulty = 'nope'; assert.equal(checkRun(bad), 'bad difficulty');
  const none = newRun(D, 5, [], { levels: true }); delete none.difficulty; assert.equal(checkRun(none), null);   // absent = Normal
});
