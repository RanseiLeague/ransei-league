// HP number style (design choice, not ROM): the ROM digit cells of the unit plate / Info screen are drawn as they are, except that the baked-in trim (any opaque pixel that is not the bright fill) is recoloured at DRAW
// time to a dark navy outline, the blue of the on-board HP numbers. The ROM art itself (atlas image, files) is never modified. Setting: Display > HP number style (settingsdef.js opt-hpnum): 'dark' (default) | 'rom'.
export const TRIM = [0x1c, 0x2c, 0x70];
const cache = new WeakMap();
/** A canvas of atlas cell `i` with its trim recoloured (cached per atlas image + cell). */
export function trimmedCell(atlas, i) {
  let m = cache.get(atlas); if (!m) cache.set(atlas, m = new Map());
  let c = m.get(i); if (c) return c;
  const r = atlas.cells[i]; if (!r) return null;
  c = document.createElement('canvas'); c.width = r[2]; c.height = r[3]; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(atlas.img, r[0], r[1], r[2], r[3], 0, 0, r[2], r[3]);
  const im = x.getImageData(0, 0, r[2], r[3]), d = im.data;
  for (let p = 0; p < d.length; p += 4) if (d[p + 3] > 0 && d[p] + d[p + 1] < 470) { d[p] = TRIM[0]; d[p + 1] = TRIM[1]; d[p + 2] = TRIM[2]; }   // fill = the white / bright yellow pixels (R + G = 480); the gold / brown trim is below 470
  x.putImageData(im, 0, 0); m.set(i, c); return c;
}
/** Draw atlas cell `i` like atlas.draw(), with the trim recoloured when `dark`. */
export function drawDigit(atlas, ctx, i, x, y, k, dark) {
  if (!dark) return atlas.draw(ctx, i, x, y, k);
  const c = atlas.cells[i], t = c && trimmedCell(atlas, i); if (!t) return;
  ctx.imageSmoothingEnabled = false; ctx.drawImage(t, Math.round((x + c[4]) * k), Math.round((y + c[5]) * k), c[2] * k, c[3] * k);
}
