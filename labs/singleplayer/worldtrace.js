// WORLD ROADS, TRACED GEOMETRY (design choice for the look; the paths come from the ROM picture: tools/world_roads_trace.py).
// `uiart/world_roads_traced.json` (player-built, git-ignored, absent from the published site and from browser-built packs) holds one polyline per road of the road graph that has a painted path in the
// Ransei picture, keyed 'a-b' (a < b, oriented a -> b), in picture px. Roads without a painted path are not in it. A leg whose road has no polyline keeps its straight segment, and with no file at all every leg is
// the straight leg it was: the graph (core WORLD_POS / ROAD_DEFS) never changes, only the geometry between two towns.
/** The traced file's road table from `url` (fetched `optional: true`: labs/shared/errorbox.js does not report a 404 / network failure, a missing file is the normal 'no trace' case), or null (missing / unreadable / wrong shape): never throws. */
export async function loadTraced(url, fetchFn = globalThis.fetch) {
  try { const r = await fetchFn(url, { cache: 'no-store', optional: true }); if (!r.ok) return null; const j = await r.json(); return j && j.version === 1 && j.roads && typeof j.roads === 'object' ? j.roads : null; } catch { return null; }
}
/** A leg's points (the places' own positions, consecutive pairs = one road each) with every road that has a traced polyline replaced by it. `posOf` = WORLD_POS. Deterministic; the input is not changed. */
export function tracedLeg(pts, roads, posOf) {
  if (!roads) return pts.map(p => [...p]);
  const idOf = p => { for (const k of Object.keys(posOf)) if (posOf[k][0] === p[0] && posOf[k][1] === p[1]) return +k; return -1; }, out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = idOf(pts[i]), b = idOf(pts[i + 1]), key = a < b ? `${a}-${b}` : `${b}-${a}`, t = a >= 0 && b >= 0 ? roads[key] : null;
    const seg = t && t.length > 1 ? (a < b ? t : [...t].reverse()) : [pts[i], pts[i + 1]];
    out.push(...(out.length ? seg.slice(1) : seg).map(p => [...p]));
  }
  return out.length ? out : pts.map(p => [...p]);
}
