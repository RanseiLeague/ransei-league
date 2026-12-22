// Battlefield gimmick objects drawn from the player's own ROM data (tools/gimmicks.py: gimmicks.json + props/props.json).
//
//  * Placement: the object's cell, stood on the cell like a unit (GridModel.stand), plus the lift height of lift-type props.
//  * Sprite props (trees, rocks, fire ...) are 1-2 flat model quads with BTP0 frame animation. Vertical quads go through Look.makeUnit exactly
//    like Pokemon (pixel-exact materials, flat depth, shadows, Blend / Flat projection; no hidden silhouette, that is for Pokemon only); horizontal quads are floor decals (shaded through Look.addDecal like the terrain under them).
//  * Mesh props (OBJ070+: gates, doors, ice ...) are real 3D models loaded like the battlefield mesh, with their BTA0 scroll animation and the
//    ROM polygon attributes of each material (cull mode, translucency: fx/dsmaterial.js).
//  * Joint-animated mesh props (BCA0: gates, doors, vines, bridges, logs ...; joint.json from tools/jointanims.py,
//    "BCA0 / JNT0") get one matrix per shape (or per vertex for the Vine / gimmick 109) for every frame; which animation and frame shows is the prop
//    tick's rule: see JOINT_EVENT / JOINT_STATE below and _jointTick.
//  * The Battlefield Viewer places the exported objects (place); the Skirmish lab places and updates the live objects of a battle (placeList / replace / remove).
//  * Animation mode of sprite props = the game's per-prop flag (GimmickObject p6, exported as gimmicks.json props[].animMode):
//    'loop' (p6 0/1: fire, water, grass ... plays forever; start phase staggered per variant, else random), 'once' (p6 2: switches, fences: rests on the END frame of the
//    sequence and plays once from the start when an event triggers it, then holds), 'frozen' (p6 3: first frame, never advances).
//  * View-dependent billboards: a prop with GimmickObject p11 != 0 shows one of four poses per camera view, like the unit sprites:
//    the `reverse` node (the quad with mirrored U) for odd poses, BTP0 animation 1 (the other side's art) for poses 2 and 3. Floor decals (switches) have p11 0.
//  * Objects standing on terrain 23 / 24 (Hidden / HiddenPoison: kingdom 7's hidden rooms) are not drawn, checked every frame.
//  * Everything is data driven: nothing about a specific prop is hard-coded here, except the ROM's own pose tables below.
import { propShift } from './propshift.js';
import * as THREE from 'three';
import { QUAD_SCALE } from '../../fx/ground.js';
import { setFrameUV } from '../../fx/spriteanim.js';
import { removeSilhouette } from '../../fx/spritedepth.js';
import { TIER, itemPush } from '../../fx/spriteorder.js';
import { loadMesh, prepareMaterials, applyTextureFilter } from '../viewer/meshload.js';
import { tickMapAnim } from '../viewer/mapanim.js';

const TEX = new THREE.TextureLoader();

function hashKey(key, nnn) { let h = (Number(key) * 2654435761 + nnn * 40503) >>> 0; h ^= h >>> 15; return (h * 2246822519) >>> 17; }

const HIDDEN_TERRAIN = new Set([23, 24]);                      // an object on these cells is skipped by the prop draw
const POSE_BY_P11 = [null, [0, 1, 0, 1], [0, 2, 3, 1], [0, 2, 0, 2]];   // view -> pose per GimmickObject p11
const POSE_FACING = [3, 1, 0, 2];                              // props with model flag 3: pose = table[(view + facing) & 3]
const FLAG3_PROPS = new Set([27, 30]);                         // Statue, Camera (sets flag 3)
// BCA0 props whose joint animation only advances while an event plays it (model flag 0x11 instead of the p6 flags,
// the gate, vine, bridge and gimmick 91 props); the tick advances them only while flag 0x12 + slot is set, set by the
// event bind and cleared when the animation reaches its end (the time clamps there)
const JOINT_EVENT = new Set([71, 72, 73, 76]);
// ... and of those, the ones whose resting animation follows the instance state (flag 0x10): anim (state ? 1 : 0) at time 0
// (state = instance word 4 bits 27..30)
const JOINT_STATE = new Set([71, 76]);
// Boulder (prop 77): sets flag 0xB. The tick then skips slot 0 while no command runs: the roll animation stays on its
// start frame (rand(length)), and while a command runs its time is length * elapsed / total, the
// whole roll spread over the command's frames. It holds the last time afterwards.
const JOINT_CMD = new Set([77]);
/** Audit 2026-11-08 (mesh.ds.json + mesh.obj of OBJ070..097): the translucent front-only materials are OBJ091 steam (two vertical single quads), OBJ071 gate leaves
 *  (bar planes, 10-28 faces, swung by the BCA0 clip) and OBJ089 gimmick 68 (horizontal planes at y 5); Fountain / gimmick 65 / flame props have none (gimmick 65 is cull 3, opaque).
 *  Only a lone flat vertical quad may billboard / lift; rotating the gate leaves or lifting the passage would break the ROM motion. */
function flatVerticalPlane(m) {
  const g = m.geometry; g.computeBoundingBox(); const s = g.boundingBox.getSize(new THREE.Vector3());
  return (g.index ? g.index.count : g.attributes.position.count) <= 6 && s.y > 1 && Math.min(s.x, s.z) < 0.01;
}
const STEAM_LIFT = 5;   // [G] prop-local units: the map mesh rises up to ~5 over its grid height, so the steam planes (drawn at cell height) would be buried and cut by the depth test
// [G] Ground-standing prop sprites (chests, item pickups, banners...): the quad's decoded push toward the camera (often 20 of the units' 38) leaves the
// sprite's foot (|y0| below the stand point) behind the map mesh's bumps (up to ~5 over the grid height), cutting the lower edge. Flat depth is anchor-only (fx/spritedepth.js),
// pixels untouched, so the depth push is raised to at least `minPush` (the units' own 38). Single place for the tuning.
export const GROUND_SPRITE = { minPush: 38 };
const SWITCH_LIFT = 8;   // [G] model units above the cell surface for W3 switches (placeholder; measure the mesh rise per cell instead)
const _dir = new THREE.Vector3();

/** The camera view 0..3 the game's prop code uses: the quadrant of the camera yaw, yaw = angle of eye - target as in
 *  pos = target + (cos p sin yaw, sin p, cos p cos yaw); view i while yaw < table[i] + 0x2000, table = 0x1000 + i * 0x4000. */
export function cameraView(camera) {
  camera.getWorldDirection(_dir);                              // eye -> target
  const y16 = Math.round(Math.atan2(-_dir.x, -_dir.z) / (2 * Math.PI) * 0x10000) & 0xFFFF;
  return ((y16 + 0x1000) & 0xFFFF) >> 14;
}

/** Pose 0..3 of a prop: node `reverse` when odd, BTP0 animation 1 when >= 2 (setView, node callbacks,
 *  animation swap; flag-3 props: four render objects). p11 0: no view logic, pose 0 (skips the prop). */
export function propPose(nnn, p11, view, facing) {
  if (!p11) return 0;
  return FLAG3_PROPS.has(nnn) ? POSE_FACING[(view + (facing || 0)) & 3] : POSE_BY_P11[p11][view];
}

const NEVER_DRAWN = new Set([0, 1]);   // type 1 = the Banner gimmick (removed from the game, user decision 2026-11-15); type 0 = 'gimmick0', the dummy (OBJ000: an animated flashing sprite) that the map object tables of gimmick-less maps such as 32_03 / 32_04 still list (no Map.dat record: the ROM never spawns it)
export class Props {
  constructor(dataRoot, look) {
    this.root = dataRoot; this.look = look;
    this.group = new THREE.Group();
    this.items = [];            // placed instances
    this.sheets = new Map();    // png -> Promise<Texture>
    this.meshes = new Map();    // mesh path -> Promise<Object3D>
    this.joints = new Map();    // joint.json path -> Promise<doc | null>
    this.roots = [];            // loaded mesh templates (animation ticks)
    this.token = 0;
    this.steamBothSides = true;  // translucent front-only prop planes (Hot Spring steam) visible from behind too (default per user 2026-11-07; the ROM hides them)
    this.steamBillboard = true;  // [G] user 2026-11-07: the steam planes turn about the vertical axis to face the camera (rigidly as a pair, so the layer spacing along the view is kept); off = fixed ROM planes
    this.useB = false;         // show the second prop (objB, the alternate state) instead of objA
    this.slot1 = new Map();     // per prop model (objA): the animation bound to slot 1 (object commands 1..4 rebind it); [L] anim 0 before any
    this.kept = new Map();      // per prop model: the instance key that keeps showing slot 1 after a command 1 / 3 (+0x368), until the next command on that model
    this.doc = null; this.gim = null;
    this.turnSwitches = true;   // W3 (user 2026-11-07, default; an option beyond the ROM's fixed floor quad): switch decals lie flat but turn with the camera yaw, art top always up the screen
  }
  async load() {
    const get = async rel => { try { const r = await fetch(this.root + rel); return r.ok ? await r.json() : null; } catch { return null; } };
    [this.gim, this.doc] = await Promise.all([get('gimmicks.json'), get('props/props.json')]);
    return !!(this.gim && this.doc);
  }
  get available() { return !!(this.gim && this.doc); }

  _sheet(png) {
    if (!this.sheets.has(png)) this.sheets.set(png, TEX.loadAsync(this.root + 'props/' + png).catch(e => { throw e instanceof Error ? e : new Error('prop texture failed to load: ' + this.root + 'props/' + png); }).then(t => {
      t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; return t; }));
    return this.sheets.get(png);
  }
  _mesh(rel, anim, wrap) {
    if (!this.meshes.has(rel)) this.meshes.set(rel, loadMesh(this.root + 'props/', { mesh: rel, anim }).then(o => {
      // DS texture wrap: repeat / mirrored repeat per material (the OBJ cannot carry it); UVs of the real models run past 1.0
      o.traverse(m => { if (!m.isMesh) return; for (const mat of [m.material].flat()) {
        const w = wrap?.[mat.name], t = mat.map; if (!w || !t) continue;
        t.wrapS = w[0] ? (w[2] ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping) : THREE.ClampToEdgeWrapping;
        t.wrapT = w[1] ? (w[3] ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping) : THREE.ClampToEdgeWrapping; t.needsUpdate = true; } });
      prepareMaterials(o);   // ROM cull mode / translucency per material (mesh.ds.json): toon outline shells (reversed winding) show only their far side as a rim, the gimmick 65's open tub is two-sided
      // Depth ties with the map: the game draws the prop exactly at the cell height (no Y bias), so pools lie ON map
      // surfaces (Oasis on kingdom 8's sand at 0, Hot Spring water under kingdom 1's translucent overlay at +5), and the DS shows the prop. [G] The tie goes to the prop:
      // the GX uses a strict 'less' Z test on fixed-point depth (SWAP_BUFFERS = 1: Z-buffer, manual translucent order), which float depth cannot reproduce; a minimal offset stands in.
      o.traverse(m => { if (m.isMesh) for (const v of Object.values(m.userData.variants)) for (const mat of [v].flat()) Object.assign(mat, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }); });
      // Steam (OBJ091 shape1 / shape2): vertical translucent planes with cull = front only. The ROM hides them from behind [C,]; the user wants them
      // from every camera yaw, so translucent front-only materials draw both faces (depth write off, alpha unchanged; texture pixels untouched). [G] option beyond the ROM.
      o.traverse(m => { if (m.isMesh) for (const v of Object.values(m.userData.variants)) for (const mat of [v].flat()) if (mat.transparent && mat.side === THREE.FrontSide) { m.userData.steam = flatVerticalPlane(m); m.renderOrder = 6; Object.assign(mat, { depthTest: true, depthWrite: false, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }); } });
      o.traverse(m => { if (m.isMesh) for (const v of Object.values(m.userData.variants)) for (const mat of [v].flat()) if (mat.transparent && mat.side === THREE.FrontSide) mat.userData.frontOnly = true; });
      this._sides(o);
      applyTextureFilter(o, false, false); this.roots.push(o); return o; }));
    return this.meshes.get(rel);
  }
  /** Translucent front-only materials (ROM cull 2) draw both faces while `steamBothSides` (lab option). */
  _sides(o) { o.traverse(m => { if (m.isMesh) for (const v of Object.values(m.userData.variants)) for (const mat of [v].flat())
    if (mat.userData.frontOnly) { mat.side = this.steamBothSides ? THREE.DoubleSide : THREE.FrontSide; mat.needsUpdate = true; } }); }
  setSteamBothSides(on) { this.steamBothSides = !!on; for (const o of this.roots) this._sides(o); }
  _joint(rel) {
    if (!this.joints.has(rel)) this.joints.set(rel, fetch(this.root + 'props/' + rel).then(r => r.ok ? r.json() : null).catch(() => null));
    return this.joints.get(rel);
  }
  /** Bind a joint.json to a cloned mesh instance: every shape child gets its own matrix; per-vertex shapes get their own position buffer. */
  _bindJoint(inst, doc) {
    const parts = [];
    inst.traverse(m => {
      if (!m.isMesh) return;
      const tag = doc.shapes[m.name]; if (tag === undefined) return;
      m.matrixAutoUpdate = false;
      if (typeof tag === 'number') { parts.push({ m, tag }); return; }
      m.geometry = m.geometry.clone();                                                 // per-vertex matrices: this instance's own positions / normals
      const pos = m.geometry.attributes.position, nrm = m.geometry.attributes.normal;
      parts.push({ m, tags: tag, base: pos.array.slice(), nbase: nrm ? nrm.array.slice() : null });
    });
    return parts;
  }
  _drop(it) {
    if (it.rec) this.look.removeUnit(it.rec);
    if (it.holder) it.holder.parent?.remove(it.holder);
    if (it.mesh) it.mesh.parent?.remove(it.mesh);
    if (it.decal) { it.decal.parent?.remove(it.decal); this.look.removeDecal(it.decal); it.decal.geometry.dispose(); it.tex.dispose(); }
  }
  clear() {
    this.token++;
    for (const it of this.items) this._drop(it);
    this.items = []; this.group.clear();
  }
  setVisible(v) { this.group.visible = v; for (const it of this.items) if (it.rec) it.rec.sprite.visible = v; }

  /** Place every object of the map (id 'NN_MM') as exported (gimmicks.json, the initial state; the Battlefield Viewer). Returns the number of drawn objects. */
  async place(model, mapId) {
    const objs = this.gim?.maps?.[mapId]?.objects || [];
    return this.placeList(model, objs.map(o => ({ ...o, key: o.i, lift: o.liftActive && o.liftH ? o.liftH : 0, alt: this.useB })));
  }
  /** Place a list of live objects (the Skirmish lab, from BattleState.objects): { key, type, x, y, facing, params, lift (height units added while the lift is
   *  active, 0 otherwise), alt (show the second prop objB, the alternate state) }. Replaces everything shown. Returns the number of drawn objects. */
  async placeList(model, list) {
    this.clear(); const token = this.token; this.model = model;
    const seen = new Set(), once = list.filter(o => { const k = o.type + ':' + o.x + ',' + o.y; if (seen.has(k)) return false; seen.add(k); return true; });   // two objects of one type on one cell would be drawn on top of each other (user hint 2026-12-05 about the portals): the first one wins
    const n = (await Promise.all(once.map(o => this._placeOne(model, o, token)))).filter(Boolean).length;
    if (token !== this.token) return 0;
    this.look.applyLook(this.look.s);
    return n;
  }
  /** Length in ms (60 fps) of the joint animation `anim` of object `key`, 0 when it has none. */
  jointMs(key, anim = 0) { const it = this.items.find(i => i.key === key && i.joint); return it ? (it.joint.anims[anim] || it.joint.anims[0]).frames * 1000 / 60 : 0; }
  /** Remove the object `key` (destroyed). */
  remove(key) {
    this.items = this.items.filter(it => { if (it.key !== key) return true; this._drop(it); return false; });
  }
  /** Redraw one object (state / lift change): drops the old model of `o.key` and places the new one. */
  async replace(o, holdMs = 0) {
    // o.play: an event just triggered this object (pressed / toggled): its 'once' animation plays.
    // holdMs: the old model stays drawn that long next to the new one (the burnt fire pillar: the game keeps the flame model visible while its 8-frame
    // command runs); the old one is dropped afterwards.
    if (holdMs > 0) {
      const old = this.items.filter(it => it.key === o.key);
      this.items = this.items.filter(it => it.key !== o.key);
      setTimeout(() => old.forEach(it => this._drop(it)), holdMs);
    } else this.remove(o.key);
    if (!this.model || await this._placeOne(this.model, o, this.token)) this.look.applyLook(this.look.s);
  }

  /** Stand point of prop nnn on cell (x, y): the cell stand point + lift, then the ROM's half-cell draw shift (PROP_SHIFT). */
  _standProp(model, nnn, x, y, lift) {
    const [dx, dy] = propShift(nnn), p = model.stand(x, y, lift);
    return dx || dy ? p.addScaledVector(model.xv, dx * model.S).addScaledVector(model.yv, dy * model.S) : p;
  }
  /** One object -> its prop. Returns true when something was drawn. */
  async _placeOne(model, o, token) {
    const S = model.S, k = S / 100;
    if (NEVER_DRAWN.has(o.type)) return false;   // the banner gimmick (type 1, king-of-the-hill) was removed from the game (user decision 2026-11-15): never drawn, whichever list it arrives in (battle objects, the viewer's map object table)
    const t = this.gim.types[o.type]; if (!t) return false;
    // the instance's active flag (bit 20, gimmicks.json liftActive = type.liftInit) gates drawing: skips an instance when returns 0,
    // i.e. the flag is clear (invisible blockers type 21, Traps, Holes ...). Skirmish items carry no liftActive: objects.js filters them.
    if (o.liftActive === 0) return false;
    const nnn = o.alt ? t.objB : t.objA;
    if (nnn === undefined || nnn >= 100) return false;
    const p = this.doc.props[String(nnn)]; if (!p || !model.cell(o.x, o.y)) return false;
    const cnt = this.gim.props[nnn]?.p13 || 1;
    const vv = String(cnt > 1 ? ((o.params && o.params[0]) || 0) % cnt : 0);
    const v = p.variants[vv] || p.variants['0']; if (!v) return false;
    const lift = (o.lift ? o.lift * this.gim.heightScale * k : 0);
    const stand = this._standProp(model, nnn, o.x, o.y, lift);
    if (p.kind === 'mesh') {
      const [tpl, joint] = await Promise.all([this._mesh(v.mesh, v.anim, v.wrap), v.joint ? this._joint(v.joint) : null]);
      if (token !== this.token) return false;
      const inst = tpl.clone(true); inst.position.copy(stand); inst.scale.setScalar(k);
      inst.rotation.y = (o.facing || 0) * Math.PI / 2;      // MTX_MULT_3x3 RotY(facing * 0x4000),
      inst.userData.obj = o; this.group.add(inst);
      const it = { key: o.key, obj: o, mesh: inst, nnn };
      if (joint) {
        const gp = this.gim.props[nnn];
        const state = o.state ?? t.initState ?? 0;
        Object.assign(it, { joint, parts: this._bindJoint(inst, joint), state, shownPose: '',
          jmode: JOINT_EVENT.has(nnn) ? 'event' : JOINT_CMD.has(nnn) ? 'cmd' : gp?.animMode || ['loop', 'loop', 'once', 'frozen'][gp?.p6 || 0],
          // the resting animation: the state's one (flag 0x10); vine / bridge props: the prop setup binds anim (state == 1 ? 1 : 0) at time 0
          // (run at the end of the creation when ctx +0x6490 is 3 or 4 = maps 04_00 / 09_00, the only maps placing them); else animation 0
          rest: JOINT_STATE.has(nnn) ? (state ? 1 : 0) : JOINT_EVENT.has(nnn) ? (state === 1 ? 1 : 0) : 0, play: null });
        it.phase = it.jmode === 'loop' || it.jmode === 'cmd' ? hashKey(o.key, nnn) % Math.max(1, joint.anims[0].frames) : 0;   // loop start phase rand(length)
        // an event toggled the object: the gate prop plays anim 0 when it goes to state 1 and anim 1 when it goes to state 0 (time 0, flag 0x12); the gimmick 92 plays the gimmick 91's anim 0 (`o.anim`, the door's state
        // stays 0 and the door is destroyed once it ends). Other props: a 'once' prop replays animation 0 (event command 0)
        if (o.play && it.jmode === 'event') it.play = { anim: o.anim ?? (JOINT_STATE.has(nnn) ? (state ? 0 : 1) : 0), start: null };
        else if (o.play && it.jmode === 'once') it.play = { anim: 0, start: null };
        this._pose(it, it.jmode === 'once' && !it.play ? 0 : it.rest, it.jmode === 'once' && !it.play ? joint.anims[0].frames - 1 : 0);
      }
      this.items.push(it);
      return true;
    }
    const q = v.quads[0]; const sheet = await this._sheet(v.sheet || p.sheet); if (token !== this.token) return false;
    const tex = sheet.clone(); tex.needsUpdate = true;
    const entry = { frame_w: p.frame_w, frame_h: p.frame_h, cols: p.frames, frames: p.frames, index: -1 };
    const seq = v.anims?.[0] || q.seq;
    const total = seq.reduce((a, s) => a + s.dur, 0);
    const gp = this.gim.props[nnn];
    const mode = gp?.animMode || ['loop', 'loop', 'once', 'frozen'][gp?.p6 || 0];
    // start phase: once -> rests at the end, frozen -> 0, loop -> (length / variants) * variant when the prop has variants, else random [the game's rand; a stable hash of the key here]
    const phase = mode !== 'loop' ? 0 : cnt > 1 ? Math.floor(total / cnt) * Number(vv) : hashKey(o.key, nnn) % Math.max(1, total);
    const it = { key: o.key, obj: o, v, nnn, p11: q.plane === 'v' ? gp?.p11 || 0 : 0, pose: 0, q, seq, mirror: !!q.flipU, shown: true,
      tex, entry, total, last: -1, name: t.name, mode, phase, start: null, pending: !!o.play };
    if (q.plane === 'v') {
      const rec = this.look.makeUnit(tex, entry, S); rec.managed = true;
      removeSilhouette(rec.silhouette); rec.silhouette = null;   // the see-through (dithered) silhouette is for Pokemon only: objects hidden behind walls stay hidden
      const w = (q.x[1] - q.x[0]) * k * QUAD_SCALE, h = (q.y[1] - q.y[0]) * k * QUAD_SCALE;
      rec.sprite.scale.set(w, h, 1);
      rec.sprite.center.y = -q.y[0] / (q.y[1] - q.y[0]);   // the stand point sits |y0| above the quad bottom
      rec.mod.userData.flatMul && (rec.mod.userData.flatMul.value = itemPush(Math.max(q.z[0], GROUND_SPRITE.minPush)) / 38);   // capped: a unit on the cell always wins (fx/spriteorder.js)
      rec.sprite.renderOrder = TIER.item;                          // the quad's own push toward the camera
      const holder = new THREE.Group(); holder.position.copy(stand); holder.add(rec.sprite);
      rec.ground = holder.position.clone();
      rec.shadowView = null;
      this.group.add(holder); this.look.addUnit(rec, false);
      Object.assign(rec.sprite.userData, { gimmick: o.type, name: t.name });
      it.rec = rec; it.holder = holder;
    } else {                                                                                          // floor decal
      const w = (q.x[1] - q.x[0]) * k, d = (q.z[1] - q.z[0]) * k;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, transparent: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.position.copy(stand).y += q.y[0] * k; m.userData.obj = o;
      m.rotation.y = (o.facing || 0) * Math.PI / 2;                                                   // the same facing turn as every prop
      it.turn = /switch/i.test(t.name || '');
      if (it.turn && this.turnSwitches) m.position.y += SWITCH_LIFT * k;                          // [G] the map mesh rises up to ~5 units over its grid height (grid.json notes): lifted so the turned switch is not buried / cut to a crescent                                                       // W3: see turnSwitches
      this.look.addDecal(m);                                                                          // lit and shadowed like the floor under it
      this.group.add(m); it.decal = m;
    }
    this.items.push(it);
    return true;
  }

  /** Object command `cmd` on object `key`. The command is per model (all instances of a prop
   *  share it): it starts with +0x368 := -1 (no instance kept on slot 1) and addresses one instance (+0x364). cmd 0 restarts slot 1 at time 0 with the animation it
   *  has (only on a model with 2 slots:), 1 / 3 bind slot 1 to anim 0 and keep the instance on slot 1 after the end, 2 / 4 bind anim 1.
   *  It ends after `frames` ticks (frames != -1, the animation is cut there) or when slot 1 reaches its length (frames -1); cmd 4 then clears
   *  the instance's active flag (hidden). `at` = the drawn cell (+0x37E / +0x37F). Sprite props replay their 'once' sequence.
   *  Returns the command's length in ms (60 fps), what the handlers' wait (model +0x364 != -1) lasts; 0 when the object is not drawn. */
  command(key, cmd, frames = -1, at = null) {
    const it = this.items.find(i => i.key === key); if (!it) return 0;
    if (at && (at.x !== it.obj.x || at.y !== it.obj.y) && this.model) {
      const node = it.holder || it.mesh || it.decal, lift = it.obj.lift ? it.obj.lift * this.gim.heightScale * this.model.S / 100 : 0;
      if (node) node.position.copy(this._standProp(this.model, it.nnn, at.x, at.y, lift));
      it.obj = { ...it.obj, x: at.x, y: at.y };
    }
    if (!it.joint) {                                                    // sprite prop (fences ...): its BTP0 sequence restarts
      if (cmd !== 0 || it.mode !== 'once') return 0;
      it.pending = true;
      return (frames >= 0 ? Math.min(frames, it.total) : it.total) * 1000 / 60;
    }
    const nnn = it.nnn;
    if (cmd === 0 && this.gim.props[nnn]?.p6 !== 2 && it.jmode !== 'once') return 0;   // [L] cmd 0 needs the model's second slot (+0x32C >= 2): the 'once' props
    this.kept.delete(nnn);
    for (const o of this.items) if (o.nnn === nnn && o !== it && o.play?.cmd !== undefined) o.play = null;   // one running command per model
    if (cmd === 1 || cmd === 3) { this.slot1.set(nnn, 0); this.kept.set(nnn, key); }
    else if (cmd === 2 || cmd === 4) this.slot1.set(nnn, 1);
    const anim = this.slot1.get(nnn) ?? 0, n = (it.joint.anims[anim] || it.joint.anims[0]).frames;
    it.hidden = false;
    it.play = { anim, start: null, cmd, end: frames >= 0 ? frames : n };
    return it.play.end * 1000 / 60;
  }

  /** An event triggers the object `key` (switch pressed ...): a 'once' prop restarts its sequence from the first frame (command 0) and holds the end again. */
  trigger(key) { for (const it of this.items) if (it.key === key && (it.mode === 'once' || it.jmode === 'once')) it.joint ? (it.play = { anim: 0, start: null }) : (it.pending = true); }

  /** Show joint animation `a` at frame `f` on a joint-animated mesh instance (matrices from joint.json; unchanged pose: nothing to do). */
  _pose(it, a, f) {
    const anim = it.joint.anims[a] || it.joint.anims[0], key = a + ':' + f;
    if (it.shownPose === key) return;
    it.shownPose = key;
    const M = anim.m[Math.min(f, anim.frames - 1)];
    for (const pt of it.parts) {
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
        if (nb) {                                                                       // normals by the 3x3 (renormalised) [lighting only]
          const u = nb[3 * i], v = nb[3 * i + 1], w = nb[3 * i + 2];
          const nx = M[q] * u + M[q + 1] * v + M[q + 2] * w, ny = M[q + 4] * u + M[q + 5] * v + M[q + 6] * w, nz = M[q + 8] * u + M[q + 9] * v + M[q + 10] * w;
          const l = Math.hypot(nx, ny, nz) || 1; nrm.array[3 * i] = nx / l; nrm.array[3 * i + 1] = ny / l; nrm.array[3 * i + 2] = nz / l;
        }
      }
      pos.needsUpdate = true; if (nrm) nrm.needsUpdate = true;
      pt.m.geometry.computeBoundingSphere();
    }
  }

  /** Joint animation of one mesh prop at 60 Hz tick f: an event animation runs from time 0 to its end (the time clamps at the
   *  length, the last frame shows, flag 0x12 clears), then the resting pose returns: 'event' props hold their resting animation at time 0;
   *  'loop' (p6 0/1) wraps, 'once' (p6 2) rests on the end frame, 'frozen' (p6 3) stays on frame 0. */
  _jointTick(it, f) {
    const pl = it.play;
    if (pl && pl.cmd !== undefined) {                                   // an object command (command() above)
      if (pl.start == null) pl.start = f;
      const t = f - pl.start, n = (it.joint.anims[pl.anim] || it.joint.anims[0]).frames;
      if (t < pl.end) {
        const fr = it.jmode === 'cmd' ? Math.min(n - 1, Math.floor(n * t / pl.end)) : Math.min(t, n - 1);
        if (it.jmode === 'cmd') it.phase = fr;
        this._pose(it, pl.anim, fr); return;
      }
      it.play = null;
      if (pl.cmd === 4) it.hidden = true;
    }
    if (it.jmode === 'once' && this.kept.get(it.nnn) === it.key) {   // kept on slot 1 (cmd 1 / 3): its animation's end (the time clamps)
      const a = this.slot1.get(it.nnn) ?? 0; this._pose(it, a, (it.joint.anims[a] || it.joint.anims[0]).frames - 1); return;
    }
    if (pl && pl.cmd === undefined) {
      if (pl.start == null) pl.start = f;
      const t = f - pl.start, n = it.joint.anims[pl.anim].frames;
      if (t <= n) { this._pose(it, pl.anim, Math.min(t, n - 1)); return; }
      it.play = null;
      // at the end the time clamps to the length and the animation stays bound; only the flag-0x10 props (JOINT_STATE) rebind
      // their state's animation at time 0, and only when it is another one. So an opened gimmick 91 (state 0, anim 0) stays open.
      if (it.jmode === 'event' && (!JOINT_STATE.has(it.nnn) || pl.anim === it.rest)) it.held = { anim: pl.anim, frame: n - 1 };
    }
    const n0 = it.joint.anims[0].frames;
    if (it.jmode === 'event' && it.held) this._pose(it, it.held.anim, it.held.frame);
    else if (it.jmode === 'event') this._pose(it, it.rest, 0);
    else if (it.jmode === 'loop') this._pose(it, 0, (f + it.phase) % n0);
    else if (it.jmode === 'cmd') this._pose(it, 0, it.phase % n0);
    else if (it.jmode === 'once') this._pose(it, 0, n0 - 1);
    else this._pose(it, 0, 0);
  }

  /** Steam billboard: the translucent vertical planes of a mesh prop turn together about a vertical axis through the middle of their footprint so their
   *  normal points at the camera yaw (`yaw` null = restore the ROM's fixed planes). Rigid rotation: the depth gap between the layers is unchanged. */
  _steamTurn(it, yaw) {
    if (it.steam === undefined) {
      const ms = []; it.mesh.traverse(m => { if (m.isMesh && m.userData.steam) ms.push(m); });
      let pv = null;
      if (ms.length) { const b = new THREE.Box3(); for (const m of ms) { m.geometry.computeBoundingBox(); b.union(m.geometry.boundingBox); } pv = b.getCenter(new THREE.Vector3()); }
      it.steam = ms.length ? { ms, pv } : null;
    }
    const s = it.steam; if (!s) return;
    const a = yaw == null ? 0 : yaw - it.mesh.rotation.y, c = Math.cos(a), sn = Math.sin(a), { x, z } = s.pv;
    for (const m of s.ms) {
      m.rotation.y = a;                                            // rotation about the pivot: p' = R(p - pv) + pv
      m.position.set(x - (c * x + sn * z), STEAM_LIFT, z - (-sn * x + c * z));
    }
  }
  /** Per frame: BTP0 frame switching of sprite quads (60 fps clock), the view pose of two-sided billboards (`camera` given), the hidden-terrain
   *  skip, and the BTA0 scroll of mesh props. */
  update(nowMs, camera = null) {
    const f = Math.floor(nowMs * 60 / 1000);
    const view = camera ? cameraView(camera) : 0;
    const yaw = camera ? Math.atan2(-_dir.x, -_dir.z) : 0;      // camera yaw (_dir set by cameraView above)
    for (const it of this.items) {
      if (it.decal && it.turn && camera && this.turnSwitches) it.decal.rotation.y = yaw;
      const node = it.holder || it.decal || it.mesh;
      if (node && this.model) {
        node.visible = !it.hidden && !HIDDEN_TERRAIN.has(this.model.cell(it.obj.x, it.obj.y)?.terrain);   // hidden: a command 4 ended
        const b = it.rec?.blob; if (b) { b.fade = node.visible ? 1 : 0; if (!node.visible) b.mesh.visible = false; }   // its blob shadow goes with it
      }
      if (it.mesh && camera) this._steamTurn(it, this.steamBillboard ? yaw : null);
      if (it.joint) { this._jointTick(it, f); continue; }
      if (!it.q) continue;
      const pose = propPose(it.nnn, it.p11, view, it.obj.facing);
      if (pose !== it.pose) {
        it.pose = pose;
        const q = it.v.quads.find(x => x.node === (pose & 1 ? 'reverse' : 'normal'));
        it.shown = !!q;                                       // the node callback hides `normal` in odd poses even when there is no `reverse` quad
        if (q) { it.q = q; it.mirror = !!q.flipU; it.seq = it.v.anims?.[pose >> 1] || it.v.anims?.[0] || q.seq; it.total = it.seq.reduce((a, s) => a + s.dur, 0); it.last = -1; }
      }
      if (it.rec) it.rec.sprite.visible = it.shown;
      if (it.pending) { it.pending = false; it.start = f; }
      let t;
      if (it.mode === 'loop') t = it.total > 1 ? (f + it.phase) % it.total : 0;
      else if (it.mode === 'frozen') t = 0;
      else if (it.start != null && f - it.start < it.total) t = f - it.start;   // playing once
      else { it.start = null; t = it.total; }                                      // rest: the end frame
      let fr = it.seq[it.seq.length - 1].tex;
      for (const s of it.seq) { if (t < s.dur) { fr = s.tex; break; } t -= s.dur; }
      if (fr !== it.last) { it.last = fr; setFrameUV(it.tex, it.entry, fr, it.mirror); }
    }
    for (const r of this.roots) tickMapAnim(r, nowMs);
  }
}
