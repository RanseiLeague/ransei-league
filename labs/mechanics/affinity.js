// Which tiles the Favourite terrain panel lists per type. Pure (no DOM) so a node test covers it.
// Facts (stl_chikei; census of the 82 stock maps, 2026-12-21):
//  * MAP_TERRAINS: terrain ids that occur in at least one stock map (and are enterable).
//  * REAL_ART: ids whose stl_chikei picture is real art; the others are one shared placeholder block or the blocked-tile picture.
// The ROM has the table per type only; no UI code reads it, so the panel stays per type.
export const MAP_TERRAINS = new Set([0, 1, 2, 3, 4, 5, 7, 8, 11, 12, 13, 15, 16, 17, 18, 19]);
export const REAL_ART = new Set([0, 1, 2, 3, 4, 5, 7, 10, 12, 17, 18, 19, 20, 21, 22]);
export const SKIP = new Set([23, 24, 25, 26, 27]);   // blocked / void / plain: never listed
/** rows: [{ type, ids }] one per Pokemon type with a bonus; ids = tiles to draw (real art, on a map); note = true when none can be drawn. */
export function affinityRows(affinity, nTypes = 17) {
  const rows = [];
  affinity.forEach((r, t) => {
    if (t >= nTypes) return;
    const all = r.map((v, i) => v === 1 ? i : -1).filter(i => i >= 0 && !SKIP.has(i));
    if (!all.length) return;
    const ids = all.filter(i => MAP_TERRAINS.has(i) && REAL_ART.has(i));
    rows.push({ type: t, ids, note: ids.length === 0 });
  });
  return rows;
}
