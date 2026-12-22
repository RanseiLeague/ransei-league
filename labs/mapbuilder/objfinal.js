// FINAL OBJECT PASS for every generated board (user bug 2026-12-06: a blue and an orange portal on the same cell z-fought). Pure (node + browser), deterministic: objects are kept in list order.
// finalizeObjects(objects, { warpTypes }) -> { objects, dropped: [{ kind, type, x, y, why }] }
//  * footprint of an object = its cell plus every cell of `o.cells` ([{x, y}], e.g. a gimmick-54 lane); two objects never share a footprint cell, whatever their kinds / types (warps of any colour, ice, springs, props, pillars);
//  * the LATER object of a conflict is dropped; warps are kept in pairs: dropping one portal drops its partner (same type, same variant), and an odd portal is dropped too.
export const WARP_TYPES = new Set([79, 80, 81]);
const cellsOf = o => [`${o.x},${o.y}`, ...(o.cells || []).map(c => `${c.x},${c.y}`)];
export function finalizeObjects(objects, { warpTypes = WARP_TYPES } = {}) {
  const list = (objects || []).slice(), used = new Map(), dropped = [], gone = new Set(), pairKey = o => `${o.type}|${(o.params || [])[0] ?? 0}`;
  const drop = (o, why) => { if (gone.has(o)) return; gone.add(o); dropped.push({ kind: o.kind, type: o.type, x: o.x, y: o.y, why }); };
  for (const o of list) { if (gone.has(o)) continue; const fp = cellsOf(o), hit = fp.find(c => used.has(c) && !gone.has(used.get(c))); if (hit) { drop(o, 'shares cell ' + hit); continue; } for (const c of fp) used.set(c, o); }
  // warps in complete pairs (a dropped portal takes its partner with it; a pair key with an odd count loses its last portal)
  for (const o of list) if (warpTypes.has(o.type) && gone.has(o)) for (const p of list) if (p !== o && warpTypes.has(p.type) && pairKey(p) === pairKey(o) && !gone.has(p)) drop(p, 'partner portal dropped');
  const by = new Map(); for (const o of list) if (warpTypes.has(o.type) && !gone.has(o)) by.set(pairKey(o), [...(by.get(pairKey(o)) || []), o]);
  for (const [, v] of by) if (v.length % 2) drop(v[v.length - 1], 'single portal');
  return { objects: list.filter(o => !gone.has(o)), dropped };
}
