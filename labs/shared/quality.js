// Quality tiers (design choice, not ROM). Pure data + pure functions, no DOM, no three.js: the tier table, the Look-settings override and the Auto controller.
// RENDERING ONLY: no tier touches the rules, the clock of the animations (tweens run on wall time), the RNG or the data; High is the faithful default look.
// Switches (each is a number / bool per tier):
//   dprCap     cap of the render pixel ratio (device pixels per CSS pixel). High: the device's (up to 3, as before). Biggest GPU cost on hi-dpi screens (fill rate ~ dpr^2).
//   shadows    'sun' = the sun shadow map (sprite + terrain shadows), 'blob' = a soft blob under each unit, no shadow map render
//   shadowRes  sun shadow map size (only for 'sun')
//   smaa / cas post passes (SMAA on the scene, contrast adaptive sharpen), bloom is off in the Clarity look already
//   aniso      anisotropic filtering of the map textures (sprites are pixel-exact materials and are never touched)
//   mapAnimEvery  map animations (water / lava texture scroll, joints) advance on every Nth frame (their clock is wall time, so the speed is the same)
//   hudEvery      the HUD canvas (numbers, bars, menu anchor) redraws on every Nth frame
//   weather       battle weather look (weatherfx.js): 'full' = every frame at full resolution (High, the original look); 'reduced' = 15 updates / s on a half-resolution canvas (Medium and Low). No off level: no tier turns effects off
//   particleStep  draw only every Nth particle of an effect (the simulation, its RNG and its length are untouched: only the sprites drawn)
//   fpsCap     render at most this many frames a second (null = every display frame); logic / tweens still run every frame
export const TIER_IDS = ['high', 'medium', 'low'];
export const TIERS = {
  high:   { label: 'High',   dprCap: null, shadows: 'sun',  shadowRes: 4096, smaa: true,  cas: true,  aniso: 16, mapAnimEvery: 1, hudEvery: 1, particleStep: 1, weather: 'full', fpsCap: null },
  medium: { label: 'Medium', dprCap: 1.5,  shadows: 'sun',  shadowRes: 2048, smaa: true,  cas: false, aniso: 8,  mapAnimEvery: 1, hudEvery: 1, particleStep: 1, weather: 'reduced', fpsCap: null },
  low:    { label: 'Low',    dprCap: 1,    shadows: 'blob', shadowRes: 1024, smaa: false, cas: false, aniso: 2,  mapAnimEvery: 2, hudEvery: 2, particleStep: 2, weather: 'reduced', fpsCap: 30 },
};
export const QUALITY_CHOICES = ['auto', ...TIER_IDS];   // the setting's values (settingsdef.js 'opt-quality')

/** The tier in force: a fixed choice, or for 'auto' the tier the controller has settled on. */
export const tierFor = (choice, autoTier = 'high') => { const t = choice === 'auto' ? autoTier : choice; return TIERS[t] ? t : 'high'; };

/** Look settings (fx/presets.js shape) with the tier applied; `s` is not modified. Only ever REDUCES what the Look preset enabled (DS Original keeps its own all-off values).
 *  dpr = window.devicePixelRatio. Look computes its pixel ratio as min(dpr, 3) * pixel.renderScale. */
export function applyTier(s, tierId, dpr = 1) {
  const t = TIERS[tierId] ?? TIERS.high, o = JSON.parse(JSON.stringify(s));
  const devPr = Math.min(dpr || 1, 3);
  if (t.dprCap != null && devPr > t.dprCap) o.pixel.renderScale = Math.min(o.pixel.renderScale, t.dprCap / devPr);
  o.pixel.aniso = Math.min(o.pixel.aniso, t.aniso);
  if (!t.smaa) o.pixel.aa = 'none';
  if (!t.cas) o.post.cas = false;
  if (o.light.enabled) {
    if (t.shadows === 'blob') { if (o.light.shadows || o.light.spriteShadows) { o.light.shadows = false; o.light.spriteShadows = false; o.light.blobShadows = true; } }
    else o.light.shadowRes = Math.min(o.light.shadowRes, t.shadowRes);
  }
  return o;
}
/** Effective pixel ratio of the scene render for a device ratio (the same arithmetic as Look.applyLook). */
export const effectivePixelRatio = (s, dpr) => Math.min(dpr || 1, 3) * s.pixel.renderScale;

/** Every-Nth-frame helper: true on the frames that should run for `every`. */
export const runThisFrame = (frame, every) => every <= 1 || frame % every === 0;
/** Should a frame render now under an fps cap (ms since the last rendered frame; 2 ms slack for rAF jitter)? */
export const dueFrame = (sinceLastMs, cap) => !cap || sinceLastMs >= 1000 / cap - 2;

/** Auto: starts at High, drops ONE tier when the p95 frame interval of a window stays above the budget for `badWindows` windows in a row; never raises (the player does that).
 *  Frame intervals above `ignoreMs` (hidden tab, loading, a map change) break the window, and the first `warmupMs` after a change do not count. Feed it every frame's interval in ms. */
export class AutoQuality {
  constructor({ budgetMs = 24, windowMs = 3000, badWindows = 2, warmupMs = 1500, ignoreMs = 500, minFrames = 30, onDrop = null } = {}) {
    Object.assign(this, { budgetMs, windowMs, badWindows, warmupMs, ignoreMs, minFrames, onDrop });
    this.tier = 'high'; this.reset();
  }
  reset() { this.buf = []; this.span = 0; this.bad = 0; this.warm = this.warmupMs; }
  /** Set the tier by hand (the player picked one) and forget the window. */
  setTier(t) { if (TIERS[t]) this.tier = t; this.reset(); }
  static p95(a) { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.ceil(b.length * 0.95) - 1)]; }
  /** One frame interval; returns the new tier id when it just dropped, else null. */
  feed(dtMs) {
    if (!(dtMs > 0) || dtMs > this.ignoreMs) { this.buf = []; this.span = 0; return null; }   // a stall breaks the window rather than counting as a slow frame
    if (this.warm > 0) { this.warm -= dtMs; return null; }
    this.buf.push(dtMs); this.span += dtMs;
    if (this.span < this.windowMs || this.buf.length < this.minFrames) return null;
    const p = AutoQuality.p95(this.buf); this.buf = []; this.span = 0;
    if (p <= this.budgetMs) { this.bad = 0; return null; }
    if (++this.bad < this.badWindows) return null;
    const i = TIER_IDS.indexOf(this.tier); this.bad = 0;
    if (i >= TIER_IDS.length - 1) return null;                       // already Low: nothing left to drop
    this.tier = TIER_IDS[i + 1]; this.warm = this.warmupMs; this.onDrop?.(this.tier, p);
    return this.tier;
  }
}

/** One-line message when Auto switches tier. */
export const dropMessage = tier => `Auto quality: switched to ${TIERS[tier].label} (the battle was running slowly). Change it in Settings > Display.`;
