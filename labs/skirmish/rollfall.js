// Battle drawing of the rolling-object ends that are design choices, not ROM (core rollHandler):
//   edge  : the roller rolls off the board edge and falls out of view (Boulder = `straight`, Log = `tip`), plain opacity fade, then gone
//   sink  : the roller enters a water / hazard cell, sinks and fades, then gone
//   cliff : the last step drops whole levels: the roller falls onto the lower cell and breaks there (the type's own break effect is played by the caller)
//   box   : the roller stops at the item box's near face and breaks there (the box stays)
// Motion only, from the ROM's roll speed and the Ball-drop fall speed (labs/shared/rollphysics.js); no particles, dust, shake or glow of our own (CLAUDE.md section 3).
import * as THREE from 'three';
import { HALF, fadeAlpha, abyssProgress, simulateAbyss, simulateFall, sampleFall } from '../shared/rollphysics.js';
import { TriSoup, planRoll } from '../shared/rollclear.js';

const UP = new THREE.Vector3(0, 1, 0);
const SINK = { frames: 40, depth: 0.55 };                  // [G] as the lab's approved `sink` preset: 0.55 cell over 40 frames with the dissolve

const soups = new WeakMap();
/** The board mesh as a world-space triangle soup (built once per board; the surface the roller must clear). */
function soupOf(root) {
  let s = soups.get(root); if (s) return s;
  root.updateMatrixWorld(true); const out = [], v = new THREE.Vector3();
  root.traverse(o => { if (!o.isMesh || !o.geometry.attributes.position) return; const pos = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : pos.count;
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, ix ? ix.getX(i) : i).applyMatrix4(o.matrixWorld); out.push(v.x, v.y, v.z); } });
  s = new TriSoup(new Float32Array(out)); soups.set(root, s); return s;
}
/** Materials to the transparent pipeline ONCE, on private copies (other props may share a material), opacity 1, depth writes on: no flash when the fade starts. */
function prepFade(node) { node.traverse(o => { if (!o.isMesh) return; const ms = [].concat(o.material).map(m => { const c = m.clone(); c.transparent = true; c.depthWrite = true; c.opacity = 1; c.needsUpdate = true; return c; }); o.material = Array.isArray(o.material) ? ms : ms[0]; }); }
function setAlpha(node, a) { node.traverse(o => { if (!o.isMesh) return; for (const m of [].concat(o.material)) if (m.opacity !== a) m.opacity = a; }); }

/** The nodes of a prop and its body measures at rest (centre offset from the node origin, height, size). */
function bodyOf(st, key) {
  const items = st.props.items.filter(it => it.key === key), nodes = items.map(it => it.holder || it.mesh || it.decal).filter(Boolean);
  if (!nodes.length) return null;
  const n = nodes[0], bb = new THREE.Box3().setFromObject(n, true), size = bb.getSize(new THREE.Vector3());
  return { items, nodes, n, cen: bb.getCenter(new THREE.Vector3()).sub(n.position), size, q0: n.quaternion.clone(), dy: 0 };
}
const dirOf = (m, d) => m.xv.clone().multiplyScalar(d.x).addScaledVector(m.yv, d.y).normalize();

/** Pose every node of the prop: body centre `C` (world), rolled by `rot` about the horizontal axis across `dv`. */
function pose(b, C, dv, rot) {
  const R = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().crossVectors(UP, dv), rot);
  for (const n of b.nodes) { n.quaternion.copy(R).multiply(b.q0); n.position.copy(C).sub(b.cen.clone().applyQuaternion(R)); }
}

/**
 * Play the end of a roll that the core reported with end 'edge' | 'sink', or end 'break' with `fall` / `blockedBy`.
 * @param st the Stage  @param key the prop key  @param e the objectRolled event  @param frames frames per cell (already divided by the play speed)
 * @param kind 'boulder' | 'log'  @param speed the play speed multiplier
 */
export async function playRollEnd(st, key, e, kind, frames, speed = 1) {
  const m = st.model, b = bodyOf(st, key); if (!m || !b) return;
  const S = m.S, to = (c) => m.stand(c.x, c.y, 0), msPerFrame = 1000 / 60 / speed;
  const cells = [e.from, ...e.path];
  const hide = (v) => { for (const it of b.items) it.hidden = v; };
  const alpha = (a) => { for (const n of b.nodes) setAlpha(n, a); };
  // the part every case shares: roll along the cells that are not the last step, the ROM way (one lerp per cell, `frames` each, Log 4 / Boulder as the caller says)
  const rollCells = async (list) => { if (list.length > 1) await st.rollObject(key, list.slice(1), frames, 0, false); };

  if (e.end === 'edge') {
    const dir = e.dir || { x: 1, y: 0 }, dv = dirOf(m, dir), c0 = to(e.from);
    const r = b.size.y / 2, rFall = Math.max(b.size.x, b.size.y, b.size.z) / 2;
    const plan = planRoll(soupOf(st.meshRoot), { x: c0.x, z: c0.z, dx: dv.x, dz: dv.z, S, n: cells.length, r, rFall });
    const preset = kind === 'boulder' ? 'straight' : 'tip';
    const sim = simulateAbyss({ kind, preset, S, n: cells.length, releaseD: plan.releaseD });
    b.nodes.forEach(prepFade);
    await st.tween(sim.len * msPerFrame, t => {
      const f = sampleFall(sim, t * sim.len), C = new THREE.Vector3(c0.x + dv.x * f.d, plan.yAt(Math.min(f.d, plan.releaseD)) + f.y, c0.z + dv.z * f.d);
      pose(b, C, dv, f.rot);
      const al = fadeAlpha(abyssProgress(f, S)); alpha(al); hide(!f.vis || al === 0);
    });
    hide(true); return;
  }
  if (e.end === 'sink') {
    await rollCells(cells);
    b.nodes.forEach(prepFade);
    const base = b.nodes.map(n => n.position.clone());
    await st.tween(SINK.frames * msPerFrame, t => {
      const u = t * t * (3 - 2 * t); b.nodes.forEach((n, i) => n.position.set(base[i].x, base[i].y - SINK.depth * S * u, base[i].z)); alpha(fadeAlpha(0.25 + 0.75 * t));
    });
    hide(true); return;
  }
  if (e.fall) {                                            // cliff: roll to the edge cell, then the straight descent onto the lower cell
    const last = cells.length - 1, A = cells[last - 1], B = cells[last], dv = dirOf(m, { x: B.x - A.x, y: B.y - A.y });
    await rollCells(cells.slice(0, last));
    const pa = to(A), pb = to(B), drop = Math.max(1e-3, pa.y - pb.y);
    const sim = simulateFall({ kind, preset: kind === 'boulder' ? 'shatter' : 'topple-break', S, drop });
    const base = b.nodes.map(n => n.position.clone()), q = new THREE.Quaternion();
    await st.tween(sim.len * msPerFrame, t => {
      const f = sampleFall(sim, t * sim.len);
      const R = q.setFromAxisAngle(new THREE.Vector3().crossVectors(UP, dv), f.rot);
      b.nodes.forEach((n, i) => { n.quaternion.copy(R).multiply(b.q0); n.position.set(base[i].x + dv.x * f.d, base[i].y + f.y, base[i].z + dv.z * f.d); });
    });
    return;                                                // the caller plays the break effect at B and removes the prop
  }
  if (e.blockedBy) {                                       // item box: roll up to the box's near face (both half lengths clear), never into it
    await rollCells(cells);
    const A = cells[cells.length - 1], B = e.blockedBy, dv = dirOf(m, { x: B.x - A.x, y: B.y - A.y }), f = Math.max(0, 1 - (HALF[kind] + HALF.box));
    const base = b.nodes.map(n => n.position.clone());
    if (f > 0.02) await st.tween(Math.max(2, Math.round(frames * f)) * 1000 / 60, t => b.nodes.forEach((n, i) => n.position.set(base[i].x + dv.x * f * S * t, base[i].y, base[i].z + dv.z * f * S * t)));
  }
}
