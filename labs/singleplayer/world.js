// WORLD SCREEN (design choice, not ROM). The ROM's Ransei picture with the run's ONE fixed road: home, the eight Gym places in the run's seeded order (core.worldRoute), the League.
// Stops show `n. ???` until reached (Q9: the NEXT stop's leader type is shown, so the team can be prepared); the lead warrior's board figure stands on the last cleared stop; `Enter` opens the area map of the next stop.
// Shown at run start (Q7), after every Gym boss and when the area's back inset is used (flow.js atWorld / next()). The run state is never written here: the screen reads the engine (stage, route, leaders).
// Places carry a name and scenery only (Q1): the type of a stop comes from the leader draw, never from the place. Transitions are hook points for step 9 (`hooks.beforeEnter`, `hooks.arrive`); today a plain cut.
// Pictures come from the player's pack (uiart/bg_ransemap_01_lo.png, PACK_VERSION 61); a pack without them gets a flat DS panel and a one-line note, never a broken image.
import { el, go, show, S } from './main.js';
import { enterArea, stageName } from './flow.js';
import { debugSetupButton } from './debugjump_button.js';
import { worldState } from './worldgate.js';
import { placeName, ink, leaderTypeRow, silhouette, leaderOf, badgeOf, menuBar, MENU, openPanel, loadCities } from './mapui.js';
import { stopRevealed, stopLabel } from './leaderfog.js';
import { tag } from './facts.js';
import { levelRange } from './levels.js';
import { dsHeroButton, dsButton, buttonWidth, heroButtonWidth } from '../shared/dsui/domButton.js';
import { txt, txtMap, mapPlateSize, txtHeroButton } from '../shared/text.js';
import { dsSelect } from '../shared/dsui/dsField.js';
import { dsConfirm, debugOn } from '../shared/debugmode.js';
import { settingsPanel as playerSettings } from '../shared/settingspanel.js';
import { WarlordBook } from '../shared/warlords.js';
import { viewportFor, toScreen } from './arealayout.js';
import { mapCamera } from './mapcam.js';
import { LAYERS, WORLD_ROAD_COLOUR, WORLD_CELL, worldCells, paintRoadList, paintJunctions, roadsByPriority } from './maplayers.js';
import { laneLegs } from './worldlanes.js';
import { loadTraced, tracedLeg } from './worldtrace.js';
import { applyLabelPlacement } from './labelplace.js';
import { runChain, bindSkip, walkMs, polylineLength, pointAlong, easeInOut, zoomFrame, CURTAIN_COLOR, ZOOM_MS } from './anim.js';
import { reduced, crossfadeIn } from './motion.js';
import { STAMP_FRAMES, STAMP_MS } from './clearedcard.js';
import { gameTip } from './mapcam.js';

const PIC_W = 544, PIC_H = 448;
export const worldPictureUrl = () => `${S.DATA}uiart/bg_ransemap_01_lo.png`;

const CSS = `
.wm{display:flex;width:min(1700px,99vw);height:calc(100dvh - 38px);min-height:420px;box-sizing:border-box;border:3px solid #0a0f28;border-radius:6px;overflow:hidden;background:#0b1026}
.wm .mapcol{position:relative;flex:1;min-width:0;overflow:hidden;background:#123a7a}
.wm .mapimg{position:absolute;left:0;top:0;background-size:100% 100%;background-repeat:no-repeat}
.wm canvas.roads{position:absolute;left:0;top:0;pointer-events:none;image-rendering:pixelated;z-index:${LAYERS.roads}}   /* DRAW ORDER from maplayers.js LAYERS: picture < roads < stops (castles opaque, they cover the road ends) < the PC figure last */
.wm canvas.junctions{position:absolute;left:0;top:0;pointer-events:none;image-rendering:pixelated;z-index:${LAYERS.junction}}
.wm .mapimg{z-index:${LAYERS.ground}}
.wm .stop{z-index:${LAYERS.nodes};position:absolute;transform:translate(-50%,-66%);display:flex;flex-direction:column;align-items:center;gap:2px;background:none;border:0;padding:0;cursor:pointer;justify-content:flex-end;color:#fff}
.wm .stop::after{content:'';position:absolute;left:50%;top:50%;width:100%;height:100%;min-width:var(--hit,44px);min-height:var(--hit,44px);transform:translate(-50%,-50%)}
.wm .stop .ico{position:relative;display:flex;filter:drop-shadow(0 4px 0 #0008);transition:transform .15s}
.wm .stop:hover .ico,.wm .stop:focus-visible .ico{transform:translateY(-5px)}.wm .stop:focus-visible{outline:3px solid #fff;outline-offset:2px;border-radius:10px}
.wm .stop .plate{background:#1c2c66e8;border:2px solid #8fb0ff;border-radius:8px;padding:1px 6px;white-space:nowrap;display:flex}
.wm .stop.cleared .plate{border-color:#ffd86a}.wm .stop.locked .ico{filter:brightness(.75) saturate(.5) drop-shadow(0 3px 0 #0008)}.wm .stop.locked .plate{opacity:.8;border-color:#6a78b0}
.wm .stop.next .plate{border-color:#7fe08f;box-shadow:0 0 12px #7fe08f}.wm .stop.sel .plate{background:#ffd86a;border-color:#fff3c0}
.wm .stop .tick{position:absolute;right:-8px;top:-4px;width:22px;height:22px;border-radius:50%;background:#ffe070}.wm .stop .tick:after{content:'';position:absolute;left:8px;top:3px;width:5px;height:10px;border:solid #3a2a14;border-width:0 3px 3px 0;transform:rotate(45deg)}
.wm .token{z-index:${LAYERS.pc};position:absolute;pointer-events:none;filter:drop-shadow(0 4px 0 #0007);transform:translate(-50%,-100%)}
.wm .nopic{position:absolute;inset:0;background:#2a3c78}.wm .picnote{position:absolute;left:10px;bottom:8px;right:10px;display:flex}
.wm .panel{flex:none;display:flex;flex-direction:column;gap:8px;padding:10px;box-sizing:border-box;border-left:3px solid #0a0f28;background:#2a3c78 url(../../_out/viewer/uiart/bg_usual_lo.png) 0 0/512px auto;image-rendering:pixelated;overflow:auto}
.wm .box{display:flex;flex-direction:column;gap:6px;align-items:flex-start;min-width:0}.wm .box .row{display:flex;align-items:center;gap:8px;justify-content:space-between;width:100%;flex-wrap:wrap}
.wm .card{flex:none;width:auto;align-self:stretch;border-color:var(--kc);align-items:stretch;overflow:hidden}.wm .card .band{display:flex;justify-content:space-between;align-items:center;gap:8px;background:color-mix(in srgb,var(--kc) 45%,#10183c);margin:-10px -12px 2px;padding:4px 12px;border-radius:3px 3px 0 0}
.wm .card .foot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px}
.wm .badges{display:flex;gap:4px;flex-wrap:wrap;align-items:center}.wm .badges .slot{display:flex;align-items:center;justify-content:center}.wm .badges .empty{background:#10183c;border:2px solid #4a62b8;border-radius:50%;box-sizing:border-box}
`;
const css = () => { if (!document.getElementById('wmcss')) { const s = el('style'); s.id = 'wmcss'; s.textContent = CSS; document.head.append(s); } };

let STILLS;   // stills.json (busho_record), loaded once
let TRACED = null, TRACED_P;   // the traced road table (worldtrace.js), read once per page, lazily (S is not ready at import); null = no file
const tracedP = () => (TRACED_P ||= loadTraced(`${S.DATA}uiart/world_roads_traced.json`).then(r => { TRACED = r; return r; }));
const stills = () => (STILLS ||= fetch(`${S.DATA}stills/stills.json`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null));
/** The lead warrior's BOARD FIGURE (stl_busho_b 56 x 72, the sprite that stands beside its Pokemon in battle), whole factor sc; empty until the stills index is read (no figure without a pack). */
export function figure(wid, sc = 1) {
  const s = el('span', 'fig'); s.style.cssText = `display:block;flex:none;width:${56 * sc}px;height:${72 * sc}px;image-rendering:pixelated`;
  stills().then(j => { const w = S.book?.get(S.book.artId(wid)); const rec = w ? (j?.mapping?.busho_record?.[wid] ?? WarlordBook.bustRecord(w.portrait)) : null; if (rec != null) s.style.background = `url(${S.DATA}stills/stl_busho_b/${String(rec).padStart(3, '0')}.png) 0 0/100% 100% no-repeat`; });
  return s;
}
export default async function world(S0, arg) {
  const { core, D, run } = S0;
  if (run.phase === 'over') return go('end');
  await loadCities(); css();
  const k = S0.k, compact = innerWidth < 1100 || innerHeight < 660, bk = compact ? 1 : k, pw = viewportFor(innerWidth, innerHeight).pw;
  const W = worldState(core, run, S0.entered); const { route, nGyms, stops } = W; const nextI = W.nextI;   // 0 = the home itself while the starter pick / opening rival fight are still to do
  let sel = S0.worldSel?.run === run && S0.worldSel.stage === run.stage && S0.worldSel.home === W.home ? S0.worldSel.i : nextI;   // a pick made at another stage is dropped
  const typeOf = i => (i >= 1 && i <= 8 && W.shown(i) ? core.stageLeader(D, run.seed, i - 1).type : null);
  const nameOf = i => placeName(stops[i]), labelOf = i => i === 0 ? nameOf(0) : stopLabel(i, W.shown(i), nameOf(i));
  const root = el('div', 'wm' + (reduced() ? ' rm' : '')), mapcol = el('div', 'mapcol'), panel = el('div', 'panel'); panel.style.width = pw + 'px'; root.append(mapcol, panel);

  // ---- panel: where am I, the card of the selected stop, the menu ----
  const badges = el('div', 'badges'); tag(badges, 'gym-progress');
  for (let i = 0; i < 8; i++) { const s = el('span', 'slot'); const px = 40; s.style.cssText = `width:${px}px;height:${px}px`; if (i < nGyms) { s.append(badgeOf(i)); s.querySelectorAll('[title]').forEach(e => e.removeAttribute('title')); s.setAttribute('aria-label', `Gym ${i + 1} cleared`); gameTip(s, `Gym ${i + 1} cleared`); } else s.className = 'slot empty'; badges.append(s); }
  const top = el('div', 'win box'), army = run.army;
  top.append(el('div', 'row', tag(txt('Ransei', 'title'), 'area'), txt(W.home ? 'Home' : nGyms >= 8 ? 'League' : `Gym ${nGyms + 1} of 8`, 'body', { fill: '#ffd86a' })), badges,
    el('div', 'row', tag(txt(army.length ? `Team: ${army.length} Pokémon, ${levelRange(army)}` : 'Team: none yet', 'body'), 'team'), tag(txt('Gold ' + run.money, 'body', { fill: '#ffd24a' }), 'gold')));
  const card = el('div', 'win box card');
  // ENTER (step 9): the lead walks the next leg (time scales with its length, capped), the camera zooms into the stop and fades, then the area map fades in. Click / Esc / Enter / Space skips; reduce motion = an instant cut.
  let walk = null;   // set by draw(): { tk, pts (screen), off, at (zoom centre), layer }
  const enter = () => {
    if (S0.entering) return; S0.entering = true;
    let off = () => {}; const arrive = () => { off(); S0.entering = false; S0.crossfade = 'dark'; enterArea(run); go('map'); };
    const w = walk, phases = [];
    if (w?.tk && w.pts.length > 1) phases.push({ ms: walkMs(polylineLength(w.pts) * w.cam.view.s), step: t => w.step(pointAlong(w.pts, easeInOut(t))) });   // picture px: the time follows the on-screen length, the view follows the lead
    if (w?.layer) phases.push({ ms: ZOOM_MS, step: t => { if (t === 0) { const at = toScreen(w.cam.view, w.at); w.layer.style.transformOrigin = `${at[0]}px ${at[1]}px`; mapcol.style.background = CURTAIN_COLOR; } const f = zoomFrame(t); w.layer.style.transform = `scale(${f.scale})`; w.layer.style.opacity = String(f.opacity); } });   // the END state stays (opacity 0): go('map') is async (dynamic import), so resetting to '' at t=1 flashed the world layer at full opacity for a frame
    const ch = runChain(phases, { reduce: reduced(), done: arrive }); if (!ch.finished) off = bindSkip(document, ch.skip);
  };
  const showCard = i => {
    const st = W.state(i), shown = W.shown(i), type = typeOf(i), league = i === 9, kc = st === 'next' ? '#7fe08f' : st === 'cleared' ? '#ffd86a' : '#8fb0ff';
    card.style.setProperty('--kc', kc); card.replaceChildren();
    card.append(el('div', 'band', tag(txt(i === 0 || shown ? nameOf(i) : `Stop ${i}`, 'title'), 'kind'), txt(i === 0 ? 'Home' : { cleared: 'Cleared', next: 'Next stop', locked: `Stop ${i}` }[st], 'body', { fill: st === 'next' ? '#9fe0a0' : '#ffd86a' })));
    if (i === 0) { if (!W.home) card.append(txt('Where your journey began. The road leads on to the next stop.', 'body')); }   // at home the band (place + 'Home') and the Enter button say it all
    else if (!shown) card.append(txt('Not reached yet.', 'body', { fill: '#9ab' }));
    else if (league) card.append(txt('The Elite Four and the Champion wait in the League.', 'body'));
    else { const pv = el('div', 'row'); pv.style.cssText = 'justify-content:flex-start;gap:12px'; const wid = leaderOf(i - 1), px = compact ? 64 : 96;
      pv.append(st === 'cleared' ? (() => { const d = el('div'); d.innerHTML = S0.book.portrait(wid, px, px); return d; })() : silhouette(wid, px));
      const lt = type != null ? leaderTypeRow(bk, type) : null; if (lt) pv.append(tag(lt, 'leader-type')); card.append(pv); }
    const foot = el('div', 'foot');
    if (st === 'next') { const label = 'Enter', w = Math.max(70, heroButtonWidth(label, 40)), f = (compact ? [2, 1] : [3, 2, 1]).find(x => (w + 2) * x <= pw - 60) ?? 1; foot.append(tag(txtHeroButton(label, enter, { frameK: f, w }), 'action')); }
    else foot.append(txt(st === 'cleared' ? 'Already cleared' : `Reached after stop ${i - 1}`, 'body', { fill: '#9ab' }));
    card.append(foot);
  };
  // ---- menu bar (same entries as the area map; the world has no Route to skip) ----
  const settingsPanel = c => { const b = el('button', '', 'Abandon run'); b.onclick = c.abandon; const r = el('button', '', 'Rules and mechanics'); r.onclick = async () => (await import('../dex/dex.js')).openDex({ inGame: true, k: S0.k, data: S0.DATA, tab: 'mechanics' }); return el('div', 'stack', playerSettings({ ink, dsButton, buttonWidth, el, k: c.k, debugExtra: debugSetupButton(c), viewReport: () => import('./telemetry.js').then(m => m.openViewer(c.k)) }), r, b); };   // Rules and mechanics = the Dex on its Mechanics tab, over the run (Back returns here)
  const jumpPanel = c => {
    const sl = dsSelect(Array.from({ length: 13 }, (_, s) => ({ value: s, label: stageName(s) })), Math.min(12, run.stage + 1), { font: S0.small, k, w: 90 });
    return el('div', 'stack', sl, dsButton('Jump', async () => {   // a NEW run at the chosen stage (core runJumpTo), same seed, gold and items kept; the area of that stage opens (the world is skipped on purpose)
      const s = +sl.value; if (!await dsConfirm(`Jump to ${stageName(s)}? Your team is replaced by a new one made for that stage (gold and items are kept).`)) return;
      document.querySelector('.overlay')?.remove(); S0.run = core.runJumpTo(D, run.seed, { gym: s, node: 0, items: { ...run.items }, money: run.money }); S0.evoSeen = null; S0.rivalFight = null; enterArea(S0.run); go('map');
    }, { k, w: buttonWidth('Jump') }));
  };
  const menu = [{ id: 'army', label: 'Team', hidden: () => !run.army.length, run: () => go('army', { back: 'world' }) }, ...MENU.filter(m => m.id === 'items' || m.id === 'info'),
    { id: 'dex', label: 'Dex', run: async () => (await import('../dex/dex.js')).openDex({ inGame: true, k: S0.k, data: S0.DATA, team: run.army.map(u => u.species), level: run.army[0]?.level }) },
    { id: 'settings', label: 'Settings', run: c => c.open('Settings', settingsPanel) },
    { id: 'djump', label: run.levels ? 'Debug setup' : 'Jump to stage', hidden: () => !debugOn(), run: async c => { if (run.levels) { const m = await import('./debugjump.js'); c.open('Debug run setup', m.debugJumpPanel); } else c.open('Jump to stage', jumpPanel); } }];
  const ctx = { run, base: run, k, menu, abandon: async () => { if (await dsConfirm('Abandon the run? It cannot be restored.')) { (await import('./telemetry.js')).reportAbandon(); (await import('./save.js')).clearSave(); go('title'); } } };
  ctx.open = (title, body) => openPanel(ctx, title, body);
  const bar = menuBar(ctx); tag(bar, 'menu');
  panel.append(top, card, bar); showCard(sel);

  // ---- the map layer (needs the measured size) ----
  // PINNED PICTURE + CAMERA (arealayout.js view maths, mapcam.js): the stops sit at WORLD_POS and the roads at the route's own points, all in the Ransei picture's pixels; only the view moves (pan, zoom, follow). The picture always covers the map.
  const layer = el('div'); layer.style.cssText = 'position:absolute;inset:0'; mapcol.append(layer);
  const cam = mapCamera({ mapcol, key: `world:${run.seed}:${run.stage}:${W.home ? 'h' : W.at}`, pic: [PIC_W, PIC_H], onChange: () => apply() });
  const wid0 = run.army.find(u => u.warlord >= 0)?.warlord, sc = compact ? 1 : 2, pins = stops.map(pl => core.WORLD_POS[pl]);
  const plateExtra = () => Math.max(0, mapPlateSize('M').h - 17);   // the measured mapLabel plate is taller than the old 11 px one: the stop is centred 66 % down its box, so the extra height reaches 66 % above and 34 % below the pin
  const reachOf = () => ({ l: 72 * sc, r: 40 * sc, t: 44 * sc + 28 + Math.ceil(0.66 * plateExtra()), b: 44 + Math.ceil(0.34 * plateExtra()) });   // a stop's castle, its (measured) plate and the lead figure standing left of it
  let apply = () => {};
  const draw = () => {
    const mw = mapcol.clientWidth, mh = mapcol.clientHeight; if (!mw || !mh) return; layer.replaceChildren();
    const bg = el('div', 'mapimg'); bg.style.cssText = `background-image:url(${worldPictureUrl()})`;
    const probe = new Image(); probe.onerror = () => { bg.remove(); layer.prepend(el('div', 'nopic')); layer.append(el('div', 'picnote', txt('Rebuild your data pack to see the map picture.', 'body', { fill: '#ffd24a' }))); }; probe.src = worldPictureUrl();
    layer.append(bg);
    const gl = el('div'); gl.style.cssText = 'position:absolute;inset:0'; tag(gl, 'graph');
    // ROADS (design choice, not ROM; maplayers.js, user decision 2026-12-17): the world map has ONE line style and ONE colour (WORLD_ROAD_COLOUR) for every leg, on the same pixel rules and the same paint code as the region maps: whole device pixels, one canvas below the stops.
    const rc = document.createElement('canvas'); rc.className = 'roads'; const jc = document.createElement('canvas'); jc.className = 'junctions'; layer.append(rc, jc);
    const at = new Map(stops.map((pl, i) => [pl, pins[i]])), legPts = l => { const q = tracedLeg(l.pts, TRACED, core.WORLD_POS);   // painted-path geometry when the player's traced file exists (worldtrace.js), else the straight legs
       q[0] = at.get(l.from) ?? q[0]; q[q.length - 1] = at.get(l.to) ?? q[q.length - 1]; return q; };
    // PARALLEL LANES (worldlanes.js, user decision 2026-12-17): legs that share a painted trunk are moved side by side (lane order = leg index), fanning back to the centre at the towns; the figure walks its leg's lane.
    const laid = laneLegs(route.legs.map((l, i) => ({ id: i, pts: legPts(l) })), pins), lanes = laid.pts, cellsOfLeg = lanes.map(p => worldCells(p));
    // ONE entry per leg with its ONE state, drawn by state priority (roadsByPriority): unreached < base < walked < the open choice, so a walked road is never hidden under another leg's line
    const rds = roadsByPriority(cellsOfLeg.map((c, i) => [c, i < W.at ? 'walk' : i === W.at && !W.home ? 'go' : i > nGyms ? 'far' : 'base', WORLD_ROAD_COLOUR, WORLD_CELL]));
        const paintRoads = v => {
      const dpr = Math.max(1, devicePixelRatio || 1); rc.width = Math.round(mw * dpr); rc.height = Math.round(mh * dpr); rc.style.width = mw + 'px'; rc.style.height = mh + 'px';
      const g = rc.getContext('2d'); g.imageSmoothingEnabled = false; g.scale(dpr, dpr); paintRoadList(g, rds, v, dpr);
      jc.width = rc.width; jc.height = rc.height; jc.style.width = rc.style.width; jc.style.height = rc.style.height; const gj = jc.getContext('2d'); gj.imageSmoothingEnabled = false; gj.scale(dpr, dpr); paintJunctions(gj, laid.markers ?? [], v, dpr);   // the junction markers: above every road, below the stops
    };
    const els = new Map();
    [...stops.keys()].sort((a, b) => pins[a][1] - pins[b][1]).forEach(i => {
      const st = W.state(i), shown = W.shown(i), b = el('button', `stop ${st}` + (sel === i ? ' sel' : '')); b.type = 'button'; b.dataset.stop = i; b.dataset.state = st; els.set(i, b);
      b.setAttribute('aria-label', `${labelOf(i)}, ${i === 0 ? 'home' : { cleared: 'cleared', next: 'next stop', locked: 'not reached yet' }[st]}`);
      const ic = el('div', 'ico'), im = el('img'); im.alt = ''; im.src = `${S0.DATA}castles/${String(shown ? stops[i] : 0).padStart(2, '0')}.png`; const s2 = i === 9 ? sc + 1 : sc;
      im.onload = () => { im.style.width = im.naturalWidth * s2 + 'px'; im.style.height = im.naturalHeight * s2 + 'px'; }; im.style.cssText = `image-rendering:pixelated;display:block;${shown ? '' : 'filter:brightness(0);opacity:.85'}`; ic.append(im);
      if (st === 'cleared' && i > 0) ic.append(el('span', 'tick'));
      b.append(ic, el('div', 'plate', txtMap(labelOf(i), { fill: sel === i ? '#3a2a14' : shown ? '#fff' : '#9aa7cc', halo: sel === i ? '#fff3c0' : '#303030' })));
      b.onclick = () => { sel = i; S0.worldSel = { run, stage: run.stage, home: W.home, i }; showCard(i); gl.querySelectorAll('.stop').forEach(n => n.classList.toggle('sel', +n.dataset.stop === i)); };
      b.onpointerenter = e => { if (e.pointerType === 'mouse') showCard(i); }; b.onpointerleave = () => showCard(sel); b.onfocus = () => { showCard(i); cam.reveal(pins[i]); }; b.onblur = () => showCard(sel);
      gl.append(b);
    });
    const wid = wid0, tk = wid !== undefined ? el('div', 'token') : null; if (tk) { tk.append(figure(wid, sc)); gl.append(tk); }   // the lead stands where the player is: home in the home area, the current town inside its area, the last cleared stop only before the walk to the next one
    layer.append(gl);
    const leg = W.home || W.at > nGyms ? null : route.legs[nGyms];
    walk = { tk, pts: leg ? lanes[nGyms] : [], at: pins[nextI], layer, cam, cur: pins[W.at], step: pt => { walk.cur = pt; cam.follow(pt); apply(); } };
    apply = () => {
      const v = cam.view, S2 = p => toScreen(v, p);
      bg.style.cssText += `;left:${v.ox}px;top:${v.oy}px;width:${PIC_W * v.s}px;height:${PIC_H * v.s}px`;
      paintRoads(v);
      for (const [i, b] of els) { const [x, y] = S2(pins[i]); b.style.left = x + 'px'; b.style.top = y + 'px'; }
      applyLabelPlacement(mapcol, els, i => i === sel ? 0 : W.state(i) === 'next' ? 1 : 2);   // labelplace.js: a plate that would cover a neighbour's plate or icon takes the next free slot (above / right / left), never leaves the view sideways
      if (tk) { const [x, y] = S2(walk.cur); tk.style.display = x < 0 || x > mw || y < 0 || y > mh ? 'none' : ''; tk.style.left = Math.max(30 * sc, Math.min(mw - 30 * sc, x - 44 * sc)) + 'px'; tk.style.top = y + 8 + 'px'; }
    };
    cam.frame({ w: mw, h: mh, pts: pins, reach: reachOf(), focus: pins[W.at], near: nextI !== W.at ? [pins[nextI]] : [], items: stops.map((pl, i) => ({ id: i, pt: pins[i], label: labelOf(i), color: W.state(i) === 'next' ? '#7fe08f' : W.state(i) === 'cleared' ? '#ffd86a' : '#8fb0ff' })) });
    apply();
  };
  root.__draw = draw; root.__resize = draw;
  let rt; const ro = new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { if (!root.isConnected) return ro.disconnect(); draw(); }, 80); }); ro.observe(mapcol);
  S0.stageSeen = { run, stage: run.stage };   // the cleared card (flow.js next) compares it with the run's stage
  show(root); crossfadeIn(S0, root);
  tracedP().then(r => { if (r && root.isConnected) draw(); });
  requestAnimationFrame(() => { draw(); if (S0.stampBadge === run && nGyms > 0 && !reduced()) { S0.stampBadge = null; const e = badges.children[nGyms - 1]; e?.animate?.(STAMP_FRAMES, { duration: STAMP_MS, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }); } });   // the badge just earned is stamped onto the row again as the world appears
}
