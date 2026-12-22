// Keyboard panning for the labs: WASD or the arrow keys slide the camera and its orbit target together across the ground,
// relative to where the camera is looking. Shift pans faster. Velocity is smoothed (Settings > Controls > Camera smoothing, localStorage skirmish.ctl.camSmooth: 0 Off, 1 Normal, 2 Smooth); real time, never scaled by Battle speed. Keys are ignored while typing in a form field.
import * as THREE from 'three';

const KEYS = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};

import { SMOOTH, smoothMode, stepVel } from './keypan_model.js';
export { SMOOTH, smoothMode, stepVel };

/** Attach panning to an OrbitControls camera. Returns a detach function (with .state for tests). */
export function attachKeyPan(camera, controls, o = {}) {
  const held = new Set(), mode = o.mode || smoothMode;
  let shift = false, last = 0, raf = 0, vx = 0, vy = 0, dirx = 0, diry = 0;
  const typing = e => e.target && (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || e.target.isContentEditable);
  const start = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  const down = e => {
    shift = e.shiftKey;
    if (!KEYS[e.code] || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); held.add(e.code); start();
  };
  const up = e => { shift = e.shiftKey; held.delete(e.code); };
  const clear = () => held.clear();   // blur / tab hidden: no key-up will arrive, so never keep drifting
  const vis = () => { if (document.hidden) { held.clear(); vx = vy = 0; } };
  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), move = new THREE.Vector3();
  /** Slide camera + target by direction [x, y] (screen right / forward), magnitude = speed fraction, for `dt` seconds. */
  function nudge(x, y, dt) {
    if (!x && !y) return;
    camera.getWorldDirection(fwd); fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 1, 0).applyQuaternion(camera.quaternion).setY(0);   // looking straight down: screen up
    fwd.normalize(); right.set(-fwd.z, 0, fwd.x);
    const dist = camera.position.distanceTo(controls.target);   // scales with zoom
    const speed = dist * 0.35 * (shift ? 2.5 : 1) * dt;
    move.copy(right).multiplyScalar(x).addScaledVector(fwd, y).multiplyScalar(speed);
    if (Number.isFinite(move.x) && Number.isFinite(move.z)) { camera.position.add(move); controls.target.add(move); controls.update(); }
  }
  function tick(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    let x = 0, y = 0;
    for (const k of held) { x += KEYS[k][0]; y += KEYS[k][1]; }
    const l = Math.hypot(x, y);
    if (l) { dirx = x / l; diry = y / l; }   // diagonal normalised; direction kept while easing out
    const t = l ? 1 : 0, m = mode();
    const v = stepVel(Math.hypot(vx, vy) * (vx * dirx + vy * diry >= 0 ? 1 : -1), t, dt, m);
    vx = dirx * v; vy = diry * v;
    if (!l && v < 0.005) { vx = vy = 0; } else { nudge(vx, vy, dt); start(); }
  }
  addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', clear); document.addEventListener('visibilitychange', vis);
  const detach = () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', clear); document.removeEventListener('visibilitychange', vis); cancelAnimationFrame(raf); };
  detach.state = () => ({ vx, vy, held: held.size });
  return detach;
}
