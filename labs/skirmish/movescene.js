// Reusable "play a ROM move's scene in a mini stage": a mock attacker and target, the move's four effect keys played in the
// ROM's stage order (key1 at the attacker, key2 at the attacker's cell edge, key3 + key4 on the target; each stage waits until the previous effects have no live
// particle), optional colour tint (new moves reusing a scene of another type). Used by the Design Review Lab; the Effect Lab keeps its own stepper.
import * as THREE from 'three';
import { MoveFx } from './movefx.js';

const ROOT = '../../_out/viewer/';
const j = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
const P3 = { A: [1.5, 0.5, 1.5], E: [2.0, 0.5, 1.5], T: [5.5, 0.5, 1.5] };

export async function createMoveScene(canvas, { root = ROOT } = {}) {
  const W = canvas.width, H = canvas.height;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false }); renderer.setClearColor(0x0d0f14);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 100);
  camera.position.set(3.5, 3.2, 12); camera.lookAt(3.5, 1.6, 1.5); camera.layers.enableAll(); camera.updateMatrixWorld();
  const grid = new THREE.GridHelper(8, 8, 0x445577, 0x2a3350); grid.position.set(3.5, 0, 1.5); scene.add(grid);
  const box = (x, col) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.4), new THREE.MeshBasicMaterial({ color: col })); m.position.set(x, 0.3, 1.5); scene.add(m); return m; };
  box(1.5, 0x3a78d8); const target = box(5.5, 0xd8503a);
  const fxGroup = new THREE.Group(); scene.add(fxGroup);
  const mock = { root, model: { S: 1 }, camera, fxGroup, timeScale: 1 };
  const [waza] = await Promise.all([j('../../_out/data/decoded/Waza.json')]);
  const fx = new MoveFx(mock); await fx.load();
  const P = fx.particles, we = fx.cfg.wazaEffect; let token = 0, raf = 0;
  const loop = now => { P.update(now); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
  raf = requestAnimationFrame(loop);
  const vec = k => () => new THREE.Vector3(...P3[k]);
  /** Stage plan of a ROM move index: [[{key, id, at}], ...] (key1 | key2 | key3 + key4). */
  function plan(romIndex) {
    const w = (waza || []).find(x => x.index === romIndex && !x.dummy); if (!w) return null;
    const ks = [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4], at = ['A', 'E', 'T', 'T'];
    const parts = ks.map((k, i) => ({ slot: i + 1, key: k, id: k < 255 && we[k] ? we[k][0] : null, at: at[i] })).filter(p => p.id != null && p.id < 255 && P.data.effects[p.id]?.length);
    return [[1], [2], [3, 4]].map(g => parts.filter(p => g.includes(p.slot))).filter(g => g.length);
  }
  /** Play the scene; tint = '#rrggbb' or null. Resolves when the last stage is done (false if cancelled / no such move). */
  async function play(romIndex, { tint = null } = {}) {
    const my = ++token, st = plan(romIndex); P.clear(); if (!st) return false;
    const tn = tint ? parseInt(tint.slice(1), 16) : null;
    for (const stage of st) {
      if (my !== token) return false;
      if (stage[0].slot >= 3) { target.material.color.setHex(0xffffff); setTimeout(() => target.material.color.setHex(0xd8503a), 120); }   // the hit reaction starts with key3
      await Promise.all(stage.map(p => P.play(p.id, vec(p.at), { tint: tn })));
    }
    return my === token;
  }
  return { play, plan, stop() { token++; P.clear(); }, dispose() { cancelAnimationFrame(raf); P.clear(); renderer.dispose(); }, hasMove: i => !!plan(i)?.length };
}
