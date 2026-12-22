// ATTACK CAMERA parameters, presets and the pure camera maths, shared by labs/skirmish/stage.js (the game) and labs/skirmish/attackcamlab.js (the lab).
// Design choice, not ROM: the ROM's own fight camera is a pulse of the orthographic extents + a pitch / look-at blend;
// our port approximated it as a perspective dolly (Stage.attackCam, preset 'original'). The presets below are OPTIONAL alternatives. 'original' = null =
// today's code path in stage.js, untouched, and it is the default (modern tweaks are options, never the default).
//
// One parameter set (all optional, defaults = "no change"):
//   off        true = no camera move during attacks
//   zoom       distance divisor while the camera is "in" (1 = none, 1.1 = 10 % closer)
//   pitch      degrees added to the polar angle (towards the horizon), 0 = keep the user's angle
//   focus      0..1 how far the look-at moves from the user's view to the attacker/target midpoint (the pan amount)
//   fit        true = also keep attacker + target comfortably in view (may zoom OUT, never closer than the user's current distance unless `zoom` says so)
//   inMs / outMs   ease in / ease back (ms at 1x speed); hold is "until the strike is done" in the game (the lab's `holdMs` only sets the mock strike length)
//   delayMs    wait this long (ms at 1x) before moving in, e.g. only push in on the hit
//   ease       'linear' | 'ease' (cubic in-out) | 'smooth' (smoothstep) | 'quad' (the original's)
//   skipRepeat ms: skip the move when the same attacker attacks again within this time (0 = never skip)
//   shake      lab only: draw the ROM hit shake on top (the game's attack scene shake was not found in the port)
import * as THREE from 'three';
import { reduceMotion } from '../shared/settingsdef.js';

export const KEY = 'skirmish.opt-attackcam', KEY_CUSTOM = 'skirmish.opt-attackcam-custom';
// SHIPPED preset (user pick 2026-11-15, Attack Camera Lab preset C). USER-CHOSEN DEFAULT: unlike other modern tweaks, 'Gentle' is the default of Settings > Attack camera
// (the user explicitly chose it); 'Original' (null = the ROM-port code path in stage.js) stays available. Design choice, not ROM.
export const GENTLE = { zoom: 1.04, pitch: 3, focus: 1, fit: true, inMs: 350, outMs: 450, ease: 'smooth' };
export const BASE = { off: false, zoom: 1, pitch: 0, focus: 1, fit: false, inMs: 300, outMs: 400, delayMs: 0, ease: 'smooth', skipRepeat: 0, shake: false };
/** The presets of the lab, in order. `rom` = the port's current behaviour (labs/skirmish/stage.js ATTACK_CAM); the others are design options. */
export const PRESETS = {
  original: { label: 'A  Original (ROM port, today)', p: { zoom: 1.1, pitch: 15, focus: 1, inMs: 167, outMs: 280, ease: 'quad' }, shake: false },
  off: { label: 'B  Off (no camera move)', p: { off: true } },
  gentle: { label: 'C  Gentle zoom', p: GENTLE },
  pan: { label: 'D  Pan only', p: { zoom: 1, pitch: 0, focus: 0.5, inMs: 300, outMs: 400, ease: 'smooth' } },
  hit: { label: 'E  Slight push-in on the hit', p: { zoom: 1.06, pitch: 0, focus: 0.3, delayMs: 500, inMs: 110, outMs: 500, ease: 'ease' } },
  fit: { label: 'F  Fit both units', p: { zoom: 1, pitch: 0, focus: 1, fit: true, inMs: 350, outMs: 450, ease: 'smooth' } },
};
export const withBase = p => Object.assign({}, BASE, p);

/** The option for the game: localStorage skirmish.opt-attackcam = gentle (default, unset) | original | off | custom (the JSON the lab stored under KEY_CUSTOM). */
export function attackCamParams() {
  if (reduceMotion()) return withBase(PRESETS.off.p);   // Reduce screen motion: the camera stays where it is
  let o = 'gentle', c = null;
  try { o = localStorage.getItem(KEY) || 'gentle'; c = localStorage.getItem(KEY_CUSTOM); } catch {}
  if (o === 'original') return null;                       // null = the port's current behaviour, code path untouched
  if (o === 'custom') { try { return withBase(JSON.parse(c)); } catch { return null; } }
  return PRESETS[o] ? withBase(PRESETS[o].p) : null;
}

export const EASE = {
  linear: t => t, ease: t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, smooth: t => t * t * (3 - 2 * t),
  quad: t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,   // Stage's `ease`
};

/** The camera pose for "in": from `base` {pos, target} towards the pair midpoint `mid`. `cam` gives fov (deg) / aspect, `S` the cell size, `span` the
 *  largest distance between the units that must stay in view (world units). Pure: nothing is moved. */
export function planAttackCam(P, base, mid, cam, S, span = 0) {
  const target = base.target.clone().lerp(mid, P.focus);
  const sph = new THREE.Spherical().setFromVector3(base.pos.clone().sub(base.target));
  sph.radius /= Math.max(0.1, P.zoom);
  sph.phi = Math.min(Math.PI * 0.49, Math.max(0.05, sph.phi + P.pitch * Math.PI / 180));
  if (P.fit && span > 0) {   // both units (+ 1.5 cells margin) inside the narrower view half-angle; only ever zooms out relative to the zoomed distance
    const half = Math.tan(cam.fov * Math.PI / 360) * Math.min(1, cam.aspect), need = (span / 2 + 1.5 * S) / half;
    sph.radius = Math.max(sph.radius, need);
  }
  return { target, pos: target.clone().add(new THREE.Vector3().setFromSpherical(sph)) };
}
