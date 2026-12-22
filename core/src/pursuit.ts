// DESIGN Pursuit stance (levels rules, design choice, NOT ROM). It replaces Gen V's "hits a target that is switching out, before it
// Leaves, at double power" (80): the grid has no switching, so the same idea is a reaction to FLEEING.
// Reuse check: the ROM has no reaction attack in its movement code (the move step, only sets the cell); the nearest ROM thing is the Counter-style reflect, which is damage-driven.
// The dash it reuses is the design `dash` (attack.ts dashWalk / attackOrigin) and the strike is an ordinary performAttack (battle.ts), so heights, blockers and hazards behave as for any dash.
//
// Rules (one paragraph per question):
//  * Stance: using the move sets `Unit.pursuit` INSTEAD of attacking (the user's action is the stance; no target needed, any facing). It lasts until the user's army next starts its phase (clearStances), is consumed by ONE strike,
// And is simply wasted when nobody flees. A KO of the user removes it with the unit; a forced displacement of the user (push, pull, swap, teleport) cancels it at the next trigger check (it was set for that cell).
// A user that cannot act (asleep, frozen, flinched, paralysed-out) does not strike; the stance stays up.
//  * Reach (zone): the cells the move could hit this phase from the stance cell INCLUDING its gap-closing dash: the shape from the stance cell and from every cell of the straight dash walk (dashWalk, up to the move's dash
// Cells, along each of the 4 facings; a rooted / held user has no dash). An enemy "leaves reach" when it declares a `move` action whose start cell is in the zone and whose final cell (after any ice slide) is not.
// Multi-step movement is one action: only its start and final cell count. Only enemy movement counts (an ally never triggers it). Only the `move` action counts (not a push, a dash, a teleport or a charge).
//  * Interrupt: the strike happens when the enemy DECLARES the move, BEFORE it leaves its cell: the user turns to the first facing (0..3) from which the real attack (attackOrigin + targetsFrom) holds that enemy, dashes
// To the attack origin and hits it at DOUBLE the authored power (damage.ts powerOverride x2) with every other property of the move unchanged. If the enemy survives, its move then goes on: when the strike changed the
// Board so that the declared destination is no longer reachable, the enemy stays where it is and its move is lost (`pursuitBlocked`).
//  * If the user cannot reach it (no facing works: the dash path is blocked, a height step is too tall) the stance stays up for the next enemy that tries to leave.
//  * Several users: stances are independent and resolve in unit-speed order (fastest first, unit id on a tie), each against the board as it is when its turn comes; a strike that KOs the enemy ends the interrupt.
//  * Rooted enemies cannot move, so they cannot flee (nothing to react to). The AI never chooses the move (moveUsable); AI units that hold a stance (a scripted state) trigger like any other.
import type { BattleEvent, BattleState, Dir, MoveFx, Pos, Unit } from './types.ts';
import { unitById, withMoveId } from './grid.ts';
import { attackCellsRaw, attackOrigin, dashSpec, dashWalk, targetsFrom } from './attack.ts';
import { levelSpeedOf } from './damage.ts';
import { canCommand } from './status.ts';

type Emit = (e: BattleEvent) => void;

/** Parse the `pursuit` marker (a damaging move; the stance replaces the attack). */
export function pursuitOfEntry(e: any, fx: MoveFx): boolean {
  if (e.kind !== 'pursuit') return false;
  fx.pursuit = true;
  return true;
}

/** The user used its Pursuit move as an action: set the stance (replaces an older one). */
export function setStance(u: Unit, moveId: number, emit: Emit): void {
  u.pursuit = { move: moveId, x: u.x, y: u.y };
  emit({ type: 'pursuitSet', unit: u.id, move: moveId });
}

/** The user's army starts its phase: a stance that was never used is wasted. */
export function clearStances(s: BattleState, side: number, emit: Emit): void {
  for (const u of s.units) if (u.side === side && u.pursuit) { const m = u.pursuit.move; delete u.pursuit; emit({ type: 'pursuitEnded', unit: u.id, move: m, reason: 'wasted' }); }
}

const key = (s: BattleState, x: number, y: number): number => y * s.map.w + x;

/** The cells `z` could hit with its stance move from where it stands, dash included (see the header). */
export function pursuitZone(s: BattleState, z: Unit, moveId: number): Set<number> {
  const out = new Set<number>();
  withMoveId(z, moveId, () => {
    const d = dashSpec(s, z), n = d && !d.after ? d.cells : 0;
    for (let dir = 0; dir < 4; dir++) {
      const origins: Pos[] = [{ x: z.x, y: z.y }, ...(n > 0 ? dashWalk(s, z, z.x, z.y, dir as Dir, n) : [])];
      for (const o of origins) for (const c of attackCellsRaw(s, z, o.x, o.y, dir as Dir)) out.add(key(s, c.x, c.y));
    }
  });
  return out;
}

/** The first facing from which the real attack of `z` (its stance move) holds `target`, or -1. */
export function strikeFacing(s: BattleState, z: Unit, moveId: number, target: Unit): number {
  return withMoveId(z, moveId, () => {
    for (let dir = 0; dir < 4; dir++) {
      const o = attackOrigin(s, z, z.x, z.y, dir as Dir);
      if (targetsFrom(s, z, o.x, o.y, dir as Dir).indexOf(target.id) >= 0) return dir;
    }
    return -1;
  });
}

/** The enemy `mover` declared a move from `from` to `to` (its final cell). Every stance of an enemy army that sees it leave reach strikes first (see the header). `strike(z, dir, target)` performs the
 * Interrupting attack (battle.ts). Returns false when the mover no longer exists. */
export function pursuitInterrupt(s: BattleState, mover: Unit, from: Pos, to: Pos, strike: (z: Unit, dir: Dir, target: Unit) => void, emit: Emit): boolean {
  const holders = s.units.filter((z) => z.pursuit && z.side !== mover.side && z.hp > 0);
  if (!holders.length) return true;
  const speed = new Map(holders.map((z) => [z.id, levelSpeedOf(s, z)]));
  holders.sort((a, b) => (speed.get(b.id) as number) - (speed.get(a.id) as number) || a.id - b.id);
  for (const h of holders) {
    const z = unitById(s, h.id), m = unitById(s, mover.id);
    if (!m) return false;
    if (!z || !z.pursuit || z.hp <= 0) continue;
    if (z.x !== z.pursuit.x || z.y !== z.pursuit.y) { const mv = z.pursuit.move; delete z.pursuit; emit({ type: 'pursuitEnded', unit: z.id, move: mv, reason: 'displaced' }); continue; }
    if (!canCommand(s, z)) continue;
    const zone = pursuitZone(s, z, z.pursuit.move);
    if (!zone.has(key(s, from.x, from.y)) || zone.has(key(s, to.x, to.y))) continue;
    const dir = strikeFacing(s, z, z.pursuit.move, m);
    if (dir < 0) continue;   // out of reach after all: the stance stays up for the next one that tries to leave
    strike(z, dir as Dir, m);
    if (!unitById(s, mover.id)) return false;
  }
  return true;
}
