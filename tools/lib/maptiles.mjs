// TILE LIBRARY of the map builder, as a PURE module (no fs, no clock, no Node API): cuts every ROM battle arena into cell-aligned tiles. Used by tools/map_tiles.mjs (files under _out/mapbuilder)
// and by the in-browser builder (builder/src, step 'maplibrary'), so the player's build makes byte-identical files. Input: the player's own exported maps; output: file bytes, never committed.
//   buildTileLibrary({ maps: [{ id, grid, objText, mtlText, ds, textures: { pngName: bytes } }], themes: { id: [theme names] }, sizes: [1], write: [1], verify: false, report: false, onMap })
//     -> { files: Map(path -> Uint8Array) (library.json is NOT included: write JSON.stringify(library)), library, report }   paths: maps/<id>/tiles.{json,bin} (sizes N > 1 under maps_N/), tex/<hash>.png
//   verify / report (default true): the top-down proof and the seam statistics that only feed report.json; they never change the written files.

// ---------- SHA-1 (sync, pure JS: the same digests in Node and in the browser) ----------
export function sha1Hex(input) {
  const msg = typeof input === 'string' ? new TextEncoder().encode(input) : input, ml = msg.length, nb = (((ml + 8) >> 6) + 1) * 16, view = new DataView(new ArrayBuffer(nb * 4));
  for (let i = 0; i < ml; i++) view.setUint8(i, msg[i]); view.setUint8(ml, 0x80); view.setUint32(nb * 4 - 4, (ml * 8) >>> 0); view.setUint32(nb * 4 - 8, Math.floor(ml / 0x20000000));
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0; const x = new Uint32Array(80), rol = (v, n) => (v << n) | (v >>> (32 - n));
  for (let i = 0; i < nb; i += 16) {
    for (let t = 0; t < 16; t++) x[t] = view.getUint32((i + t) * 4); for (let t = 16; t < 80; t++) x[t] = rol(x[t - 3] ^ x[t - 8] ^ x[t - 14] ^ x[t - 16], 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let t = 0; t < 80; t++) { const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d, k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6, tmp = (rol(a, 5) + f + e + k + x[t]) >>> 0; e = d; d = c; c = rol(b, 30) >>> 0; b = a; a = tmp; }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map(v => v.toString(16).padStart(8, '0')).join('');
}

// ---------- OBJ ----------
// A vertex is [x, y, z, u, v, nx, ny, nz]. The export is flat-shaded: every triangle owns its 3 vertices.
function parseObj(text) {
  const P = [], T = [], N = [], groups = []; let cur = null, shape = -1, mtl = null;
  const open = () => { cur = { shape: Math.max(shape, 0), mtl, tris: [] }; groups.push(cur); };
  for (const line of text.split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'v') P.push([+t[1], +t[2], +t[3]]);
    else if (t[0] === 'vt') T.push([+t[1], +t[2]]);
    else if (t[0] === 'vn') N.push([+t[1], +t[2], +t[3]]);
    else if (t[0] === 'g') { shape++; cur = null; }
    else if (t[0] === 'usemtl') { mtl = t[1]; cur = null; }
    else if (t[0] === 'f') {
      if (!cur) open();
      const vs = t.slice(1).map(s => { const [a, b, c] = s.split('/').map(Number); const p = P[a - 1], u = T[b - 1] || [0, 0], n = N[c - 1] || [0, 1, 0]; return [p[0], p[1], p[2], u[0], u[1], n[0], n[1], n[2]]; });
      for (let i = 1; i + 1 < vs.length; i++) cur.tris.push([vs[0], vs[i], vs[i + 1]]);
    }
  }
  return groups;
}

// ---------- plane clipping (affine interpolation is exact for DS texturing) ----------
const EPS = 1e-4, BACKDROP_AREA = 40000, SMALL_AREA = 10000;           // a source triangle bigger than 4 cells is a backdrop / under-island plane, not part of the playable surface
function lerpV(a, b, c, axis) {                                   // intersection with plane coordinate c; always interpolated from the lower endpoint so both neighbours get bit-identical vertices
  if (a[axis] > b[axis]) [a, b] = [b, a];
  const t = (c - a[axis]) / (b[axis] - a[axis]), o = new Array(8);
  for (let i = 0; i < 8; i++) o[i] = a[i] + (b[i] - a[i]) * t;
  o[axis] = c; return o;
}
function split(poly, axis, c) {                                   // -> [lo (<= c), hi (>= c)]
  const d = poly.map(v => { const x = v[axis] - c; return Math.abs(x) < EPS ? 0 : x; });
  if (d.every(x => x === 0)) {                                    // a wall standing exactly on the cut plane belongs to the side it hangs from: opposite to the way it faces (its visible side is the lower neighbour)
    const na = poly.reduce((a, v) => a + v[axis === 0 ? 5 : 7], 0);
    return na >= 0 ? [poly, null] : [null, poly];
  }
  if (d.every(x => x <= 0)) return [poly, null];
  if (d.every(x => x >= 0)) return [null, poly];
  const lo = [], hi = [];
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length, a = poly[i], b = poly[j];
    if (d[i] <= 0) lo.push(d[i] === 0 ? snap(a, axis, c) : a);
    if (d[i] >= 0) hi.push(d[i] === 0 ? snap(a, axis, c) : a);
    if ((d[i] < 0 && d[j] > 0) || (d[i] > 0 && d[j] < 0)) { const m = lerpV(a, b, c, axis); lo.push(m); hi.push(m); }
  }
  return [lo.length >= 3 ? lo : null, hi.length >= 3 ? hi : null];
}
function snap(v, axis, c) { if (v[axis] === c) return v; const o = v.slice(); o[axis] = c; return o; }
function area(p) { let a = 0; for (let i = 1; i + 1 < p.length; i++) { const ux = p[i][0] - p[0][0], uy = p[i][1] - p[0][1], uz = p[i][2] - p[0][2], vx = p[i + 1][0] - p[0][0], vy = p[i + 1][1] - p[0][1], vz = p[i + 1][2] - p[0][2]; a += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); } return a; }
/** Split one polygon by the sorted plane list; yields {seg, poly}: seg 0 = below the first plane, bounds.length = above the last. */
function slab(poly, axis, bounds) {
  const out = []; let cur = poly;
  for (let i = 0; i < bounds.length && cur; i++) { const [lo, hi] = split(cur, axis, bounds[i]); if (lo) out.push({ seg: i, poly: lo }); cur = hi; }
  if (cur) out.push({ seg: bounds.length, poly: cur });
  return out;
}

// ---------- map ----------
/** one map from its inputs: { id, grid (grid.json parsed), objText (mesh.obj), mtlText (mesh.mtl), ds (mesh.ds.json parsed, or {}), textures: { pngName: Uint8Array } } */
function loadMap(inp) {
  const groups = parseObj(inp.objText), mtl = {}; let m = null;
  for (const line of inp.mtlText.split('\n')) { const t = line.trim().split(/\s+/); if (t[0] === 'newmtl') m = mtl[t[1]] = {}; else if (t[0] === 'map_Kd' && m) m.png = t[1]; }
  return { id: inp.id, grid: inp.grid, groups, ds: inp.ds || {}, mtl, textures: inp.textures || {} };
}
const isOpaque = (map, name) => { const a = map.ds[name]; return !(a && (a.xl || a.cull === 0)); };
const cellAt = (grid, x, y) => grid.cells[y * grid.w + x];                         // cells are row-major (checked in loadMap)

/** Cut one map into tiles of n x n cells. tiles[] = {cx, cy, w, h, tris:[{g, v}]}; shell = everything outside the footprint. */
function cut(map, n) {
  const { grid } = map, S = grid.transform.cell_size, [ox, , oz] = grid.transform.origin;
  const tw = Math.ceil(grid.w / n), th = Math.ceil(grid.h / n);
  const bx = [], bz = [];
  for (let i = 0; i <= tw; i++) bx.push(ox + Math.min(i * n, grid.w) * S);
  for (let j = 0; j <= th; j++) bz.push(oz + Math.min(j * n, grid.h) * S);
  const tiles = new Map(), shell = []; let srcTris = 0, outTris = 0, clipped = 0, srcArea = 0, outArea = 0;
  map.groups.forEach((g, gi) => {
    for (const tri of g.tris) {
      srcTris++; const ta = area(tri); srcArea += ta;
      const pieces = [];
      for (const a of slab(tri, 0, bx)) for (const b of slab(a.poly, 2, bz)) pieces.push({ sx: a.seg, sz: b.seg, poly: b.poly });
      if (pieces.length > 1) clipped++;
      for (const p of pieces) {
        const ar = area(p.poly); if (ar < 1e-4) continue;
        outArea += ar;
        const inside = p.sx >= 1 && p.sx <= tw && p.sz >= 1 && p.sz <= th;
        let bucket;
        if (inside) { const k = (p.sz - 1) * tw + (p.sx - 1); bucket = tiles.get(k) || tiles.set(k, []).get(k); } else bucket = shell;
        for (let i = 1; i + 1 < p.poly.length; i++) { const v = [p.poly[0], p.poly[i], p.poly[i + 1]]; if (area(v) >= 1e-5) { bucket.push({ g: gi, v, a: ta }); outTris++; } }
      }
    }
  });
  const list = [];
  for (let tz = 0; tz < th; tz++) for (let tx = 0; tx < tw; tx++) list.push({ tx, tz, cx: tx * n, cy: tz * n, w: Math.min(n, grid.w - tx * n), h: Math.min(n, grid.h - tz * n), tris: tiles.get(tz * tw + tx) || [] });
  return { n, tw, th, tiles: list, shell, S, ox, oz, stats: { srcTris, outTris, clipped, srcArea, outArea } };
}

// ---------- measurement ----------
function inTri(v, x, z, tol) {                                     // barycentric in xz; returns y at (x, z) or null
  const [a, b, c] = v, d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(d) < 1e-9) return null;
  const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l3 = 1 - l1 - l2;
  if (l1 < -tol || l2 < -tol || l3 < -tol) return null;
  return { y: l1 * a[1] + l2 * b[1] + l3 * c[1], u: l1 * a[3] + l2 * b[3] + l3 * c[3], v: l1 * a[4] + l2 * b[4] + l3 * c[4], ny: l1 * a[6] + l2 * b[6] + l3 * c[6] };
}
const topAt = (tris, x, z, ok, tol = 1e-4) => { let best = null; for (const t of tris) { if (!ok(t)) continue; const r = inTri(t.v, x, z, tol); if (r && (best === null || r.y > best)) best = r.y; } return best; };
const layersAt = (tris, x, z, ok) => {                        // distinct up-facing surface layers over a point (12 units apart), top first: {y, big (backdrop-size triangles only), a (largest source triangle area)}
  const ys = []; for (const t of tris) { if (!ok(t)) continue; const r = inTri(t.v, x, z, 1e-6); if (r && r.ny > 0.3) ys.push([r.y, t.a]); }
  ys.sort((a, b) => b[0] - a[0]); const L = [];
  for (const [y, a] of ys) { const l = L[L.length - 1]; if (l && l.y - y <= 12) l.a = Math.max(l.a, a); else L.push({ y, a }); }
  return L.filter((l, i) => i === 0 || l.a <= BACKDROP_AREA);   // a lower layer made only of backdrop-size triangles is an under-island plane, not structure
};

/** Grid ground height at a world point (piecewise bilinear over the 3x3 vertex lattice of the cell; h[j*3+i], i along +x, j along +z). */
function gridY(grid, S, ox, oz, x, z) {
  const fx = (x - ox) / S, fz = (z - oz) / S, cx = Math.min(grid.w - 1, Math.max(0, Math.floor(fx))), cy = Math.min(grid.h - 1, Math.max(0, Math.floor(fz)));
  const c = cellAt(grid, cx, cy), u = Math.min(1, Math.max(0, (fx - cx) * 2)), v = Math.min(1, Math.max(0, (fz - cy) * 2));
  const i = Math.min(1, Math.floor(u)), j = Math.min(1, Math.floor(v)), a = u - i, b = v - j, H = c.h;
  return (H[j * 3 + i] * (1 - a) + H[j * 3 + i + 1] * a) * (1 - b) + (H[(j + 1) * 3 + i] * (1 - a) + H[(j + 1) * 3 + i + 1] * a) * b;
}

/** Sample the surface along one tile edge (9 points per cell edge, 12.5 units) -> int array in half units, null where the tile has no top surface. */
function edgeProfile(tile, side, ctx) {
  const { S, ox, oz, ok, n } = ctx, len = (side === 'N' || side === 'S' ? tile.w : tile.h) * 8, out = [];
  const x0 = ox + tile.cx * S, z0 = oz + tile.cy * S, x1 = x0 + tile.w * S, z1 = z0 + tile.h * S;
  for (let i = 0; i <= len; i++) {
    const t = i / len; let x, z;
    if (side === 'N') { x = x0 + (x1 - x0) * t; z = z0; } else if (side === 'S') { x = x0 + (x1 - x0) * t; z = z1; }
    else if (side === 'W') { x = x0; z = z0 + (z1 - z0) * t; } else { x = x1; z = z0 + (z1 - z0) * t; }
    const y = topAt(tile.tris, x, z, ok, 1e-3); out.push(y === null ? null : Math.round(y * 2));
  }
  return out;
}

function classify(tile, ctx) {
  const { grid, S, ox, oz, ok } = ctx;
  if (!tile.tris.length) return { cls: 'empty', samples: 0, layers: 0, residual: 0, over: 0 };
  const sx = tile.w * 5, sz = tile.h * 5; let hits = 0, multi = 0, maxRes = 0, maxOver = 0, miss = 0;
  for (let j = 0; j < sz; j++) for (let i = 0; i < sx; i++) {
    const x = ox + (tile.cx + (i + 0.5) / 5) * S, z = oz + (tile.cy + (j + 0.5) / 5) * S, L = layersAt(tile.tris, x, z, ok);
    if (!L.length) { miss++; continue; }
    hits++;
    const r = L[0].y - gridY(grid, S, ox, oz, x, z);
    if (L.length > 1 && !(L[0].a < SMALL_AREA && r <= 40)) multi++;                  // a small piece hovering over the ground (canopy, rock top) is decoration, not a second level maxOver = Math.max(maxOver, r); maxRes = Math.max(maxRes, Math.abs(r));
  }
  const frac = hits / (sx * sz), multiFrac = multi / Math.max(1, hits);
  let cls = 'clean';
  if (frac < 0.6) cls = 'sparse'; else if (multiFrac > 0.08) cls = 'multilevel'; else if (maxOver > 40) cls = 'tall'; else if (maxRes > 8) cls = 'decor';
  return { cls, coverage: +frac.toFixed(2), multiFrac: +multiFrac.toFixed(2), residual: +maxRes.toFixed(1), over: +maxOver.toFixed(1) };
}

/** Top-down z-buffer proof: rasterise both triangle sets at `step` units, compare depth, material and UV per pixel. */
function raster(tris, x0, z0, W, H, step, ok) {
  const depth = new Float32Array(W * H).fill(-1e9), mat = new Int16Array(W * H).fill(-1), U = new Float32Array(W * H), V = new Float32Array(W * H);
  for (const t of tris) {
    if (!ok(t)) continue;
    const [a, b, c] = t.v, minx = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - x0) / step - 0.5)), maxx = Math.min(W - 1, Math.ceil((Math.max(a[0], b[0], c[0]) - x0) / step)),
      minz = Math.max(0, Math.floor((Math.min(a[2], b[2], c[2]) - z0) / step - 0.5)), maxz = Math.min(H - 1, Math.ceil((Math.max(a[2], b[2], c[2]) - z0) / step));
    for (let j = minz; j <= maxz; j++) for (let i = minx; i <= maxx; i++) {
      const r = inTri(t.v, x0 + (i + 0.5) * step, z0 + (j + 0.5) * step, 1e-7); if (!r) continue;
      const k = j * W + i; if (r.y > depth[k] + 1e-3 || (Math.abs(r.y - depth[k]) <= 1e-3 && t.g > mat[k])) { depth[k] = r.y; mat[k] = t.g; U[k] = r.u; V[k] = r.v; }
    }
  }
  return { depth, mat, U, V };
}

// ---------- verdict helpers ----------
const edgeKey = e => e.map(v => v === null ? 'n' : v).join(',');
function gridEdges(grid, tile) {                                    // heights along each side from the logic grid (3 values per cell edge, 2k+1 for k cells), world units
  const out = { N: [], S: [], W: [], E: [] };
  for (let i = 0; i < tile.w; i++) { const n = cellAt(grid, tile.cx + i, tile.cy), s = cellAt(grid, tile.cx + i, tile.cy + tile.h - 1); for (const k of i ? [1, 2] : [0, 1, 2]) { out.N.push(n.h[k]); out.S.push(s.h[6 + k]); } }
  for (let j = 0; j < tile.h; j++) { const w = cellAt(grid, tile.cx, tile.cy + j), e = cellAt(grid, tile.cx + tile.w - 1, tile.cy + j); for (const k of j ? [1, 2] : [0, 1, 2]) { out.W.push(w.h[k * 3]); out.E.push(e.h[k * 3 + 2]); } }
  return out;
}

// ---------- write ----------
const enc = new TextEncoder();
const concat = parts => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
const bytesOf = ta => new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength);
function writeMap(map, res, themes, files) {
  const dir = (res.n === 1 ? 'maps' : `maps_${res.n}`) + '/' + map.id;
  let nV = 0; const all = [res.shell, ...res.tiles.map(t => t.tris)];
  for (const a of all) nV += a.length * 3;
  const pos = new Float32Array(nV * 3), uv = new Float32Array(nV * 2), nor = new Int16Array(nV * 3); let vi = 0;
  const put = tris => {
    const groups = []; let last = null; const start = vi;
    const sorted = tris.map((t, i) => [t, i]).sort((a, b) => a[0].g - b[0].g || a[1] - b[1]).map(x => x[0]);   // group the fragments by source shape, keeping the ROM draw order
    for (const t of sorted) {
      if (!last || last.g !== t.g) { last = { shape: map.groups[t.g].shape, mtl: map.groups[t.g].mtl, v0: vi, n: 0, g: t.g }; groups.push(last); }
      for (const v of t.v) { pos.set(v.slice(0, 3), vi * 3); uv.set(v.slice(3, 5), vi * 2); const l = Math.hypot(v[5], v[6], v[7]) || 1; nor.set([v[5] / l, v[6] / l, v[7] / l].map(x => Math.round(x * 32767)), vi * 3); vi++; }
      last.n += 3;
    }
    return { v0: start, n: vi - start, groups: groups.map(({ shape, mtl, v0, n }) => ({ shape, mtl, v0, n })) };
  };
  const shell = put(res.shell);
  const tiles = res.tiles.map(t => ({ ...t.meta, mesh: put(t.tris) }));
  const buf = concat([bytesOf(pos), bytesOf(uv), bytesOf(nor)]);
  files.set(dir + '/tiles.bin', buf);
  const json = { format: 1, map: map.id, size: res.n, w: map.grid.w, h: map.grid.h, cell: res.S, origin: [res.ox, 0, res.oz], tw: res.tw, th: res.th, themes, nVerts: nV,
    bin: { pos: 0, uv: nV * 12, nor: nV * 12 + nV * 8, bytes: buf.length }, shell, tiles };
  const jb = enc.encode(JSON.stringify(json)); files.set(dir + '/tiles.json', jb);
  return { bytesBin: buf.length, bytesJson: jb.length };
}


/** Cut every map (see the header). */
/** Arenas the ROM catalog marks DEBUG / duplicate (used by the review lab and the game's original pool). */
export const DEBUG_ARENAS = new Set(['10_01', '05_01', '01_01', '31_03', '00_01', '30_01', '31_01', '31_02', '31_04', '39_01']);
export function buildTileLibrary({ maps, themes = {}, families = [], sizes = [1, 2, 3], write = [1, 2, 3], verify = true, report: wantReport = true, onMap = null }) {
  const SIZES = sizes, WRITE = new Set(write), VERIFY = verify && wantReport, files = new Map(), THEMES = themes;
  const library = { format: 1, maps: {}, materials: {}, textures: {} }, report = { generated: 'pure', maps: {} }, rows = [], famOf = new Map(); for (const f of families) for (const m of f.maps) famOf.set(m, f.id);
  for (const inp of maps) {
    const id = inp.id, map = loadMap(inp), S = map.grid.transform.cell_size, [ox, , oz] = map.grid.transform.origin;
    const gridOk = map.grid.cells.every((c, i) => c.x === i % map.grid.w && c.y === Math.floor(i / map.grid.w));
    if (!gridOk) throw new Error(id + ': cells are not row-major');
    const ok = t => isOpaque(map, map.groups[t.g].mtl);
    // materials and textures (deduplicated by content hash across all maps)
    for (const [name, m] of Object.entries(map.mtl)) {
      const data = m.png && map.textures[m.png]; if (!data) continue; const hash = sha1Hex(data).slice(0, 12);
      if (!library.textures[hash]) { library.textures[hash] = { bytes: data.length, uses: 0 }; files.set('tex/' + hash + '.png', data); }
      library.textures[hash].uses++; library.materials[name] = { tex: hash, ds: map.ds[name] || null };
    }
    const mrep = { w: map.grid.w, h: map.grid.h, tris: map.groups.reduce((s, g) => s + g.tris.length, 0), groups: new Set(map.groups.map(g => g.shape)).size, materials: Object.keys(map.mtl).length,
      playable: map.grid.cells.filter(c => !c.margin).length, hasStarts: map.grid.starts.filter(s => s.slot >= 0).length > 0, sizes: {} };
    for (const n of SIZES) {
      const res = cut(map, n), ctx = { grid: map.grid, S, ox, oz, ok, n };
      const st = res.stats, rep = { tiles: res.tiles.length, srcTris: st.srcTris, outTris: st.outTris, clippedTris: st.clipped, areaErr: +((st.outArea - st.srcArea) / st.srcArea).toExponential(2),
        shellTris: res.shell.length, classes: {}, edgeProfiles: 0 };
      const edgeSet = new Set(), edgeAll = [];
      for (const t of res.tiles) {
        const c = classify(t, ctx), E = {}, GE = gridEdges(map.grid, t);
        for (const s of ['N', 'S', 'W', 'E']) { E[s] = edgeProfile(t, s, ctx); }
        const cells = []; for (let j = 0; j < t.h; j++) for (let i = 0; i < t.w; i++) cells.push(cellAt(map.grid, t.cx + i, t.cy + j));
        t.meta = { id: `${id}:${t.cx},${t.cy}`, cx: t.cx, cy: t.cy, w: t.w, h: t.h, theme: id, cls: c.cls, quality: c, playable: cells.some(x => !x.margin), hadObject: cells.some(x => x.obj > 0 && x.obj !== 255 && x.obj !== 65535),
          terrain: cells.map(x => x.terrain), margin: cells.map(x => x.margin), h9: cells.map(x => x.h), gridEdge: GE, meshEdge: E,
          hash: sha1Hex(JSON.stringify(GE)).slice(0, 10) };
        rep.classes[c.cls] = (rep.classes[c.cls] || 0) + 1;
        if (t.meta.playable) { rep.playableClasses = rep.playableClasses || {}; rep.playableClasses[c.cls] = (rep.playableClasses[c.cls] || 0) + 1; }
        for (const s of ['N', 'S', 'W', 'E']) { const k = edgeKey(E[s]); edgeSet.add(k); edgeAll.push(k); }
      }
      rep.edgeProfiles = edgeSet.size; rep.edgeSlots = edgeAll.length;
      if (wantReport) {
      // seam metric in the original arrangement: surface step across every internal tile boundary (sampled every 2 units + at every boundary vertex)
      let introduced = 0, cliffs = 0, seamSamples = 0, seamBad = 0, seamMax = 0, tj = 0; const seamCells = [];
      const origTris = map.groups.flatMap((g, gi) => g.tris.map(v => ({ g: gi, v })));
      const byPos = new Map(res.tiles.map(t => [t.tx + ',' + t.tz, t]));
      const pairs = [];
      for (const t of res.tiles) { const r = byPos.get((t.tx + 1) + ',' + t.tz), d = byPos.get(t.tx + ',' + (t.tz + 1)); if (r) pairs.push([t, r, 'v']); if (d) pairs.push([t, d, 'h']); }
      for (const [a, b, o] of pairs) {
        const line = o === 'v' ? ox + b.cx * S : oz + b.cy * S, lo = o === 'v' ? oz + a.cy * S : ox + a.cx * S, len = (o === 'v' ? a.h : a.w) * S;
        const ts = new Set(); for (let i = 0; i <= len / 2; i++) ts.add(lo + i * 2);
        const va = new Set(), vb = new Set(), key = v => Math.round((o === 'v' ? v[2] : v[0]) * 1000);
        for (const [tl, set] of [[a, va], [b, vb]]) for (const t of tl.tris) for (const v of t.v) if (Math.abs(v[o === 'v' ? 0 : 2] - line) < 1e-3) { set.add(key(v)); ts.add(o === 'v' ? v[2] : v[0]); }
        for (const k of va) if (!vb.has(k)) tj++; for (const k of vb) if (!va.has(k)) tj++;
        const walls = [...a.tris, ...b.tris].filter(t => t.v.every(v => Math.abs(v[o === 'v' ? 0 : 2] - line) < 1e-3)).map(t => ({ lo: Math.min(...t.v.map(v => v[o === 'v' ? 2 : 0])), hi: Math.max(...t.v.map(v => v[o === 'v' ? 2 : 0])), y0: Math.min(...t.v.map(v => v[1])), y1: Math.max(...t.v.map(v => v[1])) }));
        const near = origTris.filter(t => { const c = t.v.map(v => v[o === 'v' ? 0 : 2]); return Math.min(...c) <= line + 1 && Math.max(...c) >= line - 1; });
        let worst = 0;
        for (const p of ts) {
          const x = o === 'v' ? line : p, z = o === 'v' ? p : line, ya = topAt(a.tris, x, z, ok, 1e-3), yb = topAt(b.tris, x, z, ok, 1e-3);
          if (ya === null || yb === null) continue;
          seamSamples++; let d = Math.abs(ya - yb);
          if (d > 0.5 && walls.some(w => p >= w.lo - 1e-3 && p <= w.hi + 1e-3 && w.y1 >= Math.max(ya, yb) - 0.5 && w.y0 <= Math.min(ya, yb) + 0.5)) { cliffs++; d = 0; }   // a wall standing on the cut line explains the step (a real cliff, not a crack)
          const xo = o === 'v' ? 0.05 : 0, zo = o === 'v' ? 0 : 0.05, yoA = topAt(near, x - xo, z - zo, ok, 1e-6), yoB = topAt(near, x + xo, z + zo, ok, 1e-6);
          if (yoA !== null && yoB !== null && Math.abs(Math.abs(yoA - yoB) - Math.abs(ya - yb)) > 1.5 && Math.abs(ya - yb) > 0.5 && d > 0) introduced++;   // the cut made a step the original surface does not have
          if (d > 0.5) seamBad++; worst = Math.max(worst, d);
        }
        seamMax = Math.max(seamMax, worst); if (worst > 0.5) seamCells.push([a.meta.id, b.meta.id, +worst.toFixed(1)]);
      }
      rep.seam = { samples: seamSamples, introducedSteps: introduced, cliffSamples: cliffs, badSamples: seamBad, maxStep: +seamMax.toFixed(2), tJunctionVerts: tj, badBoundaries: seamCells.length, boundaries: pairs.length, worst: seamCells.sort((a, b) => b[2] - a[2]).slice(0, 6) };
      }
      if (VERIFY) {
        const step = 2, x0 = ox - 4 * S, z0 = oz - 4 * S, W = Math.ceil((map.grid.w + 8) * S / step), H = Math.ceil((map.grid.h + 8) * S / step);
        const orig = map.groups.flatMap((g, gi) => g.tris.map(v => ({ g: gi, v })));
        const A = raster(orig, x0, z0, W, H, step, ok), B = raster([...res.shell, ...res.tiles.flatMap(t => t.tris)], x0, z0, W, H, step, ok);
        let cover = 0, same = 0, depthBad = 0, matBad = 0, uvBad = 0;
        for (let k = 0; k < W * H; k++) {
          if (A.mat[k] < 0 && B.mat[k] < 0) continue; cover++;
          if (A.mat[k] < 0 || B.mat[k] < 0) { depthBad++; continue; }
          const dd = Math.abs(A.depth[k] - B.depth[k]) > 0.01, mm = map.groups[A.mat[k]].mtl !== map.groups[B.mat[k]].mtl, uu = Math.abs(A.U[k] - B.U[k]) + Math.abs(A.V[k] - B.V[k]) > 1e-3;
          if (dd) depthBad++; else if (mm) matBad++; else if (uu) uvBad++; else same++;
        }
        rep.verify = { pixels: cover, identical: +(same / cover).toFixed(6), depthMismatch: depthBad, materialMismatch: matBad, uvMismatch: uvBad, step };
      }
      if (WRITE.has(n)) { const w = writeMap(map, res, THEMES[id] || [], files); rep.bytesBin = w.bytesBin; rep.bytesJson = w.bytesJson; }
      if (n === 1) rows.push({ id, w: map.grid.w, h: map.grid.h, playable: res.tiles.filter(t => !t.meta.margin[0] && t.meta.terrain[0] !== 26 && t.meta.cls !== 'empty').length, family: famOf.get(id) ?? '-', debug: DEBUG_ARENAS.has(id) });
      mrep.sizes[n] = rep;
    }
    // per-map cut verdict from the size-1 classification of playable cells
    const r1 = mrep.sizes[1]; if (r1 && r1.playableClasses) {
      const pc = r1.playableClasses, tot = Object.values(pc).reduce((a, b) => a + b, 0), good = (pc.clean || 0) + (pc.decor || 0), clean = pc.clean || 0;
      mrep.cutShare = +(good / tot).toFixed(2); mrep.cleanShare = +(clean / tot).toFixed(2);
      mrep.verdict = good / tot >= 0.9 ? 'clean' : good / tot >= 0.6 ? 'partial' : 'props';
    }
    report.maps[id] = mrep; library.maps[id] = { w: map.grid.w, h: map.grid.h, themes: THEMES[id] || [], playable: mrep.playable, tris: mrep.tris, verdict: mrep.verdict };
    onMap?.(`${id} ${mrep.verdict || '-'} tiles=${r1?.tiles} seam=${r1?.seam?.maxStep} px=${r1?.verify?.identical ?? '-'}`);
  }
  return { files, library, report, rows };
}
