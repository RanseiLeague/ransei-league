// Board warlord figure: the attack announcement's 2D still (stl_busho_b, 56x72, 1:1, unmirrored) slides in
// from the right over 16 frames (x0 + 56 * (16 - c) / 16, c = 2..16 step 2 per 2 frames) ~22 frames after the attack is confirmed; the bubble is
// anchored to it (x + 4, y - 20) and both vanish together (22 + 16 + 89 = 127 frames). Palette index 1 (pure green in the PNG) is pulsed with the
// ROM's triangle formulas (5-bit channels, t = 0..10..0, one step per 2 frames): player kingdom (3 + t*4/10, 15 + t*9/10, 22 + t*6/10),
// enemy (23 + t*8/10, 6 + t*9/10, 6 + t*6/10). No other pixel is touched.
// Adaptations [user-decided 2026-11-08]: every unit gets a figure (its drafted warlord, else a deterministic portrait from the draft's pool), both
// sides, anchored beside the unit and following it (free camera), pixelated integer scale. [G]: the figure's offset from the unit
// (ROM: top-left = unit anchor + (-6, +4) with an anchor not traced for the lab's projection; here the figure's right edge sits 6 px left of the
// unit centre and its vertical middle on the unit).
import * as THREE from 'three';
import { chooseSide } from './figureside.js';
import { chooseSpot } from './figurespot.js';
import { WarlordBook } from '../shared/warlords.js';
import { FigureQuad } from './warlordfig3d.js';
const FRAME = 1000 / 60, W = 56, H = 72;
const fetchImg = async u => { try { const r = await fetch(u); return r.ok ? await createImageBitmap(await r.blob()) : null; } catch { return null; } };
const c8 = c5 => (c5 << 3) | (c5 >> 2);
const PULSE = {   // [base, gain-numerator] per 5-bit channel, divided by 10
  own: [[3, 4], [15, 9], [22, 6]], enemy: [[23, 8], [6, 9], [6, 6]],
};

export class WarlordFigure {
  constructor(stage) {
    this.stage = stage; this.enabled = true; this.scene = true; this.side = null; this.imgs = new Map(); this.cache = new Map(); this.cur = null;
    this.el = document.createElement('canvas');
    this.el.style.cssText = 'position:fixed;z-index:4;pointer-events:none;image-rendering:pixelated;display:none';
    document.body.appendChild(this.el);
  }
  /** Portrait for a unit: its warlord, else deterministic from the draft's pool (every warlord row) by species / id. Returns the Warlord id or -1. */
  portraitOf(u, book) {
    if (u.warlord >= 0) return book?.artId ? book.artId(u.warlord) : u.warlord;   // the warrior's current form (rank II / III art, WarlordBook.artId)
    const n = book?.rows?.length || 0; return n ? (u.species * 31 + u.id * 7) % n : -1;
  }
  async image(warlord) {
    const cut = this.stage.cutin; if (!(await cut.load())) return null;
    const mp = cut.data.stills.mapping; const rec = mp.busho_record?.[warlord] ?? (mp.busho_portrait[warlord] == null ? null : WarlordBook.bustRecord(mp.busho_portrait[warlord])); if (rec == null) return null;   // busho_record = the ROM loader's record (portrait 100 -> 079)
    const k = 'b' + rec; if (!this.imgs.has(k)) this.imgs.set(k, fetchImg(`${this.stage.root}stills/stl_busho_b/${String(rec).padStart(3, '0')}.png`));
    return this.imgs.get(k);
  }
  /** The still with pure-green pixels replaced by the pulse colour for step t (0..10); cached per (image, class, t). */
  frame(img, own, t) {
    const key = img, m = this.cache.get(key) || new Map(); this.cache.set(key, m);
    const id = (own ? 1 : 0) + t * 2; if (m.has(id)) return m.get(id);
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, cv.width, cv.height), a = d.data, P = PULSE[own ? 'own' : 'enemy'];
    const col = P.map(([b, n]) => c8(b + Math.floor(t * n / 10)));
    for (let i = 0; i < a.length; i += 4) if (a[i + 3] && a[i] === 0 && a[i + 1] === 255 && a[i + 2] === 0) { a[i] = col[0]; a[i + 1] = col[1]; a[i + 2] = col[2]; }
    g.putImageData(d, 0, 0); m.set(id, cv); return cv;
  }
  /** DS-pixel scale in CSS px (an integer number of device pixels). */
  scale() {
    const st = this.stage, dpr = window.devicePixelRatio || 1, r = st.host.getBoundingClientRect();
    return Math.max(1, Math.round(r.height * dpr / 192 * 0.4)) / dpr;
  }
  /** Side of the unit the figure stands on (-1 left, +1 right on screen) and its screen geometry. Scene mode rule: preferred side = the one
   *  BEHIND the unit's facing (a unit facing screen-left gets the figure on its right; default left, the ROM's side); the other side when the preferred one is off screen
   *  or its ground cell is a wall (higher than the unit's cell by half a cell, or missing). The chosen side is kept until it becomes invalid (no flicker). */
  /** SPOT RULE (user 2026-11-16, replaces the 'beside the unit on screen' placement while a free cell exists): the figure stands on a real UNOCCUPIED cell near its Pokemon: the nearest cell (radius 1..4)
   *  that holds no unit, is not an attack target / the cell in front of the attacker / the landing cell (`avoid`), exists on the board and is not a wall to the figure (not higher than the unit's cell by half a cell),
   *  preferring cells BEHIND the attacker (farther from the camera = higher on screen) and away from the targets. No such cell: null (the old floating side placement). Chosen once per announcement. */
  spotFor(unit, avoid) {
    const st = this.stage, m = st.model, S = m?.S; if (!m) return null;
    const occ = new Set(); for (const [, w] of st.views) if (!w.dead) occ.add(w.x + ',' + w.y);
    const v0 = st.views.get(unit.id), av = avoid || [];
    return chooseSpot({ ux: v0 ? v0.x : unit.x, uy: v0 ? v0.y : unit.y, cell: (x, y) => m.cell(x, y), occ, bad: new Set(av.map(a => a.x + ',' + a.y)), wall: 0.5 * S / m.k,
      screenY: (x, y) => st.screenOf(x, y).y, near: (x, y) => av.reduce((d, a) => Math.min(d, Math.abs(a.x - x) + Math.abs(a.y - y)), 99) });
  }
  /** Geometry of the figure standing on its spot: feet on the cell's ground, bottom edge of the 56 x 72 still at the feet, CSS-px top-left for the bubble anchor. */
  spotGeom(c, r, k, v) {
    const st = this.stage, cam = st.camera, S = st.model.S, feet = st.model.standUnit(c.spot.x, c.spot.y), a = feet.clone().setY(feet.y + S * 0.5);
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).setY(0).normalize(), q0 = a.clone().project(cam), qr = a.clone().addScaledVector(right, S * 0.3).project(cam);
    const wpp = S * 0.3 / (Math.hypot((qr.x - q0.x) * r.width / 2, (qr.y - q0.y) * r.height / 2) || 1), f0 = feet.clone().project(cam);
    const fx = r.left + (f0.x + 1) / 2 * r.width, fy = r.top + (1 - f0.y) / 2 * r.height;
    return { v, a, right, wpp, side: 0, gap: 0, spot: true, k, cx: fx + this.cur.slide * W * k, x: fx + this.cur.slide * W * k - W * k / 2, y: fy - H * k, ux: fx, uy: fy - H * k / 2 };
  }
  geom() {
    const c = this.cur, st = this.stage, v = st.views.get(c.unit.id), r = st.host.getBoundingClientRect(), k = c.k;
    if (this.scene && v && c.spot) return this.spotGeom(c, r, k, v);
    const p = st.screenOf(v ? v.x : c.unit.x, v ? v.y : c.unit.y), g = { ux: r.left + p.x, uy: r.top + p.y, v, wpp: 0, right: null, gap: 6 };
    if (!this.scene || !v) { g.side = -1; g.gap = 6; g.cx = g.ux - (W / 2 + 6) * k + c.slide * W * k; return this.fin(g, r, k); }
    const cam = st.camera, S = st.model.S, a = v.sprite.getWorldPosition(new THREE.Vector3());
    g.right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).setY(0).normalize();
    const qr = a.clone().addScaledVector(g.right, S * 0.3).project(cam), q0 = a.clone().project(cam);
    g.wpp = S * 0.3 / (Math.hypot((qr.x - q0.x) * r.width / 2, (qr.y - q0.y) * r.height / 2) || 1);   // world units per CSS px at the unit
    // clearance: the unit's own sprite half width on screen (never overlap it), at least the ROM's 6 px
    const bb = new THREE.Box3().setFromObject(v.sprite); let lo = 1e9, hi = -1e9;
    for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) { const d = new THREE.Vector3(x, y, z).sub(a).dot(g.right); lo = Math.min(lo, d); hi = Math.max(hi, d); }
    g.gap = Math.max(6, Math.max(hi, -lo) / g.wpp / k);
    const fx = st._world(v.facing).dot(g.right), pref = fx < -0.05 ? 1 : -1, ok = sd => this.sideOk(g, sd, r, k, a, v);
    const side = chooseSide(this.cur.unit === this.sideUnit ? this.side : null, pref, ok);
    this.side = side; this.sideUnit = this.cur.unit; g.side = side; g.cx = g.ux + (side * (W / 2 + g.gap) + c.slide * W) * k;
    return this.fin(g, r, k);
  }
  fin(g, r, k) { g.x = g.cx - W * k / 2; g.y = g.uy - H * k / 2; g.k = k; return g; }
  sideOk(g, side, r, k, a, v) {
    const cx = g.ux + side * (W / 2 + g.gap) * k;                      // rest position (slide 0)
    if (cx - W * k / 2 < r.left || cx + W * k / 2 > r.right) return false;   // off screen
    const m = this.stage.model, d = a.clone().addScaledVector(g.right, side * (W / 2 + g.gap) * k * g.wpp).sub(m.origin), S = m.S;
    const cell = m.cell(Math.floor(d.dot(m.xv) / S), Math.floor(d.dot(m.yv) / S)), own = m.cell(v.x, v.y);
    return !!cell && !!own && cell.top - own.top < 0.5 * S / m.k;    // a cell taller than the unit's by half a cell is a wall to the figure
  }
  /** Top-left of the figure (CSS px) for the current slide offset, following the unit. */
  pos() { const c = this.cur; if (!c) return null; const g = this.geom(); return { x: g.x, y: g.y, k: g.k }; }
  /** Anchor for the bubble (DS-pixel units of scale k): the figure's top-left, in CSS px. */
  anchor() { const p = this.pos(); return p && this.cur.visible ? { ...p, W: this.stage.host.getBoundingClientRect() } : null; }
  /** Per frame (stage.update, before the render): scene mode sets the quad, 2D mode / hidden hides it. */
  sync() {
    const c = this.cur, q = this.quad;
    if (!c || !this.scene || this.hidden() || !c.visible) { q?.hide(); return; }
    const st = this.stage, g = this.geom(), t10 = Math.floor((performance.now() - c.t0) / (2 * FRAME) / st.timeScale) % 20, t = t10 > 10 ? 20 - t10 : t10;
    if (!g.v) { q?.hide(); return; }
    if (g.spot) {   // standing on a real cell: billboard anchored at body height above the cell's feet (same flat-depth system as a unit sprite), bottom of the still at the feet
      const S = st.model.S, kw = c.k * g.wpp; this.quad ??= new FigureQuad(st.scene);
      this.quad.set(g.a, st.camera.quaternion, c.slide * W * kw, H * kw / 2 - S * 0.5, W * kw, H * kw, this.frame(c.img, c.own, t)); return;
    }
    const cam = st.camera, up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1), a = g.v.sprite.getWorldPosition(new THREE.Vector3());
    const body = st.model.center(c.unit.x, c.unit.y, st.model.S * 0.5).sub(a), kw = c.k * g.wpp;
    const anchor = a.clone().addScaledVector(g.right, g.side * (W / 2 + g.gap) * kw);
    this.quad ??= new FigureQuad(st.scene);
    this.quad.set(anchor, cam.quaternion, c.slide * W * kw + body.dot(g.right), body.dot(up), W * kw, H * kw, this.frame(c.img, c.own, t));
  }
  hidden() { return this.stage.look && this.stage.look.showOverlay === false; }
  draw = () => {
    const c = this.cur; if (!c) return;
    const p = this.pos(), t10 = Math.floor((performance.now() - c.t0) / (2 * FRAME) / this.stage.timeScale) % 20, t = t10 > 10 ? 20 - t10 : t10;
    if (this.scene || this.hidden() || !c.visible) this.el.style.display = 'none';
    else {
      const f = this.frame(c.img, c.own, t), e = this.el, dpr = window.devicePixelRatio || 1;
      if (e.width !== W * c.k * dpr) { e.width = Math.round(W * c.k * dpr); e.height = Math.round(H * c.k * dpr); e.style.width = W * c.k + 'px'; e.style.height = H * c.k + 'px'; }
      const g = e.getContext('2d'); g.imageSmoothingEnabled = false; g.clearRect(0, 0, e.width, e.height); g.drawImage(f, 0, 0, e.width, e.height);
      e.style.left = Math.round(p.x) + 'px'; e.style.top = Math.round(p.y) + 'px'; e.style.display = 'block';
    }
    this.raf = requestAnimationFrame(this.draw);
  };
  /** Wait 22 frames, slide in over 16 (steps of 2 per 2 frames). Resolves true when the figure is up (false: disabled / no art: nothing shown). */
  async enter(unit, warlord, own, avoid = []) {
    const st = this.stage; this.exit();
    const img = this.enabled ? await this.image(warlord) : null;
    await st.tween(22 * FRAME, () => {});
    if (!img) return false;
    this.cur = { unit, img, own, k: this.scale(), slide: 1, visible: true, t0: performance.now(), spot: this.scene ? this.spotFor(unit, avoid) : null };
    cancelAnimationFrame(this.raf); this.draw();
    await st.tween(16 * FRAME, t => { const c = 16 - 2 * Math.min(8, 1 + Math.floor(t * 8)); if (this.cur) this.cur.slide = Math.max(0, c) / 16; });
    if (this.cur) this.cur.slide = 0;
    return true;
  }
  exit() { cancelAnimationFrame(this.raf); this.cur = null; this.side = null; this.quad?.hide(); this.el.style.display = 'none'; }
}
