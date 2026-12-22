// EFFECT LAB: step any move / gimmick / raw effect.bin effect frame by frame.
// Plays through the battle's own particle code (particles.js Particles / Effect, key -> effect id via MoveFx.realFx / WazaEffect.dat) on a mock stage, and
// re-draws the same particles straight from the atlas rects (raw view: 1:1 DS pixels, nearest, no UV maths) so scaling / UV / wrong-texture bugs show up
// as differences between the two. Frame = one 30 Hz game tick (the manager's dt = 2 display frames). Seeded random numbers, so a frame is reproducible.
import * as THREE from 'three';
import { Particles } from './particles.js';
import { MoveFx } from './movefx.js';
import { TABLE_KEY2, TABLE_STYLE8, effectAngle, groundAzimuth, facingIndex } from './effectdir.js';

const ROOT = '../../_out/viewer/', $ = id => document.getElementById(id), TICK = 2;
const j = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
const img = u => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('image failed to load: ' + u)); i.src = u; });
const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
let spin = false, cfg, em, waza, gim, fx, P, scene, camera, renderer, mock, items = [], sel = null, scen = [], runs = [], tick = 0, playing = false, acc = 0, last = 0, tex = new Map(), seed = 1234567;

async function init() {
  [cfg, em, waza, gim] = await Promise.all([j(ROOT + 'effects/effects.json'), j(ROOT + 'effects/emitters.json'), j('../../_out/data/decoded/Waza.json'), j(ROOT + 'gimmicks.json')]);
  if (!cfg || !em) { $('err').textContent = 'effects/effects.json / emitters.json missing: build the lab data from your ROM first (tools/effects.py export).'; return; }
  // mock stage: just what Particles needs (a camera, a group for the sprites, the unit size S = 1 world unit per cell)
  const c3 = $('c3'); renderer = new THREE.WebGLRenderer({ canvas: c3, antialias: false }); renderer.setClearColor(0x0d0f14);
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(30, 560 / 420, 0.1, 100); camera.layers.enableAll(); setOrbit(+$('yaw').value);
  const grid = new THREE.GridHelper(8, 8, 0x445577, 0x2a3350); grid.position.set(3.5, 0, 1.5); scene.add(grid);
  const unit = (x, col) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.4), new THREE.MeshBasicMaterial({ color: col })); m.position.set(x, 0.3, 1.5); scene.add(m); };
  unit(1.5, 0x3a78d8); unit(5.5, 0xd8503a);
  const fxGroup = new THREE.Group(); scene.add(fxGroup);
  mock = { root: ROOT, model: { S: 1 }, camera, fxGroup, timeScale: 1 };
  fx = new MoveFx(mock); P = fx.particles; await fx.load();
  buildItems();
  $('kind').onchange = () => { $('covf').style.display = $('kind').value === 'coverage' ? '' : 'none'; $('covsum').style.display = $('kind').value === 'coverage' ? '' : 'none'; buildItems(); renderList(); if (items[0]) select(items[0]); }; $('covf').onchange = () => { buildItems(); renderList(); if (items[0]) select(items[0]); }; $('q').oninput = renderList;
  $('play').onclick = () => { playing = !playing; $('play').innerHTML = playing ? '&#10074;&#10074; Pause' : '&#9654; Play'; };
  $('prev').onclick = () => { playing = false; $('play').innerHTML = '&#9654; Play'; seek(Math.max(0, tick - 1)); };
  $('next').onclick = () => { playing = false; $('play').innerHTML = '&#9654; Play'; seek(tick + 1); };
  $('restart').onclick = () => seek(0);
  $('scrub').oninput = e => { playing = false; seek(+e.target.value); };
  $('serial').onchange = () => seek(tick);
  const reorbit = () => { setOrbit(+$('yaw').value); $('yawv').textContent = (+$('yaw').value).toFixed(1); seek(tick); };   // same seed + tick: the replay is exact
  $('yaw').oninput = reorbit; $('pitch').oninput = reorbit; $('dir').onchange = reorbit; $('s8').onchange = reorbit;
  document.querySelectorAll('[data-snap]').forEach(b => b.onclick = () => { $('yaw').value = 22.5 + 90 * +b.dataset.snap; $('pitch').value = 45; reorbit(); });
  $('spin').onclick = () => { spin = !spin; $('spin').textContent = spin ? 'Stop orbit' : 'Auto-orbit while playing'; };
  for (const id of ['o-cells', 'o-nums', 'o-anchor', 'o-grid', 'o-legacy', 'rz']) $(id).onchange = () => draw();
  $('view').onchange = layout; layout();
  renderList(); select(items[0]); requestAnimationFrame(loop);
}
function buildItems() {
  const k = $('kind').value, we = cfg.wazaEffect, eff = key => (key < 255 && we[key]) ? we[key][0] : null;
  if (k === 'coverage') {   // the audit of tools/move_effect_coverage.py, computed here with names (run time, from _out): class per real move
    const f = $('covf').value, cnt = { full: 0, partial: 0, nothing: 0 }, vis = id => (em.effects[id] || []).some(m => m.count > 0 && m.lifeC + m.lifeS > 0 && m.sxC + m.sxS > 0 && (m.alpha0 > 0 || m.alpha1 > 0));
    const all = (waza || []).filter(w => !w.dummy && w.name).map(w => {
      const keys = [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4], used = keys.map((key, i) => ({ key, i })).filter(x => x.key < 255);
      const parts = used.map(({ key, i }) => ({ id: eff(key), name: `key${i + 1}=${key}`, at: i === 0 ? 'A' : i === 1 ? 'E' : 'T', slot: i + 1 })).filter(p => p.id != null && p.id < 255 && em.effects[p.id]?.length);
      const cls = parts.length === used.length && used.length ? 'full' : parts.length ? 'partial' : 'nothing', inert = parts.some(p => !vis(p.id));
      cnt[cls]++; return { w, keys, parts, cls, inert, used };
    });
    $('covsum').textContent = `${all.length} real moves: full ${cnt.full}, partial ${cnt.partial}, nothing ${cnt.nothing}; inert-timer slot ${all.filter(x => x.inert).length}; key >= 209: ${all.filter(x => x.keys.some(k => k >= 209 && k < 255)).length}`;
    items = all.filter(x => f === 'all' || (f === 'inert' ? x.inert : x.cls === f)).map(x => ({ label: x.w.name, sub: `#${x.w.index} ${TYPES[x.w.type]} ${x.cls}${x.inert ? ' inert' : ''} k${x.keys.map(y => y < 255 ? y : '-').join('/')}`, search: `${x.w.name} ${TYPES[x.w.type]} ${x.w.index} ${x.cls}`, parts: x.parts }));
  } else if (k === 'move') items = (waza || []).filter(w => !w.dummy && w.name && [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4].some(x => x < 255)).map(w => ({
    label: w.name, sub: `${TYPES[w.type]} k${[w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4].map(x => x < 255 ? x : '-').join('/')}`, search: `${w.name} ${TYPES[w.type]} ${w.index}`,
    // [GUESS] slot semantics (RanSeiLink: 1 startup, 2 projectile, 3 impact, 4 additional): slot 1 on the attacker, 2..4 on the target (same as MoveFx._realFx)
    parts: [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4].map((key, i) => ({ id: eff(key), name: `key${i + 1}=${key}`, at: i === 0 ? 'A' : i === 1 ? 'E' : 'T', slot: i + 1 })).filter(p => p.id != null) }));
  else if (k === 'gimmick') items = (gim?.types || []).filter(t => t.w18_b < 255 || t.w18_c < 255).map(t => ({
    label: `${t.id} ${t.name}`, sub: `b${t.w18_b < 255 ? t.w18_b : '-'} c${t.w18_c < 255 ? t.w18_c : '-'}`, search: `${t.id} ${t.name}`,
    parts: [['w18_b', t.w18_b], ['w18_c', t.w18_c]].map(([n, key]) => ({ id: eff(key), name: `${n}=${key}`, at: 'T' })).filter(p => p.id != null) }));
  else items = Array.from({ length: cfg.num_effects }, (_, i) => ({ label: 'effect ' + i, sub: `${em.effects[i].length} emitters`, search: 'effect ' + i, parts: [{ id: i, name: 'id ' + i, at: 'T' }] }));
}
function renderList() {
  const q = $('q').value.toLowerCase(), l = $('list'); l.innerHTML = '';
  items.filter(it => !q || it.search.toLowerCase().includes(q)).slice(0, 600).forEach(it => {
    const d = document.createElement('div'); d.innerHTML = `${it.label} <small>${it.sub}</small>`; if (it === sel) d.className = 'sel'; d.onclick = () => select(it); it.el = d; l.appendChild(d);
  });
}
function select(it) {
  sel = it; document.querySelectorAll('#list .sel').forEach(e => e.classList.remove('sel')); it.el?.classList.add('sel');
  scen = it.parts; $('info').innerHTML = `<b>${it.label}</b> &middot; effects: ${scen.map(p => `${p.name} &rarr; effect ${p.id} (${em.effects[p.id].length} emitters, on ${p.at === 'A' ? 'attacker' : p.at === 'E' ? 'attacker cell edge' : 'target'})`).join('; ') || 'none'}`;
  seek(0);
}
// A = the attacker's sprite position (stage 1 key1: actor +0x144/+0x148/+0x150), E = half a cell from the attacker toward the target (stage 2 key2, [L] the style 8 offset differs), T = the target cell centre (stage 3 key3 / key4)
// Orbit: ROM camera formula pos = target + dist (cos p sin yaw, sin p, cos p cos yaw); the 4 ROM views are yaw 22.5 + 90 v, pitch 45.
const CEN = new THREE.Vector3(3.5, 0.5, 1.5), DIRW = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // facing 0..3 = N E S W (-z, +x, +z, -x)
const wdir = () => { const [x, z] = DIRW[+$('dir').value]; return new THREE.Vector3(x, 0, z); };
function setOrbit(yaw) {
  const y = yaw * Math.PI / 180, p = +$('pitch').value * Math.PI / 180, d = 12;
  camera.position.set(CEN.x + d * Math.cos(p) * Math.sin(y), CEN.y + d * Math.sin(p), CEN.z + d * Math.cos(p) * Math.cos(y)); camera.up.set(0, 1, 0); camera.lookAt(CEN); camera.updateMatrixWorld();
}
const at = a => { const w = wdir(), A = CEN.clone().addScaledVector(w, -2); return a === 'A' ? A : a === 'E' ? A.addScaledVector(w, 0.5) : CEN.clone().addScaledVector(w, 2); };
const camVecs = () => { const q = camera.quaternion, v = (x, y, z) => { const o = new THREE.Vector3(x, y, z).applyQuaternion(q); return { x: o.x, y: o.y, z: o.z }; }; return { right: v(1, 0, 0), up: v(0, 1, 0), forward: v(0, 0, -1) }; };
const angTable = () => $('s8').checked ? TABLE_STYLE8 : TABLE_KEY2;
function orbitInfo() {
  const cam = camVecs(), w = wdir(), th = effectAngle(angTable(), w, cam), al = groundAzimuth(w, cam);
  $('oinfo').textContent = `yaw ${(+$('yaw').value).toFixed(1)} deg, ROM view ${Math.round(((+$('yaw').value - 22.5) / 90 % 4 + 4) % 4) % 4} (exact when yaw = 22.5 + 90 v and pitch 45) | camera-relative facing c = ${facingIndex(al).toFixed(2)} | handle angle (key2) = ${(((th % 360) + 360) % 360).toFixed(1)} deg`;
}
const stageOf = r => r.part.slot === 1 ? 1 : r.part.slot === 2 ? 2 : r.part.slot ? 3 : 0;
async function seek(n) {
  const tok = this_tok = {}; P.clear();
  const rs = [];
  for (const p of scen) { const r = await P.start(p.id, () => at(p.at), { seed, ...(p.slot === 2 ? { orient: { table: angTable(), dir: wdir() } } : {}) }); if (r) { r.manual = true; r.part = p; rs.push(r); } }
  if (tok !== this_tok) return;
  runs = rs; tick = 0; for (let i = 0; i < n; i++) stepAll();
  const mx = Math.max(60, ...runs.map(r => 120)); $('scrub').max = 150; $('scrub').value = tick;
  draw();
}
let this_tok = null;
// ROM order: the scene runs stage 1 (key1), stage 2 (key2), stage 3 (key3 + key4); a stage starts when the previous stage's effects have no live particle left
const gated = r => $('serial').checked && stageOf(r) > 1 && runs.some(o => stageOf(o) > 0 && stageOf(o) < stageOf(r) && o.fx.alive);
const stepAll = () => { const g = runs.map(gated); runs.forEach((r, i) => { if (!g[i]) r.fx.step(TICK); }); tick++; };
function loop(now) {
  const dt = Math.min(100, now - (last || now)); last = now;
  if (playing && runs.length) {
    acc += dt / 1000 * 30 * +$('speed').value;
    while (acc >= 1) { acc -= 1; stepAll(); if (!runs.some(r => r.fx.alive)) { if ($('loop').checked) seek(0); else playing = false; acc = 0; break; } }
    $('scrub').value = tick;
    if (spin) { $('yaw').value = (+$('yaw').value + dt * 0.03) % 360; setOrbit(+$('yaw').value); $('yawv').textContent = (+$('yaw').value).toFixed(1); }   // the run keeps tracking the world direction (Particles.update)
    draw();
  }
  requestAnimationFrame(loop);
}
function layout() { const v = $('view').value; $('v3').style.display = v === 'raw' ? 'none' : ''; $('vr').style.display = v === '3d' ? 'none' : ''; draw(); }

// ---------- drawing ----------
async function tex2d(table, pal) {
  const key = table + ':' + pal; if (!tex.has(key)) tex.set(key, img(ROOT + 'effects/' + (table === 1 ? cfg.tex1 : cfg.tex[pal])).catch(() => null)); return tex.get(key);
}
const live = () => runs.flatMap(r => r.fx.parts.map(p => ({ p, r }))).filter(({ p }) => p.age >= p.start);
window.__lab = { get runs() { return runs; }, get tick() { return tick; }, seek: n => seek(n), stepAll, select, get items() { return items; }, setKind: v => { $('kind').value = v; $('kind').onchange(); }, setFilter: v => { $('covf').value = v; $('covf').onchange(); } };
let drawBusy = false;
async function draw() {
  if (drawBusy) return; drawBusy = true;
  try {
    P.hold = true; P.update(performance.now()); renderer.render(scene, camera); orbitInfo();
    const L = live();
    $('fc').textContent = `tick ${tick} (display frame ${tick * TICK}) · ${L.length} visible particles · ${runs.some(r => r.fx.alive) ? 'running' : 'ended'}`;
    overlay3d(L); await drawRaw(L); await drawAtlas(L); table(L);
  } finally { drawBusy = false; }
}
function overlay3d(L) {
  const o = $('o3'), g = o.getContext('2d'); g.clearRect(0, 0, 560, 420);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion), u = 0.995 / 32;
  const pr = v => { const w = v.clone().project(camera); return [(w.x + 1) * 280, (1 - w.y) * 210]; };
  g.font = '10px monospace'; g.lineWidth = 1;
  if ($('o-anchor').checked) for (const r of runs) { const [x, y] = pr(at(r.part.at)); g.strokeStyle = '#0f0'; g.beginPath(); g.moveTo(x - 8, y); g.lineTo(x + 8, y); g.moveTo(x, y - 8); g.lineTo(x, y + 8); g.stroke(); }
  if (!$('o-cells').checked && !$('o-nums').checked) return;
  L.forEach(({ p, r }, i) => {
    const o3 = at(r.part.at), ctr = o3.clone().addScaledVector(right, p.x * u).addScaledVector(up, -p.y * u), hw = p.sx * u / 2, hh = p.sy * u / 2, by = p.em.flags & 2 ? 0 : -hh;
    const rot = -p.rot * Math.PI / 180, c = Math.cos(rot), s = Math.sin(rot);
    const pts = [[-hw, by], [hw, by], [hw, by + 2 * hh * (p.em.flags & 2 ? 1 : 1) - (p.em.flags & 2 ? 0 : 0)], [-hw, by + 2 * hh]].map(([x, y]) => { const yy = p.em.flags & 2 ? y : y + hh; return pr(ctr.clone().addScaledVector(right, x * c - yy * s).addScaledVector(up, x * s + yy * c)); });
    if ($('o-cells').checked) { g.strokeStyle = '#ff0'; g.beginPath(); pts.forEach(([x, y], k) => k ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke(); }
    if ($('o-nums').checked) { g.fillStyle = '#fff'; g.fillText(String(i), pr(ctr)[0] - 3, pr(ctr)[1] + 3); }
  });
}
const tint = (im, rect, col, w, h) => {   // texture rect x particle colour (the DS modulates; colour 0..31 per channel)
  const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  g.drawImage(im, rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1], 0, 0, c.width, c.height);
  g.globalCompositeOperation = 'multiply'; g.fillStyle = `rgb(${(col & 31) * 255 / 31},${(col >> 5 & 31) * 255 / 31},${(col >> 10 & 31) * 255 / 31})`; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(im, rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1], 0, 0, c.width, c.height);
  return c;
};
async function drawRaw(L) {
  const z = +$('rz').value, cv = $('cr'); cv.width = 256 * z; cv.height = 192 * z; const g = cv.getContext('2d'); g.imageSmoothingEnabled = false; g.fillStyle = '#0d0f14'; g.fillRect(0, 0, cv.width, cv.height);
  g.save(); g.scale(z, z); const ax = [[128, 120]]; 
  for (const [i, { p, r }] of L.entries()) {
    const em_ = p.em, rect = cfg.rects[em_.table]?.[p.rectIndex], im = rect && await tex2d(em_.table, em_.pal); if (!im) continue;
    const hx = r.part.at === 'A' ? 64 : 192, hy = 120, w = Math.abs(p.sx), h = Math.abs(p.sy);
    const flip = em_.flags & 24, rr = [flip & 8 ? rect[2] : rect[0], flip & 16 ? rect[3] : rect[1], flip & 8 ? rect[0] : rect[2], flip & 16 ? rect[1] : rect[3]];
    const sub = [Math.min(rr[0], rr[2]), Math.min(rr[1], rr[3]), Math.max(rr[0], rr[2]), Math.max(rr[1], rr[3])];
    const t = tint(im, sub, p.col, Math.round(w), Math.round(h));
    g.save(); g.translate(hx + p.x, hy + p.y); g.rotate(-p.rot * Math.PI / 180); g.globalAlpha = p.a31 / 31; g.scale(flip & 8 ? -1 : 1, flip & 16 ? -1 : 1);
    const oy = em_.flags & 2 ? -h : -h / 2; g.drawImage(t, -w / 2, oy, w, h);
    if ($('o-cells').checked) { g.globalAlpha = 1; g.strokeStyle = '#ff0'; g.lineWidth = 1 / z; g.strokeRect(-w / 2, oy, w, h); }
    if ($('o-nums').checked) { g.globalAlpha = 1; g.fillStyle = '#fff'; g.font = '6px monospace'; g.fillText(String(i), -2, oy + h / 2 + 2); }
    g.restore();
  }
  if ($('o-anchor').checked) { g.strokeStyle = '#0f0'; g.lineWidth = 1 / z; for (const x of runs.map(r => r.part.at === 'A' ? 64 : 192)) { g.beginPath(); g.moveTo(x - 5, 120); g.lineTo(x + 5, 120); g.moveTo(x, 115); g.lineTo(x, 125); g.stroke(); } }
  g.restore();
}
async function drawAtlas(L) {
  const cv = $('ca'), g = cv.getContext('2d'), z = 2, legacy = $('o-legacy').checked;
  const pal = L[0]?.p.em.table === 0 ? L[0].p.em.pal : (L.find(x => x.p.em.table === 0)?.p.em.pal ?? 2);
  const t0 = await tex2d(0, pal), t1 = await tex2d(1, 0), lg = legacy ? await img(ROOT + 'effects/' + cfg.atlas[pal]).catch(() => null) : null;
  cv.width = legacy ? 256 * z + 4 : 270 * z; cv.height = 256 * z + 130 * z * (legacy ? 0 : 1); g.fillStyle = '#0d0f14'; g.fillRect(0, 0, cv.width, cv.height); g.imageSmoothingEnabled = false;
  $('acap').textContent = legacy ? `ATLAS (legacy atlas_${String(pal).padStart(2, '0')}.png, 256 wide: two texture rows per line, what the old placeholder cut its sprites from)` : `ATLAS: table 0 = tex_${String(pal).padStart(2, '0')}.png 4bpp 128x256 (top), table 1 = tex_a5i3.png A5I3 128x128 (below, white mask)`;
  const o1 = { x: 0, y: 256 * z + 4 };
  if (legacy) { if (lg) g.drawImage(lg, 0, 0, 256, 256, 0, 0, 256 * z, 256 * z); } else {
    if (t0) g.drawImage(t0, 0, 0, 128, 256, 0, 0, 128 * z, 256 * z);
    if (t1) { g.fillStyle = '#334'; g.fillRect(o1.x, o1.y, 128 * z, 128 * z); g.drawImage(t1, 0, 0, 128, 128, o1.x, o1.y, 128 * z, 128 * z); }
  }
  if ($('o-grid').checked && !legacy) { g.strokeStyle = '#ffffff22'; g.lineWidth = 1; for (let x = 0; x <= 128; x += 8) { g.beginPath(); g.moveTo(x * z, 0); g.lineTo(x * z, 256 * z); g.stroke(); g.beginPath(); g.moveTo(x * z, o1.y); g.lineTo(x * z, o1.y + 128 * z); g.stroke(); } for (let y = 0; y <= 256; y += 8) { g.beginPath(); g.moveTo(0, y * z); g.lineTo(128 * z, y * z); g.stroke(); if (y <= 128) { g.beginPath(); g.moveTo(0, o1.y + y * z); g.lineTo(128 * z, o1.y + y * z); g.stroke(); } } }
  if (legacy) return;
  g.font = '10px monospace';
  L.forEach(({ p }, i) => { const rect = cfg.rects[p.em.table]?.[p.rectIndex]; if (!rect) return; const oy = p.em.table === 1 ? o1.y : 0;
    g.strokeStyle = `hsl(${(i * 47) % 360} 90% 60%)`; g.lineWidth = 1.5; g.strokeRect(rect[0] * z, oy + rect[1] * z, (rect[2] - rect[0]) * z, (rect[3] - rect[1]) * z); g.fillStyle = g.strokeStyle; g.fillText(String(i), rect[0] * z + 2, oy + rect[1] * z + 10); });
}
function table(L) {
  const rows = L.map(({ p, r }, i) => { const e = p.em, ri = p.rectIndex, rect = cfg.rects[e.table]?.[ri] || [0, 0, 0, 0], f = e.flags;
    return `<tr><td>${i}</td><td>${r.part.name}</td><td>${r.fx.ems.findIndex(x => x.em === e)}</td><td>t${e.table} #${ri}</td><td>${rect.join(',')}</td><td>${rect[2] - rect[0]}x${rect[3] - rect[1]}</td><td>${p.sx.toFixed(1)}x${p.sy.toFixed(1)}</td><td>${p.x.toFixed(1)},${p.y.toFixed(1)}</td><td>${p.rot.toFixed(0)}</td><td>${p.a31}/31</td><td>#${(((p.col & 31) * 255 / 31 | 0) << 16 | ((p.col >> 5 & 31) * 255 / 31 | 0) << 8 | (p.col >> 10 & 31) * 255 / 31 | 0).toString(16).padStart(6, '0')}</td><td>${e.table === 1 ? 'A5I3' : 'pal ' + e.pal}</td><td>${f & 8 ? 'flipX ' : ''}${f & 16 ? 'flipY ' : ''}${f & 2 ? 'bottom ' : 'centre '}${f & 0x80 ? 'anim ' : ''}${f & 0x20 ? 'colLerp ' : ''}</td><td>z${p.z - 0x384000 >> 12}</td></tr>`; });
  $('tbl').innerHTML = `<table><tr><th>#</th><th>key</th><th>emitter</th><th>rect</th><th>cell x0,y0,x1,y1</th><th>cell</th><th>quad px</th><th>pos px</th><th>rot</th><th>alpha</th><th>colour</th><th>palette</th><th>flags</th><th>layer</th></tr>${rows.join('')}</table>`;
}
init();
