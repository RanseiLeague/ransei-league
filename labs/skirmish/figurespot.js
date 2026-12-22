// Cell choice of the 3D warlord figure (warlordfig.js spotFor), pure so it can be unit-tested (figurespot.test.mjs).
// Dry-land rule (user 2026-11-21): the figure never stands on liquid / hazard ground while a dry cell exists. The classes come from the ROM cell data
// terrain 1 lava, 2 water, 3 electric floor, 7 poison, 20 swamp, 21 bog, 23 / 24 blocked, 26 void; pass class >= 1 (solid obstacle / out of
// bounds / hazard, cell word bits 7..8); gimmick objects Hole 9-11, Trap 22, Hot Spring 28, gimmick 89, gimmick 51, gimmick 54 (names from Gimmick.dat).
// Ice (terrain 5) and snow / sand / soil are fine to stand on.
export const HAZARD_TERRAIN = new Set([1, 2, 3, 7, 20, 21, 23, 24, 26]);
export const HAZARD_OBJECTS = new Set([9, 10, 11, 22, 28, 51, 54, 89]);
export function isHazard(c) {
  if (!c) return true;
  const cls = c.passClass ?? c.cls ?? 0, obj = c.obj ?? c.g;
  return HAZARD_TERRAIN.has(c.terrain ?? c.t) || cls >= 1 || (obj != null && HAZARD_OBJECTS.has(obj));
}
/** Nearest free cell for the figure. `o`: { ux, uy, cell(x,y), occ:Set('x,y'), bad:Set, wall: height limit (grid units, half a cell), screenY(x,y), near(x,y) }.
 *  Search order: dry cells within radius 4, dry within 6, then (no dry cell at all) hazard cells within 4, else null (the floating side placement).
 *  Within a tier: nearest first, behind the attacker (higher on screen) preferred, away from the targets preferred. Dry cells must also be within the height
 *  limit BELOW the unit's cell (no hovering over a pit); every cell must not be a wall (not higher than the unit's cell by the limit). */
export function chooseSpot(o) {
  const own = o.cell(o.ux, o.uy); if (!own) return null;
  const y0 = o.screenY(o.ux, o.uy), n0 = o.near(o.ux, o.uy);
  const pick = (maxR, dry) => {
    let best = null;
    for (let d = 1; d <= maxR; d++) for (let dx = -d; dx <= d; dx++) for (let dy = -d; dy <= d; dy++) {
      if (Math.abs(dx) + Math.abs(dy) !== d) continue;
      const x = o.ux + dx, y = o.uy + dy, key = x + ',' + y, c = o.cell(x, y);
      if (!c || o.occ.has(key) || o.bad.has(key) || c.top - own.top >= o.wall) continue;
      if (dry && (isHazard(c) || own.top - c.top >= o.wall)) continue;
      const score = d * 10 + (o.screenY(x, y) > y0 ? 4 : 0) + (o.near(x, y) < n0 ? 3 : 0) + (dx + dy) * 1e-3;
      if (!best || score < best.score) best = { x, y, score };
    }
    return best && { x: best.x, y: best.y };
  };
  return pick(4, true) || pick(6, true) || pick(4, false);
}
