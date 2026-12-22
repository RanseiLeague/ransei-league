// Tests for src/stats.ts with invented inputs and hand-computed expectations (no game data).
// The formulas themselves were verified against the original game's behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  linkThreshold, linkFromPoints, linkTier, linkTierItemBonus, linkMultiplier, hpStat, battleStat, abilityM1, moveStat,
  warlordStat, warlordItemBonus, warlordRatio, hpItemPercent, postBattleLinkPoints, EVENT_JOIN_LINK, speciesStrength,
} from '../src/stats.ts';

const f = Math.fround;
// invented stage tables (the real ones are read from the player's rules.json)
const ST = { normal: [[1, 4], [1, 3], [1, 2], [3, 4], [1, 1], [5, 4], [3, 2], [7, 4], [2, 1]],
             doubled: [[1, 8], [1, 6], [1, 4], [1, 2], [1, 1], [3, 2], [2, 1], [5, 2], [3, 1]] };

test('Link thresholds: formula values, strictly increasing, round trip through linkFromPoints', () => {
  assert.equal(linkThreshold(0), 0);
  assert.equal(linkThreshold(1), 50);                       // 15024 * 0x1B4E81B5 >> 37
  assert.equal(linkThreshold(2), 100);
  assert.equal(linkThreshold(100), 11971);
  for (let m = 1; m <= 100; m++) {
    assert.ok(linkThreshold(m) > linkThreshold(m - 1), 'increasing at ' + m);
    assert.equal(linkFromPoints(linkThreshold(m)), m, 'reaches ' + m);
    assert.equal(linkFromPoints(linkThreshold(m) - 1), m - 1, 'just below ' + m);
  }
  assert.equal(linkFromPoints(0), 0);
  assert.equal(linkFromPoints(49), 0);
  assert.equal(linkFromPoints(0x7fff), 100);
  assert.equal(linkThreshold(EVENT_JOIN_LINK) > linkThreshold(69), true);
});

test('hpStat: order of floors, grade, item percent, bounds', () => {
  // L = 50, base 100 + bonus 10 -> floor(50*110/100) = 55; grade 2 -> 55 * 20 / 20
  assert.equal(hpStat({ link: 50, base: 100, bonus: 10, grade: 2 }), 55);
  // grade 4: floor(55 * 22 / 20) = 60 (60.5)
  assert.equal(hpStat({ link: 50, base: 100, bonus: 10, grade: 4 }), 60);
  // grade 0: floor(55 * 18 / 20) = 49 (49.5)
  assert.equal(hpStat({ link: 50, base: 100, bonus: 10, grade: 0 }), 49);
  // item +10 %: floor(55 * 110 / 100) = 60 (60.5); the percent is applied AFTER the grade floor
  assert.equal(hpStat({ link: 50, base: 100, bonus: 10, grade: 2, hpItemPct: 10 }), 60);
  assert.equal(hpStat({ link: 33, base: 77, bonus: 3, grade: 3, hpItemPct: 5 }), 28);   // 26 -> 27 -> 28
  assert.equal(hpStat({ link: 1, base: 10, bonus: 0, grade: 2 }), 1);                    // floor(0.1) = 0 -> clamp 1
  assert.equal(hpStat({ link: 0, base: 100, bonus: 0, grade: 2 }), 0);                   // Link 0 -> stat 0
  assert.equal(hpStat({ link: 101, base: 100, bonus: 0, grade: 2 }), 0);
});

test('battleStat: status, ability multipliers, stages', () => {
  const base = { link: 60, base: 80, bonus: 15, grade: 3 };            // 57 -> floor(57*21/20) = 59
  assert.equal(battleStat('atk', base, ST), 59);
  assert.equal(battleStat('def', base, ST), 59);
  assert.equal(battleStat('atk', { ...base, status: 5 }, ST), 29);        // burn halves Attack only
  assert.equal(battleStat('atk', { ...base, status: 5, ability: 0x28 }, ST), 59);
  assert.equal(battleStat('atk', { ...base, status: 5, ability: 0x29 }, ST), 59);
  assert.equal(battleStat('def', { ...base, status: 5 }, ST), 59);
  assert.equal(battleStat('spd', { ...base, status: 1 }, ST), 14);        // status 1 quarters Speed only
  assert.equal(battleStat('atk', { ...base, status: 1 }, ST), 59);
  assert.equal(battleStat('atk', { ...base, m1: 12 }, ST), 70);           // floor(59 * 12 / 10)
  assert.equal(battleStat('atk', { ...base, m1: 12, m2: 13 }, ST), 91);   // then floor(70 * 13 / 10)
  assert.equal(battleStat('def', { ...base, m1: 12, m2: 13 }, ST), 70);   // m2 is Attack only
  assert.equal(battleStat('spd', { ...base, m1: 12, m2: 13 }, ST), 70);
  for (let s = 0; s < 9; s++) {
    const [n, d] = ST.normal[s];
    assert.equal(battleStat('atk', { ...base, stage: s }, ST), Math.max(1, Math.floor((59 * n) / d)));
    const [n2, d2] = ST.doubled[s];
    assert.equal(battleStat('atk', { ...base, stage: s, ability: 0x46 }, ST), Math.max(1, Math.floor((59 * n2) / d2)));
  }
  // the stage multiplies the UNCLAMPED value: 0 stays 0 -> final clamp 1
  assert.equal(battleStat('atk', { link: 1, base: 20, bonus: 0, grade: 2, stage: 8 }, ST), 1);
  assert.equal(battleStat('atk', { link: 1, base: 20, bonus: 0, grade: 2 }, ST), 1);
  assert.equal(battleStat('atk', { link: 0, base: 20, bonus: 0, grade: 2 }, ST), 0);
  // burn halving happens before the m1 multiplier and before the stage
  assert.equal(battleStat('atk', { ...base, status: 5, m1: 12, stage: 6 }, ST), Math.floor((Math.floor((29 * 12) / 10)) * ST.normal[6][0] / ST.normal[6][1]));
});

test('abilityM1 and moveStat', () => {
  assert.equal(abilityM1(0x68, 0), 10);
  assert.equal(abilityM1(0x68, 1), 10);
  assert.equal(abilityM1(0x68, 2), 16);
  assert.equal(abilityM1(0x62, 0), 10);
  assert.equal(abilityM1(0x62, 3), 16);
  assert.equal(abilityM1(0x10, 9), 10);
  assert.equal(moveStat(3), 3);
  assert.equal(moveStat(3, 2, 0), 5);
  assert.equal(moveStat(5, 3, 0), 6);
  assert.equal(moveStat(2, 0, 4), 1);
});

test('f28 Link-tier multiplier: tiers, item bonus, float values', () => {
  assert.deepEqual([0, 19, 20, 39, 40, 59, 60, 79, 80, 99, 100].map(linkTier), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
  assert.equal(linkMultiplier(10), 1);
  assert.equal(linkMultiplier(19), 1);
  assert.equal(linkMultiplier(20), f(1.1));
  assert.equal(linkMultiplier(45), f(1.2));
  assert.equal(linkMultiplier(100), 1.5);
  assert.equal(linkTierItemBonus(0x2D), 1);
  assert.equal(linkTierItemBonus(0x42), 2);
  assert.equal(linkTierItemBonus(0x4C), 1);
  assert.equal(linkTierItemBonus(0x10), 0);
  assert.equal(linkTierItemBonus(0x42, false), 0);
  assert.equal(linkMultiplier(10, 0x42, true), f(1.2));
  assert.equal(linkMultiplier(60, 0x2D, true), f(1.4));
  assert.equal(linkMultiplier(80, 0x42, true), 1.5);                  // capped at tier 5
  assert.equal(linkMultiplier(100, 0x42, true), 1.5);
  assert.equal(linkMultiplier(10, 0x42, false), 1);                   // item without a price is ignored
});

test('warlord stats: items, crystals, cap, ratio', () => {
  assert.equal(warlordStat(65, 3, 0), 68);
  assert.equal(warlordStat(95, 5, 10), 100);
  assert.deepEqual(warlordItemBonus(0x86, null), [0, 0, 0]);
  assert.deepEqual(warlordItemBonus(38, { catB: 1, catC: 1, value: 5 }), [5, 0, 0]);
  assert.deepEqual(warlordItemBonus(39, { catB: 1, catC: 2, value: 5 }), [0, 5, 0]);
  assert.deepEqual(warlordItemBonus(40, { catB: 1, catC: 3, value: 5 }), [0, 0, 5]);
  assert.deepEqual(warlordItemBonus(40, { catB: 0, catC: 3, value: 5 }), [0, 0, 0]);   // needs cat_b == 1
  assert.deepEqual(warlordItemBonus(0x4D, { catB: 1, catC: 16, value: 0 }), [10, 10, 10]);
  assert.equal(hpItemPercent({ catC: 4, value: 10 }), 10);
  assert.equal(hpItemPercent({ catC: 3, value: 10 }), 0);
  assert.equal(hpItemPercent(null), 0);
  assert.equal(warlordRatio(65, 60), f(265 / 260));
  assert.equal(warlordRatio(0, 0), 1);
  assert.ok(warlordRatio(100, 0) > 1 && warlordRatio(0, 100) < 1);
});

test('post-battle Link points clamp', () => {
  assert.equal(postBattleLinkPoints(0, 100), linkThreshold(1));
  assert.equal(postBattleLinkPoints(500, 100), 500);
  assert.equal(postBattleLinkPoints(5000, 30), linkThreshold(30));
});

test('speciesStrength: H + floor(3 (A + D + S) / 5) at Link, grade 2, bonuses', () => {
  // invented base stats; the formula's floors
  assert.equal(speciesStrength({ hp: 100, atk: 100, def: 100, spd: 100 }, 100), 100 + 180);
  assert.equal(speciesStrength({ hp: 100, atk: 50, def: 51, spd: 52 }, 50, [10, 0, 0, 0]), 55 + Math.floor(3 * (25 + 25 + 26) / 5));
  assert.equal(speciesStrength({ hp: 100, atk: 100, def: 100, spd: 100 }, 0), 0);        // Link 0: every stat 0
  // the checked case: base 220 / 115 / 119 / 115, Link 10, bonuses 15 -> 23 + floor(3 * 39 / 5) = 46
  assert.equal(speciesStrength({ hp: 220, atk: 115, def: 119, spd: 115 }, 10, [15, 15, 15, 15]), 46);
});
