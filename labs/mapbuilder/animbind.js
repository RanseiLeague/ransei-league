// Map Builder: tile animations on a composed / generated arena (step 2; decision b: always on, no option).
// Every source arena has an anim.json (tools/mapanims.py: ROM texture SRT tracks, keyed by the arena's own material names, e.g. map32_02_00a_m00 = the 32_02 waterfall).
// Material names are unique per arena and the tile library keeps them (library.json materials, tiles.js materialFor: one material and one texture per name), so a placed tile
// that wears an animated material is animated by binding the anim.json of ITS source arena to the built group: one MapAnim per source arena, ticked together.
// Bind right after buildPlaced(), before the Look prepares its material variants (they share the texture objects).
import { MapAnim } from '../viewer/mapanim.js';

/** Materials of `root` that any of `docs` animates (names), without binding. */
export const neededMaterials = (root, docs) => { const names = new Set(), want = new Set(docs.flatMap(d => Object.keys(d.materials || {}))); root.traverse(o => { if (o.isMesh) for (const m of [o.material].flat()) if (want.has(m.name)) names.add(m.name); }); return names; };

/** Bind the anim.json of each source arena `ids` to `root`. `docs`: {id: parsed anim.json} (the caller fetches; a missing arena has none). Sets root.userData.mapAnim to a composite (tickMapAnim / setMapAnim in
 *  labs/viewer/mapanim.js work on it unchanged) and root.userData.animStats = { arenas, needed, bound }. Returns the stats. */
export function bindTileAnims(root, docs) {
  const list = Object.entries(docs).filter(([, d]) => d && d.materials), need = neededMaterials(root, list.map(([, d]) => d)), anims = [];
  for (const [id, d] of list) { const a = new MapAnim(root, d); if (a.count) { a.id = id; anims.push(a); } }
  const bound = new Set(); for (const a of anims) for (const { m } of a.items) for (const [n, mm] of Object.entries(a.doc.materials)) if (mm === m) bound.add(n);
  const stats = { arenas: anims.length, needed: need.size, bound: bound.size, items: anims.reduce((s, a) => s + a.count, 0) };
  root.userData.mapAnim = { anims, count: stats.items, enabled: true, update(now) { let ch = false; for (const a of anims) ch = a.update(now) || ch; return ch; }, setEnabled(on) { this.enabled = !!on; for (const a of anims) a.setEnabled(on); } };
  root.userData.animStats = stats; return stats;
}
