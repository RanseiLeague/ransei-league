// Move effects for the Skirmish stage: attacker animation + effect sprites + hit reaction, visuals only (no battle RNG).
//
// Taken from the original game's data: the attacker's attack sequence (BTP0 mode B + ATX frames), the hit sequence
// (mode D, DTX frames), the strike frame (anim.hitAt), the effect sprite art and its 17 colour palettes (graphics/effect/*), and
// each move's type / approach (Pokemon.dat -> Waza.dat).
// The attacker's sprite motion is REAL too: the unit actor's move kind (Waza.dat +0x1C bits 14..18) and its
// step programs (attackmotion.json: slide with the terrain height blend, push-back),
// the start frames (scene stage handshake), and the scene end: NOTHING in the scene returns a unit to its cell (it stays where the scene left it until the
// board code's next setCell at the unit's next action / phase start: home(id) / homeAll). The defender's reaction is only its real hit
// sequence (mode D): no tint, no knockback (state 5 kind 13 push-back only with a push cell, hit(id, {push})).
// [GUESS] left: Teleport / Dig / Sky Drop / Shadow Sneak / Future Sight are multi-phase scenes (attackmotion.json multi_phase), the unit is homed after the hold.
// PLACEHOLDER (the per-move effect scripts in effect.bin are not decoded): which sprites a move uses and how they move. Every move
// of a type gets the same generic projectile + impact built from the real atlas sprites in the type's palette.
import * as THREE from 'three';
import { markOverlay } from '../../fx/look.js';
import { Particles, Effect, Rng } from './particles.js';
import { compile, makeDur, sceneOf, playItems, takePending, takeCells } from './fxcompose.js';
import { TABLE_KEY2, TABLE_STYLE8 } from './effectdir.js';

const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const DIRV = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** Deterministic visual noise (not the battle RNG): hash of an integer. */
function hash(n) { n = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) >>> 0; n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35) >>> 0; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }

// Type id (Pokemon.dat / Waza.dat: 0 Normal .. 16 Steel) -> generic effect. pal = palette family (effects.json palette_names),
// tint = optional colour multiplier (the atlas has no green / brown palette), shape = projectile style, imp = impact layers.
/** Placeholder sprite names -> [rect table, rect index] of effect.bin (table 0 = tex_NN.png, table 1 = tex_a5i3.png), picked by eye from the correctly decoded art. */
const SPR = { flame: [0, 0], flame2: [0, 1], flameTall: [0, 2], diamond: [0, 12], bolt1: [0, 4], bolt2: [0, 5], bolt3: [0, 6], bolt4: [0, 7], star: [0, 14], cross: [0, 15],
  orbA: [0, 16], orbB: [0, 17], burst: [0, 18], sparkle: [0, 19], orbC: [0, 20], crescent: [0, 21], spike: [1, 0], ring: [1, 1], halo: [1, 2], blob: [1, 8] };
const FAMILY_TINT = { fire: 0xff7a2a, blue: 0x5aa0ff, purple: 0xb060e0, pink: 0xff80c0, lavender: 0xc0a0ff, cyan: 0x80e8ff, indigo: 0x6060c0, yellow: 0xffe040, black: 0x504868, silver: 0xd0d8e0 };
export const FX = [
  /* 0 Normal   */ { pal: 'silver', shape: 'none', spr: 'orbA', imp: [['star', 'pop', 1.2], ['sparkle', 'radial', 0.6, 5]] },
  /* 1 Fire     */ { pal: 'fire', shape: 'ball', spr: 'orbA', trail: 'flame', imp: [['burst', 'pop', 1.4], ['flame', 'rise', 0.8, 5], ['spike', 'ring', 1.0]] },
  /* 2 Water    */ { pal: 'blue', shape: 'spray', spr: 'orbB', imp: [['ring', 'ring', 1.0], ['orbB', 'radial', 0.5, 6]] },
  /* 3 Electric */ { pal: 'yellow', shape: 'bolt', spr: 'bolt1', imp: [['bolt2', 'strike', 1.0], ['cross', 'pop', 1.3], ['sparkle', 'radial', 0.6, 6]] },
  /* 4 Grass    */ { pal: 'silver', tint: 0x7be26a, shape: 'spray', spr: 'diamond', spin: true, imp: [['diamond', 'radial', 0.6, 7], ['sparkle', 'pop', 1.0]] },
  /* 5 Ice      */ { pal: 'cyan', shape: 'ball', spr: 'diamond', imp: [['star', 'pop', 1.2], ['diamond', 'radial', 0.6, 6], ['ring', 'ring', 0.9]] },
  /* 6 Fighting */ { pal: 'fire', shape: 'none', spr: 'orbA', imp: [['burst', 'pop', 1.6], ['star', 'pop', 0.9]] },
  /* 7 Poison   */ { pal: 'purple', shape: 'ball', spr: 'orbB', imp: [['ring', 'ring', 0.8], ['orbB', 'rise', 0.5, 5]] },
  /* 8 Ground   */ { pal: 'silver', tint: 0xb48a54, shape: 'none', spr: 'orbA', imp: [['burst', 'pop', 1.2], ['diamond', 'radial', 0.7, 6]] },
  /* 9 Flying   */ { pal: 'lavender', shape: 'wave', spr: 'crescent', imp: [['crescent', 'radial', 0.9, 3], ['sparkle', 'pop', 1.0]] },
  /* 10 Psychic */ { pal: 'pink', shape: 'beam', spr: 'ring', imp: [['ring', 'ring', 1.1], ['cross', 'pop', 1.1]] },
  /* 11 Bug     */ { pal: 'silver', tint: 0xb6c94a, shape: 'none', spr: 'orbA', imp: [['burst', 'pop', 1.2], ['crescent', 'radial', 0.7, 3]] },
  /* 12 Rock    */ { pal: 'silver', tint: 0xa8885c, shape: 'fall', spr: 'diamond', imp: [['burst', 'pop', 1.0], ['diamond', 'radial', 0.8, 6]] },
  /* 13 Ghost   */ { pal: 'indigo', shape: 'ball', spr: 'orbC', imp: [['ring', 'ring', 0.9], ['orbC', 'rise', 0.5, 5]] },
  /* 14 Dragon  */ { pal: 'blue', shape: 'ball', spr: 'orbC', trail: 'flame2', imp: [['spike', 'ring', 1.1], ['burst', 'pop', 1.2]] },
  /* 15 Dark    */ { pal: 'black', shape: 'ball', spr: 'orbC', imp: [['burst', 'pop', 1.3], ['crescent', 'radial', 0.8, 4]] },
  /* 16 Steel   */ { pal: 'silver', shape: 'none', spr: 'orbA', imp: [['cross', 'pop', 1.4], ['sparkle', 'radial', 0.6, 5]] },
];

export class MoveFx {
  constructor(stage) {
    this.st = stage; this.parts = []; this.cfg = null; this.tables = null; this.texs = new Map(); this.base = new Map(); this.seed = 1;
    this.particles = new Particles(stage);   // the game's emitter / particle system (particles.js): KO smoke puff = effect 0xA8
    this.enabled = true;     // set false to fall back to the plain lunge / flash
    // The board code's setCell runs when the unit starts its next action: a walk starts from the cell, not from where the scene left the sprite.
    const hop = stage.hop; if (typeof hop === 'function') stage.hop = (id, ...a) => { this.home(id); return hop.call(stage, id, ...a); };
  }
  /** UnitObj:setCell (actor): put the unit's sprite back on its cell (offset, height, alpha). Called at the unit's next action; the
   *  game.js calls homeAll on 'turnStart' (phase start). */
  home(id) {
    const v = this.st.views.get(id); if (!v || !v.sceneOff) return;
    v.sceneOff = false; v.lifted = 0; v.off.set(0, 0, 0); this.st._place(v, v.x, v.y);
    if (v.faded) { this.st._fade(v, 1); v.faded = false; }
  }
  homeAll() { for (const id of this.st.views.keys()) this.home(id); }

  // ---------- data ----------
  /** Loads effects.json + Pokemon.json + Waza.json once (all optional: without them the generic Normal effect is used). */
  load() {
    if (this.loading) return this.loading;
    const root = this.st.root, j = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
    return this.loading = Promise.all([j(root + 'effects/effects.json'), j(root + '../data/decoded/Pokemon.json'), j(root + '../data/decoded/Waza.json'), j(root + 'attackmotion.json')])
      .then(async ([cfg, pk, wz, mot]) => { this.cfg = cfg; this.tables = { pk, wz }; this.mot = mot; await this.particles.load(); return this; });
  }
  /** {type, approach, name} of a unit's move (species -> Pokemon.dat record index-1 -> Waza). */
  moveOf(v) {
    const t = this.tables, pk = t?.pk?.[v.entry.index - 1], w = pk && t.wz?.[pk.move];
    if (this.forceType != null) return { type: this.forceType, approach: 8, name: 'test', power: 0, kind: 16, index: -1 };
    return w ? { type: w.type, approach: w.approach, name: w.name, power: w.power, kind: w.f1c_unk14, index: w.index, keys: [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4], style: w.f1c_unk26 } : { type: 0, approach: 2, name: '?', power: 0, kind: 2, index: -1 };
  }
  /** LEVELS (T3): the scene of ROM move `index` (the chosen slot's move, or the template of an early move) instead of the species' own move. */
  moveByIndex(index, v) {
    const w = this.tables?.wz?.[index]; if (!w) return this.moveOf(v);
    return { type: w.type, approach: w.approach, name: w.name, power: w.power, kind: w.f1c_unk14, index: w.index, keys: [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4], style: w.f1c_unk26 };
  }
  /** Placeholder sprite `name` in palette `palName`: a rect of the effect texture (rect tables of effect.bin, SPR below). The old picks were cut from the 256-wide
   *  atlas_NN.png, which interleaves two texture rows per line: every bolt / orb was squashed and bled into its neighbour. Table 1 = the A5I3 white mask (tinted). */
  async _tex(name, palName) {   // null = no texture data (effects.json missing / stale pack): the effect is skipped, one console warning, the battle goes on
    try {
      const c = this.cfg, spr = SPR[name];
      if (!c?.palette_names || !c.rects || !spr) { if (!this._texWarned) { this._texWarned = true; console.warn('movefx: effect textures unavailable (' + (!c ? 'effects/effects.json not loaded: stale or incomplete data pack?' : 'no rects / sprite ' + name) + '); effects skipped'); } return null; }
      const [table, ri] = spr, pal = c.palette_names[palName] ?? 0, P = this.particles, key = table + ':' + pal + name;
      if (!this.texs.has(key)) {
        await P._load(pal, table); const rect = c.rects[table][ri];
        this.texs.set(key, { tex: P._tex(pal, rect, table), w: rect[2] - rect[0], h: rect[3] - rect[1], table });
      }
      return this.texs.get(key);
    } catch (e) { if (!this._texWarned) { this._texWarned = true; console.warn('movefx: effect texture failed, effects skipped:', e && e.message || e); } return null; }
  }
  /** WazaEffect effect ids of a move's anim keys (Waza.anim_key1..4 -> WazaEffect.dat, 255 = none): [{slot, id}]. */
  realFx(mv) {
    const we = this.cfg?.wazaEffect, out = [];
    (mv.keys || []).forEach((k, i) => { const r = k < 255 && we?.[k]; if (r && this.particles.data?.effects?.[r[0]]) out.push({ slot: i + 1, id: r[0] }); });
    return out;
  }
  /** ROM scene scheduling of a move's effect keys (the Effect Lab 'ROM order' option is the reference). Stage = key slot
   *  (S1 key1, S2 key2, S3 key3); each stage starts when the previous stage's effect has no live particle (effect manager count 0), so `await` of the run
   *  promise IS the gate. Anchors: key1 = the attacker's sprite position (follows the lunge), key2 = the attacker's cell edge toward the target with the facing angle
   *  (table {45, 100, -135, -80}; spawn style 8: table {140, 80, 320, 270}), key3 = the cell centre of each target
   *  (angle 0, only ids <= 0xD1; a miss spawns nothing: the caller does not call hit). The angle is NOT indexed by the logical direction: makes it camera-relative, so it
   *  follows the world direction under the current orbit (effectdir.js, exact at the 4 ROM views). Styles 8..13 / cell modes 0, 1, 9 (key4 sparks etc.) are the special-move classes (brief 3b). */
  /** Sound of an effect spawn (ROM: PlaySE(0x22 + the effect's WazaEffect sound byte, 0x7F) beside each spawn, ...); never throws. */
  _snd(id) { try { window.sfx?.effect(id, this.cfg?.wazaEffect); } catch { /* sound must never break a scene */ } }
  _key(slot, list, v, dir, mv, tg) {
    const e = list.find(x => x.slot === slot); if (!e) return Promise.resolve(false);
    this._snd(e.id);
    const st = this.st, S = st.model.S;
    if (slot === 1) return this.particles.play(e.id, () => this._body(v, 0.5));
    const w = st._world(dir), edge = this._cellPt(v.x, v.y, 0.5).addScaledVector(w, S * 0.5);
    // direction = the WORLD direction attacker -> target as seen from the current orbit (effectdir.js; = the ROM tables at the 4 ROM views)
    return this.particles.play(e.id, () => edge, { orient: { table: mv.style === 8 ? TABLE_STYLE8 : TABLE_KEY2, dir: w } });
  }
  /** Key3 on a target's cell centre (called with the hit reaction: key3 and the hit sequence start together). */
  _impact(atk, tv) {
    const e = atk.list.find(x => x.slot === 3); if (!e || e.id > 0xD1 || atk.hit.has(tv.id)) return Promise.resolve(false);
    atk.hit.add(tv.id); const pt = this._cellPt(tv.x, tv.y, 0.5); this._snd(e.id);
    return this.particles.play(e.id, () => pt);
  }

  // ---------- particles ----------
  /** One effect sprite. spec: {spr, fx(type entry), from, to, life(ms), s0, s1 (cells), a0,a1, rot, spin, delay, jitter} */
  async spawn(fx, spr, o) {
    const T = await this._tex(spr, fx.pal); if (!T) return false;   // resolves like a finished particle
    const S = this.st.model.S;
    const mat = new THREE.SpriteMaterial({ map: T.tex, transparent: true, alphaTest: 0.5, depthTest: false, depthWrite: false });
    if (T.table === 1) mat.color.setHex(fx.tint ?? FAMILY_TINT[fx.pal] ?? 0xffffff); else if (fx.tint != null) mat.color.setHex(fx.tint);   // [GUESS] table-1 art is a white mask: tint by family
    const sp = new THREE.Sprite(mat); sp.renderOrder = 36; markOverlay(sp); sp.visible = false;
    this.st.fxGroup.add(sp);
    const p = { sp, T, o, S, t0: performance.now() + (o.delay || 0) / this.st.timeScale, life: o.life / this.st.timeScale };
    this.parts.push(p);
    return new Promise(res => { p.done = res; });
  }
  /** KO smoke puff (spawns effect 0xA8 at the unit's cell centre + half a cell up): resolves when the last particle is gone (false: no data). */
  puff(id, effect = 168) {
    const v = this.st.views.get(id); if (!v) return Promise.resolve(false);
    const at = this._body(v, 0.5);                       // the handle point is fixed: the sprite is hidden / removed while the puff plays
    return this.particles.play(effect, () => at);
  }
  update(now) {
    this.particles.update(now);
    for (const p of this.parts.slice()) {
      const k = (now - p.t0) / p.life;
      if (k < 0) continue;
      if (k >= 1) { this.parts.splice(this.parts.indexOf(p), 1); p.sp.parent?.remove(p.sp); p.sp.material.dispose(); p.done(); continue; }
      const o = p.o, S = p.S, e = o.ease ? ease(k) : k;
      p.sp.visible = true;
      p.sp.position.lerpVectors(o.from, o.to || o.from, e);
      if (o.arc) p.sp.position.y += Math.sin(Math.PI * e) * o.arc * S;
      if (o.rise) p.sp.position.y += o.rise * S * e;
      if (o.jit) { p.sp.position.x += (hash((now / 40) | 0) - 0.5) * o.jit * S; p.sp.position.z += (hash(((now / 40) | 0) + 7) - 0.5) * o.jit * S; }
      const sc = (o.s0 + (o.s1 - o.s0) * e) * S * 1.0;
      p.sp.scale.set(sc * p.T.w / 32, sc * p.T.h / 32, 1);
      p.sp.material.opacity = o.a0 + ((o.a1 ?? o.a0) - o.a0) * (o.fade === 'late' ? Math.max(0, (k - 0.5) * 2) : k);
      p.sp.material.rotation = (o.rot || 0) + (o.spin ? k * 9 : 0);
    }
  }
  clear() { this.particles.clear(); for (const p of this.parts) { p.sp.parent?.remove(p.sp); p.sp.material.dispose(); p.done(); } this.parts = []; }

  // ---------- geometry helpers ----------
  /** World point at a unit's body (cell centre + its current offset). */
  _body(v, h = 0.5) { const st = this.st; return st.model.center(v.x, v.y, st.model.S * h).add(v.off); }
  _cellPt(x, y, h = 0.5) { const st = this.st; return st.model.center(x, y, st.model.S * h); }
  /** Nearest enemy along `dir` (lateral +-1 cell tolerated), else a cell 2 steps away. */
  findTarget(v, dir) {
    const [dx, dy] = DIRV[dir], st = this.st;
    for (let k = 1; k <= 8; k++) {
      for (const l of [0, -1, 1]) {
        const x = v.x + dx * k + (dx === 0 ? l : 0), y = v.y + dy * k + (dy === 0 ? l : 0);
        for (const w of st.views.values()) if (!w.dead && w.id !== v.id && w.x === x && w.y === y && w.side !== v.side) return { x, y, dist: k, view: w };
      }
    }
    return { x: v.x + dx * 2, y: v.y + dy * 2, dist: 2, view: null };
  }

  // ---------- the attacker's motion ----------
  /** Terrain height of the point `a` cells along `dir` from the unit's cell centre, relative to its own centre, in world units (0 on flat ground).
   *  The actor's slide target is a vertex of the map cell (3x3 MLSP vertex words, centre / edge midpoints) and the slide blends the base height
   *  linearly with the travel, so the sprite rises / falls by the vertex height difference. a = n cells (centre of the n-th cell), a = n +- 0.5
   *  (edge midpoint of cell n toward / away from the target); the n-th cell stops at the map edge. grid h[] is row-major. */
  heightAt(v, dir, a) {
    const m = this.st.model, [dx, dy] = DIRV[dir], n = Math.trunc(a), fr = a - n;
    let x = v.x + dx * n, y = v.y + dy * n;
    while ((x !== v.x || y !== v.y) && !m.cell(x, y)) { x -= dx; y -= dy; }            // stop at the map edge
    const c = m.cell(x, y), c0 = m.cell(v.x, v.y); if (!c || !c0 || !c.h || c.h.length !== 9) return 0;
    const edge = [1, 5, 7, 3];                                                         // N E S W in the row-major 3x3 grid
    const k = fr === 0 ? 4 : edge[fr > 0 ? dir : (dir + 2) % 4];
    return m.height(c.h[k]) - m.height(c0.h[4]);
  }
  /** Segments of the unit actor's slide states for a move, in display frames since the scene's stage 1 start (S1; negative = before it), from attackmotion.json:
   *  [{f0, f1, a0, a1, hop, u0, u1, h0, h1, al0, al1}], a = cells toward the target from the cell centre, u = up in cells, h = terrain height blend (world),
   *  al = sprite alpha. Each step is a linear slide over dur ticks (tick = 2 frames, the actor runs at 30 Hz) that starts dur + 1 ticks after the previous one
   *  (state 2 ends one update before state 4 sets up the next step); height = hop * sin(pi t) or a linear rise. Kind 2/3 moves first back off half a cell (state 5
   *  kind 10) and start their steps 14 frames after S1 (4 without the prelude); the other approaches start as derived_start() in tools/attackmotion.py says.
   *  ctx.heightAt(a) -> world height difference of the slide target (see heightAt). */
  motionOf(mv, ctx = {}) {
    const M = this.mot; if (!M || mv.kind == null || mv.kind > 10) return null;
    const K = M.kinds[mv.kind], T = M.tick_frames, segs = [], hAt = ctx.heightAt || (() => 0), cur = { a: 0, u: 0, h: 0, al: 1 };
    const run = (prog, dur, f0) => prog.forEach((p, i) => {
      const f = f0 + i * (dur + 1) * T, a1 = p.to ?? cur.a, s = { f0: f, f1: f + dur * T, a0: cur.a, a1, hop: p.hop || 0, u0: cur.u, u1: p.rise != null ? p.rise / M.cell : cur.u,
        h0: cur.h, h1: p.to != null ? hAt(p.to) : cur.h, al0: cur.al, al1: p.fade ? p.fade[1] : cur.al };
      segs.push(s); cur.a = s.a1; cur.u = s.u1; cur.h = s.h1; cur.al = s.al1;
    });
    const pre = M.prelude_kinds.includes(mv.kind);
    if (pre) run(M.prelude.prog, M.prelude.dur, 0);
    const st = M.start[mv.approach];
    if (mv.approach === 2) run(K.prog, K.dur, pre ? st.prelude : st.plain);
    else if (mv.approach !== 8 && st != null) run(K.prog, K.dur, typeof st === 'number' ? st : st.obs_frames);   // approach 0 / 4: [OBS] frames
    return segs.length ? segs : null;
  }
  /** Pose {a, u, hb, al} of the segments at frame f (positions change once per tick). */
  motionAt(segs, f) {
    let r = { a: 0, u: 0, hb: 0, al: 1 };
    for (const s of segs) {
      if (f < s.f0) break;
      const t = Math.min(1, Math.floor((f - s.f0) / this.mot.tick_frames) * this.mot.tick_frames / (s.f1 - s.f0));
      // hop = hop * sin(pi t): the game indexes its 5-degree sine table with floor(36 t), t in ticks / duration
      const sn = s.hop ? Math.sin(Math.PI * Math.floor(36 * t) / 36) : 0;
      r = { a: s.a0 + (s.a1 - s.a0) * t, u: s.u0 + (s.u1 - s.u0) * t + s.hop * sn / this.mot.cell, hb: s.h0 + (s.h1 - s.h0) * t, al: s.al0 + (s.al1 - s.al0) * t };
    }
    return r;
  }

  // ---------- composed effects (design-only moves; ROM moves never take this path) ----------
  /** Compile a `compose` list (data/design/move_effects.json) once: timeline items over existing ROM effects. */
  _composeItems(comp) {
    const c = this._cc ||= new WeakMap(); if (c.has(comp)) return c.get(comp);
    const we = this.cfg?.wazaEffect, data = this.particles.data, wz = this.tables?.wz, dur = this._dur ||= makeDur(Effect, Rng, data);
    const items = compile(comp, { dur, cells: this._cells, scene: i => { const w = wz?.find(x => x.index === i && !x.dummy); return w ? sceneOf(w, we, id => data.effects[id]?.length) : []; } });
    c.set(comp, items); return items;
  }
  /** Play the items of one phase ('attack': key1 / key2 style at the attacker; 'hit': at the target `tv`). Resolves when they are all over. */
  _composePlay(comp, phase, v, dir, tv, first = true) {   // `first`: the first target of this attack; 'cells' items (placed on the move's shape, from the attacker) play once per attack
    const st = this.st, S = st.model.S, w = st._world(dir), items = this._composeItems(comp).filter(i => i.phase === phase && (first || !i.off.abs));
    if (!items.length) return Promise.resolve(false);
    const edge = this._cellPt(v.x, v.y, 0.5).addScaledVector(w, S * 0.5), tp = tv ? this._cellPt(tv.x, tv.y, 0.5) : this._cellPt(v.x, v.y, 0.5).addScaledVector(w, S * 2);
    const P = { play: (id, a, o) => { this._snd(id); return this.particles.play(id, a, o); } };   // composed scenes play their ROM effects: each plays its own ROM sound
    return playItems(P, items, { A: () => this._body(v, 0.5), E: () => edge, T: () => tp, dir: w, S, tables: { key2: TABLE_KEY2, style8: TABLE_STYLE8 }, timeScale: st.timeScale, follow: true });
  }

  // ---------- the attack ----------
  /** Attacker animation + travelling effect. Resolves when the projectile has arrived (the caller then applies the damage events).
   *  The sprite is left where the scene ends (Flame Wheel / Body Slam / Dragon Rush: on the landing cell, at its height): it only goes back to the cell with home.
   *  opts.land (charge moves, Waza movement 0): core's landing cell (chargeLanding), or null when there is none. The motion programs end on it
   *  (kinds 3 / 4: one cell ahead = land index 1; kind 5: two = index 9; kind 7: one back = index 5); the Volt Switch return step (kind 7) only plays when
   *  the battle result holds a landing cell (scene stage 4, reads +0x2E), so it is dropped for null (core voltSwitch: reach mode 2). */
  async attack(id, dir, opts = {}) {
    const st = this.st, v = st.views.get(id); if (!v) return;
    await this.load();
    this.home(id);                                                   // the unit's next action: the board code's setCell put it on its cell
    const mv = opts.moveIndex != null ? this.moveByIndex(opts.moveIndex, v) : this.moveOf(v), fx = FX[mv.type] || FX[0], tg = this.findTarget(v, dir), S = st.model.S;
    const comp = opts.compose ?? takePending(); this._cells = opts.cells ?? takeCells(); if (this._cc) this._cc = new WeakMap();   // the move's range-shape cells ('cells' pattern): compile per attack                      // design-only move with composed effects: replaces the template's keys (the motion stays the template's)
    const rfx = comp ? [] : this.realFx(mv);
    const rom = mv.index >= 0;                                       // every ROM move has keys: the typed placeholder is only for non-ROM moves (forceType / tests)
    if (!rom && !comp) { try { window.sfx?.typeEffect(mv.type, this.tables?.wz, this.cfg?.wazaEffect); } catch { /* ignore */ } }   // no ROM scene: the impact sound of that type's ROM moves (design choice)
    this.lastAtk = { type: mv.type, dir, from: id, real: rom, list: rfx, hit: new Set(), compose: comp || null };
    const HOLD = 60;                                                 // frames the lunge POSE stays after the sequence [OBS: Eevee frames 230..289]; the position is not touched
    const hasAnim = !!v.anim, w = st._world(dir), contact = mv.approach === 2 || tg.dist <= 1 || fx.shape === 'none', k1At = [2, 3].includes(mv.kind) ? 8 : 0;   // kinds 2 / 3 spawn key1 after the prelude slide (about S1 + 8 frames [L])
    const msPer = 1000 / ((hasAnim && v.anim.fps) || 60) / st.timeScale;
    // The sprite's slide comes from the move's motion kind (motionOf): ranged moves (kind 16) do not move at all.
    // Without the real animation a short generic lunge stands in [GUESS].
    const segs = hasAnim ? this.motionOf(mv, { heightAt: a => this.heightAt(v, dir, a) }) || [] : null, fall = [[0, 0], [12, contact ? 0.5 : 0], [22, 0]];
    if (segs && mv.kind === 7 && 'land' in opts && !opts.land) segs.pop();
    if (segs?.length && opts.land) {                                 // check: the ROM's motion program ends on core's landing cell (true for every shipped move)
      const end = Math.abs(opts.land.x - v.x) + Math.abs(opts.land.y - v.y), back = mv.kind === 7 ? -1 : 1, last = segs[segs.length - 1];
      if (last.a1 !== back * end) console.warn('movefx: motion kind', mv.kind, 'ends at', last.a1, 'cells, core landing at', back * end);
    }
    const multi = this.mot?.multi_phase?.ids?.includes(mv.index);    // Teleport / Dig / Sky Drop / Shadow Sneak / Future Sight: later scene phases not decoded
    // approach 0 (Fiery Dance) starts its steps before S1 (the attack sequence waits for them, stage 0) [OBS]
    const lead = segs?.length ? Math.max(0, -Math.min(...segs.map(q => q.f0))) * msPer : 0;
    const pose = ms => {                                             // ms since S1 (negative during the lead)
      if (segs) return segs.length ? this.motionAt(segs, ms / msPer) : { a: 0, u: 0, hb: 0, al: 1 };
      const f = ms / 18.7; let a = 0;
      for (let i = 1; i < fall.length; i++) if (f <= fall[i][0]) { a = fall[i - 1][1] + (fall[i][1] - fall[i - 1][1]) * (f - fall[i - 1][0]) / (fall[i][0] - fall[i - 1][0]); break; }
      return { a, u: 0, hb: 0, al: 1 };
    };
    const put = r => { v.off.copy(w).multiplyScalar(r.a * S); v.off.y += r.u * S + (r.hb || 0); st._place(v, v.x, v.y); if (r.al !== 1 || v.faded) { st._fade(v, r.al); v.faded = r.al !== 1; } };
    // Sky Drop (scene kind 2) lifts every target with state 5 kind 17: hold d ticks, then a linear rise of 28 units over d ticks (the landing is in hit())
    // [OBS: its later phases]. Same step timing as the unit's own kind programs.
    const L = this.mot?.scene_kind?.[mv.index] === 2 && tg.view ? this.mot.st5[17] : null, tv = tg.view;
    if (L) { tv.lifted = 28 / this.mot.cell; tv.sceneOff = true; }
    const liftAt = ms => {
      if (!L) return;
      const T = this.mot.tick_frames, f = ms / msPer - (L.dur + 1) * T, t = Math.min(1, Math.max(0, Math.floor(f / T) * T / (L.dur * T)));
      tv.off.y = tv.lifted * S * t; st._place(tv, tv.x, tv.y);
    };
    if (lead > 0) await st.tween(lead, t => { put(pose(t * lead - lead)); });
    const real = st.playAction(id, 'attack', { tail: HOLD });        // length in ms of the real attack sequence (0 = none); starts at S1
    const dur = real || 420, hitMs = real && v.anim.hitAt != null ? v.anim.hitAt / (v.anim.fps || 60) * 1000 / st.timeScale : dur * 0.55;
    const total = Math.max(dur, segs?.length ? Math.max(...segs.map(q => q.f1)) * msPer : 0);
    let fired = null, k1 = null;
    await st.tween(total, t => {
      const ms = t * total;
      put(pose(ms)); liftAt(ms);
      if (rom) { if (!k1 && ms >= k1At * msPer) k1 = comp ? this._composePlay(comp, 'attack', v, dir, tg.view) : this._key(1, rfx, v, dir, mv, tg); }                // S1
      else if (!fired && ms >= hitMs) fired = contact ? Promise.resolve() : this._projectile(v, tg, fx, mv);
    });
    if (hasAnim) {
      v.sceneOff = true;                                             // the unit stays where the scene left it (nothing in the scene calls setCell) until home()
      if (multi) {                                                   // [GUESS] the later phases of these scenes are not decoded: home after the hold
        const tok = v.holdTok = {};
        setTimeout(() => { if (v.holdTok === tok) { v.holdTok = null; this.home(id); if (tv && !tv.dead) this.home(tv.id); } }, HOLD * msPer * 2);
      }
    } else put({ a: 0, u: 0, hb: 0, al: 1 });
    if (rom) { await (k1 || (comp ? this._composePlay(comp, 'attack', v, dir, tg.view) : this._key(1, rfx, v, dir, mv, tg))); if (!comp) await this._key(2, rfx, v, dir, mv, tg); return; }   // S1 -> S2 gate, then S2; key3 plays with hit()
    if (!fired) fired = contact ? Promise.resolve() : this._projectile(v, tg, fx, mv);
    await fired;
  }
  async _projectile(v, tg, fx, mv) {
    const st = this.st, S = st.model.S, from = this._body(v, 0.55).addScaledVector(st._world(v.facing), S * 0.35), to = tg.view ? this._body(tg.view, 0.5) : this._cellPt(tg.x, tg.y, 0.5);
    const ms = 140 + tg.dist * 75, ps = [];
    if (fx.shape === 'ball' || fx.shape === 'wave') {
      ps.push(this.spawn(fx, fx.spr, { from, to, life: ms, s0: 0.7, s1: 0.8, a0: 1, spin: fx.spin }));
      if (fx.trail) for (let i = 1; i <= 4; i++) ps.push(this.spawn(fx, fx.trail, { from, to, life: ms, delay: i * 40, s0: 0.5, s1: 0.2, a0: 0.9, a1: 0.1, rise: 0.05 * i }));
    } else if (fx.shape === 'spray') {
      for (let i = 0; i < 7; i++) {
        const j = new THREE.Vector3((hash(i * 3 + 1) - 0.5) * S * 0.3, (hash(i * 3 + 2) - 0.5) * S * 0.25, (hash(i * 3 + 3) - 0.5) * S * 0.3);
        ps.push(this.spawn(fx, fx.spr, { from: from.clone().add(j), to: to.clone().add(j), life: ms, delay: i * 35, s0: 0.45, s1: 0.5, a0: 1, spin: fx.spin, rot: i }));
      }
    } else if (fx.shape === 'bolt') {
      const n = Math.max(3, tg.dist * 2);
      for (let i = 0; i < n; i++) {
        const q = i / (n - 1), a = from.clone().lerp(to, q);
        ps.push(this.spawn(fx, ['bolt1', 'bolt2', 'bolt3', 'bolt4'][i % 4], { from: a, life: 220, delay: i * 25, s0: 0.55, s1: 0.55, a0: 1, jit: 0.15 }));
      }
    } else if (fx.shape === 'beam') {
      for (let i = 0; i < 5; i++) ps.push(this.spawn(fx, 'ring', { from, to, life: ms, delay: i * 60, s0: 0.3, s1: 1.0, a0: 1, a1: 0.2 }));
    } else if (fx.shape === 'fall') {
      const hi = to.clone(); hi.y += S * 1.6;
      for (let i = 0; i < 4; i++) ps.push(this.spawn(fx, fx.spr, { from: hi.clone().add(new THREE.Vector3((i - 1.5) * S * 0.2, 0, 0)), to: to.clone().add(new THREE.Vector3((i - 1.5) * S * 0.15, 0, 0)), life: 260, delay: i * 70, s0: 0.6, s1: 0.6, a0: 1, spin: true }));
    }
    await Promise.all(ps);
  }

  // ---------- the hit ----------
  /** Impact effect at the target + its real hit sequence (BTP0 mode D). Resolves around the peak of the reaction.
   *  REAL: that is ALL the sprite does. No tint (the draw only modulates polygon alpha), no knockback: the push-back is
   *  state 5 kind 13 and only runs when the battle result has a push cell (opts.push = {x, y}, the cell the unit is pushed to). Sky Drop targets land with the
   *  hit (state 5 kind 18, 10 ticks). The white flash / starburst are effect sprites (the generic placeholder impact below). A miss has no reaction at all
   *  (result codes 1 / 5 skip it): the caller simply does not call hit. */
  /** The Volt Switch partner (battle result +0x32): state 5 kind 14, a linear slide (hop 0) of 4 ticks to the attacker's cell, started by the scene's last stage
   *  (UnitObj) before it sets the cell. The caller moves the logical cell. */
  /** State 5 kind 14 (Volt Switch partner) or kind 13 (knockback push): a linear slide to `to`. */
  async displace(id, to, kind = 14) {
    const st = this.st, v = st.views.get(id); if (!v) return;
    await this.load();
    const M = this.mot, ms = (M?.st5?.[kind]?.dur || 4) * (M?.tick_frames || 2) * 1000 / 60 / st.timeScale;
    const a = st.model.standUnit(to.x, to.y), b = st.model.standUnit(v.x, v.y), o0 = v.off.clone();
    v.sceneOff = true;
    await st.tween(ms, t => { v.off.copy(o0).addScaledVector(a.clone().sub(b), t); st._place(v, v.x, v.y); });
  }
  async hit(id, opts = {}) {
    const st = this.st, v = st.views.get(id); if (!v) return;
    await this.load();
    const atk = this.lastAtk || { type: 0, dir: v.facing }, fx = FX[atk.type] || FX[0], S = st.model.S, at = this._body(v, 0.5);
    st.playAction(id, 'hit', { tail: 4 }); v.holdTok = null;
    const ps = [];
    if (atk.compose) { if (!atk.hit.has(v.id)) { atk.hit.add(v.id); ps.push(this._composePlay(atk.compose, 'hit', this.st.views.get(atk.from) || v, atk.dir, v, atk.hit.size === 1)); } }
    else if (atk.real) ps.push(this._impact(atk, v));                     // S3: key3 on the target's cell with the hit reaction
    for (const [spr, mode, size, n = 1] of atk.real ? [] : fx.imp) {   // the move's own effect.bin effects (_key / _impact, ROM order) replace the generic impact
      for (let i = 0; i < n; i++) {
        const a = (i / n + hash(i + spr.length) * 0.3) * Math.PI * 2, r = 0.5 * S, base = { from: at.clone(), life: 380, a0: 1, a1: 0 };
        if (mode === 'pop') ps.push(this.spawn(fx, spr, { ...base, s0: size * 0.4, s1: size, ease: true, fade: 'late', life: 340 }));
        else if (mode === 'ring') ps.push(this.spawn(fx, spr, { ...base, s0: size * 0.3, s1: size * 1.5, fade: 'late', life: 420 }));
        else if (mode === 'radial') ps.push(this.spawn(fx, spr, { ...base, to: at.clone().add(new THREE.Vector3(Math.cos(a) * r, (hash(i + 9) - 0.2) * 0.4 * S, Math.sin(a) * r)), s0: size, s1: size * 0.5, rot: a, ease: true }));
        else if (mode === 'rise') ps.push(this.spawn(fx, spr, { ...base, from: at.clone().add(new THREE.Vector3(Math.cos(a) * 0.2 * S, -0.2 * S, Math.sin(a) * 0.2 * S)), s0: size, s1: size * 0.6, rise: 0.8, delay: i * 40 }));
        else if (mode === 'strike') { const top = at.clone(); top.y += S * 0.9; ps.push(this.spawn(fx, spr, { ...base, from: top, to: at.clone(), s0: 1, s1: 1, life: 240, jit: 0.1 })); }
      }
    }
    const M = this.mot, ms1 = k => (M?.st5?.[k]?.dur || 4) * (M?.tick_frames || 2) * 1000 / 60 / st.timeScale;
    if (v.lifted) {                                                  // state 5 kind 18: linear fall from 28 units to the cell with the hit sequence
      const h = v.lifted; v.lifted = 0;
      ps.push(st.tween(ms1(18), t => { v.off.y = h * S * (1 - t); st._place(v, v.x, v.y); }));
    }
    if (opts.push) {                                                 // state 5 kind 13: slide to the push cell (hop 0), 4 ticks; the caller moves the logical cell
      const to = st.model.standUnit(opts.push.x, opts.push.y), from = st.model.standUnit(v.x, v.y), o0 = v.off.clone();
      v.sceneOff = true;
      ps.push(st.tween(ms1(13), t => { v.off.copy(o0).addScaledVector(to.sub(from), t); st._place(v, v.x, v.y); }));
    }
    await st.tween(460, () => {});                                   // flow gating only (the hit sequence itself runs on the sprite)
    return Promise.all(ps);
  }
}
