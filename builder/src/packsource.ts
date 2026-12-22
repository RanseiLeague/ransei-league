// DataSource: how viewer/skirmish read game data, from either the HTTP files that tools/*.py wrote under
// _out/viewer/ (dev) or from the data pack stored in the browser (players).
import { decodeMesh } from './meshfmt.ts';
import type { MeshGeometryData, MeshGroup, MeshMaterial } from './meshfmt.ts';
import { openStore } from './storage.ts';
import type { PackStore } from './storage.ts';

export interface DataSource {
  readonly kind: 'http' | 'pack';
  /** Parsed JSON at a data-root-relative path ('index.json', 'maps/00_00/grid.json'). */
  getJSON<T = unknown>(path: string): Promise<T>;
  getBytes(path: string): Promise<Uint8Array>;
  /** A URL usable in <img>/Texture loaders. Pack: an object URL (call dispose() to revoke). Http: the file URL. */
  getBlobURL(path: string, mime?: string): Promise<string>;
  /** Mesh arrays ready for THREE.BufferGeometry (see toBufferGeometry). Accepts mesh.bin (pack) or mesh.obj (http). */
  getMeshGeometryData(path: string): Promise<MeshGeometryData>;
  dispose(): void;
}

const MIME: Record<string, string> = { png: 'image/png', json: 'application/json', bin: 'application/octet-stream' };
const extOf = (p: string): string => p.slice(p.lastIndexOf('.') + 1).toLowerCase();

// ------------------------------------------------------------------ pack (OPFS / IndexedDB)
export class PackSource implements DataSource {
  readonly kind = 'pack' as const;
  private store: PackStore;
  private urls = new Map<string, string>();
  constructor(store: PackStore) { this.store = store; }

  async getBytes(path: string): Promise<Uint8Array> {
    const b = await this.store.read(path);
    if (!b) throw new Error('data pack is missing ' + path + ' (rebuild it on the build page)');
    return b;
  }
  async getJSON<T = unknown>(path: string): Promise<T> {
    return JSON.parse(new TextDecoder().decode(await this.getBytes(path))) as T;
  }
  async getBlobURL(path: string, mime?: string): Promise<string> {
    const hit = this.urls.get(path);
    if (hit) return hit;
    const b = await this.getBytes(path);
    const url = URL.createObjectURL(new Blob([b as Uint8Array<ArrayBuffer>], { type: mime ?? MIME[extOf(path)] ?? 'application/octet-stream' }));
    this.urls.set(path, url);
    return url;
  }
  async getMeshGeometryData(path: string): Promise<MeshGeometryData> {
    return decodeMesh(await this.getBytes(path));
  }
  dispose(): void {
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
  }
}

// ------------------------------------------------------------------ http (_out/viewer/ files)
export class HttpSource implements DataSource {
  readonly kind = 'http' as const;
  private root: string;
  /** `root` is the directory URL holding index.json, e.g. '../_out/viewer/'. */
  constructor(root: string) { this.root = root.endsWith('/') ? root : root + '/'; }

  private async fetchOk(path: string): Promise<Response> {
    const r = await fetch(this.root + path);
    if (!r.ok) throw new Error(`${this.root + path}: HTTP ${r.status}`);
    return r;
  }
  async getJSON<T = unknown>(path: string): Promise<T> { return (await this.fetchOk(path)).json() as Promise<T>; }
  async getBytes(path: string): Promise<Uint8Array> { return new Uint8Array(await (await this.fetchOk(path)).arrayBuffer()); }
  async getBlobURL(path: string): Promise<string> { return this.root + path; }
  async getMeshGeometryData(path: string): Promise<MeshGeometryData> {
    if (!path.endsWith('.obj')) return decodeMesh(await this.getBytes(path));
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    const obj = await (await this.fetchOk(path)).text();
    const mtlName = /^\s*mtllib\s+(.+?)\s*$/m.exec(obj)?.[1];
    const mtl = mtlName ? await (await this.fetchOk(dir + mtlName)).text() : '';
    return parseObj(obj, mtl, dir);
  }
  dispose(): void { /* nothing to release */ }
}

/** Convert the OBJ/MTL the Python tools write into the pack's arrays (so consumers have one code path). */
export function parseObj(obj: string, mtl: string, dir: string): MeshGeometryData {
  const matIndex = new Map<string, number>();
  const materials: MeshMaterial[] = [];
  let curMat: MeshMaterial | null = null;
  for (const line of mtl.split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'newmtl') {
      curMat = { name: t[1], texture: null, size: [0, 0], repeat: [true, true], mirror: [false, false] };
      matIndex.set(t[1], materials.length);
      materials.push(curMat);
    } else if (t[0] === 'map_Kd' && curMat) curMat.texture = dir + t.slice(1).join(' ');
  }
  const V: number[][] = [], VT: number[][] = [], VN: number[][] = [];
  const pos: number[] = [], uvs: number[] = [], nrm: number[] = [], idx: number[] = [];
  const seen = new Map<string, number>();
  const groups: MeshGroup[] = [];
  let cur = -1, gStart = 0;
  const close = (): void => { if (cur >= 0 && idx.length > gStart) groups.push({ materialIndex: cur, indexStart: gStart, indexCount: idx.length - gStart }); };
  for (const line of obj.split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'v') V.push([+t[1], +t[2], +t[3]]);
    else if (t[0] === 'vt') VT.push([+t[1], +t[2]]);
    else if (t[0] === 'vn') VN.push([+t[1], +t[2], +t[3]]);
    else if (t[0] === 'usemtl') {
      close();
      if (!matIndex.has(t[1])) { matIndex.set(t[1], materials.length); materials.push({ name: t[1], texture: null, size: [0, 0], repeat: [true, true], mirror: [false, false] }); }
      cur = matIndex.get(t[1])!;
      gStart = idx.length;
    } else if (t[0] === 'f') {
      for (const ref of t.slice(1, 4)) {
        let vi = seen.get(ref);
        if (vi === undefined) {
          const [a, b, c] = ref.split('/').map((s) => (s ? parseInt(s, 10) - 1 : -1));
          vi = pos.length / 3;
          seen.set(ref, vi);
          pos.push(...V[a]);
          uvs.push(...(b >= 0 ? VT[b] : [0, 0]));
          const n = c >= 0 ? VN[c] : [0, 0, 0];
          nrm.push(...n.map((x) => Math.max(-127, Math.min(127, Math.round(x * 127)))));
        }
        idx.push(vi);
      }
    }
  }
  close();
  const b: MeshGeometryData['bounds'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], pos[i + k]); b[3 + k] = Math.max(b[3 + k], pos[i + k]); }
  return {
    positions: new Float32Array(pos), uvs: new Float32Array(uvs), normals: new Int8Array(nrm),
    indices: pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), groups, materials, bounds: b,
  };
}

// ------------------------------------------------------------------ factories
/** Open the pack stored in this browser. */
export async function openPackSource(): Promise<PackSource> { return new PackSource(await openStore()); }

/**
 * `?source=pack` selects the pack; anything else (default) reads `httpRoot` (e.g. '../_out/viewer/').
 * `search` is a location.search string.
 */
export async function dataSourceFromQuery(search: string, httpRoot: string): Promise<DataSource> {
  const q = new URLSearchParams(search);
  return q.get('source') === 'pack' ? openPackSource() : new HttpSource(httpRoot);
}

/**
 * Build a THREE.BufferGeometry from mesh data without importing three here: pass the THREE namespace.
 * Groups map to geometry groups; materialIndex indexes `data.materials`.
 */
export function toBufferGeometry(THREE: any, d: MeshGeometryData): any {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(d.uvs, 2));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3, true));
  g.setIndex(new THREE.BufferAttribute(d.indices, 1));
  for (const gr of d.groups) g.addGroup(gr.indexStart, gr.indexCount, gr.materialIndex);
  return g;
}
