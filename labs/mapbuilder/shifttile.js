// SHIFTED STRUCTURE TILES (design choice, NOT ROM; user decision 2026-12-06). Pure (node + browser), nothing generated is stored.
// A structure chunk is cut from an original arena at the heights it had there. To put it into a generated board whose ground is at another level, the WHOLE chunk moves up or down by whole levels (one offset for all its tiles):
//   id `<src id>^o<d>` = the ROM tile `<src id>` (it may be a turned id `map:cx,cy~k`) with EVERY height (h9 grid, meshEdge samples, mesh y) moved by d half units (50 = one level; null edge samples stay null).
// The shifted chunk's open edges still run from the structure's floor to its rim, which no donor tile continues exactly; the solver accepts such a join within JOIN_TOL (tilesolve.js, 2 levels, inside the walk limits up 3 / down 4).
const SIDES = ['N', 'S', 'W', 'E'];
export const offId = (srcId, d) => `${srcId}^o${d}`;
export function parseOff(id) { const m = typeof id === 'string' ? /^(.*)\^o(-?\d+)$/.exec(id) : null; return m ? { src: m[1], d: +m[2] } : null; }
const shiftNull = (a, d) => (a ? a.map(v => (v === null || v === undefined ? v : v + d)) : a);
/** the tile record of a shifted tile: the source tile's art and fields, heights moved; `synth.off` = d (renderer: y + d / 2, game units) */
export function offTile(src, d, id = offId(src.id, d)) {
  const o = { ...src }; for (const k of Object.keys(o)) if (/^ix\d+$/.test(k)) delete o[k];   // the solver's per-context fit numbers belong to the source tile
  const edge = {}; for (const s of SIDES) edge[s] = shiftNull(src.meshEdge?.[s], d);
  return { ...o, id, map: `${src.map}^o`, h9: src.h9.map(g => shiftNull(g, d / 2)), meshEdge: edge, synth: { src, off: d }, sig: undefined };
}
/** Resolve a shifted id against a tile table (a ctx's tileById), cached per id, never stored in the table; `resolve` finds a turned source id. undefined when the id is not a shifted id or its source is missing. */
const SR = new WeakMap();
export function offResolve(tileById, id, resolve = null) {
  const o = parseOff(id); if (!o) return undefined; let m = SR.get(tileById); if (!m) SR.set(tileById, m = new Map()); let t = m.get(id); if (t) return t;
  const src = tileById.get(o.src) || (resolve && resolve(o.src)); if (!src) return undefined; m.set(id, t = offTile(src, o.d, id)); return t;
}
/** Open-edge samples (half units) of a chunk: `tiles` = [[tile, i, j]] of the MASKED cells; every edge side that faces a cell outside the mask. */
export function openSamples(tiles) {
  const has = new Set(tiles.map(([, i, j]) => i + ',' + j)), out = [];
  for (const [t, i, j] of tiles) for (const [s, di, dj] of [['N', 0, -1], ['S', 0, 1], ['W', -1, 0], ['E', 1, 0]]) { if (has.has((i + di) + ',' + (j + dj))) continue; for (const v of t.meshEdge?.[s] || []) if (v !== null && v !== undefined) out.push(v); }
  return out;
}
/** The chunk's own ground level in half units: the most common multiple of 50 among the open-edge samples >= 25 (ties to the higher); 0 when there are none. */
export function chunkLevel(tiles) {
  const c = new Map(); for (const v of openSamples(tiles)) if (v >= 25) { const k = Math.round(v / 50) * 50; c.set(k, (c.get(k) || 0) + 1); }
  let best = null; for (const [k, n] of c) if (best === null || n > c.get(best) || (n === c.get(best) && k > best)) best = k; return best ?? 0;
}
