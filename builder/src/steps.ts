// Build steps: text, battlefield maps (grid + mesh + textures), Pokemon sprite sheets, and the slots
// for work that is not ported yet. Each step is an async generator of pack files.
import { gimmickModels, gimmickNames, parseMap } from './maps.ts';
import { jsonBytes } from './json.ts';
import { link } from './nitrofs.ts';
import { messagesFromMsgDat } from './text.ts';
import { encodeMesh, modelToGeometry } from './meshfmt.ts';
import { atkFrames, altFrames, buildAnimDoc } from './anims.ts';
import { buildProps } from './props.ts';
import { buildMapJoint } from './jointanims.ts';
import { exportModelObj } from './objexport.ts';
import { mapName } from './mapnames.ts';
import { gameText, cstr } from './tables.ts';
import { buildMapAnimDoc, decodeTexture, loadPacModel, parseBmd0, parseBta0, parseBtp0, parseBtx0, parsePac, pickPalette } from './nitro.ts';
import type { Bmd0, TexSet } from './nitro.ts';
import { CELL_SIZE, HEIGHT_SCALE, HeightField, TOL, cellHeights, fit, isStub, meshTriangles, originXZ, residuals } from './pairing.ts';
import { encodePng } from './png.ts';
import { maybeYield } from './tick.ts';
import { buildTables } from './tables.ts';
import { buildFont } from './font.ts';
import { buildHud } from './hud.ts';
import { buildMinimap } from './minimap.ts';
import { buildUiart } from './uiart.ts';
import { buildGimmicks } from './gimmicks.ts';
import { buildExclusions } from './armexcl.ts';
import { buildStills } from './stills.ts';
import { buildCastles, buildStrategyArt } from './strategyart.ts';
import { buildCastletown } from './castletown.ts';
import { loadArm } from './rules.ts';
import { buildBgm, buildSound, buildVoices } from './sound.ts';
import { buildDesign } from './design.ts';
import { mapLibraryStep } from './maplib.ts';
import { buildAttackMotion, buildCutin, buildEffects, buildReach } from './fx.ts';
import type { ParsedMap } from './maps.ts';
import type { BuildContext, BuildStep, MapInput, PackFile } from './types.ts';

// ------------------------------------------------------------------ text
async function* textStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  const blocks = messagesFromMsgDat(ctx.get('data/MSG.DAT'));
  ctx.report(1, 1);
  ctx.counts.textBlocks = blocks.length;
  ctx.counts.strings = blocks.reduce((a, b) => a + b.length, 0);
  ctx.sections.text = { status: 'complete', blocks: blocks.length, strings: ctx.counts.strings, file: 'text/msg_all.json' };
  // Shape of the text pack: blocks[block][index] = printable string.
  yield { path: 'text/msg_all.json', bytes: jsonBytes(blocks) };
}

// ------------------------------------------------------------------ pac helpers
const basename = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

// ------------------------------------------------------------------ maps
// 30 cell offsets of the object footprint / attack tables.
const FOOT_OFFSETS: [number, number][] = [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -2], [1, -2], [2, -2], [2, -1], [2, 0], [2, 1],
  [2, 2], [1, 2], [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-2, -1], [-2, -2], [-1, -2], [0, -3], [1, -3], [2, -3], [-2, -3], [-1, -3]];
const footRotate = (ox: number, oy: number, rot: number): [number, number] => ([[ox, oy], [-oy, ox], [-ox, -oy], [oy, -ox]] as [number, number][])[rot];

/** Gimmick.dat pass class (bits 20..21) and footprint index (22..26) of the word at +0x1C; GimmickRange.dat masks. */
function gimmickMoveInfo(ctx: BuildContext): { recs: [number, number][]; masks: number[] } {
  const g = ctx.get('data/Gimmick.dat');
  const recs: [number, number][] = [];
  for (let k = 0; k < Math.floor(g.length / 40); k++) {
    const w = (g[k * 40 + 0x1c] | (g[k * 40 + 0x1d] << 8) | (g[k * 40 + 0x1e] << 16) | (g[k * 40 + 0x1f] << 24)) >>> 0;
    recs.push([(w >>> 20) & 3, (w >>> 22) & 31]);
  }
  const r = ctx.get('data/GimmickRange.dat');
  const masks: number[] = [];
  for (let i = 0; i + 4 <= r.length; i += 4) masks.push((r[i] | (r[i + 1] << 8) | (r[i + 2] << 16) | (r[i + 3] << 24)) >>> 0);
  return { recs, masks };
}

/** {x,y,type -> liftH * liftActive} from the gimmicks doc. */
function loadLifts(doc: { maps: Record<string, { objects: Record<string, number>[] }> }, mid: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of doc.maps[mid]?.objects ?? []) if (o.liftH) out.set(`${o.x},${o.y},${o.type}`, o.liftH * o.liftActive);
  return out;
}

/** Per cell: gimmick id standing on it (null = none), pass class 0..3 and lift height. */
function movementFields(m: ParsedMap, info: { recs: [number, number][]; masks: number[] }, lifts: Map<string, number>): { obj: (number | null)[]; cls: number[]; lift: number[] } {
  const W = m.width, H = m.height;
  const obj: (number | null)[] = new Array(W * H).fill(null);
  const lift: number[] = new Array(W * H).fill(0);
  for (const g of m.objects) {
    const gid = g.gimmick;
    const cells: [number, number][] = [[g.x, g.y]];
    const idx = gid < info.recs.length ? info.recs[gid][1] : 0;
    if (idx && idx < info.masks.length) {
      const rot = g.param < 4 ? g.param : 0;
      for (let k = 0; k < 30; k++) {
        if ((info.masks[idx] >>> k) & 1) {
          const [dx, dy] = footRotate(FOOT_OFFSETS[k][0], FOOT_OFFSETS[k][1], rot);
          cells.push([g.x + dx, g.y + dy]);
        }
      }
    }
    for (const [x, y] of cells) {
      if (x >= 0 && x < W && y >= 0 && y < H) { obj[y * W + x] = gid; lift[y * W + x] = lifts.get(`${g.x},${g.y},${gid}`) ?? 0; }
    }
  }
  const cls: number[] = [];
  for (let i = 0; i < W * H; i++) {
    const c = m.cells[i], t = c.terrain, o = obj[i];
    let k: number;
    if (t === 2 || t === 3) k = 3;
    else if (t === 1 && o !== 25 && o !== 26) k = 3;
    else if (o !== null) k = o < info.recs.length ? info.recs[o][0] : 0;
    else k = c.startSlot === 1 ? 1 : 0;
    cls.push(k);
  }
  return { obj, cls, lift };
}

/** Gimmicks doc shared by the maps step (lifts) and the gimmicks step; built once per context. */
const gimmickDocs = new WeakMap<BuildContext, Record<string, unknown>>();
function gimmickDoc(ctx: BuildContext): { maps: Record<string, { objects: Record<string, number>[] }> } {
  let d = gimmickDocs.get(ctx);
  if (!d) {
    const mapPaths = [...ctx.fs.keys()].filter((p) => p.startsWith('data/map/') && p.endsWith('.bin'));
    d = buildGimmicks((p) => ctx.get(p), mapPaths, loadArm(ctx.rom));
    gimmickDocs.set(ctx, d);
  }
  return d as { maps: Record<string, { objects: Record<string, number>[] }> };
}

async function* mapsStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  const moveInfo = gimmickMoveInfo(ctx);
  const gdoc = gimmickDoc(ctx);
  const gimmicks = ctx.has('data/Gimmick.dat') ? gimmickNames(ctx.get('data/Gimmick.dat')) : [];
  const gmodels = ctx.has('data/Gimmick.dat') ? gimmickModels(ctx.get('data/Gimmick.dat')) : [];
  const meshPaths = new Map<string, string>(); // 'NN_VV' -> rom path
  for (const p of ctx.fs.keys()) {
    if (p.startsWith('graphics/ikusa_map/') && p.endsWith('.pac')) meshPaths.set(basename(p).slice(3, -4), p);
  }
  const meshVersions = [...meshPaths.keys()].sort();
  const cache = new Map<string, { bmd: Bmd0; btx: TexSet | null; hf: HeightField }>();
  const getMesh = (v: string) => {
    let m = cache.get(v);
    if (!m) {
      const { bmd, btx } = loadPacModel(ctx.get(meshPaths.get(v)!));
      m = { bmd, btx, hf: new HeightField(meshTriangles(bmd)) };
      cache.set(v, m);
    }
    return m;
  };
  const emitted = new Set<string>();
  const verInputs = new Map<string, Omit<MapInput, 'id' | 'grid'>>();   // per mesh version: the inputs of the map-builder tile library
  ctx.shared.mapInputs = [];
  let nTextures = 0, nTris = 0;
  const indexMaps: { id: string; name: string; w: number; h: number; mesh: string; ver: string; anim?: string; joint?: string }[] = [];
  const jointPaths = new Map<string, string>();   // mesh version -> joint.json path (MAP34_02)
  const kingdoms = ctx.has('data/Kuni.dat') ? kuniNames(ctx.get('data/Kuni.dat')) : Array.from({ length: 17 }, (_, i) => 'Kingdom ' + i);
  const animPaths = new Map<string, string>();   // mesh version -> anim.json path (only animated meshes)
  const skipped: { id: string; reason: string }[] = [];
  const gridPaths = [...ctx.fs.keys()].filter((p) => p.startsWith('data/map/') && p.endsWith('.bin')).sort();
  let n = 0;
  for (const gp of gridPaths) {
    ctx.report(n++, gridPaths.length);
    await maybeYield();
    const mid = basename(gp).slice(3, -4);
    const m = parseMap(ctx.get(gp));
    if (isStub(m)) { skipped.push({ id: mid, reason: 'placeholder stub (no start slots, <=1 gimmick)' }); continue; }
    const nn = mid.split('_')[0];
    const cands = meshVersions.filter((v) => v.split('_')[0] === nn);
    if (!cands.length) { skipped.push({ id: mid, reason: 'no mesh for map ' + nn }); continue; }
    const flatSet = new Set<number>();
    for (const c of m.cells) for (const v of c.heights) flatSet.add(Math.round(v * 1000) / 1000);
    const flat = flatSet.size === 1;
    const scored = cands.map((v) => {
      const f = fit(residuals(m, getMesh(v).hf), flat);
      const pref = v === mid ? 2 : v.endsWith('_00') ? 1 : 0;
      return { v, f, key: Math.round(f.fraction * 100) / 100, pref };
    });
    scored.sort((a, b) => b.key - a.key || b.pref - a.pref);
    const { v: ver, f } = scored[0];
    const { bmd, btx } = getMesh(ver);
    const model = bmd.models[0];
    if (!model) { skipped.push({ id: mid, reason: 'mesh has no model' }); continue; }
    const meshDir = 'meshes/MAP' + ver;
    const meshPath = meshDir + '/mesh.bin';

    if (!emitted.has(ver)) {
      emitted.add(ver);
      const texByName = new Map((btx?.textures ?? []).map((t) => [t.name, t]));
      const pngFor = new Map<number, string>();
      const written = new Set<string>();
      const tex: PackFile[] = [];
      model.materials.forEach((mat, mi) => {
        const t = mat.tex !== null ? texByName.get(mat.tex) : undefined;
        if (!t || !btx) return;
        const path = `${meshDir}/${mat.tex}__${mat.pal}.png`;
        pngFor.set(mi, path);
        if (written.has(path)) return;
        written.add(path);
        const pal = (mat.pal !== null ? btx.palettes.get(mat.pal) : undefined);
        const rgba = decodeTexture(t, pal && pal.length ? pal : pickPalette(btx, t));
        tex.push({ path, bytes: encodePng(rgba, t.w, t.h) });
      });
      const geo = modelToGeometry(model, (mi) => pngFor.get(mi) ?? null);
      nTris += geo.indices.length / 3;
      yield { path: meshPath, bytes: encodeMesh(geo) };
      for (const t of tex) { nTextures++; yield t; }
      // OBJ / MTL / ds.json (the format the labs' meshload.js reads; the adapter serves them as maps/<id>/mesh.*), textures are the PNGs above
      const ex = exportModelObj(model, btx, 'mesh', meshDir + '/');
      yield { path: meshDir + '/mesh.obj', bytes: new TextEncoder().encode(ex.obj) };
      yield { path: meshDir + '/mesh.mtl', bytes: new TextEncoder().encode(ex.mtl) };
      yield { path: meshDir + '/mesh.ds.json', bytes: new TextEncoder().encode(ex.ds) };
      {
        const byPath = new Map(tex.map((t) => [t.path, t.bytes])), textures: Record<string, Uint8Array> = {}, rgba: MapInput['rgba'] = {};
        for (const pn of ex.pngs) { const fn = pn.path.slice(meshDir.length + 1), b = byPath.get(meshDir + '/' + fn.slice('mesh_'.length)); if (b) { textures[fn] = b; rgba[fn] = { w: pn.w, h: pn.h, data: pn.rgba }; } }
        verInputs.set(ver, { objText: ex.obj, mtlText: ex.mtl, ds: JSON.parse(ex.ds), textures, rgba });
      }
      const pacBytes = ctx.get(meshPaths.get(ver)!);
      const joint = buildMapJoint(pacBytes, model);
      if (joint) { jointPaths.set(ver, meshDir + '/joint.json'); yield { path: meshDir + '/joint.json', bytes: jsonBytes(joint) }; }
      const bta = parsePac(pacBytes).find((e) => e.magic === 'BTA0');
      if (bta) {
        animPaths.set(ver, meshDir + '/anim.json');
        yield { path: meshDir + '/anim.json', bytes: jsonBytes(buildMapAnimDoc(parseBta0(pacBytes, bta.offset), model)) };
      }
    }

    const W = m.width, H = m.height;
    const [ox, oz] = originXZ(m);
    const mv = movementFields(m, moveInfo, loadLifts(gdoc, mid));
    const cells = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = m.cells[y * W + x];
        const hs = cellHeights(c.heights).map((v) => Math.round(v * 1000) / 1000);
        cells.push({ x, y, h: hs, top: Math.max(...hs), terrain: c.terrain,
          obj: mv.obj[y * W + x], cls: mv.cls[y * W + x], lift: mv.lift[y * W + x],
          start: c.startSlot >= 2 ? c.startSlot - 2 : null, margin: c.startSlot === 1 ? 1 : 0 });
      }
    }
    const notes = [
      `mesh=MAP${ver}; fit: ${(f.fraction * 100).toFixed(0)}% of ${f.n} vertex samples within ${TOL.toFixed(0)} units (median abs err ${f.median.toFixed(1)} on those)`,
      'h[] order: row-major 3x3 vertex grid, h[j*3+i], i along +x, j along +y(+z); vertices lie on the cell edges (corners and edge midpoints) and centre; raw file order is [NW,NE,SE,SW,centre,N,E,S,W].',
      'heights are mesh-space Y relative to origin[1]; world Y = origin[1] + h * height_scale (height_scale is 1). raw grid value * grid_height_scale gives h.',
      'mesh decoration (trees, grass) rises up to ~5 units above grid height in places',
    ];
    if (Math.abs(f.yOffset) >= TOL) {
      notes.push(`this map has a constant Y offset of ${f.yOffset.toFixed(1)} between grid and mesh (flat arena mesh at y=0); applied via origin[1]`);
    }
    if (f.fraction < 0.7) notes.push('low agreement between grid heights and mesh: some cells (water/pits/cliffs) differ; treat grid heights as approximate');
    const grid = {
      id: mid, w: W, h: H,
      mesh: meshPath,
      transform: { cell_size: CELL_SIZE, origin: [ox, f.yOffset, oz], height_scale: 1.0, grid_height_scale: HEIGHT_SCALE, x_axis: '+x', y_axis: '+z' },
      cells,
      starts: m.starts.map((s) => ({ slot: s.slot, x: s.x, y: s.y, side: s.side })),
      objects: m.objects.map((g) => ({
        gimmick: g.gimmick, name: g.gimmick < gimmicks.length ? gimmicks[g.gimmick] : null,
        model: g.gimmick < gmodels.length ? gmodels[g.gimmick] : null, param: g.param, kind: g.kind,
        x: g.x, y: g.y, points: g.points.map((p) => [p[0], p[1]]),
      })),
      notes: notes.join(' | '),
    };
    yield { path: `maps/${mid}/grid.json`, bytes: jsonBytes(grid) };
    { const vi = verInputs.get(ver); if (vi) ctx.shared.mapInputs!.push({ id: mid, grid, ...vi }); }
    indexMaps.push({ id: mid, name: mapName(mid, W, H, kingdoms), w: W, h: H, mesh: meshPath, ver, ...(animPaths.has(ver) ? { anim: animPaths.get(ver)! } : {}),
      ...(jointPaths.has(ver) ? { joint: jointPaths.get(ver)! } : {}) });
  }
  const seen = new Map<string, number>();   // repeated nicknames get ' 2', ' 3', ...
  for (const m of indexMaps) { const c = (seen.get(m.name) ?? 0) + 1; seen.set(m.name, c); if (c > 1) m.name += ' ' + c; }
  ctx.report(gridPaths.length, gridPaths.length);
  ctx.index.maps = indexMaps;
  ctx.index.skippedMaps = skipped;
  ctx.counts.maps = indexMaps.length;
  ctx.counts.meshes = emitted.size;
  ctx.counts.mapTextures = nTextures;
  ctx.counts.triangles = nTris;
  ctx.sections.maps = { status: 'complete', maps: indexMaps.length, meshes: emitted.size, textures: nTextures, skipped: skipped.length };
}

function kuniNames(d: Uint8Array): string[] {
  return Array.from({ length: Math.floor(d.length / 24) }, (_, i) => gameText(cstr(d.subarray(i * 24, i * 24 + 11))));
}

// ------------------------------------------------------------------ battle props (build step 5)
async function* propsStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  const files = new Map<string, Uint8Array>();
  for (const p of ctx.fs.keys()) if (p.startsWith('graphics/ikusa_obj/') && p.endsWith('.pac')) files.set(p, ctx.get(p));
  let n = 0;
  for await (const f of buildProps(files, ctx.report)) { n++; yield f; }
  ctx.sections.props = { status: 'complete', files: n };
}

// ------------------------------------------------------------------ sprites
async function* spritesStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  const pd = ctx.get('data/Pokemon.dat');
  const names: string[] = [];
  for (let k = 0; k < Math.floor(pd.length / 48); k++) {
    let s = '';
    for (let i = 0; i < 11 && pd[k * 48 + i] !== 0; i++) s += String.fromCharCode(pd[k * 48 + i]);
    names.push(s);
  }
  const printable = (s: string): boolean => s.length > 0 && [...s].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) < 127);
  const pac = link(ctx.get('graphics/model_pokemon/POKEMON_PAC.ALL'));
  const tex = link(ctx.get('graphics/model_pokemon/POKEMON_TEX.ALL'));
  const atxAll = ctx.has('graphics/model_pokemon/POKEMON_ATX.ALL') ? link(ctx.get('graphics/model_pokemon/POKEMON_ATX.ALL')) : [];
  const list: unknown[] = [];
  const SW = 8 * 32;
  for (let i = 0; i < pac.length; i++) {
    ctx.report(i, pac.length);
    if (!pac[i].length) continue;
    await maybeYield();
    let bmd: Bmd0 | null = null;
    for (const e of parsePac(pac[i])) if (e.magic === 'BMD0') bmd = parseBmd0(pac[i], e.offset);
    const btx = parseBtx0(tex[i]);
    const dex = parseInt((bmd?.models[0]?.name ?? '').replace('POKEMON', ''), 10);
    const nm = i > 0 && i <= names.length && printable(names[i - 1]) ? names[i - 1] : null;
    const texs = [...btx.textures].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const btpE = parsePac(pac[i]).find((e) => e.magic === 'BTP0');
    const pats = btpE ? parseBtp0(pac[i], btpE.offset) : null;
    const atk = atkFrames(atxAll[i] ?? new Uint8Array(0), btx, pats ?? new Map());
    const alt = altFrames(pac[i], btx);
    const extra = [...atk.imgs, ...alt];
    const SH = (3 + Math.floor((extra.length + 7) / 8)) * 32;
    const sheet = new Uint8Array(SW * SH * 4);
    extra.forEach((fr, k) => {
      const cx = ((24 + k) % 8) * 32, cy = Math.floor((24 + k) / 8) * 32;
      for (let y = 0; y < 32; y++) sheet.set(fr.rgba.subarray(y * 128, y * 128 + 128), ((cy + y) * SW + cx) * 4);
    });
    texs.slice(0, 24).forEach((t, k) => {
      const px = decodeTexture(t, pickPalette(btx, t));
      const cx = (k % 8) * 32, cy = Math.floor(k / 8) * 32;
      for (let y = 0; y < t.h && cy + y < SH; y++) {
        for (let x = 0; x < t.w && cx + x < SW; x++) {
          const s = (y * t.w + x) * 4, d = ((cy + y) * SW + cx + x) * 4;
          sheet[d] = px[s]; sheet[d + 1] = px[s + 1]; sheet[d + 2] = px[s + 2]; sheet[d + 3] = px[s + 3];
        }
      }
    });
    const num = String(i).padStart(3, '0');
    yield { path: `pokemon/${num}.png`, bytes: encodePng(sheet, SW, SH) };
    const entry: Record<string, unknown> = { index: i, dex, name: nm, sheet: `pokemon/${num}.png`, frames: texs.length, sheet_frames: 24 + extra.length, frame_w: 32, frame_h: 32, cols: 8 };
    if (pats) {
      const doc = buildAnimDoc(pats, texs.map((t) => t.name), atk, alt);
      yield { path: `pokemon/${num}.anim.json`, bytes: jsonBytes(doc) };
      entry.anim = `pokemon/${num}.anim.json`;
    }
    list.push(entry);
  }
  ctx.report(pac.length, pac.length);
  ctx.index.pokemon = list;
  ctx.counts.pokemon = list.length;
  ctx.sections.sprites = { status: 'complete', sheets: list.length, layout: '8 columns, 3 rows of BTX0 frames then attack / alt-idle frames, 32x32 RGBA, PNG' };
}

// ------------------------------------------------------------------ not ported yet
async function* tablesStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  // Slot for the stat tables. See builder/src/tables.ts.
  const files = await buildTables(ctx);
  ctx.report(1, 1);
  for (const f of files) yield f;
  if (files.some((f) => f.path === 'tables/rules.json')) ctx.sections.rules = { status: 'complete', file: 'tables/rules.json' };
  ctx.sections.tables = files.length
    ? { status: 'complete', files: files.map((f) => f.path) }
    : { status: 'pending', note: 'tables not built' };
}

// ------------------------------------------------------------------ design-levels stats
async function* designStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  const files = await buildDesign(ctx);
  ctx.report(1, 1);
  for (const f of files) yield f;
  ctx.sections.design = { status: 'complete', files: files.map((f) => f.path) };
}

// ------------------------------------------------------------------ gimmicks
async function* gimmicksStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  const arm = loadArm(ctx.rom);
  const doc = gimmickDoc(ctx);
  ctx.report(1, 2);
  yield { path: 'gimmicks/gimmicks.json', bytes: jsonBytes(doc) };
  const ov2 = arm.overlays.get(2)!;
  const ex = buildExclusions(ov2.bytes, ov2.ram);
  ctx.report(2, 2);
  yield { path: 'gimmicks/exclusions.json', bytes: jsonBytes(ex) };
  ctx.sections.gimmicks = { status: 'complete', maps: Object.keys(doc.maps).length, exclusionKeys: Object.keys(ex).length };
}

// Raw ROM files the labs read as-is (fetched as _out/fs/data/Pokemon.dat). Stored only in the player's browser.
async function* rawStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  if (ctx.has('data/Pokemon.dat')) yield { path: 'raw/Pokemon.dat', bytes: ctx.get('data/Pokemon.dat') };
}

// ------------------------------------------------------------------ UI art (build step 3)
async function* fontStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  const files = buildFont(ctx);
  ctx.sections.font = { status: 'complete', files: files.length };
  for (const f of files) yield f;
}
async function* hudStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  await maybeYield(0);
  const files = buildHud(ctx);
  ctx.sections.hud = { status: 'complete', files: files.length };
  for (const f of files) yield f;
}
async function* uiartStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  await maybeYield(0);
  const files = buildUiart(ctx);
  ctx.sections.uiart = { status: 'complete', files: files.length };
  for (const f of files) yield f;
}
async function* minimapStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  const files = buildMinimap(ctx);
  ctx.sections.minimap = { status: 'complete', file: 'minimap/minimap.json' };
  for (const f of files) yield f;
}

// ------------------------------------------------------------------ stills + strategy-map art (build step 4)
async function* stillsStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  yield* buildStills(ctx);
}
async function* castlesStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  const files = buildCastles(ctx);
  ctx.sections.castles = { status: 'complete', files: files.length };
  for (const f of files) yield f;
}
async function* castletownStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  const files = buildCastletown(ctx, loadArm(ctx.rom));
  ctx.sections.castletown = { status: 'complete', files: files.length };
  for (const f of files) yield f;
}
async function* strategyartStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  let n = 0;
  for (const f of buildStrategyArt(ctx)) { n++; yield f; await maybeYield(); }
  ctx.sections.strategyart = { status: 'complete', files: n };
}

// ------------------------------------------------------------------ battle FX (build step 5)
const armOf = new WeakMap<BuildContext, ReturnType<typeof loadArm>>();
const armFor = (ctx: BuildContext): ReturnType<typeof loadArm> => { let a = armOf.get(ctx); if (!a) { a = loadArm(ctx.rom); armOf.set(ctx, a); } return a; };

async function* effectsStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  const files = buildEffects(ctx);
  ctx.sections.effects = { status: 'complete', files: files.length };
  for (const f of files) yield f;
}
async function* attackmotionStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  yield { path: 'attackmotion.json', bytes: buildAttackMotion(armFor(ctx)) };
  ctx.sections.attackmotion = { status: 'complete', file: 'attackmotion.json' };
}
async function* reachStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  yield { path: 'reach.json', bytes: buildReach(ctx, armFor(ctx)) };
  ctx.sections.reach = { status: 'complete', file: 'reach.json' };
}
async function* cutinStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(1, 1);
  yield { path: 'cutin/cutin.json', bytes: buildCutin(ctx, armFor(ctx)) };
  ctx.sections.cutin = { status: 'complete', file: 'cutin/cutin.json' };
}

// ------------------------------------------------------------------ sound (SFX)
async function* soundStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  ctx.report(0, 1);
  await maybeYield(0);
  const sdat = ctx.get('snd/PSL.sdat'), arm = armFor(ctx);
  const { files, doc, bytes } = buildSound(sdat, arm), bgm = buildBgm(sdat, arm, ctx.get('data/Map.dat'), ctx.get('data/Kuni.dat')), voices = buildVoices(sdat, arm);
  ctx.counts.soundCues = doc.cues.length;
  ctx.counts.soundBytes = bytes + bgm.bytes + voices.bytes;
  ctx.sections.audio = { status: 'complete', note: 'SFX (PlaySE cue table), BGM sequences (PlayBGM id table) and the 200 Pokemon voices (PlayVoice species table); the 3 streams (intro / ending / staff roll) are not packed yet.', cues: doc.cues.length, ssar: doc.ssar.length, banks: doc.bank.length, waveArchives: doc.wavearc.length, bgmSequences: Object.keys(bgm.doc.seqs).length, bgmBanks: Object.keys(bgm.doc.banks).length, bgmWaveArchives: bgm.doc.wavearc.length, voiceArchives: voices.doc.ssar.length, bytes: bytes + bgm.bytes + voices.bytes, file: 'sound/engine.json', bgmFile: 'sound/bgm.json', voicesFile: 'sound/voices.json' };
  // 921 small files (SFX, BGM, voices): report each one so the progress line counts them, and yield to the event loop (the page is also writing each to storage)
  const all = [...files, ...bgm.files, ...voices.files];
  let n = 0;
  for (const f of all) { ctx.report(n++, all.length); yield f; await maybeYield(); }
  ctx.report(all.length, all.length);
}

export const STEPS: BuildStep[] = [
  { id: 'text', label: 'Decrypting text', run: textStep },
  { id: 'maps', label: 'Building battlefields', run: mapsStep },
  { id: 'maplibrary', label: 'Cutting arena tiles', run: mapLibraryStep },   // after 'maps' (reads its inputs from ctx.shared)
  { id: 'sprites', label: 'Building Pokemon sprites', run: spritesStep },
  { id: 'tables', label: 'Game data tables', run: tablesStep },
  { id: 'design', label: 'Building level-system stats', run: designStep },
  { id: 'font', label: 'Extracting fonts', run: fontStep },
  { id: 'hud', label: 'Building HUD art', run: hudStep },
  { id: 'uiart', label: 'Building interface art', run: uiartStep },
  { id: 'minimap', label: 'Reading minimap data', run: minimapStep },
  { id: 'gimmicks', label: 'Reading battlefield gimmicks', run: gimmicksStep },
  { id: 'castles', label: 'Building castle sprites', run: castlesStep },
  { id: 'castletown', label: 'Reading castle-town building spots', run: castletownStep },
  { id: 'strategyart', label: 'Building strategy-map art', run: strategyartStep },
  { id: 'stills', label: 'Extracting portraits and art', run: stillsStep },
  { id: 'effects', label: 'Extracting battle effects', run: effectsStep },
  { id: 'attackmotion', label: 'Reading attack motion', run: attackmotionStep },
  { id: 'reach', label: 'Reading move range stripes', run: reachStep },
  { id: 'cutin', label: 'Reading cut-in data', run: cutinStep },
  { id: 'props', label: 'Building battlefield props', run: propsStep },
  { id: 'raw', label: 'Copying raw game files', run: rawStep },
  { id: 'sound', label: 'Reading sound effects', run: soundStep },
];
