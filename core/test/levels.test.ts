// LEVEL RULES (Rules.levels, design choice, not ROM): src/levels.ts and its integration in damage.ts / battle.ts. Invented fixture species, hand-computed expectations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  levelStat, levelStats, parseDesignSpecies, moveCategory, categoryMapFromDesignMoves, effectivePower, levelsBase, levelsDamage, stabFactor,
  resolveLevelsConfig, clampLevel, applyAccuracyStage, LEVELS_DEFAULTS, newBattle, buildDamageCtx, calcDamage, estimateDamage, explainDamage, hitChance, streamOf, sfc32,
} from '../src/index.ts';
import type { GameData, SpeciesDesign } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

// six base values per fixture species (Gen V scale; invented)
const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design: Record<number, SpeciesDesign> = {
  0: mk(0, 80, 100, 40, 70, 50, 60),
  1: mk(1, 90, 60, 90, 60, 100, 30),
  2: mk(2, 50, 70, 70, 40, 40, 120),
  3: mk(3, 70, 50, 50, 50, 50, 50),
  4: mk(4, 60, 80, 110, 30, 30, 40),
};
const data: GameData = { ...fixtureData, design };

const lvSetup = (units: Parameters<typeof makeSetup>[1], cfg = {}) => ({ ...makeSetup(flatMap(8, 8), units, { levels: true, levelsConfig: cfg }), data });
const battle = (units: Parameters<typeof makeSetup>[1], cfg = {}) => newBattle(lvSetup(units, cfg), 7);

test('levelStat: Gen V shape; level 100 / bonus 0 gives back the ROM numbers (HP c = 2B + 110, other c = 2B + 5)', () => {
  assert.equal(levelStat('hp', 80, 50, 0), 140);      // floor(160 * 50 / 100) + 50 + 10
  assert.equal(levelStat('atk', 100, 50, 0), 105);    // floor(200 * 50 / 100) + 5
  assert.equal(levelStat('hp', 80, 100, 0), 270);     // 2 * 80 + 110
  assert.equal(levelStat('atk', 100, 100, 0), 205);   // 2 * 100 + 5
  assert.equal(levelStat('hp', 80, 1, 0), 12);        // floor(1.6) + 1 + 10
  assert.equal(levelStat('spe', 60, 50, 31), 80);     // floor((120 + 31) * 50 / 100) + 5 = 75 + 5
  assert.equal(levelStat('spe', 60, 50, 15), 72);     // floor(135 / 2) = 67 + 5
});

test('levelStats: bonus [hp, atk, def, spd] feeds HP / Atk+SpA / Def+SpD / Speed', () => {
  const s = levelStats(design[0], 50, [31, 0, 0, 0]);
  assert.equal(s.hp, 155);                            // floor(191 * .5) = 95 + 60
  assert.equal(s.atk, 105);
  const t = levelStats(design[0], 50, [0, 10, 20, 0]);
  assert.deepEqual([t.atk, t.spa, t.def, t.sdf], [110, 50, 85, 65]);   // floor((200+10)/2)+5, floor((80+10)/2)+5, floor((140+20)/2)+5, floor((100+20)/2)+5
});

test('parseDesignSpecies: reads the build-step rows (spd = Special Defense), rejects bad rows', () => {
  const r = parseDesignSpecies([{ index: 3, dex: 133, base: { hp: 55, atk: 55, spa: 39, def: 46, spd: 68, spe: 55 } }]);
  assert.deepEqual(r[3], { index: 3, dex: 133, base: { hp: 55, atk: 55, spa: 39, def: 46, sdf: 68, spe: 55 } });
  assert.equal(parseDesignSpecies({ data: [{ index: 0, base: { hp: 1, atk: 1, spa: 1, def: 1, spd: 1, spe: 1 } }] })[0].base.hp, 1);
  assert.throws(() => parseDesignSpecies([{ index: 0, base: { hp: 1 } }]));
  assert.throws(() => parseDesignSpecies('x'));
});

test('moveCategory: categoryByMove > dmgClass > type rule; categoryMapFromDesignMoves matches ROM names', () => {
  const cfg = resolveLevelsConfig();
  assert.equal(moveCategory(cfg, { ...fixtureData.moves[0] }), 'physical');            // type 0 Normal
  assert.equal(moveCategory(cfg, { ...fixtureData.moves[1] }), 'special');             // type 1 Fire
  assert.equal(moveCategory(cfg, { ...fixtureData.moves[1], dmgClass: 'physical' }), 'physical');
  assert.equal(moveCategory(resolveLevelsConfig({ categoryByMove: { 1: 'physical' } }), { ...fixtureData.moves[1], dmgClass: 'special' }), 'physical');
  const m = categoryMapFromDesignMoves({ data: [
    { rom_move: 'Poke', category: 'special' }, { rom_move: 'Zap', category: 'status' }, { rom_move: null, category: 'physical' }, { rom_move: 'Nope', category: 'physical' },
  ] }, fixtureData.moves);
  assert.deepEqual(m, { 0: 'special' });
});

test('effectivePower: power x powerScale rounded, levelPower wins, status stays 0', () => {
  const cfg = resolveLevelsConfig({ powerScale: 1.5 });
  assert.equal(effectivePower(cfg, { power: 25 }), 38);            // round(37.5)
  assert.equal(effectivePower(cfg, { power: 25, levelPower: 90 }), 90);
  assert.equal(effectivePower(cfg, { power: 0 }), 0);
  assert.equal(effectivePower(resolveLevelsConfig({ powerScale: 0.01 }), { power: 5 }), 1);   // at least 1
});

test('levelsBase / levelsDamage: Gen V formula, hand computed (doc 4.2 worked example)', () => {
  // Charmander lv 50 SpA 72, power 40 vs SpD 47 -> floor(floor(22*40*72/47)/50)+2 = 28; STAB 1.5 -> 42
  assert.equal(levelsBase(50, 40, 72, 47), 28);
  assert.equal(levelsDamage(50, 40, 72, 47, [1.5]), 42);
  assert.equal(levelsBase(50, 50, 92, 55), 38);                    // Machop reply
  assert.equal(levelsDamage(50, 50, 92, 55, [1.5]), 57);
  assert.equal(levelsBase(1, 1, 1, 1000), 2);                      // floors to the +2
  assert.equal(levelsBase(50, 40, 72, 0), levelsBase(50, 40, 72, 1));   // D < 1 counts as 1
  assert.equal(levelsBase(100, 100, 200, 100), 170);                // floor(42 * 100 * 200 / 100) = 8400, / 50 = 168, + 2
  assert.equal(levelsDamage(50, 40, 72, 47, [0]), 1);              // immune: min 1 (as the ROM clamp)
  // higher attacker level, same stats: strictly more damage
  assert.ok(levelsBase(80, 40, 72, 47) > levelsBase(50, 40, 72, 47));
});

test('stabFactor', () => {
  const cfg = resolveLevelsConfig();
  assert.equal(stabFactor(cfg, 1, [1]), 1.5);
  assert.equal(stabFactor(cfg, 2, [1, 2]), 1.5);
  assert.equal(stabFactor(cfg, 0, [1, 2]), 1);
  assert.equal(stabFactor(resolveLevelsConfig({ stab: 1.2 }), 1, [1]), 1.2);
});

test('config: defaults, overrides, level clamp', () => {
  assert.equal(resolveLevelsConfig(), LEVELS_DEFAULTS);
  assert.equal(resolveLevelsConfig({ powerScale: 2 }).stab, LEVELS_DEFAULTS.stab);
  const c = resolveLevelsConfig();
  assert.equal(clampLevel(c, undefined), 50);
  assert.equal(clampLevel(c, 0), 1);
  assert.equal(clampLevel(c, 250), 100);
  assert.equal(clampLevel(c, 33.9), 33);
});

test('newBattle with levels: level and max HP from the level formula; missing design data is a clear error', () => {
  const s = battle([{ ...unit(0, 0, 0, 1, 1), level: 50 }, { ...unit(1, 1, 1, 2, 1), level: 200, bonus: [31, 0, 0, 0] }, unit(2, 1, 2, 3, 1)]);
  assert.equal(s.units[0].level, 50); assert.equal(s.units[0].maxHp, 140); assert.equal(s.units[0].hp, 140);
  assert.equal(s.units[1].level, 100); assert.equal(s.units[1].maxHp, 321);   // level 100: 180 + 31 + 100 + 10
  assert.equal(s.units[2].level, 50);                                        // default level
  assert.throws(() => newBattle({ ...lvSetup([unit(0, 0, 0, 1, 1)]), data: fixtureData }, 1), /GameData.design/);
});

test('flag off: level and Link rules ignored, no `level` on the unit', () => {
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 99 }]), data }, 1);
  assert.equal(s.units[0].level, undefined);
  assert.equal(s.units[0].maxHp, 60);                                        // hpStat(link 100, base 60)
});

// ---- damage under levels -------------------------------------------------
const duel = (cfg = {}, a: object = {}, d: object = {}) => battle([{ ...unit(0, 0, 0, 1, 1), level: 50, ...a }, { ...unit(1, 1, 1, 2, 1), level: 50, ...d }], cfg);

test('damage: physical Poke (type 0, power 25 -> 38) Atk vs Def, x2 chart, STAB 1.5: hand computed 87', () => {
  const s = duel();
  const A = s.units[0], D = s.units[1], mv = fixtureData.moves[0];
  const ctx = { ...buildDamageCtx(s, A, D, mv), flank: 0 };   // the fixture's invented flank tables would add x1.1
  assert.ok(ctx.levels);
  const tr = explainDamage(A, D, mv, ctx);
  // Atk 105, Def (base 60) 65, T = 22, power 38: floor(22 * 38 * 105 / 65) = 1350, /50 = 27, + 2 = 29; type x2 = 58; STAB x1.5 = 87
  assert.equal(tr.atk, 105); assert.equal(tr.def, 65); assert.equal(tr.defAfter, 65); assert.equal(tr.T, 22); assert.equal(tr.baseInt, 1350);
  assert.equal(tr.baseDiv18, 29);
  assert.equal(tr.f28, 1); assert.equal(tr.f30, 2);
  assert.equal(estimateDamage(A, D, mv, ctx), 87);
  assert.ok(tr.abilityNotes!.includes('levels') && tr.abilityNotes!.includes('stab'));
});

test('damage: special move uses SpA vs SpD (and not the physical pair)', () => {
  const s = battle([{ ...unit(0, 0, 4, 1, 1), level: 50 }, { ...unit(1, 1, 3, 2, 1), level: 50 }]);   // Boommon (Atk 85 / SpA 115) vs Swimmon (50 / 50)
  const A = s.units[0], D = s.units[1], mv = fixtureData.moves[4];   // Blast type 2 = special, power 18 -> 27
  const tr = explainDamage(A, D, mv, buildDamageCtx(s, A, D, mv));
  assert.equal(tr.atk, 115); assert.equal(tr.def, 55);
  const phys = explainDamage(A, D, { ...mv, dmgClass: 'physical' }, buildDamageCtx(s, A, D, { ...mv, dmgClass: 'physical' }));
  assert.equal(phys.atk, 85);
  assert.ok(tr.baseDiv18 > phys.baseDiv18);
});

test('damage: Link, grade and the DEF 2/3 trick play no part under levels', () => {
  const lo = duel({}, { link: 30, grade: 0 }, { link: 20 });
  const hi = duel();
  const mv = fixtureData.moves[0];
  const dmg = (s: ReturnType<typeof duel>) => estimateDamage(s.units[0], s.units[1], mv, buildDamageCtx(s, s.units[0], s.units[1], mv));
  assert.equal(dmg(lo), dmg(hi));
  assert.equal(explainDamage(hi.units[0], hi.units[1], mv, buildDamageCtx(hi, hi.units[0], hi.units[1], mv)).defAfter, 65);   // SE: no 2/3
});

test('damage: STAB only for the attacker\'s own types; level matters; powerScale scales', () => {
  const s = duel();
  const A = s.units[0], D = s.units[1];
  const stab = fixtureData.moves[0], noStab = { ...fixtureData.moves[0], type: 2 };
  const ctxOf = (m: typeof stab) => ({ ...buildDamageCtx(s, A, D, m), flank: 0 });
  // type 2 vs species 1 (type 1): chart code 2 (half) -> compare the stab factor through the chain instead
  const t1 = explainDamage(A, D, stab, ctxOf(stab)), t2 = explainDamage(A, D, noStab, ctxOf(noStab));
  assert.equal(t1.chain.length, 11); assert.equal(t1.chain[10] / t1.chain[9], 1.5);
  assert.equal(t2.chain[10], t2.chain[9]);
  const hiLv = duel({}, { level: 80 });
  assert.ok(estimateDamage(hiLv.units[0], hiLv.units[1], stab, buildDamageCtx(hiLv, hiLv.units[0], hiLv.units[1], stab)) > estimateDamage(A, D, stab, ctxOf(stab)));
  const big = duel({ powerScale: 3 });
  assert.ok(estimateDamage(big.units[0], big.units[1], stab, buildDamageCtx(big, big.units[0], big.units[1], stab)) > estimateDamage(A, D, stab, ctxOf(stab)));
});

test('damage: terrain and flank stay in the chain (kept ROM modifiers); warrior Power / Wisdom play no part (level rules)', () => {
  const s = duel();
  const A = s.units[0], D = s.units[1], mv = fixtureData.moves[0];
  const base = estimateDamage(A, D, mv, buildDamageCtx(s, A, D, mv));
  assert.ok(estimateDamage(A, D, mv, { ...buildDamageCtx(s, A, D, mv), flank: 2 }) > base);       // x1.2
  assert.equal(estimateDamage(A, D, mv, { ...buildDamageCtx(s, A, D, mv), power: 100, wisdom: 0 }), base);   // f2c exactly 1.0 under levels
  assert.ok(estimateDamage(A, D, mv, { ...buildDamageCtx(s, A, D, mv), terrain: 3 }) > base);     // type 0 affinity on terrain 3
});

test('calcDamage under levels uses the spread: result within the ROM +-10 window of the pre-spread value', () => {
  const s = duel();
  const A = s.units[0], D = s.units[1], mv = fixtureData.moves[0];
  const ctx = buildDamageCtx(s, A, D, mv);
  const pre = estimateDamage(A, D, mv, ctx);
  const r = calcDamage(A, D, mv, ctx, streamOf(sfc32, sfc32.init(5)));
  assert.ok(!r.hit || (r.damage >= Math.floor(pre * 0.9) - 10 && r.damage <= pre + 10));
});

test('hit chance reads the LEVEL Speed under levels', () => {
  const s = duel();
  const A = s.units[0], D = s.units[1], mv = fixtureData.moves[0];
  const hc = hitChance(A, D, mv, buildDamageCtx(s, A, D, mv));
  assert.equal(hc.spdDiff, levelStat('spe', 60, 50) - levelStat('spe', 30, 50));    // 65 - 35
});

test('ACCURACY / EVASION stages (9.18): Gen V 3/9 .. 9/3, combined acc - eva clamped to -6..+6, floor(accuracy x multiplier); Speed term and flank unchanged; flag off keeps the ROM table', () => {
  const same = (extra = {}) => battle([{ ...unit(0, 0, 0, 1, 1), level: 50 }, { ...unit(1, 1, 0, 3, 1), level: 50, ...extra }]);   // same species and level: spdDiff 0
  const mv = { ...fixtureData.moves[0], acc: 100 };
  const pct = (s: ReturnType<typeof same>) => hitChance(s.units[0], s.units[1], mv, buildDamageCtx(s, s.units[0], s.units[1], mv));
  const s0 = same(); assert.equal(pct(s0).spdDiff, 0); assert.equal(pct(s0).acc, 100); assert.equal(pct(s0).chance, 100);
  // the multiplier table
  assert.deepEqual([-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map(e => applyAccuracyStage(100, e)), [33, 37, 42, 50, 60, 75, 100, 133, 166, 200, 233, 266, 300]);
  assert.equal(applyAccuracyStage(90, -2), 54);                                      // the 9.18 example: a 90 % move against +2 evasion
  // attacker -1 accuracy: 75 on a 100 % move (the user's rule), the same as +1 evasion on the target
  const a1 = same(); a1.units[0].stg = { acc: -1 }; assert.equal(pct(a1).acc, 75);
  const e1 = same(); e1.units[1].stg = { eva: 1 }; assert.equal(pct(e1).acc, 75);
  // combined: -1 acc and +1 eva = -2 (60), +2 acc and +1 eva = +1 (133); clamped to -6 (33) / +6 (300)
  const c2 = same(); c2.units[0].stg = { acc: -1 }; c2.units[1].stg = { eva: 1 }; assert.equal(pct(c2).acc, 60);
  const c3 = same(); c3.units[0].stg = { acc: 2 }; c3.units[1].stg = { eva: 1 }; assert.equal(pct(c3).acc, 133);
  const c4 = same(); c4.units[0].stg = { acc: -6 }; c4.units[1].stg = { eva: 6 }; assert.equal(pct(c4).acc, 33);
  // the Speed lever and the flank bonus are added / multiplied after: a faster attacker at -1 accuracy
  const f = battle([{ ...unit(0, 0, 0, 1, 1), level: 50 }, { ...unit(1, 1, 3, 3, 1), level: 50 }]); f.units[0].stg = { acc: -1 };
  const hf = hitChance(f.units[0], f.units[1], mv, buildDamageCtx(f, f.units[0], f.units[1], mv));
  assert.equal(hf.chance, Math.floor((75 + hf.adj) * (100 + 3 * hf.flank) / 100));
  // flag off: stg is ignored (the ROM accuracy table only)
  const off = newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 0, 1, 1), unit(1, 1, 0, 3, 1)], {}), 7); off.units[0].stg = { acc: -3 };
  assert.equal(hitChance(off.units[0], off.units[1], mv, buildDamageCtx(off, off.units[0], off.units[1], mv)).acc, 100);
});

// ---- flag OFF reproduces today's damage exactly (golden values captured from the engine before slice A) ----
test('flag off: damage numbers are exactly the pre-levels engine (golden cases)', () => {
  const s = newBattle(makeSetup(flatMap(8, 8), [
    { ...unit(0, 0, 0, 1, 1), link: 100, bonus: [5, 10, 3, 2] }, { ...unit(1, 1, 1, 2, 1), link: 70 }, { ...unit(2, 0, 2, 1, 3), link: 55, grade: 3 }, { ...unit(3, 1, 4, 2, 3), link: 100, bonus: [0, 31, 31, 0] },
  ]), 7);
  // [attacker, defender, move, estimateDamage, attacker maxHp, defender maxHp, baseDiv18]
  const golden = [[0,1,0,148,65,49,45],[0,1,1,39,65,49,24],[1,0,2,37,49,65,12],[2,3,3,21,28,65,8],[3,2,4,316,65,28,88],[2,1,0,28,28,49,12],[0,3,4,19,65,65,13]];
  for (const [a, d, m, dmg, ah, dh, b18] of golden) {
    const A = s.units[a], D = s.units[d], mv = fixtureData.moves[m];
    const ctx = buildDamageCtx(s, A, D, mv);
    assert.equal(ctx.levels, undefined);
    assert.equal(estimateDamage(A, D, mv, ctx), dmg, `dmg ${a}->${d} move ${m}`);
    assert.equal(A.maxHp, ah); assert.equal(D.maxHp, dh);
    assert.equal(explainDamage(A, D, mv, ctx).baseDiv18, b18);
    assert.equal(explainDamage(A, D, mv, ctx).chain.length, 10);     // no STAB step
  }
  // an explicit levels:false with a config present is the same engine
  const s2 = newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 0, 1, 1), unit(1, 1, 1, 2, 1)], { levels: false, levelsConfig: { powerScale: 9 } }), 7);
  const s3 = newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 0, 1, 1), unit(1, 1, 1, 2, 1)]), 7);
  const mv = fixtureData.moves[0];
  assert.equal(estimateDamage(s2.units[0], s2.units[1], mv, buildDamageCtx(s2, s2.units[0], s2.units[1], mv)),
    estimateDamage(s3.units[0], s3.units[1], mv, buildDamageCtx(s3, s3.units[0], s3.units[1], mv)));
});
