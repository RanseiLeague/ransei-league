// Units sink into liquid cells (water, lava, poison swamp, swamp). DESIGN CHOICE, NOT ROM (user decision 2026-11-23, docs/formats/liquid_cells.md):
// the ROM draws a unit on a liquid cell exactly like on ground (it stands on the surface). The port's default is to SINK; Settings 'Liquid cells: Sink /
// Surface (ROM)' restores the ROM look. Sprite texels are never changed: the quad moves down and a world-height clip plane (a mask) hides the part under
// the surface. The ripple ring, bubbles, heat glow and embers are code-drawn tinted shapes [placeholders: no ROM effect scene is attached to liquid, so
// nothing to reuse faithfully]. Used by the real battle (labs/skirmish/stage.js) and the Cell Effects Lab 'Standing on liquid' panel (labs/cells/liquid.js).
import * as THREE from 'three';

import { LIQUID_KIND, SINK_FRAC, liquidKind, sinkFraction } from './liquidrule.js';
export { LIQUID_KIND, SINK_FRAC, liquidKind, sinkFraction };
export const TINT = { water: 0x6fc8ff, lava: 0xff7a2a, poison: 0xb04cff, swamp: 0x7ccf5a };
export const EASE_S = 0.09;   // time constant of the sink offset (about 0.3 s to settle)
/** Cell (x, y) under a world point of a GridModel (null outside the board). */
export function cellUnder(model, p) {
  const dx = p.x - model.origin.x, dy = p.y - model.origin.y, dz = p.z - model.origin.z;
  const a = (dx * model.xv.x + dy * model.xv.y + dz * model.xv.z) / model.S, b = (dx * model.yv.x + dy * model.yv.y + dz * model.yv.z) / model.S;
  const x = Math.floor(a), y = Math.floor(b);
  return model.cell(x, y) ? { x, y } : null;
}
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.5, 'rgba(255,255,255,0.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace; return glowTex;
}

/** One unit's liquid state: eased sink amount, the clip mask, the surface effects. Call update() every frame, subtract the returned world height from the
 *  sprite's y (after placeSprite). `rec` = a Look unit (fx/look.js makeUnit), `parent` = group the effects go into. */
export class UnitLiquid {
  constructor(rec, parent, S) {
    Object.assign(this, { rec, parent, S, amt: 0, kind: null, surf: 0, at: null, last: null, fx: null, plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), clipOn: false });
  }
  _clip(on) {
    if (on === this.clipOn) return; this.clipOn = on;
    const pl = on ? [this.plane] : [], r = this.rec;
    for (const m of [r.ds, r.mod, r.silhouette?.material]) if (m) { m.clippingPlanes = pl; m.needsUpdate = true; }
  }
  _build(kind) {
    this._drop(); if (!kind) return; const S = this.S, tint = TINT[kind], g = new THREE.Group(); g.name = 'liquidFx';
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.58, 40), new THREE.MeshBasicMaterial({ color: tint, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; g.add(ring); const fx = { g, ring, glow: null, parts: [] };
    if (kind === 'lava') {   // heat glow + embers
      fx.glow = new THREE.Mesh(new THREE.CircleGeometry(S * 0.55, 32), new THREE.MeshBasicMaterial({ map: glowTexture(), color: tint, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
      fx.glow.rotation.x = -Math.PI / 2; g.add(fx.glow);
    }
    if (kind !== 'water') for (let i = 0; i < 4; i++) {   // poison / swamp bubbles, lava embers
      const b = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: kind === 'lava' ? 0xffb060 : tint, transparent: true, depthWrite: false, blending: kind === 'lava' ? THREE.AdditiveBlending : THREE.NormalBlending }));
      b.userData = { ph: i / 4, dx: (i - 1.5) * S * 0.14 }; g.add(b); fx.parts.push(b);
    }
    this.parent.add(g); this.fx = fx; this.fxKind = kind;
  }
  _drop() { if (!this.fx) return; this.parent.remove(this.fx.g); this.fx.g.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); this.fx = null; this.fxKind = null; }
  /** model: GridModel; pos: world position of the unit's stand point (group position); unit { hover }; mode 'sink' | 'surface'; nowMs. Returns the world height to lower the sprite by. */
  update(model, pos, unit, mode, nowMs) {
    const c = cellUnder(model, pos), kind = c ? liquidKind(model.cell(c.x, c.y).terrain) : null, frac = sinkFraction(kind, unit, mode);
    if (kind && c) { this.kind = kind; this.at = model.stand(c.x, c.y); this.surf = this.at.y; this.plane.constant = -this.surf; }   // the surface of the liquid cell last entered
    const first = this.last == null, dt = first ? 0 : Math.min(0.1, Math.max(0, (nowMs - this.last) / 1000)); this.last = nowMs;
    this.amt += (frac - this.amt) * (first ? 1 : 1 - Math.exp(-dt / EASE_S));   // a unit that starts on liquid is already sunk
    if (Math.abs(this.amt - frac) < 1e-3) this.amt = frac;
    const sunk = this.amt > 1e-3, h = this.amt * this.rec.sprite.scale.y;
    this._clip(sunk && !!this.at);
    if (this.rec.blob) this.rec.blob.fade = sunk ? 0 : 1;                        // no shadow on liquid
    if (this.rec.caster) this.rec.caster.mesh.visible = !sunk;
    if (sunk && this.kind !== this.fxKind) this._build(this.kind);
    if (!sunk) { this._drop(); return 0; }
    const fx = this.fx, S = this.S, k = Math.min(1, this.amt / (SINK_FRAC[this.kind] || 1)), t = (nowMs / 1400 + (this.at.x + this.at.z) * 0.013) % 1;
    fx.g.position.set(this.at.x, this.surf, this.at.z);
    fx.ring.position.y = 0.6; fx.ring.scale.setScalar(S * (0.35 + 0.65 * t)); fx.ring.material.opacity = 0.75 * (1 - t) * k;
    if (fx.glow) { fx.glow.position.y = 0.4; fx.glow.material.opacity = (0.55 + 0.2 * Math.sin(nowMs / 300)) * k; }
    for (const b of fx.parts) {
      const u = (nowMs / 1600 + b.userData.ph) % 1;
      b.position.set(b.userData.dx, u * S * 0.35, Math.sin(u * 9 + b.userData.ph * 6) * S * 0.05); b.scale.setScalar(S * (this.kind === 'lava' ? 0.04 : 0.07) * (1 - u * 0.5)); b.material.opacity = (1 - u) * k;
    }
    return h;
  }
  dispose() { this._clip(false); this._drop(); }
}
