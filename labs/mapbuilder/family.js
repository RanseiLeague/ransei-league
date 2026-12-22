// Map Builder: per-family context shared by the editor, the generator and the node stats tool (no DOM). Built from the tile library of a theme family.
import { xfResolve } from './xf.js';
import { roleOf, buildGraph, isFlat } from './graph.js';
import { flagLiquidArt } from './liquidart.js';

/** tmaps: {mapId: {meta}} (tiles.json of each family map). Tags tiles with .map / .mapW / .mapH, builds the role pools, the continuation graph and the prop stamps. */
export function buildCtx(lib, tmaps) {
  if (!globalThis.process?.env?.NOLIQUIDART) flagLiquidArt(tmaps);   // (NOLIQUIDART=1: measurement switch) liquid art on a tile whose arena has no liquid cells (01_01) gets the liquid's terrain id, so the ground ban keeps it out of plain ground (liquidart.js)
  const tileById = new Map(), pool = {};
  for (const [m, tm] of Object.entries(tmaps)) for (const t of tm.meta.tiles) {
    tileById.set(t.id, t); t.map = m; t.mapW = tm.meta.w; t.mapH = tm.meta.h; const role = roleOf(t.cx, t.cy, tm.meta.w, tm.meta.h);
    if (role === 'I' && t.cls !== 'clean' && t.cls !== 'decor') continue; if (role[0] === 'i' && t.cls === 'sparse') continue;
    (pool[role] ||= []).push(t);
  }
  const graph = buildGraph(lib, [...tileById.values()]);
  return { tmaps, tileById, pool, graph, stamps: findStamps(lib, tmaps), T: id => (id ? (tileById.get(id) || xfResolve(tileById, id) || null) : null) };
}

/** Multi-cell props found in the donor arenas: a connected group of interior tiles that are sloped, tall / multilevel, or carry vertices painted with a texture that only a few
 *  tiles of the arena use (crates, benches), plus one ring of the surrounding floor, at most 6x6. */
export function findStamps(lib, tmaps) {
  const out = [];
  for (const [m, tm] of Object.entries(tmaps)) {
    const w = tm.meta.w, h = tm.meta.h, by = new Map(tm.meta.tiles.map(t => [`${t.cx},${t.cy}`, t])), seen = new Set();
    const use = {}; for (const t of tm.meta.tiles) for (const tex of new Set((t.mesh?.groups || []).map(g => lib.materials[g.mtl]?.tex))) use[tex] = (use[tex] || 0) + 1;
    const rare = t => (t.mesh?.groups || []).filter(g => (use[lib.materials[g.mtl]?.tex] || 99) <= 8).reduce((a, g) => a + g.n, 0);
    const prop = t => t && t.cx >= 2 && t.cy >= 2 && t.cx <= w - 3 && t.cy <= h - 3 && (rare(t) >= 6 || t.cls === 'tall' || t.cls === 'multilevel' || !isFlat(t));
    for (const t of tm.meta.tiles) {
      if (!prop(t) || seen.has(t.id)) continue; const comp = [], stack = [t]; seen.add(t.id);
      while (stack.length) { const a = stack.pop(); comp.push(a); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const b = by.get(`${a.cx + dx},${a.cy + dy}`); if (prop(b) && !seen.has(b.id)) { seen.add(b.id); stack.push(b); } } }
      let x0 = Math.min(...comp.map(a => a.cx)) - 1, y0 = Math.min(...comp.map(a => a.cy)) - 1, x1 = Math.max(...comp.map(a => a.cx)) + 1, y1 = Math.max(...comp.map(a => a.cy)) + 1;
      x0 = Math.max(2, x0); y0 = Math.max(2, y0); x1 = Math.min(w - 3, x1); y1 = Math.min(h - 3, y1); if (x1 - x0 + 1 > 6 || y1 - y0 + 1 > 6) continue;
      const tiles = []; for (let y = y0; y <= y1; y++) { const row = []; for (let x = x0; x <= x1; x++) row.push(by.get(`${x},${y}`)?.id || null); tiles.push(row); }
      out.push({ name: `${m} prop at ${x0},${y0}`, w: x1 - x0 + 1, h: y1 - y0 + 1, tiles, props: comp.length, kinds: [...new Set(comp.map(a => a.cls))].join('/') });
    }
  }
  return out.sort((a, b) => b.props - a.props);
}
