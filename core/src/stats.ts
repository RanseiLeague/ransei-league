// Unit stat inputs and formulas. Pure functions, no game data.
// Covers the stat formula, Link thresholds and warlord stats, as the original game computes them.

import type { GameData, Unit } from './types.ts';

const f = Math.fround;

/** Stat stage tables, 9 stages each (index 4 = neutral), [numerator, denominator] pairs: (normal) and
 * (doubled, for "Simple"). Game data: read at runtime from the player's rules.json (`statStage`). */
export interface StageTables { normal: ReadonlyArray<ReadonlyArray<number>>; doubled: ReadonlyArray<ReadonlyArray<number>> }

/** Ability ids that stat looks at (index into Tokusei.dat). */
export const STAT_ABILITY = {
  /** 0x46 "Simple": uses the doubled stage table. */
  doubledStages: 0x46,
  /** 0x28 and 0x29 (Guts, Pride): burn (status 5) does not halve Attack. */
  burnImmuneAtk: [0x28, 0x29] as readonly number[],
  /** 0x62 and 0x68: ability multiplier m1 from a per-unit counter (abilityM1). */
  m1Counter: [0x62, 0x68] as readonly number[],
} as const;

/** Unit status values stat looks at (4-bit status field of the unit record). */
export const STATUS_SPD_QUARTER = 1;
export const STATUS_ATK_HALF = 5;

export type StatKind = 'hp' | 'atk' | 'def' | 'spd';

// ---------------------------------------------------------------- Link points <-> Link %

/** Link points needed to reach Link m: floor(r * 0x1B4E81B5 / 2^37), r = m * (m * (2m + 9) + 15013) mod 2^32. */
export function linkThreshold(m: number): number {
  const r = BigInt.asUintN(32, BigInt(m) * (BigInt(m) * (2n * BigInt(m) + 9n) + 15013n));
  return Number((r * 0x1B4E81B5n) >> 37n);
}

/** Link % (0..100) from the Pokemon's Link points (15 bits).: the number of thresholds 1..100 reached in a row. */
export function linkFromPoints(points: number): number {
  let n = 0;
  while (n < 100 && points >= linkThreshold(n + 1)) n++;
  return n;
}

// ---------------------------------------------------------------- f28: Link-tier multiplier

/** Link tier 0..5: 20 / 40 / 60 / 80 / 100 Link. */
export function linkTier(link: number): number {
  return link >= 100 ? 5 : link >= 80 ? 4 : link >= 60 ? 3 : link >= 40 ? 2 : link >= 20 ? 1 : 0;
}

/**
 * Extra tiers from the ATTACKER's own held item (unit record +0x74 bits 0..8; 0x86 / an item without a price = none):
 * Item 0x2D -> +1, 0x42 -> +2, 0x4C -> +1. (These are item ids, not abilities.)
 */
export function linkTierItemBonus(item: number, itemValid: boolean = true): number {
  if (!itemValid) return 0;
  return item === 0x42 ? 2 : item === 0x2D || item === 0x4C ? 1 : 0;
}

/** F28 = (10 + min(5, tier + itemBonus)) / 10 as a binary32 float, 1.0 .. 1.5. The caller returns 1.0 when either object is a gimmick object. */
export function linkMultiplier(link: number, item: number = 0x86, itemValid: boolean = false): number {
  return f((10 + Math.min(5, linkTier(link) + linkTierItemBonus(item, itemValid))) / 10);
}

// ---------------------------------------------------------------- stat: HP / Atk / Def / Spd

/** Everything stat reads for one unit and kind. */
export interface StatInput {
  /** Link % 1..100 (0 or more than 100 gives a stat of 0). */
  link: number;
  /** Species base value (Pokemon.dat HP / Atk / Def / Spd). */
  base: number;
  /** Per-Pokemon bonus 0..31 for this stat (5 bits of the roster entry). */
  bonus: number;
  /** Grade 0..4 (item 23 raises it; 2 for a standard Pokemon). Multiplies by (grade + 18) / 20. */
  grade: number;
  /** Unit status (4-bit field). */
  status?: number;
  /** Stat stage 0..8, 4 = neutral. */
  stage?: number;
  /** The Pokemon's ability id (Tokusei index), -1 / 0x80 = none. */
  ability?: number;
  /** HP only: Item.value of the warlord's item when its category (Item cat_c) is 4, else 0. Percent. */
  hpItemPct?: number;
  /** Atk / Def / Spd: ability multiplier m1 in tenths (10 = neutral), see abilityM1. */
  m1?: number;
  /** Atk only: multiplier m2 in tenths (10 = neutral); 10 + 3n when the unit's warlord has warlord skill 0x33 "skill 51" (hasSkill; docs). */
  m2?: number;
}

function basePart(i: StatInput): number {
  const x = i.base + i.bonus;
  const pre = Math.floor((i.link * x * 100) / 10000);          // = floor(L * x / 100)
  return Math.floor((pre * (i.grade + 18)) / 20);
}

/** HP (kind 0): max(1, floor(floor(floor(L * (base + b) / 100) * (g + 18) / 20) * (100 + pct) / 100)). */
export function hpStat(i: StatInput): number {
  if (!(i.link >= 1 && i.link <= 100)) return 0;
  let pre = basePart(i);
  if (i.hpItemPct) pre = Math.floor((pre * (i.hpItemPct + 100)) / 100);
  return pre < 1 ? 1 : pre;
}

/**
 * Atk / Def / Spd (kinds 1..3). Order: base part; Atk burn halving; Spd status-1 quartering; * m1 / 10; Atk only * m2 / 10;
 * Then, when the stage is not 4, * num / den (NO clamp to 1 before this step); finally max(1, .).
 */
export function battleStat(kind: 'atk' | 'def' | 'spd', i: StatInput, stages: StageTables): number {
  if (!(i.link >= 1 && i.link <= 100)) return 0;
  const ability = i.ability === undefined ? -1 : i.ability;
  let pre = basePart(i);
  if (kind === 'atk' && i.status === STATUS_ATK_HALF && !STAT_ABILITY.burnImmuneAtk.includes(ability)) pre = Math.floor(pre / 2);
  if (kind === 'spd' && i.status === STATUS_SPD_QUARTER) pre = Math.floor(pre / 4);
  pre = Math.floor((pre * (i.m1 === undefined ? 10 : i.m1)) / 10);
  if (kind === 'atk') pre = Math.floor((pre * (i.m2 === undefined ? 10 : i.m2)) / 10);
  const stage = i.stage === undefined ? 4 : i.stage;
  if (stage !== 4) {
    const [num, den] = (ability === STAT_ABILITY.doubledStages ? stages.doubled : stages.normal)[stage];
    pre = Math.floor((pre * num) / den);
  }
  return pre < 1 ? 1 : pre;
}

/**
 * Ability multiplier m1 in tenths from the unit's 5-bit counter n (pair table of the unit, self entry bits 10..14):
 * Ability 0x68: n > 1 -> 2n + 12, else 10; ability 0x62: n != 0 -> 2n + 10, else 10; any other ability 10.
 * (Meaning of the counter: [L])
 */
export function abilityM1(ability: number, n: number): number {
  if (ability === 0x68) return n > 1 ? 2 * n + 12 : 10;
  if (ability === 0x62) return n !== 0 ? 2 * n + 10 : 10;
  return 10;
}

/** Move range (kind 4): clamp(1, 6, baseMove + bonus - penalty); bonus = unit +0x10 bits 28..31, penalty = unit +0x18 bits 0..3. */
export function moveStat(baseMove: number, bonus: number = 0, penalty: number = 0): number {
  const v = baseMove + bonus - penalty;
  return v < 1 ? 1 : v > 6 ? 6 : v;
}

// ---------------------------------------------------------------- warlord stats

/** Warlord stat kinds as the game numbers them (kind 3 is the one the hit chance reads). */
export const WARLORD_STAT = { power: 0, wisdom: 1, capacity: 2, charisma: 3 } as const;

/**
 * Warlord stat for kind 0 (Power), 1 (Wisdom) and 3 (Charisma): min(100, base + trained + itemBonus). base is the 7-bit value
 * From BaseBushou.dat (word at record +0xC: bits 0..6 Power, 7..13 Wisdom, 14..20 Charisma), trained is the warlord instance's
 * 5-bit increment (instance +4: bits 2..6 / 7..11 / 12..16), itemBonus is warlordItemBonus. Capacity (kind 2) is the 4-bit value at
 * Bits 21..24 of the same word, used as is.
 */
export function warlordStat(base: number, trained: number, itemBonus: number): number {
  const v = base + trained + itemBonus;
  return v > 100 ? 100 : v;
}

/**
 * Item bonus for a warlord stat. The item (warlord instance +8 bits 2..10; 0x86 = none) counts only when it has a price
 * (Item price field != 0x1FF). Items with cat_b == 1 and cat_c 1 / 2 / 3 add their value to Power / Wisdom / Charisma; the three
 * Crystals (items 0x4C..0x4E) add 10 to all three. Returns [power, wisdom, charisma].
 */
export function warlordItemBonus(item: number, rec: { catB: number; catC: number; value: number } | null): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  if (!rec) return out;
  if (rec.catB === 1 && rec.catC >= 1 && rec.catC <= 3) out[rec.catC - 1] = rec.value;
  if (item >= 0x4C && item <= 0x4E) { out[0] += 10; out[1] += 10; out[2] += 10; }
  return out;
}

/** F2c = (200 + P) / (200 + W) as a binary32 float: P = attacker's Power, W = defender's Wisdom; 0 while that unit is dead or flagged (+0x10 bit 22). */
export function warlordRatio(power: number, wisdom: number): number {
  return f(f(200 + power) / f(200 + wisdom));
}

/** Percent HP bonus of a warlord's item: its Item.value when cat_c == 4 (and the item has a price), else 0. */
export function hpItemPercent(rec: { catC: number; value: number } | null): number {
  return rec && rec.catC === 4 ? rec.value : 0;
}

// ---------------------------------------------------------------- where fresh / scenario Pokemon get their inputs

/** A Pokemon that joins a battle through a script event: Link points = linkThreshold(70) -> Link 70, grade 2. */
export const EVENT_JOIN_LINK = 70;
export const EVENT_JOIN_GRADE = 2;
/** Default grade of a Pokemon (set at spawn from the roster; the item 23 item raises it, capped at 4). */
export const DEFAULT_GRADE = 2;
export const MAX_GRADE = 4;
/** Post-battle: points = clamp(unit points, linkThreshold(1), linkThreshold(maxSync)), maxSync from the warlord x species table, 100 without a warlord. */
export function postBattleLinkPoints(points: number, maxSyncLink: number): number {
  const lo = linkThreshold(1), hi = linkThreshold(maxSyncLink);
  return points < lo ? lo : points > hi ? hi : points;
}

const STRENGTH_GRADE = 2;        //  forces roster grade 2 (x1.0) for the call (restored after)

/** A unit's "strength", every stat at roster grade 2, stage 4, no status, ability, item or warlord (/
 * With unit index 0x15). mode != 0 (the KO-drop gold value): H + floor(3 * (A + D + S) / 5), current HP not
 * Used. mode 0 (Hero): the HP term is floor(H * curHP / maxHP) (unsigned floor; mode 0 takes it as
 * H * Hs / H = Hs at). No RNG. */
export function unitStrength(data: GameData, u: Unit, mode = 1): number {
  const sp = data.species[u.species];
  if (mode !== 0) return speciesStrength(sp, u.link, u.bonus);
  const h = hpStat({ link: u.link, base: sp.hp, bonus: u.bonus[0], grade: STRENGTH_GRADE });
  const hs = u.maxHp > 0 ? Math.floor((h * Math.max(0, u.hp)) / u.maxHp) : 0;
  return speciesStrength(sp, u.link, u.bonus) - h + hs;
}

/** The game's "strength" of a Pokemon: with the Pokemon's own Link, i.e. what the info screens draw, and the strength sort orders by it. `H + floor(3 * (A + D + S) / 5)`, each stat at `link`, roster grade 2 and the
 * Per-Pokemon `bonus` [hp, atk, def, spd], stage 4, no status, ability, item or warlord. A pure function of species base stats, Link and bonuses. */
export function speciesStrength(sp: { hp: number; atk: number; def: number; spd: number }, link: number, bonus: ReadonlyArray<number> = [0, 0, 0, 0]): number {
  const at = (base: number, k: number) => ({ link, base, bonus: bonus[k] ?? 0, grade: STRENGTH_GRADE });
  const stages: StageTables = { normal: [], doubled: [] };   // stage 4: the tables are not read
  const a = battleStat('atk', at(sp.atk, 1), stages), d = battleStat('def', at(sp.def, 2), stages), v = battleStat('spd', at(sp.spd, 3), stages);
  return hpStat(at(sp.hp, 0)) + Math.floor((3 * (a + d + v)) / 5);
}
