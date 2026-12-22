// ROM stat-stage art for Levels-mode stat changes (art audit A2 / A3): the game's own battle texts `lo` cells 322..334 ("Attack ^", "Defense v", ...;
// hud.json groups.lo.text atk_up .. hp_up). Each cell = the stat word + a 14 px double chevron at its right end (the empty column
// before it is the split; verified on the atlas). Pixels are copied as they are, never tinted or scaled by a fraction.
// Levels' stats map to the ROM channels they match: atk, def, spe -> spd, acc (the cell's own word is used). spa / sdf / eva have no ROM cell of their own; by the user's
// decision (2026-11-28, art audit A2 / A3) they reuse the chevron of Attack / Defense / Speed (the Speed chevron for Evasion) with our own label in the game font.
import { loadAtlas, loadHudDoc } from './dsui/atlas.js';
import { drawText } from './dsui/text.js';

const CHANNEL = { atk: 'atk', def: 'def', spe: 'spd', acc: 'acc' };
const ALIAS = { spa: 'atk', sdf: 'def', eva: 'spd' }, LABEL = { spa: 'Sp. Atk', sdf: 'Sp. Def', eva: 'Evasion' };   // [design choice, not ROM]: borrowed chevron + our label
const ARROW_W = 14;
const cache = new Map();

export class StatArt {
  constructor(atlas, text) { this.a = atlas; this.text = text || {}; this.col = new Map(); }
  /** ROM cell index for (Levels stat, up / down), or -1 when the ROM has none. */
  cell(stat, up) { const ch = CHANNEL[stat] || ALIAS[stat]; const i = ch ? this.text[`${ch}_${up ? 'up' : 'down'}`] : null; return i != null && this.a.has(i) ? i : -1; }
  /** true when the ROM cell carries the stat's own word (Atk / Def / Spe / Acc); false = borrowed chevron only. */
  own(stat) { return !!CHANNEL[stat]; }
  has(stat) { return this.cell(stat, true) >= 0; }
  /** Draw at DS pixel (x, y) (top-left of the art), scale k (whole). arrowOnly = just the chevron. Returns the width drawn in DS px (0 = no ROM art). */
  draw(ctx, stat, up, x, y, k, arrowOnly = false) {
    const i = this.cell(stat, up); if (i < 0) return 0;
    if (!this.own(stat)) arrowOnly = true;   // borrowed: never the other stat's word
    const c = this.a.cells[i], sx = arrowOnly ? c[0] + c[2] - ARROW_W : c[0], w = arrowOnly ? ARROW_W : c[2];
    if (ctx) { ctx.imageSmoothingEnabled = false; ctx.drawImage(this.a.img, sx, c[1], w, c[3], Math.round(x * k), Math.round(y * k), w * k, c[3] * k); }
    return w;
  }
  width(stat, up, arrowOnly) { return this.draw(null, stat, up, 0, 0, 1, arrowOnly); }
  height(stat, up) { const i = this.cell(stat, up); return i < 0 ? 0 : this.a.cells[i][3]; }
  /** The chevron's main colour as a CSS string (ROM palette, most frequent bright opaque pixel of the arrow). */
  colour(stat, up) {
    const i = this.cell(stat, up); if (i < 0) return null; if (this.col.has(i)) return this.col.get(i);
    const c = this.a.cells[i], cv = document.createElement('canvas'); cv.width = ARROW_W; cv.height = c[3];
    const x = cv.getContext('2d'); x.drawImage(this.a.img, c[0] + c[2] - ARROW_W, c[1], ARROW_W, c[3], 0, 0, ARROW_W, c[3]);
    const d = x.getImageData(0, 0, ARROW_W, c[3]).data, n = new Map();
    for (let p = 0; p < d.length; p += 4) if (d[p + 3] > 200 && d[p] + d[p + 1] + d[p + 2] > 300) { const key = `${d[p]},${d[p + 1]},${d[p + 2]}`; n.set(key, (n.get(key) || 0) + 1); }
    const best = [...n.entries()].sort((a, b) => b[1] - a[1])[0]; const r = best ? `rgb(${best[0]})` : null; this.col.set(i, r); return r;
  }
  /** A canvas of the art (full cell or chevron), for the 3D overlay. n chevrons side by side when arrowOnly (sharp change); the word cell stays one. */
  canvas(stat, up, n = 1, font = null) {
    const i = this.cell(stat, up); if (i < 0) return null;
    const c = this.a.cells[i], own = this.own(stat), lw = own ? c[2] - ARROW_W : (font ? Math.ceil(font.width(LABEL[stat])) + 3 : 0), cv = document.createElement('canvas');
    cv.width = lw + ARROW_W * n; cv.height = c[3];
    const x = cv.getContext('2d');
    if (own) x.drawImage(this.a.img, c[0], c[1], lw, c[3], 0, 0, lw, c[3]);
    else if (font) drawText(x, font, LABEL[stat], 1, 2, 1, { fill: this.colour(stat, up) || '#fff' });
    for (let j = 0; j < n; j++) x.drawImage(this.a.img, c[0] + c[2] - ARROW_W, c[1], ARROW_W, c[3], lw + j * ARROW_W, 0, ARROW_W, c[3]);
    return cv;
  }
}
/** Load once; resolves to a StatArt, or null when there is no pack / atlas (callers then keep the code-drawn fallback). */
export function loadStatArt(root) {
  if (!cache.has(root)) cache.set(root, Promise.all([loadAtlas(root, 'lo'), loadHudDoc(root)]).then(([a, d]) => a && d?.groups?.lo?.text ? new StatArt(a, d.groups.lo.text) : null).catch(() => null));
  return cache.get(root);
}
