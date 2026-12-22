// Battlefield animations (water, lava, waterfalls...): plays the SRT texture tracks of a map's anim.json
// (built from the player's ROM by tools/mapanims.py / builder, never shipped) on the loaded OBJ/MTL mesh.
//
// How it works: the NDS animates the *texture matrix* of a material (scale, rotation, translation, 1.0 == one whole
// texture). We write the same matrix into `texture.matrix` of that material's map, which three.js feeds to every
// shader that samples `vMapUv` - the stock materials of the viewer and skirmish as well as the Look pixel-filter
// shaders. Nothing is resampled: the track is evaluated at the frames the game's 30 Hz map tick reaches (even frames, mapschedule.js), the translation
// is snapped to the DS texcoord precision (1/16 texel) and the texture's own filter mode (nearest / sharp-bilinear /
// smooth) decides how that is shown. Wrap modes follow the material's texture-parameter repeat/flip flags.
//
// Bind right after loadMesh(), before prepareMaterials(): the later material variants share these texture objects.
import * as THREE from 'three';
import { frameAtTick, tickAt, FLOOR_SPEEDS } from './mapschedule.js';

/** Playback speed of every map animation (1 = the ROM's 30 Hz scene tick; 0.5 = the 'Slow' floor-effects comfort option, design choice, not ROM).
 *  The clocks below accumulate scaled time, so changing it never makes an animation jump. */
let speed = 1;
/** Floor effects pace: FIXED to 'slow' (0.5, design choice not ROM; the Settings > Display toggle was removed 2026-12-21; a stored 'skirmish.opt-floorfx' is ignored). Re-applies it to every map animation. */
export const FLOOR_EFFECTS_PACE = 'slow';
export function syncMapAnimSpeed() { speed = FLOOR_SPEEDS[FLOOR_EFFECTS_PACE] ?? 1; return speed; }
syncMapAnimSpeed();
export const setMapAnimSpeed = k => { speed = k > 0 ? k : 1; };
export const getMapAnimSpeed = () => speed;
/** Advance a scaled clock {t, last} to wall time `now` (a long gap, e.g. a hidden tab, counts as one frame). */
function advance(c, now) { const dt = c.last == null ? 0 : Math.min(Math.max(now - c.last, 0), 250); c.last = now; c.t += dt * speed; return c.t; }

const FIXED = 4096;                 // 20.12 fixed point: 1.0
const SNAP = 16;                    // DS texcoords carry 4 fractional bits (texel units)

/** Value of one track at integer frame f. Scale / translation -> number, rotation -> [sin, cos]. Mirrors tools/mapanims.sample(). */
export function sampleTrack(t, f, rot = false) {
  if (!t) return rot ? [0, 1] : 0;
  if (t.c !== undefined) return rot ? [t.c[0] / FIXED, t.c[1] / FIXED] : t.c / FIXED;
  const { step, last, v } = t, sh = Math.log2(step), w = rot ? 2 : 1, n = Math.floor(v.length / w);
  let i, fr = 0;
  if (f >= last) i = (last >> sh) + (f - last);
  else { i = f >> sh; fr = (f & (step - 1)) / step; }
  const at = (j, k) => v[Math.min(Math.max(j, 0), n - 1) * w + k];
  const get = k => at(i, k) + (fr ? (at(i + 1, k) - at(i, k)) * fr : 0);
  return rot ? [get(0) / FIXED, get(1) / FIXED] : get(0) / FIXED;
}

/** Texture matrix (row-major 3x3 as [a, b, tx, c, d, ty], in three.js uv space with v up) for one material at frame f.
 *  Every map and prop NSBMD has texMtxMode 3 (XSI), built by one of 8 matrix builders chosen by the
 *  scale-one / rot-zero / trans-zero flags (general, translation-only, ...) and sent as MTX_MODE 3 +
 *  MTX_LOAD_4x4. In DS texel space (t down): S' = S - tS*W, T' = T + tT*H for a pure scroll; in uv space with v up
 *  (v = 1 - t, as our OBJ export flips v) the whole thing is  p' = Scale * R(-rot) * (p - trans), pivot at uv (0, 0). */
export function materialMatrix(m, f) {
  const sx = sampleTrack(m.scaleS, f), sy = sampleTrack(m.scaleT, f);
  const [sn, cs] = sampleTrack(m.rot, f, true);
  const w = m.w || 32, h = m.h || 32;
  const snap = (x, size) => Math.round(x * size * SNAP) / (size * SNAP);
  const tx = snap(sampleTrack(m.transS, f), w), ty = snap(sampleTrack(m.transT, f), h);
  // XSI rows: s' = sS (cos (s - tS) + sin (v - tT)),  v' = sT (-sin (s - tS) + cos (v - tT))
  const a = sx * cs, b = sx * sn, c = -sy * sn, d = sy * cs;
  return [a, b, -(a * tx + b * ty), c, d, -(c * tx + d * ty)];
}

function wrapMode(repeat, flip) { return repeat ? (flip ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping) : THREE.ClampToEdgeWrapping; }

export class MapAnim {
  /** @param root loaded OBJ group (materials from the MTL, named like anim.materials keys) @param doc parsed anim.json */
  constructor(root, doc) {
    this.doc = doc; this.frames = doc.frames; this.fps = doc.fps || 60; this.loop = doc.loop !== false;
    this.enabled = true; this.frame = 0; this.clock = { t: 0, last: null };
    this.items = [];                  // { m: track doc, tex }
    const seen = new Set();
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const mat of [o.material].flat()) {
        const m = doc.materials[mat.name];
        if (!m || !mat.map || seen.has(mat)) continue;
        seen.add(mat);
        const tex = mat.map;
        if (m.wrap) { tex.wrapS = wrapMode(m.wrap[0], m.wrap[2]); tex.wrapT = wrapMode(m.wrap[1], m.wrap[3]); if (tex.image) tex.needsUpdate = true; }
        tex.matrixAutoUpdate = false;
        this.items.push({ m, tex });
      }
    });
    this.apply(0);
  }

  get count() { return this.items.length; }

  /** Frame shown after `ms` of scaled animation time: the ROM's schedule (mapschedule.js): one update per 30 Hz tick, step 2, wrap past numFrames. */
  frameAt(ms) { return frameAtTick(tickAt(ms), this.frames, this.loop); }

  apply(f) {
    this.frame = f;
    for (const { m, tex } of this.items) {
      if (!this.enabled) tex.matrix.identity();
      else { const [a, b, tx, c, d, ty] = materialMatrix(m, f); tex.matrix.set(a, b, tx, c, d, ty, 0, 0, 1); }
    }
  }

  setEnabled(on) { this.enabled = !!on; this.apply(this.frame); }

  /** Call once per rendered frame. Returns true when the texture matrices changed. */
  update(nowMs = performance.now()) {
    const f = this.enabled ? this.frameAt(advance(this.clock, nowMs)) : 0;
    if (f === this.frame && this.enabled) return false;
    this.apply(f); return true;
  }
}

/** Attach the animation of `entry` (index.json map entry with an `anim` path) to a freshly loaded mesh. Never throws. */
export async function attachMapAnim(dataRoot, entry, root) {
  if (!entry.anim) return null;
  try {
    const r = await fetch(dataRoot + entry.anim);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const a = new MapAnim(root, await r.json());
    root.userData.mapAnim = a;
    return a;
  } catch (e) { console.warn('map animation unavailable:', e.message); return null; }
}

/** Joint animation of a battle map (BCA0; only MAP34_02): joint.json from tools/jointanims.py
 *  build_map_joint holds, per frame, the DELTA matrix (animated x bind^-1) of each shape it moves, so the world-space mesh stays as loaded.
 *  The ROM binds every animation file of the map PAC (PAC entry types 2, 3, 4, 7) and the map tick
 *  (called once per scene update) adds the step to the frame and resets it to 0 once it is PAST numFrames: frames 0 .. numFrames,
 *  the last one clamped to numFrames - 1 by the evaluator. The step is 2 per call and the call runs once per 30 Hz scene tick,
 *  so only even frames show (mapschedule.js, G.4). */
export class MapJoint {
  constructor(root, doc) {
    this.doc = doc; this.anim = doc.anims[0]; this.enabled = true; this.frame = -1; this.clock = { t: 0, last: null };
    this.parts = [];
    root.traverse(m => {
      if (!m.isMesh) return;
      const tag = doc.shapes[m.name]; if (tag === undefined) return;
      m.matrixAutoUpdate = false;
      if (typeof tag === 'number') { this.parts.push({ m, tag }); return; }
      m.geometry = m.geometry.clone();
      const nrm = m.geometry.attributes.normal;
      this.parts.push({ m, tags: tag, base: m.geometry.attributes.position.array.slice(), nbase: nrm ? nrm.array.slice() : null });
    });
    this.apply(0);
  }
  frameAt(ms) { return frameAtTick(tickAt(ms), this.anim.frames, true); }
  apply(f) {
    this.frame = f;
    const M = this.anim.m[f];
    for (const pt of this.parts) {
      if (pt.tag !== undefined) {
        const q = 12 * pt.tag;
        pt.m.matrix.set(M[q], M[q + 1], M[q + 2], M[q + 3], M[q + 4], M[q + 5], M[q + 6], M[q + 7], M[q + 8], M[q + 9], M[q + 10], M[q + 11], 0, 0, 0, 1);
        pt.m.matrixWorldNeedsUpdate = true; continue;
      }
      const pos = pt.m.geometry.attributes.position, nrm = pt.m.geometry.attributes.normal, b = pt.base, nb = pt.nbase;
      for (let i = 0; i < pt.tags.length; i++) {
        const q = 12 * pt.tags[i], x = b[3 * i], y = b[3 * i + 1], z = b[3 * i + 2];
        pos.array[3 * i] = M[q] * x + M[q + 1] * y + M[q + 2] * z + M[q + 3];
        pos.array[3 * i + 1] = M[q + 4] * x + M[q + 5] * y + M[q + 6] * z + M[q + 7];
        pos.array[3 * i + 2] = M[q + 8] * x + M[q + 9] * y + M[q + 10] * z + M[q + 11];
        if (nb) {
          const u = nb[3 * i], v = nb[3 * i + 1], w = nb[3 * i + 2];
          nrm.array[3 * i] = M[q] * u + M[q + 1] * v + M[q + 2] * w;
          nrm.array[3 * i + 1] = M[q + 4] * u + M[q + 5] * v + M[q + 6] * w;
          nrm.array[3 * i + 2] = M[q + 8] * u + M[q + 9] * v + M[q + 10] * w;
        }
      }
      pos.needsUpdate = true; if (nrm) nrm.needsUpdate = true;
    }
  }
  setEnabled(on) { this.enabled = !!on; this.apply(this.enabled ? this.frameAt(this.clock.t) : 0); }
  update(nowMs = performance.now()) {
    if (!this.enabled) return false;
    const f = this.frameAt(advance(this.clock, nowMs));
    if (f === this.frame) return false;
    this.apply(f); return true;
  }
}

/** Attach the joint animation of `entry` (index.json map entry with a `joint` path). Never throws. */
export async function attachMapJoint(dataRoot, entry, root) {
  if (!entry.joint) return null;
  try {
    const r = await fetch(dataRoot + entry.joint);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (root.userData.mapJoint = new MapJoint(root, await r.json()));
  } catch (e) { console.warn('map joint animation unavailable:', e.message); return null; }
}

/** Per-frame hook used by the labs: `tickMapAnim(root)`; `setMapAnim(root, on)` for the toggle (texture scroll and joint animation). */
export const tickMapAnim = (root, now) => { const a = root?.userData?.mapAnim?.update(now), j = root?.userData?.mapJoint?.update(now); return a || j; };
export const setMapAnim = (root, on) => { root?.userData?.mapAnim?.setEnabled(on); root?.userData?.mapJoint?.setEnabled(on); };
