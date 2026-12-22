// Map Builder: LAYOUT v3, four more archetypes. DESIGN CHOICE, NOT ROM (proposed 2026-12-05, built on the user's "build").
//   THREE LANES (two dividers, offset gaps, a raised centre causeway), HILL (central plateau, two ramps), RING (a pit with a ring road and an optional single-cell bridge),
//   RIDGES (staggered crests whose open ends alternate: an S route). Output has the shape generateLayout2() returns (roles floor / zoneA / zoneB / water / void / rim), so measure() and the
//   solver layers take it unchanged, PLUS height hints the relief layer does NOT read yet (see the proposal doc):
//     cells[i].band  0..2   wanted height band of a playable cell (0 = low ground); the relief layer today draws its own heights, this is the request
//     cells[i].ramp  [dx,dy]  the cell is a ramp cell and [dx,dy] points up the slope (toward the higher cell)
//   HUB AND SPOKES (start island per army, a central hub, two raised side islets, all joined by 1..2 cell bridges: a known star graph), BOWL (a raised rim around a low floor, armies on the rim, ramps down).
//   generateLayout3({ seed, size: 9..12 | [W, H], kind: 'lanes' | 'hill' | 'ring' | 'ridges' | 'hub' | 'bowl' | 'mix', sym: 'free' | 'half', attempts, water, units })
//     -> { ok, kind, shape: 'edge', sym, W, H, cells: [{ play, role, band, ramp? }], zones, lanes, M, attempt }
// Armies sit on the two short ends (edge mode, one or two rows deep); the box is then transposed / flipped into W x H like layout2.js. Boards are boxes (fill 1): the silhouette work of the L / Gorge
// proposals is not part of this file. Fairness is checked by the scorer (reach ratio, dead cells, connected), not forced; sym 'half' draws the rotational variant.
import { mulberry } from './gen.js';
import { measure } from './measure.js';
import { toMeasureLayout } from './layout.js';

export const KINDS3 = ['lanes', 'hill', 'ring', 'ridges', 'hub', 'bowl'];
const idx = (g, x, y) => y * g.w + x, rot = (g, i) => g.w * g.h - 1 - i, xy = (g, i) => [i % g.w, Math.floor(i / g.w)];
const ri = (rnd, a, b) => a + Math.floor(rnd() * (b - a + 1));   // integer in a..b

/** NZ start cells of one army on its end of the box: a strip of one row, or two rows when the strip would be wider than the board. top: row 0 end, else last row. */
function zoneStrip(rnd, g, top, nz, play, avoid) {
  const row = d => top ? d : g.h - 1 - d, per = Math.min(nz, g.w - 2), rows = Math.ceil(nz / per);
  for (let t = 0; t < 30; t++) {
    const out = []; for (let r = 0; r < rows; r++) { const n = r === rows - 1 ? nz - per * r : per, c0 = ri(rnd, r === 0 ? 1 : 1, Math.max(1, g.w - 1 - n)); for (let k = 0; k < n; k++) out.push(idx(g, c0 + k, row(r))); }
    if (new Set(out).size === nz && out.every(i => play[i] && !avoid.includes(i))) return out;
  } return null;
}

/** Wall cells: 'void' (not playable) or 'water' (playable-flagged water like layout2's band). */
const wall = (play, role, i, wet) => { role[i] = wet ? 'water' : 'void'; if (!wet) play[i] = false; };

function lanes(rnd, g, wet, free) {
  const { w, h } = g, lw = Math.max(2, Math.floor((w - 2) / 3)), c1 = lw, c2 = w - 1 - lw;
  if (h < 7 || c2 - c1 < 3) return null;
  const r0 = 2, r1 = h - 3, play = new Array(w * h).fill(true), role = new Array(w * h).fill('floor'), band = new Array(w * h).fill(0), ramp = [];
  const gl = ri(rnd, r0 + 1, r1 - 1), glw = ri(rnd, 1, 2), gr = free && rnd() < 0.6 ? ri(rnd, r0 + 1, r1 - 1) : r1 + r0 - gl, grw = free ? ri(rnd, 1, 2) : glw;
  for (let y = r0; y <= r1; y++) { if (!(y >= gl && y < gl + glw)) wall(play, role, idx(g, c1, y), wet); if (!(y >= gr && y < gr + grw)) wall(play, role, idx(g, c2, y), wet); }
  for (let y = r0; y <= r1; y++) for (let x = c1 + 1; x < c2; x++) { band[idx(g, x, y)] = 1; if (y === r0) ramp[idx(g, x, y)] = [0, 1]; if (y === r1) ramp[idx(g, x, y)] = [0, -1]; }   // the causeway: ramp cells at both ends point up the slope
  return { w, h, play, role, band, ramp, L: 3 };
}

function hill(rnd, g, free) {
  const { w, h } = g, pw = Math.max(3, Math.round(w * (0.5 + rnd() * 0.15))), ph = Math.max(3, Math.round(h * (0.38 + rnd() * 0.15)));
  if (h < 7 || w < 6) return null;
  const x0 = Math.floor((w - pw) / 2) + (free ? ri(rnd, -1, 1) : 0), y0 = Math.floor((h - ph) / 2) + (free ? ri(rnd, -1, 1) : 0);
  if (x0 < 1 || x0 + pw > w - 1 || y0 < 2 || y0 + ph > h - 2) return null;
  const play = new Array(w * h).fill(true), role = new Array(w * h).fill('floor'), band = new Array(w * h).fill(0), ramp = [], tall = Math.min(w, h) >= 9 ? 2 : 1;
  for (let y = y0; y < y0 + ph; y++) for (let x = x0; x < x0 + pw; x++) band[idx(g, x, y)] = tall;
  // two ramps on the west / east faces (never the faces the armies look at): rotational when not free, else each side picked on its own
  const ry = ri(rnd, y0, y0 + ph - 1), sideA = rnd() < 0.5, sideB = free ? rnd() < 0.5 : !sideA, ryB = free ? ri(rnd, y0, y0 + ph - 1) : h - 1 - ry;
  if (ryB < y0 || ryB >= y0 + ph) return null;
  const put = (west, y) => { const x = west ? x0 - 1 : x0 + pw; ramp[idx(g, x, y)] = [west ? 1 : -1, 0]; band[idx(g, x, y)] = tall > 1 ? 1 : 0; };
  put(sideA, ry); put(sideB, ryB); if (sideA === sideB && ry === ryB) return null;
  return { w, h, play, role, band, ramp, L: 2 };
}

function ring(rnd, g, wet, free) {
  const { w, h } = g, rw = w >= 7 ? 2 : 1, p0x = rw, p1x = w - 1 - rw, p0y = 2, p1y = h - 3;
  if (p1x - p0x < 2 || p1y - p0y < 2) return null;
  const play = new Array(w * h).fill(true), role = new Array(w * h).fill('floor'), band = new Array(w * h).fill(0), ramp = [];
  for (let y = p0y; y <= p1y; y++) for (let x = p0x; x <= p1x; x++) wall(play, role, idx(g, x, y), wet);
  if (rnd() < 0.65) { const cb = Math.floor((p0x + p1x) / 2) + (free ? ri(rnd, -1, 1) : 0); for (let y = p0y; y <= p1y; y++) { const i = idx(g, cb, y); role[i] = 'floor'; play[i] = true; } }   // the optional single-cell bridge straight across
  // chamfer the pit corners one cell (organic outline, keeps the ring road wide at the bends)
  if (rnd() < 0.5) for (const [x, y] of [[p0x, p0y], [p1x, p0y], [p0x, p1y], [p1x, p1y]]) if (rnd() < 0.5 && (free || (x === p0x) === (y === p0y))) { const i = idx(g, x, y); role[i] = 'floor'; play[i] = true; }
  return { w, h, play, role, band, ramp, L: 2 };
}

function ridges(rnd, g, free) {
  const { w, h } = g; if (h < 7 || w < 6) return null;
  const y1 = Math.round((h - 1) * (0.26 + rnd() * 0.06)), y3 = h - 1 - y1, mid = h >= 9 ? Math.floor((h - 1) / 2) : -1;
  if (y1 < 2) return null;
  const play = new Array(w * h).fill(true), role = new Array(w * h).fill('floor'), band = new Array(w * h).fill(0), ramp = [], gap = ri(rnd, 2, 3), tall = Math.min(w, h) >= 9 ? 2 : 1;
  const westOpen1 = rnd() < 0.5, westOpen3 = free && rnd() < 0.35 ? westOpen1 : !westOpen1;   // alternate: the second ridge opens on the other side (free: sometimes the same)
  const row = (y, west) => { const a = west ? gap : 0, b = west ? w - 1 : w - 1 - gap; for (let x = a; x <= b; x++) band[idx(g, x, y)] = tall; ramp[idx(g, west ? a : b, y)] = [west ? 1 : -1, 0]; };   // the crest end beside the open gap is its ramp
  row(y1, westOpen1); row(y3, westOpen3);
  if (mid >= 0 && mid !== y1 && mid !== y3 && Math.abs(mid - y1) > 1 && Math.abs(mid - y3) > 1) { for (let x = 2; x <= w - 3; x++) band[idx(g, x, mid)] = tall; ramp[idx(g, 2, mid)] = [1, 0]; ramp[idx(g, w - 3, mid)] = [-1, 0]; }
  return { w, h, play, role, band, ramp, L: 3 };
}

/** HUB AND SPOKES: start islands (2 rows) at both ends, a hub in the middle, a raised islet on each side of the hub; walls (water or void) between, bridges across the 1-row gaps. Needs interior h >= 8, w >= 7. */
function hub(rnd, g, wet, free) {
  const { w, h } = g; if (h < 8 || w < 7) return null;
  const iwid = w >= 9 ? 2 : 1, hx0 = iwid + 1, hx1 = w - 2 - iwid; if (hx1 - hx0 < 2) return null;
  const gap = h - 4 - 2 * 2 >= 2 && rnd() < 0.4 ? 2 : 1, hh = h - 4 - 2 * gap, hy0 = 2 + gap, hy1 = hy0 + hh - 1; if (hh < 2) return null;
  const play = new Array(w * h).fill(true), role = new Array(w * h).fill('floor'), band = new Array(w * h).fill(0), ramp = [];
  for (let i = 0; i < w * h; i++) wall(play, role, i, wet);
  const carve = (x, y) => { const i = idx(g, x, y); role[i] = 'floor'; play[i] = true; return i; };
  for (let x = 0; x < w; x++) for (const y of [0, 1, h - 2, h - 1]) carve(x, y);
  for (let y = hy0; y <= hy1; y++) for (let x = hx0; x <= hx1; x++) carve(x, y);
  const len = ri(rnd, 2, hh), ys = ri(rnd, hy0, hy1 - len + 1), ye = ys + len - 1, len2 = free ? ri(rnd, 2, hh) : len, ys2 = free ? ri(rnd, hy0, hy1 - len2 + 1) : h - 1 - ye;   // west islet rows ys..ye; east islet: its half-turn (half) or its own pick (free)
  const islet = (west, a, b) => { for (let y = a; y <= b; y++) for (let k = 0; k < iwid; k++) band[carve(west ? k : w - 1 - k, y)] = 1; const by = ri(rnd, a, b), bx = west ? iwid : w - 1 - iwid; const bi = carve(bx, by); ramp[bi] = [west ? -1 : 1, 0]; };
  islet(true, ys, ye); islet(false, ys2, ys2 + len2 - 1);
  const spoke = (north, cb, bw) => { for (let d = 1; d <= gap; d++) { const y = north ? hy0 - d : hy1 + d; for (let k = 0; k < bw; k++) carve(cb + k, y); } };
  const bwA = rnd() < 0.4 ? 2 : 1, cbA = ri(rnd, hx0, hx1 - bwA + 1), bwB = free ? (rnd() < 0.4 ? 2 : 1) : bwA, cbB = free ? ri(rnd, hx0, hx1 - bwB + 1) : w - cbA - bwA;
  spoke(false, cbA, bwA); spoke(true, cbB, bwB);
  return { w, h, play, role, band, ramp, L: 2 };
}

/** BOWL: a raised rim (one ring, or two stepped rings on boards of 9+) around a low floor; ramps on the west / east faces lead down (the armies sit on the north / south rims). */
function bowl(rnd, g, free) {
  const { w, h } = g; if (w < 6 || h < 6) return null;
  const stepped = Math.min(w, h) >= 9, fe = stepped ? 2 : 1, play = new Array(w * h).fill(true), role = new Array(w * h).fill('floor'), band = new Array(w * h).fill(0), ramp = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = Math.min(x, y, w - 1 - x, h - 1 - y); band[idx(g, x, y)] = stepped ? (d === 0 ? 2 : d === 1 ? 1 : 0) : (d === 0 ? 1 : 0); }
  const used = new Set(), put = (west, y) => { const x = west ? fe : w - 1 - fe, i = idx(g, x, y); if (used.has(i)) return false; used.add(i); ramp[i] = [west ? -1 : 1, 0]; return true; };
  const ry = ri(rnd, fe, h - 1 - fe), west = rnd() < 0.5; put(west, ry);
  if (free) { for (let t = 0; t < 20 && used.size < 2; t++) put(rnd() < 0.5, ri(rnd, fe, h - 1 - fe)); if (rnd() < 0.5) put(rnd() < 0.5, ri(rnd, fe, h - 1 - fe)); }
  else put(!west, h - 1 - ry);
  if (used.size < 2) return null;
  return { w, h, play, role, band, ramp, L: 3 };
}

/** Embed the box into W x H with a rim of one cell, transposed / flipped (hint vectors follow the same transform). */
function embed(b, W, H, rnd, zA, zB) {
  const tr = W > H || (W === H && rnd() < 0.5), fx = rnd() < 0.5, fy = rnd() < 0.5, map = (x, y) => { let X = fx ? b.w - 1 - x : x, Y = fy ? b.h - 1 - y : y; if (tr) [X, Y] = [Y, X]; return [X + 1, Y + 1]; };
  const vec = ([dx, dy]) => { let X = fx ? -dx : dx, Y = fy ? -dy : dy; if (tr) [X, Y] = [Y, X]; return [X, Y]; };
  const cells = Array.from({ length: W * H }, () => ({ play: false, role: 'rim', band: 0 })), iw = (x, y) => y * W + x, g = { w: b.w };
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) { const [X, Y] = map(x, y), i = y * b.w + x, c = { play: b.play[i], role: b.play[i] || b.role[i] !== 'rim' ? b.role[i] : 'rim', band: b.band[i] }; if (b.ramp[i]) c.ramp = vec(b.ramp[i]); cells[iw(X, Y)] = c; }
  const zi = z => z.map(i => { const [x, y] = xy(g, i), [X, Y] = map(x, y); return iw(X, Y); });
  return { W, H, cells, zones: [zi(zA), zi(zB)] };
}

export function generateLayout3({ seed = 1, size = 11, kind = 'mix', sym = 'free', attempts = 200, water = true, units = 6 } = {}) {
  const nz = Math.max(6, units | 0), [W, H] = Array.isArray(size) ? size : [size, size], g = { w: Math.min(W, H) - 2, h: Math.max(W, H) - 2 }, free = sym !== 'half';
  const maxDist = Math.max(8, Math.max(W, H) - 3, Math.round(0.6 * Math.max(W, H) + 0.4 * Math.min(W, H))); let last = null;
  for (let a = 0; a < attempts; a++) {
    const rnd = mulberry(seed * 6007 + a * 104729), k = kind === 'mix' ? KINDS3[Math.floor(rnd() * KINDS3.length)] : kind, wet = water && rnd() < 0.5;
    const b = k === 'lanes' ? lanes(rnd, g, wet, free) : k === 'hill' ? hill(rnd, g, free) : k === 'ring' ? ring(rnd, g, wet, free) : k === 'ridges' ? ridges(rnd, g, free) : k === 'hub' ? hub(rnd, g, wet, free) : k === 'bowl' ? bowl(rnd, g, free) : null; if (!b) continue;
    const zA = zoneStrip(rnd, g, false, nz, b.play, []); if (!zA) continue; let zB;
    if (free) zB = zoneStrip(rnd, g, true, nz, b.play, zA); else { zB = zA.map(i => rot(g, i)); if (zB.some(i => !b.play[i] || zA.includes(i))) continue; }
    if (!zB) continue; for (const i of zA) b.role[i] = 'zoneA'; for (const i of zB) b.role[i] = 'zoneB';
    for (let i = 0; i < b.play.length; i++) if (!b.play[i] && b.role[i] === 'floor') b.role[i] = 'rim';
    const lay = embed(b, W, H, rnd, zA, zB); lay.kind = k; lay.shape = 'edge'; lay.sym = free ? 'free' : 'half';
    const M = measure(toMeasureLayout(lay)); lay.lanes = Math.min(b.L, M.lanes ?? b.L); lay.M = M; lay.attempt = a + 1; last = lay;
    const fair = M.reachRatio === undefined || M.reachRatio >= 0.57;
    if (M.connected && M.deadCells === 0 && M.playable >= Math.max(30, Math.round(0.53 * g.w * g.h)) && M.zoneMinManhattan >= 2 && M.zoneMinManhattan <= maxDist && M.bboxFill >= 0.55 && fair) return { ok: true, seed, size: Math.max(W, H), ...lay };
  }
  return { ok: false, seed, size: Math.max(W, H), ...(last || { W, H, cells: [], zones: [[], []] }) };
}

/** Text picture for logs: A / B zones, # void, ~ water, 1 / 2 raised band, ^ v < > ramp (points up the slope), . floor, space = outside. */
export function drawLayout3(lay) {
  const arrow = ([dx, dy]) => dx > 0 ? '>' : dx < 0 ? '<' : dy > 0 ? 'v' : '^', rows = [];
  for (let y = 0; y < lay.H; y++) { let s = ''; for (let x = 0; x < lay.W; x++) { const c = lay.cells[y * lay.W + x]; s += c.role === 'zoneA' ? 'A' : c.role === 'zoneB' ? 'B' : c.role === 'water' ? '~' : c.role === 'void' ? '#' : !c.play ? ' ' : c.ramp ? arrow(c.ramp) : c.band ? String(c.band) : '.'; } rows.push(s); }
  return rows.join('\n');
}
