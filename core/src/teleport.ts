// Teleport (move 0x4E = 78) destination: the candidate list, shuffled, first entry.
import type { BattleState, Pos, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { passClass, canEnd } from './movement.ts';
import { objectAt } from './gimmicks.ts';

export const MOVE_TELEPORT = 0x4E;

/** The candidate cells in cell-index order (loop): no unit, no gimmick object (id < 0x60 skips), pass class 0
 * Or (class 3 and terrain 0xA), and never terrain 0x17 / 0x18. The user's own cell is not special-cased: it holds a unit, so it is never a candidate. */
export function teleportCandidates(s: BattleState, u?: Unit): Pos[] {
  const out: Pos[] = [];
  for (let y = 0; y < s.map.h; y++) for (let x = 0; x < s.map.w; x++) {
    const c = s.map.cells[y * s.map.w + x];
    if (s.units.some((v) => v.hp > 0 && v.x === x && v.y === y)) continue;
    if (objectAt(s, x, y)) continue;
    // DESIGN (user 2026-12-03, replaces the ROM's fixed pass-class rule for the user's own Teleport): with `u`, a cell qualifies when it is a legal END cell for that unit (movement.ts canEnd:
    // Plain ground, water for a Water type / flyer, lava for Fire ...), so Teleport reaches every open cell of the battlefield the unit could stand on. Without `u` (scatter, tests) the ROM rule.
    if (u) { if (!canEnd(s, u, c)) continue; } else { const pc = passClass(c); if (pc !== 0 && !(pc === 3 && c.t === 0xA)) continue; }
    if (c.t === 0x17 || c.t === 0x18) continue;
    out.push({ x, y });
  }
  return out;
}

/** +: shuffle (for i = 0..n-1 swap entries i and rand(n); nothing for n <= 1) and take the first; null = none (the routine returns 0x100). RNG: n draws. */
export function teleportDestination(s: BattleState, rng: Rng, u?: Unit): Pos | null {
  const list = teleportCandidates(s, u);
  if (!list.length) return null;
  const n = list.length;
  // DESIGN (Levels, user 2026-12-03 'anywhere'): ONE uniform draw. The ROM's swap-shuffle (below) is measurably biased (some cells ~30% more likely than others, 79 cells), so only the classic path keeps it.
  if (u) return list[randInt(rng, n)];
  if (n > 1) for (let i = 0; i < n; i++) { const j = randInt(rng, n); const t = list[i]; list[i] = list[j]; list[j] = t; }
  return list[0];
}

/** The move effect: the user is placed on the destination (nothing when none). [G]: the scene code (noStatusKill, arrival triggers)
 * Is not modelled; the unit simply stands on the cell when the move resolves. Returns the destination. */
export function applyTeleport(s: BattleState, u: Unit, rng: Rng): Pos | null {
  const to = teleportDestination(s, rng, s.rules.levels ? u : undefined);   // Levels rules: legal end cells of the unit; classic rules keep the ROM list
  if (to) { u.x = to.x; u.y = to.y; }
  return to;
}
