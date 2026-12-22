// Single-player growth model: ONE tunable config for everything that scales with progress (enemy curve, starting strength, Link / stat gains per node type
// And per stage, expediting bonuses outside battles, recruit strength, gold). Labels: [C] ROM rule, [G] design value.
// ROM base: after a battle the Link points are clamped to the pair cap (postBattleLinkPoints); the in-battle gain amounts and stat growth are not modelled,
// So the base gains below are ours and the multipliers expedite the run (the ROM campaign takes hours).
import { DEFAULT_GRADE } from './stats.ts';
export type GainKind = 'trainer' | 'boss' | 'event' | 'reward' | 'item';
export const GROWTH = {
  /** Enemy unit strength target per stage (speciesStrength at the unit's Link, bonus 15): Gym g = gymBase + gymStep * g; Elite 1..4; Champion. Trainer / boss scale it. */
  enemy: { gymBase: 280, gymStep: 28, elite: [560, 590, 620, 650], champion: 700, trainerScale: 0.85, bossScale: 1.10,
    /** Opening ramp of Gym 1's segment [G]: enemy unit strength as a fraction of the starter start target (constants of the starter's start target, no player input),
     * By trainer number in the segment (the last value repeats), and for the Gym 1 leader (`gym`, replaces bossScale there). Starts below the player (~0.9) and reaches parity
     * At the leader; from Gym 2 the curve above applies. */
    early: { trainer: [0.90, 1.25], gym: 1.55 } },  /** Army size [G, design choice, not ROM]: a SET curve, never reactive to the player's army. `trainer` = by TRAINER number of the run (0 = first trainer fight: 1, 2, 2, 3, 3, 4), then `trainerStage` by
   * Stage index (Gym 4..8: 4, 4, 5, 5, 6). `gym` = Gym leaders Gym 1..6: 3, 3, 4, 4, 5, 5. From stage `fullFrom` (6 = Gym 7) every boss, Elite Four and Champion fields 6. */
  army: { trainer: [1, 2, 2, 3, 3, 4], trainerStage: [4, 4, 4, 4, 4, 5, 5, 6], gym: [3, 3, 4, 4, 5, 5], fullFrom: 6 },
  /** Pacing [G]: the 3 encounter nodes before each Gym leader (`layout`; 'choice' is filled from `choices` by Gym number: wild / shop / event, with shop and event in a seeded order per run, so
   * A wild pick comes every 2nd segment and a shop and an event every 4th). The Elite stretch is five battles in a row (Elite 1..4, Champion: boss only, no other Routes), so the last stop is `preElite`: Routes added before the Gym 8 leader. */
  pacing: { layout: ['trainer', 'choice', 'trainer'] as ('trainer' | 'choice')[], choices: ['wild', 'shop', 'wild', 'event'] as ('wild' | 'shop' | 'event')[], preElite: ['shop'] as 'shop'[] },
  /** Wild pick [G]: a species' weight is its catch_rate (Pokemon.dat 0x0b, 0..255); `rarityFloor` = minimum weight of any catchable species (0 = off: weight = catch_rate), so rare Pokemon are not almost never offered. */
  wild: { rarityFloor: 0 },
  /** Starting strength of the starter = startFrac * (the first Gym's enemy target). The starting Link is derived from it (never the pair max): this also balances every species. */
  start: { frac: 0.42, minLink: 1, /** a starter's own move needs at least this power (0 = no damage: Abra's Teleport) */ minPower: 15 },
  /** Base Link steps per source (a step = one point of Link %, applied through the ROM clamp to the pair's max Link). */
  link: { trainer: 3, boss: 5, event: 8, reward: 8, item: 0 },
  /** Per node-type multiplier on the Link gain. */
  nodeMult: { trainer: 1, boss: 1.5, event: 1.5, reward: 1.5, item: 1 } as Record<GainKind, number>,
  /** Per-stage multiplier (13 stages: Gym 1..8, Elite 1..4, Champion) on every gain: more per step early to keep up with a steep enemy curve. */
  stageMult: [1.7, 0.5, 0.55, 0.45, 0.45, 0.4, 0.75, 1, 1.5, 1.8, 1.8, 1.8, 1.8] as number[],
  /** Link steps of consumable Link items by Item.cat_c (14 Harmony flutes, 15 item 27 items) times the stage multiplier. */
  itemLink: { 14: 12, 15: 8 } as Record<number, number>,
  /** Stat growth: +bonus points on all four stats per fought unit (boss win / trainer win), times the stage multiplier, capped at `cap` (5-bit field [G]). */
  stat: { trainer: 0, boss: 1, cap: 31 },
  /** Strength of recruits as a fraction of the stage's trainer-scaled enemy target: wild pick / reward Pokemon. */
  recruit: { wildFrac: 0.65, rewardFrac: 0.75, minLink: 30 },
  /** Gold. Trainer win spans [min, max] growing with progress; bosses pay a fixed sum. */
  money: { trainerMin: 300, trainerMax: 1500, gym: 2000, elite: 2500, champion: 3000, rewardBase: 400, rewardPerStage: 100 },
  grade: DEFAULT_GRADE,
  /** Pass band for the average-player check: mean player unit strength / mean boss unit strength must stay within [lo, hi] at every boss. */
  band: { lo: 0.72, hi: 1.45 },
};
export type GrowthConfig = typeof GROWTH;

export const enemyTargetOf = (g: GrowthConfig, stage: number): number =>
  stage < 8 ? g.enemy.gymBase + g.enemy.gymStep * (stage + 1) : stage < 12 ? g.enemy.elite[stage - 8] : g.enemy.champion;
/** Scaled Link steps for a source at a stage: round(base * node multiplier * stage multiplier), at least 1 for a positive base. */
export function linkGain(g: GrowthConfig, kind: GainKind, stage: number): number {
  const b = g.link[kind]; if (b <= 0) return 0;
  return Math.max(1, Math.round(b * g.nodeMult[kind] * g.stageMult[Math.min(stage, g.stageMult.length - 1)]));
}
export function statGain(g: GrowthConfig, boss: boolean, stage: number): number {
  const b = boss ? g.stat.boss : g.stat.trainer; if (b <= 0) return 0;
  return Math.max(1, Math.round(b * g.stageMult[Math.min(stage, g.stageMult.length - 1)]));
}
