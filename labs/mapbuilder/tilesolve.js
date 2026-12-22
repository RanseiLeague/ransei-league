// Map Builder: WISH-DRIVEN TILE SOLVE (rebuild plan step 5). Fills the board of a layout (layout.js) + relief (relief.js) with donor tiles: every cell has a HARD wish
// (void / rim: a non-playable tile; water: a water tile at the cell's level; flat: a flat ground tile of exactly the cell's level; ramp: a ramp tile of the cell's profile) and the borders must fit
// the placed neighbours as before (source-adjacent = known good, else equal border profile within 1 grid unit; null-vs-mesh mismatches only allowed on the outer two rings and next to non-playable
// tiles). Soft wishes: one ground surface per plateau, continuing the neighbour in its own source arena, fewer repeats, the colour seam cost of the old solver. Pure (node + browser).
//   solveLayout(ctx, layout, relief, rnd, opts) -> { board, tries, steps } | { fail, stuck: [x, y], tries }
//   generateMap(ctx, { seed, size }) -> same shape as gen.js generate() ({ ok, board, starts, v, W, H, ... }) so toMap() / the editor / the tools take it unchanged
import { xfResolve } from './xf.js';
import { mulberry, WATER, BLOCK, validate, boardBad, pickStarts } from './gen.js';
import { structureStamps, RATE as STRUCT_RATE, MIN_BOARD as STRUCT_MIN, STRUCT_TRIES } from './structure.js';
import { structureRequest, structureLibOn, structRingOn, structShiftOn, structRetry, STRUCT_RETRY_FAILS, STRUCT_TRIES as STRUCT_TRIES2 } from './structlib.js';
import { profileOk, sourceAdj, isFlat, roleOf } from './graph.js';
import { generateLayout } from './layout.js';
import { generateLayout2 } from './layout2.js';
import { generateLayout3, KINDS3 } from './layout3.js';
import { FLATSTEP, buildReliefIndex, generateRelief, rampKeyOf, RELIEF_BANDS, bandsFor } from './relief.js';
import { measure } from './measure.js';
import { fillEnclosedWater } from './voidfill.js';
import { score } from './score.js';
import { pairDiff } from './seams.js';
import { banned, placeFeatures, checkFeatures, levelPathOf } from './feature.js';

const BANIDX = !globalThis.process?.env?.NOBANIDX;   // experiment switch (ban measurements): NOBANIDX=1 keeps banned tiles in the relief index inputs only
const U = 25, ring = (x, y, W, H) => x <= 1 || y <= 1 || x >= W - 2 || y >= H - 2;
const isPlay = t => !t.margin[0] && t.terrain[0] !== 26 && t.cls !== 'empty';
const near = (a, b) => Math.abs(a - b) <= 1.01;
const flatAt = (t, lv) => t.h9[0].every(v => near(v, lv * U));

/** Per-donor-set tile classes, computed once per ctx. `byLevel`: flat clean / decor ground tiles per level, split into "steppers" (touch a different level or a ramp in their own source arena: the only tiles a level step can use) and the rest. */
function classify(ctx) {
  if (ctx._cls) return ctx._cls; const tiles = [...ctx.tileById.values()], c = { void: [], ground: [], water: [], ramp: new Map(), rampAll: [], byLevel: new Map(), waterByLevel: new Map() };
  const at = new Map(tiles.map(t => [`${t.map}:${t.cx},${t.cy}`, t])), lvOf = t => (isFlat(t) ? t.h9[0][0] / U : null);
  for (const t of tiles) {
    if (!isPlay(t)) { c.void.push(t); continue; }
    if (t.terrain[0] === WATER) { if (isFlat(t)) { c.water.push(t); const l = lvOf(t); (c.waterByLevel.get(l) || c.waterByLevel.set(l, []).get(l)).push(t); } continue; }
    if (BLOCK.has(t.terrain[0]) || banned(t)) continue; c.ground.push(t);   // ids 1 3 5 7 24 are never ground (feature.js)
    if (t.cls === 'tall' || t.cls === 'multilevel') continue;   // props only come in through dressProps (stamps), never as plain fill or ramps
    if (!isFlat(t)) { const k = rampKeyOf(t); if (k) { (c.ramp.get(k) || c.ramp.set(k, []).get(k)).push(t); c.rampAll.push(t); } continue; }
    if (t.cls !== 'clean' && t.cls !== 'decor') continue; const l = lvOf(t);
    const stepper = NB4.some(([dx, dy]) => { const u = at.get(`${t.map}:${t.cx + dx},${t.cy + dy}`); return u && isPlay(u) && u.terrain[0] !== WATER && lvOf(u) !== l; });
    const e = c.byLevel.get(l) || c.byLevel.set(l, { steppers: [], others: [] }).get(l); const gc = groundClass(t.surface); if (gc === 'prop' && t.terrain[0] !== WATER) continue; if (!stepper && gc !== 'ground' && t.terrain[0] !== WATER) continue; (stepper ? e.steppers : e.others).push(t);
  }
  return (ctx._cls = c);
}
// Curated ground classes (data/design/map_grounds.json, locked per family by the user): texture hash -> ground | cliff | prop | water. Unknown textures count as ground. A prop texture (crates, planks, boulders, lava floors) is never used for plateaus, fill or borrowing; a cliff texture only on steppers (slopes), never as plateau ground.
const GROUNDS = new Map();
export function setGrounds(json) { GROUNDS.clear(); for (const f of Object.values(json?.families || {})) { if (!f.locked) continue; for (const [h, r] of Object.entries(f.textures)) if (!GROUNDS.has(h) || r.cls === 'prop') GROUNDS.set(h, r.cls); } }
export const groundClass = h => (h && GROUNDS.get(h)) || 'ground';
let COLOURS = null;
export function setColours(c) { COLOURS = c; }
/** "Looks like the family": the surface is one of the primary's own ground textures, or (colour data present) a real-ground texture of another family within LOOK_DIST of one of them in mean RGB. Design choice, not ROM: the true ground of family 38 only spans 3 levels (its height is all crates), so lenders must come from any similar-looking ground. */
// relief.js buildReliefIndex({minStep}): raising it (3-5) was tried with the curated grounds and starved every family
const QUILT_TRIES = +(globalThis.process?.env?.QUILTTRIES || 5);   // whole-patch quilt (tile coverage) for the first attempts; after this many failed solves the rest solve without patches (route probe: boards of 13x13 and up solved 15 of 15 without the quilt in 5 s, 9 of 15 with it in 9 s). Labelled quiltDropped.
const WALL_STYLES = +(globalThis.process?.env?.WALLSTYLES ?? 2);   // source arenas whose rim tiles join a map's pool (wall variety)
const MIN_STEP = +(globalThis.process?.env?.MINSTEP || 1);
let LOOK_DIST = 90; export const setLookDist = d => { LOOK_DIST = d; };
export function lookOf(ctx, strict = false, mul = 1) {
  const ck = (strict ? '_lookStrict' : '_look') + (mul === 1 ? '' : mul); if (ctx[ck]) return ctx[ck];
  const own = [...new Set([...ctx.tileById.values()].map(t => t.surface))].filter(h => h && groundClass(h) === 'ground'), cache = new Map();
  // a family whose real ground spans few height levels (38: its height is all crates) may borrow from a wider range of grounds (design choice: otherwise it can only be flat)
  const lv = new Set([...ctx.tileById.values()].filter(t => isPlay(t) && isFlat(t) && t.terrain[0] !== WATER && groundClass(t.surface) === 'ground').map(t => t.h9[0][0])), dist = (lv.size < 4 ? LOOK_DIST * 1.5 : LOOK_DIST) * (strict ? 0.6 : 1) * mul;
  const near = h => { if (cache.has(h)) return cache.get(h); let ok = own.includes(h); if (!ok && COLOURS?.[h] && groundClass(h) === 'ground') ok = own.some(o => COLOURS[o] && Math.hypot(...COLOURS[h].map((v, i) => v - COLOURS[o][i])) < dist); cache.set(h, ok); return ok; };
  return (ctx[ck] = t => !banned(t) && (!t.surface || near(t.surface)));
}
// repeat tracking: cost of putting a tile that is already used n times on the board (R15: >= 79 % of the cells hold a tile used nowhere else; no tile above 6 % of the map): rising steeply so a pool tile is reused only when nothing else fits
const GAP_CAP = +(globalThis.process?.env?.GAPCAP || 80), MIN_FLAT = 12, FILL_PER_LEVEL = 40, POOL_CAP = 60;   // random flat tiles per level and cell (more = fewer repeated tiles, slower arc consistency)
const REPEAT_COST = [0, 2, 6, 30], RIM_MIN = 3;
/** Repetition control (user bug 2026-12-05: one distinctive Ember Cave floor tile repeated 4-5 times along a line): placing a tile that would make a straight run of the SAME source tile (row or column, counting both sides of the cell) of length 3 / 4 / 5+ costs RUN_COST, and a tile already used on more than SHARE_CAP of the playable cells costs SHARE_COST. Soft costs: a board that needs a run still gets it. RUNCTL=0 switches it off (before / after measurements). */
/** A DISTINCTIVE tile = a playable tile painted with a RARE texture (under 6 % of the family's playable tiles: Ember Cave's yellow-in-brown-frame gate floor, texture e7dd…, is 5.5 %): at most DISTINCT_MAX per map (soft in the solver, enforced by breakRuns). */
export const DISTINCT_MAX = 2, DISTINCT_SHARE = 0.06, distinctOf = ctx => ctx._distinct || (ctx._distinct = (() => { const n = new Map(); let tot = 0; for (const t of ctx.tileById.values()) if (isPlay(t) && t.terrain[0] !== 2 && t.surface) { n.set(t.surface, (n.get(t.surface) || 0) + 1); tot++; } return t => !!t.surface && isPlay(t) && t.terrain[0] !== 2 && n.size >= 3 && (n.get(t.surface) || 0) / tot < DISTINCT_SHARE; })());
const RUN_COST = [0, 0, 1.5, 25, 70, 140], SHARE_CAP = 0.06, SHARE_COST = 40, RUNCTL = globalThis.process?.env?.RUNCTL !== '0';
let RIM_WIDE = false;   // set by solveLayout({ rimWide }): every rim cell may take any non-empty void tile, not only tiles from its own role (corner / edge) position
/** two water tiles that are not neighbours in their own arena must be the same water (same surface texture): else one pond would show two different blues with a seam between them */
const sameBody = (a, b) => !(a.terrain[0] === WATER && b.terrain[0] === WATER) || a.surface === b.surface;
let SIGS = null, SEAM_TAU = +(globalThis.process?.env?.SEAMTAU || 0.28), SEAM_W = +(globalThis.process?.env?.SEAMW || 32);
/** per-tile border colours (tools/map_tile_edges.py): with them two tiles that are not neighbours in their own arena may only meet where the border colours agree (mean segment distance <= SEAM_TAU): no more sand-against-grass straight cuts */
export function setEdgeSigs(sigs, tau = SEAM_TAU) { SIGS = sigs; SEAM_TAU = tau; }
const sigCost = (a, b, d) => (SIGS && SIGS[a.id] && SIGS[b.id] ? pairDiff(d === 'E' ? SIGS[a.id].E : SIGS[a.id].S, d === 'E' ? SIGS[b.id].W : SIGS[b.id].N) : 0);   // seam cost of a pair from the tile border colours (the browser's rendered-art edgeCost is used when present)
const seamOk = (a, b, east) => !SIGS || !SIGS[a.id] || !SIGS[b.id] || pairDiff(east ? SIGS[a.id].E : SIGS[a.id].S, east ? SIGS[b.id].W : SIGS[b.id].N) <= SEAM_TAU;
const RING_MISS = +(globalThis.process?.env?.RINGMISS || 30);   // value-order penalty of a ring ground tile whose source position is not the ring
const baseId = id => { const i = id.indexOf('~'); return i < 0 ? id : id.slice(0, i); };   // a turned tile (xf.js) counts as a repeat of its source tile
const NB4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const shuffled = (a, rnd) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

/** Candidate tiles of one cell. Hard: exactly the wished level / ramp. Soft: the wished level and the levels of the neighbouring cells' wishes (a tile may take a neighbour's level, a ramp may join two of them),
 *  all steppers of those levels plus at most K other tiles per level (a random sample: the pool of a wide donor set would make arc consistency quadratic in its size). */
function candidates0(ctx, cls, layout, relief, i, isZone, soft, rnd, K, wide, sf) {
  const cell = layout.cells[i], { W, H } = layout;
  if (!cell.play) {   // non-playable cells take a non-playable tile of their own position (interior walls: wall blocks, not empty holes) (N edge piece on the north edge, corner pieces in the corners): its skirt then faces outwards and the frame closes like the originals
    const x = i % W, y = (i - x) / W, r = roleOf(x, y, W, H), fit = r === 'I' ? cls.void.filter(t => t.cls !== 'empty') : cls.void.filter(t => t.mapW && t.cls !== 'empty' && roleOf(t.cx, t.cy, t.mapW, t.mapH) === r);   // no empty tiles: they are see-through holes
    if (fit && fit.length >= RIM_MIN && !RIM_WIDE) return fit; const ne = cls.void.filter(t => t.cls !== 'empty'); return ne.length ? ne : cls.void;   // a rim role with too few source tiles (family 37 has 3 north-east corner tiles) is widened to every non-empty void tile: the few tiles cannot close the ring with each other (arc consistency fails at the corner)
  }
  if (soft) {
    const x = i % W, y = (i - x) / W, lv = new Set(wide ? [...cls.byLevel.keys()] : [relief.level[i]]); if (!wide) for (const [dx, dy] of NB4) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H && layout.cells[ny * W + nx].play) lv.add(relief.level[ny * W + nx]); }
    if (relief.kind[i] === 'water') return [...lv].flatMap(l => cls.waterByLevel.get(l) || []);
    const out = [], onSf = t => !sf || t.surface === sf || ctx.borrowed !== undefined;   // a borrowed pool is already limited to the family's look: the plateau ground is then a soft wish (cost in solveLayout)
     for (const l of lv) { const e = cls.byLevel.get(l); if (e) out.push(...e.steppers, ...shuffled(e.others.filter(onSf), rnd).slice(0, K)); }   // the plateau's ground is a hard wish (a step tile of another ground is allowed only at the borrowed pairs, which are chosen with the family's look)
    if (!isZone) for (const [k, ts] of cls.ramp) { const [, ab] = k.split(':'), [p, q] = ab.split('>').map(Number); if (lv.has(p) && lv.has(q)) out.push(...ts); }
    return out;
  }
  if (relief.kind[i] === 'water') return cls.water.filter(t => flatAt(t, relief.level[i]));
  if (relief.kind[i] === 'ramp') return cls.ramp.get(relief.rampKey[i]) || [];
  const lv = relief.level[i], all = cls.ground.filter(t => isFlat(t) && flatAt(t, lv)), clean = all.filter(t => t.cls === 'clean' || t.cls === 'decor');
  return isZone || clean.length >= 2 ? clean : all;
}

/** a tile only goes where its source position role fits (edge-ring ground tiles carry the map's outer skirt on their outward side: in the interior that wall would stand in the open, at the ring it must be there) */
const roleMatch = (t, r) => { if (!t.mapW) return true; const q = roleOf(t.cx, t.cy, t.mapW, t.mapH); return q === r || (r.length === 3 && q.length === 2 && r.includes(q[1])); };   // a corner cell may also take an edge tile of either of its two sides
function candidates(ctx, cls, layout, relief, i, isZone, soft, rnd, K, wide, sf) {
  const { W, H } = layout; if (!layout.cells[i].play) return candidates0(ctx, cls, layout, relief, i, isZone, soft, rnd, K, wide, sf);
  const x = i % W, r = roleOf(x, (i - x) / W, W, H), out = candidates0(ctx, cls, layout, relief, i, isZone, soft, rnd, r === 'I' ? K : 1e9, wide, sf); if (r !== 'I' && !globalThis.process?.env?.RINGHARD) return out;   // ring cells: all candidates, the matching ones are preferred in the value order (a hard rule leaves no consistent fill)
  const f = out.filter(t => roleMatch(t, r)); return f.length ? f : out;
}

export function solveLayout(ctx, layout, relief, rnd, { rimWide = false, surf = null, repeatPenalty = 0.35, cohesion = 0.6, seam = 0, maxTries = 30, ms = 2500, nodeCap = 600, soft = true, levelCost = 1.0, poolCap = 24, wideLevels = true, locked = null, flatStep = FLATSTEP } = {}) {
  TOLP = structShiftOn() ? joinTol() : 0; if (ctx._fit && ctx._fit.tolp !== TOLP) { for (const m of ctx._fit.rows) m.clear(); ctx._fit.tolp = TOLP; }   // fit rows depend on the relaxed join: never reuse them across the switch
  RIM_WIDE = rimWide; const FS = flatStep, FSO = FS ? 4 : 0;   // FLAT STEP RULE (relief.js): own rows (kind + 4) so a ctx shared with ordinary boards never mixes the two fit tables
  const { W, H } = layout, T = ctx.T, cls = classify(ctx), zone = new Set([...layout.zones[0], ...layout.zones[1]]), N = W * H;
  const base = Array.from({ length: N }, (_, i) => candidates(ctx, cls, layout, relief, i, zone.has(i), soft, rnd, poolCap, wideLevels, surf?.[i] ?? null));
  if (locked) for (let i = 0; i < N; i++) if (locked[i] && T(locked[i])) base[i] = [T(locked[i])];   // cells already filled by the quilt (whole source patches): one candidate
  const empty = base.findIndex(c => !c.length); if (empty >= 0) return { fail: 'no tile for the cell wish', stuck: [empty % W, Math.floor(empty / W)], tries: 0 };
  const nxt = (t, dx, dy) => `${t.map}:${t.cx + dx},${t.cy + dy}`;
  // border fit as lazily built rows: rows[kind][a[IX]][b[IX]] (kind = E / S, strict / loose) so the arc-consistency loop is plain array reads
  if (!ctx._fit) ensureFit(ctx);
  const { all: ALL, rows, key: IX } = ctx._fit, rowOf = (a, kind0) => { const kind = kind0 + FSO; let r = rows[kind].get(a[IX]); if (!r) { const dx = kind0 < 2, loose = kind0 & 1; r = new Uint8Array(ALL.length); for (const b of fitCandidates(ctx._fit, a, dx, loose)) { const sa = sourceAdj(a, b, dx ? 1 : 0, dx ? 0 : 1); r[b[IX]] = (sa || ((profileOk(dx ? a.meshEdge.E : a.meshEdge.S, dx ? b.meshEdge.W : b.meshEdge.N, !!loose) || (TOLP && (a.synth?.off !== undefined || b.synth?.off !== undefined) && profileTol(dx ? a.meshEdge.E : a.meshEdge.S, dx ? b.meshEdge.W : b.meshEdge.N, TOLP))) && sameBody(a, b) && seamOk(a, b, dx))) ? 1 : 0; } if (FS && isFlat(a)) for (const b of ALL) { if (r[b[IX]] || !isFlat(b)) continue; const df = Math.abs(a.h9[0][0] - b.h9[0][0]) / U; if (df > 0 && df <= FS && isPlay(a) && isPlay(b) && sameBody(a, b)) r[b[IX]] = 1; }   /* FLAT STEP RULE (relief.js FLATSTEP): flat tiles <= D levels apart may touch */ rows[kind].set(a[IX], r); } return r; };
  const fit = (a, b, dx, dy, xa, ya) => rowOf(a, (dx ? 0 : 2) + (!isPlay(a) || !isPlay(b) || ring(xa, ya, W, H) || ring(xa + dx, ya + dy, W, H) ? 1 : 0))[b[IX]] === 1;
  const nbrs = Array.from({ length: N }, (_, i) => { const x = i % W, y = (i - x) / W, o = []; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H) o.push([ny * W + nx, dx, dy]); } return o; });
  // kind of the border between cell i and its neighbour j = i + (dx, dy): E / S and strict / loose; loose when either cell is non-playable or on the outer two rings (playable cells only hold playable tiles, void cells only void tiles)
  const kindOf = (i, j, dx, dy) => { const [a, b] = dx + dy > 0 ? [i, j] : [j, i], xa = a % W, ya = (a - xa) / W, d = dx ? 1 : 0; return (dx ? 0 : 2) + (!layout.cells[a].play || !layout.cells[b].play || ring(xa, ya, W, H) || ring(xa + d, ya + (1 - d), W, H) ? 1 : 0); };
  /** arc consistency: removes tiles without a fitting partner in a neighbour's domain; false when a domain empties (sets stuck) */
  let stuck = [0, 0]; const ac = (dom, queue) => {
    const inQ = new Set(queue); while (queue.length) { const j = queue.pop(); inQ.delete(j);
      for (const [i, dx, dy] of nbrs[j]) {
        const di = dom[i], dj = dom[j], kind = kindOf(i, j, -dx, -dy), forward = -dx + -dy > 0, keep = [];   // forward: i is the west / north tile of the pair
        const djRows = forward ? null : dj.map(d => rowOf(d, kind)), djIx = forward ? Int32Array.from(dj, d => d[IX]) : null;   // the rows of the other cell's tiles once per (cell, neighbour), not once per candidate tile
        for (const t of di) { if (forward) { const row = rowOf(t, kind); let hit = false; for (let k = 0; k < djIx.length; k++) if (row[djIx[k]] === 1) { hit = true; break; } if (hit) keep.push(t); } else { const ti = t[IX]; let hit = false; for (let k = 0; k < djRows.length; k++) if (djRows[k][ti] === 1) { hit = true; break; } if (hit) keep.push(t); } }
        if (keep.length === di.length) continue; if (!keep.length) { stuck = [i % W, Math.floor(i / W)]; return false; } dom[i] = keep; if (!inQ.has(i)) { inQ.add(i); queue.push(i); } } }
    return true;
  };
  // how far a tile is from the cell's wish: 0 = the wished level (or the wished ramp), 1 = another flat level, 1.5 = a ramp where none was wished
  const levelDev = (t, i) => { if (relief.kind[i] === 'ramp') return t.h9[0].every((v, k) => near(v, relief.h9[i][k])) ? 0 : 1; if (!isFlat(t)) return 0.5; return near(t.h9[0][0], relief.level[i] * U) ? 0 : 1; };
  if (locked) {   // gap cells next to quilt patches: every pool tile that fits the placed neighbours joins the domain (a random sample of the pool would rarely contain the one tile that matches a patch border)
    const allT = []; for (const e of cls.byLevel.values()) allT.push(...e.steppers, ...e.others); allT.push(...cls.rampAll, ...cls.water);
    for (let i = 0; i < N; i++) { if (locked[i] || !layout.cells[i].play) continue; const x = i % W, y = (i - x) / W, ln = nbrs[i].filter(([j]) => locked[j] && T(locked[j])); if (!ln.length) continue;
      const wet = relief.kind[i] === 'water', rr = roleOf(x, y, W, H), ok = shuffled(allT.filter(t => (t.terrain[0] === WATER) === wet && roleMatch(t, rr) && ln.every(([j, dx, dy]) => { const u = T(locked[j]); return dx + dy > 0 ? fit(t, u, dx ? 1 : 0, dx ? 0 : 1, x, y) : fit(u, t, dx ? 1 : 0, dx ? 0 : 1, x + dx, y + dy); })), rnd).slice(0, GAP_CAP);
      const seen = new Set(base[i].map(t => t.id)); for (const t of ok) if (!seen.has(t.id)) base[i].push(t); }
  }
  const dom0 = base.slice(); if (!ac(dom0, [...Array(N).keys()])) { const si = stuck[1] * W + stuck[0]; return { fail: 'relief not realisable (arc consistency)', stuck, tries: 0, dbg: { cell: base[si].length, after: dom0[si].length, nb: nbrs[si].map(([j]) => [base[j].length, dom0[j].length]), roleI: roleOf(stuck[0], stuck[1], W, H), pairOk: nbrs[si].map(([j, dx, dy]) => { const kind = kindOf(si, j, dx, dy), fwd = dx + dy > 0, bi = base[si], bj = base[j]; let n = 0; for (const a of bi) { const hit = fwd ? bj.some(b => rowOf(a, kind)[b[IX]] === 1) : bj.some(b => rowOf(b, kind)[a[IX]] === 1); if (hit) n++; } return `${dx},${dy}:${n}/${bi.length}(${bj.length})${layout.cells[j].play ? 'p' : 'v'}`; }), lv: [relief.level[si], relief.kind[si], ...nbrs[si].map(([j]) => relief.level[j] + (layout.cells[j].play ? relief.kind[j][0] : 'v'))], tiles: base[si].slice(0, 6).map(t => `${t.map}:${t.cx},${t.cy} ${t.surface} ${t.cls}`), play: layout.cells[si].play } }; }
  const t0 = Date.now(); let tries = 0, steps = 0;
  while (tries < maxTries && Date.now() - t0 < ms) {
    tries++; const board = new Array(N).fill(null), used = new Map(), rv = new Map(); if (locked) for (const id of locked) if (id) used.set(baseId(id), (used.get(baseId(id)) || 0) + 1); let nodes = 0; const R = t => { let v = rv.get(t.id); if (v === undefined) rv.set(t.id, v = rnd()); return v; };
    const dist = distinctOf(ctx), playN = layout.cells.filter(c => c.play).length, same = (j, b) => board[j] && baseId(board[j]) === b, runCost = (t, i, x, y) => { const b = baseId(t.id); let c = 0, rr = 1, cr = 1; for (let k = 1; k < W && x - k >= 0 && same(i - k, b); k++) rr++; for (let k = 1; x + k < W && same(i + k, b); k++) rr++; for (let k = 1; y - k >= 0 && same(i - k * W, b); k++) cr++; for (let k = 1; y + k < H && same(i + k * W, b); k++) cr++; c += RUN_COST[Math.min(5, rr)] + RUN_COST[Math.min(5, cr)]; if (dist(t) && (used.get(b) || 0) >= DISTINCT_MAX) c += 120; if ((used.get(b) || 0) >= Math.max(3, SHARE_CAP * playN)) c += SHARE_COST; return c; };
    const rec = dom => {
      if (++nodes > nodeCap) return false; let bi = -1, bs = 1e9; for (let i = 0; i < N; i++) if (!board[i] && dom[i].length < bs) { bs = dom[i].length; bi = i; } if (bi < 0) return true;
      const i = bi, x = i % W, y = (i - x) / W, sf = surf?.[i] ?? null, play = layout.cells[i].play, want = new Set(), placed = [];
      for (const [j, dx, dy] of nbrs[i]) if (board[j]) { const u = T(board[j]); placed.push([u, dx, dy]); want.add(nxt(u, -dx, -dy)); }
      const ringRole = roleOf(x, y, W, H), ec0 = ctx.edgeCost || sigCost, ec = ec0 && ((p, q, d) => ec0(p, q, d) * (p.terrain[0] === WATER || q.terrain[0] === WATER ? 0.1 : 1));
      const scored = dom[i].map(t => [(seam && ec && play ? seam * placed.reduce((a, [u, dx, dy]) => a + (dx + dy > 0 ? ec(t, u, dx ? 'E' : 'S') : ec(u, t, dx ? 'E' : 'S')), 0) : 0) + (want.has(t.id) ? 0 : cohesion) + (soft && play ? levelDev(t, i) * levelCost : 0) + (sf && t.terrain[0] !== WATER && t.surface !== sf ? 5.0 : 0) + (play && ringRole !== 'I' && !roleMatch(t, ringRole) ? RING_MISS : 0) + R(t) * 1.2 + REPEAT_COST[Math.min(3, used.get(baseId(t.id)) || 0)] * repeatPenalty + (RUNCTL && play ? runCost(t, i, x, y) : 0), t]).sort((a, b) => a[0] - b[0]);
      for (const [, t] of scored) {
        const d2 = dom.slice(); d2[i] = [t]; board[i] = t.id; used.set(baseId(t.id), (used.get(baseId(t.id)) || 0) + 1);
        if (RUNCTL && dist(t) && used.get(baseId(t.id)) >= DISTINCT_MAX) { const b0 = baseId(t.id); let dead = false; for (let k = 0; k < N && !dead; k++) if (!board[k] && d2[k].some(u => baseId(u.id) === b0)) { d2[k] = d2[k].filter(u => baseId(u.id) !== b0); if (!d2[k].length) dead = true; } if (dead) { used.set(b0, used.get(b0) - 1); board[i] = null; continue; } }   // a distinctive tile that reached its cap leaves every other domain (forward check)
        if (ac(d2, [i]) && rec(d2)) return true;
        used.set(baseId(t.id), used.get(baseId(t.id)) - 1); board[i] = null; if (nodes > nodeCap) return false;
      }
      stuck = [x, y]; return false;
    };
    const done = rec(dom0.slice()); steps += nodes; if (done) return { board: Array.from({ length: H }, (_, y) => board.slice(y * W, y * W + W)), tries, steps };
  }
  return { fail: 'no consistent filling', stuck, tries, steps };
}

/** The board as a measure() layout (tone / surface from the tile's own ground paint; `tone` is the surface hash unless the caller supplies toneOf). */
export function boardToMeasure(ctx, board, W, H, zones, toneOf = s => s) {
  const cells = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = ctx.T(board[y][x]), play = !!t && isPlay(t); cells.push({ play, t: t ? t.terrain[0] : 26, h9: t ? t.h9[0] : Array(9).fill(0), surf: t?.surface ?? null, tone: toneOf(t?.surface ?? null), sig: t ? t.id : 'void', cls: t?.cls, prop: play && (t.cls === 'tall' || t.cls === 'multilevel') }); }
  return { w: W, h: H, cells, zones, objects: [], seam: SIGS ? { sigOf: id => SIGS[id], ids: board.flat() } : null };
}

/** Border mismatches of a finished board under the solver's own rule (0 expected): source-adjacent or equal border profile, null-vs-mesh gaps allowed only on the outer rings or next to non-playable tiles. */
export function mismatches(ctx, board, W, H) {
  let n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = ctx.T(board[y][x]); if (!a) continue;
    for (const [dx, dy] of [[1, 0], [0, 1]]) { const b = x + dx < W && y + dy < H ? ctx.T(board[y + dy][x + dx]) : null; if (!b) continue; if (!(sourceAdj(a, b, dx, dy) || profileOk(dx ? a.meshEdge.E : a.meshEdge.S, dx ? b.meshEdge.W : b.meshEdge.N, !isPlay(a) || !isPlay(b) || ring(x, y, W, H) || ring(x + dx, y + dy, W, H)))) n++; } }
  return n;
}
/** BORROWING (plan decision: other families may lend tiles when a layout needs a step the family lacks). `ctx` = the primary family, `wide` = the pooled context of several families (a superset, same tile ids).
 *  Returns a ctx-like pool of: the primary tiles + for every level step / ramp / level the relief uses that the primary family cannot realise well, a few source-adjacent donor pairs (or ramp tiles, or flat tiles of that level)
 *  from `wide`, each with its source neighbours so the borders have partners. Small on purpose: the arc-consistency solve is quadratic in the pool. */
export function borrowPool(ctx, wide, rel, lay, rnd, { pairs = 8, only = null } = {}) {   // only: ['ramp', 'water'] = borrow just these kinds from the donor set (Dark Castle base: its own steps, fill, frame and wall tiles; share control)
  const b = wide._borrow || (wide._borrow = (() => { const cls = classify(wide), at = new Map([...wide.tileById.values()].map(t => [`${t.map}:${t.cx},${t.cy}`, t])), stepPairs = new Map(), lv = t => (isFlat(t) ? t.h9[0][0] / U : null);
    for (const t of wide.tileById.values()) { if (!isPlay(t) || banned(t) || t.terrain[0] === WATER || !isFlat(t)) continue; for (const [dx, dy, d] of [[1, 0, 'E'], [0, 1, 'S']]) { const u = at.get(`${t.map}:${t.cx + dx},${t.cy + dy}`); if (!u || !isPlay(u) || banned(u) || u.terrain[0] === WATER || !isFlat(u) || lv(u) === lv(t)) continue; const k = `${d}:${lv(t)}>${lv(u)}`; (stepPairs.get(k) || stepPairs.set(k, []).get(k)).push([t, u]); } }
    return { cls, at, stepPairs }; })());
  const prim = ctx.reliefIndex || (ctx.reliefIndex = buildReliefIndex([...ctx.tileById.values()].filter(t => (!banned(t) || !BANIDX) && (t.terrain[0] === WATER || groundClass(t.surface) !== 'prop')))), ids = new Set([...ctx.tileById.values()].filter(t => !banned(t)).map(t => t.id)), { W, H } = lay, need = new Set(), ramps = new Set(), levels = new Set();
  // borrowed ground must look like the family: only tiles painted with one of the primary family's own ground textures are taken (else coloured crate / floor-sign tiles of other families appear)
  const look = lookOf(ctx);
  const take = (t) => { if (!t || !look(t)) return; ids.add(t.id); for (const [dx, dy] of NB4) { const u = b.at.get(`${t.map}:${t.cx + dx},${t.cy + dy}`); if (u && isPlay(u) && !banned(u) && (look(u) || u.terrain[0] === WATER)) ids.add(u.id); } };
  for (let i = 0; i < W * H; i++) { if (!lay.cells[i].play) continue; levels.add(rel.level[i]); if (rel.kind[i] === 'ramp') ramps.add(rel.rampKey[i]);
    const x = i % W; for (const [dx, dy, d] of [[1, 0, 'E'], [0, 1, 'S']]) { const nx = x + dx, ny = (i - x) / W + dy; if (nx >= W || ny >= H) continue; const j = ny * W + nx; if (!lay.cells[j].play || rel.kind[i] === 'ramp' || rel.kind[j] === 'ramp' || rel.level[i] === rel.level[j]) continue; need.add(`${d}:${rel.level[i]}>${rel.level[j]}`); } }
  let borrowed = 0;
  if (!only) for (const k of need) { if (prim.steps.get(k) >= 3) continue; const ps = shuffled((b.stepPairs.get(k) || []).filter(([t, u]) => look(t) && look(u)), rnd).slice(0, pairs); for (const [t, u] of ps) { take(t); take(u); borrowed++; } }
  for (const k of ramps) { if ((prim.ramps.get(k) || 0) >= 3) continue; for (const t of shuffled((b.cls.ramp.get(k) || []).filter(look), rnd).slice(0, pairs)) { take(t); borrowed++; } }
  if (!only) for (const l of levels) { const few = (prim.flat.get(l)?.n || 0) < 8, e = b.cls.byLevel.get(l); if (e) { if (few) for (const t of e.steppers) take(t); for (const t of shuffled(e.others.filter(look), rnd).slice(0, few ? 12 : FILL_PER_LEVEL)) ids.add(t.id); if (few) borrowed++; } }   // plus look-alike fill tiles for every level, so a plateau has a choice of tiles (fewer repeats)
  // frame pieces: the outer skirt is part of the ground tiles on the edge ring (their source role), so every edge cell needs role tiles at its own level; the family has only a few, more are borrowed with a looser look
  const looseLook = lookOf(ctx, false, 1.6), ringLv = new Map();
  for (let i = 0; i < W * H; i++) { if (!lay.cells[i].play) continue; const x = i % W, r = roleOf(x, (i - x) / W, W, H); if (r === 'I') continue; const k = r + ':' + rel.level[i]; ringLv.set(k, r); }
  if (!only) for (const k of ringLv.keys()) { const [r, l] = k.split(':'), lvH = +l * U; let n = 0; for (const t of shuffled([...wide.tileById.values()], rnd)) { if (n >= 10) break; if (!isPlay(t) || t.margin[0] || t.cls === 'empty' || t.terrain[0] === WATER || !roleMatch(t, r) || !looseLook(t) || groundClass(t.surface) === 'prop' || !t.h9[0].every(v => Math.abs(v - lvH) <= 1)) continue; ids.add(t.id); n++; borrowed++; } }
  // WALL STYLE (user priority 2026-12-05: the same cobblestone wall everywhere): the rim / void tiles of the pool come from the primary family only (family 38 has 5 rim tiles, one of them 98 % of the rim cells). Each map also takes the
  // rim tiles of WALL_STYLES source arenas of the donor set, drawn by the map's seed, so the solver can choose among 15 to 25 wall looks (rim borders are loose: no ground seam to keep).
  if (WALL_STYLES > 0 && !only) { const vm = b.voidByMap ||= (() => { const m = new Map(); for (const t of wide.tileById.values()) if (!isPlay(t) && t.cls !== 'empty' && !t.margin?.[1]) (m.get(t.map) || m.set(t.map, []).get(t.map)).push(t); return m; })(); const have = new Set([...ids]);
    for (const m of shuffled([...vm.keys()], rnd).slice(0, WALL_STYLES)) for (const t of vm.get(m)) if (!have.has(t.id)) { ids.add(t.id); borrowed++; } }
  const map = new Map([...ids].map(id => [id, wide.tileById.get(id)]).filter(([, t]) => t)); wide._fit || ensureFit(wide);
  return { tileById: map, T: id => (id ? (map.get(id) || xfResolve(map, id) || null) : null), graph: ctx.graph, edgeCost: ctx.edgeCost || wide.edgeCost, stamps: [], _fit: wide._fit, borrowed, size: map.size };
}
/** Candidate partners of tile `a` for one border kind: exactly the tiles the full scan could accept, so the row is the same, but without testing every pair. A pair is accepted by `sourceAdj` (touching in their own arena: looked up by map + cell) or by `profileOk`, whose first border value must agree within 1 (indexed by floor(value)); a null first value only matches a null one, or anything in a loose border. */
/** RELAXED JOIN of a shifted structure (shifttile.js; design choice, not ROM; only while structShiftOn): a shifted chunk tile may touch a tile whose facing edge differs by at most JOIN_TOL half units at every sample. 100 = two levels, a step units can walk (walk limits up 3 / down 4 levels); a chunk's open edge runs from its floor to its rim, which no donor tile continues exactly. Set per solve. */
/** LOCAL CHANGE (design choice, not ROM; user suggestion 2026-12-06; env GEN_CHANGE_LOCAL, default OFF): the height-change band is judged on the median of overlapping 5 x 5 windows instead of the whole board. */
/** CHANGE_MAX (design choice, not ROM; user decision 2026-12-06; env GEN_CHANGE_MAX, default unset = the ROM-derived 0.44): the upper bound of the height-change band in the ACCEPTANCE (not in the relief plan). Passability is still checked by connected / dead cells / lanes (walk limits up 3 / down 4). */
let CHANGE_MAX = +(globalThis.process?.env?.GEN_CHANGE_MAX || 0); export const setChangeMax = x => { CHANGE_MAX = +x || 0; };   // the game sets 0.75 per job (genjob O.changeMax); 0 = the ROM-derived 0.44
const acceptBands = lay => { const b = bandsFor(lay); return CHANGE_MAX ? { ...b, changeFrac: [b.changeFrac[0], CHANGE_MAX] } : b; };
const LOCALCHANGE = !!globalThis.process?.env?.GEN_CHANGE_LOCAL;
/** JOIN TOLERANCE of shifted structures in LEVELS (design choice, not ROM; user decision 2026-12-12 to try wider joins; env GEN_STRUCT_JOIN or setStructJoin / genjob O.structJoin; default 2 = the shipped relaxed join, 50 half units per level). Only read while structShiftOn. The walk limits are up 3 / down 4 levels (core/src/movement.ts heightOk); the directed gate in genjob zonesConnected rejects boards that trap or cut off units. GEN_JOIN_TOL (half units) still wins when set (older experiment knob). */
let JOIN_LEVELS = +(globalThis.process?.env?.GEN_STRUCT_JOIN || 2); export const setStructJoin = n => { JOIN_LEVELS = +n > 0 ? +n : 2; }; export const structJoin = () => JOIN_LEVELS;
const joinTol = () => +(globalThis.process?.env?.GEN_JOIN_TOL) || JOIN_LEVELS * 50; let TOLP = 0;
const profileTol = (a, b, tol) => { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) { if (a[i] === null || b[i] === null) { if (a[i] !== b[i]) return false; continue; } if (Math.abs(a[i] - b[i]) > tol) return false; } return true; };
function fitCandidates(F, a, east, loose) {
  const side = east ? 'W' : 'N', idx = F['idx' + side] || (F['idx' + side] = (() => { const num = new Map(), nul = [], src = new Map(); for (const b of F.all) { const e = b.meshEdge?.[side]; if (e && e.length) { const v = e[0]; if (v === null || v === undefined) nul.push(b); else { const k = Math.floor(v); (num.get(k) || num.set(k, []).get(k)).push(b); } } } for (const b of F.all) { const k = b.map + '|' + b.cx + '|' + b.cy; (src.get(k) || src.set(k, []).get(k)).push(b); } return { num, nul, src }; })());
  if (TOLP && a.synth?.off !== undefined) return F.all;
  const e = a.meshEdge?.[east ? 'E' : 'S'], out = [], seen = new Set(), add = b => { if (!seen.has(b)) { seen.add(b); out.push(b); } };
  if (TOLP) for (const b of F.disp || (F.disp = F.all.filter(t => t.synth?.off !== undefined))) add(b);
  for (const b of idx.src.get(a.map + '|' + (a.cx + (east ? 1 : 0)) + '|' + (a.cy + (east ? 0 : 1))) || []) add(b);
  if (!e || !e.length) return F.all;
  const v = e[0]; if (v === null || v === undefined) { if (loose) return F.all; for (const b of idx.nul) add(b); return out; }
  const k0 = Math.floor(v); for (let k = k0 - 1; k <= k0 + 1; k++) for (const b of idx.num.get(k) || []) add(b); if (loose) for (const b of idx.nul) add(b);
  return out;
}
/** Border-fit rows are indexed by a per-context tile number. The number lives on the tile under a key of its own per context (`ix<k>`): contexts of the route lab SHARE tile objects, and one common `tile.ix` was renumbered by every new context's ensureFit, which corrupted the rows of the contexts built before (wrong border fits in the browser, never in the node tools, where every context loads its own tiles). */
let FIT_K = 0;
function ensureFit(ctx) { const all = [...ctx.tileById.values()], key = 'ix' + FIT_K++; all.forEach((t, k) => { t[key] = k; }); ctx._fit = { all, key, rows: Array.from({ length: 8 }, () => new Map()) }; }

/** Turned structure tiles (xf ids) join an existing fit table: a number each, the candidate indexes rebuilt, the cached rows dropped (rows are pure functions of the tile pair, so results never change, only their cache). */
function addFitTiles(F, tiles) {
  let added = false; for (const t of tiles) if (t && t[F.key] === undefined) { t[F.key] = F.all.length; F.all.push(t); added = true; }
  if (added) { delete F.idxW; delete F.idxN; delete F.disp; for (const m of F.rows) m.clear(); }
}
/** Can the solver place this family's water? Probes 6 layouts with water (relief + solve); the donors fit water to ground only along the shores the artists drew, so some families cannot take arbitrary
 *  water shapes (family 32 and 35: every wet layout fails arc consistency). Cached on the ctx. A family that fails gets dry layouts only (walls become void, no ponds): better a valid dry map than none. */
function waterWorks(ctx, borrow, index) {
  if (ctx._waterWorks !== undefined) return ctx._waterWorks; let n = 0, ok = 0;
  for (let s = 900; s < 1100 && n < 6; s++) {
    const lay = generateLayout({ seed: s, size: 11 }); if (!lay.ok || !lay.cells.some(c => c.role === 'water')) continue; const rel = generateRelief(lay, index, { seed: s }); if (!rel.ok) continue; n++;
    const rnd = mulberry(s), pool = borrow ? borrowPool(ctx, borrow, rel, lay, rnd) : ctx; let r = solveLayout(pool, lay, rel, rnd, { soft: true, maxTries: 2, nodeCap: 200 }); if (r.fail && /arc consistency/.test(r.fail)) r = solveLayout(pool, lay, rel, rnd, { soft: true, maxTries: 2, nodeCap: 200, rimWide: true }); if (!r.fail) ok++;
  }
  return (ctx._waterWorks = ok >= 4);
}

/** A stamp window the plan can keep: all play cells, one stamp of the request, 3 inside the board edge, >= 2 (Chebyshev) from both start zones. Returns { cells, level, stamp } or null. */
function reserveWindow(lay, req, rnd) {
  const { W, H } = lay, zc = lay.zones.flat(), cheb = c => { const x = c % W, y = (c - x) / W; return Math.min(...zc.map(z => Math.max(Math.abs(x - z % W), Math.abs(y - Math.floor(z / W))))); };
  const sts = req.stamps.filter(s => s.w <= W - 6 && s.h <= H - 6); for (let t = 0; t < 40 && sts.length; t++) { const st = sts[Math.floor(rnd() * sts.length)], x0 = 3 + Math.floor(rnd() * (W - 5 - st.w)), y0 = 3 + Math.floor(rnd() * (H - 5 - st.h)), cells = [];
    for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) cells.push((y0 + j) * W + x0 + i); if (cells.every(c => lay.cells[c].play && lay.cells[c].role !== 'water' && cheb(c) >= 2)) return { cells, level: st.level, stamp: st }; }
  return null;
}
const idx2xy = (i, W) => [i % W, Math.floor(i / W)];
/** Give plateau `r` (a relief region) the level L when every boundary step with its neighbours is one the donors realise (index.step); ramps touching the plateau become flat. Returns a new relief or null.
 *  (repairRelief's rule with a chosen level: the feature hook needs the plateau under a stamp at the stamp's level.) */
export function retargetRegion(layout, rel, index, r, L) {
  const { W, H, cells } = layout, region = rel.region, level = new Map();
  for (let c = 0; c < W * H; c++) if (cells[c].play && !level.has(region[c])) level.set(region[c], rel.level[c]);
  const pairs = []; for (let c = 0; c < W * H; c++) { if (!cells[c].play) continue; const x = c % W, y = (c - x) / W; for (const [dx, dy, d] of [[1, 0, 'E'], [0, 1, 'S']]) { const nx = x + dx, ny = y + dy; if (nx >= W || ny >= H) continue; const n = ny * W + nx; if (!cells[n].play || region[n] === region[c]) continue; pairs.push([d, region[c], region[n]]); } }
  const wet = [...Array(W * H).keys()].some(c => cells[c].play && region[c] === r && cells[c].role === 'water'); if (wet) return null;
  for (const [d, a, b] of pairs) { if (a !== r && b !== r) continue; const la = a === r ? L : level.get(a), lb = b === r ? L : level.get(b); if (la !== lb && !(index.step(d, la, lb) > 0)) return null; }
  const touch = new Set([r]); for (const [, a, b] of pairs) { if (a === r) touch.add(b); if (b === r) touch.add(a); }
  const out = { ...rel, level: rel.level.slice(), kind: rel.kind.slice(), h9: rel.h9.slice(), rampKey: rel.rampKey.slice() };
  for (let c = 0; c < W * H; c++) { if (!cells[c].play) continue; if (region[c] === r) { out.level[c] = L; if (out.kind[c] !== 'water') out.kind[c] = 'flat'; } if (out.kind[c] === 'ramp' && touch.has(region[c])) { out.kind[c] = 'flat'; out.rampKey[c] = ''; } }
  for (let c = 0; c < W * H; c++) if (cells[c].play && out.kind[c] !== 'ramp') out.h9[c] = Array(9).fill(out.level[c] * U);
  return out;
}

/** Relief repair (the "nudge" fallback of plan step 5): the solver found no tile chain at `cell`; give one plateau around it another level (merging it into a neighbour plateau, or any level whose
 *  steps the donors can realise), drop the ramps touching it. Returns a new relief or null. */
function repairRelief(layout, rel, index, cell, rnd) {
  const { W, H, cells } = layout, region = rel.region, at = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? y * W + x : -1), cx = cell % W, cy = (cell - cx) / W;
  const near2 = [cell, ...NB4.map(([dx, dy]) => at(cx + dx, cy + dy))].filter(c => c >= 0 && cells[c].play), regs = [...new Set(near2.map(c => region[c]))];
  if (!regs.length) return null; const r = regs[0] === undefined || rnd() < 0.6 ? region[cell] >= 0 && cells[cell].play ? region[cell] : regs[0] : regs[Math.floor(rnd() * regs.length)];
  const level = new Map(); for (let c = 0; c < W * H; c++) if (cells[c].play && !level.has(region[c])) level.set(region[c], rel.level[c]);
  const adjR = new Set(), pairs = []; for (let c = 0; c < W * H; c++) { if (!cells[c].play) continue; const x = c % W, y = (c - x) / W; for (const [dx, dy, d] of [[1, 0, 'E'], [0, 1, 'S']]) { const n = at(x + dx, y + dy); if (n < 0 || !cells[n].play || region[n] === region[c]) continue; pairs.push([d, region[c], region[n]]); if (region[c] === r) adjR.add(region[n]); if (region[n] === r) adjR.add(region[c]); } }
  const wet = [...Array(W * H).keys()].some(c => cells[c].play && region[c] === r && cells[c].role === 'water'), cur = level.get(r);
  const ok = l => (!wet || index.waterLevels.has(l)) && pairs.every(([d, a, b]) => { if (a !== r && b !== r) return true; const la = a === r ? l : level.get(a), lb = b === r ? l : level.get(b); return la === lb || index.step(d, la, lb) > 0; });
  const merge = [...adjR].map(n => level.get(n)).filter(l => l !== cur && ok(l)), other = index.usable.filter(l => l !== cur && ok(l)), pick = merge.length && (rnd() < 0.6 || !other.length) ? merge : other; if (!pick.length) return null;
  const L = pick[Math.floor(rnd() * pick.length)], out = { ...rel, level: rel.level.slice(), kind: rel.kind.slice(), h9: rel.h9.slice(), rampKey: rel.rampKey.slice() }, touch = new Set([r, ...adjR]);
  for (let c = 0; c < W * H; c++) { if (!cells[c].play) continue; if (region[c] === r) { out.level[c] = L; if (out.kind[c] !== 'water') out.kind[c] = 'flat'; } if (out.kind[c] === 'ramp' && touch.has(region[c])) { out.kind[c] = 'flat'; out.rampKey[c] = ''; } }
  for (let c = 0; c < W * H; c++) if (cells[c].play && out.kind[c] !== 'ramp') out.h9[c] = Array(9).fill(out.level[c] * U);
  return out;
}

/** STEP 7, PROPS (design choice, not ROM: R13 says props are rare, 0..4 % of the tiles in most arenas, and clumped, propNN 0.24..0.47). After the map is solved, up to `n` stamps (library prop groups: crate stacks, containers, roofs, with their
 *  ring of ground tiles, `base.stamps`) are set where every touched border still fits (boardBad does not grow), off the start zones (1 cell margin) and never on water, each further stamp within 4 cells of the first (clumps), and only when the map
 *  stays valid: same lane count, connected, no dead cell (a prop that closes a lane or cuts the map is undone). Returns the number placed. */
export function dressProps(base, board, lay, starts, rnd, n, lanes, avoid = null) {
  const { W, H } = lay, stamps = base._propStamps ||= (base.stamps || []).filter(st => { const ts = st.tiles.flat().filter(Boolean).map(id => base.T(id)); return st.w * st.h <= 20 && ts.some(t => t.cls === 'tall' || t.cls === 'multilevel') && new Set(ts.filter(isFlat).map(t => t.h9[0][0])).size <= 2 && ts.every(t => !banned(t) && t.terrain[0] !== WATER && groundClass(t.surface) !== 'water'); });   // real props only: stamps with a tall / multilevel tile, small, at most 2 flat levels (the library's other stamps are terraced terrain chunks)
  if (!n || !stamps.length) return 0;
  const zone = new Set(); for (const z of lay.zones) for (const i of z) { const x = i % W, y = (i - x) / W; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) zone.add((y + dy) * W + x + dx); }
  if (avoid) for (const c of avoid) zone.add(c);   // feature cells (feature.js) never get a prop on them
  let placed = 0, first = null;
  for (let a = 0; a < 600 && placed < n; a++) {
    const st = stamps[Math.floor(rnd() * stamps.length)], x = first ? Math.max(1, Math.min(W - 1 - st.w, first.x + Math.floor(rnd() * 9) - 4)) : 1 + Math.floor(rnd() * Math.max(1, W - 1 - st.w)), y = first ? Math.max(1, Math.min(H - 1 - st.h, first.y + Math.floor(rnd() * 9) - 4)) : 1 + Math.floor(rnd() * Math.max(1, H - 1 - st.h));
    if (x < 1 || y < 1 || x + st.w > W - 1 || y + st.h > H - 1) continue;
    let bad = false; for (let j = 0; j < st.h && !bad; j++) for (let i = 0; i < st.w; i++) { const c = (y + j) * W + x + i, t = base.T(board[y + j][x + i]); const sid = st.tiles[j][i], sT = sid && base.T(sid), isProp = sT && (sT.cls === 'tall' || sT.cls === 'multilevel' || !isFlat(sT)); if (isProp && ((zone.has(c)) || !lay.cells[c].play || !t || t.terrain[0] === WATER)) { bad = true; break; } }
    if (bad) continue;
    const save = board.map(r => r.slice()); for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) if (st.tiles[j][i] && lay.cells[(y + j) * W + x + i].play && base.T(board[y + j][x + i])?.terrain[0] !== WATER) board[y + j][x + i] = st.tiles[j][i];   // ring tiles never fill a void or water cell
    const ok = mismatches(base, board, W, H) <= mismatches(base, save, W, H) && (() => { const v = validate(base, board, W, H, starts), M = measure(boardToMeasure(base, board, W, H, lay.zones)); return v.ok && M.connected && M.deadCells === 0 && M.lanes >= lanes && M.propTileFrac <= 0.08; })();
    if (!ok) { for (let j = 0; j < H; j++) board[j] = save[j]; continue; } placed++; first ||= { x, y };
  }
  return placed;
}

/** PATCH TILING (user decision 2026-12-03, design choice, not ROM): the per-tile solve left a mosaic (ground paint is baked per source tile, so unrelated neighbours show a seam). The quilt first covers the playable cells with whole
 *  connected rectangles (2x2 .. 5x5) of source tiles, copied tile for tile from the donor arenas, so ground, shores and pools flow inside a patch exactly as painted; patches are only laid where every border with an already placed patch
 *  fits (same rule as the solver) and where water tiles land on wet cells and dry tiles on dry cells. The few cells no patch fits are filled by the CSP (`locked` cells). Returns { board: N ids | null, covered, patches }. */
export function quiltBoard(wide, base, lay, rel, rnd, { sizes = [5, 4, 3, 3, 2, 2], look = null, maxTrial = 200, minFrac = 0.0, pre = null } = {}) {
  const { W, H } = lay, N = W * H, lk = look || (() => true);
  const q = wide._quilt ||= (() => { const at = new Map(), good = []; for (const t of wide.tileById.values()) at.set(`${t.map}:${t.cx},${t.cy}`, t); return { at, good }; })();
  const okT = t => !!t && isPlay(t) && !banned(t) && !t.hadObject && (t.cls === 'clean' || t.cls === 'decor') && !BLOCK.has(t.terrain[0]) && !t.margin[0] && (t.terrain[0] === WATER ? isFlat(t) : groundClass(t.surface) !== 'prop' && lk(t));
  if (q.goodFor !== lk) {   // good tiles and, per patch size, the anchors where a whole w x h block of good tiles exists in the source arena
    q.goodList = [...wide.tileById.values()].filter(okT); q.goodFor = lk; const gs = new Set(q.goodList.map(t => t.id)); q.rects = new Map();
    for (let w = 1; w <= 5; w++) for (let h = 1; h <= 5; h++) q.rects.set(w + 'x' + h, q.goodList.filter(a => { for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) { const t = q.at.get(`${a.map}:${a.cx + k},${a.cy + j}`); if (!t || !gs.has(t.id)) return false; } return true; }));
  }
  const good = q.goodList, board = new Array(N).fill(null), cov = new Array(N).fill(false), wet = i => rel.kind[i] === 'water', patches = []; let nPatch = 0;
  const loose = (x, y, dx, dy) => ring(x, y, W, H) || ring(x + dx, y + dy, W, H);
  const fitPair = (a, b, dx, dy, x, y) => sourceAdj(a, b, dx, dy) || (profileOk(dx ? a.meshEdge.E : a.meshEdge.S, dx ? b.meshEdge.W : b.meshEdge.N, loose(x, y, dx, dy)) && sameBody(a, b) && seamOk(a, b, dx));
  const lvDev = (t, i) => { if (rel.kind[i] === 'ramp') return 0.5; if (!isFlat(t)) return 0.5; return Math.abs(t.h9[0][0] / U - rel.level[i]) < 0.5 ? 0 : 1; };
  const useCount = new Map(); if (pre) for (const [c, id] of pre) { board[c] = id; cov[c] = true; }   // pre: cells laid before the quilt (the water stamp), never part of `patches`, so the solver never gives them back
  for (let i = 0; i < N; i++) {
    if (cov[i] || !lay.cells[i].play) continue; const x0 = i % W, y0 = (i - x0) / W; let best = null;
    for (let trial = 0; trial < maxTrial * 3; trial++) {
      if (trial === maxTrial && best) break;   // no patch of 4+ cells found for this cell: the next trials draw 1x1 .. 2x2 pieces, so the quilt has no holes
      const small = trial >= maxTrial, w = small ? 1 + Math.floor(rnd() * 2) : sizes[Math.floor(rnd() * sizes.length)], h = small ? 1 + Math.floor(rnd() * 2) : sizes[Math.floor(rnd() * sizes.length)], anchors = q.rects.get(w + 'x' + h); if (!anchors?.length) continue; const a = anchors[Math.floor(rnd() * anchors.length)];
      if (x0 + w > W || y0 + h > H) continue; const tiles = []; let bad = false, cost = 0, rep = 0;
      for (let j = 0; j < h && !bad; j++) for (let k = 0; k < w; k++) {
        const t = q.at.get(`${a.map}:${a.cx + k},${a.cy + j}`), c = (y0 + j) * W + x0 + k;
        if (!okT(t) || cov[c] || !lay.cells[c].play || (t.terrain[0] === WATER) !== wet(c) || !roleMatch(t, roleOf(c % W, Math.floor(c / W), W, H))) { bad = true; break; }
        tiles.push([t, c, k, j]); cost += lvDev(t, c); rep += useCount.get(baseId(t.id)) || 0;
      }
      if (bad || tiles.length < w * h) continue;
      // every border with an already placed (or non-patch) neighbour must fit
      const inP = new Set(tiles.map(([, c]) => c)); let fits = true, bd = 0, nb = 0;
      for (const [t, c] of tiles) { const x = c % W, y = (c - x) / W; for (const [dx, dy] of NB4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const nc = ny * W + nx; if (inP.has(nc) || !board[nc]) continue; const u = wide.T(board[nc]); if (!(dx + dy > 0 ? fitPair(t, u, dx ? 1 : 0, dx ? 0 : 1, x, y) : fitPair(u, t, dx ? 1 : 0, dx ? 0 : 1, nx, ny))) { fits = false; break; } bd += dx + dy > 0 ? sigCost(t, u, dx ? 'E' : 'S') : sigCost(u, t, dx ? 'E' : 'S'); nb++; } if (!fits) break; }
      if (!fits) continue;
      const area = w * h, sc = (cost / area) * 3 + rep / area * 2 - area * 0.15 + (nb ? (bd / nb) * SEAM_W * 0.5 : 0);; if (!best || sc < best.sc) best = { sc, tiles, w, h, area };   // quilt: patches whose borders agree in colour with their neighbours win
      if (best && trial > 25 && best.area >= 9) break;
    }
    if (best) { for (const [t, c] of best.tiles) { board[c] = t.id; cov[c] = true; useCount.set(baseId(t.id), (useCount.get(baseId(t.id)) || 0) + 1); } patches.push([x0, y0, best.w, best.h]); nPatch++; }
  }
  return { board, covered: cov.filter(Boolean).length, patches };
}


/** WATER STAMPS, option A (design choice, not ROM; user 2026-12-04): a source water body together with its map corner. The block is the source arena's own corner rectangle (rows / columns from the map edge), so the open sides of the pond
 *  face the source's void margin and the same corner of the generated board; only its two inner sides (toward the board's middle) must be flat, so the solver continues them with flat ground at that height. Tiles are laid whole and never unlocked.
 *  Returns [{ corner: 'TL'|'TR'|'BL'|'BR', w, h, tiles: [[t, i, j]] (margin tiles included), water: [bool], map, nWater }]. */
export function waterStamps(wide) {
  if (wide._stamps) return wide._stamps; const at = new Map(), dims = new Map(); for (const t of wide.tileById.values()) { at.set(`${t.map}:${t.cx},${t.cy}`, t); dims.set(t.map, [t.mapW, t.mapH]); }
  const okW = t => !!t && isPlay(t) && !banned(t) && (t.cls === 'clean' || t.cls === 'decor') && (t.terrain[0] === WATER || !BLOCK.has(t.terrain[0])), out = [], seen = new Set();
  const flatSide = (tiles, side) => { const hs = []; for (const t of tiles) { if (t.margin[0]) continue; const e = (t.meshEdge[side] || []).filter(v => v !== null); if (!e.length || e.some(v => v !== e[0])) return false; hs.push(e[0]); } return hs.length > 0; };   // every tile's own edge is flat (heights may differ along the side: each outside cell takes its neighbour's height)
  for (const t0 of at.values()) { const k0 = `${t0.map}:${t0.cx},${t0.cy}`; if (t0.terrain[0] !== WATER || seen.has(k0)) continue; const comp = [], st = [t0]; seen.add(k0);
    while (st.length) { const a = st.pop(); comp.push(a); for (const [dx, dy] of NB4) { const k = `${a.map}:${a.cx + dx},${a.cy + dy}`, b = at.get(k); if (b && b.terrain[0] === WATER && !seen.has(k)) { seen.add(k); st.push(b); } } }
    if (comp.length < 5 || !comp.every(t => okW(t) && isFlat(t))) continue; const [MW, MH] = dims.get(t0.map), cx0 = Math.min(...comp.map(a => a.cx)), cx1 = Math.max(...comp.map(a => a.cx)), cy0 = Math.min(...comp.map(a => a.cy)), cy1 = Math.max(...comp.map(a => a.cy));
    for (const corner of ['TL', 'TR', 'BL', 'BR']) { const left = corner[1] === 'L', top = corner[0] === 'T'; let best = null;
      for (let w = 3; w <= 8 && !best; w++) for (let h = 3; h <= 8 && !best; h++) {
        const xa = left ? 0 : MW - w, ya = top ? 0 : MH - h; if (cx0 < xa || cx1 >= xa + w || cy0 < ya || cy1 >= ya + h) continue;
        // the pond keeps one tile of ground between it and the block's inner sides
        if (left ? cx1 + 1 >= xa + w : cx0 - 1 < xa) continue; if (top ? cy1 + 1 >= ya + h : cy0 - 1 < ya) continue;
        const tiles = [], water = []; let ok = true;
        for (let j = 0; j < h && ok; j++) for (let i = 0; i < w; i++) { const t = at.get(`${t0.map}:${xa + i},${ya + j}`); if (!t) { ok = false; break; } water.push(t.terrain[0] === WATER); if (t.margin[0] || t.terrain[0] === 26) tiles.push([t, i, j]); else if (okW(t)) tiles.push([t, i, j]); else { ok = false; break; } }
        if (!ok) continue; const col = i => tiles.filter(([, a]) => a === i).map(([t]) => t), row = j => tiles.filter(([, , b]) => b === j).map(([t]) => t);
        if (!flatSide(left ? col(w - 1) : col(0), left ? 'E' : 'W') || !flatSide(top ? row(h - 1) : row(0), top ? 'S' : 'N')) continue;
        best = { corner, w, h, tiles, water, map: t0.map, nWater: comp.length }; }
      if (best) out.push(best); } }
  return (wide._stamps = out);
}

/** layout + relief + tiles. The solver runs with the relief as hard wishes; where it finds no tile chain the relief is repaired (up to `repairs` times); when that fails the relief, then the layout, is re-drawn. */
/** After solving: ground cells on the edge ring whose tile does not carry the outer skirt of its side get a role tile that fits all four neighbours (same border rule as the solver). Returns the number of cells repaired. */
export function repairRing(wide, look, board, W, H, layout, rel, rnd) {
  const T = id => wide.T(id), cand = [...wide.tileById.values()].filter(t => isPlay(t) && !t.hadObject && t.terrain[0] !== WATER && (t.cls === 'clean' || t.cls === 'decor') && groundClass(t.surface) !== 'prop' && look(t)); let fixed = 0;
  const used = new Map(); for (const row of board) for (const id of row) used.set(baseId(id), (used.get(baseId(id)) || 0) + 1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, r = roleOf(x, y, W, H); if (r === 'I' || !layout.cells[i].play || rel.kind[i] !== 'flat') continue; const cur = T(board[y][x]); if (!cur || roleMatch(cur, r)) continue;
    const nb = NB4.map(([dx, dy]) => { const nx = x + dx, ny = y + dy; return nx >= 0 && ny >= 0 && nx < W && ny < H ? [T(board[ny][nx]), dx, dy, nx, ny] : null; }).filter(Boolean); let best = null, bs = 1e9;
    for (const t of cand) { if (!roleMatch(t, r) || t.id === cur.id || !isFlat(t) !== !isFlat(cur) && false) continue; let ok = true, c = 0;
      for (const [u, dx, dy, nx, ny] of nb) { if (!u) continue; const [a, b] = dx + dy > 0 ? [t, u] : [u, t], ax = x < nx ? x : nx, ay = y < ny ? y : ny, lo = ring(ax, ay, W, H) || ring(ax + (dx ? 1 : 0), ay + (dx ? 0 : 1), W, H) || !layout.cells[ny * W + nx].play;
        if (!(sourceAdj(a, b, dx ? 1 : 0, dx ? 0 : 1) || (profileOk(dx ? a.meshEdge.E : a.meshEdge.S, dx ? b.meshEdge.W : b.meshEdge.N, lo) && sameBody(a, b)))) { ok = false; break; } c += SEAM_W * 0.5 * sigCost(a, b, dx ? 'E' : 'S'); }
      if (!ok) continue; c += (used.get(baseId(t.id)) || 0) * 0.5 + rnd() * 0.2; if (c < bs) { bs = c; best = t; } }
    if (best) { used.set(baseId(cur.id), used.get(baseId(cur.id)) - 1); used.set(baseId(best.id), (used.get(baseId(best.id)) || 0) + 1); board[y][x] = best.id; fixed++; }
  }
  return fixed;
}

/** Repetition control, post pass (user bug 2026-12-05): a straight run of 3+ cells of the same source tile (the quilt copies source patches, the solver can still close a run) is broken: the cells of the run (every second one, middle first) take another
 *  tile of the same height profile, terrain and role that fits all four neighbours under the solver's own border rule and does not make a new run. Returns the number of cells changed. RUNCTL=0 switches it off. */
export function breakRuns(wide, look, board, W, H, layout, rel, rnd) {
  if (!RUNCTL) return 0; const T = id => wide.T(id), cand = [...wide.tileById.values()].filter(t => isPlay(t) && !t.hadObject && (t.cls === 'clean' || t.cls === 'decor') && groundClass(t.surface) !== 'prop' && look(t));
  const play = (x, y) => x >= 0 && y >= 0 && x < W && y < H && layout.cells[y * W + x].play, bid = (x, y) => (board[y]?.[x] ? baseId(board[y][x]) : null);
  const runAt = (x, y, b) => { let m = 1; for (const [dx, dy] of [[1, 0], [0, 1]]) { let r = 1; for (let k = 1; play(x - dx * k, y - dy * k) && bid(x - dx * k, y - dy * k) === b; k++) r++; for (let k = 1; play(x + dx * k, y + dy * k) && bid(x + dx * k, y + dy * k) === b; k++) r++; m = Math.max(m, r); } return m; };
  const dist = distinctOf(wide), cnt = new Map(); for (const row of board) for (const id of row) if (id) cnt.set(baseId(id), (cnt.get(baseId(id)) || 0) + 1);
  let fixed = 0; const order = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (layout.cells[y * W + x].play) order.push([x, y]);
  for (const [x, y] of order) { const b = bid(x, y); if (!b || (runAt(x, y, b) < 3 && !(dist(T(board[y][x])) && cnt.get(b) > DISTINCT_MAX))) continue; const role = roleOf(x, y, W, H), cur = T(board[y][x]); if (!cur) continue;
    const i = y * W + x, nb = NB4.map(([dx, dy]) => { const nx = x + dx, ny = y + dy; return nx >= 0 && ny >= 0 && nx < W && ny < H ? [T(board[ny][nx]), dx, dy, nx, ny] : null; }).filter(Boolean); let best = null, bs = 1e9;
    for (const relax of [false, true]) { if (best || (relax && !dist(cur))) break;   // second round (distinctive tiles only): another floor terrain / texture of the same height profile may stand in
    for (const t of cand) { if (baseId(t.id) === b || (role !== 'I' && !roleMatch(t, role)) || isFlat(t) !== isFlat(cur) || (!relax && (t.terrain[0] !== cur.terrain[0] || t.surface !== cur.surface)) || (relax && (dist(t) || t.terrain[0] === 2)) || !t.h9[0].every((v, k) => Math.abs(v - cur.h9[0][k]) <= 1)) continue; let ok = true, c = 0;
      for (const [u, dx, dy, nx, ny] of nb) { if (!u) continue; const [a, bb] = dx + dy > 0 ? [t, u] : [u, t], ax = x < nx ? x : nx, ay = y < ny ? y : ny, lo = ring(ax, ay, W, H) || ring(ax + (dx ? 1 : 0), ay + (dx ? 0 : 1), W, H) || !layout.cells[ny * W + nx].play;
        if (!(sourceAdj(a, bb, dx ? 1 : 0, dx ? 0 : 1) || (profileOk(dx ? a.meshEdge.E : a.meshEdge.S, dx ? bb.meshEdge.W : bb.meshEdge.N, lo) && sameBody(a, bb)))) { ok = false; break; } c += SEAM_W * 0.5 * sigCost(a, bb, dx ? 'E' : 'S'); }
      if (!ok) continue; const old = board[y][x]; board[y][x] = t.id; const r = runAt(x, y, baseId(t.id)); board[y][x] = old; if (r >= 3) continue; c += rnd() * 0.3; if (c < bs) { bs = c; best = t; } } }
    if (best) { board[y][x] = best.id; cnt.set(b, cnt.get(b) - 1); fixed++; } }
  return fixed;
}

/** Unique structures switch (default OFF until the user enables them). `setStructures(true)` for a thread; a generateMap({ structuresOn }) option wins. */
let STRUCTURES_ON = false; export const setStructures = on => { STRUCTURES_ON = !!on; };
export function generateMap(ctx, { flatStep = FLATSTEP, overlayMaps = null, seed = 1, size = 11, attempts = 80, repairs = 0, seam = SEAM_W, cohesion = +(globalThis.process?.env?.COHESION || 0.6), levelCost = 3, repeatPenalty = 1.2, hard = false, mainGrounds = 0, borrow = null, mix = { cliff: 0.3, slope: 1, rampPref: 0.95 }, toneOf, withProps = true, structuresOn = STRUCTURES_ON, patches = true, layout = 'classic', wet = null, units = 6, needWet = false, waterPatch = false, features = null, budgetMs = 0, borrowOnly = null, minOwn = 0, structureThemes = null } = {}) {   // budgetMs: hard time cap of the whole call (0 = none); the best map so far is returned when it runs out (`timedOut`)   // features: [{ kind, stamps, minZone, maxBalance, count }] (feature.js): stamps laid whole and locked before the solve   // mix: share of maps with cliffs / slopes (ROM: 16 of 23 family arenas each; design choice: the batch mix follows the ROM's)
  const t0 = Date.now(), base = borrow || ctx, surfaces = (() => { const n = new Map(); for (const t of ctx.tileById.values()) if (isPlay(t) && t.terrain[0] !== WATER && t.surface && groundClass(t.surface) === 'ground') n.set(t.surface, (n.get(t.surface) || 0) + 1); const all = [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k); if (!borrow) return all;
    const maps = new Map(); for (const t of borrow.tileById.values()) if (t.surface) (maps.get(t.surface) || maps.set(t.surface, new Set()).get(t.surface)).add(t.map);
    const common = all.filter(k => (maps.get(k)?.size || 0) >= 4); return common.length ? common : all; })();   // with a donor pool: only grounds that several families share (grass, sand, stone), not one arena's own crate or tile-sign floors   // grounds of the family by how many playable tiles wear them: the first is the main ground
  // relief levels come from the family's look: only levels where tiles of the main grounds exist (a plateau at a level that only has crate floor would be forced to crates)
  // the relief may only ask for what the primary family plus its look-alike lenders can realise (a wide index promises steps that no eligible tile pair can give: family 32 came out flat)
  const usable = t => (!banned(t) || !BANIDX) && (t.terrain[0] === WATER || groundClass(t.surface) !== 'prop'), ownSurf = new Set([...ctx.tileById.values()].map(t => t.surface)), borrowable = (borrow ? [...borrow.tileById.values()].filter(t => ctx.tileById.has(t.id) || (borrowOnly ? (t.terrain[0] === WATER || !isFlat(t)) && lookOf(ctx)(t) : lookOf(ctx)(t) || ownSurf.has(t.surface))) : [...ctx.tileById.values()]).filter(usable);
  const mainSet = new Set(surfaces.slice(0, mainGrounds || 2)), index = ctx._reliefIdx?.[mainGrounds + 'f' + flatStep] || ((ctx._reliefIdx ||= {})[mainGrounds + 'f' + flatStep] = (() => { if (!mainGrounds) return buildReliefIndex(borrowable, { flatStep, minStep: MIN_STEP, minFlat: MIN_FLAT, ...(globalThis.process?.env?.NOFLATFIX ? {} : { noFlat: t => t.terrain[0] !== WATER && groundClass(t.surface) !== 'ground' }) })   /* a cliff-textured flat tile is only a stepper (classify): it must not make its level a plateau level the fill cannot realise (family 33: most flat rock is cliff class) */; const all = [...base.tileById.values()].filter(usable), idx = buildReliefIndex(all, { flatStep, minStep: MIN_STEP, minFlat: MIN_FLAT }), n = new Map(); for (const t of all) if (isPlay(t) && t.terrain[0] === WATER === false && isFlat(t) && mainSet.has(t.surface)) n.set(t.h9[0][0] / U, (n.get(t.h9[0][0] / U) || 0) + 1); return { ...idx, usable: idx.usable.filter(l => (n.get(l) || 0) >= 2) }; })());
  const ovIndex = overlayMaps ? buildReliefIndex([...borrowable, ...[...base.tileById.values()].filter(t => overlayMaps.has(t.map) && usable(t))], { flatStep, minStep: MIN_STEP, minFlat: MIN_FLAT }) : index;   // an overlay stamp's level and its source steps count for the plateau under it (overlay.js)
  let sIdx = null; const sIndex = () => sIdx ||= buildReliefIndex([...borrowable, ...[...base.tileById.values()].filter(t => t.map === sCur?.arena && usable(t))], { flatStep, minStep: MIN_STEP, minFlat: MIN_FLAT });   // ramp ring (structlib.js RING): the chunk's own arena counts as donor ground for the ring levels and steps
  const wetOk = wet ?? waterWorks(ctx, borrow, index);   // wet: true / false forces wet / dry layouts (null: probe the family)
  let timedOut = false, featureFails = 0, featureRejects = 0, layoutFails = 0, stampSkips = 0, reliefSkips = 0, acceptRejects = 0, near = null, solves = 0, tries = 0, last = null, reliefFails = 0, solveFails = 0, repaired = 0, rimWides = 0, reliefSoft = 0;
  // water stamp: optional. A donor set without a pond that fits the board (the stamps are cut from `base`) gives a dry map instead of skipping every attempt (route probe: 80 of 80 attempts skipped on 10 of 32 recipes)
  { const [bw, bh] = Array.isArray(size) ? size : [size, size], mn = Math.min(bw, bh), mx = Math.max(bw, bh); if (KINDS3.includes(layout) && !(layout === 'lanes' ? mn >= 10 : layout === 'hub' ? mx >= 10 && mn >= 9 : mn >= 8 && mx >= 9)) { layout = 'mix'; var layoutTooSmall = true; } }   // layout3 minimum boards (MAP_LAYOUT_ARCHETYPES section 9): a smaller board gets the crossing / archipelago mix instead of failing
  const sReq = structureThemes && borrow && structureLibOn() ? structureRequest(base, { themes: structureThemes, size, seed }) : null;   // structure library (structlib.js, flat kinds): one feature request per seed, null = no structure (OFF by default: nothing below changes)
  // STRUCTURE RETRY (structlib.js RETRY; default 0 = off, nothing below changes): after STRUCT_RETRY_FAILS failed attempts with a request (no window / solve fail / feature check / board not accepted) the next attempts use another variant or kind (structureRequest salt), up to RETRY times, still inside STRUCT_TRIES attempts and the call's own budgetMs
  let sCur = sReq, sSalt = 0, sFailsCur = 0, sUsed = false; const sSeen = new Set(sReq ? [sReq.variant] : []), RETRYN = sReq ? structRetry() : 0;
  const sDbg = sReq ? sReq.dbg : null; if (sDbg) sDbg.retryMax = RETRYN;
  const wpSizes = Array.isArray(size) ? size : [size, size]; if (waterPatch && !waterStamps(base).some(w => w.w <= wpSizes[0] - 4 && w.h <= wpSizes[1] - 4)) { waterPatch = false; var wpDropped = true; } let stampFails = 0, structDropped = false;
  for (let a = 0; a < attempts; a++) {
    if (budgetMs && Date.now() - t0 > budgetMs && a > 0) { timedOut = true; break; }
    if (sUsed) { sUsed = false; sFailsCur++; if (RETRYN && sSalt < RETRYN && sFailsCur >= STRUCT_RETRY_FAILS && a < STRUCT_TRIES2) { let nx = null; for (let t = 1; t <= 6 && !nx; t++) { const c = structureRequest(base, { themes: structureThemes, size, seed, salt: sSalt + t, avoid: sSeen }); if (c && !sSeen.has(c.variant)) nx = c; else if (c && t === 6) nx = c; } sSalt++; if (nx) { sCur = nx; sSeen.add(nx.variant); sFailsCur = 0; sIdx = null; sDbg.retries = (sDbg.retries || 0) + 1; (sDbg.kinds ||= []).push(nx.structKind); } else sSalt = RETRYN; } }   // the previous attempt used the request and returned no board (a board that is accepted returns): count it
    // unique structure (structure.js): about 1 board in 4 (>= 11x11, not together with a water stamp) carries ONE building chunk of its own theme in a board corner, through the water stamp's pre-solve path; the first STRUCT_TRIES attempts use it, the rest regenerate without it
    const structPick = (structuresOn && borrow && !waterPatch && !structDropped && a < STRUCT_TRIES && Math.min(...(Array.isArray(size) ? size : [size, size])) >= STRUCT_MIN && mulberry(seed * 61 + 5)() < STRUCT_RATE) ? (() => { const bw = Array.isArray(size) ? size[0] : size, bh = Array.isArray(size) ? size[1] : size, own = new Set([...ctx.tileById.values()].map(t => t.map).concat(overlayMaps ? [...overlayMaps] : [])), all = structureStamps(base, own, banned).filter(w => w.w <= bw - 4 && w.h <= bh - 4), sr = mulberry(seed * 67 + Math.floor(a / 3) * 11 + 3); if (!all.length) { structDropped = true; return null; } return all[Math.floor(sr() * all.length)]; })() : null;
    const stampPick = structPick || waterPatch ? (structPick || (() => { const all = waterStamps(base).filter(w => w.w <= (Array.isArray(size) ? size[0] : size) - 4 && w.h <= (Array.isArray(size) ? size[1] : size) - 4); const sr = mulberry(seed * 53 + Math.floor(a / 3) * 11 + 1); return all.length ? all[Math.floor(sr() * all.length)] : null; })()) : null; if (waterPatch && !stampPick) { stampSkips++; continue; }
    const lay = waterPatch || structPick ? generateLayout2({ seed: seed * 131 + Math.floor(a / 3), size, water: false, kind: layout === 'classic' || KINDS3.includes(layout) ? 'crossing' : layout, units, stamp: stampPick }) : layout === 'classic' ? generateLayout({ seed: seed * 131 + Math.floor(a / 3), size, water: wetOk }) : (KINDS3.includes(layout) ? generateLayout3({ seed: seed * 131 + Math.floor(a / 3), size, water: false, kind: layout, units })   /* void walls / pits: water walls hit the known water-family relief failure (MAP_LAYOUT_ARCHETYPES section 8) */ : generateLayout2({ seed: seed * 131 + Math.floor(a / 3), size, water: wetOk, kind: layout, units })); if (!lay.ok) { layoutFails++; continue; } fillEnclosedWater(lay); if (needWet && !lay.cells.some(c => c.role === 'water')) continue; /* needWet: only layouts with a real water band (tools/wet_check.mjs) */   // layout: 'classic' (notched square) | 'crossing' | 'archipelago' | 'mix' (labs/mapbuilder/layout2.js)
    const mr = mulberry(seed * 31 + Math.floor(a / 4) * 7 + 5), wantCliff = mr() < mix.cliff, wantSlope = mr() < mix.slope;   // the type of map is drawn once per layout (every 4 attempts), the relief and the acceptance follow it
    const rsv = overlayMaps && features?.length ? reserveWindow(lay, features[0], mulberry(seed * 313 + a * 7 + 5)) : null;   // layout reservation: one stamp window as one plateau at the stamp's level
    let rel = generateRelief(lay, rsv ? ovIndex : index, { reserve: rsv, seed: seed * 977 + a, cliffP: wantCliff ? 0.6 : 0, rampP: wantSlope ? (mix.rampP ?? 1) : 0, rampPref: mix.rampPref ?? 0.6 }); if (!rel.ok) { if (rel.flat && NOFLATRELIEF && a < attempts - 1) { reliefFails++; continue; }   /* NOFLATRELIEF (proposal, default OFF): generateRelief's last-resort FLAT relief (no plateau plan was realisable for this layout) is not a soft accept while attempts remain: the next layout gets a chance */
      if (rel.level && rel.realisable >= 0.9 && rel.M?.directedOk) reliefSoft++; else { reliefFails++; continue; } }   // out-of-band but realisable relief (a family with a thin step graph, family 37: no relief ever lands inside every ROM band): kept as the best effort, the acceptance below then reports the violation
    if (globalThis.process?.env?.FLATDBG) { const lv = new Set(); for (let i = 0; i < rel.level.length; i++) if (lay.cells[i].play) lv.add(rel.level[i]); console.error('  relief a=' + a, 'ok', rel.ok, 'realisable', rel.realisable?.toFixed?.(2), 'levels', [...lv].join(','), 'regions', Math.max(...rel.region) + 1, 'wantCliff', wantCliff, 'wantSlope', wantSlope, 'layout regions/plateaus', lay.plateaus ?? '-'); }
    // water stamp: the stamp's cells take their own tiles' levels and kinds (a source pool is only realisable as painted), and so does the ring around it, so the CSP meets the pool's tiles at their own level
    const W0 = lay.W, H0 = lay.H; let pre = null; if (stampPick) { const { x0, y0 } = lay.stamp; pre = []; const lvAt = new Map(); for (const [t, ci, cj] of stampPick.tiles) { const c = (y0 + cj) * W0 + x0 + ci; pre.push([c, t.id]); if (!lay.cells[c].play) continue; const lv = Math.round(t.h9[0][0] / U); rel.level[c] = lv; rel.kind[c] = t.terrain[0] === WATER ? 'water' : 'flat'; rel.rampKey[c] = ''; lvAt.set(c, lv); }
      const EDGE = { '1,0': 5, '-1,0': 3, '0,1': 7, '0,-1': 1 }; const tileAt = new Map(stampPick.tiles.filter(([, ci, cj]) => lay.cells[(y0 + cj) * W0 + x0 + ci].play).map(([t, ci, cj]) => [(y0 + cj) * W0 + x0 + ci, t]));   // the ring outside the stamp takes the height of the border tile's facing edge (its source neighbour stood at that height)
      for (const [c, t] of tileAt) { const x = c % W0, y = (c - x) / W0; for (const [dx, dy] of NB4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W0 || ny >= H0) continue; const n = ny * W0 + nx; if (!tileAt.has(n) && lay.cells[n].play) { rel.level[n] = Math.round(t.h9[0][EDGE[dx + ',' + dy]] / U); rel.kind[n] = 'flat'; rel.rampKey[n] = ''; } } } }
    // feature-first hook (feature.js): the stamps claim cells of the plan before the quilt and the solve; the relief already has their level there (placement requires it)
    const featsReq = sCur && a < STRUCT_TRIES2 ? [...(features || []), structRingOn() ? { ...sCur, levelPath: (x, y) => levelPathOf(sIndex(), x, y), maxRing: 3 } : sCur] : features; sUsed = !!(sCur && a < STRUCT_TRIES2); if (sUsed) sDbg.att = (sDbg.att || 0) + 1; let feats = []; if (featsReq?.length) { const fr = mulberry(seed * 4099 + a * 31 + 9), taken = new Set((pre || []).map(([c]) => c)), fp = placeFeatures(lay, rel, featsReq, fr, taken, (cur, g, l) => retargetRegion(lay, cur, ovIndex, g, l)); feats = fp.placed; rel = fp.rel; if (featsReq.some(q => ((q.required ?? true) || a < (q.requiredAttempts || 0)) && !feats.some(f => f.kind === q.kind))) { featureFails++; continue; } if (feats.length) pre = [...(pre || []), ...feats.flatMap(f => f.pre)]; }
    // plateau grounds: the family's main ground on most plateaus, the second on the rest (ROM: one dominant ground, patches)
    const rnd = mulberry(seed * 7919 + a * 104729), { W, H } = lay, k = Math.max(...rel.region) + 1, rsize = new Array(k).fill(0); for (const r of rel.region) if (r >= 0) rsize[r]++; const rs = rsize.map(n => (n > 0.2 * W * H || rnd() < 0.6 || surfaces.length < 2 ? surfaces[0] : surfaces[1])), surf = rel.region.map(r => (r >= 0 ? rs[r] : null));
    const pool = borrow ? borrowPool(ctx, borrow, rel, lay, rnd, borrowOnly ? { only: borrowOnly } : {}) : ctx; let r = null;
    if (feats.length) { const at = base._at ||= new Map([...base.tileById.values()].map(t => [`${t.map}:${t.cx},${t.cy}`, t])); for (const f of feats) for (const [, id] of f.pre) { const t = base.tileById.get(id) || (f.kind === 'structure' ? base.T(id) : null); if (!t) continue; pool.tileById.set(id, t); if (t.xf) { if (pool._fit) addFitTiles(pool._fit, [t]); continue; } for (const [dx, dy] of [[0, 0], ...NB4]) { const u = at.get(`${t.map}:${t.cx + dx},${t.cy + dy}`); if (u && isPlay(u) && !banned(u) && !pool.tileById.has(u.id)) pool.tileById.set(u.id, u); } } }   // the stamp's tiles and their source neighbours are in the pool, so its borders have partners
    if (structRingOn() && feats.some(f => f.kind === 'structure' && f.ringCells)) for (const t of base.tileById.values()) if (t.map === sCur.arena && isPlay(t) && !banned(t) && !pool.tileById.has(t.id)) pool.tileById.set(t.id, t);   // ramp ring: the chunk's own arena ground continues around it
    if (overlayMaps) for (const t of base.tileById.values()) if (overlayMaps.has(t.map) && isPlay(t) && !banned(t) && !pool.tileById.has(t.id)) pool.tileById.set(t.id, t);   // the overlay's own ground continues around its stamps
    if ((structRingOn() || structShiftOn()) && feats.length && pool._fit) addFitTiles(pool._fit, [...pool.tileById.values()].filter(t => t[pool._fit.key] === undefined));   // ramp / source ring: every pool tile the stamp brought (its ring, the arena ground) is a fit candidate
    if (structPick && pre && pool._fit) addFitTiles(pool._fit, structPick.tiles.map(([t]) => t).filter(t => t.xf));
    if (stampPick && pre) { const at = base._at ||= new Map([...base.tileById.values()].map(t => [`${t.map}:${t.cx},${t.cy}`, t])); for (const [, id] of pre) { const t = base.T(id); if (!t) continue; if (t.xf && !pool.tileById.has(id)) pool.tileById.set(id, t); for (const [dx, dy] of NB4) { const u = at.get(`${t.map}:${t.cx + dx},${t.cy + dy}`); if (u && isPlay(u) && !banned(u) && !pool.tileById.has(u.id)) pool.tileById.set(u.id, u); } } }   // the water stamp's source neighbours are in the pool too (route probe: a stamp whose border had no partner failed every solve of a 14x14 board)
    let qb = null; if (patches && solveFails < QUILT_TRIES) { qb = quiltBoard(base, base, lay, rel, rnd, { look: lookOf(ctx, true), pre }); for (const id of qb.board) if (id && !pool.tileById.has(id)) pool.tileById.set(id, base.T(id)); }
    else if (feats.length) { qb = { board: new Array(W * H).fill(null), covered: 0, patches: [] }; for (const [c, id] of pre) { qb.board[c] = id; if (!pool.tileById.has(id)) pool.tileById.set(id, base.T(id)); } }
    for (let rep = 0; rep <= repairs; rep++) {
      let lk = qb ? qb.board.slice() : null, pl = qb ? qb.patches.slice() : [], unlocks = 0;   // a gap the CSP cannot close: the patches around it are given back to the solver (up to 10 times)
      for (;;) {   // retry below: when the role-matched rim cannot close (a family with few corner / edge tiles: 37) the solve is repeated once with any void tile on the rim
        r = solveLayout(pool, lay, rel, rnd, { flatStep, surf, seam, cohesion, levelCost: levelCost * (a >= 12 ? 4 : a >= 4 ? 2 : 1), locked: lk, repeatPenalty, soft: !hard, maxTries: 10, nodeCap: 600, poolCap: POOL_CAP });   if (r.fail && /arc consistency/.test(r.fail)) { const r2 = solveLayout(pool, lay, rel, rnd, { flatStep, rimWide: true, surf, seam, cohesion, levelCost: levelCost * (a >= 12 ? 4 : a >= 4 ? 2 : 1), locked: lk, repeatPenalty, soft: !hard, maxTries: 10, nodeCap: 600, poolCap: POOL_CAP }); if (!r2.fail) { r = r2; rimWides++; } } tries += r.tries || 0; if (!r.fail || !lk || !r.stuck || unlocks >= Math.max(14, Math.round(14 * W * H / 121))) break;
        const [sx, sy] = r.stuck, hit = pl.filter(([x0, y0, w, h]) => sx >= x0 - 1 && sx <= x0 + w && sy >= y0 - 1 && sy <= y0 + h).sort((p, q) => p[2] * p[3] - q[2] * q[3]).slice(0, +(globalThis.process?.env?.UNLOCKN || 1)); if (!hit.length) break;   // the smallest patch next to the stuck cell goes back to the solver first
        for (const [x0, y0, w, h] of hit) { for (let j = y0; j < y0 + h; j++) for (let k = x0; k < x0 + w; k++) lk[j * W + k] = null; pl.splice(pl.findIndex(p => p[0] === x0 && p[1] === y0), 1); unlocks++; }
      }
      if (qb) { qb.locked = lk; qb.patches = pl; qb.covered = lk.filter(Boolean).length; } if (!r.fail) break;
      const nr = rep < repairs && r.stuck ? repairRelief(lay, rel, index, r.stuck[1] * W + r.stuck[0], rnd) : null; if (!nr) break; rel = nr; repaired++;
    }
    if (globalThis.process?.env?.STRUCTDBG3 && feats.some(q => q.kind === 'structure')) console.error('STRUCT attempt ' + a + ': ' + (r.fail ? 'SOLVE FAIL ' + r.fail : 'solved'));   // debug only
    if (r.fail) { solveFails++; if (globalThis.process?.env?.FLATDBG) console.error('  solve fail a=' + a, r.fail, JSON.stringify(r.stuck), JSON.stringify(r.dbg || null).slice(0, 300)); if (structPick && globalThis.process?.env?.STRUCTDBG) console.error('structure solve fail', structPick.name, JSON.stringify(r.stuck), r.fail); if (structPick && ++stampFails >= 2) structDropped = true; else if (stampPick && !structPick && ++stampFails >= 3) { waterPatch = false; wpDropped = true; }   /* the pond's border has no partner in this donor set: three failed solves with it and the rest of the attempts go dry (labelled wpDropped) */ { const si = r.stuck ? r.stuck[1] * W + r.stuck[0] : -1; last = { fail: r.fail, stuck: r.stuck, dbg: r.dbg, why: si >= 0 ? { wet: lay.cells.some(c => c.role === 'water'), play: lay.cells[si].play, kind: rel.kind[si], level: rel.level[si] } : null }; } continue; } solves++;
    if (patches) repairRing(base, lookOf(ctx, false, 1.6), r.board, W, H, lay, rel, rnd);
    breakRuns(base, lookOf(ctx, false, 1.6), r.board, W, H, lay, rel, rnd);
    const starts = { a: lay.zones[0].map(i => idx2xy(i, W)), b: lay.zones[1].map(i => idx2xy(i, W)) }, M = measure(((L0) => { if (LOCALCHANGE) L0.localChange = true; return L0; })(boardToMeasure(pool, r.board, W, H, lay.zones, toneOf))), v = validate(pool, r.board, W, H, starts);
    if (feats.length) { const pr = checkFeatures(lay, r.board, feats, id => pool.T(id) || base.T(id), featsReq); if (pr.length) { featureRejects++; last = { fail: 'feature check: ' + pr[0] }; continue; } }
    const structInfo = (() => { const f = feats.find(q => q.kind === 'structure'); return f ? { name: f.stamp.name, kind: f.stamp.structKind, variant: f.stamp.variant, k: f.stamp.k || 0, x: f.x0, y: f.y0, w: f.stamp.w, h: f.stamp.h } : null; })();
    if (structInfo && sDbg) { sDbg.solved = (sDbg.solved || 0) + 1; if (M.directedOk) sDbg.walkable = (sDbg.walkable || 0) + 1; }   // counters for tools/struct_sweep.mjs
    last = { structure: structInfo, features: feats.map(f => ({ kind: f.kind, name: f.stamp.name, terrain: f.stamp.terrain, x: f.x0, y: f.y0, w: f.stamp.w, h: f.stamp.h, level: f.stamp.level })), patchList: qb?.patches, patchCover: qb ? qb.covered : 0, board: r.board, starts, v, M, layout: lay, relief: rel, borrowed: pool.borrowed || 0, poolSize: pool.tileById.size, pool };
    if (LOCALCHANGE && M.changeLocal !== null && M.changeLocal !== undefined) { M.changeFracGlobal = M.changeFrac; M.changeFrac = M.changeLocal; }   // the acceptance band then judges the median window
    if (M.directedOk && M.lanes >= Math.min(lay.lanes, 5)) {   // DIRECTED walkability (2026-12-07): both zones reach each other and no cell is a one-way trap (measure.js directedOk)
   // best effort: how far outside the acceptance the map is (0 = accepted); the least-violating solved map is returned when no attempt is accepted
      const parts = {}; let viol = (M.cliffFrac > 0) === wantCliff ? 0 : (parts.cliffType = 0.3); for (const [key, [lo, hi]] of Object.entries(acceptBands(lay))) { const x = M[key]; if (x !== undefined && (x < lo || x > hi)) { const d = (x < lo ? lo - x : x - hi) / Math.max(1e-6, hi - lo); parts[key] = +d.toFixed(2); viol += d; } }
      const add = (k, d) => { if (d > 0) { parts[k] = +d.toFixed(2); viol += d; } }; add('rimRidge', (M.rimRidge || 0) / 5); add('uniqueTileFrac', Math.max(0, 0.754 - M.uniqueTileFrac) / 0.2); add('topTileShare', Math.max(0, M.topTileShare - 0.123) / 0.1); if (M.hardFrac !== undefined) { add('hardFrac', Math.max(0, M.hardFrac - 0.311) / 0.3); add('hardRunMax', Math.max(0, M.hardRunMax - 5) / 3); add('hardIslands', Math.max(0, M.hardIslands - 3) / 3); }
      if (minOwn) { const pc = lay.cells.map((c, i) => (c.play ? r.board[(i - i % W) / W][i % W] : null)).filter(Boolean); last.ownShare = pc.length ? pc.filter(id => ctx.tileById.has(baseId(id))).length / pc.length : 1; add('ownShare', Math.max(0, minOwn - last.ownShare) / 0.1); }
      last.violParts = parts;
      if (globalThis.process?.env?.FLATDBG) { const h = {}; for (let i = 0; i < W * H; i++) if (lay.cells[i].play) h[rel.level[i]] = (h[rel.level[i]] || 0) + 1; console.error('attempt', a, 'relief levels', JSON.stringify(h), 'kinds', JSON.stringify(rel.kind.reduce((m, k, i) => (lay.cells[i].play && (m[k] = (m[k] || 0) + 1), m), {})), '| board hLevels', M.hLevels, 'dominant', M.dominantLevelFrac, 'viol', +viol.toFixed(2), JSON.stringify(parts)); }
      // NEAR_PREFER_USABLE (proposal, default OFF): the least-violating board is usually a FLAT one (fewest relief violations), which nearUsable then rejects as degenerate, so the whole step is wasted although a usable near board was among the attempts. When on, a board that passes the degenerate conditions of nearUsable ranks ahead of one that does not (the conditions themselves are unchanged).
      const rank = nearRank(viol, M); if (!near || rank < near.rank) near = { viol, rank, g: last };
    }
    const inBand = Object.entries(acceptBands(lay)).every(([key, [lo, hi]]) => { const x = M[key]; return x === undefined || (x >= lo && x <= hi); });
    if (inBand && (!minOwn || last.ownShare >= minOwn) && (M.hardFrac === undefined || (M.hardFrac <= 0.311 && M.hardRunMax <= 5 && M.hardIslands <= 3)) && !M.rimRidge && M.uniqueTileFrac >= 0.754 && M.topTileShare <= 0.123 && (M.cliffFrac > 0) === wantCliff && M.connected && M.deadCells === 0 && M.lanes >= Math.min(lay.lanes, 5)) {
      // props: half of the maps stay clean (R13 p10 = 0), the others get one stamp or two in a clump
      const pr = mulberry(seed * 53 + a * 17 + 3); let props = 0; if (withProps) { props = dressProps(base, r.board, lay, starts, pr, pr() < 0.5 ? 0 : 1 + (pr() < 0.4 ? 1 : 0), Math.min(lay.lanes, 5), feats.flatMap(f => f.cells)); if (props) { last.M = measure(boardToMeasure(base, r.board, W, H, lay.zones, toneOf)); last.v = validate(base, r.board, W, H, starts); last.pool = base; } }
      return { props, structure: structPick ? { name: structPick.name, k: structPick.k || 0, corner: structPick.corner } : structInfo, ok: true, timedOut, wpDropped: !!wpDropped, quiltDropped: !!patches && solveFails >= QUILT_TRIES, layoutTooSmall: !!layoutTooSmall, layoutFails, stampSkips, acceptRejects, featureFails, featureRejects, rimWides, reliefSoft, attempt: a + 1, solves, tries, reliefFails, solveFails, repaired, ms: Date.now() - t0, ...last, W, H, seed, opts: { size, seam, cohesion } };
    }
  }
  return { ok: false, timedOut, wpDropped: !!wpDropped, quiltDropped: !!patches && solveFails >= QUILT_TRIES, layoutTooSmall: !!layoutTooSmall, layoutFails, stampSkips, acceptRejects, featureFails, featureRejects, near: !!near, violation: near ? +near.viol.toFixed(2) : null, attempts, solves, tries, reliefFails, solveFails, repaired, ms: Date.now() - t0, ...(near ? near.g : last || {}), W: Array.isArray(size) ? size[0] : size, H: Array.isArray(size) ? size[1] : size, seed, opts: { size, seam, cohesion } };
}

/** STEP 8, RERANKER: `candidates` (8..24) maps from sub-seeds of `seed`, each scored by the rule scorer (score.js, data/design/map_rules.json `rules`); the best valid one is returned with the list of candidate totals.
 *  Only maps that passed generateMap's own acceptance (ok) compete; when none does, the best-scored of the rest is returned (ok false). `pick(g, total)` may add a term (the sheet adds the colour seam). */
export function generateBest(ctx, rules, { candidates = 8, seed = 1, pick = null, ...opts } = {}) {
  let best = null; const totals = [];
  for (let k = 0; k < candidates; k++) {
    const g = generateMap(ctx, { ...opts, seed: seed * 1009 + k }); if (!g.board || !g.M) continue;
    const sc = score(g.M, rules), total = sc.total + (pick ? pick(g, sc) : 0); totals.push(+total.toFixed(3)); g.score = sc; g.total = total;
    if (!best || (g.ok && !best.ok) || (g.ok === best.ok && total > best.total)) best = g;
  }
  return best ? { ...best, candidates: totals, seed } : { ok: false, candidates: totals, seed };
}

/** ROBUST generation (route lab / map list): one call that always tries to give a map within a hard time cap. `chain` = the donor sets to try in order (e.g. [primary + secondary, all families]): a stage that finds no map
 *  (no accepted and no best-effort board) or runs out of its slice hands over to the next one. Stage 0 keeps the mix (primary + secondary donors); the last stage is the filler (every family, but the lenders still have to look like the primary,
 *  lookOf). Returns the generateMap result plus { stage (index used), fell (stage > 0), stages: [{ ms, ok, board, timedOut, wpDropped }], ms, capped (the whole cap ran out) }. `attempts` per stage: first 16, later 24 (the old 80 only repeated the same failure).
 *  budgetMs: hard cap for the whole call (default 9000). */
/** ACCEPTANCE GATE for a best-effort (near) map (user bug 2026-12-05, seed 377576: a place 4 boss board with violation 9.26, 36 distinct tiles in 169 cells, was returned and shown): an ok map always passes; a near one only when it is close to the acceptance
 *  (violation <= NEAR_MAX_VIOL) AND not degenerate: tile variety (uniqueTileFrac >= 0.4, no tile over 20 % of the playable cells) and some relief (at least 2 height levels, the dominant level under 95 % of the cells). Design choice, not ROM. */
export let NEAR_PREFER_USABLE = !!globalThis.process?.env?.GEN_NEARPREF; export const setNearPrefer = v => { NEAR_PREFER_USABLE = !!v; };
export let NOFLATRELIEF = !!globalThis.process?.env?.GEN_NOFLATRELIEF; export const setNoFlatRelief = v => { NOFLATRELIEF = !!v; };   // proposal, default OFF: see the flat-relief check in generateMap
export const NEAR_MAX_VIOL = 2.5, NEAR_MIN_UNIQUE = 0.4, NEAR_MAX_TOP = 0.2, NEAR_MAX_DOMINANT = 0.95;
/** Rank of a best-effort board in the near slot (lower wins): its violation, plus 100 when NEAR_PREFER_USABLE is on and the board is degenerate (nearUsable false). Flag OFF: the violation alone (unchanged behaviour). */
export const nearRank = (viol, M) => NEAR_PREFER_USABLE ? viol + (nearUsable({ board: 1, M, violation: viol }) ? 0 : 100) : viol;
/** Which near-acceptance conditions a board fails (profiling; same tests as nearUsable). */
export const nearWhy = g => { if (!g || !g.board) return ['no board']; if (g.ok) return []; const M = g.M, w = []; if (!M || g.source) return ['no metrics']; if ((g.violation ?? 99) > NEAR_MAX_VIOL) w.push('violation ' + g.violation); if (M.uniqueTileFrac < NEAR_MIN_UNIQUE) w.push('unique ' + M.uniqueTileFrac?.toFixed?.(2)); if (M.topTileShare > NEAR_MAX_TOP) w.push('topTile ' + M.topTileShare?.toFixed?.(2)); if ((M.hLevels ?? 2) < 2) w.push('hLevels'); if ((M.dominantLevelFrac ?? 0) > NEAR_MAX_DOMINANT) w.push('dominant ' + M.dominantLevelFrac?.toFixed?.(3) + ' levels ' + M.hLevels); if (M.rimRidge) w.push('rimRidge'); return w; };
export const nearUsable = g => { if (!g || !g.board) return false; if (g.ok) return true; const M = g.M; if (!M || g.source) return false; return (g.violation ?? 99) <= NEAR_MAX_VIOL && M.uniqueTileFrac >= NEAR_MIN_UNIQUE && M.topTileShare <= NEAR_MAX_TOP && (M.hLevels ?? 2) >= 2 && (M.dominantLevelFrac ?? 0) <= NEAR_MAX_DOMINANT && !M.rimRidge; };
export function generateRobust(ctx, opts = {}, { chain = [null], budgetMs = 9000, attempts = [80], sourceFallback = true } = {}) {
  const t0 = Date.now(), stages = []; let best = null;
  for (let k = 0; k < chain.length; k++) {
    const left = budgetMs - (Date.now() - t0); if (left < 300 && best) break;
    const share = k === chain.length - 1 ? left : Math.max(1500, left * 0.55);
    const g = generateMap(ctx, { ...opts, borrow: chain[k], attempts: attempts[Math.min(k, attempts.length - 1)] ?? 24, budgetMs: Math.max(800, share) });
    stages.push({ ms: g.ms, ok: !!g.ok, board: !!g.board, timedOut: g.timedOut, wpDropped: g.wpDropped, solveFails: g.solveFails, reliefFails: g.reliefFails, attempts: g.attempts, featureFails: g.featureFails, featureRejects: g.featureRejects, acceptRejects: g.acceptRejects });
    if (g.board && (!best || (g.ok && !best.ok) || (g.ok === best.ok && (g.violation ?? 0) < (best.violation ?? 0)))) best = { ...g, stage: k };
    if (g.ok) break; if (g.board && g.near && nearUsable(g)) break;   // a USABLE best-effort board is a map: keep it; a degenerate one (nearUsable) hands over to the next donor set
  }
  if (!best && sourceFallback) { const sf = sourceArena(ctx, opts); if (sf) { best = { ...sf, stage: chain.length }; stages.push({ ms: 0, ok: false, board: true, source: sf.sourceMap }); } }
  const ms = Date.now() - t0; return best ? { ...best, fell: best.stage > 0, stages, ms, capped: ms >= budgetMs } : { ok: false, board: null, fail: stages.map(s => s.timedOut ? 'time cap' : s.reliefFails >= (s.attempts || 1) * 0.5 ? 'relief' : 'tile solve').join(' / '), stage: -1, fell: chain.length > 1, stages, ms, capped: ms >= budgetMs, W: Array.isArray(opts.size) ? opts.size[0] : opts.size, H: Array.isArray(opts.size) ? opts.size[1] : opts.size };
}

/** FALLBACK LADDER (user bug 2026-12-05: a three-way recipe hit the time cap and fell back to a source arena the user had excluded). steps = [{ label, ctx, opts, chain }] from the full recipe to the simplest one; each step gets a share of the budget
 *  (`shares` of budgetMs, never more than what is left) and the first step that yields a board wins (an ok board, or a near one, as generateRobust). Only when every step failed does a SOURCE ARENA come in: `allow(mapId)` limits it to the arenas the node's tier may use
 *  (never an excluded / ignored / never-fight one); none allowed -> no board at all (the caller reports it), never an excluded arena. Returns the board plus { ladderStep, ladderLabel, tried: [{label, ms, board, timedOut}] }. Design choice, not ROM. */
export function generateLadder(steps, { budgetMs = 9000, shares = [0.45, 0.25, 0.18, 0.12], allow = null, strictNear = true } = {}) {
  const t0 = Date.now(), tried = []; let bestNear = null;
  for (let i = 0; i < steps.length; i++) {
    const left = budgetMs - (Date.now() - t0); if (left < 400 && i < steps.length - 1) { tried.push({ label: steps[i].label, skipped: true }); continue; }
    const last = i === steps.length - 1, b = last ? Math.max(left, 800) : Math.min(left, Math.max(1200, budgetMs * (shares[Math.min(i, shares.length - 1)] ?? 0.12))), g = generateRobust(steps[i].ctx, steps[i].opts, { chain: steps[i].chain, budgetMs: b, sourceFallback: false });
    tried.push({ label: steps[i].label, ms: g.ms, board: !!g.board, ok: !!g.ok, near: !!g.near, viol: g.violation, usable: nearUsable(g), why: nearWhy(g), vp: g.violParts || null, timedOut: !!g.capped, stages: (g.stages || []).map(q => [q.ms, q.ok ? 1 : 0, q.board ? 1 : 0, q.timedOut ? 1 : 0, q.solveFails, q.reliefFails, q.attempts, q.featureFails, q.featureRejects, q.acceptRejects]) });
    if (g.board && !nearUsable(g) && (!bestNear || (g.violation ?? 99) < (bestNear.violation ?? 99))) bestNear = { ...g, ladderStep: i, ladderLabel: steps[i].label };
    if (nearUsable(g)) return { ...g, ladderStep: i, ladderLabel: steps[i].label, tried, ms: Date.now() - t0, capped: Date.now() - t0 >= budgetMs };
  }
  for (const k of [0, steps.length - 1]) { const sf = sourceArena(steps[k].ctx, steps[k].opts, allow) || (steps[k].chain || []).filter(Boolean).map(c => sourceArena(c, steps[k].opts, allow)).find(Boolean); if (sf) return { ...sf, ladderStep: steps.length, ladderLabel: 'source arena ' + sf.sourceMap, tried, fell: true, ms: Date.now() - t0, capped: true }; }
  if (bestNear && !strictNear) return { ...bestNear, tried, degenerate: true, ms: Date.now() - t0, capped: true };   // regular nodes only: the least-bad degenerate board beats no board; a boss node (strictNear) never gets one
  return { ok: false, board: null, fail: 'every ladder step failed and no allowed source arena fits', ladderStep: -1, tried, ms: Date.now() - t0, capped: true, W: Array.isArray(steps[0].opts.size) ? steps[0].opts.size[0] : steps[0].opts.size, H: Array.isArray(steps[0].opts.size) ? steps[0].opts.size[1] : steps[0].opts.size };
}

/** LAST RESORT (clearly labelled `source` in the result, never ok): no generated map came out of any donor set, so the family's own ROM arena that is closest to the asked board size is used whole (its tile ids, no new junctions), with start zones
 *  picked by the generator's own rule and the same validation. A real arena is always solvable, so a route never has a "no map" board; the lab shows it as "source arena fallback". Design choice, not ROM (the arena stays the ROM's own tile arrangement). */
export function sourceArena(ctx, { seed = 1, size = 11 } = {}, allow = null) {
  const want = Array.isArray(size) ? Math.max(...size) : size, cands = Object.entries(ctx.tmaps || {}).map(([m, tm]) => ({ m, w: tm.meta.w, h: tm.meta.h, tm })).filter(a => !IGNORED_SRC.has(a.m) && (!allow || allow(a.m))).sort((a, b) => Math.abs(Math.max(a.w, a.h) - want) - Math.abs(Math.max(b.w, b.h) - want) || a.m.localeCompare(b.m));
  for (const a of cands) { const by = new Map(a.tm.meta.tiles.map(t => [`${t.cx},${t.cy}`, t.id])), board = Array.from({ length: a.h }, (_, y) => Array.from({ length: a.w }, (_, x) => by.get(`${x},${y}`) || null)); if (board.flat().some(v => !v)) continue;
    const rnd = mulberry(seed * 131 + 7), starts = pickStarts(ctx, board, a.w, a.h, rnd); if (!starts) continue; const v = validate(ctx, board, a.w, a.h, starts), idx = ([x, y]) => y * a.w + x, play = board.flat().map(id => { const t = ctx.T(id); return !!t && isPlay(t); });
    return { ok: false, near: true, source: true, sourceMap: a.m, board, W: a.w, H: a.h, starts, v, violation: 9, seed, layout: { play, zones: [starts.a.map(idx), starts.b.map(idx)], W: a.w, H: a.h }, ms: 0 }; }
  return null;
}
const IGNORED_SRC = new Set(['15_00', '15_01', '30_01', '30_02', '31_01', '31_02', '31_03', '31_04', '39_01']);   // never a fight arena (arenapick NEVER_FIGHT): not even as the last resort
