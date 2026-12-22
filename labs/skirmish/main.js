// Skirmish lab entry: boot, setup screen, battle lifecycle.
import '../shared/sound/boot.js';
import { SkillCard } from './skillcard.js';
import { Stage } from './stage.js';
import { WEATHER_LOOK } from './weatherfx.js';
import { Game } from './game.js';
import { loadDataPack } from './datapack.js';
import { loadMotionData } from '../../fx/ground.js';
import { bindLookSelect } from '../../fx/lookpref.js';
import { bindProjectionSelect } from '../../fx/projection.js';
import { BattleUI } from './ui.js';
import { setArmyOrder, sideLabel, sideCss } from './army.js';
import { REACH } from './reach.js';
import { attachUiToggle } from '../../fx/uitoggle.js';
import { BoardHud } from './hud.js';
import { UpperDocks } from './docks.js';
import { LowerDock } from './lowerdock.js';
import { InfoScreen } from './infoscreen.js';
import { Tip, setTipTexts } from './tip.js';
import { Scenes } from './scenes.js';
import { SettingsScreen, devDom } from './settings.js';
import { CameraControls } from './controls.js';
import { startSides, maxArmy, buildArmies, makeSetup, SKIRMISH_DEFAULTS } from './armies.js';
import { createLoadMsg, domLoadLine, LOAD_STEPS } from '../shared/loadmsg.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { bigArt, preloadBigArt } from '../shared/bigart.js';
import { objectItems } from './objects.js';
import { loadWarlordBook } from '../shared/warlords.js';
import { pickWarlord } from '../shared/warlordpicker.js';
import { BattleStrip } from './battlestrip.js';
import { kP } from '../shared/dsui/scale.js';
import { relayoutAll } from '../shared/dsui/dsText.js';
import { installDebugMode, onDebugChange, debugOn } from '../shared/debugmode.js';
import { loadLevelsPack, skirmishLevelFields, describeMove, shapeCells, shownPerm } from './levelsbattle.js';
import { parseMovesParam, formatMovesParam, MAX_MOVES } from './movesparam.js';
import { pickMoves } from './movepicker.js';   // LEVELS mode (slice E2): only called when the request / setup says levels
addEventListener('gesturestart', e => e.preventDefault(), { passive: false });   // iOS Safari: a two-finger pinch on the board is the camera zoom, never a page zoom (MB3)

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const params = new URLSearchParams(location.search);
let DATA = params.get('data') || '../../_out/viewer/';
if (!DATA.endsWith('/')) DATA += '/';

function fatal(html) { loadMsg?.done(); if (typeof SPLASH !== 'undefined' && SPLASH) window.parent.postMessage({ type: 'sp-ready' }, location.origin);   // a failed start must not leave the parent's splash waiting for the full time-out
  $('errbody').innerHTML = html; $('error').hidden = false; $('setup').hidden = true; }

let loadMsg = null, loadFont = null;   // run mode: the loading line (shared/loadmsg.js); steps follow the real load stages, shown only if the load is slow
let core, index, pack, stage, ui, hud, docks, lower, info, scenes, settings, game = null, book = null;     // book = WarlordBook (labs/shared/warlords.js), null without Warlord.json
const RUN = params.get('run') === '1';
const SPLASH = RUN && params.get('splash') === '1';   // run mode with the parent's pre-battle splash on top (labs/singleplayer/prebattle.js): no own loading line, no VS intro; 'sp-ready' goes up when loaded, the battle begins on 'sp-go'
const splashGo = SPLASH ? new Promise(r => { addEventListener('message', e => { if (e.origin === location.origin && e.data?.type === 'sp-go') r(); }); }) : null;   // run mode (single-player lab): opt-in, the default Skirmish flow is unchanged
let runBattle = null;                    // run mode: { armies, onEnd data } built by runmode.prepareRun
const camCtl = new CameraControls(() => stage);
const grids = new Map();           // map id -> grid.json (only maps with >= 2 start sides)
/** Settings lab option 'Show debug stages' (default off): the picker, Random map and run mode list only real stages unless it is on. */
export const showDebugStages = () => { try { return debugOn() && localStorage.getItem('skirmish.opt-debugstages') === '1'; } catch { return false; } };
const randSeed = () => (Math.random() * 0x100000000) >>> 0;

async function boot() {
  if (RUN && !SPLASH) { loadFont = null; loadGameFont(DATA, 'font').then(f => { loadFont = f; }, () => {}); loadMsg = createLoadMsg(domLoadLine(document.body, () => loadFont)); loadMsg.step(LOAD_STEPS.data); }   // single-player: 'Loading the game...' (core, index, maps, data pack)
  try { core = await import('../../core/dist/core.js'); }
  catch (e) {
    if (window.__errorbox && await window.__errorbox.loadFailed(e)) return;   // packaged site: prompt, no dev wording
    return fatal(`<h1>Rules engine not built</h1><p>Could not load <code>core/dist/core.js</code>.<br>
      Run the launcher (<code>launchers/skirmish.command</code>) or <code>cd core &amp;&amp; npm run build</code>, then reload.</p>
      <p class="dim">${esc(e.message)}</p>`);
  }
  try {
    const r = await fetch(DATA + 'index.json'); if (!r.ok) throw new Error('HTTP ' + r.status);
    index = await r.json();
    if (!index.pokemon?.length || !index.maps?.length) throw new Error('index.json has no maps or Pokemon');
  } catch (e) {
    if (window.__errorbox && await window.__errorbox.loadFailed(e)) return;   // packaged site: prompt, no dev wording
    return fatal(`<h1>No lab data found</h1><p>Missing <code>${esc(DATA)}index.json</code>.<br>
      Run the launcher, or <code>python3 tools/build_viewer_data.py</code> (needs your own ROM), then reload.</p>
      <p class="dim">${esc(e.message)}</p>`);
  }
  $('st-msg').textContent = 'Loading maps...';
  const ok = await Promise.all(index.maps.map(async m => {
    try { const g = await (await fetch(`${DATA}maps/${m.id}/grid.json`)).json(); if (startSides(g).length >= 2) grids.set(m.id, g); }
    catch (e) { console.warn('grid failed', m.id, e); }
  }));
  pack = await loadDataPack(core, index.pokemon);
  book = pack.warlordRows ? await loadWarlordBook({ root: DATA, rows: pack.warlordRows }) : null;
  await loadMotionData();                // types for the flyer / swimmer grounding exemption
  stage = new Stage($('view'), DATA); stage.skyRecords = pack.mapRows; camCtl.apply();
  stage.onOrbitMode = () => { camCtl.apply(); lower?.invalidate(); };   // Orbit button (dock): plain drag orbits while on
  hud = new BoardHud({ stage, root: DATA, getGame: () => game }); stage.hud = hud;   // DS-style HP numbers / bars / command menu (setting: Board HUD)
  hud.bindSelect($('hudmode'));
  { const sl = $('hudscale'), val = $('hudscale-val');      // HUD size: CSS px per DS pixel, effective whole device px shown next to it
    const show = () => { val.textContent = `${(+sl.value).toFixed(2)} (${hud.k} device px per DS px)`; };
    sl.value = hud.scale; show();
    sl.oninput = () => { hud.setScale(sl.value); show(); };
    addEventListener('resize', show); }
  const uiToggle = attachUiToggle(stage.look, [$('labels'), hud.root], { button: false, onChange: h => { $('opt-hideui').checked = h; } });   // Hide board UI: rings, HP bars, markers, labels (Settings option / H key; default shown)
  $('opt-hideui').onchange = () => uiToggle.set($('opt-hideui').checked);
  $('manim').onchange = e => stage.setMapAnimations(e.target.checked);
  for (const [id, set] of [['opt-rings', on => stage.setOption('rings', on)], ['opt-grid', on => stage.setOption('grid', on)],
    ['opt-hlfill', on => stage.setOption('hlFill', on)], ['opt-pop', on => { stage.banner.pop = on; }],
    ['opt-needwl', on => { stage.cutin.needWarlord = on; }],
    ['opt-atktint', on => { stage.setOption('atkTint', on); game?.refreshSelection(); }],
    ['opt-log', on => document.body.classList.toggle('opt-log', on)], ['opt-logbtn', on => document.body.classList.toggle('opt-logbtn', on)], ['opt-roster', on => document.body.classList.toggle('opt-roster', on)],
    ['opt-statusbar', on => document.body.classList.toggle('opt-statusbar', on)],
    ['opt-sumstats', () => {}], ['opt-debugstages', () => {}], ['opt-dimacted', on => stage.setOption('dimActed', on)],
    ['opt-routline', on => { REACH.outline = on; }], ['opt-rfade', on => { REACH.fadeSmooth = on; }]]) {   // lab aids, off by default, remembered
    const el = $(id), key = 'skirmish.' + id;
    try { el.checked = localStorage.getItem(key) === '1'; } catch {}
    set(el.checked);
    el.onchange = () => { set(el.checked); try { localStorage.setItem(key, el.checked ? '1' : '0'); } catch {} if (id === 'opt-debugstages') location.reload(); };   // rebuild the stage list
  }
  // Fixed behaviours (settings review 2026-12-21: toggles removed, the former defaults stay): warlord figure on attacks + in the 3D scene, Pokemon in the skill cut-in, steam from behind and facing the camera (defaults in warlordfig.js / cutin.js / props.js), enemy range tiles on.
  { const rd = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, wr = (k, v) => { try { localStorage.setItem(k, v); } catch {} };   // Auto battle options (autobattle.js Opts)
    const a = $('opt-autoalways');
    a.checked = rd('skirmish.autoalways', '0') === '1'; a.onchange = () => wr('skirmish.autoalways', a.checked ? '1' : '0'); }
  stage.setOption('enemyRange', true); if (game?.insp != null) game.inspect(game.insp);   // enemy range tiles: always on (the former default)
  { const el = $('opt-armyicon'); el.checked = hud.armyIcons; el.onchange = () => { hud.setArmyIcons(el.checked); hud.nums?.forEach(n => { n.key = ''; }); }; }
  { const w = $('opt-labweather'), fx = $('opt-labweatherfx');   // LAB OVERRIDES (setup form, lab only): battle weather state + weather visuals; ?weather=rain|sun|hail|sand|none and ?weatherfx=on|off set them, both remembered
    const rd = k => { try { return localStorage.getItem(k); } catch { return null; } }, wr = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
    const pick = (el, v, d) => { el.value = [...el.options].some(o => o.value === v) ? v : d; };
    pick(w, params.get('weather') ?? rd('skirmish.opt-labweather'), 'auto'); pick(fx, params.get('weatherfx') ?? rd('skirmish.opt-labweatherfx'), 'auto');
    window.applyLabWeather = () => { if (w.value !== 'auto') game?.setLabWeather(w.value === 'none' ? null : w.value); };
    const vis = () => { stage.weather.labVisuals = fx.value === 'auto' ? null : fx.value; };
    vis(); w.onchange = () => { wr('skirmish.opt-labweather', w.value); window.applyLabWeather(); }; fx.onchange = () => { wr('skirmish.opt-labweatherfx', fx.value); vis(); };
    // LIVE PREVIEW on the setup screen: the SAME stage.weather layer the battle uses (weatherfx.js, Quality tier + the forced on / off override), fed the selected weather; Auto / None = clear. The battle then drives it from the core.
    const lab = $('s-wlabel'), setupUp = () => !$('setup').hidden && !game;
    const NAMES = { rain: 'rain', sun: 'sun', hail: 'hail', sand: 'sand' };
    window.previewWeather = () => {
      const kind = setupUp() && NAMES[w.value] ? w.value : null; stage.weather.set(kind);
      const tier = stage.quality?.t?.label ?? '?', mode = stage.quality?.t?.weather ?? 'full';
      lab.textContent = !setupUp() ? '' : `Preview: ${w.value === 'auto' ? 'Auto (none until a move sets it)' : kind ? WEATHER_LOOK[kind].label : 'None'}  |  Quality ${tier} (${mode})` + (fx.value === 'off' ? '  |  visuals forced OFF' : fx.value === 'on' ? '  |  visuals forced on' : '');
    };
    const step = d => { const n = w.options.length; w.selectedIndex = (w.selectedIndex + d + n) % n; w.onchange(); };
    $('s-wprev').onclick = () => step(-1); $('s-wnext').onclick = () => step(1);
    addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey || !setupUp() || !/^[,.]$/.test(e.key) || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return; step(e.key === '.' ? 1 : -1); e.preventDefault(); });
    const w0 = w.onchange; w.onchange = () => { w0(); window.previewWeather(); };
    const f0 = fx.onchange; fx.onchange = () => { f0(); window.previewWeather(); };
    document.addEventListener('visibilitychange', window.previewWeather);   // WeatherFx.update already draws nothing while the tab is hidden
  }
  { const el = $('opt-liquid'); try { el.value = localStorage.getItem('skirmish.opt-liquid') === 'surface' ? 'surface' : 'sink'; } catch {} el.onchange = () => { try { localStorage.setItem('skirmish.opt-liquid', el.value); } catch {} }; }   // default Sink (user decision 2026-11-23; fx/liquidsink.js)
  bindLookSelect($('look'), name => stage.setLook(name));      // Clarity (default) / DS Original, remembered in localStorage
  bindProjectionSelect($('proj'));                             // Sprite projection: Blend (default) / Flat, remembered in localStorage
  ui = new BattleUI({ core, pack, pokemon: index.pokemon, root: DATA, stage, book }); await ui.init();
  docks = new UpperDocks({ root: DATA, getStage: () => stage, getGame: () => game, getUi: () => ui, book, pokemon: index.pokemon, core }); ui.docks = docks;  Tip.init({ root: DATA, getData: () => game?.S.data, docks });   /* before LowerDock: Esc must reach the pinned Tip before the dock's Back key */ stage.msg.sink = docks; docks.show(false);
  { const sc = new SkillCard({ root: DATA, getGame: () => game, getUi: () => ui, getHud: () => hud }); ui.skillCard = sc; }   // before LowerDock: Esc / Enter reach the card first
  lower = new LowerDock({ root: DATA, getGame: () => game, getUi: () => ui, getStage: () => stage, getDocks: () => docks }); ui.lower = lower; installDebugMode({ root: DATA, k: () => kP(innerWidth, innerHeight) }); onDebugChange(() => BattleStrip.invalidate()); BattleStrip.init({ root: DATA, getDocks: () => docks, getLower: () => lower }); lower.onQuit = () => (RUN ? runPost({ quit: true }) : showSetup()); lower.show(false);
  (window.__canvasTargets ||= []).push(() => lower.auditTargets());   // touch audit (labs/shared/touchaudit.js): canvas-drawn DS buttons

  { const ds = new InfoScreen({ root: DATA, getStage: () => stage, getGame: () => game, getCore: () => core, getBook: () => book, getUi: () => ui, pokemon: index.pokemon });
    (window.__canvasTargets ||= []).push(() => ds.auditTargets());   // touch audit: the Info screen's lower buttons
    const first = () => game.S.units.find(x => x.id === game.sel) || game.S.units.find(x => x.hp > 0 && x.side === game.S.side);
    info = { ds, get open() { return ds.open; }, show: a => ds.show({ tab: 1, ...a, unit: a?.unit || first() }), toggle: u => { if (info.open) ds.resolve?.(); else info.show({ unit: u }); } }; }
  lower.getInfo = () => info; ui.openInfoFor = u => info.show({ unit: u }); addEventListener('keydown', e => { if ((e.key === 'i' || e.key === 'I') && !e.ctrlKey && !e.metaKey && !e.altKey && game && !info.open && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !lower.layer?.open) { info.show({ unit: null }); e.stopImmediatePropagation(); e.preventDefault(); } }, true); docks.onRow = (kind, u, rect, pin = true) => {   // plate row -> Tip (brief 4 A)
    const S = game.S, sp = S.data.species[u.species], mv = S.data.moves[sp.move];
    if (kind.startsWith('slot')) return;   // LEVELS: the move card above the panel (moveui.js syncPanel) is the ONE info card for a slot (hover = temporary, selected = pinned); no separate Tip
    if (false) {
      const cs = shownPerm(game.slotPerm?.get(u.id) ?? [0, 1, 2, 3], core.struggleSlot(S, u) >= (u.moves?.length ?? 4))[+kind.slice(4)], id = core.slotMoveIdIn(S, u, cs) ?? null, m = id != null ? S.data.moves[id] : null; if (m) Tip.show('move', id, rect, { title: m.name, move: game.levels ? { ...m, power: m.power > 0 ? core.effectivePower(pack.levels?.cfg ?? core.resolveLevelsConfig(S.rules.levelsConfig), m) : 0, lv: true } : m, pin }); return;   // Levels: the Gen V power / accuracy the battle uses, not the ROM row's
    }
    if (kind === 'passive') { const pid = S.data.passives?.[u.warlord]; if (pid) Tip.show('passive', pid, rect, { title: core.passiveName(pid), pin }); return; }
    if (kind === 'move') Tip.show('move', sp.move, rect, { title: mv.name, move: mv, pin });
    else { const a = core.activeAbility(S, u); if (a >= 0) Tip.show('ability', a, rect, { title: ui.abilityName(a), pin }); }
  };
  docks.onRowLeave = () => Tip.leave();   // Info (UI-8): Menu entry + plate rows
  settings = new SettingsScreen({ camCtl, root: DATA, getStage: () => stage, getDocks: () => docks }); lower.getSettings = () => settings;   // Settings window (UI-7)
  scenes = new Scenes({ root: DATA, getGame: () => game, getDocks: () => docks, getMsgText: async () => { await stage.msg.ready; return stage.msg.text; } });   // VS intro, Victory / Defeat, result (UI-6)   // lower dock: button row, End Turn dialog (UI-3)
  // GL context loss (shared/glrecover.js): the DS panels cache what they drew (a signature per dock) and redraw only on a change, so a wiped canvas stayed blank: a restore invalidates them all and redraws the ROM-font text
  stage.onGlRestored = () => { lower?.invalidate(); docks?.invalidate(); BattleStrip.invalidate(); if (hud) hud.menuKey = ''; try { relayoutAll(); } catch (e) { console.warn('[gl] text relayout failed', e); } };
  window.__disposeBattle = () => stage?.dispose();   // the run flow (singleplayer/battle.js) calls this before it removes the iframe: the renderer gives its context back at once
  addEventListener('pagehide', e => { if (!e.persisted) stage?.dispose(); });
  window.__lab = { camCtl, get ui() { return ui; }, get docks() { return docks; }, get scenes() { return scenes; }, get settings() { return settings; }, info, get game() { return game; }, stage, core, pack, book };
  if (params.get('statuslab')) import('./statuslab.js').then(m => m.mountStatusLab(window.__lab));
  if (params.get('look')) { $('look').value = params.get('look'); stage.setLook($('look').value); }
  devDom();     // developer option controls leave the DOM while debug mode is off (settings.js)
  if (RUN) { $('st-msg').textContent = ''; return startRunBattle(); }      // RUN MODE (?run=1): no setup screen, see runmode.js
  initSetup();
  $('st-msg').textContent = '';
  if (params.get('test') === 'clarity') runClarityTest();
}

// ---------- ?test=clarity: sprite pixel-exactness, Clarity vs DS Original, on a live (hotseat, so nobody moves) battle ----------
async function runClarityTest() {
  cfg.mode = 'hotseat'; cfg.lock = true; if (!params.get('seed')) cfg.seed = 12345;
  await startBattle();
  await new Promise(r => setTimeout(r, 2500));               // sheets, anims, shadow map settle
  const { runSkirmishClarity } = await import('./clarity.js');
  try {
    const res = await runSkirmishClarity(stage, t => { $('st-msg').textContent = t; });
    window.__clarity = res;
  } catch (e) { console.error(e); $('st-msg').textContent = 'Clarity test failed: ' + e.message; }
}

// ---------- setup screen ----------
const cfg = { levels: false, level: 30, mapId: null, size: 4, mode: 'ai', seed: randSeed(), lock: false, picks: [[], []], link: SKIRMISH_DEFAULTS.link, grade: SKIRMISH_DEFAULTS.grade, timeoutDraw: false,
  fixedW: [[], []], items: [[], []], moves: [{}, {}], movesAll: null, movesRaw: null };   // moves[k][i] = { sp, ids } custom moves of slot i of side k (sp = the species position they belong to; null = adopt the species first seen there), movesAll = ?moves=a,b for every unit; movesRaw = what the URL / storage said until the Levels pack can resolve names   // items[k][i] = held item id of slot i (setup screen), -1 / undefined = none  // picks[k][i] = species position of slot i on fighting side k; fixedW[k][i] = explicit warlord id (?teams=), else the default draw
const LS_KEY = 'skirmish.lineup';
function loadPicks() {          // last line-up, stored as the Pokemon's stable index numbers
  try {
    const o = JSON.parse(localStorage.getItem(LS_KEY));
    if (!Array.isArray(o) || o.length !== 2) return;
    cfg.picks = o.map(l => (Array.isArray(l) ? l : []).map(ix => { const p = index.pokemon.findIndex(e => e.index === ix); return p < 0 ? undefined : p; }));
  } catch {}
}
const LS_STATS = 'skirmish.stats';
const clampInt = (v, lo, hi, d) => { v = Math.round(+v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
function loadStats() {          // Link % and grade of every unit, remembered between visits
  try {
    const o = JSON.parse(localStorage.getItem(LS_STATS)) || {};
    cfg.link = clampInt(o.link, 1, 100, cfg.link); cfg.grade = clampInt(o.grade, 0, 4, cfg.grade);
  } catch {}
}
function saveStats() { try { localStorage.setItem(LS_STATS, JSON.stringify({ link: cfg.link, grade: cfg.grade })); } catch {} }
const armyStats = () => ({ link: cfg.link, grade: cfg.grade, bonus: SKIRMISH_DEFAULTS.bonus });
function savePicks() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(cfg.picks.map(l => l.map(p => index.pokemon[p]?.index ?? null)))); } catch {}
}
/** ?teams=<unit>,<unit>,...;<unit>,<unit>,...: the two armies, first list = first fighting side. A unit is the Pokemon `index` number (as stored by savePicks),
 *  optionally followed by `:<warlord id>` (the BaseBushou rank record id, Warlord.json `index`): `25` or `25:6`. Plain numbers keep the default warlord draw
 *  (WarlordBook.assign from the battle seed); an explicit id is honoured when the pair can link (max Link > 0) and the character is not used twice.
 *  Sets the army size to the list length (2..6) and takes priority over the stored line-up. Used by the Team Draft lab. */
function applyTeamsParam() {
  const t = params.get('teams'); if (!t) return;
  const parsed = t.split(';').map(l => l.split(',').filter(x => x !== '').map(x => { const [ix, w] = x.split(':'); return { p: index.pokemon.findIndex(e => e.index === +ix), w: w === undefined || w === '' ? undefined : +w }; }));
  if (parsed.length !== 2 || parsed.some(l => !l.length || l.some(u => u.p < 0))) { console.warn('[skirmish] ignoring invalid teams parameter', t); return; }
  cfg.size = Math.max(2, Math.min(6, parsed[0].length, parsed[1].length));   // 2v2: the 2-slot stages (Team Draft)
  cfg.picks = parsed.map(l => l.slice(0, cfg.size).map(u => u.p));
  cfg.fixedW = parsed.map(l => l.slice(0, cfg.size).map(u => (book && Number.isInteger(u.w) && book.get(u.w) ? u.w : undefined)));
  $('s-size').value = cfg.size;
}
function initSetup() {
  const sel = $('s-map');
  const maps = index.maps.filter(m => grids.has(m.id) && (showDebugStages() || !core.DEBUG_MAPS.includes(m.id)));   // debug maps (user's list) only behind Settings 'Show debug stages'
  maps.forEach(m => sel.add(new Option(`${m.name || m.id}  (${m.id}, ${m.w}x${m.h}, ${startSides(grids.get(m.id)).length} sides)`, m.id)));
  cfg.mapId = params.get('map') && grids.has(params.get('map')) ? params.get('map') : (grids.has('00_00') ? '00_00' : maps[0].id);
  sel.value = cfg.mapId;
  if (params.get('seed')) { cfg.seed = +params.get('seed') >>> 0; cfg.lock = true; }
  else loadPicks();        // a URL seed means a reproducible, fully seeded line-up
  if (params.get('mode')) cfg.mode = params.get('mode');
  try { cfg.timeoutDraw = localStorage.getItem('skirmish.timedraw') === '1'; } catch {}
  if (params.get('timeup')) cfg.timeoutDraw = params.get('timeup') === 'draw';       // ?timeup=draw | original
  $('s-timedraw').checked = cfg.timeoutDraw;
  $('s-timedraw').onchange = e => { cfg.timeoutDraw = e.target.checked; try { localStorage.setItem('skirmish.timedraw', cfg.timeoutDraw ? '1' : '0'); } catch {} };
  cfg.level = clampInt(params.get('level') ?? localStorage.getItem('skirmish.level'), 1, 100, cfg.level); $('s-level').value = cfg.level; $('s-level').onchange = e => { cfg.level = clampInt(e.target.value, 1, 100, cfg.level); e.target.value = cfg.level; try { localStorage.setItem('skirmish.level', cfg.level); } catch {} };
  { const lv = $('s-levels'); try { cfg.levels = params.get('levels') === '1' || localStorage.getItem('skirmish.levels') === '1'; } catch { cfg.levels = params.get('levels') === '1'; }
    const sync = () => { document.body.classList.toggle('levels', cfg.levels); $('s-levelrow').hidden = !cfg.levels; };
    lv.checked = cfg.levels; sync();
    const apply = async () => { if (cfg.levels) { try { await loadLevelsPack(core, pack, index.pokemon); } catch (e) { cfg.levels = false; lv.checked = false; $('s-note').textContent = e.message; } resolveMoves(); } sync(); refreshSetup(); };
    lv.onchange = () => { cfg.levels = lv.checked; try { localStorage.setItem('skirmish.levels', cfg.levels ? '1' : '0'); } catch {} apply(); }; if (cfg.levels) apply(); }
  loadStats(); if (params.get('link')) cfg.link = clampInt(params.get('link'), 1, 100, cfg.link); $('s-link').value = cfg.link; $('s-grade').value = cfg.grade;
  { let ls = null; try { ls = JSON.parse(localStorage.getItem(LS_MOVES)); } catch {} cfg.movesRaw = { url: params.get('moves'), ls }; }   // names are resolved once the Levels pack is loaded (resolveMoves)
  applyTeamsParam();       // ?teams=a,b,..;c,d,.. (Pokemon index numbers, side order) overrides the stored line-up and the army size
  $('s-mode').value = cfg.mode;
  $('s-lock').checked = cfg.lock;
  sel.onchange = () => { cfg.mapId = sel.value; refreshSetup(); };
  const stepMap = d => { const i = Math.max(0, maps.findIndex(m => m.id === cfg.mapId)); sel.value = maps[(i + d + maps.length) % maps.length].id; sel.onchange(); };   // PREV / NEXT through the picker, wrapping
  $('s-prevmap').onclick = () => stepMap(-1); $('s-nextmap').onclick = () => stepMap(1);
  addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey || !$('setup') || $('setup').hidden || !/^[[\]]$/.test(e.key) || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return; stepMap(e.key === ']' ? 1 : -1); e.preventDefault(); });   // [ / ] on the setup screen
  $('s-randmap').onclick = () => {                      // any other playable map; the line-up reroll follows the map change as usual
    const others = maps.filter(m => m.id !== cfg.mapId);
    sel.value = others[Math.floor(Math.random() * others.length)].id; sel.onchange();
  };
  const sorted = index.pokemon.map((e, i) => [e.name, i]).sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  monOptions = sorted.map(([n, i]) => `<option value="${i}">${esc(n)}</option>`).join('');
  $('s-size').oninput = e => { cfg.size = +e.target.value; refreshSetup(); };
  $('s-mode').onchange = e => { cfg.mode = e.target.value; };
  $('s-linkmax').onclick = () => { cfg.link = 100; $('s-link').value = 100; saveStats(); refreshSetup(); };
  $('s-link').onchange = e => { cfg.link = clampInt(e.target.value, 1, 100, cfg.link); e.target.value = cfg.link; saveStats(); refreshSetup(); };
  $('s-grade').onchange = e => { cfg.grade = clampInt(e.target.value, 0, 4, cfg.grade); e.target.value = cfg.grade; saveStats(); };
  $('s-seed').onchange = e => { cfg.seed = (parseInt(e.target.value, 10) || 0) >>> 0; cfg.picks = [[], []]; cfg.fixedW = [[], []]; refreshSetup(); };
  $('s-lock').onchange = e => { cfg.lock = e.target.checked; };
  $('s-reroll').onclick = () => { cfg.seed = randSeed(); cfg.picks = [[], []]; cfg.fixedW = [[], []]; cfg.moves = [{}, {}]; refreshSetup(); };
  $('s-mvreset').onclick = () => { cfg.moves = [{}, {}]; cfg.movesAll = null; refreshSetup(); };
  $('s-start').onclick = () => startBattle();
  $('s-dex').onclick = async () => (await import('../dex/dex.js')).openDex({ data: DATA });   // in-game Dex
  $('s-src').innerHTML = pack.placeholder
    ? `Your game data is missing (${esc(pack.missing.join(', '))}). Go to the Set up page and build it again.`
    : `Using ${esc(pack.source)}.`;
  const badge = pack.placeholder ? 'Placeholder stats' : `Real data (partial: ${book ? 'warlord items' : 'warlords missing'})`;
  const dbg = debugOn();   // data-status badge only in debug mode (brief 8: not on the game screen)
  $('badge').textContent = badge; $('badge').hidden = !dbg; $('badge').classList.toggle('real', !pack.placeholder);
  if (dbg) $('st-badge').innerHTML = `<span class="badge${pack.placeholder ? '' : ' real'}">${badge}</span>`;
  showSetup();
}
function showSetup() {
  if (game) window.sfx?.battleEnd();
  game?.destroy(); game = null;
  for (const id of ['top', 'left', 'right']) $(id).hidden = true;
  docks?.show(false); lower?.show(false); $('end').hidden = true; $('setup').hidden = false;
  document.body.classList.add('setup'); stage.resize();
  stage.controls.autoRotate = true; stage.controls.autoRotateSpeed = 0.8;      // slow orbit behind the setup card
  previewMap = null; previewObjects = null;                                      // the stage may hold a finished battle: reload
  window.previewWeather?.();                                                     // live weather preview of the selector
  refreshSetup();
}
/** Fill every pick that is unset/invalid from the seeded random line-up, so cfg.picks always fully defines the armies. */
function fillPicks() {
  const grid = grids.get(cfg.mapId), rolled = buildArmies(core, grid, index.pokemon.length, cfg.seed, cfg.size);
  const bySide = rolled.sides.map(s => rolled.units.filter(u => u.side === s));
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < rolled.size; i++) if (!Number.isInteger(cfg.picks[k][i])) cfg.picks[k][i] = bySide[k][i].species;
    cfg.picks[k].length = rolled.size;
  }
}
function currentArmies() {
  const grid = grids.get(cfg.mapId);
  const wl = book ? { book, rec: sp => index.pokemon[sp].index - 1, fixed: cfg.fixedW } : null;      // default warlords: perfect-Link partners (labs/shared/warlords.js)
  return { grid, ...buildArmies(core, grid, index.pokemon.length, cfg.seed, cfg.size, cfg.picks, armyStats(), wl) };
}
let monOptions = '';
const chip = sp => bigArt(DATA, index.pokemon[sp], 32, 32);     // the species' big art (labs/shared/bigart.js)
let chipsMeasured = null;
/** Re-draw the setup chips once their big art has been measured (it frames the whole Pokemon). */
function refreshChips() {
  $('s-armies').querySelectorAll('select:not(.it)').forEach(sel => { const c = sel.closest('.slot').firstElementChild; c.outerHTML = chip(cfg.picks[+sel.dataset.k][+sel.dataset.i]); });
}
/** Setup slot line: the unit's warlord (head badge, name with rank) and its Link "current / max"; a button that opens the warlord picker (slot k, i). */
/** Held item of a setup slot (lab option, default none): every valid consumable the core models, named from Item.dat. Lets the Item button and card be tried. */
let itemOpts = null;
function itemSelect(k, i) {
  itemOpts ??= '<option value="-1">No item</option>' + (pack.data.items || []).map((d, id) => (d?.valid && d.category === 0 && pack.itemNames?.[id] && core.itemModelled({ data: pack.data }, id)) ? `<option value="${id}">${pack.itemNames[id]}</option>` : '').join('');
  return pack.data.items ? `<select class="it" data-k="${k}" data-i="${i}" title="Held item (the Item button uses it)">${itemOpts}</select>` : '';
}
function warlordLine(u, k, i) {
  if (!book || u.warlord < 0) return book ? `<button class="wl dim" data-k="${k}" data-i="${i}">no warlord can link</button>` : '';
  const max = book.maxLink(u.warlord, index.pokemon[u.species].index - 1), chosen = cfg.fixedW[k][i] === u.warlord;
  return `<button class="wl" data-k="${k}" data-i="${i}" title="${chosen ? 'Chosen warlord' : 'Default warlord (a random perfect-Link partner)'}: click to choose">${book.badge(u.warlord, 16)}<span>${esc(book.label(u.warlord))}</span><span class="dim" title="Link / max Link of this pair">${u.link}/${max}</span>${chosen ? '' : '<span class="dim">·</span>'}</button>`;
}
/** Choose the warlord of slot i of fighting side k. Characters chosen for other slots cannot be taken; default draws are redrawn around the choice. */
async function chooseWarlord(a, k, i) {
  const units = a.sides.map(s => a.units.filter(u => u.side === s)), u = units[k][i], taken = new Map();
  units.forEach((list, k2) => list.forEach((v, i2) => {
    if ((k2 === k && i2 === i) || v.warlord < 0) return;
    const fixed = cfg.fixedW[k2][i2] === v.warlord;
    taken.set(book.get(v.warlord).group, { text: `${fixed ? 'chosen for' : 'default of'} ${sideLabel(a.sides[k2])} ${index.pokemon[v.species].name}${fixed ? '' : ' (redrawn)'}`, block: fixed });
  }));
  const id = await pickWarlord({ book, rec: index.pokemon[u.species].index - 1, name: index.pokemon[u.species].name, current: u.warlord, taken, allowDefault: true, root: DATA });
  if (id === undefined) return;
  cfg.fixedW[k][i] = id === null ? undefined : id;
  refreshSetup();
}

// ---------- per-unit moves (lab aid, Levels only): choose up to 4 moves per unit, kept in the URL (?moves=, see movesparam.js) and localStorage ----------
const LS_MOVES = 'skirmish.moves';
const moveNorm = n => String(n || '').toLowerCase().replace(/[-\s]+/g, ' ').trim();   // 'helping-hand' (a data slug the setup screen may still hold) = 'Helping Hand'
const moveName = id => { const n = pack.data.moves[id]?.name ?? String(id); return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(n) && n.includes('-') ? n.replace(/(^|-)([a-z])/g, (m, d, c) => (d ? ' ' : '') + c.toUpperCase()) : n; };
const moveByToken = t => { const all = pack.data.moves; if (/^\d+$/.test(t) && all[+t]) return +t; const k = Object.keys(all).find(x => moveNorm(all[x]?.name) === moveNorm(t)); return k === undefined ? undefined : +k; };
/** Turn the raw URL / stored moves into cfg.moves once the Levels pack (move names) is loaded. The URL wins over the stored choice. */
function resolveMoves() {
  if (!pack.levels || !cfg.movesRaw) return;
  const raw = cfg.movesRaw; cfg.movesRaw = null; cfg.movesAll = null; cfg.moves = [{}, {}];
  if (raw.url != null) {
    const p = parseMovesParam(raw.url, moveByToken); cfg.movesAll = p.all;
    if (p.unknown.length) console.warn('[skirmish] ?moves: unknown', p.unknown.join(', '));
    for (const [key, ids] of Object.entries(p.units)) { const [k, i] = key.split('.').map(Number); if (k < 2) cfg.moves[k][i] = { sp: null, ids }; }
  } else if (raw.ls) for (const [key, o] of Object.entries(raw.ls)) {
    const [k, i] = key.split('.').map(Number), sp = index.pokemon.findIndex(e => e.index === o?.sp), ids = (o?.m || []).map(moveByToken).filter(x => x !== undefined);
    if (k < 2 && sp >= 0 && ids.length) cfg.moves[k][i] = { sp, ids };
  }
}
/** The four slots a unit fights with and where they come from: { ids, custom } (ids = 4 slots, custom = chosen here / in the URL, not its normal Levels moves). */
function movesOf(k, i, species, id = 0) {
  const o = cfg.moves[k]?.[i], pad = ids => [...ids.slice(0, MAX_MOVES), null, null, null, null].slice(0, MAX_MOVES);
  if (o && (o.sp == null || o.sp === cfg.picks[k][i])) return { ids: pad(o.ids), custom: true };
  if (cfg.movesAll?.length) return { ids: pad(cfg.movesAll), custom: true };
  return { ids: skirmishLevelFields(core, pack, species, cfg.level, id).moves, custom: false };
}
function syncMoves() {   // after every setup refresh: drop overrides of a changed species, then write the URL and storage
  if (!cfg.levels || !pack.levels || cfg.movesRaw) return;
  const units = {}, ls = {};
  cfg.moves.forEach((side, k) => { for (const i of Object.keys(side)) {
    const o = side[i]; if (o.sp == null) o.sp = cfg.picks[k][i];
    if (o.sp !== cfg.picks[k][i] || i >= cfg.size) { delete side[i]; continue; }
    units[k + '.' + i] = o.ids; ls[k + '.' + i] = { sp: index.pokemon[o.sp]?.index, m: o.ids.map(moveName) };
  } });
  try { localStorage.setItem(LS_MOVES, JSON.stringify(ls)); } catch {}
  try {
    const u = new URL(location.href), v = formatMovesParam({ all: cfg.movesAll, units }, moveName);
    if (v) u.searchParams.set('moves', v); else u.searchParams.delete('moves');
    history.replaceState(null, '', u);
  } catch {}
  const any = Object.keys(units).length > 0; $('s-mvreset').hidden = !any;
}
let moveCatalogCache = null;
function moveCatalog(species) {
  const S = { data: pack.data, rules: {} };
  moveCatalogCache ??= Object.keys(pack.data.moves).map(Number).filter(id => pack.data.moves[id]?.name).map(id => {
    const mv = pack.data.moves[id], info = describeMove(core, pack, S, id), n = shapeCells(S, mv).length;
    const ty = typeof mv.type === 'number' ? (TYPE_NAMES[mv.type] ?? String(mv.type)) : mv.type;
    return { id, name: moveName(id), type: ty, power: info?.power ?? 0, range: info?.self ? 'self' : n ? n + (n === 1 ? ' cell' : ' cells') : 'no range', desc: (info?.effects || []).join('; ') || (info?.cat ? String(info.cat) : '') };
  });
  const dex = pack.data.design?.[species]?.dex, ls = dex !== undefined ? pack.levels?.learnsets?.[dex] : undefined, learn = new Map();
  for (const r of ls?.level ?? []) if (!learn.has(r.move)) learn.set(r.move, 'Lv ' + r.lv + (r.lv > cfg.level ? ' (later)' : ''));
  for (const m of ls?.tm ?? []) if (!learn.has(m)) learn.set(m, 'TM');
  return moveCatalogCache.map(c => ({ ...c, learn: learn.get(c.id) || '' }));
}
const TYPE_NAMES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
function movesRow(k, i, u) {
  if (!cfg.levels || !pack.levels || cfg.movesRaw) return i === 0 ? '<div class="mvrow"><button class="mvhint" title="Moves are part of the Levels rules: click to turn Levels on">Turn on Levels to choose moves</button></div>' : '';
  const m = movesOf(k, i, u.species, u.id), names = m.ids.filter(x => x != null).map(moveName).join(' · ') || '(no moves)';
  return `<div class="mvrow"><button class="mvb${m.custom ? ' custom' : ''}" data-k="${k}" data-i="${i}" title="${m.custom ? 'Custom moves (click to change)' : 'Normal Levels moves (click to choose any moves)'}: ${esc(names)}"><b>Moves</b> ${m.custom ? '* ' : ''}${esc(names)}</button>${m.custom ? `<button class="mvr" data-k="${k}" data-i="${i}" title="Back to the normal Levels moves" aria-label="Reset moves">&#8634;</button>` : ''}</div>`;
}
async function chooseMoves(k, i, u) {
  const cur = movesOf(k, i, u.species, u.id), def = skirmishLevelFields(core, pack, u.species, cfg.level, u.id).moves;
  const r = await pickMoves({ title: `Moves for ${index.pokemon[u.species].name} (Lv ${cfg.level})`, current: cur.ids, defaults: def, catalog: moveCatalog(u.species), root: DATA });
  if (!r) return;
  const ids = r.filter(x => x != null), same = ids.length === def.filter(x => x != null).length && ids.every((x, j) => x === def[j]);
  if (same && !cfg.movesAll?.length) delete cfg.moves[k][i]; else cfg.moves[k][i] = { sp: cfg.picks[k][i], ids };
  refreshSetup();
}
function refreshSetup() {
  const grid = grids.get(cfg.mapId), mx = maxArmy(grid);
  $('s-sizev').textContent = cfg.size;
  $('s-note').textContent = mx < cfg.size ? `This map only has room for ${mx} per side.` : '';
  $('s-seed').value = cfg.seed;
  fillPicks(); savePicks();
  const a = currentArmies(), sides = a.sides;
  setArmyOrder(sides);                                     // first army = the player's (blue), then red, green, orange
  $('s-armies').innerHTML = sides.map((s, k) => {
    const who = cfg.mode === 'hotseat' ? `Player ${k + 1}` : cfg.mode === 'aivai' ? 'AI' : (k === 0 ? 'You' : 'AI');
    const slots = a.units.filter(u => u.side === s).map((u, i) =>
      `<div class="slot">${chip(u.species)}<div class="wcol"><select data-k="${k}" data-i="${i}" title="Slot ${i + 1}">${monOptions}</select>${warlordLine(u, k, i)}${itemSelect(k, i)}${movesRow(k, i, u)}</div></div>`).join('');
    return `<div><div style="color:${sideCss(s)}"><b>${sideLabel(s)}</b> <span class="dim">(${who})</span></div>${slots}</div>`;
  }).join('');
  $('s-armies').querySelectorAll('select.it').forEach(sel => { const k = +sel.dataset.k, i = +sel.dataset.i; sel.value = cfg.items[k][i] ?? -1; sel.onchange = () => { cfg.items[k][i] = +sel.value; }; });
  $('s-armies').querySelectorAll('select:not(.it)').forEach(sel => {
    const k = +sel.dataset.k, i = +sel.dataset.i;
    sel.value = cfg.picks[k][i];
    sel.onchange = () => {
      cfg.picks[k][i] = +sel.value; cfg.fixedW[k][i] = undefined; delete cfg.moves[k][i]; savePicks();
      refreshSetup();                                    // the default warlords are drawn again for the new line-up
    };
  });
  $('s-armies').querySelectorAll('button.wl').forEach(b => { b.onclick = () => chooseWarlord(a, +b.dataset.k, +b.dataset.i); });
  $('s-armies').querySelectorAll('button.mvb').forEach(b => { const k = +b.dataset.k, i = +b.dataset.i; b.onclick = () => chooseMoves(k, i, a.units.filter(u => u.side === a.sides[k])[i]); });
  $('s-armies').querySelectorAll('button.mvr').forEach(b => { b.onclick = () => { delete cfg.moves[+b.dataset.k][+b.dataset.i]; refreshSetup(); }; });
  $('s-armies').querySelectorAll('button.mvhint').forEach(b => { b.onclick = () => $('s-levels').click(); });
  syncMoves();
  schedulePreview();
  if (!chipsMeasured) chipsMeasured = preloadBigArt(DATA, index.pokemon).then(refreshChips);
}

// ---------- live map preview (the real Stage, behind the setup card) ----------
let previewSeq = 0, previewChain = Promise.resolve(), previewMap = null, previewObjects = null;
function schedulePreview() {
  const my = ++previewSeq;
  previewChain = previewChain.then(() => runPreview(my)).catch(e => console.warn('preview failed', e));
}
async function runPreview(my) {
  if (my !== previewSeq) return;                         // superseded by a newer request (or the battle started)
  const a = currentArmies(), entry = index.maps.find(m => m.id === cfg.mapId);
  if (previewMap !== cfg.mapId) {
    if (!(await stage.loadMap(entry, a.grid))) return;
    previewMap = cfg.mapId; previewObjects = null;
    if (my !== previewSeq) return;
  }
  stage.clearUnits();
  if (pack.gimmicks) {                                   // the battle's object set for this seed (the scenario removal draws), as the battle will start with it
    const okey = cfg.mapId + ':' + cfg.seed;
    if (previewObjects !== okey) {
      previewObjects = okey;
      try { const B = core.newBattle(makeSetup(core, pack, a.grid, a.units, a.sides, undefined, setupOpts()), cfg.seed); await stage.setObjects(objectItems(core, B)); stage.syncMapGroups(B.objects, true); }
      catch (e) { console.warn('[skirmish] object preview failed', e); }
      if (my !== previewSeq) return;
    }
  }
  const sideSlots = startSides(a.grid), used = new Set(a.units.map(u => `${u.x},${u.y}`));
  for (const [side, slots] of sideSlots) {                // every side's start cells, in its colour; the ones in use are brighter
    const fighting = a.sides.includes(side), col = fighting ? parseInt(sideCss(side).slice(1), 16) : 0x9aa3b2;   // unused start groups grey
    stage.setMarks(`start${side}a`, slots.filter(s => used.has(`${s.x},${s.y}`)), col, 0.55);
    stage.setMarks(`start${side}b`, slots.filter(s => !used.has(`${s.x},${s.y}`)), col, fighting ? 0.22 : 0.15);
  }
  for (const u of a.units) {
    const e = index.pokemon[u.species];
    const v = await stage.addUnit({ ...u, hp: 1 }, e, e.name, 1);
    v.hpSprite.visible = false;
    if (my !== previewSeq) { stage.clearUnits(); return; }
  }
}

// ---------- battle lifecycle ----------
const setupOpts = () => ({ mapId: cfg.mapId, timeoutDraw: cfg.timeoutDraw, stock: RUN, tutorialSide: RUN && runBattle?.tutorial ? runBattle.sides[1] : undefined, aiDifficulty: RUN ? runBattle?.difficulty : undefined, levels: !!pack.levels && (RUN ? !!runBattle?.levels : cfg.levels) });   // pack.levels = the design data is loaded (loadLevelsPack)
const levelsOn = () => RUN ? !!runBattle?.levels : cfg.levels;
async function startBattle() {
  game?.destroy(); game = null;
  previewSeq++; await previewChain;                       // let any in-flight preview finish, then drop it
  stage.clearUnits(); stage.clearMarks(); previewMap = null; previewObjects = null;
  stage.controls.autoRotate = false; stage.weather.set(null); window.previewWeather?.();   // the preview ends: the battle's own syncWeather takes over
  document.body.classList.remove('setup'); stage.resize();   // the battle frames the camera for the normal view size
  if (levelsOn()) { try { await loadLevelsPack(core, pack, index.pokemon); } catch (e) { return fatal(`<h1>Levels data missing</h1><p><code>${esc(e.message)}</code></p>`); } }
  if (!levelsOn()) { setTipTexts('skill', null); setTipTexts('passive', null); setTipTexts('abilityNote', null); }   // the design texts belong to the levels rules only
  fillPicks(); book?.setForms(RUN ? runBattle?.forms : null);   // wardrobe forms of the run's warriors (WarlordBook.artId)
  const a = RUN ? runBattle : currentArmies(), mapEntry = RUN ? runBattle.mapEntry : index.maps.find(m => m.id === cfg.mapId);
  $('setup').hidden = true; $('end').hidden = true;
  const setup = makeSetup(core, pack, a.grid, a.units, a.sides, undefined, setupOpts());
  if (!RUN) a.sides.forEach((s, k) => a.units.filter(u => u.side === s).forEach((u, i) => { const it = cfg.items[k][i]; const v = it >= 0 && setup.units.find(x => x.id === u.id); if (v) v.item = it; }));   // setup-screen items (default none)
  if (levelsOn() && !RUN) setup.units = setup.units.map(v => ({ ...v, ...skirmishLevelFields(core, pack, v.species, cfg.level, v.id) }));   // Skirmish levels: every unit at the chosen level with its learnset moves
  // per-unit moves chosen in the setup screen (or ?moves=): the core battle gets exactly these four slots (a lab: any move)
  if (levelsOn() && !RUN) a.sides.forEach((sd, k) => a.units.filter(u => u.side === sd).forEach((u, i) => { const m = movesOf(k, i, u.species, u.id), v = m && setup.units.find(x => x.id === u.id); if (v) v.moves = m.ids; }));
  if (RUN) setup.units = setup.units.map(v => (v.side === a.sides[0] ? a.units.find(u => u.id === v.id) : v));   // run mode: the player's units keep only the run's held / inventory item (no default stock)
  $('st-msg').textContent = 'Loading battlefield...';
  setArmyOrder(a.sides);
  const g = new Game({ core, pack, stage, pokemon: index.pokemon, mapEntry, grid: a.grid, setup, sides: a.sides,
    seed: cfg.seed, mode: cfg.mode, ui, book, levels: levelsOn(), trackerCfg: levelsOn() && RUN ? { uidOf: Object.fromEntries(runBattle.units.filter(u => u.uid !== undefined).map(u => [u.id, u.uid])) } : null, onEnd: RUN ? runEnd : showEnd, intro: SPLASH ? () => splashGo : g2 => scenes.vsIntro(g2) });
  g.runMode = RUN;   // single-player run: the map tag / map id are player-hidden outside debug mode (docks.tags)
  if (RUN && runBattle.enemyWarlord != null) g.sideInfo = { [a.sides[1]]: { warlord: runBattle.enemyWarlord } };
  else if (RUN) g.sideInfo = {};                               // run battles are never 'Wild' headers (only wild-kind fights are)
  g.onLoad = k => { if (k === 'done') { loadMsg?.done(); if (SPLASH) window.parent.postMessage({ type: 'sp-ready' }, location.origin); } else loadMsg?.step(LOAD_STEPS[k]); };   // Game.start reports 'units' (placing them) and ends the line before the VS intro
  game = g;
  try { await g.start(); window.sfx?.battleStart(g.S); }
  catch (e) { console.error(e); fatal(`<h1>Could not start the battle</h1><p><code>${esc(e.message)}</code></p>`); return; }
  loadMsg?.done(); loadMsg = null;
  for (const id of ['top', 'left', 'right']) $(id).hidden = false;
  docks.show(true); docks.invalidate(); lower.show(true);
  stage.resize(); window.applyLabWeather?.(); g.hud();
  $('st-msg').textContent = '';
}
// ---------- run mode (?run=1): battle from sessionStorage 'sp.battle', result to the parent page ----------
const runPost = msg => (window.sfx?.battleEnd(), window.parent !== window ? window.parent.postMessage({ type: 'sp-battle', ...msg }, location.origin) : console.log('[run mode] result', msg));
// Dynamic import with one retry (a dropped connection must not leave a blank page); on failure show the URL on screen.
async function importRun() {
  const url = new URL('./runmode.js', import.meta.url).href;
  for (let i = 0; ; i++) {
    try { return await import(url); } catch (e) {
      if (i === 0) { await new Promise(r => setTimeout(r, 400)); continue; }
      console.error('[run mode] import failed', url, e);
      fatal(`<h1>Could not load run mode</h1><p>Failed to load <code>${esc(url)}</code>: <code>${esc(e.message)}</code></p><p>Reload the page; if it persists, restart the lab server.</p>`);
      throw e;
    }
  }
}
async function startRunBattle() {
  loadMsg?.step(LOAD_STEPS.board);   // generated or ROM arena: its board is built from here (setupGeneratedBoard, then the map mesh in Game.start)
  const { prepareRun } = await importRun();
  lower.onSkip = r => runPost({ skip: r });   // debug-mode Menu entries Skip win / Skip lose (lowerdock.js); Quit run is the regular Menu > Quit (lower.onQuit)
  try {
    const payload = JSON.parse(sessionStorage.getItem('sp.battle')); payload.army = {};
    if (payload.gen) { const { setupGeneratedBoard } = await import('./genboard.js'); payload.request.arena = await setupGeneratedBoard({ index, grids, pack, gen: payload.gen, DATA }); 
      // DEBUG HOOK (generated arena bug reports): window.__genBoardDump() -> JSON string: the recipe, the battle request (army units, node) and the board as the route lab's authored-map JSON (tile ids + objects, nothing else from the ROM).
      window.__genBoardDump = () => { const gen = payload.gen, r = payload.request || {}, units = u => (u || []).map(x => ({ id: x.id ?? x.species, level: x.level, uid: x.uid, side: x.side })); const out = { dump: 'generated-board', recipe: gen.recipe, node: r.node ?? r.nodeId ?? null, seed: gen.recipe?.seed ?? null, arena: r.arena, request: { player: units(r.player), enemy: units(r.enemy) }, authored: { format: 1, kind: 'authored-map', name: gen.id, family: gen.recipe.family, w: gen.g.W, h: gen.g.H, shell: gen.g.board[0][0].split(':')[0], tileSize: 1, tiles: gen.g.board, objects: gen.g.objects || [], objectsRun: true }, zones: gen.g.layout?.zones || null }; const t = JSON.stringify(out); console.log(t); return t; }; }   // generated arena (single-player)
    runBattle = prepareRun(core, { index, grids, pack, army: Object.fromEntries((payload.held || []).map(([u, i]) => [u, i])) }, payload);
    const ids = (await (await fetch('../singleplayer/trainers.json')).json().catch(() => ({}))).warlords;
    const w = (await importRun()).trainerIdentity(payload.request, runBattle.units, ids);
    runBattle.enemyWarlord = w;                                         // plain trainer: header / results name + portrait of this warlord (docks.army)
  } catch (e) { console.error(e); return fatal(`<h1>No battle request</h1><p><code>${esc(e.message)}</code></p>`); }
  cfg.mapId = runBattle.mapEntry.id; cfg.seed = runBattle.seed; cfg.mode = 'ai'; cfg.lock = true;
  await startBattle();
}
async function runEnd(g) {
  const { resultOf } = await importRun(), sum = g.summary(), res = resultOf(core, g, runBattle);
  await scenes.ending(g, sum, { noResult: true });                                                              // run mode: Victory / Defeat banner only; the battle's own results scene is removed (XP / level-up screen of the parent follows); `res` goes to the parent below, unchanged
  runPost({ result: res, map: runBattle.mapEntry.id });
}
async function showEnd(g) {
  const sum = g.summary(), bar = () => ui.showBar(sum, {
    onRematch: () => startBattle(),                         // same map, line-ups and seed
    onNew: () => { if (!cfg.lock) { cfg.seed = randSeed(); cfg.picks = [[], []]; cfg.fixedW = [[], []]; } showSetup(); },
    onCopy: copyReplay,
    onResult: async () => { $('end').hidden = true; await scenes.ending(g, sum, {}); bar(); },
  });
  await scenes.ending(g, sum, {});
  if (game === g) bar();
}
async function copyReplay() {
  const text = JSON.stringify(game.replayJson());
  try { await navigator.clipboard.writeText(text); $('e-msg').textContent = `Replay copied (${text.length} chars).`; }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {}
    ta.remove(); $('e-msg').textContent = ok ? 'Replay copied.' : 'Clipboard blocked; replay is in the console.';
    if (!ok) console.log(text);
  }
}

boot();
