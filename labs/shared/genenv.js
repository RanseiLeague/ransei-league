// GENERATION ENVIRONMENT of the game: reads the tile library of the player's own pack / local build and packs it for the generation workers (labs/mapbuilder/genworker.js).
// Same data and the same packEnv as the route lab's env() (labs/mapbuilder/routelab.js), minus its rendered thumbnails (the workers use the edge-signature file, like the node tools).
// Browser only (fetch); the library is ROM-derived: it is read at run time and never stored in the repository.
import { loadLibrary, loadTileMap } from '../mapbuilder/tiles.js';
import { packEnv } from '../mapbuilder/ctxpack.js';
import { findStamps } from '../mapbuilder/family.js';
import { flagLiquidArt } from '../mapbuilder/liquidart.js';
import { GENERATABLE, THEME_BASE } from '../mapbuilder/arenapick.js';

const getJ = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ': HTTP ' + r.status); return r.json(); };
/** -> { init, lib }: `init` is the message genworker.js expects ({ type: 'init', pack, generatable, sigs, colours, grounds, featureThemes, props }); `lib` is the tile library (render side). */
export async function loadGenEnv({ lib: LIB = '../../_out/mapbuilder/', design = '../../data/design/' } = {}) {
  const lib = await loadLibrary(), fams = (await getJ(design + 'map_families.json')).families, maps = {}, famMaps = {};
  for (const id of [...GENERATABLE, ...Object.keys(THEME_BASE)]) { famMaps[id] = []; const f = fams.find(x => x.id === id); for (const m of f ? f.maps : []) try { maps[m] = await loadTileMap(m, 1); famMaps[id].push(m); } catch { /* map not cut */ } }
  // TAG THE TILES like family.js buildCtx / routelab env() do (t.map, t.mapW, t.mapH): the solver's neighbour lookups (`${t.map}:cx,cy`), the role match, the overlay maps and the turned structure tiles (xf.js) all read them; the pack used to carry untagged tiles, so the game's workers generated with `undefined:` keys (found 2026-12-07 when structures never placed in the game workers although the node sweeps placed them).
  for (const [m, tm] of Object.entries(maps)) for (const t of tm.meta.tiles) { t.map = m; t.mapW = tm.meta.w; t.mapH = tm.meta.h; }
  flagLiquidArt(maps);   // lava art on ground-id tiles of 01_01 -> terrain 1 (banned from ground) BEFORE the pack strips the meshes (liquidart.js; the game showed a unit on a drawn-lava walkable cell)
  const pack = packEnv(maps, famMaps, m => findStamps(lib, { [m]: maps[m] })), opt = u => getJ(u).catch(() => null);
  const [sigs, colours, grounds, featureThemes, props, structureChunks, structureRules] = await Promise.all([opt(LIB + 'edgesigs.json'), opt(LIB + 'tex_colours.json'), getJ(design + 'map_grounds.json'), getJ(design + 'feature_themes.json'), opt(design + 'map_props.json'), opt(design + 'map_structure_chunks.json'), opt(design + 'map_structure_rules.json')]);   // the structure files are optional: without them no structure is ever offered
  return { init: { type: 'init', pack, generatable: GENERATABLE, sigs, colours, grounds, featureThemes, props, structureChunks, structureRules }, lib, maps };
}
