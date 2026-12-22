// DS UI kit: two-screen full-screen scene. The DS upper and lower screens (256 x 192) are drawn side by side, 8 DS px apart, centred
// at kS (whole device pixels per DS pixel, scale.js) over an opaque backdrop; a scene that uses only one screen is centred alone. Everything inside is drawn in
// the screen's own DS coordinates, like a Dock, so the positions stay the original's.
import { fitCheck } from './text.js';
import { DS_W, DS_H, kS, kP } from './scale.js';
export const GAP = 8;

/** Layout for window (wDev, hDev): {k, up: {x, y}, lo: {x, y}} = device pixel origin of each screen's DS (0, 0); only the screens asked for are placed. */
export function twoScreen(wDev, hDev, { upper = true, lower = true } = {}) {
  const k = kS(wDev, hDev), n = (upper ? 1 : 0) + (lower ? 1 : 0) || 1, total = (n * DS_W + (n - 1) * GAP) * k;
  const x0 = Math.round((wDev - total) / 2), y0 = Math.round((hDev - DS_H * k) / 2);
  return { k, up: upper ? { x: x0, y: y0 } : null, lo: lower ? { x: x0 + (upper ? (DS_W + GAP) * k : 0), y: y0 } : null };
}
/** One screen centred alone at kP (a lower-screen overlay over the board: Victory / Defeat, battle start). */
export function overlayScreen(wDev, hDev) { const k = kP(wDev, hDev); return { k, lo: { x: Math.round((wDev - DS_W * k) / 2), y: Math.round((hDev - DS_H * k) / 2) } }; }
/** Run draw(ctx, k) with the screen's DS (0, 0) at origin o, clipped to the 256 x 192 screen. */
export function drawScreen(ctx, o, k, draw, clip = true) {
  ctx.save(); ctx.translate(o.x, o.y);
  if (clip) { ctx.beginPath(); ctx.rect(0, 0, DS_W * k, DS_H * k); ctx.clip(); }
  draw(ctx, k); ctx.restore();
}
/** Device pixel -> DS coordinates of the screen at origin o. */
export const toScreen = (o, k, px, py) => [(px - o.x) / k, (py - o.y) / k];
/** A number from a digit set: ten consecutive cells starting at `base` (cell base + digit), advance = cell width + gap. Returns the drawn width in DS px. */
export function drawNumber(ctx, atlas, base, n, x, y, k, { align = 'l', gap = 0, box, name = 'number' } = {}) {
  const s = String(Math.max(0, Math.floor(n))), adv = ch => atlas.size(base + +ch)[0] + gap, w = [...s].reduce((a, ch) => a + adv(ch), 0);
  let cx = align === 'r' ? x - w : align === 'c' ? x - w / 2 : x;
  fitCheck(name + ' ' + s, cx, cx + w - gap, box);
  for (const ch of s) { atlas.draw(ctx, base + +ch, cx, y, k); cx += adv(ch); }
  return w;
}
