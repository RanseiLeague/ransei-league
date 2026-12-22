// Pure velocity model for keyboard camera panning (no three.js, so tools/test_keypan.mjs runs under node).
// Smoothing time constants (s) [ease-in, ease-out] per mode; Off = instant.
export const SMOOTH = [[0, 0], [0.12, 0.15], [0.2, 0.28]];
export const smoothMode = () => { try { const v = localStorage.getItem('skirmish.ctl.camSmooth'); return v === null ? 1 : Math.max(0, Math.min(2, +v | 0)); } catch { return 1; } };

/** One frame of the velocity model (pure, frame-rate independent). v, target are scalars of speed fraction 0..1. */
export function stepVel(v, target, dt, mode = 1) {
  const tau = SMOOTH[mode][target > v ? 0 : 1];
  return tau ? v + (target - v) * (1 - Math.exp(-dt / tau)) : target;
}

