// Camera controls settings (decided 2026-11-07). The original DS has no drag camera (the touch screen is a button panel), so every
// control here is a modern option [G]; the defaults keep the lab's previous behaviour (left-drag orbit, wheel zoom, right-drag pan with the Back-click threshold in lowerdock.js).
// Each setting persists in localStorage ('skirmish.ctl.<key>', try / catch) and is applied to the Stage's three.js OrbitControls.
import * as THREE from 'three';
import { pointerDragMode, touchMode, cancelBoardDefault } from './camdrag.js';   // plain drag = pan, Orbit button / right / Shift drag = orbit (user decision 2026-11-28)

const lsGet = (k, d) => { try { const v = localStorage.getItem('skirmish.ctl.' + k); return v === null ? d : v; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem('skirmish.ctl.' + k, String(v)); } catch {} };
export const TOUCH_DEVICE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

import { CTL_ROWS } from '../shared/settingsdef.js';   // the rows live in the settings registry (labs/shared/settingsdef.js)
export { CTL_ROWS };
const DEF = Object.fromEntries(CTL_ROWS.map(r => [r[1], r[4] ?? r[3]]));
// FIXED camera controls (user decision 2026-11-23: the toggles were removed, old stored values 'skirmish.ctl.<key>' are ignored): every pan button on, edge pan off, smoothing Normal, wheel zoom on and not toward the cursor, touch: one finger pans, two fingers zoom + turn, gestures on.
const FIXED = { midPan: 1, shiftPan: 1, rightPan: 1, edgePan: 0, camSmooth: 1, wheelZoom: 1, zoomCursor: 0, touchOne: 0, touchTwo: 0, touch: 1 };
// on a touch-only device the one-finger default is pan either way; the setting exists for tablets with a mouse too

export class CameraControls {
  constructor(getStage) {
    this.getStage = getStage; this.v = { ...FIXED };
    for (const k in DEF) this.v[k] = +lsGet(k, DEF[k]);
    this.edgeRaf = 0; this.bindEdge(); this.apply();
    try { addEventListener('storage', e => { if (e.key?.startsWith('skirmish.ctl.')) { const k = e.key.slice(13); if (k in DEF) { this.v[k] = +lsGet(k, DEF[k]); this.apply(); } } }); } catch {}   // the other frame (run page <-> battle iframe) changed a control
  }
  get(k) { return this.v[k]; }
  set(k, val) { this.v[k] = val; lsSet(k, val); this.apply(); }
  /** Push the settings into OrbitControls (also called after a stage is created). */
  apply() {
    const c = this.getStage()?.controls; if (!c) return;
    const v = this.v, M = THREE.MOUSE, T = THREE.TOUCH;
    const orbitOn = !!this.getStage()?.orbitOn;
    // mouse / pen: the action of each button is set at pointerdown from camdrag.js (bindEdge); these are the idle values
    c.mouseButtons = { LEFT: orbitOn ? M.ROTATE : M.PAN, MIDDLE: M.PAN, RIGHT: M.ROTATE };
    c.enableZoom = !!v.wheelZoom; c.zoomToCursor = !!v.zoomCursor;
    c.panSpeed = v.dragPan ? -1 : 1; c.rotateSpeed = v.invOrbit ? -1 : 1;
    c.enablePan = true;
    c.screenSpacePanning = false;   // drag pans along the ground, so the look-at point never sinks or rises (the pan clamp is on the arena's ground box, camdrag.js)
    const tm = touchMode(orbitOn);   // one finger pans; two fingers pinch + pan, or pinch + twist / tilt while Orbit is on
    c.touches = v.touch ? { ONE: T.PAN, TWO: tm.two === 'dolly-rotate' ? T.DOLLY_ROTATE : T.DOLLY_PAN } : { ONE: null, TWO: null };
    // pinch zoom is part of the touch gestures; the wheel switch must not disable it
    if (v.touch && !v.wheelZoom) c.enableZoom = true;
    this.wheelOff = !v.wheelZoom;
  }
  bindEdge() {
    const st = () => this.getStage();
    // wheel off / shift-pan off: stop the event before OrbitControls sees it (it listens on the canvas; this runs in capture on window)
    addEventListener('wheel', e => { if (this.wheelOff && e.target === st()?.renderer?.domElement) { e.stopImmediatePropagation(); } }, true);
    addEventListener('pointerdown', e => {
      const s = st(), c = s?.controls; if (!c || e.pointerType === 'touch' || e.target !== s.renderer?.domElement) return;
      // OrbitControls swaps rotate and pan when Shift / Ctrl / Cmd is held; the mapping lives in camdrag.js instead, so hide the modifiers and set this button's action
      const key = ['LEFT', 'MIDDLE', 'RIGHT'][e.button]; if (!key) return;
      c.mouseButtons[key] = pointerDragMode(e, !!s.orbitOn) === 'orbit' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
      for (const m of ['shiftKey', 'ctrlKey', 'metaKey']) if (e[m]) Object.defineProperty(e, m, { value: false });
    }, true);
    // right-drag orbits and middle-drag pans: no browser context menu and no middle-click autoscroll, on the board canvas only (other elements keep theirs)
    for (const type of ['contextmenu', 'mousedown', 'auxclick']) addEventListener(type, e => { if (e.target === st()?.renderer?.domElement && cancelBoardDefault(type, e.button)) e.preventDefault(); }, true);
    // edge pan: the camera moves toward the pointer when it is within EDGE px of the canvas border (indirect input = camera moves toward it)
    const EDGE = 14, fwd = new THREE.Vector3(), right = new THREE.Vector3(), mv = new THREE.Vector3();
    let last = 0;
    const tick = now => {
      this.edgeRaf = requestAnimationFrame(tick);
      const s = st(), dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (!this.v.edgePan || !s?.ptr?.inside || !s.model || s.cam || s.userDragging) return;
      const w = s.host.clientWidth, h = s.host.clientHeight, { x, y } = s.ptr;
      const dx = x < EDGE ? -1 : x > w - EDGE ? 1 : 0, dy = y < EDGE ? 1 : y > h - EDGE ? -1 : 0;
      if (!dx && !dy) return;
      if (s.lastDockOver) return;
      s.followId = null;
      s.camera.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 1, 0).applyQuaternion(s.camera.quaternion).setY(0);
      fwd.normalize(); right.set(-fwd.z, 0, fwd.x);
      mv.copy(right).multiplyScalar(dx).addScaledVector(fwd, dy).normalize().multiplyScalar(s.camera.position.distanceTo(s.controls.target) * 0.25 * dt);
      if (Number.isFinite(mv.x)) { s.camera.position.add(mv); s.controls.target.add(mv); s.controls.update(); }
    };
    this.edgeRaf = requestAnimationFrame(tick);
  }
}
