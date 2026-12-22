// Lingering battle weather (DESIGN, not ROM): while the core's battle-wide weather zone is active (BattleState.zone: Sunny Day / Rain
// Dance / Sandstorm / Hail, fxstate.ts) a light screen-space layer drifts over the board: sand streaks, rain, hail, or a warm glare. The ROM has no battlefield weather and no ambient particle
// layer (its one-shot move scenes only), so this is code-drawn: no ROM sprites, no new art, nothing derived from the ROM is stored here.
// RENDERING ONLY. The layer is told WHICH weather is in force by `set(kind)` (game.js syncWeather reads `S.zone`; null = none), so the duration, save / load and replay are all the core's: no timer
// here ever decides when weather starts or ends, nothing is hashed, and a reloaded battle shows its weather again from the saved state. Fade in 1.2 s, fade out 1.2 s; a replaced weather fades out
// and the new one fades in. Options: Reduce screen motion (no moving particles, a still tint), Quality (Low draws half the particles).
// Cost: set by the Quality tier (High = full rate and resolution, Medium / Low = 15 updates / s on a half-resolution canvas scaled up; time-based so speed is refresh-rate independent); the tint and glare are CSS gradient layers, only their opacity changes.
// The tint is a screen-edge vignette (transparent in the middle) so the unit sprites at the centre are not colour-shifted (Clarity look: sprite pixels are never altered).
import { reduceMotion } from '../shared/settingsdef.js';

/** Weather cost, chosen by the Quality tier (shared/quality.js `weather`): full (High) = every frame at full resolution, as before the reduction; reduced (Medium, Low) = 15 updates / s on a half-resolution canvas scaled up. Time-based, so motion speed is the same at any refresh rate. */
export const WEATHER_MODES = { full: { hz: 0, scale: 1 }, reduced: { hz: 15, scale: 0.5 } };

/** Per-weather look. n = particles at 1280x720 (scaled by area, capped), tint = edge vignette colour [r,g,b,alpha at the edge], wash = flat alpha over everything. */
export const WEATHER_LOOK = {
  sand: { n: 120, tint: [214, 181, 106, 0.30], wash: 0.05, colors: ['#e8d49a', '#d6b56a', '#c29a52'], label: 'Sandstorm' },
  rain: { n: 160, tint: [70, 100, 150, 0.30], wash: 0.05, colors: ['#f2f8ff', '#d4e4ff'], label: 'Rain' },
  sun:  { n: 26, tint: [255, 214, 120, 0.20], wash: 0.02, colors: ['#fff6c8', '#ffe79a'], label: 'Harsh sunlight' },
  hail: { n: 110, tint: [120, 170, 220, 0.28], wash: 0.04, colors: ['#f4fbff', '#d3ecff', '#b8dcf7'], label: 'Hail' },
};
export const FADE_MS = 1200;
const MAX_PARTICLES = 220;

/** Deterministic little RNG (a visual stream only: never the battle's). */
function lcg(seed) { let s = seed >>> 0 || 1; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }

/** Particle count for a canvas: the look's n at 1280x720, scaled by area (min 0.5, max 1.5), halved on the Low tier, capped. */
export function particleCount(kind, w, h, step = 1) {
  const l = WEATHER_LOOK[kind]; if (!l) return 0;
  const f = Math.min(1.5, Math.max(0.5, (w * h) / (1280 * 720)));
  return Math.min(MAX_PARTICLES, Math.round((l.n * f) / Math.max(1, step)));
}
/** One fade step: the intensity moves toward `target` (0 or 1) at 1 / FADE_MS per ms. */
export const fadeStep = (k, target, dtMs) => target > k ? Math.min(target, k + dtMs / FADE_MS) : Math.max(target, k - dtMs / FADE_MS);

export class WeatherFx {
  constructor(stage) {
    this.stage = stage; this.want = null; this.shown = null; this.k = 0; this.prev = 0; this.p = []; this.rng = lcg(0x5eed); this.size = [0, 0]; this.frame = 0;
    const c = this.canvas = document.createElement('canvas'); c.className = 'weather-fx'; c.setAttribute('aria-hidden', 'true');
    c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;display:none';
    // the flat wash + edge vignette (and the sun glare) are CSS gradients on their own layers: the compositor draws them, the canvas only holds the moving particles
    const mk = (cls, extra = '') => { const d = document.createElement('div'); d.className = cls; d.setAttribute('aria-hidden', 'true'); d.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;display:none;' + extra; return d; };
    this.tintEl = mk('weather-tint'); this.glareEl = mk('weather-glare', 'mix-blend-mode:screen');
    stage.host.append(this.tintEl, this.glareEl, c); this.ctx = c.getContext('2d'); this.acc = 0; this.last = 0; this.cs = 1; this.gk = null;
  }
  /** On when the setting says so (read each call: a toggle applies at once, no restart). */
  get mode() { return this.stage.quality?.t?.weather || 'full'; }
  /** LAB OVERRIDE (labweatherfx: 'on' | 'off'; null = the game's own behaviour, the look is always drawn at the Quality tier's cost). */
  labVisuals = null;
  get enabled() { return this.labVisuals !== 'off'; }
  /** The weather in force now ('sun' | 'rain' | 'sand' | 'hail' | null), from the core state. Cheap: call it as often as you like. */
  set(kind) { this.want = WEATHER_LOOK[kind] ? kind : null; }
  /** The kind being drawn right now (for tests / the lab). */
  get current() { return this.shown; }
  dispose() { this.canvas.remove(); this.tintEl.remove(); this.glareEl.remove(); this.p = []; }
  _show(v) { const d = v ? 'block' : 'none'; for (const e of [this.canvas, this.tintEl, this.glareEl]) if (e.style.display !== d) e.style.display = d; if (!v) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); }

  _init(kind, w, h) {
    const n = particleCount(kind, w, h, this.stage.quality?.t?.particleStep || 1), r = this.rng, s = h / 720; this.p = [];
    for (let i = 0; i < n; i++) {
      const p = { x: r() * w, y: r() * h, a: 0.55 + r() * 0.45, z: r(), c: WEATHER_LOOK[kind].colors[Math.floor(r() * WEATHER_LOOK[kind].colors.length)], t: r() * 6.28 };
      if (kind === 'sand') { p.vx = (520 + r() * 520) * s; p.vy = (30 + r() * 70) * s; p.w = Math.max(2, Math.round((3 + r() * 5) * s)); p.h = Math.max(1, Math.round(1.6 * s)); }
      else if (kind === 'rain') { p.vx = -(70 + r() * 40) * s; p.vy = (900 + r() * 400) * s; p.len = (14 + r() * 12) * s; }
      else if (kind === 'hail') { const big = r() < 0.25; p.vx = -(30 + r() * 40) * s; p.vy = (big ? 520 + r() * 160 : 260 + r() * 180) * s; p.w = Math.max(2, Math.round((big ? 4 : 2.5) * s)); }
      else { p.vx = (6 + r() * 10) * s; p.vy = -(4 + r() * 8) * s; p.w = (6 + r() * 14) * s; }   // sun: slow warm motes
      this.p.push(p);
    }
  }
  /** Per frame (stage.update). Advances the fade and draws; does nothing (and hides the canvas) while off / idle. */
  update(now) {
    const dt = this.prev ? Math.min(100, now - this.prev) : 16; this.prev = now;
    const on = this.enabled && !document.hidden;
    // a weather change (or the option going off) fades the shown one out; the wanted one starts fading in when nothing is left on screen
    const goal = on ? this.want : null;
    if (this.shown && this.shown !== goal) { this.k = fadeStep(this.k, 0, dt * (on ? 1 : 3)); if (this.k <= 0) this.shown = null; }
    if (!this.shown && goal) { this.shown = goal; this.k = 0; this.size = [0, 0]; }
    else if (this.shown && this.shown === goal) this.k = fadeStep(this.k, 1, dt);
    if (!this.shown) { if (this.canvas.style.display !== 'none') this._show(false); this.acc = 0; this.last = 0; this.gk = null; return; }
    const host = this.stage.host, w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    const m = WEATHER_MODES[this.mode] || WEATHER_MODES.full, hz = m.hz;
    // fixed tick rate: accumulate real time and paint at most once per tick (a still tint with Reduce screen motion needs only the fade, at a low rate)
    this.acc += dt; const calm = reduceMotion(), period = calm ? 1000 / 10 : hz ? 1000 / hz : 0;
    if (period && this.acc < period && this.canvas.style.display !== 'none') return;
    const step = Math.min(250, this.acc) / 1000; this.acc = 0;
    if (this.canvas.style.display === 'none') this._show(true);
    const sc = m.scale, cw = Math.round(w * sc), ch = Math.round(h * sc), c = this.canvas;
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; this.size = [0, 0]; }
    if (this.size[0] !== w || this.size[1] !== h || !this.p.length) { this._init(this.shown, w, h); this.size = [w, h]; }
    this._layers(this.shown, w, h, calm, now / 1000);
    if (calm) { this.ctx.clearRect(0, 0, cw, ch); return; }   // Reduce screen motion: the still tint only
    this.ctx.setTransform(sc, 0, 0, sc, 0, 0);
    this._draw(this.ctx, this.shown, w, h, step, now / 1000, calm);
  }
  /** The CSS tint layers: set the gradients only when the weather or size changes; per tick just the opacity (fade + sun pulse). */
  _layers(kind, w, h, calm, t) {
    const look = WEATHER_LOOK[kind], k = this.k, key = kind + w + 'x' + h;
    if (this.gk !== key) {
      this.gk = key; const [r, g, b, a] = look.tint, c0 = `rgba(${r},${g},${b},0)`, c1 = `rgba(${r},${g},${b},${a})`, r0 = Math.round(Math.min(w, h) * 0.38), r1 = Math.round(Math.hypot(w, h) * 0.55);
      this.tintEl.style.background = `radial-gradient(circle ${r1}px at 50% 50%, ${c0} ${r0}px, ${c1} ${r1}px), linear-gradient(rgba(${r},${g},${b},${look.wash}),rgba(${r},${g},${b},${look.wash}))`;
      const R = Math.round(Math.hypot(w, h) * 0.7);
      this.glareEl.style.background = kind === 'sun' ? `radial-gradient(circle ${R}px at 100% 0, rgba(255,246,200,0.46) 0, rgba(255,226,150,0.18) ${Math.round(R * 0.35)}px, rgba(255,220,140,0) ${R}px)` : 'none';
      this.glareEl.style.display = kind === 'sun' ? 'block' : 'none';
    }
    this.tintEl.style.opacity = k.toFixed(3);
    if (kind === 'sun') this.glareEl.style.opacity = (k * (1 + (calm ? 0 : Math.sin(t * 0.7) * 0.09))).toFixed(3);
  }
  _draw(g, kind, w, h, dt, t, calm) {
    const k = this.k;
    g.clearRect(0, 0, w, h);
    for (const p of this.p) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (kind === 'sun') { p.t += dt; p.x += Math.sin(p.t) * 6 * dt; }
      if (p.x > w + 20) p.x = -20; else if (p.x < -20) p.x = w + 20;
      if (p.y > h + 30) { p.y = -30; if (kind !== 'sand') p.x = this.rng() * w; } else if (p.y < -30) p.y = h + 30;
      g.fillStyle = p.c;
      if (kind === 'sun') { g.globalAlpha = k * p.a * (0.5 + 0.5 * Math.sin(p.t * 1.3)) * 0.5; g.beginPath(); g.arc(p.x, p.y, p.w / 2, 0, 6.2832); g.fill(); continue; }
      g.globalAlpha = k * p.a * (0.55 + 0.45 * p.z);
      if (kind === 'rain') { g.strokeStyle = p.c; g.lineWidth = Math.max(1.5, h / 520); g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x + p.vx / p.vy * p.len, p.y + p.len); g.stroke(); }
      else g.fillRect(Math.round(p.x), Math.round(p.y), p.w, kind === 'sand' ? p.h : p.w);
    }
    g.globalAlpha = 1;
  }
}
