// Pack mesh format "CQMB" v1: a GLB-like binary that maps straight onto three.js BufferGeometry.
// Little-endian; every typed-array section starts 4-byte aligned.
//
//   0   u32 magic 'CQMB'
//   4   u16 version (1)        6   u16 flags (bit0: indices are u32, otherwise u16)
//   8   u32 jsonLength (multiple of 4, padded with spaces)
//   12  u32 vertexCount   16 u32 indexCount   20 u32 groupCount
//   24  f32[6] bounds: minX minY minZ maxX maxY maxZ
//   48  JSON (materials)
//   ..  f32 positions[3*V] | f32 uvs[2*V] | i8 normals[3*V] (padded to 4) | indices | u32 groups[3*G]
//
// UVs follow the OBJ convention (v up, v = 1 - texelY/h) so three.js textures with default flipY work.
// Normals are signed-normalised int8 (BufferAttribute(normals, 3, true)).
import type { Model, Tri } from './nitro.ts';

export const MESH_MAGIC = 0x42514d43; // 'CQMB' little-endian
export const MESH_VERSION = 1;

export interface MeshMaterial {
  name: string;
  /** Pack path of the PNG, or null. */
  texture: string | null;
  /** Texture size in texels. */
  size: [number, number];
  /** GX texture param flags: repeat on S/T, mirror on S/T. */
  repeat: [boolean, boolean];
  mirror: [boolean, boolean];
}
export interface MeshGroup { materialIndex: number; indexStart: number; indexCount: number }
export interface MeshGeometryData {
  positions: Float32Array;
  uvs: Float32Array;
  /** Signed-normalised: pass `normalized = true` to BufferAttribute. */
  normals: Int8Array;
  indices: Uint16Array | Uint32Array;
  groups: MeshGroup[];
  materials: MeshMaterial[];
  /** [minX, minY, minZ, maxX, maxY, maxZ] */
  bounds: [number, number, number, number, number, number];
}

const pad4 = (n: number): number => (n + 3) & ~3;

/** Convert a parsed model into indexed, material-grouped arrays. `texturePath(materialIndex)` names the PNG. */
export function modelToGeometry(model: Model, texturePath: (mi: number) => string | null): MeshGeometryData {
  const byMat = new Map<number, Tri[]>();
  for (const me of model.meshes) {
    if (!byMat.has(me.material)) byMat.set(me.material, []);
    byMat.get(me.material)!.push(...me.tris);
  }
  const pos: number[] = [], uv: number[] = [], nrm: number[] = [];
  const index = new Map<string, number>();
  const idx: number[] = [];
  const groups: MeshGroup[] = [];
  const f32 = new Float32Array(1);
  const fr = (v: number): number => { f32[0] = v; return f32[0]; };
  const q = (v: number): number => Math.max(-127, Math.min(127, Math.round(v * 127)));
  for (const [mi, tris] of byMat) {
    const m = model.materials[mi];
    const w = (m && m.w) || 1, h = (m && m.h) || 1;
    const start = idx.length;
    for (const tri of tris) {
      for (const v of tri) {
        const px = fr(v.pos[0]), py = fr(v.pos[1]), pz = fr(v.pos[2]);
        const u = fr(v.uv[0] / w), t = fr(1 - v.uv[1] / h);
        const nx = q(v.nrm[0]), ny = q(v.nrm[1]), nz = q(v.nrm[2]);
        const key = px + ',' + py + ',' + pz + ',' + u + ',' + t + ',' + nx + ',' + ny + ',' + nz;
        let vi = index.get(key);
        if (vi === undefined) {
          vi = pos.length / 3;
          index.set(key, vi);
          pos.push(px, py, pz);
          uv.push(u, t);
          nrm.push(nx, ny, nz);
        }
        idx.push(vi);
      }
    }
    groups.push({ materialIndex: mi, indexStart: start, indexCount: idx.length - start });
  }
  const b: MeshGeometryData['bounds'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (pos[i + k] < b[k]) b[k] = pos[i + k];
      if (pos[i + k] > b[3 + k]) b[3 + k] = pos[i + k];
    }
  }
  if (!pos.length) b.fill(0);
  const materials: MeshMaterial[] = model.materials.map((m, i) => ({
    name: m.name,
    texture: texturePath(i),
    size: [m.w, m.h],
    repeat: [!!(m.texparam >>> 16 & 1), !!(m.texparam >>> 17 & 1)],
    mirror: [!!(m.texparam >>> 18 & 1), !!(m.texparam >>> 19 & 1)],
  }));
  return {
    positions: new Float32Array(pos), uvs: new Float32Array(uv), normals: new Int8Array(nrm),
    indices: pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), groups, materials, bounds: b,
  };
}

export function encodeMesh(g: MeshGeometryData): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ materials: g.materials }));
  const jsonLen = pad4(json.length);
  const V = g.positions.length / 3, I = g.indices.length, G = g.groups.length;
  const u32idx = g.indices instanceof Uint32Array;
  const sizes = [V * 12, V * 8, pad4(V * 3), pad4(I * (u32idx ? 4 : 2)), G * 12];
  const total = 48 + jsonLen + sizes.reduce((a, c) => a + c, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MESH_MAGIC, true);
  dv.setUint16(4, MESH_VERSION, true);
  dv.setUint16(6, u32idx ? 1 : 0, true);
  dv.setUint32(8, jsonLen, true);
  dv.setUint32(12, V, true);
  dv.setUint32(16, I, true);
  dv.setUint32(20, G, true);
  for (let i = 0; i < 6; i++) dv.setFloat32(24 + 4 * i, g.bounds[i], true);
  out.fill(0x20, 48, 48 + jsonLen);
  out.set(json, 48);
  let o = 48 + jsonLen;
  for (let i = 0; i < g.positions.length; i++, o += 4) dv.setFloat32(o, g.positions[i], true);
  for (let i = 0; i < g.uvs.length; i++, o += 4) dv.setFloat32(o, g.uvs[i], true);
  for (let i = 0; i < g.normals.length; i++) out[o + i] = g.normals[i] & 255;
  o += sizes[2];
  if (u32idx) for (let i = 0; i < I; i++, o += 4) dv.setUint32(o, g.indices[i], true);
  else for (let i = 0; i < I; i++, o += 2) dv.setUint16(o, g.indices[i], true);
  o = 48 + jsonLen + sizes[0] + sizes[1] + sizes[2] + sizes[3];
  for (const gr of g.groups) {
    dv.setUint32(o, gr.materialIndex, true); dv.setUint32(o + 4, gr.indexStart, true); dv.setUint32(o + 8, gr.indexCount, true);
    o += 12;
  }
  return out;
}

export function decodeMesh(bytes: Uint8Array): MeshGeometryData {
  // typed-array views need 4-byte alignment; copy if the caller's view is not aligned
  const b = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(0, true) !== MESH_MAGIC) throw new Error('not a CQMB mesh');
  if (dv.getUint16(4, true) !== MESH_VERSION) throw new Error('unsupported mesh version ' + dv.getUint16(4, true));
  const u32idx = (dv.getUint16(6, true) & 1) === 1;
  const jsonLen = dv.getUint32(8, true);
  const V = dv.getUint32(12, true), I = dv.getUint32(16, true), G = dv.getUint32(20, true);
  const bounds = [0, 1, 2, 3, 4, 5].map((i) => dv.getFloat32(24 + 4 * i, true)) as MeshGeometryData['bounds'];
  const meta = JSON.parse(new TextDecoder().decode(b.subarray(48, 48 + jsonLen)));
  let o = 48 + jsonLen;
  const base = b.byteOffset;
  const positions = new Float32Array(b.buffer, base + o, V * 3); o += V * 12;
  const uvs = new Float32Array(b.buffer, base + o, V * 2); o += V * 8;
  const normals = new Int8Array(b.buffer, base + o, V * 3); o += pad4(V * 3);
  let indices: Uint16Array | Uint32Array;
  if (u32idx) { indices = new Uint32Array(b.buffer, base + o, I); o += I * 4; }
  else { indices = new Uint16Array(b.buffer, base + o, I); o += pad4(I * 2); }
  const groups: MeshGroup[] = [];
  for (let i = 0; i < G; i++, o += 12) {
    groups.push({ materialIndex: dv.getUint32(o, true), indexStart: dv.getUint32(o + 4, true), indexCount: dv.getUint32(o + 8, true) });
  }
  return { positions, uvs, normals, indices, groups, materials: meta.materials, bounds };
}
