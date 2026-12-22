// SCALE-TO-FIT (MB2; design choice, not ROM: the DS two-screen layout is kept, only the whole-number DS scale and the phone layout width are decided here).
// Pure functions (Node-tested in fitscale.test.mjs); the browser glue is at the bottom.
//
// 1. dsUnit(w, h): the whole-number DS scale S.k of the single-player UI: 3 on windows of at least 1500 x 900, 2 down to the tested floor (800 x 560), 1 below that.
//    Whole numbers only, so sprites and ROM text keep square pixels.
// 2. phoneLayout(sw, sh): on a touch phone / small tablet the page is NOT re-laid-out smaller. The layout viewport is made at least MIN_W x MIN_H CSS px (the smallest size the DS UI is
//    tested at) with the device aspect, and the browser scales that layout down to the screen (viewport meta width). That keeps innerWidth, vw, getBoundingClientRect and pointer math consistent
//    in one coordinate system (no CSS zoom), and a 667 x 375 phone runs the same k = 2 layout as a 1067 x 600 window. The factor is fractional (0.625 at 667 x 375) and applied by the browser compositor,
//    never to sprite pixels in our own drawing (canvases are still drawn at device resolution with smoothing off).
import { UI, MOBILE } from './uiprofile.js';
export const MIN_W = 1024, MIN_H = 600;
export function dsUnit(w, h) { return w >= 1500 && h >= 900 ? 3 : (w >= 800 && h >= 560 ? 2 : 1); }
/** Layout width (CSS px) and scale for a landscape screen of sw x sh CSS px; null when the screen already has at least MIN_W x MIN_H (no scaling needed). */
export function phoneLayout(sw, sh, minH = MIN_H) {
  const long = Math.max(sw, sh), short = Math.min(sw, sh);
  if (long >= MIN_W && short >= minH) return null;
  const width = Math.round(Math.max(MIN_W, minH * long / short));   // height follows from the device aspect
  return { width, scale: long / width };
}
export const isPortrait = (w, h) => h > w;

// ---- browser glue: import this module once, as early as possible (singleplayer/index.html, skirmish/index.html) ----
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const coarse = matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 0 && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent);
  const meta = document.querySelector('meta[name=viewport]') || Object.assign(document.createElement('meta'), { name: 'viewport' });
  if (!meta.parentNode) document.head.append(meta);
  const apply = () => {
    if (!coarse) return;
    const sw = screen.width, sh = screen.height, land = innerWidth >= innerHeight, L = phoneLayout(land ? Math.max(sw, sh) : Math.min(sw, sh), land ? Math.min(sw, sh) : Math.max(sw, sh), UI.mobile ? MOBILE.MIN_H : MIN_H);   // mobile profile: smaller layout floor = larger scale (uiprofile.js)
    const want = land && L ? `width=${L.width}, viewport-fit=cover` : 'width=device-width, initial-scale=1, viewport-fit=cover';
    if (meta.content !== want) meta.content = want;
    document.documentElement.classList.toggle('portrait', !land);
    // MB5: 44 screen px expressed in layout px (the browser scales the layout by screen / innerWidth); read by labs/shared/hit.js and the pages' CSS
    const sc = land ? Math.max(sw, sh) / innerWidth : Math.min(sw, sh) / innerWidth;
    document.documentElement.style.setProperty('--hit', Math.round((UI.mobile ? MOBILE.TARGET : 44) / Math.min(1, sc || 1)) + 'px');
  };
  // Portrait on a touch device: a clear rotate prompt over the game (a real portrait layout comes later; user decision 2026-11-28). Only in the top page, not inside the Skirmish iframe.
  if (coarse && window.top === window) {
    // FONT RULE (#10): the prompt is ROM-font text (dsText) as soon as a page has registered the ROM fonts (the 'ds-fonts' event, or already); until then plain text marked data-ds-font-ok. The phone icon is a CSS-drawn shape, not an emoji glyph.
    const st = document.createElement('style'); st.textContent = '#rotate{display:none}html.portrait #rotate{position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;box-sizing:border-box;background:#1c2c66;color:#fff;font:700 20px/1.4 system-ui,sans-serif;text-align:center}#rotate i{display:block;width:34px;height:56px;box-sizing:border-box;border:4px solid #e8eef8;border-radius:7px;margin:12px;animation:rot 2.4s ease-in-out infinite}@keyframes rot{0%,20%{transform:rotate(0)}60%,100%{transform:rotate(-90deg)}}@media (prefers-reduced-motion:reduce){#rotate i{animation:none}}';
    const box = document.createElement('div'); box.id = 'rotate'; box.setAttribute('role', 'alert'); box.setAttribute('aria-label', 'Rotate your device. Ransei League is played in landscape.');
    const lines = ['Rotate your device', 'Ransei League is played in landscape.'], plain = () => { const t = document.createElement('div'); t.dataset.dsFontOk = 'rotate prompt before the ROM font is registered'; t.append(...lines.map(l => Object.assign(document.createElement('div'), { textContent: l }))); return t; };
    const icon = document.createElement('i'); icon.setAttribute('aria-hidden', 'true'); let txtEl = plain(); box.append(icon, txtEl);
    const rom = () => { if (!window.__dsFonts?.font) return; import('./dsui/dsText.js').then(m => { const w = document.createElement('div'); w.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:10px;max-width:100%'; w.append(m.dsText(lines[0], { role: 'title', maxLines: 2 }), m.dsText(lines[1], { role: 'body', fill: '#c8d4f4', maxLines: 3 })); txtEl.replaceWith(w); txtEl = w; }).catch(() => {}); };
    rom(); window.addEventListener('ds-fonts', rom, { once: true });
    document.head.append(st); (document.body ? Promise.resolve() : new Promise(r => addEventListener('DOMContentLoaded', r))).then(() => document.body.append(box));
  }
  apply(); addEventListener('orientationchange', () => setTimeout(apply, 120)); addEventListener('resize', () => requestAnimationFrame(apply));
  window.FitScale = { dsUnit, phoneLayout, MIN_W, MIN_H };
}
