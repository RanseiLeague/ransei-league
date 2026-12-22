// Banner background (Victory / Defeat): optional see-through band (MODERN OPTION, NOT ROM: the ROM band `*_shitaji_open_anim` is opaque; the port keeps that as the default, 'original').
// Pure rules, no DOM (tested in bannerbg.test.mjs). Only the band's alpha changes; the gold frame and the title are drawn as before. [design choice] 0.5.
export const BANNER_DIM_ALPHA = 0.5;
/** Opacity of the band (ROM cell and its flat extension) in `mode` ('original' / unknown = 1). */
/** Banner background: FIXED to 'dim' (the settings toggle was removed 2026-12-21; 'original' = the solid band stays supported by bannerAlpha). */
export const BANNER_BG = 'dim';
export const bannerAlpha = mode => mode === 'dim' ? BANNER_DIM_ALPHA : 1;
/** x ranges [from, to) of the flat extension that lie outside the ROM band cell [cl, cr), within the window [x0, x1). At alpha < 1 the extension must not overlap the cell, or the overlap would be twice as dark (a seam). */
export function extensionSpans(x0, x1, cl, cr) {
  const out = [];
  if (Math.min(x1, cl) > x0) out.push([x0, Math.min(x1, cl)]);
  if (x1 > Math.max(x0, cr)) out.push([Math.max(x0, cr), x1]);
  return out;
}
