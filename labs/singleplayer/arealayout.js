// AREA LAYOUT (design choice, not ROM). PURE: no DOM, no ROM data, no randomness. Places the Routes of one stage (the engine's graph: RunNode { id, rank, lane, next }) on the kingdom's
// road in screen pixels, so the lab (labs/redesign) and the real game (areamap.js) share one function.
//   1. rank spine: rank r sits at arc-length fraction r / (ranks - 1) of the road (rank 0 = road start, the boss = the castle gate at the road end); the engine has 5 to 8 ranks, so never a fixed step;
//   2. lanes: a rank holding several nodes spreads them perpendicular to the road tangent, centred (`lane - (lanes - 1) / 2`) times `laneStep`; a rank holding one node sits on the road;
//   3. spacing relaxation: a fixed number of deterministic passes push every pair at least `minGap` apart and keep the nodes inside the margins; the boss and a lone entry node stay pinned.
// Units: `road`, `w`, `h`, `margin`, `minGap` are all in the SAME pixel space (map the picture's road into screen space with `cameraFor` + `roadToScreen`).

/** The castle-town picture is 272 x 208 DS pixels. */
export const PIC_W = 272, PIC_H = 208;

/** Camera: the picture scaled (smooth, a painted still) just enough to cover a w x h map area, offset so the road's bounding box sits in the middle (the lab's former `areaCam`). */
export function cameraFor(road, w, h, picW = PIC_W, picH = PIC_H) {
  const s = Math.max(w / picW, h / picH), iw = picW * s, ih = picH * s, xs = road.map(p => p[0]), ys = road.map(p => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return { s, iw, ih, ox: Math.min(0, Math.max(w - iw, w / 2 - cx * s)), oy: Math.min(0, Math.max(h - ih, h / 2 - cy * s + 10)) };
}
export const roadToScreen = (road, cam) => road.map(([x, y]) => [x * cam.s + cam.ox, y * cam.s + cam.oy]);

/** Point and unit tangent of a polyline at arc-length fraction f (0..1): [x, y, tx, ty]. */
export function pointAt(road, f) {
  const seg = []; let L = 0;
  for (let i = 1; i < road.length; i++) { const l = Math.hypot(road[i][0] - road[i - 1][0], road[i][1] - road[i - 1][1]); seg.push(l); L += l; }
  let t = L * Math.max(0, Math.min(1, f)), i = 0;
  while (i < seg.length - 1 && t > seg[i]) { t -= seg[i]; i++; }
  const a = road[i], b = road[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = seg[i] ? Math.min(1, t / seg[i]) : 0;
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, (b[0] - a[0]) / d, (b[1] - a[1]) / d];
}

/**
 * @param {{ nodes: {id:number, rank:number, lane:number, next?:number[]}[], ranks: number, road: number[][], w: number, h: number,
 *   minGap?: number, margin?: {l:number,t:number,r:number,b:number}, laneStep?: number, iters?: number }} o
 * @returns {{ pos: {x:number,y:number}[], rankPts: {x:number,y:number,tx:number,ty:number}[], pinned: boolean[], minDist: number }}
 *   pos[i] belongs to nodes[i]. minDist = the smallest pair distance reached (the relaxation cannot always reach minGap when the clamp walls squeeze a rank).
 */
export function layoutArea({ nodes, ranks, road, w, h, minGap = 116, margin = { l: 54, t: 70, r: 54, b: 104 }, laneStep = minGap, iters = 60 }) {
  const nr = Math.max(1, ranks), lanes = Math.max(1, ...nodes.map(n => (n.lane ?? 0) + 1));
  const rankPts = Array.from({ length: nr }, (_, r) => { const [x, y, tx, ty] = pointAt(road, nr === 1 ? 1 : r / (nr - 1)); return { x, y, tx, ty }; });
  const perRank = new Map(); for (const n of nodes) perRank.set(n.rank, (perRank.get(n.rank) || 0) + 1);
  const lastRank = Math.max(...nodes.map(n => n.rank));
  const pinned = nodes.map(n => n.rank === lastRank || (n.rank === 0 && perRank.get(0) === 1));
  const pos = nodes.map(n => {
    const p = rankPts[Math.min(n.rank, nr - 1)], off = lanes > 1 && perRank.get(n.rank) > 1 ? ((n.lane ?? 0) - (lanes - 1) / 2) * laneStep : 0;
    return { x: p.x - p.ty * off, y: p.y + p.tx * off };
  });
  const lo = { x: margin.l, y: margin.t }, hi = { x: w - margin.r, y: h - margin.b }, clamp = (p, i) => { if (!pinned[i]) { p.x = Math.max(lo.x, Math.min(hi.x, p.x)); p.y = Math.max(lo.y, Math.min(hi.y, p.y)); } };
  pos.forEach(clamp);
  for (let it = 0; it < iters; it++) {
    let moved = false;
    for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
      const a = pos[i], b = pos[j]; let dx = b.x - a.x, dy = b.y - a.y, dd = Math.hypot(dx, dy); if (dd >= minGap) continue;
      if (dd < 1e-6) { const p = rankPts[Math.min(nodes[i].rank, nr - 1)]; dx = -p.ty; dy = p.tx; dd = 1; }   // coincident: split along the road's normal (deterministic)
      const push = (minGap - dd) / 2, ux = dx / dd, uy = dy / dd, fa = pinned[i] ? 0 : pinned[j] ? 2 : 1, fb = pinned[j] ? 0 : pinned[i] ? 2 : 1;
      a.x -= ux * push * fa; a.y -= uy * push * fa; b.x += ux * push * fb; b.y += uy * push * fb; moved = true;
    }
    pos.forEach(clamp);
    if (!moved) break;
  }
  let minDist = Infinity; for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) minDist = Math.min(minDist, Math.hypot(pos[i].x - pos[j].x, pos[i].y - pos[j].y));
  return { pos, rankPts, pinned, minDist };
}

/** Node box extents around a node centre (px = icon size): the icon, the label plate under it (labelW wide), the tick / marker above, and the lead figure left of the icon. Uniform for all nodes so the layout does not move as the run progresses. */
export function nodeExt(px, labelW = 92) {
  const plate = 24, hw = Math.max(px, labelW) / 2;
  return { l: Math.max(hw, px * 0.55 + 30) + 4, r: hw + 6, t: px / 2 + 12, b: px / 2 + 2 + plate + 2 }   // the icon is centred ON the pin (areamap.js --ih), the plate hangs below it;
}
/** Screen size of the map view (the .am / .wm row: width min(1700, 99vw) minus frame and side panel; height 100dvh - 38, min 420, minus frame) for a W x H window. `compact` = the small-window profile of areamap.js / world.js. */
export function viewportFor(W, H) {
  const compact = W < 1100 || H < 660, pw = compact ? 340 : Math.max(380, Math.min(460, Math.round(W * 0.3)));
  return { compact, pw, w: Math.max(100, Math.min(1700, 0.99 * W) - 6 - pw), h: Math.max(420, H - 38) - 6 };
}

// ===== PINNED PICTURE + CAMERA (design choice, not ROM). PURE. Everything lives in the PICTURE's own pixels (272 x 208 castle-town, 544 x 448 Ransei); the screen only ever sees the picture through a view window:
//   screen = pic * view.s + (view.ox, view.oy)        view = { s, ox, oy };  the picture always covers the map view (s >= cover, ox in [w - picW*s, 0], oy in [h - picH*s, 0]).
// The Routes are PINNED on the painted road (arearoads.js AREA_ROAD, my tracing of the picture) and the world stops on WORLD_POS: nothing moves a node relative to the picture to fit a window; only the view moves (pan / zoom / follow).

/** Lane spacing of a fork, in picture pixels (a rank with several nodes spreads them perpendicular to the road, centred; a rank with one node sits exactly on the road). */
export const LANE_STEP = 30;
/** PINNED node positions in picture pixels: rank r at arc-length fraction r / (ranks - 1) of `road`, lanes perpendicular (`laneStep`). No relaxation, no clamping, no window input: the same on every screen. */
export function pinNodes({ nodes, ranks, road, laneStep = LANE_STEP }) {
  const nr = Math.max(1, ranks), lanes = Math.max(1, ...nodes.map(n => (n.lane ?? 0) + 1)), perRank = new Map(); for (const n of nodes) perRank.set(n.rank, (perRank.get(n.rank) || 0) + 1);
  const rp = Array.from({ length: nr }, (_, r) => pointAt(road, nr === 1 ? 1 : r / (nr - 1)));
  return nodes.map(n => { const p = rp[Math.min(n.rank, nr - 1)], off = lanes > 1 && perRank.get(n.rank) > 1 ? ((n.lane ?? 0) - (lanes - 1) / 2) * laneStep : 0; return [p[0] - p[3] * off, p[1] + p[2] * off]; });
}
/** Distance of a point to a polyline (for the path-match regression). */
export function distToPolyline(road, [x, y]) {
  let best = Infinity; for (let i = 1; i < road.length; i++) { const ax = road[i - 1][0], ay = road[i - 1][1], bx = road[i][0], by = road[i][1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)); best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy))); }
  return best;
}
/** The view of the map column for a window: the picture's cover scale. */
export const coverScale = (w, h, picW, picH) => Math.max(w / picW, h / picH);
/** The most the player can zoom in: 3 x cover. */
export const ZOOM_MAX = 3;
export const toScreen = (v, [x, y]) => [x * v.s + v.ox, y * v.s + v.oy];
export const toPic = (v, [x, y]) => [(x - v.ox) / v.s, (y - v.oy) / v.s];
/** Clamp a view into its legal range: s in [cover, ZOOM_MAX x cover], the picture covering the whole w x h view. */
export function clampView(v, w, h, picW, picH) {
  const cov = coverScale(w, h, picW, picH), s = Math.max(cov, Math.min(cov * ZOOM_MAX, v.s));
  return { s, ox: Math.min(0, Math.max(w - picW * s, v.ox)), oy: Math.min(0, Math.max(h - picH * s, v.oy)) };
}
/** Pan by a screen delta (the picture follows the finger). */
export const panView = (v, dx, dy, w, h, picW, picH) => clampView({ s: v.s, ox: v.ox + dx, oy: v.oy + dy }, w, h, picW, picH);
/** Zoom to scale `s` keeping the picture point under screen point (px, py) still. */
export function zoomAt(v, s, px, py, w, h, picW, picH) {
  const cov = coverScale(w, h, picW, picH), ns = Math.max(cov, Math.min(cov * ZOOM_MAX, s)), k = ns / v.s;
  return clampView({ s: ns, ox: px - (px - v.ox) * k, oy: py - (py - v.oy) * k }, w, h, picW, picH);
}
/** Centre the view on picture point `pt`. */
export const centreOn = (v, pt, w, h, picW, picH) => clampView({ s: v.s, ox: w / 2 - pt[0] * v.s, oy: h / 2 - pt[1] * v.s }, w, h, picW, picH);
/** What a node needs on screen around its centre (px = icon size): the icon, its tick above, the label plate below. Clipped to the picture, so a node on the picture's edge never makes the box impossible. */
export const nodeReach = (px, plate = { w: 92, h: 17 }) => ({ l: px / 2 + 8, r: px / 2 + 8, t: 0.5 * px + 14, b: 0.5 * px + 2 + plate.h + 11 });   // `plate` = the measured label plate (text.js mapPlateSize): the default is the old 11 px plate (bottom 0.5 px + 30)
/** Screen box of the points `pts` (picture px) with `reach` around each, clipped to the picture; { x0, y0, x1, y1 }. */
export function boxOf(v, pts, reach, picW, picH) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { const sx = x * v.s, sy = y * v.s; x0 = Math.min(x0, Math.max(0, sx - reach.l)); x1 = Math.max(x1, Math.min(picW * v.s, sx + reach.r)); y0 = Math.min(y0, Math.max(0, sy - reach.t)); y1 = Math.max(y1, Math.min(picH * v.s, sy + reach.b)); }
  return { x0, y0, x1, y1 };
}
/** Every point's reach box lies inside the w x h view, inset by `inset` on every side where the view can still pan (a view already at the picture's edge cannot pull a node on that edge further in). */
export function allInside(v, pts, reach, w, h, picW, picH, inset = 0) {
  const b = boxOf(v, pts, reach, picW, picH), E = 1e-6;
  return (b.x0 + v.ox >= inset - E || v.ox >= -E) && (b.y0 + v.oy >= inset - E || v.oy >= -E) && (b.x1 + v.ox <= w - inset + E || v.ox <= w - picW * v.s + E) && (b.y1 + v.oy <= h - inset + E || v.oy <= h - picH * v.s + E) && b.x0 + v.ox >= -E && b.y0 + v.oy >= -E && b.x1 + v.ox <= w + E && b.y1 + v.oy <= h + E;
}
/** INITIAL FRAMING: the cover scale (the tightest view; zoom only goes up from here), panned so the box of ALL nodes (+ reach) is centred, when that box fits the view; otherwise (a wide / narrow / short window) centred on `focus` (the
 *  lead's node) together with its `near` next stops when those fit, else on `focus` alone. Returns { view, all } (all = every node is in view). `pts` = every drawn node, picture px. */
export function initialView({ pts, reach, w, h, picW, picH, margin = 12, focus = pts[0], near = [] }) {
  const base = { s: coverScale(w, h, picW, picH), ox: 0, oy: 0 };
  const centreBox = list => { const b = boxOf(base, list, reach, picW, picH); return clampView({ s: base.s, ox: w / 2 - (b.x0 + b.x1) / 2, oy: h / 2 - (b.y0 + b.y1) / 2 }, w, h, picW, picH); };
  for (const [list, all] of [[pts, true], [[focus, ...near], false]]) { const v = centreBox(list); if (allInside(v, list, reach, w, h, picW, picH, Math.min(margin, 12))) return { view: v, all: all || allInside(v, pts, reach, w, h, picW, picH) }; }
  return { view: centreOn(base, focus, w, h, picW, picH), all: false };
}
/** FOLLOW: pan just enough to keep picture point `pt` inside the view inset by `inset` (the warrior walking). The scale never changes. */
export function followView(v, pt, w, h, picW, picH, inset = 90) {
  const [x, y] = toScreen(v, pt); let dx = 0, dy = 0, ix = Math.min(inset, w / 2), iy = Math.min(inset, h / 2);
  if (x < ix) dx = ix - x; else if (x > w - ix) dx = w - ix - x; if (y < iy) dy = iy - y; else if (y > h - iy) dy = h - iy - y;
  return dx || dy ? panView(v, dx, dy, w, h, picW, picH) : v;
}
/** OFF-SCREEN affordances: for every item { id, pt } whose centre is outside the view, the indicator spot on the view's edge (inset so it is fully inside) and the unit direction towards it. */
export function offscreen(v, items, w, h, inset = 26) {
  const out = []; for (const it of items) { const [x, y] = toScreen(v, it.pt); if (x >= 0 && x <= w && y >= 0 && y <= h) continue;
    const cx = w / 2, cy = h / 2, dx = x - cx, dy = y - cy, k = Math.min((cx - inset) / Math.abs(dx || 1e-9), (cy - inset) / Math.abs(dy || 1e-9)), d = Math.hypot(dx, dy) || 1;
    out.push({ id: it.id, x: cx + dx * k, y: cy + dy * k, ux: dx / d, uy: dy / d }); }
  return out;
}
/** Persisted camera: zoom ratio to cover + the picture point at the view's centre (survives a resize and the screen being rebuilt). */
export const viewState = (v, w, h, picW, picH) => ({ z: v.s / coverScale(w, h, picW, picH), c: toPic(v, [w / 2, h / 2]) });
export const viewFromState = (st, w, h, picW, picH) => { const s = coverScale(w, h, picW, picH) * st.z; return clampView({ s, ox: w / 2 - st.c[0] * s, oy: h / 2 - st.c[1] * s }, w, h, picW, picH); };
