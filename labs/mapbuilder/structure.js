// UNIQUE STRUCTURES (design choice, not ROM; user decisions 2026-12-06: own theme + overlay only, boards >= 11x11, rim-attached chunks, all 8 orientations).
// A building = a connected cluster (8-neighbour) of multi-level tiles (tile class 'multilevel') of at least MIN_CELLS cells in one source arena. The chunk is the source arena's own CORNER RECTANGLE that
// contains the cluster plus one ring toward the arena's inside, exactly like the water stamps (tilesolve.waterStamps): the open sides keep the source's void margin, so the chunk sits in a corner of the board and its
// rim is the board's rim; only the two inner sides must have flat tile borders (their heights may differ along the side: the relief ring outside the chunk takes each border tile's own height).
// The stamp goes through the SAME pre-solve path as the water stamp (layout2 putStamp, locked tiles, relief of the ring) BEFORE the solve, so the ring never has to match a finished board.
// Orientation: the rectangle turned by k = 0..7 (xf.js: 4 * mirror + quarter turns; turned tile ids "id~k" resolve through ctx.T / xfResolve, never stored in a ctx tile table).
//   structureStamps(base, ownMaps) -> [corner stamp { corner, w, h, tiles: [[t, i, j]], water: [], map, kind: 'structure', attach }]   (all turns)
import { xfPos, xfResolve, sideMap } from './xf.js';
export const MIN_CELLS = 4, RATE = 0.25, MIN_BOARD = 11, MAX_SIDE = 9, STRUCT_TRIES = 12;
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
/** Clusters of multi-level tiles of one source arena: [{ cells: [[x, y]], x0, y0, x1, y1 }] (sorted by position). */
export function buildingClusters(base, map) {
  const at = new Map(); for (const t of base.tileById.values()) if (t.map === map) at.set(`${t.cx},${t.cy}`, t);
  const ml = new Set([...at].filter(([, t]) => t.cls === 'multilevel').map(([k]) => k)), seen = new Set(), out = [];
  for (const k of [...ml].sort()) { if (seen.has(k)) continue; const q = [k]; seen.add(k); let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let i = 0; i < q.length; i++) { const [x, y] = q[i].split(',').map(Number); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (const [dx, dy] of N8) { const n = `${x + dx},${y + dy}`; if (ml.has(n) && !seen.has(n)) { seen.add(n); q.push(n); } } }
    out.push({ cells: q.map(s => s.split(',').map(Number)), x0, y0, x1, y1 }); }
  return out.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}
const flatSide = (tiles, side) => { let any = false; for (const t of tiles) { if (t.margin[0]) continue; const e = (t.meshEdge[side] || []).filter(v => v !== null); if (!e.length || e.some(v => v !== e[0])) return false; any = true; } return any; };
/** The unturned corner stamps of one tile set: one per (building cluster, arena corner) whose rectangle is real tiles only (rim margin allowed), at most MAX_SIDE square, with flat inner sides. */
export function cornerChunks(base, map, ok) {
  const at = new Map(), dims = []; for (const t of base.tileById.values()) if (t.map === map) { at.set(`${t.cx},${t.cy}`, t); dims[0] = t.mapW; dims[1] = t.mapH; } const [MW, MH] = dims, out = [], seen = new Set();
  for (const c of buildingClusters(base, map)) { if (c.cells.length < MIN_CELLS) continue;
    for (const corner of ['TL', 'TR', 'BL', 'BR']) { const left = corner[1] === 'L', top = corner[0] === 'T';
      const xa = left ? 0 : Math.max(0, c.x0 - 1), xb = left ? Math.min(MW - 1, c.x1 + 1) : MW - 1, ya = top ? 0 : Math.max(0, c.y0 - 1), yb = top ? Math.min(MH - 1, c.y1 + 1) : MH - 1;
      const w = xb - xa + 1, h = yb - ya + 1; if (w > MAX_SIDE || h > MAX_SIDE) continue; const key = `${corner}${xa},${ya},${w},${h}`; if (seen.has(key)) continue; seen.add(key);
      const tiles = []; let bad = false; for (let j = 0; j < h && !bad; j++) for (let i = 0; i < w; i++) { const t = at.get(`${xa + i},${ya + j}`); if (!t) { bad = true; break; } if (t.margin[0] || t.terrain[0] === 26) tiles.push([t, i, j]); else if (ok(t)) tiles.push([t, i, j]); else { bad = true; break; } }
      if (bad) continue; const col = i => tiles.filter(([, a]) => a === i).map(([t]) => t), row = j => tiles.filter(([, , b]) => b === j).map(([t]) => t);
      if (!flatSide(left ? col(w - 1) : col(0), left ? 'E' : 'W') || !flatSide(top ? row(h - 1) : row(0), top ? 'S' : 'N')) continue;
      if (tiles.filter(([t]) => !t.margin[0] && t.terrain[0] !== 26).length < w * h * 0.5) continue;   // mostly real ground, not a rim fragment
      const water = new Array(w * h).fill(false); for (const [t, i, j] of tiles) if (!t.margin[0] && t.terrain[0] === 2) water[j * w + i] = true;
      out.push({ corner, w, h, tiles, water, map, nWater: water.filter(Boolean).length, kind: 'structure', attach: corner, cluster: c.cells.length, name: `${map} building at ${c.x0},${c.y0} (${corner} ${w}x${h})` }); } }
  return out;
}
/** A corner chunk turned by k (0..7): tiles become turned tiles, positions turn with the block, the anchoring corner follows (`attach` = the board corner the open sides face). */
export function turnChunk(base, st, k) {
  if (!k) return st; const cell = { TL: [0, 0], TR: [st.w - 1, 0], BL: [0, st.h - 1], BR: [st.w - 1, st.h - 1] }[st.corner], pa = xfPos(k, cell[0], cell[1], st.w, st.h), W = pa.W, H = pa.H;
  const tiles = st.tiles.map(([t, i, j]) => { const v = xfResolve(base.tileById, `${t.id}~${k}`) || { ...t, id: `${t.id}~${k}` }; const p = xfPos(k, i, j, st.w, st.h); return [v, p.cx, p.cy]; });
  const corner = (pa.cy < H / 2 ? 'T' : 'B') + (pa.cx < W / 2 ? 'L' : 'R');
  const water = new Array(W * H).fill(false); st.tiles.forEach(([t, i, j]) => { if (st.water[j * st.w + i]) { const p = xfPos(k, i, j, st.w, st.h); water[p.cy * W + p.cx] = true; } });
  return { ...st, corner, attach: corner, w: W, h: H, tiles, water, k, name: `${st.name} turn ${k}` };
}
const flat = t => t.h9[0].every(v => Math.abs(v - t.h9[0][0]) <= 1.01);
const okTile = (t, banned) => !!t && t.cls !== 'empty' && t.cls !== 'sparse' && (!banned(t) || t.terrain[0] === 24) && (t.terrain[0] !== 2 || (t.cls === 'clean' && flat(t)));   // water allowed only as a flat clean pond (the chunk's own pool)
/** All structure stamps of the board's own theme (`ownMaps`: Set of map ids of the primary family and its overlay), every orientation. Cached on `base`. */
export function structureStamps(base, ownMaps, banned) {
  const key = '_structs' + [...ownMaps].sort().join(','); if (base[key]) return base[key]; const out = [];
  for (const map of [...ownMaps].sort()) for (const st of cornerChunks(base, map, t => okTile(t, banned))) for (let k = 0; k < 8; k++) { const v = turnChunk(base, st, k); if (v.tiles.length) out.push(v); }
  return (base[key] = out);
}
