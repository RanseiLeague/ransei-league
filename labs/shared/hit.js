// MIN HIT TARGETS (MB5; design choice, not ROM). Touch targets should be at least 44 CSS px of the SCREEN (Apple / WCAG). On a phone the page layout is scaled down by the browser (fitscale.js), so
// the minimum in LAYOUT px is 44 / scale; fitscale.js publishes it as --hit (0px on a desktop with a mouse). The art is never enlarged or cropped, only the invisible hit area:
//   DOM buttons / chips: a ::after box of at least --hit x --hit (CSS in the page, `@media (pointer:coarse)` not needed: --hit is 0px otherwise);
//   canvas-drawn DS docks: hitSlopDS() widens the pointer test around a rect for touch / pen pointers only, after the exact test found nothing (so neighbours never lose their own pixels).
let lastType = 'mouse';
if (typeof addEventListener === 'function') addEventListener('pointerdown', e => { lastType = e.pointerType || 'mouse'; }, true);
export const lastPointerType = () => lastType;
/** Current minimum in layout CSS px (0 on desktop). */
export const hitMin = () => (typeof document === 'undefined' ? 0 : parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hit')) || 0);
/** Pure: extra DS px to add on each side of a control of size `sizeDS` (DS px) drawn at `k` device px per DS px on a `dpr` device-px-per-CSS-px canvas, so it is at least `hitCss` layout px. */
export const slopDS = (sizeDS, k, dpr, hitCss) => (hitCss > 0 && k > 0 ? Math.max(0, (hitCss * dpr / k - sizeDS) / 2) : 0);
/** Among rects [{ x, y, w, h, id }] (DS px) return the id whose slop-widened rect holds (x, y) and whose centre is nearest, or null. Touch / pen only. */
export function nearestSloppy(rects, x, y, k, dpr, hitCss) {
  if (lastType === 'mouse' || !(hitCss > 0)) return null;
  let best = null, bd = Infinity;
  for (const r of rects) {
    const sx = slopDS(r.w, k, dpr, hitCss), sy = slopDS(r.h, k, dpr, hitCss);
    if (x >= r.x - sx && x < r.x + r.w + sx && y >= r.y - sy && y < r.y + r.h + sy) { const d = Math.hypot(x - (r.x + r.w / 2), y - (r.y + r.h / 2)); if (d < bd) { bd = d; best = r.id; } }
  }
  return best;
}
/** Canvas-drawn DOM button: widen the hit area with transparent padding and cancel it with negative margins, so the drawn size and the layout stay exactly as they were (touch devices only: --hit is 0 otherwise). */
export function growHit(c, wCss = parseFloat(c.style.width), hCss = parseFloat(c.style.height)) {
  const m = hitMin(); if (!(m > 0) || !(wCss > 0) || !(hCss > 0)) return c;
  const px = Math.max(0, Math.round((m - wCss) / 2)), py = Math.max(0, Math.round((m - hCss) / 2)); if (!px && !py) return c;
  const mb = parseFloat(c.style.marginBottom) || 0;
  Object.assign(c.style, { boxSizing: 'content-box', padding: `${py}px ${px}px`, margin: `${-py}px ${-px}px ${mb - py}px` });
  return c;
}
