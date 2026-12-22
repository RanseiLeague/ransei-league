// Tile library reader (format). Builds three.js geometry from tiles.json + tiles.bin only: the reassembled arena never touches the source OBJ.
import { lipFilter, railFilter, isRailGroup } from './lipfilter.js';
import * as THREE from 'three';
import { srcSide } from './xf.js';
import { rectCoverage, COVER_MIN } from './wallcheck.js';
import { dsMaterialOptions } from '../../fx/dsmaterial.js';

export const LIB = '../../_out/mapbuilder/';
const get = async (u, kind = 'json') => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return kind === 'json' ? r.json() : r.arrayBuffer(); };
export const loadLibrary = async () => { const [lib, ig] = await Promise.all([get(LIB + 'library.json'), get('../../data/design/map_ignored.json').catch(() => ({ ignored: {} }))]); for (const id of Object.keys(ig.ignored)) delete lib.maps[id]; return lib; };   // ignored arenas (data/design/map_ignored.json) are not in the library the solver reads
export async function loadTileMap(id, size) {
  const dir = LIB + (size === 1 ? 'maps/' : `maps_${size}/`) + id + '/';
  const [meta, buf] = await Promise.all([get(dir + 'tiles.json'), get(dir + 'tiles.bin', 'bin')]);
  const n = meta.nVerts;
  return { meta, pos: new Float32Array(buf, meta.bin.pos, n * 3), uv: new Float32Array(buf, meta.bin.uv, n * 2), nor: new Int16Array(buf, meta.bin.nor, n * 3) };
}

const texCache = new Map();
/** One MeshBasicMaterial per ROM material (same options as the viewer: DS cull / translucency / alpha test), nearest filtering, repeat wrap like the OBJ path. */
export function materialFor(lib, mtl) {
  if (texCache.has(mtl)) return texCache.get(mtl);
  const m = lib.materials[mtl], mat = new THREE.MeshBasicMaterial({ color: 0xffffff, ...dsMaterialOptions(m?.ds) });
  if (m?.tex) {
    const t = new THREE.TextureLoader().load(LIB + 'tex/' + m.tex + '.png');
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; mat.map = t;
  }
  mat.name = mtl; texCache.set(mtl, mat); return mat;
}

/** Geometry of vertex ranges [(v0, n)] copied from the library arrays. */
function geom(tm, ranges) {
  let nv = 0; for (const r of ranges) nv += r.n;
  const p = new Float32Array(nv * 3), u = new Float32Array(nv * 2), q = new Float32Array(nv * 3); let o = 0;
  for (const r of ranges) {
    p.set(tm.pos.subarray(r.v0 * 3, (r.v0 + r.n) * 3), o * 3); u.set(tm.uv.subarray(r.v0 * 2, (r.v0 + r.n) * 2), o * 2);
    for (let i = 0; i < r.n * 3; i++) q[o * 3 + i] = tm.nor[r.v0 * 3 + i] / 32767;
    o += r.n;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.BufferAttribute(u, 2)); g.setAttribute('normal', new THREE.BufferAttribute(q, 3));
  return g;
}

/** Build the reassembled arena. gap = 0: one mesh per ROM shape (same object structure as the original, so draw order matches); gap > 0: one group per tile, spread apart. */
export function buildArena(lib, tm, { gap = 0, shell = true } = {}) {
  const root = new THREE.Group(), tiles = new Map();
  const add = (parent, ranges, key) => { const m = new THREE.Mesh(geom(tm, ranges), materialFor(lib, ranges.mtl)); m.userData.key = key; parent.add(m); return m; };
  if (gap === 0) {
    const byShape = new Map();
    const take = (rec) => { for (const g of rec.mesh.groups) { const k = g.shape + '|' + g.mtl; let a = byShape.get(k); if (!a) { a = []; a.mtl = g.mtl; a.shape = g.shape; byShape.set(k, a); } a.push({ v0: g.v0, n: g.n }); } };
    if (shell) take({ mesh: tm.meta.shell });
    for (const t of tm.meta.tiles) take(t);
    [...byShape.values()].sort((a, b) => a.shape - b.shape).forEach(r => add(root, r, r.shape));
  } else {
    for (const t of tm.meta.tiles) {
      const g = new THREE.Group(); g.position.set(t.cx * gap / tm.meta.size, 0, t.cy * gap / tm.meta.size); g.userData.tile = t; root.add(g); tiles.set(t.id, g);
      const by = new Map();
      for (const gr of t.mesh.groups) { const k = gr.shape + '|' + gr.mtl; let a = by.get(k); if (!a) { a = []; a.mtl = gr.mtl; by.set(k, a); } a.push({ v0: gr.v0, n: gr.n }); }
      for (const r of by.values()) add(g, r, t.id);
    }
    if (shell) { const g = new THREE.Group(); root.add(g); const by = new Map(); for (const gr of tm.meta.shell.groups) { const k = gr.shape + '|' + gr.mtl; let a = by.get(k); if (!a) { a = []; a.mtl = gr.mtl; by.set(k, a); } a.push({ v0: gr.v0, n: gr.n }); } for (const r of by.values()) add(g, r, 'shell'); }
  }
  return { root, tiles };
}

/** Step across the border between two tiles from their sampled surface profiles (half units): max |difference| in world units, null when a side has no surface. */
export function borderStep(a, b) {
  let m = 0, n = 0; if (a.length !== b.length) return null;
  for (let i = 0; i < a.length; i++) { if (a[i] === null || b[i] === null) { if (a[i] !== b[i]) return null; continue; } m = Math.max(m, Math.abs(a[i] - b[i]) / 2); n++; }
  return n ? m : null;
}

const SIDE = { N: { axis: 2, at: 0, n: [0, -1] }, S: { axis: 2, at: 1, n: [0, 1] }, W: { axis: 0, at: 0, n: [-1, 0] }, E: { axis: 0, at: 1, n: [1, 0] } };
/** vertical face test from positions (vertex normals are smoothed with the top surface, so one half of a skirt quad can fail a normal test) */
const verticalFace = (pos, i) => { const ax = pos[i * 3], ay = pos[i * 3 + 1], az = pos[i * 3 + 2], ux = pos[(i + 1) * 3] - ax, uy = pos[(i + 1) * 3 + 1] - ay, uz = pos[(i + 1) * 3 + 2] - az, vx = pos[(i + 2) * 3] - ax, vy = pos[(i + 2) * 3 + 1] - ay, vz = pos[(i + 2) * 3 + 2] - az, nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz); return l > 1e-6 && Math.abs(ny) / l < 0.25; };
/** The dirt skirt of one side of a tile: its vertical triangles that face outwards on that cell edge and reach down to the arena floor (y <= -40). [{g, i}] = group and first vertex. Lab preview only: used to wall the stage in on every side. */
export function skirtTris(tm, tile, side) {
  const m = tm.meta, cell = m.cell, sd = SIDE[side], out = [], base = sd.axis === 0 ? m.origin[0] + tile.cx * cell : m.origin[2] + tile.cy * cell, line = base + sd.at * cell; let ymin = 1e9;
  if (!tile.mesh) return out;
  for (const g of tile.mesh.groups) for (let k = 0; k + 2 < g.n; k += 3) {
    const i = g.v0 + k; let ok = true, lo = 1e9, nx = 0, ny = 0, nz = 0;
    for (let q = 0; q < 3; q++) { const v = i + q; if (Math.abs(tm.pos[v * 3 + sd.axis] - line) > 4) ok = false; lo = Math.min(lo, tm.pos[v * 3 + 1]); nx += tm.nor[v * 3] / 32767; ny += tm.nor[v * 3 + 1] / 32767; nz += tm.nor[v * 3 + 2] / 32767; }
    if (ok && verticalFace(tm.pos, i)) { out.push({ g, i }); ymin = Math.min(ymin, lo); } }
  return ymin <= -40 ? out : [];   // a skirt reaches down to the arena floor; faces that stop above it are cliff steps, not a skirt
}
/** Highest y of the tile's geometry within 4 units of one cell edge (the true rim height there: the sampled meshEdge profile can be a few units lower on tiles with a grass lip), or null. Lab preview only: the wall top meets this. */
export function edgeTop(tm, tile, side) { if (tile.xf) { side = srcSide(tile.xf, side); tile = tile.src; }   /* a turned tile: test the source geometry on the source side */
  const m = tm.meta, cell = m.cell, sd = SIDE[side], base = sd.axis === 0 ? m.origin[0] + tile.cx * cell : m.origin[2] + tile.cy * cell, line = base + sd.at * cell; let top = null;
  if (!tile.mesh) return null;
  for (const g of tile.mesh.groups) for (let k = 0; k < g.n; k++) { const v = g.v0 + k; if (Math.abs(tm.pos[v * 3 + sd.axis] - line) <= 4) top = Math.max(top ?? -1e9, tm.pos[v * 3 + 1]); }
  return top;
}
/** Does the tile already carry a skirt on that side? Looser than skirtTris (the rock skirts slant and bulge a little): any outward-leaning triangle near the side line that reaches the arena floor. */
export function hasSkirt(tm, tile, side) { if (tile.xf) { side = srcSide(tile.xf, side); tile = tile.src; }   /* a turned tile: test the source geometry on the source side */
  const m = tm.meta, cell = m.cell, sd = SIDE[side], base = sd.axis === 0 ? m.origin[0] + tile.cx * cell : m.origin[2] + tile.cy * cell, line = base + sd.at * cell; let n = 0;
  if (!tile.mesh) return false;
  for (const g of tile.mesh.groups) for (let k = 0; k + 2 < g.n; k += 3) { const i = g.v0 + k; let near = true, lo = 1e9, d = 0; for (let q = 0; q < 3; q++) { const v = i + q; if (Math.abs(tm.pos[v * 3 + sd.axis] - line) > 30) near = false; lo = Math.min(lo, tm.pos[v * 3 + 1]); d += tm.nor[v * 3] / 32767 * sd.n[0] + tm.nor[v * 3 + 2] / 32767 * sd.n[1]; } if (near && lo <= -40 && verticalFace(tm.pos, i)) n++; }
  return n >= 2;
}
/** Material name of the skirt a tile already has on that side (same test as hasSkirt), or null. */
export function skirtMtl(tm, tile, side) { if (tile.xf) { side = srcSide(tile.xf, side); tile = tile.src; }   /* a turned tile: test the source geometry on the source side */
  const m = tm.meta, cell = m.cell, sd = SIDE[side], base = sd.axis === 0 ? m.origin[0] + tile.cx * cell : m.origin[2] + tile.cy * cell, line = base + sd.at * cell; let n = 0, mtl = null;
  if (!tile.mesh) return null;
  for (const g of tile.mesh.groups) for (let k = 0; k + 2 < g.n; k += 3) { const i = g.v0 + k; let near = true, lo = 1e9; for (let q = 0; q < 3; q++) { const v = i + q; if (Math.abs(tm.pos[v * 3 + sd.axis] - line) > 30) near = false; lo = Math.min(lo, tm.pos[v * 3 + 1]); } if (near && lo <= -40 && verticalFace(tm.pos, i)) { n++; mtl = g.mtl; } }
  return n >= 2 ? mtl : null;
}
/** Horizontal (top surface) triangles of a tile: [{g, i}] and the highest y. Used for pit floors. */
export function floorTris(tm, tile) {
  const out = []; let top = -1e9, area = 0; if (!tile.mesh) return { tris: out, top, area };
  for (const g of tile.mesh.groups) for (let k = 0; k + 2 < g.n; k += 3) { const i = g.v0 + k, P = [0, 1, 2].map(q => [tm.pos[(i + q) * 3], tm.pos[(i + q) * 3 + 1], tm.pos[(i + q) * 3 + 2]]), u = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], v = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]], ny = u[2] * v[0] - u[0] * v[2], l = Math.hypot(u[1] * v[2] - u[2] * v[1], ny, u[0] * v[1] - u[1] * v[0]); if (l > 1e-6 && Math.abs(ny) / l > 0.95) { out.push({ g, i }); area += Math.abs(u[2] * v[0] - u[0] * v[2]) / 2; top = Math.max(top, P[0][1], P[1][1], P[2][1]); } }
  // only the biggest level counts as the floor: a tile with a prop or a raised piece has horizontal triangles 100+ units apart, and moving the highest to the target left the real floor under the stage floor (pieces hanging below the walls, user bug 2026-12-04)
  const lv = new Map(); for (const t of out) { const y = tm.pos[t.i * 3 + 1], a2 = (() => { const q = [0, 1, 2].map(k => [tm.pos[(t.i + k) * 3], tm.pos[(t.i + k) * 3 + 2]]); return Math.abs((q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1])) / 2; })(), key = Math.round(y / 3); const e = lv.get(key) || { a: 0, t: [], top: -1e9 }; e.a += a2; e.t.push(t); e.top = Math.max(e.top, y); lv.set(key, e); }
  if (lv.size > 1) { const best = [...lv.values()].sort((x, y) => y.a - x.a)[0]; return { tris: best.t, top: best.top, area: best.a }; }
  return { tris: out, top, area };   // area: the top surface's size in square units (a full 100 x 100 cell = 10000)
}
/** Catalogue of north-edge skirts (the other sides are this one turned): entries {tm, tile, tris, edge} of flat-edged tiles of any arena in `tms` (a list of tile maps). */
export function skirtCatalogue(tms, texOf = null, opt = {}) {
  const { texKeep = 0.6, area: areaMin = 0.97, maxTris = 8 } = opt;
  const cat = { N: [], S: [], W: [], E: [] };
  for (const tm of tms) for (const t of tm.meta.tiles) for (const side of ['N']) { const e = t.meshEdge?.[side]; if (!e || e.some(v => v === null)) continue; const tris = skirtTris(tm, t, side); if (tris.length < 2 || tris.length > maxTris) continue;   // a clean full-width skirt: the faces fill their bounding box (no stair steps or stray wedges)
    const ax = SIDE[side].axis === 0 ? 2 : 0; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, area = 0;
    for (const { i } of tris) { const P = [0, 1, 2].map(q => [tm.pos[(i + q) * 3 + ax], tm.pos[(i + q) * 3 + 1]]); for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } area += Math.abs((P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1])) / 2; }
    if (x1 - x0 < 95 || area < areaMin * (x1 - x0) * (y1 - y0) || rectCoverage(tm, tris, ax, x0, x1, y0, y1) < COVER_MIN) continue; cat[side].push({ tm, tile: t, tris, edge: e, y0, y1 }); }
  if (texOf) { const n = new Map(); for (const side in cat) for (const c of cat[side]) for (const { g } of c.tris) { const k = texOf(g.mtl); n.set(k, (n.get(k) || 0) + 1); } const top = Math.max(...n.values()); for (const side in cat) cat[side] = cat[side].filter(c => c.tris.every(({ g }) => n.get(texOf(g.mtl)) >= texKeep * top)); }   // keep the common dirt art: no waterfall or ledge-water skirts
  return cat;
}
/** Best catalogue skirt for an edge profile `e` (9 samples, half units): the one whose top is the smallest at or above the edge's mean height (it is moved down to meet the edge, so the art is never scaled); when none is tall enough the tallest is moved up and `stack` tells how far the next copy goes down. Returns {...entry, dy, stack}. */
/** pen(entry): extra cost, e.g. colour distance to the stage family's own wall. */
export function pickSkirt(cat, side, e, rnd = Math.random, pen = null, slack = 0) {
  const target = e.reduce((a, v) => a + v, 0) / e.length / 2, list = cat[side]; if (!list.length) return null;
  const top = c => c.y1; let best = [], bs = 1e9;
  const costs = list.map(c => { const t = top(c); return (t >= target - 1 ? t - target : (target - t) * 3 + 60) + (pen ? pen(c) : 0); }); bs = Math.min(...costs);
  list.forEach((c, i) => { if (costs[i] <= bs + 1e-6 + slack) best.push(c); });   // slack = WALL VARIETY: every skirt within `slack` cost units of the best is a candidate (the family's wall palette), one drawn at random
  const c = best[Math.floor(rnd() * best.length)], t = top(c), dy = target - t; return { ...c, dy, h: c.y1 - c.y0, d: bs };   // h: the skirt's own height, so the caller can stack copies down to the arena floor (y = -80) whatever its bottom is
}
/** Build a board from placements [{tm, tile, cx, cy}]: each library tile is moved so its cell block lands at board cell (cx, cy) (cell size 100). Heights are not changed. */
export function buildPlaced(lib, placements, origin = [-450, -450], floor = null, { rail: railOn = true } = {}) {   // floor: arena floor level; with it NOTHING is built below it (triangles wholly under it are left out, the rest clamped to it), design choice, lab preview
  const lip = lipFilter(placements, origin), rail = railOn ? railFilter(placements, origin) : null;   // rail: floating electric-floor rails are left out (lipfilter.js railFilter)
  const root = new THREE.Group(), by = new Map();
  for (const p of placements) {
    if (p.shell) { for (const g of p.tm.meta.shell.groups) { const k = g.shape + '|' + g.mtl; let a = by.get(k); if (!a) { a = { shape: g.shape, mtl: g.mtl, parts: [] }; by.set(k, a); } a.parts.push({ tm: p.tm, v0: g.v0, n: g.n, dx: 0, dz: 0 }); } continue; }
    if (p.floor) {   // pit floor: the flat top surface of a ground tile, moved to y = dyTo (cell block to the board cell), no scaling
      const m = p.floor.tm.meta, tm = p.floor.tm, dx = origin[0] + p.cx * m.cell - (m.origin[0] + p.floor.tile.cx * m.cell), dz = origin[1] + p.cy * m.cell - (m.origin[2] + p.floor.tile.cy * m.cell), dy = p.dyTo - p.floor.top;
      for (const { g, i } of p.floor.tris) { const ex = [0, 1, 2].map(q => { const v = i + q; return { x: tm.pos[v * 3] + dx, y: tm.pos[v * 3 + 1] + dy, z: tm.pos[v * 3 + 2] + dz, u: tm.uv[v * 2], v: tm.uv[v * 2 + 1], nx: tm.nor[v * 3] / 32767, ny: tm.nor[v * 3 + 1] / 32767, nz: tm.nor[v * 3 + 2] / 32767 }; }); const key = g.shape + '|' + g.mtl; let a = by.get(key); if (!a) { a = { shape: g.shape, mtl: g.mtl, parts: [] }; by.set(key, a); } a.parts.push({ ex, n: 3 }); }
      continue; }
    if (p.strip) {   // flat closing strips at small ground steps (design choice, lab preview): a vertical quad per segment from the higher ground down under the lower, in the wall material, nothing above the ground
      const g = p.strip.ref.g, tm = p.strip.ref.tm, i0 = p.strip.ref.i, uv = [0, 1, 2].map(q => [tm.uv[(i0 + q) * 2], tm.uv[(i0 + q) * 2 + 1]]), key = g.shape + '|' + g.mtl; let a0 = by.get(key); if (!a0) { a0 = { shape: g.shape, mtl: g.mtl, parts: [] }; by.set(key, a0); }
      for (const s of p.strip.segs) { let a = a0; if (s.mtl && !p.strip.wall) { const k2 = s.shape + '|' + s.mtl; a = by.get(k2); if (!a) { a = { shape: s.shape, mtl: s.mtl, parts: [] }; by.set(k2, a); } }   /* strips take the art of the higher ground (one texel, so the face is a flat band of its colour), unless strip.wall asks for the old dark wall */
        const V = (x, y, z, k) => ({ x, y, z, u: a === a0 ? uv[k][0] : s.u, v: a === a0 ? uv[k][1] : s.v, nx: s.nx, ny: 0, nz: s.nz }), tl = V(s.x0, s.hi - 0.3, s.z0, 0), tr = V(s.x1, s.hi - 0.3, s.z1, 1), bl = V(s.x0, s.lo - 4, s.z0, 2), br = V(s.x1, s.lo - 4, s.z1, 2);
        const flip = (s.nx > 0 || s.nz > 0) !== (s.nx !== 0);   // winding so the front face looks toward the lower side
        a.parts.push({ ex: flip ? [tl, bl, tr] : [tl, tr, bl], n: 3, dbl: true }); a.parts.push({ ex: flip ? [tr, bl, br] : [tr, br, bl], n: 3, dbl: true }); }
      continue; }
    if (p.skirt) {   // a skirt is copied vertex by vertex (turned by rot quarter turns about the cell centre, moved by dy) and cropped at the arena floor: the art is never scaled
      const m = p.skirt.tm.meta, tm = p.skirt.tm, dx = origin[0] + p.cx * m.cell - (m.origin[0] + p.skirt.tile.cx * m.cell), dz = origin[1] + p.cy * m.cell - (m.origin[2] + p.skirt.tile.cy * m.cell), sx = m.origin[0] + (p.skirt.tile.cx + 0.5) * m.cell, sz = m.origin[2] + (p.skirt.tile.cy + 0.5) * m.cell;
      let lidDone = false;
      for (const { g, i } of p.skirt.tris) {
        let poly = [0, 1, 2].map(q => { const v = i + q; let rx = tm.pos[v * 3] - sx, rz = tm.pos[v * 3 + 2] - sz, nx = tm.nor[v * 3] / 32767, nz = tm.nor[v * 3 + 2] / 32767; for (let r = 0; r < (p.rot || 0); r++) { [rx, rz] = [-rz, rx]; [nx, nz] = [-nz, nx]; } return { x: sx + rx + dx + (p.off?.[0] || 0), y: tm.pos[v * 3 + 1] + (p.dy || 0), z: sz + rz + dz + (p.off?.[1] || 0), u: tm.uv[v * 2], v: tm.uv[v * 2 + 1], nx, ny: tm.nor[v * 3 + 1] / 32767, nz }; });
        const polys = [];   // the wall cut into 8 slabs along its length when it follows a slope: each vertex is then moved up / down by the rim profile (a shear, the art is never scaled)
        const clipR = (pl, key, lo, hi) => { for (const [sgn, lim] of [[1, lo], [-1, hi]]) { const next = []; for (let q = 0; q < pl.length; q++) { const A = pl[q], B = pl[(q + 1) % pl.length], da = sgn * (A[key] - lim), db = sgn * (B[key] - lim); if (da >= 0) next.push(A); if ((da >= 0) !== (db >= 0)) { const u = da / (da - db), L = kk => A[kk] + (B[kk] - A[kk]) * u; next.push({ x: L('x'), y: L('y'), z: L('z'), u: L('u'), v: L('v'), nx: L('nx'), ny: L('ny'), nz: L('nz') }); } } pl = next; if (pl.length < 3) return []; } return pl; };
        if (p.clip) poly = clipR(poly, p.clip.ax, p.clip.lo, p.clip.hi);
        if (poly.length < 3) continue;
        if (p.lid && p.prof && poly.length && !lidDone) { lidDone = true;   // WALL LID (seam fix, 2026-12-06): the wall stands 2 units outside the cell border, so between the ground edge and the wall top there is a 2-unit gap that shows the sky at oblique angles (thin light-blue lines along every wall top). A flat ribbon at the wall top, one quad per profile slab, closes it (mesh check: labs/mapbuilder/meshcheck.js; 0 holes after, hundreds before).
          const { ax, c0, vals, base } = p.prof, cr = ax === 'x' ? 'z' : 'x', oc = ax === 'x' ? (p.off?.[1] || 0) : (p.off?.[0] || 0), top = p.skirt.y1 + (p.dy || 0), ref = poly.reduce((m, V) => (V.y > m.y ? V : m), poly[0]), Cw = poly[0][cr], Cb = Cw - oc;
          if (oc) { const key = p.skirt.tris[0].g.shape + '|' + p.skirt.tris[0].g.mtl; let al = by.get(key); if (!al) { al = { shape: p.skirt.tris[0].g.shape, mtl: p.skirt.tris[0].g.mtl, parts: [] }; by.set(key, al); }
            for (let s = 0; s < 8; s++) { const mk = (k, c) => { const q = { u: ref.u, v: ref.v, nx: 0, ny: 1, nz: 0, y: top + vals[k] - base }; q[ax] = c0 + k * 12.5; q[cr] = c; return q; }, A = mk(s, Cb), B = mk(s + 1, Cb), C = mk(s + 1, Cw), D = mk(s, Cw);
              const e1 = [B.x - A.x, B.y - A.y, B.z - A.z], e2 = [D.x - A.x, D.y - A.y, D.z - A.z], ny = e1[2] * e2[0] - e1[0] * e2[2], up = ny >= 0; al.parts.push({ ex: up ? [A, B, C] : [A, C, B], n: 3, dbl: true }); al.parts.push({ ex: up ? [A, C, D] : [A, D, C], n: 3, dbl: true }); } } }
        if (p.prof) { const { ax, c0, vals, base } = p.prof; for (let s = 0; s < 8; s++) { const sl = clipR(poly, ax, c0 + s * 12.5, c0 + (s + 1) * 12.5); if (sl.length < 3) continue; polys.push(sl.map(V => { const f = Math.min(8, Math.max(0, (V[ax] - c0) / 12.5)), n0 = Math.min(7, Math.floor(f)), h = vals[n0] + (vals[n0 + 1] - vals[n0]) * (f - n0); return { ...V, y: V.y + h - base }; })); } } else polys.push(poly);
        for (const poly1 of polys) {
          poly = poly1;
        const FLOOR = -80, out = []; for (let k = 0; k < poly.length; k++) { const A = poly[k], B = poly[(k + 1) % poly.length], ia = A.y >= FLOOR, ib = B.y >= FLOOR; if (ia) out.push(A); if (ia !== ib) { const t = (FLOOR - A.y) / (B.y - A.y), L = key => A[key] + (B[key] - A[key]) * t; out.push({ x: L('x'), y: FLOOR, z: L('z'), u: L('u'), v: L('v'), nx: L('nx'), ny: L('ny'), nz: L('nz') }); } }
        if (out.length < 3) continue; const ex = []; for (let k = 1; k + 1 < out.length; k++) ex.push(out[0], out[k], out[k + 1]);
        const key = g.shape + '|' + g.mtl; let a = by.get(key); if (!a) { a = { shape: g.shape, mtl: g.mtl, parts: [] }; by.set(key, a); } a.parts.push({ ex, n: ex.length, dbl: true });
        }
      }
      continue; }
    const sb = p.tile.synth?.src, T0 = sb ? (sb.src || sb) : (p.tile.src || p.tile), XK = (sb ? sb.xf : p.tile.xf) || 0, m = p.tm.meta, dx = origin[0] + p.cx * m.cell - (m.origin[0] + T0.cx * m.cell), dz = origin[1] + p.cy * m.cell - (m.origin[2] + T0.cy * m.cell), xs = XK ? { rot: XK & 3, mir: XK >= 4, sc: [m.origin[0] + (T0.cx + 0.5) * m.cell, m.origin[2] + (T0.cy + 0.5) * m.cell] } : {}; if (p.tile.synth) xs.dy = p.tile.synth.off / 2;   // a shifted structure tile (shifttile.js): the source geometry moved up / down
    const top = p.tile.h9?.[0] ? Math.max(...p.tile.h9[0]) : 1e9, hi = top - (xs.dy || 0) + 40, lo = -82 - (xs.dy || 0);   /* a shifted structure tile: its h9 top is shifted but the mesh y is the source's, so both limits move by the same dy (else the roof of a shifted House was cut away as 'stray') */   // stray tile pieces (props, poles, planes far below the arena floor) are not part of the generated stage: a triangle wholly under the floor or reaching 40+ units above the cell's own ground is left out (lab preview, design choice)
    for (const g of T0.mesh.groups) {
      const k = g.shape + '|' + g.mtl; let a = by.get(k); if (!a) { a = { shape: g.shape, mtl: g.mtl, parts: [] }; by.set(k, a); }
      const tm = p.tm, bad = [];
      for (let q = 0; q + 2 < g.n; q += 3) { const y0 = tm.pos[(g.v0 + q) * 3 + 1], y1 = tm.pos[(g.v0 + q + 1) * 3 + 1], y2 = tm.pos[(g.v0 + q + 2) * 3 + 1]; if (Math.max(y0, y1, y2) > hi || Math.max(y0, y1, y2) < lo) bad.push(q); }
      const rp = rail && isRailGroup(g) ? { rail: p } : null;
      if (!bad.length) { a.parts.push({ tm: p.tm, v0: g.v0, n: g.n, dx, dz, low: p.keepLow, ...xs, ...rp }); continue; }
      let from = 0; for (const q of [...bad, g.n]) { if (q > from) a.parts.push({ tm: p.tm, v0: g.v0 + from, n: q - from, dx, dz, low: p.keepLow, ...xs, ...rp }); from = q + 3; }   // the good runs between the left-out triangles
    }
  }
  for (const a of [...by.values()].sort((x, y) => x.shape - y.shape)) {
    let nv = 0; for (const q of a.parts) nv += q.n;
    const dblAt = []; let pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), nor = new Float32Array(nv * 3), lowTri = new Uint8Array(Math.ceil(nv / 3) + 1); let o = 0;
    for (const q of a.parts) {
      if (q.low) for (let i = 0; i < q.n; i += 3) lowTri[Math.floor((o + i) / 3)] = 1;   // ground of a playable cell: its part below the floor is kept (flattened onto the floor), not dropped
      if (q.ex) { for (let i = 0; i < q.n; i++) { const e = q.ex[i]; pos[(o + i) * 3] = e.x; pos[(o + i) * 3 + 1] = e.y; pos[(o + i) * 3 + 2] = e.z; uv[(o + i) * 2] = e.u; uv[(o + i) * 2 + 1] = e.v; nor[(o + i) * 3] = e.nx; nor[(o + i) * 3 + 1] = e.ny; nor[(o + i) * 3 + 2] = e.nz; } if (q.dbl) for (let i = 0; i + 2 < q.n; i += 3) dblAt.push(o + i); o += q.n; continue; }
      for (let i = 0; i < q.n; i++) {
        const s = q.v0 + i, rot = q.rot || 0; let px = q.tm.pos[s * 3], pz = q.tm.pos[s * 3 + 2], nx = q.tm.nor[s * 3] / 32767, nz = q.tm.nor[s * 3 + 2] / 32767;
        if (rot || q.mir) { const sx = q.sc[0], sz = q.sc[1]; let rx = px - sx, rz = pz - sz; if (q.mir) { rx = -rx; nx = -nx; } for (let r = 0; r < rot; r++) { [rx, rz] = [-rz, rx]; [nx, nz] = [-nz, nx]; } px = sx + rx; pz = sz + rz; }   // quarter turn: (x, z) -> (-z, x)
        pos[(o + i) * 3] = px + q.dx; pos[(o + i) * 3 + 1] = q.tm.pos[s * 3 + 1] + (q.dy || 0); pos[(o + i) * 3 + 2] = pz + q.dz;
        uv[(o + i) * 2] = q.tm.uv[s * 2]; uv[(o + i) * 2 + 1] = q.tm.uv[s * 2 + 1];
        nor[(o + i) * 3] = nx; nor[(o + i) * 3 + 1] = q.tm.nor[s * 3 + 1] / 32767; nor[(o + i) * 3 + 2] = nz;
      }
      if (q.mir) for (let i = 0; i + 2 < q.n; i += 3) { const a = (o + i + 1), b = (o + i + 2); for (const [arr, w] of [[pos, 3], [nor, 3], [uv, 2]]) for (let c = 0; c < w; c++) { const t = arr[a * w + c]; arr[a * w + c] = arr[b * w + c]; arr[b * w + c] = t; } }   // a mirror reverses the winding: swap the 2nd and 3rd vertex of each triangle
      o += q.n;
    }
    if (rail) {   // floating rails (railFilter): triangles of rail parts the board does not support are cut out; dblAt / lowTri follow
      const dropT = new Set(); let o2 = 0;
      for (const q of a.parts) { if (q.rail) for (let i = 0; i + 2 < q.n; i += 3) { const t = o2 + i; if (rail(q.rail, pos[t * 3], pos[t * 3 + 1], pos[t * 3 + 2], pos[t * 3 + 3], pos[t * 3 + 4], pos[t * 3 + 5], pos[t * 3 + 6], pos[t * 3 + 7], pos[t * 3 + 8])) dropT.add(t); } o2 += q.n; }
      if (dropT.size) { const map = new Int32Array(nv).fill(-1), n2 = nv - dropT.size * 3, p2 = new Float32Array(n2 * 3), u2 = new Float32Array(n2 * 2), r2 = new Float32Array(n2 * 3), l2 = new Uint8Array(Math.ceil(n2 / 3) + 1); let w = 0;
        for (let t = 0; t + 2 < nv; t += 3) { if (dropT.has(t)) continue; map[t] = w; for (let j = 0; j < 3; j++) { for (let c = 0; c < 3; c++) { p2[(w + j) * 3 + c] = pos[(t + j) * 3 + c]; r2[(w + j) * 3 + c] = nor[(t + j) * 3 + c]; } for (let c = 0; c < 2; c++) u2[(w + j) * 2 + c] = uv[(t + j) * 2 + c]; } l2[w / 3] = lowTri[t / 3]; w += 3; }
        for (let k = 0; k < dblAt.length; k++) dblAt[k] = map[dblAt[k]];
        pos = p2; uv = u2; nor = r2; lowTri = l2; nv = n2; } }
    if (lip || dblAt.length) {   // reversed copies of the wall triangles and of the lip triangles (lipFilter): solid from both sides
      const LS = new Set(dblAt); for (let q = 0; q + 2 < nv; q += 3) if (lip && lip(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2], pos[q * 3 + 3], pos[q * 3 + 4], pos[q * 3 + 5], pos[q * 3 + 6], pos[q * 3 + 7], pos[q * 3 + 8])) LS.add(q);
      const L = [...LS];
      if (L.length) { const n2 = nv + L.length * 3, p2 = new Float32Array(n2 * 3), u2 = new Float32Array(n2 * 2), r2 = new Float32Array(n2 * 3), l2 = new Uint8Array(Math.ceil(n2 / 3) + 1); p2.set(pos); u2.set(uv); r2.set(nor); l2.set(lowTri);
        L.forEach((q, k) => { const d = nv + k * 3; l2[d / 3] = lowTri[q / 3]; [0, 2, 1].forEach((src, v) => { for (let c = 0; c < 3; c++) { p2[(d + v) * 3 + c] = pos[(q + src) * 3 + c]; r2[(d + v) * 3 + c] = -nor[(q + src) * 3 + c]; } for (let c = 0; c < 2; c++) u2[(d + v) * 2 + c] = uv[(q + src) * 2 + c]; }); });
        pos = p2; uv = u2; nor = r2; lowTri = l2; nv = n2; } }
    let P = pos, U2 = uv, N3 = nor;
    if (floor !== null) {   // nothing below the floor: whole triangles under it are dropped, triangles crossing it are clamped to it
      const keep = []; for (let q = 0; q + 2 < nv; q += 3) if (lowTri[q / 3] || Math.max(pos[q * 3 + 1], pos[(q + 1) * 3 + 1], pos[(q + 2) * 3 + 1]) >= floor - 0.5) keep.push(q);
      if (keep.length * 3 !== nv) { P = new Float32Array(keep.length * 9); U2 = new Float32Array(keep.length * 6); N3 = new Float32Array(keep.length * 9); keep.forEach((q, k) => { for (let j = 0; j < 3; j++) { for (let c = 0; c < 3; c++) { P[(k * 3 + j) * 3 + c] = pos[(q + j) * 3 + c]; N3[(k * 3 + j) * 3 + c] = nor[(q + j) * 3 + c]; } U2[(k * 3 + j) * 2] = uv[(q + j) * 2]; U2[(k * 3 + j) * 2 + 1] = uv[(q + j) * 2 + 1]; } }); }
      for (let i = 1; i < P.length; i += 3) if (P[i] < floor) P[i] = floor;
      if (!P.length) continue;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U2, 2)); g.setAttribute('normal', new THREE.BufferAttribute(N3, 3));
    const mesh = new THREE.Mesh(g, materialFor(lib, a.mtl)); mesh.userData = { shape: a.shape, mtl: a.mtl }; root.add(mesh);
  }
  return root;
}
