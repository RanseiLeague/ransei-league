import { drawRole, fontRole } from '../text.js';
// DS UI kit: the battle message window [C]: `cmn` cell 20 (256 x 47 panel) at y 146 of the lower screen, text rect (12, 148, 224 x 43),
// typing speed (Slow 1 char / 2 updates, Normal 1, Fast 2: the `speed` option is 0.5 / 1 / 2 chars per update), no fixed hold:
// Manual waits for A (the lab's Enter / Z / click, + the A arrow [G art not drawn]); Auto closes 15 updates after the text ends.
// [OBS] not traced: the update rate (30 vs 60 Hz; 60 kept), the line pitch (14), the text colours, the glyph offset inside the rect, word wrap.
// MSG text arrives formatted by battlemsg.js formatMsg: lines of {text, col: [fill, halo]} runs.
const PANEL = 20, RECT = { x: 12, y: 148, w: 224 }, PITCH = 14, TEXT_W = RECT.w, CHAR_MS = 1 / 60 * 1000, AUTO_MS = 15 / 60 * 1000;   // PITCH, 60 Hz: [OBS]

export class MsgWindow {
  constructor() {
    this.cur = null; this.hiddenAt = null;
    // A hidden tab gets no animation frames, so tick() (and its pausedFn check) cannot see the pause: time spent hidden is measured here with the monotonic clock and taken off the typing clock and the hold when the tab returns.
    if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => document.hidden ? this.suspend(performance.now()) : this.resume(performance.now()));
  }
  suspend(now) { if (this.hiddenAt == null) this.hiddenAt = now; }
  resume(now) {
    if (this.hiddenAt == null) return;
    const dt = Math.max(0, now - this.hiddenAt), c = this.cur; this.hiddenAt = null;
    if (c) { c.t0 += dt; if (c.doneAt) c.doneAt += dt; if (c.last) c.last += dt; }
  }
  get active() { return !!this.cur; }
  /** Open the window with `lines` (formatMsg output). persist: stays until close() (a question waiting for its Yes / No). Resolves when it closes. */
  open(font, lines, { persist = false, speed = 1, auto = false, rate = 1, holdFn = null, pausedFn = null } = {}) {   // holdFn(chars) -> ms | null: the optional modern auto-advance (shared/automsg.js), read every tick so a changed setting applies at once; pausedFn: hidden tab / Settings open
    this.close();
    const wrapped = this.wrap(font, lines), chars = wrapped.reduce((n, l) => n + l.reduce((m, r) => m + r.text.length, 0), 0);
    return new Promise(resolve => { if (this.hiddenAt != null) this.hiddenAt = performance.now(); this.cur = { lines: wrapped, chars, t0: performance.now(), persist, speed, rate, auto, holdFn, pausedFn, last: 0, resolve, doneAt: 0 }; });
  }
  close() { const c = this.cur; this.cur = null; if (c) c.resolve(); }
  /** A button / Enter / click: finishes the typing first, then closes (a persistent window ignores it). */
  advance() {
    const c = this.cur; if (!c) return false;
    if (this.shown(performance.now()) < c.chars) { c.t0 = -1e9; return true; }
    if (!c.persist) this.close();
    return true;
  }
  shown(now) { const c = this.cur; return c ? Math.floor((now - c.t0) * c.speed * c.rate / CHAR_MS) : 0; }
  /** Per frame: Auto mode closes a finished window 15 updates after its text ends; Manual never times out [C]. */
  tick(now) {
    const c = this.cur; if (!c) return;
    const dt = c.last ? now - c.last : 0; c.last = now;
    if (c.pausedFn?.()) { c.t0 += dt; if (c.doneAt) c.doneAt += dt; return; }   // the auto timer (and the typing clock) stand still while paused
    if (this.shown(now) >= c.chars) {
      if (!c.doneAt) c.doneAt = now;
      if (c.auto && !c.persist && now - c.doneAt >= AUTO_MS / c.rate) this.close();
      else if (c.holdFn && !c.persist) { const h = c.holdFn(c.chars); if (h != null && now - c.doneAt >= h / c.rate) this.close(); }   // modern option 'Battle messages', not ROM
    }
  }
  /** Greedy word wrap of the colour runs to TEXT_W (the lines of the MSG file stay breaks). */
  wrap(font, lines) {
    const out = [];
    for (const line of lines) {
      let cur = [], w = 0;
      const flush = () => { out.push(cur); cur = []; w = 0; };
      for (const r of line) for (const tok of (r.text.match(/[^ ]* |[^ ]+/g) || [""])) {
        const tw = font.width(tok.replace(/ $/, ''));
        if (w + tw > TEXT_W && cur.length) flush();
        cur.push({ text: tok, col: r.col }); w += font.width(tok);
      }
      flush();
    }
    return out;
  }
  /** Draw in the lower screen's DS coordinates: panel cell 20 at (0, 146), text from (12, 148). */
  draw(ctx, k, atlas, font, now) {
    const c = this.cur; if (!c || !atlas || !font) return;
    atlas.draw(ctx, PANEL, 0, 146, k);
    let left = this.shown(now), y = RECT.y;
    for (const line of c.lines) {
      let x = RECT.x;
      for (const r of line) {
        if (left <= 0) break;
        const t = r.text.slice(0, left); left -= r.text.length;
        drawRole(ctx, font, fontRole(font), [[t, (r.col || ['#3c3c3c'])[0]]], x, y, k, { halo: (r.col || [0, 'transparent'])[1], box: [8, 248] });
        x += font.width(r.text);
      }
      y += PITCH;
    }
  }
}
