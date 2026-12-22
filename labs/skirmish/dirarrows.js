// Attack-direction arrowheads. Original: builds four 24x24 touch buttons on the lower
// screen, cells 297 / 307 / 312 / 302 (`lo`, 5 states each: 0 normal, 1 selected, 2 disabled, 3 pressed, 4 disabled+selected, like Fight / Wait).
// Screen rects (DS px, fixed, round the camera-centred attacker): button 0 (123, 68), 1 (111, 94), 2 (100, 73), 3 (132, 83). The loop at
//  (UI) asks per direction (table[camera][button] = direction,[camera][direction] = button):
// a direction without a target stays disabled (grey), the first selectable one is selected at the start; the selected one is yellow.
// Lab: arrows follow the orbit (see draw()); the four rects form a diamond around the attacker's projected cell; the view is rotated freely, so each direction takes the slot whose
// angle matches its projected neighbour cell best (for the original's four views this is exactly table).
const RECT = [[123, 68], [111, 94], [100, 73], [132, 83]], BASE = [297, 307, 312, 302], RING = [0, 3, 1, 2];   // RING: slots clockwise on screen (N E S W in the original's first view)
const ANCHOR = [128.5, 91.5];   // centroid of the four rect centres [G: taken as the attacker's tile centre; the camera centres the attacker in the original]
const CENTRE = RECT.map(([x, y]) => [x + 12 - ANCHOR[0], y + 12 - ANCHOR[1]]);
const ang = (x, y) => Math.atan2(y, x), wrap = a => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
const RADIUS = 19;   // DS px from the attacker to an arrow centre per unit step; 19 keeps the four 24 x 24 rects from overlapping (lab choice)
import { UI } from '../shared/uiprofile.js';
import { hitMin, lastPointerType } from '../shared/hit.js';
export const DIR_STATE = { normal: 0, selected: 1, disabled: 2, pressed: 3, disabledSel: 4 };

/** slot[d] = button index 0..3 for grid direction d (0..3 = N E S W), from the on-screen angles of the neighbour cells. */
export function slotsFor(screenAngles) {
  let best = null;
  for (const sgn of [1, -1]) for (let r = 0; r < 4; r++) {
    const slot = [0, 1, 2, 3].map(d => RING[((sgn * d + r) % 4 + 4) % 4]);
    const cost = slot.reduce((s, b, d) => s + wrap(screenAngles[d] - ang(CENTRE[b][0], CENTRE[b][1])), 0);
    if (!best || cost < best.cost) best = { cost, slot };
  }
  return best.slot;
}

const DIRV = [[0, -1], [1, 0], [0, 1], [-1, 0]], EDGE = [1, 5, 7, 3];   // N E S W on the grid; edge midpoints in the row-major 3x3 height grid h[]
/** World height an arrow for direction `d` must be raised above the attacker's cell so it is not buried in the terrain it points at:
 *  max(0, top of the neighbour cell (its centre or its edge facing the attacker, whichever is higher) - the attacker's cell centre). 0 for a lower cell, a pit or the board edge
 *  (design choice, not ROM: the original draws these four buttons as 2D UI on the lower screen, so terrain never covers them). `m` = stage grid model (cell(), height()). */
export function arrowLift(m, x, y, d) {
  const c0 = m.cell(x, y), nb = m.cell(x + DIRV[d][0], y + DIRV[d][1]);
  if (!c0 || !nb || !c0.h || !nb.h || c0.h.length !== 9 || nb.h.length !== 9) return 0;
  const top = Math.max(m.height(nb.h[4]), m.height(nb.h[EDGE[(d + 2) % 4]]), m.height(c0.h[EDGE[d]]));
  return Math.max(0, top - m.height(c0.h[4]));
}

export class DirArrows {
  constructor(hud) { this.hud = hud; this.hits = []; this.hover = null; this.bound = null; this.shown = []; }
  /** Direction -> option (core AttackOption) of the selected unit; one option per direction. */
  optFor(g, d) { return g.opts.find(o => o.dir === d) || null; }
  active(g) { return !!(g.sel != null && this.hud.menuMode === 'target' && g.opts.length && !g.busy); }
  /** Draw the four arrowheads around unit `sel` (canvas px, k = device px per DS px). Records the hit rects (CSS px) and the shown states. */
  draw(ctx, g, proj, S, k) {
    this.hits = []; this.shown = []; this.quads?.hide();
    if (!this.active(g)) return;
    const st = this.hud.stage, v = st.views.get(g.sel); if (!v || v.dead) return;
    const p0 = v.group.position, q0 = proj(p0), dpr = window.devicePixelRatio || 1, cam = st.camera;
    // free orbit (lab "Direction arrows lab" variant C, chosen 2026-11-09): each arrow sits at the true projection of its neighbour cell direction, RADIUS DS px per unit of
    // full (untilted) step, and its art is turned by the difference between the on-screen direction and the ROM slot's own direction. At the original's four views the
    // slot and direction agree, so the rotation is ~0. Unit step length = projection of a ground step along the camera's right axis.
    const right = p0.clone().set(cam.matrixWorld.elements[0], 0, cam.matrixWorld.elements[2]).normalize(), qr = proj(p0.clone().addScaledVector(right, S * 0.3)), full = Math.hypot(qr.x - q0.x, qr.y - q0.y) || 1;
    const vec = [0, 1, 2, 3].map(d => { const q = proj(p0.clone().addScaledVector(st._world(d), S * 0.3)); return [(q.x - q0.x) / full, (q.y - q0.y) / full]; });
    const slot = slotsFor(vec.map(([x, y]) => ang(x, y)));
    const a = this.hud.atlas.lo, wpp = S * 0.3 / full;      // wpp: world units per canvas px at the attacker (the arrows are DS-pixel sized like the rest of the HUD)
    if (!this.quads) { this.quads ??= null; this.load ??= import('./dirarrows3d.js').then(m => { this.quads = new m.ArrowQuads(st.scene); }); return; }
    for (let d = 0; d < 4; d++) {
      const b = slot[d], o = this.optFor(g, d), sel = !!o && o === g.hotOpt;
      const state = !o ? DIR_STATE.disabled : sel ? DIR_STATE.selected : DIR_STATE.normal, cell = BASE[b] + state; if (!a.cells[cell]) continue;
      const cx = q0.x + vec[d][0] * RADIUS * k, cy = q0.y + vec[d][1] * RADIUS * k;   // rect centre (canvas px), for the hit rects
      const rot = ang(vec[d][0], vec[d][1]) - ang(CENTRE[b][0], CENTRE[b][1]);
      // a quad in the 3D scene at the cell position: Pokemon nearer the camera cover it and it covers those behind (dirarrows3d.js); the damage flags stay on the HUD canvas, on top
      const pos = p0.clone().addScaledVector(st._world(d), S * 0.3 * (RADIUS * k / full));
      pos.y += arrowLift(st.model, v.x, v.y, d);   // an arrow pointing up a cliff sits on the target cell's top instead of inside the block
      this.quads.set(d, pos, cam.quaternion, rot, cell, a, k * wpp);
      this.shown.push({ dir: d, slot: b, state, cell });
      if (o) this.hits.push({ dir: d, o, x: (cx - 12 * k) / dpr, y: (cy - 12 * k) / dpr, w: 24 * k / dpr, h: 24 * k / dpr });
    }
  }
  /** Assertion for e2e drivers (labs/singleplayer/e2e.js, console): while a direction is being chosen four arrowheads exist, exactly the directions with an option are enabled and exactly one is selected. Returns a list of problems. */
  verify(g) {
    const bad = [];
    if (this.shown.length !== 4) return [`${this.shown.length} arrowheads drawn, expected 4`];
    for (const a of this.shown) {
      const o = this.optFor(g, a.dir);
      if (a.state === DIR_STATE.disabled && o) bad.push(`dir ${a.dir} has a target but is grey`);
      if (a.state !== DIR_STATE.disabled && !o) bad.push(`dir ${a.dir} has none but is not grey`);
      if (a.state === DIR_STATE.selected && o !== g.hotOpt) bad.push(`dir ${a.dir} yellow but not the chosen option`);
    }
    if (g.hotOpt && this.shown.filter(a => a.state === DIR_STATE.selected).length !== 1) bad.push('chosen direction is not exactly one yellow arrowhead');
    return bad;
  }
  at(px, py) {
    let inside = this.hits.filter(h => px >= h.x && px < h.x + h.w && py >= h.y && py < h.y + h.h);
    // touch / pen (hit.js): the arrowheads are about 21 screen px wide, so a finger near one still picks the nearest within the 44 px minimum
    if (!inside.length && lastPointerType() !== 'mouse' && hitMin() > 0) { const m = hitMin(); inside = this.hits.filter(h => { const sx = Math.max(0, (m - h.w) / 2), sy = Math.max(0, (m - h.h) / 2); return px >= h.x - sx && px < h.x + h.w + sx && py >= h.y - sy && py < h.y + h.h + sy; }); }
    return inside.sort((a, b) => Math.hypot(px - a.x - a.w / 2, py - a.y - a.h / 2) - Math.hypot(px - b.x - b.w / 2, py - b.y - b.h / 2))[0] || null;
  }
  /** Pointer: hover selects the direction, a tap / click confirms it. Capture-phase listeners on the stage host so a tap on an arrow never reaches the board. */
  bind(g) {
    const host = this.hud.stage.host; if (this.bound === host) return; this.bound = host;
    const local = e => { const r = host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    host.addEventListener('pointermove', e => { const h = this.at(...local(e)); this.hover = h ? h.dir : null; if (h && g.hotOpt !== h.o) g.setHot(h.o); }, true);
    // pointerdown over an arrowhead never starts the camera orbit; pointerup must NOT be stopped (OrbitControls / the stage need it to end a drag that began elsewhere): it is only flagged so the board ignores the click
    host.addEventListener('pointerdown', e => {
      if (!this.active(g) || g.busy || !this.at(...local(e))) return;
      e.stopImmediatePropagation(); e.preventDefault(); this.downOnArrow = e.pointerId;
    }, true);
    host.addEventListener('pointerup', e => {
      const was = this.downOnArrow === e.pointerId; this.downOnArrow = null;
      const h = this.at(...local(e)); if (!h || g.busy) return;
      e.consumedByUi = true; e.preventDefault();
      if (UI.mobile) { if (was || e.pointerType === 'mouse') g.setHot(h.o); return; }   // mobile profile: a tap only selects the direction (the damage preview shows), the dock's Confirm button attacks (lowerdock.js)
      if (was || e.pointerType === 'mouse') g.act(g.attackAction(g.sel, h.o, null));
    }, true);
    addEventListener('keydown', e => {   // D-pad: Up / Down / Left / Right pick the arrowhead in that slot (before the camera pan sees the key)
      const slot = { ArrowUp: 0, ArrowDown: 1, ArrowLeft: 2, ArrowRight: 3 }[e.key]; if (slot == null || !this.active(g) || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      e.stopImmediatePropagation(); e.preventDefault();
      const s = this.shown.find(x => x.slot === slot), o = s && this.optFor(g, s.dir); if (o) g.setHot(o);
    }, true);
  }
}
