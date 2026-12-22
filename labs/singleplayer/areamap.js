// AREA MAP (design choice, not ROM). Replaces the fork map outright (Q3): the castle-town picture of the stage's PLACE with the engine's real graph drawn on it
// (nodes = nodeart.js, edges, the walked trail), and ONE side card for the selected Route with the single Confirm button. Nothing here changes the engine: the layout is the pure arealayout.js, the selection is routepick.js
// (free selection of any open choice, only the Confirm button commits), the place of the stage is core.placeOfStage (no leader type involved: Q1). The facts of the screen are tagged once (facts.js).
// Pictures come from the player's pack (uiart/bg_castlemap_NN_lo.png, PACK_VERSION 61); a pack without them gets a flat DS panel and a one-line note, never a broken image.
import { el, S, TYPE_NAMES } from './main.js';
import { nodeArt, warlordFor, facilityOf } from './nodeart.js';
import { decorLayer } from './castletown.js';
import { distToPolyline, viewportFor, pinNodes, nodeReach, toScreen, PIC_W, PIC_H } from './arealayout.js';
import { mapCamera, gameTip } from './mapcam.js';
import { AREA_ROAD } from './arearoads.js';
import { LAYERS, roadCells, paintRoadList, roadColourOfRegion } from './maplayers.js';
import { tag } from './facts.js';
import { leagueGraph, isLeagueStage, ELITE_NAMES } from './leaguegraph.js';
import { homeGraph } from './homegraph.js';
import { stageName, nodeLabel, isBattle, warriorName, itemName } from './flow.js';
import { placeName, routeNo, areaOfStage, actionOf, enemyOf, leaderOf, leaderTypeRow, teamPreview, silhouette, menuBar } from './mapui.js';
import { routeParty } from './routeparty.js';
import { levelRange } from './levels.js';
import { versusLine } from './squad.js';
import { debugOn } from '../shared/debugmode.js';
import { dsHeroButton, buttonWidth, heroButtonWidth } from '../shared/dsui/domButton.js';
import { txt, txtMap, mapPlateSize, txtHeroButton } from '../shared/text.js';
import { dsText } from '../shared/dsui/dsText.js';
import { reduced } from './motion.js';
import { stopRevealed } from './leaderfog.js';
import { Tip } from '../skirmish/tip.js';
import { longPress } from '../shared/longpress.js';
import { figure, worldPictureUrl } from './world.js';
import { figureNode, figureAnchor, walkPath } from './areafigure.js';
import { applyLabelPlacement } from './labelplace.js';
import { runChain, bindSkip, walkMs, polylineLength, pointAlong, easeInOut } from './anim.js';

const NS = 'http://www.w3.org/2000/svg';
/** The 'World map' icon: a square piece of the player's Ransei picture (uiart/bg_ransemap_01_lo.png, the island, 416 x 416 from (64, 24)), AREA-DOWNSAMPLED (halving steps, then the last step) to `px` square; never touches the picture's own pixels. A neutral map-pin glyph until the picture loads or when the pack lacks it. */
export const WORLD_ICON = { x: 64, y: 24, size: 416 };
export function worldIcon(px = 38) {
  const holder = el('span'); holder.style.cssText = `display:flex;width:${px}px;height:${px}px`;
  const pin = () => { holder.innerHTML = `<svg viewBox="0 0 24 24" width="${px}" height="${px}"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7z" fill="#ffd86a" stroke="#3a2a14" stroke-width="1.5"/><circle cx="12" cy="9" r="2.6" fill="#3a2a14"/></svg>`; }; pin();
  const im = new Image(); im.onload = () => {
    const { x, y, size } = WORLD_ICON; let c = document.createElement('canvas'); c.width = c.height = size; c.getContext('2d').drawImage(im, x, y, size, size, 0, 0, size, size);
    const dpr = Math.max(1, Math.round(devicePixelRatio || 1)), target = px * dpr; let cur = size;
    while (cur / 2 >= target) { const n = document.createElement('canvas'); n.width = n.height = Math.round(cur / 2); const g = n.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, cur, cur, 0, 0, n.width, n.height); c = n; cur = n.width; }
    const out = document.createElement('canvas'); out.width = out.height = target; const g = out.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, cur, cur, 0, 0, target, target); out.style.cssText = `width:${px}px;height:${px}px;border-radius:5px`; holder.replaceChildren(out);
  };
  im.src = worldPictureUrl(); return holder;
}
const KIND = { starter: 'Home', trainer: 'Trainer', rival: 'Rival Battle', wild: 'Wild Pokémon', shop: 'Shop', event: 'Event', camp: 'Warrior Camp', gamecorner: 'Game Corner', tutor: 'Tutor', relearner: 'Relearner', gym: 'Gym Leader', elite: 'Elite Four', champion: 'Champion' };
const OFFER = { starter: 'Choose one of three starter Pokémon.', trainer: 'A trainer blocks the road.', rival: 'Your rival is waiting.', wild: 'A wild Pokémon waits in the grass.', shop: 'A merchant has set up here.', event: 'Something is going on here.', camp: 'A warrior camp: pick one of three warriors to join you.', gamecorner: 'Try your luck for a prize.', tutor: 'A teacher sells lessons in new moves.', relearner: 'Here a Pokémon can be taught a move it once knew.' };
const COL = { starter: '#ffd05a', trainer: '#e8683c', rival: '#ee4c84', gym: '#ffd05a', elite: '#ffb04a', champion: '#ff5a5a', wild: '#5cc860', shop: '#4cb0f0', event: '#c284ff', camp: '#c284ff', tutor: '#f4a844', relearner: '#dc8a68', gamecorner: '#f06ac8' };
const kindOf = n => n.rival !== undefined ? 'rival' : n.camp ? 'camp' : n.gc ? 'gamecorner' : n.type;
export const pictureUrl = place => `${S.DATA}uiart/bg_castlemap_${String(place).padStart(2, '0')}_lo.png`;
const ROAD_DEFAULT = [[40, 160], [230, 40]];

const CSS = `
.am{display:flex;width:min(1700px,99vw);height:calc(100dvh - 38px);min-height:420px;box-sizing:border-box;border:3px solid #0a0f28;border-radius:6px;overflow:hidden;background:#0b1026}
.am .mapcol{position:relative;flex:1;min-width:0;overflow:hidden;background:#162454;image-rendering:auto}
.am .mapimg{position:absolute;left:0;top:0;background-size:100% 100%;background-repeat:no-repeat}
.am .mapimg{z-index:${LAYERS.ground}}
.am canvas.roads{position:absolute;left:0;top:0;pointer-events:none;image-rendering:pixelated;z-index:${LAYERS.roads}}   /* DRAW ORDER: every z-index of this screen comes from maplayers.js LAYERS */
.am .decor{z-index:${LAYERS.decor}}
.am .anode{z-index:${LAYERS.nodes};position:absolute;transform:translate(-50%,calc(var(--ih,64px) / -2));display:flex;flex-direction:column;align-items:center;gap:2px;background:none;border:0;padding:0;cursor:default;justify-content:flex-end;color:#fff}
.am .anode::after{content:'';position:absolute;left:50%;top:50%;width:100%;height:100%;min-width:var(--hit,0px);min-height:var(--hit,0px);transform:translate(-50%,-50%)}
.am .anode.opt{cursor:pointer}.am .anode .ico{position:relative;display:flex;filter:drop-shadow(0 4px 0 #0007);transition:transform .15s}
.am .anode.done .ico{filter:grayscale(.7) brightness(.8) drop-shadow(0 3px 0 #0007)}.am .sil{filter:url(#amsil)}
.am .anode:hover .ico,.am .anode:focus-visible .ico{transform:translateY(-4px)}.am .anode:focus-visible{outline:3px solid #fff;outline-offset:2px;border-radius:10px}
.am .anode .plate{background:#1c2c66e8;border:2px solid #8fb0ff;border-radius:8px;padding:1px 6px;white-space:nowrap;display:flex}
.am .anode.opt .plate{border-color:#7fe08f;box-shadow:0 0 10px #7fe08f99}.am .anode.sel .plate{background:#ffd86a;border-color:#fff3c0}
.am .anode.sel .ico{animation:ampop 1.3s ease-in-out infinite}@keyframes ampop{50%{transform:translateY(-6px)}}
.am .anode .tick{position:absolute;right:-6px;top:-6px;width:20px;height:20px;border-radius:50%;background:#ffe070}.am .anode .tick:after{content:'';position:absolute;left:7px;top:3px;width:5px;height:10px;border:solid #3a2a14;border-width:0 3px 3px 0;transform:rotate(45deg)}
.am .anode .here{position:absolute;left:50%;top:-12px;margin-left:-7px;width:0;height:0;border:7px solid transparent;border-top:9px solid #ffd24a;border-bottom:0}
.am .anode .qbox{display:flex;align-items:center;justify-content:center;box-sizing:border-box;background:#1c2c66e8;border:2px solid #6a78b0;border-radius:8px}
.am .token{z-index:${LAYERS.pc};position:absolute;pointer-events:none;filter:drop-shadow(0 4px 0 #0007);transform:translate(-50%,-100%)}
.am .nopic{position:absolute;inset:0;background:#2a3c78}.am .picnote{position:absolute;left:10px;bottom:8px;right:10px;display:flex}
.am .back:active{transform:translateY(2px)}.am .back:focus-visible{outline:3px solid #fff;outline-offset:2px}.am .back canvas,.am .back svg{display:block;margin:auto;pointer-events:none}
.am .back{z-index:${LAYERS.ui};display:flex;align-items:center;justify-content:center;position:absolute;left:10px;top:10px;border:3px solid #1a2040;border-radius:8px;background:#1c2c66;padding:0;min-width:44px;min-height:44px;cursor:pointer}
.am .panel{flex:none;display:flex;flex-direction:column;gap:8px;padding:10px;box-sizing:border-box;border-left:3px solid #0a0f28;background:#2a3c78 url(../../_out/viewer/uiart/bg_usual_lo.png) 0 0/512px auto;image-rendering:pixelated;overflow:auto}
.am .box{display:flex;flex-direction:column;gap:6px;align-items:flex-start;min-width:0}.am .box .row{display:flex;align-items:center;gap:8px;justify-content:space-between;width:100%;flex-wrap:wrap}
.am .card{flex:none;width:auto;align-self:stretch;border-color:var(--kc);align-items:stretch;overflow:hidden}.am .card .band{display:flex;justify-content:space-between;align-items:center;gap:8px;background:color-mix(in srgb,var(--kc) 45%,#10183c);margin:-10px -12px 2px;padding:4px 12px;border-radius:3px 3px 0 0}
.am .party{display:flex;flex-direction:column;gap:3px;align-items:flex-start;min-width:0}.am .party .hteam img{background:#ffffff14;border-radius:6px}   /* a sprite that has not loaded yet is a faint plate of its own size: no jump when it arrives */
.am .card .pv{display:flex;gap:10px;align-items:center}.am .card .foot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px}
@media (prefers-reduced-motion:reduce){.am .anode.sel .ico{animation:none}}.am.rm .anode.sel .ico{animation:none}.am.rm .anode .ico{transition:none}
`;
/** The silhouette fill: black over the sprite's alpha, alpha snapped to 0 / 1 (opaque). Referenced as filter:url(#amsil). */
const SIL_DEFS = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="amsil" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/><feComponentTransfer><feFuncA type="discrete" tableValues="0 1"/></feComponentTransfer></filter></svg>';
const css = () => { if (!document.getElementById('amcss')) { const s = el('style'); s.id = 'amcss'; s.textContent = CSS; document.head.append(s); } };

/** The stage's graph + selection as plain data (also used by the Node-free checks): who is visited, open, selected. */
export function graphState(core, base, sel, G = core.runGraph(base)) {
  const vis = new Set(G.visited), opts = new Set(G.options), left = G.visited.at(-1) ?? null;
  return { G, vis, opts, left, sel, state: i => vis.has(i) ? 'done' : opts.has(i) ? 'opt' : i === G.current ? 'cur' : 'future', shown: (i, last) => vis.has(i) || i === G.current || (opts.has(i) && i !== last) };
}

/** ctx = { run (the VIEW run standing on the selected node), base (the real run), plan (battle plan of the view node or null), act, select, menu, k, say, world? }. Returns the screen root; call root.__draw() once it is attached (needs the measured size). */
export default function areaMap(ctx) {
  css();
  const { base } = ctx, core = S.core, run = ctx.run, stage = base.stage, home = !!ctx.home, area = home ? -1 : areaOfStage(stage), place = home ? core.homeOf(base) : core.placeOfStage(base, stage);   // HOME (homegraph.js): area -1, Routes 001 / 002, at the run's home place
  const league = !home && isLeagueStage(stage), gs = graphState(core, base, run.node, home ? homeGraph(base) : league ? leagueGraph(base) : undefined), { G, vis, opts, left } = gs, seg = G.nodes, last = seg.length - 1, cur0 = league || home ? G.current : run.node;
  const hidden = new Set(!home && stage === 0 ? [0] : []);   // Gym 1: its node 0 is the opening rival fight, now done at home: not drawn (the layout of the other nodes is unchanged, the lead stands at the town entrance)
  const RN = i => 'Route ' + String(routeNo(area, i)).padStart(3, '0');   // the League = ONE area: five bosses in a row (leaguegraph.js), each with its own leader
  const leaderAt = i => leaderOf(league ? 8 + i : stage), isBoss = i => !home && (league || i === last);
  const compact = innerWidth < 1100 || innerHeight < 660, k = compact ? 1 : ctx.k, pw = viewportFor(innerWidth, innerHeight).pw;
  const root = el('div', 'am' + (reduced() ? ' rm' : '')); root.insertAdjacentHTML('afterbegin', SIL_DEFS); const mapcol = el('div', 'mapcol'), panel = el('div', 'panel'); panel.style.width = pw + 'px'; root.append(mapcol, panel);
  const statusOf = i => opts.has(i) ? (i === cur0 ? 'Selected: press the button to take this route' : 'Select to take this route') : i === G.current ? 'You are here' : vis.has(i) ? 'Visited' : 'Not reached yet';
  const nameOf = i => { const n = seg[i]; return home ? KIND[kindOf(n)] : league ? ELITE_NAMES[i] : i === last ? KIND[n.type] ?? 'Gym Leader' : KIND[kindOf(n)] ?? nodeLabel(n); };

  // ---- the lead warrior's board figure (areafigure.js): stands on the last visited Route, walks the road to the confirmed Route, then the action starts (skip: click / Esc / Enter / Space; reduce motion: instant) ----
  const wid = base.army.find(u => u.warlord >= 0)?.warlord; let walk = null, busy = false;
  const confirm = n => {
    if (busy) return; const w = walk; if (!w?.tk || w.pts.length < 2) return ctx.act(n);
    busy = true; let off = () => {}; const done = () => { off(); ctx.act(n); };
    const ch = runChain([{ ms: walkMs(polylineLength(w.pts) * cam.view.s), step: t => w.step(pointAlong(w.pts, easeInOut(t))) }], { reduce: reduced(), done });   // the walk is in picture px: its time follows the on-screen length; the view follows the warrior
    if (!ch.finished) off = bindSkip(document, ch.skip);
  };

  // ---- the side card for node `id` (the selected one carries the Confirm button; other nodes preview only) ----
  const card = el('div', 'win box card');
  // PARTY PREVIEW (design choice, not ROM; routeparty.js): a Trainer / Rival fight shows the Pokémon it fields, a Wild node the Pokémon it offers, as the small unit sprites (teamPreview: stl_pokemon_b) in one row,
  // so the branches of a route can be compared. Only the current node and the open choices (their party is exact). One element per node and party, kept: hovering back and forth never reloads a sprite.
  const partyEls = new Map();
  const partyRow = (id, kd) => {
    if (home || league) return null;
    const p = routeParty(core, S.D, base, id); if (!p) return null;
    const key = id + ':' + p.species.join(','); let e = partyEls.get(key);
    if (!e) { const wild = p.kind === 'wild'; e = el('div', 'party', txt(wild ? 'Wild Pokémon here' : 'Their Pokémon', 'body', { fill: '#cfe0ff' }), teamPreview(p.species, { dir: 'row', sc: compact ? 1 : 2, fit: true, label: wild ? 'Wild Pokémon here' : 'Opposing team' })); tag(e, 'preview'); partyEls.set(key, e); }
    return e;
  };
  const showCard = id => {
    const n = seg[id], isSel = id === cur0, kd = kindOf(n), boss = isBoss(id), open = gs.shown(id, last), kc = COL[kd] ?? '#8fb0ff';
    card.style.setProperty('--kc', kc); card.replaceChildren();
    if (!open) { card.append(el('div', 'band', txt(RN(id), 'title', { fill: '#ffd86a' })), txt('Not reached yet', 'body', { fill: '#9ab' })); return; }
    card.append(el('div', 'band', tag(txt(nameOf(id), 'title'), 'kind'), tag(txt(RN(id), 'title', { fill: '#ffd86a' }), 'route-no')));
    const rows = [], battle = isBattle(n.type);   // (a battle card on a short window leaves the portrait to the map icon: the card must never clip its button)
    const pv = el('div', 'pv'), head = warlordFor(n, leaderAt(id)) >= 0 ? nodeArt(n, { px: compact ? 32 : 64, leader: boss ? leaderAt(id) : -1 }) : nodeArt(n, { px: compact ? 32 : 64 }); if (!battle || innerHeight >= 800) if (!battle || innerHeight >= 800) pv.append(head);   // a battle card on a short window leaves the portrait to the map icon (the card must never clip its button)
    if (battle) {
      // PRE-BATTLE SPLASH (design choice, not ROM): ahead of the fight the card hides everything about the enemy (count, level range, team, leader name, 'N v N' line)
      // except a Gym Leader's TYPE; the fight's splash shows the enemy's Pokémon. What stays: the arena error (debug / no battleground), the debug arena line, the objective (a rule of the arena, not of the enemy).
      const e = isSel && ctx.plan ? { rq: ctx.plan.request, exact: true, plan: ctx.plan } : enemyOf(base, id), q = e?.rq;
      if (q) {
        if (e.plan) {
          if (!e.plan.arena) rows.push(tag(txt('Next battle: ' + e.plan.error, 'body', { fill: '#ff8070' }), 'arena'));
          else if (debugOn()) rows.push(tag(txt(`Next battle: ${versusLine(e.plan.size, e.plan.arena)}`, 'body', { fill: '#9fe0a0' }), 'arena'));
          const goal = { banners: 'Claim all banners.', hold: 'Hold all banners for 5 turns.' }[e.plan.arena?.winMode]; if (goal) rows.push(tag(txt('Objective: ' + goal, 'body', { fill: '#ffd86a' }), 'goal'));
        }
        if (kd === 'gym') { const lt = leaderTypeRow(k, q.leaderType); if (lt) rows.push(tag(lt, 'leader-type')); }   // the only enemy fact shown ahead of time
        if (pv.firstChild) card.append(pv); card.append(...rows);
      } else if (pv.firstChild) card.append(pv);
    } else { card.append(pv, tag(txt(OFFER[kd] ?? '', 'body'), 'about')); }
    const party = partyRow(id, kd); if (party) card.append(party);
    const foot = el('div', 'foot');
    if (isSel) { const label = actionOf(n), w = Math.max(70, heroButtonWidth(label, 40)), bk = (compact ? [2, 1] : [3, 2, 1]).find(f => (w + 2) * f <= pw - 60) ?? 1, b = txtHeroButton(label, () => confirm(n), { frameK: bk, w }); foot.append(tag(b, 'action')); }   // bk = the largest whole factor that fits the card
    else foot.append(txt(statusOf(id), 'body', { fill: opts.has(id) ? '#9fe0a0' : '#9ab' }));
    card.append(foot);
  };

  // ---- panel: where am I + the card + the menu ----
  const top = el('div', 'win box');
  const lead = el('div', 'row', tag(txt(placeName(place), 'title'), 'area'), tag(txt(home ? 'Home' : stage < 8 ? `Gym ${stage + 1} of 8` : stageName(stage), 'body', { fill: '#ffd86a' }), 'gym-progress'));
  const army = base.army, status = el('div', 'row', tag(txt(army.length ? `Team: ${army.length} Pokémon, ${levelRange(army)}` : 'Team: none yet', 'body'), 'team'), tag(txt('Gold ' + base.money, 'body', { fill: '#ffd24a' }), 'gold'));
  const items = Object.entries(base.items ?? {}).filter(([, n]) => n > 0);
  top.append(lead, status, ...(items.length || !compact ? [tag(txt(items.length ? 'Items: ' + items.map(([id, n]) => `${itemName(id)} x${n}`).join(', ') : 'No items yet.', 'body', { fill: '#cfe0ff' }), 'items')] : []));   // (a compact window leaves out the empty-items line)
  const bar = menuBar(ctx); tag(bar, 'menu');   // compact windows step the text down to small x1; the buttons keep their size
  panel.append(top, card, bar, ...(ctx.extras ?? []));

  // ---- the map layer (needs the measured size) ----
  // PINNED PICTURE + CAMERA (arealayout.js pinNodes / view maths, mapcam.js): the nodes sit at their picture coordinates on the painted road (arearoads.js); only the view moves (pan, zoom, follow). The picture always covers the map.
  const layer = el('div'); layer.style.cssText = 'position:absolute;inset:0'; mapcol.append(layer);
  const cam = mapCamera({ mapcol, key: `area:${base.seed}:${home ? 'h' : stage}:${place}`, pic: [PIC_W, PIC_H], onChange: () => apply() });
  const pins = pinNodes({ nodes: seg.map(n => ({ id: n.id, rank: n.rank, lane: n.lane ?? 0, next: n.next })), ranks: G.ranks, road: AREA_ROAD[place] || ROAD_DEFAULT });   // picture px, the same on every screen
  const px = compact ? 32 : 64, SAG = 4;   // the road's sag, in picture px
  const clearOf = pt => Math.min(...G.edges.filter(([a, b]) => pins[a] && pins[b]).map(([a, b]) => distToPolyline([pins[a], pins[b]], pt)), ...pins.map(q => Math.hypot(q[0] - pt[0], q[1] - pt[1])));   // distance to the path, picture px
  const plateOf = new Map();   // node id -> { w, h } CSS px of its label plate, MEASURED from the mapLabel text (text.js mapPlateSize): the collision rects and the camera reach come from it, never from a constant
  const rectsOf = v => pins.map((q, i) => { const x = q[0] * v.s + v.ox, y = q[1] * v.s + v.oy, pl = plateOf.get(i), hw = Math.max(px, pl?.w ?? 0) / 2; return [x - hw - 8, y - 0.5 * px - 14, x + hw + 8, y + 0.5 * px + (pl ? 2 + pl.h : 2) + 13]; });   // icon + tick above + the measured label plate below, screen px
  let apply = () => {}, decorGen = 0;
  const draw = () => {
    const mw = mapcol.clientWidth, mh = mapcol.clientHeight; if (!mw || !mh) return;
    layer.replaceChildren(); plateOf.clear(); const shown = [...seg.keys()].filter(i => !hidden.has(i)), from = figureNode(G);
    const bg = el('div', 'mapimg'); bg.style.cssText = `background-image:url(${pictureUrl(place)})`;
    const probe = new Image(); probe.onerror = () => { bg.remove(); const f = el('div', 'nopic'); layer.prepend(f); const note = el('div', 'picnote', txt('Rebuild your data pack to see the map picture.', 'body', { fill: '#ffd24a' })); layer.append(note); }; probe.src = pictureUrl(place);
    layer.append(bg);
    // the town's own buildings that no Route stands for: ROM spots, grey 'unavailable' look, not clickable (castletown.js)
    let dec = null; const drawTag = ++decorGen; decorLayer(place, new Set(shown.map(i => facilityOf(seg[i])).filter(n => n != null)), { road: AREA_ROAD[place] || ROAD_DEFAULT, paths: G.edges.filter(([a, b]) => pins[a] && pins[b]).map(([a, b]) => [pins[a], pins[b]]), pts: shown.map(i => pins[i]), seed: base.seed }).then(d => { if (d && drawTag === decorGen && bg.isConnected) { bg.after(d.layer); dec = d; d.place(cam.view, px, clearOf, rectsOf); } });
    const gl = el('div'); gl.style.cssText = 'position:absolute;inset:0'; tag(gl, 'graph');
    // ROADS (design choice, not ROM; maplayers.js): pixel cells on the picture's own pixel grid, drawn on ONE canvas at whole device pixels (no smoothing) below the buildings (LAYERS.roads < LAYERS.nodes), so a road ends under a building and the building covers it.
    const rc = document.createElement('canvas'); rc.className = 'roads'; layer.append(rc); const rcol = roadColourOfRegion(base.seed, place, home ? 0 : stage + 1), far = i => !vis.has(i) && !opts.has(i) && i !== G.current && !isBoss(i);
    const rds = [];   // [cells, state, style] back to front: base (far edges dimmer, solid), then walked (gold), then the open choices (green)
    const cellsOf = (a, b) => roadCells(pins[a], pins[b], SAG), colOf = () => rcol;   // ONE colour per REGION (maplayers.js roadColourOfRegion: the region's position in the run; home = 0 = khaki)
    for (const [a, b] of G.edges) if (pins[a] && pins[b] && !hidden.has(a) && !hidden.has(b)) rds.push([cellsOf(a, b), far(b) ? 'far' : 'base', colOf(a, b)]);
    for (const [a, b] of G.edges) { if (!pins[a] || !pins[b]) continue; if (vis.has(a) && (vis.has(b) || (b === G.current && !opts.size))) rds.push([cellsOf(a, b), 'walk', colOf(a, b)]); else if (a === left && opts.has(b)) rds.push([cellsOf(a, b), 'go', colOf(a, b)]); }   // brighter = walked, green = the choices open now (never gold towards the engine's default while a choice is open)
    const paintRoads = v => {
      const dpr = Math.max(1, devicePixelRatio || 1); rc.width = Math.round(mw * dpr); rc.height = Math.round(mh * dpr); rc.style.width = mw + 'px'; rc.style.height = mh + 'px';
      const g = rc.getContext('2d'); g.imageSmoothingEnabled = false; g.scale(dpr, dpr);
      paintRoadList(g, rds, v, dpr);
    };
    const els = new Map();
    shown.sort((a, b) => pins[a][1] - pins[b][1]).forEach(i => {
      const n = seg[i], st = gs.state(i), sh = gs.shown(i, last), b = el('button', `anode ${st}` + (i === run.node && opts.has(i) ? ' sel' : '')); b.type = 'button'; b.dataset.id = i; b.dataset.state = st; b.style.setProperty('--ih', px + 'px'); els.set(i, b);   // --ih: the icon is centred ON the node's pin, so the road end lies under the building

      b.setAttribute('aria-label', `${RN(i)}, ${sh ? nameOf(i) : 'Not reached yet'}, ${statusOf(i)}`); if (opts.has(i)) b.setAttribute('aria-pressed', String(i === run.node));
      const ic = el('div', 'ico'); if (sh) { ic.append(nodeArt(n, { px, leader: isBoss(i) ? leaderAt(i) : -1 })); b.dataset.kind = kindOf(n); }
      else { const sl = el('div', 'sil'); sl.style.cssText = `width:${px}px;height:${px}px;display:flex`; sl.append(nodeArt(n, { px, leader: isBoss(i) ? leaderAt(i) : -1 })); ic.append(sl); }   // not reached: a flat, FULLY OPAQUE dark silhouette of the Route's OWN sprite (SVG filter #amsil: solid colour over the sprite's alpha mask, alpha thresholded to 0 / 1 so no edge pixel lets the road show; the sprite's pixels are never changed); the Gym leader's node is the same rule
      if (st === 'done') ic.append(el('span', 'tick')); if (i === left) b.append(el('span', 'here'));
      b.append(ic); if ((sh || league) && (st !== 'future' || isBoss(i))) { const lit = i === run.node && opts.has(i); b.append(el('div', 'plate', txtMap(nameOf(i), { fill: lit ? '#3a2a14' : '#fff', halo: lit ? '#fff3c0' : '#303030' }))); plateOf.set(i, mapPlateSize(nameOf(i))); }   // role mapLabel: the plate is sized from the measured label, the collision rects below from the same measure
      b.onclick = () => { if (opts.has(i)) ctx.select(i); else showCard(i); };   // free preview: any node shows its card; an open choice is SELECTED (redraw), only the Confirm button commits
      const tip = !sh && isBoss(i) && stage < 8 && stopRevealed(stage, Math.min(base.stage, 8)) ? core.stageLeader(S.D, base.seed, stage).type : null;   // a greyed Gym leader of THIS stop: its type shows as a Tip (the fog rule: only the next stop's type; this area is it)
      const tipText = tip != null ? 'Type: ' + TYPE_NAMES[tip] : null;
      b.onpointerenter = e => { if (e.pointerType === 'mouse') { showCard(i); if (tipText) Tip.note(b, tipText); } }; b.onpointerleave = () => { showCard(cur0); if (tipText) Tip.leave(); }; b.onfocus = () => { showCard(i); cam.reveal(pins[i]); if (tipText) Tip.note(b, tipText); }; b.onblur = () => { showCard(cur0); if (tipText) Tip.leave(); };
      if (tipText) { b.setAttribute('aria-description', tipText); longPress(b, () => Tip.note(b, tipText, { pin: true })); }   // touch: long-press (labs/shared/longpress.js)
      b.onkeydown = e => {   // arrows move to the nearest node in that direction (Enter / Space = the button's own click)
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const [x, y] = pins[i];
        let best = -1, bs = Infinity; pins.forEach((q, j) => { if (j === i || hidden.has(j)) return; const dx = q[0] - x, dy = q[1] - y, along = dx * d[0] + dy * d[1]; if (along <= 0) return; const s = Math.hypot(dx, dy) + Math.abs(dx * d[1] + dy * d[0]) * 0.5; if (s < bs) { bs = s; best = j; } });
        if (best >= 0) gl.querySelector(`.anode[data-id="${best}"]`)?.focus({ preventScroll: true });
      };
      gl.append(b);
    });
    // the lead's board figure: stands beside the node it is on; the walk is a picture-space polyline (the same cubics the roads are drawn with)
    walk = null; let tkPic = pins[from];
    const tk = wid !== undefined && pins[from] ? el('div', 'token') : null; if (tk) { tk.append(figure(wid, 1)); gl.append(tk); walk = { tk, pts: walkPath(G, pins, from, cur0, SAG), pic: tkPic }; }
    layer.append(gl);
    if (ctx.world) { const bk = el('button', 'back'); bk.type = 'button'; bk.setAttribute('aria-label', 'Back to the world map'); gameTip(bk, 'World map'); bk.append(worldIcon(38)); bk.onclick = () => ctx.world(); layer.append(bk); }
    // ---- view: placement of everything from the camera (picture -> screen), called on every pan / zoom / walk step ----
    apply = () => {
      const v = cam.view, S2 = p => toScreen(v, p);
      dec?.place(v, px, clearOf, rectsOf);
      bg.style.cssText += `;left:${v.ox}px;top:${v.oy}px;width:${PIC_W * v.s}px;height:${PIC_H * v.s}px`;
      paintRoads(v);
      for (const [i, b] of els) { const [x, y] = S2(pins[i]); b.style.left = x + 'px'; b.style.top = y + 'px'; }
      applyLabelPlacement(mapcol, els, i => i === run.node && opts.has(i) ? 0 : opts.has(i) || i === G.current ? 1 : 2);   // labelplace.js: a plate that would cover a neighbour's plate or icon takes the next free slot (above / right / left), never leaves the view sideways
      if (tk) { const c = S2(walk?.cur ?? tkPic), fa = figureAnchor(c, px, mw); tk.style.display = c[0] < 0 || c[0] > mw || c[1] < 0 || c[1] > mh ? 'none' : ''; tk.style.left = fa[0] + 'px'; tk.style.top = fa[1] + 'px'; }   // off the view: hidden (its node has an edge marker), never stuck to the edge
    };
    const focusPt = pins[from] ?? pins[0], nearIds = [...opts].filter(i => !hidden.has(i)), nearPts = nearIds.length ? nearIds.map(i => pins[i]) : (G.edges.filter(([a]) => a === from).map(([, b]) => pins[b]));
    cam.frame({ w: mw, h: mh, pts: shown.map(i => pins[i]), reach: nodeReach(px, { w: Math.max(0, ...[...plateOf.values()].map(p => p.w)), h: Math.max(0, ...[...plateOf.values()].map(p => p.h)) }), focus: focusPt, near: nearPts, items: shown.map(i => ({ id: i, pt: pins[i], label: `${RN(i)}, ${gs.shown(i, last) ? nameOf(i) : 'not reached yet'}`, color: COL[kindOf(seg[i])] ?? '#8fb0ff' })) });
    apply();
    if (walk) { const w = walk; w.cur = tkPic; w.step = pt => { w.cur = pt; cam.follow(pt); apply(); }; }
    if (ctx.focusId !== undefined) requestAnimationFrame(() => { const f = gl.querySelector(`.anode[data-id="${ctx.focusId}"]`); if (f?.isConnected && S.routeFocus === ctx.focusId) { f.focus({ preventScroll: true }); S.routeFocus = undefined; } });   // keep keyboard focus on the node just selected after the redraw
  };
  showCard(cur0);
  root.__draw = draw; root.__resize = () => draw();
  let rt; const ro = new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { if (!root.isConnected) return ro.disconnect(); draw(); }, 80); }); ro.observe(mapcol);
  return root;
}
