// Camera pans, shakes and particle effects of the gimmick handlers, played before / around the Skirmish lab's drawing of a core
// event. Every call below is one ROM call site of:
//   pan   camera look-at pan (Stage.panTo); `wait` 0 = the handler goes on while the camera moves
//   shake                      camera shake + its wait (Stage.shake)
//   fx (the type's w18_c) / (n cells): Gimmick w18_b / w18_c are WazaEffect keys (Stage.objectEffect)
// Sounds (w20_a / w20_b + 0x22, WazaEffect byte 2) and the first-time messages are not played.

const B = 'fxB', C = 'fxC';   // GimmickType w18_b / w18_c (core/src/adapters.ts)
const SCREENS = [62, 66, 67, 110];                         // kind 9: plays no effect (it fades the roof group instead)
const NODES = [23, 29, 100, 101, 102, 103, 104, 105];      // class-4 kind-1 generic (Revival Nodes heal through)
const SWITCH_IDS = [40, 121, 122, 123, 128];
const FENCES = [114, 115];

export class GimmickFx {
  constructor(game) { this.g = game; }
  get st() { return this.g.stage; }
  get S() { return this.g.S; }
  get on() { return !!this.st?.model; }
  type(t) { return this.S.data.gimmicks?.types[t] || {}; }
  obj(i) { return this.S.objects?.[i]; }
  unitCell(id) { const v = this.st.views.get(id); return v ? { x: v.x, y: v.y } : null; }
  /** pan: `wait` false = not awaited (the handler's [sp] = 0). The stage's tweens follow the lab speed (timeScale). */
  pan(cell, ticks, wait = true) { const p = this.st.panTo(cell, ticks); return wait ? p : undefined; }
  fx(cell, key, wait = true) { return this.st.objectEffect(cell, key, wait); }
  key(objType, which) { const k = this.type(objType)[which]; return k == null ? 255 : k; }

  /** Volcano warning (tick): pan 4 to the map centre, shake mode 3. */
  async warning() {
    const m = this.S.map; await this.pan({ x: m.w >> 1, y: m.h >> 1 }, 4); await this.st.shake(3);
  }

  /** objectStrike: the effects around the strikes; the hits follow as their own events. */
  async strike(e) {
    const t = e.objType, o = this.obj(e.object);
    if (t === 27) {                                        // Volcano: pan 8, w18_b at the struck cell
      for (const c of e.cells) { await this.pan(c, 8); await this.fx(c, this.key(t, B)); }
    } else if (t === 41) {                                 // gimmick 41, then per cell
      if (o) { await this.pan(o, 8); await this.fx(o, this.key(t, C)); }
      for (const c of e.cells) { await this.pan(c, 8); await this.fx(c, this.key(t, B)); }
    } else if (SWITCH_IDS.includes(t)) {              // switch gimmick: handlers at pt(0) and pt(1), w18_b on the points (not waited)
      const p0 = o?.cells?.[0], p1 = o?.cells?.[1];
      if (p0) { await this.pan(p0, 4); await this.fx(p0, this.key(t, C)); }
      if (p1) await this.pan(p1, 4);
      await Promise.all(e.cells.map(c => this.fx(c, this.key(t, B), false)));
    } else {                                               // area strike on every area cell (gimmick 47: w18_c, the rest w18_b)
      const k = this.key(t, t === 47 ? C : B);
      await Promise.all(e.cells.map(c => this.fx(c, k)));     // spawned on every cell, then one wait for them all
    }
  }

  /** objectChanged, before the prop / log update. */
  async changed(e) {
    const t = e.objType, o = this.obj(e.object), r = e.reason;
    if (r === 'relit') await this.pan(e.cell, 8);                                              // fire pillar B
    else if (r === 'refrozen' || r === 'refilled') { await this.pan(e.cell, 8); await this.fx(e.cell, this.key(t, C)); }
    else if (r === 'extended' || r === 'retracted') {                                          // vine / bridge: once per handler, at pt(0)
      const p0 = o?.cells?.[0] || e.cell, k = `${r}:${p0.x},${p0.y}`;
      if (this._vine !== k) { this._vine = k; await this.pan(p0, 15); }
    } else if (r === 'broken') await this.fx(e.cell, this.key(t, B));                           // gimmick 51 step-on, break branch
    else if (r === 'burnt' && !e.tick) await this.fx(e.cell, this.key(t, C));                             // attack burn (w18_c); the tick burn-out calls no effect (verified: no in it)
    else if (r === 'sprung') await this.st.shake(1);                                           // Trap / Switch 86
    else if (r === 'toggled' && o) await this.pan(o, 4);                                       // the toggled gate's cell (switch gimmick)
    else if (r === 'opened') await this.pan(e.cell, 4);                                        // gimmick 92, per door piece
    else if (r === 'pressed' && SWITCH_IDS.includes(t) && e.units?.length) {              // always pans
      const c = this.unitCell(e.units[0]); if (c) await this.pan(c, 4);
    } else if (r === 'dug') {                                                                   // Hole: w18_c at the digger
      const c = e.units?.length ? this.unitCell(e.units[0]) : e.cell; if (c) await this.fx(c, this.key(t, C));
    } else if (r === 'triggered' && e.units?.length) {
      const c = this.unitCell(e.units[0]) || e.cell;
      if (NODES.includes(t)) { await this.fx(e.cell, this.key(t, C)); await this.fx(c, this.key(t, B)); }   //  inst / unit
      else if (t === 98) await this.fx(e.cell, this.key(t, C));                               // gimmick 98 step-on
      else await this.fx(c, this.key(t, B));                                                  // kind-2 other
    }
  }

  /** objectDestroyed (before the prop goes): the destroyed object's w18_c (gimmick) = the smoke / debris effect. */
  async destroyed(e) {
    if (e.reason || SCREENS.includes(e.objType) || e.objType === 98) return;
    await this.fx(e.cell, this.key(e.objType, C));
  }

  /** objectCreated by a tick handler. */
  async created(e) {
    const t = e.objType;
    if (e.reason === 'spawn') await this.pan(e.cell, 4);                                       // gimmick 98 spawner
    else if (e.reason === 'dropped') await this.dropped(e);
    else if (e.reason === 'swap' && FENCES.includes(t)) await this.pan(e.cell, 4);             // gimmick 112 fence
    else if (e.reason === 'swap') this.fx(e.cell, this.key(t, C), false);                     // gimmick (new type's w18_c, not waited)
  }

  /** objectMoved: gimmick 98 / Camera / Statue / gimmick 54. Returns nothing; the motion is drawn by the caller. */
  async moved(e) {
    const t = e.objType, to = e.path.length ? e.path[e.path.length - 1] : e.from;
    if (t === 98) {                                        // gimmick 98 (own cell, 8) then (target, 8 d, not waited)
      const d = Math.floor(Math.hypot(to.x - e.from.x, to.y - e.from.y)); if (d <= 0) return;
      await this.pan(e.from, 8); this.pan(to, 8 * d, false);
    } else if (t === 113) { if (e.path.length) await this.pan(e.path[0], 4); }                // Camera patrol
    else if (t === 54 && e.path.length) {                  // gimmick 54: to the far end over the sum of v_i for the n points (6, +4, capped 20), not waited
      let d = 0; for (let k = 0; k <= e.path.length; k++) d += Math.min(6 + 4 * k, 20);
      this.pan(e.path[e.path.length - 1], d, false);
    }
    else if (t === 96 && e.path.length) {                  // Statue: (3 x distance from the camera's cell to the statue), then 8 n to the end (not waited)
      const cur = this.st.camCell, d = cur ? Math.floor(Math.hypot(cur.x - e.from.x, cur.y - e.from.y)) : 0;
      if (d > 0) await this.pan(e.from, 3 * d);
      this.pan(to, 8 * e.path.length, false);
    }
  }

  /** objectRolled: Pokemari Ball / Boulder / Log. `roll` draws the motion; the pans run beside it. */
  async rolled(e, roll) {
    const t = e.objType, n = e.path.length, end = n ? e.path[n - 1] : e.from, key = this.key(t, C);
    if (t === 87) {                                        // Ball: pan 4 to it, 10 n to the end (not waited), w18_c at the end
      await this.pan(e.from, 4); if (n) this.pan(end, 10 * n, false);
      await roll(); if (n) await this.fx(end, key);
    } else if (this.obj(e.object)?.mode === 2) {           // Boulder: w18_c at its cell first, then 6 n to the end
      await this.fx(e.from, key); if (n) this.pan(end, 6 * n, false); await roll();
    } else {                                               // Log: pan 4, then 4 n (not waited); a Log that breaks plays w18_c at the path end
      await this.pan(e.from, 4); if (n) this.pan(end, 4 * n, false);
      await roll(); if (e.end === 'break' && (n || e.blockedBy)) await this.fx(end, key);   // an edge fall or a sinking plays no break effect (gone, not broken)
    }
  }

  /** objectHit of a Boulder: a pan to each unit it rolls over. */
  async hit(e) { if (this.obj(e.object)?.mode === 2 && e.objType === 93) { const c = this.unitCell(e.target); if (c) await this.pan(c, 4); } }

  /** objectHeal: type 99 plays w18_c at the unit, Revival Nodes 100 / 101 at the node. */
  async heal(e) {
    const t = e.objType;
    if (t === 99) { const c = this.unitCell(e.unit); if (c) await this.fx(c, this.key(t, C)); }
    else if (t === 100 || t === 101) { const o = this.obj(e.object); if (o) await this.fx(o, this.key(t, C)); }
  }

  /** The lift's pan / command length: d = the height difference of the two cell points (lifts included) in 0x1000 units (a quarter cell), rounded away from 0; ticks = clamp(3 |d|, 12, 45). */
  liftTicks(from, to) {
    const m = this.st.model; if (!m) return 12;
    const d = Math.ceil(Math.abs(m.standUnit(from.x, from.y).y - m.standUnit(to.x, to.y).y) / (m.S / 4) - 1e-6);
    return Math.min(45, Math.max(12, 3 * d));
  }

  /** objectCreated 'dropped' (Pokemari Ball dropper): pan 4 to the gimmick 89, its command 0 (frames -1), waits 10 + 10 frames (the sound w20_b + 0x22
   *  between them), the command's wait; then pan 4 to the new Ball's cell. */
  async dropped(e) {
    const o = e.source >= 0 ? this.obj(e.source) : null;
    if (o) {
      await this.pan(o, 4);
      const ms = this.st.objectCommand(e.source, 0);
      await new Promise(r => setTimeout(r, Math.max(ms, 20000 / 60) / (this.g.speed || 1)));
    }
    await this.pan(e.cell, 4);
  }

  /** treasure: a Treasure Box always pans to the opener (flag 1). */
  async treasure(e) { if ([12, 13, 14].includes(e.objType)) { const c = this.unitCell(e.unit); if (c) await this.pan(c, 4); } }

  /** transported: the pans / effects of each carrier, before the unit's motion (`move` draws it). */
  async transported(e, move) {
    const o = this.obj(e.object), t = o?.type ?? -1;
    switch (e.kind) {
      case 'warp': await move(); await this.pan(e.to, 6); return;                              // arrival half (the shake is gated off by w24_a = 10)
      case 'lift': await this.pan(e.to, this.liftTicks(e.from, e.to)); return move();
      case 'ramp': await this.pan(e.to, 4); return move();
      case 'cube': { const d = Math.floor(Math.hypot(e.to.x - e.from.x, e.to.y - e.from.y)); this.pan(e.to, 6 * d, false); return move(); }
      case 'passage': {                                                                         //  / pt(0); grasses: w18_b at pt(0) after
        const p0 = o?.cells?.[0]; if (p0) await this.pan(p0, 4);
        await move(); if (p0 && t !== 68) await this.fx(p0, this.key(t, B)); return;
      }
      case 'sweep': await this.pan(e.from, 8); this.pan(e.to, 16, false); return move();
      case 'crane': await this.pan(e.from, 4); await this.fx(e.from, this.key(113, B)); return move();   // the 60-tick pan is in craneCarry
      case 'ice': await this.pan(e.to, 4); return move();                                      // gimmick 51 break
      case 'drift': await move(); return new Promise(r => setTimeout(r, 20000 / 60 / (this.g.speed || 1)));   // gimmick 54: ridden by objectMoved; the closing 20-frame wait [L: the original waits after the carry message]
      case 'teleport': await this.st.shake(2); await move(); return this.pan(e.to, 4);         // then at the landing cell
      case 'roulette': {                                                                        //  / at the victim, at the destination
        const k = this.key(this.type(t).linked ?? 109, C);
        await this.pan(e.from, 4); await this.fx(e.from, k);
        await this.pan(e.to, 4); this.fx(e.to, k, false); return move();
      }
      case 'gust': {                                                                            // gimmick 70: w18_c at the screen centre once (a spawn at screen (128, 96), the DS screen centre, depth 0x384 << 12 [L]; the lab's view centre), per unit
        if (this._gust !== e.object) { this._gust = e.object; await this.st.screenEffect(this.key(t, C)); }
        await this.pan(e.from, 4); await this.fx(e.from, this.key(t, B)); this.pan(e.to, 18, false); return move();
      }
      default: return move();
    }
  }
  /** A new batch of events (one action or one tick): per-handler memories reset. */
  reset() { this._vine = null; this._gust = null; this.gate = null; }
}
