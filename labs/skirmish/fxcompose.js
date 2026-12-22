// EFFECT COMPOSER core: authored `compose` operations over EXISTING ROM effects (no new art).
// A compose is a list of TRACKS; each track plays one source (a whole ROM move scene or one effect.bin effect) with scale / speed / tint, optionally REPEATED as a pattern
// (line / ring / spread / jitter), and is placed on a timeline (COMBINE = several tracks, SEQUENCE = `start` offsets or `after` another track + gap).
// compile() turns tracks into a flat timeline of effect items; playItems() plays items through Particles. No THREE import: anchors are duck-typed vectors, so it is node-testable.
export const TICK = 2, FRAME_HZ = 60, MAX_TICKS = 600;
export const LIMITS = { scale: [0.25, 4], speed: [0.25, 4], n: [1, 12], spacing: [-4, 4], stagger: [0, 2000], start: [0, 6000], gap: [-3000, 3000] };
export const PATTERNS = ['line', 'ring', 'spread', 'jitter', 'cells'];   // 'cells' = one copy on every cell of the move's range shape (the attacked cells), attacker-relative, played once (ctx.cells = [[f, l]])
const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v));
const hex = t => t && /^#[0-9a-f]{6}$/i.test(t) ? parseInt(t.slice(1), 16) : null;
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
/** Pending compose for the next MoveFx.attack (set by levelsbattle.fxMoveIndex, which game.js calls right before the lunge; consumed once). */
let pending = null, pendingCells = null; export const setPending = (c, cells = null) => { pending = c || null; pendingCells = cells; }; export const takePending = () => { const c = pending; pending = null; return c; };
export const takeCells = () => { const c = pendingCells; pendingCells = null; return c; };

/** THE rule for which scene a design move plays (battle, Movedex animation and Design Review Lab all call this): a valid non-empty `compose` wins, else the `template` ROM move's scene, else none.
 *  row = a data/design/move_effects.json entry (or null). Returns { mode: 'compose' | 'template' | 'none', compose, template }. */
export function resolveMoveFx(row) {
  if (row && Array.isArray(row.compose) && row.compose.length && !validate(row.compose).length) return { mode: 'compose', compose: row.compose, template: row.template ?? null };
  if (row && row.template != null) return { mode: 'template', compose: null, template: row.template };
  return { mode: 'none', compose: null, template: null };
}
/** Validate a compose list; returns [error strings] (empty = ok). `known` = { moves: Set(rom indices with a scene), effects: count } optional. */
export function validate(compose, known = {}) {
  const E = []; if (!Array.isArray(compose)) return ['compose must be a list'];
  if (compose.length < 1 || compose.length > 12) E.push('compose needs 1..12 tracks');
  compose.forEach((t, i) => {
    const w = m => E.push(`track ${i}: ${m}`);
    if (!t || t.op !== 'play') return w('op must be "play"');
    const s = t.src; if (!s || (('move' in s) === ('effect' in s))) return w('src needs exactly one of move / effect');
    if ('move' in s) { if (!Number.isInteger(s.move) || s.move < 0 || s.move > 142) w('src.move must be a ROM move index 0..142'); else if (known.moves && !known.moves.has(s.move)) w(`src.move ${s.move} has no scene`);
      if (s.slots !== undefined && !(Array.isArray(s.slots) && s.slots.length && s.slots.every(x => [1, 2, 3, 4].includes(x)))) w('src.slots must be a subset of 1..4'); }
    else { if (!Number.isInteger(s.effect) || s.effect < 0 || s.effect > 208 || (known.effects && s.effect >= known.effects)) w('src.effect must be an effect.bin id 0..208');
      if (s.at !== undefined && !['A', 'E', 'T'].includes(s.at)) w('src.at must be A, E or T'); }
    for (const [k, r] of [['scale', LIMITS.scale], ['speed', LIMITS.speed], ['start', LIMITS.start], ['gap', LIMITS.gap]]) if (t[k] !== undefined && !(typeof t[k] === 'number' && t[k] >= r[0] && t[k] <= r[1])) w(`${k} must be ${r[0]}..${r[1]}`);
    if (t.tint != null && !hex(t.tint)) w('tint must be null or #rrggbb');
    if (t.after != null && !(Number.isInteger(t.after) && t.after >= 0 && t.after < i)) w('after must be the index of an EARLIER track');
    const p = t.pattern; if (p != null) { if (!PATTERNS.includes(p.kind)) w('pattern.kind must be one of ' + PATTERNS.join(' / ')); for (const k of ['n', 'spacing', 'stagger']) if (p[k] !== undefined && !(typeof p[k] === 'number' && p[k] >= LIMITS[k][0] && p[k] <= LIMITS[k][1])) w(`pattern.${k} must be ${LIMITS[k][0]}..${LIMITS[k][1]}`); if (p.n !== undefined && !Number.isInteger(p.n)) w('pattern.n must be an integer'); }
  });
  return E;
}
/** Scene of a ROM move (Waza row + effects.json wazaEffect) as items [{slot, id, at, phase, style}]: key1 at the attacker (A), key2 at the attacker's cell edge (E), key3 + key4 on the target (T). */
export function sceneOf(w, we, hasEffect = () => true) {
  const ks = [w.anim_key1, w.anim_key2, w.anim_key3, w.anim_key4], at = ['A', 'E', 'T', 'T'];
  return ks.map((k, i) => ({ slot: i + 1, key: k, id: k < 255 && we[k] ? we[k][0] : null, at: at[i], phase: i < 2 ? 'attack' : 'hit', style: w.f1c_unk26 })).filter(p => p.id != null && p.id < 255 && hasEffect(p.id));
}
/** The shape cells a 'cells' pattern covers: [f, l] without the attacker's own cell, at most LIMITS.n of them (evenly sampled); [] / null -> null (the track then plays once on its anchor). */
function pickCells(cells) {
  const c = (cells || []).filter(([f, l]) => f !== 0 || l !== 0); if (!c.length) return null;
  if (c.length <= LIMITS.n[1]) return c; const out = []; for (let i = 0; i < LIMITS.n[1]; i++) out.push(c[Math.floor(i * c.length / LIMITS.n[1])]); return out;
}
/** Compile tracks into a timeline. ctx: { scene(romIndex) -> [{slot,id,at,phase,style}], dur(effectId) -> ms at speed 1 }. Returns [{track, copy, start (ms, phase-local), phase, id, at, orient, scale, speed, tint, off:{f,l,u}, seed, dur}]. */
export function compile(compose, ctx) {
  const items = [], ends = [];   // ends[trackIndex][phase] = latest end (ms)
  compose.forEach((t, ti) => {
    const sp = clamp(t.speed ?? 1, LIMITS.speed), sc = clamp(t.scale ?? 1, LIMITS.scale), tint = hex(t.tint), p = t.pattern, cellList = p?.kind === 'cells' ? pickCells(ctx.cells) : null, n = cellList ? cellList.length : p ? clamp(p.n ?? 3, LIMITS.n) : 1, stg = p ? clamp(p.stagger ?? 120, LIMITS.stagger) : 0, spc = p ? p.spacing ?? 0.6 : 0;
    const base = 'move' in t.src
      ? (ctx.scene(t.src.move) || []).filter(x => !t.src.slots || t.src.slots.includes(x.slot)).map(x => ({ ...x, orient: x.slot === 2 ? (x.style === 8 ? 'style8' : 'key2') : null }))
      : [{ slot: 0, id: t.src.effect, at: t.src.at || 'T', phase: (t.src.at || 'T') === 'T' ? 'hit' : 'attack', orient: t.src.orient ? 'key2' : null }];
    const mine = {};
    for (let c = 0; c < n; c++) {
      const rnd = mulberry(ti * 7919 + c * 104729 + 17); let off = { f: 0, l: 0, u: 0 };
      if (cellList) off = { f: cellList[c][0], l: cellList[c][1], u: 0, abs: true };   // the range shape's own cell, relative to the attacker
      else if (p) { if (p.kind === 'line') off = { f: c * spc, l: 0, u: 0 }; else if (p.kind === 'spread') off = { f: 0, l: (c - (n - 1) / 2) * spc, u: 0 };
        else if (p.kind === 'ring') { const a = 2 * Math.PI * c / n; off = { f: Math.cos(a) * Math.abs(spc), l: Math.sin(a) * Math.abs(spc), u: 0 }; }
        else { const a = rnd() * 2 * Math.PI, r = Math.sqrt(rnd()) * Math.abs(spc); off = { f: Math.cos(a) * r, l: Math.sin(a) * r, u: 0 }; } }
      let gate1 = 0;   // within one copy slot 2 starts when slot 1 is over (ROM stage gate); slots 3 / 4 are in the hit phase and start together
      for (const b of base.slice().sort((x, y) => x.slot - y.slot)) {
        const d = ctx.dur(b.id) / sp, ref = t.after != null ? ends[t.after]?.[b.phase] : null, t0 = ref != null ? ref + (t.gap ?? 0) : (t.start ?? 0);
        const start = Math.max(0, t0 + (b.slot === 2 ? gate1 : 0) + c * stg);
        if (b.slot === 1) gate1 = d;
        items.push({ track: ti, copy: c, start, phase: b.phase, id: b.id, at: b.at, slot: b.slot, orient: b.orient, scale: sc, speed: sp, tint, off, seed: (ti * 100003 + c * 1009 + b.id * 31 + 5) >>> 0, dur: d });
        mine[b.phase] = Math.max(mine[b.phase] ?? 0, start + d);
      }
    }
    ends[ti] = mine;
  });
  return items;
}
/** Duration of effect `id` in ms at speed 1: steps an Effect (particles.js) with a fixed seed until it has no live particle (loop emitters capped at MAX_TICKS). */
export function makeDur(EffectCls, RngCls, data) {
  const memo = new Map();
  return id => { if (memo.has(id)) return memo.get(id); const list = data.effects[id]; let ms = 0;
    if (list) { const fx = new EffectCls(list, { zoom: 10, hx: 0, hy: 0, angle: 0 }, new RngCls(12345)); let t = 0; while (fx.alive && t < MAX_TICKS) { fx.step(TICK); t++; } ms = t * TICK / FRAME_HZ * 1000; }
    memo.set(id, ms); return ms; };
}
/** Total length (ms) of the items of one phase (or all). */
export const lengthOf = (items, phase) => items.filter(i => !phase || i.phase === phase).reduce((m, i) => Math.max(m, i.start + i.dur), 0);
/** Anchor function + Particles options of one item (shared by playItems and the preview stage). anchors as in playItems. */
export function prepItem(it, anchors) {
  const S = anchors.S ?? 1, d = anchors.dir, lat = { x: -d.z, y: 0, z: d.x }, base = () => anchors[it.off.abs ? 'A' : it.at]();   // off.abs ('cells' pattern): offsets are from the attacker, whatever the track's phase anchor
  const pt = base().clone().addScaledVector(d, it.off.f * S).addScaledVector(lat, it.off.l * S); pt.y += it.off.u * S;
  const opts = { seed: it.seed, scale: it.scale, speed: it.speed, ...(it.tint != null ? { tint: it.tint } : {}), ...(it.orient ? { orient: { table: anchors.tables[it.orient], dir: d } } : {}) };
  if (it.at === 'A' && anchors.follow) { const b0 = base(), off = { x: pt.x - b0.x, y: pt.y - b0.y, z: pt.z - b0.z };   // key1 follows the attacker's lunge, the offset is kept
    return { anchor: () => { const b = base(); return b.clone().addScaledVector({ x: 1, y: 0, z: 0 }, off.x).addScaledVector({ x: 0, y: 1, z: 0 }, off.y).addScaledVector({ x: 0, y: 0, z: 1 }, off.z); }, opts }; }
  return { anchor: () => pt, opts };
}
/** Play items through Particles `P`. anchors = { A(), E(), T() -> vec3 (duck-typed: clone / addScaledVector), dir: vec3 world attacker -> target (unit), S (world units per cell), tables: {key2, style8}, timeScale, follow }.
 *  Resolves (true) when every run is over; cancel via ctl.cancelled. Offsets: f = along dir, l = perpendicular on the ground, u = up (cells). */
export function playItems(P, items, anchors, ctl = {}) {
  const ts = anchors.timeScale ?? 1;
  return Promise.all(items.map(it => new Promise(res => setTimeout(async () => {
    if (ctl.cancelled) return res(false);
    const { anchor, opts } = prepItem(it, anchors); res(await P.play(it.id, anchor, opts));
  }, it.start / ts)))).then(() => true);
}
/** Items of both phases on ONE preview timeline: the hit phase starts when the attack phase is over (+ gap ms), as the ROM stages do. */
export function flatten(items, gap = 120) { const off = lengthOf(items, 'attack') + (items.some(i => i.phase === 'attack') ? gap : 0); return items.map(i => ({ ...i, t: i.phase === 'hit' ? i.start + off : i.start })).sort((a, b) => a.t - b.t); }
