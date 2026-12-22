// CRYSTAL WALL (user decision B, 2026-12-05; design choice "crystal floors get crystal walls"): flat, then jagged wall pieces for Warp Ruins (family 34) floors, built from the ROM's own crystal rock.
// The ROM's 34_xx arenas have no flat wall faces (their walls are irregular rock: rim tiles + cliff geometry), so the generator synthesises skirt pieces in the catalogue's own format from MEASURED values of that rock geometry:
//   wallStats(tms)  = the dominant wall material, its texture density (uv per world unit) and, for the ragged edge, the depth deviation / feature size of the rock faces (all read from the tile meshes, nothing hand-tuned),
//   crystalPiece()  = one skirt piece (N side of a synthetic tile): a grid of triangles over x 0..100 and y -80+..top, the outer columns / top row flat (so neighbours, corners and the rim line meet), the inside displaced outward (-z) by a deterministic value noise of the measured amplitude.
// Pure maths on { pos, uv, nor, meta, tiles[].mesh.groups[] } records (the tile library format), no three.js: unit-tested in core/test/mapbuilder_crystalwall.test.ts.
export const COLS = 8;   // 12.5-unit columns: the wall renderer cuts a skirt into 8 slabs along its length when it follows a slope (tiles.js buildPlaced prof), so vertices already sit on the slab borders
/** Wall-like triangles of the tile library records `tms` ({ pos, uv, nor, meta: { tiles } }): near-vertical rock faces with at least 20 units of height. -> { mtl, shape, n, uvPerUnit, depthSigma, feature } or null. */
export function wallStats(tms) {
  const by = new Map(); let n = 0;
  for (const tm of tms) for (const t of tm.meta.tiles) for (const g of t.mesh?.groups || []) for (let k = 0; k + 2 < g.n; k += 3) {
    const i = g.v0 + k, P = [0, 1, 2].map(q => [tm.pos[(i + q) * 3], tm.pos[(i + q) * 3 + 1], tm.pos[(i + q) * 3 + 2]]), U = [0, 1, 2].map(q => [tm.uv[(i + q) * 2], tm.uv[(i + q) * 2 + 1]]);
    const a = P[1].map((v, c) => v - P[0][c]), b = P[2].map((v, c) => v - P[0][c]), nx = a[1] * b[2] - a[2] * b[1], ny = a[2] * b[0] - a[0] * b[2], nz = a[0] * b[1] - a[1] * b[0], len = Math.hypot(nx, ny, nz); if (len < 1e-6) continue;
    const height = Math.max(...P.map(p => p[1])) - Math.min(...P.map(p => p[1])); if (Math.abs(ny / len) > 0.3 || height < 20) continue;
    const uvA = Math.abs((U[1][0] - U[0][0]) * (U[2][1] - U[0][1]) - (U[2][0] - U[0][0]) * (U[1][1] - U[0][1])) / 2, key = g.shape + '|' + g.mtl; let e = by.get(key); if (!e) by.set(key, e = { shape: g.shape, mtl: g.mtl, area: 0, uvArea: 0, tris: [] });
    e.area += len / 2; e.uvArea += uvA; e.tris.push({ tm, i }); n++;
  }
  if (!by.size) return null;
  const top = [...by.values()].sort((x, y) => y.area - x.area)[0], uvPerUnit = Math.sqrt(top.uvArea / top.area);
  // depth deviation: for each wall triangle the horizontal distance of its centre from the best vertical plane through its tile's wall triangles along the dominant horizontal axis; feature size = mean horizontal edge length
  const dev = []; let edge = 0, ne = 0; const groups = new Map();
  for (const { tm, i } of top.tris) { const c = [0, 1, 2].map(q => [tm.pos[(i + q) * 3], tm.pos[(i + q) * 3 + 1], tm.pos[(i + q) * 3 + 2]]); const key = tm.meta.id + ':' + Math.floor(c[0][0] / 100) + ',' + Math.floor(c[0][2] / 100); (groups.get(key) || groups.set(key, []).get(key)).push(c);
    for (let q = 0; q < 3; q++) { const A = c[q], B = c[(q + 1) % 3], h = Math.hypot(A[0] - B[0], A[2] - B[2]); if (h > 1) { edge += h; ne++; } } }
  for (const cs of groups.values()) { const zs = cs.flatMap(c => c.map(p => p[2])), xs = cs.flatMap(c => c.map(p => p[0])), sx = Math.max(...xs) - Math.min(...xs), sz = Math.max(...zs) - Math.min(...zs), ax = sx >= sz ? 2 : 0, vs = cs.flatMap(c => c.map(p => p[ax])), mean = vs.reduce((a, b) => a + b, 0) / vs.length; for (const v of vs) dev.push(v - mean); }
  const depthSigma = dev.length ? Math.sqrt(dev.reduce((a, v) => a + v * v, 0) / dev.length) : 0;
  return { mtl: top.mtl, shape: top.shape, n, uvPerUnit, depthSigma, feature: ne ? edge / ne : 12.5 };
}

// ---- the synthetic pieces ----
const hash = (a, b, c) => { let h = (Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f)) >>> 0; h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
const smooth = t => t * t * (3 - 2 * t);
/** Deterministic value noise in [0, 1] on a lattice of `spacing` world units (x, y), seeded. */
export const valueNoise = (seed, spacing) => (x, y) => { const gx = x / spacing, gy = y / spacing, ix = Math.floor(gx), iy = Math.floor(gy), fx = smooth(gx - ix), fy = smooth(gy - iy), a = hash(seed, ix, iy), b = hash(seed, ix + 1, iy), c = hash(seed, ix, iy + 1), d = hash(seed, ix + 1, iy + 1); return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy; };
/** Depth (units outward, towards -z) of the rock at (x, y) of a piece: 0 on the left / right columns and on the top / bottom rows (neighbours, the rim line and the stacked copies meet there), `amp` x noise inside. */
export const depthAt = (x, y, y0, y1, noise, amp) => { const edge = Math.min(x, 100 - x, y - y0, y1 - y); return amp ? amp * noise(x, y) * Math.min(1, edge / 12.5) : 0; };
/** Pieces in one tile-library-like record: variants = [{ top, seed }] -> { tm: { meta, pos, uv, nor }, entries: [{ tm, tile, tris: [{g, i}], edge, y0, y1, crystal: true }] }. N side of a synthetic tile at cell (0, 0) (x 0..100 at z 0, the face looks to -z), the catalogue's own format.
 *  stats = wallStats(); amp = outward depth scale in units (0 = flat; the measured rock deviation sigma x 2, mean = sigma), floorY = bottom of the piece. */
export function crystalPieces(stats, { variants = [{ top: 150, seed: 1 }, { top: 150, seed: 2 }, { top: 150, seed: 3 }, { top: 237, seed: 4 }, { top: 237, seed: 5 }, { top: 237, seed: 6 }], amp = 0, floorY = -87.5, rowStep = 25 } = {}) {
  const pos = [], uv = [], nor = [], entries = [], tm = { meta: { id: 'crystal', cell: 100, origin: [0, 0, 0], tiles: [] }, pos: null, uv: null, nor: null }, s = stats.uvPerUnit, step = 100 / COLS;
  for (const [vi, { top, seed }] of variants.entries()) {
    const noise = valueNoise(seed, Math.max(25, stats.feature)), rows = Math.max(1, Math.round((top - floorY) / rowStep)), ys = Array.from({ length: rows + 1 }, (_, r) => floorY + (top - floorY) * r / rows), v0 = pos.length / 3;
    const P = (c, r) => { const x = c * step, y = ys[r]; return [x, y, -depthAt(x, y, floorY, top, noise, amp)]; };
    const N = (c, r) => { if (!amp) return [0, 0, -32767]; const h = 1, a = depthAt(c * step + h, ys[r], floorY, top, noise, amp), b = depthAt(c * step - h, ys[r], floorY, top, noise, amp), cc = depthAt(c * step, ys[r] + h, floorY, top, noise, amp), d = depthAt(c * step, ys[r] - h, floorY, top, noise, amp), nx = -(a - b) / (2 * h), ny = -(cc - d) / (2 * h), l = Math.hypot(nx, ny, 1); return [nx / l * 32767, ny / l * 32767, -32767 / l]; };
    const push = (c, r) => { const [x, y, z] = P(c, r), n = N(c, r); pos.push(x, y, z); uv.push(x * s + vi * 0.131, y * s); nor.push(Math.round(n[0]), Math.round(n[1]), Math.round(n[2])); };
    for (let r = 0; r < rows; r++) for (let c = 0; c < COLS; c++) { push(c, r); push(c, r + 1); push(c + 1, r); push(c + 1, r); push(c, r + 1); push(c + 1, r + 1); }   // both triangles wind to the -z (outward) normal like the ROM's N skirts
    const g = { shape: stats.shape, mtl: stats.mtl, v0, n: rows * COLS * 6 }, tris = []; for (let k = 0; k < g.n; k += 3) tris.push({ g, i: v0 + k });
    entries.push({ tm, tile: { cx: 0, cy: 0, id: 'crystal' + vi }, tris, edge: Array(9).fill(top * 2), y0: floorY, y1: top, crystal: true });
  }
  tm.pos = Float32Array.from(pos); tm.uv = Float32Array.from(uv); tm.nor = Int16Array.from(nor);
  return { tm, entries };
}
