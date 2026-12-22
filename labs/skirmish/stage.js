// three.js stage for the skirmish lab: map, cell marks, unit views, floating text, picking, tweens.
// Reuses the viewer's GridModel / GridOverlay / mesh loader / camera framing. All rendering goes through fx/Look
// (Clarity by default, or DS Original): the map and the unit sprites are Look materials; rings, arrows, HP bars, cell
// marks, grid and floating text are overlay-layer objects that Look draws after its post stack (never lit or filtered).
import { QualityRuntime } from './qualityrt.js';
import { WarlordFigure } from './warlordfig.js';
import { attachKeyPan } from '../../fx/keypan.js';
import * as THREE from 'three';
import { blendAngles, panClamp } from './camdrag.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { tolerantCapture } from '../shared/safecapture.js';
import { GridModel, GridOverlay, SIDE_COLORS } from '../viewer/grid.js';
import { tickMapAnim, setMapAnim } from '../viewer/mapanim.js';
import { loadMesh, disposeGroup, frameCamera } from '../viewer/meshload.js';
import { watchContext, releaseRenderer, markTexturesDirty } from '../shared/glrecover.js';
import { Look, markOverlay, OVERLAY_LAYER } from '../../fx/look.js';
import { ReachMark, loadReachData } from './reach.js';
import { PathMark, CellCursor } from './pathmark.js';
import { MoveBanner } from './banner.js';
import { BattleMessage } from './battlemsg.js';
import { CutIn } from './cutin.js';
import { armyOf } from './army.js';
import { loadAnim, setFrameUV, cameraBasis, idleFrame, actionSeq, seqAt } from '../../fx/spriteanim.js';
import { MoveFx } from './movefx.js';
import { CellFx } from './cellfx.js';
import { WeatherFx } from './weatherfx.js';
import { lowestRows, placeSprite, bobPhase, towardCamera } from '../../fx/ground.js';
import { UnitLiquid } from '../../fx/liquidsink.js';
import { setSilhouetteColor, removeSilhouette } from '../../fx/spritedepth.js';
import { loadLookChoice, lookSettings } from '../../fx/lookpref.js';
import { Props } from '../shared/props.js';
import { MapGroups } from '../shared/mapgroups.js';
import { romSky } from '../shared/battlesky.js';
import { attackCamParams, planAttackCam, EASE } from './attackcam.js';
import { reduceMotion } from '../shared/settingsdef.js';   // Reduce screen motion (Settings > Display)

/** Attack camera: pitch added (rad), zoom (distance divisor), ease-in / ease-out (ms at 1x). inMs measured (10 frames), the rest approximated. */
const ATTACK_CAM = { pitch: 15 * Math.PI / 180, zoom: 1.1, inMs: 167, outMs: 280 };
const DIR_VEC = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // N E S W in cell space
const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
// The ROM's sine: = amp * table[(e mod period) * 72 * cycles / period] / 10000, the table holding
// sin(5 deg * i) x 10000 for i = 0..71 (read), so angles step in 5 degrees. `u` = e / period in [0, 1).
const romSin = (u, cycles = 1) => Math.round(Math.sin(Math.PI / 36 * (Math.floor(72 * cycles * u) % 72)) * 10000) / 10000;
// The actor hop / slide (state 2): linear to the target, height + apex *, i.e. a half sine in 5 degree steps.
const hopY = (t, apex) => apex * romSin(t / 2);
// Camera shake: camera state 8 (update), duration table {30, 8, 8, 30} ticks; the look-at is offset by
// mode 0 cycles 2 amp 0x1000, 1 cycles 1 amp 0x2000 vertical, 2 cycles 1 amp 0x2000, 3 cycles 4 amp 0x600 (1 cell = 0x4000).
const SHAKE = [{ ticks: 30, cycles: 2, amp: 0x1000 }, { ticks: 8, cycles: 1, amp: 0x2000, up: true }, { ticks: 8, cycles: 1, amp: 0x2000 }, { ticks: 30, cycles: 4, amp: 0x600 }];
const TICK_MS = 2000 / 60;   // one board tick = 2 frames (adds 1 per 30 Hz update, 2 with the battle-speed option)

function textSprite(text, color, S, big = false, font = null) {
  if (font) {   // the game's 10x14 outlined font (fx/gamefont.js, as labs/shared/dsui), drawn at 1x then scaled; color = [fill, halo]
    const cv = font.draw(text, color[0], color[1]), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = tex.minFilter = THREE.NearestFilter;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    const hh = S * 0.42; sp.scale.set(hh * cv.width / cv.height, hh, 1); sp.renderOrder = 40;
    return markOverlay(sp);
  }
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  const px = big ? 44 : 34;
  ctx.font = `bold ${px}px system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 16, h = px + 14;
  cv.width = w; cv.height = h;
  ctx.font = `bold ${px}px system-ui, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.strokeText(text, w / 2, h / 2 + 1);
  ctx.fillStyle = color; ctx.fillText(text, w / 2, h / 2 + 1);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const hh = S * (big ? 0.55 : 0.4); sp.scale.set(hh * w / h, hh, 1); sp.renderOrder = 40;
  return markOverlay(sp);
}

const STATUS_TAG = ['', 'PAR', 'SLP', 'PSN', 'TOX', 'BRN', 'CNF', 'FRZ', 'INV', '???'];   // [G] 3-letter tags of the Modern HUD bar; the DS HUD uses the game's own icons
const KO_HIDE_FRAMES = 8;   // [OBS] frames from the KO puff's spawn to the sprite being hidden
export class Stage {
  constructor(host, dataRoot) {
    this.host = host; this.root = dataRoot; loadReachData(dataRoot);   // reach.json: the range stripes (tools/reach.py)
    // antialias only affects the overlay pass (it draws straight to the screen); the scene goes through Look's own targets
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setClearColor(0x14171f);
    renderer.localClippingEnabled = true;   // the liquid sink mask (fx/liquidsink.js) is a clip plane
    host.appendChild(renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 1, 10000);
    this.camera.position.set(0, 100, 100);
    this.controls = new OrbitControls(this.camera, tolerantCapture(renderer.domElement));   // Firefox NotFoundError on releasePointerCapture (shared/safecapture.js)
    this.detachPan = attachKeyPan(this.camera, this.controls);   // WASD / arrow keys pan
    this.controls.addEventListener('start', () => { this.cam = null; this.followId = null; });   // the user takes the camera: no cinematic, no follow
    addEventListener('keydown', e => { if (/^(Key[WASD]|Arrow)/.test(e.code) && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) { this.cam = null; this.followId = null; } });
    this.controls.enableDamping = false; this.controls.maxPolarAngle = Math.PI * 0.49;
    this.look = new Look(renderer, this.scene, this.camera, { waterIds: [2], lavaIds: [1] });
    this.lookName = loadLookChoice(); this.quality = new QualityRuntime(this);   // Quality tier (qualityrt.js): applies the Look with the tier on top
    this.look.applyLook(this.quality.settings(lookSettings(this.lookName)));
    this.mapGroup = new THREE.Group(); this.scene.add(this.mapGroup);
    this.unitGroup = new THREE.Group(); this.scene.add(this.unitGroup);
    this.fxGroup = new THREE.Group(); this.scene.add(this.fxGroup);
    this.props = new Props(dataRoot, this.look); this.scene.add(this.props.group);   // gimmick objects of the battle (labs/shared/props.js)
    this.groups = new MapGroups(this.look);       // map materials the game fades with gimmick states (labs/shared/mapgroups.js)
    this.propsReady = this.props.load();
    this.model = null; this.overlay = null; this.meshRoot = null; this.marks = {};
    this.views = new Map(); this.sheets = new Map(); this.loader = new THREE.TextureLoader(); this.paused = false; this.lastRaf = 0; this.fps = { n: 0, t0: performance.now(), v: 0 };
    this.mapAnimOn = true; this.tweens = []; this.timeScale = 1; this.frame = 0; this.loadToken = 0; this.framedAtZero = false;
    this.fx = new MoveFx(this); this.banner = new MoveBanner(this); this.msg = new BattleMessage(this); this.cutin = new CutIn(this); this.warfig = new WarlordFigure(this);
    // lab-only board aids (/ S-20 / S-21): options, off by default; main.js binds the Settings checkboxes
    this.opts = { rings: false, grid: false, hlFill: false, atkTint: false, dmgSpread: false,
      dimActed: false, fastWalk: new URLSearchParams(location.search).get('fastwalk') === '1' };   // dimActed: lab aid, see setDim
    this.cursor = new CellCursor(this);
    this.cellfx = new CellFx(this);   // design cell effect layers (cellfx.js)
    this.weather = new WeatherFx(this);   // lingering battle weather look (weatherfx.js), told by game.js from the core's zone
    this.ptr = { x: 0, y: 0, inside: false };
    this.hoverCell = null; this.onHover = null; this.onClick = null;
    new ResizeObserver(() => this.resize()).observe(host); this.resize();
    this._bindPointer();
    // GL context loss (shared/glrecover.js): stale deletes are no-ops, a restore re-uploads / re-sizes / redraws
    this.glWatch = watchContext(renderer.domElement, renderer.getContext(), { log: m => console.warn(m), onLost: () => this.onGlLost?.(), onRestored: () => this.recoverGl() });
    const loop = () => { if (this.disposed) return; requestAnimationFrame(loop); this.lastRaf = performance.now(); this.tick(); };
    requestAnimationFrame(loop);
    // keeps tweens/AI moving when rAF is throttled (background tab); no rendering there
    this.bgTimer = setInterval(() => { if (!this.disposed && performance.now() - this.lastRaf > 250) this.update(performance.now()); }, 100);
  }

  /** After a context restore (three.js has re-created its own state): re-apply the Look (post targets, DS target), re-upload every texture, re-measure, and let the page redraw its 2D layers (onGlRestored). */
  recoverGl() {
    if (this.disposed) return;
    try { this.look.applyLook(this.quality.settings(lookSettings(this.lookName))); } catch (e) { console.warn('[gl] look re-apply failed', e); }
    markTexturesDirty(this.scene); this._dpr = 0; this.resize();
    try { this.onGlRestored?.(); } catch (e) { console.warn('[gl] onGlRestored failed', e); }
  }
  /** Release this stage for good (idempotent): stop the loops, give the GL context back at once. The page (a run battle iframe) calls it when the battle ends so no renderer outlives its battle. */
  dispose() {
    if (this.disposed) return false; this.disposed = true; clearInterval(this.bgTimer); this.glWatch?.off();
    try { this.detachPan?.(); } catch { /* ignore */ } try { this.controls?.dispose?.(); } catch { /* ignore */ }
    try { this.look?.dispose?.(); } catch { /* ignore */ }
    return releaseRenderer(this.renderer);
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1; if (this._dpr && dpr !== this._dpr) this.setLook(this.lookName);   // moved to another screen / browser zoom: the tier's pixel ratio cap is re-applied
    this._dpr = dpr;
    this.look.resize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.framedAtZero && this.meshRoot) { this.framedAtZero = false; this.reframe(); }
  }
  reframe() {
    if (!this.meshRoot) return;
    if (!this.host.clientWidth) { this.framedAtZero = true; return; }
    frameCamera(this.camera, this.controls, this.meshRoot, this.model);
    // home angle (Zoom button resets to it, DQ-U6) and the pan limit: the grid plus one cell all round (camdrag.js)
    const sp = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target)); this.homeView = { theta: sp.theta, phi: sp.phi };
    const bb = this.model.bounds(), m = this.model.S; this.panBox = { minX: bb.min.x - m, maxX: bb.max.x + m, minZ: bb.min.z - m, maxZ: bb.max.z + m };
  }
  /** The Orbit button: a plain drag orbits while on, pans while off (session only; camdrag.js). Right / Shift drag always orbit. */
  setOrbitMode(on) { this.orbitOn = !!on; this.onOrbitMode?.(this.orbitOn); }

  // ---------- map ----------
  async loadMap(entry, grid) {
    const token = ++this.loadToken;
    const obj = entry.build ? await entry.build() : await loadMesh(this.root, entry);   // a generated arena (labs/skirmish/genboard.js) carries its own prebuilt mesh
    if (token !== this.loadToken) return false;
    this.props.clear(); this.clearUnits(); this.clearMarks(); this._dropGhost(); this.setPathPreview(null); this.followId = null;
    if (this.overlay) { this.mapGroup.remove(this.overlay.group); this.overlay.dispose(); }
    this.look.clearMap(); disposeGroup(this.mapGroup);
    this.model = new GridModel(grid);
    this.meshRoot = obj; this.mapGroup.add(obj);
    setMapAnim(obj, this.mapAnimOn);
    this.model.sampleSurface(obj);                 // measured on the original mesh, before Look swaps in its materials
    this.look.setRomSky(romSky(this.skyRecords, entry.skyId || entry.id));   // the game's own battle sky (Map.dat) as default; no record / all zero = Clarity sky
    this.look.setMap(obj, this.model);
    this.groups.setMap(entry.id, obj);
    this.overlay = new GridOverlay(this.model); markOverlay(this.overlay.group); this.mapGroup.add(this.overlay.group);
    this.overlay.fill.visible = false;             // still raycastable, but no terrain tint
    this.overlay.outline.material.opacity = 0.25; this.overlay.outline.visible = this.opts.grid;   // lab grid lines (option)
    this.overlay.markers.visible = false; this.overlay.labels.visible = false;
    this.hoverCell = null; this.cursor.set(null);
    this.cellfx.setMap();
    this.reframe();
    return true;
  }

  // ---------- gimmick objects (the live pool of the battle, labs/skirmish/objects.js) ----------
  /** Show the objects of a battle (list from objects.js objectItems); resolves to the number drawn (0 without the prop art). */
  async setObjects(list) {
    await this.propsReady;
    if (!this.model || !this.props.available) return 0;
    const model = this.model;
    const n = await this.props.placeList(model, list);
    return model === this.model ? n : 0;
  }
  /** Map material groups for the battle's instance pool (`objs` = BattleState.objects): `init` at battle start, else a fade to the new states. */
  syncMapGroups(objs, init = false) { const list = (objs || []).filter(o => o.alive !== false); init ? this.groups.init(list) : this.groups.sync(list); }
  /** An object changed state / lift (objectChanged): redraw it. */
  async changeObject(item, holdMs = 0) { await this.propsReady; if (this.props.available) await this.props.replace(item, holdMs); }
  /** Lift objects raise their cells: `cells` = [{x, y}], `h100` = the lift in 1/100 height units (core Cell.l /
   *  liftHeight). Units standing there glide to the new height over the prop's redraw (`animate`, [G] 300 ms: the game's lift motion is not decoded). */
  async setCellLift(cells, h100, animate = false) {
    const m = this.model; if (!m) return;
    const w = h100 / 100 * (this.props.gim?.heightScale ?? 25) * (m.S / 100);
    const movers = [];
    for (const c of cells) {
      const key = c.x + ',' + c.y, from = m.liftOf(c.x, c.y);
      if (w) m.cellLift.set(key, w); else m.cellLift.delete(key);
      for (const v of this.views.values()) if (!v.dead && v.x === c.x && v.y === c.y) movers.push([v, from]);
    }
    if (!movers.length) return;
    if (!animate) { for (const [v] of movers) this._place(v, v.x, v.y); return; }
    await this.tween(300, t => { for (const [v, from] of movers) {
      this._place(v, v.x, v.y); v.group.position.y -= (w - from) * (1 - t); } });
    for (const [v] of movers) this._place(v, v.x, v.y);
  }
  /** Length in ms of an object's joint animation (the gimmick 91's opening before it is destroyed). */
  objectAnimMs(key, anim = 0) { return this.props?.jointMs ? this.props.jointMs(key, anim) : 0; }
  /** A gimmick effect: (the type's w18_c) / (n cells) map the key
   *  (Gimmick w18_b / w18_c) through data/WazaEffect.dat (record[key] low 9 bits) to an effect.bin id and spawn it with on the cell: the
   *  handle at the cell centre + half a cell up, a whole cell for ids 0xCA..0xCE. With `wait` the caller waits for the particles to end (the ROM's
   *  wait loop on the manager's active count, at most 180 frames). Key 255 = none. [open] the sound (WazaEffect byte 2) is not played. */
  async objectEffect(cell, key, wait = true) {
    const P = this.fx?.particles; if (!P || key == null || key >= 255 || !this.model || !cell) return false;
    if (!(await P.load())) return false;
    const rec = P.cfg?.wazaEffect?.[key]; if (!rec) return false;
    const id = rec[0], at = this.model.standUnit(cell.x, cell.y).clone(); at.y += this.model.S * (id >= 0xCA && id <= 0xCE ? 1 : 0.5);
    const run = P.play(id, () => at);
    if (!wait) return true;
    return Promise.race([run, new Promise(r => setTimeout(r, 3000 / this.timeScale))]);
  }
  /** An effect at the screen centre: with [sp] = 1 (gimmick 70's w18_c). Here at the camera's look-at point
   *  [L: the DS handle is screen-anchored, not a world point]. */
  async screenEffect(key) {
    const P = this.fx?.particles; if (!P || key == null || key >= 255 || !(await P.load())) return false;
    const rec = P.cfg?.wazaEffect?.[key]; if (!rec) return false;
    const at = this.controls.target.clone(); if (this.model) at.y += this.model.S * 0.5;
    return Promise.race([P.play(rec[0], () => at), new Promise(r => setTimeout(r, 3000 / this.timeScale))]);
  }
  /** An object was destroyed: its prop disappears at once (detaches the prop from its model, no effect of its own). */
  removeObject(key) { this.props.remove(key); }
  /** A rolling object (objectRolled) moves its prop over `path` ([{x, y}]), `frames` per cell at 60 fps (the command's frame count:
   * Ball 8 per cell, Boulder 6, Log 4 x n for the whole path). No spin: the commands only translate the prop
   *  (table, H.6): 6 lerps from the command cell to the instance's cell, 9 from the instance's cell to the command cell (then its
   *  active flag := 0), 0x13 (the Ball, one per cell) lerps from +0x37C to the command cell plus, a 1.5-cell hop: `apex` in cells.
   *  The KO toss is command 7: from the victim's cell to the box's, apex 0x4000, 10 frames. The prop keeps its own lift; the caller redraws / removes it after. */
  async rollObject(key, path, frames, apex = 0, cmdPerCell = false) {
    const m = this.model; if (!m || !path.length) return;
    // The Boulder (prop 77, flag 0xB) is the one rolling prop whose own joint animation (a full turn about its roll axis, BCA0 57 frames) is driven by the
    // command's progress (length * elapsed / total): one turn per command = per cell with a cell list (command 6 x 6 frames),
    // one turn over the whole path in the Log branch (command 6, 4 n frames). Other props are translated only.
    const spin = this.props?.available && this.props.items.some(it => it.key === key && it.nnn === 77);
    if (spin && !cmdPerCell) this.props.command(key, 6, frames * path.length);
    const nodes = this.props.items.filter(it => it.key === key).map(it => it.holder || it.mesh || it.decal).filter(Boolean);
    if (!nodes.length) return;
    for (const n of nodes) {
      const base = n.position.clone(), o = n.userData.obj || this.props.items.find(it => it.key === key)?.obj;
      let a = base.clone(), dy = o ? base.y - m.stand(o.x, o.y, 0).y : 0;
      for (const c of path) {
        const b = m.stand(c.x, c.y, 0); b.y += dy;
        const from = a.clone();
        if (spin && cmdPerCell && n === nodes[0]) this.props.command(key, 6, frames);
        await this.tween(frames * 1000 / 60, t => { n.position.lerpVectors(from, b, t); n.position.y += hopY(t, apex) * m.S; });
        a = b;
      }
    }
  }
  /** A Ball made by the dropper: command 0x12 (frames 40): q = frames / 4; for t < q the prop falls linearly from 0xF000 (3.75 cells) above
   *  its cell, then three bounces of q frames each, with amp 0x8000 / 0x4000 / 0x2000 (2, 1, 0.5 cells); the Ball type's sound w20_b + 0x22
   *  plays at each landing (not played here). */
  async dropObject(key, frames = 40) {
    const m = this.model; if (!m) return;
    const nodes = this.props.items.filter(it => it.key === key).map(it => it.holder || it.mesh || it.decal).filter(Boolean);
    if (!nodes.length) return;
    const base = nodes.map(n => n.position.clone()), q = Math.floor(frames / 4), S = m.S;
    await this.tween(frames * 1000 / 60, t => {
      const e = Math.min(Math.floor(t * frames), frames - 1), k = Math.min(Math.floor(e / q), 3), u = (e % q) / q;
      const dy = k === 0 ? 3.75 * (1 - u) : hopY(u, [0, 2, 1, 0.5][k]);
      nodes.forEach((n, i) => n.position.set(base[i].x, base[i].y + dy * S, base[i].z));
    });
    nodes.forEach((n, i) => n.position.copy(base[i]));
  }
  /** Camera -> gimmick 116 carry: the gimmick 116 `key` is set on the unit's cell and runs three commands (P = the command cell's point): 0x0F at the unit's cell, 12 frames, down from P + 0x10000 to P + 0x2000; 0x10 at the destination, 60 frames
   *  in thirds: up at its own cell to + 0x10000, across at that height, down at the destination to + 0x2000, the actor hanging 0x2000 below it until it
   *  is set on the destination; 0x11 there, 12 frames, back up to + 0x10000. `onLift` runs as 0x10 starts (the 60-tick pan, not awaited). Waits: each
   *  command. Flag-4 prop: drawn only while a command addresses it or keeps it (0x0F / 0x10), so it is gone after 0x11 (the caller removes it). */
  async craneCarry(key, id, from, to, onLift) {
    const m = this.model, v = this.views.get(id); if (!m || !v) return;
    const it = this.props.items.find(i => i.key === key), n = it && (it.holder || it.mesh || it.decal), S = m.S;
    const P = m.stand(from.x, from.y, 0), Q = m.stand(to.x, to.y, 0), du = m.standUnit(from.x, from.y).y - P.y;
    const up = (p, k) => p.clone().setY(p.y + k * S);
    const put = (p, carry) => { if (n) n.position.copy(p); if (carry) { v.group.position.copy(p); v.group.position.y += du - 0.5 * S; } };
    await this.tween(12000 / 60, t => put(up(P, 4 - 3.5 * t)));
    onLift?.();
    await this.tween(20000 / 60, t => put(up(P, 0.5 + 3.5 * t), true));
    await this.tween(20000 / 60, t => put(P.clone().lerp(Q, t).setY(P.y + 4 * S), true));
    await this.tween(20000 / 60, t => put(up(Q, 4 - 3.5 * t), true));
    v.x = to.x; v.y = to.y; this._place(v, to.x, to.y);
    await this.tween(12000 / 60, t => put(up(Q, 0.5 + 3.5 * t)));
  }
  /** gimmick 54 step-on : per path cell the ice plays command 0x0E (x / z lerp from the cell it left to
   *  the new one, y held at the new cell's height) over `frames[k]` frames, each awaited; the rider's actor is attached to the prop from the first step
   *  (offset 0) and set on the last cell at the end. `h100`: the ice's lift, moved from the first cell to the last (Cell.l). */
  async driftCarry(key, id, from, path, frames, h100) {
    const m = this.model, v = this.views.get(id); if (!m || !path.length) return;
    const it = this.props.items.find(i => i.key === key), n = it && (it.holder || it.mesh || it.decal);
    const dy = n ? n.position.y - m.stand(from.x, from.y, 0).y : 0, du = m.standUnit(from.x, from.y).y - m.stand(from.x, from.y, 0).y;
    let a = from;
    for (let k = 0; k < path.length; k++) {
      const c = path[k], P = m.stand(a.x, a.y, 0), Q = m.stand(c.x, c.y, 0);
      await this.tween(frames[k] * 1000 / 60, t => {
        const p = P.clone().lerp(Q, t).setY(Q.y);
        if (n) n.position.set(p.x, p.y + dy, p.z);
        if (v) v.group.position.set(p.x, p.y + du, p.z);
      });
      a = c;
    }
    const to = path[path.length - 1];
    await this.setCellLift([from], 0, false); await this.setCellLift([to], h100, false);
    if (v) { v.x = to.x; v.y = to.y; this._place(v, to.x, to.y); }
  }
  /** Terrain of cells changed (terrainChanged): the stage's grid model and the overlay colours follow. The game does NOT repaint the map mesh either: a
   *  burnt fire pillar only swaps its prop (flame OBJ009 -> burnt decal OBJ043) and writes terrain 27 as rule data. */
  setTerrain(cells) {
    if (!this.model) return;
    for (const c of cells) {
      const cell = this.model.cell(c.x, c.y); if (!cell) continue;
      cell.terrain = c.terrain; cell.passClass = c.passClass;
      this.overlay?.recolor(cell);
    }
  }
  /** A unit carried by an object (transported): glide for a lift / ramp / gate sweep, fade out and in for a warp / cube / passage
   *  [G: the lift / sweep glides; gimmick 116 is drawn by craneCarry]. */
  async transport(id, kind, from, to) {
    const v = this.views.get(id); if (!v) return;
    // the unit's actor move: frames = table[kind], then the per-kind step hops
    // to the cell with apex r3 (1 cell = 0x4000): gimmick 51 and the gimmick 48 teleport kind 3 (10 frames, 0x6000), the
    // gimmick 70 kind 4 (15, 0xF000), gimmick 108 kind 9 (20, 0x6000), which starts 0x6000 below the destination
    // after the actor was hidden at the source. The hop curve is the slide state 2: apex x the ROM's half sine (hopY).
    // gimmick 112: the rotation was slid by the 'turned' event (actorMove kind 0xF), the relocation only sets the cell; a unit shoved out of a closing Fence hops
    // with kind 3 (frames -1)
    if (kind === 'wheel' || kind === 'drift') { v.x = to.x; v.y = to.y; this._place(v, to.x, to.y); return; }   // drift: ridden by driftCarry
    const HOP = { ice: [10, 1.5], teleport: [10, 1.5], fence: [10, 1.5], gust: [15, 3.75], roulette: [20, 1.5] }[kind];
    if (HOP) {
      const S = this.model.S, b = this.model.standUnit(to.x, to.y), a = kind === 'roulette' ? b.clone().setY(b.y - 1.5 * S) : this.model.standUnit(from.x, from.y);
      if (kind === 'roulette') { await this.tween(160, t => this._fade(v, 1 - t)); this._fade(v, 1); }
      await this.tween(HOP[0] * 1000 / 60, t => { v.group.position.lerpVectors(a, b, t); v.group.position.y += hopY(t, HOP[1]) * S; });
    } else if (kind === 'lift' || kind === 'ramp' || kind === 'sweep') {
      const a = this.model.standUnit(from.x, from.y), b = this.model.standUnit(to.x, to.y), arc = kind === 'ramp' ? this.model.S * 0.6 : 0;
      // sweep: the gate slide, 16 frames
      await this.tween(kind === 'ramp' ? 420 : kind === 'sweep' ? 16000 / 60 : 300, t => { v.group.position.lerpVectors(a, b, t); v.group.position.y += Math.sin(Math.PI * t) * arc; });
    } else {
      await this.tween(160, t => this._fade(v, 1 - t));
      v.x = to.x; v.y = to.y; this._place(v, to.x, to.y);
      await this.tween(160, t => this._fade(v, t));
    }
    this._fade(v, 1); v.x = to.x; v.y = to.y; this._place(v, to.x, to.y);
  }

  /** The unit actor move for the kinds the joint-prop events use:
   *  frames = table[kind], apex r3 of the hop per kind (step, 1 cell = 0x4000): 1 own cell 0x800 (4 f), 3 destination 0x6000
   *  (10 f), 4 destination 0xF000 (15 f), 8 own cell 0x6000 then 0x6000 below it (20 f; the actor stays sunk and is hidden here), 9 from 0x6000 below the
   *  destination (20 f, set there at once), 0xF a flat slide (with kinds 13 / 14; `frames` given by the caller, 15 for the gimmick 112).
   *  The hop: the slide state 2 update adds apex x (hopY, 5 degree steps). */
  async actorMove(id, kind, to, frames = 0) {
    const v = this.views.get(id); if (!v || !this.model) return;
    const S = this.model.S, own = this.model.standUnit(v.x, v.y), dst = this.model.standUnit(to.x, to.y);
    const K = { 1: [4, 0.125, own, own], 3: [10, 1.5, own, dst], 4: [15, 3.75, own, dst], 8: [20, 1.5, own, own.clone().setY(own.y - 1.5 * S)],
      9: [20, 1.5, dst.clone().setY(dst.y - 1.5 * S), dst], 15: [frames || 15, 0, own, dst] }[kind];
    if (!K) return;
    if (kind === 9) { v.group.visible = true; this._fade(v, 1); }
    await this.tween(K[0] * 1000 / 60, t => { v.group.position.lerpVectors(K[2], K[3], t); v.group.position.y += hopY(t, K[1]) * S; });
    if (kind === 8) { v.group.visible = false; return; }
    v.x = to.x; v.y = to.y; this._place(v, to.x, to.y);
  }
  /** Object command on a drawn prop (labs/shared/props.js `command`); returns the command's length in ms. */
  objectCommand(key, cmd, frames = -1, at = null) { return this.props?.available ? this.props.command(key, cmd, frames, at) : 0; }

  // ---------- coloured cell marks ----------
  setMarks(name, cells, color, opacity = 0.5, lift = 0.07) {
    let m = this.marks[name];
    if (m) { this.fxGroup.remove(m); m.geometry.dispose(); m.material.dispose(); delete this.marks[name]; }
    if (!cells.length || !this.model) return;
    const pos = new Float32Array(cells.length * 12), idx = [];
    cells.forEach((c, i) => {
      const cell = this.model.cell(c.x, c.y); if (!cell) return;
      this.model.corners(cell, this.model.S * lift).forEach((p, j) => pos.set([p.x, p.y, p.z], i * 12 + j * 3));
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
    m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide,
      depthWrite: false, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));   // objects / walls in front hide it
    m.frustumCulled = false; m.renderOrder = 8; markOverlay(m); this.fxGroup.add(m); this.marks[name] = m;
  }
  clearMarks() { for (const k of Object.keys(this.marks)) this.setMarks(k, []); this.setReach([], true); }
  /** Move-range highlight (original look: scrolling bands + border, labs/skirmish/reach.js). An empty list fades the current one
   *  out over 6 frames (`instant` removes it at once). */
  setReach(cells, instant = false) {
    this.reachFading ||= [];
    if (this.reachMark) { if (instant) this.reachMark.dispose(); else { this.reachMark.fade(); this.reachFading.push(this.reachMark); } this.reachMark = null; }
    if (instant) { for (const r of this.reachFading) r.dispose(); this.reachFading = []; }
    if (cells.length && this.model) {
      this.reachMark = new ReachMark(this, cells);
    }
  }
  _updateReach(now) {
    if (!this.reachMark && !(this.reachFading && this.reachFading.length)) return;
    const dt = this._reachT == null ? 0 : Math.min(5, (now - this._reachT) / 1000 * 60); this._reachT = now;
    const f = new THREE.Vector3().subVectors(this.controls.target, this.camera.position); f.y = 0;
    const dir = new THREE.Vector2(f.x, f.z); if (dir.lengthSq() < 1e-6) dir.set(0, 1); dir.normalize();
    this.reachMark?.update(now, dir, 0);
    this.reachFading = (this.reachFading || []).filter(r => { if (r.update(now, dir, dt)) return true; r.dispose(); return false; });
  }

  // ---------- path preview + ghost (original: chevrons along the path, brackets on the destination, translucent copy of the unit) ----------
  /** Show the planned path of unit `id` ([{x,y}...] from its tile to the hovered destination) with the ghost on the last tile; null clears. */
  setPathPreview(id, path) {
    const key = path ? id + ':' + path.map(c => c.x + ',' + c.y).join(';') : '';
    if (key === this._pathKey) return;
    this._pathKey = key;
    this.pathMark?.dispose(); this.pathMark = null;
    if (!path || path.length < 2 || !this.model) { this._setGhost(null); return; }
    this.pathMark = new PathMark(this, path);
    this._setGhost(id, path[path.length - 1]);
  }
  _setGhost(id, cell) {
    const g = this.ghost;
    if (id == null) { if (g) g.rec.sprite.visible = false; this.ghostCell = null; return; }
    const v = this.views.get(id); if (!v) return;
    if (!g || g.id !== id) {
      if (g) this._dropGhost();
      const tex = v.tex.clone(); tex.needsUpdate = true; tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
      const rec = this.look.makeUnit(tex, v.entry, this.model.S); rec.managed = true;
      removeSilhouette(rec.silhouette); rec.silhouette = null;           // no see-through outline for the ghost
      const group = new THREE.Group(); group.add(rec.sprite); this.unitGroup.add(group);
      rec.sprite.raycast = () => {};                                      // never picked
      this.look.units.push(rec); this.look.applyLook(this.look.s);
      this.ghost = { id, rec, group, v };
    }
    const gh = this.ghost; gh.rec.sprite.visible = true;
    gh.rec.mod.opacity = gh.rec.ds.opacity = 0.5;                         // translucent copy (the look's ordered-dither fade)
    this.ghostCell = cell;
    gh.group.position.copy(this.model.standUnit(cell.x, cell.y));
  }
  _dropGhost() {
    const g = this.ghost; if (!g) return;
    const i = this.look.units.indexOf(g.rec); if (i >= 0) this.look.units.splice(i, 1);
    this.unitGroup.remove(g.group); g.rec.sprite.geometry.dispose(); g.rec.ds.dispose(); g.rec.mod.dispose(); g.rec.tex.dispose(); this.ghost = null;
  }
  _updateGhost(now) {
    this.pathMark?.update(now);
    this.cursor.update(!!this.pathMark);           // the destination brackets replace the cursor's while a path is shown
    const g = this.ghost; if (!g) return;
    const v = this.views.get(g.id);
    if (!v || v.dead) { g.rec.sprite.visible = false; return; }
    if (!this.ghostCell) return;
    setFrameUV(g.rec.tex, v.entry, v.lastFrame ?? 0, v.mirror);
    placeSprite(g.rec.sprite, v.entry, this.model.S, { frame: v.lastFrame ?? 0, tbl: v.tbl, cell: this.model.cell(this.ghostCell.x, this.ghostCell.y),
      tMs: now, phase: v.bobPhase, toCam: this._toCam, camPos: this.camera.position });
  }

  // ---------- camera follow (original: the camera eases to the acting unit while it moves / attacks) ----------
  /** Follow unit `id` with the orbit target (camera and target shift together: the user's zoom and angle are kept). */
  follow(id) { clearTimeout(this._followEnd); this.followId = id; this._followT = null; }
  /** Stop following after `delay` ms (lets the ease settle). */
  unfollow(delay = 600) { clearTimeout(this._followEnd); this._followEnd = setTimeout(() => { this.followId = null; }, delay / this.timeScale); }
  _updateFollow(now) {
    const dt = this._followT == null ? 0 : Math.min(0.1, (now - this._followT) / 1000); this._followT = now;
    const v = this.followId != null && this.views.get(this.followId);
    if (!v || v.dead || this.userDragging || this.cam) return;
    const to = this.model.center(v.x, v.y, 0).clone(), p = v.group.position;
    to.set(p.x, to.y, p.z);                                  // the live (walking) position
    const k = 1 - Math.exp(-dt / 0.18), d = to.sub(this.controls.target).multiplyScalar(k);
    this.camera.position.add(d); this.controls.target.add(d);
  }

  // ---------- lower-dock camera buttons (UI-3) ----------
  /** Y "swap" button (`lo` 241): one tap turns the view 90 degrees about the look-at point [E: tut_e taps on the rotate icon; direction and ease [G]]. */
  async rotateView(sign = 1) {
    if (!this.model || this.cam || this._turning) return;
    this._turning = true;
    const t0 = this.controls.target.clone(), off = this.camera.position.clone().sub(t0); let done = 0;
    await this.tween(240, t => { const a = (t - done) * sign * Math.PI / 2; done = t; off.applyAxisAngle(new THREE.Vector3(0, 1, 0), a); this.camera.position.copy(this.controls.target).add(off); this.controls.update(); });
    this._turning = false;
  }
  /** Y magnifier button (`lo` 236): toggles a closer view of the look-at point [L: the original's zoom steps are not traced; the factor is [G]]. */
  async zoomToggle() {
    if (!this.model || this.cam || this._turning) return;
    this._turning = true;
    const f = this._zoomed ? 1 / 0.6 : 0.6; this._zoomed = !this._zoomed; const zms = reduceMotion() ? 0 : 240;
    // the button also resets the view angle to the default one (DQ-U6; design choice, not ROM): the angle blends to the framed home angle while the distance scales
    const t0 = this.controls.target.clone(), s0 = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(t0)), r1 = THREE.MathUtils.clamp(s0.radius * f, this.controls.minDistance, this.controls.maxDistance), sp = new THREE.Spherical();
    await this.tween(zms, t => {
      const a = this.homeView ? blendAngles({ theta: s0.theta, phi: s0.phi }, this.homeView, t) : { theta: s0.theta, phi: s0.phi };
      sp.set(s0.radius + (r1 - s0.radius) * t, a.phi, a.theta); this.camera.position.copy(t0).add(new THREE.Vector3().setFromSpherical(sp)); this.controls.update();
    });
    this._turning = false;
  }

  // ---------- gimmick camera ----------
  /** Camera pan: camera state 1 (set, update) moves the look-at LINEARLY from where it is to the
   *  cell's centre over `ticks` board ticks; the call first waits (up to 180 frames) for running particle effects. Here the orbit target and the camera shift
   *  together, so the user's zoom and angle are kept (S-31). Resolves at the end (the callers pass wait = 1). */
  async panTo(cell, ticks) {
    if (!this.model || !cell || this.userDragging || this.cam) return;
    this.followId = null; this.camCell = { x: cell.x, y: cell.y };   // the look-at cell (camera bytes +0x54 / +0x55, read back)
    const c = this.model.center(cell.x, cell.y, 0), t0 = this.controls.target.clone(), to = new THREE.Vector3(c.x, t0.y, c.z), d = to.clone().sub(t0);
    let done = 0;
    await this.tween(reduceMotion() ? 0 : ticks * TICK_MS, t => { const k = d.clone().multiplyScalar(t - done); done = t; this.camera.position.add(k); this.controls.target.add(k); });
  }
  /** Camera shake and its wait (SHAKE): the look-at swings along world x or z (z when the view index is odd:
   *  here the axis nearer to the screen's horizontal), or up for mode 1, and ends back on its cell. */
  async shake(mode) {
    const m = SHAKE[mode]; if (!m || !this.model || reduceMotion()) return;   // Reduce screen motion: no shake
    const S = this.model.S, right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const axis = m.up ? new THREE.Vector3(0, 1, 0) : Math.abs(right.x) >= Math.abs(right.z) ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    let prev = 0;
    await this.tween(m.ticks * TICK_MS, t => {
      const off = t >= 1 ? 0 : m.amp / 0x4000 * S * romSin(t, m.cycles), k = axis.clone().multiplyScalar(off - prev); prev = off;
      this.camera.position.add(k); this.controls.target.add(k);
    });
  }

  // ---------- attack camera (original: when the banner ends the camera swings to the fight: lower pitch, about 1.1x closer, centred on
  // the attacker / target pair, in ~10 frames, and holds until the strike is done; the return was not captured [G]) ----------
  /** Swing the camera to the fight of `attId` against `tgtIds`. The user's own view is remembered and restored by attackCamEnd(). */
  attackCam(attId, tgtIds = []) {
    if (this.cam) return;
    // OPTION HOOK (default off): `attackCamCfg()` returns null = the ROM-port behaviour below, untouched; else a parameter set from attackcam.js (Settings 'Attack camera' / the Attack Camera Lab).
    const P = this.attackCamCfg();
    if (P) return this._attackCamCustom(P, attId, tgtIds);
    const pts = [attId, ...tgtIds].map(i => this.views.get(i)).filter(Boolean).map(v => v.group.position);
    if (!pts.length) return;
    const mid = new THREE.Vector3(); pts.forEach(p => mid.add(p)); mid.divideScalar(pts.length);
    const base = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
    const sph = new THREE.Spherical().setFromVector3(base.pos.clone().sub(base.target));
    sph.radius /= ATTACK_CAM.zoom; sph.phi = Math.min(this.controls.maxPolarAngle, sph.phi + ATTACK_CAM.pitch);
    const to = { target: mid, pos: mid.clone().add(new THREE.Vector3().setFromSpherical(sph)) };
    this.cam = { base, to, state: 'in', t0: performance.now(), dur: ATTACK_CAM.inMs };
    this.followId = null;
  }
  attackCamCfg() { return attackCamParams(); }
  /** The optional attack cameras (attackcam.js presets / custom JSON). Same in / hold / out state machine as above, with its own ease, delay and amounts. */
  _attackCamCustom(P, attId, tgtIds) {
    const now = performance.now(), last = this._lastAtk; this._lastAtk = { id: attId, t: now };
    if (P.off || (P.skipRepeat > 0 && last && last.id === attId && now - last.t < P.skipRepeat)) return;
    const vs = [attId, ...tgtIds].map(i => this.views.get(i)).filter(Boolean).map(v => v.group.position);
    if (!vs.length) return;
    const mid = new THREE.Vector3(); vs.forEach(p => mid.add(p)); mid.divideScalar(vs.length);
    let span = 0; for (const a of vs) for (const b of vs) span = Math.max(span, a.distanceTo(b));
    const base = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
    const to = planAttackCam(P, base, mid, { fov: this.camera.fov, aspect: this.camera.aspect }, this.model.S, span);
    this.cam = { base, to, state: 'in', t0: now, dur: Math.max(1, P.inMs), delay: P.delayMs || 0, outMs: P.outMs, ease: EASE[P.ease] || EASE.smooth };
    this.followId = null;
  }
  /** Give the view back to the user exactly as it was (unless they moved the camera meanwhile: then nothing is touched). */
  attackCamEnd() {
    const c = this.cam; if (!c || c.state === 'out') return;
    c.from = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
    c.state = 'out'; c.t0 = performance.now(); c.dur = c.outMs ?? ATTACK_CAM.outMs; c.delay = 0;
  }
  _updateCam(now) {
    const c = this.cam; if (!c) return;
    const k = Math.max(0, Math.min(1, ((now - c.t0) * this.timeScale - (c.delay || 0)) / c.dur)), e = (c.ease || ease)(k);
    const A = c.state === 'in' ? c.base : c.from, B = c.state === 'in' ? c.to : c.base;
    this.camera.position.lerpVectors(A.pos, B.pos, e); this.controls.target.lerpVectors(A.target, B.target, e);
    if (k >= 1 && c.state === 'out') this.cam = null;
  }

  // ---------- units ----------
  _sheet(entry) {
    if (!this.sheets.has(entry.index)) {
      this.sheets.set(entry.index, this.loader.loadAsync(this.root + entry.sheet).catch(e => { throw e instanceof Error ? e : new Error('sprite sheet failed to load: ' + this.root + entry.sheet); }).then(t => {
        t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
        return t;
      }));
    }
    return this.sheets.get(entry.index);
  }
  /** Sprite frame / mirroring: shared with the other labs (fx/spriteanim.js). */
  _uv(v, frame = this.frame) { setFrameUV(v.tex, v.entry, frame, v.mirror); }
  /** Grid direction (0..3 = N E S W) pointing most directly from a cell toward the arena centre; ties go to N/S. */
  /** Set a unit's visual facing (0..3). Facing is view-only state, kept out of the core. */
  face(id, dir) {
    const v = this.views.get(id); if (!v || dir == null) return;
    v.facing = dir;
    const w = this._world(dir); v.arrow.rotation.y = Math.atan2(-w.z, w.x);   // shape points +x; rotate about Y
  }
  /** Pick the idle sequence for the camera angle (fx/spriteanim.js idleFrame, state kept on the view), set the sprite frame for time `now` ms. */
  _animate(v, now, basis) {
    let r = idleFrame(v.anim, v, this._world(v.facing), basis, now);
    if (r && v.act) r = this._actFrame(v, now) || r;
    if (!r) {                                    // no anim.json: old behaviour (frames 0-2)
      if (v.lastFrame !== this.frame) { v.lastFrame = this.frame; v.mirror = false; this._uv(v); }
    } else if (v.lastFrame !== r.frame || v.mirror !== r.mirror) { v.lastFrame = r.frame; v.mirror = r.mirror; this._uv(v, r.frame); }
    this._anchor(v);
  }
  /** Frame of the running action (attack / hit sequence from the BTP0 + ATX/DTX frames) or null when it is over / unavailable. */
  _actFrame(v, now) {
    const a = v.act, sq = actionSeq(v.anim, a.kind, v);
    if (!sq) return null;
    const q = v.anim.sequences[sq.name];
    const t = a.hold != null ? a.hold : (now - a.t0) / 1000 * (v.anim.fps || 60) * this.timeScale;
    if (a.hold == null && t >= q.total + (a.tail || 0)) { v.act = null; return null; }
    return { frame: seqAt(q, t), mirror: sq.mirror };
  }
  /** Start an action sequence on a unit ('attack' | 'hit'); returns its length in ms (stage time), 0 when the Pokemon has none. */
  playAction(id, kind, opts = {}) {
    const v = this.views.get(id); if (!v || !v.anim) return 0;
    const sq = actionSeq(v.anim, kind, v); if (!sq) return 0;
    v.act = { kind, t0: performance.now(), ...opts };
    return v.anim.sequences[sq.name].total / (v.anim.fps || 60) * 1000 / this.timeScale;
  }
  _world(dir) { const [dx, dy] = DIR_VEC[dir]; return new THREE.Vector3().addScaledVector(this.model.xv, dx).addScaledVector(this.model.yv, dy); }

  /** The ONE place where a unit sprite is placed: fx/ground.js placeSprite() (default 'original' = the decoded DS quad: feet
   *  below the cell-centre height, pushed toward the camera, idle hover/bob from the game's table; 'contact' via anchorConfig.mode).
   *  Called every frame and on placement. */
  _anchor(v) {
    if (v.dead) return;                          // the KO sink animation owns the height
    const cy = v.sprite.center.y;
    placeSprite(v.sprite, v.entry, this.model.S, { frame: v.lastFrame ?? 0, tbl: v.tbl, cell: this.model.cell(v.x, v.y),
      tMs: this._animNow || 0, phase: v.bobPhase, toCam: this._toCam, out: v.shift, camPos: this.camera.position });
    // Units sink into liquid cells (design choice, not ROM: fx/liquidsink.js; Settings 'Liquid cells'); flying / hovering units (v.hover, core flies()) stay on the surface
    if (v.liquid) { const h = v.liquid.update(this.model, v.group.position, v, this.liquidMode(), this._animNow || 0); if (h) v.sprite.position.y -= h; if (!!h !== !!v.sunk) { v.sunk = !!h; this.look.lighting.shadowDirty = true; } }
    if (Math.abs(v.sprite.center.y - cy) > 1e-6) this.look.lighting.shadowDirty = true;
  }
  /** Settings 'Liquid cells': 'sink' (default) or 'surface' (the ROM look). */
  liquidMode() { const el = document.getElementById('opt-liquid'); return el && el.value === 'surface' ? 'surface' : 'sink'; }
  /** A unit that flies / levitates (core flies(); false under a gravity field) stays above liquid; game.js sets it with every sync. */
  setHover(id, on) { const v = this.views.get(id); if (v) v.hover = !!on; }

  async addUnit(u, entry, name, maxHp) {
    const S = this.model.S, base = await this._sheet(entry), anim = await loadAnim(this.root, entry);
    const tex = base.clone(); tex.needsUpdate = true; tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
    const group = new THREE.Group();
    // the sprite is a Look unit (pixel-exact materials, alpha shadow caster); this stage positions it, so it is `managed`
    const rec = this.look.makeUnit(tex, entry, S); rec.managed = true;
    const sprite = rec.sprite;
    // army ordinal in order of first appearance (player army first): map side ids (e.g. 0 and 2) are deployment groups, not colours
    const army = armyOf(u.side);                    // army class from the setup order (army.js), not the map side id
    const col = SIDE_COLORS[army % 4];
    setSilhouetteColor(rec.silhouette, col);        // hidden behind scenery: side-coloured silhouette (fx/spritedepth.js)
    const ring = new THREE.Mesh(new THREE.RingGeometry(S * 0.33, S * 0.43, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    ring.position.y = S * 0.012;
    // facing arrow: flat triangle on the ring edge, pointing outwards
    const tri = new THREE.Shape(); tri.moveTo(S * 0.58, 0); tri.lineTo(S * 0.40, S * 0.12); tri.lineTo(S * 0.40, -S * 0.12);
    const arrow = new THREE.Mesh(new THREE.ShapeGeometry(tri).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    arrow.position.y = S * 0.016;
    const hpCv = document.createElement('canvas'); hpCv.width = 64; hpCv.height = 16;
    const hpTex = new THREE.CanvasTexture(hpCv); hpTex.magFilter = hpTex.minFilter = THREE.NearestFilter;
    const hpSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: hpTex, depthTest: false, transparent: true }));
    hpSprite.scale.set(S * 0.72, S * 0.72 * 16 / 64, 1); hpSprite.position.y = S * 1.18; hpSprite.renderOrder = 30;
    ring.visible = arrow.visible = false;           // shown by the HUD frame: option `rings` or the Modern HUD mode
    group.add(ring, arrow, sprite, hpSprite);
    markOverlay(ring); markOverlay(arrow); markOverlay(hpSprite);
    sprite.userData.unitId = u.id;
    this.unitGroup.add(group);
    // shadow = a real object: the sun's view of this unit's facing, on the same clock as the sprite
    const sv = { anim, entry, st: {}, getFacing: () => this._world(sv.v ? sv.v.facing : (u.dir ?? 0)), time: () => this._animNow || 0 };
    rec.shadowView = sv;
    this.look.addUnit(rec, false);
    const v = { id: u.id, side: u.side, army, entry, tex, rec, group, sprite, ring, arrow, hpCv, hpTex, hpSprite, maxHp, hp: u.hp,
      name, tbl: lowestRows(base.image, entry), x: u.x, y: u.y, dir: u.dir, dim: false, dead: false, off: new THREE.Vector3(),
      anim, facing: (u.dir ?? 0), phase: 0, bobPhase: bobPhase(u.id), shift: new THREE.Vector3(), hover: false, sunk: false };
    v.liquid = new UnitLiquid(rec, this.unitGroup, S);
    // deterministic per-unit phase so units don't bob in lockstep
    let hsh = 2166136261; for (const ch of String(u.id)) hsh = Math.imul(hsh ^ ch.charCodeAt(0), 16777619) >>> 0;
    v.phase = (hsh % 1000) / 1000 * (anim ? Math.max(...Object.values(anim.sequences).map(q => q.total)) : 0);
    sv.v = v; sv.st.phase = v.phase; sv.shift = v.shift;
    this.views.set(u.id, v);
    this._uv(v); v.lastFrame = 0; this._anchor(v); this.syncUnit(u); this.face(u.id, v.facing); this._drawHp(v);
    return v;
  }
  _place(v, x, y, lift = 0) {
    v.group.position.copy(this.model.standUnit(x, y, lift)).add(v.off);
  }
  /** Snap a view to a core Unit's state. */
  syncUnit(u, acted = false) {
    const v = this.views.get(u.id); if (!v) return;
    v.x = u.x; v.y = u.y; v.dir = u.dir;       // facing is view-only: set by face(), not from the core
    this._place(v, u.x, u.y);
    // the game plays the alternate idle (BTP0 mode C) for a unit with a status condition 1..7; ?status=N forces it for a demo
    this.setStatus(u.id, u.status || 0, u.statusCount || 0);
    this.setDim(u.id, acted);
  }
  /** A unit's status condition (0 none, 1..9 as): the alternate idle for 1..7 and the HUD marker. `?status=N` forces the idle for a demo. */
  setStatus(id, status, count = 0) {
    const v = this.views.get(id); if (!v) return;
    const forced = Number(new URLSearchParams(location.search).get('status')) || 0, st = forced || status || 0;
    v.status = status || 0; v.statusCount = count; v.alt = st >= 1 && st <= 7;
    this._drawHp(v);
  }
  /** DESIGN Substitute (core/src/guard.ts, not ROM): the decoy's remaining HP shown as a small marker by the HUD (hud.js numbers()). `fx` = 'raise' | 'hit' | 'break' starts a short marker animation (stamped now; hud.js plays it,
   *  skipped under Reduce screen motion). The final state (syncAll) sets the value only; the events set both so the marker follows the replay. */
  /** DESIGN Rooted (core/src/roots.ts): the number of roots on the unit (the HUD shows a root chip while > 0; hud.js rootIcon). */
  /** DESIGN Pursuit (core/src/pursuit.ts): the stance chip over the unit while it holds a stance (hud.js stanceIcon). */
  setStance(id, on) { const v = this.views.get(id); if (v) v.stanceOn = !!on; }
  setRooted(id, n) { const v = this.views.get(id); if (v) v.rootN = Math.max(0, n); }
  addRooted(id, d) { const v = this.views.get(id); if (v) v.rootN = Math.max(0, (v.rootN || 0) + d); }
  setDecoy(id, hp, fx = null) {
    const v = this.views.get(id); if (!v) return;
    const prev = v.sub || 0; v.sub = hp > 0 ? hp : 0;
    if (fx) v.subFx = { kind: fx, t0: performance.now(), hp: fx === 'break' ? prev : v.sub };
    else if (!v.sub) v.subFx = null;
  }
  /** A unit that already acted this turn. The original does NOT dim it: the HP-number object shows the small marker icon (lo cell 140)
   *  left of the number while unit +4 bit 29 ("acted", set) is set and the unit is alive. The sprite, ring and shadow are untouched. The old 45 % dim stays as the lab option
   *  `dimActed` (Settings 'Dim acted units', off by default). */
  setDim(id, dim) {
    const v = this.views.get(id); if (!v || v.dim === dim) return; v.dim = dim;
    v.marker = dim;                                        // the HUD draws the icon from this (hud.js numbers())
    const d = dim && this.opts.dimActed;
    this._tint(v, d ? 0.45 : 1);
    v.ring.material.opacity = v.arrow.material.opacity = d ? 0.4 : 1;
  }
  /** Re-apply SIDE_COLORS (the HUD replaces them with the ROM's army colours once its atlas is loaded) to rings, arrows and silhouettes. */
  applySideColors() {
    for (const v of this.views.values()) {
      const col = SIDE_COLORS[v.army % 4];
      v.ring.material.color.setHex(col); v.arrow.material.color.setHex(col); setSilhouetteColor(v.rec.silhouette, col);
    }
  }
  /** Colour multiplier on both Look materials (acted units are dimmed, hits flash); 1 = the exact sprite colours. */
  _tint(v, r, g = r, b = r) { v.rec.mod.color.setRGB(r, g, b); v.rec.ds.color.setRGB(r, g, b); }
  _fade(v, o) { v.rec.mod.opacity = v.rec.ds.opacity = o; if (v.rec.caster) v.rec.caster.mesh.visible = o > 0.5; }
  /** HP number counts down in 3-frame ticks over about 30 frames (original capture), instead of jumping. Resolves when done. */
  async countHp(id, to) {
    const v = this.views.get(id); if (!v) return;
    const from = v.hp, n = Math.min(10, Math.max(1, Math.abs(from - to)));
    for (let i = 1; i <= n; i++) { this.setHp(id, Math.round(from + (to - from) * i / n)); await this.tween(50, () => {}); }
  }
  /** Damage number in the original's place: at the target's HP number, orange digits with a dark outline that drop in from above
   *  digit by digit and stay until the count-down is over (the game's own big digit art was not found; drawn with a bold font). */
  /** Fixed on-screen size for an overlay sprite (sizeAttenuation off): wPx x hPx DS pixels at the HUD's pixel scale. */
  _pxScale(sp, wPx, hPx) {
    const k = this.hud?.k || Math.max(1, Math.round(1.5 * (window.devicePixelRatio || 1)));
    const buf = this.renderer.getDrawingBufferSize(this._buf || (this._buf = new THREE.Vector2())), P = this.camera.projectionMatrix.elements;
    sp.scale.set(wPx * k * 2 / (buf.x * P[0]), hPx * k * 2 / (buf.y * P[5]), 1);
  }
  _pxSprite(cv, order) {
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
    sp.renderOrder = order; markOverlay(sp); this.fxGroup.add(sp);
    return sp;
  }
  /** Damage number as in the original (captured): the ROM's orange digit set, the size of the HP numbers, dropping in onto the
   *  target's HP number and holding there while the HP counts down. Fixed pixel size at any zoom. */
  damageNumber(id, dmg, hold = 560) {
    const v = this.views.get(id), h = this.hud; if (!v) return Promise.resolve();
    const txt = String(Math.max(0, dmg | 0)), cv = document.createElement('canvas');
    if (h?.ready) {
      const r = h.atlas.lo.cells[h.doc.groups.lo.digits.orange];
      cv.width = txt.length * 7 + 1; cv.height = r[3];
      const c = cv.getContext('2d'); c.imageSmoothingEnabled = false; h.digits(c, 'orange', +txt, 0, 0, 1);
    } else {
      cv.width = txt.length * 7 + 1; cv.height = 9;
      const c = cv.getContext('2d'); c.font = 'bold 9px monospace'; c.fillStyle = '#ff8a00'; c.textBaseline = 'top'; c.fillText(txt, 0, 0);
    }
    const sp = this._pxSprite(cv, 36);
    return this.tween(hold + 260, t => {
      const ms = t * (hold + 260), q = Math.min(1, ms / 260);          // drops in over ~16 frames, then holds on the HP number
      this._pxScale(sp, cv.width, cv.height);
      sp.position.copy(v.group.position);
      sp.center.set(0.5, 1 + (2 - 14 * (1 - ease(q)) - 3) / cv.height);  // rests 3 px above where the HP number's top sits
      sp.material.opacity = Math.min(1, ms / 60);
    }).then(() => { this.fxGroup.remove(sp); sp.material.map.dispose(); sp.material.dispose(); });
  }
  /** One of the game's battle texts (hud.json groups.lo.text: super / notvery / noeffect / crit / again / heal / miss), at the HUD's
   *  pixel scale, rising above the unit and fading. */
  cellText(id, name, delay = 0) {
    const h = this.hud, v = this.views.get(id); if (!h?.ready || !v) return Promise.resolve();
    const cell = h.doc.groups.lo.text?.[name]; if (cell == null) return Promise.resolve();
    const r = h.atlas.lo.cells[cell], cv = document.createElement('canvas'); cv.width = r[2]; cv.height = r[3];
    cv.getContext('2d').drawImage(h.atlas.lo.img, r[0], r[1], r[2], r[3], 0, 0, r[2], r[3]);
    const sp = this._pxSprite(cv, 37); sp.visible = false;
    const S = this.model.S;
    return this.tween(delay + 1100, t => {
      const ms = t * (delay + 1100); if (ms < delay) return; sp.visible = true;
      const k = (ms - delay) / 1100;
      this._pxScale(sp, r[2], r[3]);
      sp.position.copy(v.group.position); sp.position.y += S * (1.1 + 0.25 * ease(Math.min(1, k * 2)));
      sp.material.opacity = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
    }).then(() => { this.fxGroup.remove(sp); sp.material.map.dispose(); sp.material.dispose(); });
  }
  setHp(id, hp) { const v = this.views.get(id); if (v) { v.hp = Math.max(0, hp); this._drawHp(v); } }
  /** Modern HUD bar. With the ROM's HUD art loaded (hud.json lo atlas): the game's own bar (bar_bg x3 track + bar_fill strip, 24 x 3 DS px, drawn at 2x) and, with a
   *  status, the game's status icon animation (ikusamap_jotai_01..07) in the 16 px column on its left (art audit A4 / A5). The fill colour by fraction (> 0.5 green,
   *  > 0.25 orange, else red) is [G: thresholds] over the ROM's three fill sets. Without the pack: the code-drawn bar and 3-letter tag as before. */
  _drawHp(v) {
    const c = v.hpCv.getContext('2d'), h = this.hud, lo = h?.ready && h.atlas?.lo, g = h?.doc?.groups?.lo;
    c.clearRect(0, 0, 64, 16); c.imageSmoothingEnabled = false;
    const put = (i, x, y, K) => { const r = lo.cells[i]; if (r) c.drawImage(lo.img, r[0], r[1], r[2], r[3], x + r[4] * K, y + r[5] * K, r[2] * K, r[3] * K); };   // the HUD's atlas entries are plain {img, cells}
    const f = v.hp / v.maxHp;
    if (lo && g?.bar_bg && g?.bar_fill) {
      const col = f > 0.5 ? 'green' : f > 0.25 ? 'orange' : 'red', st = v.status ? h.statusCell(v.status) : 0, bx = v.status ? 16 : 8, by = 10, K = 2;
      for (let i = 0; i < 3; i++) put(g.bar_bg[col], bx + i * 8 * K, by, K);
      const fc = lo.cells[g.bar_fill[col]], fill = Math.max(v.hp > 0 ? 1 : 0, Math.round(24 * f));
      for (let i = 0; i < fill; i += 8) { const fw = Math.min(8, fill - i); c.drawImage(lo.img, fc[0], fc[1], fw, 1, bx + i * K, by + K, fw * K, K); }
      if (v.status && st) put(st, 0, 0, 1);
    } else {
      c.fillStyle = '#000'; c.fillRect(0, 6, 64, 10);
      c.fillStyle = f > 0.5 ? '#4ade80' : f > 0.25 ? '#facc15' : '#ef4444';
      c.fillRect(1, 7, Math.max(0, Math.round(62 * f)), 8);
      if (v.status) {                                    // fallback tag; the DS HUD draws the ROM's own icon next to the HP number, hud.js
        const tag = STATUS_TAG[v.status] || '?';
        c.font = 'bold 8px system-ui, sans-serif'; c.textBaseline = 'middle'; c.lineWidth = 2; c.strokeStyle = '#000'; c.fillStyle = '#fff';
        c.strokeText(tag, 3, 11.5); c.fillText(tag, 3, 11.5);
      }
    }
    v.hpTex.needsUpdate = true;
  }
  clearUnits() {
    for (const v of this.views.values()) { this.unitGroup.remove(v.group); this.look.removeUnit(v.rec); v.hpTex.dispose(); }
    this.views.clear(); this.fx?.clear();
  }
  setSelected(cell) { this.selCell = cell; this.overlay?.setHighlight('selected', cell && this.opts.hlFill ? this.model.cell(cell.x, cell.y) : null); }
  /** Lab board aids: 'rings' (side ring + facing arrow), 'grid' (cell outlines), 'hlFill' (white hover fill + yellow selected outline instead of the brackets). */
  setOption(name, on) {
    this.opts[name] = !!on;
    if (name === 'grid' && this.overlay) this.overlay.outline.visible = this.opts.grid;
    if (name === 'hlFill') { const h = this.hoverCell; this.hoverCell = null; this._hover(h); this.setSelected(this.selCell); }
    if (name === 'dimActed') for (const v of this.views.values()) {
      const d = v.dim && this.opts.dimActed; this._tint(v, d ? 0.45 : 1); v.ring.material.opacity = v.arrow.material.opacity = d ? 0.4 : 1;
    }
  }

  // ---------- animation ----------
  /** Runs fn(t in 0..1) over ms. Resolves when done. */
  tween(ms, fn) {
    return new Promise(resolve => { this.tweens.push({ t0: performance.now(), ms: Math.max(1, ms / this.timeScale), fn, resolve }); });
  }
  setMapAnimations(on) { this.mapAnimOn = !!on; setMapAnim(this.meshRoot, on); }
  /** Switch between the Look presets ('Clarity' | 'DS Original'). */
  setLook(name) { this.lookName = name; this.look.applyLook(this.quality ? this.quality.settings(lookSettings(name)) : lookSettings(name)); }
  /** Idle animation for every unit at clock time `now` (ms). Real BTP0 sequences from anim.json, chosen per unit by facing
   *  vs camera; without anim.json, the old frames 0-2 loop (frame order is per-Pokemon, so only a rough approximation). */
  animateUnits(now) {
    this._animNow = now;
    this._toCam = towardCamera(this.camera, this.controls.target, this._toCam || new THREE.Vector3());
    this.frame = Math.floor(now / 220) % 3;
    const basis = cameraBasis(this.camera);
    for (const v of this.views.values()) { this._animate(v, now, basis); if (v.status && now - (v._tagT || 0) > 50) { v._tagT = now; this._drawHp(v); } }   // status icon animation (Modern HUD bar)
  }
  /** Logic step (map animation, idle frames, tweens). Runs from rAF and, when rAF is throttled, from a timer. */
  update(now) {
    if (!document.hidden && this.quality.every('mapAnimEvery')) tickMapAnim(this.meshRoot, now);   // hidden tab: no map animation (its clock is wall time, a gap counts as one frame)
    this.props.update(now, this.camera);
    this.groups.update(now);
    this.animateUnits(now);
    this.fx.update(now); this.warfig.sync(); this.cellfx.update(now); this.weather.update(now);
    this._updateReach(now);
    this._updateGhost(now); this._updateFollow(now); this._updateCam(now);
    for (const tw of this.tweens.slice()) {
      const t = Math.min(1, (now - tw.t0) / tw.ms);
      tw.fn(t);
      if (t >= 1) { this.tweens.splice(this.tweens.indexOf(tw), 1); tw.resolve(); }
    }
  }
  tick() {
    if (this.paused) return;
    const now = performance.now(), q = this.quality;
    q.frame(this._qprev ? now - this._qprev : 0); this._qprev = now;
    this.controls.update();
    if (this.panBox && !this.cam) { const { dx, dz } = panClamp(this.controls.target.x, this.controls.target.z, this.panBox); if (dx || dz) { this.controls.target.x += dx; this.controls.target.z += dz; this.camera.position.x += dx; this.camera.position.z += dz; } }   // pan stays over the arena
    this.update(now);
    this.look.target.copy(this.controls.target);
    if (q.skipRender(now)) return;                       // Low: fps cap (logic above still ran this frame)
    const r = this.renderer; if (q.fpsOn || this.benchOn) { r.info.autoReset = false; r.info.reset(); }
    const t0 = performance.now();
    this.look.render(now / 1000, Math.min(0.1, (now - (this._prev || now)) / 1000)); this._prev = now;
    this.jsMs = performance.now() - t0; q.updateFps(now); this.onFrame?.(now, this.jsMs);
    this.fps.n++; if (now - this.fps.t0 >= 1000) { this.fps.v = this.fps.n * 1000 / (now - this.fps.t0); this.fps.n = 0; this.fps.t0 = now; }
  }
  /** Walk: the original's UnitObj move (actor state 1) runs 6 actor ticks per cell (the caller passes 6, or 3 when the game option
   *  bit `*(*(+0x3C)) & 0x10` is set), a tick = 2 display frames (30 Hz update): 12 frames = 200 ms per cell, constant speed,
   *  checked frame by frame against the original. `?fastwalk=1` / opts.fastWalk = the 3-tick variant (100 ms), off by default. */
  async hop(id, path, msPerStep = this.opts.fastWalk ? 100 : 200) {
    const v = this.views.get(id); if (!v || path.length < 2) return;
    const S = this.model.S;
    for (let i = 1; i < path.length; i++) {
      const a = this.model.standUnit(path[i - 1].x, path[i - 1].y), b = this.model.standUnit(path[i].x, path[i].y);
      const sx = path[i].x - path[i - 1].x, sy = path[i].y - path[i - 1].y;   // facing follows the step (last step wins)
      if (sx || sy) this.face(id, Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 1 : 3) : (sy > 0 ? 2 : 0));
      await this.tween(msPerStep, t => {
        v.group.position.lerpVectors(a, b, t);              // linear, no hop (the HP number in the original slides in a straight line)
      });
    }
    const last = path[path.length - 1]; v.x = last.x; v.y = last.y; this._place(v, last.x, last.y);
  }
  /** Attack: the attacker's real attack animation (BTP0 mode B + ATX frames) with a lunge for contact moves or a travelling
   *  effect for ranged ones (labs/skirmish/movefx.js). Resolves when the effect has arrived; damage events follow. */
  async lunge(id, dir, opts) {
    const v = this.views.get(id); if (!v) return;
    this.face(id, dir);
    if (this.fx.enabled) {
      const r = await this.fx.attack(id, dir, opts);
      // A design-only move plays the scene of a ROM template (opts.moveIndex): when that scene lunges (Flame Wheel kind 3 ...) but the rules gave no landing cell (opts.land: only charge moves
      // really move the unit), the ROM's 'sprite stays where the scene left it' rule would leave the actor on the target cell until the next phase and then snap it back. ROM moves never get
      // here (no moveIndex), so the faithful behaviour is untouched; a design move glides home at once instead (linear, like the ROM's state 2 slide; length [G]).
      if (opts?.moveIndex != null && !opts.land) await this.glideHome(id);
      return r;
    }
    const w = this._world(dir).multiplyScalar(this.model.S * 0.3);
    await this.tween(220, t => { v.off.copy(w).multiplyScalar(Math.sin(Math.PI * t)); this._place(v, v.x, v.y); });
    v.off.set(0, 0, 0); this._place(v, v.x, v.y);
  }
  /** Slide the actor from where a template scene left it back onto its own cell (offset and lift to 0, linear), then clear the scene state (fx.home). No-op when it is already home. */
  async glideHome(id, frames = 12) {
    const v = this.views.get(id); if (!v || !v.sceneOff) return;
    const off0 = v.off.clone(), lift0 = v.lifted || 0; if (off0.lengthSq() < 1e-6 && !lift0) { this.fx.home(id); return; }
    await this.tween(frames * 1000 / 60, t => { v.off.copy(off0).multiplyScalar(1 - t); this._place(v, v.x, v.y, lift0 * (1 - t)); });
    this.fx.home(id);
  }
  /** A unit set onto another cell by the rules (Volt Switch partner): the actor's push slide, else a snap. */
  async displace(id, to, kind = 14) {
    const v = this.views.get(id); if (!v) return;
    if (this.fx.enabled) await this.fx.displace(id, to, kind);
    v.x = to.x; v.y = to.y; v.off.set(0, 0, 0); v.sceneOff = false; this._place(v, to.x, to.y);
  }
  /** Teleport (move 78, event `teleported`): the unit vanishes at its source cell (the ROM move scene has just played there), then appears on the destination with the move's own user-side effect
   *  (WazaEffect 76, the Teleport scene's first effect) over it. Fade length and the appear puff are our own timing [G]: the ROM's later scene phases are not decoded (BACKLOG R2). */
  async teleportTo(id, to) {
    const v = this.views.get(id); if (!v) return;
    await this.tween(160, t => this._fade(v, 1 - t));
    this.fx.home?.(id); v.off.set(0, 0, 0); v.sceneOff = false; v.x = to.x; v.y = to.y; this._place(v, to.x, to.y);
    const puff = this.fx.enabled ? this.fx.puff(id, 76) : Promise.resolve(false);
    await this.tween(200, t => this._fade(v, t));
    this._fade(v, 1); await puff;
  }
  /** PLACEHOLDER: a unit that leaves the arena (event `leftArena`) fades out and stays hidden until `teleportTo` (event `returned`) brings it back; the real fly / dig / dive / shadow scenes are not made yet. */
  async vanishUnit(id) {
    const v = this.views.get(id); if (!v) return;
    this.fx.home?.(id); await this.tween(220, t => this._fade(v, 1 - t)); this._fade(v, 0);
  }
  /** Hit reaction: impact effect at the target, the real hit sequence (mode D, DTX frames), red flash and knockback. */
  async flash(id) {
    const v = this.views.get(id); if (!v) return;
    if (this.fx.enabled) return this.fx.hit(id);
    await this.tween(260, t => {
      const k = Math.floor(t * 6) % 2 === 0;
      this._tint(v, 1, k ? 0.3 : 1, k ? 0.3 : 1);
      v.off.set(0, 0, 0);
    });
    this._tint(v, v.dim ? 0.45 : 1);
  }
  /** Damage that is not an attack hit (status damage, contact retaliation): a short red flicker of the sprite, no hit animation [G: the game's own presentation is not decoded]. */
  async statusFlash(id) {
    const v = this.views.get(id); if (!v) return;
    await this.tween(260, t => { const k = Math.floor(t * 6) % 2 === 0; this._tint(v, 1, k ? 0.3 : 1, k ? 0.3 : 1); });
    this._tint(v, v.dim && this.opts.dimActed ? 0.45 : 1);
  }
  async kill(id) {
    const v = this.views.get(id); if (!v) return;
    v.dead = true; const S = this.model.S;
    v.ring.visible = v.arrow.visible = v.hpSprite.visible = false;
    if (v.anim && this.fx.enabled) {                       // hold the hit pose (the peak of the real hit sequence) while sinking
      const q = v.anim.sequences[v.anim.hit?.front]; if (q) v.act = { kind: 'hit', hold: q.frames.length > 3 ? q.frames[0].dur + q.frames[1].dur + q.frames[2].dur + 1 : 0 };
    }
    const ko = this.fx.enabled && this.fx.mot?.ko;
    if (ko) {   // original (attackmotion.json "ko"): smoke-puff effect 0xA8 (a burst of 4 star + 8 smoke particles, labs/skirmish/particles.js)
                // over the unit and the sprite is hidden; no fade, no sink. The sprite stays until the puff covers it: hidden 8 frames after the puff starts [OBS: observed in the original,
                // visible at +7, gone at +10 frames].
      const puff = this.fx.puff(id, ko.effect ?? 168);
      await this.tween(KO_HIDE_FRAMES / 60 * 1000, () => {});
      v.sprite.visible = false;
      if (!(await puff)) await this.tween(ko.hide_after_ticks * (this.fx.mot.tick_frames || 2) / 60 * 1000, () => {});   // no particle data: the old fixed delay
    } else await this.tween(600, t => { this._fade(v, 1 - t); v.sprite.position.y = S * (0.04 - 0.15 * t); });   // fallback without the ROM data: dithered fade, sinking
    v.liquid?.dispose(); this.unitGroup.remove(v.group); this.look.removeUnit(v.rec);
  }
  floatText(id, text, color = '#fff', big = false, delay = 0, game = false) {
    const v = this.views.get(id); if (!v) return Promise.resolve();
    const S = this.model.S, rom = this.banner.font || null;   // every floater (status, item pickups, Miss ...) uses the ROM font once loaded; the system font is only the pre-load fallback (user, BATCH 4: 'Flinched' / 'Potion' were not ROM font)
    const sp = textSprite(text, rom && typeof color === 'string' ? [color, '#101018'] : color, S, big, rom);
    sp.userData.romFont = !!rom; (window.__dsFloaters ||= []).push({ text, rom: !!rom });   // read by labs/shared/dsui/dsAudit.js (floater font audit)
    const start = this.model.center(v.x, v.y, S * 1.3); sp.position.copy(start); sp.visible = false;
    markOverlay(sp); this.fxGroup.add(sp);
    return this.tween(delay + 950, t => {
      const ms = t * (delay + 950);
      if (ms < delay) return; sp.visible = true;
      const k = (ms - delay) / 950;
      sp.position.y = start.y + S * 0.7 * ease(k); sp.material.opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    }).then(() => { this.fxGroup.remove(sp); sp.material.map.dispose(); sp.material.dispose(); });
  }

  // ---------- picking ----------
  _bindPointer() {
    const el = this.renderer.domElement, ray = this.ray = new THREE.Raycaster();
    ray.layers.enable(OVERLAY_LAYER);        // the grid fill (picking surface) lives on the overlay layer
    let downAt = null;
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect(); this.ptr.x = e.clientX - r.left; this.ptr.y = e.clientY - r.top; this.ptr.inside = true;
      const c = this.pick(); this._hover(c, e);
    });
    el.addEventListener('pointerleave', () => { this.ptr.inside = false; this._hover(null); });
    const live = this.livePointers = new Set();   // pointers OrbitControls has captured (it only learns of the end through a pointerup that reaches the canvas)
    el.addEventListener('pointerdown', e => { downAt = [e.clientX, e.clientY]; this.userDragging = true; live.add(e.pointerId); });
    el.addEventListener('pointerup', e => live.delete(e.pointerId)); el.addEventListener('pointercancel', e => live.delete(e.pointerId));
    // a drag must end on pointerup / cancel / blur / hidden tab, or on a mouse move with no button down (a missed pointerup would leave the orbit locked)
    const endDrag = () => { this.userDragging = false; };
    // A UI layer (arrow overlay, dock, message window...) can swallow the real pointerup in the capture phase, so the canvas never sees it and OrbitControls keeps orbiting.
    // After every window-level pointer end, any pointer the canvas did not see end gets a synthetic pointercancel (OrbitControls ends its drag on it).
    const settle = () => setTimeout(() => { for (const id of [...live]) { live.delete(id); el.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id })); } this.userDragging = false; }, 0);
    for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { endDrag(); settle(); }, true);
    addEventListener('blur', () => { endDrag(); settle(); }); addEventListener('contextmenu', () => { endDrag(); settle(); }, true);
    addEventListener('lostpointercapture', endDrag, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { endDrag(); settle(); } });
    addEventListener('pointermove', e => {
      if (e.pointerType === 'mouse' && e.buttons === 0 && this.userDragging) { endDrag(); if (live.delete(e.pointerId)) el.dispatchEvent(new PointerEvent('pointercancel', { pointerId: e.pointerId })); }
    }, true);
    el.addEventListener('pointerup', e => {
      if (e.consumedByUi || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
      const r = el.getBoundingClientRect(); this.ptr.x = e.clientX - r.left; this.ptr.y = e.clientY - r.top; this.ptr.inside = true;
      if (this.onClick) this.onClick(this.pick());
    });
  }
  _hover(c, e) {
    const same = (!c && !this.hoverCell) || (c && this.hoverCell && c.x === this.hoverCell.x && c.y === this.hoverCell.y);
    if (!same) {
      this.hoverCell = c;
      this.overlay?.setHighlight('hover', c && this.opts.hlFill ? this.model.cell(c.x, c.y) : null);
      this.cursor.set(this.opts.hlFill ? null : c);
    }
    if (this.onHover) this.onHover(c, e);
  }
  /** Cell under the pointer ({x,y}) or null. Unit sprites win so you can click a unit's body. */
  pick() {
    if (!this.overlay || !this.ptr.inside) return null;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.ray.setFromCamera(new THREE.Vector2(this.ptr.x / w * 2 - 1, -(this.ptr.y / h) * 2 + 1), this.camera);
    const hit = this.ray.intersectObject(this.overlay.fill, false)[0];
    const sprites = [...this.views.values()].filter(v => !v.dead).map(v => v.sprite);
    const sh = this.ray.intersectObjects(sprites, false)[0];
    if (sh) { const v = this.views.get(sh.object.userData.unitId); if (v) return { x: v.x, y: v.y }; }
    if (!hit) return null;
    const mh = this.ray.intersectObject(this.meshRoot, true)[0];
    if (mh && mh.distance < hit.distance - this.model.S * 0.1) return null;
    const c = this.overlay.cellFromFace(hit.faceIndex);
    return { x: c.x, y: c.y };
  }
  /** Screen position (px, relative to host) of a cell centre. */
  screenOf(x, y) {
    const p = this.model.center(x, y, this.model.S * 0.5).project(this.camera);
    return { x: (p.x + 1) / 2 * this.host.clientWidth, y: (1 - p.y) / 2 * this.host.clientHeight };
  }
}
