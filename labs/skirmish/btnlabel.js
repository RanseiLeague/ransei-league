// Button labels centred by the MEASURED GLYPH BOUNDING BOX of the ROM-font text (design choice, not ROM; the user's repeated centring problems with advance-width / baseline guesses).
//  * inkBox(rgba, w, h)           pure: bbox of the pixels with alpha > 0 in a text canvas (fill pixels only: the canvas is drawn without the outline).
//  * labelOrigin(box, rect)       pure: the DS-px draw origin (x, y) of the text so that the ink box is centred in rect = [x, y, w, h]; fractions allowed (drawText rounds to device px, so at k >= 2 an odd
//                                 difference is split in half DS px; at 1x the two margins differ by at most 1 px).
//  * glyphBox(font, text)         ink box of a label in a GameFont (memoised); the 1 px canvas margin of font.draw is part of the numbers (ink left = q0 - 1 DS px from the draw origin).
//  * drawBtnLabel(ctx, font, text, rect, k, o)   draws the label centred; o = { fill, halo, dx, dy } (dx, dy = extra whole-pixel shift, e.g. the hover / pressed nudge).
//  * btnAudit(font, cmn, specs, scales)          runtime audit (window.__btnAudit): renders every button (frame + label in a marker colour, no halo) at each scale into an offscreen canvas, MEASURES the
//                                 label pixels and the frame body pixels, and reports left / right / top / bottom margins; violations = |left - right| or |top - bottom| above one DS px (k device px).
// Nothing is cropped out of any ROM button image: the frame is the blank cmn cell stretched with drawFrame, the letters come from the ROM font.
import { drawRole, drawRoleK } from '../shared/text.js';

/** Bbox of alpha > 0 pixels: { l, t, r, b } with r / b exclusive, or null when the canvas is empty. */
export function inkBox(rgba, w, h) {
  let l = w, t = h, r = -1, b = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > 0) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  return r < 0 ? null : { l, t, r: r + 1, b: b + 1 };
}
/** Draw origin (DS px) that centres the ink box (given in text-canvas px, whose draw origin sits 1 px inside the canvas) in rect [x, y, w, h]. */
export function labelOrigin(box, [x, y, w, h]) {
  return [x + (w - (box.r - box.l)) / 2 - box.l + 1, y + (h - (box.b - box.t)) / 2 - box.t + 1];
}
const memo = new Map();
export function glyphBox(font, text) {
  const key = font.h + '|' + text; let b = memo.get(key);
  if (b === undefined) { const c = font.draw(text, '#ffffff', null), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; b = inkBox(d, c.width, c.height); memo.set(key, b); }
  return b;
}
export function drawBtnLabel(ctx, font, text, rect, k, { fill, halo, dx = 0, dy = 0, role = 'button', exactK = false } = {}) {   // exactK: a DOM button's label canvas that is CSS-sized 1:1 (drawRoleK)
  const box = glyphBox(font, text); if (!box) return;
  const [x, y] = labelOrigin(box, rect);
  (exactK ? drawRoleK : drawRole)(ctx, font, role, text, x + dx, y + dy, k, { ...(fill ? { fill } : {}), ...(halo !== undefined ? { halo } : {}) });
}

/** The SOLID FACE of a button frame (the flat blue area; the border, the highlight row, the bevel and the 3-row / 2-col drop shadow of the ROM cell are not part of it): bbox, relative to the button rect's origin, of the pixels
 *  that have the colour of the frame's centre, measured from the real drawn frame at 1x (memoised per cell / size). Returns [x, y, w, h]. Labels are centred on THIS rect (user feedback: text centred on the whole frame bbox sat 1 px low). */
const faces = new Map();
export function faceRect(cmn, cell, w, h, drawFrame) {
  const key = cell + '|' + w + 'x' + h; let f = faces.get(key); if (f) return f;
  const pad = 4, c = document.createElement('canvas'); c.width = w + 2 * pad + 4; c.height = h + 2 * pad + 4; const x = c.getContext('2d'); x.imageSmoothingEnabled = false; drawFrame(x, cmn, cell, pad, pad, w, h, 1);
  const d = x.getImageData(0, 0, c.width, c.height).data, at = (px, py) => { const i = (py * c.width + px) * 4; return d[i + 3] ? (d[i] << 16) | (d[i + 1] << 8) | d[i + 2] : -1; };
  const col = at(pad + (w >> 1), pad + (h >> 1)); let l = c.width, t = c.height, r = -1, b = -1;
  for (let py = 0; py < c.height; py++) for (let px = 0; px < c.width; px++) if (at(px, py) === col) { if (px < l) l = px; if (px > r) r = px; if (py < t) t = py; if (py > b) b = py; }
  f = [l - pad, t - pad, r - l + 1, b - t + 1]; faces.set(key, f); return f;
}
/** Runtime audit. specs = [{ id, label, w, h, cell }]; scales = [1, 2, 3, 4]. Renders the frame and the label (marker colour, no outline) at each scale into offscreen canvases, MEASURES the face (pixels of the centre colour) and the label
 *  pixels, and reports margins of the label inside the FACE. ok = |left - right| <= k and |top - bottom| <= k device px. Returns { rows, bad }. */
export function btnAudit(font, cmn, specs, scales, drawFrame) {
  const rows = [], MARK = '#ff00ff';
  for (const k of scales) for (const s of specs) {
    const pad = 4, W = (s.w + 2 * pad + 4) * k, H = (s.h + 2 * pad + 4) * k, mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.imageSmoothingEnabled = false; return [c, x]; };
    const [, fx] = mk(), [, lx] = mk(); drawFrame(fx, cmn, s.cell, pad, pad, s.w, s.h, k);
    const fd = fx.getImageData(0, 0, W, H).data, at = (px, py) => { const i = (py * W + px) * 4; return fd[i + 3] ? (fd[i] << 16) | (fd[i + 1] << 8) | fd[i + 2] : -1; };
    const col = at((pad + (s.w >> 1)) * k, (pad + (s.h >> 1)) * k); let fb = { l: W, t: H, r: -1, b: -1 };
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) if (at(px, py) === col) { if (px < fb.l) fb.l = px; if (px > fb.r) fb.r = px; if (py < fb.t) fb.t = py; if (py > fb.b) fb.b = py; }
    fb = { l: fb.l, t: fb.t, r: fb.r + 1, b: fb.b + 1 };
    const [fxs, fys, fw, fh] = faceRect(cmn, s.cell, s.w, s.h, drawFrame);
    drawBtnLabel(lx, font, s.label, [pad + fxs, pad + fys, fw, fh], k, { fill: MARK, halo: null });
    const lb = inkBox(lx.getImageData(0, 0, W, H).data, W, H);
    if (!lb || fb.r < 0) { rows.push({ id: s.id, label: s.label, k, error: 'empty' }); continue; }
    const left = lb.l - fb.l, right = fb.r - lb.r, top = lb.t - fb.t, bottom = fb.b - lb.b;
    rows.push({ id: s.id, label: s.label, k, left, right, top, bottom, ok: Math.abs(left - right) <= k && Math.abs(top - bottom) <= k && left >= 0 && top >= 0 });
  }
  return { rows, bad: rows.filter(r => r.error || !r.ok) };
}
