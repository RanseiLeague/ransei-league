// STRUCTURE RULES (design choice, not ROM). Pure helpers (no DOM / fs) for labs/mapbuilder/structure_rules.html: the approved chunks (data/design/map_structure_chunks.json) grouped by label, the measured ground
// around each chunk (its source ring) and the user's per-label rules: allowed themes, where it may sit, how the ground around it is built, board size, count, rate.
import { inChunk } from './structchunks.js';
export const KEY = 'conquest.structureRules.v1', STEP = 25;   // one height level = 25 height units in the ROM tile data
export const WHERE = { any: 'anywhere inside', corner: 'in a corner', edge: 'along an edge (touching the rim)', centre: 'near the centre' };
export const RING = { flat: 'flat ring: level ground at the chunk\'s edge height', ramp: 'ramp ring: ground steps down / up to the board\'s plain', source: 'source ring: copy the original surroundings (needs the relief repair / hand-made tile chains)' };
export const RATE = { rare: 'rare (x0.5)', normal: 'normal', common: 'common (x2)' };
export const COUNT = [1, 2, 3, 4];
export const MIN_BOARD = [9, 11, 13, 15];
export const chunkId = (arena, i) => `${arena}#${i}`;
export const labelKey = l => (l || 'unnamed').trim().toLowerCase().replace(/\s+/g, ' ');
/** [{ key, label, items: [{ id, arena, family, i, chunk }] }] sorted by label; `doc` = map_structure_chunks.json (status 'good' only). */
export function groupChunks(doc) {
  const g = new Map(); for (const [arena, a] of Object.entries(doc.arenas || {})) a.chunks.forEach((c, i) => { if (c.status !== 'good') return; const k = labelKey(c.label); if (!g.has(k)) g.set(k, { key: k, label: c.label || 'Unnamed', items: [] }); g.get(k).items.push({ id: chunkId(arena, i), arena, family: a.family, i, chunk: c, note: a.note || '' }); });
  return [...g.values()].sort((a, b) => a.key.localeCompare(b.key));
}
/** Measured ground around chunk c of arena row r (rows of structure_chunks.json): ring cells (8-neighbours outside the chunk, not void), their heights and the step to the chunk's edge cells. */
export function ringOf(r, c) {
  const at = (x, y) => (x < 0 || y < 0 || x >= r.w || y >= r.h) ? null : { h: r.hs[y * r.w + x], t: r.terrain[y * r.w + x] }, ring = new Map(), edge = new Map(); let step = 0;
  for (let j = 0; j < c.h; j++) for (let i = 0; i < c.w; i++) { const x = c.x + i, y = c.y + j; if (!inChunk(c, x, y)) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const nx = x + dx, ny = y + dy; if (inChunk(c, nx, ny)) continue; const n = at(nx, ny); if (!n || n.h === null || n.t === 26) continue; ring.set(nx + ',' + ny, n.h); if (!dx || !dy) { edge.set(x + ',' + y, at(x, y).h); step = Math.max(step, Math.abs(n.h - at(x, y).h)); } } }
  const hs = [...ring.values()], eh = [...edge.values()], lv = [...new Set(hs.map(v => Math.round(v / STEP * 2) / 2))].sort((a, b) => a - b);
  let rimN = 0; for (let j = 0; j < c.h; j++) for (let i = 0; i < c.w; i++) { const x = c.x + i, y = c.y + j; if (inChunk(c, x, y) && (x === 0 || y === 0 || x === r.w - 1 || y === r.h - 1)) rimN++; }
  return { cells: ring.size, levels: lv, flat: lv.length <= 1, ringMin: hs.length ? Math.min(...hs) : null, ringMax: hs.length ? Math.max(...hs) : null, edgeMin: eh.length ? Math.min(...eh) : null, edgeMax: eh.length ? Math.max(...eh) : null, maxStep: step / STEP, rimCells: rimN };
}
/** Where the source chunk sits in its arena: 'corner' | 'edge' | 'centre' | 'inside' (from the box). */
export function placeOf(r, c) { const L = c.x === 0, T = c.y === 0, Rr = c.x + c.w === r.w, B = c.y + c.h === r.h, n = L + T + Rr + B; return n >= 2 ? 'corner' : n === 1 ? 'edge' : (Math.abs(c.x + c.w / 2 - r.w / 2) <= r.w * .2 && Math.abs(c.y + c.h / 2 - r.h / 2) <= r.h * .2) ? 'centre' : 'inside'; }
/** Default rule of a label group: the themes of its source arenas, anywhere, flat ring, board >= 11, one per map, normal rate. */
export const defaults = grp => ({ themes: [...new Set(grp.items.map(x => x.family))], where: 'any', ring: 'flat', ringLevels: 1, minBoard: 11, max: 1, rate: 'normal', note: '', off: [] });
export const ruleOf = (D, grp) => ({ ...defaults(grp), ...(D[grp.key] || {}) });
export function setRule(D, grp, k, v) { const e = D[grp.key] ||= {}; e[k] = v; if (JSON.stringify(e[k]) === JSON.stringify(defaults(grp)[k])) delete e[k]; if (!Object.keys(e).length) delete D[grp.key]; return D; }
export function toggleTheme(D, grp, t) { const cur = new Set(ruleOf(D, grp).themes); cur.has(t) ? cur.delete(t) : cur.add(t); return setRule(D, grp, 'themes', [...cur].sort()); }
export function toggleItem(D, grp, id) { const cur = new Set(ruleOf(D, grp).off); cur.has(id) ? cur.delete(id) : cur.add(id); return setRule(D, grp, 'off', [...cur].sort()); }
export function exportDoc(D, groups, date = new Date().toISOString().slice(0, 10)) {
  return { format: 'conquest-map-structure-rules', version: 1, note: 'Design choice, not ROM. Per chunk label (data/design/map_structure_chunks.json) the themes that may carry it, where it sits, how the ground around it is built, board size, count and rate; set in labs/mapbuilder/structure_rules.html. ring: flat | ramp | source. ringLevels = how many height levels the ground around it may differ. off = chunk ids (arena#index) the user does not want used.',
    exported: date, labels: Object.fromEntries(groups.map(g => { const r = ruleOf(D, g); return [g.label, { ...r, chunks: g.items.map(x => x.id), touched: !!D[g.key] }]; })) };
}
export function importDoc(j, groups) {
  if (!j || j.format !== 'conquest-map-structure-rules' || typeof j.labels !== 'object') return { ok: false, decisions: {}, dropped: 0 }; const out = {}; let dropped = 0;
  for (const [label, r] of Object.entries(j.labels)) { const g = groups.find(x => x.key === labelKey(label)); if (!g || !r || !r.touched) { if (!g) dropped++; continue; } const { chunks, touched, ...rest } = r; const d = defaults(g), e = {}; for (const k of Object.keys(d)) if (k in rest && JSON.stringify(rest[k]) !== JSON.stringify(d[k])) e[k] = rest[k]; if (Object.keys(e).length) out[g.key] = e; else out[g.key] = {}; }
  return { ok: true, decisions: out, dropped };
}
