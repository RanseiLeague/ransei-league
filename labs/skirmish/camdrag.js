// Battle camera drag mapping (design choice, not ROM: the DS has no drag camera; user decision 2026-11-28). Pure functions (no three.js), tested in camdrag.test.mjs.
//   A plain drag PANS; the Orbit button (dock) turns it into ORBIT while on (session only). Right-drag and Shift / Ctrl / Cmd + drag ORBIT whatever the toggle says; middle-drag pans; the wheel zooms.
//   Touch: one finger pans, two fingers pinch-zoom and pan, and twist / tilt (orbit) only while Orbit is on.

/** What a mouse / pen drag does: 'pan' | 'orbit' | null (unknown button). button: PointerEvent.button (0 left, 1 middle, 2 right); orbitOn: the toggle. */
export function dragMode({ button = 0, shift = false, ctrl = false, meta = false, orbitOn = false } = {}) {
  if (button === 1) return 'pan';
  if (button === 2) return 'orbit';
  if (button !== 0) return null;
  if (shift || ctrl || meta) return 'orbit';
  return orbitOn ? 'orbit' : 'pan';
}
/** The same for a given pointer: touch pointers ignore the buttons and modifiers (one finger = pan; the toggle only affects two fingers, see touchMode). */
export function pointerDragMode(e, orbitOn) {
  if (e.pointerType === 'touch') return 'pan';
  return dragMode({ button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, orbitOn });
}
/** Browser defaults the BOARD canvas must cancel so the camera buttons work: the context menu (right-drag orbits), the middle-button autoscroll (mousedown button 1) and its auxclick. `type` is the DOM event type, `button` its button. */
export const cancelBoardDefault = (type, button = 0) => type === 'contextmenu' || ((type === 'mousedown' || type === 'auxclick') && button === 1);
/** Two-finger gesture: 'dolly-rotate' (pinch zoom + twist / tilt) while Orbit is on, else 'dolly-pan' (pinch zoom + two-finger pan). One finger is always 'pan'. */
export function touchMode(orbitOn) { return { one: 'pan', two: orbitOn ? 'dolly-rotate' : 'dolly-pan' }; }

/** Clamp a camera target (x, z) into the box { minX, maxX, minZ, maxZ }; returns the (dx, dz) shift to apply to target AND camera so the view angle and zoom are kept (zeros when inside or no box). */
export function panClamp(tx, tz, box) {
  if (!box) return { dx: 0, dz: 0 };
  const cx = Math.min(box.maxX, Math.max(box.minX, tx)), cz = Math.min(box.maxZ, Math.max(box.minZ, tz));
  return { dx: cx - tx, dz: cz - tz };
}
/** Shortest-way blend of the camera's spherical angles toward the home view: returns { theta, phi } at fraction t in [0, 1] (theta wraps through the short side). */
export function blendAngles(from, home, t) {
  let d = home.theta - from.theta; d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return { theta: from.theta + d * t, phi: from.phi + (home.phi - from.phi) * t };
}
