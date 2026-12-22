// LEVEL RULES in the run engine (slice C, design choice, NOT ROM): enemy levels, party sizes, XP and evolution.
// Active only when RunState.levels is true (newRun(..., {levels: true}) with RunData.levels supplied); with the flag off nothing here is called.
import type { SpeciesDesign, LevelsConfig } from './levels.ts';
import { resolveLevelsConfig, levelStats } from './levels.ts';
import type { Learnset, LevelUpEvent, LevelProgress, TmEntry } from './xp.ts';
import { koPot, splitPot, addXp, offerEvolutionMoves, happinessAfterBattle, initialMoves, MOVE_SLOTS } from './xp.ts';
import type { LevelEvoRule } from './evolution.ts';
import { evolutionsAtBattleEnd, itemEvolutionsFor } from './evolution.ts';
import { mixSeed, BONUS } from './run_data.ts';
import type { PendingEvo } from './evolution.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import type { RunData, RunSpecies } from './run_data.ts';
import { difficultyParams, xpFactor } from './difficulty.ts';
import type { Difficulty } from './difficulty.ts';
import type { RunState, RunUnit, BattleRequest, BattleResult, Gender } from './run.ts';

/** Level data of a levels run: design species (`parseDesignSpecies`), learnsets, evolution rules (dex based), optional config overrides. */
export interface RunLevelsData { design: Record<number, SpeciesDesign>; learnsets: Record<number, Learnset>; evolutions: LevelEvoRule[]; cfg?: Partial<LevelsConfig>;
  /** Move keys (numeric ROM move index and authored slug) of every move that deals damage (design power > 0; placeholder plain hits count). REQUIRED (`parseDamagingMoves(moves.json)`): the starter pool keeps only species with a damaging move at the start level (9.8); the pool throws when it is missing or empty, so the filter can never be silently off. */
  damagingMoves: ReadonlySet<number | string>;
  /** Type id (Pokemon.dat numbering, 0 Normal .. 16 Steel) of every damaging move key (`parseMoveTypes(moves.json)`). OPTIONAL: with it (and RunData.typeEff) the starter draw skips offers some starter cannot damage (STARTER_COVERAGE). */
  moveTypes?: ReadonlyMap<number | string, number>;
  /** The TM / HM shelf of the store (9.21, `parseTmShelf(learnsets.json)`). Absent / empty = no TMs in the store. */
  tms?: readonly TmEntry[] }
/** `_out/design/moves.json` rows -> the set of damaging move keys (power > 0, any category). */
export function parseDamagingMoves(json: unknown): Set<number | string> {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  const out = new Set<number | string>();
  for (const r of (rows ?? []) as any[]) if (r && Number(r.power) > 0) { if (typeof r.id === 'string') out.add(r.id); if (Number.isInteger(r.index)) out.add(r.index); }
  return out;
}

const MOVE_TYPE_IDS = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
/** `_out/design/moves.json` rows -> move key (numeric ROM index and slug) -> type id, for the damaging moves (the Levels type of the move, as the battle uses it). */
export function parseMoveTypes(json: unknown): Map<number | string, number> {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  const out = new Map<number | string, number>();
  for (const r of (rows ?? []) as any[]) { const t = MOVE_TYPE_IDS.indexOf(r?.type); if (r && Number(r.power) > 0 && t >= 0) { if (typeof r.id === 'string') out.set(r.id, t); if (Number.isInteger(r.index)) out.set(r.index, t); } }
  return out;
}

/** D-6 (user 2026-11-15): the run starts at level 5 (LevelsConfig.startLevel). */
export const START_LEVEL = 5;
/** Gym 1..8, Elite 1..4, Champion leader levels (docs 4.5, Gen 1 anchor with Gyms 5 to 8 smoothed by the user; "from memory, verify before use"). */
export const LEADER_LEVELS = [14, 21, 24, 29, 34, 39, 43, 48, 56, 58, 60, 62, 65];
/** Enemy party sizes of the Gym leaders (docs 4.6 Gen 1 benchmark 2,2,3,3,4,4,4,5 REPLACED by the faster ramp of 9.13: 2,3,4,5,5,5,5,5), Elite 5 and Champion 6 (the boss ceiling). */
export const LEVEL_GYM_SIZES = [2, 3, 4, 5, 5, 5, 5, 5];
/** Trainer team size by trainer number of the run (before the cap of the segment's Gym size): follows the player's party growth (about 6 units by Gym 3 to 4). */
export const LEVEL_TRAINER_SIZES = [1, 2, 2, 3, 3, 4, 4, 5];
export const LEVEL_ELITE_SIZE = 5, LEVEL_CHAMPION_SIZE = 6;
/** Levels of a species whose evolution has no level row (stone / cable / happiness ...): such a form may appear in an enemy party from this level on [D, placeholder]. */
export const NON_LEVEL_EVO_LEVEL = 30;

const NODES_TRAINERS = 2;   // trainers per Gym segment (GROWTH.pacing.layout)

/** Level of a battle node: leaders per LEADER_LEVELS; trainers by segment interpolation = leader - 2 * (trainers still to come in the segment + 1 - 1): trainer 0 of 2 is leader - 4, trainer 1 is leader - 2
 *  (the 4.5 table: 10 / 12 for a 14 leader, 17 / 19 for 21, ...). A fixed curve, never a function of the player's army. */
/** Gym 1 segment trainers [D, user 2026-11-15]: the first routes ramp from the start level up to the leader's 14 (the rival, trainer 0, fights at the player's level instead, rivalBattleRequest). */
export const STAGE0_TRAINER_LEVELS = [5, 8];
export function nodeLevel(stage: number, kind: 'trainer' | 'gym' | 'elite' | 'champion', trainerInSegment = 0): number {
  if (stage === 0 && kind === 'trainer') return STAGE0_TRAINER_LEVELS[Math.max(0, Math.min(STAGE0_TRAINER_LEVELS.length - 1, trainerInSegment))];
  const L = LEADER_LEVELS[Math.max(0, Math.min(LEADER_LEVELS.length - 1, stage))];
  if (kind !== 'trainer') return L;
  const k = Math.max(0, Math.min(NODES_TRAINERS - 1, trainerInSegment));
  return Math.max(1, L - 2 * (NODES_TRAINERS - k));
}
/** Enemy party size (4.6): Gym leaders 2,2,3,3,4,4,4,5; Elite 5; Champion 6; trainers as GROWTH.army.trainer by trainer number of the run, then trainerStage, capped at the segment's Gym size. */
export function levelEnemyCount(stage: number, kind: 'trainer' | 'gym' | 'elite' | 'champion', trainerNo: number, trainerArmy: readonly number[], trainerStage: readonly number[]): number {
  const gym = stage < LEVEL_GYM_SIZES.length ? LEVEL_GYM_SIZES[stage] : stage < 12 ? LEVEL_ELITE_SIZE : LEVEL_CHAMPION_SIZE;
  if (kind !== 'trainer') return gym;
  void trainerArmy; void trainerStage;   // kept for call compatibility: the levels ramp is LEVEL_TRAINER_SIZES (9.13)
  const t = trainerNo < LEVEL_TRAINER_SIZES.length ? LEVEL_TRAINER_SIZES[trainerNo] : LEVEL_TRAINER_SIZES[LEVEL_TRAINER_SIZES.length - 1];
  return Math.min(t, gym);
}
/** Levels inside one party: the top unit is the node level, the others a little lower: [L, L-1, L-1, L-2, L-2, L-3]. */
export const partyLevel = (L: number, i: number): number => Math.max(1, i === 0 ? L : L - 1 - Math.floor((i - 1) / 2));

// ---------------------------------------------------------------- DYNAMIC DIFFICULTY (+ 9.16; design choice, not ROM; REPLACES the fixed enemy level curve / team-size table of 4.5 / 4.6 / 9.13)
/** THE tuning constants of dynamic difficulty, in one place (9.16). Enemies are generated from the PLAYER'S CURRENT TEAM with a POWER BUDGET, never above the player's level except rarely and then paid for. */
export const DYNAMIC = {
  /** Extra budget of the enemy team over the player's (a fraction): modest, not flat level offsets. */
  budgetExtra: { trainer: 0, gym: 0.10, elite: 0.15, champion: 0.20, rival: 0.05 },
  /** Early-game ease: the enemy budget is multiplied by stageEase[stage] for the first Gym segments (the opening rival is the tutorial anyway). */
  stageEase: [0.70, 0.80, 0.90],
  /** Exponent of the per-mon power measure: power = (sum of the six level stats) ^ powerExp. 2 = attack x durability (Lanchester square): a mon 10 % stronger in stats is 21 % stronger in a fight. */
  powerExp: 2,
  // 'one fewer' (trainers, 25 % on Normal), 'one more' and the ceiling lift are per difficulty: difficulty.ts NOTCHES. Gym / Elite / Champion / rival equal the player's size (capped by sizeCap).
  /** Ceilings of boss team sizes (Gym leaders 5, Elite 5, Champion 6; trainers and the rival follow the player's size up to 6). */
  sizeCap: { gym: 5, elite: 5, champion: 6 },
  /** Rare boost (from Gym 3 on, not the rival): this percent of enemy teams (2+ units) has ONE unit above the player's team: it gets boostShare x its budget share (the others pay for it) and may reach
   *  the player's HIGHEST level + boostAbove. Everyone else is capped at the player's highest level. */
  boostPct: 5, boostShare: 1.5, boostAbove: 1,
} as const;
export type DynKind = 'trainer' | 'gym' | 'elite' | 'champion' | 'rival';

/** The per-mon power measure (nonlinear in level): (hp + atk + def + spa + sdf + spe at that level, real stat formula) ^ powerExp. Species strength is in it (a high-base species costs more at the same level). */
export function powerOf(d: SpeciesDesign, level: number, bonus: ReadonlyArray<number> = BONUS): number {
  const st = levelStats(d, level, bonus);
  return Math.pow(st.hp + st.atk + st.def + st.spa + st.sdf + st.spe, DYNAMIC.powerExp);
}
/** Largest level <= cap whose power does not exceed `power` (at least 1); `minLevel` is returned when even that costs more (the caller accounts for the overspend). */
export function levelForPower(d: SpeciesDesign, power: number, cap: number, minLevel = 1, bonus: ReadonlyArray<number> = BONUS): number {
  let lo = Math.max(1, minLevel), hi = Math.max(lo, cap);
  if (powerOf(d, lo, bonus) > power) return lo;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (powerOf(d, mid, bonus) <= power) lo = mid; else hi = mid - 1; }
  return lo;
}
const refCache = new WeakMap<RunLevelsData, SpeciesDesign>();
/** A reference species with the average base stats of the design data: gives the 'typical level' of a power budget, used to pick species that fit it. */
export function referenceDesign(rl: RunLevelsData): SpeciesDesign {
  let r = refCache.get(rl); if (r) return r;
  const all = Object.values(rl.design), avg = (k: keyof SpeciesDesign['base']) => all.reduce((a, d) => a + d.base[k], 0) / Math.max(1, all.length);
  r = { index: -1, base: { hp: avg('hp'), atk: avg('atk'), spa: avg('spa'), def: avg('def'), sdf: avg('sdf'), spe: avg('spe') } }; refCache.set(rl, r); return r;
}
export interface PlayerTeam { n: number; avg: number; highest: number; /** mean power of one unit of the team (top 6 by level) */ unitPower: number }
/** The team that will be fielded: the whole army, at most 6 (every unit fights, there is no squad step). Size N, average and highest level, and the mean per-unit power (the budget basis). */
export function playerTeam(army: ReadonlyArray<{ level?: number; species?: number; bonus?: number[] }>, rl?: RunLevelsData): PlayerTeam {
  const us = army.map(u => ({ ...u, level: u.level ?? START_LEVEL })).sort((a, b) => b.level - a.level).slice(0, 6);
  const lv = us.map(u => u.level), n = Math.max(1, us.length);
  const pw = rl ? us.map(u => { const d = u.species !== undefined ? rl.design[u.species] : undefined; return d ? powerOf(d, u.level, u.bonus ?? BONUS) : powerOf(referenceDesign(rl), u.level, u.bonus ?? BONUS); }) : [];
  return { n, avg: lv.length ? lv.reduce((a, b) => a + b, 0) / lv.length : START_LEVEL, highest: lv.length ? lv[0] : START_LEVEL, unitPower: pw.length ? pw.reduce((a, b) => a + b, 0) / pw.length : 0 };
}
// ---------------------------------------------------------------- ENEMY LEVELS FOLLOW THE PLAYER ARMY (design choice, not ROM; user 2026-12-21; REPLACES the power budget of 9.16 for the enemy LEVELS)
/** THE tuning constants of the army-following enemy levels (9.75), in one place. The enemy team size rules (dynamicSize) are unchanged. */
export const ENEMY_LEVELS = {
  /** Offset on the enemy AVERAGE level by run difficulty (levels): Easy slightly below the player's army average, Normal on it, Hard a bit above (+1; was +2 until the 2026-12-21 re-measure, user decision). */
  offset: { easy: -1, normal: 0, hard: 1 } as Record<Difficulty, number>,
  /** Extra offset by battle kind, applied on top of the difficulty offset (all 0: the user decided no kind sits above the army on Normal). The knob for 'should the Champion / rival differ'. */
  kindOffset: { trainer: 0, rival: 0, gym: 0, elite: 0, champion: 0 } as Record<DynKind, number>,
  /** Early-game ease: levels subtracted at the first Gym segments (stage 0, 1, 2), carried over from the budget ease of 9.16 ('the early game is clearly easy'). */
  stageEase: [1, 1, 0],
  /** Cap: no enemy unit above the player's HIGHEST army level + this, by difficulty. */
  capAbove: { easy: 0, normal: 1, hard: 3 } as Record<Difficulty, number>,
  /** Seeded per-unit jitter, +-jitter levels; the team's average is never moved by more than maxMeanShift (the draw is rebalanced to it). */
  jitter: 1, maxMeanShift: 0.5,
  /** Floor: no enemy below min(old fixed curve level of the node - floorBelowCurve, the player's LOWEST level - floorBelowLowest), 1 at least. So early stages never fall far under the old curve, but a deliberate
   *  under-leveller is never pushed UP (the floor sits under the army). */
  floorBelowCurve: 6, floorBelowLowest: 2,
} as const;
/** The player's army levels as the enemy sees them: the units that fight (top 6 by level), highest first. */
export const armyLevelList = (army: ReadonlyArray<{ level?: number }>): number[] => army.map(u => u.level ?? START_LEVEL).sort((a, b) => b - a).slice(0, 6);
/** Quantile map: n values from the (descending) player levels, same spread. Slot i takes the player level at quantile (i + 0.5) / n (linear between ranks), so n = army size returns the army itself
 *  and a smaller / larger enemy team keeps the top-to-bottom shape. The result is shifted so its mean equals the army mean exactly (real numbers). */
export function quantileLevels(levels: readonly number[], n: number): number[] {
  const m = levels.length; if (!m) return Array(n).fill(START_LEVEL);
  const at = (i: number): number => { const pos = Math.max(0, Math.min(m - 1, ((i + 0.5) / n) * m - 0.5)), lo = Math.floor(pos), hi = Math.min(m - 1, lo + 1); return levels[lo] + (levels[hi] - levels[lo]) * (pos - lo); };
  const v = Array.from({ length: n }, (_, i) => at(i)), shift = levels.reduce((a, b) => a + b, 0) / m - v.reduce((a, b) => a + b, 0) / n;
  return v.map(x => x + shift);
}
/** The enemy level of each team slot (strongest first), a PURE function of (army levels, n, kind, difficulty, stage, jitter draws): the army's quantile levels, + difficulty offset + kind offset - early ease
 *  + a seeded +-jitter (rebalanced so the average moves < maxMeanShift), clamped to [floor, highest + capAbove] and 1..maxLevel. `draw()` returns a uniform integer in [0, k); `curve` = the old node level (floor basis); `typeShift` = a type leader's power knob in levels. */
export function enemyLevelTargets(armyLevels: readonly number[], n: number, kind: DynKind, stage: number, difficulty: Difficulty | undefined, draw: (k: number) => number, curve: number, maxLevel = 100, typeShift = 0): number[] {
  const E = ENEMY_LEVELS, d = difficulty ?? 'normal', hi = armyLevels[0] ?? START_LEVEL, lo = armyLevels[armyLevels.length - 1] ?? START_LEVEL;
  const base = quantileLevels(armyLevels, n).map(x => x + E.offset[d] + E.kindOffset[kind] - (E.stageEase[stage] ?? 0) + typeShift);
  const j = Array.from({ length: n }, () => draw(2 * E.jitter + 1) - E.jitter);
  for (let sum = j.reduce((a, b) => a + b, 0); Math.abs(sum) > E.maxMeanShift * n; sum = j.reduce((a, b) => a + b, 0)) { const k = j.findIndex(x => (sum > 0 ? x > 0 : x < 0)); j[k] += sum > 0 ? -1 : 1; }
  const floor = Math.max(1, Math.min(curve - E.floorBelowCurve, lo - E.floorBelowLowest)), cap = Math.min(maxLevel, hi + E.capAbove[d]);
  return base.map((x, i) => Math.max(1, Math.min(maxLevel, Math.max(Math.min(floor, cap), Math.min(cap, Math.round(x + j[i])))))).sort((a, b) => b - a);
}
/** Enemy team size: the player's size N; trainers fall one short in the notch's smallerPct % of battles (`roll` = a 0..99 draw); Gym / Elite / Champion capped at their ceilings; the rival is exactly N. Min 1, max 6. Never N + 1 on Easy / Normal; Hard allows +1 (difficulty.ts). */
export function dynamicSize(N: number, kind: DynKind, roll: number, stage = 99, difficulty?: Difficulty): number {
  const n = Math.max(1, Math.min(6, N)), dp = difficultyParams(difficulty, stage);
  // DIFFICULTY (difficulty.ts): the same 0..99 draw; the bottom decides 'one fewer', the top 'one more' / the ceiling lift. Normal: smallerPct 25, the rest 0 = today's rule.
  const up = roll >= 100 - dp.plusPct ? 1 : 0;
  if (kind === 'trainer') return roll < dp.smallerPct ? Math.max(1, n - 1) : Math.min(6, n + up);
  if (kind === 'rival') return n;
  return Math.min(n + up, 6, DYNAMIC.sizeCap[kind] + (kind !== 'champion' && roll >= 100 - dp.liftPct ? 1 : 0));
}
/** Total enemy power budget: unit power of the player's team x enemy size x (1 + boss extra) x the early-game ease of the stage. */
export function enemyBudget(pt: PlayerTeam, n: number, kind: DynKind, stage: number, difficulty?: Difficulty): number {
  return pt.unitPower * n * (1 + DYNAMIC.budgetExtra[kind]) * (DYNAMIC.stageEase[stage] ?? 1) * difficultyParams(difficulty, stage).budgetMult;
}
/** One budget plan: per-unit power shares (the rare boosted unit first) and per-unit level caps (the player's highest level; the boosted unit highest + boostAbove). `roll` = a 0..99 draw. */
export function budgetPlan(pt: PlayerTeam, n: number, kind: DynKind, stage: number, roll: number, maxLevel = 100, difficulty?: Difficulty): { shares: number[]; caps: number[]; boosted: boolean } {
  const B = enemyBudget(pt, n, kind, stage, difficulty), boosted = n >= 2 && kind !== 'rival' && stage >= 2 && roll < DYNAMIC.boostPct;
  const cap = Math.min(maxLevel, pt.highest), b = B / n;
  if (!boosted) return { shares: Array(n).fill(b), caps: Array(n).fill(cap), boosted };
  const top = b * DYNAMIC.boostShare, rest = (B - top) / (n - 1);
  return { shares: [top, ...Array(n - 1).fill(rest)], caps: [Math.min(maxLevel, pt.highest + DYNAMIC.boostAbove), ...Array(n - 1).fill(cap)], boosted };
}

const minCache = new WeakMap<RunLevelsData, Map<number, number>>();
/** Minimum level at which a species may appear in an enemy party / wild offer (the level-based evo-gate, replaces `minStrength`): 1 for a base form; an evolved form = max(pre-evolution's minimum,
 *  its evolution level), or the row's `enemy_level` (data/design/evolution_enemy_levels.json; NON_LEVEL_EVO_LEVEL if a row has none) for non-level rows; the lowest over all rows that lead to it. Keyed by dex. */
export function minLevels(rl: RunLevelsData): Map<number, number> {
  let m = minCache.get(rl); if (m) return m;
  const dexes = new Set<number>(); for (const d of Object.values(rl.design)) if (d.dex !== undefined) dexes.add(d.dex);
  for (const r of rl.evolutions) { dexes.add(r.from); dexes.add(r.to); }
  const into = new Set(rl.evolutions.map(r => r.to));
  m = new Map<number, number>([...dexes].map(d => [d, into.has(d) ? Infinity : 1]));
  for (let it = 0; it < 8; it++) for (const r of rl.evolutions) {
    const from = m.get(r.from)!; if (from === Infinity) continue;
    const v = Math.max(from, r.kind === 'level' && r.level !== undefined ? r.level : (r.enemy_level ?? NON_LEVEL_EVO_LEVEL));
    if (v < m.get(r.to)!) m.set(r.to, v);
  }
  for (const [d, v] of m) if (v === Infinity) m.set(d, 1);   // cycles / unreachable: no restriction
  minCache.set(rl, m); return m;
}
const maxCache = new WeakMap<RunLevelsData, Map<number, number>>();
/** Level from which a species must have evolved: the lowest threshold over the evolution rows that start at it (a `level` row's level, or a non-level row's `enemy_level`, NON_LEVEL_EVO_LEVEL if none);
 *  Infinity for a final form. An enemy of level L fits the species when speciesMinLevel <= L < speciesMaxLevel: the unevolved form is never fielded at or above its evolution level. Keyed by dex. */
export function maxLevels(rl: RunLevelsData): Map<number, number> {
  let m = maxCache.get(rl); if (m) return m;
  m = new Map<number, number>();
  for (const r of rl.evolutions) { const v = r.kind === 'level' && r.level !== undefined ? r.level : (r.enemy_level ?? NON_LEVEL_EVO_LEVEL); m.set(r.from, Math.min(m.get(r.from) ?? Infinity, v)); }
  maxCache.set(rl, m); return m;
}
export const speciesMaxLevel = (rl: RunLevelsData, species: number): number => { const d = rl.design[species]?.dex; return d === undefined ? Infinity : (maxLevels(rl).get(d) ?? Infinity); };
/** The enemy-species rule of a levels run: the evolution stage that belongs to level L, and no baby Pokemon (mainline trainers never field babies). */
export const enemyFitsLevel = (rl: RunLevelsData, sp: { id: number; baby?: boolean }, L: number): boolean => !sp.baby && speciesMinLevel(rl, sp.id) <= L && L < speciesMaxLevel(rl, sp.id);
/** The species an enemy line has reached at level L: follows the first evolution row whose threshold <= L (level rows and non-level `enemy_level` rows), at most 3 steps (rival teams). */
export function enemyFormAt(rl: RunLevelsData, species: number, L: number): number {
  const idx = new Map(Object.values(rl.design).filter(d => d.dex !== undefined).map(d => [d.dex!, d.index]));
  let sp = species;
  for (let k = 0; k < 3; k++) {
    const dex = rl.design[sp]?.dex; if (dex === undefined) break;
    const row = rl.evolutions.filter(r => r.from === dex && (r.kind === 'level' && r.level !== undefined ? r.level : (r.enemy_level ?? NON_LEVEL_EVO_LEVEL)) <= L).sort((a, b) => (a.level ?? a.enemy_level ?? 99) - (b.level ?? b.enemy_level ?? 99))[0];
    const to = row ? idx.get(row.to) : undefined; if (to === undefined) break; sp = to;
  }
  return sp;
}
/** The level of a given species for a power share: the largest level <= cap and inside the species' stage range [min, max - 1] whose power fits `share` (the minimum level when even that overspends). */
export function levelWithin(rl: RunLevelsData, species: number, share: number, cap: number): number {
  const d = rl.design[species], lo = speciesMinLevel(rl, species), hi = Math.min(cap, speciesMaxLevel(rl, species) - 1);
  return d ? levelForPower(d, share, Math.max(lo, hi), lo) : Math.min(cap, Math.max(lo, 1));
}
export const speciesMinLevel = (rl: RunLevelsData, species: number): number => { const d = rl.design[species]?.dex; return d === undefined ? 1 : (minLevels(rl).get(d) ?? 1); };

export function levelsOf(data: RunData): RunLevelsData {
  if (!data.levels) throw new Error('a levels run needs RunData.levels (design species, learnsets, evolutions)');
  return data.levels;
}
export const cfgOf = (data: RunData): LevelsConfig => resolveLevelsConfig(levelsOf(data).cfg);

/** GOLD MULTIPLIER (cfg.goldMult, one scalar like xpMultiplier): a gold GAIN of a levels run, floor(n * goldMult), at least 1 for any positive gain; 0 / negative amounts pass through. No RNG; integer; applied once, at the point the amount is created. */
export const scaleGold = (cfg: Pick<LevelsConfig, 'goldMult'>, n: number): number => n > 0 ? Math.max(1, Math.floor(n * cfg.goldMult)) : n;
/** The same for a run: scaled in a levels run (with data), the raw amount in a ROM-rules run. */
export const runGold = (run: { levels?: boolean }, data: RunData, n: number): number => run.levels && data.levels ? scaleGold(cfgOf(data), n) : n;

/** Level fields of a fresh unit: level, its threshold xp, moves (the latest Gen V level-up moves, xp.ts initialMoves; no signature move), happiness 70. */
export function freshLevelFields(data: RunData, species: number, level: number): Pick<RunUnit, 'level' | 'xp' | 'moves' | 'happiness'> {
  const rl = levelsOf(data), dex = rl.design[species]?.dex;
  const own = (data.species[species] as { move?: number } | undefined)?.move ?? null;
  return { level, xp: level * level * level, moves: initialMoves(own, dex !== undefined ? rl.learnsets[dex] : undefined, level), happiness: 70 };
}

/** Level of a recruit [D]: wild picks come in 2 levels under the party's mean, reward Pokemon at the mean (at least 5); the party mean is the average level of the army. */
export function recruitLevel(run: Pick<RunState, 'army'>, kind: 'wild' | 'reward'): number {
  const n = run.army.length, mean = n ? run.army.reduce((a, u) => a + (u.level ?? START_LEVEL), 0) / n : START_LEVEL;
  return Math.max(5, Math.round(mean) - (kind === 'wild' ? 2 : 0));
}

export interface LevelUpSummary { uid: number; from: number; to: number; events: LevelUpEvent[] }
/**
 * XP after a won battle (slice B pot / split). Result fields the UI sends: `fielded` (uids that were on the field; default `fought`, default the whole army), `kills[]` of `{victimIndex, killerUid?, alive?}`
 * (victimIndex = index into the request's `enemy`; killerUid = player unit that landed the killing blow; alive = player uids alive at that KO, default fielded). Without `kills` every enemy counts as
 * defeated with no killing blow (the 30 % joins participation). Units are levelled (addXp), happiness +4 for the fielded, level evolutions are queued (battle END only). Returns the summaries
 * and evolutions; the caller stores them in run.pendingLevelUps / run.evolutions.
 */
export function awardBattleXp(run: RunState, data: RunData, req: BattleRequest, res: BattleResult, rng: Rng): { ups: LevelUpSummary[]; evos: PendingEvo[] } {
  const rl = levelsOf(data), cfg0 = cfgOf(data), cfg = run.difficulty && run.difficulty !== 'normal' ? { ...cfg0, xpMultiplier: cfg0.xpMultiplier * xpFactor(run.difficulty) } : cfg0, gd = { design: rl.design };
  const fielded = new Set(res.fielded ?? res.fought ?? run.army.map(u => u.uid));
  const kills = res.kills ?? req.enemy.map((_, i) => ({ victimIndex: i }));
  const totals = new Map<number, number>();
  for (const k of kills) {
    const en = req.enemy[k.victimIndex]; if (!en) continue;
    const design = rl.design[en.species]; if (!design) throw new Error('no design record for enemy species ' + en.species);
    const lvl = en.level ?? 1, pot = koPot(cfg, design, lvl, true), alive = new Set(k.alive ?? [...fielded]);
    const sharers = run.army.filter(u => fielded.has(u.uid) && alive.has(u.uid) && (u.level ?? START_LEVEL) < cfg.maxLevel).map(u => ({ uid: u.uid, level: u.level ?? START_LEVEL }));
    for (const [uid, x] of splitPot(cfg, pot, lvl, k.killerUid, sharers)) totals.set(uid, (totals.get(uid) ?? 0) + x);
  }
  const ups: LevelUpSummary[] = [], gained = new Set<number>();
  for (const u of run.army) {
    if (fielded.has(u.uid)) happinessAfterBattle(u, true);
    const x = totals.get(u.uid); if (!x) continue;
    const from = u.level ?? START_LEVEL, r = addXp(u as unknown as LevelProgress, x, { data: gd, learnsets: rl.learnsets, cfg: rl.cfg });
    if (r.gained) { gained.add(u.uid); ups.push({ uid: u.uid, from, to: u.level!, events: r.events }); }
  }
  const dexToIndex = new Map<number, number>(Object.values(rl.design).filter(d => d.dex !== undefined).map(d => [d.dex!, d.index]));
  const evos: PendingEvo[] = [];
  for (const u of run.army) {
    const dex = rl.design[u.species]?.dex; if (dex === undefined) continue;
    const e = evolutionsAtBattleEnd(u as unknown as LevelProgress, dex, rl.evolutions, { levelledUp: gained.has(u.uid), alive: true, rng, happinessAt: cfg.happinessEvolve });
    const to = e ? dexToIndex.get(e.to) : undefined;
    if (e && to !== undefined) evos.push({ uid: u.uid, from: u.species, to, why: [e.kind] });
  }
  return { ups, evos };
}
// ---------------------------------------------------------------- item evolutions from the bag (Gen V logic)
/** Gender of a new unit of `species`: the Gen V ratio (`SpeciesDesign.genderRate`, eighths female, -1 genderless, absent = 4) drawn by a fixed hash of the run seed and the unit id,
 *  so no run rng stream moves. */
export function rollGender(run: Pick<RunState, 'seed'>, data: RunData, species: number, uid: number): Gender {
  const rate = data.levels?.design[species]?.genderRate ?? 4;
  if (rate < 0) return 'genderless';
  return (mixSeed(run.seed, uid ^ 0x6e17de) >>> 0) % 8 < rate ? 'female' : 'male';
}
/** The unit's stored gender; a unit without one (a save from before genders) gets it derived by the same hash from its current species. */
export const unitGender = (run: Pick<RunState, 'seed'>, data: RunData, u: Pick<RunUnit, 'uid' | 'species' | 'gender'>): Gender => u.gender ?? rollGender(run, data, u.species, u.uid);
/** Item keys the bag holds: Item.dat indexes (numbers) and design ids ('link-cable', 'ice-stone'). */
const bagKeys = (run: Pick<RunState, 'items'>): (string | number)[] =>
  Object.entries(run.items).filter(([, n]) => n > 0).flatMap(([k]) => (Number.isNaN(Number(k)) ? [k] : [Number(k), k]));
/** Evolutions the unit can take NOW by using bag items (stone / item / gender stone / Link Cable): [{ to (species index), kind, rule }]. Level and happiness rows never appear here. */
export function itemEvolutionOptions(run: RunState, data: RunData, uid: number): { to: number; kind: LevelEvoRule['kind']; item?: string | number }[] {
  const u = run.army.find(x => x.uid === uid), rl = levelsOf(data); if (!u) return [];
  const dex = rl.design[u.species]?.dex; if (dex === undefined) return [];
  const toIndex = new Map<number, number>(Object.values(rl.design).filter(d => d.dex !== undefined).map(d => [d.dex!, d.index]));
  return itemEvolutionsFor(dex, rl.evolutions, bagKeys(run), unitGender(run, data, u)).flatMap(e => {
    const to = toIndex.get(e.to); const rule = rl.evolutions.find(r => r.from === dex && r.to === e.to);
    return to === undefined ? [] : [{ to, kind: e.kind, ...(rule?.item !== undefined ? { item: rule.item } : {}) }];
  });
}
/** After a unit of a levels run changed species (`from` = the old species index): learn / queue the new line's moves it could not have had (xp.ts offerEvolutionMoves). Needs no rng; a no-op without level data. */
export function offerEvolutionMovesFor(data: RunData, u: RunUnit, from: number): { learned: (string | number)[]; queued: (string | number)[] } {
  const rl = data.levels, nd = rl?.design[u.species]?.dex, od = rl?.design[from]?.dex;
  if (!rl || nd === undefined || u.level === undefined || !u.moves) return { learned: [], queued: [] };
  return offerEvolutionMoves(u as unknown as LevelProgress, rl.learnsets[nd], od !== undefined ? rl.learnsets[od] : undefined);
}
/** Use the bag items for the evolution into species index `to`: consumes the stone / item and / or the Link Cable (cable rows only), changes the species. Throws when the bag lacks them. */
export function useEvolutionItem(run: RunState, data: RunData, uid: number, to: number): void {
  const opt = itemEvolutionOptions(run, data, uid).find(o => o.to === to); if (!opt) throw new Error('no item evolution into ' + to + ' for unit ' + uid);
  const take = (k: string | number) => { const key = String(k); run.items[key]--; if (!run.items[key]) delete run.items[key]; };
  if (opt.kind === 'cable') take('link-cable');
  if (opt.kind !== 'cable' && opt.item !== undefined) take(opt.item);
  const eu = run.army.find(x => x.uid === uid)!, from = eu.species; eu.species = to; offerEvolutionMovesFor(data, eu, from);
}
export { MOVE_SLOTS };
export type { RunSpecies };
