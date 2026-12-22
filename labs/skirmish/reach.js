// Move-range highlight as in the original (reach.json).
// Per cell two triangle strips textured with the 16-row stripe tile of the effect texture
// (rows [3,3,3,2,1,1,1,1] x 2 = light / mid / dark), palette effect_pal_base[14] for kind 0, polygon alpha 20/31, 60 frame cycle taken from the frame counter,
// the stripes are MAP-FIXED (cell axes, running toward -y, one tile per cell per 60 frames), not camera relative. The fragment shader below
// reproduces the strip geometry per cell (split point A, start row vA, both truncated like the integer lerp) and samples the tile rows
// nearest, like the DS.
// [OBS, not in the original] the bright outline along the range border and the 6-frame alpha fade on confirm are the lab's own (the original
// range simply disappears one board update after the confirm, no alpha ramp; no border polygons exist); both stay as options until decided (AUDIT S-33).
import * as THREE from 'three';
import { markOverlay, groundUniforms } from '../../fx/look.js';

const srgb = (r, g, b) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
// Lab-only look [OBS]: outline colour (measured), outline on/off, fade length. Everything else comes from reach.json (the ROM).
// Defaults follow the original (no outline; the range vanishes in one step fadeFrames after confirming); outline / fadeSmooth are
// the Settings options 'Range outline' / 'Range fade'.
export const REACH = { edge: srgb(110, 235, 225), outline: false, fadeSmooth: false, fadeFrames: 6 };

/** reach.json (tools/reach.py), loaded once by the stage. */
let DATA = null;
export const loadReachData = root => fetch(root + 'reach.json').then(r => r.ok ? r.json() : null).then(j => { DATA = j; return j; }).catch(() => null);
export const reachReady = () => !!DATA;

const VERT = /* glsl */`
  attribute float aY;
  varying vec2 vW; varying float vY;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xz; vY = aY;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
// uSl = frame counter mod 60; the strip geometry: split point A = lerp(+0x2000, -0x2000, sl/60) (truncating), start row
// vA = E = lerp(v0, v1, sl/60); u = distance from the cell's +y edge in cells (z = +0x2000 is the +y edge, the stripes move toward -y).
const FRAG = /* glsl */`
  uniform float uRows[16]; uniform vec3 uCol[4];
  uniform vec2 uYv; uniform vec2 uOrigin; uniform float uS; uniform float uSl; uniform float uAlpha; uniform float uBase;
  varying vec2 vW; varying float vY;
  void main() {
    float cy = dot(vW - uOrigin, uYv) / uS;
    float u = clamp(vY + 1.0 - cy, 0.0, 1.0);
    float a = 8192.0 * (60.0 - 2.0 * uSl) / 60.0; a = sign(a) * floor(abs(a));      // integer lerp truncates toward zero
    float us = (8192.0 - a) / 16384.0;
    float e = 240.0 + floor(16.0 * uSl / 60.0);
    float v = u < us ? e - (e - 240.0) * u / max(us, 1e-6) : 256.0 - (256.0 - e) * (u - us) / max(1.0 - us, 1e-6);
    int r = int(clamp(floor(v) - 240.0, 0.0, 15.0));
    gl_FragColor = vec4(uCol[int(uRows[r])], uBase * uAlpha);
    #include <colorspace_fragment>
    #include <dithering_fragment>
  }`;
const EDGE_FRAG = /* glsl */`
  uniform vec3 uEdge; uniform float uAlpha; uniform float uBase;
  varying vec2 vW; varying float vY;
  void main() {
    gl_FragColor = vec4(uEdge, uBase * uAlpha);
    #include <colorspace_fragment>
    #include <dithering_fragment>
  }`;

export class ReachMark {
  /** kind: mark kind of (0 = move range, blue). */
  constructor(stage, cells, kind = 0) {
    this.stage = stage; this.age = null;                 // age = frames since the fade started (null: not fading)
    this.ok = !!DATA; if (!DATA) { console.warn('reach.json missing: run tools/build_viewer_data.py'); this.meshes = []; return; }
    const kd = DATA.kinds[kind];
    const m = stage.model, S = m.S, key = new Set(cells.map(c => c.x + ',' + c.y));
    const pos = [], idx = [], ay = [], epos = [], eidx = [];
    const quad = (P, I, Y, y, a, b, c, d) => { const o = P.length / 3; for (const p of [a, b, c, d]) { P.push(p.x, p.y, p.z); Y.push(y); } I.push(o, o + 1, o + 2, o, o + 2, o + 3); };
    const eY = [];
    for (const c of cells) {
      const cell = m.cell(c.x, c.y); if (!cell) continue;
      const cs = m.corners(cell, S * DATA.lift / DATA.cell);   // lift 0x51E above the cell (engine units; cell = 4.0)
      quad(pos, idx, ay, c.y, cs[0], cs[1], cs[2], cs[3]);
      if (!REACH.outline) continue;
      // [OBS] outline: a thin band along every side whose neighbour is not in the range (cs order: -x-y, +x-y, +x+y, -x+y)
      const sides = [[0, -1, 0, 1], [1, 0, 1, 2], [0, 1, 2, 3], [-1, 0, 3, 0]];
      sides.forEach(([dx, dy, i, j]) => {
        if (key.has((c.x + dx) + ',' + (c.y + dy))) return;
        const a = cs[i], b = cs[j], ctr = m.center(c.x, c.y, S * 0.075);
        const inA = a.clone().lerp(ctr, 0.09).setY(a.y + S * 0.005), inB = b.clone().lerp(ctr, 0.09).setY(b.y + S * 0.005);
        quad(epos, eidx, eY, 0, a.clone().setY(a.y + S * 0.005), b.clone().setY(b.y + S * 0.005), inB, inA);
      });
    }
    const col = new Array(4).fill(0).map((_, i) => { const c = kd.colors[i]; return srgb(c[0], c[1], c[2]); });
    const rows = kd.rows.slice(0, 16);
    const mk = (P, I, Y, frag, base) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aY', new THREE.Float32BufferAttribute(Y, 1)); g.setIndex(I);
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,   // depth-tested: map objects and walls in front hide it, like Pokemon
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        uniforms: { uRows: { value: rows }, uCol: { value: col }, uEdge: { value: REACH.edge }, uYv: { value: new THREE.Vector2(m.yv.x, m.yv.z).normalize() },
          uOrigin: { value: new THREE.Vector2(m.origin.x, m.origin.z) }, uS: { value: S }, uSl: { value: 0 }, uAlpha: { value: 1 }, uBase: { value: base } } });
      const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 8; markOverlay(mesh); stage.fxGroup.add(mesh); return mesh;
    };
    this.alpha = DATA.alpha / DATA.alpha_max;            // polygon alpha 20 of 31
    this.fill = mk(pos, idx, ay, FRAG, this.alpha);
    this.edge = epos.length ? mk(epos, eidx, eY, EDGE_FRAG, 1) : null;
    this.edge && (this.edge.renderOrder = this.fill.renderOrder + 0.01);   // just after the fill, still before the units (ground marks < 1)
  }
  get meshes() { return !this.ok ? [] : this.edge ? [this.fill, this.edge] : [this.fill]; }
  /** now in ms; `dir` (camera ground vector) is unused: the stripes are map-fixed. Returns false when finished (fade done). */
  update(now, dir, dt60) {
    if (this.age !== null) { this.age += dt60; if (this.age >= REACH.fadeFrames) return false; }
    const a = this.age === null || !REACH.fadeSmooth ? 1 : 1 - this.age / REACH.fadeFrames, sl = Math.floor(now / 1000 * 60) % DATA.cycle;   // free-running 60 Hz counter [G: the original's counter is global]
    const ga = groundUniforms.uGroundAlpha.value, comp = ga > 0 ? 1 / Math.max(0.05, ga) : 1;   // the ground-marks fade (default 0.5) is compensated: the original range is nearly opaque
    for (const m of this.meshes) { const u = m.material.uniforms; u.uBase.value = Math.min(4, (m === this.fill ? this.alpha : 1) * comp); u.uSl.value = sl; u.uAlpha.value = a; }
    return true;
  }
  fade() { if (this.age === null) this.age = 0; }
  dispose() { for (const m of this.meshes) { this.stage.fxGroup.remove(m); m.geometry.dispose(); m.material.dispose(); } }
}
