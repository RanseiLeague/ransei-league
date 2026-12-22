// Divider-lip detection for buildPlaced (labs/mapbuilder/tiles.js); a separate module so it can be tested in node (tiles.js needs three).
import { srcSide } from './xf.js';
/** DIVIDER LIPS DO NOT POP (lab preview, design choice; user report 2026-12-07: "the short wall dividing lava pops in and out when the camera tilts"). Some ground tiles (place 1 lava, 01_xx) carry a thin rim lip on their own cell
 *  border: a one-sided vertical sheet plus a 2-unit top strip, rising above the ground plane. Where two PLAYABLE cells meet, the lip is a wall inside the board, and from the side it does not face the camera sees only its back,
 *  which a front-only material culls. fx/look.js _lowAngleBackFaces draws front-only materials double sided below 30 degrees of camera elevation, so the wall is there at low angles and gone (only the top strip's outline is left)
 *  from the 30 degree switch up: a pop. The wall gets a reversed copy of every lip triangle (flipped winding and normal), so it is solid from both sides at every angle, and the switch changes nothing on it.
 *  The same goes for every generated wall piece (skirts, wall lids, step strips; parts flagged dbl): they are one-sided sheets too, e.g. the crystal wall of Warp Ruins, and popped the same way.
 *  A lip triangle = wholly inside a 3.5-unit band on a border between two playable tile cells and rising more than 0.5 above both cells' ground (a real cliff face ends at the higher ground, so it is not a lip).
 *  Returns f(x0,y0,z0,x1,y1,z1,x2,y2,z2) -> true for a lip triangle; null when there is nothing to test. */
export function lipFilter(placements, origin) {
  const info = new Map();
  for (const p of placements) if (p.tile?.h9?.[0] && p.keepLow && p.tm) info.set(p.cx + ',' + p.cy, Math.max(...p.tile.h9[0]));
  if (info.size < 2) return null;
  const BAND = 3.5, UP = 40, cellOf = (v, ax) => Math.floor((v - origin[ax]) / 100);
  return (x0, y0, z0, x1, y1, z1, x2, y2, z2) => {
    const top = Math.max(y0, y1, y2), xs = [x0, x1, x2], zs = [z0, z1, z2];
    for (const ax of [0, 1]) {
      const c = ax ? zs : xs, lo = Math.min(...c), hi = Math.max(...c); if (hi - lo > BAND) continue;
      const k = Math.round(((lo + hi) / 2 - origin[ax]) / 100), line = origin[ax] + k * 100; if (Math.abs(lo - line) > BAND || Math.abs(hi - line) > BAND) continue;
      const o = ax ? xs : zs, j = cellOf((Math.min(...o) + Math.max(...o)) / 2, 1 - ax);
      const A = info.get(ax ? j + ',' + (k - 1) : (k - 1) + ',' + j), B = info.get(ax ? j + ',' + k : k + ',' + j);
      if (A !== undefined && B !== undefined && top > Math.max(A, B) + 0.5 && top <= Math.max(A, B) + UP) return true;
    }
    return false;
  };
}

/** FLOATING RAILS DO NOT FLOAT (lab preview, design choice; user report 2026-12-21: a pale-yellow bar floating over a live staging board, arena gen:73:6h5021). The electric-floor tiles 03_00 / 03_01 carry a thin rail mesh
 *  (shape 2, material map03_0x_05, 2 wide x 100 long, 21-33 above the tile floor) on a cell border. In the source arena it hangs on the face of the electric block (or beside the next electric floor cell) that stands across that border; a generated board
 *  may put another tile, another height or a plain wall there, and the rail then floats in the air. A rail triangle is KEPT only when the board still has what the source had across each border it lies on: the cell across is playable,
 *  an electric (03_xx) tile, and its floor is as high as the source neighbour's was (a source neighbour that was a block or a wall cell can never be matched on a board: its rails are dropped). Geometry filtering only: nothing else changes, no tile art or pixel is altered.
 *  Returns f(p, x0,y0,z0, x1,y1,z1, x2,y2,z2) -> true when the board-space triangle of placement p is a rail triangle to leave out; null when no placement carries rails. */
export const isRailGroup = g => g.shape === 2 && /^map03_0\d_05$/.test(g.mtl);
const DIR = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };
const srcOf = p => { const sb = p.tile?.synth?.src, T0 = sb ? (sb.src || sb) : (p.tile?.src || p.tile); return { T0, XK: (sb ? sb.xf : p.tile?.xf) || 0 }; };
export function railFilter(placements, origin) {
  const board = new Map(), isE = p => /^03_/.test(p.tm?.meta?.map || ''); let any = false;
  for (const p of placements) { if (!p.tile?.h9?.[0] || !p.tm) continue; board.set(p.cx + ',' + p.cy, { play: !!p.keepLow, elec: isE(p), h: Math.max(...p.tile.h9[0]) }); if (isE(p)) any = true; }
  if (!any) return null;
  const idx = new WeakMap(), tileAt = (tm, cx, cy) => { let m = idx.get(tm); if (!m) { m = new Map(); for (const t of tm.meta.tiles) m.set(t.cx + ',' + t.cy, t); idx.set(tm, m); } return m.get(cx + ',' + cy); };
  const BAND = 3;
  return (p, x0, y0, z0, x1, y1, z1, x2, y2, z2) => {
    const bx = origin[0] + p.cx * 100, bz = origin[1] + p.cy * 100, xs = [x0, x1, x2], zs = [z0, z1, z2], minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs), sides = [];
    if (maxX <= bx + BAND) sides.push('W'); if (minX >= bx + 100 - BAND) sides.push('E'); if (maxZ <= bz + BAND) sides.push('N'); if (minZ >= bz + 100 - BAND) sides.push('S');
    if (!sides.length) return false;   // not on a border: not a border rail
    const { T0, XK } = srcOf(p);
    for (const S of sides) {
      const b = board.get((p.cx + DIR[S][0]) + ',' + (p.cy + DIR[S][1])); if (!b || !b.play || !b.elec) return true;
      const sS = XK ? srcSide(XK, S) : S, sn = tileAt(p.tm, T0.cx + DIR[sS][0], T0.cy + DIR[sS][1]);
      if (!sn || !sn.playable || Math.abs(Math.max(...sn.h9[0]) - b.h) > 0.5) return true;
    }
    return false;
  };
}
