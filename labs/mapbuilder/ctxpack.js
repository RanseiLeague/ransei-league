// Packs the donor-arena data the solver needs into plain, structured-clone-able data and rebuilds the donor contexts from it, so the route lab can run generation in Web Workers (genworker.js).
// The solver never reads tile geometry (`mesh`): it reads the border profiles, surfaces, rendered border colours (`sig`), cells and classes the main thread computed once. Pure (no DOM, no three), node-testable.
import { xfResolve } from './xf.js';
import { roleOf, graphFromSurfaces } from './graph.js';
import { edgeCost } from './edgesig.js';
/** maps = { mapId: tm } (tm.meta = { w, h, tiles }), famMaps = { familyId: [mapId] }, stampsOf = mapId -> that map's stamps (family.js findStamps over { [mapId]: tm }) */
export function packEnv(maps, famMaps, stampsOf) {
  const out = { maps: {}, famMaps, stamps: {} };
  for (const [m, tm] of Object.entries(maps)) { out.maps[m] = { meta: { w: tm.meta.w, h: tm.meta.h, tiles: tm.meta.tiles.map(({ mesh, ...t }) => t) } }; out.stamps[m] = stampsOf(m) || []; }
  return out;
}
/** Rebuilds `ctxOf(ids)` like routelab's env(): the same tmaps order (ids, then each family's maps), the same pool / graph / stamps as family.js buildCtx, edgeCost from the packed tile signatures. */
export function unpackEnv(pack, generatable, edgeCostFn = edgeCost) {   // edgeCostFn null = no rendered-art cost (the node tools: the solver then uses the edge-signature file)
  const ctxs = new Map(), maps = pack.maps;
  const ctxOf = ids => { const k = [...new Set(ids)].sort().join(','); if (ctxs.has(k)) return ctxs.get(k);
    const tmaps = {}; for (const id of ids) for (const m of pack.famMaps[id] || []) tmaps[m] = maps[m];
    const tileById = new Map(), poolR = {}; for (const [m, tm] of Object.entries(tmaps)) for (const t of tm.meta.tiles) { tileById.set(t.id, t); const role = roleOf(t.cx, t.cy, tm.meta.w, tm.meta.h); if (role === 'I' && t.cls !== 'clean' && t.cls !== 'decor') continue; if (role[0] === 'i' && t.cls === 'sparse') continue; (poolR[role] ||= []).push(t); }
    const stamps = Object.keys(tmaps).flatMap(m => pack.stamps[m] || []).sort((a, b) => b.props - a.props), c = { tmaps, tileById, pool: poolR, graph: graphFromSurfaces([...tileById.values()]), stamps, T: id => (id ? (tileById.get(id) || xfResolve(tileById, id) || null) : null), edgeCost: edgeCostFn };
    ctxs.set(k, c); return c; };
  const wide = ctxOf(generatable); return { ctxOf, wide, edgeCost: edgeCostFn };
}
