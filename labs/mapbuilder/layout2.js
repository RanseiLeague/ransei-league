// Map Builder: LAYOUT v2, archetype layouts. DESIGN CHOICE, NOT ROM. Decided by the user (2026-12-04): archetypes CROSSING (a curved or diagonal river / moat band with fords)
// and ARCHIPELAGO (islands joined by causeways); symmetry is FREE-FORM and only checked by the scorer (reach ratio, dead cells, lanes), not forced; footprint fill 55..100 % of the bounding box for both;
// elongated boards (e.g. 8x12) are allowed; no feel-reference arena. Output has the shape generateLayout() returns, so the relief and tile layers take it unchanged.
//   generateLayout2({ seed, size: 9..11 | [W, H], kind: 'crossing' | 'archipelago' | 'mix', sym: 'free' | 'half', shape: 'any' | 'edge' | 'corner', water })
//     -> { ok, kind, shape, sym, W, H, cells: [{ play, role }], zones, lanes, M, attempt }
// sym 'half' draws everything 180-degree symmetric (the first cut); 'free' (default) draws the two armies' sides independently and lets the acceptance test judge fairness.
// shape 'edge': armies on opposite edges; 'corner': armies in opposite corners, a diagonal band / cut corners (the footprint becomes a hexagon or parallelogram instead of a box).
import { mulberry } from './gen.js';
import { measure } from './measure.js';
import { toMeasureLayout } from './layout.js';

const NB = [[1, 0], [-1, 0], [0, 1], [0, -1]], ring8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const idx = (g, x, y) => y * g.w + x, rot = (g, i) => g.w * g.h - 1 - i;   // g = { w, h }: the interior box (armies at the two ends of h); rot = the 180-degree turn of an index
const xy = (g, i) => [i % g.w, Math.floor(i / g.w)], inb = (g, x, y) => x >= 0 && y >= 0 && x < g.w && y < g.h;
const pickOf = (rnd, a) => a[Math.floor(rnd() * a.length)];

function connectedPlay(g, play) { const s = play.findIndex(Boolean); if (s < 0) return false; const seen = new Set([s]), st = [s]; while (st.length) { const a = st.pop(), [x, y] = xy(g, a); for (const [dx, dy] of NB) { const X = x + dx, Y = y + dy; if (!inb(g, X, Y)) continue; const j = idx(g, X, Y); if (play[j] && !seen.has(j)) { seen.add(j); st.push(j); } } } return seen.size === play.filter(Boolean).length; }

/** Cells cut off a corner as a triangle of side t (corner: 0 = top-left, 1 = top-right, 2 = bottom-left, 3 = bottom-right). */
function cornerTri(g, corner, t) { const out = []; for (let y = 0; y < t; y++) for (let x = 0; x < t - y; x++) out.push(idx(g, corner % 2 ? g.w - 1 - x : x, corner < 2 ? y : g.h - 1 - y)); return out; }
function cornerRect(g, corner, a, b) { const out = []; for (let y = 0; y < b; y++) for (let x = 0; x < a; x++) out.push(idx(g, corner % 2 ? g.w - 1 - x : x, corner < 2 ? y : g.h - 1 - y)); return out; }

/** Six start cells of one army at the bottom (top = false) or top end. mode 'edge': 1..3 rows deep, spread over 5+ columns, 2+ on the edge row; 'corner': the 6 cells nearest the corner column cxs (0 or w-1). */
let NZ = 6, NOBAND = false;   // NOBAND: crossing without its band (a water stamp from source tiles replaces it, generateLayout2 `stamp`)   // start cells per army (units per side, at least the ROM's 6); set by generateLayout2
function pickZone(rnd, g, play, top, mode, cxs, avoid = []) {
  for (let t = 0; t < 60; t++) {
    const row = d => top ? d : g.h - 1 - d;
    if (mode === 'corner') {
      const cand = []; for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { const i = idx(g, x, y); if (play[i] && !avoid.includes(i)) cand.push([Math.abs(x - cxs) + Math.abs(y - row(0)) + rnd() * 1.6, i]); }
      cand.sort((a, b) => a[0] - b[0]); const pick = cand.slice(0, NZ); if (pick.length < NZ || pick[NZ - 1][0] > 5.2 + (NZ - 6) * 0.45) continue; return pick.map(c => c[1]);
    }
    const depth = 1 + Math.floor(rnd() * 3), cand = []; for (let d = 0; d < depth; d++) for (let x = 0; x < g.w; x++) { const i = idx(g, x, row(d)); if (play[i] && !avoid.includes(i)) cand.push([x, i, d]); }
    if (cand.length < NZ) continue; const pick = [], pool = cand.slice();
    for (let k = 0; pick.length < NZ && k < 200 && pool.length; k++) { const j = Math.floor(rnd() * pool.length), c = pool[j]; if (c[2] > 0 && rnd() < 0.45) continue; pool.splice(j, 1); pick.push(c); }
    if (pick.length < NZ) continue; const xs = pick.map(c => c[0]); if (Math.max(...xs) - Math.min(...xs) + 1 < Math.min(NZ, g.w - 1) || pick.filter(c => c[2] === 0).length < 2) continue; return pick.map(c => c[1]);
  } return null;
}
/** Both armies. half: B = the half-turn of A with one cell moved; free: B picked on its own end. */
function zones(rnd, g, play, mode, free, cxA, cxB) {
  const zA = pickZone(rnd, g, play, false, mode, cxA); if (!zA) return null; let zB;
  if (!free) { zB = zA.map(i => rot(g, i)); if (zB.some(i => !play[i]) || zB.some(i => zA.includes(i))) return null;
    if (rnd() < 0.6) { const k = Math.floor(rnd() * NZ), [x, y] = xy(g, zB[k]), opts = NB.map(([dx, dy]) => [x + dx, y + dy]).filter(([X, Y]) => inb(g, X, Y) && Y <= 2 && play[idx(g, X, Y)] && !zB.includes(idx(g, X, Y))); if (opts.length) { const [X, Y] = pickOf(rnd, opts); zB[k] = idx(g, X, Y); } } }
  else { zB = pickZone(rnd, g, play, true, mode, cxB, zA); if (!zB || zB.some(i => zA.includes(i))) return null; }
  return [zA, zB];
}

/** CROSSING: a curved band across the middle (tilted into a diagonal for corner armies), 2..4 fords, bank bites and cut corners, armies on the far banks. */
function crossing(rnd, g, water0, shape, free) {
  const { w, h } = g, play = new Array(w * h).fill(true), role = new Array(w * h).fill('floor'), cx = (w - 1) / 2, cy = (h - 1) / 2, corner = shape === 'corner';
  const cxA = rnd() < 0.5 ? 0 : w - 1, cxB = free ? (rnd() < 0.9 ? w - 1 - cxA : cxA) : w - 1 - cxA;
  const amp = 0.4 + rnd() * Math.min(w, h) * 0.1, k = 2 * Math.PI / (w * (0.9 + rnd() * 0.8)), thick = 1.5 + rnd(), wet = water0 && rnd() < 0.7;
  // band rows per column: it must separate army A's corner from B's: A bottom-left (cxA 0) => the band runs top-left to bottom-right (rows grow with x)
  const sl = corner ? (cxA === 0 ? 1 : -1) * (0.5 + 0.4 * rnd()) * ((h - 1) / 2 - 2.2) / Math.max(1, (w - 1) / 2) : (rnd() - 0.5) * 0.3 * (h / w);
  const bandOf = [];
  for (let x = 0; x < w; x++) { const yc = cy + amp * Math.sin(k * (x - cx)) + sl * (x - cx), half = thick / 2 * Math.sqrt(1 + sl * sl), ys = []; for (let y = 0; y < h; y++) if (Math.abs(y - yc) <= half) ys.push(y); if (!ys.length) return null; if (!corner && (Math.min(...ys) < 2 || Math.max(...ys) > h - 3)) return null; bandOf.push(ys); }
  const nF = free ? 2 + Math.floor(rnd() * 3) : (w % 2 ? 2 + Math.floor(rnd() * 2) : 2 + 2 * Math.floor(rnd() * 2)), fords = new Set(); let ok = false;
  for (let t = 0; t < 60 && !ok; t++) { fords.clear();
    if (free) { for (let q = 0; q < 60 && fords.size < nF; q++) { const x = 1 + Math.floor(rnd() * (w - 2)); if ([...fords].some(f => Math.abs(f - x) < 2)) continue; fords.add(x); } ok = fords.size === nF; }
    else { if (nF % 2) fords.add(Math.round(cx)); const pairs = Math.floor(nF / 2), xs = [], half = Math.floor(w / 2);
      for (let q = 0; q < 40 && xs.length < pairs; q++) { const x = 1 + Math.floor(rnd() * Math.max(1, half - 1)); if (xs.some(f => Math.abs(f - x) < 2) || (nF % 2 && Math.abs(x - Math.round(cx)) < 2)) continue; xs.push(x); }
      if (xs.length === pairs) { for (const x of xs) { fords.add(x); fords.add(w - 1 - x); } ok = true; } } }
  if (!ok) return null;
  if (!NOBAND) for (let x = 0; x < w; x++) if (!fords.has(x)) for (const y of bandOf[x]) { const i = idx(g, x, y); role[i] = wet ? 'water' : 'void'; if (!wet) play[i] = false; }
  // protected cells: the armies' ends (edge mode: 3 rows; corner mode: a neighbourhood of each army corner)
  const prot = new Set(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (!corner) { if (y < 3 || y > h - 4) prot.add(idx(g, x, y)); } else if (Math.abs(x - cxA) + (h - 1 - y) <= 5 || Math.abs(x - cxB) + y <= 5) prot.add(idx(g, x, y)); }
  const cut = list => { const fine = list.filter(i => !prot.has(i) && play[i] && role[i] === 'floor'); if (!fine.length) return; for (const i of fine) play[i] = false; if (!connectedPlay(g, play)) for (const i of fine) play[i] = true; };
  if (corner) for (const c of [0, 1, 2, 3]) { const isZone = c < 2 ? (c % 2 ? w - 1 : 0) === cxB : (c % 2 ? w - 1 : 0) === cxA; if (!isZone && rnd() < 0.85) { const t = 3 + Math.floor(rnd() * 3), tri = cornerTri(g, c, t); cut(tri); if (!free) cut(tri.map(i => rot(g, i))); } }
  const full = rnd() < 0.2, target = full ? w * h : Math.round(w * h * (0.6 + 0.35 * rnd())), alive = () => play.filter(Boolean).length;
  for (let k2 = 0; k2 < 80 && alive() > target; k2++) {   // bank bites on the sides, away from the armies' ends
    const a = 1 + Math.floor(rnd() * 2), b = 1 + Math.floor(rnd() * 3), y0 = 3 + Math.floor(rnd() * Math.max(1, h - 6 - b)), left = rnd() < 0.5, cells = []; for (let j = 0; j < b; j++) for (let i = 0; i < a; i++) cells.push(idx(g, left ? i : w - 1 - i, y0 + j));
    cut(cells); if (!free) cut(cells.map(i => rot(g, i))); }
  for (let i = 0; i < w * h; i++) if (!play[i] && role[i] === 'floor') role[i] = 'rim';
  const z = zones(rnd, g, play, corner ? 'corner' : 'edge', free, cxA, cxB); if (!z) return null; for (const i of z[0]) role[i] = 'zoneA'; for (const i of z[1]) role[i] = 'zoneB';
  return { w, h, play, role, zA: z[0].map(i => xy(g, i)), zB: z[1].map(i => xy(g, i)), L: fords.size };
}

/** ARCHIPELAGO: a shore island per army, 1..3 middle islands, causeways of 1-wide floor between them, everything else void; corners can be cut away (hexagon / diamond outline). */
function archipelago(rnd, g, shape, free) {
  const { w, h } = g, own = new Array(w * h).fill(-1), islands = [], corner = shape === 'corner', cx = (w - 1) / 2, cy = (h - 1) / 2, area = w * h;
  const cxA = rnd() < 0.5 ? 0 : w - 1, cxB = free ? (rnd() < 0.9 ? w - 1 - cxA : cxA) : w - 1 - cxA;
  const blockCells = list => { for (const i of list) own[i] = -2; };   // cut corners: nothing may grow there
  for (const c of [0, 1, 2, 3]) {
    if (corner) { const isZone = c < 2 ? (c % 2 ? w - 1 : 0) === cxB : (c % 2 ? w - 1 : 0) === cxA; if (!isZone && rnd() < 0.9) { const tri = cornerTri(g, c, 3 + Math.floor(rnd() * 3)); blockCells(tri); if (!free) blockCells(tri.map(i => rot(g, i))); } }
    else if (rnd() < 0.3) { const r = cornerRect(g, c, 1 + Math.floor(rnd() * 2), 2 + Math.floor(rnd() * 2)); blockCells(r); if (!free) blockCells(r.map(i => rot(g, i))); } }
  const near = (i, skip) => { const [x, y] = xy(g, i); return ring8.some(([dx, dy]) => { const X = x + dx, Y = y + dy; return inb(g, X, Y) && own[idx(g, X, Y)] >= 0 && !skip.includes(own[idx(g, X, Y)]); }); };
  const growBlob = (seedCells, size, id, rows, sym) => {   // compact random growth; sym: add the half-turn copy of every cell (centre island)
    const set = new Set(), add = i => { set.add(i); own[i] = id; }; for (const i of seedCells) if (own[i] === -1) add(i);
    for (let t = 0; set.size < size && t < 500; t++) { const fr = []; for (const i of set) { const [x, y] = xy(g, i); for (const [dx, dy] of NB) { const X = x + dx, Y = y + dy; if (!inb(g, X, Y) || Y < rows[0] || Y > rows[1]) continue; const j = idx(g, X, Y); if (own[j] === -1 && !near(j, [id])) { const kk = NB.filter(([ax, ay]) => set.has(idx(g, Math.min(w - 1, Math.max(0, X + ax)), Math.min(h - 1, Math.max(0, Y + ay))))).length; for (let q = 0; q < kk * kk; q++) fr.push(j); } } }
      if (!fr.length) break; const j = pickOf(rnd, fr); add(j); if (sym) { const r = rot(g, j); if (own[r] === -1) add(r); } }
    return [...set];
  };
  const runFor = (cxs, top) => { const run = [], row = d => top ? d : h - 1 - d; if (corner) { for (let d = 0; d < 2; d++) for (let i = 0; i < 4 - d; i++) run.push(idx(g, cxs === 0 ? i : w - 1 - i, row(d))); } else { const w0 = Math.min(w, 6 + Math.floor(rnd() * 3)), x0 = Math.floor(rnd() * (w - w0 + 1)); for (let i = 0; i < w0; i++) run.push(idx(g, x0 + i, row(0))); } return run; };
  const edgeRows = top => top ? [0, 3] : [h - 4, h - 1];
  const A = growBlob(runFor(cxA, false), Math.round(area * (0.17 + 0.1 * rnd())), 0, edgeRows(false), false); if (A.length < 10) return null; islands.push(A);
  let B; if (!free) { B = A.map(i => rot(g, i)); if (B.some(i => own[i] !== -1 || near(i, [1]))) return null; for (const i of B) own[i] = 1; }
  else { B = growBlob(runFor(cxB, true), Math.round(area * (0.17 + 0.1 * rnd())), 1, edgeRows(true), false); if (B.length < 10) return null; } islands.push(B);
  const mids = free ? 1 + Math.floor(rnd() * 3) : (w % 2 && h % 2 ? [1, 2, 3][Math.floor(rnd() * 3)] : 2);
  if (!free && mids % 2) { const id = islands.length, c0 = idx(g, Math.round(cx), Math.round(cy)); if (own[c0] !== -1) return null; islands.push(growBlob([c0], 4 + 2 * Math.floor(rnd() * 4), id, [2, h - 3], true)); }
  const pairs = free ? mids : Math.floor(mids / 2);
  for (let p = 0; p < pairs; p++) {
    let done = false; for (let t = 0; t < 40 && !done; t++) { const x = 1 + Math.floor(rnd() * (w - 2)), y = 2 + Math.floor(rnd() * (h - 4)), s = idx(g, x, y), r = rot(g, s); if (own[s] !== -1 || near(s, [])) continue; if (!free && (own[r] !== -1 || near(r, []) || Math.hypot(x - (w - 1 - x), y - (h - 1 - y)) < 3)) continue;
      const id = islands.length, set = growBlob([s], 4 + Math.floor(rnd() * 7), id, [2, h - 3], false); if (set.length < 3) { for (const i of set) own[i] = -1; continue; } islands.push(set);
      if (!free) { const copy = set.map(i => rot(g, i)); if (copy.some(i => own[i] !== -1 || near(i, [id]))) { for (const i of set) own[i] = -1; islands.pop(); continue; } for (const i of copy) own[i] = id + 1; islands.push(copy); }
      done = true; }
    if (!done && !free) return null; }
  const play = own.map(o => o >= 0), links = [], carve = path => { for (const i of path) { play[i] = true; own[i] = 99; } };
  const bfs = (from, toSet, longest) => { const prev = new Map(), q = from.slice(), isFrom = new Set(from); for (const i of from) prev.set(i, -1); for (let k = 0; k < q.length; k++) { const a = q[k]; if (toSet.has(a) && !isFrom.has(a)) { const path = []; for (let i = prev.get(a); i !== -1 && !isFrom.has(i); i = prev.get(i)) path.push(i); return path.length <= longest ? path : null; } const [x, y] = xy(g, a); for (const [dx, dy] of NB) { const X = x + dx, Y = y + dy; if (!inb(g, X, Y)) continue; const j = idx(g, X, Y); if (prev.has(j) || own[j] === -2 || (own[j] >= 0 && !toSet.has(j))) continue; prev.set(j, a); q.push(j); } } return null; };
  const link = (i, j) => { const p = bfs(islands[i], new Set(islands[j]), 5); if (!p) return false; carve(p); if (!free) carve(p.map(q => rot(g, q))); links.push([i, j]); return true; };
  const comp = islands.map((_, i) => i), find = i => comp[i] === i ? i : (comp[i] = find(comp[i]));
  for (let t = 0; t < 14; t++) { if (new Set(islands.map((_, i) => find(i))).size === 1) break; let best = null;
    for (let i = 0; i < islands.length; i++) for (let j = i + 1; j < islands.length; j++) if (find(i) !== find(j)) { const p = bfs(islands[i], new Set(islands[j]), 5); if (p && (!best || p.length < best[0])) best = [p.length, i, j]; }
    if (!best) return null; if (!link(best[1], best[2])) return null; const a = find(best[1]), b = find(best[2]); comp[a] = b;
    if (!free) { const ri = islands.findIndex(s => s.includes(rot(g, islands[best[1]][0]))), rj = islands.findIndex(s => s.includes(rot(g, islands[best[2]][0]))); if (ri >= 0 && rj >= 0) { const x = find(ri), y = find(rj); if (x !== y) comp[x] = y; } } }
  if (new Set(islands.map((_, i) => find(i))).size !== 1) return null;
  const extra = 1 + Math.floor(rnd() * 2); for (let e = 0; e < extra; e++) for (let t = 0; t < 12; t++) { const i = Math.floor(rnd() * islands.length), j = Math.floor(rnd() * islands.length); if (i === j || links.some(([a, b]) => (a === i && b === j) || (a === j && b === i))) continue; if (link(i, j)) break; }
  const role = play.map(p => p ? 'floor' : 'rim'), z = zones(rnd, g, play, corner ? 'corner' : 'edge', free, cxA, cxB); if (!z) return null; for (const i of z[0]) role[i] = 'zoneA'; for (const i of z[1]) role[i] = 'zoneB';
  return { w, h, play, role, zA: z[0].map(i => xy(g, i)), zB: z[1].map(i => xy(g, i)), L: Math.max(2, links.length) };
}

/** b is drawn in an interior box w x h with the armies at the two ends of h (the long side); embed adds the 1-cell rim and a random flip / transpose. W x H wanted: W > H forces the transpose (long side horizontal). */
function embedRect(b, W, H, rnd) {
  const tr = W > H || (W === H && rnd() < 0.5), fx = rnd() < 0.5, fy = rnd() < 0.5, map = (x, y) => { let X = fx ? b.w - 1 - x : x, Y = fy ? b.h - 1 - y : y; if (tr) [X, Y] = [Y, X]; return [X + 1, Y + 1]; };
  const cells = Array.from({ length: W * H }, () => ({ play: false, role: 'rim' })), idxW = (x, y) => y * W + x;
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) { const [X, Y] = map(x, y), r = b.role[y * b.w + x], playable = b.play[y * b.w + x]; cells[idxW(X, Y)] = { play: playable, role: playable || r !== 'rim' ? r : 'rim' }; }
  const zi = z => z.map(([x, y]) => { const [X, Y] = map(x, y); return idxW(X, Y); });
  return { W, H, cells, zones: [zi(b.zA), zi(b.zB)] };
}

/** Lays a source-tile stamp (corner block of a source arena: w x h, `tiles` with margin tiles, `water` per cell) into the SAME corner of the board, so the source's void margin is the board's rim; clear of both start zones.
 *  Its play cells become floor, its water cells role 'water', its margin cells rim. lay.stamp = { x0, y0, w, h, corner }. */
function putStamp(lay, st, rnd) {
  const { W, H } = lay, zs = new Set([...lay.zones[0], ...lay.zones[1]]); if (st.w > W - 2 || st.h > H - 2) return false;
  const x0 = st.corner[1] === 'L' ? 0 : W - st.w, y0 = st.corner[0] === 'T' ? 0 : H - st.h;
  for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) if (zs.has((y0 + j) * W + x0 + i)) return false;
  for (const [t, i, j] of st.tiles) lay.cells[(y0 + j) * W + x0 + i] = t.margin[0] || t.terrain[0] === 26 ? { play: false, role: 'rim' } : { play: true, role: st.water[j * st.w + i] ? 'water' : 'floor' };
  lay.stamp = { x0, y0, w: st.w, h: st.h, corner: st.corner }; return true;
}

export function generateLayout2({ seed = 1, size = 11, kind = 'mix', sym = 'free', shape = 'any', attempts = 200, water = true, units = 6, maxDist: maxDistOpt = 0, stamp = null } = {}) {
  NZ = Math.max(6, units | 0); NOBAND = !!stamp && !stamp.structure && stamp.kind !== 'structure';   // stamp { w, h, water: [bool] row-major }: a w x h block of real source tiles laid in the middle; its water cells are the layout's water (design choice, not ROM)
  const [W, H] = Array.isArray(size) ? size : [size, size], g = { w: Math.min(W, H) - 2, h: Math.max(W, H) - 2 }, free = sym !== 'half', area = g.w * g.h, minPlay = Math.max(30, Math.round(0.53 * area)), maxDist = maxDistOpt || Math.max(8, Math.max(W, H) - 3, Math.round(0.6 * Math.max(W, H) + 0.4 * Math.min(W, H))); /* start distance up to ~60 % of the long side */ let last = null;
  for (let a = 0; a < attempts; a++) {
    const rnd = mulberry(seed * 7919 + a * 104729), k = kind === 'mix' ? (rnd() < 0.5 ? 'crossing' : 'archipelago') : kind, sh = shape === 'any' ? (rnd() < 0.5 ? 'corner' : 'edge') : shape;
    const b = k === 'crossing' ? crossing(rnd, g, water, sh, free) : archipelago(rnd, g, sh, free); if (!b) continue;
    const lay = embedRect(b, W, H, rnd); if (stamp && !putStamp(lay, stamp, rnd)) continue; lay.lanes = Math.min(6, b.L); lay.kind = k; lay.shape = sh; lay.sym = free ? 'free' : 'half'; const M = measure(toMeasureLayout(lay)); lay.lanes = Math.min(lay.lanes, M.lanes ?? lay.lanes); lay.M = M; lay.attempt = a + 1; last = lay;   // lanes asked of the relief / solver = the routes the layout really has (causeways that join into one route count once)
    const fair = M.reachRatio === undefined || M.reachRatio >= 0.57;   // R7: fairness is judged by the scorer's reach ratio, not by symmetry
    if (M.connected && M.deadCells === 0 && M.playable >= minPlay && M.zoneMinManhattan >= 2 && M.zoneMinManhattan <= maxDist && M.bboxFill >= 0.55 && fair) return { ok: true, seed, size: Math.max(W, H), ...lay };
  }
  return { ok: false, seed, size: Math.max(W, H), ...(last || { W, H, cells: [], zones: [[], []] }) };
}

/** Text picture of a layout, for logs: # floor, ~ water, A / B zones, . outside. */
export function drawLayout(lay) { const rows = []; for (let y = 0; y < lay.H; y++) { let s = ''; for (let x = 0; x < lay.W; x++) { const c = lay.cells[y * lay.W + x]; s += c.role === 'zoneA' ? 'A' : c.role === 'zoneB' ? 'B' : c.role === 'water' ? '~' : c.play ? '#' : '.'; } rows.push(s); } return rows.join('\n'); }
