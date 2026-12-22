// GENERATED ARENA in the battle page. DESIGN CHOICE, NOT ROM. The single-player page hands over the generated board (tile ids, objects, start zones) in the battle payload
// (`payload.gen`); this registers it like a ROM map: a synthetic index entry whose mesh is built by the SHARED board builder (labs/mapbuilder/boardbuild.js: tiles + closed wall + pit floors, the same code as the arena viewer),
// the battle grid (grid.json shape, start slots from the generator's zones) and the object placements (pack.gimmicks.maps[id].objects, read by armies.js). Returns the synthetic map id.
import { loadLibrary } from '../mapbuilder/tiles.js';
import { createBoardBuilder } from '../mapbuilder/boardbuild.js';
import { gridFromBoard } from '../shared/boardgrid.js';

const getJ = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ': HTTP ' + r.status); return r.json(); };
export async function setupGeneratedBoard({ index, grids, pack, gen, DATA }) {
  const lib = await loadLibrary(), fams = (await getJ('../../data/design/map_families.json')).families, fam = fams.find(f => f.id === gen.recipe.family), shell = fam?.maps?.[0] || gen.g.board[0][0].split(':')[0];
  const authored = { format: 1, kind: 'authored-map', name: gen.id, family: gen.recipe.family, w: gen.g.W, h: gen.g.H, shell, tileSize: 1, tiles: gen.g.board, solid: gen.g.solid || [], objects: gen.g.objects || [], objectsRun: true };
  const bb = createBoardBuilder({ lib, index, get: getJ, DATA, q: new URLSearchParams('gen=1') });
  const { root, grid, skyId } = await bb.buildComposite(authored), { grid: g2, placements } = gridFromBoard(grid, gen.g);
  index.maps.push({ id: gen.id, name: gen.label, w: g2.w, h: g2.h, skyId, generated: true, build: async () => root });
  grids.set(gen.id, g2); (pack.gimmicks ||= { maps: {} }).maps ||= {}; pack.gimmicks.maps[gen.id] = { objects: placements };
  return gen.id;
}
