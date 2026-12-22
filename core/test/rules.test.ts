// Tests for the rules formulas, with INVENTED tables (see fixture.ts) and hand-computed expectations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GameData, MoveDef, Rng, Unit, UnitSetup, DamageCtx } from '../src/index.ts';
import {
  calcDamage, estimateDamage, explainDamage, hitChance, typeCode, typeEffectiveness, unitStats, flankValue, positionBreakdown, randInt,
  mathRand, mul32x32, streamOf, newBattle, reachableCells, dataFromTables, passClass, canEnd, mapFromGrid, flankTableForSlot,
} from '../src/index.ts';
import { fixtureData, flatMap, makeSetup, unit, T_WALL, T_WATER } from './fixture.ts';

const f = Math.fround;
const keys = (cs: { x: number; y: number }[]): string[] => cs.map((c) => c.x + ',' + c.y).sort();
const U = (id: number, species: number, x = 0, y = 0, dir = 0): Unit =>
  ({ id, side: id, species, warlord: -1, x, y, dir: dir as Unit['dir'], hp: 100, maxHp: 100, link: 100, grade: 2, bonus: [0, 0, 0, 0], stages: [4, 4, 4], item: -1,
    hasMoved: false, hasActed: false, status: 0 });
const D = fixtureData;
const withData = (patch: Partial<GameData>): GameData => ({ ...D, ...patch });

// A scripted RNG: each u32() pops the next value. u32For(n, r) is the u32 that makes rand(n) return r.
const u32For = (n: number, r: number): number => Math.ceil((r * 2 ** 32) / n);
/** The rand(21) the resolver draws and discards after a landed hit. */
const DISC = 0x0bad0bad;
function script(vals: number[]): Rng & { left(): number } {
  let i = 0;
  return { u32: () => { if (i >= vals.length) throw new Error('rng over-consumed'); return vals[i++]; }, left: () => vals.length - i };
}

// ---------------- RNG ----------------

test('mathRand matches an independent BigInt LCG for many seeds', () => {
  const M = 0x5d588b656c078965n, A = 0x269ec3n, MASK = (1n << 64n) - 1n;
  for (const seed of [0, 1, 7, 12345, 0x7fffffff, 0x80000000, 0xffffffff]) {
    let ref = BigInt(seed);
    const st = mathRand.init(seed);
    for (let i = 0; i < 2000; i++) {
      ref = (ref * M + A) & MASK;
      const got = mathRand.step(st);
      assert.equal(BigInt(got), ref >> 32n, 'seed ' + seed + ' step ' + i);
      assert.equal((BigInt(st[1]) << 32n) | BigInt(st[0]), ref);
    }
  }
});

test('mul32x32 equals the BigInt product', () => {
  const vals = [0, 1, 2, 0xffff, 0x10000, 0x7fffffff, 0x80000000, 0xdeadbeef, 0xffffffff, 0x6c078965, 0x5d588b65];
  for (const a of vals) for (const b of vals) {
    const [lo, hi] = mul32x32(a, b);
    assert.equal((BigInt(hi) << 32n) | BigInt(lo), BigInt(a) * BigInt(b), a + 'x' + b);
  }
});

test('randInt is floor(u32 * n / 2^32), n = 0 does not advance', () => {
  const st = mathRand.init(99), ref = mathRand.init(99), r = streamOf(mathRand, st);
  assert.equal(randInt(r, 0), 0);
  assert.deepEqual(st, ref); // untouched
  for (const n of [1, 2, 10, 21, 100, 1000, 65536, 0x7fffffff, 0xffffffff]) {
    const hi = mathRand.step(ref);
    assert.equal(BigInt(randInt(r, n)), (BigInt(hi) * BigInt(n)) >> 32n, 'n=' + n);
  }
  // the bounds: u32 = 0 -> 0, u32 = 2^32-1 -> n-1
  assert.equal(randInt({ u32: () => 0 }, 21), 0);
  assert.equal(randInt({ u32: () => 0xffffffff }, 21), 20);
  assert.equal(randInt({ u32: () => u32For(21, 13) }, 21), 13);
});

// ---------------- type chart ----------------

test('dual-type combine (invented 4-type chart)', () => {
  // atk type 0 vs def types: 0 neutral(0), 1 double(3), 2 half(2), 3 immune(1)
  const chart = {
    n: 4,
    code: [0, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    dualCombine: D.typeChart.dualCombine, codeMult: D.typeChart.codeMult,
  };
  const d = withData({ typeChart: chart });
  assert.equal(typeCode(d, 0, [0]), 0);
  assert.equal(typeCode(d, 0, [1]), 3);
  assert.equal(typeCode(d, 0, [0, 1]), 3);        // neutral x double = double
  assert.equal(typeCode(d, 0, [1, 2]), 0);        // double x half = neutral
  assert.equal(typeCode(d, 0, [1, 1]), 4);        // double x double = 4.0
  assert.equal(typeCode(d, 0, [2, 2]), 6);        // half x half = 0.25
  assert.equal(typeCode(d, 0, [3, 1]), 1);        // immune x anything = immune
  assert.equal(typeCode(d, 0, [1, 3]), 1);
  assert.equal(typeCode(d, 0, [1, 31]), 3);       // 31 = no second type
  assert.equal(typeCode(d, 31, [1]), 0);          // move without a type
  assert.equal(typeCode(d, 0, [31]), 0);
  assert.equal(typeEffectiveness(d, 0, [1, 1]), 400);
  assert.equal(typeEffectiveness(d, 0, [2, 2]), 25);
  assert.equal(typeEffectiveness(d, 0, [3]), 0);
  assert.equal(typeEffectiveness(d, 0, [1]), 200);
  // a code >= 4 from either type short-circuits to neutral (guard from the spec)
  const weird = withData({ typeChart: { ...chart, code: [0, 4, 2, 1, ...chart.code.slice(4)] } });
  assert.equal(typeCode(weird, 0, [1, 2]), 0);
  // real fixture species: Foomon is [water-ish 2, 0]; type 1 move hits 2 double and 0 half -> neutral
  assert.equal(typeEffectiveness(D, 1, D.species[2].types), 100);
  assert.equal(typeEffectiveness(D, 0, D.species[2].types), 50);
});

// ---------------- stats ----------------

test('unitStats: real stats from the unit record (Link, grade, bonus, stage)', () => {
  const u = { ...U(0, 0), link: 50, grade: 5 - 1, bonus: [0, 10, 0, 0] as [number, number, number, number], stages: [5, 4, 4] as [number, number, number] };
  // atk: base 50 + 10 = 60; L=50 -> 30; grade 4 -> floor(30*22/20) = 33; stage 5 = 3/2 -> floor(49.5) = 49
  assert.equal(unitStats(D, u).atk, 49);
  assert.equal(unitStats(D, U(0, 0)).atk, 50);          // neutral unit (link 100, grade 2): stat = base
  assert.equal(unitStats(D, U(0, 0)).def, 40);
  assert.equal(unitStats(D, { ...U(0, 0), link: 1 }).spd, 1);   // clamped to >= 1
});

// ---------------- damage: hand-computed example ----------------

test('damage: step-by-step hand computation with float32 rounding', () => {
  // Attacker Testmon (type 0, ATK 50, SPD 30) on a rough cell (terrain 3: type 0 has affinity in the fixture)
  // hits Dummymon (type 1, DEF 50, SPD 20) with Poke (type 0, power 25, acc 100).
  //  code[0][1] = 3 (super effective) -> f30 = 2.0 and DEF 50 -> floor(2*50/3) = 33
  //  Link 100: T = floor(200/20) + 2 = 12;  base = floor(floor(25 * (50*12)) / 33) = floor(15000/33) = 454
  //  base = floor(454/18) + 2 = 25 + 2 = 27
  const a = U(0, 0), d = U(1, 1);
  const move = D.moves[0];
  const ctx: DamageCtx = {
    data: D, terrain: 3, flank: 1, heightDiff: 0,
    linkMult: 1.5, power: 20, wisdom: 10,   // f28 = 1.5, f2c = 220/210
  };
  const tr = explainDamage(a, d, move, ctx);
  assert.equal(tr.typeCode, 3);
  assert.equal(tr.atk, 50); assert.equal(tr.def, 50); assert.equal(tr.defAfter, 33); assert.equal(tr.T, 12);
  assert.equal(tr.baseInt, 454); assert.equal(tr.baseDiv18, 27);
  assert.equal(tr.f30, 2); assert.equal(tr.f34, f(1.2)); assert.equal(tr.f28, 1.5);
  assert.equal(tr.f2c, f(220 / 210)); assert.equal(tr.f38, f(1.1)); assert.equal(tr.f3c, 1);
  // chain, every step rounded to binary32 (values written out):
  //  27 -> *2 = 54 -> *1.2f = 64.80000305175781 (54*1.2000000476837158 rounds to a multiple of 2^-17)
  //  -> *1 -> *1 (strikes, f24) -> *1.5 = 97.20000457763672 -> *1.0476191f = 101.82858276367188
  //  -> *1.1f = 112.01144409179688 -> *1 -> *1;  trunc = 112
  assert.deepEqual(tr.chain, [27, 54, 64.80000305175781, 64.80000305175781, 64.80000305175781, 97.20000457763672,
    101.82858276367188, 112.01144409179688, 112.01144409179688, 112.01144409179688]);
  assert.equal(tr.preSpread, 112);
  assert.equal(estimateDamage(a, d, move, ctx), 112);
  // hit chance: acc 100; spd diff 10 -> trunc(10/3) = 3; chance = 103, flank 1 -> floor(103*103/100) = 106
  assert.deepEqual(tr.hitChance, { acc: 100, spdDiff: 10, adj: 3, flank: 1, chance: 106, pct: 100 });

  // spread. rand order: hit roll rand(100), rand(21), optionally rand(10).
  const run = (r21: number, r10: number): { damage: number; left: number } => {
    const rng = script([u32For(100, 0), DISC, u32For(21, r21), u32For(10, r10), 0xdead]);
    const res = calcDamage(a, d, move, ctx, rng);
    assert.equal(res.hit, true); assert.equal(res.crit, false); assert.equal(res.effectiveness, 200);
    return { damage: res.damage, left: rng.left() };
  };
  // r=10: t = trunc(112*100/100) = 112, t+10 >= 112 -> damage = t, no rand(10) draw
  assert.deepEqual(run(10, 3), { damage: 112, left: 2 });
  // r=5: t = trunc(112*105/100) = 117; 117 > 122? no; 127 >= 112 -> 117
  assert.deepEqual(run(5, 3), { damage: 117, left: 2 });
  // r=0: t = trunc(112*110/100) = 123 > 112+10 -> damage + rand(10) = 112 + 7
  assert.deepEqual(run(0, 7), { damage: 119, left: 1 });
  // r=20: t = trunc(112*90/100) = 100; 100+10 >= 112? no -> damage - min(damage, rand(10)) = 112 - 4
  assert.deepEqual(run(20, 4), { damage: 108, left: 1 });
});

test('damage: float32 rounding at every step changes the result vs plain doubles', () => {
  // Dummymon (ATK 40) uses Zap (type 1) at power 1 on Dummymon (DEF 50): neutral.
  // base = floor(floor(1*(40*12))/50) = 9; floor(9/18)+2 = 2.
  // f28 = 1.05f = 1.0499999523, f2c = 200/210 -> 0.95238095522. 2 * 1.05f = 2.0999999046 exactly;
  // * 0.95238095522 = 1.99999988... which rounds (binary32) to 1.9999998807907104 -> trunc 1.
  // With plain doubles 2 * 1.05 * (200/210) = 2.0 -> trunc 2.
  const a = U(0, 1), d = U(1, 1);
  const move: MoveDef = { id: 9, name: 'Tap', type: 1, power: 1, acc: 100, shape: 0 };
  const ctx: DamageCtx = { data: D, linkMult: 1.05, wisdom: 10 };
  const tr = explainDamage(a, d, move, ctx);
  assert.equal(tr.baseDiv18, 2);
  assert.equal(tr.chain[5], 2.0999999046325684);
  assert.equal(tr.chain[6], 1.9999998807907104);
  assert.equal(estimateDamage(a, d, move, ctx), 1);
  assert.equal(Math.trunc(2 * 1.05 * (200 / 210)), 2); // what an unrounded double chain would give
});

test('damage: no STAB, no crit; same-type move is not boosted', () => {
  const a = U(0, 0), d = U(1, 0); // Testmon (type 0) uses a type-0 move on a type-0 target: neutral, no STAB
  const tr = explainDamage(a, d, D.moves[0], { data: D });
  // ATK 50, DEF 40 (not SE): base = floor(25*600/40)=375; floor(375/18)+2 = 22; neutral; f28 = 1.5 at Link 100 (applied by default) -> 33
  assert.equal(tr.baseDiv18, 22); assert.equal(tr.f28, 1.5);
  assert.equal(tr.preSpread, 33);
  const res = calcDamage(a, d, D.moves[0], { data: D }, script([u32For(100, 0), DISC, u32For(21, 10)]));
  assert.equal(res.damage, 33); assert.equal(res.crit, false);
});

test('damage: terrain affinity, height and flank factors', () => {
  const a = U(0, 0), d = U(1, 1);
  const f34 = (terrain: number): number => explainDamage(a, d, D.moves[0], { data: D, terrain }).f34;
  assert.equal(f34(3), f(1.2));
  assert.equal(f34(0), 1);
  assert.equal(f34(-1), 1);
  // ids >= 25 and 27 never give the bonus even if the table says 1
  const aff = D.tables.terrainAffinity.map((r) => r.slice());
  aff[0][25] = 1; aff[0][26] = 1; aff[0][27] = 1; aff[0][24] = 1;
  const d2 = withData({ tables: { ...D.tables, terrainAffinity: aff } });
  const g = (terrain: number): number => explainDamage(a, d, d2.moves[0], { data: d2, terrain }).f34;
  assert.equal(g(24), f(1.2)); assert.equal(g(25), 1); assert.equal(g(26), 1); assert.equal(g(27), 1);
  // second type counts too: Foomon [2,0] has type 0
  assert.equal(explainDamage(U(2, 2), d, D.moves[0], { data: D, terrain: 3 }).f34, f(1.2));
  assert.equal(explainDamage(U(2, 1), d, D.moves[0], { data: D, terrain: 3 }).f34, 1);   // type 1 only

  // height factor only for categories 6, 7, 12, 13
  const hv = (cat: number | undefined, dh: number): number =>
    explainDamage(a, d, { ...D.moves[0], category: cat }, { data: D, heightDiff: dh }).f3c;
  assert.equal(hv(6, -4), f(0.8)); assert.equal(hv(6, -3), f(0.8)); assert.equal(hv(6, -2), f(0.9));
  assert.equal(hv(6, -1), 1); assert.equal(hv(6, 0), 1); assert.equal(hv(7, 1), f(1.1)); assert.equal(hv(12, 2), f(1.1));
  assert.equal(hv(13, 3), f(1.2)); assert.equal(hv(13, 9), f(1.2));
  assert.equal(hv(5, 3), 1); assert.equal(hv(undefined, -3), 1);

  // flank factor f38 = (100 + 10n)/100
  for (const n of [0, 1, 2]) assert.equal(explainDamage(a, d, D.moves[0], { data: D, flank: n }).f38, f((100 + 10 * n) / 100));
});

test('flankValue: the range-table slot of the defender cell (turned to the attacker facing) picks the table; ranged ids give 0', () => {
  //: slots 4..6 -> table 0, 3 -> 1, 7 -> 2, anything else (front row, distance 2, not in the table) -> 3
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, -1].map(flankTableForSlot), [3, 3, 3, 1, 0, 0, 0, 2, 3, 3, 3]);
  // fixture tables: table k entry i = (i + k) % 3; n = table[defFacing * 4 + atkFacing]
  const mv = D.moves[0];
  assert.equal(flankValue(D, mv, 2, 2, 0, 3, 2, 0), 1);   // facing N, defender east = slot 3 -> table 1, index 0
  assert.equal(flankValue(D, mv, 2, 2, 0, 1, 2, 0), 2);   // slot 7 -> table 2
  assert.equal(flankValue(D, mv, 2, 2, 0, 2, 1, 0), 0);   // slot 1 (front) -> table 3
  assert.equal(flankValue(D, mv, 2, 2, 1, 2, 3, 0), 2);   // facing E turns slot 3 (1,0) to (0,1): table 1, index 1
  assert.equal(flankValue(D, mv, 2, 2, 0, 5, 5, 0), 0);   // not in the table -> table 3
  for (const id of [4, 5, 13, 14]) assert.equal(flankValue(D, { ...mv, rangeId: id }, 2, 2, 0, 1, 2, 0), 0);
  assert.equal(flankValue(D, { ...mv, rangeId: 6 }, 2, 2, 0, 1, 2, 0), 2);
});

test('damage: immunity (code 1): the resolver clamps to 1 without a spread draw but the caller discards it, so the target takes 0 [C]', () => {
  const chart = { ...D.typeChart, code: [1, 3, 2, 2, 0, 3, 3, 2, 0] }; // type 0 -> type 0 immune
  const d = withData({ typeChart: chart });
  const rng = script([u32For(100, 0), 0xdead, 0xbeef]);
  const res = calcDamage(U(0, 0), U(1, 0), d.moves[0], { data: d }, rng);
  assert.equal(res.effectiveness, 0);
  assert.equal(res.damage, 0);
  assert.equal(rng.left(), 2); // only the hit roll was consumed
  assert.equal(estimateDamage(U(0, 0), U(1, 0), d.moves[0], { data: d }), 0);   // the AI / UI preview agrees: no value in attacking an immune target
});

test('damage: clamps to 999 and to at least 1', () => {
  const a = U(0, 0), d = U(1, 0);
  const big = estimateDamage(a, d, D.moves[0], { data: D, abilityMult24: 1000 });
  assert.equal(big, 999);
  // spread cannot push past 999
  const res = calcDamage(a, d, D.moves[0], { data: D, abilityMult24: 1000, autoHit: true }, script([DISC, u32For(21, 0), u32For(10, 9)]));
  assert.equal(res.damage, 999);
  assert.equal(estimateDamage(a, d, D.moves[0], { data: D, abilityMult24: 0 }), 1);
});

test('estimateDamage is RNG-free and equals the middle spread (rand(21) = 10)', () => {
  const a = U(0, 0), d = U(1, 1);
  const ctx: DamageCtx = { data: D, flank: 2 };
  const est = estimateDamage(a, d, D.moves[0], ctx);
  const res = calcDamage(a, d, D.moves[0], { ...ctx, autoHit: true }, script([DISC, u32For(21, 10)]));
  assert.equal(res.damage, est);
});

// ---------------- accuracy ----------------

test('hit chance: speed term, stage tables, flank multiplier and edge cases', () => {
  const sp = (spd: number): GameData => withData({ species: D.species.map((s) => ({ ...s, spd })) });
  const speciesWith = (sa: number, sd: number): GameData =>
    withData({ species: [{ ...D.species[0], spd: sa }, { ...D.species[1], spd: sd }] });
  const hc = (d: GameData, ctxPatch: Partial<DamageCtx> = {}, mv: MoveDef = D.moves[0]) =>
    hitChance(U(0, 0), U(1, 1), mv, { data: d, ...ctxPatch });
  assert.equal(hc(sp(30)).chance, 100);                                  // equal speed
  assert.equal(hc(speciesWith(30, 20)).adj, 3);                          // +10 -> trunc(10/3)
  assert.equal(hc(speciesWith(20, 30)).adj, -3);                         // -10 -> trunc(-10/3) = -3 (toward zero)
  assert.equal(hc(speciesWith(10, 400)).spdDiff, -100);                  // clamped at -100
  assert.equal(hc(speciesWith(10, 400)).adj, -33);                       // trunc(-100/3), not -34
  assert.equal(hc(speciesWith(10, 400)).chance, 67);
  assert.equal(hc(speciesWith(400, 10)).adj, 100);                       // upper clamp: min(100, 130)
  assert.equal(hc(speciesWith(400, 10)).chance, 200);
  assert.equal(hc(speciesWith(400, 10)).pct, 100);                       // displayed percent is capped
  // charisma weight: w = 1 + 250/500 = 1.5 -> trunc(1.5 * 3) = 4
  assert.equal(hc(speciesWith(30, 20), { charisma: 250 }).adj, 4);
  // accuracy stage: floor(A0 * num / den)
  assert.equal(hc(sp(30), { accStage: 0 }).acc, 20);                     // 100 * 1/5
  assert.equal(hc(sp(30), { accStage: 8 }).acc, 300);                    // 100 * 3/1
  assert.equal(hc(sp(30), { accStage: 5 }, { ...D.moves[0], acc: 90 }).acc, 135);   // 90 * 3/2
  assert.equal(hc(sp(30), { accStage: 1 }, { ...D.moves[0], acc: 90 }).acc, 22);    // floor(90 * 1/4)
  // flank multiplier floor(chance * (100 + 3n) / 100)
  assert.equal(hc(speciesWith(10, 400), { flank: 2 }).chance, 71);       // floor(67 * 106 / 100)
  assert.equal(hc(speciesWith(10, 400), { flank: 1 }).chance, 69);       // floor(67 * 103 / 100)
});

test('hit roll: rand(100)+1 > chance misses; roll == chance hits', () => {
  const d = withData({ species: [{ ...D.species[0], spd: 10 }, { ...D.species[1], spd: 400 }] }); // chance 67
  const run = (r: number): { hit: boolean; damage: number; left: number } => {
    const rng = script([u32For(100, r), DISC, u32For(21, 10), 0xdead]);
    const res = calcDamage(U(0, 0), U(1, 1), d.moves[0], { data: d }, rng);
    return { hit: res.hit, damage: res.damage, left: rng.left() };
  };
  assert.equal(run(66).hit, true);    // roll 67 == chance
  assert.equal(run(0).hit, true);     // roll 1
  const miss = run(67);               // roll 68 > 67
  assert.equal(miss.hit, false); assert.equal(miss.damage, 0);
  assert.equal(miss.left, 3);         // a miss consumes only the hit roll
  assert.equal(run(99).hit, false);
  // chance exactly 100 or more never misses (max roll is 100)
  const sure = script([u32For(100, 99), DISC, u32For(21, 10)]);
  assert.equal(calcDamage(U(0, 0), U(1, 1), D.moves[0], { data: D }, sure).hit, true);
  // chance <= 0 always misses (min roll is 1)
  const never = withData({ moves: [{ ...D.moves[0], acc: 0 }, ...D.moves.slice(1)] });
  const r0 = script([u32For(100, 0), DISC, u32For(21, 10)]);
  const dd = withData({ ...never, species: D.species.map((s) => ({ ...s, spd: 30 })) });
  assert.equal(calcDamage(U(0, 0), U(1, 1), dd.moves[0], { data: dd }, r0).hit, false);
  // autoHit skips the hit roll
  const auto = script([DISC, u32For(21, 10)]);
  assert.equal(calcDamage(U(0, 0), U(1, 1), dd.moves[0], { data: dd, autoHit: true }, auto).hit, true);
  assert.equal(auto.left(), 0);
});

// ---------------- movement: height steps ----------------

function strip(cells: { h?: number; e: number[] }[]) {
  return flatMap(cells.length, 1, (m) => { cells.forEach((c, i) => { m.cells[i] = { h: c.h || 0, t: 0, e: c.e }; }); });
}
const reach = (map: ReturnType<typeof strip>, species: number): string[] => {
  const s = newBattle(makeSetup(map, [unit(0, 0, species, 0, 0), unit(1, 1, 0, map.w - 1, map.h - 1)]), 1);
  return keys(reachableCells(s, 0));
};

test('height step: <= 2.0 units between shared-edge midpoints, <= 4.0 with the jump flag', () => {
  // [N, E, S, W] edge heights in 1/100 units; step 0 -> 1 compares cells[0].E with cells[1].W
  const mk = (w: number) => strip([{ e: [0, 0, 0, 0] }, { e: [0, 0, 0, w] }, { e: [0, 0, 0, 0] }, { e: [0, 0, 0, 0] }]);
  assert.deepEqual(reach(mk(200), 0).slice(0, 2), ['0,0', '1,0']);       // exactly 2.0: allowed
  assert.deepEqual(reach(mk(201), 0), ['0,0']);                           // 2.01: blocked
  assert.equal(reach(mk(201), 2).includes('1,0'), true);                  // jumper (Foomon): 2.01 is fine
  assert.deepEqual(reach(mk(400), 2).includes('1,0'), true);              // exactly 4.0 with jump
  assert.deepEqual(reach(mk(401), 2), ['0,0']);                           // 4.01: blocked even with jump
  assert.deepEqual(reach(mk(-200), 0).includes('1,0'), true);             // downhill symmetric
  assert.deepEqual(reach(mk(-201), 0), ['0,0']);
  // only the shared edge matters: huge centre difference, equal edges -> passable
  const centres = strip([{ h: 0, e: [0, 700, 0, 0] }, { h: 5000, e: [0, 0, 0, 700] }, { e: [0, 0, 0, 0] }, { e: [0, 0, 0, 0] }]);
  assert.equal(reach(centres, 0).includes('1,0'), true);
  // the other edges of the cells are irrelevant for this step
  const other = strip([{ e: [0, 0, 9999, 9999] }, { e: [9999, 9999, 9999, 0] }, { e: [0, 0, 0, 0] }, { e: [0, 0, 0, 0] }]);
  assert.equal(reach(other, 0).includes('1,0'), true);
});

test('height step works on the vertical axis too (N edge of the lower row, S edge of the upper)', () => {
  const cells = Array.from({ length: 3 }, () => ({ h: 0, t: 0, e: [0, 0, 0, 0] }));
  const map = { w: 1, h: 3, cells };
  map.cells[0].e = [0, 0, 150, 0];      // row 0 S edge
  map.cells[1].e = [350, 0, 0, 0];      // row 1 N edge: 2.0 above row 0's S edge
  const s = newBattle(makeSetup(map, [unit(0, 0, 0, 0, 0), unit(1, 1, 0, 0, 2)]), 1);
  assert.deepEqual(keys(reachableCells(s, 0)), ['0,0', '0,1']);
  map.cells[1].e = [351, 0, 0, 0];
  const s2 = newBattle(makeSetup(map, [unit(0, 0, 0, 0, 0), unit(1, 1, 0, 0, 2)]), 1);
  assert.deepEqual(keys(reachableCells(s2, 0)), ['0,0']);
});

// ---------------- data adapter ----------------

test('dataFromTables builds GameData from decoded rows + rules (invented rows)', () => {
  const tables = {
    Pokemon: [
      { index: 0, name: 'A', hp: 100, atk: 10, def: 20, spd: 30, type1: 2, type2: 31, move: 1, mov: 3, ability1: 7, ability2: 511, ability3: 511 },
      { index: 1, name: 'B', hp: 90, atk: 11, def: 21, spd: 31, type1: 0, type2: 1, move: 0, mov: 4, ability1: 511, ability2: 511, ability3: 511 },
    ],
    WazaRange: [{ index: 0, mask: 1 }, { index: 1, mask: 2 }, { index: 2, mask: 0 }, { index: 3, mask: 0 }, { index: 4, mask: 0xaa }],
    Waza: [
      { index: 0, name: 'M0', type: 0, power: 5, accuracy: 100, range: 1, f1c_unk26: 6, effect_a_id: 64, effect_b_id: 12, effect_b_chance: 30 },
      { index: 1, name: 'M1', type: 1, power: 0, accuracy: 90, range: 4 },
    ],
  };
  const row = (v: number): number[] => Array.from({ length: 17 }, () => v);
  const rules = {
    typeChart: { n: 17, code: Array.from({ length: 17 }, () => row(0)), dualCombine: [[0, 1, 2, 3], [1, 1, 1, 1], [2, 1, 6, 0], [3, 1, 0, 4]],
      codeMult: [1, 0, 0.5, 2, 4, 0, 0.25] },
    terrainAffinity: [row(0)],
    accuracyStage: { num: [1, 1, 1, 1, 1, 1, 1, 1, 1], den: [1, 1, 1, 1, 1, 1, 1, 1, 1] },
    statStage: { normal: [[1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1]] },
    flankTables: { '0x20': [0, 1], '0x10': [2, 3], '0x30': [4, 5], '0x40': [6, 7] },
    rangeGeometry: { offsets: [[0, 0], [0, -1]], seedCounts: [1, 0, 0, 0], seedRows: [[0, 1], [], [], []], heightLimit: 3, alwaysAllowedMoves: [0] },
  };
  const d = dataFromTables(tables, rules, { speciesIndices: [1, 0] });
  assert.deepEqual(d.species.map((s) => [s.id, s.name, s.types]), [[0, 'B', [0, 1]], [1, 'A', [2]]]);
  assert.equal(d.species[1].ability, 7); assert.equal(d.species[0].ability, -1);
  assert.equal(d.moves[0].category, 6); assert.deepEqual(d.moves[0].effects, [{ id: 12, chance: 30 }]);
  assert.equal(d.moves[1].rangeId, 4);
  assert.ok(d.shapes[d.moves[1].shape] && d.shapes.every((s, i) => s.id === i));
  assert.equal(d.shapes[4].mask, 0xaa); assert.deepEqual(d.range.offsets[1], { dx: 0, dy: -1 }); assert.equal(d.range.heightLimit, 3);
  assert.deepEqual(d.tables.flankTables, [[2, 3], [0, 1], [4, 5], [6, 7]]);     // sorted by address
  assert.equal(d.typeChart.code.length, 289);
  assert.equal(d.terrains[26].blocks, true); assert.equal(d.terrains[0].blocks, false);
  newBattle({ data: d, map: flatMap(3, 3), rules: makeSetup(flatMap(1, 1), []).rules, units: [
    { id: 0, side: 0, species: 0, warlord: -1, x: 0, y: 0 }, { id: 1, side: 1, species: 1, warlord: -1, x: 2, y: 2 }] }, 1);
});

test('dataFromTables: Warlords rows become WarlordDef (id = row, stats capped at 100, skill 73 / null = -1); absent = the None placeholder', () => {
  const base = { Pokemon: [{ index: 0, name: 'A', hp: 1, atk: 1, def: 1, spd: 1, type1: 0, type2: 31, move: 0, mov: 3, ability1: 511, ability2: 511, ability3: 511 }],
    WazaRange: [{ index: 0, mask: 1 }], Waza: [{ index: 0, name: 'M', type: 0, power: 1, accuracy: 100, range: 0 }] };
  const row = (v: number): number[] => Array.from({ length: 17 }, () => v);
  const rules = {
    typeChart: { n: 17, code: Array.from({ length: 17 }, () => row(0)), dualCombine: [[0, 1, 2, 3], [1, 1, 1, 1], [2, 1, 6, 0], [3, 1, 0, 4]], codeMult: [1, 0, 0.5, 2, 4, 0, 0.25] },
    terrainAffinity: [row(0)], accuracyStage: { num: [1, 1, 1, 1, 1, 1, 1, 1, 1], den: [1, 1, 1, 1, 1, 1, 1, 1, 1] },
    statStage: { normal: [[1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1]] },
    flankTables: { '0x20': [0], '0x10': [0], '0x30': [0], '0x40': [0] },
    rangeGeometry: { offsets: [[0, 0], [0, -1]], seedCounts: [1, 0, 0, 0], seedRows: [[0, 1], [], [], []], heightLimit: 3, alwaysAllowedMoves: [] },
  };
  assert.deepEqual(dataFromTables(base, rules).warlords, [{ id: 0, name: 'None', skill: -1 }]);
  const d = dataFromTables({ ...base, Warlords: [{ index: 0, name: 'Testlord', power: 80, wisdom: 40, charisma: 120, saihai: 5 },
    { index: 1, name: 'Nobody', power: 10, wisdom: 20, charisma: 30, saihai: 73 }, { index: 2, name: 'Skillless', power: 1, wisdom: 2, charisma: 3, saihai: null }] }, rules);
  assert.deepEqual(d.warlords[0], { id: 0, name: 'Testlord', skill: 5, power: 80, wisdom: 40, charisma: 100 });
  assert.equal(d.warlords[1].skill, -1); assert.equal(d.warlords[2].skill, -1);
  assert.throws(() => dataFromTables({ ...base, Warlords: [{ index: 1, name: 'x', power: 0, wisdom: 0, charisma: 0 }] }, rules), /index order/);
  assert.equal(dataFromTables({ ...base, Warlords: [{ index: 0, name: 'Her', power: 1, wisdom: 1, charisma: 1, saihai: 0, female: true }] }, rules).warlords[0].female, true);
  // Saihai rows -> SaihaiDef: slots (effect1, param) (effect2, effect2_arg) (effect3, w18_a), 64 dropped; target = turns
  assert.equal(dataFromTables(base, rules).saihai, undefined);
  const sd = dataFromTables({ ...base, Saihai: [
    { index: 0, name: 'Invented A', param: 2, effect1: 0, effect2: 5, effect2_arg: 1, effect3: 64, w18_a: 9, target: 3, area: 1 },
    { index: 1, name: 'Invented B', param: 0, effect1: 7, effect2: 64, effect2_arg: 0, effect3: 64, w18_a: 0, target: 0, area: 2 }] }, rules).saihai;
  assert.deepEqual(sd, [{ id: 0, name: 'Invented A', effects: [{ id: 0, arg: 2 }, { id: 5, arg: 1 }], turns: 3, area: 1 },
    { id: 1, name: 'Invented B', effects: [{ id: 7, arg: 0 }], turns: 0, area: 2 }]);
  // the adapter's warlords drive f2c = (200 + Power of the attacker's warlord) / (200 + Wisdom of the defender's warlord)
  const dd = { ...D, warlords: d.warlords };
  assert.equal(explainDamage({ ...U(0, 0), warlord: 0 }, { ...U(1, 1), warlord: 0 }, D.moves[0], { data: dd }).f2c, f(280 / 240));
  assert.equal(explainDamage({ ...U(0, 0), warlord: 1 }, { ...U(1, 1), warlord: -1 }, D.moves[0], { data: dd }).f2c, f(210 / 200));
});

// ---------------- real movement rules ----------------
// Synthetic species: 0 plain walker, 1 Flying, 2 Water, 3 Fire, 4 Ghost, 5 Ground, 6 Ice, 7 Electric.
{
  type MC = { h: number; t: number; m?: number; g?: number };
  const mk = (id: number, types: number[], mov = 3, ability = -1) => ({ ...D.species[0], id, name: 'm' + id, types, mov, ability });
  const mdata: GameData = { ...D, realMovement: true, typeChart: { ...D.typeChart, n: 17, code: new Array(289).fill(0) },
    terrains: Array.from({ length: 64 }, (_, i) => ({ id: i, name: 't' + i, blocks: false, water: false })),
    species: [mk(0, [0]), mk(1, [0, 9]), mk(2, [2]), mk(3, [1]), mk(4, [13]), mk(5, [8]), mk(6, [5]), mk(7, [3])] };
  const FLY = 1, WATER = 2, FIRE = 3, GHOST = 4, GROUND = 5, ICE = 6, ELEC = 7;
  const mstate = (w: number, h: number, edit: (c: MC[]) => void,
    units: { id: number; side: number; species: number; x: number; y: number; ability?: number }[]) => {
    const map = flatMap(w, h, (m) => edit(m.cells));
    const setup = { ...makeSetup(map, units.map((u) => ({ ...unit(u.id, u.side, u.species, u.x, u.y), ...(u.ability !== undefined ? { ability: u.ability } : {}) }))), data: mdata };
    return newBattle(setup, 1);
  };
  const reach = (st: ReturnType<typeof mstate>, id = 0) => keys(reachableCells(st, id));
  const row = (cs: string[], y: number) => cs.filter((k) => k.endsWith(',' + y)).map((k) => +k.split(',')[0]).sort((a, b) => a - b);
  // 9x1 corridor, unit at x=0 (range 3); cell 2 gets terrain t / margin m / gimmick class g
  const corridor = (t: number, species: number, ability?: number, m?: number, g?: number) =>
    mstate(9, 1, (c) => { c[2].t = t; if (m) c[2].m = m; if (g !== undefined) c[2].g = g; }, [{ id: 0, side: 0, species, x: 0, y: 0, ability }]);
  const R = (st: ReturnType<typeof mstate>) => row(reach(st), 0);

  test('movement: passClass by terrain, margin, gimmick hook, void fallback', () => {
    assert.equal(passClass({ h: 0, t: 2 }), 3); assert.equal(passClass({ h: 0, t: 3 }), 3); assert.equal(passClass({ h: 0, t: 1 }), 3);
    assert.equal(passClass({ h: 0, t: 0 }), 0); assert.equal(passClass({ h: 0, t: 4, m: 1 }), 1);
    assert.equal(passClass({ h: 0, t: 4, g: 1 }), 1); assert.equal(passClass({ h: 0, t: 4, g: 2 }), 2);
    assert.equal(passClass({ h: 0, t: 2, g: 0 }), 3);   // water stays class 3 regardless of a gimmick
    assert.equal(passClass({ h: 0, t: 26 }), 1);        // void fallback
  });
  test('movement: terrain 23/24 never enterable, even for flyers', () => {
    for (const t of [23, 24]) for (const sp of [0, FLY, GHOST]) assert.deepEqual(R(corridor(t, sp)), [0, 1]);
  });
  test('movement: class 0 free, class 1 only for Flying type or Levitate', () => {
    assert.deepEqual(R(corridor(4, 0)), [0, 1, 2, 3]);
    assert.deepEqual(R(corridor(4, 0, undefined, 1)), [0, 1]);
    assert.deepEqual(R(corridor(4, GROUND, undefined, 1)), [0, 1]);
    assert.deepEqual(R(corridor(4, FLY, undefined, 1)), [0, 1, 3]);   // flyers pass a class 1 cell but never end on it
    assert.deepEqual(R(corridor(4, 0, 0, 1)), [0, 1, 3]);          // Levitate (ability 0)
    assert.deepEqual(R(corridor(4, 0, 51, 1)), [0, 1]);            // ability 51 does not help on class 1
    assert.deepEqual(R(corridor(26, 0)), [0, 1]);                  // void fallback without margin byte
  });
  test('movement: class 2/3 hazards: matching type, Flying, Levitate, ability 51 on fire only', () => {
    assert.deepEqual(R(corridor(2, 0)), [0, 1]);
    assert.deepEqual(R(corridor(2, WATER)), [0, 1, 2, 3]);
    assert.deepEqual(R(corridor(2, FIRE)), [0, 1]);
    assert.deepEqual(R(corridor(1, FIRE)), [0, 1, 2, 3]);
    assert.deepEqual(R(corridor(3, ELEC)), [0, 1, 2, 3]);
    assert.deepEqual(R(corridor(3, WATER)), [0, 1]);
    assert.deepEqual(R(corridor(1, 0, 51)), [0, 1, 2, 3]);         // ability 51 on lava
    assert.deepEqual(R(corridor(2, 0, 51)), [0, 1]);               // ...but not on water
    for (const t of [1, 2, 3]) assert.deepEqual(R(corridor(t, FLY)), [0, 1, 2, 3]);
    assert.deepEqual(R(corridor(2, 0, 0)), [0, 1, 2, 3]);
    assert.deepEqual(R(corridor(8, GROUND, undefined, undefined, 2)), [0, 1, 3]);    // class 2 via gimmick hook, type 8 on terrain 8: passable, never an end cell
    assert.deepEqual(R(corridor(8, 0, undefined, undefined, 2)), [0, 1]);
    assert.deepEqual(R(corridor(4, GROUND, undefined, undefined, 2)), [0, 1]);       // type 8 on terrain 4: no match
  });
  test('movement: unit ability overrides the species ability; species ability is the default', () => {
    const st = mstate(9, 1, (c) => { c[2].t = 2; }, [{ id: 0, side: 0, species: 0, x: 0, y: 0 }]);
    assert.deepEqual(R(st), [0, 1]);
    const lev = { ...mdata, species: mdata.species.map((s) => s.id === 0 ? { ...s, ability: 0 } : s) };
    assert.deepEqual(R({ ...st, data: lev }), [0, 1, 2, 3]);
    assert.deepEqual(R({ ...st, data: lev, units: [{ ...st.units[0], ability: 7 }] }), [0, 1]);
  });
  test('movement: Ghost / Flying / Levitate pass through enemies, others are blocked; allies unchanged', () => {
    const run = (species: number, ability?: number, enemySide = 1) => R(mstate(9, 1, () => {}, [
      { id: 0, side: 0, species, x: 0, y: 0, ability }, { id: 1, side: enemySide, species: 0, x: 1, y: 0 }]));
    assert.deepEqual(run(0), [0]);
    assert.deepEqual(run(GHOST), [0, 2, 3]);       // cannot END on the enemy cell
    assert.deepEqual(run(FLY), [0, 2, 3]);
    assert.deepEqual(run(0, 0), [0, 2, 3]);
    assert.deepEqual(run(0, undefined, 0), [0, 2, 3]); // ally: passable, not endable
  });
  test('movement: swamp / bog / snow start-cell range penalties', () => {
    const rng = (t: number, species: number, ability?: number) =>
      Math.max(...R(mstate(12, 1, (c) => { c[0].t = t; }, [{ id: 0, side: 0, species, x: 0, y: 0, ability }])));
    assert.equal(rng(4, 0), 3);
    assert.equal(rng(20, 0), 2); assert.equal(rng(20, GROUND), 2); assert.equal(rng(20, FLY), 3); assert.equal(rng(20, 0, 0), 3);
    assert.equal(rng(21, 0), 2); assert.equal(rng(21, GROUND), 3);
    assert.equal(rng(19, 0), 2); assert.equal(rng(19, ICE), 3); assert.equal(rng(19, FLY), 3);
    const one = { ...mdata, species: mdata.species.map((s) => ({ ...s, mov: 1 })) };   // saturates at 0
    const st = mstate(5, 1, (c) => { c[0].t = 20; }, [{ id: 0, side: 0, species: 0, x: 0, y: 0 }]);
    assert.deepEqual(R({ ...st, data: one }), [0]);
  });
  test('movement: starting on ice -> range 1 and straight lines only, except Flying/Levitate/Ice', () => {
    const run = (species: number, ability?: number) => reach(mstate(5, 5, (c) => { c[2 * 5 + 2].t = 5; },
      [{ id: 0, side: 0, species, x: 2, y: 2, ability }]));
    assert.deepEqual(run(0), ['1,2', '2,1', '2,2', '2,3', '3,2']);
    assert.ok(run(FLY).includes('0,2') && run(FLY).includes('3,3'));
    assert.ok(run(0, 0).includes('0,2'));
    assert.ok(run(ICE).includes('0,2'));
    assert.ok(reach(mstate(5, 5, () => {}, [{ id: 0, side: 0, species: 0, x: 2, y: 2 }])).includes('3,3')); // off ice: normal
  });
  test('movement: ability 2 / ability 3 add one layer only over water / ice', () => {
    const field = (t: number, species: number, ab?: number) => R(mstate(9, 1, (c) => { for (let x = 3; x < 9; x++) c[x].t = t; },
      [{ id: 0, side: 0, species, x: 0, y: 0, ability: ab }]));
    assert.deepEqual(field(2, WATER), [0, 1, 2, 3]);
    assert.deepEqual(field(2, WATER, 2), [0, 1, 2, 3, 4]);          // ability 2 over water
    assert.deepEqual(field(2, WATER, 3), [0, 1, 2, 3]);             // ability 3 does nothing on water
    assert.deepEqual(field(5, 0), [0, 1, 2, 3]);
    assert.deepEqual(field(5, ICE, 3), [0, 1, 2, 3, 4]);            // ability 3 over ice (an Ice type is not slippery; others cannot leave an ice cell, game-verified)
    assert.deepEqual(field(5, 0, 3), [0, 1, 2, 3]);
    assert.deepEqual(field(5, 0, 2), [0, 1, 2, 3]);                 // ability 2 does nothing on ice
    assert.deepEqual(field(0, 0, 3), [0, 1, 2, 3]);                 // no bonus over plain ground
    assert.deepEqual(field(0, 0, 2), [0, 1, 2, 3]);
  });
  test('movement: step height rule (mode 1): ground down 4.0 / up 3.0, flyers 10.0, +2.0 climb; legacy rules when realMovement is off', () => {
    const up = (h: number, species = 0, ab?: number) => R(mstate(5, 1, (c) => { c[2].h = h; c[2].e = [h, h, h, h]; c[3].h = h; c[3].e = [h, h, h, h]; },
      [{ id: 0, side: 0, species, x: 0, y: 0, ability: ab }]));
    assert.deepEqual(up(300), [0, 1, 2, 3]);                       // up 3.0 allowed
    assert.deepEqual(up(301), [0, 1]);                             // up 3.01 not
    assert.deepEqual(up(500, 0, 1), [0, 1, 2, 3]);                 // ability 1 +2.0
    assert.deepEqual(up(501, 0, 1), [0, 1]);
    assert.deepEqual(up(1000, FLY), [0, 1, 2, 3]);                 // flyers 10.0
    assert.deepEqual(up(1001, FLY), [0, 1]);
    const down = (h: number) => R(mstate(5, 1, (c) => { for (const k of [0, 1]) { c[k].h = h; c[k].e = [h, h, h, h]; } },
      [{ id: 0, side: 0, species: 0, x: 0, y: 0 }]));
    assert.deepEqual(down(400), [0, 1, 2, 3]);                     // down 4.0 allowed (not symmetric with up 3.0)
    assert.deepEqual(down(401), [0, 1]);
    const legacy = newBattle(makeSetup(flatMap(5, 1, (m) => { m.cells[1].t = T_WALL; }), [unit(0, 0, 0, 0, 0)]), 1);
    assert.deepEqual(row(reach(legacy), 0), [0]);
  });
  test('movement: gimmick 25 overrides the lava class; mapFromGrid carries obj / cls', () => {
    assert.equal(passClass({ h: 0, t: 1, o: 25, g: 2 }), 2);
    assert.equal(passClass({ h: 0, t: 1, o: 26, g: 2 }), 2);
    assert.equal(passClass({ h: 0, t: 1, o: 13, g: 0 }), 3);       // any other object on lava: still lava
    assert.equal(passClass({ h: 0, t: 4, o: 7, g: 1 }), 1);        // rock
    assert.equal(passClass({ h: 0, t: 4, o: 13, g: 0, m: 1 }), 0); // an object's own class wins over the margin byte
    const m = mapFromGrid({ w: 2, h: 1, cells: [{ x: 0, y: 0, top: 0, terrain: 27, obj: 7, cls: 1 }, { x: 1, y: 0, top: 0, terrain: 1, obj: 25, cls: 2 }] });
    assert.equal(passClass(m.cells[0]), 1); assert.equal(passClass(m.cells[1]), 2);
    const l = mapFromGrid({ w: 1, h: 1, cells: [{ x: 0, y: 0, top: 25, terrain: 27, h: [25, 25, 25, 25, 25, 25, 25, 25, 25], lift: 2 }] });
    assert.equal(l.cells[0].h, 300); assert.deepEqual(l.cells[0].e, [300, 300, 300, 300]);   // 1.0 + lift 2.0
  });
  test('movement: class 1 / class 2 cells are never end cells, class 3 needs the privilege', () => {
    const c1 = { h: 0, t: 4, g: 1 }, c2 = { h: 0, t: 4, g: 2 }, w = { h: 0, t: 2 };
    const st = mstate(2, 1, () => {}, [{ id: 0, side: 0, species: FLY, x: 0, y: 0 }, { id: 1, side: 1, species: 0, x: 1, y: 0 }]);
    const fl = st.units[0], gr = st.units[1];
    assert.equal(canEnd(st, fl, c1), false); assert.equal(canEnd(st, fl, c2), false); assert.equal(canEnd(st, fl, w), true);
    assert.equal(canEnd(st, gr, w), false); assert.equal(canEnd(st, gr, { h: 0, t: 4 }), true);
  });
  test('movement: ice: no expansion out of an ice cell that is not the start cell; ice entered later stays on the start row / column', () => {
    const ice = (cells: [number, number][], species = 0) => keys(reachableCells(mstate(5, 5, (c) => { for (const [x, y] of cells) c[y * 5 + x].t = 5; },
      [{ id: 0, side: 0, species, x: 0, y: 0 }]), 0));
    assert.ok(ice([[2, 0]]).includes('2,0') && !ice([[2, 0]]).includes('3,0'));          // arrive on ice at step 2: dead end
    assert.ok(ice([[1, 0]]).includes('1,0') && !ice([[1, 0]]).includes('2,0'));           // even ice entered at step 1 cannot be left (only the start cell can be ice)
    assert.ok(!ice([[1, 1]]).includes('1,1'));                                           // (1,1) at step 2 is off the start row / column
    assert.ok(ice([[1, 1]], 6).includes('1,1'));                                          // Ice type is not slippery
  });
  test('movement: adapter carries the margin byte', () => {
    const m = mapFromGrid({ w: 2, h: 1, cells: [{ x: 0, y: 0, top: 0, terrain: 4 }, { x: 1, y: 0, top: 0, terrain: 4, margin: 1 }] });
    assert.equal(passClass(m.cells[0]), 0); assert.equal(passClass(m.cells[1]), 1);
  });
}

// ---------------- unit stat inputs wired into the engine ----------------

test('max HP comes from hpStat (Link, grade, bonus), not the species base HP', () => {
  const m = flatMap(4, 4);
  const mk = (extra: Partial<UnitSetup>): Unit => newBattle(makeSetup(m, [{ ...unit(0, 0, 0, 0, 0), ...extra }, unit(1, 1, 1, 3, 3)]), 1).units[0];
  assert.equal(mk({}).maxHp, 60);                                   // Link 100, grade 2, bonus 0 = species HP (60)
  assert.equal(mk({ link: 70 }).maxHp, 42);                         // floor(70 * 60 / 100)
  assert.equal(mk({ link: 70 }).hp, 42);                            // current HP starts at max
  assert.equal(mk({ link: 70, grade: 4, bonus: [10, 0, 0, 0] }).maxHp, 53);   // floor(70*70/100)=49 -> floor(49*22/20)=53
});

test('Link and grade change the damage; f28 is on by default', () => {
  const mv = D.moves[0];
  const a = (link: number, grade = 2): Unit => ({ ...U(0, 0), link, grade });
  const d = U(1, 0);
  const t100 = explainDamage(a(100), d, mv, { data: D });
  assert.equal(t100.f28, 1.5);                                      // Link 100 = tier 5
  const t70 = explainDamage(a(70), d, mv, { data: D });
  assert.equal(t70.f28, f(1.3));                                    // tier 3
  assert.equal(t70.atk, 35);                                        // floor(70 * 50 / 100)
  assert.equal(t70.T, 9);                                           // floor(2 * 70 / 20) + 2
  assert.ok(t70.preSpread < t100.preSpread);
  const g4 = explainDamage(a(70, 4), d, mv, { data: D });
  assert.equal(g4.atk, 38);                                         // floor(35 * 22 / 20)
  assert.ok(g4.preSpread >= t70.preSpread);
  // the explicit override still wins
  assert.equal(explainDamage(a(100), d, mv, { data: D, linkMult: 1 }).f28, 1);
  // the held item adds tiers (item 0x42 = +2)
  assert.equal(explainDamage({ ...a(40), item: 0x42 }, d, mv, { data: D }).f28, f(1.4));
});

test('defender stats use the defender unit record; stages and status apply', () => {
  const mv = D.moves[0];
  const a = U(0, 0), d = { ...U(1, 0), link: 50, stages: [4, 5, 4] as [number, number, number] };
  const tr = explainDamage(a, d, mv, { data: D });
  assert.equal(tr.def, 30);                                         // floor(50*40/100)=20 -> stage 5 (3/2) = 30
  const burned = { ...a, status: 5 };
  assert.equal(explainDamage(burned, d, mv, { data: D }).atk, 25);  // burn halves Atk
});

test('hit chance reads both units Spd and the warlords Charisma (0 without a warlord)', () => {
  const mv = { ...D.moves[0], acc: 100 };
  const fast = { ...U(0, 0), link: 100 }, slow = { ...U(1, 1), link: 100 };
  const base = hitChance(fast, slow, mv, { data: D });
  assert.equal(base.spdDiff, 30 - 20);
  const withChar = hitChance(fast, slow, mv, { data: D, charisma: 500 });
  assert.equal(withChar.adj, 6);                                    // w = 2.0: trunc(10/3) * 2
  // warlords with Charisma: sum of both sides
  const dw = withData({ warlords: [{ id: 0, name: 'Testlord', skill: 0, charisma: 250 }] });
  const hc = hitChance({ ...fast, warlord: 0 }, { ...slow, warlord: 0 }, mv, { data: dw });
  assert.equal(hc.adj, 6);
  assert.equal(hitChance(fast, slow, mv, { data: dw }).adj, base.adj);
});

test('f2c from the units warlords (Power / Wisdom); 1.0 without warlords', () => {
  const mv = D.moves[0];
  const dw = withData({ warlords: [{ id: 0, name: 'Testlord', skill: 0, power: 20, wisdom: 10 }] });
  const a = { ...U(0, 0), warlord: 0 }, d = { ...U(1, 1), warlord: 0 };
  assert.equal(explainDamage(a, d, mv, { data: dw }).f2c, f(220 / 210));
  assert.equal(explainDamage(U(0, 0), U(1, 1), mv, { data: dw }).f2c, 1);
});

test('setup validation rejects out-of-range stat inputs', () => {
  const m = flatMap(3, 3);
  assert.throws(() => newBattle(makeSetup(m, [{ ...unit(0, 0, 0, 0, 0), link: 0 }, unit(1, 1, 1, 2, 2)]), 1), /link/);
  assert.throws(() => newBattle(makeSetup(m, [{ ...unit(0, 0, 0, 0, 0), grade: 5 }, unit(1, 1, 1, 2, 2)]), 1), /grade/);
});

test('positionBreakdown: terrain, flank and height shown to the player are the factors the damage chain used', () => {
  const a = U(0, 0), d = U(1, 1);
  const move: MoveDef = { ...D.moves[0], power: 80, category: 6 };   // category 6 = height applies
  const none = explainDamage(a, d, move, { data: D });
  assert.equal(positionBreakdown(none), undefined);   // nothing applies: nothing to show
  const ctx: DamageCtx = { data: D, terrain: 3, flank: 2, heightDiff: 3 };
  const tr = explainDamage(a, d, move, ctx);
  const b = positionBreakdown(tr);
  assert.deepEqual(b, { terrain: 20, flank: 20, height: Math.round((tr.f3c - 1) * 100) });
  assert.ok(b!.height > 0);
  // the percentages are the real chain steps (chain: base, f30, f34, strikes, f24, f28, f2c, f38, f3c, f40)
  const r = (i: number): number => tr.chain[i] / tr.chain[i - 1];
  assert.ok(Math.abs(r(2) - tr.f34) < 1e-5 && Math.abs(r(7) - tr.f38) < 1e-5 && Math.abs(r(8) - tr.f3c) < 1e-5);
  // reading the breakdown changes nothing: the same damage with the same RNG, and a pure side flank / a height penalty read as such
  const rng = (): Rng => script([u32For(100, 0), DISC, u32For(21, 10)]);
  assert.equal(calcDamage(a, d, move, ctx, rng()).damage, calcDamage(a, d, move, { ...ctx }, rng()).damage);
  assert.deepEqual(positionBreakdown(explainDamage(a, d, move, { data: D, flank: 1 })), { terrain: 0, flank: 10, height: 0 });
  assert.ok(positionBreakdown(explainDamage(a, d, move, { data: D, heightDiff: -3 }))!.height < 0);
});
