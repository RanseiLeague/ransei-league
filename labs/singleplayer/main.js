// Single-player lab (SP-2): screens over the run engine (core/src/run.ts). The UI holds NO game rules: every number below comes from the engine
// (newRun / pickStarter / pickWarrior / starterLink / runJumpTo ...) or the decoded ROM tables.
// DS look: ROM background (uiart bg_usual_lo), DS blue window palette (Tip PANELS.blue), the game's own fonts for all text, type icons / big art / portraits from the ROM.
import '../shared/touchGuard.js';
import '../shared/sound/boot.js';
import { GENDER_FILL, genderChar } from '../shared/gender.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { dsUnit } from '../shared/fitscale.js';
import { roleSpec } from '../shared/typescale.js';
import { dsText, dsFonts, infoGlyph } from '../shared/dsui/dsText.js';
import { txt, txtButton } from '../shared/text.js';
import '../shared/dsui/dsAudit.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGauge } from '../shared/gauge.js';
import { loadTypeIcons, typeIcon } from '../shared/typeicons.js';
import { loadWarlordBook } from '../shared/warlords.js';
import { loadBadgeArt } from '../shared/badgeart.js';
import { preloadBigArt } from '../shared/bigart.js';
import { Tip, statChip } from '../skirmish/tip.js';
import { loadDataPack } from '../skirmish/datapack.js';
import { initDomButtons, dsButton } from '../shared/dsui/domButton.js';
import { installDebugMode, onDebugChange } from '../shared/debugmode.js';
import { note as noteAction } from '../shared/bugreport.js';
import { TITLE_BACKDROP, WORLD_SCREENS, backdropForRun, applyBackdrop } from './backdrops.js';
/** Working name of the game: the title splash and nothing else reads it (rename here). */
export const GAME_NAME = 'Ransei League';

const params = new URLSearchParams(location.search);
let DATA = params.get('data') || '../../_out/viewer/'; if (!DATA.endsWith('/')) DATA += '/';
const DEC = '../../_out/data/decoded/', app = document.getElementById('app');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const j = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ': HTTP ' + r.status); return r.json(); };
export const S = { DATA, app, esc, run: null, seed: 0 };
installDebugMode({ root: DATA, k: () => S.k || 2 });   // Konami code toggles debug mode (shared/debugmode.js); default OFF
onDebugChange(() => { if (['title', 'map', 'world', 'summary'].includes(S.screen)) go(S.screen); });   // the screens with debug panels redraw

/** Text in the game font (DS px x k) via the shared ds.text (labs/shared/dsui/dsText.js): one line, squeezed to the container if wider (never overflows). small = the 8x11 label font. */
export function t(str, { small, fill = '#ffffff', halo = '#303030', k, role, ...rest } = {}) {
  if (!role) role = small ? 'body' : 'title';   // the type-scale role of the font (small = body, regular = title)
  if (k !== undefined) throw new Error('t(): a numeric k is not allowed; the role decides the size (docs/TEXT_STANDARD.md)');
  const { maxWidth, maxLines, align, nowrap } = rest; return txt(str, role, { fill, halo, ...(maxWidth != null ? { maxWidth } : {}), ...(align ? { align } : {}), ...(maxLines > 1 ? { maxLines } : {}), nowrap: nowrap ?? !(maxLines > 1 || /\S+( +\S+){4,}/.test(String(str))) });
}
/** Body scale for helpers that take a numeric `k` (nameTag, genderMark, tables): the TYPE SCALE body role's k. */
export const BK = () => roleSpec('body').k;
/** Wrapping text of a type-scale role (several lines allowed, centred unless align is set): the message / prompt / paragraph twin of t(). */
export const tr = (str, role, o = {}) => txt(str, role, o);   // standard path: wrap, then whole-k step down, then ellipsis (never squeezed)
/** t() squeezed to at most `max` CSS px wide (explicit box). */
export function tFit(str, opts = {}, max = 190) { return t(str, { ...opts, maxWidth: max }); }
window.__dsAuditHover = true;   // singleplayer opts in to the 'hover without click' audit
let dsBtns = false;   // set once the cell atlas + ROM font are loaded (loadAll)
/** DOM element. FONT RULE: a button whose only child is a string becomes a DS cell button with the label in the ROM font (never native text). */
export function el(tag, cls, ...kids) {
  if (tag === 'button' && dsBtns && kids.length === 1 && typeof kids[0] === 'string') { const b = txtButton(kids[0], null, { frameK: S.k }); if (cls) b.classList.add(...cls.split(' ').filter(Boolean)); return b; }
  const e = document.createElement(tag); if (cls) e.className = cls; for (const x of kids) if (x != null) e.append(x); return e; }
export const typeBadges = ids => { const s = el('span', 'line'); s.innerHTML = ids.filter(i => i < 17).map(i => typeIcon(DATA, i, S.k, TYPE_NAMES[i])).join(' '); return s; };
/** NICKNAMES (core nickname.ts displayName): what a PLAYER unit is called on screen: its nickname, else the species name. Dex / Movedex and enemies keep species names (never pass them here). */
export const unitName = u => S.core.displayName(u, S.D.species[u?.species]?.name ?? '?');
export const TYPE_NAMES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];

/** 'i' chip: hover shows the ROM Tip (kind 'skill' | 'ability'), click pins it. */
export function infoChip(kind, id, title, move = null) {
  const i = el('i', 'info'); i.append(infoGlyph()); i.tabIndex = 0; i.setAttribute('aria-label', title + ' details');
  i.onpointerenter = e => { if (e.pointerType === 'mouse') Tip.show(kind, id, i.getBoundingClientRect(), { title, move, pin: false, el: i }); };
  i.onclick = e => { e.stopPropagation(); Tip.show(kind, id, i.getBoundingClientRect(), { title, move, pin: true, el: i }); };
  return i;
}
/** A ROM move (Waza index) as the UI shows it: in a Levels run the MoveDef the battle uses (core withDesignMoves: Gen V type / accuracy, effectivePower = Gen V power, else scaled ROM power; S.lvMoves from
 *  levels.js loadLevelsData), otherwise the raw ROM row. Marked `lv` so the Tip prefers this accuracy over Waza.json's. */
export function romMoveShown(i) {
  const raw = S.bdata?.moves[i], d = S.run?.levels && S.lvMoves?.[i];
  if (!raw || !d) return raw;
  return { ...raw, type: d.type, power: d.power > 0 ? S.core.effectivePower(S.core.resolveLevelsConfig?.(S.D.levels?.cfg), d) : 0, accuracy: d.acc, acc: d.acc, lv: true };
}
/** The species' attack as the plate shows it: type icon, name, power; hover shows the ROM move Tip (range grid), click pins it. */
export function moveRow(id) {
  const mv = romMoveShown(S.bdata?.species[id]?.move); if (!mv) return el('span');
  const r = el('div', 'line mv'); r.style.gap = '4px'; r.innerHTML = typeIcon(DATA, mv.type, S.k, TYPE_NAMES[mv.type]);
  // each text sits in its own non-shrinking wrapper: dsText gives a text in a flex row only what its siblings leave (dsText availOf), which squeezed 'Ember' to a few pixels beside 'Pow 26' in a narrow card;
  // now the row wraps instead, and both texts keep the same whole-number scale
  const box = x => { const w = el('span', 'mvt', x); w.style.cssText = 'display:flex;flex:none;max-width:100%'; return w; };
  const pw = el('span', 'mvt', box(t('Pow ' + (mv.power ?? '-'), { role: 'body', fill: '#9ab' })), infoChip('move', mv.id, mv.name, mv)); pw.style.cssText = 'display:flex;flex:none;align-items:center;gap:4px';   // Pow + the i chip wrap together
  r.append(box(t(mv.name, { role: 'body', fill: '#ffffff' })), pw); return r;
}
/** 'i' chip with a plain DS note (Link explanations: our own wording, not ROM text). */
/** A label (any nodes) with its 'i' chip on the SAME line directly after it: ONE nowrap unit, so a chip never wraps onto its own line. Use it wherever a chip explains something (labs/singleplayer rule). */
export const tagged = (...nodes) => { const s = el('span', 'tag'); s.append(...nodes.filter(Boolean)); return s; };
// ---- GENDER SYMBOL (design choice, not ROM: Gen V genders; the glyphs are the ROM font's own male / female signs, font.json unicode map): right after the name on the same line, one nowrap unit, genderless shows nothing.
/** The gender sign node for 'male' | 'female' (null for genderless / unknown). */
export const genderMark = (g, { role = 'body' } = {}) => GENDER_FILL[g] ? txt(genderChar(g), role, { fill: GENDER_FILL[g], nowrap: true }) : null;   // the sign is drawn at the role of the name it follows (default body); small / k options of older callers are gone
/** A name followed by its gender sign as ONE nowrap unit (just the name when there is no sign). `extra` nodes (chips) follow the sign. */
export const nameTag = (name, g, { role = 'body' } = {}, ...extra) => { const m = genderMark(g, { role }), n = txt(name, role, { nowrap: true }); return m || extra.length ? tagged(n, m, ...extra) : n; };
/** The gender to show for a unit-like: its stored one; an offer without a uid (starter / wild / reward pick) shows the gender the unit WILL get (core rollGender with the run's next uid). Else null. */
export const genderOf = u => u?.gender ?? (u && u.uid === undefined && S.run?.levels && S.core?.rollGender ? S.core.rollGender(S.run, S.D, u.species, S.run.nextUid) : null);
export function noteChip(text) {
  const i = el('i', 'info'); i.append(infoGlyph()); i.onpointerenter = e => { if (e.pointerType === 'mouse') Tip.note(i, text); }; i.onclick = e => { e.stopPropagation(); Tip.note(i, text, { pin: true }); }; return i;   // lifecycle lives in tip.js
}
/** Plain-words Tips for the single-player stats and Link (short factual wording; HP / Attack / Defense / Speed come from labs/shared/tiptext.js, the ROM rules). */
export const LINK_TIP = 'Link is the bond between a Pokémon and its warrior, from 0 to 100. A higher Link raises all of the Pokémon\'s stats, but each pair has a best Link it can never go above. Link grows from battles, from resting and from Link items.';
export const BEST_LINK_TIP = 'The highest Link this Pokémon can reach with this warrior. ' + LINK_TIP;
export const START_LINK_TIP = 'The Link this Pokémon starts at with this warrior (never above the pair\'s best Link). ' + LINK_TIP;
export const linkChip = text => noteChip(text ?? LINK_TIP);
/** The four base stats as a two-column grid, each name followed by an 'i' chip with its Tip (HP, Attack, Defense, Speed). */
export function statGrid(sp, k) {
  const g = el('div', 'grid');
  for (const [n, v] of [['HP', sp.hp], ['Attack', sp.atk], ['Defense', sp.def], ['Speed', sp.spd]]) g.append(el('span', 'line', t(n, { role: 'label' }), statChip(n, v)), el('span', '', t(v, { role: 'body' })));
  return g;
}
/** DOUBLE-SUBMIT GUARD. once(fn) wraps a pick / confirm handler: the first activation locks the screen (S.lock + app pointer-events off) until the next show() re-render; later clicks / keys are ignored.
 *  fn returns false (or throws) to give the lock back (cancelled confirm, error shown). A 'run phase is X, expected Y' error (a stale event after the phase moved on) is swallowed and the screen re-routed from the engine state. */
export function once(fn) {
  return function (...a) {
    if (S.lock) return; lock(true);
    const bail = e => { lock(false); if (e) failed(e); };
    try { const r = fn.apply(this, a); if (r && r.then) return r.then(v => { if (v === false) lock(false); return v; }, bail); if (r === false) lock(false); return r; } catch (e) { bail(e); }
  };
}
const lock = on => { S.lock = on; app.style.pointerEvents = on ? 'none' : ''; };
const PHASE_ERR = /^run phase is /;
/** Stale-phase errors re-route silently from the engine state; anything else is rethrown (or shown by the caller's own handler). */
function failed(e) { if (PHASE_ERR.test(e?.message ?? '')) { import('./flow.js').then(f => f.next()); return; } throw e; }
/** Catch handler for screens that show engine errors inline: unlocks, re-routes on a stale phase, else prints the message into `msg`. */
export function failMsg(msg, e) { lock(false); if (PHASE_ERR.test(e?.message ?? '')) { import('./flow.js').then(f => f.next()); return; } msg.replaceChildren(t(e.message, { role: 'body', fill: '#ffb0a0' })); }
// QA F9: while a modal (a DS panel .overlay, the cleared card) is open the screen behind it is inert: its buttons leave the focus order and take no clicks.
new MutationObserver(() => { app.inert = !!document.querySelector('body > .overlay, .clearedcard'); }).observe(document.body, { childList: true, subtree: true });
export const show = (...kids) => { lock(false); Tip.hideAll(); app.replaceChildren(...kids); import('./save.js').then(m => m.saveNow()); };   // autosave on every screen render (save.js)

const SCREENS = { title: './title.js', starter: './starter.js', warrior: './warrior.js', summary: './summary.js', map: './map.js', world: './world.js', end: './end.js', shop: './shop.js', lessons: './lessons.js', wild: './wild.js', event: './event.js', reward: './reward.js', evolution: './evolution.js', evoreveal: './evoreveal.js', army: './army.js',  rival: './rival.js', recruit: './recruit.js', warriorcamp: './warriorcamp.js', wandering: './wandering.js', gamecorner: './gamecorner.js', gift: './gift.js', legend: './legend.js', wardrobe: './wardrobe.js', results: './results.js', moveprompt: './moveprompt.js', hallentry: './hallentry.js', nickname: './nickname.js', hall: './hall.js' };
export async function go(name, arg) { Tip.hideAll(); S.screen = name; noteAction('screen ' + name); window.sfx?.scene(name, { late: (S.run?.stage ?? 0) >= 7, ...(arg && typeof arg === 'object' ? arg : {}) }); applyBackdrop(name === 'title' ? TITLE_BACKDROP : WORLD_SCREENS.has(name) && S.run ? backdropForRun(S.core, S.D, S.run) : null); const m = await import(SCREENS[name]); m.default(S, arg); }

/** Load the engine, ROM tables, fonts, art books into S (shared by the run and the map lab). */
export async function loadAll() {
  S.k = dsUnit(innerWidth, innerHeight);   // 1 | 2 | 3, whole numbers (labs/shared/fitscale.js; phones get a >= 1024 x 600 layout viewport from the same module)
  try {
    S.core = await import('../../core/dist/core.js');
    S.arenaInit = import('../shared/mapsetup.js').then(m => m.initMaps(S.core)).then(svc => (S.arenaSvc = svc), () => null);   // generated arenas: starts in the background; null = no tile library, the arena table stays
    const [Pokemon, Warlord, Item, Waza, dat, idx] = await Promise.all([j(DEC + 'Pokemon.json'), j(DEC + 'Warlord.json'), j(DEC + 'Item.json'), j(DEC + 'Waza.json'),
      fetch('../../_out/fs/data/Pokemon.dat').then(r => { if (!r.ok) throw new Error('Pokemon.dat: HTTP ' + r.status); return r.arrayBuffer(); }), j(DATA + 'index.json')]);
    const dv = new DataView(dat), n = dv.getUint32(0x25c0, true), evo = Array.from(new Uint8Array(dat, 0x25c4, n));
    S.D = S.core.runDataFrom({ Pokemon, Warlord, Item, Waza }, evo); S.pokemonRows = Pokemon; S.index = idx.pokemon; S.warlordRows = Warlord;
    [S.font, S.small] = await Promise.all([loadGameFont(DATA, 'font'), loadGameFont(DATA, 'small'), loadTypeIcons(DATA)]);
    dsFonts(S.font, S.small); await initDomButtons(DATA, S.font); dsBtns = true;
    S.book = await loadWarlordBook({ root: DATA, rows: Warlord }); S.badgeArt = await loadBadgeArt(DATA);   // Gym badge art (null without the built ROM art: the head icon stands in)
    S.bdata = (await loadDataPack(S.core, idx.pokemon)).data;   // battle tables (moves, range shapes) for the move Tip
    S.gauge = await loadGauge(DATA);   // ROM gauge for the XP bar (art audit C1); null without a pack
    S.tipDocks = { font: S.font, small: S.small, up: await loadAtlas(DATA, 'up') };   // also used by levels.js newMoveTip (the same Tip canvas for moves that have no ROM text)
    Tip.init({ root: DATA, getData: () => S.bdata, docks: S.tipDocks });
  } catch (e) {
    if (window.__errorbox && await window.__errorbox.loadFailed(e)) throw e;   // packaged site: the update / rebuild prompt (labs/shared/errorbox.js), no dev wording
    const box = document.createElement('div'); box.className = 'win err'; box.dataset.dsFontOk = 'boot failure message: the ROM font itself may be what failed to load'; box.append('Could not load the lab data: ' + e.message + '. Build core (cd core && npm run build) and the data pack with your own ROM (launchers/build.command), then reload.'); app.replaceChildren(box);
    throw e;
  }
}
/** Published site only: the pack is served by the service worker. A page opened without its control (first visit, a hard reload on iOS) would fetch _out/ from the network and 404: wait for control, else reload once. */
async function waitForPackServer() {
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || !('serviceWorker' in navigator) || navigator.serviceWorker.controller) return;
  const note = document.createElement('div'); note.textContent = 'Preparing offline data...'; note.dataset.dsFontOk = 'pre-boot note: the ROM font is not loaded yet'; note.style.cssText = 'position:fixed;left:0;right:0;top:40%;text-align:center;color:#fff;font:14px monospace'; document.body.append(note);
  try { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(r => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); setTimeout(r, 2500); }); } catch {}
  note.remove();
  if (!navigator.serviceWorker.controller) { let again = false; try { again = sessionStorage.getItem('cq.swReload') === '1'; sessionStorage.setItem('cq.swReload', '1'); } catch {} if (!again) location.reload(); }
}
async function boot() {
  await waitForPackServer();
  await loadAll();
  if (params.get('stress')) (await import('./stress.js')).applyStress(S);
  window.__sp = S;
  import('./telemetry.js').then(m => m.startTelemetry()).catch(() => {});   // opt-in run reports: send last visit's abandoned-run report once (a no-op unless the player said yes)
  go('title');
}
if (!window.__spNoBoot) boot();
