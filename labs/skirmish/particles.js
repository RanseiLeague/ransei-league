// The game's own particle effects (effect.bin emitters), a port of the original particle manager.
//
// Follows the original: the emitter record (0x78 bytes), the spawn of one particle (position
// shape, velocity type, scale / rotation / alpha / life ranges), the per-frame particle update (age, lerps, velocity mode,
// alpha ramps, frame animation), the draw (a unit quad scaled to sx x sy DS pixels, rotated, textured with the effect-atlas rect
// `table[frame]` in palette `pal`, translucent with alpha/31) and the emitter timing (a burst spawns `count` particles at once, a loop emitter
// `count` per 60 frame-units). The manager updates once per 30 Hz game tick with dt = 2 (particle ages 2, 2, 4, 4, 6 ... in a capture of effect 0xA8; the burst spawns and updates in its first tick).
// The battle effect spawn puts the handle at the unit's cell centre + half a cell up and sets the "battle" flag (+0x26), which scales every
// emitter length by 5 / zoom (zoom = int(game state +0xD18 >> 12): 12 on the idle board, 10 during the attack scene) and every particle size by the same factor.
// [OBS] The random numbers: the game uses an MT19937 whose state at the moment of the effect is not reproducible, so a seeded generator draws from the same ranges.
// Not exercised by effect 0xA8 and therefore only transcribed, not verified: shape 1 / 4, velocity types 1 / 3, the face-travel flag, the
// frame animation (flag 0x80), colour lerp (flag 0x20), the 1.25 scale flag (0x200).
import * as THREE from 'three';
import { effectAngle } from './effectdir.js';
import { markOverlay } from '../../fx/look.js';
import { QUAD_SCALE } from '../../fx/ground.js';

const FRAME_HZ = 60;
const TICK = 2;      // the effect manager runs once per 30 Hz game update with dt = 2 (age +2: observed in effect 0xA8, ages 2, 2, 4, 4, 6 ...)
const idiv = (a, b) => b === 0 ? 0 : Math.trunc(a / b);                 // the game's signed integer divide
const lerp12 = (a, b, t) => Math.floor((a * (4096 - t) + b * t + 0x800) / 4096);   // (a * (1 - t) + b * t), t in 12-bit fixed
const tdiv = (num, den) => den === 0 ? 0 : Math.floor(num * 4096 / den + 0.5);    // (num << 12) / den, rounded to nearest (observed: t = 2458 for 12 / 20 of 4096 = 2457.6)

export class Rng {
  constructor(seed = 1) { this.s = seed >>> 0 || 1; }
  next() { let t = this.s += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  /** rand(n) in [0, n): (high word of rnd32 * n); n <= 0 gives 0. */
  below(n) { return n > 0 ? Math.floor(this.next() * n) : 0; }
}

/** colour lerp of two BGR555 values: per channel, 12-bit fixed. */
function colorLerp(c0, c1, t) {
  const ch = s => lerp12((c0 >> s & 31) << 12, (c1 >> s & 31) << 12, t) >> 12;
  return ch(10) << 10 | ch(5) << 5 | ch(0);
}

/** One emitted particle (init, update). Positions are in DS pixels relative to the effect handle. */
export class Particle {
  constructor(em, ctx, rng) {
    this.em = em; this.ok = false;
    const zoom = ctx.zoom, r8 = 5, r7 = zoom;                           // battle mode: lengths x 5 / zoom
    const sc = v => idiv(v * r8, r7), scS = v => idiv((v << 12) * r8, r7);
    const cs = (c, s) => c - s + rng.below(2 * s);                       // centre +- spread
    const between = (a, b) => a === b ? a : Math.min(a, b) + rng.below(Math.abs(b - a));
    const sinI = a => Math.sin(a / 4096 * Math.PI / 180) * 4096, cosI = a => Math.cos(a / 4096 * Math.PI / 180) * 4096;   // a: 20.12 degrees
    const [ox, oy] = em.flags & 1 ? [0, 0] : [ctx.hx << 12, ctx.hy << 12];
    // --- position shape (+0x6A) ---
    let x = 0, y = 0;
    switch (em.shape) {
      case 0: x = cs(sc(em.posA), sc(em.posC)) << 12; y = cs(sc(em.posB), sc(em.posD)) << 12; break;
      case 1: {
        const A = scS(em.posA), B = scS(em.posB), C = scS(em.posC), D = scS(em.posD);
        if (C === A) { x = A; y = D === B ? B : between(B, D); }
        else if (D === B) { x = between(A, C); y = B; }
        else { const m = tdiv(B - D, A - C); x = between(A, C); y = B - Math.round(m * A / 4096) + Math.round(m * x / 4096); }
        break;
      }
      case 2: x = between(sc(em.posA), sc(em.posC)) << 12; y = between(sc(em.posB), sc(em.posD)) << 12; break;
      case 3: { const a = between(em.posC, em.posD) << 12; x = Math.round(cosI(a)) * sc(em.posA); y = Math.round(sinI(a)) * sc(em.posB); break; }
      case 4: {
        const a = between(em.posC, em.posD) << 12, rr = rng.below(0x1000);
        x = Math.floor((Math.round(cosI(a)) * sc(em.posA) * rr + 0x800) / 4096); y = Math.floor((Math.round(sinI(a)) * sc(em.posB) * rr + 0x800) / 4096); break;
      }
    }
    // (the handle's own rotation, is 0 for battle effects: identity)
    const Ax = x + ox, Ay = y + oy;
    this.z = 0x384000 + ((em.depth + 0x40) << 12 >> 6);
    // --- rotation, scale, life, alpha, colour ---
    let rotA = cs(em.rotC, em.rotS) + (em.shape === 3 ? 0 : ctx.angle);
    const sxA = cs(em.sxC, em.sxS) << 12;
    const syA = em.aspect ? tdiv(sxA, em.sxC << 12) * em.syC : cs(em.syC, em.syS) << 12;
    const start = cs(em.delayC, em.delayS), life = cs(em.lifeC, em.lifeS);
    if (life <= 0) return;                                                // the particle is dropped
    const end = start + life;
    this.start = start; this.end = end; this.fi = start + em.fadeIn; this.fo = end - em.fadeOut;
    this.A1c = Math.floor(em.alpha0 * 4096 / 31); this.B44 = Math.floor(em.alpha1 * 4096 / 31);
    let rotB = rotA + idiv(life * cs(em.rotVC, em.rotVS), 60);
    const sxB = Math.floor((sxA * em.endScale + 0x800) / 4096), syB = Math.floor((syA * em.endScale + 0x800) / 4096);
    // --- velocity type (+0x6B): the end position B ---
    let Bx = Ax, By = Ay;
    switch (em.vel) {
      case 0: {
        const speed = cs(sc(em.v08), sc(em.v0c)), a = ctx.angle + cs(em.v10, em.v14), d = idiv(speed * life, 60);
        Bx = Ax + Math.floor((d * Math.round(cosI(a)) + 0x800) / 4096); By = Ay + Math.floor((d * Math.round(sinI(a)) + 0x800) / 4096); break;
      }
      case 1: {
        const bx = between(sc(em.s08), sc(em.s0c)) << 12, by = between(sc(em.s0a), sc(em.s0e)) << 12; Bx = bx + ox; By = by + oy; break;
      }
      case 2: {
        const px = ox + (sc(em.s10) << 12), py = oy + (sc(em.s12) << 12), speed = cs(em.v08, em.v0c);
        const dx = Math.floor(((Ax - px) * speed + 0x800) / 4096), dy = Math.floor(((Ay - py) * speed + 0x800) / 4096);
        Bx = Ax + idiv(dx * life, 60); By = Ay + idiv(dy * life, 60); break;
      }
      default: break;                                                     // 3: stays (or orbits)
    }
    if (em.face === 1) {                                                  // turn toward the direction of travel [G: not exercised by 0xA8]
      const d = Math.atan2(By - Ay, Bx - Ax) * 180 / Math.PI * 4096 - ctx.angle; rotA += d; rotB += d;
    }
    // --- motion mode (+0xA4): 2 = velocity + acceleration (flag 0x40), 1 = orbit (velocity type 3), 0 = lerp A -> B ---
    this.mode = 0;
    if (em.flags & 0x40) {
      this.mode = 2;
      this.ax = Math.floor((idiv(em.accX * r8, r7) * 0x44 + 0x800) / 4096); this.ay = Math.floor((idiv(em.accY * r8, r7) * 0x44 + 0x800) / 4096);
      const lf = life << 12;
      this.vx = idiv((Bx - Ax) * 4096, lf) ; this.vy = idiv((By - Ay) * 4096, lf); this.px = Ax; this.py = Ay;
    } else if (em.vel === 3) {
      this.mode = 1;
      const k = cs(em.v10, em.v14);
      this.rx = Math.floor((idiv(em.v08 * r8, r7) * k + 0x800) / 4096); this.ry = Math.floor((idiv(em.v0c * r8, r7) * k + 0x800) / 4096);
      this.w = Math.floor((cs(em.v18, em.v1c) * 0x44 + 0x800) / 4096); this.ang = cs(em.v20, em.v24);
    }
    this.Ax = Ax; this.Ay = Ay; this.Bx = Bx; this.By = By; this.rotA = rotA; this.rotB = rotB; this.sxA = sxA; this.sxB = sxB; this.syA = syA; this.syB = syB;
    this.col0 = this.pickColor(em.col0a, em.col0b, rng); this.col1 = this.pickColor(em.col1a, em.col1b, rng);
    // flags (+0x9E): the emitter flags, 4 = battle size scaling, 0x200 = the handle's "x1.25" bit (0 for battle effects spawned without it)
    this.flags = em.flags | 4; this.zoom = zoom;
    this.frame = em.frameMin !== em.frameMax && !(em.flags & 0x80) ? between(em.frameMin, em.frameMax + 1) : em.frameMin;
    if (em.flags & 0x80) { this.fcount = em.frameMax - em.frameMin + 1; this.fper = Math.max(1, between(em.animMin, em.animMax)); this.fphase = 0; this.fidx = 0; }
    this.age = 0; this.ok = true;
    this.x = Ax / 4096; this.y = Ay / 4096; this.sx = sxA / 4096; this.sy = syA / 4096; this.rot = rotA / 4096; this.alpha = this.A1c; this.col = this.col0; this.hx = ctx.hx; this.hy = ctx.hy;
  }
  /** each colour channel of the pair (a, b) is centre a, spread b (centre +- spread, clamped at 0; spread 0 = a). */
  pickColor(a, b, rng) {
    const ch = s => { const c = a >> s & 31, sp = b >> s & 31; if (!sp) return c; const lo = Math.max(0, c - sp); return lo + rng.below(c + sp - lo); };
    return ch(10) << 10 | ch(5) << 5 | ch(0);
  }
  /** One update (dt = 2 frames, every second display frame); false when the particle is over. */
  step(dt = TICK) {
    this.age += dt;
    if (this.age >= this.end) return false;
    if (this.age < this.start) return true;
    const t = tdiv(this.age - this.start, this.end - this.start), em = this.em;
    let px, py;
    if (this.mode === 0) { px = lerp12(this.Ax, this.Bx, t); py = lerp12(this.Ay, this.By, t); }
    else if (this.mode === 1) {
      this.ang += this.w * dt; while (this.ang >= 0x168000) this.ang -= 0x168000; while (this.ang <= -0x168000) this.ang += 0x168000;
      px = this.Ax + Math.floor((Math.sin(this.ang / 4096 * Math.PI / 180) * 4096 * this.rx + 0x800) / 4096);
      py = this.Ay + Math.floor((Math.cos(this.ang / 4096 * Math.PI / 180) * 4096 * this.ry + 0x800) / 4096);
    } else {
      this.vx += this.ax * dt; this.vy += this.ay * dt; this.px += this.vx; this.py += this.vy; px = this.px; py = this.py;
    }
    if (this.flags & 1) { px += this.hx << 12; py += this.hy << 12; }
    let sx = lerp12(this.sxA, this.sxB, t), sy = lerp12(this.syA, this.syB, t);
    if (this.flags & 4) { sx = idiv(sx * 5, this.zoom); sy = idiv(sy * 5, this.zoom); }
    if (this.flags & 0x200) { sx = idiv(sx * 125, 100); sy = idiv(sy * 125, 100); }
    this.rot = lerp12(this.rotA, this.rotB, t) / 4096;
    this.col = this.flags & 0x20 ? colorLerp(this.col0, this.col1, t) : this.col0;
    if (this.flags & 0x80) {
      this.fphase += dt;
      while (this.fphase >= this.fper) { this.fphase -= this.fper; this.fidx = (this.fidx + 1) % this.fcount; }
    }
    let a;                                                                // alpha ramp
    if (this.age < this.fi) a = this.start === this.fi ? 0 : Math.floor((this.A1c * tdiv(this.age - this.start, this.fi - this.start) + 0x800) / 4096);
    else if (this.age > this.fo) a = this.end === this.fo ? 0 : Math.floor((this.B44 * (4096 - tdiv(this.age - this.fo, this.end - this.fo)) + 0x800) / 4096);
    else a = this.fo === this.fi ? (this.A1c + this.B44) >> 1 : lerp12(this.A1c, this.B44, tdiv(this.age - this.fi, this.fo - this.fi));
    this.alpha = a;
    this.x = px / 4096; this.y = py / 4096; this.sx = sx / 4096; this.sy = sy / 4096;
    return true;
  }
  /** Drawn alpha 0..31 (alpha * 31 >> 12, 30 for table 1) and whether the particle is shown yet. */
  get a31() { return this.age < this.start ? 0 : Math.max(0, Math.min(this.em.table === 1 ? 30 : 31, (this.alpha * 31) >> 12)); }
  get rectIndex() { return this.em.flags & 0x80 ? this.frame + this.fidx : this.frame; }
}

/** An effect: its emitters (burst or loop) and particles. step() is one 60 Hz frame. */
export class Effect {
  constructor(emitters, ctx, rng) {
    this.ctx = ctx; this.rng = rng; this.parts = []; this.ems = emitters.map(em => ({ em, acc: em.loop ? 60 : 0, done: false })); this.frame = 0;
  }
  step(dt = TICK) {
    for (const e of this.ems) {                                           // a burst spawns once; a loop spawns `count` every 60 units
      if (e.done) continue;
      if (!e.em.loop) { for (let i = 0; i < e.em.count; i++) { const p = new Particle(e.em, this.ctx, this.rng); if (p.ok) this.parts.push(p); } e.done = true; continue; }
      e.acc += dt;
      while (e.acc >= 60) { e.acc -= 60; for (let i = 0; i < e.em.count; i++) { const p = new Particle(e.em, this.ctx, this.rng); if (p.ok) this.parts.push(p); } }
    }
    this.parts = this.parts.filter(p => p.step(dt));
    this.frame++;
  }
  get alive() { return this.ems.some(e => !e.done || e.em.loop) || this.parts.length > 0; }
}

/** Plays effects on the Skirmish board as billboard sprites; one DS pixel = 1/32 of the unit sprite quad (the DS draws a 32-texel frame 1:1 and the quad is
 *  QUAD_SCALE of a cell wide, fx/ground.js), so effects keep their size relative to the units at any camera zoom. */
export class Particles {
  constructor(stage) { this.st = stage; this.active = []; this.data = null; this.atlas = new Map(); this.texs = new Map(); this.seed = 7; }
  load() {
    if (this.loading) return this.loading;
    const root = this.st.root, j = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
    return this.loading = Promise.all([j(root + 'effects/emitters.json'), j(root + 'effects/effects.json')]).then(([em, cfg]) => { this.data = em; this.cfg = cfg; return !!(em && cfg); });
  }
  /** Texture of rect table `table` in palette `pal`. Table 0 = tex_NN.png (4bpp 128 x 256, palette pal); table 1 = tex_a5i3.png (A5I3 128 x 128, a white alpha mask:
   * binds a different texture per table (table 0 at +0, table 1 = A5I3 at +0x4000 with palette 16). Before this fix both tables were cut from
   *  the 4bpp tex_NN.png, so every table-1 sprite (glows, rings, smoke, starbursts) showed the wrong art. */
  _load(pal, table = 0) {
    if (!this.atlasP) this.atlasP = new Map();
    const key = table === 1 ? 'a5i3' : pal;
    if (!this.atlasP.has(key)) this.atlasP.set(key, (url => new THREE.TextureLoader().loadAsync(url).catch(e => { throw e instanceof Error ? e : new Error('effect texture failed to load: ' + url); }))(this.st.root + 'effects/' + (table === 1 ? (this.cfg.tex1 || this.cfg.tex[0]) : this.cfg.tex[pal])).then(t => {
      t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; this.atlas.set(key, t); }));
    return this.atlasP.get(key);
  }
  /** Sub-rect texture; flipX / flipY = emitter flags 8 / 0x10 (the draw swaps the rect's x0 / x1, y0 / y1:). */
  _tex(pal, rect, table = 0, flip = 0) {
    const key = table + ':' + pal + ':' + rect.join(',') + ':' + flip;
    if (!this.texs.has(key)) {
      const [x0, y0, x1, y1] = rect, a5 = table === 1 && this.cfg.tex1, W = a5 ? this.cfg.tex1_w : this.cfg.tex_w, H = a5 ? this.cfg.tex1_h : this.cfg.tex_h;
      const t = this.atlas.get(a5 ? 'a5i3' : pal).clone(); t.needsUpdate = true;
      t.repeat.set((x1 - x0) / W * (flip & 8 ? -1 : 1), (y1 - y0) / H * (flip & 16 ? -1 : 1));
      t.offset.set((flip & 8 ? x1 : x0) / W, 1 - (flip & 16 ? y0 : y1) / H);
      this.texs.set(key, t);
    }
    return this.texs.get(key);
  }
  /** Start effect `id` now and return its run (null: no data); `play` wraps it. opts: zoom (10 during the attack scene), seed, hx / hy / angle. The run is stepped by update(),
   *  or by hand with stepRun (effect lab). */
  /** Camera vectors {right, up, forward} (unit, world) of the stage camera for effectdir.js. */
  _cam() {
    const q = this.st.camera.quaternion, v = (x, y, z) => { const o = new THREE.Vector3(x, y, z).applyQuaternion(q); return { x: o.x, y: o.y, z: o.z }; };
    return { right: v(1, 0, 0), up: v(0, 1, 0), forward: v(0, 0, -1) };
  }
  /** opts.orient = { table, dir } (a directional key: effectdir.js): the handle angle follows the WORLD direction `dir` (THREE.Vector3, attacker -> target) under the
   *  current camera orbit; it is exact at the 4 ROM views (ROM tables) and the run keeps tracking it when the camera is turned while the effect plays. */
  async start(id, anchor, opts = {}) {
    if (!(await this.load())) return null;
    const orient = opts.orient ? { ...opts.orient, theta0: effectAngle(opts.orient.table, opts.orient.dir, this._cam()) } : null;
    if (orient) opts = { ...opts, angle: orient.theta0 * 4096 };
    const list = this.data.effects[id]; if (!list) return null;
    await Promise.all(list.map(e => this._load(e.pal, e.table)));   // atlases must be decoded before they are cloned per rect
    const fx = new Effect(list, { zoom: opts.zoom ?? 10, hx: opts.hx ?? 0, hy: opts.hy ?? 0, angle: opts.angle ?? 0 }, new Rng(opts.seed ?? (this.seed = this.seed * 1103515245 + 12345 >>> 0)));
    const run = { fx, sprites: new Map(), frac: 0, last: performance.now(), anchor, id, tint: opts.tint ?? null, orient, scale: opts.scale ?? 1, speed: opts.speed ?? 1 };   // scale / speed: effect composer, design-only; ROM scenes leave them 1   // tint: 0xRRGGBB multiplied onto every particle colour (new moves reusing a ROM scene of another type)
    run.promise = new Promise(res => { run.done = res; });
    this.active.push(run);
    return run;
  }
  /** Play effect `id` (effect.bin index) at the world point returned by anchor() (re-read every frame); resolves when every particle is gone. */
  async play(id, anchor, opts = {}) {
    const run = await this.start(id, anchor, opts);
    return run ? run.promise : false;
  }
  update(now) {
    if (!this.active.length || !this.st.model) return;
    const st = this.st, S = st.model.S, u0 = S * QUAD_SCALE / 32;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(st.camera.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(st.camera.quaternion);
    for (const run of this.active.slice()) {
      const u = u0 * run.scale;
      run.frac += this.hold || run.manual ? 0 : (now - run.last) / 1000 * FRAME_HZ * st.timeScale * run.speed; run.last = now;   // `hold` freezes the effects (debug)
      let n = Math.min(4, Math.floor(run.frac / TICK)); run.frac -= Math.floor(run.frac / TICK) * TICK;
      while (n-- > 0) run.fx.step(TICK);
      const o = run.anchor();
      const seen = new Set();
      // directional key: turn the whole effect about its handle by the change of the world direction's screen angle since the spawn (camera orbit during play)
      const dth = run.orient ? (effectAngle(run.orient.table, run.orient.dir, this._cam()) - run.orient.theta0) * Math.PI / 180 : 0, cd = Math.cos(dth), sd = Math.sin(dth);
      for (const p of run.fx.parts) {
        seen.add(p);
        let s = run.sprites.get(p);
        const a = p.a31;
        const em = p.em, rect = this.cfg.rects[em.table]?.[p.rectIndex], flip = em.flags & 24;
        if (!s) {
          if (!rect) continue;
          const mat = new THREE.SpriteMaterial({ map: this._tex(em.pal, rect, em.table, flip), transparent: true, alphaTest: 0.01, depthTest: false, depthWrite: false });
          s = new THREE.Sprite(mat); s.renderOrder = 38 + (p.z - 0x384000) / 0x10000; markOverlay(s); st.fxGroup.add(s); run.sprites.set(p, s); s.userData.ri = p.rectIndex;
          s.center.set(0.5, em.flags & 2 ? 0 : 0.5);
        } else if (rect && s.userData.ri !== p.rectIndex) {          // frame animation (flag 0x80): the rect index changes while the particle lives
          s.userData.ri = p.rectIndex; s.material.map = this._tex(em.pal, rect, em.table, flip); s.material.needsUpdate = true;
        }
        const step = st.quality?.t.particleStep ?? 1; if (step > 1 && (p.seq ??= (run.pn = (run.pn || 0) + 1)) % step === 0) { s.visible = false; continue; }   // Quality Low: every 2nd particle is not drawn (the simulation is untouched)
        s.visible = a > 0; if (!s.visible) continue;
        s.material.opacity = a / 31;
        const c = p.col, tn = run.tint; s.material.color.setRGB((c & 31) / 31 * (tn == null ? 1 : (tn >> 16 & 255) / 255), (c >> 5 & 31) / 31 * (tn == null ? 1 : (tn >> 8 & 255) / 255), (c >> 10 & 31) / 31 * (tn == null ? 1 : (tn & 255) / 255));
        const px = dth ? p.x * cd - p.y * sd : p.x, py = dth ? p.x * sd + p.y * cd : p.y;
        s.position.copy(o).addScaledVector(right, px * u).addScaledVector(up, -py * u);
        s.scale.set(p.sx * u, p.sy * u, 1); s.material.rotation = -(p.rot + (p.em.shape === 3 ? 0 : dth * 180 / Math.PI)) * Math.PI / 180;
      }
      for (const [p, s] of run.sprites) if (!seen.has(p)) { st.fxGroup.remove(s); s.material.dispose(); run.sprites.delete(p); }
      if (!run.fx.alive) { for (const s of run.sprites.values()) { st.fxGroup.remove(s); s.material.dispose(); } this.active.splice(this.active.indexOf(run), 1); run.done(true); }
    }
  }
  clear() { for (const r of this.active) { for (const s of r.sprites.values()) { this.st.fxGroup.remove(s); s.material.dispose(); } r.done(false); } this.active = []; }
}
