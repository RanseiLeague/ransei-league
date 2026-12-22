// DESIGN repositioning moves (levels rules, design choice, NOT ROM): PRIORITY analogue, SCATTER (forced switch / Teleport) and SWAP PLACES (Ally Switch / Baton Pass).
// Reuse check: the ROM has Teleport (move 0x4E, teleport.ts: random free cell, user only) and the Volt Switch partner swap / push cells (attack.ts); it has NO speed-based order (each unit acts once per phase in
// the order the player chooses) and no switching. Priority therefore means "act before the reply": a `priority` attack is made first and the unit may still MOVE afterwards (normally move comes first, and an attack ends the unit's
// move step). Scatter reuses the Teleport candidate list (teleportCandidates) limited to a radius; every draw goes through the battle rng, one per scatter.
import type { BattleEvent, BattleState, MoveDef, MoveFx, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { teleportCandidates } from './teleport.ts';
import { reachableCells } from './movement.ts';
import { releaseTrap } from './fxstate.ts';
import { onLanded } from './gimmicks.ts';
import { unitById } from './grid.ts';

type Emit = (e: BattleEvent) => void;
const isInt = (n: unknown, a: number, b: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= a && n <= b;
const manhattan = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** Has `t` not acted yet this round (its own phase comes later in the round, or it is the running army and has not acted)? The same Gen V 'has not moved yet' test as the flinch rule (status.ts applyFlinch). */
export const notActedYet = (s: BattleState, t: Unit): boolean => (t.side === s.side ? !t.hasActed : s.rules.turnOrder.indexOf(t.side) > s.orderIdx);
/** Sucker Punch target test (Gen V: the target is about to attack): it has not acted yet this round and knows a damaging move. */
export const suckerTarget = (s: BattleState, t: Unit): boolean => t.hp > 0 && notActedYet(s, t) && !!t.moves && t.moves.some((m) => m !== null && (s.data.moves[m]?.power ?? 0) > 0);

/** Parse `priority`, `scatter`, `swap_places` entries into `fx`. */
export function repoOfEntry(e: any, fx: MoveFx): boolean {
  if (e.kind === 'priority') {
    const last = e.last === true;
    if ((e.after_move === undefined || isInt(e.after_move, last ? 0 : 1, 4)) && (e.last === undefined || typeof e.last === 'boolean')) fx.priority = { afterMove: last ? (e.after_move ?? 0) : (e.after_move ?? 2), last };
    return true;
  }
  if (e.kind === 'first_attack') { fx.firstAttack = true; return true; }   // Fake Out: only the user's first attack of the battle (battle.ts performAttack, locks.ts firstAttackSpent)
  if (e.kind === 'unmoved_only') { fx.unmovedOnly = true; return true; }   // Focus Punch: only while the unit has not moved this phase (locks.ts moveLockReason 'moved')
  if (e.kind === 'last_resort') { fx.lastResort = true; return true; }   // Last Resort: after every other known move was used (locks.ts moveLockReason 'last_resort')
  if (e.kind === 'sucker') { fx.sucker = true; return true; }   // Sucker Punch (battle.ts performAttack, locks.ts moveUsable)
  if (e.kind === 'quash') { fx.quash = true; return true; }   // Quash (fxmore.ts enemyFx)
  if (e.kind === 'scatter') {
    if ((e.target === 'user' || e.target === 'enemy') && (e.radius === undefined || isInt(e.radius, 1, 8))) fx.scatter = { radius: e.radius ?? 3, target: e.target };
    return true;
  }
  if (e.kind === 'swap_places') {
    if (e.pass_stages === undefined || typeof e.pass_stages === 'boolean') fx.swap = { passStages: e.pass_stages === true };
    return true;
  }
  return false;
}

/** Move `t` to a random free cell within `fx.scatter.radius` (Manhattan) of where it stands (one rng draw; the Teleport candidate rules). `by` = the unit whose move did it. Arrival effects run for another unit at once
 *  (the user's own arrival runs at its action end). Returns false (`moveFailed` no_room) when no cell qualifies. */
export function scatterUnit(s: BattleState, by: Unit, t: Unit, mv: MoveDef, rng: Rng, emit: Emit): boolean {
  const sc = mv.fx && mv.fx.scatter;
  if (!sc || t.hp <= 0) return false;
  const list = teleportCandidates(s).filter((c) => manhattan(c, t) <= sc.radius);
  if (!list.length) { emit({ type: 'moveFailed', unit: by.id, move: mv.id, reason: 'no_room' }); return false; }
  const to = list[randInt(rng, list.length)];
  const from = { x: t.x, y: t.y };
  t.x = to.x; t.y = to.y;
  if (t.trap) releaseTrap(t, 'displaced', emit);
  emit({ type: 'scattered', unit: t.id, by: by.id, move: mv.id, from, to: { ...to } });
  if (t.id !== by.id && unitById(s, t.id)) onLanded(s, t, rng, emit);
  return true;
}

/** Swap places: the user and the nearest ally among `ids` (the units in the shape; ties by id) exchange cells. `passStages`: the ally takes the user's stat stages and the user's are reset. */
export function swapPlaces(s: BattleState, u: Unit, mv: MoveDef, ids: number[], rng: Rng, emit: Emit): boolean {
  const sw = mv.fx && mv.fx.swap;
  if (!sw) return false;
  const allies = ids.map((i) => unitById(s, i)).filter((t): t is Unit => !!t && t.side === u.side && t.id !== u.id && t.hp > 0);
  if (!allies.length) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'no_target' }); return false; }
  const a = allies.reduce((p, q) => (manhattan(q, u) < manhattan(p, u) || (manhattan(q, u) === manhattan(p, u) && q.id < p.id) ? q : p));
  const ux = u.x, uy = u.y;
  u.x = a.x; u.y = a.y; a.x = ux; a.y = uy;
  if (u.trap) releaseTrap(u, 'displaced', emit);
  if (a.trap) releaseTrap(a, 'displaced', emit);
  if (sw.passStages) { a.stg = { ...(u.stg ?? {}) }; u.stg = {}; }
  emit({ type: 'swapped', unit: u.id, with: a.id, move: mv.id, passed: sw.passStages });
  onLanded(s, a, rng, emit);
  return true;
}

/** The cells the unit may still walk to after a priority attack (cost <= afterMove). */
export function afterMoveCells(s: BattleState, u: Unit): { x: number; y: number; cost: number }[] {
  const n = u.afterMove ?? 0;
  return n > 0 ? reachableCells(s, u.id).filter((c) => c.cost <= n) : [];
}

/** AI: the retreat cell after a priority attack: the allowed cell farthest from the nearest enemy when that beats staying (ties: first in cell order). null = stay. */
export function afterMoveChoice(s: BattleState, u: Unit): { x: number; y: number } | null {
  const foes = s.units.filter((e) => e.side !== u.side);
  if (!foes.length) return null;
  const near = (x: number, y: number): number => Math.min(...foes.map((e) => manhattan(e, { x, y })));
  let best: { x: number; y: number } | null = null, bd = near(u.x, u.y);
  for (const c of afterMoveCells(s, u)) { if (c.x === u.x && c.y === u.y) continue; const d = near(c.x, c.y); if (d > bd) { bd = d; best = { x: c.x, y: c.y }; } }
  return best;
}
