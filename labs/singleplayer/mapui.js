// MAP LAB components: shared widgets the three layout variants compose. DS look only: ROM font text (t), DS panels (.win), DS cell buttons (domButton.js), ROM art.
// Words: players see "Routes", never "nodes". Route number = (stage 1..13) * 100 + index 1..n, the stage's boss is the last Route (101..104, ..., 1301..1303).
import { el, t, S, typeBadges, TYPE_NAMES, unitName } from './main.js';
import { leagueNodes, ELITE_NAMES } from './leaguegraph.js';
import { inHome } from './worldgate.js';
export { leagueNodes };   // the League as one area: five boss nodes (step 8)
import { nodeArt, warlordFor } from './nodeart.js';
import { stageName, nodeLabel, isBattle, warriorName, itemName } from './flow.js';
import { planBattle, versusLine } from './squad.js';
import { debugOn } from '../shared/debugmode.js';
import { backdropForRun } from './backdrops.js';
import { dsButton, dsHeroButton, buttonWidth, heroButtonWidth } from '../shared/dsui/domButton.js';
import { txt, txtMap, txtButton } from '../shared/text.js';
import { levelRange, difficultyLabel } from './levels.js';
import { badgeCanvas } from '../shared/badgeart.js';
import { settingsPanel } from '../shared/settingspanel.js';

// AREAS (lab presentation, the engine still has 13 stages): areas 0..7 = the 8 Gym towns (engine stages 0..7), area 8 = ONE Elite stage of five battles in a row (engine stages 8..12: Elite 1..4, Champion;
// their shop Routes are not shown here). Area name = the kingdom (city) of the leader: kingdom index = the leader's first type id, names from Kuni.dat (decoded Kuni.json), the
// Elite stage takes the champion's. Both are PROPOSED (type order of the 17 kingdoms matches the 17 type ids; the leader -> home kingdom link is not read from the ROM [?]).
export const ELITE_AREA = 8;
let CITIES = null;
export async function loadCities() { if (!CITIES) CITIES = (await (await fetch('../../_out/data/decoded/Kuni.json', { cache: 'no-store' })).json()).map(k => k.name); return CITIES; }
/** The warlord record that leads engine stage `stage` of THIS run: the type leader drawn for the seed (core stageLeader; Elite = rank II record), the old fixed lineup without a roster. */
export const leaderOf = stage => S.core.stageLeader(S.D, S.run.seed, stage).warlord;
/** The badge of engine stage `stage` (0..7 Gym, 8..11 Elite, 12 Champion) at whole-number scale k (40 px per step): the place's ROM castle on a medal in the leader's type colour (labs/shared/badgeart.js, user pick 2026-11-29).
 *  Returns an element; without the built art it falls back to the leader's head icon. */
export function badgeOf(stage, k = 1) {
  const l = S.core.stageLeader(S.D, S.run.seed, stage), kind = stage >= 12 ? 'champ' : stage >= 8 ? 'elite' : 'gym';
  if (S.badgeArt) return badgeCanvas(S.badgeArt, { kind, type: kind === 'champ' ? null : l.type, castle: S.core.placeOfStage(S.run, stage) }, k, kind === 'champ' ? 'League cleared' : `Gym ${stage + 1} cleared`);
  const d = el('span'); d.innerHTML = S.book.badge(l.warlord, 40 * k); return d;
}
export const areaOfStage = stage => Math.min(stage, ELITE_AREA);
/** Kingdom index of an area: first type id of its (last) boss. */
export const kingdomOf = area => S.warlordRows[leaderOf(area === ELITE_AREA ? 12 : area)].type_ids[0];
/** Name of a PLACE (Kuni.json index; a place has a name and scenery only, no type: Q1). Places come from core.placeOfStage(run, stage), never from a leader's type. */
export const placeName = place => CITIES?.[place] ?? '???';
export const cityName = area => CITIES?.[kingdomOf(area)] ?? '???';
export const routeNo = (area, idx) => (area + 1) * 100 + idx + 1;
/** [{no, idx, node, state: 'done' | 'cur' | 'future', boss, stage, leader}] of the run's current area (the Elite area lists its five bosses: the engine's Elite 1..4 and Champion stages hold only their boss). */
export function routesOf(run) {
  const area = areaOfStage(run.stage);
  if (area === ELITE_AREA) return ELITE_NAMES.map((name, i) => ({ no: routeNo(area, i), idx: i, node: leagueNodes(run)[i], state: 8 + i < run.stage ? 'done' : 8 + i === run.stage ? 'cur' : 'future', boss: true, stage: 8 + i, leader: leaderOf(8 + i), name }));
  return run.nodes[run.stage].map((node, idx, a) => ({ no: routeNo(area, idx), idx, node, state: run.trail?.[run.stage]?.includes(idx) ? 'done' : idx === run.node ? 'cur' : 'future', boss: idx === a.length - 1, stage: run.stage, leader: idx === a.length - 1 ? leaderOf(run.stage) : -1 }));
}
export const routeName = r => r.name ?? (r.boss ? 'Gym Leader' : nodeLabel(r.node));
const ACTION = { trainer: 'Battle', gym: 'Battle', elite: 'Battle', champion: 'Battle', wild: 'Search', shop: 'Enter', event: 'Investigate', tutor: 'Enter', relearner: 'Enter' };
export const actionOf = node => node.rival !== undefined ? 'Battle' : node.type === 'starter' ? 'Choose' : ACTION[node.type];
/** Portrait scale on the hero tile: 2.25 = a taller window than the whole-number 2x (336 px) at the price of a slightly uneven pixel grid (every 4th source pixel is 3 px, not 2). Set 2 for the exact integer look. */
export const HERO_PORTRAIT_SCALE = 2.25;
export const ink = (s, { fill, role = 'body', maxLines } = {}) => t(s, { role, ...(fill ? { fill } : {}), ...(maxLines > 1 ? { maxLines, align: 'left' } : {}) });   // body-role text (TEXT STANDARD M4); `k` / `small` options of old callers are gone

/** Silhouette of a boss: the stored portrait through a CSS filter (nothing is written to the art). */
/** TYPE LEADERS: the badge row of a boss's type ('Type: [badge]': the badge names the type, shown once, QA F3), 'Mixed team' for the Champion. Only called where the leader is already revealed (arrival at the area). */
export function leaderTypeRow(type) {
  if (type === undefined) return null;
  const row = el('div', 'line'); row.append(txt('Type:', 'label', { fill: '#7fe0ff' }), ...(type === null ? [txt('Mixed team', 'body', { fill: '#7fe0ff' })] : [typeBadges([type])])); return row;
}
/** Flat dark silhouette of a node's OWN building sprite (CSS brightness(0) over its alpha; pixels untouched). Used for unreached nodes, bosses included (no warrior art on map nodes). */
export function nodeSilhouette(node, px) { const d = el('div', 'sil'); d.style.cssText = `width:${px}px;height:${px}px;display:flex;filter:brightness(0);opacity:.85`; d.append(nodeArt(node, { px })); return d; }
export function silhouette(wid, px) { const d = el('div', 'sil'); d.style.cssText = `width:${px}px;height:${px}px;filter:brightness(0);opacity:.85`; d.innerHTML = wid >= 0 ? S.book.portrait(wid, px, px) : ''; return d; }

/** Constant menu bar: entries = [{ id, label, run(ctx), hidden?(ctx) }] (an array so entries can be added); the DS cell buttons come from domButton.js. */
export const MENU = [
  { id: 'army', label: 'Team', run: c => c.open('Team', armyBody) },
  { id: 'items', label: 'Items', run: c => c.open('Items', itemsBody) },
  { id: 'info', label: 'Run info', run: c => c.open('Run info', infoBody) },
  { id: 'settings', label: 'Settings', run: c => c.open('Settings', settingsBody) },
  { id: 'report', label: 'Report a bug', run: c => import('./bugreport.js').then(m => m.openBugReport(c)) },   // prefilled GitHub issue (labs/shared/bugreport.js)
  { id: 'debug', label: 'Debug', run: c => c.open('Debug', () => el('div', '', txt('Debug tools stay here (hidden unless debug mode is on).', 'body'))), hidden: () => !debugOn() },
];
export function menuBar(ctx, { w = null, vertical = false } = {}) {
  const k = ctx.k, items = (ctx.menu ?? MENU).filter(m => !m.hidden?.(ctx)), W = w ?? Math.max(...items.map(m => buttonWidth(m.label)));
  return el('div', 'menubar' + (vertical ? ' v' : ''), ...items.map(m => dsButton(m.label, () => m.run(ctx), { k, w: W })));
}
const armyBody = c => el('div', 'stack', ...c.run.army.map(u => txt(c.run.levels ? `${unitName(u)}   Level ${u.level}` : `${unitName(u)}   Link ${u.link}`, 'body')), txt('(mock: the real screen opens the Team page)', 'body', { fill: '#9ab' }));
const itemsBody = c => { const e = Object.entries(c.run.items); return el('div', 'stack', ...(e.length ? e.map(([id, n]) => txt(`${itemName(id)} x${n}`, 'body')) : [txt('No items yet.', 'body')])); };
const infoBody = c => el('div', 'stack', txt(inHome(c.run) ? `${placeName(S.core.homeOf(c.run))}   Home` : `${placeName(S.core.placeOfStage(c.run, c.run.stage))}   Route ${routesOf(c.run).find(r => r.state === 'cur').no}`, 'body'), txt(`Gold ${c.run.money}`, 'body', { fill: '#ffd24a' }), txt(`Seed ${c.run.seed}   Battles won ${c.run.battles}`, 'body'), ...(c.run.levels ? [txt(`Difficulty: ${difficultyLabel(c.run.difficulty)}`, 'body')] : []), ...(c.run.debug ? [txt('Debug-modified run', 'body', { fill: '#ff9a4a' })] : []));
const settingsBody = c => { const b = txtButton('Abandon run', () => c.abandon ? c.abandon() : c.say('mock: would ask to abandon the run'), { frameK: c.k, w: buttonWidth('Abandon run') }); const sp = settingsPanel({ ink, dsButton, buttonWidth, el, k: c.k, viewReport: () => import('./telemetry.js').then(m => m.openViewer(c.k)) });   // (the panel's k is its FRAME scale)
  return el('div', 'stack', sp, b, debugOn() ? txt('Debug is ON', 'body', { fill: '#ffd24a' }) : null); };

/** The kingdom's castle sprite of the strategy map (tools/castles.py: icon_castle cell 0, whole castle, native 22..30 x 25..38) at a whole factor; `dark` = the silhouette (CSS filter, the stored image is untouched). */
function castleImg(area, px, dark) {
  const sc = Math.max(1, Math.round(px / 32)), w = el('div'), i = el('img'); w.style.cssText = `width:${30 * sc}px;display:flex;align-items:center;justify-content:center`;   // height = the sprite's own height (no head room above short castles)
  const n = String(dark ? 0 : kingdomOf(area)).padStart(2, '0'); i.src = `${S.DATA}castles/${n}.png`; i.alt = ''; i.onload = () => { i.style.width = i.naturalWidth * sc + 'px'; i.style.height = i.naturalHeight * sc + 'px'; };
  i.style.cssText = `image-rendering:pixelated;display:block;${dark ? 'filter:brightness(0);opacity:.85' : ''}`; w.append(i); return w;
}
/** One area box of the progression rail: the city's castle sprite + name; before it is reached the castle is a silhouette and the name is '???'. */
export function areaBox(ctx, area, { px = 64 } = {}) {
  const { run, k } = ctx, cur = areaOfStage(run.stage), revealed = ctx.revealAll || area <= cur;
  const b = el('div', 'sbox ' + (area < cur ? 'done' : area === cur ? 'cur' : 'future')), f = el('div', 'face'); f.append(castleImg(area, px, !revealed));
  const txt = el('div', 'stack'); txt.append(txt(revealed ? cityName(area) : '???', 'body', { fill: revealed ? '#ffffff' : '#9aa7cc' })); if (area === ELITE_AREA && revealed) txt.append(txt('Elite Four', 'body', { fill: '#ffd86a' }));
  b.append(f, txt); b.setAttribute('aria-label', revealed ? cityName(area) : 'Not reached yet'); if (!revealed) b.append(el('span', 'q', txt('?', 'body', { fill: '#c8d0ee' }))); return b;
}
export const progressionStrip = (ctx, o = {}) => el('div', 'prog' + (o.compact ? ' compact' : ''), ...Array.from({ length: 9 }, (_, a) => areaBox(ctx, a, o)));

/** A route slot: revealed (done / current) shows art + number + name; a future slot shows its number and '?' only (the boss slot a silhouette). */
export function routeSlot(ctx, r, { px = 40, label = true } = {}) {
  const { k } = ctx, d = el('div', 'rslot ' + r.state + (r.boss ? ' boss' : ''));
  if (r.state === 'future') d.append(r.boss ? nodeSilhouette(r.node, px) : el('div', 'qbox', txt('?', 'body', { fill: '#9aa7cc' })));
  else d.append(nodeArt(r.node, { px, leader: r.leader }));
  d.append(txt('Route ' + r.no, 'body', { fill: r.state === 'cur' ? '#ffd24a' : '#fff' }));
  if (label) d.append(txt(r.state === 'future' ? '?' : routeName(r), 'body', { fill: r.state === 'done' ? '#9ab' : '#fff' }));
  if (r.state === 'done') d.append(el('span', 'tick'));   // a CSS-drawn check mark (mapui.css), not a glyph
  return d;
}

/** HERO TILE: the current Route's key graphic at a big size over the stage's event backdrop, number + name, enemy / army level ranges, primary action. */
export function heroTile(ctx, { art = 128, wide = false } = {}) {
  let team = null;
  const { run, k } = ctx, r = routesOf(run).find(x => x.state === 'cur'), node = r.node, battle = isBattle(node.type), bd = backdropForRun(S.core, S.D, run);
  const tile = el('div', 'hero' + (wide ? ' wide' : '')); if (bd != null) tile.style.setProperty('--bd', `url(../../_out/stills/stills/stl_event_bg/${String(bd).padStart(3, '0')}.png)`);
  const leader = r.leader, isPortrait = warlordFor(node, leader) >= 0, sc = isPortrait ? (ctx.ps ?? (art >= 352 ? HERO_PORTRAIT_SCALE : 1)) : 1, px = isPortrait ? Math.round(176 * sc) : Math.round(art * 0.75 / 32) * 32, ph = isPortrait ? Math.round(168 * sc) : px, stage = el('div', 'hstage', nodeArt(node, { px, h: ph, leader, frac: isPortrait && sc !== Math.floor(sc) }));   // portraits step at 176 x 168 multiples; stills (32 px objects) take a whole-factor size stage.firstChild.classList.add('hart');
  const info = el('div', 'hinfo win', el('div', 'htitle', txt('Route ' + r.no, 'title', { fill: '#ffd86a' }), txt(r.node.rival !== undefined ? 'Rival Battle' : routeName(r), 'title')));
  if (battle) {
    let plan = null; try { plan = planBattle(run); } catch { /* planning needs a full engine run; the mock always has one */ }
    if (plan) {
      team = plan.request.enemy.map(e => e.species);
      const rq = plan.request;
      if (!ctx.real) info.append(txt(`Enemy: ${rq.enemy.length} Pokémon, ${levelRange(rq.enemy)}`, 'body', { fill: '#ffb0a0' }));   // Map Lab mock only: the real screen hides the enemy until the pre-battle splash
      info.append(txt(`Yours: ${run.army.length} Pokémon, ${levelRange(run.army)}`, 'body', { fill: '#9fe0a0' }));   // LEVELS (beta): levels instead of Strength
      if (ctx.real) {   // the real screen also shows where and what for (engine plan: squad size, arena, objective ROM goal text 38 / 39 of Map.dat winA)
        if (!plan.arena) info.append(txt('Next battle: ' + plan.error, 'body', { fill: '#ff8070' })); else if (debugOn()) info.append(txt(`Next battle: ${versusLine(plan.size, plan.arena)}`, 'body', { fill: '#9fe0a0' }));
        const goal = { banners: 'Claim all banners.', hold: 'Hold all banners for 5 turns.' }[plan.arena?.winMode]; if (goal) info.append(txt('Objective: ' + goal, 'body', { fill: '#ffd86a' }));
        if (r.boss && node.type === 'gym') info.append(...[leaderTypeRow(rq.leaderType)].filter(Boolean));   // only the Gym Leader's type
      }
    }
  } else info.append(txt({ wild: 'A wild Pokémon waits in the grass.', shop: 'A merchant has set up here.', event: 'Something is going on here.', tutor: 'A teacher sells lessons in new moves.', relearner: 'Here a Pokémon can be taught a move it once knew.' }[node.type] ?? '', 'body'));
  // layout: the art stands on the tile's bottom edge (a bust seen from the waist up in a window, not floating); the info panel and the action button sit beside it
  const portrait = warlordFor(node, leader) >= 0; stage.classList.toggle('stand', portrait);
  if (portrait) { tile.classList.add('portrait'); if (ctx.tight) { tile.classList.add('tight'); tile.style.setProperty('--ov', ctx.tight + 'px'); } tile.style.height = ph + 6 + 'px'; }   // the tile is exactly as tall as the portrait: its top edge hides the art's cut-off top, its bottom edge the waist
  const tsc = ctx.tsc ?? Math.max(Math.floor(k * 1.5), sc > 1 ? 3 : 2);   // team sprites in whole factors that grow with the UI scale k (k 2 -> 3x, k 3 -> 4x; at least 3x beside the 2.25x portrait): the 32 px frame is mostly empty, so 1.5 k keeps the Pokemon as large as the text beside it
  const mode = team && ctx.team;   // MOCK-UP options (Map Lab 'Team preview'): 'panel' = a row inside the info panel, 'column' = a column between portrait and panel, 'stand' = a row standing on the tile's bottom edge beside the character
  if (mode === 'panel') info.append(teamPreview(team, { dir: 'row', sc: tsc, fit: true }));
  if (mode === 'stand') stage.append(teamPreview(team, { dir: 'row', sc: tsc }));   // stands on the bottom edge right beside the character; takes no layout width (out of flow)
  tile.append(stage);
  if (mode === 'column') tile.append(teamPreview(team, { dir: 'col', sc: tsc }));
  
  const side = el('div', 'hside', info, actionButton(ctx, node)); tile.append(side);
  if (portrait) {   // FIT: the tile is at least portrait-tall; when the text + team row + button need more, the portrait grows (any scale) with the tile, so nothing is ever clipped and the top edge still hides the cut
    let cur = ph; const fit = tile.__fit = () => { const need = Math.max(ph, Math.ceil(side.scrollHeight));   // tile.__fit: map.js fitMap runs it synchronously while it tries window sizes
      if (Math.abs(need - cur) < 2 || !stage.isConnected) return; cur = need; tile.style.height = need + 6 + 'px';
      stage.replaceChildren(nodeArt(node, { px: Math.round(need * 176 / 168), h: need, leader, frac: true })); stage.firstChild.classList.add('hart'); };
    new ResizeObserver(fit).observe(side); new ResizeObserver(fit).observe(info);
  }
  return tile;
}
/** MOCK-UP: the opposing team as the small sprites stl_pokemon_b (32 x 32, whole: the s / m sets cut some of the art). `dir` 'row' | 'col'; sc = whole factor. Real run: off (ctx.team unset). */
export function teamPreview(species, { dir = 'row', sc = 2, fit = false, label = 'Opposing team' } = {}) {
  const d = el('div', 'hteam ' + dir); d.setAttribute('role', 'img'); d.setAttribute('aria-label', label + ': ' + species.map(i => S.D.species[i]?.name).join(', '));
  for (const sp of species) { const i = el('img'); i.src = `${S.DATA}stills/stl_pokemon_b/${String((S.index[sp]?.index ?? 1) - 1).padStart(3, '0')}.png`; i.alt = ''; i.width = i.height = 32 * sc; i.style.imageRendering = 'pixelated'; d.append(i); }
  if (fit) {   // FIT (design choice, not ROM): the row is out of the panel's intrinsic width (CSS .hteam.fit) and takes the largest WHOLE sprite factor <= sc that fits all of them at the 8 px overlap, so six always fit at any UI scale / window size
    const OV = 8, apply = () => {
      const p = d.parentElement; if (!p) return; const cs = getComputedStyle(p), avail = Math.floor(p.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), n = species.length; if (!avail) return; const fits = (f, c) => c * 32 * f - (c - 1) * OV <= avail;
      let f = sc, rows = 1; for (; f > 1; f--) { if (fits(f, n)) break; if (n > 1 && fits(f, Math.ceil(n / 2))) { rows = 2; break; } }   // largest whole factor that fits in one row, else in two balanced rows
      const first = rows === 2 ? Math.ceil(n / 2) : n; d.querySelector('.brk')?.remove(); d.style.flexWrap = rows === 2 ? 'wrap' : 'nowrap';
      [...d.querySelectorAll('img')].forEach((i, x) => { i.width = i.height = 32 * f; i.style.marginLeft = x === 0 || x === first ? '0' : -OV + 'px'; });
      if (rows === 2) { const br = el('span', 'brk'); br.style.cssText = 'flex-basis:100%;height:0'; d.children[first - 1].after(br); }
    };
    d.classList.add('fit'); setTimeout(() => { apply(); if (d.parentElement) new ResizeObserver(apply).observe(d.parentElement); }, 0);   // (not rAF: it stalls in a backgrounded tab)
  }
  return d;
}
/** The big fun action button (hero style) for the current Route. */
export const actionButton = (ctx, node, { k = ctx.btn ?? ctx.k * 2 } = {}) => { const label = actionOf(node), w = Math.max(70, heroButtonWidth(label, 40)); return dsHeroButton(label, () => ctx.act ? ctx.act(node) : ctx.say(`mock: would ${label.toLowerCase()} now (Route ${routesOf(ctx.run).find(r => r.state === 'cur').no})`), { k, w }); };
export const header = ctx => el('div', 'win line hdrrow', txt(cityName(areaOfStage(ctx.run.stage)), 'title'), txt('Route ' + routesOf(ctx.run).find(r => r.state === 'cur').no, 'body', { fill: '#ffd86a' }), el('span', 'sp'), txt('Gold ' + ctx.run.money, 'body', { fill: '#ffd24a' }));

/** Modal DS panel over the screen (Team / Items / Run info / Settings / Debug): ctx.open(title, body(ctx)). */
export function openPanel(ctx, title, body) {
  const ov = el('div', 'overlay'), w = el('div', 'win stack', txt(title, 'title'), body(ctx), txtButton('Close', () => ov.remove(), { frameK: ctx.k })); ov.onclick = e => { if (e.target === ov) ov.remove(); }; ov.append(w); document.body.append(ov); return ov;
}

// ---------------------------------------------------------------- ROUTE GRAPH: the stage as a fork-and-merge graph, ranks = columns, lanes = rows
/** A stage the player can choose a path in (some node has several successors). Chain stages keep the flat Route slots. */
export const isForked = run => run.nodes[run.stage].some(n => (n.next?.length ?? 0) > 1);
const KIND = { trainer: 'Battle', rival: 'Rival', wild: 'Wild', shop: 'Shop', event: 'Event', camp: 'Camp', gamecorner: 'Game Corner', tutor: 'Tutor', relearner: 'Relearn', gym: 'Leader', elite: 'Elite', champion: 'Champ' };
const OFFER = { trainer: 'A trainer battle. Win to gain experience and gold.', rival: 'Your rival waits here for a battle.', wild: 'A wild Pokémon waits in the grass: you may recruit it.', shop: 'A merchant sells items.', event: 'Something is going on here: an item or a choice.', camp: 'A warrior camp: pick one of three warriors to join you.', gamecorner: 'Game Corner: double your gold or lose it, up to 3 rounds. You may walk away at any time.', tutor: 'A teacher sells lessons in new moves.', relearner: 'Here a Pokémon can be taught a move it once knew.', gym: 'The Gym Leader. Win to move on to the next Gym.', elite: 'An Elite Four member.', champion: 'The Champion.' };
const kindOf = n => n.rival !== undefined ? 'rival' : n.camp ? 'camp' : n.gc ? 'gamecorner' : n.type;
/** Enemy preview of ANY battle node: the engine's battleRequest on a copy of the run standing on that node with the trail of the shortest path to it (exact for the current node and the choices; ahead of the fork it is an estimate: the level follows your team at the time). */
export function enemyOf(run, id) {
  const c = S.core, lg = run.stage >= 8, st = lg ? 8 + id : run.stage, seg = run.nodes[st], exact = lg ? st === run.stage : id === run.node || !!run.options?.includes(id);
  try {
    const trail = run.trail.slice(), node = lg ? seg.length - 1 : id; if (!exact) trail[st] = (c.pathTo(seg, node) ?? [0]).slice(0, -1);   // the League's id = boss index 0..4 = engine stage 8 + id
    return { rq: c.battleRequest({ ...run, stage: st, node: lg ? (exact ? run.node : node) : id, trail, pending: null }, S.D), exact };
  } catch { return null; }
}
/** The whole stage graph as a DS panel: nodes (art + kind), edges, an info panel (hover / focus / click a node). Reachable choices are buttons; picking one calls ctx.choose(id). */
export function stageGraph(ctx) {
  const { run, k } = ctx, G = S.core.runGraph(run), seg = G.nodes, vis = new Set(G.visited), opts = new Set(G.options), area = areaOfStage(run.stage);
  const compact = !!ctx.compact, NW = compact ? 44 : 56, NH = compact ? 44 : 58, GY = compact ? 6 : 10, lanes = Math.max(...seg.map(n => (n.lane ?? 0) + 1)), ranks = G.ranks;
  const wrap = el('div', 'win sgraph'), view = el('div', 'gview'), info = el('div', 'ginfo');
  const avail = ctx.gw ?? 560, GX = Math.max(14, Math.min(40, Math.floor((avail - ranks * NW) / Math.max(1, ranks - 1)))), W = ranks * NW + (ranks - 1) * GX, H = lanes * NH + (lanes - 1) * GY;
  const pos = i => ({ x: (seg[i].rank ?? i) * (NW + GX), y: (seg[i].lane ?? 0) * (NH + GY) });
  const board = el('div', 'gboard'); board.style.cssText = `width:${W}px;height:${H}px`;
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'); svg.setAttribute('width', W); svg.setAttribute('height', H); svg.classList.add('gedges'); board.append(svg);
  const left = G.visited.at(-1);
  for (const [a, b] of G.edges) {   // taken path (gold) / the open choices (green) / the rest
    const pa = pos(a), pb = pos(b), taken = vis.has(a) && (vis.has(b) || b === G.current), choice = a === left && opts.has(b), l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', pa.x + NW); l.setAttribute('y1', pa.y + NH / 2); l.setAttribute('x2', pb.x); l.setAttribute('y2', pb.y + NH / 2); l.setAttribute('stroke', taken ? '#ffd24a' : choice ? '#7fe08f' : '#4a6ab8'); l.setAttribute('stroke-width', taken || choice ? 3 : 2); l.setAttribute('stroke-linecap', 'square'); svg.append(l);
  }
  const nodes = [], areaN = area === ELITE_AREA;
  const leader = leaderOf(run.stage), pinned = { id: G.current }; let shown = -1;
  // REVEAL RULE (same as the linear slots): visited / current nodes and the open choices show their content; every other node shows only its number and '?' (the boss: a silhouette until reached)
  const shownNode = i => vis.has(i) || i === G.current || (opts.has(i) && i !== seg.length - 1);
  const status = i => opts.has(i) ? (i === G.current ? 'Selected: press the button to take this route' : 'Select to preview this route') : i === G.current ? 'You are here' : vis.has(i) ? 'Visited' : 'Not reached yet';   // an open choice is only SELECTED (UI), the hero button commits
  const showInfo = i => {
    if (shown === i) return; shown = i; const n = seg[i], kd = kindOf(n), boss = i === seg.length - 1, st = vis.has(i) ? 'done' : i === G.current ? 'cur' : 'future';
    if (!shownNode(i)) { info.replaceChildren(txt('Route ' + routeNo(area, i), 'title', { fill: '#ffd86a' }), txt('Not reached yet', 'body', { fill: '#9ab' })); return; }
    const rows = [txt('Route ' + routeNo(area, i), 'title', { fill: '#ffd86a' }), txt(boss ? 'Gym Leader' : nodeLabel(n), 'title'), txt(status(i), 'body', { fill: opts.has(i) ? '#9fe0a0' : st === 'cur' ? '#ffd24a' : '#9ab' }), txt(OFFER[boss ? 'gym' : kd] ?? '', 'body')];
    if (isBattle(n.type)) {
      const e = enemyOf(run, i);
      // PRE-BATTLE SPLASH (design choice, not ROM): only a Gym Leader's TYPE is shown ahead of time; count, level range, team and leader name wait for the splash
      if (e && kd === 'gym') { const lt = leaderTypeRow(e.rq.leaderType); if (lt) rows.push(lt); }
    }
    info.replaceChildren(...rows);
  };
  const act = i => { if (opts.has(i) && ctx.select) ctx.select(i); else { pinned.id = i; showInfo(i); } };   // select an open choice (any number of times); confirming is the hero action button
  seg.forEach((n, i) => {
    const p = pos(i), st = vis.has(i) ? 'done' : i === G.current ? 'cur' : 'future', boss = i === seg.length - 1, kd = kindOf(n), pick = opts.has(i);
    const d = el('div', `gnode ${st}${pick ? ' opt' : ''}${boss ? ' boss' : ''}`); d.style.cssText = `left:${p.x}px;top:${p.y}px;width:${NW}px;height:${NH}px`; d.tabIndex = 0; d.setAttribute('role', 'button'); if (pick) d.setAttribute('aria-pressed', String(i === G.current)); d.dataset.id = i; const sh = shownNode(i); if (sh) d.dataset.kind = kd; else d.classList.add('hidden');
    d.setAttribute('aria-label', sh ? `Route ${routeNo(area, i)}, ${boss ? 'Gym Leader' : nodeLabel(n)}, ${status(i)}` : `Route ${routeNo(area, i)}, Not reached yet`);
    if (sh) d.append(nodeArt(n, { px: 32, leader: boss ? leader : -1 })); else if (boss) d.append(nodeSilhouette(n, 32)); else d.append(el('div', 'qbox', txt('?', 'body', { fill: '#9aa7cc' })));
    if (!compact) d.append(txtMap(sh ? (boss ? KIND.gym : KIND[kd] ?? '?') : boss ? '?' : 'Route ' + routeNo(area, i), { fill: st === 'done' ? '#9ab' : '#fff' }));
    if (st === 'done') d.append(el('span', 'tick'));
    if (st === 'cur') d.append(el('span', 'here'));
    d.onpointerenter = () => showInfo(i); d.onpointerleave = () => showInfo(pinned.id); d.onfocus = () => showInfo(i); d.onblur = () => showInfo(pinned.id);
    d.onclick = () => act(i); d.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(i); } };
    nodes.push(d); board.append(d);
  });
  view.append(board);
  if (ctx.focusId !== undefined) requestAnimationFrame(() => { const f = board.querySelector(`.gnode[data-id="${ctx.focusId}"]`); if (f?.isConnected && S.routeFocus === ctx.focusId) { f.focus({ preventScroll: true }); S.routeFocus = undefined; } });   // keyboard: keep focus on the node just selected after the redraw
  const fights = S.core.pathStats(seg, n => isBattle(n.type)), foot = fights.min === fights.max ? `Every route here has ${fights.max} battles.` : `Routes here have ${fights.min} to ${fights.max} battles.`;
  const head = el('div', 'gheader', txt(G.options.length ? 'Choose your route' : 'Routes of this stage', 'heading', { fill: G.options.length ? '#9fe0a0' : '#ffd86a' }), txt(foot, 'body', { fill: '#9ab' }));
  const body = el('div', 'gbody', view, info); body.style.height = Math.max(H + 18, compact ? 120 : 190) + 'px'; wrap.append(head, body); showInfo(G.current);   // fixed height: hovering a battle node (team row) never moves the page
  return wrap;
}
