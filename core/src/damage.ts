// Damage, hit chance and type effectiveness
//
// All table data (type chart, code multipliers, terrain affinity, stage and flank tables) comes from
// GameData at runtime. Only the algorithm structure and mechanics constants live here.
// There are NO critical hits and NO STAB in the real resolver; `crit` is always false and kept only so
// Callers that read it keep working.
import { hpScaledPower, zoneDamageMul } from './fxstate.ts';
import { screenMul } from './guard.ts';
import { cellDamageMul } from './cellfx.ts';
import { hasPassive, PASSIVE_VALUES } from './passives.ts';
import type { BattleState, Dir, GameData, MoveDef, Unit } from './types.ts';
import type { StageTables, StatInput } from './stats.ts';
import { battleStat, linkMultiplier, warlordRatio, abilityM1 } from './stats.ts';
import type { AbilityCtx, BlockKind } from './abilities.ts';
import { skillsOn, hasSkillEffect, cupidM2, SE } from './skills.ts';
import { buildAbilityCtx, f40Factor, climberFloor, immunityStep, dodgeStep, adjustTypeCode, solidRockFactor, strikeCount, sturdyDamage, AB, TERRAIN_GRASS, isMoldBreaker } from './abilities.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { cellAt, heightDiffUnits } from './grid.ts';
import { cellOffset } from './attack.ts';
import type { LevelsConfig, LevelStat } from './levels.ts';
import { applyStage, stageOf, applyAccuracyStage, accuracyStageOf } from './stages.ts';
import { resolveLevelsConfig, designOf, levelStat, clampLevel, moveCategory, effectivePower, levelsBase, stabFactor } from './levels.ts';

const f = Math.fround;

// ---------- context ----------

/**
 * Everything the formula needs besides the two units and the move. Fields the skirmish does not model
 * Yet are optional with NEUTRAL defaults (documented per field), so callers can leave them out.
 */
export interface DamageCtx {
  /** Lucky Chant: the defender's side takes no critical hits (the roll is still drawn). */
  critBlocked?: boolean;
  data: GameData;
  /** Whole height units, attacker minus defender, magnitude rounded up. Default 0. */
  heightDiff?: number;
  /** Terrain id of the attacker's cell, for terrain affinity (f34). Default -1 = no bonus. */
  terrain?: number;
  /** Flank value n (0 front, 1 side, 2 back). Default 0. Build with flankValue. */
  flank?: number;
  /** F28 override. Default: linkMultiplier(attacker Link, attacker held item), applied to every unit-vs-unit attack as the ROM does. */
  linkMult?: number;
  /** F2c override: attacker warlord Power / defender warlord Wisdom. Default: the units' warlords (WarlordDef.power / wisdom),
   * 0 without a warlord -> ratio exactly 1.0. */
  power?: number;
  wisdom?: number;
  /** Sum of attacker + defender warlord Charisma (stat #3, accuracy weight w). Default: from the units' warlords, 0 without. */
  charisma?: number;
  /** F24 and f40, ability/status multipliers. Default 1.0 each. */
  abilityMult24?: number;
  abilityMult40?: number;
  /** Multi-strike count 1..3. Default 1 (no strike rolls). */
  strikes?: number;
  /** Accuracy stage index 0..8 (4 = neutral). Default 4. (ATK / DEF / SPD stages are per unit: Unit.stages.) */
  accStage?: number;
  /** Skip the hit roll entirely (sure hit). Default false. Warrior Skill effect 20 on the attacker sets it. */
  autoHit?: boolean;
  /** The defender is under Warrior Skill effect 21: every attack on it misses (result 5), beating autoHit. Default false. */
  evadeAll?: boolean;
  /** The defender is under Warrior Skill effect 25 (status block): move 0x50 misses it like a defender with a status. Default false. */
  blockStatus?: boolean;
  /** The attacker's Atk multiplier m2 in tenths (Warrior Skill 51, skills.ts cupidM2). Default 10. */
  attM2?: number;
  /**
   * Ability inputs (abilities.ts buildAbilityCtx; buildDamageCtx fills it). Present = the ability rules run: hit step (immunities, ability 26,
   * Dodge rolls), f40 (when abilityMult40 is not given), Unaware / ability 67 / ability 68 stage changes, ability 85 / Solid Rock on the type
   * Factor, Climber's height floor, strike rolls (when `strikes` is not given), Sturdy. Absent = none of that (the old behaviour).
   */
  ab?: AbilityCtx;
  /** Strike index of this call (1 = first). Dodge rolls happen on the first strike only. Default 1. */
  strikeIndex?: number;
  /** LEVEL RULES (Rules.levels, levels.ts; buildDamageCtx fills it): present = level stats, physical / special base formula, STAB, Link neutral. Absent = ROM rules. */
  levels?: LevelsConfig;
  /** LEVEL RULES warrior passives (passives.ts; buildDamageCtx fills them): the attacker has Edge (+5% damage), the defender has Hide (-5% damage), the attacker's first-attack accuracy bonus (Sharp Eye). */
  edge?: boolean; hide?: boolean; accBonus?: number;
  /** Weather accuracy of the move (buildDamageCtx from fx.weatherAcc + the active zone): `weatherSure` = no roll, `weatherAcc` = replaces the move accuracy (sun). */
  weatherSure?: boolean; weatherAcc?: number;
  /** LEVEL RULES, design effect `power_by_hp` (fxstate.ts hpScaledPower; buildDamageCtx fills it): the formula power replacing effectivePower for this attacker / defender pair. */
  powerOverride?: number;
  /** LEVEL RULES, design weather zone (fxstate.ts zoneDamageMul): the factor [n, d] applied to the damage after the float chain. */
  zoneMul?: [number, number];
  /** LEVEL RULES, design screen (guard.ts screenMul): the defender's side has a Reflect / Light Screen / Aurora Veil for this move's category: the damage factor [n, d] after the weather. */
  screenMul?: [number, number];
  /** LEVEL RULES, design cell layers (cellfx.ts cellDamageMul): weather / terrain / mud sport factor [n, d] from the attacker's and defender's cells, after the screen. */
  cellMul?: [number, number];
  /** Helping Hand (fxmore.ts, 9.51): the attacker's pending boost [n, d], after the cell layers. */
  helpMul?: [number, number];
  /** Knock Off (fxmore.ts, 9.53): x[n, d] against a defender that holds an item. */
  itemMul?: [number, number];
}

export interface DamageResult {
  damage: number;
  crit: boolean;          // always false (no crits in the real resolver)
  effectiveness: number;  // percent, 100 neutral; round(codeMult * 100)
  hit: boolean;
  trace?: DamageTrace;
  /** Hit step outcome from an ability: the attack did nothing (immune = absorbed / Levitate, perception, dodge). */
  blocked?: BlockKind;
  /** Defender ability responsible for `blocked`. */
  by?: number;
  /** Strikes used (1..3) when the ability rules rolled them. */
  strikes?: number;
  /** The multi-strike roll succeeded; Battle / Shell Armor cancelled it. */
  strikeArmor?: boolean;
  /** Stages as the damage was computed with (Unaware / ability 67 / ability 68 / strike resets); the game keeps them until the next recompute. */
  attStages?: [number, number, number];
  defStages?: [number, number, number];
  /** Sturdy cut the damage to HP - 1. */
  sturdy?: boolean;
}

export interface DamageTrace {
  typeCode: number; atk: number; def: number; defAfter: number; power: number; T: number;
  baseInt: number; baseDiv18: number;
  f30: number; f34: number; f24: number; f28: number; f2c: number; f38: number; f3c: number; f40: number; strikes: number;
  chain: number[];        // float value after each multiplication step (x0 = base, then 9 steps)
  preSpread: number;      // after trunc + clamp 1..999
  spreadRoll?: number;    // rand(21)
  spreadT?: number;
  spreadExtra?: number;   // rand(10) value used, if any
  final: number;
  hitChance?: HitChance;
  hitRoll?: number;       // rand(100) + 1
  abilityNotes?: string[]; // ability effects that shaped this result ('unaware', 'sequence+2', 'ability68', 'solidRock', 'omnipotent', ...)
}

/** Read-only view of the positioning factors a damage trace used (design 2026-12-03: positioning is visibility only; the numbers are the ROM's f34 / f38 / f3c).
 * Each is a percentage change of the damage (+20 = x1.2), 0 when that factor was 1. Display only; nothing here feeds back into the damage. */
export interface PositionBreakdown { terrain: number; flank: number; height: number }
export function positionBreakdown(t: Pick<DamageTrace, 'f34' | 'f38' | 'f3c'> | undefined): PositionBreakdown | undefined {
  if (!t) return undefined;
  const pct = (m: number): number => Math.round((m - 1) * 100);
  const b = { terrain: pct(t.f34), flank: pct(t.f38), height: pct(t.f3c) };
  return b.terrain || b.flank || b.height ? b : undefined;
}

export interface HitChance { acc: number; spdDiff: number; adj: number; flank: number; chance: number; pct: number }

// ---------- stats ----------

const stageCache = new WeakMap<GameData, StageTables>();
/** The stat-stage tables in the shape stats.ts wants ([num, den] pairs), cached per GameData. `doubled` falls back to `normal`. */
export function stageTables(data: GameData): StageTables {
  let t = stageCache.get(data);
  if (!t) {
    const pairs = (st: { num: number[]; den: number[] }): number[][] => st.num.map((n, i) => [n, st.den[i]]);
    const normal = pairs(data.tables.statStage);
    t = { normal, doubled: data.tables.statStageDoubled ? pairs(data.tables.statStageDoubled) : normal };
    stageCache.set(data, t);
  }
  return t;
}

const STAT_INDEX = { hp: 0, atk: 1, def: 2, spd: 3 } as const;
const BASE_OF = { hp: 'hp', atk: 'atk', def: 'def', spd: 'spd' } as const;

/**
 * Inputs of stat for one unit: Link, grade, bonus, status, stage and ability come from the unit. Ability multipliers m1 / m2
 * (abilityM1 counters) and the warlord HP item are not modelled yet: neutral.
 */
export function statInput(data: GameData, u: Unit, kind: 'hp' | 'atk' | 'def' | 'spd'): StatInput {
  const sp = data.species[u.species];
  const ability = u.ability !== undefined && u.ability >= 0 ? u.ability : sp.ability;
  const i: StatInput = { link: u.link, base: sp[BASE_OF[kind]], bonus: u.bonus[STAT_INDEX[kind]], grade: u.grade, status: u.status, ability };
  if (kind !== 'hp') { i.stage = u.stages[STAT_INDEX[kind] - 1]; i.m1 = abilityM1(ability, u.counter === undefined ? 0 : u.counter); }
  return i;
}

/** The unit's real Atk / Def / Spd (battleStat) as the damage and hit formulas see them. */
export function unitStats(data: GameData, u: Unit): { atk: number; def: number; spd: number } {
  const st = stageTables(data);
  return { atk: battleStat('atk', statInput(data, u, 'atk'), st), def: battleStat('def', statInput(data, u, 'def'), st),
    spd: battleStat('spd', statInput(data, u, 'spd'), st) };
}

/**
 * LEVEL RULES: StatInput for one of the six level stats. The level stat is fed through battleStat as `base` at Link 100 / grade 2 / bonus 0 (a x1.0 pass-through),
 * So burn (Atk only), Speed status, ability multiplier m1 and the stat stages keep working. The Gen V stages (Unit.stg) are applied to the level stat; Special Attack also uses the ROM Atk channel and m1, Special Defense
 * the ROM Def channel, which is neutral here: skill, ability and object Atk / Def changes are Gen V stages on both stats (skills.ts syncSkillStages). Burn halves physical Attack only; skill 51's m2 scales both Attack and Special Attack (design choice, replaces the ROM's Atk-only rule).
 */
export function levelStatInput(data: GameData, cfg: LevelsConfig, u: Unit, kind: LevelStat): StatInput {
  const sp = data.species[u.species];
  const ability = u.ability !== undefined && u.ability >= 0 ? u.ability : sp.ability;
  const lv = clampLevel(cfg, u.level);
  const b = designOf(data, u.species).base;
  const base = { hp: b.hp, atk: b.atk, def: b.def, spa: b.spa, sdf: b.sdf, spe: b.spe }[kind];
  const bonus = u.bonus[{ hp: 0, atk: 1, spa: 1, def: 2, sdf: 2, spe: 3 }[kind]];
  const i: StatInput = { link: 100, base: kind === 'hp' ? levelStat(kind, base, lv, bonus) : applyStage(levelStat(kind, base, lv, bonus), stageOf(u, kind)), bonus: 0, grade: 2, status: u.status, ability };   // Gen V stage (stages.ts), HP has none
  if (kind !== 'hp') {
    i.stage = u.stages[{ atk: 0, spa: 0, def: 1, sdf: 1, spe: 2 }[kind]];
    i.m1 = abilityM1(ability, u.counter === undefined ? 0 : u.counter);
  }
  return i;
}

/** Speed as the hit chance sees it: the ROM stat, or the level Speed under LEVEL RULES. */
function speedOf(ctx: DamageCtx, u: Unit, st: StageTables): number {
  return ctx.levels ? battleStat('spd', levelStatInput(ctx.data, ctx.levels, u, 'spe'), st) : battleStat('spd', statInput(ctx.data, u, 'spd'), st);
}

/** LEVELS: the battle Speed of a unit (level stat x stages, paralysis), as the hit chance sees it; used by the flinch order rule (status.ts applyFlinch). */
export function levelSpeedOf(s: BattleState, u: Unit): number {
  return speedOf({ data: s.data, levels: resolveLevelsConfig(s.rules.levelsConfig) } as DamageCtx, u, stageTables(s.data));
}

/** LEVELS: levelSpeedOf for several units with the tables built once (the per-battle Move recalculation, movebattle.ts, runs it after every action). */
export function levelSpeedsOf(s: BattleState, units: readonly Unit[]): number[] {
  const ctx = { data: s.data, levels: resolveLevelsConfig(s.rules.levelsConfig) } as DamageCtx, st = stageTables(s.data);
  return units.map((u) => speedOf(ctx, u, st));
}

/**
 * LEVELS (design choice, Gen V mapping): the damage a confused unit deals to itself, Gen V: a typeless physical hit of power 40 from its own Atk (stages, burn) against its own Def,
 * The 85..100 % spread, no crit, no STAB, no type chart, always hits. Min 1.
 */
export function confusionSelfDamage(s: BattleState, u: Unit, rng: Rng): number {
  const lvc = resolveLevelsConfig(s.rules.levelsConfig), st = stageTables(s.data);
  const atk = battleStat('atk', levelStatInput(s.data, lvc, u, 'atk'), st), def = Math.max(1, battleStat('def', levelStatInput(s.data, lvc, u, 'def'), st));
  return genVSpread(levelsBase(clampLevel(lvc, u.level), 40, atk, def), rng);
}

const warlordStatOf = (data: GameData, u: Unit, k: 'power' | 'wisdom' | 'charisma'): number => {
  const w = u.warlord >= 0 ? data.warlords[u.warlord] : undefined;
  return w && w[k] !== undefined ? w[k] as number : 0;
};

// ---------- type effectiveness ----------

/** Effectiveness code 0..6 for a move type against 1-2 defender types . */
export function typeCode(data: GameData, atkType: number, defTypes: number[]): number {
  const tc = data.typeChart;
  const d1 = defTypes[0], d2 = defTypes.length > 1 ? defTypes[1] : 31;
  if (atkType === 31 || d1 === 31 || d1 === undefined) return 0;
  const c1 = tc.code[atkType * tc.n + d1];
  if (d2 === 31 || d2 >= tc.n) return c1;
  const c2 = tc.code[atkType * tc.n + d2];
  if (c1 >= 4 || c2 >= 4) return 0;
  return tc.dualCombine[c1 * 4 + c2];
}

export function codeMultiplier(data: GameData, code: number): number {
  return f(data.typeChart.codeMult[code]);
}

/** Combined type multiplier in percent (100 neutral, 0 immune, 25/400 for the dual-type extremes). */
export function typeEffectiveness(data: GameData, atkType: number, defTypes: number[]): number {
  return Math.round(codeMultiplier(data, typeCode(data, atkType, defTypes)) * 100);
}

// ---------- factors ----------

/** Tuning values of the positional factors, exported so the Mechanics Dex (labs/mechanics) shows the real numbers (no behaviour change). */
export const FLANK_DAMAGE_PCT_PER_STEP = 10, FLANK_HIT_PCT_PER_STEP = 3, TERRAIN_AFFINITY_FACTOR = 1.2;
export const HEIGHT_FACTORS = { low3: 0.8, low2: 0.9, high12: 1.1, high3: 1.2 } as const;   // d <= -3, d = -2, d = 1..2, d >= 3 (-1..0 is 1.0)
export const HEIGHT_MOVE_CATEGORIES: readonly number[] = [6, 7, 12, 13];

// F34: terrain affinity. Terrain ids >= 25 or == 27 never give a bonus. Bonus is the float 1.2.
function terrainFactor(data: GameData, atk: Unit, terrain: number): number {
  if (terrain < 0 || terrain >= 25 || terrain === 27) return 1;
  const aff = data.tables.terrainAffinity;
  const types = data.species[atk.species].types;
  for (const t of types) {
    const row = aff[t];
    if (row && row[terrain] === 1) return f(TERRAIN_AFFINITY_FACTOR);
  }
  return 1;
}

// F3c: height bonus, only for moves whose category is 6, 7, 12 or 13.
export function heightFactor(move: MoveDef, d: number): number {
  const c = move.category === undefined ? 0 : move.category;
  if (!HEIGHT_MOVE_CATEGORIES.includes(c)) return 1;
  if (d <= -3) return f(HEIGHT_FACTORS.low3);
  if (d === -2) return f(HEIGHT_FACTORS.low2);
  if (d <= 0) return 1;   // -1..0
  if (d <= 2) return f(HEIGHT_FACTORS.high12);
  return f(HEIGHT_FACTORS.high3);
}

// ---------- flank [C, E] ----------
// N = 0 for the ranged range ids 4, 5, 13, 14. Otherwise k = the first slot of the 30-cell range table whose cell, turned to the
// Attacker's facing (the same transforms as the target builder: facing 2 mirrors), is the defender's cell. The slot
// Picks the table (data.tables.flankTables, address order): k 4..6 (behind the attacker), k 3,
// K 7, any other k (front row, distance 2+, or not in the table); n = table[defFacing * 4 + atkFacing].
// Facings are the unit record's (+0 bits 28..29): 0 N, 1 E, 2 S, 3 W. Confirmed against the original.
const RANGED_RANGE_IDS = [4, 5, 13, 14];

// ---------- Flame Burst splash [C, E] ----------
/** Move id 0x10 (Flame Burst): a defender on one of these range-table slots (turned to the attacker's facing;
 * Table) takes the splash: result 0, damage max(1, maxHP >> 4), no factors, no discard or spread draw. */
export const FLAME_BURST = 0x10;
export const FLAME_BURST_SPLASH_SLOTS = [2, 8, 26, 29];

export function flameBurstSplash(data: GameData, attacker: Unit, defender: Unit, move: MoveDef): number | undefined {
  if (move.id !== FLAME_BURST || !data.range) return undefined;
  const dx = defender.x - attacker.x, dy = defender.y - attacker.y;
  for (const k of FLAME_BURST_SPLASH_SLOTS) {
    if (k >= data.range.offsets.length) continue;
    const o = cellOffset(data.range, k, ((attacker.dir || 0) & 3) as Dir);
    if (o.dx === dx && o.dy === dy) return Math.max(1, defender.maxHp >> 4);
  }
  return undefined;
}

/** Which flank table a range-table slot selects (index into data.tables.flankTables). */
export function flankTableForSlot(k: number): number {
  if (k >= 4 && k <= 6) return 0;
  if (k === 3) return 1;
  if (k === 7) return 2;
  return 3;
}

export function flankValue(data: GameData, move: MoveDef, atkX: number, atkY: number, atkDir: number,
  defX: number, defY: number, defDir: number): number {
  if (move.rangeId !== undefined && RANGED_RANGE_IDS.indexOf(move.rangeId) >= 0) return 0;
  const dx = defX - atkX, dy = defY - atkY;
  let k = -1;
  for (let i = 0; i < data.range.offsets.length; i++) {
    const o = cellOffset(data.range, i, (atkDir & 3) as Dir);
    if (o.dx === dx && o.dy === dy) { k = i; break; }
  }
  const tbl = data.tables.flankTables[flankTableForSlot(k)];
  if (!tbl) return 0;
  return tbl[(defDir & 3) * 4 + (atkDir & 3)] || 0;
}

/**
 * Build a DamageCtx from a battle state for `attacker` standing at (x,y) facing `dir` hitting `defender`.
 * Fills terrain, height difference and flank; everything else stays at its neutral default.
 */
export function buildDamageCtx(s: BattleState, attacker: Unit, defender: Unit, move: MoveDef,
  x: number = attacker.x, y: number = attacker.y, dir: Dir = attacker.dir): DamageCtx {
  const ac = cellAt(s, x, y), dc = cellAt(s, defender.x, defender.y);
  const ctx: DamageCtx = {
    data: s.data,
    heightDiff: heightDiffUnits(ac.h, dc.h),
    terrain: ac.t,
    flank: flankValue(s.data, move, x, y, dir, defender.x, defender.y, defender.dir),
    ...(attacker.accStage !== undefined ? { accStage: attacker.accStage } : {}),
    ...(s.rules.abilities === false ? {} : { ab: buildAbilityCtx(s, attacker, defender, x, y) }),
    ...(s.rules.levels ? { levels: resolveLevelsConfig(s.rules.levelsConfig) } : {}),
    ...(s.screens && s.screens.some((x) => x.kind === 'crit' && x.side === defender.side) ? { critBlocked: true } : {}),   // Lucky Chant (guard.ts)
  };
  if (s.rules.levels) {   // warrior passives (passives.ts)
    if (hasPassive(s, attacker, 'edge')) ctx.edge = true;
    if (hasPassive(s, defender, 'hide')) ctx.hide = true;
    if (defender.tk && (defender.lev ?? 0) > 0 && !ctx.autoHit) ctx.autoHit = true;   // Telekinesis: attacks always hit the levitated target
    if (hasPassive(s, attacker, 'sharp_eye') && !attacker.sharpEyeUsed) ctx.accBonus = PASSIVE_VALUES.sharpEyeAcc;
    if (attacker.awayStrike && move.fx && move.fx.away && move.fx.away.carry && s.data.species[defender.species].types.indexOf(9) >= 0) ctx.powerOverride = 0;   // Sky Drop's drop does no damage to a Flying-type target (Gen V)
    if (s.zone && s.zone.turns > 0 && move.fx && move.fx.weatherAcc) { const wa = move.fx.weatherAcc; if (wa.sure && s.zone.kind === wa.sure) ctx.weatherSure = true; else if (wa.sun !== undefined && s.zone.kind === 'sun') ctx.weatherAcc = wa.sun; }   // Thunder / Hurricane / Blizzard (Gen V)
    if (s.zone && ctx.levels) { const zm = zoneDamageMul(s, move, defender, moveCategory(ctx.levels, move) === 'special'); if (zm) ctx.zoneMul = zm; }
    if (s.cellFx && ctx.levels && move.power > 0) { const cm = cellDamageMul(s, attacker, defender, move, moveCategory(ctx.levels, move) === 'special'); if (cm) ctx.cellMul = cm; }
    if (move.fx?.itemFx?.boost && ctx.levels && defender.item >= 0 && defender.item !== 0x86) ctx.itemMul = [move.fx.itemFx.boost[0], move.fx.itemFx.boost[1]];
    if (attacker.helped && ctx.levels && move.power > 0) ctx.helpMul = [attacker.helped[0], attacker.helped[1]];
    if (s.screens && ctx.levels && move.power > 0) { const sm = screenMul(s, defender, moveCategory(ctx.levels, move)); if (sm) ctx.screenMul = sm; }
    if (move.fx && (move.fx.hpPower || move.fx.powerBy) && ctx.levels) { const po = hpScaledPower(move, attacker, defender, effectivePower(ctx.levels, move), s); if (po !== undefined) ctx.powerOverride = po; }
    if (attacker.pursuitStrike !== undefined && ctx.levels && move.fx && move.fx.pursuit) ctx.powerOverride = (ctx.powerOverride ?? effectivePower(ctx.levels, move)) * 2;   // Pursuit strike (pursuit.ts): double the authored power
  }
  if (skillsOn(s)) {
    // Warrior Skills: 21 evade all (defender), 20 sure hit (attacker) unless the defender has 21, 23 block "critical hits" (defender), skill 51
    const evade = hasSkillEffect(s, defender, SE.EVADE);
    if (evade) ctx.evadeAll = true;
    else if (hasSkillEffect(s, attacker, SE.SURE_HIT)) ctx.autoHit = true;
    if (ctx.ab && hasSkillEffect(s, defender, SE.BLOCK_CRITS)) ctx.ab.forceSingleStrike = true;
    if (hasSkillEffect(s, defender, SE.BLOCK_STATUS)) ctx.blockStatus = true;
    const m2 = cupidM2(s, attacker);
    if (m2 !== undefined) ctx.attM2 = m2;
  }
  return ctx;
}

// ---------- hit chance ----------

/** No hit roll: Warrior Skill effect 20 (ctx.autoHit) or a move with effect 52 (Aura Sphere, Faint Attack);
 * The record's hit % stays 100. Evade-all (skill 21) is resolved before. */
export function sureHit(attacker: Unit, move: MoveDef, ctx: DamageCtx): boolean {
  return !!ctx.autoHit || !!(ctx.levels && move.fx && move.fx.neverMiss) || !!ctx.weatherSure || effectSlots(move, attacker.link).some((e) => e.id === 52);
}

/** Repeat-hit move effects 0x0B..0x0F (Twineedle, Petal Dance / Outrage, DoubleSlap / Fury Swipes / Tail Slap / Rock Blast, Fire Spin):
 * The battle calls the resolver once per hit; from hit 2 on (record +0x1D >= 2) there is no hit roll (
 * `moveHasEffect`). How many hits each effect makes is decided by the caller and is not modelled yet [open]. */
export function repeatHitNoRoll(attacker: Unit, move: MoveDef, ctx: DamageCtx): boolean {
  return (ctx.strikeIndex === undefined ? 1 : ctx.strikeIndex) >= 2 && effectSlots(move, attacker.link).some((e) => e.id >= 0x0B && e.id <= 0x0F);
}

/** Move effect 0x32 (Dream Eater) on a defender that is not asleep: the hit step returns result 1 (no effect) before any roll
 * . */
export function dreamEaterFails(attacker: Unit, defender: Unit, move: MoveDef): boolean {
  return defender.status !== 2 && effectSlots(move, attacker.link).some((e) => e.id === 0x32);
}

/** Move 0x50 on a defender that has a status (or Warrior Skill effect 25) misses before any roll, hit % 0. */
export function sleepMoveFails(defender: Unit, move: MoveDef, ctx: DamageCtx): boolean {
  return move.id === MOVE_NO_DAMAGE && (defender.status !== 0 || !!ctx.blockStatus);
}

export function hitChance(attacker: Unit, defender: Unit, move: MoveDef, ctx: DamageCtx): HitChance {
  const d = ctx.data, T = d.tables;
  const accStage = ctx.accStage === undefined ? 4 : ctx.accStage;
  // LEVEL RULES (9.18): Gen V accuracy / evasion stages (-6..+6, combined, 3/9 .. 9/3) replace the ROM's accuracy-stage table lookup; the ROM stage (abilities / skills) is folded in. Speed term and flank are unchanged.
  const acc = ctx.levels ? applyAccuracyStage(ctx.weatherAcc ?? move.acc, accuracyStageOf(attacker, defender, accStage)) : Math.floor((move.acc * T.accuracyStage.num[accStage]) / T.accuracyStage.den[accStage]);
  const st = stageTables(d);
  const sA = speedOf(ctx, attacker, st);
  const sD = speedOf(ctx, defender, st);
  const spdDiff = Math.max(-100, sA - sD);
  // LEVEL RULES: warrior Power / Wisdom / Charisma play no part: charisma weight 0
  const charisma = ctx.levels ? 0 : ctx.charisma !== undefined ? ctx.charisma : warlordStatOf(d, attacker, 'charisma') + warlordStatOf(d, defender, 'charisma');
  const w = f(1 + f(charisma / 500));
  // LEVELS (design choice, not ROM; user 2026-12-05): the ROM's Speed term is a stat DIFFERENCE / 3 (-33 .. +100 points), which grows with the level (stats double from level 30 to 100).
  // Levels uses the ratio instead: clamp(trunc(25 x (attackerSpeed / defenderSpeed - 1)), -15, +10), level independent. The ROM term stays for non-levels (original) battles.
  const adj = ctx.levels ? Math.max(-15, Math.min(10, Math.trunc((25 * (sA - sD)) / Math.max(1, sD)))) : Math.min(100, Math.trunc(f(w * Math.trunc(spdDiff / 3))));   // ROM: spd/3 truncates toward zero
  const n = ctx.flank === undefined ? 0 : ctx.flank;
  let chance = acc + adj + (ctx.accBonus ?? 0);   // accBonus: Sharp Eye (levels)
  chance = Math.floor((chance * (100 + FLANK_HIT_PCT_PER_STEP * n)) / 100);                    // both units alive
  if (sleepMoveFails(defender, move, ctx)) return { acc, spdDiff, adj, flank: n, chance: 0, pct: 0 };
  // No roll (sure hit, or a repeat-hit move's 2nd+ hit): the record's hit % stays 100 [E]
  if (sureHit(attacker, move, ctx) || repeatHitNoRoll(attacker, move, ctx)) return { acc, spdDiff, adj, flank: n, chance: 100, pct: 100 };
  return { acc, spdDiff, adj, flank: n, chance, pct: Math.min(100, chance) };
}

// ---------- move-effect factor f24 [C, E] ----------

/** Move 0x50 (Hypnosis): type code 0 and damage 0, no spread. */
export const MOVE_NO_DAMAGE = 0x50;
const NO_EFFECT_ID = 64;

/** The move's effect slots in ROM order as the attacker sees them (Link 100 uses the second pair). */
function effectSlots(move: MoveDef, link: number): { id: number; chance: number }[] {
  const s = link === 100 ? move.slotsLink || move.slots : move.slots;
  return s || (move.effects || []).map((e) => ({ id: e.id, chance: e.chance }));
}

/** Type code 0 for move 0x50 and for a move with effect 0 in one of its (normal) slots. */
export function moveIgnoresType(move: MoveDef): boolean {
  if (move.id === MOVE_NO_DAMAGE || move.typeless) return true;   // typeless: Struggle (9.73)
  return effectSlots(move, 0).some((e) => e.id === 0);
}

export interface MoveEffectFactor {
  /** F24, binary32. */
  mult: number;
  /** Effect 0 (Dragon Rage): the damage is this value (the slot's chance field); no other factor, strike roll or spread (resolver). */
  fixed?: number;
  /** Effect 4 (Sacred Sword): the defender's Def and Spd stages count as 4 and its grade as 2 for this hit (restored after). */
  neutralDefender?: boolean;
  /** Effect 8 (Foul Play): the base formula uses the defender's Attack (stat kind 1) instead of the attacker's. */
  useDefenderAtk?: boolean;
}

/**
 * F24: both effect slots of the attacker's move in order; a later slot's case can overwrite an earlier one. Cases by effect id: 0 fixed
 * Damage (returns at once); 1 defender asleep x2 (Wake-Up Slap); 2 defender has any of status 1, 2, 3, 4, 5, 7 x2 (Hex); 3 own use streak
 * 1 / 2 / 3 / >=4 -> x2 / x4 / x8 / x16 (Ice Ball, Fury Cutter); 4 neutral defender (Sacred Sword); 5 q = floor(Spd att / max(1, Spd def)):
 * >=4 3.75, 3 3.0, 2 2.0, 1 1.5, 0 1.0 (Electro Ball); 6 min(6.0, floor(Spd def / max(1, Spd att))) (Gyro Ball, can be 0); 7 defender
 * Flag +0x10 bit 23 x2 (Assurance); 8 defender's Attack (Foul Play); 48 defender HP <= half x2 (Brine); 49 defender poisoned (3 / 4) x2 (Venoshock).
 */
export function moveEffectFactor(data: GameData, attacker: Unit, defender: Unit, move: MoveDef, lv?: LevelsConfig): MoveEffectFactor {
  const out: MoveEffectFactor = { mult: 1 };
  const st = stageTables(data);
  let def = defender;
  const spd = (u: Unit): number => battleStat('spd', lv ? levelStatInput(data, lv, u, 'spe') : statInput(data, u, 'spd'), st);
  for (const e of effectSlots(move, attacker.link)) {
    switch (e.id) {
      case NO_EFFECT_ID: break;
      case 0: return { mult: 1, fixed: e.chance };
      case 1: if (def.status === 2) out.mult = 2; break;
      case 2: if ([1, 2, 3, 4, 5, 7].indexOf(def.status) >= 0) out.mult = 2; break;
      case 3: {
        const c = attacker.useStreak || 0;
        if (c === 1) out.mult = 2; else if (c === 2) out.mult = 4; else if (c === 3) out.mult = 8; else if (c >= 4) out.mult = 16;
        break;
      }
      case 4: out.neutralDefender = true; def = { ...def, stages: [def.stages[0], 4, 4], grade: 2 }; break;
      case 5: {
        const q = Math.floor(spd(attacker) / Math.max(1, spd(def)));
        out.mult = q >= 4 ? f(3.75) : q === 3 ? 3 : q === 2 ? 2 : q === 1 ? 1.5 : 1;
        break;
      }
      case 6: out.mult = Math.min(6, Math.floor(spd(def) / Math.max(1, spd(attacker)))); break;
      case 7: if (def.hitThisTurn) out.mult = 2; break;
      case 8: out.useDefenderAtk = true; break;
      case 48: if (def.maxHp >= 2 * def.hp) out.mult = 2; break;
      case 49: if (def.status === 3 || def.status === 4) out.mult = 2; break;
      default: break;
    }
  }
  return out;
}

// ---------- damage before the random spread ----------

interface Core {
  dmg: number; code: number; mult: number; trace: DamageTrace; fixed: boolean;
  attStages: [number, number, number]; defStages: [number, number, number];
}

const stagesOf = (u: Unit): [number, number, number] => [u.stages[0], u.stages[1], u.stages[2]];
const withStages = (u: Unit, st: [number, number, number]): Unit => ({ ...u, stages: st });

/** Hidden Power (design choice, 9.60): the type is a fixed coverage type of the user's primary type (ROM type ids), never the primary type itself. Indexed by the primary type. */
export const HIDDEN_POWER_TYPE: readonly number[] = [6, 4, 3, 5, 1, 6, 9, 8, 5, 12, 6, 1, 2, 6, 5, 6, 1];   // Normal>Fighting Fire>Grass Water>Electric Electric>Ice Grass>Fire Ice>Fighting Fighting>Flying Poison>Ground Ground>Ice Flying>Rock Psychic>Fighting Bug>Fire Rock>Water Ghost>Fighting Dragon>Ice Dark>Fighting Steel>Fire
export const hiddenPowerType = (types: readonly number[]): number => HIDDEN_POWER_TYPE[types[0]] ?? 6;
function computeCore(attacker0: Unit, defender0: Unit, move0: MoveDef, ctx: DamageCtx, strikeReset: boolean = false): Core {
  const move = ctx.levels && move0.fx && move0.fx.hiddenType ? { ...move0, type: move0.fx.hiddenType === 'primary' ? ctx.data.species[attacker0.species].types[0] : hiddenPowerType(ctx.data.species[attacker0.species].types) } : move0;
  const data = ctx.data, T = data.tables, ab = ctx.ab;
  const notes: string[] = [];
  // Stage changes the resolver makes before the damage, in code order: multi-strike success resets a lowered
  // Attacker Atk / raised defender Def to 4; Unaware sets the attacker's Atk stage to 4; ability 67 adds the Electric
  // Neighbours to the attacker's Atk stage; ability 68 raises the defender's Def stage.
  const as: [number, number, number] = stagesOf(attacker0), ds: [number, number, number] = stagesOf(defender0);
  if (strikeReset) { if (as[0] < 4) as[0] = 4; if (ds[1] > 4) ds[1] = 4; }
  if (ab) {
    const mb = isMoldBreaker(ab.att);
    if (ab.def === AB.UNAWARE && !mb && as[0] !== 4) { as[0] = 4; notes.push('unaware'); }
    if (ab.att === AB.SEQUENCE && ab.electricNeighbours > 0) { as[0] = Math.min(8, as[0] + ab.electricNeighbours); notes.push('sequence+' + ab.electricNeighbours); }
  }
  const attacker = withStages(attacker0, as);
  let defender = defender0;
  const t = data.species[defender.species];
  // DESIGN levitate (lingering.ts, 9.57): a grounded unit (Smack Down) loses its Flying type; a levitating one (Magnet Rise / Telekinesis) is immune to Ground
  const dTypes = defender0.grounded && t.types.indexOf(9) >= 0 ? t.types.filter((x) => x !== 9) : t.types;
  let code = moveIgnoresType(move) ? 0 : typeCode(data, move.type, dTypes);
  if (!moveIgnoresType(move) && move.type === 8 && !defender0.grounded && (defender0.lev ?? 0) > 0) code = 1;   // code 1 = immune
  if (ab) code = adjustTypeCode(ab, code);
  if (ab && ab.def === AB.ABILITY_68 && !isMoldBreaker(ab.att) && ab.defTerrain === TERRAIN_GRASS && code !== 1) {
    ds[1] = Math.min(8, ds[1] + 1); notes.push('ability68');
  }
  defender = withStages(defender0, ds);

  const splash = flameBurstSplash(data, attacker0, defender0, move);
  if (splash !== undefined) {
    notes.push('flameBurstSplash');
    return {
      dmg: splash, code: 0, mult: 1, attStages: as, defStages: ds, fixed: true,
      trace: { typeCode: 0, atk: 0, def: 0, defAfter: 0, power: move.power, T: 0, baseInt: 0, baseDiv18: 0, f30: 1, f34: 1, f24: 1, f28: 1, f2c: 1, f38: 1,
        f3c: 1, f40: 1, strikes: 1, chain: [splash], preSpread: splash, final: splash, abilityNotes: notes },
    };
  }

  // F24 first (the resolver computes it before f28): effect 4 neutralises the defender for this hit, effect 8 swaps the Attack
  const fx = ctx.abilityMult24 !== undefined ? { mult: ctx.abilityMult24 } as MoveEffectFactor : moveEffectFactor(data, attacker, defender, move, ctx.levels);
  const defIn = fx.neutralDefender ? { ...defender, stages: [defender.stages[0], 4, 4] as [number, number, number], grade: 2, stg: undefined } : defender;

  // 2.1 integer base
  const L = attacker.link;
  const st = stageTables(data);
  const lvc = ctx.levels;
  let atk: number, def: number, defAfter: number, Tt: number, baseInt: number, baseDiv18: number;
  if (lvc) {
    // LEVEL RULES (design choice, not ROM; levels.ts): Gen V base from the attacker's level, power x powerScale, Atk vs Def (physical) or SpA vs SpD (special).
    // Plain x2 from the chart (no DEF 2/3 trick). baseInt = floor(T * P * A / D) before the /50, baseDiv18 keeps its trace name and holds the final base.
    const phys = moveCategory(lvc, move) === 'physical';
    const aSrc = fx.useDefenderAtk ? defender : attacker;
    const atkIn = levelStatInput(data, lvc, aSrc, phys ? 'atk' : 'spa');
    if (ctx.attM2 !== undefined && !fx.useDefenderAtk && phys) atkIn.m2 = ctx.attM2;
    atk = battleStat(phys ? 'atk' : 'def', atkIn, st);
    if (ctx.attM2 !== undefined && !fx.useDefenderAtk && !phys) atk = Math.max(1, Math.floor((atk * ctx.attM2) / 10));   // skill 51 under levels (user 2026-12-21, design choice): the skill 51 multiplier m2 also scales Special Attack (the ROM scales Atk only)
    const dIn = levelStatInput(data, lvc, defIn, phys ? 'def' : 'sdf');
    def = battleStat('def', dIn, st);
    defAfter = Math.max(1, def);
    Tt = Math.floor((2 * clampLevel(lvc, attacker.level)) / 5 + 2);
    const pw = ctx.powerOverride !== undefined ? ctx.powerOverride : effectivePower(lvc, move);
    baseInt = Math.floor((Tt * pw * atk) / defAfter);
    baseDiv18 = levelsBase(clampLevel(lvc, attacker.level), pw, atk, defAfter);
  } else {
    const atkIn = statInput(data, fx.useDefenderAtk ? defender : attacker, 'atk');
    if (ctx.attM2 !== undefined && !fx.useDefenderAtk) atkIn.m2 = ctx.attM2;
    atk = battleStat('atk', atkIn, st);
    def = battleStat('def', statInput(data, defIn, 'def'), st);
    defAfter = def;
    if (code === 3 || code === 4) defAfter = Math.floor((2 * def) / 3);   // super effective: DEF x 2/3
    if (defAfter < 1) defAfter = 1;     // guard: the 2/3 rule can give 0 for DEF 1 (the game's divide-by-zero behaviour is unknown)
    Tt = Math.floor((2 * L) / 20) + 2;
    baseInt = Math.floor(Math.floor(move.power * (atk * Tt)) / defAfter);
    baseDiv18 = Math.floor(baseInt / 18) + 2;
  }

  // 2.2 float chain, binary32 at every step, in the code's order
  let f30 = codeMultiplier(data, code);
  if (ab) { const g = solidRockFactor(ab, code, f30); if (g !== f30) { f30 = g; notes.push('solidRock'); } }
  const f34 = terrainFactor(data, attacker, ctx.terrain === undefined ? -1 : ctx.terrain);
  const strikes = ctx.strikes === undefined ? 1 : ctx.strikes;
  const f24 = f(fx.mult);
  const f28 = lvc ? 1 : f(ctx.linkMult !== undefined ? ctx.linkMult : linkMultiplier(attacker.link, attacker.item, attacker.item >= 0));   // level rules: Link neutral
  const P = lvc ? 0 : ctx.power !== undefined ? ctx.power : warlordStatOf(data, attacker, 'power');   // LEVEL RULES: warrior Power / Wisdom play no part: f2c = exactly 1.0
  const W = lvc ? 0 : ctx.wisdom !== undefined ? ctx.wisdom : warlordStatOf(data, defender, 'wisdom');
  const f2c = warlordRatio(P, W);
  const n = ctx.flank === undefined ? 0 : ctx.flank;
  const f38 = f((100 + FLANK_DAMAGE_PCT_PER_STEP * n) / 100);
  const hd = ctx.heightDiff === undefined ? 0 : ctx.heightDiff;
  const f3c = ab ? climberFloor(ab, heightFactor(move, hd)) : heightFactor(move, hd);
  const f40raw = ctx.abilityMult40 !== undefined ? ctx.abilityMult40 : ab ? f40Factor(ab, move, hd) : 1;
  const f40 = f(f40raw);
  if (ab && f40raw === f(0.5) && ab.def === AB.THICK_FAT) notes.push('thickFat');

  const chain: number[] = [];
  let x = f(baseDiv18); chain.push(x);
  const mul = (m: number): void => { x = f(x * m); chain.push(x); };
  mul(f30); mul(f34); mul(strikes); mul(f24); mul(f28); mul(f2c); mul(f38); mul(f3c); mul(f40);
  const fStab = lvc && !moveIgnoresType(move) ? stabFactor(lvc, move.type, data.species[attacker.species].types) : 1;
  if (lvc) { mul(fStab); notes.push('levels'); if (fStab !== 1) notes.push('stab'); }   // STAB: level rules only, last step
  let dmg = Math.trunc(x);
  if (lvc && ctx.zoneMul) { dmg = Math.floor((dmg * ctx.zoneMul[0]) / ctx.zoneMul[1]); notes.push('zone'); }   // design weather zone, integer maths after the chain
  if (lvc && ctx.screenMul) { dmg = Math.floor((dmg * ctx.screenMul[0]) / ctx.screenMul[1]); notes.push('screen'); }   // design screen, integer maths after the weather
  if (lvc && ctx.cellMul) { dmg = Math.floor((dmg * ctx.cellMul[0]) / ctx.cellMul[1]); notes.push('cell'); }   // design cell layers (weather / terrain fields), integer maths after the screen
  if (lvc && ctx.itemMul) { dmg = Math.floor((dmg * ctx.itemMul[0]) / ctx.itemMul[1]); notes.push('item'); }   // Knock Off (9.53)
  if (lvc && ctx.helpMul) { dmg = Math.floor((dmg * ctx.helpMul[0]) / ctx.helpMul[1]); notes.push('helped'); }   // Helping Hand (9.51)
  // Warrior passives (passives.ts), integer maths after the float chain: Edge +5% dealt, Hide -5% taken
  if (lvc && ctx.edge) { dmg = Math.floor((dmg * (100 + PASSIVE_VALUES.edgePct)) / 100); notes.push('edge'); }
  if (lvc && ctx.hide) { dmg = Math.floor((dmg * (100 - PASSIVE_VALUES.hidePct)) / 100); notes.push('hide'); }
  // An immune target (code 1) gives f30 = 0.0, so the chain is 0 and this clamp yields 1, without a spread [E: the resolver returns 1].
  dmg = Math.min(999, Math.max(1, dmg));
  // ...but the CALLER discards it: (`cmp r6,#5; cmpne r6,#1; beq `) skips the add of the damage into the per-target total (flag)
  // For result code 5 (miss) and 1 (no effect), so an immune target takes 0 [C, 2026-11-16]. The resolver's 1 never reaches the HP.
  if (code === 1 && fx.fixed === undefined) dmg = 0;
  if (move.id === MOVE_NO_DAMAGE || (lvc && (effectivePower(lvc, move) === 0 || ctx.powerOverride === 0) && fx.fixed === undefined)) dmg = 0;   // levels: a move with no power does no damage (status moves; the Gen V base would still give +2)
  if (fx.fixed !== undefined) {
    // Fixed damage: the resolver skips the factor block, the record keeps its start value 1.0 for every factor
    dmg = fx.fixed; notes.push('fixed');
    chain.length = 0; chain.push(dmg);
    return {
      dmg, code, mult: f30, attStages: as, defStages: ds, fixed: true,
      trace: { typeCode: code, atk, def, defAfter, power: move.power, T: Tt, baseInt, baseDiv18, f30: 1, f34: 1, f24: 1, f28: 1, f2c: 1, f38: 1, f3c: 1, f40: 1,
        strikes: 1, chain, preSpread: dmg, final: dmg, abilityNotes: notes },
    };
  }

  return {
    dmg, code, mult: f30, attStages: as, defStages: ds, fixed: false,
    trace: { typeCode: code, atk, def, defAfter, power: move.power, T: Tt, baseInt, baseDiv18, f30, f34, f24, f28, f2c, f38, f3c, f40,
      strikes, chain, preSpread: dmg, final: dmg, ...(notes.length ? { abilityNotes: notes } : {}) },
  };
}

// ---------- public API ----------

/** The random spread: rand(21), and rand(10) when the result leaves the +-10 window. */
function spread(dmg: number, rng: Rng, tr?: DamageTrace): number {
  const r = randInt(rng, 21);                       // 0..20
  const t = Math.trunc((dmg * (110 - r)) / 100);
  if (tr) { tr.spreadRoll = r; tr.spreadT = t; }
  if (t > dmg + 10) { const e = randInt(rng, 10); if (tr) tr.spreadExtra = e; dmg = dmg + e; }
  else if (t + 10 >= dmg) dmg = t;
  else { const e = randInt(rng, 10); if (tr) tr.spreadExtra = e; dmg = dmg - Math.min(dmg, e); }
  if (dmg <= 0) dmg = 1;
  return Math.min(999, dmg);
}

/** LEVELS (design choice, user 2026-11-28 "everything based on Gen V"): the Gen V random factor, uniform 85..100 % in 16 steps, replaces the ROM's rand(21) window (mean 100 %) in Levels mode. Gimmick objects keep the ROM spread. */
function genVSpread(dmg: number, rng: Rng, tr?: DamageTrace): number {
  const r = randInt(rng, 16);
  if (tr) tr.spreadRoll = r;
  return Math.min(999, Math.max(1, Math.floor((dmg * (85 + r)) / 100)));
}

/** Result of a gimmick object's hit on a unit (objectDamage). `code` = type code (5 = miss). */
export interface ObjectHit { damage: number; hit: boolean; code: number; effectiveness: number }

/**
 * A gimmick object hits a unit (Log / Boulder / Pokemari Ball): the attack executor runs move 0x8F with the attacker slot 0x15
 * ("no unit") and the object as the attacker object. Resolver with an object attacker [C]:
 * - hit step: no hit roll and no ability step (both need a live attacker unit); a defender under Warrior Skill effect 21 is missed (code 5);
 * The attack type is the object's `elemA`; `elemA` >= 17 (none) skips the type code: neutral [L, ];
 * - strikes 1 without a roll (move 0x8F leaves before the crit level); f34 terrain 1.0 (needs a live attacker); f2c = (200 + 0) / (200 + defender Wisdom)
 * (no attacker warlord -> Power 0);
 * - base: L = average Link of the units with a warlord, Atk = average battle Atk of the live units (kind 1),
 * Power = the instance byte (type.initByte); Def = defender's battle Def, x 2/3 when super effective; base = floor(floor((floor(2L/20) + 2) * Atk * power / Def) / 18) + 2;
 * - chain x f30 x f34 x strikes x f2c, truncate, clamp 1..999;
 * - RNG: the discarded rand(21) and the spread (2.3) when the code is not 1, nothing else. An immune target (code 1) takes 1.
 */
export function objectDamage(data: GameData, units: Unit[], defender: Unit, elem: number, power: number, rng: Rng, evade: boolean = false): ObjectHit {
  if (evade) return { damage: 0, hit: false, code: 5, effectiveness: 0 };
  const code = elem < 17 && elem < data.typeChart.n ? typeCode(data, elem, data.species[defender.species].types) : 0;
  const st = stageTables(data);
  let ln = 0, lc = 0, an = 0, ac = 0;
  for (const u of units) {
    if (u.warlord >= 0) { ln += u.link; lc++; }
    an += battleStat('atk', statInput(data, u, 'atk'), st); ac++;
  }
  const L = lc ? Math.floor(ln / lc) : 0;
  const atk = ac ? Math.floor(an / ac) : 0;
  let def = battleStat('def', statInput(data, defender, 'def'), st);
  if (code === 3 || code === 4) def = Math.floor((2 * def) / 3);
  if (def < 1) def = 1;                 // guard as in computeCore
  const base = Math.floor(Math.floor(Math.floor(power * (atk * (Math.floor((2 * L) / 20) + 2))) / def) / 18) + 2;
  const f30 = codeMultiplier(data, code);
  const f2c = warlordRatio(0, warlordStatOf(data, defender, 'wisdom'));
  let x = f(base);
  x = f(x * f30); x = f(x * 1); x = f(x * 1); x = f(x * f2c);
  let dmg = Math.min(999, Math.max(1, Math.trunc(x)));
  if (code !== 1) { randInt(rng, 21); dmg = spread(dmg, rng); }
  return { damage: dmg, hit: true, code, effectiveness: Math.round(f30 * 100) };
}

/** Gen V crit stage -> 1 in N (stage 0 = the base 1/16 every damaging levels hit rolls, DQ-G10). */
const CRIT_DEN = [16, 8, 4, 3, 2];
/**
 * Resolve one attack, in the resolver's order (draw order as in the original):
 * Immunities / ability 26 (no draw), the hit roll rand(100) (unless ctx.autoHit), the dodge roll (first strike, defender dodge ability),
 * A discarded rand(21) (real attacks whose type code is not 1 and that are not fixed damage), the strike roll (every
 * Move with power > 0), then the spread rand(21) and possibly rand(10) (not for code 1, fixed damage or move 0x50).
 */
export function calcDamage(
  attacker: Unit, defender: Unit, move: MoveDef, ctx: DamageCtx, rng: Rng,
): DamageResult {
  if (ctx.levels && move.fx && move.fx.ignoreStages && defender.stg && Object.keys(defender.stg).length) defender = { ...defender, stg: {} };   // DESIGN `damage_rule ignore_stages` (Chip-Away, 9.56): the target's Def / Sp. Def / evasion stages do not count
  const hc = hitChance(attacker, defender, move, ctx);
  let core = computeCore(attacker, defender, move, ctx);
  const eff = Math.round(core.mult * 100);
  const tr = core.trace;
  tr.hitChance = hc;
  const ab = ctx.ab;
  const base = { crit: false, effectiveness: eff, trace: tr } as const;
  const firstStrike = (ctx.strikeIndex === undefined ? 1 : ctx.strikeIndex) === 1;
  // Warrior Skill effect 21: the attack misses before anything else is resolved [C result; G: no draws, before the ability hit step]
  if (ctx.evadeAll || sleepMoveFails(defender, move, ctx)) { tr.final = 0; return { ...base, damage: 0, hit: false }; }
  if (dreamEaterFails(attacker, defender, move)) { tr.final = 0; return { ...base, damage: 0, hit: false, blocked: 'immune' }; }
  // Flame Burst's splash victims (the four cells) are not stopped by the ability hit step: the game's resolver takes the splash branch first, so a Flash Fire
  // Defender on a splash cell still rolls the hit and takes the splash damage; only the main target is immune (ROM oracle, tools/rom_oracle.sh: 26 of 26 Flame Burst x Flash Fire scenarios).
  const splashCell = flameBurstSplash(ctx.data, attacker, defender, move) !== undefined;
  if (ab && !splashCell) {
    const h = immunityStep(ab, move);
    if (h.blocked) { tr.final = 0; return { ...base, damage: 0, hit: false, blocked: h.blocked, ...(h.by !== undefined ? { by: h.by } : {}) }; }
  }
  let hit = true;
  // DESIGN (user 2026-11-29, Gen 5 wins over the ROM): Flame Burst's splash is typeless effect damage: no accuracy roll and no dodge for the splash victims
  // (the ROM rolls the hit for them); battle.ts skips the splash altogether when the main target was not affected.
  if (!splashCell && !sureHit(attacker, move, ctx) && !repeatHitNoRoll(attacker, move, ctx)) {
    const roll = randInt(rng, 100) + 1;
    tr.hitRoll = roll;
    hit = !(roll > hc.chance);
  }
  if (!hit) { tr.final = 0; return { ...base, damage: 0, hit: false }; }
  if (ab && !splashCell) {
    const h = dodgeStep(ab, move, defender.link, rng, firstStrike);
    if (h.blocked) { tr.final = 0; return { ...base, damage: 0, hit: false, blocked: h.blocked, ...(h.by !== undefined ? { by: h.by } : {}) }; }
  }
  if (!core.fixed && core.code !== 1) randInt(rng, 21);      // drawn and discarded by the resolver
  let strikes: number | undefined, armor = false;
  if (ab && ctx.strikes === undefined && !core.fixed && core.code !== 1) {
    const sr = strikeCount(ab, move, ctx.data.tables.multiStrike, rng);
    strikes = sr.strikes; armor = sr.armor;
    core = computeCore(attacker, defender, move, { ...ctx, strikes: sr.strikes }, sr.success);
    core.trace.hitChance = hc; if (tr.hitRoll !== undefined) core.trace.hitRoll = tr.hitRoll;
  }
  const tr2 = core.trace;
  let dmg = core.dmg;
  if (core.code !== 1 && !core.fixed && move.id !== MOVE_NO_DAMAGE && core.dmg > 0) dmg = ctx.levels ? genVSpread(dmg, rng, tr2) : spread(dmg, rng, tr2);
  // 9.26 crit (design choice, not ROM: the ROM resolver has no critical hits): only a levels move with a crit stage rolls one, Gen V stage table 1/16, 1/8, 1/4, 1/3, 1/2, damage x2; no draw for any other move, so old seeds are unchanged.
  // Warrior Skill 'block critical hits' (23) cancels it. Not modelled: Gen V's crit ignoring the target's raised Def / the user's lowered Atk.
  let crit = false;
  if (ctx.levels && core.code !== 1 && !core.fixed && dmg > 0) {   // DQ-G10 (user 2026-11-28): every damaging levels hit rolls the Gen V base 1/16 (stage 0); a `crit` stage raises it
    crit = randInt(rng, CRIT_DEN[Math.min(4, (move.fx?.crit ?? 0) + (attacker.critBoost ?? 0))]) === 0 && !(ab && ab.forceSingleStrike) && !ctx.critBlocked;
    if (crit) dmg = Math.min(999, dmg * 2);
  }
  let sturdy = false;
  if (ab) { const d2 = sturdyDamage(ab, defender, dmg); if (d2 !== dmg) { dmg = d2; sturdy = true; } }
  tr2.final = dmg;
  return {
    damage: dmg, crit, effectiveness: eff, hit: true, trace: tr2,
    ...(strikes !== undefined ? { strikes } : {}), ...(armor ? { strikeArmor: true } : {}), ...(sturdy ? { sturdy: true } : {}),
    ...(ab ? { attStages: core.attStages, defStages: core.defStages } : {}),
  };
}

/**
 * RNG-free damage for the AI and UI previews: the formula with the spread at its middle. rand(21) = 10 gives
 * T = dmg exactly, so the middle spread is the pre-spread damage. Ignores accuracy; see hitChance.
 */
export function estimateDamage(attacker: Unit, defender: Unit, move: MoveDef, ctx: DamageCtx): number {
  return computeCore(attacker, defender, move, ctx).dmg;
}

/** Full intermediate values for one attack without touching any RNG (spread left unrolled). */
export function explainDamage(attacker: Unit, defender: Unit, move: MoveDef, ctx: DamageCtx): DamageTrace {
  const core = computeCore(attacker, defender, move, ctx);
  core.trace.hitChance = hitChance(attacker, defender, move, ctx);
  return core.trace;
}
