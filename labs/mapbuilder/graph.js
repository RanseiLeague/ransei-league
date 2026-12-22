// Map Builder phase 2: tile continuation graph + surface brushes, derived at load from the tile library (no new ROM data, nothing stored).
// surface(tile) = texture hash of the material with most vertices in the tile (the ground paint); heuristic,
// A pair (a east of b, a south of b ...) is a CONTINUATION when the two touch in their own source arena (the artists drew them together: strong), or when their
// border profiles match and they share a surface (weak: heights fit, ground paint may still show a patch).
export const roleOf = (cx, cy, w, h) => { const r = (cy === 0 ? 'N' : cy === h - 1 ? 'S' : '') + (cx === 0 ? 'W' : cx === w - 1 ? 'E' : ''); if (r) return r; const i = (cy === 1 ? 'N' : cy === h - 2 ? 'S' : '') + (cx === 1 ? 'W' : cx === w - 2 ? 'E' : ''); return i ? 'i' + i : 'I'; };
export const profileOk = (a, b, loose) => { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) { if (a[i] === null || b[i] === null) { if (a[i] !== b[i] && !loose) return false; } else if (Math.abs(a[i] - b[i]) > 1) return false; } return true; };
export const sourceAdj = (a, b, dx, dy) => !!(a && b && a.map === b.map && b.cx === a.cx + dx && b.cy === a.cy + dy);
export const isFlat = t => t.h9[0].every(v => v === t.h9[0][0]);

/** Dominant ground texture of a tile (null for empty tiles). */
export function surfaceOf(lib, t) {
  const by = new Map(); for (const g of t.mesh?.groups || []) { const tex = lib.materials[g.mtl]?.tex; if (tex) by.set(tex, (by.get(tex) || 0) + g.n); }
  let best = null, n = 0; for (const [k, v] of by) if (v > n) { best = k; n = v; } return best;
}

/** tiles: all tile records of the family (with .map). Returns {surfaces, brushes, cont(a, b, dir) -> 0 none / 1 weak / 2 strong}. */
export function buildGraph(lib, tiles) {
  for (const t of tiles) t.surface = surfaceOf(lib, t);
  return graphFromSurfaces(tiles);
}
/** The continuation graph and brushes of tiles whose `surface` is already set (a Web Worker gets the surfaces with the packed tiles, ctxpack.js). */
export function graphFromSurfaces(tiles) {
  const cont = (a, b, dir) => {   // dir 'E': b is east of a;  'S': b is south of a
    const dx = dir === 'E' ? 1 : 0, dy = dir === 'S' ? 1 : 0;
    if (sourceAdj(a, b, dx, dy)) return 2;
    if (profileOk(dir === 'E' ? a.meshEdge.E : a.meshEdge.S, dir === 'E' ? b.meshEdge.W : b.meshEdge.N, false) && a.surface && a.surface === b.surface) return 1;
    return 0;
  };
  // brushes: one per ground texture used by interior floor tiles (clean / decor), biggest first
  const by = new Map();
  for (const t of tiles) { if (!t.surface || (t.cls !== 'clean' && t.cls !== 'decor')) continue; const r = roleOf(t.cx, t.cy, t.mapW, t.mapH); if (r !== 'I') continue; let b = by.get(t.surface); if (!b) by.set(t.surface, b = { surface: t.surface, tiles: 0, flat: 0, maps: new Set() }); b.tiles++; if (isFlat(t)) b.flat++; b.maps.add(t.map); }
  const brushes = [...by.values()].sort((a, b) => b.tiles - a.tiles).map((b, i) => ({ ...b, maps: [...b.maps], name: 'Floor ' + (i + 1) }));
  return { cont, brushes };
}

/** Best tile of `pool` for board cell (x, y) given placed neighbours. nbs = [{t, dir, loose}] where dir is where the neighbour sits relative to the cell ('W','E','N','S').
 *  Score: source-continuation 10, matching profile 4 (+3 same surface), mismatch disqualifies. `want` filters surface; `relief` allows sloped / ledge tiles. Deterministic variety via hash. */
export function pickTile(graph, pool, nbs, { surface = null, relief = false, hash = 0 } = {}) {
  let best = null, bs = -1e9;
  for (const c of pool) {
    if (surface && c.surface !== surface) continue; if (!relief && !isFlat(c)) continue;
    let s = 0, bad = false;
    for (const { t, dir, loose } of nbs) {
      const v = dir === 'W' ? graph.cont(t, c, 'E') : dir === 'E' ? graph.cont(c, t, 'E') : dir === 'N' ? graph.cont(t, c, 'S') : graph.cont(c, t, 'S');
      if (v === 2) s += 10; else if (v === 1) s += 4; else {
        const e = dir === 'W' ? profileOk(t.meshEdge.E, c.meshEdge.W, loose) : dir === 'E' ? profileOk(c.meshEdge.E, t.meshEdge.W, loose) : dir === 'N' ? profileOk(t.meshEdge.S, c.meshEdge.N, loose) : profileOk(c.meshEdge.S, t.meshEdge.N, loose);
        if (e) s += 2; else { bad = true; break; }
      }
      if (t.surface && t.surface === c.surface) s += 3;
    }
    if (bad) continue;
    s += c.cls === 'clean' ? 2 : c.cls === 'decor' ? 1 : -2;   // props that cross cells (crate stacks, hedges) only work as whole stamps: keep them out of plain painting
    if (isFlat(c)) s += 1.5;   // flat pieces keep the interior fillable (a raised rim edge next to the floor leaves no tile that can continue it)
    s += (((hash ^ c.cx * 31 ^ c.cy * 17 ^ c.map.charCodeAt(c.map.length - 1) * 7) * 2654435761) >>> 0) / 4294967296;   // 0..1 variety tie-break
    if (s > bs) { bs = s; best = c; }
  }
  return best;
}
