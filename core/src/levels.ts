// LEVEL RULES (design choice, NOT ROM).
// Everything here is only active when `Rules.levels` is true; with the flag off the engine plays the original rules untouched.
//
// What is ROM-derived and what is ours:
// - the six base values per species come from `SpeciesDesign` (data build step, `_out/design/species.json`): HP, Speed, main offense and merged
// Defence are the ROM numbers converted to Gen V base scale, the other two sides are split by authored tiers (design-levels session). core only READS them.
// - the level stat formula, the damage formula, STAB, the move category table and the level strength are DESIGN CHOICES (the ROM has none of them).
import type { GameData, MoveDef } from './types.ts';

export type Category = 'physical' | 'special';
/** The six level stats. `spe` = Speed, `sdf` = Special Defense (`spd` in the design file means Special Defense there, see parseDesignSpecies). */
export type LevelStat = 'hp' | 'atk' | 'def' | 'spa' | 'sdf' | 'spe';

/** Gen V-style base values of one species (HP 55 for Eevee etc.). */
export interface SpeciesBase { hp: number; atk: number; spa: number; def: number; sdf: number; spe: number }
/** What the formulas need of one species: its six base values. `index` = SpeciesDef.id (`GameData.design` is keyed by it). */
export interface SpeciesDesign { index: number; dex?: number; /** Gen V gender ratio: eighths female 0..8, -1 genderless (data/design/gender.json); absent = 4 */ genderRate?: number; base: SpeciesBase; /** authored XP yield tier (xp.ts xpYieldOf); omitted = derived from the base stat total */ xpYield?: number }

export interface LevelsConfig {
  /** Multiplier on `MoveDef.power` before the formula (the ROM powers are Conquest-scale: Ember 26). TUNING KNOB (D-5). A move with `levelPower` ignores it. */
  powerScale: number;
  /** Same-type attack bonus (design choice, the ROM has none). */
  stab: number;
  /** Level a unit gets when its setup omits `level`. */
  defaultLevel: number;
  /** Level the run starts at (D-6, user 2026-11-15: like the mainline games, 5). The first rival fights at the player's level. */
  startLevel: number;
  minLevel: number;
  maxLevel: number;
  /** Move categories for moves without `MoveDef.dmgClass`: type ids that are physical (Gen I to III rule by type; everything else special).
   * STOPGAP: the ROM has no physical / special field, the authored `data/design/moves.json` category (categoryMapFromDesignMoves) replaces this per move. */
  physicalTypes: number[];
  /** Per move id overrides (wins over `dmgClass`'s absence and the type rule). */
  categoryByMove?: Record<number, Category>;
  // ---- XP (slice B, xp.ts; design choices D-6 / D-7, docs 4.4) ----
  /** THE ONE XP MULTIPLIER: the single scalar on every XP payout of a levels run (the Gen V pot yield * Le / 7 x trainer bonus x this x the shape terms below). The only number to tune for pace. */
  xpMultiplier: number;
  /** The multiplier rises with the enemy level: xpMultiplier * (Le / xpRefLevel)^xpLevelExp (4.4: "the implied multiplier rises with level", cubic requirement vs linear yield). 0 = flat. */
  xpLevelExp: number;
  xpRefLevel: number;
  /** GEN V PACING RETUNE (9.31): early front-load. The multiplier is also x (1 + (xpEarlyBoost - 1) * max(0, 1 - Le / xpEarlyLevel)): xpEarlyBoost at enemy level 0, tapering linearly to 1 at xpEarlyLevel. 1 = off. */
  xpEarlyBoost: number;
  xpEarlyLevel: number;
  /** Trainer battles pay x1.5 (Gen V); wild battles pass trainer = false. */
  xpTrainerBonus: number;
  /** Share of a KO's pot paid to the killing blow (D-7: 30 %); the rest is participation among the living units. */
  xpKillingBlow: number;
  /** Level-gap catch-up on the participation share (D-7). */
  xpGapScaling: boolean;
  /** Default species yield = max(xpYieldMin, round(base stat total / xpYieldDivisor)) when the design has no authored `xpYield`. */
  xpYieldDivisor: number;
  xpYieldMin: number;
  /** Happiness threshold of happiness evolutions (6.2.1). */
  happinessEvolve: number;
  /** THE ONE GOLD MULTIPLIER (design choice, not ROM; user 2026-11-29 'money is too hard to get'): the single scalar on every gold GAIN of a levels run (battle / treasure / skill 22 gold, rival extra, gold reward option). Not on shop prices, selling or the Game Corner. See `scaleGold` (run_levels.ts). 1 = the unscaled ROM-derived amounts. */
  goldMult: number;
}

/** GOLD MULTIPLIER (design choice, not ROM): every gold gain of a Levels run is times this. A FIXED design value, not a setting: the Debug-tab knob was removed 2026-12-21. LevelsConfig.goldMult carries it; labs/tools may still override the config for balance sweeps. */
export const GOLD_MULT_DESIGN = 2;

/** Defaults. powerScale 1.5 is a PLACEHOLDER (Gen V Ember 40 / ROM Ember 26); calibrate with a local formula sweep. */
export const LEVELS_DEFAULTS: LevelsConfig = {
  powerScale: 1.5, stab: 1.5, defaultLevel: 50, startLevel: 5, minLevel: 1, maxLevel: 100,
  // Normal 0, Fighting 6, Poison 7, Ground 8, Flying 9, Bug 11, Rock 12, Ghost 13, Steel 16 (type ids)
  physicalTypes: [0, 6, 7, 8, 9, 11, 12, 13, 16],
  xpMultiplier: 6.4, xpLevelExp: 1, xpRefLevel: 30, xpEarlyBoost: 22, xpEarlyLevel: 10, xpTrainerBonus: 1.5, xpKillingBlow: 0.30, xpGapScaling: true, xpYieldDivisor: 3, xpYieldMin: 30, happinessEvolve: 150, goldMult: GOLD_MULT_DESIGN,
};

export function resolveLevelsConfig(c?: Partial<LevelsConfig>): LevelsConfig {
  return c ? { ...LEVELS_DEFAULTS, ...c } : LEVELS_DEFAULTS;
}

export const clampLevel = (cfg: LevelsConfig, lv: number | undefined): number => {
  const v = lv === undefined || !Number.isFinite(lv) ? cfg.defaultLevel : Math.floor(lv);
  return Math.min(cfg.maxLevel, Math.max(cfg.minLevel, v));
};

// ---------------------------------------------------------------- stats (design, 4.1)

/**
 * Level stat (Gen V shape, no nature / EV). `bonus` = the run's 0..31 growth ("IV", growth.ts).
 * HP    = floor((2 * base + bonus) * lv / 100) + lv + 10
 * Other = floor((2 * base + bonus) * lv / 100) + 5
 * At level 100 and bonus 0 the main values give back the ROM number (HP c = 2B + 110; other c = 2B + 5).
 */
export function levelStat(kind: LevelStat, base: number, level: number, bonus: number = 0): number {
  const core = Math.floor(((2 * base + bonus) * level) / 100);
  return kind === 'hp' ? core + level + 10 : core + 5;
}

export type LevelStats = Record<LevelStat, number>;
/** All six stats; `bonus` = [hp, atk, def, spd] as the unit stores it: hp -> HP, atk -> Atk and SpA, def -> Def and SpD, spd -> Speed. */
export function levelStats(d: SpeciesDesign, level: number, bonus: ReadonlyArray<number> = [0, 0, 0, 0]): LevelStats {
  const b = d.base, g = (k: number): number => bonus[k] ?? 0;
  return {
    hp: levelStat('hp', b.hp, level, g(0)),
    atk: levelStat('atk', b.atk, level, g(1)), spa: levelStat('spa', b.spa, level, g(1)),
    def: levelStat('def', b.def, level, g(2)), sdf: levelStat('sdf', b.sdf, level, g(2)),
    spe: levelStat('spe', b.spe, level, g(3)),
  };
}

/** The design record of a species index (throws a clear error when the data is missing: levels need `GameData.design`). */
export function designOf(data: GameData, species: number): SpeciesDesign {
  const d = data.design && data.design[species];
  if (!d) throw new Error('rules.levels needs GameData.design for species ' + species + ' (core/src/levels.ts SpeciesDesign)');
  return d;
}

/** Read `_out/design/species.json` (array, or {data: [...]}): rows `{index, dex, base: {hp, atk, spa, def, spd, spe}}`, `spd` = Special Defense. */
export function parseDesignSpecies(json: unknown): Record<number, SpeciesDesign> {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  if (!Array.isArray(rows)) throw new Error('species design: expected an array of rows');
  const out: Record<number, SpeciesDesign> = {};
  for (const r of rows as any[]) {
    const b = r && r.base;
    if (!b || typeof r.index !== 'number') throw new Error('species design: row without index / base');
    for (const k of ['hp', 'atk', 'spa', 'def', 'spd', 'spe']) if (typeof b[k] !== 'number') throw new Error('species design: ' + k + ' missing at index ' + r.index);
    out[r.index] = { index: r.index, ...(typeof r.dex === 'number' ? { dex: r.dex } : {}), ...(typeof r.gender_rate === 'number' ? { genderRate: r.gender_rate } : {}), ...(typeof r.xpYield === 'number' ? { xpYield: r.xpYield } : {}), base: { hp: b.hp, atk: b.atk, spa: b.spa, def: b.def, sdf: b.spd, spe: b.spe } };
  }
  return out;
}

// ---------------------------------------------------------------- move categories (design, 5.1)

/** Physical / special of a damaging move: `categoryByMove` > `MoveDef.dmgClass` > the type rule `physicalTypes`. */
export function moveCategory(cfg: LevelsConfig, move: MoveDef): Category {
  const o = cfg.categoryByMove && cfg.categoryByMove[move.id];
  if (o) return o;
  if (move.dmgClass) return move.dmgClass;
  return cfg.physicalTypes.indexOf(move.type) >= 0 ? 'physical' : 'special';
}

/** Build `categoryByMove` from data/design/moves.json (rows with `rom_move` and `category` physical / special) matched to ROM moves by name. Status rows are skipped. */
export function categoryMapFromDesignMoves(json: unknown, moves: ReadonlyArray<{ id: number; name: string }>): Record<number, Category> {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  const out: Record<number, Category> = {};
  if (!Array.isArray(rows)) return out;
  const byName = new Map(moves.map((m) => [m.name.toLowerCase(), m.id]));
  for (const r of rows as any[]) {
    if (!r || typeof r.rom_move !== 'string' || (r.category !== 'physical' && r.category !== 'special')) continue;
    const id = byName.get(r.rom_move.toLowerCase());
    if (id !== undefined) out[id] = r.category;
  }
  return out;
}

/** The power the formula sees: `levelPower` as authored, else round(power * powerScale) (at least 1 for a damaging move). */
export function effectivePower(cfg: LevelsConfig, move: { power: number; levelPower?: number }): number {
  if (move.levelPower !== undefined) return move.levelPower;
  return move.power > 0 ? Math.max(1, Math.round(move.power * cfg.powerScale)) : 0;
}

// ---------------------------------------------------------------- damage (design, 4.2, D-5 OPEN)

/** Gen V base: floor(floor(floor(2 * lv / 5 + 2) * power * A / D) / 50) + 2. `power` is already scaled (effectivePower). D below 1 counts as 1. */
export function levelsBase(attackerLevel: number, power: number, atk: number, def: number): number {
  const t = Math.floor((2 * attackerLevel) / 5 + 2);
  return Math.floor(Math.floor((t * power * atk) / Math.max(1, def)) / 50) + 2;
}

/** STAB factor: `cfg.stab` when the move type is one of the attacker's types, else 1. */
export function stabFactor(cfg: LevelsConfig, moveType: number, attackerTypes: ReadonlyArray<number>): number {
  return attackerTypes.indexOf(moveType) >= 0 ? cfg.stab : 1;
}

/** RNG-free damage for tuning: levelsBase times a list of multipliers (truncated once at the end, min 1). The engine itself runs the binary32 chain of damage.ts. */
export function levelsDamage(attackerLevel: number, power: number, atk: number, def: number, mods: ReadonlyArray<number> = []): number {
  let x = levelsBase(attackerLevel, power, atk, def);
  for (const m of mods) x = Math.fround(x * m);
  return Math.max(1, Math.trunc(x));
}

