// Big art: the ROM's 128x128 Pokemon still `stl_pokemon_l` (record = Pokemon.dat index), used for every
// non-animated unit preview in the labs (roster tiles, unit cards, summaries, setup slots, draft). The whole Pokemon is shown: its
// opaque area is fitted into the tile and centred. Larger tiles use an integer scale (pixelated, crisp); smaller tiles scale it down
// smoothly (the browser's filtered downscale), never cropped.
const SIZE = 128;
const boxes = new Map();      // url -> [x0, y0, x1, y1] of the opaque pixels (exclusive x1 / y1)
const pending = new Map();    // url -> Promise

/** `entry` = a species entry of _out/viewer/index.json. Its `index` is the 1-based sprite (PAC) number (Eevee = 1, pokemon/001.png);
 *  the still record is the Pokemon.dat index, 0-based (Eevee = 0), so record = index - 1. */
export const bigArtUrl = (root, entry) => `${root}stills/stl_pokemon_l/${String(entry.index - 1).padStart(3, '0')}.png`;

function measure(url) {
  if (pending.has(url)) return pending.get(url);
  const p = new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      let box = [0, 0, SIZE, SIZE];
      try {
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
        const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
        const px = cx.getImageData(0, 0, img.width, img.height).data;
        let x0 = img.width, y0 = img.height, x1 = 0, y1 = 0;
        for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++)
          if (px[(y * img.width + x) * 4 + 3] > 127) { if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; if (y >= y1) y1 = y + 1; }
        if (x1 > x0) box = [x0, y0, x1, y1];
      } catch {}
      boxes.set(url, box); resolve(box);
    };
    img.onerror = () => { boxes.set(url, null); resolve(null); };
    img.src = url;
  });
  pending.set(url, p);
  return p;
}

/** Measure the art of these species (index.json entries) so bigArt() can frame them; resolves when all are known. */
export function preloadBigArt(root, entries) { return Promise.all([...new Set(entries.filter(Boolean).map(e => bigArtUrl(root, e)))].map(measure)); }   // a species without an index.json entry is skipped, never throws

/** HTML for a w x h tile showing species `entry` (index.json). Before preloadBigArt() has measured it, the art is centred. `cls` adds classes. */
export function bigArt(root, entry, w, h, cls = '') {
  if (!entry) return `<i class="bigart ${cls}" style="display:block;width:${w}px;height:${h}px"></i>`;      // no sprite entry: empty tile (all 200 species have one since the LINK fix; defensive)
  const url = bigArtUrl(root, entry), box = boxes.get(url);
  if (box === undefined) measure(url);
  const [x0, y0, x1, y1] = box || [0, 0, SIZE, SIZE], bw = x1 - x0, bh = y1 - y0;
  const fit = Math.min(w / bw, h / bh);
  const k = fit >= 1 ? Math.floor(fit) : fit;                                          // up: integer (crisp); down: fit exactly
  const left = w / 2 - (x0 + bw / 2) * k, top = h / 2 - (y0 + bh / 2) * k;             // opaque area centred
  return `<i class="bigart ${cls}" style="display:block;width:${w}px;height:${h}px;background:url(${url}) ${left.toFixed(2)}px ${top.toFixed(2)}px / ${(SIZE * k).toFixed(2)}px ${(SIZE * k).toFixed(2)}px no-repeat;image-rendering:${k >= 1 ? 'pixelated' : 'auto'}"></i>`;
}
