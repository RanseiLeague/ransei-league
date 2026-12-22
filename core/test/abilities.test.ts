// Ability rules with INVENTED data: ids are the rule constants of the doc, every number (stats, powers,
// stage kinds / params, strike tables) is made up. Expected values are hand-computed or derived from the documented formulas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, GameData, MoveDef, Rng, RngAlgo, Setup, Unit, UnitSetup } from '../src/index.ts';
import {
  AB, ST, NO_ABILITY_CTX, calcDamage, estimateDamage, explainDamage, f40Factor, hitStep, strikeCount, adjustTypeCode, solidRockFactor,
  recompute, unitChannels, moveBonusPenalty, newBattle, step, reduce, hashState, cloneState, unitStats, dataFromTables, abilityOf, moveStat,
  buildDamageCtx, applyFlinch, facingAllowed, isMoldBreaker, abilityM1, onUnitTurnEnd, teleportCandidates, teleportDestination, applyTeleport, useGraceItem, GRACE_TERRAINS, statusTick,
} from '../src/index.ts';
import type { AbilityCtx, DamageCtx } from '../src/index.ts';
import { fixtureData, flatMap, baseRules } from './fixture.ts';

const f = Math.fround;
const u32For = (n: number, r: number): number => Math.ceil((r * 2 ** 32) / n);
function script(vals: number[]): Rng & { left(): number } {
  let i = 0;
  return { u32: () => { if (i >= vals.length) throw new Error('rng over-consumed'); return vals[i++]; }, left: () => vals.length - i };
}
/** A scripted RngAlgo for whole-battle tests (state = [index]). */
const scripted = (vals: number[]): RngAlgo => ({
  name: 'script', init: () => [0],
  step: (st) => { if (st[0] >= vals.length) throw new Error('rng over-consumed at ' + st[0]); return vals[st[0]++]; },
});
// roll values: a hit roll that hits (rand(100) = 0), the neutral spread (rand(21) = 10 -> damage unchanged)
const HIT = u32For(100, 0), SPREAD = u32For(21, 10);
/** The rand(21) the resolver draws and discards after a landed hit. */
const DISC = u32For(21, 0);

// ---------------- invented data ----------------
const NT = 16;
const tokusei = Array.from({ length: 0x70 }, (_, id) => ({ id, param: 0, kinds: [20, 20] as [number, number] }));
const setTk = (id: number, param: number, k0: number, k1: number = 20): void => { tokusei[id] = { id, param, kinds: [k0, k1] }; };
setTk(AB.BLAZE, 1, 1); setTk(AB.GUTS, 1, 1); setTk(AB.PRIDE, 1, 1, 2); setTk(AB.HERO, 1, 1, 2); setTk(AB.ABILITY_62, 2, 1, 2);
setTk(AB.COMPOUNDEYES, 1, 5); setTk(AB.SPRINT, 1, 3); setTk(AB.INTIMIDATE, 1, 7); setTk(AB.FRIGHTEN, 1, 9, 10); setTk(AB.INTERFERENCE, 1, 11);
setTk(AB.CONFIDENCE, 1, 2); setTk(AB.DODGE, 1, 8, 10); setTk(AB.SHACKLE, 1, 9); setTk(AB.FLASH_FIRE, 1, 1); setTk(AB.MOTOR_DRIVE, 1, 3, 4);
setTk(AB.MOXIE, 1, 1); setTk(AB.JUSTIFIED, 1, 1); setTk(AB.SPIRIT, 1, 1); setTk(AB.STEADFAST, 1, 4);

const code = new Array(NT * NT).fill(0);
code[1 * NT + 2] = 3;                 // invented: type 1 is double against type 2
const moves: MoveDef[] = [
  { id: 0, name: 'Tackle', type: 0, power: 40, acc: 100, shape: 0, category: 6 },
  { id: 1, name: 'Ember', type: 1, power: 40, acc: 100, shape: 0, category: 2 },
  { id: 2, name: 'Splash', type: 2, power: 40, acc: 100, shape: 0, category: 2 },
  { id: 3, name: 'Spark', type: 3, power: 40, acc: 100, shape: 0, category: 2 },
  { id: 4, name: 'Quake', type: 8, power: 40, acc: 100, shape: 0, category: 5 },
  { id: 5, name: 'Chill', type: 5, power: 40, acc: 100, shape: 0, category: 2 },
  { id: 6, name: 'Bite', type: 15, power: 40, acc: 100, shape: 0, category: 6 },
  { id: 7, name: 'Flurry', type: 0, power: 40, acc: 100, shape: 0, category: 6, multiStrike: true },
  { id: 8, name: 'Twin', type: 0, power: 40, acc: 100, shape: 0, category: 6, effects: [{ id: 0x0A, chance: 100 }] },
];
// species i (0..8) uses move i and has type 0; 9 = Wet (type 2), 10 = Spark (type 3), 11 = Rock (type 5)
const species = [...moves.map((m, i) => ({ id: i, name: 'S' + i, hp: 200, atk: 50, def: 50, spd: 30, types: [0], mov: 4, jumper: false, move: i, ability: -1, canSwim: false })),
  { id: 9, name: 'Wet', hp: 200, atk: 50, def: 50, spd: 30, types: [2], mov: 4, jumper: false, move: 0, ability: -1, canSwim: false },
  { id: 10, name: 'Sparky', hp: 200, atk: 50, def: 50, spd: 30, types: [3], mov: 4, jumper: false, move: 0, ability: -1, canSwim: false },
  { id: 11, name: 'Rock', hp: 200, atk: 50, def: 50, spd: 30, types: [5], mov: 4, jumper: false, move: 0, ability: -1, canSwim: false }];
const data: GameData = {
  ...fixtureData, species, moves, tokusei,
  terrains: Array.from({ length: 10 }, (_, i) => ({ id: i, name: 't' + i, blocks: false, water: false })),
  typeChart: { ...fixtureData.typeChart, n: NT, code },
  tables: {
    ...fixtureData.tables,
    terrainAffinity: Array.from({ length: NT }, (_, t) => Array.from({ length: 28 }, (_, k) => (t === 2 && k === 5 ? 1 : 0))),
    multiStrike: { denominator: [4, 3, 2, 2, 1], denominatorSimple: [4, 2, 2, 2, 1], thresholdSimple: [1, 1, 1, 2, 1] },
  },
};
const noTokusei: GameData = { ...data, tokusei: undefined };

const mk = (id: number, side: number, sp: number, x: number, y: number, extra: Partial<Unit> = {}): Unit => ({
  id, side, species: sp, warlord: -1, x, y, dir: 0, hp: 200, maxHp: 200, link: 100, grade: 2, bonus: [0, 0, 0, 0], stages: [4, 4, 4], item: -1,
  hasMoved: false, hasActed: false, status: 0, ...extra,
});
const actx = (p: Partial<AbilityCtx>): AbilityCtx => ({ ...NO_ABILITY_CTX, ...p });
const dctx = (p: Partial<DamageCtx> = {}): DamageCtx => ({ data, ...p });

function setup(units: UnitSetup[], d: GameData = data, map = flatMap(8, 8)): Setup {
  return { data: d, map, rules: { ...baseRules }, units };
}
const us = (id: number, side: number, sp: number, x: number, y: number, ability?: number, extra: Partial<UnitSetup> = {}): UnitSetup =>
  ({ id, side, species: sp, warlord: -1, x, y, ...(ability !== undefined ? { ability } : {}), ...extra });
const abilityEvents = (evs: BattleEvent[]): Extract<BattleEvent, { type: 'ability' }>[] =>
  evs.filter((e): e is Extract<BattleEvent, { type: 'ability' }> => e.type === 'ability');
/** Step with a scripted RNG whose index starts at 0 (the state's own rngState is replaced). */
const go = (s: ReturnType<typeof newBattle>, a: Parameters<typeof step>[1], vals: number[] = []): ReturnType<typeof step> =>
  step({ ...s, rngState: [0] }, a, { rng: scripted(vals) });
const goS = (s: ReturnType<typeof newBattle>, a: Parameters<typeof step>[1], vals: number[] = []): ReturnType<typeof newBattle> => go(s, a, vals).state;
const unitOf = (s: { units: Unit[] }, id: number): Unit => s.units.find((u) => u.id === id) as Unit;

// ---------------- f40 ----------------

test('f40: Thick Fat halves Fire and Ice, not Water; Mold Breaker family ignores it', () => {
  for (const [type, want] of [[1, 0.5], [5, 0.5], [2, 1], [0, 1]] as const) {
    assert.equal(f40Factor(actx({ def: AB.THICK_FAT }), { ...moves[0], type }, 0), want, 'type ' + type);
  }
  for (const mb of [AB.MOLD_BREAKER, AB.TURBOBLAZE, AB.TERAVOLT]) {
    assert.equal(f40Factor(actx({ att: mb, def: AB.THICK_FAT }), moves[1], 0), 1);
    assert.ok(isMoldBreaker(mb));
  }
});

test('f40: ability 65, ability 66, ability 97 (binary32 values), ability 93, Climber, Flame / ability 96', () => {
  assert.equal(f40Factor(actx({ att: AB.VANGUARD, nobodyActed: true }), moves[0], 0), 1.5);
  assert.equal(f40Factor(actx({ att: AB.VANGUARD, nobodyActed: false }), moves[0], 0), 1);
  for (const d of [0, 1, 3, 7]) {
    assert.equal(f40Factor(actx({ att: AB.NOMAD, cellsMoved: d }), moves[0], 0), d ? f(1 + f(d / 5)) : 1, 'nomad ' + d);
    assert.equal(f40Factor(actx({ att: AB.ABILITY_97, cellsMoved: d }), moves[0], 0), d ? f(1 + f(d / 8)) : 1, 'ability 97 ' + d);
  }
  assert.equal(f40Factor(actx({ att: AB.NOMAD, cellsMoved: 1 }), moves[0], 0), f(1.2));
  assert.equal(f40Factor(actx({ att: AB.ABILITY_97, cellsMoved: 3 }), moves[0], 0), f(1.375));
  for (const h of [-2, 0, 2]) {
    assert.equal(f40Factor(actx({ att: AB.ABILITY_93 }), moves[0], h), h > 0 ? 1.5 : 1);
    assert.equal(f40Factor(actx({ att: AB.CLIMBER }), moves[0], h), h < 0 ? 1.5 : 1);
  }
  assert.equal(f40Factor(actx({ flameBoostAlly: true }), moves[1], 0), 1.5);     // Fire move
  assert.equal(f40Factor(actx({ flameBoostAlly: true }), moves[0], 0), 1);       // Normal move
  assert.equal(f40Factor(actx({ aquaBoostAlly: true }), moves[2], 0), 1.5);      // Water move
  assert.equal(f40Factor(actx({ aquaBoostAlly: true }), moves[1], 0), 1);
  assert.equal(f40Factor(NO_ABILITY_CTX, moves[0], 0), 1);
});

test('f40 reaches the damage chain; Climber never gets the height penalty (f3c floor)', () => {
  const a = mk(0, 0, 0, 0, 0), d = mk(1, 1, 0, 0, 1);
  const base = explainDamage(a, d, moves[0], dctx({ heightDiff: -3 }));
  assert.equal(base.f3c, f(0.8));
  const climber = explainDamage(a, d, moves[0], dctx({ heightDiff: -3, ab: actx({ att: AB.CLIMBER }) }));
  assert.equal(climber.f3c, 1); assert.equal(climber.f40, 1.5);
  const nomad = explainDamage(a, d, moves[0], dctx({ ab: actx({ att: AB.NOMAD, cellsMoved: 3 }) }));
  assert.equal(nomad.f40, f(1.6));
  // an explicit abilityMult40 wins over the ability context
  assert.equal(explainDamage(a, d, moves[0], dctx({ abilityMult40: 2, ab: actx({ att: AB.NOMAD, cellsMoved: 3 }) })).f40, 2);
});

// ---------------- hit step ----------------

test('hit step: absorbers and Levitate give "immune" without a roll; Mold Breaker skips them; Freeze disables Flash Fire', () => {
  const none = script([]);
  const cases: [number, number][] = [[AB.FLASH_FIRE, 1], [AB.WATER_ABSORB, 2], [AB.VOLT_ABSORB, 3], [AB.MOTOR_DRIVE, 3], [AB.LIGHTNINGROD, 3], [AB.LEVITATE, 8]];
  for (const [ab, type] of cases) {
    const r = hitStep(actx({ def: ab }), { ...moves[0], type }, 100, none);
    assert.equal(r.blocked, 'immune', 'ab ' + ab); assert.equal(r.by, ab);
    assert.equal(hitStep(actx({ def: ab }), { ...moves[0], type: type === 0 ? 1 : 0 }, 100, none).blocked, undefined);
    assert.equal(hitStep(actx({ att: AB.MOLD_BREAKER, def: ab }), { ...moves[0], type }, 100, none).blocked, undefined);
  }
  assert.equal(hitStep(actx({ def: AB.FLASH_FIRE, defStatus: ST.FREEZE }), moves[1], 100, none).blocked, undefined);
  assert.equal(hitStep(actx({ def: AB.WATER_ABSORB, defStatus: ST.FREEZE }), moves[2], 100, none).blocked, 'immune');
});

test('hit step: ability 26 misses ally fire only, not on a sleeping / frozen target, not under Mold Breaker', () => {
  const none = script([]);
  assert.equal(hitStep(actx({ def: AB.PERCEPTION, sameArmy: true }), moves[0], 100, none).blocked, 'perception');
  assert.equal(hitStep(actx({ def: AB.PERCEPTION, sameArmy: false }), moves[0], 100, none).blocked, undefined);
  assert.equal(hitStep(actx({ def: AB.PERCEPTION, sameArmy: true, defStatus: ST.SLEEP }), moves[0], 100, none).blocked, undefined);
  assert.equal(hitStep(actx({ def: AB.PERCEPTION, sameArmy: true, defStatus: ST.FREEZE }), moves[0], 100, none).blocked, undefined);
  assert.equal(hitStep(actx({ att: AB.TURBOBLAZE, def: AB.PERCEPTION, sameArmy: true }), moves[0], 100, none).blocked, undefined);
});

test('hit step: dodge thresholds rand(N) < max(50, Link), per ability, with the documented conditions', () => {
  const direct = moves[0], beam = moves[1];
  // [ability, N, ctx extras, move that triggers it, move that does not]
  const table: [number, number, Partial<AbilityCtx>, MoveDef, MoveDef | null][] = [
    [AB.PARRY, 300, {}, direct, beam], [AB.INSTINCT, 400, {}, beam, null], [AB.DODGE, 400, {}, direct, beam],
    [AB.STEALTH, 300, { defOnFavourite: true }, beam, null], [AB.OMNIPOTENT, 400, {}, beam, null],
  ];
  for (const [ab, N, extra, yes, no] of table) {
    for (const link of [10, 50, 90]) {
      const T = Math.max(50, link);
      const c = actx({ def: ab, ...extra });
      assert.equal(hitStep(c, yes, link, script([u32For(N, T - 1)])).blocked, 'dodge', `ab ${ab} link ${link} just below`);
      assert.equal(hitStep(c, yes, link, script([u32For(N, T)])).blocked, undefined, `ab ${ab} link ${link} at threshold`);
    }
    if (no) assert.equal(hitStep(actx({ def: ab, ...extra }), no, 100, script([])).blocked, undefined, 'ab ' + ab + ' wrong category: no roll');
  }
  // Stealth needs the favourite terrain
  assert.equal(hitStep(actx({ def: AB.STEALTH }), beam, 100, script([])).blocked, undefined);
});

test('hit step: dodge only on the first strike, never against a sleeping / frozen / untargetable defender, Mold Breaker ignores all but ability 85', () => {
  const lowRoll = (): Rng => script([0]);
  assert.equal(hitStep(actx({ def: AB.INSTINCT }), moves[0], 100, script([]), false).blocked, undefined);
  for (const st of [ST.SLEEP, ST.FREEZE, ST.UNTARGETABLE]) assert.equal(hitStep(actx({ def: AB.INSTINCT, defStatus: st }), moves[0], 100, script([])).blocked, undefined);
  assert.equal(hitStep(actx({ def: AB.INSTINCT }), moves[0], 100, null).blocked, undefined);       // preview: no rolls
  for (const ab of [AB.PARRY, AB.INSTINCT, AB.DODGE]) {
    assert.equal(hitStep(actx({ att: AB.MOLD_BREAKER, def: ab }), moves[0], 100, script([])).blocked, undefined, 'MB ignores ' + ab);
  }
  assert.equal(hitStep(actx({ att: AB.MOLD_BREAKER, def: AB.OMNIPOTENT }), moves[0], 100, lowRoll()).blocked, 'dodge');
});

test('calcDamage: hit roll first, then the dodge roll, then the discarded rand(21) and the spread (RNG order)', () => {
  const a = mk(0, 0, 0, 0, 0), d = mk(1, 1, 0, 0, 1);
  const ctx = dctx({ ab: actx({ def: AB.INSTINCT }) });
  // hit roll hits, dodge fails (rand(400) = 100 >= 100), spread neutral
  const rng = script([HIT, u32For(400, 100), DISC, SPREAD]);
  const r = calcDamage(a, d, moves[0], ctx, rng);
  assert.equal(r.hit, true); assert.equal(r.blocked, undefined); assert.equal(rng.left(), 0);
  // dodge succeeds after the hit roll: nothing else is drawn
  const rng2 = script([HIT, u32For(400, 99)]);
  const r2 = calcDamage(a, d, moves[0], ctx, rng2);
  assert.equal(r2.hit, false); assert.equal(r2.blocked, 'dodge'); assert.equal(r2.damage, 0); assert.equal(rng2.left(), 0);
  // a missed hit roll draws no dodge roll
  const rng4 = script([u32For(100, 99)]);
  const r4 = calcDamage(a, mk(1, 1, 0, 0, 1), moves[0], dctx({ ab: actx({ def: AB.INSTINCT }), accStage: 0 }), rng4);
  assert.equal(rng4.left(), 0); assert.equal(r4.blocked, undefined);
  // an absorbed move draws nothing at all
  const rng3 = script([]);
  const r3 = calcDamage(a, d, moves[1], dctx({ ab: actx({ def: AB.FLASH_FIRE }) }), rng3);
  assert.equal(r3.blocked, 'immune'); assert.equal(r3.by, AB.FLASH_FIRE); assert.equal(r3.damage, 0);
});

// ---------------- type factor, Solid Rock, ability 85 ----------------

test('Solid Rock: super effective factor x 3/4 in binary32; neutral untouched; Mold Breaker ignores', () => {
  assert.equal(solidRockFactor(actx({ def: AB.SOLID_ROCK }), 3, 2), 1.5);
  assert.equal(solidRockFactor(actx({ def: AB.SOLID_ROCK }), 4, 4), 3);
  assert.equal(solidRockFactor(actx({ def: AB.SOLID_ROCK }), 0, 1), 1);
  assert.equal(solidRockFactor(actx({ att: AB.MOLD_BREAKER, def: AB.SOLID_ROCK }), 3, 2), 2);
  const a = mk(0, 0, 1, 0, 0), d = mk(1, 1, 9, 0, 1);      // Ember (type 1) vs Wet (type 2): code 3
  assert.equal(explainDamage(a, d, moves[1], dctx()).f30, 2);
  const t = explainDamage(a, d, moves[1], dctx({ ab: actx({ def: AB.SOLID_ROCK }) }));
  assert.equal(t.f30, 1.5); assert.deepEqual(t.abilityNotes, ['solidRock']);
});

test('ability 85: codes 1, 2, 6 become neutral (damage no longer skipped to 1 for immune)', () => {
  const o = actx({ att: AB.OMNIPOTENT });
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((c) => adjustTypeCode(o, c)), [0, 0, 0, 3, 4, 5, 0]);
  assert.equal(adjustTypeCode(NO_ABILITY_CTX, 1), 1);
  const a = mk(0, 0, 0, 0, 0), d = mk(1, 1, 9, 0, 1);     // type 0 vs type 2: code 0 in this chart; use type 2 vs 1: set below
  const chart2 = { ...data.typeChart, code: data.typeChart.code.slice() }; chart2.code[0 * NT + 2] = 2;   // type 0 is half against type 2
  const d2: GameData = { ...data, typeChart: chart2 };
  assert.equal(explainDamage(a, d, moves[0], { data: d2 }).f30, 0.5);
  assert.equal(explainDamage(a, d, moves[0], { data: d2, ab: o }).f30, 1);
});

// ---------------- damage-chain stage changes ----------------

test('Unaware sets the attacker Atk stage to 4 (both directions); Mold Breaker ignores it; stages are reported', () => {
  const d = mk(1, 1, 0, 0, 1);
  for (const st of [2, 6]) {
    const a = mk(0, 0, 0, 0, 0, { stages: [st, 4, 4] });
    const plain = explainDamage(a, d, moves[0], dctx());
    const un = explainDamage(a, d, moves[0], dctx({ ab: actx({ def: AB.UNAWARE }) }));
    assert.equal(un.atk, unitStats(data, mk(0, 0, 0, 0, 0)).atk); assert.notEqual(plain.atk, un.atk);
    assert.deepEqual(un.abilityNotes, ['unaware']);
    assert.equal(explainDamage(a, d, moves[0], dctx({ ab: actx({ att: AB.MOLD_BREAKER, def: AB.UNAWARE }) })).atk, plain.atk);
  }
  const a = mk(0, 0, 0, 0, 0, { stages: [6, 4, 4] });
  const r = calcDamage(a, d, moves[0], dctx({ ab: actx({ def: AB.UNAWARE }) }), script([HIT, DISC, SPREAD]));
  assert.deepEqual(r.attStages, [4, 4, 4]);
});

test('ability 67 adds the Electric neighbours to the attacker Atk stage (max 8); ability 68 raises the defender Def stage on grass', () => {
  const a = mk(0, 0, 0, 0, 0), d = mk(1, 1, 0, 0, 1);
  const r = calcDamage(a, d, moves[0], dctx({ ab: actx({ att: AB.SEQUENCE, electricNeighbours: 2 }) }), script([HIT, DISC, SPREAD]));
  assert.deepEqual(r.attStages, [6, 4, 4]);
  const r8 = calcDamage(mk(0, 0, 0, 0, 0, { stages: [7, 4, 4] }), d, moves[0], dctx({ ab: actx({ att: AB.SEQUENCE, electricNeighbours: 3 }) }), script([HIT, DISC, SPREAD]));
  assert.equal(r8.attStages?.[0], 8);
  const g = calcDamage(a, d, moves[0], dctx({ ab: actx({ def: AB.ABILITY_68, defTerrain: 4 }) }), script([HIT, DISC, SPREAD]));
  assert.deepEqual(g.defStages, [4, 5, 4]);
  assert.ok(g.damage < calcDamage(a, d, moves[0], dctx(), script([HIT, DISC, SPREAD])).damage);
  const off = calcDamage(a, d, moves[0], dctx({ ab: actx({ def: AB.ABILITY_68, defTerrain: 3 }) }), script([HIT, DISC, SPREAD]));
  assert.deepEqual(off.defStages, [4, 4, 4]);
  const mbn = calcDamage(a, d, moves[0], dctx({ ab: actx({ att: AB.TERAVOLT, def: AB.ABILITY_68, defTerrain: 4 }) }), script([HIT, DISC, SPREAD]));
  assert.deepEqual(mbn.defStages, [4, 4, 4]);
});

test('Sturdy: full-HP defender survives a lethal hit with 1 HP; not at partial HP, not under Mold Breaker', () => {
  const a = mk(0, 0, 0, 0, 0);
  const strong = { ...moves[0], power: 900 };
  const full = mk(1, 1, 0, 0, 1, { hp: 30, maxHp: 30 });
  const r = calcDamage(a, full, strong, dctx({ ab: actx({ def: AB.STURDY }) }), script([HIT, DISC, SPREAD]));
  assert.equal(r.damage, 29); assert.equal(r.sturdy, true);
  const hurt = mk(1, 1, 0, 0, 1, { hp: 29, maxHp: 30 });
  assert.ok(calcDamage(a, hurt, strong, dctx({ ab: actx({ def: AB.STURDY }) }), script([HIT, DISC, SPREAD])).damage >= 29);
  const mb = calcDamage(a, full, strong, dctx({ ab: actx({ att: AB.MOLD_BREAKER, def: AB.STURDY }) }), script([HIT, DISC, SPREAD]));
  assert.ok(mb.damage >= 30); assert.equal(mb.sturdy, undefined);
});

// ---------------- strikes ----------------

test('strikes: multi-strike roll by crit level, Sniper 3, Simple table, armors, fixed 2 for move effect 0x0A', () => {
  const tbl = data.tables.multiStrike;
  const flurry = moves[7], twin = moves[8];
  // level 0: denominator 4 -> success when rand(4) == 0
  assert.deepEqual(strikeCount(actx({}), flurry, tbl, script([u32For(4, 0)])), { strikes: 2, success: true, armor: false, rolled: true });
  assert.equal(strikeCount(actx({}), flurry, tbl, script([u32For(4, 1)])).strikes, 1);
  assert.equal(strikeCount(actx({ att: AB.SNIPER }), flurry, tbl, script([u32For(4, 0)])).strikes, 3);
  // crit level raises the chance: level 2 -> denominator 2
  assert.equal(strikeCount(actx({ critLevel: 2 }), flurry, tbl, script([u32For(2, 0)])).strikes, 2);
  assert.equal(strikeCount(actx({ critLevel: 4 }), flurry, tbl, script([u32For(1, 0)])).strikes, 2);
  // high-crit effect (9) lifts level 0 to 1 (denominator 2 in the Simple table, 3 in the normal one)
  const hc = { ...flurry, effects: [{ id: 9, chance: 100 }] };
  assert.equal(strikeCount(actx({}), hc, tbl, script([u32For(3, 0)])).strikes, 2);
  assert.equal(strikeCount(actx({}), hc, tbl, script([u32For(3, 1)])).strikes, 1);
  // Simple: rand(den46[L]) < thr46[L]; level 3 has threshold 2 over denominator 2 -> always
  assert.equal(strikeCount(actx({ att: AB.SIMPLE, critLevel: 3 }), flurry, tbl, script([u32For(2, 1)])).strikes, 2);
  assert.equal(strikeCount(actx({ att: AB.SIMPLE, critLevel: 0 }), flurry, tbl, script([u32For(4, 1)])).strikes, 1);
  // a move without the flag never rolls; effect 0x0A is fixed 2 with no roll
  const none = script([]);
  assert.equal(strikeCount(actx({}), moves[0], tbl, none).strikes, 1);
  assert.equal(strikeCount(actx({}), twin, tbl, none).strikes, 2);
  // Battle / Shell Armor force 1 (unless Mold Breaker)
  for (const ar of [AB.BATTLE_ARMOR, AB.SHELL_ARMOR]) {
    const r = strikeCount(actx({ def: ar }), twin, tbl, none);
    assert.equal(r.strikes, 1); assert.equal(r.armor, true);
    assert.equal(strikeCount(actx({ att: AB.MOLD_BREAKER, def: ar }), twin, tbl, none).strikes, 2);
  }
});

test('calcDamage: strikes multiply the chain; the roll comes after the hit roll; success resets lowered Atk / raised Def stages', () => {
  const a = mk(0, 0, 0, 0, 0, { stages: [2, 4, 4] }), d = mk(1, 1, 0, 0, 1, { stages: [4, 6, 4] });
  const one = estimateDamage(mk(0, 0, 0, 0, 0), mk(1, 1, 0, 0, 1), moves[0], dctx());
  const rng = script([HIT, DISC, u32For(4, 0), SPREAD]);
  const r = calcDamage(a, d, moves[7], dctx({ ab: actx({}) }), rng);
  assert.equal(r.strikes, 2); assert.equal(rng.left(), 0);
  assert.deepEqual(r.attStages, [4, 4, 4]); assert.deepEqual(r.defStages, [4, 4, 4]);
  assert.equal(r.damage, estimateDamage(mk(0, 0, 0, 0, 0), mk(1, 1, 0, 0, 1), moves[7], dctx({ strikes: 2 })));
  assert.ok(r.damage > one);
  // a failed roll leaves the stages alone
  const r1 = calcDamage(a, d, moves[7], dctx({ ab: actx({}) }), script([HIT, DISC, u32For(4, 3), SPREAD]));
  assert.equal(r1.strikes, 1); assert.deepEqual(r1.attStages, [2, 4, 4]);
  // an explicit ctx.strikes means no roll is drawn
  const r2 = calcDamage(a, d, moves[7], dctx({ ab: actx({}), strikes: 3 }), script([HIT, DISC, SPREAD]));
  assert.equal(r2.strikes, undefined);
});

// ---------------- stage engine ----------------

test('stage engine: HP-low abilities fire at 3*HP <= maxHP; Guts / Pride on ailments; derived from the Tokusei table', () => {
  const s = newBattle(setup([us(0, 0, 0, 0, 0, AB.BLAZE, { hp: 67 }), us(1, 1, 0, 5, 5)]), 1);
  const u = unitOf(s, 0);
  assert.equal(u.maxHp, 100 + 0 > 0 ? u.maxHp : 0);
  const max = u.maxHp;
  u.hp = Math.floor(max / 3) + (3 * Math.floor(max / 3) <= max ? 0 : 1);
  recompute(s); assert.equal(u.stages[0], 5);
  u.hp = Math.floor(max / 3) + 1; if (3 * u.hp <= max) u.hp++;
  recompute(s); assert.equal(u.stages[0], 4, 'just above the threshold');
  u.hp = max; recompute(s); assert.equal(u.stages[0], 4);

  const g = newBattle(setup([us(0, 0, 0, 0, 0, AB.GUTS), us(1, 0, 0, 1, 0, AB.PRIDE), us(2, 1, 0, 5, 5)]), 1);
  for (const st of [0, 6]) { for (const id of [0, 1]) unitOf(g, id).status = st; recompute(g); assert.deepEqual([unitOf(g, 0).stages[0], unitOf(g, 1).stages[0]], [4, 4], 'status ' + st); }
  for (const st of [1, 2, 3, 4, 5, 7]) { for (const id of [0, 1]) unitOf(g, id).status = st; recompute(g); assert.deepEqual([unitOf(g, 0).stages, unitOf(g, 1).stages], [[5, 4, 4], [5, 5, 4]], 'status ' + st); }
});

test('stage engine: ability 62 (param 2) when alone, Compoundeyes Acc, ability 91 Move, Hero when the army is struggling, ability 90 isolation', () => {
  const s = newBattle(setup([us(0, 0, 0, 0, 0, AB.ABILITY_62), us(1, 0, 0, 7, 0), us(2, 1, 0, 5, 5)]), 1);
  assert.deepEqual(unitOf(s, 0).stages, [4, 4, 4]);
  s.units = s.units.filter((u) => u.id !== 1); recompute(s);
  assert.deepEqual(unitOf(s, 0).stages, [6, 6, 4]);

  const c = newBattle(setup([us(0, 0, 0, 0, 0, AB.COMPOUNDEYES), us(1, 0, 0, 1, 0, AB.SPRINT), us(2, 1, 0, 5, 5)]), 1);
  assert.equal(unitOf(c, 0).accStage, 5); assert.equal(unitOf(c, 1).accStage, 4);
  assert.deepEqual(moveBonusPenalty(unitOf(c, 1)), [1, 0]);
  assert.equal(moveStat(4, ...moveBonusPenalty(unitOf(c, 1))), 5);

  const h = newBattle(setup([us(0, 0, 0, 0, 0, AB.HERO), us(1, 1, 0, 3, 0), us(2, 1, 0, 4, 0)]), 1);
  assert.deepEqual(unitOf(h, 0).stages, [4, 4, 4]);          // 3 * 200 > 400: not struggling
  const hh = unitOf(h, 0); hh.hp = 100; recompute(h);
  assert.deepEqual(hh.stages, [5, 5, 4]);

  const sd = newBattle(setup([us(0, 0, 0, 0, 0, AB.ABILITY_90), us(1, 1, 0, 6, 6)]), 1);
  assert.equal(unitOf(sd, 0).moveMod, 2);
  unitOf(sd, 1).x = 2; unitOf(sd, 1).y = 1; recompute(sd);
  assert.equal(unitOf(sd, 0).moveMod, 0);
});

test('stage engine: clamps to 0..8, crit 0..4, and is a no-op for stages without the Tokusei table', () => {
  const s = newBattle(setup([us(0, 0, 0, 0, 0, AB.INTIMIDATE), us(1, 0, 0, 7, 7)]), 1);
  const u = unitOf(s, 1);
  tokusei[AB.INTIMIDATE] = { id: AB.INTIMIDATE, param: 9, kinds: [7, 6] };
  try {
    u.relations = [{ from: 0, kind: 0, value: 1 }]; recompute(s);
    assert.equal(u.stages[0], 0); assert.equal(u.critLevel, 4);
  } finally { tokusei[AB.INTIMIDATE] = { id: AB.INTIMIDATE, param: 1, kinds: [7, 20] }; }
  const n = newBattle(setup([us(0, 0, 0, 0, 0, AB.COMPOUNDEYES, { stages: [6, 4, 4] }), us(1, 1, 0, 5, 5)], noTokusei), 1);
  assert.deepEqual(unitOf(n, 0).stages, [6, 4, 4]);          // untouched: the engine needs the table
  assert.deepEqual(unitChannels(n, unitOf(n, 0)), [0, 0, 0, 0, 0, 0]);
});

test('dataFromTables: Tokusei rows give the two stage kinds from trigger | (w10_b & 1) << 9', () => {
  const row = (v: number): number[] => Array.from({ length: 17 }, () => v);
  const tables = {
    Pokemon: [{ index: 0, name: 'A', hp: 1, atk: 1, def: 1, spd: 1, type1: 0, type2: 31, move: 0, mov: 3, ability1: 1, ability2: 511, ability3: 511 }],
    WazaRange: [{ index: 0, mask: 1 }], Waza: [{ index: 0, name: 'M', type: 0, power: 1, accuracy: 100, range: 0 }],
    Tokusei: [{ index: 0, param: 1, trigger: 129, w10_b: 1 }, { index: 1, param: 1, trigger: 329, w10_b: 2 }, { index: 2, param: 0, trigger: 0, w10_b: 0 }],
  };
  const rules = {
    typeChart: { n: 17, code: Array.from({ length: 17 }, () => row(0)), dualCombine: [[0, 1, 2, 3], [1, 1, 1, 1], [2, 1, 6, 0], [3, 1, 0, 4]], codeMult: [1, 0, 0.5, 2, 4, 0, 0.25] },
    terrainAffinity: [row(0)], accuracyStage: { num: [1, 1, 1, 1, 1, 1, 1, 1, 1], den: [1, 1, 1, 1, 1, 1, 1, 1, 1] },
    statStage: { normal: [[1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1]] },
    multiStrike: { denominator: [4, 3, 2, 2, 1], denominatorAbility46: [4, 2, 2, 2, 1], thresholdAbility46: [1, 1, 1, 2, 1] },
    flankTables: { '0x20': [0], '0x10': [0], '0x30': [0], '0x40': [0] },
    rangeGeometry: { offsets: [[0, 0]], seedCounts: [0, 0, 0, 0], seedRows: [[], [], [], []], heightLimit: 3, alwaysAllowedMoves: [] },
  };
  const d = dataFromTables(tables, rules);
  assert.deepEqual(d.tokusei, [{ id: 0, param: 1, kinds: [1, 20] }, { id: 1, param: 1, kinds: [9, 10] }, { id: 2, param: 0, kinds: [0, 0] }]);
  assert.deepEqual(d.tables.multiStrike, { denominator: [4, 3, 2, 2, 1], denominatorSimple: [4, 2, 2, 2, 1], thresholdSimple: [1, 1, 1, 2, 1] });
  assert.equal(dataFromTables({ ...tables, Tokusei: undefined }, rules).tokusei, undefined);
});

test('ability 98: kill counter feeds stat() through m1 = 2n + 10 tenths', () => {
  const base = unitStats(data, mk(0, 0, 0, 0, 0, { ability: AB.CONQUEROR }));
  const two = unitStats(data, mk(0, 0, 0, 0, 0, { ability: AB.CONQUEROR, counter: 2 }));
  assert.equal(two.atk, Math.floor((base.atk * abilityM1(AB.CONQUEROR, 2)) / 10));
  assert.ok(two.atk > base.atk);
  assert.equal(unitStats(data, mk(0, 0, 0, 0, 0, { counter: 2 })).atk, base.atk);       // other abilities ignore the counter
});

// ---------------- whole-battle hooks ----------------

// attacker at (2,3) facing North hits the unit at (2,2) (invented shape 0 = the cell in front)
const duel = (att: number, defSp: number, defAb: number | undefined, attAb?: number, defExtra: Partial<UnitSetup> = {}, attExtra: Partial<UnitSetup> = {}): Setup =>
  setup([us(0, 0, att, 2, 3, attAb, attExtra), us(1, 1, defSp, 2, 2, defAb, defExtra)]);
const ATTACK = { type: 'attack', unit: 0, dir: 0 } as const;

test('per-hit stage changes (Unaware) do not carry to the next target of the same attack: the resolver restores them', () => {
  // a 2-cell line (fixture shape 1); the attacker's Atk stage is 6; the first target has Unaware, the second has none
  const d2: GameData = { ...data, moves: data.moves.map((m, i) => (i === 0 ? { ...m, shape: 1 } : m)) };
  const second = (firstAb: number | undefined): number => {
    const s0 = newBattle(setup([us(0, 0, 0, 2, 4), us(1, 1, 0, 2, 3, firstAb), us(2, 1, 0, 2, 2)], d2), 1);
    unitOf(s0, 0).stages = [6, 4, 4];
    const r = go(s0, { type: 'attack', unit: 0, dir: 0 }, [HIT, DISC, SPREAD, HIT, DISC, SPREAD]);
    return (r.events.find((e) => e.type === 'damaged' && e.target === 2) as Extract<BattleEvent, { type: 'damaged' }>).damage;
  };
  assert.equal(second(AB.UNAWARE), second(undefined));
});

test('onHit: ability 30 costs the attacker maxHP/8 but never below 1 HP', () => {
  const s0 = newBattle(duel(0, 0, AB.ABILITY_30), 1, { rng: scripted([HIT, DISC, SPREAD]) });
  const r = go(s0, ATTACK, [HIT, DISC, SPREAD]);
  const a = unitOf(r.state, 0);
  assert.equal(a.hp, a.maxHp - (a.maxHp >> 3));
  assert.ok(abilityEvents(r.events).some((e) => e.effect === 'retaliate' && e.amount === (a.maxHp >> 3)));
  // not for a beam move (category 2), not when the attack did no damage
  const b = go(newBattle(duel(1, 0, AB.ABILITY_30), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(b.state, 0).hp, unitOf(b.state, 0).maxHp);
  const low = newBattle(duel(0, 0, AB.ABILITY_30, undefined, {}, { hp: 5 }), 1);
  assert.equal(unitOf(go(low, ATTACK, [HIT, DISC, SPREAD]).state, 0).hp, 1);
});

test('onHit: Static / Poison Point / Flame Body / ability 34 inflict on 30 % (rand(100) < 30); immunity abilities and existing status block', () => {
  const cases: [number, number][] = [[AB.STATIC, ST.PARALYSIS], [AB.POISON_POINT, ST.POISON], [AB.FLAME_BODY, ST.BURN], [AB.FROSTBITE, ST.FREEZE]];
  for (const [ab, st] of cases) {
    const hit = go(newBattle(duel(0, 0, ab), 1), ATTACK, [HIT, DISC, SPREAD, u32For(100, 29)]);
    assert.equal(unitOf(hit.state, 0).status, st, 'ab ' + ab);
    const miss = go(newBattle(duel(0, 0, ab), 1), ATTACK, [HIT, DISC, SPREAD, u32For(100, 30)]);
    assert.equal(unitOf(miss.state, 0).status, 0);
  }
  const sick = go(newBattle(duel(0, 0, AB.STATIC, undefined, {}, { status: ST.POISON }), 1), ATTACK, [HIT, DISC, SPREAD]);   // no roll: already has a status
  assert.equal(unitOf(sick.state, 0).status, ST.POISON);
  // ROM order (ROM_AUDIT 12,..): eligibility and immunity come BEFORE the 30 % roll, so an immune attacker draws nothing and no event is shown
  const limber = go(newBattle(duel(0, 0, AB.STATIC, AB.LIMBER), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(limber.state, 0).status, 0);
  assert.ok(!abilityEvents(limber.events).some((e) => e.effect === 'statusBlocked' || e.effect === 'status'));
  const noFreeze = go(newBattle(duel(0, 0, AB.FROSTBITE), 1), ATTACK, [HIT, DISC, SPREAD, u32For(100, 0)]);
  assert.equal(unitOf(noFreeze.state, 0).status, ST.FREEZE);
});

test('onHit: absorbers heal maxHP/4 (capped) or set their stage trigger; Levitate is plain immunity; nothing is drawn', () => {
  const water = go(newBattle(duel(2, 0, AB.WATER_ABSORB, undefined, { hp: 100 }), 1), ATTACK, []);
  const w = unitOf(water.state, 1);
  assert.equal(w.hp, 100 + (w.maxHp >> 2));
  assert.ok(water.events.some((e) => e.type === 'damaged' && e.blocked === 'immune' && e.damage === 0));
  const nearFull = go(newBattle(duel(3, 0, AB.VOLT_ABSORB, undefined, { hp: 195 }), 1), ATTACK, []);
  assert.equal(unitOf(nearFull.state, 1).hp, 200);
  const ff = go(newBattle(duel(1, 0, AB.FLASH_FIRE), 1), ATTACK, []);
  assert.equal(unitOf(ff.state, 1).counter, 2); assert.equal(unitOf(ff.state, 1).stages[0], 5);     // Atk +1 from the Tokusei kind
  const md = go(newBattle(duel(3, 0, AB.MOTOR_DRIVE), 1), ATTACK, []);
  assert.equal(unitOf(md.state, 1).moveMod, 1); assert.equal(unitOf(md.state, 1).stages[2], 5);
  const lev = go(newBattle(duel(4, 0, AB.LEVITATE), 1), ATTACK, []);
  assert.equal(unitOf(lev.state, 1).hp, unitOf(lev.state, 1).maxHp);
  assert.ok(abilityEvents(lev.events).some((e) => e.effect === 'immune'));
});

test('dodge: Dodge lowers the attacker Def and Spd (relation), Clear Body blocks it; the dodge roll comes after the hit roll', () => {
  const d = go(newBattle(duel(0, 0, AB.DODGE), 1), ATTACK, [HIT, u32For(400, 0)]);
  assert.deepEqual(unitOf(d.state, 0).stages, [4, 3, 3]);
  assert.equal(unitOf(d.state, 1).hp, unitOf(d.state, 1).maxHp);
  assert.ok(d.events.some((e) => e.type === 'damaged' && e.blocked === 'dodge'));
  const cb = go(newBattle(duel(0, 0, AB.DODGE, AB.CLEAR_BODY), 1), ATTACK, [HIT, u32For(400, 0)]);
  assert.deepEqual(unitOf(cb.state, 0).stages, [4, 4, 4]);
  const inst = go(newBattle(duel(0, 0, AB.INSTINCT), 1), ATTACK, [HIT, u32For(400, 0)]);
  assert.deepEqual(unitOf(inst.state, 0).stages, [4, 4, 4]);    // ability 28 has no debuff
  // the debuff lasts through the attacker's next turn start, then expires
  let s = d.state;
  s = goS(s, { type: 'endTurn' }, []); s = goS(s, { type: 'endTurn' }, []);
  assert.deepEqual(unitOf(s, 0).stages, [4, 4, 4], 'value 1 (set on its own turn) is gone at the next turn start');
});

test('ability 99: a damaging hit by the holder lowers the victim Move; Clear Body blocks', () => {
  const s = go(newBattle(duel(0, 0, undefined, AB.SHACKLE), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(s.state, 1).moveMod, -1);
  assert.equal(moveStat(4, ...moveBonusPenalty(unitOf(s.state, 1))), 3);
  const cb = go(newBattle(duel(0, 0, AB.CLEAR_BODY, AB.SHACKLE), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(cb.state, 1).moveMod, 0);
});

test('Justified: a Dark hit sets the marker (Atk +1 via the Tokusei kind); Moxie after a kill; ability 72 lets the unit act again; ability 98 counts kills', () => {
  const j = go(newBattle(duel(6, 0, AB.JUSTIFIED), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(j.state, 1).counter, 2); assert.equal(unitOf(j.state, 1).stages[0], 5);
  const notDark = go(newBattle(duel(0, 0, AB.JUSTIFIED), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(notDark.state, 1).counter, 0);

  const kill = (att: number) => go(newBattle(duel(0, 0, undefined, att, { hp: 1 }), 1), ATTACK, [HIT, DISC, SPREAD]);
  const m = kill(AB.MOXIE);
  assert.equal(m.state.units.length, 1);
  assert.equal(unitOf(m.state, 0).counter, 2); assert.equal(unitOf(m.state, 0).stages[0], 5);
  const c = kill(AB.CONQUEROR);
  assert.equal(unitOf(c.state, 0).counter, 1);
  const ce = go(newBattle(setup([us(0, 0, 0, 2, 3, AB.CELEBRATE), us(1, 1, 0, 2, 2, undefined, { hp: 1 }), us(2, 1, 0, 6, 6)]), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(ce.state, 0).hasActed, false);
  const plain = go(newBattle(setup([us(0, 0, 0, 2, 3), us(1, 1, 0, 2, 2, undefined, { hp: 1 }), us(2, 1, 0, 6, 6)]), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(plain.state, 0).hasActed, true);
  // a kill of an ally does not count
  const ff = go(newBattle({ ...setup([us(0, 0, 0, 2, 3, AB.MOXIE), us(1, 0, 0, 2, 2, undefined, { hp: 1 }), us(2, 1, 0, 6, 6)]), rules: { ...baseRules, allowEmptyAttack: true } }, 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(ff.state, 0).counter, 0);
});

test('markers expire when the owner army starts its turn (2 -> 1 -> 0)', () => {
  let s = go(newBattle(duel(6, 0, AB.JUSTIFIED), 1), ATTACK, [HIT, DISC, SPREAD]).state;    // hit on side 0 turn: owner is side 1, counter 2
  const e = scripted([]);
  s = goS(s, { type: 'endTurn' }, []);                                                         // side 1 turn start: 2 -> 1, still Atk +1
  assert.equal(unitOf(s, 1).counter, 1); assert.equal(unitOf(s, 1).stages[0], 5);
  s = goS(s, { type: 'endTurn' }, []); s = goS(s, { type: 'endTurn' }, []);         // side 1 again: 1 -> 0
  assert.equal(unitOf(s, 1).counter, 0); assert.equal(unitOf(s, 1).stages[0], 4);
});

test('auras: Intimidate hits enemies within 2 (Manhattan, height within 3), not allies, not Clear Body; ability 80 helps allies; lifetime', () => {
  const s0 = newBattle(setup([
    us(0, 0, 0, 0, 0, AB.INTIMIDATE), us(1, 0, 0, 0, 7, AB.CONFIDENCE), us(2, 0, 0, 1, 7),
    us(3, 1, 0, 2, 0), us(4, 1, 0, 3, 0), us(5, 1, 0, 1, 1, AB.CLEAR_BODY), us(6, 1, 0, 7, 7),
  ]), 1);
  assert.equal(unitOf(s0, 3).stages[0], 3);                    // distance 2
  assert.equal(unitOf(s0, 4).stages[0], 4);                    // distance 3
  assert.equal(unitOf(s0, 5).stages[0], 4);                    // Clear Body
  assert.equal(unitOf(s0, 2).stages[1], 5);                    // ally of ability 80 at distance 1: Def +1
  assert.equal(unitOf(s0, 1).stages[1], 4);                    // not the source itself
  // lasts through the enemy turn: still lowered during side 1's turn, and again after side 0 re-registers
  const e = scripted([]);
  let s = goS(s0, { type: 'endTurn' }, []);
  assert.equal(unitOf(s, 3).stages[0], 3);
  assert.equal(unitOf(s, 2).stages[1], 5, 'the ally aura (value 1) lasts until side 0 starts its next turn, where the source registers it again');
  s = goS(s, { type: 'endTurn' }, []);
  assert.equal(unitOf(s, 3).stages[0], 3);
  // the source leaving the field ends it
  s.units = s.units.filter((u) => u.id !== 0); recompute(s);
  assert.equal(unitOf(s, 3).stages[0], 4);
  // ability 77 (Move-, Spd-) and ability 78 (Acc-, not Keen Eye)
  const f2 = newBattle(setup([us(0, 0, 0, 0, 0, AB.FRIGHTEN), us(1, 0, 0, 0, 7, AB.INTERFERENCE), us(2, 1, 0, 1, 0), us(3, 1, 0, 1, 7, AB.KEEN_EYE), us(4, 1, 0, 0, 6)]), 1);
  assert.equal(unitOf(f2, 2).moveMod, -1); assert.equal(unitOf(f2, 2).stages[2], 3);
  assert.equal(unitOf(f2, 3).accStage, 4); assert.equal(unitOf(f2, 4).accStage, 3);
});

test('turn-start heals: ability 53 / ability 85 maxHP/8, ability 44 only asleep; Shed Skin 50 % with rand(2) == 0', () => {
  const t = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 5, 5, AB.ABILITY_53, { hp: 100 }), us(2, 1, 0, 6, 5, AB.ABILITY_44, { hp: 100 }),
    us(3, 1, 0, 7, 5, AB.ABILITY_44, { hp: 100, status: ST.SLEEP, statusCount: 3 }), us(4, 1, 0, 5, 6, AB.OMNIPOTENT, { hp: 199 })]), 1);
  const r = go(t, { type: 'endTurn' }, []);
  const eight = unitOf(r.state, 1).maxHp >> 3;
  assert.equal(unitOf(r.state, 1).hp, 100 + eight);
  assert.equal(unitOf(r.state, 2).hp, 100);
  assert.equal(unitOf(r.state, 3).hp, 100 + eight);
  assert.equal(unitOf(r.state, 4).hp, 200);
  assert.ok(abilityEvents(r.events).some((e) => e.unit === 1 && e.effect === 'heal'));
  const shed = (roll: number, st: number, more: number[] = []) => unitOf(go(newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 5, 5, AB.SHED_SKIN, { status: st, statusCount: 3 })]), 1),
    { type: 'endTurn' }, [u32For(2, roll), ...more]).state, 1).status;
  assert.equal(shed(0, ST.BURN), 0); assert.equal(shed(1, ST.BURN), ST.BURN);
  // confusion is not in the cured set: no Shed Skin roll; the only draw is the confusion roll (rand(2) = 1: no hop)
  assert.equal(shed(1, ST.CONFUSION), ST.CONFUSION);
});

test('onUnitTurnEnd: terrain heals, ability 54 on wait only, Medic once per ally per turn, Healer / Nurse cure; asleep units do not', () => {
  const map = flatMap(8, 8, (m) => { m.cells[3 * 8 + 3].t = 4; m.cells[3 * 8 + 4].t = 1; });
  const b = newBattle(setup([us(0, 0, 0, 3, 3, AB.HERBIVORE, { hp: 100 }), us(1, 0, 0, 4, 3, AB.ABILITY_47, { hp: 100 }), us(2, 0, 0, 0, 0, AB.GULP, { hp: 100 }),
    us(3, 1, 0, 7, 7)], data, map), 1);
  let r = step(b, { type: 'wait', unit: 0 });
  assert.equal(unitOf(r.state, 0).hp, 100 + (200 >> 3));
  r = step(r.state, { type: 'wait', unit: 1 }); assert.equal(unitOf(r.state, 1).hp, 125);     // terrain 1 (ability 47)
  r = step(r.state, { type: 'wait', unit: 2 }); assert.equal(unitOf(r.state, 2).hp, 100);     // wrong terrain
  const sleepy = newBattle(setup([us(0, 0, 0, 3, 3, AB.HERBIVORE, { hp: 100, status: ST.SLEEP }), us(1, 1, 0, 7, 7)], data, map), 1);
  // a sleeping unit cannot be commanded any more, so the hook is called directly
  onUnitTurnEnd(sleepy, unitOf(sleepy, 0), true, () => {});
  assert.equal(unitOf(sleepy, 0).hp, 100);

  // (the unit's action end) runs after ANY action, so an attack heals exactly like a Wait (the loop only covers units that never acted)
  const atk = newBattle(setup([us(0, 0, 0, 3, 3, AB.HERBIVORE, { hp: 100 }), us(1, 1, 0, 3, 2), us(2, 1, 0, 7, 7)], data, map), 1);
  assert.equal(unitOf(go(atk, { type: 'attack', unit: 0, dir: 0 }, [HIT, DISC, SPREAD]).state, 0).hp, 100 + (200 >> 3));
  const mvAtk = newBattle(setup([us(0, 0, 0, 2, 3, AB.HERBIVORE, { hp: 100 }), us(1, 1, 0, 3, 2), us(2, 1, 0, 7, 7)], data, map), 1);
  const mv1 = step(mvAtk, { type: 'move', unit: 0, to: { x: 3, y: 3 } });
  assert.equal(unitOf(go(mv1.state, { type: 'attack', unit: 0, dir: 0 }, [HIT, DISC, SPREAD]).state, 0).hp, 100 + (200 >> 3));

  const lb = newBattle(setup([us(0, 0, 0, 0, 0, AB.LUNCHBOX, { hp: 100 }), us(1, 1, 0, 0, 1)]), 1);
  assert.equal(unitOf(step(lb, { type: 'wait', unit: 0 }).state, 0).hp, 100 + Math.floor(200 / 6));
  const lb2 = newBattle(setup([us(0, 0, 0, 0, 1, AB.LUNCHBOX, { hp: 100 }), us(1, 1, 0, 0, 0)]), 1);
  assert.equal(unitOf(go(lb2, { type: 'attack', unit: 0, dir: 0 }, [HIT, DISC, SPREAD]).state, 0).hp, 100);

  const med = newBattle(setup([us(0, 0, 0, 0, 0, AB.MEDIC), us(1, 0, 0, 1, 0, undefined, { hp: 100 }), us(2, 0, 0, 0, 1, undefined, { hp: 200 }), us(3, 1, 0, 7, 7)]), 1);
  let m = step(med, { type: 'wait', unit: 0 });
  assert.equal(unitOf(m.state, 1).hp, 125); assert.equal(unitOf(m.state, 2).hp, 200);
  m.state.units[0].hasActed = false;
  m = step(m.state, { type: 'wait', unit: 0 });
  assert.equal(unitOf(m.state, 1).hp, 125, 'already healed this turn');
  const cure = newBattle(setup([us(0, 0, 0, 0, 0, AB.HEALER), us(1, 0, 0, 1, 0, undefined, { status: ST.POISON }), us(2, 0, 0, 5, 0, undefined, { status: ST.POISON }), us(3, 1, 0, 7, 7)]), 1);
  const cr = step(cure, { type: 'wait', unit: 0 });
  assert.equal(unitOf(cr.state, 1).status, 0); assert.equal(unitOf(cr.state, 2).status, ST.POISON);
});

test('Healer / Nurse cure ANY status (confusion included) of a neighbour, but not the +0xC bit-0 unit; Medic skips it too (ROM_AUDIT 14)', () => {
  const b = newBattle(setup([us(0, 0, 0, 0, 0, AB.HEALER), us(1, 0, 0, 1, 0, undefined, { status: ST.CONFUSION }), us(2, 0, 0, 0, 1, undefined, { status: ST.POISON }), us(3, 1, 0, 7, 7)]), 1);
  unitOf(b, 2).noStatusKill = true;
  const r = step(b, { type: 'wait', unit: 0 });
  assert.equal(unitOf(r.state, 1).status, 0, 'confusion is cured'); assert.equal(unitOf(r.state, 2).status, ST.POISON, 'the +0xC unit is not');
  const m = newBattle(setup([us(0, 0, 0, 0, 0, AB.MEDIC), us(1, 0, 0, 1, 0, undefined, { hp: 100 }), us(2, 0, 0, 0, 1, undefined, { hp: 100 }), us(3, 1, 0, 7, 7)]), 1);
  unitOf(m, 2).noStatusKill = true;
  const mr = step(m, { type: 'wait', unit: 0 });
  assert.ok(unitOf(mr.state, 1).hp > 100); assert.equal(unitOf(mr.state, 2).hp, 100);
});

test('ability 59 at turn start (ROM_AUDIT 15): the victim loses maxHP >> 4 but keeps 1 HP, the ability 59 heals max(1, (maxHP >> 4) >> 1) from that number, not from the damage taken; a held or +0xC ability 59 does nothing', () => {
  const mk = (vhp: number, st: Partial<UnitSetup> = {}) => newBattle(setup([us(0, 0, 0, 5, 6, undefined, { hp: vhp }), us(1, 1, 0, 5, 5, AB.SPONGE, { hp: 100, ...st }), us(2, 0, 0, 0, 0), us(3, 1, 0, 7, 7)]), 1);
  const base = mk(100); const fp = unitOf(base, 0).maxHp >> 4;
  const r = go(mk(100), { type: 'endTurn' }, [u32For(1, 0)]);
  assert.equal(unitOf(r.state, 0).hp, 100 - fp); assert.equal(unitOf(r.state, 1).hp, 100 + Math.max(1, fp >> 1));
  const low = go(mk(3), { type: 'endTurn' }, [u32For(1, 0)]);          // capped: the victim keeps 1 HP, the heal still uses fp
  assert.equal(unitOf(low.state, 0).hp, 1); assert.equal(unitOf(low.state, 1).hp, 100 + Math.max(1, fp >> 1));
  const asleep = go(mk(100, { status: ST.SLEEP, statusCount: 3 }), { type: 'endTurn' }, []);
  assert.equal(unitOf(asleep.state, 0).hp, 100); assert.equal(unitOf(asleep.state, 1).hp, 100);
});

test('sleep songs: after the move, enemies within 2 fall asleep when rand(N) < max(50, Link); length 4 - rand(3), ability 75 6 - rand(3)', () => {
  const mkb = (ab: number) => newBattle(setup([us(0, 0, 0, 0, 0, ab), us(1, 1, 0, 3, 0, undefined, { link: 10 }), us(2, 1, 0, 6, 6)]), 1);
  const mv = { type: 'move', unit: 0, to: { x: 1, y: 0 } } as const;
  const lull = go(mkb(AB.LULLABY), mv, [u32For(500, 49), u32For(3, 1)]);
  assert.equal(unitOf(lull.state, 1).status, ST.SLEEP); assert.equal(unitOf(lull.state, 1).statusCount, 3);
  assert.equal(unitOf(lull.state, 2).status, 0);
  const miss = go(mkb(AB.CALMING), mv, [u32For(500, 50)]);
  assert.equal(unitOf(miss.state, 1).status, 0);
  const daze = go(mkb(AB.DAZE), mv, [u32For(400, 0), u32For(3, 0)]);
  assert.equal(unitOf(daze.state, 1).statusCount, 6);
});

test('sleep songs skip a victim with a item 18 item BEFORE the roll (no draw, no sleep), ROM_AUDIT 15', () => {
  const mkb = () => newBattle(setup([us(0, 0, 0, 0, 0, AB.LULLABY), us(1, 1, 0, 3, 0, undefined, { link: 10 }), us(2, 1, 0, 6, 6)]), 1);
  const b = mkb(); const v = unitOf(b, 1); v.blockKind = 19; v.blockTimer = 3;
  const r = go(b, { type: 'move', unit: 0, to: { x: 1, y: 0 } }, [u32For(500, 0), u32For(3, 0)]);      // would sleep (roll 0 < 50) if the Block item were ignored
  assert.equal(unitOf(r.state, 1).status, 0);
  const free = go(mkb(), { type: 'move', unit: 0, to: { x: 1, y: 0 } }, [u32For(500, 0), u32For(3, 0)]);
  assert.equal(unitOf(free.state, 1).status, ST.SLEEP);
});

test('ability 92: after the attack the hit victim swaps cells with one random orthogonal ally of its own army (ROM, ROM_AUDIT 10); no ally, no draw', () => {
  // attacker 0 (ability 92) at (2, 3) faces dir 0 towards the victim at (2, 2); an ally of the victim stands at (3, 2)
  const b = newBattle(setup([us(0, 0, 0, 2, 3, AB.DISGUST), us(1, 1, 0, 2, 2), us(2, 1, 0, 3, 2)]), 1);
  const r = go(b, ATTACK, [HIT, DISC, SPREAD, u32For(1, 0)]);
  assert.deepEqual([unitOf(r.state, 1).x, unitOf(r.state, 1).y, unitOf(r.state, 2).x, unitOf(r.state, 2).y], [3, 2, 2, 2]);
  assert.ok(abilityEvents(r.events).some((e) => e.effect === 'disgust'));
  const alone = go(newBattle(setup([us(0, 0, 0, 2, 3, AB.DISGUST), us(1, 1, 0, 2, 2), us(2, 1, 0, 7, 7)]), 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.deepEqual([unitOf(alone.state, 1).x, unitOf(alone.state, 1).y], [2, 2]);
});

test('ability 60: an adjacent allied guard swaps cells with the target and takes the hit (once per enemy phase); not when the guard is itself a target or asleep (ROM, ROM_AUDIT 10)', () => {
  // attacker 0 at (2, 3) hits dir 0: the victim 1 stands on (2, 2); its ally 2 (ability 60) on (3, 2)
  const mkb = (st: Partial<UnitSetup> = {}) => newBattle(setup([us(0, 0, 0, 2, 3), us(1, 1, 0, 2, 2), us(2, 1, 0, 3, 2, AB.BODYGUARD, st)]), 1);
  const r = go(mkb(), ATTACK, [HIT, DISC, SPREAD]);
  const g = unitOf(r.state, 2), v = unitOf(r.state, 1);
  assert.deepEqual([g.x, g.y, v.x, v.y], [2, 2, 3, 2], 'swapped');
  assert.ok(g.hp < g.maxHp && v.hp === v.maxHp, 'the guard took the hit'); assert.equal(g.counter, 1);
  assert.ok(abilityEvents(r.events).some((e) => e.effect === 'bodyguard'));
  const asleep = go(mkb({ status: ST.SLEEP, statusCount: 3 }), ATTACK, [HIT, DISC, SPREAD]);
  assert.ok(unitOf(asleep.state, 1).hp < unitOf(asleep.state, 1).maxHp, 'a sleeping guard does not guard');
  const ub = mkb(); unitOf(ub, 2).counter = 1;
  const used = go(ub, ATTACK, [HIT, DISC, SPREAD]);
  assert.ok(unitOf(used.state, 1).hp < unitOf(used.state, 1).maxHp, 'a guard that already guarded this turn does not');
});

test('Explode: the defeated holder hits the units on its 8 neighbour cells (allies too) with the object-hit formula at power 100; others stay untouched (ROM, ROM_AUDIT 11)', () => {
  // attacker 0 (2, 3) kills the victim 1 (Explode, hp 1) on (2, 2); unit 2 (an ally of the victim) stands on (3, 1), unit 3 far away
  const b = newBattle(setup([us(0, 0, 0, 2, 3), us(1, 1, 0, 2, 2, AB.EXPLODE, { hp: 1 }), us(2, 1, 0, 3, 1), us(3, 1, 0, 7, 7)]), 1);
  const r = go(b, ATTACK, [HIT, DISC, SPREAD, u32For(21, 0), u32For(21, 5), u32For(10, 5), u32For(10, 5), u32For(10, 5)]);
  assert.equal(r.state.units.some((u) => u.id === 1), false);
  assert.ok(unitOf(r.state, 2).hp < unitOf(r.state, 2).maxHp, 'the neighbour took the explosion');
  assert.equal(unitOf(r.state, 3).hp, unitOf(r.state, 3).maxHp);
  assert.ok(abilityEvents(r.events).some((e) => e.effect === 'explode'));
});

test('Shield: a ranged move (category 2 / 5) misses a unit that has an allied Shield unit in front of it in the line; not for contact moves (ROM_AUDIT 13)', () => {
  const d2: GameData = { ...data, moves: data.moves.map((m, i) => (i === 1 ? { ...m, shape: 1 } : m)) };      // Ember (category 2) as a 2-cell line
  const mkb = (att: number) => newBattle(setup([us(0, 0, att, 2, 3), us(1, 1, 0, 2, 2, AB.SHIELD), us(2, 1, 0, 2, 1)], d2), 1);
  const r = go(mkb(1), ATTACK, [HIT, DISC, SPREAD, HIT, DISC, SPREAD]);
  assert.equal(unitOf(r.state, 2).hp, unitOf(r.state, 2).maxHp, 'the unit behind the Shield ally is not hit');
  assert.ok(abilityEvents(r.events).some((e) => e.effect === 'shield'));
  const contact = go(mkb(0), ATTACK, [HIT, DISC, SPREAD]);      // Tackle (category 6) is not stopped
  assert.ok(unitOf(contact.state, 1).hp < unitOf(contact.state, 1).maxHp);
});

test('Decoy: a facing is refused while another facing holds an enemy Decoy that this one does not (ROM_AUDIT 13)', () => {
  const mkb = (decoyAb: number | undefined) => newBattle(setup([us(0, 0, 0, 2, 2), us(1, 1, 0, 2, 1), us(2, 1, 0, 3, 2, decoyAb)]), 1);
  const plain = mkb(undefined), decoy = mkb(AB.DECOY);
  assert.equal(facingAllowed(plain, unitOf(plain, 0), 0), true); assert.equal(facingAllowed(plain, unitOf(plain, 0), 1), true);
  assert.equal(facingAllowed(decoy, unitOf(decoy, 0), 0), false, 'the facing with the ordinary enemy is refused');
  assert.equal(facingAllowed(decoy, unitOf(decoy, 0), 1), true, 'the facing that holds the Decoy stays');
});

test('ability 45 / Spirit one-shot when 3*HP < maxHP; used once', () => {
  const pn = newBattle(setup([us(0, 0, 0, 0, 0, AB.ABILITY_45, { hp: 10 }), us(1, 1, 0, 7, 7)]), 1, { rng: scripted([u32For(3, 1)]) });
  const p = unitOf(pn, 0);
  assert.equal(p.hp, p.maxHp); assert.equal(p.status, ST.SLEEP); assert.equal(p.statusCount, 3); assert.equal(p.usedOneShot, true);
  p.hp = 10; p.status = 0; recompute(pn, script([])); assert.equal(p.hp, 10, 'used already');
  const sp = newBattle(setup([us(0, 0, 0, 0, 0, AB.SPIRIT, { hp: 10 }), us(1, 1, 0, 7, 7)]), 1);
  const q = unitOf(sp, 0);
  assert.equal(q.hp, q.maxHp); assert.equal(q.counter, 2); assert.equal(q.stages[0], 5);
  // exactly 3*HP == maxHP does not trigger (strict)
  const edge = newBattle(setup([us(0, 0, 0, 0, 0, AB.SPIRIT), us(1, 1, 0, 7, 7)]), 1);
  const e0 = unitOf(edge, 0); e0.hp = e0.maxHp / 3; e0.maxHp = 3 * e0.hp; recompute(edge);
  assert.equal(e0.usedOneShot, false);
});

test('cellsMoved is set by the move (path steps), reset when the army starts its turn, and feeds ability 66 in the damage ctx', () => {
  let s = newBattle(setup([us(0, 0, 0, 0, 0, AB.NOMAD), us(1, 1, 0, 4, 0)]), 1);
  s = reduce(s, { type: 'move', unit: 0, to: { x: 3, y: 0 } });
  assert.equal(unitOf(s, 0).cellsMoved, 3);
  const ctx = buildDamageCtx(s, unitOf(s, 0), unitOf(s, 1), moves[0]);
  assert.equal(ctx.ab?.cellsMoved, 3);
  assert.equal(explainDamage(unitOf(s, 0), unitOf(s, 1), moves[0], ctx).f40, f(1 + f(3 / 5)));
  s = goS(s, { type: 'endTurn' }, []); s = goS(s, { type: 'endTurn' }, []);
  assert.equal(unitOf(s, 0).cellsMoved, 0);
});

test('buildAbilityCtx: ability 65 sees whether another ally has acted; Boost / ability 67 read orthogonal allies; Stealth reads the favourite terrain', () => {
  const s = newBattle(setup([us(0, 0, 0, 3, 3, AB.VANGUARD), us(1, 0, 10, 3, 4), us(2, 0, 0, 2, 3, AB.ABILITY_95), us(3, 0, 0, 4, 4, AB.ABILITY_96),
    us(4, 1, 9, 3, 2, AB.STEALTH)], data, flatMap(8, 8, (m) => { m.cells[2 * 8 + 3].t = 5; })), 1);
  const a = unitOf(s, 0), d = unitOf(s, 4);
  let c = buildDamageCtx(s, a, d, moves[0]).ab as AbilityCtx;
  assert.equal(c.nobodyActed, true); assert.equal(c.flameBoostAlly, true); assert.equal(c.aquaBoostAlly, false);   // (4,4) is diagonal
  assert.equal(c.electricNeighbours, 1); assert.equal(c.defOnFavourite, true); assert.equal(c.att, AB.VANGUARD);
  unitOf(s, 1).hasActed = true;
  c = buildDamageCtx(s, a, d, moves[0]).ab as AbilityCtx; assert.equal(c.nobodyActed, false);
  a.hasActed = true; unitOf(s, 1).hasActed = false;
  assert.equal((buildDamageCtx(s, a, d, moves[0]).ab as AbilityCtx).nobodyActed, true, 'the attacker itself does not count');
  assert.equal(abilityOf(data, a), AB.VANGUARD);
});

test('abilities are deterministic and hashed; rules.abilities = false switches the hooks off', () => {
  const run = () => {
    let s = newBattle(duel(0, 0, AB.ABILITY_30), 7, { rng: scripted([HIT, DISC, SPREAD]) });
    s = goS(s, ATTACK, [HIT, DISC, SPREAD]);
    return s;
  };
  const a = run(), b = run();
  assert.equal(hashState(a), hashState(b));
  const c = cloneState(a); unitOf(c, 1).relations = [{ from: 0, kind: 0, value: 1 }];
  assert.notEqual(hashState(c), hashState(a));
  const d = cloneState(a); unitOf(d, 0).counter = 1; assert.notEqual(hashState(d), hashState(a));
  const e = cloneState(a); assert.equal(hashState(JSON.parse(JSON.stringify(e)) as typeof e), hashState(e));
  const off = { ...duel(0, 0, AB.ABILITY_30), rules: { ...baseRules, abilities: false } };
  const o = goS(newBattle(off, 1), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(o, 0).hp, unitOf(o, 0).maxHp);
});

test('Grace items 5..10: use sets the timer (item kept), end-of-phase heal floor(maxHP/3) only on the paired terrain', () => {
  const pairs: [number, number[]][] = [[5, [4]], [6, [2, 0x14]], [7, [1, 0x16]], [8, [7]], [9, [0xC]], [10, [5, 0x13]]];
  const gdata = { ...data, terrains: Array.from({ length: 32 }, (_, k) => ({ id: k, name: 't' + k, blocks: false, water: false })) };
  const all = [4, 2, 0x14, 1, 0x16, 7, 0xC, 5, 0x13, 3];
  for (const [item, ok] of pairs) {
    assert.deepEqual(GRACE_TERRAINS[item], ok);
    for (const t of all) {
      const map = flatMap(8, 8, (m) => { m.cells[3 * 8 + 3].t = t; });
      const b = newBattle(setup([us(0, 0, 0, 3, 3, undefined, { hp: 100, item }), us(1, 1, 0, 7, 7)], gdata, map), 1);
      const u = unitOf(b, 0);
      onUnitTurnEnd(b, u, true, () => {}); assert.equal(u.hp, 100);               // timer 0: no heal before the use
      assert.ok(useGraceItem(u)); assert.equal(u.item, item); assert.equal(u.blockTimer, 3);
      const ev: BattleEvent[] = [];
      onUnitTurnEnd(b, u, true, (e) => ev.push(e));
      assert.equal(u.hp, ok.indexOf(t) >= 0 ? 100 + Math.floor(200 / 3) : 100, `item ${item} terrain ${t}`);
      assert.equal(ev.some((e) => e.type === 'graceHeal'), ok.indexOf(t) >= 0);
    }
  }
  const map = flatMap(8, 8, (m) => { m.cells[3 * 8 + 3].t = 4; });
  const b = newBattle(setup([us(0, 0, 0, 3, 3, undefined, { hp: 190, item: 5 }), us(1, 1, 0, 7, 7)], gdata, map), 1);
  const u = unitOf(b, 0);
  assert.equal(useGraceItem(unitOf(b, 1)), false);                                 // no Grace held
  useGraceItem(u); onUnitTurnEnd(b, u, true, () => {}); assert.equal(u.hp, 200);   // capped at max HP
  u.hp = 10; u.noStatusKill = true; onUnitTurnEnd(b, u, true, () => {}); assert.equal(u.hp, 10);
  u.noStatusKill = false; for (let i = 0; i < 3; i++) statusTick(b, 0);            // 3 own phase starts: timer 0, no more heals
  assert.equal(u.blockTimer, 0); onUnitTurnEnd(b, u, true, () => {}); assert.equal(u.hp, 10);
  useGraceItem(u); u.status = ST.SLEEP; onUnitTurnEnd(b, u, true, () => {}); assert.equal(u.hp, 10 + 66);   // asleep still heals (only noStatusKill is tested)
});

test('Teleport destination: free class-0 cells, no terrain 0x17 / 0x18, class 3 only on terrain 0xA; shuffled, first entry', () => {
  const gdata = { ...data, terrains: Array.from({ length: 32 }, (_, k) => ({ id: k, name: 't' + k, blocks: false, water: false })) };
  const map = flatMap(3, 1, (m) => { m.cells[1].t = 0x17; m.cells[2].t = 3; });
  const b = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 2, 0)], gdata, map), 1);
  assert.deepEqual(teleportCandidates(b), []);                                       // both free cells are taken or 0x17
  assert.equal(teleportDestination(b, script([])), null);                            // none: no RNG drawn
  const map2 = flatMap(4, 1, (m) => { m.cells[1].t = 0x18; m.cells[3].t = 0xA; m.cells[3].g = 3; m.cells[2].t = 2; });  // cell 1 (0x18) holds a unit too; cell 2 water
  const b2 = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 1, 0)], gdata, map2), 1);
  assert.deepEqual(teleportCandidates(b2), [{ x: 3, y: 0 }]);                        // 0x18 skipped, water (t 2 -> class 3, not 0xA) skipped, class 3 on 0xA kept
  const r = script([u32For(1, 0)]);                                                  // n = 1: no shuffle draw
  assert.deepEqual(teleportDestination(b2, r), { x: 3, y: 0 }); assert.equal(r.left(), 1);
  const map3 = flatMap(4, 1);
  const b3 = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 3, 0)], gdata, map3), 1);
  assert.deepEqual(teleportCandidates(b3), [{ x: 1, y: 0 }, { x: 2, y: 0 }]);
  // n = 2, draws 1, 1: i = 0 swaps entries 0 and 1 -> [(2,0), (1,0)], i = 1 swaps with itself: first (2,0)
  assert.deepEqual(teleportDestination(b3, script([u32For(2, 1), u32For(2, 1)])), { x: 2, y: 0 });
  const u = unitOf(b3, 0); assert.deepEqual(applyTeleport(b3, u, script([u32For(2, 0), u32For(2, 1)])), { x: 1, y: 0 }); assert.equal(u.x, 1);
});

// ---------------- Flame Burst splash vs Flash Fire (ROM oracle, tools/rom_oracle.sh) ----------------

test('Flame Burst (Gen 5 rules, user 2026-11-29): Flash Fire stops the main target only; a splash-cell victim takes maxHP >> 4 with NO hit roll', () => {
  const range = { offsets: Array.from({ length: 30 }, (_, i) => (i === 2 ? { dx: 1, dy: 1 } : { dx: 20 + i, dy: 20 })) };
  const d2 = { ...data, range } as unknown as GameData;
  const burst: MoveDef = { id: 0x10, name: 'Flame Burst', type: 1, power: 40, acc: 100, shape: 0, category: 2 };
  const a = mk(0, 0, 0, 0, 0);
  const ctx = dctx({ data: d2, ab: actx({ def: AB.FLASH_FIRE }) });
  const rngMain = script([]);
  const main = calcDamage(a, mk(1, 1, 0, 2, 0), burst, ctx, rngMain);                // main target (not a splash cell): immune, no draw
  assert.equal(main.blocked, 'immune'); assert.equal(main.damage, 0); assert.equal(rngMain.left(), 0);
  const rngSplash = script([]);
  const splash = calcDamage(a, mk(2, 1, 0, 1, 1), burst, ctx, rngSplash);            // splash cell (offset slot 2): no draw at all (the ROM rolled the hit here), maxHP >> 4
  assert.equal(splash.blocked, undefined); assert.equal(splash.hit, true); assert.equal(splash.damage, 200 >> 4); assert.equal(rngSplash.left(), 0);
});

test('Steadfast: a flinch that takes effect sets the marker to 2 (Spd +1); a blocked or absent flinch does not (ROM, ROM_AUDIT 7)', () => {
  const s0 = newBattle(duel(0, 0, AB.STEADFAST), 1);
  const ev: BattleEvent[] = [];
  const rng = scripted([]);
  const s = cloneState(s0);
  assert.equal(applyFlinch(s, unitOf(s, 1), unitOf(s, 0), null, rng, (e) => ev.push(e)), true);
  assert.equal(unitOf(s, 1).counter, 2); assert.ok(unitOf(s, 1).flinch! > 0);
  const n = newBattle(duel(0, 0, undefined), 1);
  applyFlinch(n, unitOf(n, 1), unitOf(n, 0), null, rng, () => {});
  assert.equal(unitOf(n, 1).counter ?? 0, 0);
  const already = cloneState(s); unitOf(already, 1).counter = 0;                      // already flinched: nothing is drawn or set
  assert.equal(applyFlinch(already, unitOf(already, 1), unitOf(already, 0), null, rng, () => {}), false); assert.equal(unitOf(already, 1).counter, 0);
});
