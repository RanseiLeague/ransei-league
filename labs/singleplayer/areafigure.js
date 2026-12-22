// AREA FIGURE (design choice, not ROM). PURE (no DOM): where the lead warrior's board figure stands on an area screen and the path it walks along the roads.
// The figure marks WHERE THE RUN IS: on the last visited Route (the entry Route at the start of the area); confirming a Route walks it along the road to that Route (anim.js runChain), then the action starts.
// Selecting a choice only previews (routepick.js), so the figure never wanders for a preview. After a battle the graph has a new last-visited Route and the figure simply stands there.
// The road shape is the one areamap.js draws (a cubic with a sag: 12 px in screen space, `sag` in picture pixels on the pinned map), so the figure follows the painted line.
/** The node the figure stands on: the last visited Route, else the current (entry) one. `G` = core.runGraph / leagueGraph. */
export const figureNode = G => G.visited.at(-1) ?? G.current;
/** Control points of the road a -> b exactly as areamap.js draws it: M a C (mx, ay-12) (mx, by+12) b. */
export const roadCurve = (a, b, sag = 12) => { const mx = (a[0] + b[0]) / 2; return [a, [mx, a[1] - sag], [mx, b[1] + sag], b]; };
/** The road sampled as a polyline of n+1 points (for pointAlong / polylineLength). */
export function roadPoints(a, b, n = 24, sag = 12) {
  const [p0, p1, p2, p3] = roadCurve(a, b, sag), out = [];
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]); }
  return out;
}
/** Where the figure's feet stand for a node centre (x, y) and icon size px: just left of and below the icon, kept inside a map of width mw. */
export const figureAnchor = ([x, y], px, mw, half = 28) => [Math.max(half + 2, Math.min(mw - half - 2, x - px * 0.55)), y + px * 0.5];
/** The walk from node `from` to `to`: the roads' points (flat list, joined) along the shortest edge path, [] when the figure already stands there or no path exists. pos = node centres. */
export function walkPath(G, pos, from, to, sag = 12) {
  if (from === to || !pos[from] || !pos[to]) return [];
  const prev = new Map([[from, null]]), q = [from];
  while (q.length) { const a = q.shift(); if (a === to) break; for (const [x, y] of G.edges) if (x === a && !prev.has(y)) { prev.set(y, a); q.push(y); } }
  if (!prev.has(to)) return [];
  const ids = []; for (let n = to; n !== null; n = prev.get(n)) ids.unshift(n);
  const pts = []; for (let i = 1; i < ids.length; i++) { const seg = roadPoints(pos[ids[i - 1]], pos[ids[i]], 24, sag); pts.push(...(i > 1 ? seg.slice(1) : seg)); }
  return pts;
}
