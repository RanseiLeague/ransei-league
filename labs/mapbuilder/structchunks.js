// STRUCTURE CHUNKS (design choice, not ROM; + the user's liked-structure list of 2026-12-06). Pure, no DOM / fs. The review lab (structure_chunks.html) shows each liked arena
// with PROPOSED chunk rectangles (this file: feature cells grouped by closeness, a guess to be corrected by the user) and lets the user edit / approve them. A chunk = { x, y, w, h, label, status, note } in cell coordinates.
export const STATUS = ['good', 'change', 'no'];
export const STATUS_LABEL = { good: 'Good chunk', change: 'Needs change', no: 'Not a structure' };
export const FEATURE_TERRAIN = new Set([1, 2, 3, 5, 7]);   // terrain ids that make a pool / hazard patch: lava, water, electric floor, ice, poison. Grass (4) and the other ids cover whole arenas, so they are not proposal seeds
export const KEY = 'conquest.structureChunks.v1';
/** cells: [{ terrain, cls, margin }] row-major (null = no tile). Proposal rectangles: feature cells (special terrain, multilevel / tall) joined when <= `gap` empty cells apart. [{ x, y, w, h, label, status: 'proposed', why }] */
export function proposeChunks(cells, W, H, gap = 1) {
  const feat = i => { const c = cells[i]; return !!c && c.terrain !== 26 && (FEATURE_TERRAIN.has(c.terrain) || c.cls === 'multilevel' || c.cls === 'tall'); };
  const seen = new Uint8Array(W * H), out = [];
  for (let s = 0; s < W * H; s++) { if (seen[s] || !feat(s)) continue; const q = [s]; seen[s] = 1;
    for (let k = 0; k < q.length; k++) { const x = q[k] % W, y = (q[k] / W) | 0; for (let dy = -gap - 1; dy <= gap + 1; dy++) for (let dx = -gap - 1; dx <= gap + 1; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const n = ny * W + nx; if (!seen[n] && feat(n)) { seen[n] = 1; q.push(n); } } }
    let x0 = W, y0 = H, x1 = -1, y1 = -1; const why = {}; for (const i of q) { const x = i % W, y = (i / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); const c = cells[i], k = FEATURE_TERRAIN.has(c.terrain) ? 'terrain ' + c.terrain : c.cls; why[k] = (why[k] || 0) + 1; }
    if (q.length < 2) continue; out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, label: '', status: 'proposed', why: Object.entries(why).map(([k, n]) => `${k} x${n}`).join(', ') }); }
  return out;
}
export const clampChunk = (c, W, H) => { const x = Math.max(0, Math.min(W - 1, Math.round(c.x))), y = Math.max(0, Math.min(H - 1, Math.round(c.y))); return { ...c, x, y, w: Math.max(1, Math.min(W - x, Math.round(c.w))), h: Math.max(1, Math.min(H - y, Math.round(c.h))) }; };
// NON-RECTANGULAR chunks: an optional `mask` = h strings of w characters, '1' = the cell belongs to the chunk. No mask = the whole rectangle.
/** Is cell (cx, cy) (arena coordinates) part of chunk c? */
export const inChunk = (c, cx, cy) => cx >= c.x && cx < c.x + c.w && cy >= c.y && cy < c.y + c.h && (!c.mask || c.mask[cy - c.y][cx - c.x] === '1');
export const cellCount = c => { let n = 0; for (let j = 0; j < c.h; j++) for (let i = 0; i < c.w; i++) if (inChunk(c, c.x + i, c.y + j)) n++; return n; };
/** New bounding box (x, y, w, h) for chunk c; mask cells outside the old box are in the chunk, inside keep their value. Returns a new chunk (clamped to the arena). */
export function resizeChunk(c, nx, ny, nw, nh, W, H) {
  const okMask = Array.isArray(c.mask) && c.mask.length === c.h && c.mask.every(m => typeof m === 'string' && m.length === c.w), r = clampChunk({ ...c, x: nx, y: ny, w: nw, h: nh }, W, H); delete r.mask; if (!okMask) return r;
  r.mask = Array.from({ length: r.h }, (_, j) => Array.from({ length: r.w }, (_, i) => { const X = r.x + i, Y = r.y + j, inOld = X >= c.x && X < c.x + c.w && Y >= c.y && Y < c.y + c.h; return !inOld || c.mask[Y - c.y][X - c.x] === '1' ? '1' : '0'; }).join('')); return r;
}
/** Paint (on) or erase (off) one cell of chunk c; the box grows to hold painted cells and shrinks to the cells left. Returns the new chunk, or null when no cell is left. */
export function paintCell(c, cx, cy, on, W, H) {
  if (inChunk(c, cx, cy) === on) return c; const cells = []; for (let j = 0; j < c.h; j++) for (let i = 0; i < c.w; i++) if (inChunk(c, c.x + i, c.y + j)) cells.push([c.x + i, c.y + j]);
  const set = new Set(cells.map(([x, y]) => x + ',' + y)); if (on) set.add(cx + ',' + cy); else set.delete(cx + ',' + cy); if (!set.size) return null;
  const pts = [...set].map(k => k.split(',').map(Number)), x0 = Math.min(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), x1 = Math.max(...pts.map(p => p[0])), y1 = Math.max(...pts.map(p => p[1]));
  const w = x1 - x0 + 1, h = y1 - y0 + 1, mask = Array.from({ length: h }, (_, j) => Array.from({ length: w }, (_, i) => set.has((x0 + i) + ',' + (y0 + j)) ? '1' : '0').join(''));
  const r = { ...c, x: x0, y: y0, w, h }; if (mask.every(row => !row.includes('0'))) delete r.mask; else r.mask = mask; return r;
}
export const chunkAt = (chunks, cx, cy) => { let best = -1, bn = 1e9; chunks.forEach((c, i) => { if (inChunk(c, cx, cy)) { const n = cellCount(c); if (n <= bn) { best = i; bn = n; } } }); return best; };
/** Effective chunk list of an arena: the user's edited list when it exists, else the proposals. */
export const chunksOf = (D, row) => D[row.id]?.chunks || row.proposals;
export function exportDoc(D, rows, date = new Date().toISOString().slice(0, 10)) {
  const arenas = {}; for (const r of rows) { const d = D[r.id]; if (!d) continue; const chunks = (d.chunks || []).filter(c => c.status !== 'proposed').map(({ x, y, w, h, label, status, note, mask }) => ({ x, y, w, h, ...(mask ? { mask } : {}), label: label || '', status, ...(note ? { note } : {}) })); if (chunks.length || d.note) arenas[r.id] = { size: `${r.w}x${r.h}`, family: r.family, intent: r.intent || '', ...(d.note ? { note: d.note } : {}), chunks }; }
  return { format: 'conquest-map-structure-chunks', version: 1, note: 'Design choice, not ROM. Chunk rectangles (cell coordinates of the original arena) the user approved in labs/mapbuilder/structure_chunks.html. status: good | change | no | proposed. intent = what the user likes about the arena.', exported: date, arenas };
}
export function importDoc(j, rows) {
  if (!j || j.format !== 'conquest-map-structure-chunks' || typeof j.arenas !== 'object') return { ok: false, decisions: {}, dropped: 0 };
  const known = new Map(rows.map(r => [r.id, r])), out = {}; let dropped = 0;
  for (const [id, a] of Object.entries(j.arenas)) { const r = known.get(id); if (!r || !a) { dropped++; continue; } out[id] = { ...(a.note ? { note: a.note } : {}), chunks: (a.chunks || []).map(c => ({ ...resizeChunk(c, c.x, c.y, c.w, c.h, r.w, r.h), label: String(c.label || ''), status: [...STATUS, 'proposed'].includes(c.status) ? c.status : 'proposed', ...(c.note ? { note: String(c.note) } : {}) })) }; }
  return { ok: true, decisions: out, dropped };
}
