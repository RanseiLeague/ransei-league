// The ROM's own gauge (battle HUD bar, hud.json groups.lo.bar_bg / bar_fill, art audit C1 / A5): a 24 x 3 DS px track (3 tiles of `bar_bg`) with a 1 px tall fill strip
// (`bar_fill`, 8 px tile) on its middle row, one palette per colour (green / orange / blue / red). Same drawing as hud.js. Pixels are copied, scale = a whole number.
// The ROM has no XP, so the XP bar (Levels mode, [design choice, not ROM]) reuses the blue gauge with our own fill amount.
import { loadAtlas, loadHudDoc } from './dsui/atlas.js';

export const GAUGE_W = 24, GAUGE_H = 3;
const cache = new Map();
export class Gauge {
  constructor(atlas, g) { this.a = atlas; this.g = g; }
  has(col) { return this.g.bar_bg?.[col] != null && this.g.bar_fill?.[col] != null && this.a.has(this.g.bar_bg[col]) && this.a.has(this.g.bar_fill[col]); }
  /** Draw into ctx at DS px (x, y), scale k. frac 0..1 -> fill of 0..24 px (a started bar shows at least 1 px). */
  draw(ctx, col, frac, x, y, k) {
    const f = Math.max(frac > 0 ? 1 : 0, Math.round(GAUGE_W * Math.max(0, Math.min(1, frac)))), fc = this.a.cells[this.g.bar_fill[col]];
    for (let i = 0; i < 3; i++) this.a.draw(ctx, this.g.bar_bg[col], x + i * 8, y, k);
    ctx.imageSmoothingEnabled = false;
    for (let i = 0; i < f; i += 8) { const fw = Math.min(8, f - i); ctx.drawImage(this.a.img, fc[0], fc[1], fw, 1, (x + i) * k, (y + 1) * k, fw * k, k); }
  }
  /** A canvas of the gauge at scale k (CSS size = pixel size, for DOM screens). */
  canvas(col, frac, k) {
    const cv = document.createElement('canvas'); cv.width = GAUGE_W * k; cv.height = GAUGE_H * k; cv.style.cssText = 'image-rendering:pixelated;flex:none';
    this.draw(cv.getContext('2d'), col, frac, 0, 0, k); return cv;
  }
}
/** Load once; null without a pack (callers keep their code-drawn bar). */
export function loadGauge(root) {
  if (!cache.has(root)) cache.set(root, Promise.all([loadAtlas(root, 'lo'), loadHudDoc(root)]).then(([a, d]) => { const g = a && d?.groups?.lo ? new Gauge(a, d.groups.lo) : null; return g?.has('blue') ? g : null; }).catch(() => null));
  return cache.get(root);
}
