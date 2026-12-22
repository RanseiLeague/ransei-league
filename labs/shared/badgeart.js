// BADGE ART (user pick 2026-11-29: style B "kingdom crest medal"). The Gym / Elite / Champion badge: the ROM castle icon of the place (castles/NN.png, 26 x 25)
// on a round 40 x 40 medal whose plate is the leader's type colour (read from the ROM type pill hud/types/NN.png), with a code-drawn pixel rim (gold = Gym and Champion, double ring
// for the Champion; silver = Elite). The castle is drawn behind the rim and cropped to the plate. Design choice, not ROM; ROM pixels are only copied (never resampled): the canvas is
// drawn at DS size and shown at a whole-number CSS scale. Shared by the game screens and labs/badges (the gallery lab).
// ---------------------------------------------------------------- colour helpers
export const hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export const dark = (c, f) => c.map((v) => v * f);
export const GOLD = { hi: [255, 243, 168], mid: [240, 192, 48], lo: [154, 106, 16] }, SILVER = { hi: [255, 255, 255], mid: [200, 210, 232], lo: [106, 118, 148] };
export const GOLD_PAL = { fill: [240, 192, 48], dark: [154, 106, 16] };   // the Champion has no single type: gold (design choice)

/** Palette of a type pill (hud/types/NN.png): the two most frequent chromatic colours = fill and shade (palette read, not altered). */
export function paletteOf(img) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data, n = new Map();
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 200) continue; const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2], r = d[i], g = d[i + 1], b = d[i + 2], sat = Math.max(r, g, b) - Math.min(r, g, b); n.set(k, [(n.get(k)?.[0] || 0) + 1, sat, [r, g, b]]); }
  const all = [...n.values()].sort((a, b) => b[0] - a[0]), chroma = all.filter((v) => v[1] > 40 && Math.max(...v[2]) > 70), pick = chroma.length >= 2 ? chroma : all.filter((v) => Math.max(...v[2]) > 40 && Math.min(...v[2]) < 250);
  const fill = (pick[0] || all[0])[2], shade = (pick.find((v) => v[2].join() !== fill.join()) || pick[0] || all[0])[2];
  return { fill, dark: Math.max(...shade) < Math.max(...fill) ? shade : dark(fill, 0.65) };
}

// ---------------------------------------------------------------- pixel templates (code, design not ROM)
export const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.imageSmoothingEnabled = false; return [c, x]; };
export const px = (x, X, Y, col) => { x.fillStyle = hex(col); x.fillRect(X, Y, 1, 1); };
/** Draw a mask-shaped medal: inside(x,y) says the shape; the outermost 3 px become the rim (lit top-left, shaded bottom-right), the rest the plate. */
export function medal(x, w, h, inside, rim, plate, double = false, content = null) {
  const inn = (X, Y) => X >= 0 && Y >= 0 && X < w && Y < h && inside(X, Y), depth = (X, Y) => { for (let d = 1; d <= 3; d++) if (![[d, 0], [-d, 0], [0, d], [0, -d]].every(([a, b]) => inn(X + a, Y + b))) return d; return 9; };
  for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) {
    if (!inn(X, Y)) continue; const d = depth(X, Y);
    if (d === 1) px(x, X, Y, rim.lo);
    else if (d === 2) px(x, X, Y, (X + Y) < (w + h) / 2 ? rim.hi : rim.mid);
    else if (d === 3) px(x, X, Y, double ? rim.hi : rim.mid);
    else px(x, X, Y, plate);
  }
  if (content) {   // art goes BEHIND the rim and is cropped to the plate (the shape inside the 3 px rim): masked on a layer, then the rim is painted over it
    const [lc, lx] = mk(w, h); content(lx); const id = lx.getImageData(0, 0, w, h), d = id.data;
    for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) if (!inn(X, Y) || depth(X, Y) <= 3) d[(Y * w + X) * 4 + 3] = 0;
    lx.putImageData(id, 0, 0); x.drawImage(lc, 0, 0);
  }
  if (content) for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) { if (!inn(X, Y)) continue; const d = depth(X, Y); if (d > 3) continue;
    px(x, X, Y, d === 1 ? rim.lo : d === 2 ? ((X + Y) < (w + h) / 2 ? rim.hi : rim.mid) : (double ? rim.hi : rim.mid)); }
}
export const disc = (w, h) => (X, Y) => Math.hypot(X + 0.5 - w / 2, Y + 0.5 - h / 2) <= Math.min(w, h) / 2;
export const put = (x, src, X, Y, k = 1) => { x.imageSmoothingEnabled = false; x.drawImage(src, X, Y, src.width * k, src.height * k); };

/** Load the ROM art the badge needs; resolves { castle[17], pal[17] } or null when it is not built. root = the data root, e.g. '../../_out/viewer/'. */
export async function loadBadgeArt(root) {
  const loadImg = (u) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = u; }), T = Array.from({ length: 17 }, (_, i) => String(i).padStart(2, '0'));
  const [pill, castle] = await Promise.all([Promise.all(T.map((i) => loadImg(`${root}hud/types/${i}.png`))), Promise.all(T.map((i) => loadImg(`${root}castles/${i}.png`)))]);
  return pill.every(Boolean) && castle.every(Boolean) ? { castle, pill, pal: pill.map(paletteOf) } : null;
}
export const BADGE_PX = 40;
/** Draw the badge on `x` (40 x 40): s = { kind: 'gym' | 'elite' | 'champ', type (0..16 or null = gold), castle (0..16) }. */
export function drawCrestBadge(x, s, A) {
  const p = s.type == null ? GOLD_PAL : A.pal[s.type]; medal(x, 40, 40, disc(40, 40), s.kind === 'elite' ? SILVER : GOLD, dark(p.fill, 0.55), s.kind === 'champ', (lx) => put(lx, A.castle[s.castle ?? 16], 7, 7));
}
/** A badge canvas at whole-number scale k (1 = 40 px); `A` from loadBadgeArt. */
export function badgeCanvas(A, s, k = 1, title = '') {
  const c = document.createElement('canvas'); c.width = c.height = BADGE_PX; const x = c.getContext('2d'); x.imageSmoothingEnabled = false; drawCrestBadge(x, s, A);
  c.style.cssText = `width:${BADGE_PX * k}px;height:${BADGE_PX * k}px;image-rendering:pixelated;display:block`; if (title) c.title = title; return c;
}
