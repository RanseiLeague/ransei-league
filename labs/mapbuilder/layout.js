// Map Builder: LAYOUT LAYER (rebuild plan step 3). A coarse map without tiles: playable footprint (island with notches), two start-zone strips on opposite sides,
// a lane skeleton (walls of water or void with gaps that set the number of lanes), ponds. Pure (node + browser). Design choice, not ROM: every number below is a measured range of the 23 family arenas
// the layout checks itself with measure.js and regenerates until its own measurement is inside the ROM's observed ranges (lanes as drawn, path 4..7, connected, no dead cells).
//   generateLayout({ seed, size: 9|10|11 }) -> { ok, W, H, cells: [{ play, role }], zones: [[idx], [idx]], lanes (target), M (measure), attempt }
// roles: 'floor' | 'zoneA' | 'zoneB' | 'water' | 'void' (a wall cell that is not playable) | 'rim' (outside the island). Height is flat here; relief is step 4.
import { mulberry } from './gen.js';
import { measure } from './measure.js';

export const LANE_WEIGHTS = [4, 4, 3, 5, 3, 4];   // lanes 1..6 over the 23 family arenas (measured: vertex-disjoint paths between the zones, max 6)
const pickW = (rnd, w) => { let t = rnd() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < w.length; i++) { t -= w[i]; if (t < 0) return i; } return w.length - 1; };

/** The tile-less layout as the layout object measure() takes (flat, one ground tone, water = terrain 2). */
export function toMeasureLayout(lay) {
  const cells = lay.cells.map((c, i) => ({ play: c.play, t: c.role === 'water' ? 2 : c.play ? 27 : 26, h9: Array(9).fill(0), surf: 'floor', tone: 'green', sig: 'c' + i, prop: false }));
  return { w: lay.W, h: lay.H, cells, zones: lay.zones, objects: [] };
}

/** One attempt in "vertical" coordinates: zones at the top (B) and bottom (A) of the n x n island box. Returns { play: bool[n*n], role: string[n*n], zA, zB, L } or null. */
function build(rnd, n, water0 = true) {
  const play = new Array(n * n).fill(true), id = (x, y) => y * n + x, inb = (x, y) => x >= 0 && y >= 0 && x < n && y < n;
  // --- footprint: 40 % full square, else carve side bites and corner nibbles down to 65..96 % of the box (the ROM: playable / box = .65 .. 1, median 1 for a third of the arenas)
  const full = rnd() < 0.4, target = full ? n * n : Math.round(n * n * (0.65 + 0.31 * rnd())), alive = () => play.filter(Boolean).length;
  const connected = () => { const s = play.findIndex(Boolean), seen = new Set([s]), st = [s]; while (st.length) { const a = st.pop(), x = a % n, y = (a - x) / n; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (inb(nx, ny) && play[id(nx, ny)] && !seen.has(id(nx, ny))) { seen.add(id(nx, ny)); st.push(id(nx, ny)); } } } return seen.size === alive(); };
  for (let k = 0; k < 120 && alive() > target; k++) {
    const side = rnd() < 0.5 ? 0 : n - 1, a = 1 + Math.floor(rnd() * 2), b = 1 + Math.floor(rnd() * 3), y0 = 1 + Math.floor(rnd() * Math.max(1, n - 2 - b)), cells = [];
    if (rnd() < 0.7) { for (let j = 0; j < b; j++) for (let i = 0; i < a; i++) cells.push([side === 0 ? i : n - 1 - i, y0 + j]); }   // bite out of the left / right side (never the top / bottom row: the zones live there)
    else { const cy = rnd() < 0.5 ? 0 : n - 1, cx = rnd() < 0.5 ? 0 : n - 1; cells.push([cx, cy]); }                                   // a single corner nibble
    const keep = cells.map(([x, y]) => play[id(x, y)]); if (!keep.some(Boolean)) continue; for (const [x, y] of cells) play[id(x, y)] = false;
    if (!connected()) for (const [x, y] of cells) play[id(x, y)] = true;
  }
  const open = (x, y) => inb(x, y) && play[id(x, y)];
  // --- start zones: 6 cells each in the outer 1..3 rows of the bottom (A) / top (B), spread along the edge (ROM: long side 6..9, short 1..3, never an exact mirror of each other)
  const zone = (bottom) => {
    for (let t = 0; t < 40; t++) {
      const depth = 1 + pickW(rnd, [0.2, 0.5, 0.3]), cand = []; for (let d = 0; d < depth; d++) for (let x = 0; x < n; x++) { const y = bottom ? n - 1 - d : d; if (open(x, y)) cand.push([x, y, d]); }
      if (cand.length < 6) continue; const pick = [], pool = cand.slice();
      for (let g = 0; pick.length < 6 && g < 200; g++) { const i = Math.floor(rnd() * pool.length), c = pool[i]; if (c[2] > 0 && rnd() < 0.45) continue; pool.splice(i, 1); pick.push(c); }
      if (pick.length < 6) continue;
      const xs = pick.map(c => c[0]); if (Math.max(...xs) - Math.min(...xs) + 1 < Math.min(6, n - 0)) continue; if (pick.filter(c => c[2] === 0).length < 2) continue;
      return pick.map(c => [c[0], c[1]]);
    } return null;
  };
  const zA = zone(true), zB = zone(false); if (!zA || !zB) return null;
  const role = play.map(p => p ? 'floor' : 'rim'); for (const [x, y] of zA) role[id(x, y)] = 'zoneA'; for (const [x, y] of zB) role[id(x, y)] = 'zoneB';
  const rowsA = Math.min(...zA.map(c => c[1])), rowsB = Math.max(...zB.map(c => c[1])), mid = []; for (let y = rowsB + 1; y < rowsA; y++) mid.push(y);
  // --- lanes: target from the measured mix; 5..6 lanes (and sometimes 4) = open field; fewer = wall(s) of water or void across the middle with gaps whose widths add up to the lane count
  const L = 1 + pickW(rnd, LANE_WEIGHTS), walls = []; let water = false;
  if (L <= 4 && mid.length || (L === 5 && rnd() < 0.2 && mid.length)) {
    const nWalls = mid.length >= 3 && L <= 3 && rnd() < 0.4 ? 2 : 1, rows = [...mid].sort(() => rnd() - 0.5).slice(0, nWalls), wet = water0 && rnd() < 0.62;
    for (const y of rows) { const widths = []; let left = L; while (left > 0) { const w = Math.min(left, rnd() < 0.7 ? 1 : 2); widths.push(w); left -= w; }
      const gaps = new Set(); let tries = 0; for (const w of widths) { for (; tries < 60; tries++) { const x0 = Math.floor(rnd() * (n - w + 1)); let ok = true; for (let i = -1; i <= w; i++) if (gaps.has(x0 + i)) ok = false; if (!ok) continue; for (let i = 0; i < w; i++) gaps.add(x0 + i); break; } }
      for (let x = 0; x < n; x++) if (open(x, y) && !gaps.has(x)) { role[id(x, y)] = wet ? 'water' : 'void'; if (!wet) play[id(x, y)] = false; } if (wet) water = true; walls.push(y);
      if (rnd() < 0.5 && mid.includes(y + 1) && !rows.includes(y + 1)) for (let x = 0; x < n; x++) if (open(x, y + 1) && !gaps.has(x)) { role[id(x, y + 1)] = wet ? 'water' : 'void'; if (!wet) play[id(x, y + 1)] = false; } }
  }
  // --- ponds: thin blobs (ROM: 2..7 bodies of 3..6 cells, 1..2 thick) on maps without water, about 40 %; kept 2 cells away from the zones
  if (water0 && !water && rnd() < 0.4) { const shapes = [[2, 1], [3, 1], [4, 1], [2, 2], [3, 2], [1, 3]], k = 1 + Math.floor(rnd() * 3), zset = [...zA, ...zB];
    for (let p = 0; p < k; p++) for (let t = 0; t < 20; t++) { const [w, h] = shapes[Math.floor(rnd() * shapes.length)], x0 = Math.floor(rnd() * (n - w + 1)), y0 = 1 + Math.floor(rnd() * (n - 2 - h + 1)), cells = []; let ok = true;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = x0 + i, y = y0 + j; if (!open(x, y) || role[id(x, y)] !== 'floor' || zset.some(([zx, zy]) => Math.abs(zx - x) + Math.abs(zy - y) < 2)) ok = false; cells.push([x, y]); }
      if (ok) { for (const [x, y] of cells) role[id(x, y)] = 'water'; break; } } }
  return { n, play, role, zA, zB, L };
}

/** Embed into a size x size grid (rim of 1 around the island box), randomly transposed / flipped so the zones are not always top and bottom. */
export function embed(b, size, rnd) {
  const { n } = b, tr = rnd() < 0.5, fx = rnd() < 0.5, fy = rnd() < 0.5, map = (x, y) => { let X = fx ? n - 1 - x : x, Y = fy ? n - 1 - y : y; if (tr) [X, Y] = [Y, X]; return [X + 1, Y + 1]; };
  const cells = Array.from({ length: size * size }, () => ({ play: false, role: 'rim' })), idx = (x, y) => y * size + x;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const [X, Y] = map(x, y), r = b.role[y * n + x], playable = b.play[y * n + x]; cells[idx(X, Y)] = { play: playable, role: playable || r !== 'rim' ? r : 'rim' }; }
  return { W: size, H: size, cells, zones: [b.zA.map(([x, y]) => { const [X, Y] = map(x, y); return idx(X, Y); }), b.zB.map(([x, y]) => { const [X, Y] = map(x, y); return idx(X, Y); })] };
}

/** Generates one layout; retries (new sub-seed) until the layout's own measurement is inside the ROM's observed ranges for what this layer controls. */
export function generateLayout({ seed = 1, size = 11, attempts = 80, water = true } = {}) {   // water false: the walls are void and there are no ponds (a donor family whose water the solver cannot place)
  const n = size - 2; let last = null;
  for (let a = 0; a < attempts; a++) {
    const rnd = mulberry(seed * 7919 + a * 104729), b = build(rnd, n, water); if (!b) continue;
    const lay = embed(b, size, rnd); lay.lanes = Math.min(6, b.L); const M = measure(toMeasureLayout(lay)); lay.M = M; lay.attempt = a + 1; last = lay;
    const lanesOk = b.L >= 5 ? M.lanes >= 5 : M.lanes === b.L;
    if (M.connected && lanesOk && M.deadCells === 0 && M.pathLen >= 4 && M.pathLen <= 7 && M.playable >= 41 && M.zoneMinManhattan >= 2 && M.zoneMinManhattan <= 6 && M.zoneSymBest[1] < 1) return { ok: true, seed, size, ...lay };
  }
  return { ok: false, seed, size, ...(last || { W: size, H: size, cells: [], zones: [[], []] }) };
}
