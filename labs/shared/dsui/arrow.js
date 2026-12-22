// A small solid right-pointing arrow drawn as pixels (never a text glyph): the ROM font has no arrow characters ('>' / '›' / '→' draw as '?', section B).
// 5 x 9 DS px triangle + the same 1 px outline as the ROM font (halo), nearest-neighbour at whole factor k. Used for route trails and evolution chains.
const ROWS = ['#....', '##...', '###..', '####.', '#####', '####.', '###..', '##...', '#....'];
export function dsArrow({ k = 2, fill = '#aab8e0', halo = '#303030', label = '' } = {}) {
  const c = document.createElement('canvas'), W = 5 + 2, H = 9 + 2; c.width = W * k; c.height = H * k; c.className = 't dsarrow'; c.style.cssText = `display:block;flex:none;image-rendering:pixelated;width:${W * k}px;height:${H * k}px`;
  if (label) { c.setAttribute('role', 'img'); c.setAttribute('aria-label', label); } else c.setAttribute('aria-hidden', 'true');
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  const on = (x, y) => ROWS[y]?.[x] === '#';
  for (let y = -1; y <= 9; y++) for (let x = -1; x <= 5; x++) {
    if (on(x, y)) { g.fillStyle = fill; g.fillRect((x + 1) * k, (y + 1) * k, k, k); }
    else if (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) { g.fillStyle = halo; g.fillRect((x + 1) * k, (y + 1) * k, k, k); }
  }
  return c;
}
