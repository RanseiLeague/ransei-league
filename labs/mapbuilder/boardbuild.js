// BOARD BUILDER: turns an authored / generated board (tile ids) into the scene root the arena viewer AND the game's battle stage draw: the placed tiles, the closed wall on every exposed
// side, pit floors, slit floors, the crystal wall of Warp Ruins, and the grid for GridModel. Moved unchanged from arena.js (S2 extraction, 2026-12-06) so the lab viewer and the game share ONE implementation; arena.js now calls it.
// createBoardBuilder({ lib, index, get, DATA, q }): lib = tile library (tiles.js loadLibrary), index = viewer index.json, get = fetch-json, DATA = viewer data URL base, q = URLSearchParams-like (the lab's query flags; the game passes gen=1).
import { clipSpikes } from './wallprof.js';
import * as THREE from 'three';
import { wallStats, crystalPieces } from './cwall.js';
import { loadTileMap, buildPlaced, hasSkirt, skirtMtl, floorTris, skirtCatalogue, pickSkirt, edgeTop } from './tiles.js';
import { probeBorders, wallCornerPairs } from './wallcheck.js';
import { bindTileAnims } from './animbind.js';
import { parseId, xfTile } from './xf.js';
import { parseOff, offTile } from './shifttile.js';
import { flagLiquidArt } from './liquidart.js';
export function createBoardBuilder({ lib, index, get, DATA, q }) {
  const FLOOR_Y = +(q.get('floory') ?? -80), FLOOR_ON = q.get('floor') !== '0', STEP_WALL = +(q.get('stepwall') || 12);   // see arena.js history: floor level = wall bottom; interior steps below STEP_WALL stay open
/** the tile record of an id "map:cx,cy" or a turned one "map:cx,cy~k" (xf.js) */
const tileOfId = (tmaps, s) => { const op = parseOff(s); if (op) { const r = tileOfId(tmaps, op.src); return { tm: r.tm, tile: offTile(r.tile, op.d, s) }; }
  const { base, k } = parseId(s), [m, c] = base.split(':'), [cx, cy] = c.split(',').map(Number), tm = tmaps[m], t = tm.meta.tiles.find(t => t.cx === cx && t.cy === cy); return { tm, tile: k ? xfTile({ ...t, map: m, mapW: tm.meta.w, mapH: tm.meta.h }, k) : t }; };
/** Grid data for the composite (what GridModel / the Look need: heights and terrain per cell, no gimmicks), from the tile records. */
function compositeGrid(am, tmaps) {
  const cells = [];
  for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) {
    const { tile: t } = tileOfId(tmaps, am.tiles[y][x]);
    cells.push({ x, y, h: t.h9[0], top: Math.max(...t.h9[0]), terrain: t.terrain[0], obj: 0, cls: 0, lift: 0, start: null, margin: t.margin[0] });
  }
  return { id: am.name, w: am.w, h: am.h, transform: { cell_size: 100, origin: [-am.w * 50, 0, -am.h * 50], height_scale: 1, grid_height_scale: 25, x_axis: '+x', y_axis: '+z' }, cells, starts: [], objects: [], notes: 'authored' };
}

/** Lab preview (design choice, not ROM): a closed wall around every playable cell side that faces nothing (map edge, wall cells, pits), and a floor in every pit. The skirt is copied, as geometry with its original art, from an original north-edge tile, turned for the side, moved to the edge height and cropped at the arena floor (never scaled); the one whose art is closest in colour to the stage family's own skirts wins (stage family = the shell's arena family). Pit floors are the flat top of an original ground tile whose art is closest to the wall. Cells that already carry a skirt on a side keep it; the loose non-playable rim and wall pieces are not drawn. */
let wallData = null; const col = h => texCol?.[h] || null, cdist = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : 0);
async function wallSet() { return wallData ||= (async () => { texCol = await get('../../_out/mapbuilder/tex_colours.json').catch(() => null); const ids = index.maps.map(m => m.id).filter(id => (q.get('wallmaps') ? q.get('wallmaps') === 'all' : q.get('wallvar') !== '0' ? /^(0\d|1\d|3[2-8])_/ : /^3[2-8]_/).test(id)), tms = await Promise.all(ids.map(async id => [id, await loadTileMap(id, 1)])); return { tms: new Map(tms), cat: withCrystal(tms, skirtCatalogue(tms.map(([, t]) => t), m => lib.materials[m]?.tex, (q.get('wallvar') === '0' ? { texKeep: 0.6, area: 0.97, maxTris: 8 } : { texKeep: +(q.get('texkeep') ?? 0.1), area: +(q.get('wallarea') ?? 0.9), maxTris: +(q.get('walltris') ?? 12) }))) }; })(); }
let texCol = null;
/** CRYSTAL WALL (user decision B 2026-12-05, design choice; cwall.js): Warp Ruins floors get crystal rock walls. The ROM's 34_xx arenas have no flat wall faces, so the pieces are synthesised from the MEASURED rock of those arenas (material, texture density, depth deviation, feature size) and added to the catalogue; the colour palette then picks them for crystal floors only.
 *  ?crystal=off | flat | jagged (default jagged). */
function withCrystal(tms, cat) {
  const mode = q.get('crystal') || 'jagged'; if (mode === 'off' || q.get('wallvar') === '0') return cat;
  const own = tms.filter(([id]) => /^34_/.test(id)).map(([id, tm]) => { tm.meta.id ||= id; return tm; }), st = own.length ? wallStats(own) : null; if (!st) return cat;
  const { entries } = crystalPieces(st, { amp: mode === 'flat' ? 0 : 2 * st.depthSigma }); cat.N.push(...entries); window.__crystal = st; return cat;
}
async function wallIn(am, place, tmaps) {
  const { tms, cat } = await wallSet(); window.__wallCat = cat; const fam = am.shell.slice(0, 2), texOf = m => lib.materials[m]?.tex;
  // the family's own wall colour: mean colour of the skirt art its original tiles carry. WALL FROM THE FLOOR (user example 2026-12-05: a crystal floor of Warp Ruins dropped into the cobblestone wall of the shell family): the reference
  // colour of a wall piece is the family of the FLOOR TILE it stands under (its source arena's prefix 32..38; any other source arena falls back to the shell's family), so a mixed board gets crystal-coloured walls where its floor is crystal.
  const refCache = new Map(), refOfFam = f => { if (refCache.has(f)) return refCache.get(f); let acc = [0, 0, 0], n = 0; for (const [id, tm] of tms) { if (!id.startsWith(f)) continue; for (const t of tm.meta.tiles) for (const sd of ['N', 'S', 'W', 'E']) { const c = col(texOf(skirtMtl(tm, t, sd))); if (c) { acc = acc.map((v, k) => v + c[k]); n++; } } } const r = n ? acc.map(v => v / n) : null; refCache.set(f, r); return r; };
  const famOfTile = t => { const m = t?.tm?.id || t?.tile?.map || String(t?.tile?.id || '').split(':')[0]; return /^3[2-8]_/.test(m) ? m.slice(0, 2) : fam; };
  const ref = refOfFam(fam), penOf = f => { const rf = refOfFam(f) || ref; return c => rf ? cdist(col(texOf(c.tris[0].g.mtl)), rf) * 1.5 : 0; }, pen = penOf(fam);
  const tileAt = (x, y) => { if (x < 0 || y < 0 || x >= am.w || y >= am.h) return null; return tileOfId(tmaps, am.tiles[y][x]); };
  const isPlay = t => t && !t.tile.margin[0] && t.tile.terrain[0] !== 26 && t.tile.cls !== 'empty'; let rs = 7;
  const rnd = () => (rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296;
  // SOLID STRUCTURE CELLS (design choice, not ROM; user decision 2026-12-07): `am.solid` = [[x, y], ...] cells of a placed structure chunk whose source tiles are margin (non-playable) cells, e.g. a House or a Building: the original draws the building from its own arena mesh; a tile-built board used to turn such a region into a pit. These cells keep their tile mesh, stay NON-WALKABLE (isPlay stays false), get no pit floor and no wall skirt on the sides that face them.
  const solid = new Set((am.solid || []).map(([x, y]) => y * am.w + x)), isSolid = (x, y) => solid.has(y * am.w + x);
  for (let i = place.length - 1; i >= 0; i--) if (place[i].tile && !(!place[i].tile.margin[0] && place[i].tile.terrain[0] !== 26 && place[i].tile.cls !== 'empty') && !(solid.size && solid.has(place[i].cy * am.w + place[i].cx))) place.splice(i, 1);   // rim and wall pieces: the new wall replaces them
  const st = { exposed: 0, own: 0, added: 0, open: 0, pits: 0, wall: ref ? ref.map(Math.round).join(',') : '-' }; wallIn.stats = st; let wallTex = null; wallIn.play = Array.from({ length: am.h }, (_, y) => Array.from({ length: am.w }, (_, x) => !!isPlay(tileAt(x, y))));
  const gRoot = buildPlaced(lib, place, [-am.w * 50, -am.h * 50]); gRoot.updateMatrixWorld(true); const grc = new THREE.Raycaster(); grc.far = 6000;
  const topAt = (px, pz) => { grc.set(new THREE.Vector3(px, 3000, pz), new THREE.Vector3(0, -1, 0)); const h = grc.intersectObject(gRoot, true); return h.length ? h[0].point.y : null; };
  const groundProf = (cx, cy, side) => { const ox = -am.w * 50 + cx * 100, oz = -am.h * 50 + cy * 100, r = []; for (let k = 0; k <= 16; k++) { const s = k * 6.25; let v = null; for (const d of [2.5, 6, 12]) { const q = side === 'N' ? topAt(ox + s, oz + d) : side === 'S' ? topAt(ox + s, oz + 100 - d) : side === 'W' ? topAt(ox + d, oz + s) : topAt(ox + 100 - d, oz + s); if (q !== null) v = v === null ? q : Math.max(v, q); } r.push(v); } if (r.some(v => v === null)) return null; const rc = clipSpikes(r); for (let k = 0; k < r.length; k++) r[k] = rc[k];   /* a single sample far above both neighbours is the geometry of the NEIGHBOURING cell or a thin prop: clipped (wallprof.js) */ const vals = []; for (let i = 0; i < 9; i++) vals.push(Math.max(...r.slice(Math.max(0, 2 * i - 1), Math.min(17, 2 * i + 2))) + 2); return vals; };
  const profOf = (t, side, target) => { const raw = (t.tile.meshEdge[side] || []).slice(); if (raw.length !== 9 || raw.every(v => v === null)) return null; for (let k = 1; k < 9; k++) if (raw[k] === null) raw[k] = raw[k - 1]; for (let k = 7; k >= 0; k--) if (raw[k] === null) raw[k] = raw[k + 1]; const mx = Math.max(...raw) / 2; return { vals: raw.map(q => q / 2 + target - mx), base: target }; };   // the ground's rim profile along the edge (9 samples, units), lifted so its highest point is the wall top: walls follow slopes by a vertical shear instead of stepping
  const tmIds = new WeakMap(), skKey = c => { if (!tmIds.has(c.tm)) tmIds.set(c.tm, tmIds.size); return tmIds.get(c.tm) + ':' + c.tris[0].i; }, WV = new URLSearchParams(location.search).get('wallvar') !== '0', SLACK = WV ? +(new URLSearchParams(location.search).get('wallslack') ?? 4) : 0, used = new Set(), usedTex = new Set(), pk = (e, pn) => { const s = pickSkirt(cat, 'N', e, rnd, pn, SLACK); if (s) { s.pn = pn; } return s; };
  // ROCK BASE VARIETY (user 2026-12-05, design choice): the copies stacked under a wall down to the arena floor are not all the same slab: each level takes a skirt of the SAME height whose colour is within the family palette (the same choice is reused by the corner slivers of that wall).
  const altOf = (sk, k) => { const al = sk.alts ||= []; if (al[k] !== undefined) return al[k]; const top = sk.y1 + sk.dy - k * sk.h, c = WV ? cat.N.filter(c => Math.abs((c.y1 - c.y0) - sk.h) < 0.5 && c.tris.length && sk.pn && sk.pn(c) <= sk.pn(sk) + SLACK) : []; const a = c.length ? c[Math.floor(rnd() * c.length)] : sk; return al[k] = a === sk ? sk : { ...a, dy: top - a.y1, h: a.y1 - a.y0, pn: sk.pn, alts: [] }; };
  const picks = new Map(), putSk = (sk, cx, cy, rot, off, clip = null, pf = null) => { used.add(skKey(sk)); usedTex.add(sk.tris[0].g.mtl); const ax = rot % 2 ? 'z' : 'x', prof = pf && { ax, c0: ax === 'x' ? -am.w * 50 + cx * 100 + off[0] : -am.h * 50 + cy * 100 + off[1], vals: pf.vals, base: pf.base }; place.push({ skirt: sk, cx, cy, dy: sk.dy, rot, off, clip, prof, lid: !!prof && !clip && q.get('lid') !== '0' }); for (let k = 1; k < 8 && sk.y0 + sk.dy - (k - 1) * sk.h > -80 + 0.5; k++) { const a = altOf(sk, k); used.add(skKey(a)); usedTex.add(a.tris[0].g.mtl); place.push({ skirt: a, cx, cy, dy: a === sk ? sk.dy - k * sk.h : a.dy, rot, off, clip, prof }); } };   // a skirt plus the copies stacked down to the arena floor
  for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) { const t = tileAt(x, y); if (!isPlay(t)) continue;
    for (const [side, dx, dy] of [['N', 0, -1], ['S', 0, 1], ['W', -1, 0], ['E', 1, 0]]) { if (isPlay(tileAt(x + dx, y + dy)) || isSolid(x + dx, y + dy)) continue; st.exposed++; if (hasSkirt(t.tm, t.tile, side)) st.own++;   // a partial own skirt is not enough: the wall is added anyway, 2 units further out so the two never flicker
      let e = (t.tile.meshEdge[side] || []).filter(v => v !== null); if (e.length < 4) e = [2 * Math.max(...t.tile.h9[0])];   // a tile with little surface on that side: its cell height (half units)
      const rim = edgeTop(t.tm, t.tile, side), tgt = rim !== null ? Math.max(rim, Math.max(...e) / 2) + 2 : Math.max(...e) / 2, gp = groundProf(x, y, side), tgt2 = gp ? Math.max(...gp) : tgt, spk = gp ? tgt2 - tgt : 0, _s = (spk > (st.spike || 0) && (st.spikeAt = [x, y, side, tgt, gp ? gp.map(Math.round) : null]), st.spike = Math.max(st.spike || 0, spk)), sk = pk([2 * tgt2], penOf(famOfTile(t))), pf = gp ? { vals: gp, base: tgt2 } : profOf(t, side, tgt), rot = { N: 0, E: 1, S: 2, W: 3 }[side]; if (!sk) { st.open++; continue; } st.added++; wallTex ||= texOf(sk.tris[0].g.mtl); const off = [dx * 2, dy * 2]; putSk(sk, x, y, rot, off, null, pf); picks.set(`${x},${y}${side}`, { sk, rot, off, pf }); } }
  // slits (design choice, not ROM): the built ground is probed with vertical rays. Where two playable neighbours differ by 4+ units at their border (a cliff with no face) the higher cell gets a skirt on that side; a cell whose ground has holes (a surface that stops short of the border) gets a floor 1 unit under its lowest ground, so nothing can be seen through the board.
  const slitFloors = []; st.slits = 0; st.holeCells = 0;
for (const p of place) if (p.tile && wallIn.play?.[p.cy]?.[p.cx]) p.keepLow = true;   /* probe the ground exactly as it will be built (floor rule, flattened playable ground), so the slit floors cover what the final build really lacks */
  { const pr = probeBorders({ root: buildPlaced(lib, place, [-am.w * 50, -am.h * 50], FLOOR_ON ? FLOOR_Y : null), am, play: wallIn.play, THREE_: THREE, minStep: STEP_WALL }); window.__pr = pr;   /* debug: border probe (steps >= STEP_WALL, small 4..STEP_WALL) */
    for (const [cx, cy, y] of pr.holeCells) { slitFloors.push([cx, cy, FLOOR_ON ? Math.max(y - 1, FLOOR_Y) : y - 1]); st.holeCells++; }
    for (const b of pr.steps) { st.slits++; const gp = groundProf(b.cx, b.cy, b.side), tg = gp ? Math.max(...gp) : b.hiY + 2, sk = pk([2 * tg], penOf(famOfTile(tileAt(b.cx, b.cy)))), rot = { N: 0, E: 1, S: 2, W: 3 }[b.side]; if (!sk) continue; st.added++; const off = [b.ddx * 2, b.ddy * 2], pf = gp ? { vals: gp, base: tg } : null; putSk(sk, b.cx, b.cy, rot, off, null, pf); picks.set(`${b.cx},${b.cy}${b.side}`, { sk, rot, off, pf }); }
    if (pr.small.length) { const sk = pickSkirt(cat, 'N', [40], rnd, pen); if (sk) { place.push({ strip: { ref: { g: sk.tris[0].g, tm: sk.tm, i: sk.tris[0].i }, segs: pr.small } }); st.strips = pr.small.length; } } }
  // convex corners: two walls 2 units out leave a 2-unit slit where they meet, so each wall gets a 2-unit sliver of itself (same plane, clipped) reaching the corner point. Applies to the perimeter walls AND the step walls of the
  // slit pass below (a raised plateau inside the board has two step faces meeting at its outside corner: without the sliver a light-blue strip, the clear colour, shows through the full height of that corner).
  st.distinct = used.size; st.distinctTex = usedTex.size; window.__wallStats = st;
  const cornerPairs = wallCornerPairs(picks);
  for (const { p, x, y, a1, b1, key } of cornerPairs) { const DIR = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] }, X0 = -am.w * 50, Z0 = -am.h * 50, [bx, by] = DIR[b1], off = [p.off[0] + bx * 2, p.off[1] + by * 2], ax = a1 === 'N' || a1 === 'S' ? 'x' : 'z', c0 = ax === 'x' ? X0 + x * 100 : Z0 + y * 100, lo = (ax === 'x' ? bx : by) < 0 ? c0 - 2 : c0 + 100; putSk(p.sk, x, y, p.rot, off, { ax, lo, hi: lo + 2 }, p.pf); }
  // pit floors: non-playable cells inside the board (not on its outer row / column) that touch a playable cell
  const outside = new Set(), q0 = []; for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) if ((x === 0 || y === 0 || x === am.w - 1 || y === am.h - 1) && !isPlay(tileAt(x, y))) { outside.add(y * am.w + x); q0.push([x, y]); }
  while (q0.length) { const [x, y] = q0.pop(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < am.w && ny < am.h && !outside.has(ny * am.w + nx) && !isPlay(tileAt(nx, ny))) { outside.add(ny * am.w + nx); q0.push([nx, ny]); } } }   // non-playable cells joined to the board edge are the open outside: no floor there, only enclosed pits get one
  const pits = []; for (let y = 1; y < am.h - 1; y++) for (let x = 1; x < am.w - 1; x++) if (!isPlay(tileAt(x, y)) && !outside.has(y * am.w + x) && !isSolid(x, y)) pits.push([x, y]);   // EVERY enclosed void cell gets a floor (it used to be only those touching a playable cell: the middle of a 3-wide pit stayed open and showed the sky)
  wallIn.slitFloors = slitFloors; window.__slits = slitFloors;   /* debug: the cells that got a floor under their ground (lab) */
  if (pits.length || slitFloors.length) {
    const target = col(wallTex), terr = new Set(); for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) { const t = tileAt(x, y); if (isPlay(t)) terr.add(t.tile.terrain[0]); }
    let best = null, bs = 1e9; for (const [, tm] of tms) for (const t of tm.meta.tiles) { if (t.margin[0] || t.cls !== 'clean' || !terr.has(t.terrain[0]) || !t.h9[0].every(v => v === t.h9[0][0])) continue; const f = floorTris(tm, t); if (f.tris.length < 2) continue; const d = cdist(col(texOf(f.tris[0].g.mtl)), target) + rnd() + (f.area < 9900 ? 1000 + (9900 - f.area) : 0); if (d < bs) { bs = d; best = { tm, tile: t, ...f }; } }
    window.__best = best ? [best.tile.cx, best.tile.cy, best.top, best.tris.length] : null;
    if (best) { for (const [x, y] of pits) { place.push({ floor: best, cx: x, cy: y, dyTo: -80 }); st.pits++; } for (const [x, y, h] of slitFloors) place.push({ floor: best, cx: x, cy: y, dyTo: h }); }
  }
}
  /** liquidart.js on the board's own maps; a debug twin (NN_k, no liquid data) gets its NN_00 donor's meta so the layer materials are known even when the donor is not on the board. */
  async function flagBoardLiquidArt(tmaps) {
    const donors = {}; for (const id of Object.keys(tmaps)) { const d = id.replace(/_\d+$/, '_00'); if (d !== id && !tmaps[d]) donors[d] = await loadTileMap(d, 1).then(tm => ({ meta: tm.meta }), () => null); }
    const all = { ...tmaps }; for (const [d, v] of Object.entries(donors)) if (v) all[d] = v;
    flagLiquidArt(all);   // mutates the tiles of tmaps in place (same objects); donor-only maps are discarded
  }
  const am_ids = am => [...new Set(am.tiles.flat().map(t => t.split(':')[0]))];
  /** -> { root, grid, skyId } for a board `authored` (the authored-map JSON of genjob.js authoredJson). */
  async function buildComposite(authored) {
    let root, grid, skyId;
    const ids = [...new Set([...am_ids(authored), authored.shell])], tmaps = Object.fromEntries(await Promise.all(ids.map(async id => [id, await loadTileMap(id, 1)])));
    await flagBoardLiquidArt(tmaps);   // the generator retags drawn-lava tiles of 01_01 as lava (liquidart.js); the battle grid read the raw ground id 27 here, so drawn lava stayed walkable in the game
    const place = []; for (let y = 0; y < authored.h; y++) for (let x = 0; x < authored.w; x++) {
      place.push({ ...tileOfId(tmaps, authored.tiles[y][x]), cx: x, cy: y }); }
    if (!(q.get('gen') && q.get('walls') !== '0' && q.get('shell') !== '1')) place.push({ shell: true, tm: tmaps[authored.shell] });   // the family shell (loose planks, props around the stage) is not drawn under the generated wall (?shell=1 brings it back)
    if (q.get('gen') && q.get('walls') !== '0') await wallIn(authored, place, tmaps);
    for (const p of place) if (p.tile && wallIn.play?.[p.cy]?.[p.cx]) p.keepLow = true;   // playable cells keep their ground below the floor, flattened onto it (no see-through hole); everything else below the floor is left out
    root = buildPlaced(lib, place, [-authored.w * 50, -authored.h * 50], q.get('gen') && q.get('walls') !== '0' && FLOOR_ON ? FLOOR_Y : null); root.userData.ds = {}; for (const [k, v] of Object.entries(lib.materials)) if (v.ds) root.userData.ds[k] = v.ds;
    const animDocs = Object.fromEntries(await Promise.all(ids.map(async id => [id, (index.maps.find(m => m.id === id)?.anim ? await get(DATA + index.maps.find(m => m.id === id).anim).catch(() => null) : null)]))); bindTileAnims(root, animDocs);   // every animated material of the placed tiles (water, lava, waterfalls, shimmer) scrolls like in its source arena (always on)
    grid = compositeGrid(authored, tmaps); skyId = authored.shell;
    return { root, grid, skyId };
  }
  return { buildComposite, wallIn, tileOfId, compositeGrid, am_ids };
}
