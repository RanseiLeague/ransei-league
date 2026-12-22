// Theme OVERLAYS (design choice, not ROM; pairings approved by the user 2026-12-05). A generated BASE theme (38, 32, 35, 36, 37, 34, 33) keeps its tiles for the ground; an overlay theme
// (Volcano, Electric Floors, Grass Maze, Dojo, Desert, place 11 Garden, City and Industry, Dark Castle) adds STAMPS cut whole from its own source arenas (blocks with a flat one-level outer border, feature.js findFlatBlocks)
// that the existing feature hook places on a plateau of the plan (zone distance, retargeted level, random window). Nothing is ever generated from an overlay alone.
//   overlayRequests(ovCtx, { seed, size, units }) -> feature requests for generateMap({ features })   (call generateMap with borrow = a ctx that holds the base + overlay tiles)
//   overlayOf(themes, id) -> { id, name, base } | null          themes = data/design/terrain_themes.json
import { findFlatBlocks, banned } from './feature.js';
import { mulberry } from './gen.js';

/** Terrain ids an overlay's stamps may carry although the ground ban excludes them: Electric Floors' floor (id 3) is an ELECTRIC FEATURE placed as a patch (user decision 2026-12-05), still never ordinary ground. */
export const OVERLAY_ALLOW = { 'gym-electric': [3] };
export const overlayOf = (themes, id) => { const t = (themes.themes || []).find(x => x.id === id); return t?.overlayOn ? { id, name: t.name, base: t.overlayOn } : null; };
export const overlaysOn = (themes, base) => (themes.themes || []).filter(t => t.overlayOn === base).map(t => t.id);

const OUTER_TOL = 12;   // meshEdge units: a border that is flat to within a few units counts as flat (the electric floor panels sit 9 units proud of their border)
const SIZES = [[2, 2], [3, 2], [2, 3], [3, 3], [4, 3], [3, 4], [4, 4]];
/** Stamps of an overlay ctx per block size (cached on the ctx). A block needs clean / decor tiles the ground ban allows. */
export function overlayStamps(ovCtx, allow = []) {
  const key = '_ovStamps' + allow.join(','); if (ovCtx[key]) return ovCtx[key]; const out = [];
  for (const [w, h] of allow.length ? [[1, 1], [2, 1], [1, 2], ...SIZES] : SIZES) for (const s of findFlatBlocks(ovCtx, w, h, t => (!banned(t) || allow.includes(t.terrain[0])) && t.terrain[0] !== 26, OUTER_TOL)) out.push({ ...s, kind: 'overlay', name: `${s.name} (${w}x${h})` });
  return (ovCtx[key] = out);
}

/** How many overlay stamps a board takes and which: 1 up to 10x10, 2 up to 13, 3 above; the stamps offered are drawn per seed (a random half of all, so no two maps of a run offer the same set). */
export function overlayRequests(ovCtx, { seed = 1, size = 11, units = 3, allow = [] } = {}) {
  const [W, H] = Array.isArray(size) ? size : [size, size], m = Math.max(W, H), all = overlayStamps(ovCtx, allow).filter(s => s.w <= W - 6 && s.h <= H - 6); if (!all.length) return [];
  const rnd = mulberry(seed * 8191 + 17), pick = all.filter(() => rnd() < 0.6), stamps = pick.length ? pick : all, count = m <= 10 ? 1 : m <= 13 ? 2 : 3;
  return [{ kind: 'overlay', stamps, count, minZone: 2, maxBalance: Math.max(4, Math.round(m / 2)), carve: false, required: false, requiredAttempts: 24, preferLevel: true }];
}
