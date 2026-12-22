// Map Builder: special-terrain features (design choice, not ROM). Pure (node + browser).
// Step 1: the ground ban. Terrain ids 1 lava, 3 electric, 5 ice, 7 poison and 24 are never ordinary ground in a generated map (the ROM gives them rules: slide, arrival status,
// blocked / water-like; in a meadow they would be noise). Only a feature step (steps 3+) may write them, and only on a theme the feature table (data/design/feature_themes.json) allows.
export const DEFAULT_BAN = [1, 3, 5, 7, 24];
let BAN = new Set(DEFAULT_BAN), FEATURES = {}, NOOBJ = new Set(['15_00', '15_01']);   // NOOBJ: donor-only arenas whose tiles that had a roulette / box / trap object on them are never used (user decision 2026-12-05: place 15 is a Dark Castle donor, never a fight arena)
/** json = data/design/feature_themes.json (optional: the built-in ban stays when it is not loaded) */
export function setFeatureThemes(json) { BAN = new Set(json?.groundBan || DEFAULT_BAN); FEATURES = json?.features || {}; NOOBJ = new Set(json?.excludeObjectTiles || ['15_00', '15_01']); }
/** true for a tile that carries a feature-only terrain id (never taken as plain ground, fill, plateau, ramp, lender or prop-stamp tile) */
export const banned = t => !!t && (BAN.has(t.terrain[0]) || (!!t.hadObject && NOOBJ.has(t.map)));
export const bannedId = id => BAN.has(id);
/** 'primary' | 'secondary' | null: may this feature appear on a map with this primary (and optional secondary) theme? Any theme may be the secondary (user decision 2026-12-05). */
export function featureRole(feature, primary, secondary = null) { const f = FEATURES[feature]; if (!f) return null; return f.primary === primary ? 'primary' : f.primary === secondary ? 'secondary' : null; }
/** features a map may carry, primary theme's first */
export const featuresFor = (primary, secondary = null) => Object.keys(FEATURES).map(k => [k, featureRole(k, primary, secondary)]).filter(([, r]) => r).sort((a, b) => (a[1] === 'primary' ? 0 : 1) - (b[1] === 'primary' ? 0 : 1)).map(([k]) => k);
export const featureTerrain = feature => FEATURES[feature]?.terrain ?? null;
/** terrain id -> the feature that owns it ('ice' for 5 ...), for the "allowed only inside its feature" checks */
export const ownerOf = id => Object.keys(FEATURES).find(k => FEATURES[k].terrain === id && id !== 2) || null;

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Step 3: the feature-first hook. A FEATURE is a stamp: a w x h block of library tile ids cut whole from a source arena (like waterStamps in tilesolve.js), at one level, that
// claims a region of the plan BEFORE the tile solve. Its cells are laid whole and locked (they go into the quilt as `pre`, so the solver and the repair never give them back); the relief adopts the stamp's
// level there; the solver fills the rest and continues the stamp's borders. Rules (zone distance, mirror balance, one plateau) are checked at placement and again on the finished board.
//   stamp = { kind, name, terrain, w, h, level, tiles: [[id | null]] (null = a cell the solver fills) }
//   request (generateMap option `features`) = { kind, stamps: [stamp], minZone = 2, maxBalance = Infinity, count = 1 }

/** Chebyshev distance between a cell index and the nearest cell of a zone set. */
const cheb = (c, zone, W) => { const x = c % W, y = (c - x) / W; let d = 1e9; for (const z of zone) { const zx = z % W, zy = (z - zx) / W; d = Math.min(d, Math.max(Math.abs(x - zx), Math.abs(y - zy))); } return d; };
/** Manhattan distance from a point to the nearest zone cell, per army: the mirror balance of a feature is |dA - dB|. */
const manh = (px, py, zone, W) => { let d = 1e9; for (const z of zone) { const zx = z % W, zy = (z - zx) / W; d = Math.min(d, Math.abs(px - zx) + Math.abs(py - zy)); } return d; };

/** Cut a w x h block of tiles whole from a tile set (a family ctx): `at` = {map, cx, cy} of the top-left tile. Returns the stamp or null (a tile missing / not playable / not at one flat level). */
export function stampFromBlock(ctx, { map, cx, cy, w, h, kind, name, terrain = null, flat = true }) {
  const at = new Map(); for (const t of ctx.tileById.values()) if (t.map === map) at.set(`${t.cx},${t.cy}`, t);
  const tiles = []; let level = null;
  for (let j = 0; j < h; j++) { const row = []; for (let i = 0; i < w; i++) { const t = at.get(`${cx + i},${cy + j}`); if (!t || t.margin[0] || t.cls === 'empty') return null;
    if (flat) { const v = t.h9[0][0]; if (!t.h9[0].every(u => Math.abs(u - v) <= 1.01)) return null; const lv = Math.round(v / 25); if (level === null) level = lv; else if (lv !== level) return null; }
    row.push(t.id); } tiles.push(row); }
  return { kind, name: name || `${map} block at ${cx},${cy}`, terrain: terrain ?? ctx.T(tiles[0][0]).terrain[0], w, h, level, tiles };   // flat:false -> level is set by the caller (outerLevel)
}

const SIDE_IDX = { N: 1, S: 7, W: 3, E: 5 };   // h9 index of a tile's edge midpoint per side
/** The level a block presents to the ground around it: every tile on the block's four outer sides must have a flat mesh border (all drawn border heights equal: the solver can then continue it with flat ground, same rule as
 *  waterStamps' flatSide) and all those border heights must be one level. Returns the level or null. The interior may be anything (a sunken pond, a bank, a field). */
export function outerLevel(ctx, tiles, tol = 1, relax = false) {
  const h = tiles.length, w = tiles[0].length; let level = null; const lvs = [];
  for (const [side, cells] of [['N', tiles[0]], ['S', tiles[h - 1]], ['W', tiles.map(r => r[0])], ['E', tiles.map(r => r[w - 1])]])
    for (const id of cells) { if (!id) continue; const t = ctx.T(id), e = (t.meshEdge[side] || []).filter(v => v !== null); if (!e.length || e.some(v => Math.abs(v - e[0]) > tol)) return null; const lv = Math.round(t.h9[0][SIDE_IDX[side]] / 25); lvs.push(lv); if (level === null) level = lv; else if (lv !== level && !relax) return null; }
  if (!relax || level === null) return level;
  // RELAXED (structures, design choice not ROM; user decision 2026-12-06): the level is the MODE of the border tiles' facing-edge levels; a tile up to 1 level off is allowed (the ring cell beside it takes that tile's height, see outerRing)
  const cnt = new Map(); for (const v of lvs) cnt.set(v, (cnt.get(v) || 0) + 1); let best = null; for (const [v, n] of cnt) if (best === null || n > cnt.get(best) || (n === cnt.get(best) && v < best)) best = v;
  return lvs.every(v => Math.abs(v - best) <= 1) ? best : null;
}

/** One w x h block per border level in the interior of the source arenas of a tile set: playable clean / decor tiles the `ok` filter accepts, a flat one-level outer border (outerLevel). The stamp's `level` is the border level
 *  (the plateau around it); its interior keeps its own heights. These are the stamps of one kind at every level the plan may offer. */
export function findFlatBlocks(ctx, w, h, ok = () => true, tol = 1) {
  const out = new Map();
  for (const t of ctx.tileById.values()) { if (t.cx < 3 || t.cy < 3 || t.cx + w > t.mapW - 3 || t.cy + h > t.mapH - 3) continue;
    const s = stampFromBlock(ctx, { map: t.map, cx: t.cx, cy: t.cy, w, h, kind: 'dummy', flat: false }); if (!s) continue;
    const lv = outerLevel(ctx, s.tiles, tol); if (lv === null || out.has(lv)) continue; if (!s.tiles.flat().every(id => { const u = ctx.T(id); return (u.cls === 'clean' || u.cls === 'decor') && ok(u); })) continue; s.level = lv; out.set(lv, s); }
  return [...out.values()];
}

/** Shortest chain of levels from `a` to `b` where every consecutive pair is a SAFE step of the donors (relief index: a boundary may run in any direction), as [a, ..., b], or null (ramp ring of structures). */
export function levelPathOf(index, a, b, maxLen = 6) {
  if (a === b) return [a]; const prev = new Map([[a, null]]); let front = [a];
  for (let d = 1; d < maxLen && front.length; d++) { const nxt = []; for (const u of front) for (const v of index.usable) { if (prev.has(v) || !index.safe(u, v)) continue; prev.set(v, u); if (v === b) { const out = [b]; for (let c = u; c !== null; c = prev.get(c)) out.unshift(c); return out; } nxt.push(v); } front = nxt; }
  return null;
}

/** Try to place one feature on a plan. Window cells must be playable, not taken, >= minZone (Chebyshev) from every start-zone cell, on ONE plateau (relief region), 3 cells inside the board edge (the two rim rings and one cell of
 *  ground: a stamp tile is interior art and must not touch the loose rim borders). The plateau takes the stamp's level (RETARGET, like repairRelief: `retarget(region, level)` returns a new relief or null when a step of the
 *  plateau's boundary cannot be realised by the donors); the mirror balance |dA - dB| of the block centre to the two zones must be <= maxBalance. Every window of every stamp is tried in random order.
 *  Returns { kind, stamp, x0, y0, pre: [[cell, id]], cells, region, rel } (rel = the retargeted relief, the caller adopts it) or null. Pure: layout and relief are not changed. */
export function placeFeature(lay, rel, req, rnd, taken = new Set(), retarget = null) {
  const { W, H } = lay, minZone = req.minZone ?? 2, maxBal = req.maxBalance ?? Infinity, zoneCells = lay.zones.flat(), z0 = lay.zones[0], z1 = lay.zones[1], wins = [];
  for (const st of req.stamps) if (st.w <= W - 6 && st.h <= H - 6) for (let y0 = 3; y0 <= H - 3 - st.h; y0++) for (let x0 = 3; x0 <= W - 3 - st.w; x0++) wins.push([st, x0, y0]);
  if (req.where && req.where !== 'any') { const near = (st, x0, y0) => { const dx = Math.min(x0 - 3, W - 3 - st.w - x0), dy = Math.min(y0 - 3, H - 3 - st.h - y0); return { dx, dy, cx: Math.abs(x0 + st.w / 2 - W / 2) <= W * 0.2, cy: Math.abs(y0 + st.h / 2 - H / 2) <= H * 0.2 }; };   // where (structures): corner = within one cell of two board sides, edge = of one, centre = near the middle
    for (let i = wins.length - 1; i >= 0; i--) { const n = near(wins[i][0], wins[i][1], wins[i][2]); const okw = req.where === 'corner' ? n.dx <= 1 && n.dy <= 1 : req.where === 'edge' ? Math.min(n.dx, n.dy) <= 1 : req.where === 'centre' ? n.cx && n.cy : true; if (!okw) wins.splice(i, 1); } }
  for (let i = wins.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [wins[i], wins[j]] = [wins[j], wins[i]]; }
  if (req.preferLevel) wins.sort((p, q) => (rel.level[(p[2] + (p[0].h >> 1)) * W + p[1] + (p[0].w >> 1)] === p[0].level ? 0 : 1) - (rel.level[(q[2] + (q[0].h >> 1)) * W + q[1] + (q[0].w >> 1)] === q[0].level ? 0 : 1));   // windows whose plateau already has the stamp's level first (no retarget needed)
  if (req.dbg && globalThis.process?.env?.STRUCTDBG2) {   // debug only: every window rule counted INDEPENDENTLY (a window can fail several): d2_<rule>, and d2_only_<rule> when it fails just that one; d2_ok = passes all cell rules (then the retarget decides)
    const D = req.dbg, inc = k => { D[k] = (D[k] || 0) + 1; }, rc = new Map(); for (let c = 0; c < W * H; c++) if (lay.cells[c].play && rel.kind[c] !== 'water') rc.set(rel.region[c], (rc.get(rel.region[c]) || 0) + 1); inc('d2_boards'); D.d2_maxRegionSum = (D.d2_maxRegionSum || 0) + Math.max(0, ...rc.values()); D.d2_playSum = (D.d2_playSum || 0) + [...rc.values()].reduce((x, y) => x + y, 0);
    for (const [st, x0, y0] of wins) { const f = new Set(), regs = new Set(); for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) { if (!st.tiles[j][i]) continue; const c = (y0 + j) * W + x0 + i; if (taken.has(c)) f.add('taken'); if (!lay.cells[c].play) f.add('notPlay'); else { if (rel.kind[c] === 'water') f.add('water'); regs.add(rel.region[c]); } if (cheb(c, zoneCells, W) < minZone) f.add('zone'); } if (regs.size > 1) f.add('region'); inc('d2_win'); for (const r of f) inc('d2_' + r); if (f.size === 1) inc('d2_only_' + [...f][0]); if (!f.size) inc('d2_ok'); } }
  for (const [st, x0, y0] of wins) {
    let bad = false, region = null; const cells = [], pre = [], carve = [];
    for (let j = 0; j < st.h && !bad; j++) for (let i = 0; i < st.w; i++) { const id = st.tiles[j][i]; if (!id) continue; const c = (y0 + j) * W + x0 + i;
      if (!lay.cells[c].play && req.carve !== false && !taken.has(c) && cheb(c, zoneCells, W) >= minZone && c % W > 1 && c % W < W - 2 && Math.floor(c / W) > 1 && Math.floor(c / W) < H - 2) { carve.push(c); cells.push(c); pre.push([c, id]); continue; }   // CARVE: a wall / void cell inside the window becomes floor of the plateau (only adds walkable ground)
      if (taken.has(c) || !lay.cells[c].play || rel.kind[c] === 'water' || (region !== null && rel.region[c] !== region) || cheb(c, zoneCells, W) < minZone) { if (req.dbg) { const why = taken.has(c) ? 'x_taken' : !lay.cells[c].play ? 'x_notPlay' : rel.kind[c] === 'water' ? 'x_water' : (region !== null && rel.region[c] !== region) ? 'x_region' : 'x_zone'; req.dbg[why] = (req.dbg[why] || 0) + 1; } bad = true; break; } region = rel.region[c]; cells.push(c); pre.push([c, id]); }
    if (req.dbg) { req.dbg.wins = (req.dbg.wins || 0) + 1; if (!bad) req.dbg.cellsOk = (req.dbg.cellsOk || 0) + 1; }
    if (bad || region === null) continue;
    const px = x0 + (st.w - 1) / 2, py = y0 + (st.h - 1) / 2; if (Math.abs(manh(px, py, z0, W) - manh(px, py, z1, W)) > maxBal) continue;
    const play0 = cells.find(c => !carve.includes(c)); let rel2 = rel, ringCells = null; if (rel.level[play0] !== st.level) { rel2 = retarget ? retarget(region, st.level) : null;
      if (!rel2 && req.levelPath) {   // RAMP RING (structures, design choice not ROM): the plateau keeps its level; the chunk's own level is reached by concentric one-cell layers at the levels of a path through the donors' safe level steps (index.safe), at most ringLevels layers
        const path = req.levelPath(rel.level[play0], st.level); if (req.dbg) { const k = 'path ' + rel.level[play0] + '>' + st.level + ':' + (path ? path.join('/') : 'none'); req.dbg[k] = (req.dbg[k] || 0) + 1; } if (path && path.length >= 2 && path.length - 2 <= (req.maxRing ?? 3)) { const nl = path.length - 2, set = new Set(cells), layers = []; let okr = true;
          // rectangle layers around the window box (k cells out): every cell must be playable, free, in the plateau's region, outside the zones' minZone and not water
          for (let k = 1; k <= nl && okr; k++) { const ring = []; for (let yy = y0 - k; yy < y0 + st.h + k && okr; yy++) for (let xx = x0 - k; xx < x0 + st.w + k; xx++) { if (xx < x0 - k + 1 || xx >= x0 + st.w + k - 1 || yy < y0 - k + 1 || yy >= y0 + st.h + k - 1) { if (xx < 2 || yy < 2 || xx >= W - 2 || yy >= H - 2) { okr = false; break; } const c = yy * W + xx; if (!lay.cells[c].play || taken.has(c) || rel.region[c] !== region || rel.kind[c] === 'water' || cheb(c, zoneCells, W) < minZone || set.has(c)) { okr = false; break; } ring.push(c); } } layers.push(ring); }
          if (okr) { rel2 = { ...rel, kind: rel.kind.slice(), level: rel.level.slice(), region: rel.region.slice(), rampKey: rel.rampKey.slice(), h9: rel.h9.slice() }; ringCells = []; layers.forEach((ring, k) => { for (const c of ring) { rel2.kind[c] = 'flat'; rel2.level[c] = path[path.length - 2 - k]; rel2.rampKey[c] = ''; rel2.h9[c] = Array(9).fill(rel2.level[c] * 25); ringCells.push(c); } }); } } }
      if (!rel2) { if (req.dbg) req.dbg.retargetNull = (req.dbg.retargetNull || 0) + 1; continue; } }
    // the window's own cells are flat ground at the stamp's level (a ramp under the stamp is dropped)
    if (carve.length || cells.some(c => rel2.kind[c] !== 'flat' || rel2.level[c] !== st.level)) { rel2 = { ...rel2, kind: rel2.kind.slice(), level: rel2.level.slice(), region: rel2.region.slice(), rampKey: rel2.rampKey.slice(), h9: rel2.h9.slice() }; for (const c of cells) { rel2.kind[c] = 'flat'; rel2.level[c] = st.level; rel2.region[c] = region; rel2.rampKey[c] = ''; rel2.h9[c] = Array(9).fill(st.level * 25); } }
    if (req.dbg) req.dbg.placedWin = (req.dbg.placedWin || 0) + 1;
    return { kind: req.kind, stamp: st, x0, y0, pre, cells, region, rel: rel2, carve, ringCells };
  }
  return null;
}

/** Place every request (count each) in order; returns { placed, rel } (fewer features when a request cannot be met; rel = the relief after every retarget). */
export function placeFeatures(lay, rel, reqs, rnd, taken = new Set(), retarget = null) {
  const out = []; let cur = rel; for (const r of reqs) for (let k = 0; k < (r.count ?? 1); k++) { const f = placeFeature(lay, cur, r, rnd, taken, retarget ? (g, l) => retarget(cur, g, l) : null); if (!f) continue; for (const c of f.cells) taken.add(c); cur = f.rel; if (f.carve.length) { lay.cells = lay.cells.slice(); for (const c of f.carve) lay.cells[c] = { ...lay.cells[c], play: true, role: 'floor' }; } out.push(f); }
  return { placed: out, rel: cur };
}

/** Checks on a finished board (the scorer hook of step 3): the stamp's cells hold exactly its tiles, every feature cell is >= minZone from the zones, and no tile with a feature-only terrain id (ground ban) stands outside
 *  a feature cell. Returns the list of problems (empty = fine). `T` = tile lookup of the pool. */
export function checkFeatures(lay, board, placed, T, reqs = []) {
  const { W } = lay, problems = [], zoneCells = lay.zones.flat(), own = new Set();
  for (const f of placed) { const req = reqs.find(r => r.kind === f.kind) || {}, minZone = req.minZone ?? 2;
    for (const [c, id] of f.pre) { own.add(c); const x = c % W, y = (c - x) / W; if (board[y][x] !== id) problems.push(`${f.kind}: cell ${x},${y} lost its stamp tile`); if (cheb(c, zoneCells, W) < minZone) problems.push(`${f.kind}: cell ${x},${y} closer than ${minZone} to a start zone`); } }
  for (let y = 0; y < board.length; y++) for (let x = 0; x < W; x++) { const t = T(board[y][x]); if (t && banned(t) && !own.has(y * W + x)) problems.push(`stray terrain ${t.terrain[0]} at ${x},${y}`); }
  return problems;
}
