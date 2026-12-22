// DS UI kit: exported G2DR atlas (cells, origins, NANR animations). tools/uiart.py -> <data>/uiart/{key}.png + uiart.json, tools/hud.py ->
// <data>/hud/{lo,up}.png + hud.json (same cell format). A cell is [sx, sy, w, h, ox, oy]: the cropped image rect and the
// offset of its top-left from the cell origin (the OAM position the game places the cell at). Drawing is nearest neighbour at whole factors.
const cache = new Map();
const bitmap = async url => createImageBitmap(await (await fetch(url)).blob());

export class Atlas {
  constructor(key, meta, img) { this.key = key; this.meta = meta; this.img = img; this.cells = meta.cells; this.anims = meta.anims || {}; }
  has(i) { return !!this.cells[i]; }
  size(i) { const c = this.cells[i]; return c ? [c[2], c[3]] : [0, 0]; }
  /** Draw cell i with its origin at DS pixel (x, y) scaled by k (a whole number). Coordinates are snapped to device pixels. */
  draw(ctx, i, x, y, k = 1) {
    const c = this.cells[i]; if (!c) return;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.img, c[0], c[1], c[2], c[3], Math.round((x + c[4]) * k), Math.round((y + c[5]) * k), c[2] * k, c[3] * k);
  }
  /** NANR sequence cell at tick t (frames; the durations are in frames [L]). mode 1 = play once and hold the last cell, 2 = loop [L: names / mode values seen in 10_02]. */
  animCell(name, t) {
    const a = this.anims[name]; if (!a) return -1;
    const total = a.dur.reduce((s, d) => s + d, 0); if (!total) return a.cells[0];
    t = a.mode === 2 ? t % total : Math.min(t, total - 1);
    for (let i = 0; i < a.cells.length; i++) { if (t < a.dur[i]) return a.cells[i]; t -= a.dur[i]; }
    return a.cells[a.cells.length - 1];
  }
}

/** Load atlas `key` once. Keys: 'lo' / 'up' / 'waza' (hud.json) and every key of uiart.json ('cmn', 'msgwin', 'start', 'minimap07', 'bg_usual_lo', ...). */
export function loadAtlas(root, key) {
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    const hud = await manifest(root, 'hud/hud.json'), ui = await manifest(root, 'uiart/uiart.json');
    const isHud = hud && hud.atlases[key], m = isHud ? hud.atlases[key] : ui && ui.atlases[key];
    if (!m) return null;
    return new Atlas(key, m, await bitmap(root + (isHud ? 'hud/' : '') + m.image));
  })();
  cache.set(key, p); return p;
}
/** hud.json (groups, text maps, ...) once; null without a pack. */
export const loadHudDoc = root => manifest(root, 'hud/hud.json');
const man = new Map();
function manifest(root, rel) {
  if (!man.has(rel)) man.set(rel, fetch(root + rel).then(r => r.ok ? r.json() : null).catch(() => null));
  return man.get(rel);
}
export async function atlasKeys(root) {
  const hud = await manifest(root, 'hud/hud.json'), ui = await manifest(root, 'uiart/uiart.json');
  return [...Object.keys(hud?.atlases || {}), ...Object.keys(ui?.atlases || {})];
}
