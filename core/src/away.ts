// TYPE A TWO-TURN MOVES: "leave the arena" (Fly, Bounce, Shadow Force, Dig, Dive, Sky Drop). Design choice, not ROM; user 2026-12-05 (questions Q1..Q12 answered in).
// Use turn: the attack action with an `away` move picks the nearest enemy in the shape as the target, the user leaves the board (BattleState.away, NOT in `units`: untargetable, no area / hazard / weather /
// status ticks, no AI threat), its action is spent. Its own next phase (status.ts startPhase -> resolveAway): it lands on the nearest free cell to the target and performs the normal attack from there.
// Reuse check: the ROM has only a one-action jump with a landing cell (chargeLanding) and an "away from the board" flag (+0xC bit 0, Unit.noStatusKill) that core never sets: the two-phase
// state and the landing search are new.
import type { BattleState, Unit, Dir, Pos, AwayEntry, MoveDef } from './types.ts';
import { DX, DY, inBounds, cellAt, unitAt, unitById, withMoveId } from './grid.ts';
import { canEnd } from './movement.ts';
import { targetsFrom } from './attack.ts';
import { cellScore } from './cellrun.ts';

type Emit = (e: any) => void;
const man = (a: Pos, b: Pos): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** The units that stand on the board plus the ones that are away (victory checks, Q12: the battle waits for an away unit). */
export const sideHasAway = (s: BattleState, side: number): boolean => !!s.away && s.away.some((a) => a.unit.side === side || (a.carried && a.carried.side === side));
export const isAway = (s: BattleState, id: number): boolean => !!s.away && s.away.some((a) => a.unit.id === id || (a.carried && a.carried.id === id));

/** Direction of the dominant axis from `a` to `b` (south on a tie of zero length). */
export function dirToward(a: Pos, b: Pos): Dir {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) > Math.abs(dy)) return (dx > 0 ? 1 : 3) as Dir;
  return (dy < 0 ? 0 : 2) as Dir;
}

/** Nearest free cell to `target` that `u` can stand on: rings of growing Manhattan distance (4-neighbours first). "Legal" = in bounds, no unit (ally, enemy or an earlier returner of the same phase), `canEnd`
 *  (walls, void, water / lava the unit may not enter are out). Within one ring: a cell without a harmful cell effect (hazard / pool / hail / sand that would hurt this unit, `cellScore` < 0) first, then nearest to `origin`
 *  (Q11 A), then row, then column. No rng. Landing is not a step: arrival hazards (spikes, stealth rock...) do not fire, pools tick at the phase end as for any unit standing there. */
export function landingCell(s: BattleState, u: Unit, target: Pos, origin: Pos): Pos | null {
  const w = s.map.w, h = s.map.h;
  for (let d = 1; d <= w + h; d++) {
    const ring: Pos[] = [];
    for (let dy = -d; dy <= d; dy++) {
      const dx = d - Math.abs(dy);
      for (const x of dx === 0 ? [target.x] : [target.x - dx, target.x + dx]) {
        const y = target.y + dy;
        if (!inBounds(s, x, y) || unitAt(s, x, y) || !canEnd(s, u, cellAt(s, x, y))) continue;
        ring.push({ x, y });
      }
    }
    if (ring.length) { const away = { ...u, x: -1, y: -1 } as Unit, hz = (c: Pos): number => (cellScore(s, away, c.x, c.y) < 0 ? 1 : 0); ring.sort((p, q) => hz(p) - hz(q) || man(p, origin) - man(q, origin) || p.y - q.y || p.x - q.x); return ring[0]; }
  }
  return null;
}

/** Last resort when no legal cell exists anywhere (cannot happen on a real map): the nearest in-bounds cell with no unit on it, whatever the terrain, so the unit is never lost. null only when the board is full. */
export function looseCell(s: BattleState, target: Pos, origin: Pos): Pos | null {
  let best: Pos | null = null;
  for (let y = 0; y < s.map.h; y++) for (let x = 0; x < s.map.w; x++) {
    if (unitAt(s, x, y)) continue;
    if (!best || man({ x, y }, target) < man(best, target) || (man({ x, y }, target) === man(best, target) && man({ x, y }, origin) < man(best, origin))) best = { x, y };
  }
  return best;
}
/** The landing cell with the fallbacks: legal cell, else any free cell (looseCell), else null (the caller keeps the unit away). */
const landOrLoose = (s: BattleState, u: Unit, target: Pos, origin: Pos): Pos | null => landingCell(s, u, target, origin) ?? looseCell(s, target, origin);

/** Use turn: pick the target (the nearest enemy of the user in the shape from the user's cell, ties: lowest id) and leave. Returns false when the move cannot start (Sky Drop immunity): the caller then lets the action fail. */
export function startAway(s: BattleState, u: Unit, mv: MoveDef, dir: Dir, emit: Emit): 'left' | 'immune' | 'notarget' {
  const hits = targetsFrom(s, u, u.x, u.y, dir).map((id) => unitById(s, id)).filter((t): t is Unit => !!t && t.side !== u.side && t.hp > 0);
  if (!hits.length) return 'notarget';
  hits.sort((a, b) => man(a, u) - man(b, u) || a.id - b.id);
  const t = hits[0], fx = mv.fx!.away!;
  // Sky Drop (Gen V, Bulbapedia Sky_Drop_(move)): a Flying target IS lifted (cannot act meanwhile) but takes no damage from the drop (damage.ts buildDamageCtx); the 200 kg limit is Gen VI / VII, not Gen V
  const entry: AwayEntry = { unit: u, move: mv.id, ...(fx.hide ? { hide: fx.hide } : {}), target: t.id, targetSide: t.side, origin: { x: u.x, y: u.y }, dir };
  s.units = s.units.filter((x) => x.id !== u.id);
  if (fx.carry) { entry.carried = t; entry.carriedFrom = { x: t.x, y: t.y }; s.units = s.units.filter((x) => x.id !== t.id); }
  (s.away ??= []).push(entry);
  emit({ type: 'leftArena', unit: u.id, move: mv.id, target: t.id, from: { ...entry.origin }, ...(fx.hide ? { hide: fx.hide } : {}), ...(entry.carried ? { carried: entry.carried.id } : {}) });
  return 'left';
}

/** Put an away unit back on the board at `to`. */
function place(s: BattleState, u: Unit, to: Pos): void { u.x = to.x; u.y = to.y; s.units.push(u); s.units.sort((a, b) => a.id - b.id); }

/**
 * Start of the phase of `side`: every away unit of that side lands and strikes (Q5 A: automatic). `canAct` = the unit can be commanded (status.ts canCommand); `strike(u, dir)` = the normal attack code (PhaseCtx.attack).
 * Target gone: the nearest living enemy of the target's side to the origin cell (Q3 B); none left: it lands and does nothing.
 */
export function resolveAway(s: BattleState, side: number, canAct: (u: Unit) => boolean, strike: (u: Unit, dir: Dir) => void, emit: Emit): void {
  if (!s.away) return;
  const mine = s.away.filter((a) => a.unit.side === side);
  for (const a of mine) {
    if (s.over) break;
    s.away = s.away.filter((x) => x !== a);
    const u = a.unit, mv = s.data.moves[a.move];
    let carriedTo: Pos | undefined;
    if (a.carried) {   // the carried unit is dropped first, on its own cell when free
      const c = a.carried, from = a.carriedFrom as Pos;
      const to = !unitAt(s, from.x, from.y) && canEnd(s, c, cellAt(s, from.x, from.y)) ? from : landOrLoose(s, c, from, from);
      if (!to) { (s.away ??= []).push(a); continue; }   // board completely full (impossible on a real map): the whole entry waits for the next phase, nobody is lost
      carriedTo = { ...to }; place(s, c, to);
    }
    let t = unitById(s, a.target), retargeted = false;
    if (!t || t.hp <= 0 || t.side === u.side) {
      const foes = s.units.filter((e) => e.side === a.targetSide && e.hp > 0).sort((p, q) => man(p, a.origin) - man(q, a.origin) || p.id - q.id);
      t = foes[0]; retargeted = !!t;
    }
    u.hasActed = false; u.hasMoved = false; delete u.afterMove;
    const ok = !!t && canAct(u);
    const aim: Pos = t ? { x: t.x, y: t.y } : a.origin;
    const to = landOrLoose(s, u, aim, a.origin) ?? landOrLoose(s, u, a.origin, a.origin);
    if (!to) { (s.away ??= []).push({ ...a, carried: undefined }); continue; }   // no cell at all (board full, impossible on a real map): the unit stays away and tries again next phase, it is never removed
    place(s, u, to);
    const dir = t ? dirToward(to, aim) : a.dir;
    u.dir = dir;
    emit({ type: 'returned', unit: u.id, move: a.move, to: { ...to }, reason: ok ? 'strike' : 'cancelled', ...(t ? { target: t.id } : {}), ...(retargeted ? { retargeted: true } : {}), ...(a.carried ? { carried: a.carried.id } : {}), ...(carriedTo ? { carriedTo } : {}) });
    if (ok && mv) { u.awayStrike = true; withMoveId(u, mv.id, () => strike(u, dir)); delete u.awayStrike; }
  }
  if (s.away && !s.away.length) delete s.away;
}

/** The battle is over: put every away unit (and a carried one) back on the board so results see them (nearest legal free cell to where each left from; same-phase order = order of use; no strike, no turn).
 *  A unit that finds no cell at all (board completely full, impossible on a real map) stays in `s.away` rather than vanishing. */
export function restoreAway(s: BattleState, emit: Emit): void {
  if (!s.away) return;
  const kept: AwayEntry[] = [], spot = (x: Unit, from: Pos): Pos | null => (!unitAt(s, from.x, from.y) && canEnd(s, x, cellAt(s, from.x, from.y)) ? from : landOrLoose(s, x, from, from));
  for (const a of s.away) {
    if (a.carried && a.carriedFrom) {
      const c = spot(a.carried, a.carriedFrom);
      if (!c) { kept.push(a); continue; }
      place(s, a.carried, c);
    }
    const to = spot(a.unit, a.origin);
    if (!to) { kept.push({ ...a, carried: undefined }); continue; }
    place(s, a.unit, to);
    emit({ type: 'returned', unit: a.unit.id, move: a.move, to: { ...to }, reason: 'battleEnd' });
  }
  if (kept.length) s.away = kept; else delete s.away;
}
