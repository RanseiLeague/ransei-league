// ATTACK CAMERA LAB: compare alternatives to the per-attack camera zoom of the port (Stage.attackCam). A mock board with an
// attacker and target(s), the battle's own effect code (Particles, as the Effect Lab) for the move's real effect, the same pure camera maths the game uses
// (attackcam.js planAttackCam / EASE), two presets side by side, live parameters, slow motion, any camera angle / tilt / zoom, a timeline readout and a JSON export.
// Design choice, not ROM: the game keeps the original unless Settings > Attack camera says otherwise.
import * as THREE from 'three';
import { Particles } from './particles.js';
import { MoveFx } from './movefx.js';
import { PRESETS, BASE, withBase, planAttackCam, EASE, KEY, KEY_CUSTOM } from './attackcam.js';

const ROOT = '../../_out/viewer/', $ = id => document.getElementById(id), TICK_MS = 2000 / 60;
const j = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
// ROM sine (stage.js romSin): 5 degree steps; shake mode 1 = 8 ticks, 1 cycle, amp 0x2000 of 0x4000 per cell, vertical
const romSin = u => Math.round(Math.sin(Math.PI / 36 * (Math.floor(72 * u) % 72)) * 10000) / 10000;
const SHAKE_MS = 8 * TICK_MS, TARGET = new THREE.Vector3(6, 0, 5);
const SC = {   // scenarios: attacker cell offset 0, targets at offsets (world x, z), candidate move names (first found with an effect wins)
  melee: { t: [[1, 0]], moves: ['Tackle', 'Scratch', 'Pound'] }, ranged: { t: [[3, 0]], moves: ['Water Gun', 'Ember', 'Swift'] },
  aoe: { t: [[3, 0], [3, -1.5], [3, 1.5]], moves: ['Earthquake', 'Surf', 'Rock Slide', 'Razor Leaf', 'Blizzard', 'Hyper Voice', 'Swift', 'Gust'] }, long: { t: [[6, 0]], moves: ['Hydro Pump', 'Solar Beam', 'Thunder'] },
};
let cfg, waza, fx, P, scene, renderer, mock, camA, camB, cur = 'melee', parts = [], runs = [], ready = false, simT = 0, playing = true, last = 0, acc = 0, started2 = false, seed = 1234567;
const side = { a: withBase(PRESETS.original.p), b: withBase(PRESETS.gentle.p) };
let units = { att: new THREE.Vector3(), tgt: [] };

async function init() {
  [cfg, waza] = await Promise.all([j(ROOT + 'effects/effects.json'), j('../../_out/data/decoded/Waza.json')]);
  renderer = new THREE.WebGLRenderer({ canvas: $('c3'), antialias: true }); renderer.setClearColor(0x0d0f14); renderer.setScissorTest(true);
  scene = new THREE.Scene(); camA = new THREE.PerspectiveCamera(28, 1, 0.5, 500); camB = new THREE.PerspectiveCamera(28, 1, 0.5, 500);
  const grid = new THREE.GridHelper(24, 24, 0x445577, 0x2a3350); grid.position.set(6, 0, 5); scene.add(grid);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshBasicMaterial({ color: 0x1a2030 })); floor.rotation.x = -Math.PI / 2; floor.position.set(6, -0.01, 5); scene.add(floor);
  const mk = col => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1, 0.6), new THREE.MeshBasicMaterial({ color: col })); m.position.y = 0.5; const g = new THREE.Group(); g.add(m); scene.add(g); return g; };
  window.mkA = mk(0x3a78d8); window.mkT = [mk(0xd8503a), mk(0xd8503a), mk(0xd8503a)];
  const fxGroup = new THREE.Group(); scene.add(fxGroup);
  mock = { root: ROOT, model: { S: 1 }, camera: camA, fxGroup, timeScale: 1 };
  if (cfg) { fx = new MoveFx(mock); P = fx.particles; await fx.load(); P.hold = true; } else $('err').textContent = 'Effects data missing (tools/effects.py export): the lab runs without move effects.';
  for (const k of ['a', 'b']) { const s = $('p' + k); for (const [id, v] of Object.entries(PRESETS)) s.add(new Option(v.label, id)); }
  $('pa').value = 'original'; $('pb').value = 'gentle';
  $('pa').onchange = () => setPreset('a', $('pa').value); $('pb').onchange = () => setPreset('b', $('pb').value);
  const SL = [['zoom', 'zoom (÷)', 1, 1.6, 0.01], ['pitch', 'pitch (deg)', -10, 30, 0.5], ['focus', 'pan / focus', 0, 1, 0.05], ['inMs', 'in (ms)', 0, 800, 10], ['outMs', 'out (ms)', 0, 1000, 10], ['delayMs', 'delay (ms)', 0, 1500, 10], ['skipRepeat', 'skip repeat ms', 0, 5000, 100]];
  $('sliders').innerHTML = SL.map(([k, l, a, b, s]) => `<div class="sl"><span>${l}</span><input type="range" id="s_${k}" min="${a}" max="${b}" step="${s}"><span id="v_${k}"></span></div>`).join('');
  for (const [k] of SL) $('s_' + k).oninput = e => { E()[k] = +e.target.value; sync(); };
  $('ease').onchange = e => { E().ease = e.target.value; sync(); }; for (const k of ['fit', 'off', 'shake']) $(k).onchange = e => { E()[k] = e.target.checked; sync(); };
  $('edit').onchange = sync; $('split').onchange = resize;
  for (const b of document.querySelectorAll('[data-sc]')) b.onclick = () => fire(b.dataset.sc);
  $('replay').onclick = () => fire(cur); $('play').onclick = () => { playing = !playing; $('play').innerHTML = playing ? '&#10074;&#10074; Pause' : '&#9654; Play'; };
  for (const id of ['yaw', 'tilt', 'dist', 'where']) $(id).oninput = () => { $('tiltv') && ($('tiltv').textContent = $('tilt').value); };
  $('copy').onclick = () => navigator.clipboard?.writeText($('json').value);
  $('load').onclick = () => { try { Object.assign(E(), withBase(JSON.parse($('json').value))); sync(); } catch { $('usemsg').textContent = 'Invalid JSON'; } };
  $('use').onclick = () => { try { localStorage.setItem(KEY_CUSTOM, JSON.stringify(E())); localStorage.setItem(KEY, 'custom'); $('usemsg').textContent = 'Stored: the game (same origin) now uses Settings > Attack camera: Custom. Set it back to Original in Settings.'; } catch { $('usemsg').textContent = 'localStorage unavailable'; } };
  window.addEventListener('resize', resize); resize(); sync(); await fire('melee'); requestAnimationFrame(loop);
}
const E = () => side[$('edit').value];
function setPreset(k, id) { side[k] = withBase(PRESETS[id].p); if ($('edit').value === k) sync(); }
function sync() {
  const e = E();
  for (const k of ['zoom', 'pitch', 'focus', 'inMs', 'outMs', 'delayMs', 'skipRepeat']) { $('s_' + k).value = e[k]; $('v_' + k).textContent = e[k]; }
  $('ease').value = e.ease; for (const k of ['fit', 'off', 'shake']) $(k).checked = !!e[k];
  const out = {}; for (const k of Object.keys(BASE)) if (e[k] !== BASE[k]) out[k] = e[k]; $('json').value = JSON.stringify(out, null, 1);
}
function resize() {
  const w = Math.max(400, $('main').clientWidth - 24), h = Math.round(Math.min(560, w * (($('split').checked ? 0.46 : 0.6)))); renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(w, h);
  const half = $('split').checked; camA.aspect = (half ? w / 2 : w) / h; camB.aspect = camA.aspect; camA.updateProjectionMatrix(); camB.updateProjectionMatrix();
  $('tb').style.display = half ? '' : 'none';
}
// ---------- scenario ----------
function movePartsFor(name) {
  const we = cfg.wazaEffect, eff = key => (key < 255 && we[key]) ? we[key][0] : null;
  const w = (waza || []).find(x => x.name === name && !x.dummy); if (!w) return null;
  const ps = [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4].map((key, i) => ({ id: eff(key), at: i === 0 ? 'A' : 'T' })).filter(p => p.id != null);
  return ps.length ? { name, ps } : null;
}
function layoutUnits() {
  const yaw = +$('yaw').value * Math.PI / 180, f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), r = new THREE.Vector3(f.z * -1, 0, f.x).normalize();   // forward (into the screen) / right
  const sc = SC[cur], ext = Math.max(...sc.t.map(t => t[0])), where = $('where').value;
  const shift = where === 'c' ? new THREE.Vector3() : where === 'l' ? r.clone().multiplyScalar(-4.5) : r.clone().multiplyScalar(-7).addScaledVector(f, 2.5);
  // the pair runs along the screen's right axis, centred on the view target (+ shift)
  const origin = TARGET.clone().add(shift).addScaledVector(r, -ext / 2);
  units.att.copy(origin); units.tgt = sc.t.map(([x, z]) => origin.clone().addScaledVector(r, x).addScaledVector(f, z));
  window.mkA.position.copy(units.att); window.mkT.forEach((m, i) => { m.visible = !!units.tgt[i]; if (units.tgt[i]) m.position.copy(units.tgt[i]); });
}
async function fire(k) {
  cur = k; layoutUnits(); ready = false; simT = 0; acc = 0; started2 = false; if (P) P.clear();
  const sc = SC[k], mp = cfg ? sc.moves.map(movePartsFor).find(Boolean) : null; parts = mp ? mp.ps : [];
  $('mv').textContent = mp ? `move: ${mp.name} (effects ${parts.map(p => p.id).join(', ')})` : 'no effect data: camera only';
  document.querySelectorAll('[data-sc]').forEach(b => b.classList.toggle('on', b.dataset.sc === k));
  await startFx(); ready = true;
}
async function startFx() {
  if (!P) return; P.clear(); runs = [];
  for (const p of parts) for (const pos of p.at === 'A' ? [units.att] : units.tgt) { const r = await P.start(p.id, () => pos.clone().add(new THREE.Vector3(0, 0.5, 0)), { seed }); if (r) { r.manual = true; runs.push(r); } }
}
// ---------- camera ----------
function base() {
  const yaw = +$('yaw').value * Math.PI / 180, tilt = +$('tilt').value, d = +$('dist').value, ph = (90 - tilt) * Math.PI / 180;
  const pos = TARGET.clone().add(new THREE.Vector3().setFromSpherical(new THREE.Spherical(d, ph, yaw)));
  return { pos, target: TARGET.clone() };
}
/** Pose of preset p at attack-local time t (ms at 1x): exactly what Stage does (in after delay, hold to `hold`, ease back), skipped for a repeat when skipRepeat says so. */
function pose(p, t, b, repeat) {
  if (p.off || t < 0 || (repeat && p.skipRepeat > 0 && p.skipRepeat > repeat)) return b;
  const hold = +$('hold').value, mid = units.tgt.reduce((a, v) => a.add(v), units.att.clone()).divideScalar(1 + units.tgt.length);
  let span = 0; for (const a of [units.att, ...units.tgt]) for (const c of [units.att, ...units.tgt]) span = Math.max(span, a.distanceTo(c));
  const to = planAttackCam(p, b, mid, { fov: 28, aspect: camA.aspect }, 1, span), ez = EASE[p.ease] || EASE.smooth;
  const inAt = tt => ez(Math.max(0, Math.min(1, (tt - p.delayMs) / Math.max(1, p.inMs))));
  const mix = (A, B, e) => ({ pos: A.pos.clone().lerp(B.pos, e), target: A.target.clone().lerp(B.target, e) });
  if (t <= hold) return mix(b, to, inAt(t));
  return mix(mix(b, to, inAt(hold)), b, ez(Math.max(0, Math.min(1, (t - hold) / Math.max(1, p.outMs)))));
}
function shakeOff(p, t) {   // ROM mode 1 hit shake, vertical 0.5 cell, when the option is on
  if (!p.shake) return 0; const u = (t - +$('hitat').value) / SHAKE_MS; return u >= 0 && u < 1 ? romSin(u) * 0.5 : 0;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function totalMs() { return +$('hold').value + Math.max(side.a.outMs, side.b.outMs) + 400; }
function cams(t) {
  const b = base(), T2 = totalMs(), rep = $('rep').checked, out = [];
  for (const [k, cam] of [['a', camA], ['b', camB]]) {
    const p = side[k], second = rep && t >= T2, lt = second ? t - T2 : t, ps = pose(p, lt, b, second ? T2 : 0), sh = shakeOff(p, lt);
    cam.position.copy(ps.pos); cam.position.y += sh; const tg = ps.target.clone(); tg.y += sh; cam.lookAt(tg); cam.updateMatrixWorld();
    out.push({ k, p, lt, ps, d: ps.pos.distanceTo(ps.target), pan: ps.target.distanceTo(b.target), pitch: 90 - THREE.MathUtils.radToDeg(new THREE.Spherical().setFromVector3(ps.pos.clone().sub(ps.target)).phi), bd: b.pos.distanceTo(b.target), bp: 90 - THREE.MathUtils.radToDeg(new THREE.Spherical().setFromVector3(b.pos.clone().sub(b.target)).phi) });
  }
  return out;
}
function bar(cv, p, lt, T, hit, hold) {
  const w = cv.width = cv.clientWidth * 2, h = cv.height = 92, g = cv.getContext('2d'), X = t => t / T * w; g.fillStyle = '#151824'; g.fillRect(0, 0, w, h);
  if (!p.off) { g.fillStyle = '#3a4a8a'; g.fillRect(X(p.delayMs), 10, X(p.inMs), 30); g.fillStyle = '#2f6a4a'; g.fillRect(X(p.delayMs + p.inMs), 10, Math.max(0, X(hold) - X(p.delayMs + p.inMs)), 30); g.fillStyle = '#6a4a2f'; g.fillRect(X(hold), 10, X(p.outMs), 30); }
  g.fillStyle = '#f66'; g.fillRect(X(hit) - 1, 4, 3, 42); g.fillStyle = '#fff'; g.fillRect(X(clamp(lt, 0, T)) - 1, 0, 3, h);
  g.fillStyle = '#9097a6'; g.font = '18px monospace'; g.fillText(`${p.off ? 'off' : 'delay | in | hold | out'}   hit = red`, 6, 74);
}
function loop(now) {
  const dt = Math.min(100, now - (last || now)), sc = +$('speed').value; last = now;
  if (playing && ready) {
    simT += dt * sc; acc += dt / 1000 * 30 * sc; mock.timeScale = sc;
    const T = totalMs(), T2 = T;
    while (acc >= 1) { acc -= 1; for (const r of runs) if (r.fx.alive) r.fx.step(2); }
    if ($('rep').checked && simT >= T2 && !started2) { started2 = true; ready = false; startFx().then(() => ready = true); }
    const end = $('rep').checked ? 2 * T : T; if (simT >= end) { if ($('loop').checked) fire(cur); else playing = false; }
  }
  const cs = cams(simT);
  if (P) { mock.camera = camA; P.update(performance.now()); }
  const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight, sp = $('split').checked;
  renderer.setViewport(0, 0, sp ? W / 2 : W, H); renderer.setScissor(0, 0, sp ? W / 2 : W, H); renderer.render(scene, camA);
  if (sp) { renderer.setViewport(W / 2, 0, W / 2, H); renderer.setScissor(W / 2, 0, W / 2, H); renderer.render(scene, camB); }
  const hit = +$('hitat').value, hold = +$('hold').value, T = totalMs();
  bar($('ta'), side.a, cs[0].lt, T, hit, hold); if (sp) bar($('tb'), side.b, cs[1].lt, T, hit, hold);
  $('read').textContent = cs.filter((c, i) => i === 0 || sp).map(c => `${c.k.toUpperCase()}  t ${c.lt.toFixed(0).padStart(5)} ms   zoom ${(c.bd / c.d).toFixed(3)}x   pan ${c.pan.toFixed(2)} cells   pitch ${(c.pitch - c.bp >= 0 ? '+' : '') + (c.pitch - c.bp).toFixed(1)} deg`).join('\n');
  requestAnimationFrame(loop);
}
init();
