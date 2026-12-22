// SHARED PREVIEW STAGE for many looping effect previews (Design Review Lab effect gallery, effect composer): ONE WebGL renderer + ONE Particles (textures loaded once);
// every player owns a THREE.Group (two unit boxes + its sprites) that is swapped in for the render, then the frame is copied into the player's 2D canvas.
// Players are paused while off-screen (player.visible = false) and rendered at most `fps` times a second, at most `budget` per animation frame.
import * as THREE from 'three';
import { Particles, Effect, Rng } from './particles.js';
import { compile, makeDur, sceneOf, flatten, prepItem } from './fxcompose.js';
import { TABLE_KEY2, TABLE_STYLE8 } from './effectdir.js';
import { setFrameUV, cameraBasis, idleFrame, actionSeq, seqAt } from '../../fx/spriteanim.js';   // the battle's own sprite animation path (labs/skirmish/stage.js uses the same functions)
import { placeSprite, QUAD_SCALE, bobPhase } from '../../fx/ground.js';

const ROOT = '../../_out/viewer/';
const j = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
const V = (...a) => new THREE.Vector3(...a);
let STAGE = null;
/** The shared stage (created once per page). */
export function getFxStage(opts = {}) { return STAGE ||= createFxStage(opts); }
async function createFxStage({ root = ROOT, w = 240, h = 150 } = {}) {
  const [cfg, waza] = await Promise.all([j(root + 'effects/effects.json'), j('../../_out/data/decoded/Waza.json')]);
  if (!cfg) throw new Error('effects/effects.json missing: python3 tools/effects.py export');
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false }); renderer.setClearColor(0x0d0f14);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, w / h, 0.1, 100); camera.layers.enableAll();
  const grid = new THREE.GridHelper(8, 8, 0x445577, 0x2a3350); grid.position.set(3.5, 0, 1.5); scene.add(grid);
  const st = { root, model: { S: 1 }, camera, fxGroup: new THREE.Group(), timeScale: 1 }, P = new Particles(st);
  if (!(await P.load())) throw new Error('effects/emitters.json missing: python3 tools/effects.py export');
  const dur = makeDur(Effect, Rng, P.data), we = cfg.wazaEffect, hasFx = id => !!P.data.effects[id]?.length;
  const sceneFn = i => { const r = (waza || []).find(x => x.index === i && !x.dummy); return r ? sceneOf(r, we, hasFx) : []; };
  const ctx = { dur, scene: sceneFn }, players = new Set(); let raf = 0, last = 0;
  const setCam = (yaw = 22.5, pitch = 45, dist = 12, c = V(3.5, 0.5, 1.5)) => { const y = yaw * Math.PI / 180, p = pitch * Math.PI / 180; camera.position.set(c.x + dist * Math.cos(p) * Math.sin(y), c.y + dist * Math.sin(p), c.z + dist * Math.cos(p) * Math.cos(y)); camera.up.set(0, 1, 0); camera.lookAt(c); camera.updateMatrixWorld(); };
  /** A looping preview in `canvas` (any size; the frame is scaled). view = { A: [x, z], T: [x, z], yaw, pitch, dist }. */
  function player(canvas, view = {}) {
    const g = new THREE.Group(), g2 = canvas.getContext('2d'), box = (col) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.4), new THREE.MeshBasicMaterial({ color: col })); g.add(m); return m; };
    const pl = { canvas, group: g, visible: true, items: [], runs: [], time: 0, idx: 0, endAt: 0, wait: 0, last: 0, lastDraw: 0, playing: true, speed: 1, view: { A: [1.5, 1.5], T: [5.5, 1.5], yaw: 22.5, pitch: 45, dist: 9, ...view }, token: 0 };
    const bA = box(0x3a78d8), bT = box(0xd8503a);
    const place = () => { const v = pl.view; bA.position.set(v.A[0], 0.3, v.A[1]); bT.position.set(v.T[0], 0.3, v.T[1]); const d = V(v.T[0] - v.A[0], 0, v.T[1] - v.A[1]); pl.dir = d.lengthSq() ? d.normalize() : V(1, 0, 0);
      pl.anchors = { X0: () => V((v.X?.[0] ?? v.T)[0], 0.5, (v.X?.[0] ?? v.T)[1]), X1: () => V((v.X?.[1] ?? v.T)[0], 0.5, (v.X?.[1] ?? v.T)[1]), A: () => V(v.A[0], 0.5, v.A[1]), E: () => V(v.A[0], 0.5, v.A[1]).addScaledVector(pl.dir, 0.5), T: () => V(v.T[0], 0.5, v.T[1]), dir: pl.dir, S: 1, tables: { key2: TABLE_KEY2, style8: TABLE_STYLE8 }, timeScale: 1, follow: false }; };
    place();
    pl.setView = v => { Object.assign(pl.view, v); place(); };
    /** Tiny sample board (Movedex move animation): cells = [{ x, z, col }] flat tiles (world cells), drawn under the units; `actors` = { A, T, X: [] } sprites { map: THREE.Texture, h, w } (replace the boxes). */
    pl.board = (cells = []) => { for (const m of pl.tiles || []) { g.remove(m); m.geometry.dispose(); m.material.dispose(); } pl.tiles = cells.map(c => { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.94), new THREE.MeshBasicMaterial({ color: c.col })); m.rotation.x = -Math.PI / 2; m.position.set(c.x, 0.01, c.z); g.add(m); return m; }); };
    pl.actors = (a = {}) => { for (const s of pl.sprites || []) { g.remove(s); s.material.dispose(); } pl.sprites = {}; bA.visible = bT.visible = !a.A && !a.T;
      for (const k of ['A', 'T']) if (a[k]) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: a[k].map, transparent: true, depthWrite: false })); s.scale.set(a[k].w, a[k].h, 1); s.center.set(0.5, 0); s.userData = a[k]; g.add(s); pl.sprites[k] = s; }
      for (const [i, x] of (a.X || []).entries()) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: x.map, transparent: true, depthWrite: false })); s.scale.set(x.w, x.h, 1); s.center.set(0.5, 0); g.add(s); pl.sprites['X' + i] = s; }
      pl.sprites = Object.assign(pl.sprites, {}); pl.moveActors(); };
    /** GAME sprites as actors (Movedex / Design Review move animation): { A | T | X: [..] } each { entry, sheet (THREE.Texture of entry.sheet), anim (BTP0 json or null), tbl }.
     *  Same idle / attack / hit sequence choice and placement as the battle (fx/spriteanim.js idleFrame / actionSeq / seqAt, fx/ground.js placeSprite); pixels untouched (nearest, alpha-tested).
     *  Poses: pl.acts = { A: { kind: 'attack', t0 }, T: { kind: 'hit', t0 } } (t0 = ms on the player clock pl.time). */
    pl.unitActors = (a = {}) => { for (const s of Object.values(pl.sprites || {})) { g.remove(s); s.material.map?.dispose?.(); s.material.dispose(); } pl.sprites = {}; bA.visible = bT.visible = !a.A && !a.T; pl.acts = {};
      const mk = (k, u) => { const tex = u.sheet.clone(); tex.needsUpdate = true; tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.5 })); sp.scale.set(u.entry.frame_w / u.entry.frame_h * QUAD_SCALE, QUAD_SCALE, 1);
        sp.userData = { unit: true, entry: u.entry, anim: u.anim, tex, tbl: u.tbl || null, st: { phase: bobPhase(k + u.entry.index) }, last: null, mirror: undefined, base: [0, 0, 0] }; setFrameUV(tex, u.entry, 0, false); g.add(sp); pl.sprites[k] = sp; };
      for (const k of ['A', 'T']) if (a[k]) mk(k, a[k]); for (const [i, x] of (a.X || []).entries()) mk('X' + i, x); pl.moveActors(); };
    /** Per drawn frame after the camera is set: pick the frame (idle for the camera angle, or the running action sequence) and place the sprite like the battle does. */
    pl.animate = (now, basis) => { for (const [k, sp] of Object.entries(pl.sprites || {})) { const u = sp.userData; if (!u.unit || !sp.visible) continue;
        const dir = pl.dir || V(1, 0, 0), facing = k === 'A' ? dir : V(-dir.x, 0, -dir.z); let fr = 0, mirror = false;
        const r = idleFrame(u.anim, u.st, facing, basis, now); if (r) { fr = r.frame; mirror = r.mirror; }
        const act = pl.acts?.[k], sq = act && u.anim ? actionSeq(u.anim, act.kind, u.st) : null;
        if (sq) { const q = u.anim.sequences[sq.name], t = (pl.time - act.t0) / 1000 * (u.anim.fps || 60); if (t >= 0 && t < q.total) { fr = seqAt(q, t); mirror = sq.mirror; } }
        if (u.last !== fr || u.mirror !== mirror) { u.last = fr; u.mirror = mirror; setFrameUV(u.tex, u.entry, fr, mirror); }
        placeSprite(sp, u.entry, 1, { frame: fr, tbl: u.tbl, tMs: now, phase: u.st.phase, camPos: camera.position });
        sp.position.x += u.base[0]; sp.position.y += u.base[1]; sp.position.z += u.base[2]; } };
    pl.actorPos = {};   // per-frame offsets set by pl.tick: { A: [dx, dz, dy], T: [...], X0: ... }
    pl.moveActors = () => { const v = pl.view, at = { A: v.A, T: v.T, X0: v.X?.[0], X1: v.X?.[1] }; for (const [k, s] of Object.entries(pl.sprites || {})) { const p = at[k], o = pl.actorPos[k] || [0, 0, 0]; if (!p) { s.visible = false; continue; } s.visible = true; s.position.set(p[0] + o[0], o[2], p[1] + o[1]); if (s.userData?.unit) s.userData.base = [p[0] + o[0], o[2], p[1] + o[1]]; } bA.position.x = v.A[0] + (pl.actorPos.A?.[0] || 0); bT.position.x = v.T[0] + (pl.actorPos.T?.[0] || 0); };
    pl.setItems = items => { items = flatten(items); const ex = (pl.view.X || []).length; pl.items = ex ? items.concat(...items.filter(i => i.phase === 'hit' && i.at === 'T' && !i.off?.abs).map(i => [...Array(ex).keys()].map(n => ({ ...i, at: 'X' + n, seed: i.seed + 7 * (n + 1) })))).sort((a, b) => a.t - b.t) : items;
      pl.hitT = pl.items.find(i => i.phase === 'hit')?.t ?? Infinity; pl.endT = pl.items.reduce((m, i) => Math.max(m, i.t + i.dur), 0); pl.restart(); };
    pl.restart = () => { for (const r of pl.runs) { r.fx.parts = []; r.done?.(false); for (const s of r.sprites.values()) { g.remove(s); s.material.dispose(); } } pl.runs = []; pl.time = 0; pl.idx = 0; pl.wait = 0; pl.token++; pl.last = 0; };
    pl.scene = (romIndex, extra = {}) => pl.setItems(compile([{ op: 'play', src: { move: romIndex }, ...extra }], ctx));
    pl.effect = (id, extra = {}) => pl.setItems(compile([{ op: 'play', src: { effect: id, at: 'T' }, ...extra }], ctx));
    pl.dispose = () => { pl.restart(); players.delete(pl); };
    players.add(pl); return pl;
  }
  function frame(now) {
    raf = requestAnimationFrame(frame); let budget = 8;
    for (const pl of players) {
      if (!pl.visible || !pl.playing || !(pl.items.length || pl.tick)) { pl.last = 0; continue; }
      const dt = pl.last ? Math.min(100, now - pl.last) : 0; pl.last = now;
      if (pl.wait > 0) { pl.wait -= dt; if (pl.wait <= 0) pl.restart(); }
      else {
        pl.time += dt * pl.speed;
        while (pl.idx < pl.items.length && pl.items[pl.idx].t <= pl.time) { const it = pl.items[pl.idx++], { anchor, opts } = prepItem(it, pl.anchors), tok = pl.token; try { pl.onSpawn?.(it); } catch { /* a sound must never break the preview */ } P.start(it.id, anchor, { ...opts, speed: (opts.speed ?? 1) * pl.speed }).then(r => { if (r && tok === pl.token) { r.last = performance.now(); pl.runs.push(r); } }); }
        if (pl.idx >= pl.items.length && !pl.runs.length && pl.time > Math.max(pl.endT || 0, pl.items.length ? pl.items[pl.items.length - 1].t + 80 : 0)) pl.wait = pl.loopGap ?? 500;
      }
      if (budget <= 0 || now - pl.lastDraw < 45) continue; budget--; pl.lastDraw = now;
      if (pl.tick) { pl.actorPos = {}; pl.tick(pl.time, pl); pl.moveActors(); }
      const v = pl.view; const C = v.C ?? [(v.A[0] + v.T[0]) / 2, (v.A[1] + v.T[1]) / 2]; setCam(v.yaw, v.pitch, v.dist, V(C[0], 0.5, C[1]));
      pl.animate?.(now, cameraBasis(camera)); st.fxGroup = pl.group; P.active = pl.runs; P.update(now); scene.add(pl.group);
      const c = pl.canvas; if (renderer.getSize(V2).x !== c.width) renderer.setSize(c.width, c.height, false);
      if (camera.aspect !== c.width / c.height) { camera.aspect = c.width / c.height; camera.updateProjectionMatrix(); }
      renderer.render(scene, camera); scene.remove(pl.group); pl.canvas.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
    }
  }
  const V2 = new THREE.Vector2(); raf = requestAnimationFrame(frame);
  return { P, cfg, waza, ctx, dur, scene: sceneFn, player, players, hasFx, dispose() { cancelAnimationFrame(raf); STAGE = null; renderer.dispose(); } };
}
