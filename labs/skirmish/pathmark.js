// Path preview while choosing a destination: yellow chevron dashes along the planned path and
// four corner brackets on the destination tile, both pulsing yellow <-> orange (the cursor's 64-frame colour cycle). They are ground
// decals in the original, so they are ground marks here too (drawn before the units, faded by Look's ground-mark alpha, hidden with
// the board UI). The original's decal art is not in the 2D atlases, so the shapes are drawn procedurally [G]; colours are sampled
// from the captures: yellow (255,226,0), orange (247,134,48).
import * as THREE from 'three';
import { markOverlay, groundUniforms } from '../../fx/look.js';

const srgb = (r, g, b) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
export const PATHFX = { yellow: srgb(255, 226, 0), orange: srgb(247, 134, 48), cycleFrames: 64 };

const VERT = /* glsl */`void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`;
const FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uBase;
  void main() {
    gl_FragColor = vec4(uColor, uBase);
    #include <colorspace_fragment>
    #include <dithering_fragment>
  }`;

// four L-shaped corner brackets inside a cell (cell = {cs: lifted corners}), in cell units
function brackets(P, I, quad, pt, dc) {
  const o = 0.43, l = 0.22, t = 0.075;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    quad(P, I, pt(dc, sx * o, sy * o), pt(dc, sx * (o - l), sy * o), pt(dc, sx * (o - l), sy * (o - t)), pt(dc, sx * o, sy * (o - t)));
    quad(P, I, pt(dc, sx * o, sy * o), pt(dc, sx * o, sy * (o - l)), pt(dc, sx * (o - t), sy * (o - l)), pt(dc, sx * (o - t), sy * o));
  }
}
const quadInto = (P, I, a, b, c, d) => { const o = P.length / 3; for (const p of [a, b, c, d]) P.push(p.x, p.y, p.z); I.push(o, o + 1, o + 2, o, o + 2, o + 3); };
// point inside a cell at (u, v) in -0.5..0.5 along the cell's x / y axes, on the (possibly sloped) cell surface
const cellPt = (cell, u, v) => { const cs = cell.cs, a = cs[0].clone().lerp(cs[1], u + 0.5), b = cs[3].clone().lerp(cs[2], u + 0.5); return a.lerp(b, v + 0.5); };
function mesh(stage, P, I, order) {
  if (!P.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I);
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color() }, uBase: { value: 1 } } });
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = order; markOverlay(m); stage.fxGroup.add(m); return m;
}
// 0 yellow .. 1 orange .. 0 over the cursor's 64-frame cycle
const pulse = now => 0.5 - 0.5 * Math.cos((now / 1000 * 60) % PATHFX.cycleFrames / PATHFX.cycleFrames * Math.PI * 2);
// the ground-mark fade (default 0.5) is compensated: the original is opaque
const groundComp = () => { const ga = groundUniforms.uGroundAlpha.value; return ga > 0 ? Math.min(4, 1 / Math.max(0.05, ga)) : 1; };

/** Board cursor: the yellow corner brackets on the tile under the pointer ("yellow corner brackets mark the cursor
 *  tile"). Same procedural shape as the destination brackets [G: the decal art / code is not found yet,]. */
export class CellCursor {
  constructor(stage) { this.stage = stage; this.m = null; }
  set(c) {
    this.dispose();
    const cell = c && this.stage.model?.cell(c.x, c.y); if (!cell) return;
    const P = [], I = [];
    brackets(P, I, quadInto, cellPt, { cs: this.stage.model.corners(cell, this.stage.model.S * 0.085) });
    this.m = mesh(this.stage, P, I, 8.8);
  }
  update(hidden) {
    if (!this.m) return;
    this.m.visible = !hidden;
    this.m.material.uniforms.uColor.value.copy(PATHFX.yellow);   // the captures show the cursor's brackets yellow (no pulse recorded)
    this.m.material.uniforms.uBase.value = groundComp();
  }
  dispose() { if (this.m) { this.stage.fxGroup.remove(this.m); this.m.geometry.dispose(); this.m.material.dispose(); this.m = null; } }
}

export class PathMark {
  /** path: [{x,y}...] from the unit's cell to the destination (the destination is the last entry). */
  constructor(stage, path) {
    this.stage = stage;
    const m = stage.model, S = m.S;
    const lift = S * 0.085;
    // point inside a cell at (u, v) in -0.5..0.5 along the cell's x / y axes, on the (possibly sloped) cell surface
    const pt = (cell, u, v) => {
      const cs = cell.cs, a = cs[0].clone().lerp(cs[1], u + 0.5), b = cs[3].clone().lerp(cs[2], u + 0.5);
      return a.lerp(b, v + 0.5);
    };
    const P1 = [], I1 = [], P2 = [], I2 = [];
    const quad = (P, I, a, b, c, d) => { const o = P.length / 3; for (const p of [a, b, c, d]) P.push(p.x, p.y, p.z); I.push(o, o + 1, o + 2, o, o + 2, o + 3); };
    const cellOf = c => { const cell = m.cell(c.x, c.y); return cell && { cs: m.corners(cell, lift) }; };
    // chevron ">" pointing along (dx, dy), arm thickness t, half-height h, depth d, in cell units
    const chevron = (c, dx, dy) => {
      const cell = cellOf(c); if (!cell) return;
      const px = -dy, py = dx;                                  // perpendicular
      const at = (f, s) => pt(cell, dx * f + px * s, dy * f + py * s);
      const h = 0.2, d = 0.15, t = 0.075;
      for (const sg of [-1, 1]) {                               // the two arms: from the tip back to the shoulder
        quad(P1, I1, at(d, 0), at(d - t * 1.5, 0), at(-d - t * 1.5, sg * h * 1.6), at(-d, sg * h * 1.6));
      }
    };
    for (let i = 1; i < path.length - 1; i++) {
      const o = path[i + 1];                                      // each dash points along the step leaving its tile
      chevron(path[i], o.x - path[i].x, o.y - path[i].y);
    }
    // destination: four corner brackets (L shapes)
    const dc = cellOf(path[path.length - 1]);
    if (dc) brackets(P2, I2, quad, pt, dc);
    this.chev = mesh(stage, P1, I1, 8.6); this.brk = mesh(stage, P2, I2, 8.7);
  }
  update(now) {
    const k = pulse(now), comp = groundComp();
    if (this.chev) { this.chev.material.uniforms.uColor.value.copy(PATHFX.yellow).lerp(PATHFX.orange, k); this.chev.material.uniforms.uBase.value = comp; }
    if (this.brk) { this.brk.material.uniforms.uColor.value.copy(PATHFX.orange).lerp(PATHFX.yellow, k); this.brk.material.uniforms.uBase.value = comp; }
  }
  dispose() {
    for (const m of [this.chev, this.brk]) if (m) { this.stage.fxGroup.remove(m); m.geometry.dispose(); m.material.dispose(); }
  }
}
