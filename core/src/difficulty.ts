// DIFFICULTY (design choice, NOT ROM). Easy / Normal / Hard of a Levels run. NORMAL IS THE IDENTITY: it is today's game, every number below is neutral for it,
// so a Normal run is byte-identical to a run from before the selector existed (test difficulty.test.ts compares enemy teams over many seeds and stages).
// One notch table, one function `difficultyParams(d, stage)`; the enemy team calculator (run_levels.ts dynamicSize / enemyBudget / budgetPlan) and the XP payout (awardBattleXp) read it.
// No randomness here: the size bias reuses the top of the size draw the calculator already makes (no new draw, no new stream), so leader draws, the world route and rewards never depend on it.

export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard'];
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';
export const isDifficulty = (x: unknown): x is Difficulty => x === 'easy' || x === 'normal' || x === 'hard';

/** One notch (full effect, from Gym 4 on). */
export interface Notch {
  /** enemy power budget multiplier (all kinds, after the early stageEase) */
  budget: number;
  /** % of trainer battles in which the enemy fields one Pokemon fewer than the player (25 today) */
  smallerPct: number;
  /** % of battles in which the enemy fields ONE MORE than the player (never above 6; Gym / Elite stay under their ceiling unless lifted; the rival is never +1) */
  plusPct: number;
  /** % of Gym / Elite battles whose size ceiling (5) is lifted to 6 (the Champion is 6 already) */
  liftPct: number;
  /** factor on LevelsConfig.xpMultiplier: a harder enemy pays a bigger XP pot (it sits at a higher level), so Hard pays less to keep the level curve on today's pacing */
  xp: number;
}
/** Measured notches. The ONE table to tune. */
export const NOTCHES: Record<Difficulty, Notch> = {
  easy: { budget: 0.80, smallerPct: 50, plusPct: 0, liftPct: 0, xp: 1.15 },
  normal: { budget: 1, smallerPct: 25, plusPct: 0, liftPct: 0, xp: 1 },
  hard: { budget: 1.20, smallerPct: 0, plusPct: 30, liftPct: 100, xp: 0.85 },
};
/** The ramp: stages before Gym 4 (stage 3) get only this share of the budget / size effects, and no ceiling lift (the first three Gym segments stay forgiving). */
export const RAMP = { from: 3, early: 0.5 } as const;
export const rampShare = (stage: number): number => (stage >= RAMP.from ? 1 : RAMP.early);

export interface DifficultyParams { budgetMult: number; smallerPct: number; plusPct: number; liftPct: number }
/** The effective numbers at a stage. Normal returns exactly 1 / 25 / 0 / 0 at every stage. */
export function difficultyParams(d: Difficulty | undefined, stage: number): DifficultyParams {
  const n = NOTCHES[d ?? DEFAULT_DIFFICULTY] ?? NOTCHES.normal, N = NOTCHES.normal, sh = rampShare(stage);
  return {
    budgetMult: 1 + (n.budget - N.budget) * sh,
    smallerPct: Math.round(N.smallerPct - (N.smallerPct - n.smallerPct) * sh),
    plusPct: Math.round(n.plusPct * sh),
    liftPct: sh === 1 ? n.liftPct : 0,
  };
}
/** Factor on `xpMultiplier` of a run's difficulty (1 on Normal). */
export const xpFactor = (d: Difficulty | undefined): number => (NOTCHES[d ?? DEFAULT_DIFFICULTY] ?? NOTCHES.normal).xp;
