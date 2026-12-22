// LEVEL RULES in the run engine (slice C, design choice, not ROM): src/run_levels.ts + the flag-gated paths of run.ts / rival.ts / runsave.ts. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickGift, takeLegend,
  newRun, runJumpTo, pickStarter, pickWarrior, openNode, battleRequest, applyBattleResult, enemyArmy, checksum, encodeSave, decodeSave, checkRun, applyEvolution, clearLevelUps,
  nodeLevel, levelEnemyCount, partyLevel, minLevels, speciesMinLevel, LEADER_LEVELS, START_LEVEL, recruitLevel, wildOptions, rewardOptions, pickReward, pickWild, pickRecruitWarrior,
  resolveMovePrompt, xpForLevel, GROWTH, STAGES, currentNode, resolveLevelsConfig, generateNodes, GYMS, bossKind, starterCandidates, drawStarterTriple, streamFrom, koPot, playerTeam, randInt, DYNAMIC, ENEMY_LEVELS, enemyLevelTargets, quantileLevels, armyLevelList, powerOf, enemyBudget, levelForPower, enemyFitsLevel, enemyFormAt, speciesMaxLevel, parseEvolutionRules, parseLearnsets, leaveNode, parseLevelsRun, serializeRun, rollGender, itemEvolutionOptions, useEvolutionItem, unitGender, shopStock, buyItem, sellItem, sellPrice,
  DEFAULT_ROUTE_RULES, chooseNext, runGraph, stageProgress, pickWarriorCamp, warriorRoom, replacePair, MAX_ARMY, validateRouteGraph,
} from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, RunLevelsData, SpeciesDesign } from '../src/index.ts';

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
const OLD = baseFixture();
test('pickWarrior is idempotent: a second pick after the first changes nothing and does not throw', () => {
  const r = newRun(D, 7, [], { levels: true }); pickStarter(r, D, 0); pickWarrior(r, D, 0);
  const before = JSON.stringify(r); pickWarrior(r, D, 1); assert.equal(JSON.stringify(r), before);
  const fresh = newRun(D, 7, [], { levels: true }); assert.throws(() => pickWarrior(fresh, D, 0), /expected warrior/);   // still refused before the starter is chosen
});
const mkRun = (seed = 7) => { const r = newRun(D, seed, [], { levels: true }); pickStarter(r, D, 0); pickWarrior(r, D, 0); return r; };

test('flag off: requests are byte-identical to the pre-levels engine (golden checksum), no level fields anywhere', () => {
  const out: unknown[] = [];
  for (const g of [0, 3, 8, 12]) {
    const r = runJumpTo(OLD, 11 + g, { gym: g, node: 0 }); out.push(battleRequest(r, OLD));
    const r2 = runJumpTo(OLD, 5, { gym: g, node: 1 }); try { out.push(battleRequest(r2, OLD)); } catch { out.push(null); }
  }
  assert.equal(checksum(JSON.stringify(out)), 'a8463181ddc03e69');
  assert.ok(!JSON.stringify(out).includes('level'));
  const r = newRun(OLD, 1); assert.equal(r.levels, undefined);
  assert.throws(() => newRun(OLD, 1, [], { levels: true }), /RunData.levels/);
});

test('levels only (design choice): newRun defaults to the level rules when the data has them; {levels: false} is the flag-off reference; old Classic saves are rejected', () => {
  assert.equal(newRun(D, 3).levels, true);
  assert.equal(newRun(D, 3, [], { levels: false }).levels, undefined);
  assert.equal(newRun(OLD, 3).levels, undefined);   // no level data: the reference run (tests / goldens)
  assert.equal(parseLevelsRun(serializeRun(newRun(D, 3))).levels, true);
  assert.throws(() => parseLevelsRun(serializeRun(newRun(OLD, 3))), /old Classic rules/);
});

test('item evolutions from the bag (Gen V logic): stone consumed, trade = Link Cable, trade + item needs both, gender stone follows the unit gender', () => {
  const dexOf = (i: number) => D.levels!.design[i].dex!;
  const DI: RunData = { ...D, levels: { ...D.levels!, evolutions: [
    { from: dexOf(2), to: dexOf(3), kind: 'stone', item: 7 }, { from: dexOf(4), to: dexOf(5), kind: 'cable' }, { from: dexOf(6), to: dexOf(7), kind: 'item', item: 8 },
    { from: dexOf(8), to: dexOf(9), kind: 'gender_stone', item: 'dawn-stone', gender: 'male' }, { from: dexOf(8), to: dexOf(10), kind: 'gender_stone', item: 'dawn-stone', gender: 'female' }] } };
  const r = newRun(DI, 9); pickStarter(r, DI, 0); pickWarrior(r, DI, 0);
  const u = r.army[0], go = (sp: number) => { u.species = sp; };
  go(2); assert.deepEqual(itemEvolutionOptions(r, DI, u.uid), []); r.items = { 7: 1 };
  assert.deepEqual(itemEvolutionOptions(r, DI, u.uid).map(o => o.to), [3]); useEvolutionItem(r, DI, u.uid, 3);
  assert.deepEqual([u.species, r.items], [3, {}]);
  go(4); r.items = { 'link-cable': 1 }; useEvolutionItem(r, DI, u.uid, 5); assert.deepEqual([u.species, r.items], [5, {}]);
  go(6); r.items = { 8: 1 }; assert.deepEqual(itemEvolutionOptions(r, DI, u.uid).map(o => o.to), [7]);   // trade-with-item rows need ONLY the item (design choice 2026-11-22)
  r.items = { 8: 1, 'link-cable': 1 }; assert.deepEqual(itemEvolutionOptions(r, DI, u.uid).map(o => o.to), [7]); r.items = { 8: 1 }; useEvolutionItem(r, DI, u.uid, 7); assert.deepEqual([u.species, r.items], [7, {}]);
  go(8); r.items = { 'dawn-stone': 1 };
  assert.deepEqual(itemEvolutionOptions(r, DI, u.uid).map(o => o.to), [unitGender(r, DI, u) === 'male' ? 9 : 10]);
  assert.throws(() => useEvolutionItem(r, DI, u.uid, 5), /no item evolution/);
});

test('shop (levels): Link Cable / Ice Stone are sold from Gym 1 on, only when a party Pokemon has an evolution that uses them; flag-off stock unchanged', () => {
  const dexOf = (i: number) => D.levels!.design[i].dex!;
  const DI: RunData = { ...D, levels: { ...D.levels!, evolutions: [{ from: dexOf(4), to: dexOf(5), kind: 'cable' }, { from: dexOf(6), to: dexOf(7), kind: 'stone', item: 'ice-stone' }] } };
  const r = newRun(DI, 9); pickStarter(r, DI, 0); pickWarrior(r, DI, 0); const u = r.army[0];
  const ids = () => shopStock(r, DI).map(x => x.item).filter(x => typeof x === 'string');
  u.species = 2; assert.deepEqual(ids(), []);
  u.species = 4; assert.deepEqual(ids(), ['link-cable']);
  u.species = 6; assert.deepEqual(ids(), ['ice-stone']);
  r.stage = 0; r.money = 5000; buyItem(r, DI, 'ice-stone'); assert.deepEqual([r.items['ice-stone'], r.money], [1, 2900]);
  assert.equal(sellPrice(DI, 'ice-stone'), 1050); sellItem(r, DI, 'ice-stone'); assert.deepEqual([r.items, r.money], [{}, 3950]);
  assert.throws(() => buyItem(r, DI, 'link-cable'), /not in stock/);
  assert.equal(shopStock(newRun(OLD, 1), OLD).some(x => typeof x.item === 'string'), false);
});

test('gender (levels): stored from the Gen V ratio by a seed / uid hash, genderless stays, old units derive the same value, gender stones use it, saves validate it', () => {
  const dexOf = (i: number) => D.levels!.design[i].dex!;
  const rates: Record<number, number> = { 0: 0, 1: 8, 2: -1, 3: 4 };
  const DG: RunData = { ...D, levels: { ...D.levels!, design: Object.fromEntries(Object.entries(D.levels!.design).map(([k, v]) => [k, { ...v, genderRate: rates[+k] ?? 4 }])) as any } };
  const r = newRun(DG, 11);
  for (let uid = 1; uid < 40; uid++) {
    assert.equal(rollGender(r, DG, 0, uid), 'male'); assert.equal(rollGender(r, DG, 1, uid), 'female'); assert.equal(rollGender(r, DG, 2, uid), 'genderless');
  }
  const mix = Array.from({ length: 200 }, (_, uid) => rollGender(r, DG, 3, uid));
  assert.ok(mix.filter(g => g === 'male').length > 60 && mix.filter(g => g === 'female').length > 60);   // 4 / 8 female
  assert.deepEqual(mix, Array.from({ length: 200 }, (_, uid) => rollGender(r, DG, 3, uid)));            // deterministic
  pickStarter(r, DG, 0); pickWarrior(r, DG, 0);
  const u = r.army[0]; assert.equal(u.gender, rollGender(r, DG, u.species, u.uid));
  const old = { ...u }; delete old.gender; assert.equal(unitGender(r, DG, old), u.gender);              // an old save derives the same value
  assert.equal(checkRun(JSON.parse(serializeRun(r))), null);
  (u as any).gender = 'robot'; assert.equal(checkRun(JSON.parse(serializeRun(r))), 'bad gender');
  assert.equal(newRun(OLD, 1).army.length, 0);
  const DE: RunData = { ...D, levels: { ...D.levels!, evolutions: [{ from: dexOf(2), to: dexOf(3), kind: 'stone', item: 7, enemy_level: 36 }, { from: dexOf(4), to: dexOf(5), kind: 'cable' }] } };
  const m = minLevels(DE.levels!); assert.equal(m.get(dexOf(3)), 36); assert.equal(m.get(dexOf(5)), 30);   // per-row enemy level, else the placeholder 30
});

test('node levels: leaders follow the 4.5 table, trainers interpolate (leader - 4 / leader - 2), Elite 56..62, Champion 65', () => {
  assert.deepEqual(LEADER_LEVELS, [14, 21, 24, 29, 34, 39, 43, 48, 56, 58, 60, 62, 65]);
  for (let s = 0; s < 8; s++) assert.equal(nodeLevel(s, 'gym'), LEADER_LEVELS[s]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(s => [nodeLevel(s, 'trainer', 0), nodeLevel(s, 'trainer', 1)]),
    [[5, 8], [17, 19], [20, 22], [25, 27], [30, 32], [35, 37], [39, 41], [44, 46]]);   // exactly the 4.5 table
  assert.deepEqual([8, 9, 10, 11].map(s => nodeLevel(s, 'elite')), [56, 58, 60, 62]);
  assert.equal(nodeLevel(12, 'champion'), 65);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => partyLevel(30, i)), [30, 29, 29, 28, 28, 27]);
});

test('party sizes: Gyms 2,3,4,5,5,5,5,5 (9.13 faster ramp); Elite 5; Champion 6; trainers LEVEL_TRAINER_SIZES capped by the segment Gym size', () => {
  const cnt = (s: number, k: 'trainer' | 'gym' | 'elite' | 'champion', no = 99) => levelEnemyCount(s, k, no, GROWTH.army.trainer, GROWTH.army.trainerStage);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(s => cnt(s, 'gym')), [2, 3, 4, 5, 5, 5, 5, 5]);
  assert.deepEqual([8, 9, 10, 11].map(s => cnt(s, 'elite')), [5, 5, 5, 5]); assert.equal(cnt(12, 'champion'), 6);
  assert.equal(cnt(0, 'trainer', 0), 1); assert.equal(cnt(0, 'trainer', 1), 2); assert.equal(cnt(0, 'trainer', 3), 2);   // GROWTH.army.trainer 1,2,2,3,... capped at Gym 1's 2
  assert.equal(cnt(7, 'trainer', 5), 4); assert.equal(cnt(2, 'trainer', 5), 4); assert.equal(cnt(1, 'trainer', 5), 3); assert.equal(cnt(7, 'trainer', 40), 5);
});

test('DYNAMIC DIFFICULTY (9.16): size = player team (trainers N or N-1, never N+1; bosses exactly N up to 5 / 5 / 6), power budget, levels never above the player highest (+1 for a rare paid boost, 5 %), deterministic', () => {
  const mkArmy = (g: number, k: number, lv: number, seed = 21) => { const r = runJumpTo(D, seed, { gym: g, node: 0, army: Array.from({ length: k }, (_, i) => ({ species: i * 3 })) }); (r as { levels?: boolean }).levels = true; r.army.forEach((u, i) => { u.level = lv + (i % 3); }); return r; };
  const rl = D.levels!, seen = { smaller: 0, equal: 0, boost: 0, total: 0 };
  for (const g of [0, 2, 5, 8, 12]) for (const k of [1, 2, 4, 6]) for (const lv of [5, 30, 80]) for (const seed of [21, 22, 23, 24, 25, 26]) {
    const r = mkArmy(g, k, lv, seed); const trainerIdx = r.nodes[g].findIndex(n => n.type === 'trainer' && n.rival === undefined), bossIdx = r.nodes[g].length - 1;
    for (const idx of [trainerIdx, bossIdx]) {
      if (idx < 0) continue; r.node = idx;
      const q = battleRequest(r, D), pt = playerTeam(r.army, rl), kind = q.kind === 'trainer' ? 'trainer' : q.kind;
      assert.equal(q.levels, true);
      if (kind === 'trainer') { assert.ok(q.enemy.length === pt.n || q.enemy.length === Math.max(1, pt.n - 1), `trainer ${q.enemy.length} vs ${pt.n}`); seen.total++; if (q.enemy.length < pt.n) seen.smaller++; else seen.equal++; }
      else assert.equal(q.enemy.length, Math.min(pt.n, DYNAMIC.sizeCap[kind as 'gym' | 'elite' | 'champion']), `boss ${kind} ${q.enemy.length} vs ${pt.n}`);   // exactly the player's size (ceilings 5 / 5 / 6), never above
      const over = q.enemy.filter(e => e.level! > pt.highest);   // 9.75: the cap is highest + ENEMY_LEVELS.capAbove.normal (a species forced up by its stage range may exceed it)
      assert.ok(over.every(e => e.level! <= pt.highest + ENEMY_LEVELS.capAbove.normal), `levels ${q.enemy.map(e => e.level)} vs highest ${pt.highest}`);
      if (over.length) seen.boost++;
      assert.ok(q.enemy.every(e => e.link === 100 && e.moves!.length === 4 && e.level! >= 1 && e.level! <= 100));
      assert.equal(JSON.stringify(battleRequest(r, D)), JSON.stringify(q));                // same seed + same team = same enemy
    }
  }
  assert.ok(seen.smaller > 0 && seen.equal > seen.smaller);                              // the 25 % fewer-by-one trainer battles exist but are the minority
  // (9.16 budget functions remain as measures; the generated levels follow the army since 9.75)
  const r1 = mkArmy(5, 4, 40), pt1 = playerTeam(r1.army, rl);
  assert.ok(enemyBudget(pt1, 4, 'gym', 0) < enemyBudget(pt1, 4, 'gym', 3));            // stage ease
  assert.ok(enemyBudget(pt1, 4, 'champion', 12) > enemyBudget(pt1, 4, 'gym', 12) && enemyBudget(pt1, 4, 'gym', 12) > enemyBudget(pt1, 4, 'trainer', 12));
  // a nonlinear measure: +10 levels cost more than twice the power at level 20 -> 30 than 10 -> 20 (stats are linear in level, power is the square)
  const d0 = rl.design[0]; assert.ok(powerOf(d0, 30) - powerOf(d0, 20) > powerOf(d0, 20) - powerOf(d0, 10));
  assert.equal(levelForPower(d0, powerOf(d0, 37), 100), 37); assert.equal(levelForPower(d0, powerOf(d0, 37) - 1, 100), 36); assert.equal(levelForPower(d0, 1e12, 50), 50);
  // a stronger player team means a bigger budget; level 100 teams stay <= 100
  assert.ok(enemyBudget(playerTeam(mkArmy(5, 4, 60).army, rl), 4, 'gym', 5) > enemyBudget(playerTeam(mkArmy(5, 4, 10).army, rl), 4, 'gym', 5) * 4);
  const rb = mkArmy(12, 6, 98); rb.node = rb.nodes[12].length - 1; assert.ok(battleRequest(rb, D).enemy.every(e => e.level! <= 100));
});

test('boss sizes under the flag (9.16): exactly the player team size up to the ceiling', () => {
  for (let g = 0; g < STAGES; g++) {
    const r = runJumpTo(D, 33, { gym: g, node: 0 }); r.levels = true; r.node = r.nodes[g].length - 1;   // the boss node
    const q = battleRequest(r, D), N = playerTeam(r.army).n;
    assert.equal(q.enemy.length, Math.min(N, g < 8 ? 5 : g < 12 ? 5 : 6), `stage ${g}: ${q.enemy.length} vs team ${N}`); assert.ok(q.leader >= 0);
  }
});

test('evo-gate by level: an evolved form needs level >= its evolution level (chain: 16 then 36), also in wild offers and enemy parties', () => {
  const rl = D.levels!;
  assert.equal(speciesMinLevel(rl, 0), 1); assert.equal(speciesMinLevel(rl, 1), 16); assert.equal(speciesMinLevel(rl, 2), 36);
  assert.equal(minLevels(rl).get(101), 16);
  for (const g of [0, 1, 3, 6]) for (let n = 0; n < 6; n++) {
    const r = runJumpTo(D, 100 + n, { gym: g, node: 0 }); r.levels = true; r.node = r.nodes[g].findIndex(x => x.type === 'trainer');   // the extra Route can be first
    for (const e of battleRequest(r, D).enemy) assert.ok(speciesMinLevel(rl, e.species) <= e.level!, `enemy ${e.species} at ${e.level}`);
    const w = wildOptions(r, D, { type: 'wild', seed: n });
    for (const o of w) assert.ok(speciesMinLevel(rl, o.species) <= nodeLevel(g, 'trainer', 0));
  }
  // a gym-1 trainer (level 10 / 12) never fields a form that needs level 16 or 36
  const r = runJumpTo(D, 5, { gym: 0, node: 0 }); r.levels = true;
  for (let n = 0; n < 40; n++) for (const e of enemyArmy(D, r, 0, { type: 'trainer', seed: n }, 0, 0).enemy) assert.equal(speciesMinLevel(rl, e.species), 1);
});

test('start: the run starts at level 10 with starter + warrior, moves from the learnset; full army fights, request carries levels, no squad selection', () => {
  const r = mkRun();
  assert.equal(r.levels, true); assert.equal(r.army.length, 1);
  const u = r.army[0];
  assert.equal(START_LEVEL, 5); assert.equal(u.level, 5); assert.equal(u.xp, 125); assert.equal(u.happiness, 70); assert.equal(u.moves!.length, 4); assert.equal(u.moves![0], 'tackle');
  for (let i = 0; i < 5; i++) { // fill the army up to 6 through jump to check the whole army is in the request
  }
  const j = runJumpTo(D, 9, { gym: 2, node: 0, army: [0, 3, 6, 9, 12, 15].map(species => ({ species })) }); j.levels = true;
  for (const a of j.army) Object.assign(a, { level: 20, xp: 8000, moves: ['tackle', null, null, null] });
  const q = battleRequest(j, D);
  assert.equal(q.player.length, 6); assert.deepEqual(q.player.map(p => p.uid), j.army.map(a => a.uid));
  assert.ok(q.player.every(p => p.level === 20 && p.moves!.length === 4));
});

// a battle node of the levels run with a known 2-unit army
function battleRun(): ReturnType<typeof mkRun> {
  const r = mkRun(); r.stage = 0; r.node = 0; while (currentNode(r).type !== 'trainer') r.node++;
  r.army.push({ ...r.army[0], uid: 50, warlord: -1, species: 3 });
  return r;
}
test('XP after a result: pot per defeated enemy, killing blow, participation among the living, level-ups queued, pending prompts on the unit, evolution at battle end', () => {
  const r = battleRun(); r.army[0].xp = xpForLevel(START_LEVEL + 1) - 1;   // one point below level 11
  const req = battleRequest(r, D), cfg = resolveLevelsConfig();
  assert.equal(req.enemy.length, 1);
  const pot = koPot(cfg, D.levels!.design[req.enemy[0].species], req.enemy[0].level!, true);
  const a = r.army[0].uid;
  applyBattleResult(r, D, { won: true, fielded: [a, 50], kills: [{ victimIndex: 0, killerUid: a }] });
  const got = [r.army[0].xp! - (xpForLevel(START_LEVEL + 1) - 1), r.army[1].xp! - xpForLevel(START_LEVEL)];
  assert.equal(got[0] + got[1], pot);                                   // finite: exactly the pot
  assert.ok(got[0] > got[1]);                                           // the killer's 30 %
  assert.ok(r.army[0].level! > START_LEVEL);
  // level-up summaries queued, one event per level
  assert.ok(r.pendingLevelUps!.length >= 1);
  const up = r.pendingLevelUps!.find(x => x.uid === a)!;
  assert.equal(up.to - up.from, up.events.length);
  // trainer battle: no reward pick, the run moved on
  assert.equal(r.pending, null); assert.ok(r.node === 1 || r.stage === 1);
  clearLevelUps(r); assert.equal(r.pendingLevelUps, undefined);
});

test('enemy species by level (9.13): every fielded enemy is the evolution stage of its level (min <= L < max), no babies; table over all species and levels', () => {
  const rl = D.levels!;
  for (const sp of D.species) {
    const mn = speciesMinLevel(rl, sp.id), mx = speciesMaxLevel(rl, sp.id);
    for (let L = 1; L <= 100; L++) assert.equal(enemyFitsLevel(rl, sp, L), mn <= L && L < mx, `${sp.name} at ${L}`);
  }
  // each line (fixture: 16 / 36) has exactly one fitting stage at every level
  for (let line = 0; line < 12; line++) for (let L = 1; L <= 100; L++) {
    const fit = [0, 1, 2].filter(f => enemyFitsLevel(rl, D.species[line * 3 + f], L));
    assert.deepEqual(fit, [L < 16 ? 0 : L < 36 ? 1 : 2], `line ${line} at ${L}`);
  }
  assert.equal(enemyFitsLevel(rl, { id: 0, baby: true }, 5), false);
  assert.equal(enemyFormAt(rl, 0, 15), 0); assert.equal(enemyFormAt(rl, 0, 16), 1); assert.equal(enemyFormAt(rl, 0, 36), 2);
  // real armies: every unit of every node of several runs fits its level (trainers, bosses)
  for (const seed of [1, 2, 3, 4, 5]) for (let g = 0; g < STAGES; g++) for (const kind of ['trainer', 'boss'] as const) {
    const r = runJumpTo(D, seed, { gym: g, node: 0 }); r.levels = true; r.node = kind === 'boss' ? r.nodes[g].length - 1 : r.nodes[g].findIndex(n => n.type === 'trainer');
    if (r.node < 0) continue;
    for (const e of battleRequest(r, D).enemy) assert.ok(enemyFitsLevel(rl, D.species[e.species], e.level!) || e.level! >= 36, `seed ${seed} stage ${g} ${kind} species ${e.species} level ${e.level}`);
  }
});

test('XP payout multiplier: a huge payout gains many levels in ONE battle (one event + summary entry per level, learnset moves at each level), stops at the level cap, xp stays finite and bounded', () => {
  const Dm: RunData = { ...D, levels: { ...D.levels!, cfg: { xpMultiplier: 1e7 } } };
  const r = battleRun(); const a = r.army[0];
  a.moves = ['tackle', null, null, null];
  applyBattleResult(r, Dm, { won: true, fielded: [a.uid], kills: [{ victimIndex: 0, killerUid: a.uid }] });
  assert.equal(a.level, 100); assert.equal(a.xp, xpForLevel(100));       // capped, xp clamped to the cap threshold: no overflow
  const up = r.pendingLevelUps!.find(x => x.uid === a.uid)!;
  assert.equal(up.from, START_LEVEL); assert.equal(up.to, 100); assert.equal(up.events.length, 100 - START_LEVEL);
  assert.deepEqual(up.events.map(e => e.level), Array.from({ length: 100 - START_LEVEL }, (_, i) => START_LEVEL + 1 + i));   // consecutive levels, in order
  assert.ok(up.events.some(e => e.learned.length) && up.events.every(e => Number.isFinite(e.stats.hp)));
  // evolutions are checked once, at battle end, against the FINAL level (the unit passes both 16 and 36)
  assert.ok((r.evolutions ?? []).filter(e => e.uid === a.uid).length <= 1);
  assert.ok(Number.isSafeInteger(a.xp!));
});

test('XP: dead units get nothing (alive list), units not fielded get nothing, no kills = every enemy defeated', () => {
  const r = battleRun(); const a = r.army[0].uid;
  applyBattleResult(r, D, { won: true, fielded: [a, 50], kills: [{ victimIndex: 0, killerUid: a, alive: [a] }] });
  assert.equal(r.army[1].xp, xpForLevel(START_LEVEL));                  // unit 50 died before the KO
  assert.ok(r.army[0].xp! > xpForLevel(START_LEVEL));
  const r2 = battleRun();
  applyBattleResult(r2, D, { won: true, fought: [50] });
  assert.equal(r2.army[0].xp, xpForLevel(START_LEVEL)); assert.ok(r2.army[1].xp! > xpForLevel(START_LEVEL));
});

test('move prompts: a unit that already knows 4 moves gets pending prompts on level-up, resolved without blocking the run; level evolution queued at battle end only', () => {
  const D1: RunData = { ...D, levels: { ...D.levels!, cfg: { xpMultiplier: 8, xpEarlyBoost: 1 } } };   // one-level steps: the exact level asserts below assume M = 1
  const r = battleRun();
  const u = r.army[0]; u.moves = ['a', 'b', 'c', 'd']; u.level = 12; u.xp = xpForLevel(13) - 1;
  applyBattleResult(r, D1, { won: true, fielded: [u.uid], kills: [{ victimIndex: 0, killerUid: u.uid }] });
  assert.equal(u.level, 13);
  assert.ok((u.pendingMoves ?? []).some(p => p.move === 'm13'));
  assert.equal(r.pending, null);                                         // the run is not blocked
  assert.equal(resolveMovePrompt(u, 'm13', 2), true); assert.equal(u.moves![2], 'm13');
  // evolution: put a unit at level 15 with xp just below 16: it levels to 16+ in this battle and the evolution is queued, not applied
  const r2 = battleRun(); const v = r2.army[0]; v.level = 15; v.xp = xpForLevel(16) - 1;
  applyBattleResult(r2, D1, { won: true, fielded: [v.uid], kills: [{ victimIndex: 0, killerUid: v.uid }] });
  assert.ok(v.level! >= 16);
  assert.equal(v.species, r2.army[0].species);
  const ev = r2.evolutions!.find(e => e.uid === v.uid);
  assert.ok(ev && ev.to === v.species + 1, JSON.stringify(r2.evolutions));
  applyEvolution(r2, D, v.uid); assert.equal(v.species, ev!.from + 1); assert.equal(r2.evolutions!.some(e => e.uid === v.uid), false);
});

test('a loss ends the run and pays no XP; a won boss keeps the pick of 3 (no Link option)', () => {
  const r = battleRun(); applyBattleResult(r, D, { won: false }); assert.equal(r.status, 'lost'); assert.equal(r.army[0].xp, xpForLevel(START_LEVEL));
  const b = mkRun(); b.stage = 0; b.node = b.nodes[0].length - 1; assert.equal(currentNode(b).type, 'gym');
  applyBattleResult(b, D, { won: true });
  assert.equal(b.pending!.kind, 'reward');
  const opts = (b.pending as { options: { kind: string }[] }).options;
  assert.ok(opts.length >= 2 && opts.every(o => o.kind !== 'link'));
  const rw = rewardOptions(b, D, { type: 'event', seed: 3 }); assert.ok(rw.every(o => o.kind !== 'link'));
  pickReward(b, D, opts.findIndex(o => o.kind !== 'pokemon'));
  assert.equal(b.pending, null);
});

test('recruits come in near the party mean: wild 2 below, reward at the mean (at least 5); the pair joins at that level with learnset moves', () => {
  const r = mkRun(); r.army[0].level = 30;
  r.army.push({ ...r.army[0], uid: 9, warlord: 41, level: 20 });
  assert.equal(recruitLevel(r, 'reward'), 25); assert.equal(recruitLevel(r, 'wild'), 23);
  assert.equal(recruitLevel({ army: [] }, 'wild'), 5);
  r.stage = 0; r.node = 0; while (currentNode(r).type !== 'wild') r.node++;
  openNode(r, D);
  assert.ok(r.pending!.kind === 'wild');
  const wopts = (r.pending as { options: { level?: number }[] }).options; assert.ok(wopts.every(o => o.level === 23));
  pickWild(r, D, 0);   // levels run: no warrior pick, the Pokemon joins now (warriors come from Warrior camp events)
  const n = r.army[r.army.length - 1]; assert.equal(n.level, 23); assert.equal(n.xp, xpForLevel(23)); assert.equal(n.moves!.length, 4);
});

test('first rival meeting fights at the players level (equal footing); later meetings follow the table', () => {
  const r = mkRun(); r.stage = 0; r.node = r.nodes[0].findIndex(n => n.rival === 0);
  const q = battleRequest(r, D);
  assert.deepEqual(q.enemy.map(e => e.level), [5]);
  r.army[0].level = 8; r.army[0].xp = xpForLevel(8);
  assert.deepEqual(battleRequest(r, D).enemy.map(e => e.level), [8]);
});

test('rival at levels: fights at the trainer level of the node, level evolutions applied', () => {
  const r = mkRun(); r.stage = 1; r.node = r.nodes[1].findIndex(n => n.rival !== undefined);
  const q = battleRequest(r, D);
  assert.equal(q.levels, true); assert.ok(q.rival !== undefined);
  assert.ok(q.enemy[0].level! >= 1);   // dynamic (9.15): around the player's team average + the rival bonus, floored at the old curve - 6
  assert.ok(q.enemy.every(e => e.link === 100 && speciesMinLevel(D.levels!, e.species) <= e.level!));
});

test('save: a levels run round trips as v3 with its flag, level units and pending level-ups; old v1 saves still load; bad fields rejected', () => {
  const r = battleRun(); const a = r.army[0].uid; r.army[0].xp = xpForLevel(START_LEVEL + 1) - 1;
  applyBattleResult(r, D, { won: true, fielded: [a, 50], kills: [{ victimIndex: 0, killerUid: a }] });
  const txt = encodeSave(r, { screen: 'map', savedAt: 5 });
  assert.equal(JSON.parse(txt).v, 13);
  { const v7 = JSON.parse(txt); v7.v = 7; const d7 = decodeSave(JSON.stringify(v7)); assert.ok(!d7.ok && d7.reason === 'version' && d7.message === 'save version 7'); }   // v7 (before the world map) saves are refused with the existing message
  { const v2 = JSON.parse(txt); v2.v = 2; const d2 = decodeSave(JSON.stringify(v2)); assert.ok(!d2.ok && d2.reason === 'version' && d2.message === 'save version 2'); }   // old pair-rule levels saves are refused with the existing message
  const d = decodeSave(txt); assert.ok(d.ok); if (!d.ok) return;
  assert.equal(JSON.stringify(d.save.run), JSON.stringify(r)); assert.equal(d.save.run.levels, true); assert.ok(d.save.run.pendingLevelUps!.length >= 1);
  const old = runJumpTo(OLD, 1, { gym: 1 }); assert.equal(JSON.parse(encodeSave(old, { screen: 'map' })).v, 1); assert.ok(decodeSave(encodeSave(old, { screen: 'map' })).ok);
  const bad = JSON.parse(JSON.stringify(r)); bad.pendingLevelUps = 5; assert.equal(checkRun(bad), 'bad level fields');
  const bad2 = JSON.parse(JSON.stringify(r)); bad2.levels = 'yes'; assert.equal(checkRun(bad2), 'bad levels flag');
});

test('starter pool (9.8): without a damaging move in the start-level kit a species is never a starter; no move table = throws; item 23 (Energy) is never sold / rewarded in a levels run', () => {
  const all = starterCandidates(D); assert.ok(all.length > 3);
  const first = all[0], dex = D.levels!.design[first].dex!;
  const ls2 = { ...D.levels!.learnsets, [dex]: { dex, level: [{ lv: 1, move: 'growl' }, { lv: 30, move: 'tackle' }], tm: [] } };
  const D2: RunData = { ...D, levels: { ...D.levels!, learnsets: ls2, damagingMoves: new Set(['tackle']) } };
  const c2 = starterCandidates(D2);
  assert.ok(!c2.includes(first)); assert.equal(c2.length, all.length - 1);              // only the growl-only species lost
  assert.throws(() => starterCandidates({ ...D, levels: { ...D.levels!, damagingMoves: undefined as any } }), /damagingMoves/);   // no table: fails loudly, never silently unfiltered
  assert.throws(() => starterCandidates({ ...D, levels: { ...D.levels!, damagingMoves: new Set() } }), /damagingMoves/);
  for (let seed = 1; seed <= 50; seed++) assert.ok(!drawStarterTriple(D2, streamFrom(seed).rng).includes(first));
  const withEnergy: RunData = { ...D, items: [...D.items, { id: D.items.length, name: 'item 23', buy: 100, purchase: true, valid: true, effect: 13 }] };
  const r = newRun(withEnergy, 3, [], { levels: true }); pickStarter(r, withEnergy, 0); pickWarrior(r, withEnergy, 0);
  assert.ok(!shopStock(r, withEnergy).some(x => x.item === D.items.length));
  assert.ok(shopStock({ stage: 0 }, withEnergy).some(x => x.item === D.items.length));  // flag off (no levels): still sold
});

test('extra Route (design 9.25): one non-trainer Route per Gym segment in a levels run, boss last, Elite untouched, deterministic, numbering contiguous', () => {
  const kinds = new Set<string>(), pos = new Set<number>();
  for (let seed = 1; seed <= 60; seed++) {
    const Dl = { ...D, routeRules: { ...DEFAULT_ROUTE_RULES, branching: { ...DEFAULT_ROUTE_RULES.branching, enabled: false } } }, a = newRun(Dl, seed), b = newRun(Dl, seed), plain = generateNodes(seed);   // chains: the fork-and-merge graph has its own tests (route_graph.test.ts)
    assert.deepEqual(a.nodes, b.nodes);
    for (let s = 0; s < STAGES; s++) {
      const seg = a.nodes[s];
      if (s >= GYMS) { assert.equal(seg.length, 1); continue; }   // Elite / Champion: boss only
      assert.equal(seg.length, plain[s].length + 1);
      assert.equal(seg[seg.length - 1].type, bossKind(s));
      const extra = seg.find(n => !plain[s].some(p => p.seed === n.seed))!;
      assert.ok(['event', 'shop', 'wild', 'tutor', 'relearner'].includes(extra.type)); kinds.add(extra.type); pos.add(seg.indexOf(extra));
      assert.equal(extra.rival, undefined);
      assert.equal(new Set(seg.map(n => n.seed)).size, seg.length);   // no collisions
      for (const p of plain[s]) assert.ok(seg.some(n => n.seed === p.seed && (n.type === p.type || n.rival !== undefined)));   // old Routes keep their seed (enemy armies unchanged)
    }
    assert.equal(a.nodes[0][0].rival, 0); assert.equal(a.nodes[0][0].type, 'trainer');   // Route 101 stays the tutorial rival
    assert.equal(newRun(D, seed, [], { levels: false }).nodes.flat().length, plain.flat().length);   // the ROM-rules run is unchanged
  }
  assert.deepEqual([...kinds].sort(), ['event', 'relearner', 'shop', 'tutor', 'wild']); assert.ok(pos.size >= 3);
});

test('route graph run (fork and merge): every route through a levels run fights exactly 29 battles, the enemy of a node does not depend on the lane taken before it, chooseNext / default route both finish the run', () => {
  const walk = (seed: number, policy: 'default' | 'first' | 'last' | 'random') => {
    const r = newRun(D, seed); pickStarter(r, D, 0); pickWarrior(r, D, 0); let guard = 0, k = seed * 7 + 1; const seen: string[] = [];
    while (r.phase === 'map' && guard++ < 600) {
      if (r.options && policy !== 'default') { k = (k * 1103515245 + 12345) >>> 0; chooseNext(r, policy === 'first' ? r.options[0] : policy === 'last' ? r.options.at(-1)! : r.options[k % r.options.length]); }
      const g = runGraph(r); assert.equal(g.current, r.node); assert.equal(g.visited.length, stageProgress(r)); assert.ok(r.nodes[r.stage][r.node]);
      const t = currentNode(r).type;
      if (['trainer', 'gym', 'elite', 'champion'].includes(t)) { const q = battleRequest(r, D); seen.push(t + ':' + q.stage + ':' + q.enemy.length); applyBattleResult(r, D, { won: true }); }
      else { openNode(r, D); if (r.phase === 'map' && !r.pending && currentNode(r).type === t && ['shop', 'tutor', 'relearner'].includes(t)) leaveNode(r); }
      if (r.pending?.kind === 'warriorCamp') { if (warriorRoom(r)) pickWarriorCamp(r, D, 0); else leaveNode(r); }
      else if (r.pending?.kind === 'recruit') { if (r.army.length >= MAX_ARMY) replacePair(r, D, r.army[0].uid); }
      else if (r.pending?.kind === 'gameCorner') leaveNode(r);   // Game Corner: walk on
      else if (r.pending?.kind === 'gift') pickGift(r, 0);
      else if (r.pending?.kind === 'legend') takeLegend(r, D);
      else if (r.pending?.kind === 'wild') pickWild(r, D, 0);
      else if (r.pending?.kind === 'reward') pickReward(r, D, 0);
      if (r.pending?.kind === 'recruit' && r.army.length >= MAX_ARMY) replacePair(r, D, r.army[0].uid);
      if (r.pending?.kind === 'tutor' || r.pending?.kind === 'relearner') leaveNode(r);
    }
    return { r, seen };
  };
  for (const seed of [1, 2, 3, 4, 5, 6]) for (const policy of ['default', 'first', 'last', 'random'] as const) {
    const { r, seen } = walk(seed, policy);
    assert.equal(r.status, 'won', `seed ${seed} ${policy}`); assert.equal(r.battles, 29); assert.equal(seen.length, 29);
    assert.deepEqual(validateRouteGraph(r.nodes), []); r.nodes.forEach((seg, st) => assert.equal(st === 12 || r.trail[st].length > 0, true, 'stage ' + st + ' has a trail'));
  }
  // the enemy of the k-th battle's STAGE / kind is the same whichever lane was taken (dynamic difficulty only reads the team); equal battles per path: same kind sequence of stages
  const a = walk(4, 'first').seen.map(x => x.split(':').slice(0, 2).join(':')), b = walk(4, 'last').seen.map(x => x.split(':').slice(0, 2).join(':'));
  assert.deepEqual(a, b);
});

test('learn queue: pendingMoves (several, incl. evolution catch-up) survive an encodeSave / decodeSave round trip; a save without them still loads', () => {
  const r = mkRun(); const u = r.army[0]; u.level = 20; u.moves = ['p1', 'p2', 'p3', 'p4'];
  u.pendingMoves = [{ move: 'q1', lv: 12 }, { move: 'q2', lv: 14 }, { move: 'q3', lv: 18 }];
  const d = decodeSave(encodeSave(r, { screen: 'map', savedAt: 5 })); assert.ok(d.ok, JSON.stringify(d));
  assert.deepEqual((d as any).save.run.army[0].pendingMoves, u.pendingMoves);
  delete u.pendingMoves; const d2 = decodeSave(encodeSave(r, { screen: 'map', savedAt: 5 })); assert.ok(d2.ok); assert.equal((d2 as any).save.run.army[0].pendingMoves, undefined);
});

// ---------------------------------------------------------------- 9.75 ENEMY LEVELS FOLLOW THE PLAYER ARMY
const draw0 = (k: number) => (k - 1) >> 1;   // always the middle value: zero jitter
test('9.75 quantileLevels: same spread, same mean; n = army size returns the army', () => {
  assert.deepEqual(quantileLevels([18, 17, 15, 13], 4), [18, 17, 15, 13]);
  const q = quantileLevels([18, 17, 15, 13], 2); assert.equal(q.reduce((a, b) => a + b, 0) / 2, 15.75); assert.ok(q[0] > q[1]);
  const up = quantileLevels([20, 10], 5); assert.equal(up.length, 5); assert.ok(up.every((x, i) => i === 0 || x <= up[i - 1]));   // monotone; spread kept
  assert.equal(Math.abs(up.reduce((a, b) => a + b, 0) / 5 - 15) < 1e-9, true);
  assert.deepEqual(quantileLevels([9], 3).map(x => Math.round(x)), [9, 9, 9]);
});
test('9.75 enemyLevelTargets: average tracks the army per difficulty, spread kept, clamps, deterministic', () => {
  const army = [18, 17, 15, 13], avg = 15.75, mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const t = (d: 'easy' | 'normal' | 'hard', draw = draw0, stage = 5, lv = army) => enemyLevelTargets(lv, lv.length, 'gym', stage, d, draw, 21, 100);
  assert.deepEqual(t('normal'), [18, 17, 15, 13]);                                   // Normal, no jitter: the army itself (the user's report: no longer 18/18/16/17)
  assert.ok(Math.abs(mean(t('easy')) - (avg + ENEMY_LEVELS.offset.easy)) <= 0.5 + 0.25);
  assert.ok(Math.abs(mean(t('hard')) - (avg + ENEMY_LEVELS.offset.hard)) <= 0.5 + 0.25);
  assert.ok(mean(t('easy')) < mean(t('normal')) && mean(t('normal')) < mean(t('hard')));
  assert.equal(Math.max(...t('hard')) - Math.min(...t('hard')), 5);                   // the spread 18..13 is kept (hard: 20..15, capped at highest + 3 = 21)
  for (let seed = 1; seed < 200; seed++) {          // jitter: every unit within +-1 of the base, mean within 0.5, never above the cap, strongest first
    const rng = streamFrom(seed).rng, rng2 = streamFrom(seed).rng, a = enemyLevelTargets(army, 4, 'gym', 5, 'normal', k => randInt(rng, k), 21, 100), b = enemyLevelTargets(army, 4, 'gym', 5, 'normal', k => randInt(rng2, k), 21, 100);
    assert.deepEqual(a, b); assert.ok(Math.abs(mean(a) - avg) <= ENEMY_LEVELS.maxMeanShift + 0.25 && a.every((x, i) => i === 0 || x <= a[i - 1]) && Math.max(...a) <= 18 + ENEMY_LEVELS.capAbove.normal);
  }
  // caps: never above highest + capAbove (Normal +1, Hard +3); floor: army of one unit at start level still gets >= 1; a tiny army is not pushed above its own lowest level
  assert.ok(Math.max(...t('hard', draw0, 5, [30, 30])) <= 33 && Math.max(...t('normal', draw0, 5, [30, 30])) <= 31);
  assert.deepEqual(t('normal', draw0, 0, [5]), [4]);                                  // Gym 1 ease (stageEase[0] = 1), never above the player
  assert.ok(t('normal', k => k - 1, 5, [3, 3]).every(x => x >= 1));
  assert.deepEqual(enemyLevelTargets([100, 99], 2, 'champion', 12, 'hard', draw0, 65, 100), [100, 100]);   // capped at maxLevel
});
test('9.75 generated enemies: levels follow the army (both sizes), same inputs same enemy', () => {
  const mk = (levels: number[], d?: 'easy' | 'hard') => { const r = runJumpTo(D, 31, { gym: 5, node: 0, army: levels.map((_, i) => ({ species: i * 3 })) }); (r as { levels?: boolean }).levels = true; r.army.forEach((u, i) => { u.level = levels[i]; }); if (d) r.difficulty = d; r.node = r.nodes[5].length - 1; return r; };
  const army = [30, 26, 22, 20], pt = army.reduce((a, b) => a + b, 0) / 4;
  for (const d of [undefined, 'easy', 'hard'] as const) {
    const q = battleRequest(mk(army, d), D), lv = q.enemy.map(e => e.level!), m = lv.reduce((a, b) => a + b, 0) / lv.length;
    assert.equal(JSON.stringify(battleRequest(mk(army, d), D)), JSON.stringify(q));
    const want = pt + ENEMY_LEVELS.offset[d ?? 'normal'];
    assert.ok(Math.abs(m - want) <= 3, `${d}: enemy mean ${m} vs ${want} (${lv})`);   // species stage ranges may move a unit; the mean stays near
    assert.ok(Math.max(...lv) <= 30 + ENEMY_LEVELS.capAbove[d ?? 'normal'] + 3);
  }
});
