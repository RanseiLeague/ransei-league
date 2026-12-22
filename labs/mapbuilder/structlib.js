// STRUCTURE LIBRARY (design choice, not ROM). Pure, no DOM / fs, no generator behaviour: it only turns the user's two data files into placeable variants.
//   data/design/map_structure_chunks.json  (chunk boxes + optional cell masks in the source arena's cell coordinates, status 'good')
//   data/design/map_structure_rules.json   (per kind: themes, where, ring flat | ramp | source, ringLevels, minBoard, max, rate, off)
// A VARIANT = one approved chunk of one arena, cut from the tile table `base` (ctx.tileById): { id: 'arena#i', kind, arena, family, w, h, mask (rows of '1'/'0' or null), tiles: [[tile, i, j]] (MASKED cells only), nCells, rule }.
// An ORIENTATION = the variant turned by k = 0..7 (xf.js: 4 * mirror + quarter turns); its tiles are turned tiles ("map:cx,cy~k", xfResolve, never stored in the tile table), cells and mask turn with the block.
// Library calls never throw on missing data: a chunk whose arena is not in `base` or has a masked cell without a tile is DROPPED and counted in `dropped` (reason), so a theme set only gets what it can really build.
import { groupChunks, ruleOf } from './structrules.js';
import { inChunk } from './structchunks.js';
import { xfPos, xfResolve } from './xf.js';
import { offTile, chunkLevel } from './shifttile.js';
export const KINDS_FLAT = ['block structure', 'building', 'house', 'plant field', 'rice field'];   // step 2 (ring: flat, no lift): the kinds the placer may enable first
export const REQUIRES_OBJECTS = ['tall building with lift'];   // dropped from the library until the object step places the lifts (plan section 3)
const arenaIndex = base => { const k = '_structAt'; if (base[k]) return base[k]; const m = new Map(); for (const t of base.tileById.values()) { if (t.xf) continue; let a = m.get(t.map); if (!a) m.set(t.map, a = new Map()); a.set(t.cx + ',' + t.cy, t); } return (base[k] = m); };
/** All variants of the approved chunks that `base` can build. `rulesDoc.labels` is keyed by the display label; rules come from structrules.ruleOf (user values over the defaults).
 *  opts.themes: the board's theme ids (primary / secondary / overlay); omitted = every theme. opts.kinds: only these kind keys (lower-case labels). opts.withObjects: also keep kinds that need the object step (default false).
 *  -> { variants: [...], kinds: { key: { label, rule, variants } }, dropped: [{ id, why }] } */
export function structureLibrary(base, chunksDoc, rulesDoc, { themes = null, kinds = null, withObjects = false } = {}) {
  const groups = groupChunks(chunksDoc), at = arenaIndex(base), out = { variants: [], kinds: {}, dropped: [] }, have = themes ? new Set(themes) : null;
  const D = {}; for (const [label, r] of Object.entries(rulesDoc?.labels || {})) { const g = groups.find(x => x.label === label); if (g) D[g.key] = r; }
  for (const g of groups) {
    if (kinds && !kinds.includes(g.key)) continue; const rule = ruleOf(D, g);
    if (!withObjects && REQUIRES_OBJECTS.includes(g.key)) { for (const it of g.items) out.dropped.push({ id: it.id, why: 'needs the object step (lifts)' }); continue; }
    if (have && !rule.themes.some(t => have.has(t))) continue;
    const list = [];
    for (const it of g.items) {
      if (rule.off.includes(it.id)) { out.dropped.push({ id: it.id, why: 'off in the rules' }); continue; }
      const arena = at.get(it.arena); if (!arena) { out.dropped.push({ id: it.id, why: 'arena ' + it.arena + ' not in the tile table' }); continue; }
      const c = it.chunk, tiles = []; let bad = null;
      for (let j = 0; j < c.h && !bad; j++) for (let i = 0; i < c.w; i++) { if (!inChunk(c, c.x + i, c.y + j)) continue; const t = arena.get((c.x + i) + ',' + (c.y + j)); if (!t) { bad = `cell ${c.x + i},${c.y + j} has no tile`; break; } tiles.push([t, i, j]); }
      if (bad) { out.dropped.push({ id: it.id, why: bad }); continue; }
      list.push({ cx0: c.x, cy0: c.y, id: it.id, kind: g.key, label: g.label, arena: it.arena, family: it.family, w: c.w, h: c.h, mask: c.mask || null, tiles, nCells: tiles.length, rule });
    }
    if (list.length) { out.kinds[g.key] = { label: g.label, rule, variants: list }; out.variants.push(...list); }
  }
  return out;
}
// SOURCE RING (design choice, not ROM; user decision 2026-12-06, STRUCTURES_INTEGRATION_PLAN step 3): the chunk is locked TOGETHER with a one-cell ring of its own source arena tiles (8-neighbourhood of the mask, clipped to the arena, void / non-playable cells skipped) as ONE stamp,
// so the stamp's outer edge is real source ground at the chunk's own surroundings. Default OFF (GEN_STRUCT_SRCRING / setStructSrcRing).
export let SRCRING = !!globalThis.process?.env?.GEN_STRUCT_SRCRING; export const setStructSrcRing = on => { SRCRING = !!on; };
export function ringVariant(base, v) {
  if (v.cx0 === undefined) return null; const at = arenaIndex(base).get(v.arena); if (!at) return null;
  const inMask = new Set(v.tiles.map(([, i, j]) => i + ',' + j)), cells = new Map(v.tiles.map(([t, i, j]) => [i + ',' + j, t]));
  for (const [, i, j] of v.tiles) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj, k = a + ',' + b; if (inMask.has(k) || cells.has(k)) continue; const t = at.get((v.cx0 + a) + ',' + (v.cy0 + b)); if (!t || t.margin?.[0] || t.cls === 'empty' || t.terrain?.[0] === 26) continue; cells.set(k, t); }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const k of cells.keys()) { const [a, b] = k.split(',').map(Number); x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, a); y1 = Math.max(y1, b); }
  const tiles = [...cells].map(([k, t]) => { const [a, b] = k.split(',').map(Number); return [t, a - x0, b - y0]; }), w = x1 - x0 + 1, h = y1 - y0 + 1, grid = Array.from({ length: h }, () => Array(w).fill('0')); for (const [, i, j] of tiles) grid[j][i] = '1';
  return { ...v, id: v.id + '+ring', w, h, mask: grid.map(r => r.join('')), tiles, nCells: tiles.length, cx0: v.cx0 + x0, cy0: v.cy0 + y0 };
}
/** The variant turned by k (0..7): tiles become turned tiles, cells and mask turn with the block. k = 0 returns the variant itself. */
export function orient(base, v, k) {
  if (!k) return { ...v, k: 0 }; let W = v.w, H = v.h;
  const tiles = v.tiles.map(([t, i, j]) => { const tt = xfResolve(base.tileById, `${t.id}~${k}`); if (!tt) return null; const p = xfPos(k, i, j, v.w, v.h); W = p.W; H = p.H; return [tt, p.cx, p.cy]; });
  if (tiles.some(x => !x)) return null;
  const grid = Array.from({ length: H }, () => Array(W).fill('0')); for (const [, i, j] of tiles) grid[j][i] = '1';
  return { ...v, k, w: W, h: H, mask: grid.map(r => r.join('')), tiles, name: `${v.id} turn ${k}` };
}
/** Every orientation of every variant (the placer draws one). */
export function allOrientations(base, variants) { const r = []; for (const v of variants) for (let k = 0; k < 8; k++) { const o = orient(base, v, k); if (o) r.push(o); } return r; }

// ---- placement request (step 2, flat kinds) -------------------------------------------------------------------------------------------------------------------------------------
// A structure goes through the FEATURE-FIRST hook (feature.js placeFeatures): its masked cells are locked before the quilt and the solve, the plateau under it is retargeted to the chunk's outer level, so a flat-ring kind
// gets exactly the "flat ring at the chunk's edge height" of the rules file. Switch OFF by default: boards are byte-identical to before unless setStructureLib(true) AND the data are set.
import { outerLevel } from './feature.js';
import { mulberry } from './gen.js';
let ON = !!globalThis.process?.env?.GEN_STRUCTLIB, DATA = null;
export const setStructureLib = on => { ON = !!on; };
export let RELAX = !!globalThis.process?.env?.GEN_STRUCT_RELAX; export const setStructRelax = on => { RELAX = !!on; };   // relaxed border rule (feature.js outerLevel relax), default OFF
export const structureLibOn = () => ON && !!DATA;
export const structRingOn = () => RING;
/** The two data files (map_structure_chunks.json, map_structure_rules.json); the worker / tools set them at init. */
export const setStructureData = (chunksDoc, rulesDoc) => { DATA = chunksDoc && rulesDoc ? { chunksDoc, rulesDoc } : null; };
export const STRUCT_RATE = +(globalThis.process?.env?.GEN_STRUCT_RATE || 0.25), STRUCT_TRIES = 12, RATE_WEIGHT = { rare: 0.5, normal: 1, common: 2 }, FLAT_ONLY = true;   // ~1 board in 4 (design choice, same rate as the stage-3 plan); the first STRUCT_TRIES attempts must place it, later ones regenerate without it
// RAMP RING (design choice, not ROM; user decision 2026-12-06): a chunk whose border is not one flat level is still placeable: the plateau takes the MODE of its border tiles' facing-edge levels,
// the ring cells beside it are filled by the solver with the donor / source tiles that fit the border (gap domain of solveLayout), and the plain is reached by the donor step / ramp chains. Accepted when the border's level spread is <= `spread` (default OFF).
export let RING = !!globalThis.process?.env?.GEN_STRUCT_RING; export const setStructRing = on => { RING = !!on; };
export const RING_SPREAD = +(globalThis.process?.env?.GEN_STRUCT_RING_SPREAD || 0);   // extra border spread (levels) accepted by the ramp ring beyond the kind's ringLevels (experiment knob)
const SIDE_I = { N: 1, S: 7, W: 3, E: 5 };
export function ringLevelOf(base, grid, spread) {
  const h = grid.length, w = grid[0].length, lvs = []; let lo = Infinity, hi = -Infinity;
  for (const [side, cells] of [['N', grid[0]], ['S', grid[h - 1]], ['W', grid.map(r => r[0])], ['E', grid.map(r => r[w - 1])]]) for (const id of cells) { if (!id) continue; const t = base.T(id), e = (t.meshEdge[side] || []).filter(v => v !== null); if (!e.length) continue; lo = Math.min(lo, ...e); hi = Math.max(hi, ...e); lvs.push(Math.round(t.h9[0][SIDE_I[side]] / 25)); }
  if (!lvs.length || (hi - lo) / 50 > spread) return null;
  const cnt = new Map(); for (const v of lvs) cnt.set(v, (cnt.get(v) || 0) + 1); let best = null; for (const [v, n] of cnt) if (best === null || n > cnt.get(best) || (n === cnt.get(best) && v < best)) best = v; return best;
}
/** A feature.js stamp of an oriented variant: { kind, name, terrain, w, h, level, tiles: [[id | null]] } or null when its outer border is not one flat level (the flat ring needs it). */
export function stampOf(base, o, ringMode = RING) {
  const grid = Array.from({ length: o.h }, () => Array(o.w).fill(null)); for (const [t, i, j] of o.tiles) grid[j][i] = t.id;
  let level = outerLevel(base, grid, 1, RELAX); if (level === null && ringMode) level = ringLevelOf(base, grid, Math.max(o.rule?.ringLevels ?? 1, RING_SPREAD)); if (level === null) return null;
  return { kind: 'structure', name: o.name || o.id, terrain: o.tiles[0][0].terrain[0], w: o.w, h: o.h, level, tiles: grid, structKind: o.kind, variant: o.id, k: o.k || 0 };
}
/** The feature request of one board, or null: draws (seeded) whether this board carries a structure (STRUCT_RATE), which kind (rate weights, board size >= minBoard, the board's themes, flat kinds only while FLAT_ONLY), which variant,
 *  and offers all 8 orientations of it to the placer. size = [W, H]. */
export function structureRequest(base, { themes, size, seed, family = null, salt = 0, avoid = null }) {
  if (!structureLibOn()) return null; family = family ?? themes.find(t => /^\d+$/.test(t)) ?? null; const [W, H] = Array.isArray(size) ? size : [size, size], m = Math.min(W, H); let rnd = mulberry(seed * 61 + 5);
  if (rnd() >= STRUCT_RATE && !globalThis.process?.env?.GEN_STRUCT_FORCE) return null;
  if (salt) rnd = mulberry(seed * 61 + 5 + salt * 104729);   // RETRY (GEN_STRUCT_RETRY): the request draw above is the board's own and never changes; salt > 0 draws another kind / variant from a separate stream
  const lib = structureLibrary(base, DATA.chunksDoc, DATA.rulesDoc, { themes, kinds: FLAT_ONLY && !SHIFT ? KINDS_FLAT : null }), kinds = Object.entries(lib.kinds).map(([key, k]) => k.key === undefined ? { ...k, key } : k).filter(k => m >= k.rule.minBoard && (k.rule.ring === 'flat' || RING || (SHIFT && !SHIFT_OFF.includes(k.key))) && !k.rule.off.includes('*'));
  if (!kinds.length) return null;
  const wts = kinds.map(k => RATE_WEIGHT[k.rule.rate] ?? 1), tot = wts.reduce((a, b) => a + b, 0); let r = rnd() * tot, ki = 0; while (ki < kinds.length - 1 && (r -= wts[ki]) >= 0) ki++;
  const FORCE = globalThis.process?.env?.GEN_STRUCT_FORCE; if (FORCE) { const fk = kinds.findIndex(k => k.variants.some(x => x.id === FORCE)); if (fk >= 0) ki = fk; } const kind = kinds[ki], pool0 = avoid && kind.variants.some(x => !avoid.has(x.id)) ? kind.variants.filter(x => !avoid.has(x.id)) : kind.variants, v = (FORCE && kind.variants.find(x => x.id === FORCE)) || pool0[Math.floor(rnd() * pool0.length)], stamps = [], vv = SRCRING ? ringVariant(base, v) : v; if (!vv) return null; for (let k = 0; k < 8; k++) { const o = orient(base, vv, k); const s = o && stampOf(base, o); if (s && s.w <= W - 6 && s.h <= H - 6) stamps.push(s); if (SHIFT && o && !SHIFT_OFF.includes(o.kind)) for (const rs of shiftStamps(base, o)) if (rs.w <= W - 6 && rs.h <= H - 6) stamps.push(rs); }
  if (!stamps.length) return null;
  return { dbg: globalThis.__sdbg ||= {}, kind: 'structure', stamps, count: 1, minZone: 3, maxBalance: Math.max(4, Math.round(Math.max(W, H) / 2)), carve: false, required: false, requiredAttempts: STRUCT_TRIES, preferLevel: true, where: kind.rule.where, structKind: kind.key, variant: v.id, arena: v.arena };
}

// ---- SHIFTED STRUCTURES (shifttile.js; design choice, not ROM; user decision 2026-12-06): the whole chunk moves up / down by whole levels so its own ground meets the board's, one locked stamp, no ring tiles. Default OFF
// (GEN_STRUCT_SHIFT / setStructShift). The join to the ground is the relaxed check of tilesolve.js (2 levels). Wall structures and the lift building stay off (SHIFT_OFF, REQUIRES_OBJECTS).
export let SHIFT = !!globalThis.process?.env?.GEN_STRUCT_SHIFT; export const setStructShift = on => { SHIFT = !!on; };
export const structShiftOn = () => SHIFT;
/** RETRY OF THE STRUCTURE REQUEST (design choice, not ROM; default 0 = OFF = the shipped behaviour): up to N further requests (another variant, or kind, seeded from the board's seed) that tilesolve.js generateMap switches to after STRUCT_RETRY_FAILS failed attempts with the current one, inside the same STRUCT_TRIES attempts and the same time budget. env GEN_STRUCT_RETRY, setStructRetry or genjob O.structRetry. */
export let RETRY = +(globalThis.process?.env?.GEN_STRUCT_RETRY || 0); export const setStructRetry = n => { RETRY = Math.max(0, Math.min(8, Math.floor(+n) || 0)); };
export const structRetry = () => RETRY, STRUCT_RETRY_FAILS = 2;
export const SHIFT_OFF = ['wall'], SHIFT_LEVELS = [0, 1, 2, 3, 4];
/** The shifted stamps of an oriented chunk: one per target level (the chunk's own level when the shift is 0, the others only when no chunk height goes below the arena floor): { kind, name, terrain, w, h, level, tiles, ..., shift } */
export function shiftStamps(base, o) {
  const L0 = chunkLevel(o.tiles), out = [];
  for (const lv of SHIFT_LEVELS) { const d = lv * 50 - L0; if (d !== 0 && !o.tiles.every(([t]) => t.h9.every(g => g.every(v => v === null || v + d / 2 >= 0)))) continue;
    const grid = Array.from({ length: o.h }, () => Array(o.w).fill(null)); for (const [t, i, j] of o.tiles) grid[j][i] = d ? offTile(t, d).id : t.id;
    out.push({ kind: 'structure', name: (o.name || o.id) + (d ? ' +shift' + d / 50 : ''), terrain: o.tiles[0][0].terrain[0], w: o.w, h: o.h, level: lv, tiles: grid, structKind: o.kind, variant: o.id, k: o.k || 0, shift: d }); }
  return out;
}
