// The game's own text fonts (tools/font.py -> <data>/font/{font,small}.{png,json}; docs/formats/font.md). Text is drawn at 1x into a
// canvas, glyph pixels in the stroke colour with the original's generated 1 px outline (4-neighbour) in the halo colour; callers
// scale the canvas by whole pixels with smoothing off, so it stays crisp at any HD size.
const fonts = new Map();

/** Load once per page. name: 'font' (dialogue, names; 10x14, outlined on screen) or 'small' (info-panel labels; 8x11, no outline).
 *  Resolves to the font, or null when the data has no font (older builds): callers keep a fallback. */
export function loadGameFont(root, name = 'font') {
  if (fonts.has(name)) return fonts.get(name);
  const p = (async () => {
    try {
      const meta = await (await fetch(root + `font/${name}.json`)).json();
      const img = await createImageBitmap(await (await fetch(root + `font/${name}.png`)).blob());   // (Image.decode() can stall in a hidden tab)
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const a = x.getImageData(0, 0, c.width, c.height).data, ink = new Uint8Array(c.width * c.height);
      for (let i = 0; i < ink.length; i++) ink[i] = a[i * 4 + 3] > 127 ? 1 : 0;
      return new GameFont(meta, ink, c.width);
    } catch { return null; }
  })();
  fonts.set(name, p); return p;
}

export class GameFont {
  constructor(meta, ink, sheetW) { this.m = meta; this.ink = ink; this.sw = sheetW; this.h = meta.cell[1]; }
  index(ch) {
    const u = this.m.unicode?.[ch]; if (u != null) return u;                       // accented letters (font.json 'unicode')
    const i = ch.charCodeAt(0) - this.m.first; return i >= 0 && i < 0x5F ? i : '?'.charCodeAt(0) - this.m.first;
  }
  width(text) { let w = 0; for (const ch of text) w += this.m.widths[this.index(ch)]; return w; }
  /** 1x canvas of `text`: 1 px margin all round (for the outline), height cell+2. */
  draw(text, fill, halo) {
    const [cw, chh] = this.m.cell, W = this.width(text) + 2, H = chh + 2, mask = new Uint8Array(W * H);
    let x = 1;
    for (const ch of text) {
      const i = this.index(ch), gx = (i % this.m.cols) * cw, gy = Math.floor(i / this.m.cols) * chh;
      for (let yy = 0; yy < chh; yy++) for (let xx = 0; xx < cw; xx++)
        if (this.ink[(gy + yy) * this.sw + gx + xx] && x + xx < W - 1) mask[(yy + 1) * W + x + xx] = 1;
      x += this.m.widths[i];
    }
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const o = c.getContext('2d');
    for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
      const k = yy * W + xx;
      if (mask[k]) { o.fillStyle = fill; o.fillRect(xx, yy, 1, 1); }
      else if (halo && ((xx > 0 && mask[k - 1]) || (xx < W - 1 && mask[k + 1]) || (yy > 0 && mask[k - W]) || (yy < H - 1 && mask[k + W]))) { o.fillStyle = halo; o.fillRect(xx, yy, 1, 1); }
    }
    return c;
  }
}
