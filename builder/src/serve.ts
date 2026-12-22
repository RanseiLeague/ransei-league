// Output adapter: maps the URLs the labs fetch (everything under `_out/`, the tree tools/*.py write) onto files of the data pack stored in the
// player's browser, and says which of those URLs the single-player title screen needs that this builder cannot produce yet.
// Used by the service worker (site/sw.js) and by the Node test (builder/test/serve.test.ts). Pure: no DOM, no network.
import type { Manifest } from './pack.ts';
import type { PackStore } from './storage.ts';

export interface Served { bytes: Uint8Array; type: string }

const MIME: Record<string, string> = { json: 'application/json', png: 'image/png', txt: 'text/plain; charset=utf-8', dat: 'application/octet-stream', obj: 'text/plain', mtl: 'text/plain' };
const mimeOf = (p: string): string => MIME[p.slice(p.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

/** Pack path for a `_out/`-relative URL path when the mapping is a plain file copy, else null. */
export function packPathFor(rel: string): string | null {
  let m: RegExpMatchArray | null;
  if ((m = rel.match(/^data\/decoded\/([A-Za-z]+)\.json$/))) return 'tables/' + m[1] + '.json';
  if (rel === 'data/rules.json') return 'tables/rules.json';
  if (rel === 'fs/data/Pokemon.dat') return 'raw/Pokemon.dat';
  if ((m = rel.match(/^viewer\/maps\/([0-9]+_[0-9]+)\/grid\.json$/))) return 'maps/' + m[1] + '/grid.json';
  if ((m = rel.match(/^viewer\/pokemon\/([0-9]+)(\.anim\.json|\.png)$/))) return 'pokemon/' + m[1] + m[2];
  if ((m = rel.match(/^viewer\/(font\/(?:font|small)\.(?:json|png)|hud\/(?:hud\.json|[A-Za-z0-9_]+\.png|types2?\/[0-9]{2}\.png)|uiart\/(?:uiart\.json|[a-z0-9_]+\.png)|minimap\/minimap\.json)$/))) return m[1];
  if ((m = rel.match(/^(?:viewer\/stills|stills\/stills)\/(stills\.json|stl_[a-z_]+\/[0-9]{3}\.png)$/))) return 'stills/' + m[1];
  if ((m = rel.match(/^viewer\/(castles\/(?:castles\.json|[0-9]{2}\.png)|castletown\/castletown\.json|strategyart\/(?:strategyart\.json|[a-z0-9_]+\.png))$/))) return m[1];
  if ((m = rel.match(/^viewer\/(effects\/(?:effects|emitters)\.json|effects\/(?:(?:atlas|tex)_[0-9]{2}|tex_a5i3)\.png|attackmotion\.json|reach\.json|cutin\/cutin\.json)$/))) return m[1];
  if ((m = rel.match(/^viewer\/(props\/(?:props\.json|OBJ[0-9]{3}(?:_[0-9]{2})?\.png|OBJ[0-9]{3}_[0-9]{2}\/[A-Za-z0-9_.]+))$/))) return m[1];
  if (rel === 'data/gimmicks.json' || rel === 'viewer/gimmicks.json') return 'gimmicks/gimmicks.json';
  if (rel === 'data/gimmick_exclusions.json') return 'gimmicks/exclusions.json';
  if ((m = rel.match(/^design\/(species|species_rom|moves|moves_rom|learnsets|evolutions|levels|items|route_rules|leaders|tutor_pools|warrior_passives|items_rom|warriors_rom)\.json$/))) return 'design/' + m[1] + '.json';
  if (rel === 'text/msg_all.json') return 'text/msg_all.json';
  if (/^sound\/((engine|bgm)\.json|raw\/(seq\/[0-9]{4}\.sseq|seqarc\/[0-9]{4}\.ssar|bank\/[0-9]{4}\.sbnk|wavearc\/[0-9]{4}\.swar))$/.test(rel)) return rel;
  if (/^mapbuilder\/(library\.json|originals_rows\.json|edgesigs\.json|tex_colours\.json|maps\/[0-9]+_[0-9]+\/tiles\.(?:json|bin)|tex\/[0-9a-f]{12}\.png)$/.test(rel)) return rel;   // generated-arena tile library (builder/src/maplib.ts; the player's own cut of their battlefields)
  return null;
}

/** Battlefield files the labs read per map id (`viewer/maps/<id>/...`), the pack keeps them per mesh version (`meshes/MAP<ver>/...`; maps share meshes). */
const MAP_FILE = /^viewer\/maps\/([0-9]+_[0-9]+)\/(mesh\.obj|mesh\.mtl|mesh\.ds\.json|joint\.json|anim\.json|mesh_([A-Za-z0-9_]+\.png))$/;

interface PackIndexMap { id: string; name: string; w: number; h: number; mesh: string; ver: string; anim?: string; joint?: string }

/** `viewer/index.json` in the Python tree's layout ({maps: [{id, name, w, h, mesh: maps/<id>/mesh.obj, anim?, joint?}], pokemon}) from the pack's own index. */
export function viewerIndex(packIndex: { maps: PackIndexMap[]; pokemon: unknown[] }): { maps: unknown[]; pokemon: unknown[] } {
  return {
    maps: packIndex.maps.map((m) => ({
      id: m.id, name: m.name, w: m.w, h: m.h, mesh: `maps/${m.id}/mesh.obj`,
      ...(m.anim ? { anim: `maps/${m.id}/anim.json` } : {}), ...(m.joint ? { joint: `maps/${m.id}/joint.json` } : {}),
    })),
    pokemon: packIndex.pokemon,
  };
}

/** Answer a `_out/`-relative path from the pack, or null (the service worker then answers 404). */
export async function resolveOut(store: PackStore, rel: string): Promise<Served | null> {
  if (rel === 'viewer/index.json') {
    const raw = await store.read('index.json');
    return raw ? { bytes: new TextEncoder().encode(JSON.stringify(viewerIndex(JSON.parse(new TextDecoder().decode(raw))), null, 1)), type: mimeOf('x.json') } : null;
  }
  const mf = rel.match(MAP_FILE);
  if (mf) {
    const raw = await store.read('index.json');
    const ent = raw ? (JSON.parse(new TextDecoder().decode(raw)).maps as PackIndexMap[]).find((x) => x.id === mf[1]) : undefined;
    if (!ent) return null;
    const p = `meshes/MAP${ent.ver}/` + (mf[3] ?? mf[2]);
    const bytes = await store.read(p);
    return bytes ? { bytes, type: mimeOf(rel) } : null;
  }
  const m = rel.match(/^text\/msg_(\d\d)\.txt$/);
  if (m) {   // one '%04d: <printable string>' line per string
    const all = await store.read('text/msg_all.json');
    if (!all) return null;
    const block = (JSON.parse(new TextDecoder().decode(all)) as string[][])[Number(m[1])];
    if (!block) return null;
    return { bytes: new TextEncoder().encode(block.map((s, i) => String(i).padStart(4, '0') + ': ' + s).join('\n') + '\n'), type: mimeOf('x.txt') };
  }
  const p = packPathFor(rel);
  if (!p) return null;
  const bytes = await store.read(p);
  return bytes ? { bytes, type: mimeOf(rel) } : null;
}

/** Is this `_out/`-relative path producible from this pack? (Checked against the manifest, no file is read.) */
export function canServe(rel: string, have: Set<string>): boolean {
  const m = rel.match(/^text\/msg_(\d\d)\.txt$/);
  if (m) return have.has('text/msg_all.json') && Number(m[1]) < 33;
  if (rel === 'viewer/index.json') return have.has('index.json');
  const mf = rel.match(MAP_FILE);
  if (mf) {   // which mesh version a map uses is in index.json (not read here): a map's grid plus a mesh directory holding that file name
    if (!have.has(`maps/${mf[1]}/grid.json`)) return false;
    const name = '/' + (mf[3] ?? mf[2]);
    for (const p of have) if (p.startsWith('meshes/MAP') && p.endsWith(name)) return true;
    return false;
  }
  const p = packPathFor(rel);
  return !!p && have.has(p);
}

/**
 * What the single-player TITLE screen fetches (measured with the Performance API on labs/singleplayer/index.html, 53 requests, 2026-11-09).
 * Each entry: the URL path under `_out/`, or a numbered family `types/{00..16}`, and the build step that has to exist for it.
 * NOT yet measured: the army / start screens, run map and battle (their fetches add to this list; extend it when measured).
 */
export const TITLE_FETCHES: { path: string; need: string }[] = [
  ...['Pokemon', 'Item', 'Warlord', 'Waza', 'WazaRange', 'Tokusei', 'Saihai', 'Map'].map((n) => ({ path: `data/decoded/${n}.json`, need: 'game data tables' })),
  { path: 'data/rules.json', need: 'rule tables' },
  { path: 'fs/data/Pokemon.dat', need: 'raw Pokemon.dat' },
  { path: 'viewer/index.json', need: 'battlefield index' },
  ...[0, 1, 2, 3].map((n) => ({ path: `text/msg_0${n}.txt`, need: 'text' })),
  { path: 'data/gimmicks.json', need: 'gimmicks' },
  { path: 'data/gimmick_exclusions.json', need: 'gimmick exclusions' },
  { path: 'viewer/font/font.json', need: 'fonts (build step 3)' }, { path: 'viewer/font/font.png', need: 'fonts (build step 3)' },
  { path: 'viewer/font/small.json', need: 'fonts (build step 3)' }, { path: 'viewer/font/small.png', need: 'fonts (build step 3)' },
  { path: 'viewer/hud/hud.json', need: 'HUD art (build step 3)' }, { path: 'viewer/hud/up.png', need: 'HUD art (build step 3)' }, { path: 'viewer/hud/star.png', need: 'HUD art (build step 3)' },
  ...Array.from({ length: 17 }, (_, i) => ({ path: `viewer/hud/types2/${String(i).padStart(2, '0')}.png`, need: 'HUD art (build step 3)' })),
  ...Array.from({ length: 17 }, (_, i) => ({ path: `viewer/hud/types/${String(i).padStart(2, '0')}.png`, need: 'HUD art (build step 3)' })),
  { path: 'viewer/uiart/uiart.json', need: 'interface art (build step 3)' }, { path: 'viewer/uiart/cmn.png', need: 'interface art (build step 3)' }, { path: 'viewer/uiart/bg_usual_lo.png', need: 'interface art (build step 3)' },
  ...['bg_ransemap_01_lo', ...Array.from({ length: 17 }, (_, i) => `bg_castlemap_${String(i).padStart(2, '0')}_lo`)].map((k) => ({ path: `viewer/uiart/${k}.png`, need: 'world-map pictures (build step 3)' })),
  { path: 'viewer/stills/stills.json', need: 'stills (build step 4)' }, { path: 'stills/stills/stl_event_bg/023.png', need: 'stills (build step 4)' },
];

/**
 * What one single-player run touches beyond the title screen (title -> starter -> army -> map -> a rival battle, measured 2026-11-09 from the dev server's
 * request log, 90 distinct `_out/` files, 2.5 MB; the 3D battle page loaded no mesh because the Browser pane has no usable WebGL, so battlefield meshes / props
 * come from the source (labs/skirmish/stage.js, shared/props.js), not from that log). Everything on it is served since PACK_VERSION 7 (battle FX, props, OBJ/MTL meshes, joint and map animation); missingForRun lists what the builder cannot produce (empty). They do not gate the Launch button.
 */
export const RUN_FETCHES: { path: string; need: string }[] = [
  ...['species', 'moves', 'moves_rom', 'learnsets', 'evolutions', 'levels'].map((n) => ({ path: `design/${n}.json`, need: 'level-system design data (build step design)' })),
  { path: 'viewer/effects/effects.json', need: 'battle effects' }, { path: 'viewer/effects/emitters.json', need: 'battle effects' },
  { path: 'viewer/effects/atlas_07.png', need: 'battle effects' }, { path: 'viewer/effects/tex_01.png', need: 'battle effects' }, { path: 'viewer/effects/tex_07.png', need: 'battle effects' }, { path: 'viewer/effects/tex_a5i3.png', need: 'battle effects' },
  { path: 'viewer/attackmotion.json', need: 'attack motion' }, { path: 'viewer/cutin/cutin.json', need: 'cut-ins' },
  { path: 'viewer/reach.json', need: 'move range stripes' }, { path: 'viewer/props/props.json', need: 'gimmick props' },
  { path: 'viewer/props/OBJ000.png', need: 'gimmick props' }, { path: 'viewer/props/OBJ070_00/mesh.obj', need: 'gimmick props' }, { path: 'viewer/props/OBJ070_00/mesh.mtl', need: 'gimmick props' },
  { path: 'viewer/maps/00_00/mesh.obj', need: 'battlefield OBJ/MTL meshes' }, { path: 'viewer/maps/00_00/mesh.mtl', need: 'battlefield OBJ/MTL meshes' },
  { path: 'viewer/maps/00_00/mesh.ds.json', need: 'battlefield OBJ/MTL meshes' }, { path: 'viewer/maps/00_00/anim.json', need: 'battlefield animation' },
  { path: 'viewer/maps/00_00/mesh_map00_00_01__map00_00_01_pl.png', need: 'battlefield textures' }, { path: 'viewer/maps/34_02/joint.json', need: 'battlefield joint animation' },
];

/** Run-time files the pack cannot serve yet (informational). */
export function missingForRun(manifest: Manifest | null): MissingItem[] {
  const have = new Set(manifest ? manifest.files.map((f) => f.path) : []);
  return RUN_FETCHES.filter((t) => !canServe(t.path, have));
}

export interface MissingItem { path: string; need: string }

/** URLs of the launch list this pack cannot serve, in list order. Empty = the title screen can load everything it asks for. */
export function missingForLaunch(manifest: Manifest | null): MissingItem[] {
  const have = new Set(manifest ? manifest.files.map((f) => f.path) : []);
  return TITLE_FETCHES.filter((t) => !canServe(t.path, have));
}
