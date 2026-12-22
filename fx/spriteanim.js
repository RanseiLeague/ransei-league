// Pokemon sprite helpers shared by labs: BTP0 idle animation lookup and atlas UVs with mirroring.
// Same logic as skirmish/stage.js (which keeps its own copy for now); the Skirmish lab can switch to this later.
import * as THREE from 'three';

const cache = new Map();
/** Fetch + normalise `pokemon/NNN.anim.json` (null when the entry has none). */
export function loadAnim(root, entry) {
  if (!entry.anim) return Promise.resolve(null);
  if (!cache.has(root + entry.anim)) {
    cache.set(root + entry.anim, fetch(root + entry.anim).then(r => r.ok ? r.json() : null).catch(() => null).then(a => {
      if (a) for (const q of Object.values(a.sequences)) q.total = q.frames.reduce((n, f) => n + f.dur, 0);
      return a;
    }));
  }
  return cache.get(root + entry.anim);
}

/** Set atlas frame `f` on `tex` (an own clone of the sheet). Mirroring goes through UVs: sprites ignore negative scale. */
export function setFrameUV(tex, entry, f, mirror) {
  const img = tex.image, cols = entry.cols || 8, fr = Math.min(f, (entry.sheet_frames || entry.frames || 1) - 1);   // sheet_frames: BTX0 frames + attack frames
  const fw = entry.frame_w / img.width, u0 = (fr % cols) * fw;
  tex.repeat.set(mirror ? -fw : fw, entry.frame_h / img.height);
  tex.offset.set(mirror ? u0 + fw : u0, 1 - (Math.floor(fr / cols) + 1) * entry.frame_h / img.height);
}

/** Camera forward / right on the ground plane. */
export function cameraBasis(camera) {
  camera.updateMatrixWorld();
  // forward from the camera's right vector (up x right), not from the view direction: near top-down the view direction's
  // horizontal part shrinks to nothing and flips, which turned the sprites upside down; the right vector stays stable
  const e = camera.matrixWorld.elements, right = new THREE.Vector3(e[0], 0, e[2]).normalize();
  return { fwd: new THREE.Vector3(right.z, 0, -right.x), right };
}

/**
 * Choose the idle frame for a unit. `st` is per-unit state {front, faceRight, phase} (mutated);
 * `facing` is the unit's facing as a world ground vector. Returns {frame, mirror} or null without anim data.
 */
export function idleFrame(anim, st, facing, basis, nowMs) {
  if (!anim || !anim.idleFront || !anim.idleBack) return null;
  const toward = facing.x * basis.fwd.x + facing.z * basis.fwd.z, side = facing.x * basis.right.x + facing.z * basis.right.z;
  if (Math.abs(toward) > 0.05 || st.front === undefined) st.front = toward <= 0;
  if (Math.abs(side) > 0.05 || st.faceRight === undefined) st.faceRight = side > 0;
  const baseRight = anim.mirrorBase === 'right', flip = st.faceRight !== baseRight;
  // mode C ("alternate idle") while the unit has a status condition 1..7 (state 2): sequences FN_C/BN_C (anim.alt)
  const alt = st.alt && anim.alt && anim.alt.front && anim.sequences[anim.alt.front] ? anim.alt : null;
  const rname = alt ? (st.front ? alt.frontRight : alt.backRight) : (st.front ? anim.idleFrontRight : anim.idleBackRight);
  let name = alt ? (st.front ? alt.front : alt.back) : (st.front ? anim.idleFront : anim.idleBack), mirror = flip;
  if (flip && rname && anim.sequences[rname]) { name = rname; mirror = false; }
  const q = anim.sequences[name];
  let t = (nowMs / 1000 * (anim.fps || 60) + (st.phase || 0)) % q.total, fr = q.frames[q.frames.length - 1];
  for (const k of q.frames) { if (t < k.dur) { fr = k; break; } t -= k.dur; }
  return { frame: fr.tex, mirror };
}

/** Pick the sequence for a one-shot action ('attack' | 'hit') for the unit's current view (st = per-unit state of idleFrame:
 *  {front, faceRight}); returns {name, mirror} or null when the anim has no such sequence. */
export function actionSeq(anim, kind, st) {
  const m = anim && anim[kind]; if (!m) return null;
  const baseRight = anim.mirrorBase === 'right', flip = st.faceRight !== baseRight;
  const key = (st.front ? 'front' : 'back') + 'Right';
  if (flip && m[key] && anim.sequences[m[key]]) return { name: m[key], mirror: false };
  const n = m[st.front ? 'front' : 'back'];
  return n && anim.sequences[n] ? { name: n, mirror: flip } : null;
}
/** Frame of sequence `q` at `t` frames (60 fps units) from its start; one-shot (clamps to the last key). */
export function seqAt(q, t) {
  for (const k of q.frames) { if (t < k.dur) return k.tex; t -= k.dur; }
  return q.frames[q.frames.length - 1].tex;
}
