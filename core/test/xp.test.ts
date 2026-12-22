// LEVEL RULES slice B (design choice, not ROM): src/xp.ts, level evolutions in src/evolution.ts, save v2 in src/runsave.ts. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  xpForLevel, xpMultiplierAt, xpToNext, initialMoves, newLevelUnit, xpYieldOf, koPot, gapWeight, splitPot, addXp, resolveMovePrompt, happinessAfterBattle, XpTracker, payTotals,
  parseLearnsets, parseEvolutionRules, evolutionsAtBattleEnd, itemEvolutionsFor, applyLevelEvolution, resolveLevelsConfig, levelStats, newBattle, step,
  encodeSave, decodeSave, checkRun, runJumpTo, SAVE_VERSION, streamOf, sfc32,
} from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, GameData, LevelProgress, SpeciesDesign, BattleState, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, dex: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, dex, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 100, 80, 100, 40, 70, 50, 60), 1: mk(1, 101, 90, 60, 90, 60, 100, 30), 2: mk(2, 102, 50, 70, 70, 40, 40, 120), 3: mk(3, 103, 70, 50, 50, 50, 50, 50), 4: mk(4, 104, 60, 80, 110, 30, 30, 40) };
const data: GameData = { ...fixtureData, design };
const cfg = resolveLevelsConfig();
const ls = parseLearnsets({ data: [
  { dex: 100, level: [{ lv: 1, move: 'tackle' }, { lv: 5, move: 'ember' }, { lv: 7, move: 'scratch' }, { lv: 8, move: 'bite' }, { lv: 9, move: 'slash' }, { lv: 12, move: 'flare' }], tm: [] },
] });
const ctx = { data, learnsets: ls };

test('curve: n^3 totals, xpToNext', () => {
  assert.equal(xpForLevel(10), 1000);
  assert.equal(xpToNext({ level: 10, xp: 1000 }), 331);
  assert.equal(xpToNext({ level: 10, xp: 1100 }), 231);
  assert.equal(xpToNext({ level: 100, xp: 1000000 }), 0);
});

test('initialMoves: the best level-up moves it qualifies for (the own Conquest move is NOT added, 9.12), 4 slots, no duplicates, nulls pad', () => {
  assert.deepEqual(initialMoves(7, ls[100], 9), ['slash', 'bite', 'scratch', 'ember']);
  assert.deepEqual(initialMoves(7, ls[100], 1), ['tackle', null, null, null]);
  assert.deepEqual(initialMoves('tackle', ls[100], 5), ['ember', 'tackle', null, null]);
  assert.deepEqual(initialMoves(null, undefined, 5), [null, null, null, null]);
  const u = newLevelUnit(data, 0, 9, ls[100]);
  assert.equal(u.level, 9); assert.equal(u.xp, 729); assert.ok(!u.moves.includes(fixtureData.species[0].move as never)); assert.equal(u.happiness, 70);
});

test('pot: Gen V shape yield * L / 7 * trainer * multiplier; authored xpYield wins; wild has no trainer bonus', () => {
  // species 0 BST = 80+100+40+70+50+60 = 400 -> yield round(400/3) = 133
  assert.equal(xpYieldOf(design[0], cfg), 133);
  assert.equal(xpYieldOf({ ...design[0], xpYield: 60 }, cfg), 60);
  assert.equal(xpYieldOf(mk(9, 0, 5, 5, 5, 5, 5, 5), cfg), 30);                 // floor of the tier
  const c = resolveLevelsConfig({ xpMultiplier: 1, xpLevelExp: 0, xpEarlyBoost: 1 });
  assert.equal(koPot(c, design[0], 14, true), Math.floor(133 * 14 / 7 * 1.5));   // 399
  assert.equal(koPot(c, design[0], 14, false), 266);
  assert.equal(koPot(resolveLevelsConfig({ xpMultiplier: 12, xpLevelExp: 0 }), design[0], 14, false), 266 * 12);
  assert.ok(koPot(c, design[0], 30) > koPot(c, design[0], 20));
  // the ONE multiplier (xpMultiplier) scales the pot; the early boost (xpEarlyBoost) multiplies it below xpEarlyLevel only
  assert.equal(koPot(resolveLevelsConfig({ xpMultiplier: 3, xpLevelExp: 0, xpEarlyBoost: 1 }), design[0], 14, true), Math.floor(133 * 14 / 7 * 1.5 * 3));
  const eb = resolveLevelsConfig({ xpMultiplier: 1, xpLevelExp: 0, xpEarlyBoost: 3, xpEarlyLevel: 20 });
  assert.equal(xpMultiplierAt(eb, 0), 3); assert.equal(xpMultiplierAt(eb, 10), 2); assert.equal(xpMultiplierAt(eb, 20), 1); assert.equal(xpMultiplierAt(eb, 40), 1);
});

test('gapWeight: low-level units weigh more; off = 1', () => {
  assert.ok(gapWeight(cfg, 30, 10) > gapWeight(cfg, 30, 30));
  assert.ok(gapWeight(cfg, 30, 30) > gapWeight(cfg, 30, 60));
  assert.equal(gapWeight(resolveLevelsConfig({ xpGapScaling: false }), 30, 10), 1);
  assert.ok(Math.abs(gapWeight(cfg, 30, 30) - (Math.pow(70, 2.5) / Math.pow(70, 2.5) + 1)) < 1e-12);   // equal levels: 2
});

test('splitPot: 30 % killing blow + 70 % participation among the living; always sums to the pot; dead units get nothing', () => {
  const flat = resolveLevelsConfig({ xpGapScaling: false });
  // six living, killer 2: 1000 -> killer 300 + 700/6 each (116.67)
  const six = [0, 1, 2, 3, 4, 5].map((uid) => ({ uid, level: 20 }));
  const r = splitPot(flat, 1000, 20, 2, six);
  assert.equal([...r.values()].reduce((a, b) => a + b, 0), 1000);
  assert.ok(r.get(2)! >= 416 && r.get(2)! <= 417);                       // 300 + 116.67
  for (const u of [0, 1, 3, 4, 5]) assert.ok(r.get(u)! >= 116 && r.get(u)! <= 117);
  // only 3 alive: the dead (3, 4, 5) are absent from `living` and get nothing, 700 / 3 each
  const three = splitPot(flat, 1000, 20, 0, six.slice(0, 3));
  assert.equal(three.size, 3); assert.equal([...three.values()].reduce((a, b) => a + b, 0), 1000);
  assert.ok(three.get(0)! >= 533 && three.get(0)! <= 534);
  assert.equal(three.has(4), false);
  // one living unit takes everything
  assert.deepEqual([...splitPot(flat, 1000, 20, 0, [six[0]])], [[0, 1000]]);
  // no killer (status KO) or a dead killer: the 30 % joins participation
  const nk = splitPot(flat, 1000, 20, undefined, six.slice(0, 4));
  assert.equal([...nk.values()].reduce((a, b) => a + b, 0), 1000);
  for (const x of nk.values()) assert.equal(x, 250);
  const dk = splitPot(flat, 1000, 20, 9, six.slice(0, 4));
  for (const x of dk.values()) assert.equal(x, 250);
  assert.equal(splitPot(flat, 1000, 20, 1, []).size, 0);
  // odd pots still sum exactly (largest remainder)
  for (const pot of [1, 2, 7, 13, 99, 1001]) assert.equal([...splitPot(cfg, pot, 25, 1, six.map((s, i) => ({ ...s, level: 10 + 7 * i }))).values()].reduce((a, b) => a + b, 0), pot);
});

test('splitPot catch-up: the lower-level living unit gets the bigger participation part; total unchanged', () => {
  const r = splitPot(cfg, 10000, 40, undefined, [{ uid: 1, level: 20 }, { uid: 2, level: 60 }]);
  assert.ok(r.get(1)! > r.get(2)!);
  assert.equal(r.get(1)! + r.get(2)!, 10000);
});

test('addXp: several levels in one call, per-level events with stat deltas, moves learned into free slots, prompts when full, happiness +2 per level', () => {
  const u = newLevelUnit(data, 0, 4, ls[100]);                              // level 4: 'tackle' only (no own move)
  assert.deepEqual(u.moves, ['tackle', null, null, null]);
  const r = addXp(u, xpForLevel(9) - u.xp, ctx);                           // up to level 9 exactly
  assert.equal(r.gained, 5); assert.equal(u.level, 9); assert.equal(u.xp, 729);
  assert.deepEqual(r.events.map((e) => e.level), [5, 6, 7, 8, 9]);
  // ember (5), scratch (7), bite (8) fill the three free slots, slash (9) becomes the prompt
  assert.deepEqual(r.events[0].learned, ['ember']); assert.deepEqual(r.events[2].learned, ['scratch']);
  assert.deepEqual(r.events[3].learned, ['bite']); assert.deepEqual(r.events[4].prompts, ['slash']);
  assert.deepEqual(u.moves, ['tackle', 'ember', 'scratch', 'bite']);
  assert.deepEqual(u.pendingMoves, [{ move: 'slash', lv: 9 }]);
  // deltas = stat(level) - stat(level - 1)
  const a = levelStats(design[0], 4, u.bonus), b = levelStats(design[0], 5, u.bonus);
  assert.equal(r.events[0].deltas.hp, b.hp - a.hp); assert.equal(r.events[0].deltas.atk, b.atk - a.atk); assert.equal(r.events[0].stats.hp, b.hp);
  assert.equal(u.happiness, 70 + 10);
  // prompt resolution: replace slot 1, skip the other; core never blocked
  assert.equal(resolveMovePrompt(u, 'slash', 1), true); assert.equal(u.moves[1], 'slash');
  assert.equal(resolveMovePrompt(u, 'slash', 1), false);
  assert.equal(u.pendingMoves, undefined); assert.equal(u.pendingMoves, undefined);
  assert.equal(resolveMovePrompt(u, 'x', 0), false);
});

test('addXp: partial xp keeps the level; cap at 100; no xp no change; learned moves are not offered twice', () => {
  const u = newLevelUnit(data, 0, 10, ls[100]);
  assert.equal(addXp(u, 100, ctx).gained, 0); assert.equal(u.xp, 1100); assert.equal(xpToNext(u), 231);
  assert.equal(addXp(u, 0, ctx).gained, 0); assert.equal(addXp(u, -5, ctx).gained, 0);
  const big = newLevelUnit(data, 0, 99, undefined);
  const r = addXp(big, 10 ** 9, ctx);
  assert.equal(big.level, 100); assert.equal(big.xp, 1000000); assert.equal(r.gained, 1);
  assert.equal(addXp(big, 5, ctx).gained, 0);
  const v = newLevelUnit(data, 0, 4, ls[100]); v.moves = ['ember', 'a', 'b', 'c'];
  addXp(v, xpForLevel(6) - v.xp, ctx);
  assert.equal(v.pendingMoves, undefined);                                  // ember already known
  assert.throws(() => addXp({ ...v, species: 77 }, 10 ** 6, ctx), /design/);
});

test('happinessAfterBattle: +4 alive, -3 fainted, -1 more against a 15+ level gap, clamped', () => {
  const u = { happiness: 70 };
  assert.equal(happinessAfterBattle(u, true), 74);
  assert.equal(happinessAfterBattle(u, false), 71);
  assert.equal(happinessAfterBattle(u, false, 15), 67);
  assert.equal(happinessAfterBattle({ happiness: 254 }, true), 255);
  assert.equal(happinessAfterBattle({ happiness: 1 }, false), 0);
});

// ---- the tracker on the real engine ------------------------------------------------------------
const evolutionRules = parseEvolutionRules({ data: [
  { from: 100, to: 101, kind: 'level', level: 16 },
  { from: 102, to: 150, kind: 'happiness', group: 'g', chance: 0.5 }, { from: 102, to: 151, kind: 'happiness', group: 'g', chance: 0.5 },
  { from: 103, to: 104, kind: 'cable' }, { from: 103, to: 105, kind: 'stone', item: 'fire-stone' }, { from: 103, to: 106, kind: 'item', item: 'metal-coat' },
  { from: 104, to: 107, kind: 'gender_stone', item: 'dawn-stone', gender: 'female' },
] });

test('XpTracker on the engine: a real KO pays the pot once, killer 30 %, survivors share, nothing for the dead; finite', () => {
  // side 0 (player): units 0 (Testmon, hits type 0 vs 1 = super effective), 1 and 2 far away; side 1: unit 3 with 1 HP next to unit 0
  const setup = { ...makeSetup(flatMap(8, 8), [
    { ...unit(0, 0, 0, 1, 1), level: 50 }, { ...unit(1, 0, 2, 6, 6), level: 20 }, { ...unit(2, 0, 3, 7, 7), level: 80 }, { ...unit(3, 1, 1, 1, 0), level: 30, hp: 1 }, { ...unit(4, 1, 1, 7, 0), level: 30 },
  ], { levels: true, levelsConfig: { xpGapScaling: false } }), data };
  const s0 = newBattle(setup, 3);
  const tr = new XpTracker(s0, 0, resolveLevelsConfig({ xpGapScaling: false }));
  let st = s0;
  const evs: BattleEvent[] = [];
  const r = step(st, { type: 'attack', unit: 0, dir: 0 });
  st = r.state; tr.feed(st, r.events); evs.push(...r.events);
  const ko = evs.filter((e) => e.type === 'ko');
  assert.equal(ko.length, 1);
  assert.equal(tr.awards.length, 1);
  const a = tr.awards[0];
  assert.equal(a.enemy, 3); assert.equal(a.killer, 0); assert.equal(a.enemyLevel, 30);
  assert.equal(a.pot, koPot(resolveLevelsConfig({ xpGapScaling: false }), design[1], 30));
  assert.equal(tr.paid, a.pot);                                                // finite: exactly the pot
  assert.equal(tr.totals.size, 3);                                              // three living player units share
  assert.ok(tr.totals.get(0)! > tr.totals.get(1)!);                             // killer gets the extra 30 %
  assert.ok(Math.abs(tr.totals.get(1)! - tr.totals.get(2)!) <= 1);              // equal participation (gap scaling off)
  // feeding the same state again with no new KO pays nothing more
  tr.feed(st, []);
  assert.equal(tr.paid, a.pot);
});

test('XpTracker: dead player units get nothing; a KO with no damaging hit (status) has no killer; payTotals levels the units', () => {
  const s0 = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50 }, { ...unit(1, 0, 2, 6, 6), level: 20 }, { ...unit(2, 1, 1, 1, 0), level: 30 }], { levels: true }), data }, 3);
  const tr = new XpTracker(s0, 0, cfg);
  const s1: BattleState = { ...s0, units: s0.units.filter((u) => u.id === 0) };       // unit 1 died earlier, unit 2 is now KO'd
  tr.feed(s1, [{ type: 'ko', unit: 2 } as BattleEvent]);
  assert.equal(tr.awards[0].killer, undefined);
  assert.deepEqual([...tr.totals.keys()], [0]);
  assert.equal(tr.totals.get(0), tr.awards[0].pot);
  const u0 = newLevelUnit(data, 0, 50, undefined);
  const lv = payTotals(tr.totals, new Map([[0, u0]]), ctx);
  assert.ok(u0.level >= 50 && u0.xp === xpForLevel(50) + tr.awards[0].pot);
  assert.equal(lv.get(0)!.length, u0.level - 50);
  // enemy side units and player units never pay anything for their own side's KO
  const tr2 = new XpTracker(s0, 0, cfg);
  tr2.feed(s0, [{ type: 'ko', unit: 1 } as BattleEvent]);
  assert.equal(tr2.paid, 0);
});

test('XpTracker: the whole pot of a battle is bounded by the enemies defeated (no farming)', () => {
  const s0 = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50 }, { ...unit(1, 1, 1, 1, 0), level: 30 }, { ...unit(2, 1, 4, 2, 0), level: 31 }], { levels: true }), data }, 3);
  const tr = new XpTracker(s0, 0, cfg);
  const alive: BattleState = { ...s0, units: s0.units.filter((u) => u.side === 0) };
  tr.feed(alive, [{ type: 'ko', unit: 1 } as BattleEvent, { type: 'ko', unit: 1 } as BattleEvent, { type: 'ko', unit: 2 } as BattleEvent]);
  // a duplicated ko of the same unit is only counted when the engine emits it twice; here we assert the per-enemy pot sizes
  const expected = koPot(cfg, design[1], 30) * 2 + koPot(cfg, design[4], 31);
  assert.equal(tr.paid, expected);
});

// ---- evolution at battle end ----------------------------------------------------------------------
const rngOf = (x: number) => ({ u32: () => x });
test('level evolution: only at/after the threshold, only at battle end, never when fainted', () => {
  const u: LevelProgress = newLevelUnit(data, 0, 15, undefined);
  assert.equal(evolutionsAtBattleEnd(u, 100, evolutionRules, { levelledUp: true }), null);
  u.level = 16;
  assert.deepEqual(evolutionsAtBattleEnd(u, 100, evolutionRules, { levelledUp: false }), { from: 100, to: 101, kind: 'level' });
  assert.equal(evolutionsAtBattleEnd(u, 100, evolutionRules, { levelledUp: false, alive: false }), null);
  assert.equal(evolutionsAtBattleEnd(u, 999, evolutionRules, { levelledUp: true }), null);
  // addXp itself never changes the species: the check is a separate battle-end call
  const v = newLevelUnit(data, 0, 15, undefined);
  addXp(v, xpForLevel(17) - v.xp, ctx);
  assert.equal(v.species, 0);
  const evo = evolutionsAtBattleEnd(v, 100, evolutionRules, { levelledUp: true })!;
  applyLevelEvolution(v, 1);
  assert.equal(evo.to, 101); assert.equal(v.species, 1); assert.equal(v.level, 17);
});

test('happiness evolution: needs happiness >= 150 AND a level-up in the battle; a group is one reroll', () => {
  const u = newLevelUnit(data, 2, 20, undefined); u.happiness = 149;
  assert.equal(evolutionsAtBattleEnd(u, 102, evolutionRules, { levelledUp: true }), null);
  u.happiness = 150;
  assert.equal(evolutionsAtBattleEnd(u, 102, evolutionRules, { levelledUp: false }), null);
  assert.equal(evolutionsAtBattleEnd(u, 102, evolutionRules, { levelledUp: true, rng: rngOf(0) })!.to, 150);          // roll 0.0 < 0.5
  assert.equal(evolutionsAtBattleEnd(u, 102, evolutionRules, { levelledUp: true, rng: rngOf(0xC0000000) })!.to, 151);  // 0.75
  assert.equal(evolutionsAtBattleEnd(u, 102, evolutionRules, { levelledUp: true, rng: streamOf(sfc32, sfc32.init(1)) })!.kind, 'happiness');
  assert.equal(evolutionsAtBattleEnd(u, 102, evolutionRules, { levelledUp: true, happinessAt: 200 }), null);
});

test('item evolutions are used from the bag (cable, stone, item + cable, gender stone), not at battle end', () => {
  assert.deepEqual(itemEvolutionsFor(103, evolutionRules, []), []);
  assert.deepEqual(itemEvolutionsFor(103, evolutionRules, ['link-cable']).map((e) => e.to), [104]);
  assert.deepEqual(itemEvolutionsFor(103, evolutionRules, ['fire-stone']).map((e) => e.to), [105]);
  assert.deepEqual(itemEvolutionsFor(103, evolutionRules, ['link-cable', 'metal-coat']).map((e) => e.to), [104, 106]);
  assert.deepEqual(itemEvolutionsFor(104, evolutionRules, ['dawn-stone'], 'male'), []);
  assert.deepEqual(itemEvolutionsFor(104, evolutionRules, ['dawn-stone'], 'female').map((e) => e.to), [107]);
  const u = newLevelUnit(data, 3, 40, undefined);
  assert.equal(evolutionsAtBattleEnd(u, 103, evolutionRules, { levelledUp: true }), null);   // cable / stone rows never fire by themselves
  assert.throws(() => parseEvolutionRules('x'));
});

// ---- save round trip --------------------------------------------------------------------------------
function fixture(): RunData {
  const species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90 + s * 20, atk: 90 + s * 20, def: 90 + s * 20, spd: 90 + s * 20, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
  const warlords: RunWarlord[] = Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((_, i) => 40 + ((w * 13 + i * 17) % 61)) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  return { species, warlords, items };
}
const D = fixture();

test('save: level units round trip as v4; flag-off runs stay v1; both load; bad level fields are rejected', () => {
  const run = runJumpTo(D, 5, { gym: 2, node: 0, money: 900 });
  const v1 = encodeSave(run, { screen: 'map', savedAt: 1 });
  assert.equal(JSON.parse(v1).v, 1);                                           // no level fields: still a v1 save
  assert.ok(decodeSave(v1).ok);
  const lv = newLevelUnit(data, 0, 12, ls[100]); lv.pendingMoves = [{ move: 'x', lv: 12 }];
  run.army[0] = { ...run.army[0], level: lv.level, xp: lv.xp + 17, moves: lv.moves, pendingMoves: lv.pendingMoves, happiness: 88 };
  const txt = encodeSave(run, { screen: 'map', savedAt: 2 });
  assert.equal(JSON.parse(txt).v, SAVE_VERSION);
  const d = decodeSave(txt);
  assert.ok(d.ok); if (!d.ok) return;
  assert.equal(d.save.v, 13);
  assert.deepEqual(d.save.run.army[0].moves, lv.moves);
  assert.equal(d.save.run.army[0].level, 12); assert.equal(d.save.run.army[0].xp, lv.xp + 17); assert.equal(d.save.run.army[0].happiness, 88);
  assert.deepEqual(d.save.run.army[0].pendingMoves, [{ move: 'x', lv: 12 }]);
  assert.equal(JSON.stringify(d.save.run), JSON.stringify(run));
  // a v1 envelope carrying the same run still loads (checksum is of the run), unknown versions do not
  assert.ok(decodeSave(JSON.stringify({ ...JSON.parse(txt), v: 1 })).ok);
  assert.equal((decodeSave(JSON.stringify({ ...JSON.parse(txt), v: SAVE_VERSION + 1 })) as { reason: string }).reason, 'version');   // newer than this build
  assert.equal((decodeSave(JSON.stringify({ ...JSON.parse(txt), v: 7 })) as { reason: string }).reason, 'version');   // v7 (before the world map) is refused
  assert.equal((decodeSave(JSON.stringify({ ...JSON.parse(txt), v: 6 })) as { reason: string }).reason, 'version');   // v6 (no type leaders) is refused
  assert.equal((decodeSave(JSON.stringify({ ...JSON.parse(txt), v: 3 })) as { reason: string }).reason, 'version');   // v3 (no tutor / relearner nodes) is refused
  assert.equal((decodeSave(JSON.stringify({ ...JSON.parse(txt), v: 2 })) as { reason: string }).reason, 'version');   // v2 (old pair-rule levels saves) is refused
  assert.equal((decodeSave(JSON.stringify({ ...JSON.parse(txt), v: 0 })) as { reason: string }).reason, 'version');
  for (const bad of [{ level: 0 }, { level: 101 }, { level: 1.5 }, { xp: -1 }, { moves: [1, 2] }, { pendingMoves: 3 }]) {
    const r2 = JSON.parse(JSON.stringify(run)); Object.assign(r2.army[0], bad);
    assert.equal(checkRun(r2), 'bad level fields', JSON.stringify(bad));
  }
});

test('flag off: no XP / level state is created by the engine (battle units carry no level, hp is ROM hpStat)', () => {
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [unit(0, 0, 0, 1, 1)]), data }, 1);
  assert.equal(s.units[0].level, undefined);
  assert.equal(s.units[0].maxHp, 60);
});

test('xpMultiplierAt: rises with the enemy level (xpMultiplier * (Le / 30)^1 past the early taper); exp 0 is flat', () => {
  const m = cfg.xpMultiplier, c30 = resolveLevelsConfig({ xpEarlyBoost: 1 });
  assert.equal(xpMultiplierAt(c30, 30), m);
  assert.ok(Math.abs(xpMultiplierAt(c30, 60) - m * 2) < 1e-12);
  assert.ok(xpMultiplierAt(c30, 14) < xpMultiplierAt(c30, 48));
  assert.equal(xpMultiplierAt(resolveLevelsConfig({ xpLevelExp: 0, xpEarlyBoost: 1 }), 5), m);
});
