// Map Builder: random map generator (no DOM, runs in the browser and in node). Input = the family context of family.js; output = an authored map (tile ids + starts + metadata).
// Method: (1) a region field (water blobs from low-frequency noise, surface patches) says what each cell would like to be; (2) a backtracking solver (the composer's search) fills every cell with
// a tile whose borders fit all placed neighbours (source-adjacent = known good, else equal border profile), trying first the tile that CONTINUES the neighbour in its own source arena, then the
// region's wish, then weighted random with a repeat penalty; locked cells stay; (3) props are stamped where they fit with zero mismatches; (4) two mirrored 6-cell start zones are chosen on walkable
// cells; (5) the map is validated (walking path, two vertex-disjoint paths = choke >= 2, no dead cells, equal reach). Heights are never invented: only the library's own slopes appear.
import { roleOf, profileOk, sourceAdj, isFlat } from './graph.js';
import { UPL, DNL } from './measure.js';
import { banned } from './feature.js';

export const WATER = 2, BLOCK = new Set([2, 3, 23, 24, 26]);   // terrain ids that no ground unit walks on (core movement.ts: water / electric / blocked / void)
export const mulberry = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const ring = (x, y, W, H) => x <= 1 || y <= 1 || x >= W - 2 || y >= H - 2;
const pairOk = (a, b, dx, dy, loose) => sourceAdj(a, b, dx, dy) || profileOk(dx ? a.meshEdge.E : a.meshEdge.S, dx ? b.meshEdge.W : b.meshEdge.N, loose);
/** mismatches of tile t at (x, y) against the placed neighbours of `board` (ids) */
export function badAt(ctx, board, t, x, y, W, H) {
  const T = ctx.T; let bad = 0;
  const L = x ? T(board[y][x - 1]) : null, R = x < W - 1 ? T(board[y][x + 1]) : null, U = y ? T(board[y - 1][x]) : null, D = y < H - 1 ? T(board[y + 1][x]) : null;
  if (L && !pairOk(L, t, 1, 0, ring(x, y, W, H) || ring(x - 1, y, W, H))) bad++; if (R && !pairOk(t, R, 1, 0, ring(x, y, W, H) || ring(x + 1, y, W, H))) bad++;
  if (U && !pairOk(U, t, 0, 1, ring(x, y, W, H) || ring(x, y - 1, W, H))) bad++; if (D && !pairOk(t, D, 0, 1, ring(x, y, W, H) || ring(x, y + 1, W, H))) bad++;
  return bad;
}
export const boardBad = (ctx, board, W, H) => { let n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = ctx.T(board[y][x]); if (t) { const R = x < W - 1 ? ctx.T(board[y][x + 1]) : null, D = y < H - 1 ? ctx.T(board[y + 1][x]) : null; if (R && !pairOk(t, R, 1, 0, ring(x, y, W, H) || ring(x + 1, y, W, H))) n++; if (D && !pairOk(t, D, 0, 1, ring(x, y, W, H) || ring(x, y + 1, W, H))) n++; } } return n; };

/** Region wishes: label[y][x] = 'water' | surface texture | null. water: share of the interior (0..1) from smoothed lattice noise; patches: number of surface blobs. */
export function regionField(rnd, W, H, { water = 0, patches = 0 }, surfaces) {
  const lab = Array.from({ length: H }, () => Array(W).fill(null)), n = Math.ceil(Math.max(W, H) / 3) + 2, lat = Array.from({ length: n }, () => Array.from({ length: n }, rnd));
  const sm = t => t * t * (3 - 2 * t), noise = (x, y) => { const gx = x / 3, gy = y / 3, i = Math.floor(gx), j = Math.floor(gy), fx = sm(gx - i), fy = sm(gy - j); const a = lat[j][i], b = lat[j][i + 1], c = lat[j + 1][i], d = lat[j + 1][i + 1]; return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy; };
  const vals = []; for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) vals.push(noise(x, y)); vals.sort((p, q) => p - q);
  const thr = water > 0 ? vals[Math.min(vals.length - 1, Math.floor(vals.length * water))] : -1;
  for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) if (noise(x, y) < thr) lab[y][x] = 'water';
  for (let k = 0; k < patches && surfaces.length; k++) { const cx = 3 + Math.floor(rnd() * (W - 6)), cy = 3 + Math.floor(rnd() * (H - 6)), r = 1.5 + rnd() * 1.5, s = surfaces[Math.floor(rnd() * surfaces.length)]; for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) if (lab[y][x] === null && Math.hypot(x - cx, y - cy) + (noise(x * 1.7, y * 1.7) - .5) * 1.5 < r) lab[y][x] = s; }
  return lab;
}

/** Fill the board. locked: board of ids kept as they are (or null). Returns {board, tries, steps} or null. */
export function solve(ctx, W, H, rnd, { labels, locked, allowWater, repeatPenalty = 0.35, cohesion = 0.6, seam = 0, maxTries = 400, ms = 2500 }) {
  const T = ctx.T, cells = []; const fixed = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => locked?.[y]?.[x] || null));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!fixed[y][x]) cells.push([x, y]);
  const t0 = Date.now(); let tries = 0, steps = 0;
  const nxt = (t, dx, dy) => `${t.map}:${t.cx + dx},${t.cy + dy}`;
  while (tries < maxTries && Date.now() - t0 < ms) {
    tries++; const board = fixed.map(r => r.slice()), used = new Map(); let st = 0;
    const cand = cells.map(([x, y]) => (ctx.pool[roleOf(x, y, W, H)] || []).filter(t => !banned(t)).filter(t => allowWater || t.terrain[0] !== WATER || labels?.[y]?.[x] === 'water').map(t => [rnd(), t]));
    const rec = i => {
      if (i === cells.length) return true; if (++st > 1500) return false; const [x, y] = cells[i], L = x ? T(board[y][x - 1]) : null, U = y ? T(board[y - 1][x]) : null, lab = labels?.[y]?.[x] ?? null;
      const want = new Set([L && nxt(L, 1, 0), U && nxt(U, 0, 1)].filter(Boolean));
      const ec0 = ctx.edgeCost, ec = ec0 && ((p, q, d) => ec0(p, q, d) * (p.terrain[0] === WATER || q.terrain[0] === WATER ? 0.1 : 1));   // a pond edge is a deliberate hard edge: the colour match is not asked of it
      const scored = cand[i].map(([r, t]) => [(seam && ec ? seam * ((L ? ec(L, t, 'E') : 0) + (U ? ec(U, t, 'S') : 0) + (x < W - 1 && fixed[y][x + 1] ? ec(t, T(fixed[y][x + 1]), 'E') : 0) + (y < H - 1 && fixed[y + 1][x] ? ec(t, T(fixed[y + 1][x]), 'S') : 0)) : 0) + (want.has(t.id) ? 0 : cohesion) + (lab === 'water' ? (t.terrain[0] === WATER ? 0 : 0.7) : lab && lab !== 'water' ? (t.surface === lab ? 0 : 0.5) : (t.terrain[0] === WATER ? 0.7 : 0)) + r * 1.2 + (used.get(t.id) || 0) * repeatPenalty, t]).sort((a, b) => a[0] - b[0]);
      for (const [, t] of scored) { if (badAt(ctx, board, t, x, y, W, H)) continue; board[y][x] = t.id; used.set(t.id, (used.get(t.id) || 0) + 1); if (rec(i + 1)) return true; used.set(t.id, used.get(t.id) - 1); }
      board[y][x] = null; return false;
    };
    steps += st; if (rec(0)) return { board, tries, steps }; steps += st;
  }
  return null;
}

/** Stamp up to n props where every touched border fits (zero mismatches). */
export function dress(ctx, board, W, H, rnd, n, locked) {
  let placed = 0;
  for (let a = 0; a < 60 && placed < n && ctx.stamps.length; a++) {
    const s = ctx.stamps[Math.floor(rnd() * ctx.stamps.length)], x = 2 + Math.floor(rnd() * Math.max(1, W - 4 - s.w + 1)), y = 2 + Math.floor(rnd() * Math.max(1, H - 4 - s.h + 1));
    if (x + s.w > W - 2 || y + s.h > H - 2) continue; if (locked && s.tiles.some((r, j) => r.some((_, i) => locked[y + j]?.[x + i]))) continue;
    const save = board.map(r => r.slice()); for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) if (s.tiles[j][i]) board[y + j][x + i] = s.tiles[j][i];
    if (boardBad(ctx, board, W, H) > boardBad(ctx, save, W, H)) { for (let j = 0; j < H; j++) board[j] = save[j]; continue; } placed++;
  }
  return placed;
}

// ---- walking graph (core movement.ts rules on the tile heights: ground unit up 3.0 / down 4.0 game units = 75 / 100 grid units (h9 are grid units, 25 per game unit) on the shared edge midpoints, no water / void / blocked / margin cells) ----
const UP = UPL, DOWN = DNL, DIRS = [[0, -1, 1, 7], [1, 0, 5, 3], [0, 1, 7, 1], [-1, 0, 3, 5]];   // dx, dy, own edge-mid h9 index, neighbour's
export function walkGraph(ctx, board, W, H) {
  const T = ctx.T, ok = (x, y) => { const t = T(board[y]?.[x]); return !!t && !t.margin[0] && !BLOCK.has(t.terrain[0]) && t.cls !== 'empty'; };
  const adj = Array.from({ length: W * H }, () => []);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (!ok(x, y)) continue; const a = T(board[y][x]); for (const [dx, dy, ia, ib] of DIRS) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H || !ok(nx, ny)) continue; const b = T(board[ny][nx]), dh = b.h9[0][ib] - a.h9[0][ia]; if (dh <= UP && -dh <= DOWN) adj[y * W + x].push(ny * W + nx); } }
  return { adj, ok };
}
const bfs = (adj, srcs, W, H) => { const d = new Int32Array(W * H).fill(-1), q = [...srcs]; for (const s of srcs) d[s] = 0; for (let i = 0; i < q.length; i++) for (const n of adj[q[i]]) if (d[n] < 0) { d[n] = d[q[i]] + 1; q.push(n); } return d; };
/** Number of vertex-disjoint paths (max 3) between two cell sets (unit node capacities, node splitting, augmenting paths). */
function disjointPaths(adj, A, B, N) {
  const cap = new Map(), g = Array.from({ length: 2 * N + 2 }, () => []), S = 2 * N, Tt = 2 * N + 1;
  const add = (u, v, c) => { g[u].push(v); g[v].push(u); cap.set(u * 4e5 + v, (cap.get(u * 4e5 + v) || 0) + c); cap.set(v * 4e5 + u, cap.get(v * 4e5 + u) || 0); };
  for (let v = 0; v < N; v++) { add(2 * v, 2 * v + 1, 1); for (const w of adj[v]) add(2 * v + 1, 2 * w, 1); }
  for (const a of A) add(S, 2 * a, 1); for (const b of B) add(2 * b + 1, Tt, 1);
  let flow = 0;
  for (let it = 0; it < 3; it++) { const prev = new Int32Array(2 * N + 2).fill(-1); prev[S] = S; const q = [S]; for (let i = 0; i < q.length && prev[Tt] < 0; i++) for (const v of g[q[i]]) if (prev[v] < 0 && cap.get(q[i] * 4e5 + v) > 0) { prev[v] = q[i]; q.push(v); } if (prev[Tt] < 0) break; for (let v = Tt; v !== S; v = prev[v]) { cap.set(prev[v] * 4e5 + v, cap.get(prev[v] * 4e5 + v) - 1); cap.set(v * 4e5 + prev[v], cap.get(v * 4e5 + prev[v]) + 1); } flow++; }
  return flow;
}

/** Two point-symmetric 3x2 / 2x3 start zones on walkable interior cells; returns {a: [[x,y]...], b: [...]} or null. */
export function pickStarts(ctx, board, W, H, rnd) {
  const { ok } = walkGraph(ctx, board, W, H);
  for (let a = 0; a < 80; a++) {
    const horiz = rnd() < .5, zw = horiz ? 3 : 2, zh = horiz ? 2 : 3, ax = 2 + Math.floor(rnd() * (W - 4 - zw + 1)), ay = 2 + Math.floor(rnd() * Math.max(1, Math.floor((H - 4) / 2) - zh + 1));
    const A = [], B = []; let good = true; for (let j = 0; j < zh && good; j++) for (let i = 0; i < zw; i++) { const x = ax + i, y = ay + j, mx = W - 1 - x, my = H - 1 - y; if (!ok(x, y) || !ok(mx, my)) { good = false; break; } A.push([x, y]); B.push([mx, my]); }
    if (!good) continue; if (A.some(([x, y]) => B.some(([u, v]) => u === x && v === y))) continue;
    const hA = A.map(([x, y]) => ctx.T(board[y][x]).h9[0][4]), hB = B.map(([x, y]) => ctx.T(board[y][x]).h9[0][4]); if (Math.abs(Math.max(...hA) - Math.max(...hB)) > 100) continue;
    return { a: A, b: B };
  }
  return null;
}
/** Automatic checks (the arena_quality movement-graph subset that does not need the game core): path, choke >= 2, dead cells, reach fairness. */
export function validate(ctx, board, W, H, starts) {
  const { adj, ok } = walkGraph(ctx, board, W, H), idx = ([x, y]) => y * W + x, A = starts.a.map(idx), B = starts.b.map(idx);
  const dA = bfs(adj, A, W, H), dB = bfs(adj, B, W, H), walk = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ok(x, y)) walk.push(y * W + x);
  const reaches = A.some(a => dB[a] >= 0), path = Math.min(...A.map(a => dB[a]).filter(v => v >= 0), 999), dead = walk.filter(v => dA[v] < 0).length;
  const choke = reaches ? disjointPaths(adj, A, B, W * H) : 0, reach = (d, k) => walk.filter(v => d[v] >= 0 && d[v] <= k).length, ra = reach(dA, 4), rb = reach(dB, 4), fair = Math.min(ra, rb) / Math.max(ra, rb);
  const problems = []; if (!reaches) problems.push('zones not connected'); if (choke < 2) problems.push('choke width < 2'); if (dead > 0) problems.push(`${dead} dead cell(s)`); if (fair < 0.8) problems.push(`unfair reach ${ra}/${rb}`); if (path < Math.max(2, W - 7)) problems.push('zones too close');
  return { ok: !problems.length, problems, path, choke, dead, walkable: walk.length, reachA: ra, reachB: rb };
}

/** One complete attempt chain: regions -> solve -> props -> starts -> validate; regenerates (new sub-seed) until the validation passes or `attempts` run out. */
export function generate(ctx, { seed = 1, size = 11, water = 0, patches = 1, props = 1, locked = null, attempts = 25, cohesion = 0.6, seam = 0 } = {}) {
  const W = size, H = size, t0 = Date.now(); let last = null, solves = 0, tries = 0;
  const surfaces = ctx.graph.brushes.map(b => b.surface);
  for (let a = 0; a < attempts; a++) {
    const rnd = mulberry(seed * 7919 + a * 104729), labels = regionField(rnd, W, H, { water, patches }, surfaces);
    const r = solve(ctx, W, H, rnd, { labels, locked, allowWater: false, cohesion, seam, ms: 1200 }); if (!r) continue; solves++; tries += r.tries;
    const placed = dress(ctx, r.board, W, H, rnd, props, locked), starts = pickStarts(ctx, r.board, W, H, rnd); if (!starts) { last = { board: r.board, fail: 'no start zones' }; continue; }
    const v = validate(ctx, r.board, W, H, starts); last = { board: r.board, starts, v, placed };
    if (v.ok) return { ok: true, attempt: a + 1, solves, tries, ms: Date.now() - t0, ...last, W, H, seed, opts: { water, patches, props, cohesion, seam } };
  }
  return { ok: false, attempts, solves, tries, ms: Date.now() - t0, ...(last || {}), W, H, seed, opts: { water, patches, props, cohesion, seam } };
}
export const uniqueTiles = board => new Set(board.flat().filter(Boolean)).size;
export const toMap = (g, ctx, { name, family, shell }) => ({ format: 1, kind: 'authored-map', note: "tile ids + metadata only: the tiles are generated from the player's own ROM (tools/map_tiles.mjs); no geometry here", name, family, w: g.W, h: g.H, shell, tileSize: 1, tiles: g.board, starts: g.starts, generator: { seed: g.seed, opts: g.opts, validation: g.v ? { path: g.v.path, choke: g.v.choke, dead: g.v.dead, reachA: g.v.reachA, reachB: g.v.reachB } : null } });

/** Novelty: share of the neighbouring pairs inside the playable interior that are NOT neighbours in their own source arena (new junctions), and the number of source arenas used. */
export function novelty(ctx, board, W, H) {
  let n = 0, tot = 0; const maps = new Set();
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const t = ctx.T(board[y][x]); if (!t) continue; maps.add(t.map); const R = ctx.T(board[y][x + 1]), D = ctx.T(board[y + 1][x]); if (x < W - 3 && R) { tot++; if (!sourceAdj(t, R, 1, 0)) n++; } if (y < H - 3 && D) { tot++; if (!sourceAdj(t, D, 0, 1)) n++; } }
  return { junctions: tot ? n / tot : 0, sources: maps.size };
}

/** Mean colour-seam cost over all neighbouring pairs of the playable interior (needs ctx.edgeCost, i.e. the rendered tile art); lower = calmer ground. */
export function seamScore(ctx, board, W, H) {
  if (!ctx.edgeCost) return null; let s = 0, n = 0;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const t = ctx.T(board[y][x]), R = ctx.T(board[y][x + 1]), D = ctx.T(board[y + 1][x]); const wet = u => u?.terrain[0] === WATER;   // pond edges are deliberate hard edges, not counted
    if (x < W - 3 && t && R && !wet(t) && !wet(R)) { s += ctx.edgeCost(t, R, 'E'); n++; } if (y < H - 3 && t && D && !wet(t) && !wet(D)) { s += ctx.edgeCost(t, D, 'S'); n++; } }
  return n ? s / n : 0;
}
