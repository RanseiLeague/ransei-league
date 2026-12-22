// Map Builder: whole-tile transforms (design choice, not ROM). A variant is a source arena turned as a whole: k = 4 * mirror + quarter turns
// (mirror: east <-> west first, then k&3 clockwise quarter turns seen from above). Tile ids get a "~k" suffix ("32_01:4,1~5"); k = 0 is the plain tile. Nothing is edited in the art: the
// cell heights, edge profiles, edge colours, map position (so roles and source-adjacency stay right) and the geometry (tiles.js buildPlaced) are all turned together. Pure (node + browser).
import { roleOf } from './graph.js';
import { offResolve } from './shifttile.js';
export const XF_ALL = [1, 2, 3, 4, 5, 6, 7];
const fwd = (k, x, z) => { if (k >= 4) x = 1 - x; for (let i = 0; i < (k & 3); i++) [x, z] = [1 - z, x]; return [x, z]; };
const inv = (k, x, z) => { for (let i = 0; i < (k & 3); i++) [x, z] = [z, 1 - x]; if (k >= 4) x = 1 - x; return [x, z]; };
const PT = { N: t => [t, 0], S: t => [t, 1], W: t => [0, t], E: t => [1, t] };
const sideOf = (x, z) => (Math.abs(z) < 1e-6 ? 'N' : Math.abs(z - 1) < 1e-6 ? 'S' : Math.abs(x) < 1e-6 ? 'W' : 'E');
const par = (s, x, z) => (s === 'N' || s === 'S' ? x : z);
/** variant side -> { side: source side, rev: samples run the other way }, cached */
const SM = new Map();
export function sideMap(k) {
  if (SM.has(k)) return SM.get(k); const m = {};
  for (const S of ['N', 'S', 'W', 'E']) { const [mx, mz] = inv(k, ...PT[S](0.5)), s = sideOf(mx, mz), [ax, az] = inv(k, ...PT[S](0)), [bx, bz] = inv(k, ...PT[S](1)); m[S] = { side: s, rev: par(s, ax, az) > par(s, bx, bz) }; }
  SM.set(k, m); return m;
}
/** source side of a variant side (for skirt / wall tests on the untransformed geometry) */
export const srcSide = (k, S) => sideMap(k)[S].side;
/** turn a per-side sample list: src = {N, S, W, E} of arrays */
export function xfSides(src, k) { if (!src) return src; const m = sideMap(k), out = {}; for (const S of ['N', 'S', 'W', 'E']) { const a = src[m[S].side]; out[S] = a ? (m[S].rev ? a.slice().reverse() : a.slice()) : a; } return out; }
/** turn a 3x3 height grid (row = z, column = x) */
export function xfGrid(g, k) { const o = new Array(9); for (let z = 0; z < 3; z++) for (let x = 0; x < 3; x++) { const [sx, sz] = inv(k, x / 2, z / 2); o[z * 3 + x] = g[Math.round(sz * 2) * 3 + Math.round(sx * 2)]; } return o; }
/** map size and tile position after the turn (tile units) */
export function xfPos(k, cx, cy, W, H) { let x = cx + 0.5, z = cy + 0.5, w = W, h = H; if (k >= 4) x = w - x; for (let i = 0; i < (k & 3); i++) { [x, z] = [h - z, x]; [w, h] = [h, w]; } return { cx: Math.floor(x), cy: Math.floor(z), W: w, H: h }; }
/** the variant record of tile t under k (k = 0 returns t). The geometry stays the source tile's (tiles.js applies k when it builds); `src` is the source tile. */
export function xfTile(t, k) {
  if (!k) return t; const p = xfPos(k, t.cx, t.cy, t.mapW, t.mapH);
  const o = { ...t }; for (const q of Object.keys(o)) if (/^ix\d+$/.test(q)) delete o[q];   // the solver's per-context fit numbers (tilesolve ensureFit) are the SOURCE tile's: a turned copy made after the numbering must not share one
  return { ...o, id: `${t.id}~${k}`, map: `${t.map}~${k}`, cx: p.cx, cy: p.cy, mapW: p.W, mapH: p.H, h9: t.h9.map(g => xfGrid(g, k)), gridEdge: xfSides(t.gridEdge, k), meshEdge: xfSides(t.meshEdge, k), xf: k, src: t, sig: undefined };
}
/** per-side colour signatures (edgesigs.json entries) turned like the tile */
export const xfSig = (sig, k) => xfSides(sig, k);
/** Add the variants of every tile of ctx (ctx.tileById, ctx.pool) and, when given, of its edge signatures. ks: which of 1..7. Returns the variant tiles. Call before the solver caches anything. */
export function xfCtx(ctx, ks = XF_ALL, sigs = null, only = null) {
  const out = []; for (const t of [...ctx.tileById.values()]) { if (t.xf || (only && !only(t))) continue; for (const k of ks) { const v = xfTile(t, k); ctx.tileById.set(v.id, v); out.push(v); if (sigs && sigs[t.id]) sigs[v.id] = xfSig(sigs[t.id], k);
    const role = roleOf(v.cx, v.cy, v.mapW, v.mapH); if (role === 'I' && v.cls !== 'clean' && v.cls !== 'decor') continue; if (role[0] === 'i' && v.cls === 'sparse') continue; (ctx.pool[role] ||= []).push(v); } }
  return out;
}
/** Resolve a turned id "map:cx,cy~k" against a tile table (a ctx's tileById) without storing it there (the table is iterated by the solver; turned tiles must not join it). Cached per source tile and turn. */
const XR = new WeakMap();
export function xfResolve(tileById, id) {
  if (typeof id === 'string' && id.indexOf('^o') >= 0) return offResolve(tileById, id, b => tileById.get(b) || xfResolve(tileById, b));   // a shifted structure tile (shifttile.js)   // a ring tile (ringtiles.js): rebuilt from its id
  const i = typeof id === 'string' ? id.indexOf('~') : -1; if (i < 0) return undefined; const src = tileById.get(id.slice(0, i)), k = +id.slice(i + 1); if (!src || !k) return undefined;
  let m = XR.get(src); if (!m) XR.set(src, m = new Map()); let v = m.get(k); if (!v) m.set(k, v = xfTile(src, k)); return v;
}
/** parse "map:cx,cy~k" -> { base: "map:cx,cy", k } */
export const parseId = s => { const i = s.indexOf('~'); return i < 0 ? { base: s, k: 0 } : { base: s.slice(0, i), k: +s.slice(i + 1) }; };
/** turn a canvas (tile art) like the tile: used for the 2D thumbs and the edge colours */
export function xfCanvas(c, k) { const n = c.width, o = document.createElement('canvas'); o.width = o.height = n; const g = o.getContext('2d'); g.imageSmoothingEnabled = false;
  const p0 = fwd(k, 0, 0), px = fwd(k, 1, 0), pz = fwd(k, 0, 1);   // where the corners (0,0) (1,0) (0,1) go: that fixes the whole affine map
  g.setTransform(px[0] - p0[0], px[1] - p0[1], pz[0] - p0[0], pz[1] - p0[1], n * p0[0], n * p0[1]); g.drawImage(c, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0); return o; }

/** a small fingerprint of a tile's art (12x12 mean colours) */
const artKey = c => { const n = 12, o = document.createElement('canvas'); o.width = o.height = n; const g = o.getContext('2d'); g.drawImage(c, 0, 0, n, n); const d = g.getImageData(0, 0, n, n).data; let s = ''; for (let i = 0; i < d.length; i += 4) s += (d[i] >> 4).toString(16) + (d[i + 1] >> 4).toString(16) + (d[i + 2] >> 4).toString(16) + (d[i + 3] > 100 ? '' : '_'); return s; };
/** Give the variants their art (the source thumb turned) and edge colours, then drop the ones that are the same tile again (a symmetric tile turned: same heights, same edge profiles, same art). thumbs: id -> canvas. Returns { kept, dropped }. */
export function xfFinish(ctx, variants, thumbs, edgeSig) {
  const seen = new Map(), key = t => JSON.stringify([t.h9, t.meshEdge]) + '|' + (thumbs.get(t.id) ? artKey(thumbs.get(t.id)) : '');
  for (const t of ctx.tileById.values()) if (!t.xf && !t.margin?.[0]) seen.set(t.src?.id || t.id, new Set([key(t)]));
  let kept = 0, dropped = 0;
  for (const v of variants) { const c = thumbs.get(v.src.id); if (c) { const o = xfCanvas(c, v.xf); thumbs.set(v.id, o); v.sig = edgeSig(o); } else thumbs.set(v.id, null);
    const set = seen.get(v.src.id) || new Set(); seen.set(v.src.id, set); const kk = key(v); if (set.has(kk)) { ctx.tileById.delete(v.id); for (const r in ctx.pool) { const i = ctx.pool[r].indexOf(v); if (i >= 0) ctx.pool[r].splice(i, 1); } thumbs.delete(v.id); dropped++; } else { set.add(kk); kept++; } }
  return { kept, dropped };
}
