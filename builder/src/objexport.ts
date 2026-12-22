// OBJ / MTL / ds.json mesh output in a fixed text format (what labs/viewer/meshload.js and
// labs/skirmish/stage.js read from `_out/viewer/maps/<id>/` and `_out/viewer/props/OBJnnn_vv/`). Pure: returns strings and PNG sources.
import { decodeTexture, pickPalette } from './nitro.ts';
import type { Model, TexSet } from './nitro.ts';

/** Python's round(x, n) for a double: correctly rounded, exact ties to even (JS toFixed rounds an exact tie up). Only exact ties differ:
 *  x * 2^(n+1) is an odd integer (x is then an odd multiple of 2^-(n+1), the only dyadic ties of a decimal digit). */
export function pyRound(x: number, n: number): number {
  const t = x * 2 ** (n + 1);
  if (Number.isInteger(t) && Math.abs(t) % 2 === 1) {
    const q = x * 10 ** n, f = Math.floor(q);
    return (f % 2 === 0 ? f : f + 1) / 10 ** n;
  }
  return Number(x.toFixed(n));
}

/** Python's '%.{n}f' % x. */
export function fmt(x: number, n: number): string {
  const t = x * 2 ** (n + 1);
  let s: string;
  if (Number.isInteger(t) && Math.abs(t) % 2 === 1) s = pyRound(x, n).toFixed(n);
  else s = x.toFixed(n);
  if (x < 0 || Object.is(x, -0)) { if (s[0] !== '-') s = '-' + s; }   // Python keeps the sign of a negative value that rounds to zero, and of -0.0
  return s;
}

export interface TexPng { path: string; rgba: Uint8Array; w: number; h: number }
export interface ObjExport { obj: string; mtl: string; ds: string; ntris: number; pngs: TexPng[]; pngNames: Map<number, string> }

/** GX POLYGON_ATTR word of each material -> what the 3D engine makes of it. Keyed by material name. */
export function materialAttrs(model: Model, btx: TexSet | null): Record<string, Record<string, number>> {
  const fmtOf = new Map((btx?.textures ?? []).map((t) => [t.name, t.fmt]));
  const out: Record<string, Record<string, number>> = {};
  for (const m of model.materials) {
    const pa = m.polyattr;
    const d: Record<string, number> = { cull: (pa >>> 6) & 3, mode: (pa >>> 4) & 3, xlDepth: (pa >>> 11) & 1, depthEq: (pa >>> 14) & 1, alpha: (pa >>> 16) & 31, id: (pa >>> 24) & 63 };
    const f = m.tex !== null ? fmtOf.get(m.tex) : undefined;
    d.xl = 0 < d.alpha && d.alpha < 31 || (d.mode === 0 && (f === 1 || f === 6)) ? 1 : 0;
    out[m.name] = d;
  }
  return out;
}

/** stem.obj / stem.mtl / stem.ds.json text plus the texture PNGs the MTL names (`<stem>_<tex>__<pal>.png`, under `dir`).
 *  local: positions before each vertex's node matrix (joint-animated props, see jointanims.ts). */
export function exportModelObj(model: Model, btx: TexSet | null, stem: string, dir: string, local = false): ObjExport {
  const texByName = new Map((btx?.textures ?? []).map((t) => [t.name, t]));
  const mtl: string[] = [];
  const pngs: TexPng[] = [];
  const pngNames = new Map<number, string>();
  const have = new Set<string>();
  model.materials.forEach((m, i) => {
    mtl.push('newmtl ' + m.name, 'Kd 1 1 1');
    const t = m.tex !== null ? texByName.get(m.tex) : undefined;
    if (t && btx) {
      const fn = `${stem}_${m.tex}__${m.pal}.png`;
      if (!have.has(fn)) {
        have.add(fn);
        const pal = m.pal !== null ? btx.palettes.get(m.pal) : undefined;
        pngs.push({ path: dir + fn, rgba: decodeTexture(t, pal && pal.length ? pal : pickPalette(btx, t)), w: t.w, h: t.h });
      }
      mtl.push('map_Kd ' + fn);
      pngNames.set(i, fn);
    }
    mtl.push('');
  });
  const lines: string[] = ['mtllib ' + stem + '.mtl'];
  let vi = 0, ntris = 0;
  for (const mesh of model.meshes) {
    const mat = mesh.material < model.materials.length ? model.materials[mesh.material] : null;
    lines.push('g shape' + mesh.shape);
    if (mat) lines.push('usemtl ' + mat.name);
    const w = mat?.w || 1, h = mat?.h || 1;
    for (const tri of mesh.tris) {
      for (const v of tri) { const p = local ? v.local! : v.pos; lines.push('v ' + fmt(p[0], 5) + ' ' + fmt(p[1], 5) + ' ' + fmt(p[2], 5)); }
      for (const v of tri) lines.push('vt ' + fmt(v.uv[0] / w, 5) + ' ' + fmt(1 - v.uv[1] / h, 5));
      for (const v of tri) lines.push('vn ' + fmt(v.nrm[0], 4) + ' ' + fmt(v.nrm[1], 4) + ' ' + fmt(v.nrm[2], 4));
      const a = vi + 1, b = vi + 2, c = vi + 3;
      lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
      vi += 3; ntris++;
    }
  }
  return { obj: lines.join('\n') + '\n', mtl: mtl.join('\n'), ds: JSON.stringify(materialAttrs(model, btx)), ntris, pngs, pngNames };
}
