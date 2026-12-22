// MAP LAYERS + ROAD PAINT (design choice, not ROM). PURE (no DOM): the ONE draw-order table of the region (area) map and the road pixels.
// ROM evidence for roads: the DS 'Where to go?' screen draws NO road sprites; the paths are PAINTED into 03_01_BG_castlemap_NN_lo (roads are painted in the background,
// the 7 buildings are icon sprites on top). So the overlay roads of this game are a design addition; their look (below) is a design choice for the user to pick, never ROM data.
import { roadPoints } from './areafigure.js';

/** DRAW ORDER, back to front (z-index inside .mapcol). Everything on the region map takes its z-index from here; areamap.js / mapcam.js read these values, nothing else sets one.
 *  ground (picture) < roads < junction (the world map's junction dots, above every road) < decor (grey buildings without a Route) < nodes (Route buildings, revealed or silhouette, with their labels) < edge markers < camera buttons < ui (back button) < pc (the player's piece: ALWAYS last). */
export const LAYER_ORDER = ['ground', 'roads', 'junction', 'decor', 'nodes', 'edge', 'camui', 'ui', 'pc'];
export const LAYERS = Object.freeze(Object.fromEntries(LAYER_ORDER.map((n, i) => [n, i])));

/** The ONE road look (user decision 2026-12-17, replaces the earlier line / dash mixes: "dash looks bad, let's just do line roads in different colors"): a solid line of 1 DS pixel with a 1 pixel dark outline, on every screen.
 *  u = one DS pixel of the picture on screen. Only the COLOUR changes from screen to screen (ROAD_PALETTE, roadColourOfRegion, WORLD_ROAD_COLOUR). No options, no switches. */
export const ROAD_LINE = Object.freeze({ edge: 1 });
/** Open-choice colour (the road(s) the player can take next), the same on every screen, solid and still (no marching, user decision 2026-12-17). No palette colour is a green. */
export const ROAD_GO = Object.freeze({ fill: '#9ff0a8', edgeCol: '#1f5a2a' });
/** Road colours. Per colour the four states: base (fill / edge), walk (brighter / lighter, walked), far (not reached: dimmer, still a solid line), and the shared open-choice green (ROAD_GO). Hues chosen to read on the ROM region pictures
 *  (green / brown / grey land, blue water): none is a green, none a dark colour, every one has a dark outline. Index 0 is the starting town's khaki (the sand #fff0c0 family the user liked). */
const mk = (id, name, fill, edge, walk, walkEdge, far, farEdge) => Object.freeze({ id, name, base: Object.freeze({ fill, edgeCol: edge }), walk: Object.freeze({ fill: walk, edgeCol: walkEdge }), far: Object.freeze({ fill: far, edgeCol: farEdge }), go: ROAD_GO });
export const ROAD_PALETTE = Object.freeze([
  mk(0, 'khaki', '#fff0c0', '#4a2c14', '#ffe070', '#6a4a10', '#b8a878', '#4a2c14'),
  mk(1, 'pink', '#ffa8d8', '#4a1430', '#ffe0f0', '#7a2858', '#b07890', '#4a1430'),
  mk(2, 'orange', '#ffa850', '#5a2a08', '#ffd8a0', '#8a4a10', '#a8784a', '#4a2408'),
  mk(3, 'sky', '#7cc8ff', '#10305a', '#d0eeff', '#2a5a9a', '#6890b0', '#10305a'),
  mk(4, 'lavender', '#c8a8ff', '#2a1850', '#eadcff', '#5a3a98', '#8a78b0', '#2a1850'),
  mk(5, 'coral', '#ff7070', '#4a0c0c', '#ffb8b0', '#8a2020', '#a85858', '#3a0808'),
]);
/** The world map's own fixed road colour (not in the palette's rotation): white with the dark outline reads on both the land and the sea of the Ransei picture. */
export const WORLD_ROAD_COLOUR = Object.freeze(mk(6, 'world white', '#ffffff', '#3a2a1a', '#ffd23a', '#6a4a10', '#a8b0b8', '#3a2a1a'));
/** ONE road colour per REGION (area / place map), deterministic (no Math.random, no time). `order` = the region's position in the run's route (home = 0, stage s = s + 1), as areamap.js passes it.
 *  Home (order 0) is always the khaki; stages 1.. cycle the other five colours in order, so two regions in a row never share a colour and the same run always looks the same.
 *  Without `order` (not known at the call site) it falls back to the place id. `seed` is kept for the call signature only. */
export function roadColourOfRegion(seed = 0, place = 0, order = null) {
  const o = order ?? place; return ROAD_PALETTE[o <= 0 ? 0 : 1 + ((o - 1) % (ROAD_PALETTE.length - 1))];
}

/** Rasterise a sampled curve (picture px) on the pixel grid: ordered unique cells [x, y], each 4-connected to the previous one (a diagonal step gets its corner cell: a clean join at bends). ONE rasteriser for every road of every screen. */
function rasterCells(p) {
  const out = []; let lx = null, ly = null;
  for (const [x, y] of p) {
    const cx = Math.floor(x), cy = Math.floor(y); if (cx === lx && cy === ly) continue;
    if (lx !== null && cx !== lx && cy !== ly) out.push([cx, ly]);
    out.push([cx, cy]); lx = cx; ly = cy;
  }
  return out;
}
/** The road a -> b (picture px, the cubic of areafigure.roadPoints) rasterised on the DS pixel grid: ordered unique cells [x, y] of 1 picture pixel. Each cell is 4-connected to the previous one. */
export function roadCells(a, b, sag = 4) {
  const n = Math.max(24, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 3));
  return rasterCells(roadPoints(a, b, n, sag));
}

// ---- WORLD MAP roads (user decision 2026-12-17: one line style everywhere; the world map has ONE colour of its own, WORLD_ROAD_COLOUR) ----
/** World picture px per road cell: the Ransei picture (544 x 448) is twice the pixel density of a region picture (272 x 208), so one road cell = 2 picture px keeps the road as thick on screen as on the region maps. */
export const WORLD_CELL = 2;
/** A world leg (smoothed through its points, Catmull-Rom to cubic Beziers, the curve the old SVG road had) rasterised in cells of WORLD_CELL picture px: [cells, in cell units]. Draw with view scale v.s * WORLD_CELL. */
export function worldCells(pts, u = WORLD_CELL) {
  const q = pts.map(([x, y]) => [x / u, y / u]), out = [];
  for (let i = 0; i < q.length - 1; i++) {
    const a = q[Math.max(0, i - 1)], b = q[i], c = q[i + 1], e = q[Math.min(q.length - 1, i + 2)], n = Math.max(8, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) * 3));
    const c1 = [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6], c2 = [c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6];
    for (let k = i ? 1 : 0; k <= n; k++) { const t = k / n, m = 1 - t; out.push([m * m * m * b[0] + 3 * m * m * t * c1[0] + 3 * m * t * t * c2[0] + t * t * t * c[0], m * m * m * b[1] + 3 * m * m * t * c1[1] + 3 * m * t * t * c2[1] + t * t * t * c[1]]); }
  }
  return rasterCells(out);
}
/** Rects to fill, in screen px, back to front: the edge colour first (each lit cell grown by 1 cell), then the fill. View v = { s, ox, oy }; dpr snaps every edge to a device pixel (no blur). */
export function roadRects(cells, v, state, dpr = 1) {
  const q = x => Math.round(x * dpr) / dpr, r = (cx, cy, g) => { const x0 = q(cx * v.s + v.ox - g * v.s), y0 = q(cy * v.s + v.oy - g * v.s), x1 = q((cx + 1) * v.s + v.ox + g * v.s), y1 = q((cy + 1) * v.s + v.oy + g * v.s); return [x0, y0, x1 - x0, y1 - y0]; };
  return { edge: { col: state.edgeCol, rects: cells.map(([x, y]) => r(x, y, ROAD_LINE.edge)) }, fill: { col: state.fill, rects: cells.map(([x, y]) => r(x, y, 0)) } };
}

/** DRAW ORDER BY STATE (design choice, user decision 2026-12-17): lowest first, so a walked or open-choice road is never covered by an unreached or base one: far (unreached) < base < walk (walked) < go (open choice, last). */
export const ROAD_STATE_PRIORITY = Object.freeze({ far: 0, base: 1, walk: 2, go: 3 });
/** `rds` sorted by state priority (stable: within a state the list order is kept). A new array; the input is not changed. */
export function roadsByPriority(rds) { return rds.map((r, i) => [r, i]).sort((a, b) => (ROAD_STATE_PRIORITY[a[0][1]] ?? 1) - (ROAD_STATE_PRIORITY[b[0][1]] ?? 1) || a[1] - b[1]).map(x => x[0]); }

/** The ONE road painter of the game (region maps and the world map): `rds` = [[cells, state, colour, u?]] back to front, colour = a ROAD_PALETTE entry or WORLD_ROAD_COLOUR, `g` a 2d context already scaled by dpr, v = { s, ox, oy } the picture -> screen view.
 *  u = picture px per cell (1 on a region map, WORLD_CELL on the world map). Whole device pixels, no smoothing. Every state is a continuous solid line (colour only tells the state). */
export function paintRoadList(g, rds, v, dpr = 1) {
  // consecutive roads of one state are ONE group: all their outlines first, then all their fills, so no outline cuts through a neighbour's fill of the same state; a later (higher priority) state still paints over an earlier one
  for (let i = 0; i < rds.length;) {
    let e = i; while (e < rds.length && rds[e][1] === rds[i][1] && rds[e][2] === rds[i][2] && (rds[e][3] ?? 1) === (rds[i][3] ?? 1)) e++;
    const part = rds.slice(i, e).map(([cells, state, colour, u = 1]) => roadRects(cells, { s: v.s * u, ox: v.ox, oy: v.oy }, colour[state], dpr));
    for (const key of ['edge', 'fill']) for (const p of part) { g.fillStyle = p[key].col; for (const r of p[key].rects) g.fillRect(...r); }
    i = e;
  }
}

// ---- JUNCTION MARKER of the world map (design choice, not ROM; user decision 2026-12-17 'yes, add the junction marker'; worldlanes.js step 6) ----
/** The dot: a solid 3 x 3 block of road cells without its corners (a plus, 5 cells), centred on the cell of `at` (picture px). Cells in cell units like worldCells. */
export function junctionCells(at, u = WORLD_CELL) {
  const cx = Math.floor(at[0] / u), cy = Math.floor(at[1] / u); return [[cx, cy], [cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]];
}
/** Draw the dots of `markers` (picture px) in the world road base colour (white fill, the roads' dark outline, 1 cell grown), whole device pixels, no smoothing. Call AFTER paintRoadList (the dots are above every road) and BELOW the towns (LAYERS.junction < LAYERS.nodes). */
export function paintJunctions(g, markers, v, dpr = 1, u = WORLD_CELL) {
  const parts = markers.map(m => roadRects(junctionCells(m, u), { s: v.s * u, ox: v.ox, oy: v.oy }, WORLD_ROAD_COLOUR.base, dpr));
  for (const key of ['edge', 'fill']) for (const p of parts) { g.fillStyle = p[key].col; for (const r of p[key].rects) g.fillRect(...r); }
}
