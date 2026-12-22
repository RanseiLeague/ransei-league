// TILE BORDER SIGNATURES and TEXTURE COLOURS of the map builder as PURE modules (no fs): ported 1:1 from tools/map_tile_edges.py and tools/map_tex_colours.py (which stay as the reference; golden test core/test/mapbuilder_edges_golden.test.ts).
// Used by the in-browser builder (step 'maplibrary') and by tools/map_edges_js.mjs. Float32 scalar arithmetic of the numpy original is reproduced with Math.fround where numpy keeps float32 (the triangle's own scalars).
//   edgeSigs({ maps: [{ id, meta (tiles.json parsed), bin: Uint8Array (tiles.bin) }], materials (library.json materials), tex: hash -> { w, h, data: RGBA Uint8Array }, flips: [0, 1] }) -> { sigs, flip, agreement }
//   texColours(hashes, tex) -> { hash: [r, g, b] }   (opaque pixels only; hashes sorted)
const P = 32, SEG = 8, D = 2, f32 = Math.fround;
const roundHE = x => { const f = Math.floor(x), d = x - f; return d < 0.5 ? f : d > 0.5 ? f + 1 : (f % 2 === 0 ? f : f + 1); };   // Python / numpy round(): half to even
const pymod = (a, b) => { const r = a % b; return r !== 0 && (r < 0) !== (b < 0) ? r + b : r; };
function render(meta, pos, uv, tile, flip, materials, tex) {
  const cell = meta.cell, ox = meta.origin[0], oz = meta.origin[2], x0 = ox + tile.cx * cell, z0 = oz + tile.cy * cell, depth = new Float64Array(P * P).fill(-1e9), col = new Uint8Array(P * P * 4);
  const xs = Array.from({ length: P }, (_, i) => x0 + (i + 0.5) * cell / P), zs = Array.from({ length: P }, (_, i) => z0 + (i + 0.5) * cell / P);
  for (const g of tile.mesh.groups) {
    const m = materials[g.mtl]; if (!m) continue; const T = tex(m.tex), th = T.h, tw = T.w;
    for (let t = 0; t < g.n / 3 | 0; t++) {
      const i = g.v0 + t * 3, a0 = pos[i * 3], a1 = pos[i * 3 + 1], a2 = pos[i * 3 + 2], b0 = pos[i * 3 + 3], b1 = pos[i * 3 + 4], b2 = pos[i * 3 + 5], c0 = pos[i * 3 + 6], c1 = pos[i * 3 + 7], c2 = pos[i * 3 + 8];
      const bc2 = f32(b2 - c2), ac0 = f32(a0 - c0), cb0 = f32(c0 - b0), ac2 = f32(a2 - c2), ca2 = f32(c2 - a2);
      const d = f32(f32(bc2 * ac0) + f32(cb0 * ac2)); if (Math.abs(d) < 1e-9) continue;
      for (let zi = 0; zi < P; zi++) for (let xi = 0; xi < P; xi++) {
        const X = xs[xi], Z = zs[zi], l1 = (bc2 * (X - c0) + cb0 * (Z - c2)) / d, l2 = (ca2 * (X - c0) + ac0 * (Z - c2)) / d, l3 = 1 - l1 - l2;
        if (!(l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6)) continue;
        const k = zi * P + xi, y = l1 * a1 + l2 * b1 + l3 * c1; if (!(y >= depth[k] - 1e-3)) continue;
        const u = l1 * uv[i * 2] + l2 * uv[i * 2 + 2] + l3 * uv[i * 2 + 4], v = l1 * uv[i * 2 + 1] + l2 * uv[i * 2 + 3] + l3 * uv[i * 2 + 5];
        const px = Math.floor(pymod(u, 1.0) * tw) % tw, py = Math.floor(pymod(flip ? v : 1 - v, 1.0) * th) % th, s = (py * tw + px) * 4;
        depth[k] = y; col[k * 4] = T.data[s]; col[k * 4 + 1] = T.data[s + 1]; col[k * 4 + 2] = T.data[s + 2]; col[k * 4 + 3] = T.data[s + 3];
      }
    }
  }
  return col;
}
const px = (col, r, c) => (r * P + c) * 4;
function sig(col) {
  const out = {};
  const get = { N: (d, c) => px(col, d, c), S: (d, c) => px(col, P - D + d, c), W: (d, r) => px(col, r, d), E: (d, r) => px(col, r, P - D + d) };   // (depth index, position along the side)
  for (const side of ['N', 'S', 'W', 'E']) {
    const segs = [];
    for (let k = 0; k < SEG; k++) {
      const lo = Math.floor(k * P / SEG), hi = Math.floor((k + 1) * P / SEG); let n = 0, r = 0, g = 0, b = 0;
      for (let d = 0; d < D; d++) for (let c = lo; c < hi; c++) { const s = get[side](d, c); if (col[s + 3] > 128) { n++; r += col[s]; g += col[s + 1]; b += col[s + 2]; } }
      segs.push(n === 0 ? null : [roundHE(r / n), roundHE(g / n), roundHE(b / n)]);
    }
    out[side] = segs;
  }
  return out;
}
const diff = (a, b) => { let s = 0, n = 0; for (let i = 0; i < a.length; i++) { const p = a[i], q = b[i]; if (p && q) { s += Math.sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2) / 441.7; n++; } } return n ? s / n : 0; };
function agreement(res) {
  let s = 0, n = 0;
  for (const [tid, a] of Object.entries(res)) { const [m, c] = tid.split(':'), [cx, cy] = c.split(',').map(Number); for (const [dx, dy, A, B] of [[1, 0, 'E', 'W'], [0, 1, 'S', 'N']]) { const b = res[`${m}:${cx + dx},${cy + dy}`]; if (b) { s += diff(a[A], b[B]); n++; } } }
  return s / Math.max(1, n);
}
export function edgeSigs({ maps, materials, tex, flips = [0, 1] }) {
  const texc = new Map(), T = h => { let t = texc.get(h); if (!t) texc.set(h, t = tex(h)); return t; };
  let best = null;
  for (const flip of flips) {
    const res = {};
    for (const mp of [...maps].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const meta = mp.meta, n = meta.nVerts, ab = mp.bin.buffer.slice(mp.bin.byteOffset, mp.bin.byteOffset + mp.bin.byteLength), pos = new Float32Array(ab, meta.bin.pos, n * 3), uv = new Float32Array(ab, meta.bin.uv, n * 2);
      for (const t of meta.tiles) { if (t.mesh.n === 0) continue; res[t.id] = sig(render(meta, pos, uv, t, flip, materials, T)); }
    }
    const a = agreement(res); if (best === null || a < best.agreement) best = { agreement: a, flip, sigs: res };
  }
  return best;
}
export function texColours(hashes, tex) {
  const out = {};
  for (const h of [...hashes].sort()) { const t = tex(h); let n = 0, r = 0, g = 0, b = 0; for (let i = 0; i < t.w * t.h; i++) if (t.data[i * 4 + 3] > 128) { n++; r += t.data[i * 4]; g += t.data[i * 4 + 1]; b += t.data[i * 4 + 2]; } if (n) out[h] = [roundHE(r / n), roundHE(g / n), roundHE(b / n)]; }
  return out;
}
