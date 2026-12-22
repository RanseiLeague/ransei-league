// "<Pokemon>! <Move>!" banner shown before an attack. Matched to the original: a white
// rounded box (fill (255,247,247), 1 px grey border (109,101,101), 1 px light inner ring) that pops in at once, 20 DS px below the top of
// the board and centred, stays 89 frames (1.48 s), then vanishes. The name is blue, the move brown, the '!' dark grey, each with a 1 px
// light halo. The box art is not in the extracted graphics, so the box is drawn from the measured colours; the text uses the game's
// own font (fx/gamefont.js, tools/font.py), falling back to the closest system font when the data has no font yet.
import { loadGameFont } from '../../fx/gamefont.js';
import { reduceMotion } from '../shared/settingsdef.js';
const FRAMES = 89, TOP = 20, H = 28, PAD = 11;
const COL = { name: ['#345df7', '#c7d7e7'], move: ['#865d14', '#e7df8e'], bang: ['#3c3c3c', '#dfd7d7'] };

/** Text segment as a hard-edged 1x canvas (glyph mask thresholded) with an optional 1 px halo. */
function segment(text, [fill, halo], pxPerChar = 5.1) {
  const m = document.createElement('canvas').getContext('2d');
  m.font = '11px "Trebuchet MS", Verdana, Arial, sans-serif';
  const natural = Math.max(1, Math.ceil(m.measureText(text).width)), w = Math.max(1, Math.round(text.length * pxPerChar)) + 2, h = 14;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.font = m.font; x.textBaseline = 'alphabetic'; x.fillStyle = '#000';
  x.scale((w - 2) / natural, 1); x.fillText(text, 1, 10.5);
  const id = x.getImageData(0, 0, w, h), a = id.data, mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = a[i * 4 + 3] > 110 ? 1 : 0;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const o = out.getContext('2d');
  if (halo) {
    o.fillStyle = halo;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      if (mask[yy * w + xx]) continue;
      if ((xx > 0 && mask[yy * w + xx - 1]) || (xx < w - 1 && mask[yy * w + xx + 1]) || (yy > 0 && mask[(yy - 1) * w + xx]) || (yy < h - 1 && mask[(yy + 1) * w + xx])) o.fillRect(xx, yy, 1, 1);
    }
  }
  o.fillStyle = fill;
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if (mask[yy * w + xx]) o.fillRect(xx, yy, 1, 1);
  return out;
}

export class MoveBanner {
  constructor(stage) {
    this.stage = stage; this.pop = false;
    this.el = document.createElement('canvas');
    this.el.style.cssText = 'position:fixed;z-index:4;pointer-events:none;image-rendering:pixelated;display:none';
    document.body.appendChild(this.el);
    this.font = null; loadGameFont(stage.root).then(f => { this.font = f; });
  }
  /** The coloured "<name>! <move>!" run (name blue, '!' dark, move brown, each with the 1 px halo) as a 1x canvas with a 1 px margin all round;
   *  `tw` = the text's advance width. Shared by the banner box and the super-effective cut-in (labs/skirmish/cutin.js). */
  textRun(name, move) {
    const f = this.font, seg = f ? (t, [fill, halo]) => f.draw(t, fill, halo) : segment;
    const segs = [seg(name, COL.name), seg('!', COL.bang, 3), seg(move, COL.move), seg('!', COL.bang, 3)];
    const gap = [0, 0, 3, 0];                          // measured: 3 px between the first '!' and the move
    const tw = segs.reduce((s, c, i) => s + c.width - 2 + gap[i], 0);
    const cv = document.createElement('canvas'); cv.width = tw + 2; cv.height = segs[0].height;
    const c = cv.getContext('2d'); let x = 0;
    segs.forEach((s, i) => { x += gap[i]; c.drawImage(s, x, 0); x += s.width - 2; });
    return { canvas: cv, tw, game: !!f };
  }
  /** One plain-coloured run (the mode-3 cut-in's warlord quote); colour = the '!' dark pair [G: the original's text colour escape for this line is not matched]. */
  plainRun(text) {
    const f = this.font, seg = f ? (t, [fill, halo]) => f.draw(t, fill, halo) : segment, c = seg(text, COL.bang), tw = c.width - 2;
    return { canvas: c, tw, game: !!f };
  }
  /** 1x banner image for "<name>! <move>!". */
  render(name, move) {
    const f = this.font, seg = f ? (t, [fill, halo]) => f.draw(t, fill, halo) : segment;
    const segs = [seg(name, COL.name), seg('!', COL.bang, 3), seg(move, COL.move), seg('!', COL.bang, 3)];
    const gap = [0, 0, 3, 0];                          // measured: 3 px between the first '!' and the move
    const tw = segs.reduce((s, c, i) => s + c.width - 2 + gap[i], 0), W = tw + (f ? 18 : PAD * 2);   // game font: 10 px left, 8 px right (measured)
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const box = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
    // as in the original (pixel-exact): grey border, light inner ring, fill; each corner is a 3-step stair with one
    // in-between pixel (190,182,182)
    const B = '#6d6565', R = '#efe7e7', F = '#fff7f7', C = '#beb6b6';
    box(2, 2, W - 4, H - 4, F);
    box(3, 1, W - 6, 1, R); box(3, H - 2, W - 6, 1, R); box(1, 3, 1, H - 6, R); box(W - 2, 3, 1, H - 6, R);
    box(2, 0, W - 4, 1, B); box(2, H - 1, W - 4, 1, B); box(0, 2, 1, H - 4, B); box(W - 1, 2, 1, H - 4, B);
    for (const [cx, sx] of [[0, 1], [W - 1, -1]]) for (const [cy, sy] of [[0, 1], [H - 1, -1]]) {
      box(cx + sx, cy + sy, 1, 1, B); box(cx + 2 * sx, cy + sy, 1, 1, C); box(cx + sx, cy + 2 * sy, 1, 1, C); box(cx + 2 * sx, cy + 2 * sy, 1, 1, R);
    }
    let x = f ? PAD - 2 : PAD - 1;                     // game font: glyph cells start 10 px into the box (canvas has a 1 px margin)
    const ty = f ? 5 : 8;                               // game font: glyph cells start 6 px below the box top
    segs.forEach((s, i) => { x += gap[i]; c.drawImage(s, x, ty); x += s.width - 2; });
    return cv;
  }
  /** Show the banner for the original's 89 frames (stage time). Desktop adaptation: on the DS the box filled a big share of a
   *  256x192 screen, so it is sized in proportion to the view (about 0.8 of "one DS pixel per view/192", at least twice the HUD
   *  scale), placed a quarter of the way down. Like the original it appears at once; the 'Banner pop' option (this.pop, off by default,
   *  S-36) instead punches it in with an overshoot and a short shake, then snaps it out [modern option, invented]. */
  /** Show the banner; whatever happens (a throwing anchor, a rejected tween) the element is hidden again afterwards. */
  async show(name, move, anchor = null) {
    try { await this._show(name, move, anchor); } finally { this.el.style.display = 'none'; this.el.style.transform = ''; this.el.style.opacity = 1; }
  }
  async _show(name, move, anchor = null) {   // anchor: () => {x, y, k} = the warlord figure's top-left in CSS px and DS-pixel scale (labs/skirmish/warlordfig.js): bubble at fig x + 4, y - 20, kept inside the view like the ROM (x + 20 + textW + 15 >= 256 -> 244 - (textW + 15))

    const st = this.stage, dpr = window.devicePixelRatio || 1, hk = st.hud?.k || Math.max(1, Math.round(1.5 * dpr));
    const cv = this.render(name, move), r = st.host.getBoundingClientRect();
    const k = Math.max(hk * 2, Math.round(r.height * dpr / 192 * 0.8), 1);
    const e = this.el; e.width = cv.width * k; e.height = cv.height * k;
    const x = e.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(cv, 0, 0, e.width, e.height);
    const w = e.width / dpr, h = e.height / dpr;
    e.style.width = w + 'px'; e.style.height = h + 'px';
    e.style.left = Math.round(r.left + (r.width - w) / 2) + 'px'; e.style.top = Math.round(r.top + r.height * 0.26 - h / 2) + 'px';
    e.style.transformOrigin = '50% 50%'; e.style.display = 'block';
    const total = FRAMES / 60 * 1000;
    if (anchor) {
      e.width = cv.width * (anchor().k * dpr); e.height = cv.height * (anchor().k * dpr);
      const g = e.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(cv, 0, 0, e.width, e.height);
      const place = () => {
        const a = anchor(); if (!a) return;
        const bw = cv.width * a.k, tw = cv.width - 18, ds = r.width / a.k;   // view width in DS px
        let bx = (a.x - r.left) / a.k + 4; const by = (a.y - r.top) / a.k - 20;
        if (bx + 20 + tw + 15 >= ds) bx = ds - 12 - (tw + 15);
        e.style.width = bw + 'px'; e.style.height = cv.height * a.k + 'px';
        e.style.left = Math.round(r.left + bx * a.k) + 'px'; e.style.top = Math.round(r.top + by * a.k) + 'px';
        e.style.display = this.stage.look && this.stage.look.showOverlay === false ? 'none' : 'block';
      };
      place(); await st.tween(total, place); e.style.display = 'none'; return;
    }
    if (!this.pop || reduceMotion()) { await st.tween(total, () => {}); e.style.display = 'none'; return; }   // original: pops in at once, vanishes after 89 frames
    await st.tween(total, t => {
      const ms = t * total;
      let sc = 1, dx = 0, dy = 0, op = 1;
      if (ms < 90) sc = 1.45 - 0.55 * (ms / 90);                       // slam in, overshooting small...
      else if (ms < 170) sc = 0.9 + 0.1 * ((ms - 90) / 80);              // ...and settle
      if (ms < 260) { const a = (1 - ms / 260) * 4; dx = Math.round(Math.sin(ms * 0.35) * a); dy = Math.round(Math.cos(ms * 0.5) * a * 0.6); }
      if (ms > total - 110) { const q = (ms - (total - 110)) / 110; sc = 1 + 0.15 * q; op = 1 - q; }   // snap out
      e.style.transform = `translate(${dx}px,${dy}px) scale(${sc.toFixed(3)})`; e.style.opacity = op;
    });
    e.style.display = 'none'; e.style.transform = ''; e.style.opacity = 1;
  }
}
