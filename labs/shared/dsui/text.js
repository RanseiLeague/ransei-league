// DS UI kit: the game's two fonts (fx/gamefont.js): 'font' (10x14, outlined, names and dialogue) and 'small' (8x11, labels).
// Strings are drawn at 1x into a canvas and blitted at a whole factor with smoothing off. Text is MSG text already formatted by the caller
// (labs/skirmish/battlemsg.js formatMsg); colour runs are [[text, fill], ...].
import { loadGameFont } from '../../../fx/gamefont.js';
export { loadGameFont };
const memo = new Map();
export const FILL = '#ffffff', HALO = '#303030';        // [G] default colours until the colour codes of the message code are traced
export function textWidth(font, runs) { return (typeof runs === 'string' ? [[runs]] : runs).reduce((w, r) => w + font.width(r[0]), 0); }
/** Draw text with its top-left at DS pixel (x, y), scale k. align: 'l' | 'c' | 'r' about x. */
export const fitLog = new Map();   // text-fit check: label -> {x0, x1, box} for every drawn label that leaves its box; read with window.__fit() (labs: ?debug=1 also logs)
/** Record that [x0, x1] (DS px) must lie inside box [l, r]; `name` identifies the element. */
export function fitCheck(name, x0, x1, box) {
  if (!box) return; if (x0 < box[0] - 0.01 || x1 > box[1] + 0.01) { if (!fitLog.has(name)) { fitLog.set(name, { x0: Math.round(x0 * 10) / 10, x1: Math.round(x1 * 10) / 10, box }); try { if (/[?&]debug=1/.test(location.search)) console.warn('text-fit overflow', name, x0, x1, box); } catch {} } }
}
if (typeof window !== 'undefined') { window.__fit = () => Object.fromEntries(fitLog); window.__fitReset = () => fitLog.clear(); }
/** `tk` (device px per glyph pixel, default = k): the glyph scale when it differs from the layout scale k (canvas role text, shared/text.js drawRole). Positions, boxes and align stay in layout DS px at k;
 *  the text is vertically centred in its DS row when tk < k. */
export function drawText(ctx, font, runs, x, y, k = 1, { align = 'l', halo = HALO, fill = FILL, box, clip = false, tk = k } = {}) {
  if (typeof runs === 'string') runs = [[runs]];
  const q = tk / k, dy = tk < k ? font.h * (k - tk) / 2 : 0;   // q: text size in layout DS px per glyph px
  const w = textWidth(font, runs) * q; x = align === 'c' ? x - w / 2 : align === 'r' ? x - w : x;
  if (box) {
    const nm = runs.map(r => r[0]).join('').slice(0, 40); fitCheck(nm, x, x + w, box);
    if (box.length > 3 && q === 1) {   // vertical: the ink rows of the glyphs (drawn at y - 1 with a 1 px margin) against box [.., .., top, bottom]
      const t = runs[0][0], c = font.draw(t, runs[0][1] || fill, halo), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let a = c.height, b = -1;
      for (let r = 0; r < c.height; r++) for (let q = 0; q < c.width; q++) if (d[(r * c.width + q) * 4 + 3] > 0) { if (r < a) a = r; if (r > b) b = r; }
      let l = c.width, rr = -1; for (let r = 0; r < c.height; r++) for (let q = 0; q < c.width; q++) if (d[(r * c.width + q) * 4 + 3] > 0) { if (q < l) l = q; if (q > rr) rr = q; }
      (window.__ink ||= {})[nm] = [y - 1 + a, y - 1 + b + 1, x - 1 + l, x - 1 + rr + 1];
      fitCheck(nm + ' [v]', y - 1 + a, y - 1 + b + 1, [box[2], box[3]]);
    }
  }
  if (!box && ctx.canvas && ctx.canvas.width) fitCheck('[canvas] ' + runs.map(r => r[0]).join('').slice(0, 40), x, x + w, [0, ctx.canvas.width / k]);   // no explicit box: the text must still lie inside its own canvas (= the window), else it is clipped
  let cx = x;
  ctx.imageSmoothingEnabled = false;
  if (clip && box) { ctx.save(); ctx.beginPath(); ctx.rect(box[0] * k, -1e4, (box[1] - box[0]) * k, 2e4); ctx.clip(); }   // the ROM draws a name into a fixed-width text canvas: anything wider is cut at the canvas edge [G: overflow behaviour not traced]
  for (const [t, col] of runs) {
    const key = font.h + '|' + t + '|' + (col || fill) + '|' + halo;
    let c = memo.get(key); if (!c) { c = font.draw(t, col || fill, halo); memo.set(key, c); if (memo.size > 600) memo.delete(memo.keys().next().value); }
    ctx.drawImage(c, Math.round(cx * k - tk), Math.round(y * k - tk + dy), c.width * tk, c.height * tk);   // the canvas has a 1 px outline margin
    cx += font.width(t) * q;
  }
  if (clip && box) ctx.restore();
}
