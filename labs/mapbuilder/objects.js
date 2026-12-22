// Generated-map OBJECTS, step 1: decor / blocker props (design choice, not ROM; data/design/map_props.json, user scope decision 2026-12-05: pure decor and blockers from the 'include' kinds of map_object_kinds.json).
// Placed AFTER the tile solve (the board, relief and features are final), behind a lab switch, deterministic from the seed, never touching the invariants of the finished map:
//   * walkable graph = the strict core rule of measure.js (up 3.0 / down 4.0 raw units per step); a BLOCKING object removes its cell from it,
//   * after every placement the zones stay connected, 0 walkable cells become unreachable from both zones (dead cells), the two zones' 4-step reach ratio does not fall by more than REACH_SLACK, and the shortest zone-to-zone path grows by at most PATH_SLACK,
//   * never on a start zone (or within 2 cells of it), a feature / stamp cell, a non-flat cell, a prop tile, water or a banned ground; blockers keep a gap of one cell to each other (logs may touch end to end),
//   * mirror balance: the running sum of (distance to zone A - distance to zone B) of the blockers stays within BALANCE.
//   placeProps({ W, H, cells, zones, reserved, seed, themes, variants }, propsJson) -> { objects: [GimmickPlacement + kind], report }
//   cells = measure.js cell records ({ play, t, h9, prop }) row-major, zones = [[cell idx], [cell idx]], themes = ids of the board's themes (primary first: weight 1, others 0.5), variants = { type: count of prop variants } (optional).
import { mulberry } from './gen.js';
import { BLOCK, UPL, DNL, N4 } from './measure.js';
export const REACH_SLACK = 0.05, PATH_SLACK = 3, BALANCE = 2, ZONE_GAP = 2, BAD_GROUND = new Set([1, 5, 7]), ROLLING = new Set(['boulder', 'log']), ROLL_MAX = 3;

/** Walkability graph helper over a board; `blocked` = Set of cell indices removed from it. */
export function walkGraph(W, H, cells) {
  const walk = i => cells[i].play && !BLOCK.has(cells[i].t), adj = Array.from({ length: W * H }, () => []);
  for (let i = 0; i < W * H; i++) { if (!walk(i)) continue; const x = i % W, y = (i - x) / W; for (const [dx, dy, ia, ib] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (!walk(j)) continue; const dh = cells[j].h9[ib] - cells[i].h9[ia]; if (dh <= UPL && -dh <= DNL) adj[i].push(j); } }
  return { walk, adj };
}
/** BFS distances from `src` over `adj`, skipping `blocked` cells (-1 = unreached). */
function bfs(adj, N, src, blocked) { const d = new Int32Array(N).fill(-1), q = []; for (const s of src) if (!blocked.has(s)) { d[s] = 0; q.push(s); } for (let k = 0; k < q.length; k++) for (const n of adj[q[k]]) if (d[n] < 0 && !blocked.has(n)) { d[n] = d[q[k]] + 1; q.push(n); } return d; }
/** The invariants of a blocked set: { connected, dead, ratio, path } (dead = walkable, unblocked cells reachable from neither zone; ratio = min / max of the cells within 4 steps of each zone; path = shortest zone-to-zone distance). */
export function stats(g, N, zones, blocked) {
  const dA = bfs(g.adj, N, zones[0], blocked), dB = bfs(g.adj, N, zones[1], blocked); let dead = 0, ra = 0, rb = 0, path = -1;
  const radj = g.radj || (g.radj = (() => { const r = Array.from({ length: N }, () => []); for (let i = 0; i < N; i++) for (const j of g.adj[i]) r[j].push(i); return r; })()), tA = bfs(radj, N, zones[0], blocked), tB = bfs(radj, N, zones[1], blocked);   // DIRECTED (2026-12-07): reverse BFS = cells with a walking path BACK to a zone; a cell entered by a drop that cannot be climbed counts as dead
  for (let i = 0; i < N; i++) { if (!g.walk(i) || blocked.has(i)) continue; if ((dA[i] < 0 && dB[i] < 0) || (tA[i] < 0 && tB[i] < 0)) dead++; if (dA[i] >= 0 && dA[i] <= 4) ra++; if (dB[i] >= 0 && dB[i] <= 4) rb++; }
  for (const b of zones[1]) if (dA[b] >= 0 && (path < 0 || dA[b] < path)) path = dA[b];
  return { connected: path >= 0 && zones[1].some(b => tA[b] >= 0), dead, ratio: Math.max(ra, rb) ? Math.min(ra, rb) / Math.max(ra, rb) : 1, path };
}
const shuffle = (a, rnd) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const flat = c => c.h9.every(v => Math.abs(v - c.h9[0]) <= 1.01);

export function placeProps({ W, H, cells, zones, reserved = new Set(), seed = 1, themes = [], variants = {} }, P) {
  const N = W * H, rnd = mulberry(seed * 7727 + 91), g = walkGraph(W, H, cells), plays = cells.filter(c => c.play).length, report = { wanted: {}, placed: {}, rejected: { ground: 0, invariant: 0, balance: 0, spacing: 0, push: 0 } };
  // kinds of the board: each theme's list, the first theme at full weight, the others at half; the same kind keeps its larger share
  // kinds of the board (user list 2026-12-06): the primary theme's list at full weight, an overlay's own row (`overlay: true`) at full weight ON TOP of its base list (union), any other theme (the run's secondary) at half; a row with `only: true` (Desert, Volcano) is used alone
  const want = new Map(), only = themes.find(id => P.themes[id]?.only), list = only ? [only] : themes;
  list.forEach((id, k) => { const full = k === 0 || !!P.themes[id]?.overlay || !!P.themes[id]?.only; for (const e of P.themes[id]?.kinds || []) { const per = e.per100 * (full ? 1 : 0.5), mx = Math.max(1, Math.round(e.max * (full ? 1 : 0.5))), old = want.get(e.kind); if (!old || old.per100 < per) want.set(e.kind, { per100: per, max: mx }); } });
  const zoneNear = new Set(); for (const z of zones) for (const i of z) { const x = i % W, y = (i - x) / W; for (let dy = -ZONE_GAP; dy <= ZONE_GAP; dy++) for (let dx = -ZONE_GAP; dx <= ZONE_GAP; dx++) zoneNear.add((y + dy) * W + x + dx); }
  const dz = [0, 1].map(k => { const d = new Int32Array(N).fill(1e6); const q = [...zones[k]]; for (const i of q) d[i] = 0; for (let a = 0; a < q.length; a++) { const x = q[a] % W, y = (q[a] - x) / W; for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (d[j] > d[q[a]] + 1) { d[j] = d[q[a]] + 1; q.push(j); } } } return d; });   // Manhattan-ish zone distance (ignores walls: balance is about where objects sit, not paths)
  const base = stats(g, N, zones, new Set()), blocked = new Set(), taken = new Map(), objects = []; let bal = 0;
  const ok0 = i => { const c = cells[i], x = i % W, y = (i - x) / W; return c.play && !c.prop && !BLOCK.has(c.t) && !BAD_GROUND.has(c.t) && flat(c) && !reserved.has(i) && !zoneNear.has(i) && x >= 1 && y >= 1 && x <= W - 2 && y <= H - 2; };
  const cand = Array.from({ length: N }, (_, i) => i).filter(ok0);
  for (const [kind, w] of [...want].sort((a, b) => a[0].localeCompare(b[0]))) {   // fixed kind order: deterministic
    const K = P.kinds[kind]; if (!K) continue; const n = Math.max(0, Math.min(w.max, Math.round(w.per100 * plays / 100 + (rnd() - 0.5)))); report.wanted[kind] = n; let got = 0;
    for (const i of shuffle(cand, rnd)) { if (got >= n) break;
      if (taken.has(i)) continue; const x = i % W, y = (i - x) / W;
      if (K.blocks) { let near = false; for (const [j, k2] of taken) { const jx = j % W, jy = (j - jx) / W, cheb = Math.max(Math.abs(jx - x), Math.abs(jy - y)); if (cheb < 2 && !(kind === 'log' && k2 === 'log' && Math.abs(jx - x) + Math.abs(jy - y) === 1)) { near = true; break; } } if (near) { report.rejected.spacing++; continue; } }
      else if ([...taken.keys()].some(j => j === i)) continue;
      if (K.blocks) { const d = dz[0][i] - dz[1][i]; if (Math.abs(bal + d) > BALANCE) { report.rejected.balance++; continue; }
        blocked.add(i); const s = stats(g, N, zones, blocked);
        if (!s.connected || s.dead > base.dead || s.ratio < Math.min(base.ratio, 1) - REACH_SLACK || s.path > base.path + PATH_SLACK) { blocked.delete(i); report.rejected.invariant++; continue; }
        bal += d; }
      taken.set(i, kind); got++; objects.push({ type: K.type, x, y, facing: -1, mode: 0, cells: [], params: variants[K.type] > 1 ? [Math.floor(rnd() * variants[K.type])] : [], kind }); }
    report.placed[kind] = got; }
  // PUSH CHECK (design choice, not ROM; owner 2026-12-22): a Log / Boulder is rolled by attacks, 1 to ROLL_MAX cells in a straight line over free ground, and then stands there as a blocker.
  // Every cell it can come to rest on must keep the zones connected and add no dead cell (with the object itself lifted from its start cell and the other blockers in place); an object failing that is dropped.
  // Dropping one blocker can only open the board, so the pass repeats until stable. (The core also breaks a push that cannot move the object, so a rest cell is the only way to shut a passage.)
  const rolling = new Set(Object.keys(P.kinds).filter(k => ROLLING.has(k)));
  for (let again = true; again;) { again = false;
    for (const o of objects.filter(q => rolling.has(q.kind))) {
      const origin = o.y * W + o.x; let bad = false;
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) { let x = o.x, y = o.y;
        for (let k = 0; k < ROLL_MAX && !bad; k++) { x += dx; y += dy; if (x < 0 || y < 0 || x >= W || y >= H) break; const i = y * W + x; if (!g.walk(i) || taken.has(i)) break;
          const b2 = new Set(blocked); b2.delete(origin); b2.add(i); const t = stats(g, N, zones, b2); if (!t.connected || t.dead > base.dead) bad = true; }
        if (bad) break; }
      if (bad) { objects.splice(objects.indexOf(o), 1); blocked.delete(origin); taken.delete(origin); report.placed[o.kind]--; report.rejected.push++; again = true; break; } } }
  objects.sort((a, b) => a.y - b.y || a.x - b.x);
  const fin = stats(g, N, zones, blocked); report.final = { connected: fin.connected, dead: fin.dead, ratio: +fin.ratio.toFixed(2), path: fin.path }; report.base = { connected: base.connected, dead: base.dead, ratio: +base.ratio.toFixed(2), path: base.path };
  return { objects, report };
}
