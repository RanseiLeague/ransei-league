// Super-effective cut-in.
// In the original it plays on the bottom screen when a hit is super effective (effectiveness code 3 / 4) on the attacker's own turn, in place of the
// plain "<Pokemon>! <Move>!" bubble: two 256x80 art strips over speed-line bands, the bubble across the middle. The whole sequence is one speech object
// (show -> bands open, slide, hold, slide out).
//
// Everything drawn here is built from the player's own data pack (cutin/cutin.json plus the HUD and still-image atlases). HD adaptation: the DS bottom screen (256x192) is drawn as one canvas over the board,
// scaled by a whole-pixel factor with smoothing off; the art is never altered. Timeline in 60 Hz frames, one loop iteration = 2 frames:
//   0..21   bands open (i = 0..10: top y 56-4i / 136-4i, height 8i; the streak sprites ride the band edges)
//   22..    slide in, n = 23 iterations; the text appears at its first iteration, the bubble a frame later
//   hold    until 60 iterations after the slide began (A / Enter / click skips), then the bubble and text vanish
//   slide out, 14 iterations (steps 1, 3, 5, ...).
// Mode 3 (Warrior Skill use, -> object mode 3): warlord strip only, bubble cell 20, text = the warlord's own skill shout, not the skill name.
// Mode 3 geometry: ONE band centred on y 96 (top 96 - 4 i, `0x60 - 4 i`; the lower band and lower streak need species < 200, and passes 200),
// the upper streak object only, set waza_17_L for the acting side (file 0x92); the bubble cell and the text window follow the wrapped text height.
// Still [G] for mode 3: the single warlord slide (one strip, step growing by 1 per frame), the line pitch of two-line quotes, the `%N` selector.
// [OBS] only: the text position inside its window (centred, 1 px left of the arithmetic centre, glyph cells 1 px below the window top).
// The streak sprites animate from the first opening iteration (8 frames x 2 ticks, looping); the capture shows one 1-frame stall at the text's first frame (not reproduced).
const fetchJson = async u => { try { const r = await fetch(u, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } };
const fetchImg = async u => { try { const r = await fetch(u); return r.ok ? await createImageBitmap(await r.blob()) : null; } catch { return null; } };
const pad3 = n => String(n).padStart(3, '0');
const FRAME_MS = 1000 / 60;

import { WarlordBook } from '../shared/warlords.js';
export class CutIn {
  constructor(stage) {
    // suppress = game option bit mgr+0x4c[0x17a].0: no bubble, no cut-in, a 45 frame wait;
    // needWarlord = replicate the original's same skip for an attacker without a warlord, off in Skirmish
    this.stage = stage; this.suppress = false; this.needWarlord = false;
    this.showPokemon = true;   // modern addition (Settings 'Show Pokemon in skill cut-in'): mode 3 also draws the acting Pokemon's normal cut-in strip (stl_pokemon_ci) on the Pokemon-strip slide, as mode 0 does; off = the ROM look
    this.data = null; this.loading = null; this.imgs = new Map(); this.skipEv = false; this.playing = false;
    this.el = document.createElement('canvas');
    this.el.style.cssText = 'position:fixed;z-index:4;pointer-events:none;image-rendering:pixelated;display:none';
    document.body.appendChild(this.el);
    const hit = () => { if (this.playing) this.skipEv = true; };
    addEventListener('pointerdown', hit, true);
    addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'z' || e.key === 'Z') hit(); }, true);
  }

  /** Load the data once. Resolves false when the ROM-derived files are missing (the lab then keeps the plain banner). */
  load() {
    if (!this.loading) this.loading = (async () => {
      const root = this.stage.root;
      const [cut, hud, stills] = await Promise.all([fetchJson(root + 'cutin/cutin.json'), fetchJson(root + 'hud/hud.json'), fetchJson(root + 'stills/stills.json')]);
      if (!cut || !hud?.atlases?.waza || !stills) return false;
      const waza = await this.atlas(hud.atlases.waza);
      if (!waza) return false;
      this.data = { cut, hud, stills, waza }; return true;
    })();
    return this.loading;
  }
  async atlas(a) {                                   // an hud.json atlas entry -> {...a, img}
    const key = 'atlas:' + a.image;
    if (!this.imgs.has(key)) this.imgs.set(key, fetchImg(this.stage.root + 'hud/' + a.image));
    const img = await this.imgs.get(key); return img ? { ...a, img } : null;
  }
  strip(set, rec) {                                  // a 256x80 still of stl_busho_ci / stl_pokemon_ci
    const key = set + rec;
    if (!this.imgs.has(key)) this.imgs.set(key, fetchImg(`${this.stage.root}stills/${set}/${pad3(rec)}.png`));
    return this.imgs.get(key);
  }

  /** Load everything one cut-in needs. opts: species (Pokemon.dat record), warlord (BaseBushou id, -1 / null = none: only the Pokemon strip is drawn),
   *  type (move type of the Pokemon's move), name, move. Returns the draw context, or null without the ROM data. */
  async prepare({ species, warlord = -1, type = 0, name, move, quote = null, pokemon = -1 }) {   // quote != null: warlord-only mode 3 (mode 3, skill use), text = the warlord's own line
    if (!(await this.load())) return null;
    const { cut, hud, stills, waza } = this.data, C = cut.consts, st = this.stage;
    const mp = cut.model_param[species] ?? 0, hasW = warlord != null && warlord >= 0;
    const wpair = hasW && warlord > cut.warlord_max_id ? cut.warlord_pair_else : cut.warlord_pair;
    let sl = cut.slides[`${wpair},${mp}`]; if (!sl) return null;
    const [pk, wl] = await Promise.all([quote != null && !this.showPokemon ? null : this.strip('stl_pokemon_ci', species), hasW ? this.strip('stl_busho_ci', WarlordBook.bustRecord(stills.mapping.busho_portrait[warlord] ?? 0)) : null]);
    const lowCell = C.band_cell_lower_first + (type >= 0 && type <= 16 ? type : 0);
    const up = hud.streaks[String(C.streak_upper.side_ne_0[0]).padStart(2, '0')][C.streak_upper.side_ne_0[1]];
    const m3 = false, qt = quote != null;      // [user-decided 2026-11-09] a skill cut-in uses the super-effective look (mode 0: two strips, two bands); the ROM's own mode 3 (one band, warlord only) is / tools/cutin.py slide_mode3, not used
    const lo = hud.streaks[String(type >= 0 && type <= 18 ? type : 0).padStart(2, '0')].L;
    const [upA, loA] = await Promise.all([this.atlas(m3 ? hud.streaks['17'].L : up), m3 ? null : this.atlas(lo)]);   // mode 3: upper streak = waza_17_L (file 0x92, side != 0) and no lower one
    return { C, waza, upA, loA, pk, wl, sl, lowCell, text: qt ? this.quoteText(quote) : st.banner.textRun(name, move), hud, mode3: m3, quote: qt };
  }

  /** Mode-3 quote: wrapped at 228 px (x 0x13 = 12 x 19), centred lines. One line (height < 15) = bubble cell 19 at y 121, text window top 132;
   *  more = cell 20 at y 133, window top 142. The line pitch of two lines (14) is [G]. */
  quoteText(quote) {
    const b = this.stage.banner, words = quote.split(' '), lines = []; let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (cur && b.plainRun(t).tw > 228) { lines.push(cur); cur = w; } else cur = t; }
    lines.push(cur);
    const runs = lines.map(l => b.plainRun(l));
    return { runs, lines: runs.length, tw: Math.max(...runs.map(r => r.tw)), canvas: null };
  }

  /** Play the cut-in; resolves true when it ran (false: no ROM data, the caller shows the plain banner). */
  async play(opts) {
    const ctx = await this.prepare(opts); if (!ctx) return false;
    const { C, sl } = ctx, st = this.stage;
    const n = sl.in.n, fpi = C.frames_per_iteration, pre = C.open_iterations * fpi;
    const A = pre + n * fpi, holdIt = Math.max(0, C.hold_total_iterations - n), H = holdIt * fpi, O = sl.out.n * fpi;
    this.playing = true; this.skipEv = false;
    try {
      await st.tween(A * FRAME_MS, t => this.draw(Math.min(A - 1, Math.floor(t * A)), ctx, 'in'));
      this.skipEv = false;                                           // only a press during the hold counts (polls it there)
      if (H) {
        const cb = t => {
          if (this.skipEv) tw.ms = 0;                                  // A pressed: the next update ends the hold
          this.draw(A + Math.min(H - 1, Math.floor(t * H)), ctx, 'hold');
        };
        const p = st.tween(H * FRAME_MS, cb), tw = st.tweens[st.tweens.length - 1];
        await p;
      }
      await st.tween(O * FRAME_MS, t => this.draw(A + H + Math.min(O - 1, Math.floor(t * O)), ctx, 'out'));
    } finally { this.playing = false; this.el.style.display = 'none'; }
    return true;
  }

  /** Slide-out fade to white (called with the iteration index j and the slide-in count n): every palette colour
   *  c (8 bit per channel = 5 bit << 3) becomes (c + (255 - c) * j / n) >> 3 in 5 bits; j = 0 leaves it, j >= n is white. Applied to the decoded RGBA
   *  by recovering each 5-bit channel (the decode is c5 * 255 / 31, injective), then re-encoding the same way. Cached per (image, j). */
  fade(img, j, n) {
    if (!j || !img) return img;
    this.fades ||= new Map(); let m = this.fades.get(img); if (!m) this.fades.set(img, m = new Map());
    if (m.has(j)) return m.get(j);
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
    const id = g.getImageData(0, 0, cv.width, cv.height), d = id.data, lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      const c5 = Math.round(v * 31 / 255), c8 = c5 << 3;
      const f5 = j >= n ? 31 : ((c8 + Math.floor((255 - c8) * j / n)) >> 3);
      lut[v] = Math.floor(f5 * 255 / 31);
    }
    for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
    g.putImageData(id, 0, 0); m.set(j, cv); return cv;
  }

  /** Canvas box = the DS bottom screen at k device px per DS px, centred in the board view. */
  fit() {
    const st = this.stage, r = st.host.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const k = Math.max(1, Math.floor(Math.min(r.width * dpr / 256, r.height * dpr / 192)));
    const e = this.el, w = 256 * k, h = 192 * k;
    if (e.width !== w || e.height !== h) { e.width = w; e.height = h; }
    e.style.width = w / dpr + 'px'; e.style.height = h / dpr + 'px';
    e.style.left = Math.round((r.left + (r.width - w / dpr) / 2) * dpr) / dpr + 'px';
    e.style.top = Math.round((r.top + (r.height - h / dpr) / 2) * dpr) / dpr + 'px';
    return k;
  }

  /** Draw frame c (0 = first iteration of the band opening) from the ROM-derived slide arrays; `target` = a 256x192 canvas to draw 1:1 into (tests). */
  draw(c, X, phase, target = null) {
    const { C, waza, upA, loA, pk, wl, sl, lowCell, text } = X, e = target || this.el;
    let k = 1;
    if (!target) {
      const hidden = this.stage.look && this.stage.look.showOverlay === false;     // "Hide board UI": keep the timing, draw nothing
      e.style.display = 'block'; e.style.visibility = hidden ? 'hidden' : 'visible';
      k = this.fit();
      if (hidden) { e.getContext('2d').clearRect(0, 0, e.width, e.height); return; }
    }
    const g = e.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, e.width, e.height);
    g.imageSmoothingEnabled = false; g.setTransform(k, 0, 0, k, 0, 0);
    const fpi = C.frames_per_iteration, pre = C.open_iterations * fpi, n = sl.in.n;
    const A = pre + n * fpi, holdIt = Math.max(0, C.hold_total_iterations - n);
    const i = Math.min(C.open_iterations - 1, Math.floor(c / fpi));                   // band opening step 0..10 (stays 10 afterwards)
    let wx = null, px = null, bubble = false, fj = 0;
    if (c >= pre) {
      if (c < A + holdIt * fpi) {                                                    // slide in, then the hold (the last shown iteration stays)
        const j = Math.min(n - 1, Math.floor((c - pre) / fpi)); wx = sl.in.w[j]; px = sl.in.p[j]; bubble = true;
      } else { const j = Math.min(sl.out.n - 1, Math.floor((c - A - holdIt * fpi) / fpi)); wx = sl.out.w[j]; px = sl.out.p[j]; const q = c - A - holdIt * fpi; fj = q % fpi ? j : Math.max(0, j - 1); }   // [OBS] the palette fade lands 1 frame after the move
    }
    const wr = waza.cells;
    // bands: 8 x 80 columns scaled x32; vertical scale i/10, top-left anchored at y = top - 4 i
    const band = (cell, top) => {
      const [sx, sy] = wr[cell], H = C.band_height * i / 10 | 0, y0 = top - C.band_step * i;
      if (H <= 0) return;
      if (H === C.band_height) { g.drawImage(waza.img, sx, sy, 8, C.band_height, 0, y0, 256, H); return; }
      // nearest-neighbour row pick; the DS affine pick differs on a few rows while the bands open [G]
      for (let r = 0; r < H; r++) g.drawImage(waza.img, sx, sy + Math.min(C.band_height - 1, Math.floor((r + 0.5) * C.band_height / H)), 8, 1, 0, y0 + r, 256, 1);
    };
    const m3 = X.mode3, q3 = X.quote, upTop = m3 ? 96 : C.upper_band_top;
    band(C.band_cell_upper.side_ne_0, upTop);
    if (!m3) band(lowCell, C.lower_band_top);
    // streak sprites: the set's *_top_anim at band top + 8 and *_bot_anim at band top - 16 + 8 i, 8 frames of 2 ticks, centred on x = 128
    const streak = (a, top) => {
      if (!a) return;
      const anims = Object.entries(a.anims), topA = anims.find(([k]) => k.endsWith('top_anim'))?.[1], botA = anims.find(([k]) => k.endsWith('bot_anim'))?.[1];
      const one = (an, y) => {
        if (!an) return;
        const f = an.cells[Math.floor(c / an.dur[0]) % an.cells.length], [sx, sy, w, h, ox, oy] = a.cells[f];
        g.drawImage(a.img, sx, sy, w, h, C.streak_x + ox, y + oy, w, h);
      };
      one(topA, top - C.band_step * i + C.streak_top_dy); one(botA, top - C.band_step * i + C.streak_bot_dy + 8 * i);
    };
    streak(upA, upTop); if (!m3) streak(loA, C.lower_band_top);
    g.save(); g.beginPath(); g.rect(0, 0, 256, 192); g.clip();
    if (wx != null) {
      const wy = m3 ? C.strip_y.warlord_mode3 : C.strip_y.warlord;               // mode 3: the warlord strip sits on its one band (y 56)
      if (pk) g.drawImage(this.fade(pk, fj, n), px, m3 ? wy : C.strip_y.pokemon);
      if (wl) g.drawImage(this.fade(wl, fj, n), wx, wy);
    }
    g.restore();
    if (bubble) {
      const two = q3 && text.lines > 1;                                              // a quote of 2+ lines: bubble cell 20 (the taller variant, 12 px lower as in mode 3: y 133 vs 121) [G], else the mode-0 bubble
      const cell = two ? 20 : C.bubble.cell, by = two ? C.bubble.y + 12 : C.bubble.y, wy = two ? C.text.top + 10 : C.text.top;
      if (c >= pre + 1) { const [sx, sy, w, h, ox, oy] = wr[cell]; g.drawImage(waza.img, sx, sy, w, h, C.bubble.x + ox, by + oy, w, h); }
      const lines = q3 ? text.runs : [text];
      lines.forEach((r, q) => { const tx = C.text.left + Math.floor((C.text.right - C.text.left - r.tw) / 2) - 1; g.drawImage(r.canvas, tx - 1, wy + 14 * q); });   // glyph cells start 1 px below the window top, 1 px left of centre [OBS]
    }
  }
}
