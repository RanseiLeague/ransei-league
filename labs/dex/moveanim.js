// MOVE ANIMATION for the Movedex detail view: a tiny flat sample board, an attacker and a target (big art, pixels untouched) placed by the move's REAL range shape, and the
// move's real effect scene played through the shared preview stage (labs/skirmish/fxstage.js = the battle's Particles + the fxcompose scene order). Built from the player's ROM data only.
//   ROM move            -> its own scene (Waza anim keys -> WazaEffect.dat -> effect.bin), as the battle plays it
//   design (new) move   -> the scene battle uses: data/design/move_effects.json `compose` (authored tracks over ROM effects), else its `template` ROM move
//   neither / no effect -> a labelled fallback: the attacker lunges and the target flashes (the battle's own no-effect stand-in), no particles
// Shape (m.cells, offsets [dx, dy] facing up, dy < 0 = in front): forward f = -dy runs along world +x, lateral dx along world +z (the stage's attacker -> target = +x view).
// Self moves (shape = the user cell only) show the attacker alone; status moves whose effects all aim at the user / allies show an ally (green cells); a push effect slides the target.
// Only ONE animation runs at a time (mountMoveAnim disposes the previous one); the stage pauses a player that scrolls out of view. Sound is OFF by default (a reference page), a toggle
// plays the effects' own cues through the shared engine, and a silent run (?mute=1, cq.mute, automation: labs/shared/sound/mute.js) forces it off.
import { isSilentRun } from '../shared/sound/mute.js';
import { bigArtUrl } from '../shared/bigart.js';
import { txt } from '../shared/text.js';
import { dsSelect } from '../shared/dsui/dsField.js';

let current = null, stageP = null, fxMod = null, fxData = null;
const j = u => fetch(u, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
const SELF_TARGETS = new Set(['user', 'allies', 'user_and_allies', 'self']);
const cache = new Map();

async function loadStage() {
  if (!stageP) stageP = (async () => { const [stage, comp] = await Promise.all([import('../skirmish/fxstage.js').then(m => m.getFxStage()), import('../skirmish/fxcompose.js')]); fxMod = comp; return stage; })();
  return stageP;
}
const designFx = async root => fxData ||= (async () => { const d = await j(root + 'data/design/move_effects.json'); return new Map(((d?.data ?? d) || []).map(r => [r.move, r])); })();

/** Pure: the board of a move. cells = [[dx, dy]] -> { kind: 'self' | 'enemy' | 'ally', A: [f, l], T, X: [[f, l]], hit: [[f, l]], bounds, dist, push } (f = forward cells, l = lateral). Exported for tests. */
export function boardOf(m) {
  const effs = [m.row?.effect, ...(m.row?.side_effects || [])].filter(Boolean), raw = (m.cells || []).map(([dx, dy]) => [-dy, dx]);   // [f, l]
  const others = raw.filter(([f, l]) => f !== 0 || l !== 0), self = !others.length;
  const allyOnly = m.category === 'status' && effs.length && effs.every(e => SELF_TARGETS.has(e.target) || ['cure', 'heal', 'regen'].includes(e.kind) && SELF_TARGETS.has(e.target ?? 'user'));
  const push = effs.find(e => e.kind === 'push');
  const A = [0, 0];
  let T = A, X = [];
  if (!self) {
    const rank = c => [c[1] !== 0 ? 1 : 0, c[0] <= 0 ? 1 : 0, Math.abs(c[0]) + Math.abs(c[1])];
    const sorted = others.slice().sort((a, b) => { const ra = rank(a), rb = rank(b); return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2]; });
    T = sorted[0];
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const rest = sorted.slice(1); const pick = []; while (pick.length < 2 && rest.length) { rest.sort((a, b) => Math.min(d(b, T), ...pick.map(p => d(b, p))) - Math.min(d(a, T), ...pick.map(p => d(a, p)))); pick.push(rest.shift()); }
    X = pick;
  }
  const all = [A, ...raw, T, ...X], fs = all.map(c => c[0]), ls = all.map(c => c[1]);
  const b = { f0: Math.min(...fs) - 1, f1: Math.max(...fs) + 1, l0: Math.min(...ls) - 1, l1: Math.max(...ls) + 1 };
  const span = Math.max((b.f1 - b.f0 + 1) * 1.15, (b.l1 - b.l0 + 1) * 1.0);
  return { kind: self ? 'self' : allyOnly ? 'ally' : 'enemy', A, T, X, hit: raw, bounds: b, dist: Math.max(5.2, span + 2.2), push: push ? { n: Math.min(3, Math.max(1, +push.cells || 1)), dir: push.direction === 'toward' ? -1 : 1 } : null };
}

/** The battle's own unit sprite of a species: sheet texture + BTP0 animation + lowest-row table (the data labs/skirmish/stage.js addUnit loads). null when the pack has no sheet for it. */
const unitCache = new Map();
function loadUnit(THREE, root, entry) {
  if (!entry?.sheet) return Promise.resolve(null);
  const key = root + entry.sheet;
  if (!unitCache.has(key)) unitCache.set(key, (async () => {
    try {
      const [{ loadAnim }, { lowestRows, loadMotionData }] = await Promise.all([import('../../fx/spriteanim.js'), import('../../fx/ground.js')]);   // lazy: these import three (the node board test only needs boardOf)
      const [sheet, anim] = await Promise.all([new THREE.TextureLoader().loadAsync(root + entry.sheet), loadAnim(root, entry), loadMotionData().catch(() => 0)]);
      sheet.colorSpace = THREE.SRGBColorSpace; sheet.magFilter = sheet.minFilter = THREE.NearestFilter; sheet.generateMipmaps = false;
      return { entry, sheet, anim, tbl: lowestRows(sheet.image, entry) };
    } catch { return null; }
  })());
  return unitCache.get(key);
}

function loadSprite(THREE, root, entry) {
  const url = bigArtUrl(root, entry);
  if (!cache.has(url)) cache.set(url, new Promise(res => {
    const img = new Image(); img.onload = () => {   // crop to the opaque box (a copy of the pixels, nothing recoloured or resampled), nearest filtering
      const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data; let x0 = img.width, y0 = img.height, x1 = 0, y1 = 0;
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (px[(y * img.width + x) * 4 + 3] > 127) { if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; if (y >= y1) y1 = y + 1; }
      if (x1 <= x0) { x0 = 0; y0 = 0; x1 = img.width; y1 = img.height; }
      const c2 = document.createElement('canvas'); c2.width = x1 - x0; c2.height = y1 - y0; c2.getContext('2d').drawImage(img, x0, y0, c2.width, c2.height, 0, 0, c2.width, c2.height);
      const map = new THREE.CanvasTexture(c2); map.magFilter = THREE.NearestFilter; map.minFilter = THREE.NearestFilter; map.generateMipmaps = false; map.colorSpace = THREE.SRGBColorSpace;
      const H = 1.15, w = H * c2.width / c2.height, s = w > 1.1 ? 1.1 / w : 1; res({ map, w: w * s, h: H * s });
    }; img.onerror = () => res(null); img.src = url;
  }));
  return cache.get(url);
}

/**
 * Build the animation block for move `m` (a Dex move: { id, idx, name, category, cells, row }). D = the dex data (D.DATA, D.species, D.sp), ui = { dsButton, buttonWidth, k, T } from dex.js.
 * Returns { el, dispose, ready }. `ready` resolves with { mode: 'rom' | 'design' | 'template' | 'fallback' | 'unavailable', items } once the first frame is set up (the sweep test reads it).
 */
export function mountMoveAnim(D, m, ui, opts = {}) {
  if (!opts.keep) current?.dispose();   // opts.keep: several animations at once (Design Review before / after); opts.fx = { template, compose } overrides the move's scene row; opts.picker = false hides the species pickers (the in-game Dex: attacker = opts.atk (dex number of the species page the player came from), else the first learner, else the typed / neutral default; target = Quagsire, or a second learner for ally moves)
  const el = document.createElement('div'); el.className = 'anim'; el.dataset.move = m.id;
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 200; cv.className = 'anc'; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', `${m.name}: animation on a small sample board`);
  const cap = document.createElement('div'); cap.className = 'ancap'; const bar = document.createElement('div'); bar.className = 'anbar';
  const pickers = document.createElement('div'); pickers.className = 'anpickers'; pickers.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin:4px 0';
  el.append(cv, bar, ...(opts.picker === false ? [] : [pickers]), cap);   // no pickers: the div is not added at all, so no empty gap
  let disposed = false, pl = null, soundOn = false, paused = false, io = null;
  const state = { mode: 'loading' };
  const say = (t, dim) => { cap.replaceChildren(ui.T(t, { fill: dim ? '#c9a46a' : '#9ab' })); };
  const ready = (async () => {
    let stage, THREE;
    try { stage = await loadStage(); THREE = await import('three'); } catch (e) { state.mode = 'unavailable'; say('Animation needs the 3D effect engine and the effect data built from your ROM (' + (e.message || e) + ').', true); el.classList.add('off'); return state; }
    if (disposed) return state;
    const root = D.DATA.replace(/_out\/viewer\/$/, ''), bd = boardOf(m);
    pl = stage.player(cv); state.pl = pl; window.__dexPlayers = () => stage.players.size;   // test hook: live players (must stay 1)
    // ---- board tiles: the padded bounding box, shape cells lit (orange = hit, green = ally effect), the user's cell blue
    const tiles = [], lit = new Set(bd.hit.map(c => c.join(',')));
    for (let f = bd.bounds.f0; f <= bd.bounds.f1; f++) for (let l = bd.bounds.l0; l <= bd.bounds.l1; l++) {
      const key = f + ',' + l, me = f === 0 && l === 0, hit = lit.has(key), tg = f === bd.T[0] && l === bd.T[1] && bd.kind !== 'self';
      tiles.push({ x: f, z: l, col: me ? 0x2d5fd0 : hit ? (tg ? (bd.kind === 'ally' ? 0x56c27f : 0xff7a4a) : bd.kind === 'ally' ? 0x2f8a55 : 0xb4492a) : (f + l) & 1 ? 0x1b2030 : 0x161a24 });
    }
    // ---- who: the attacker = a learner of the move (first by dex number; design moves: the first species of the move's type), the target = a fixed bulky species (ally: a second learner)
    const learners = [...(m.level || []).map(e => e.sp), ...(m.machine || [])].sort((a, b) => a.dex - b.dex), withArt = D.species.filter(x => x.entry);
    const typed = m.type ? withArt.filter(x => (x.types || []).includes(m.type)) : [];
    const atkSp = (opts.atk != null && D.spDex.get(opts.atk)) || learners[0] || typed[0] || D.spDex.get(133) || D.species[0];
    let tgtSp = (opts.tgt != null && D.spDex.get(opts.tgt)) || (bd.kind === 'ally' ? (learners[1] ?? D.spDex.get(25) ?? atkSp) : D.spDex.get(195) ?? D.spDex.get(143) ?? D.species[1] ?? atkSp);   // victim 1 = Quagsire (195)
    if (tgtSp === atkSp && opts.tgt == null) tgtSp = D.spDex.get(25) ?? D.species.find(x => x !== atkSp) ?? atkSp;
    // further victims (AoE / several targets / splash): Quagsire, then Snorlax (143), then Munchlax (446), cycling; victim 1 is the picker's target
    const VICTIMS = [195, 143, 446].map(n => D.spDex.get(n)).filter(Boolean), extra = i => VICTIMS.length ? VICTIMS[(i + 1) % VICTIMS.length] : tgtSp;
    // GAME sprites (the battle's idle / attack / hit poses via the stage's unitActors); a species without sheet data falls back to its big art, labelled
    let spriteNote = '';
    state.setActors = async (aSp, tSp) => {
      const [ua, ut] = await Promise.all([loadUnit(THREE, D.DATA, aSp.entry), loadUnit(THREE, D.DATA, tSp.entry)]), ux = await Promise.all(bd.X.map((_, i) => loadUnit(THREE, D.DATA, extra(i).entry)));
      if (disposed) return;
      if (ua && (bd.kind === 'self' || ut)) { pl.unitActors({ A: ua, T: bd.kind === 'self' ? undefined : ut, X: bd.kind === 'self' ? [] : ux.map(u => u || ut) }); state.unitMode = true; spriteNote = ''; }
      else {
        const [sa, st] = await Promise.all([aSp.entry ? loadSprite(THREE, D.DATA, aSp.entry) : null, tSp.entry ? loadSprite(THREE, D.DATA, tSp.entry) : null]);
        const sx = sa ? await Promise.all(bd.X.map((_, i) => { const e = extra(i).entry || tSp.entry; return e ? loadSprite(THREE, D.DATA, e) : null; })) : [];
        if (disposed) return;
        pl.actors({ A: sa || undefined, T: bd.kind === 'self' ? undefined : st || undefined, X: bd.kind === 'self' ? [] : sx.filter(Boolean) }); state.unitMode = false; spriteNote = ' Big art shown: no battle sprite data for this species.';
      }
      state.atk = aSp; state.tgt = tSp; pl.restart();
    };
    if (disposed) return state;
    pl.setView({ A: bd.A, T: bd.T, X: bd.X, C: [(bd.bounds.f0 + bd.bounds.f1) / 2, (bd.bounds.l0 + bd.bounds.l1) / 2], dist: bd.dist, yaw: 22.5, pitch: 45 });
    pl.board(tiles); await state.setActors(atkSp, tgtSp);
    if (opts.picker !== false && !disposed) {   // species pickers (attacker / target): any species with art; the animation restarts with the new pair
      const mkSel = (label, cur, set) => { const w = document.createElement('label'); w.className = 'anpick';
        const sorted = withArt.slice().sort((a, b) => a.dex - b.dex);
        if (window.__dsFonts?.small) { w.style.cssText = 'display:inline-flex;align-items:center;gap:6px'; const dsel = dsSelect(sorted.map(x => ({ value: x.dex, label: x.name })), cur?.dex, { font: window.__dsFonts.small, onChange: v => set(D.spDex.get(+v)) });
          w.append(txt(label, 'label', { nowrap: true }), dsel); return w; }   // ROM-font select (FONT RULE); the native one below is only for pages without the ROM font
        w.append(label + ' '); const sel = document.createElement('select'); sel.setAttribute('aria-label', label);
        for (const x of withArt.slice().sort((a, b) => a.dex - b.dex)) { const o = document.createElement('option'); o.value = x.dex; o.textContent = x.name; if (x === cur) o.selected = true; sel.append(o); }
        sel.onchange = () => set(D.spDex.get(+sel.value)); w.append(sel); return w; };
      const pick = { a: atkSp, t: tgtSp }, go = () => state.setActors(pick.a, pick.t);
      pickers.replaceChildren(mkSel('Attacker', atkSp, x => { pick.a = x; go(); }), mkSel('Target', tgtSp, x => { pick.t = x; go(); }));
    }
    // ---- the scene
    let items = null, sceneName = '';
    const we = stage.cfg.wazaEffect, rom = m.idx != null;
    const viaScene = idx => { const s = stage.scene(idx); return s.length ? idx : null; };
    if (rom) { const i = viaScene(m.idx); if (i != null) { pl.scene(i); state.mode = 'rom'; sceneName = 'ROM effect of ' + m.name; } }
    else {
      const fx = opts.fx ?? (await designFx(root)).get(m.id);
      const rv = fxMod.resolveMoveFx(fx); if (rv.mode === 'compose') { const it = fxMod.compile(rv.compose, { ...stage.ctx, cells: bd.hit }); if (it.length) { pl.setItems(it); state.mode = 'design'; sceneName = 'Composed from ROM effects'; } }
      if (state.mode === 'loading' && rv.template != null) { const i = viaScene(rv.template); if (i != null) { pl.scene(i); state.mode = 'template'; sceneName = 'Uses the effect of a ROM move (as in battle)'; } }
    }
    const lunge = bd.kind !== 'self' && bd.T[0] <= 1.5;
    if (state.mode === 'loading') { state.mode = 'fallback'; pl.setItems([]); pl.endT = 1100; pl.hitT = 450; sceneName = 'No ROM effect for this move: the battle plays a plain lunge and hit flash'; }
    state.items = pl.items.length;
    // ---- actor motion (battle-like, no sprite change): the attacker lunges into a close target before the hit; the hit target flashes and slides when the move pushes
    const hitT = () => Number.isFinite(pl.hitT) ? pl.hitT : (bd.kind === 'enemy' ? pl.endT * 0.6 : Infinity);
    const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2, cl = x => Math.max(0, Math.min(1, x));
    pl.tick = t => {
      const h = hitT(), pos = {};
      if (lunge) { const u = t < h ? ease(cl(t / Math.max(200, h * 0.5))) : 1 - ease(cl((t - h) / 350)); pos.A = [0.45 * u * (bd.T[0] >= 1 ? 1 : 0), 0, 0]; }
      if (bd.kind === 'self' && Number.isFinite(pl.hitT) === false) { const w = cl((t - 150) / 700); pos.A = [0, 0, 0.22 * Math.sin(Math.PI * w)]; }
      if (bd.kind !== 'self' && t >= h) {
        const e = t - h, flash = !state.unitMode && e < 420 && Math.floor(e / 70) % 2 === 1, slide = bd.push ? bd.push.dir * bd.push.n * ease(cl(e / 300)) : 0;
        for (const k of ['T', ...bd.X.map((_, i) => 'X' + i)]) pos[k] = [k === 'T' ? slide : 0, 0, flash ? -9 : 0];   // -9: flashed out (off the board, below the floor) for one 70 ms beat
      }
      pl.actorPos = pos;
      if (state.unitMode) { const hit = m.category !== 'status' && bd.kind === 'enemy' && Number.isFinite(h); pl.acts = { A: { kind: 'attack', t0: 0 }, ...(hit ? { T: { kind: 'hit', t0: h }, ...Object.fromEntries(bd.X.map((_, i) => ['X' + i, { kind: 'hit', t0: h }])) } : {}) }; }   // the battle's attack pose at the lunge, the hit pose when the hit lands
    };
    pl.onSpawn = it => { if (soundOn) window.sfx?.effect?.(it.id, we); };
    pl.loopGap = 700; pl.restart();
    // the page IS the visibility test: off-screen = paused (stage.player.visible), so scrolling away never burns CPU
    io = new IntersectionObserver(es => { for (const e of es) pl.visible = e.isIntersecting; }); io.observe(el);
    say(sceneName + spriteNote + (bd.kind === 'self' ? '. Targets the user.' : bd.kind === 'ally' ? '. Aimed at an ally (green cells).' : '. Orange cells = the move\'s range (blue = the user).') + (bd.push ? ` Pushes the target ${bd.push.n === 1 ? '1 cell' : bd.push.n + ' cells'} ${bd.push.dir > 0 ? 'away' : 'toward the user'}.` : ''), state.mode === 'fallback');
    return state;
  })();
  // ---- controls: play / pause, replay, sound (DS buttons; the touch hit area is widened in the page CSS to --hit)
  const silent = isSilentRun();
  const mk = (label, fn, o = {}) => ui.dsButton(label, fn, { k: ui.k, w: ui.buttonWidth(label), ...o });
  const btns = {};
  const draw = () => {
    btns.play = mk(paused ? 'Play' : 'Pause', () => { paused = !paused; if (pl) pl.playing = !paused; draw(); });
    btns.replay = mk('Replay', () => { paused = false; if (pl) { pl.playing = true; pl.restart(); } draw(); });
    btns.snd = mk(silent ? 'Silent run' : soundOn ? 'Sound on' : 'Sound off', async () => {
      if (silent) return; soundOn = !soundOn; if (soundOn) { try { await import('../shared/sound/boot.js'); window.sfx?.unlock?.(); } catch { soundOn = false; } try { localStorage.setItem('cq.dexAnimSound', '1'); } catch { /* optional */ } } else { try { localStorage.removeItem('cq.dexAnimSound'); } catch { /* optional */ } } draw();
    }, { disabled: silent, on: soundOn });
    bar.replaceChildren(btns.play, btns.replay, btns.snd);
  };
  draw();
  const api = { el, ready, dispose() { if (disposed) return; disposed = true; io?.disconnect(); pl?.dispose(); if (current === api) current = null; } };
  current = api; return api;
}
