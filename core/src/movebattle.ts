// MOVE PER BATTLE (DESIGN CHOICE, NOT ROM). LEVEL RULES only: the ROM gives every species a fixed Move (Pokemon.mov, 2..4). Under Rules.levels each unit's base Move comes
// from the CURRENT Speed (damage.ts levelSpeedOf: level stat x stat stage x paralysis ..., the one Speed the core uses for Gyro Ball / flinch order) of every unit present, BOTH sides pooled:
//   3+ units  rule C: Jenks natural breaks of the sorted speeds into 3 contiguous classes (slowest = Move 2, middle = 3, fastest = 4), cost = within-class variance share + 0.5 (mean Move - 3)^2
//             + 1 per cut between speeds within 10% (a cut between EQUAL speeds is illegal), first minimum wins (no RNG);
//   2 units   rule A, step 1.5: the faster is 4 and the slower 2 when speed ratio >= 1.5, else both 3;
//   1 unit    3.
// RECALCULATED whenever a Speed changes (moveRecalc, end of every step and of every phase): + changes apply at once, - changes wait (Unit.movePend) for the END of the round of the side whose action / phase
// caused the Speed change (moveApply), so a buff on one unit that pushes a teammate down a band does not cost the teammate Move that turn, while a unit slowed by the enemy has the penalty on its own turn.
// MoveBands is the class thresholds of one pooled ranking: Move = speed < cut2 ? 2 : speed < cut4 ? 3 : 4; BattleState.moveRev reverses the classes (Trick Room hook: 6 - Move). The existing Unit.moveMod
// (abilities, +/-) stacks on top and movement.ts moveStat clamps to 1..6 as before. All integer arithmetic on small integers: deterministic.
import type { BattleState, Unit } from './types.ts';
import { levelSpeedsOf } from './damage.ts';
export const MOVE_TIE = 1.10;      // speeds within 10% never get split (soft, a cost of 1)
export const MOVE_STEP2 = 1.5;     // 2 units: ratio at which the pair splits 2 / 4 (rule A, step 1.5)
const NONE = 1e9;

export interface MoveBands { cut2: number; cut4: number }

/** The thresholds for the pooled speeds of a battle (any order). */
export function moveBands(speeds: readonly number[]): MoveBands {
  const n = speeds.length;
  if (n <= 1) return { cut2: 0, cut4: NONE };
  const v = speeds.slice().sort((a, b) => a - b);
  if (n === 2) { const lo = v[0], hi = v[1]; return { cut2: Math.floor((2 * hi) / 3) + 1, cut4: Math.ceil((3 * lo) / 2) }; }   // slower is 2 iff 3 lo <= 2 hi; faster is 4 iff 2 hi >= 3 lo (ratio 1.5)
  const ss = (a: number, b: number): number => { let m = 0; for (let i = a; i < b; i++) m += v[i]; m = b > a ? m / (b - a) : 0; let t = 0; for (let i = a; i < b; i++) t += (v[i] - m) * (v[i] - m); return t; };
  const tot = ss(0, n) || 1, legal = (c: number): boolean => c <= 0 || c >= n || v[c] > v[c - 1];
  let best = Infinity, b1 = 0, b2 = 0;
  for (let c1 = 0; c1 <= n; c1++) {
    if (!legal(c1)) continue;
    for (let c2 = c1; c2 <= n; c2++) {
      if (!legal(c2)) continue;
      const m = (2 * c1 + 3 * (c2 - c1) + 4 * (n - c2)) / n;
      const cost = (ss(0, c1) + ss(c1, c2) + ss(c2, n)) / tot + 0.5 * (m - 3) * (m - 3)
        + (c1 > 0 && c1 < n && v[c1] < v[c1 - 1] * MOVE_TIE ? 1 : 0) + (c2 > 0 && c2 < n && c2 !== c1 && v[c2] < v[c2 - 1] * MOVE_TIE ? 1 : 0);
      if (cost < best) { best = cost; b1 = c1; b2 = c2; }
    }
  }
  return { cut2: b1 < n ? v[b1] : v[n - 1] + 1, cut4: b2 < n ? v[b2] : v[n - 1] + 1 };
}

/** The base Move (2..4) of a Speed stat under stored thresholds. */
export const moveForSpeed = (speed: number, b: MoveBands): number => (speed < b.cut2 ? 2 : speed < b.cut4 ? 3 : 4);

/** Pooled Move of each unit in `groups` (arrays of Speed stats, e.g. [yourSpeeds, enemySpeeds]) for UI previews: the same call newBattle makes. Returns one array per group. */
export function battleMoves(groups: readonly (readonly number[])[]): number[][] {
  const b = moveBands(groups.flat());
  return groups.map((g) => g.map((s) => moveForSpeed(s, b)));
}

/** The Move of a Speed under `b`, honouring the reverse flag (Trick Room hook): reversed, the slowest class gets 4 and the fastest 2. */
const classMove = (speed: number, b: MoveBands, rev: boolean): number => { const m = moveForSpeed(speed, b); return rev ? 6 - m : m; };

/** Pool the CURRENT Speed of every living unit and give each its Move class. Stores the thresholds on the state. Returns the target Move per unit (state order). */
function poolTargets(s: BattleState, speeds: readonly number[]): number[] {
  const b = moveBands(speeds), rev = !!s.moveRev;
  s.moveCut2 = b.cut2; s.moveCut4 = b.cut4;
  return speeds.map((sp) => classMove(sp, b, rev));
}

/** newBattle: set every unit's base Move straight from the pooled current Speed (nothing pending). */
export function moveInit(s: BattleState): void {
  const sp = levelSpeedsOf(s, s.units), t = poolTargets(s, sp);
  s.units.forEach((u, i) => { u.moveBase = t[i]; u.moveSpd = sp[i]; delete u.movePend; });
}

/**
 * Recalculate the Move after a possible Speed change; `cause` = the side whose action / phase is running (s.side). Does nothing when no living unit's Speed differs from the one last pooled (a faint alone
 * changes nothing; the next Speed change pools the units still alive). `force` repeats it anyway (the reverse flag changed). Per unit: target > base -> the base rises NOW and any pending drop is cancelled;
 * target < base -> the drop is stored (Unit.movePend, keeping the side that first caused it) until moveApply of that side; target = base -> any pending drop is cancelled.
 */
export function moveRecalc(s: BattleState, cause: number, force = false): void {
  const us = s.units, sp = levelSpeedsOf(s, us);
  if (!force) { let same = true; for (let i = 0; i < us.length; i++) if (us[i].moveBase === undefined || us[i].moveSpd !== sp[i]) { same = false; break; } if (same) return; }
  const t = poolTargets(s, sp);
  for (let i = 0; i < us.length; i++) {
    const u = us[i], base = u.moveBase ?? 3;
    u.moveSpd = sp[i];
    if (t[i] > base || u.moveBase === undefined) { u.moveBase = t[i]; delete u.movePend; }
    else if (t[i] < base) u.movePend = { to: t[i], by: u.movePend ? u.movePend.by : cause };
    else delete u.movePend;
  }
}

/** The end of the round of side `side`: its pending Move drops land (the target was re-evaluated by the last recalculation; a drop that is no longer below the base was already cancelled). */
export function moveApply(s: BattleState, side: number): void {
  for (const u of s.units) if (u.movePend && u.movePend.by === side) { if (u.movePend.to < (u.moveBase ?? 3)) u.moveBase = u.movePend.to; delete u.movePend; }
}

/** Turn the reversed ranking on / off (Trick Room hook) and recalculate at once (the rises are immediate, the drops wait like any other drop). */
export function setMoveReverse(s: BattleState, on: boolean, cause: number): void {
  if (!s.rules.levels || !!s.moveRev === on) return;
  if (on) s.moveRev = true; else delete s.moveRev;
  moveRecalc(s, cause, true);
}

/** UI: the Move a unit will have once its pending drop lands (the unit's own moveMod bonus included by the caller), or undefined. */
export const movePending = (u: Unit): number | undefined => (u.movePend && u.movePend.to < (u.moveBase ?? 3) ? u.movePend.to : undefined);
