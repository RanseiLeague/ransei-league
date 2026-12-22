// (pure helpers: townlayout.js)
// CASTLE-TOWN DECORATION. The DS 'Where to go?' screen draws each kingdom's 7 buildings as icon sprites at fixed spots of the castle-town picture; castletown.json holds those spots. The run map's Routes sit on the painted road (arealayout.js), so the town's own buildings that no Route stands for are drawn as DECORATION at the ROM's spots,
// in the ROM's grey 'unavailable' look (icon cell 2, the look the original gives a building you cannot select), never interactive. Pure data helpers first (Node-testable), DOM layer after.
import { el, S } from './main.js';
import { facilityCell } from './nodeart.js';
import { decorFor, crowded, extraSpots } from './townlayout.js';

let DOC = null;
export const loadTown = () => (DOC ||= fetch(`${S.DATA}castletown/castletown.json`, { cache: 'no-store', optional: true }).then(r => (r.ok ? r.json() : null)).catch(() => null));   // optional: decoration only; a pack without the file (older build) shows no decoration and no error report (labs/shared/errorbox.js)

/** Builds the decoration layer for `place`; returns { layer, place(view) } (null when the pack lacks the data). `place(v)` positions every sprite for the camera view v ({ s, ox, oy }). */
export async function decorLayer(place, used, area = {}) {
  const doc = await loadTown(), rom = decorFor(doc, place, used), items = [...rom, ...extraSpots({ doc, place, romItems: rom, used, ...area })];   // area = { road, paths, pts, seed } (design choice: balance extras, townlayout.js) if (!items.length) return null;
  const layer = el('div', 'decor'); layer.setAttribute('aria-hidden', 'true'); layer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  const parts = [];
  for (const it of items) {
    const f = await facilityCell(it.icon, 2); if (!f) continue;   // cell 2 = shisetsuicon_unavailable (strategyart.json anims)
    const d = el('div', 'dec'); d.dataset.building = it.name; if (it.extra) d.dataset.extra = '1'; d.style.cssText = `position:absolute;image-rendering:pixelated;pointer-events:none;background:url(${S.DATA}${f.image}) no-repeat`; layer.append(d); parts.push([d, it, f]);
  }
  // size: the SAME whole factor the node icons use (nodeart.js facilityIcon: floor(px / longer side)), so a decoration is never bigger than a node; the spot (picture px) follows the camera.
  // `clear(pt)` = distance (picture px) from a spot to the drawn path (edges + nodes); a sprite whose edge is closer than 1.5 node icons (or that touches a node's icon / label rectangle) is hidden (townlayout.js crowded), so decoration never sits on or near the real path.
  return { layer, count: parts.length, place(v, px, clear = () => Infinity, rects = () => []) {
    for (const [d, it, f] of parts) {
      const [cx, cy, cw, ch, ox, oy] = f.c, sc = Math.max(1, Math.floor(px / Math.max(cw, ch))), W = cw * sc, H = ch * sc, sx = it.x * v.s + v.ox, sy = it.y * v.s + v.oy,
        // clearance: at least 1.5 node icons from every drawn edge / node (centre to the sprite's edge), and never over a node's icon, tick or label plate (rects, screen px, with a 6 px margin)
        near = crowded({ sx, sy, W, H, px, dist: clear([it.x, it.y]) * v.s, rects: rects(v) });
      d.style.display = near ? 'none' : '';
      d.style.left = (it.x * v.s + v.ox - (cw * sc) / 2 + (ox + cw / 2) * sc) + 'px'; d.style.top = it.y * v.s + v.oy - (ch * sc) / 2 + (oy + ch / 2) * sc + 'px';
      d.style.width = cw * sc + 'px'; d.style.height = ch * sc + 'px'; d.style.backgroundSize = `${f.w * sc}px ${f.h * sc}px`; d.style.backgroundPosition = `${-cx * sc}px ${-cy * sc}px`;
    } } };
}
