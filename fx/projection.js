// Sprite projection: how a unit's flat sprite is oriented toward the camera.
//   'off'   (Flat)  : screen-parallel billboard, exactly what THREE.Sprite draws. Never distorts.
//   'blend' (Blend) : pitch = camera + blend * ease(|camera - ref|) * (ref - camera). The quad's pitch is eased toward the
//                     original game's fixed camera elevation `ref`, so a high camera gets mild foreshortening (perspective on the
//                     sprite) while the default angle (within the dead zone of `ref`) shows the sprite exactly as drawn.
// Units are tilted quads (Look.makeUnit makes them: a Mesh with a `center` anchor like Sprite's) pivoting at their anchor point.
// Shadows never depend on this: tilted quads don't cast, the upright caster quad (fx/lighting.js addCaster) does.
import * as THREE from 'three';

/** Defaults are the Projection lab's Blend values. `mode` is the user's toggle (see bindProjectionSelect). */
export const PROJECTION = { mode: 'blend', ref: 45,   // ref = the DS battle camera's fixed 45° (docs/rules/movement.md 7)
  blend: 0.5, deadzone: 5, ramp: 15 };
export const PROJECTION_MODES = [['blend', 'Blend'], ['off', 'Flat']];
const KEY = 'conquest.projection.v2';
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

export function loadProjectionMode() {
  try { const v = localStorage.getItem(KEY); if (PROJECTION_MODES.some(m => m[0] === v)) PROJECTION.mode = v; } catch { /* storage unavailable */ }
  return PROJECTION.mode;
}
export function saveProjectionMode(mode) { PROJECTION.mode = mode; try { localStorage.setItem(KEY, mode); } catch { /* storage unavailable */ } }
/** Fill a <select> with Blend / Flat, select the saved one, persist and call onChange(mode) on change. */
export function bindProjectionSelect(sel, onChange = () => {}) {
  sel.innerHTML = '';
  for (const [v, l] of PROJECTION_MODES) sel.add(new Option(l, v));
  sel.value = loadProjectionMode();
  sel.onchange = () => { saveProjectionMode(sel.value); onChange(sel.value); };
  return sel.value;
}

/** Camera elevation in degrees (optical axis below the horizon). */
const _d = new THREE.Vector3();
export function camElevation(camera) { return Math.asin(THREE.MathUtils.clamp(-camera.getWorldDirection(_d).y, -1, 1)) * R2D; }

const smooth = t => t * t * (3 - 2 * t);
/** Quad pitch in degrees (0 = vertical, = camera elevation for a screen-parallel quad) for camera elevation `e`. */
export function pitchFor(e, s = PROJECTION) {
  if (s.mode !== 'blend') return e;
  const d = Math.abs(e - s.ref), ramp = s.ramp;
  const ease = ramp <= 0 ? (d > s.deadzone ? 1 : 0) : smooth(THREE.MathUtils.clamp((d - s.deadzone) / ramp, 0, 1));
  return e + s.blend * ease * (s.ref - e);
}

const _m = new THREE.Matrix4(), _u = new THREE.Vector3(), _n = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
/** Orient a quad toward the camera: yaw to face it, pitch as given. `basis` = fx/spriteanim.js cameraBasis(camera). */
export function orientQuad(mesh, basis, pitchDeg) {
  const p = pitchDeg * D2R;
  _u.copy(basis.fwd).multiplyScalar(Math.sin(p)).addScaledVector(_up, Math.cos(p));   // quad "up": leans away from the camera
  _n.crossVectors(basis.right, _u);                                                      // faces the camera
  _m.makeBasis(basis.right, _u, _n); mesh.quaternion.setFromRotationMatrix(_m);
}

/** Per frame: orient every unit rec's quad (`rec.sprite`) for this camera. Returns the pitch used (degrees). Cheap; call it before render. */
export function orientUnits(recs, camera, basis, s = PROJECTION) {
  const e = camElevation(camera), pitch = pitchFor(e, s);
  for (const r of recs) {
    const q = r.sprite;
    if (q.center.y !== q.userData.cy) setQuadAnchor(q);            // anchor moved (placeSprite changes it with the frame)
    orientQuad(q, basis, pitch);
  }
  return pitch;
}

/** A unit quad: unit-size plane, scaled by the caller, whose pivot is `center` = (0.5, cy) like THREE.Sprite.center
 *  (cy = fraction of the frame height below the anchor point). Position = the anchor point. */
export function makeQuad(material) {
  const g = new THREE.PlaneGeometry(1, 1);
  const q = new THREE.Mesh(g, material);
  q.center = new THREE.Vector2(0.5, 0); q.userData.cy = NaN; q.frustumCulled = false;
  setQuadAnchor(q);
  return q;
}
/** Re-pivot the quad to its current `center.y` (rewrites the 4 vertices, so raycasts and shadows see the real quad). */
export function setQuadAnchor(q) {
  const cy = q.center.y, pos = q.geometry.attributes.position;
  pos.setY(0, 1 - cy); pos.setY(1, 1 - cy); pos.setY(2, -cy); pos.setY(3, -cy);   // PlaneGeometry order: TL, TR, BL, BR
  pos.needsUpdate = true; q.geometry.computeBoundingSphere(); q.userData.cy = cy;
}
