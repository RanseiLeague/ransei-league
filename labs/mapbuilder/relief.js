// Map Builder: RELIEF LAYER (rebuild plan step 4). Takes a layout (layout.js) and gives every playable cell a height: plateaus (regions at a flat level), steps between them
// and ramp cells, using only what the donor tiles of a family can realise (the height-profile index below). Pure (node + browser). Design choice, not ROM; the target ranges are the measured ROM ranges
// of (R2 relief, R3 cliffs and slopes). Heights are game units (grid / 25) in half-unit steps.
//   buildReliefIndex(tiles) -> index (which flat levels, which level steps between source-adjacent flat tiles, which ramp tiles exist)
//   generateRelief(layout, index, { seed }) -> { ok, level[], kind[], h9[], realisable, ... }  (kind: 'flat' | 'ramp' | 'water')
import { mulberry } from './gen.js';
import { measure } from './measure.js';
import { toMeasureLayout } from './layout.js';

// FLAT STEP RULE (design choice, NOT ROM; user 2026-12-06): flat ground tiles of the same body whose levels differ by 1..D may touch (relief index and tile fit), because families 32 / 34 / 35 have too few
// source-adjacent step pairs for an overlay board to get real relief (measured: usable overlay boss boards 17/14/9/7/7 -> 21/20/19/19/18 at 9/11/13/14/15, GEN_STUBSTEP=2). The step face is drawn by the existing slit / strip pass of boardbuild.js
// (probeBorders). Default OFF (0): boards are byte-identical. Env GEN_FLATSTEP (alias GEN_STUBSTEP), URL ?flatstep=D in the labs, or setFlatStep(D).
export let FLATSTEP = +(globalThis.process?.env?.GEN_FLATSTEP || globalThis.process?.env?.GEN_STUBSTEP || (() => { try { return new URLSearchParams(globalThis.location?.search).get('flatstep') || 0; } catch { return 0; } })() || 0);
export const setFlatStep = d => { FLATSTEP = +d || 0; };
const U = 25, E = 5, W3 = 3, N1 = 1, S7 = 7, WATER = 2;
const isFlat = t => t.h9[0].every(v => v === t.h9[0][0]);
const playable = t => !t.margin[0] && t.terrain[0] !== 26 && t.cls !== 'empty';

/** Ramp key of a sloped tile ('V:a>b' north to south, 'H:a>b' west to east, levels in game units) or '' when it is not a plain ramp. */
export function rampKeyOf(t) { const h = t.h9[0], n = h[N1] / U, s = h[S7] / U, w = h[W3] / U, e = h[E] / U; if (n !== s && Math.abs(w - e) < 1e-9 && Math.abs(w - (n + s) / 2) < 0.51) return `V:${n}>${s}`; if (w !== e && Math.abs(n - s) < 1e-9 && Math.abs(n - (w + e) / 2) < 0.51) return `H:${w}>${e}`; return ''; }

/** Height-profile index of a donor tile set (tiles carry .map, .cx, .cy, .h9, .terrain, .margin, .cls).
 *  flat:   Map level -> { n: flat ground tiles, water: flat water tiles }
 *  steps:  Map 'E:a>b' / 'S:a>b' -> count of source-adjacent flat pairs (first tile west / north, level a; second east / south, level b); levels in game units
 *  ramps:  Map 'V:a>b' / 'H:a>b' -> count of ramp tiles whose two opposite edge midpoints are a and b along the axis (V = north to south, H = west to east) and whose cross-axis midpoints are level (a+b)/2
 *  usable: sorted levels with >= 3 ground tiles (a plateau of this level has some variety) */
export function buildReliefIndex(tiles, { minStep = 1, noFlat = null, minFlat = 3, flatStep = FLATSTEP } = {}) {
  const flat = new Map(), steps = new Map(), ramps = new Map(), by = new Map(tiles.map(t => [`${t.map}:${t.cx},${t.cy}`, t])), bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const t of tiles) {
    if (!playable(t)) continue; const h = t.h9[0];
    if (isFlat(t) && noFlat?.(t)) { /* a prop tile: counts for steps only, never as a plateau floor */ } else if (isFlat(t)) { const lv = h[0] / U, e = flat.get(lv) || { n: 0, water: 0 }; if (t.terrain[0] === WATER) e.water++; else e.n++; flat.set(lv, e); }
    else { const k = rampKeyOf(t); if (k) bump(ramps, k); }
    for (const [dx, dy, ia, ib, dir] of [[1, 0, E, W3, 'E'], [0, 1, S7, N1, 'S']]) { const u = by.get(`${t.map}:${t.cx + dx},${t.cy + dy}`); if (!u || !playable(u) || !isFlat(t) || !isFlat(u)) continue; const a = t.h9[0][ia] / U, b = u.h9[0][ib] / U; if (a !== b) bump(steps, `${dir}:${a}>${b}`); }
  }
  const usable = [...flat].filter(([, v]) => v.n >= minFlat).map(([k]) => k).sort((a, b) => a - b), STUB = flatStep, step = (d, a, b) => { const n = steps.get(`${d}:${a}>${b}`) || 0; if (STUB && !n && a !== b && Math.abs(a - b) <= STUB && flat.get(a)?.n >= minFlat && flat.get(b)?.n >= minFlat) return 1; return n >= minStep ? n : 0; };   // GEN_STUBSTEP=D (MEASUREMENT ONLY, default off): every pair of usable levels <= D apart counts as a realisable step (upper bound of what extra step tiles could give)   // minStep: a step with fewer source pairs than this does not count (a plateau boundary needs a few distinct pairs)
  /** a pair of levels is "safe" when a boundary between two plateaus can run in any direction: all four (E / S, a>b / b>a) exist */
  const safe = (a, b) => step('E', a, b) > 0 && step('E', b, a) > 0 && step('S', a, b) > 0 && step('S', b, a) > 0;
  const rampSet = new Set(); for (const k of ramps.keys()) { const [, ab] = k.split(':'), [a, b] = ab.split('>'); rampSet.add(`${a}|${b}`); rampSet.add(`${b}|${a}`); }
  const rampPair = (a, b) => rampSet.has(`${a}|${b}`);
  return { flat, steps, ramps, usable, step, safe, rampPair, waterLevels: new Set([...flat].filter(([, v]) => v.water > 0).map(([k]) => k)) };
}

const NB = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const KIND_H9 = (kind, a, b, axis) => {   // h9 of a cell in grid units; ramp from level a (first side) to b along axis 'V' (north -> south) or 'H' (west -> east)
  if (kind !== 'ramp') return Array(9).fill(a * U);
  const m = (a + b) / 2 * U, lo = a * U, hi = b * U;
  return axis === 'V' ? [lo, lo, lo, m, m, m, hi, hi, hi] : [lo, m, hi, lo, m, hi, lo, m, hi];
};

/** One attempt: plateau regions by weighted multi-source growth, levels by a walk on the safe level graph, ramps on straight boundaries. Returns { level, kind, axis, to, region } or null. */
function attempt(layout, index, rnd, cliffP = 0.3, rampP = 0.8, rampPref = 0.6, reserve = null) {
  const { W, H, cells, zones } = layout, P = []; for (let i = 0; i < W * H; i++) if (cells[i].play) P.push(i);
  const idxOf = (x, y) => y * W + x, usable = index.usable; if (usable.length < (cells.some(c => c.band !== undefined) ? 2 : 3)) return null;
  // --- regions: 4..9 seeds (the zone cells' centres are two of them), grown by cheapest-first expansion with random edge costs and a random growth speed per seed
  let k = 4 + Math.floor(rnd() * 6); const seeds = [zones[0][Math.floor(rnd() * zones[0].length)], zones[1][Math.floor(rnd() * zones[1].length)]]; while (seeds.length < k) { const c = P[Math.floor(rnd() * P.length)]; if (!seeds.includes(c)) seeds.push(c); }
  const region = new Array(W * H).fill(-1), cost = new Array(W * H).fill(Infinity), speed = seeds.map(() => 0.6 + rnd() * 1.2), open = [];
  seeds.forEach((s, r) => { region[s] = r; cost[s] = 0; open.push(s); });
  while (open.length) { let bi = 0; for (let i = 1; i < open.length; i++) if (cost[open[i]] < cost[open[bi]]) bi = i; const c = open.splice(bi, 1)[0], x = c % W, y = (c - x) / W;
    for (const [dx, dy] of NB) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const n = idxOf(nx, ny); if (!cells[n].play) continue; const cc = cost[c] + (0.4 + rnd()) * speed[region[c]]; if (cc < cost[n]) { cost[n] = cc; region[n] = region[c]; if (!open.includes(n)) open.push(n); } } }
  // each zone sits on one plateau: its cells take the region of the zone's first cell
  for (const z of zones) for (const c of z) region[c] = region[z[0]];
  // RESERVATION (overlay / feature stamps, design choice): the window's cells are one plateau at the stamp's level, so the feature hook always finds a window it can use
  let rsvRegion = -1; if (reserve) { rsvRegion = region[reserve.cells[0]]; for (const c of reserve.cells) region[c] = rsvRegion; }
  // HEIGHT HINTS (layout3.js: cells[i].band 0..2 = wanted height band, cells[i].ramp = [dx,dy] pointing up the slope; design choice, not ROM): regions are the connected cells of one band (the plan's plateaus), the
  // levels must rise with the band (checked below), and a hinted ramp cell becomes a ramp tile toward its up neighbour when the donors have one (else an abrupt ledge, R4)
  const hinted = P.some(c => cells[c].band !== undefined);
  if (hinted) { region.fill(-1); k = 0; for (const c of P) { if (region[c] >= 0) continue; const b = cells[c].band ?? 0, st = [c]; region[c] = k; while (st.length) { const u = st.pop(), ux = u % W, uy = (u - ux) / W; for (const [dx, dy] of NB) { const nx = ux + dx, ny = uy + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const n = idxOf(nx, ny); if (cells[n].play && region[n] < 0 && (cells[n].band ?? 0) === b) { region[n] = k; st.push(n); } } } k++; } }
  const bandOf = new Array(k).fill(0); if (hinted) for (const c of P) bandOf[region[c]] = cells[c].band ?? 0;
  const size = new Array(k).fill(0); for (const c of P) size[region[c]]++;
  if (!hinted && Math.max(...size) > 0.62 * P.length) return null;                      // R2: the largest plateau holds at most about 2/3 of the cells
  const adj = Array.from({ length: k }, () => new Set()); for (const c of P) { const x = c % W, y = (c - x) / W; for (const [dx, dy] of NB) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const n = idxOf(nx, ny); if (cells[n].play && region[n] !== region[c]) adj[region[c]].add(region[n]); } }
  // boundary cell pairs per ordered pair of regions: (direction E / S, region of the first = west / north cell, region of the second): a level step there needs a source-adjacent donor pair of exactly that direction
  const bpairs = []; for (const c of P) { const x = c % W, y = (c - x) / W; for (const [dx, dy, d] of [[1, 0, 'E'], [0, 1, 'S']]) { const nx = x + dx, ny = y + dy; if (nx >= W || ny >= H) continue; const n = idxOf(nx, ny); if (cells[n].play && region[n] !== region[c]) bpairs.push({ d, r1: region[c], r2: region[n] }); } }
  const stepsOk = (r, l, level) => bpairs.every(b => { if (b.r1 !== r && b.r2 !== r) return true; const other = b.r1 === r ? b.r2 : b.r1; if (level[other] === null) return true; const a = b.r1 === r ? l : level[b.r1], c2 = b.r2 === r ? l : level[b.r2]; return a === c2 || index.step(b.d, a, c2) > 0; }) && (!hinted || adj[r].size === 0 || [...adj[r]].every(n => level[n] === null || bandOf[n] === bandOf[r] || (l - level[n]) * (bandOf[r] - bandOf[n]) >= 0));   // non-strict: a donor set with fewer usable levels than bands merges bands (preferred strict below)
  // --- levels: region of zone A first (a level with many flat tiles), then breadth-first over the adjacency; each region takes a level that is a safe step from all assigned neighbours, preferring levels not yet used
  const wet = new Set(); for (const c of P) if (cells[c].role === 'water') wet.add(region[c]);
  const level = new Array(k).fill(null), order = [region[zones[0][0]]], seen = new Set(order); for (let i = 0; i < order.length; i++) for (const n of adj[order[i]]) if (!seen.has(n)) { seen.add(n); order.push(n); } for (let r = 0; r < k; r++) if (!seen.has(r)) order.push(r);
  const base = usable.filter(l => index.flat.get(l).n >= 8), pool0 = base.length ? base : usable; let used = new Set();
  for (const r of order) {
    if (r === rsvRegion) { if (!usable.includes(reserve.level)) return null; }
    const allowed = (hinted && base.length ? base : usable).filter(l => (!wet.has(r) || index.waterLevels.has(l)) && stepsOk(r, l, level));   // a planned layout's plateaus are large: only levels with many flat tiles (variety)
    if (r === rsvRegion) { const only = allowed.filter(l => l === reserve.level); if (!only.length) return null; level[r] = reserve.level; used.add(level[r]); continue; }
    const cands = r === order[0] ? pool0.filter(l => allowed.includes(l)) : allowed; if (!cands.length) return null;
    const fresh = cands.filter(l => !used.has(l)), ramped = cands.filter(l => [...adj[r]].some(n => level[n] !== null && index.rampPair(level[n], l)));
    let from = fresh.length && rnd() < 0.85 ? fresh : cands; if (ramped.length && rnd() < rampPref) from = ramped;   /* rampPref: levels a ramp tile can join to a neighbour plateau are preferred (design choice 2026-12-04, user: prefer ramps over steps; was 0.6) */   const cliffy = cands.filter(l => [...adj[r]].some(n => level[n] !== null && Math.abs(level[n] - l) > 3)); if (cliffy.length && rnd() < cliffP) from = cliffy;   // a step over 3 units is a cliff (ROM: cliffs on 16 of 23 family arenas)   // levels that a ramp tile can join to a neighbour plateau give the slopes the ROM maps have
    if (hinted) { const strict = from.filter(l => [...adj[r]].every(n => level[n] === null || bandOf[n] === bandOf[r] || (l - level[n]) * (bandOf[r] - bandOf[n]) > 0)); if (strict.length) from = strict; }
    level[r] = from[Math.floor(rnd() * from.length)]; used.add(level[r]);
  }
  const lv = new Array(W * H).fill(0), kind = new Array(W * H).fill('flat'), axis = new Array(W * H).fill(''), to = new Array(W * H).fill(0);
  for (const c of P) { lv[c] = level[region[c]]; if (cells[c].role === 'water') kind[c] = 'water'; }
  // --- ramps: a cell c of region R2 whose neighbour p (opposite side q = c + (c - p)) is in a different region R1 and q is in R2: c becomes a ramp from p's level to q's level when the donors have such a ramp tile
  const isZone = new Set([...zones[0], ...zones[1]]), h9 = new Array(W * H).fill(null), rampKey = new Array(W * H).fill('');
  for (const c of P) { if (kind[c] !== 'flat' || isZone.has(c)) continue; const x = c % W, y = (c - x) / W, hint = cells[c].ramp;
    if (hinted && !hint) continue;   // a planned layout says where its ramps are
    for (const [dx, dy] of hinted ? [[-hint[0], -hint[1]]] : NB) { const px = x - dx, py = y - dy, qx = x + dx, qy = y + dy; if (px < 0 || py < 0 || qx < 0 || qy < 0 || px >= W || py >= H || qx >= W || qy >= H) continue; const p = idxOf(px, py), q = idxOf(qx, qy);
      if (!cells[p].play || !cells[q].play || kind[p] !== 'flat' || kind[q] !== 'flat' || lv[p] === lv[q] || region[q] !== region[c] || region[p] === region[c] || isZone.has(p) || isZone.has(q)) continue;
      const ax = dx ? 'H' : 'V', fwd = dx > 0 || dy > 0, a = lv[p], b = lv[q], first = fwd ? a : b, second = fwd ? b : a, key = `${ax}:${first}>${second}`;   // tiles are indexed west->east / north->south
      if ((index.ramps.get(key) || 0) > 0 && (hinted || rnd() < rampP)) { kind[c] = 'ramp'; rampKey[c] = key; h9[c] = KIND_H9('ramp', first, second, ax); break; } } }
  for (const c of P) if (!h9[c]) h9[c] = KIND_H9(kind[c], lv[c], lv[c], '');
  return { level: lv, kind, h9, rampKey, region };
}

/** Share of cells and level steps the donors can realise: a flat cell needs a flat tile (water: a water tile) of its level; a ramp cell a ramp tile; each neighbouring pair of different levels a source-adjacent step. */
export function realisable(layout, r, index) {
  const { W, H, cells } = layout; let ok = 0, tot = 0;
  for (let i = 0; i < W * H; i++) { if (!cells[i].play) continue; tot++; if (r.kind[i] === 'ramp') { if ((index.ramps.get(r.rampKey[i]) || 0) > 0) ok++; } else { const f = index.flat.get(r.level[i]); if (f && (r.kind[i] === 'water' ? f.water > 0 : f.n > 0)) ok++; } }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!cells[i].play) continue;
    for (const [dx, dy, d] of [[1, 0, 'E'], [0, 1, 'S']]) { const nx = x + dx, ny = y + dy; if (nx >= W || ny >= H) continue; const j = ny * W + nx; if (!cells[j].play || r.kind[i] === 'ramp' || r.kind[j] === 'ramp') continue; const a = r.level[i], b = r.level[j]; if (a !== b) { tot++; if (index.step(d, a, b) > 0) ok++; } } }
  return tot ? ok / tot : 0;
}

// typical ROM bands this layer aims at (family arenas p10..p90)
export const RELIEF_BANDS = { hLevels: [4, 13], hRange: [3, 12], plateauMaxFrac: [0.13, 0.67], flatFrac: [0.38, 1], cliffFrac: [0, 0.12], slopeFrac: [0, 0.3], changeFrac: [0.05, 0.44], zoneDH: [0, 5] };

/** Bands for a layout. A planned layout (layout3.js: cells carry `band`) has 2 or 3 designed plateaus by construction, so the ROM arenas' many-level bands do not apply to it: the level count, height range, change share
 *  and largest-plateau share are widened (design choice, not ROM; the user approves limit changes). Tile variety, slope, cliff and zone limits stay. */
export const PLAN_BANDS = { hLevels: [2, 13], hRange: [2, 12], plateauMaxFrac: [0.13, 0.95], changeFrac: [0.02, 0.44] };
export const bandsFor = layout => (layout.cells?.some(c => c.band !== undefined) ? { ...RELIEF_BANDS, ...PLAN_BANDS } : RELIEF_BANDS);

/** Relief for a layout; retries until the measurement of layout + relief is inside RELIEF_BANDS, still connected with the layout's lane count, and >= 90 % realisable by the donors. */
export function generateRelief(layout, index, opts = {}) {
  const { seed = 1, attempts = 120, minRealisable = 0.9 } = opts;
  let last = null;
  for (let a = 0; a < attempts; a++) {
    const rnd = mulberry(seed * 104729 + a * 7919 + 1), r = attempt(layout, index, rnd, opts.cliffP ?? 0.3, opts.rampP ?? 0.8, opts.rampPref ?? 0.6, opts.reserve || null); if (!r) continue;
    const h9 = r.h9, ml = toMeasureLayout(layout); ml.cells.forEach((c, i) => { if (layout.cells[i].play) c.h9 = h9[i]; c.t = layout.cells[i].role === 'water' ? WATER : c.t; });
    const M = measure(ml), real = realisable(layout, r, index); last = { ...r, h9, M, realisable: real, attempt: a + 1 };
    const inBand = Object.entries(bandsFor(layout)).every(([k, [lo, hi]]) => { const v = M[k]; return v === undefined || (v >= lo && v <= hi); });
    if (inBand && M.directedOk && M.lanes >= Math.min(layout.lanes, 5) && real >= minRealisable) return { ok: true, ...last };
  }
  if (!last && opts.flatFallback !== false) {   // no plateau layout is realisable (a donor set with < 3 plateau levels, or every growth ran into a rule): a FLAT relief at the level with the most flat tiles, so the map is at least solvable (best effort: it misses the relief bands, the acceptance then scores it down). Design choice, not ROM.
    const lvl = [...index.flat].filter(([, v]) => v.n > 0).sort((p, q) => q[1].n - p[1].n)[0]?.[0];
    if (lvl !== undefined) { const { W, H, cells } = layout, N = W * H, lv = new Array(N).fill(lvl), kind = cells.map(c => (c.play && c.role === 'water' ? 'water' : 'flat')), h9 = Array.from({ length: N }, () => Array(9).fill(lvl * U)), r = { level: lv, kind, h9, rampKey: new Array(N).fill(''), region: new Array(N).fill(0) };
      const ml = toMeasureLayout(layout); ml.cells.forEach((c, i) => { if (cells[i].play) c.h9 = h9[i]; c.t = cells[i].role === 'water' ? WATER : c.t; }); return { ok: false, flat: true, ...r, M: measure(ml), realisable: realisable(layout, r, index) }; } }
  return { ok: false, ...(last || {}) };
}
