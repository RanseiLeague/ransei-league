// Battle prop models (graphics/ikusa_obj/OBJnnn_vv.pac): Sprite props: sheet PNG + props.json quads and BTP0 frame
// sequences; mesh props: OBJ / MTL / ds.json / joint.json / anim.json per variant, like the battlefield meshes.
import { buildMapAnimDoc, decodeTexture, loadPacModel, parseBta0, parseBtp0, parsePac, pickPalette } from './nitro.ts';
import type { Model, PatAnim, TexSet } from './nitro.ts';
import { jsonBytes } from './json.ts';
import { buildJoint } from './jointanims.ts';
import { exportModelObj, pyRound } from './objexport.ts';
import { encodePng } from './png.ts';
import type { PackFile } from './types.ts';

interface Quad { plane: 'v' | 'h'; x: [number, number]; y: [number, number]; z: [number, number]; material: number; shape: number; flipU: boolean }

const r3 = (c: number): number => pyRound(c, 3);

/** Per mesh: bounding box + plane kind, or null when the mesh is not one flat quad. */
function quads(model: Model): Quad[] | null {
  const res: Quad[] = [];
  for (const me of model.meshes) {
    const seen = new Map<string, [number, number, number]>();
    for (const tri of me.tris) for (const v of tri) { const q = v.pos.map(r3) as [number, number, number]; seen.set(q.join(','), q); }
    if (seen.size !== 4) return null;
    const vs = [...seen.values()];
    const ext = [0, 1, 2].map((i) => [Math.min(...vs.map((v) => v[i])), Math.max(...vs.map((v) => v[i]))] as [number, number]);
    const flat = [0, 1, 2].filter((i) => ext[i][0] === ext[i][1]);
    if (flat.length !== 1 || flat[0] === 0) return null;
    const uLo: number[] = [];
    for (const tri of me.tris) for (const v of tri) if (r3(v.pos[0]) === ext[0][0]) uLo.push(v.uv[0]);
    res.push({ plane: flat[0] === 2 ? 'v' : 'h', x: ext[0], y: ext[1], z: ext[2], material: me.material, shape: me.shape,
      flipU: uLo.length > 0 && uLo.reduce((a, c) => a + c, 0) / uLo.length > 0.5 });
  }
  return res;
}

/** All textures of a BTX0 side by side in one RGBA sheet; null when the sizes differ. */
function texSheet(btx: TexSet, pals?: Map<string, string>): { png: Uint8Array; fw: number; fh: number; names: string[] } | null {
  const ts = btx.textures;
  if (!ts.length || new Set(ts.map((t) => t.w + 'x' + t.h)).size !== 1) return null;
  const w = ts[0].w, h = ts[0].h, W = w * ts.length;
  const sheet = new Uint8Array(W * h * 4);
  ts.forEach((t, k) => {
    const px = decodeTexture(t, pickPalette(btx, t, pals?.get(t.name)));
    for (let y = 0; y < h; y++) sheet.set(px.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * w) * 4);
  });
  return { png: encodePng(sheet, W, h), fw: w, fh: h, names: ts.map((t) => t.name) };
}

/** BTP0 animation -> [{tex, dur}] with tex = sheet frame (texture order of the BTX0). */
function seq(anim: PatAnim, names: string[]): { tex: number; dur: number }[] {
  const keys = [...anim.materials[0].keys].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return keys.map((k, i) => {
    const end = i + 1 < keys.length ? keys[i + 1][0] : anim.frames;
    const nm = anim.textures[k[1]];
    return { tex: names.includes(nm) ? names.indexOf(nm) : 0, dur: Math.max(1, end - k[0]) };
  });
}

const pad = (n: number, w: number): string => String(n).padStart(w, '0');
const pySorted = (a: string[]): string[] => [...a].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));

/** props/props.json + sprite sheets + mesh prop directories (same relative layout as `_out/viewer/props/`). */
export async function* buildProps(files: Map<string, Uint8Array>, report: (d: number, t: number) => void): AsyncGenerator<PackFile> {
  const paths = [...files.keys()].filter((p) => p.startsWith('graphics/ikusa_obj/') && p.endsWith('.pac')).sort();
  const byN = new Map<number, Map<number, string>>();
  for (const p of paths) {
    const base = p.slice(p.lastIndexOf('/') + 1);
    const nnn = Number(base.slice(3, 6)), vv = Number(base.slice(7, 9));
    if (!byN.has(nnn)) byN.set(nnn, new Map());
    byN.get(nnn)!.set(vv, p);
  }
  const doc: { props: Record<string, Record<string, unknown>> } = { props: {} };
  let n = 0;
  for (const nnn of [...byN.keys()].sort((a, b) => a - b)) {
    report(n++, byN.size);
    const vs = byN.get(nnn)!;
    const vvs = [...vs.keys()].sort((a, b) => a - b);
    const baseP = vs.get(0) ?? vs.get(vvs[0])!;
    const { bmd, btx } = loadPacModel(files.get(baseP)!);
    const model = bmd.models[0];
    const palsOf = (mats: { tex: string | null; pal: string | null }[]): Map<string, string> => {
      const m = new Map<string, string>();
      for (const x of mats) if (x.tex && x.pal) m.set(x.tex, x.pal);
      return m;
    };
    const basePals = palsOf(model.materials);
    const ent: Record<string, unknown> = { nnn, variants: {} as Record<string, unknown> };
    const qs0 = quads(model);
    const sheet = qs0 && btx ? texSheet(btx) : null;
    if (qs0 && sheet) {
      const png = `OBJ${pad(nnn, 3)}.png`;
      yield { path: 'props/' + png, bytes: sheet.png };
      Object.assign(ent, { kind: 'sprite', sheet: png, frame_w: sheet.fw, frame_h: sheet.fh, frames: sheet.names.length });
      for (const vv of vvs) {
        const pac = files.get(vs.get(vv)!)!;
        const lm = loadPacModel(pac);
        const bm = lm.bmd.models[0];
        const qs = quads(bm) ?? qs0;
        let anm = new Map<string, PatAnim>();
        for (const e of parsePac(pac)) if (e.magic === 'BTP0') anm = parseBtp0(pac, e.offset);
        const anames = pySorted([...anm.keys()]);
        const vq = qs.map((q, qi) => {
          const nodes = bm.nodes;
          const node = nodes.length === 3 ? nodes[1 + qi] : nodes[nodes.length - 1];
          let s: { tex: number; dur: number }[];
          if (anames.length) {
            const a = anm.get(anames.length === qs.length && anames.length > 1 ? anames[qi] : anames[0])!;
            s = seq(a, sheet.names);
          } else {
            const mt = bm.materials[q.material].tex;
            s = [{ tex: mt !== null && sheet.names.includes(mt) ? sheet.names.indexOf(mt) : 0, dur: 1 }];
          }
          return { node, plane: q.plane, x: q.x, y: q.y, z: q.z, flipU: q.flipU, seq: s };
        });
        (ent.variants as Record<string, unknown>)[String(vv)] = { quads: vq, anims: [...anm.keys()].slice(0, 2).map((a) => seq(anm.get(a)!, sheet.names)) };
        // per-variant palette sheet: a variant binding other palettes than variant 0 gets OBJnnn_vv.png
        const vp = palsOf(bm.materials);
        // the variant's BTP0 binds a palette per KEY too (key = frame, texture index, palette index into the animation's own lists): every texture the animation shows takes the palette of its key
        //
        for (const a of anm.values()) for (const mt of a.materials) for (const [, ti, pi] of mt.keys) if (ti < a.textures.length && pi < a.palettes.length && !vp.has(a.textures[ti])) vp.set(a.textures[ti], a.palettes[pi]);
        const same = vp.size === basePals.size && [...vp].every(([k, v]) => basePals.get(k) === v);
        if (vv !== 0 && vp.size && !same) {
          const vbtx: TexSet = { textures: btx!.textures, palettes: new Map([...btx!.palettes, ...(lm.bmd.tex0?.palettes ?? [])]) };
          const vs2 = texSheet(vbtx, vp);
          if (vs2) {
            const vpng = `OBJ${pad(nnn, 3)}_${pad(vv, 2)}.png`;
            yield { path: 'props/' + vpng, bytes: vs2.png };
            ((ent.variants as Record<string, Record<string, unknown>>)[String(vv)]).sheet = vpng;
          }
        }
      }
    } else {
      ent.kind = 'mesh';
      for (const vv of vvs) {
        const p = vs.get(vv)!, pac = files.get(p)!;
        const { bmd: bm, btx: bt0 } = loadPacModel(pac);
        const bt = bt0 ?? loadPacModel(files.get(baseP)!).btx;
        const dir = `props/OBJ${pad(nnn, 3)}_${pad(vv, 2)}/`;
        const m0 = bm.models[0];
        const joint = buildJoint(pac, m0);
        const ex = exportModelObj(m0, bt, 'mesh', dir, !!joint);
        yield { path: dir + 'mesh.obj', bytes: new TextEncoder().encode(ex.obj) };
        yield { path: dir + 'mesh.mtl', bytes: new TextEncoder().encode(ex.mtl) };
        yield { path: dir + 'mesh.ds.json', bytes: new TextEncoder().encode(ex.ds) };
        for (const t of ex.pngs) yield { path: t.path, bytes: encodePng(t.rgba, t.w, t.h) };
        const v: Record<string, unknown> = { mesh: `OBJ${pad(nnn, 3)}_${pad(vv, 2)}/mesh.obj` };
        if (joint) { yield { path: dir + 'joint.json', bytes: jsonBytes(joint) }; v.joint = `OBJ${pad(nnn, 3)}_${pad(vv, 2)}/joint.json`; }
        v.wrap = Object.fromEntries(m0.materials.map((m) => [m.name, [16, 17, 18, 19].map((k) => (m.texparam >>> k) & 1)]));
        const bta = parsePac(pac).find((e) => e.magic === 'BTA0');
        if (bta) { yield { path: dir + 'anim.json', bytes: jsonBytes(buildMapAnimDoc(parseBta0(pac, bta.offset), m0)) }; v.anim = `OBJ${pad(nnn, 3)}_${pad(vv, 2)}/anim.json`; }
        (ent.variants as Record<string, unknown>)[String(vv)] = v;
      }
    }
    doc.props[String(nnn)] = ent;
  }
  report(byN.size, byN.size);
  yield { path: 'props/props.json', bytes: jsonBytes(doc) };
}
