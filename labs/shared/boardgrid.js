// GENERATED BOARD -> BATTLE MAP DATA. Pure, no DOM. DESIGN CHOICE, NOT ROM (a generated board has no ROM grid record).
// The battle loads an arena as (index entry, grid.json, gimmick placements). For a generated board:
//   * `base` = the grid of the placed tiles (labs/mapbuilder/boardbuild.js compositeGrid: h[9], top, terrain, margin from each tile record),
//   * the two start zones of the generator (genjob result `layout.zones`: cell indices) become the start slots 0..5 (side A) and 6..11 (side B), exactly the shape of the ROM grids (armies.js startSides),
//   * the generated objects (mechanics, warps, props: GimmickPlacement { type, x, y, facing, mode, params, cells? }) go to `placements`, the shape of gimmicks.json maps[id].objects (core placementsFromGimmicks).
// Passability needs no pass-class field: core takes it from the terrain id, the margin flag and the objects' own pass class (adapters.ts mapFromGrid).
const DIR = { N: 0, E: 1, S: 2, W: 3 };
const centre = (zone, W) => { let x = 0, y = 0; for (const i of zone) { x += i % W; y += (i - (i % W)) / W; } return [x / zone.length, y / zone.length]; };
/** facing of a unit that starts in zone `a` looking at zone `b` (dominant axis; ties look along the long board side) */
const facing = (a, b, W) => { const [ax, ay] = centre(a, W), [bx, by] = centre(b, W), dx = bx - ax, dy = by - ay; return Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? DIR.N : DIR.S) : (dx > 0 ? DIR.E : DIR.W); };
/** -> { grid, placements, slots: [nA, nB] } ; `g` = genjob result `g` (W, H, layout.zones, objects). Throws when a zone has no cell (an illegal board never runs). */
export function gridFromBoard(base, g) {
  const zones = g.layout?.zones; if (!zones || zones.length !== 2 || !zones[0].length || !zones[1].length) throw new Error('board has no start zones');
  const W = base.w, cells = base.cells.map(c => ({ ...c, start: null })), starts = [];
  zones.forEach((z, k) => { const f = facing(z, zones[1 - k], W); z.slice(0, 6).forEach((i, n) => { const x = i % W, y = (i - x) / W, c = cells[y * W + x]; if (!c || c.margin) throw new Error('start cell ' + x + ',' + y + ' is not playable'); c.start = k * 6 + n; starts.push({ slot: k * 6 + n, x, y, side: f, k }); }); });
  const out = starts.map(({ k, ...s }) => s), perSide = [0, 1].map(k => starts.filter(s => s.k === k).length);
  return { grid: { ...base, cells, starts: out, objects: [] }, placements: (g.objects || []).map(o => ({ type: o.type, x: o.x, y: o.y, facing: o.facing ?? null, mode: o.mode ?? 0, ...(o.cells ? { cells: o.cells } : {}), ...(o.params ? { params: o.params } : {}) })), slots: perSide };
}
