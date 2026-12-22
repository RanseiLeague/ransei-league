import type { BattleState, Unit, Cell, Dir, Offset } from './types.ts';

export const DX = [0, 1, 0, -1]; // N E S W
export const DY = [-1, 0, 1, 0];

export function inBounds(s: BattleState, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < s.map.w && y < s.map.h;
}

export function cellAt(s: BattleState, x: number, y: number): Cell {
  return s.map.cells[y * s.map.w + x];
}

export function unitById(s: BattleState, id: number): Unit | undefined {
  for (let i = 0; i < s.units.length; i++) if (s.units[i].id === id) return s.units[i];
  return undefined;
}

export function unitAt(s: BattleState, x: number, y: number): Unit | undefined {
  for (let i = 0; i < s.units.length; i++) {
    if (s.units[i].x === x && s.units[i].y === y) return s.units[i];
  }
  return undefined;
}

// Rotate an offset authored for facing North to the given facing (clockwise quarter turns).
export function rotateOffset(o: Offset, dir: Dir): Offset {
  let dx = o.dx, dy = o.dy;
  for (let i = 0; i < dir; i++) { const t = dx; dx = 0 - dy; dy = t; }
  return { dx, dy };
}

// ---------- heights ----------
// Heights are integers in 1/100 of a game height unit (HEIGHT_UNIT = 1.0 unit). The source grid
// stores mesh units where 25 = 1.0 unit, and 12.5 / 62.5 style values occur, so 1/100 keeps every
// comparison exact (the step limits 2.0 / 4.0 become 200 / 400) without floats.
export const HEIGHT_UNIT = 100;
export const STEP_LIMIT = 2 * HEIGHT_UNIT;        // ordinary unit: max |edge height change| per step
export const STEP_LIMIT_JUMP = 4 * HEIGHT_UNIT;   // with the jump ability

/** Height of the cell's edge midpoint on side `dir` (0=N 1=E 2=S 3=W); falls back to the centre. */
export function edgeHeight(c: Cell, dir: number): number {
  return c.e ? c.e[dir] : c.h;
}

/** Whole-unit height difference a - b, magnitude rounded UP. Positive = a stands higher. */
export function heightDiffUnits(a: number, b: number): number {
  const dh = a - b;
  return dh >= 0 ? Math.ceil(dh / HEIGHT_UNIT) : 0 - Math.ceil((0 - dh) / HEIGHT_UNIT);
}

/** The move id the unit uses now: the active move under the level rules (Unit.moveId, slice E1), else the species' ROM move. */
export const unitMoveId = (s: BattleState, u: Unit): number => u.moveId !== undefined ? u.moveId : s.data.species[u.species].move;

/** Run `fn` with the unit's active move temporarily set to `moveId` (slice E1: asks "what would this move cover / do" without choosing it). Restores the previous value. */
export function withMoveId<T>(u: Unit, moveId: number, fn: () => T): T {
  const prev = u.moveId;
  u.moveId = moveId;
  try { return fn(); } finally { if (prev === undefined) delete u.moveId; else u.moveId = prev; }
}
/** The move id in a slot of a levels unit, or undefined (no such slot / empty / unit without slots). */
export const slotMoveId = (u: Unit, slot: number): number | undefined => {
  const m = u.moves && Number.isInteger(slot) ? u.moves[slot] : undefined;
  return m === null || m === undefined ? undefined : m;
};
