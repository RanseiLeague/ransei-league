/** Buildings of kingdom `place` that have a spot and whose level-1 icon is not in `used` (icons of the nodes drawn on the map). [{ i, name, fn, icon, x, y }] */
export function decorFor(doc, place, used = new Set()) {
  const k = doc?.kingdoms?.[place]; if (!k) return [];
  return k.buildings.filter(b => b.x != null && !b.icons.some(n => used.has(n))).map(b => ({ i: b.i, name: b.name, fn: b.fn, icon: b.icons[0], x: b.x, y: b.y }));
}

/** True when a decoration sprite (screen px: centre sx, sy, size W x H) is too close to the real map: its edge nearer than 1.5 node icons (px) to a drawn edge / node (`dist`, screen px, centre to path), or within 6 px of any node rectangle [x0, y0, x1, y1] (icon, tick, label plate). */
export const crowded = ({ sx, sy, W, H, px, dist, rects = [] }) => dist < Math.max(W, H) / 2 + 1.5 * px || rects.some(r => sx + W / 2 + 6 > r[0] && sx - W / 2 - 6 < r[2] && sy + H / 2 + 6 > r[1] && sy - H / 2 - 6 < r[3]);

// ===== EXTRA DECORATION (design choice, not ROM). The ROM puts a kingdom's 7 buildings on the town's building plots, which sit mostly on one side of this game's traced road. To balance the picture we add
// seeded extras on the emptier side of the road. Rule (general, no per-kingdom tuning): count the ROM decor spots left / right of the road polyline (signed side of the nearest segment); add max(0, |L - R|) extras, at most EXTRA_MAX, on the emptier
// side, each at a grid candidate that is at least CLEAR picture px from every path polyline and node and from every ROM building spot / other extra; sprites = the kingdom's unused icons (building levels 2 and 3, never an icon a node or a ROM spot already shows).
export const EXTRA_MAX = 4, CLEAR = 40, GRID = 8, MARGIN = 14;
/** Small seeded generator (mulberry32) over an int seed. */
export function rngOf(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const segDist = (a, b, [x, y]) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)); return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)); };
export const distToPaths = (polys, pt) => { let best = Infinity; for (const p of polys) for (let i = 1; i < p.length; i++) best = Math.min(best, segDist(p[i - 1], p[i], pt)); return best; };
/** Signed side of `pt` relative to the polyline `road` (direction start -> end): -1 / +1, 0 when on it. */
export function sideOf(road, [x, y]) { let best = Infinity, sg = 0; for (let i = 1; i < road.length; i++) { const d = segDist(road[i - 1], road[i], [x, y]); if (d < best) { best = d; sg = Math.sign((road[i][0] - road[i - 1][0]) * (y - road[i - 1][1]) - (road[i][1] - road[i - 1][1]) * (x - road[i - 1][0])); } } return sg; }
/** Extras for kingdom `place`: [{ icon, x, y, extra: true }]. `romItems` = decorFor(...) result, `used` = icons of drawn nodes, `road` = the kingdom's road polyline, `paths` = polylines to keep clear of (road, drawn edges), `pts` = node points, `seed` = run seed. */
export function extraSpots({ doc, place, romItems, used = new Set(), road, paths = [], pts = [], seed = 0, w = 272, h = 208 }) {
  const k = doc?.kingdoms?.[place]; if (!k || !road || road.length < 2) return [];
  const L = romItems.filter(b => sideOf(road, [b.x, b.y]) < 0).length, R = romItems.filter(b => sideOf(road, [b.x, b.y]) > 0).length, want = Math.min(EXTRA_MAX, Math.abs(L - R)); if (!want) return [];
  const side = L < R ? -1 : 1, rnd = rngOf((seed ^ Math.imul(place + 1, 0x9E3779B1)) >>> 0);
  const shown = new Set([...romItems.map(b => b.icon), ...k.buildings.map(b => b.icons[0])]);
  const pool = [...new Set(k.buildings.flatMap(b => [b.icons[1], b.icons[2]]))].filter(n => n !== 47 && !used.has(n) && !shown.has(n)).sort((a, b) => a - b);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const avoid = [...romItems.map(b => [b.x, b.y]), ...k.buildings.filter(b => b.x != null).map(b => [b.x, b.y]), ...pts], cand = [];
  for (let x = MARGIN; x <= w - MARGIN; x += GRID) for (let y = MARGIN + 6; y <= h - MARGIN; y += GRID) if (sideOf(road, [x, y]) === side && distToPaths([road, ...paths], [x, y]) >= CLEAR && avoid.every(q => Math.hypot(q[0] - x, q[1] - y) >= CLEAR * 0.9)) cand.push([x, y]);
  const out = [];
  while (out.length < want && pool.length && cand.length) { const [x, y] = cand.splice(Math.floor(rnd() * cand.length), 1)[0]; if (out.some(o => Math.hypot(o.x - x, o.y - y) < CLEAR)) continue; out.push({ icon: pool.shift(), x, y, name: 'extra', extra: true }); }
  return out;
}
