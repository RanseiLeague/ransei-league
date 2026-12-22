// ANIMATION HELPER (design choice, not ROM). Pure (no DOM at import): the world screen's walk along a route leg, the zoom and the crossfade use it.
// Duration scales with the length of the path (capped, so a long multi-piece leg never makes a repeat player wait); every animation can be SKIPPED (click / Esc / Enter / Space) and REDUCE MOTION
// (labs/shared/settingsdef.js reduceMotion(), read by the caller and passed as `reduce`) makes it finish at once: same end state, no frames.
export const WALK_PX_PER_S = 380, WALK_MIN_MS = 500, WALK_MAX_MS = 2500, ZOOM_MS = 450, FADE_MS = 350;
/** The dark the world zoom ends on (mapcol background) and the opacity the curtain has at the screen swap: the same dark, fully covering, so the hand-off is seamless. */
export const CURTAIN_COLOR = '#0b1026', CURTAIN_FROM = 1;
export const polylineLength = pts => { let n = 0; for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return n; };
/** Walk time for a path of `len` px: proportional, clamped to [min, max] ms. */
export const walkMs = (len, { pxPerS = WALK_PX_PER_S, min = WALK_MIN_MS, max = WALK_MAX_MS } = {}) => Math.round(Math.max(min, Math.min(max, (len / pxPerS) * 1000)));
/** The point at fraction t (0..1) of the polyline's LENGTH (not of its vertex count). */
export function pointAlong(pts, t) {
  if (!pts.length) return [0, 0]; if (pts.length === 1 || t <= 0) return [...pts[0]]; if (t >= 1) return [...pts[pts.length - 1]];
  let want = polylineLength(pts) * t;
  for (let i = 1; i < pts.length; i++) { const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (want <= seg || i === pts.length - 1) { const f = seg ? Math.min(1, want / seg) : 1; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]; } want -= seg; }
  return [...pts[pts.length - 1]];
}
export const easeInOut = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
/** The zoom-out-of-the-world frame at t (0..1): scale grows, opacity falls monotonically to 0 and STAYS there at t=1 (the next screen replaces the layer; never reset to full opacity first). */
export const zoomFrame = t => ({ scale: 1 + 1.6 * easeInOut(t), opacity: 1 - t });
/**
 * Run `step(t)` for t in 0..1 over `ms`, then `done()` once. `reduce` (or ms <= 0) = step(1) + done() right now (no frames). Returns { skip(), cancel(), finished }:
 * skip() jumps to the end state (step(1), done()); cancel() stops with no more calls. raf / now are injectable (Node tests).
 */
export function runAnim({ ms, step, done = () => {}, reduce = false, raf = f => requestAnimationFrame(f), now = () => performance.now() } = {}) {
  const h = { finished: false, cancelled: false, skip() { if (h.finished || h.cancelled) return; h.finished = true; step(1); done(); }, cancel() { h.cancelled = true; } };
  if (reduce || !(ms > 0)) { h.finished = true; step(1); done(); return h; }
  const t0 = now(), tick = () => {
    if (h.finished || h.cancelled) return;
    const t = Math.min(1, (now() - t0) / ms); if (t >= 1) return h.skip(); step(t); raf(tick);
  };
  step(0); raf(tick); return h;
}
const SKIP_KEYS = ['Enter', 'Escape', ' '];
/** Click / Esc / Enter / Space anywhere skips the running animation (`skip()`); returns a function that removes the listeners. */
export function bindSkip(doc, skip) {
  const key = e => { if (SKIP_KEYS.includes(e.key)) { e.preventDefault?.(); e.stopPropagation?.(); skip(); } }, ptr = () => skip();
  doc.addEventListener('keydown', key, true); doc.addEventListener('pointerdown', ptr, true);
  return () => { doc.removeEventListener('keydown', key, true); doc.removeEventListener('pointerdown', ptr, true); };
}
/** A chain: walk, then zoom, then done; one skip() finishes whatever is running and the rest (never plays a later phase after a skip). phases = [{ ms, step }]. */
export function runChain(phases, { done = () => {}, reduce = false, raf, now } = {}) {
  let cur = null, over = false, i = 0;
  const finish = () => { if (over) return; over = true; done(); };
  const next = () => { if (over) return; if (i >= phases.length) return finish(); const p = phases[i++]; cur = runAnim({ ms: p.ms, step: p.step, reduce, raf, now, done: next }); };
  next();
  return { skip() { if (over) return; over = true; const running = cur && !cur.finished; cur?.cancel(); for (let j = running ? i - 1 : i; j < phases.length; j++) phases[j].step(1); done(); }, get finished() { return over; } };
}
