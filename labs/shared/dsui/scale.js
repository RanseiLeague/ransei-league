// DS UI kit: scale rules and the device-pixel canvas. Panels and docks scale by kP, two-screen scenes by kS, both whole
// device pixels per DS pixel; nothing is ever smoothed or CSS-scaled. kB (board HUD) is the existing HUD size slider and stays in hud.js.
export const DS_W = 256, DS_H = 192;
export const kP = (wDev, hDev) => Math.max(1, Math.floor(Math.min(wDev / 640, hDev / 360)));   // minimum layout space 640 x 360 DS px
export const kS = (wDev, hDev) => Math.max(1, Math.floor(Math.min(wDev / 520, hDev / 200)));   // upper + lower side by side, 8 px apart

/** A canvas filling `parent` at device resolution (devicePixelRatio) with smoothing off. onResize(canvas, ctx, wDev, hDev) after each change. */
export function deviceCanvas(parent, onResize) {
  const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated';
  parent.appendChild(c); const ctx = c.getContext('2d');
  const fit = () => {
    const r = parent.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(r.width * d)); c.height = Math.max(1, Math.round(r.height * d)); ctx.imageSmoothingEnabled = false;
    onResize && onResize(c, ctx, c.width, c.height);
  };
  new ResizeObserver(fit).observe(parent); fit();
  return { canvas: c, ctx, fit };
}
/** Pointer event -> device pixel coordinates of the canvas. */
export const devPoint = (canvas, ev) => { const r = canvas.getBoundingClientRect(); return [(ev.clientX - r.left) * canvas.width / r.width, (ev.clientY - r.top) * canvas.height / r.height]; };
/** DS-pixel rect test: rect {x, y, w, h}. */
export const hit = (r, x, y) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
