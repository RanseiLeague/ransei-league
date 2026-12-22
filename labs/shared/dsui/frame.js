// DS UI kit: ONE shared window frame for Tip canvases and DOM windows (art audit item 4, rows B1 + B2).
// ROM source: the `msgwin` atlas (graphics/common/11_00_parts_sis_msgwin_up.G2DR): cells 4..15 are five window sizes as pairs, an even cell = the
// FRAME (a 3 px gold / olive border, transparent inside) and the odd cell after it = the FILL (a flat cream, 255,246,246). The border is the same pixels on every cell and uniform
// along each edge (verified by frame.test.mjs against the pack when present), so any window size is a 9-slice of cell 4: four 3 x 3 corners + four edges stretched from a 1 px strip.
// Cells already in the pack: no builder change, no PACK_VERSION bump. Drawn at a whole factor k, never smoothed. Without the atlas callers keep their old CSS / fillRect look.
export const FRAME_CELL = 4, FILL_CELL = 5, CAP = 3;
/** True when the atlas holds the two cells and the frame cell is big enough to slice. */
export const frameReady = atlas => !!atlas && atlas.has?.(FRAME_CELL) && atlas.has?.(FILL_CELL) && atlas.cells[FRAME_CELL][2] > 2 * CAP && atlas.cells[FRAME_CELL][3] > 2 * CAP;
/** Draw the frame border of a w x h DS px window with its top-left at DS px (x, y), scaled by the whole factor k. Interior untouched (fill is the caller's: a colour, or the ROM cream via `romFill`). */
export function drawFrame(ctx, atlas, x, y, w, h, k = 1) {
  if (!frameReady(atlas) || w < 2 * CAP || h < 2 * CAP) return false;
  const [sx, sy, cw, ch] = atlas.cells[FRAME_CELL], img = atlas.img, d = (a, b, c, e, X, Y, W, H) => ctx.drawImage(img, a, b, c, e, Math.round((x + X) * k), Math.round((y + Y) * k), W * k, H * k);
  ctx.imageSmoothingEnabled = false;
  d(sx, sy, CAP, CAP, 0, 0, CAP, CAP); d(sx + cw - CAP, sy, CAP, CAP, w - CAP, 0, CAP, CAP);                      // corners
  d(sx, sy + ch - CAP, CAP, CAP, 0, h - CAP, CAP, CAP); d(sx + cw - CAP, sy + ch - CAP, CAP, CAP, w - CAP, h - CAP, CAP, CAP);
  d(sx + CAP, sy, 1, CAP, CAP, 0, w - 2 * CAP, CAP); d(sx + CAP, sy + ch - CAP, 1, CAP, CAP, h - CAP, w - 2 * CAP, CAP);   // top / bottom edges: the 1 px strip repeated
  d(sx, sy + CAP, CAP, 1, 0, CAP, CAP, h - 2 * CAP); d(sx + cw - CAP, sy + CAP, CAP, 1, w - CAP, CAP, CAP, h - 2 * CAP);   // left / right edges
  return true;
}
/** The ROM FILL colour (the pixel at the middle of the fill cell) as '#rrggbb', or null when it cannot be read (no atlas / no canvas). */
export function romFill(atlas, doc = typeof document === 'undefined' ? null : document) {
  if (!frameReady(atlas) || !doc) return null;
  try {
    const [sx, sy, cw, ch] = atlas.cells[FILL_CELL], c = doc.createElement('canvas'); c.width = c.height = 1;
    const g = c.getContext('2d'); g.drawImage(atlas.img, sx + (cw >> 1), sy + (ch >> 1), 1, 1, 0, 0, 1, 1);
    const p = g.getImageData(0, 0, 1, 1).data; return p[3] ? '#' + [p[0], p[1], p[2]].map(v => v.toString(16).padStart(2, '0')).join('') : null;
  } catch { return null; }
}
/** Window frame for a DOM element: a (2 CAP + 1)-DS-px square PNG (data URL) for CSS `border-image`, plus the numbers the CSS needs. k = device pixels per DS px (whole). */
export function frameImage(atlas, k, doc = typeof document === 'undefined' ? null : document) {
  if (!frameReady(atlas) || !doc) return null;
  const n = (2 * CAP + 1) * k, c = doc.createElement('canvas'); c.width = c.height = n;
  if (!drawFrame(c.getContext('2d'), atlas, 0, 0, 2 * CAP + 1, 2 * CAP + 1, k)) return null;
  return { url: c.toDataURL('image/png'), slice: CAP * k };
}
/** Turn on the ROM frame for every `.win` (CSS in the host page, under `html.ds-frame`): sets --ds-frame / --ds-fslice / --ds-fw / --ds-fill and the class. Whole device pixels: k = round(devicePixelRatio) >= 1,
 *  border width = CAP * k / dpr CSS px (3 px at dpr 1 and 2, the width the old CSS border had). No atlas -> nothing changes (the old CSS look stays). */
export function installDomFrame(atlas, doc = typeof document === 'undefined' ? null : document, dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1) {
  if (!doc) return false;
  const k = Math.max(1, Math.round(dpr)), img = frameImage(atlas, k, doc); if (!img) return false;
  const s = doc.documentElement.style, fill = romFill(atlas, doc);
  s.setProperty('--ds-frame', `url(${img.url})`); s.setProperty('--ds-fslice', String(img.slice)); s.setProperty('--ds-fw', `${CAP * k / dpr}px`); if (fill) s.setProperty('--ds-fill', fill);
  doc.documentElement.classList.add('ds-frame'); return true;
}
/** The msgwin atlas once any caller has loaded it (the Tip loader sets it), so synchronous canvas code (skillcard.js) can frame without its own loader; null = not loaded / no pack. */
let shared = null;
export const setFrameAtlas = a => { shared = a || null; };
export const frameAtlas = () => shared;
/** The shared 3-step window background of a canvas card: interior `fill` over the whole w x h DS px, then the ROM frame; returns false (nothing drawn) without the atlas so the caller keeps its own. */
export function paintWindow(ctx, atlas, w, h, k, fill) {
  if (!frameReady(atlas)) return false;
  ctx.fillStyle = fill; ctx.fillRect(0, 0, w * k, h * k); return drawFrame(ctx, atlas, 0, 0, w, h, k);
}
