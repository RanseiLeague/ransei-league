// MAP LABEL PLACEMENT (design choice, not ROM; text standard M2). PURE: no DOM. The plate of a node / stop label is MEASURED (text.js mapPlateSize), so on the cover-scale view of a crowded map (the world map's south-west) the default spot
// under the icon can land on a neighbour's plate or icon. Each plate then takes the first free slot of: below (default), above, right, left, one row lower, one row higher, the four corners, then one row up / down beside the icon, always kept inside the view sideways. Greedy in priority order
// (selected, then open choices, then the rest), so the label the player is looking at never moves. When no slot is free the least-overlapping one wins and `clear` is false (the layout audit reports it).
// Rects are { x, y, w, h } in screen px of the map column. items: [{ id, icon, plate, prio? }], plate = the plate at its default spot. Returns Map id -> { dx, dy, clear }.
const TOL = 2, GAP = 3;
const area = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > TOL && h > TOL ? w * h : 0; };
export function placeLabels(items, { w: W, h: H, margin = 4 }) {
  const out = new Map(), placed = [], order = items.map((it, i) => [it, i]).sort((a, b) => (a[0].prio ?? 2) - (b[0].prio ?? 2) || a[1] - b[1]).map(x => x[0]);
  for (const it of order) {
    const { icon: ic, plate: p } = it; if (!p.w) continue;   // an icon without a label is only an obstacle
    const cx = ic.x + ic.w / 2, cy = ic.y + ic.h / 2;
    const slots = [[p.x, p.y], [cx - p.w / 2, ic.y - GAP - p.h], [ic.x + ic.w + GAP, cy - p.h / 2], [ic.x - GAP - p.w, cy - p.h / 2], [p.x, p.y + p.h + GAP], [cx - p.w / 2, ic.y - GAP - 2 * p.h - GAP], [ic.x + ic.w + GAP, ic.y + ic.h + GAP], [ic.x - GAP - p.w, ic.y + ic.h + GAP], [ic.x + ic.w + GAP, ic.y - GAP - p.h], [ic.x - GAP - p.w, ic.y - GAP - p.h], [ic.x + ic.w + GAP, cy + p.h / 2 + GAP], [ic.x + ic.w + GAP, cy - p.h * 1.5 - GAP], [ic.x - GAP - p.w, cy + p.h / 2 + GAP], [ic.x - GAP - p.w, cy - p.h * 1.5 - GAP]];
    // fallback: a ring search around the icon (every 1/2 plate sideways, every 1/2 plate row), nearest to the default spot first, so a crowded cluster still finds a clear spot close to its icon
    const ring = []; for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) ring.push([cx - p.w / 2 + i * p.w / 2, cy - p.h / 2 + j * (p.h + GAP) / 2]);
    ring.sort((a, b) => Math.hypot(a[0] - p.x, a[1] - p.y) - Math.hypot(b[0] - p.x, b[1] - p.y)); slots.push(...ring);
    let best = null;
    for (const [sx0, sy] of slots) {
      const sx = Math.max(margin, Math.min(W - margin - p.w, sx0)), r = { x: sx, y: sy, w: p.w, h: p.h };   // a label never leaves the view sideways
      let cost = 0; for (const q of placed) cost += area(r, q); for (const o of items) if (o !== it) cost += area(r, o.icon);
      if (r.y < 0 || r.y + r.h > H) cost += 1e6;   // never off the view vertically while another slot is free
      if (!best || cost < best.cost) best = { cost, r };
      if (cost === 0) break;
    }
    placed.push(best.r); out.set(it.id, { dx: best.r.x - p.x, dy: best.r.y - p.y, clear: best.cost === 0 });
  }
  return out;
}
/** DOM glue for areamap.js / world.js: `els` = Map id -> node button (each holds a `.ico` and a `.plate`, already positioned); `prioOf(id)` 0 = the label that must stay put. Moves a plate with a CSS transform only (layout and hit areas are untouched). */
export function applyLabelPlacement(mapcol, els, prioOf) {
  mapcol.__lbl = { els, prioOf };   // icons (sprites, castles) load after the first placement and change size: re-place once, whenever an icon's box changes (rAF-debounced)
  for (const b of els.values()) { const ic = b.querySelector('.ico'); if (ic && !ic.__lblro && typeof ResizeObserver !== 'undefined') { ic.__lblro = new ResizeObserver(() => { cancelAnimationFrame(mapcol.__lblT); mapcol.__lblT = requestAnimationFrame(() => { if (mapcol.isConnected && mapcol.__lbl) place(mapcol, mapcol.__lbl.els, mapcol.__lbl.prioOf); }); }); ic.__lblro.observe(ic); } }
  return place(mapcol, els, prioOf);
}
function place(mapcol, els, prioOf) {
  const o = mapcol.getBoundingClientRect(), rel = e => { const r = e.getBoundingClientRect(); return { x: r.x - o.x, y: r.y - o.y, w: r.width, h: r.height }; }, items = [];
  for (const [id, b] of els) { const pl = b.querySelector('.plate'); if (pl) pl.style.transform = ''; }
  for (const [id, b] of els) { const pl = b.querySelector('.plate'), ic = b.querySelector('.ico'); if (pl && ic) items.push({ id, prio: prioOf(id), icon: rel(ic), plate: rel(pl) }); else if (ic) items.push({ id, prio: 3, icon: rel(ic), plate: { x: 0, y: 0, w: 0, h: 0 } }); }
  const res = placeLabels(items, { w: o.width, h: o.height });
  for (const [id, r] of res) { const pl = els.get(id).querySelector('.plate'); if (r.dx || r.dy) pl.style.transform = `translate(${Math.round(r.dx)}px,${Math.round(r.dy)}px)`; }
  return res;
}
