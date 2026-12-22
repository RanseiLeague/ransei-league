// Shared flow + widgets for the run screens. The router `next()` reads ONLY the engine's run state (phase, pending, evolutions, current node).
import { el, t, go, show, typeBadges, noteChip, S } from './main.js';
import { designItem } from './levels.js';
import { areaNow, worldDue, clearedDue } from './worldgate.js';
import { infoGlyph } from '../shared/dsui/dsText.js';
import { txt } from '../shared/text.js';
import { Tip } from '../skirmish/tip.js';
export const stageName = s => s < 8 ? 'Gym ' + (s + 1) : s < 12 ? 'Elite ' + (s - 7) : 'Champion';
export const NODE = { trainer: 'Trainer battle', wild: 'Wild Pokémon', shop: 'Shop', event: 'Event', tutor: 'Move Tutor', relearner: 'Move Relearner', gym: 'Gym Leader', elite: 'Elite Four', champion: 'Champion' };
export const nodeLabel = n => n.rival !== undefined ? 'Rival Battle' : n.camp ? 'Warrior camp' : n.gc ? 'Game Corner' : NODE[n.type];   // camp = an event Route that offers warriors (core RunNode.camp)
export const isBattle = type => type === 'trainer' || type === 'gym' || type === 'elite' || type === 'champion';
export const evoSig = run => (run.evolutions ?? []).map(e => e.uid + ':' + e.to).join(',');
/** Where the run goes now: end screen, evolutions (once per distinct list, 'Later' defers), pending reward / event / wild, else the map. */
/** TEMPORARY UI skip of the post-battle reward pick (user 2026-11-15: XP is the reward). Core still offers it (run.pending kind 'reward' after a Gym / Elite boss); this mirrors core's private advance() so the pick is
 *  never shown. Remove together with the core reward code. Events (n.type 'event') keep their own pick screen. */
export function skipReward(run) {
  run.pending = null; S.core.skipNode(run);   // core advance(): follows the route graph (default successor; a fork leaves run.options open for the map)
}
/** The player pressed Enter on the world map (or a debug jump opened the stage): the area of the run's current stage is entered. UI-only, never saved. */
export const enterArea = run => { S.entered = { run, area: areaNow(run) }; };   // areaNow: HOME (-1) until the opening rival fight is done
/** The world screen shows when the run stands at the ENTRY of an area that was not entered in this session: run start, after every Gym boss, a resumed run at an entry (worldgate.js). */
export const atWorld = run => worldDue(run, S.entered);
/** The cleared card (cleared.js) over the current screen; Continue marks it seen and runs the router again. Returns true when the card was started (the caller stops). */
function showCleared(c) {
  if (!c || S.clearing) return !!c; S.clearing = true;
  import('./cleared.js').then(m => m.showCleared(S, c, () => { S.clearing = false; S.stageSeen = { run: S.run, stage: S.run.stage, done: S.run.status === 'won' }; S.crossfade = true; S.stampBadge = c.league ? null : S.run; next(); }));
  return true;
}
export function next() {
  const run = S.run, n = S.core.currentNode(run);
  if (run.pending?.kind === 'reward' && n.type !== 'event' && !(run.levels && run.army.some(u => u.pendingMoves?.length)) && !(run.evolutions?.length && evoSig(run) !== S.evoSeen) && !(run.levels && (run.pendingLevelUps?.length || S.before)) && !run.wardrobe?.length) skipReward(run);   // after the level-up / move / evolution screens have run
  if (run.phase === 'over') return showCleared(clearedDue(run, S.stageSeen)) || go(run.status === 'won' && run.levels && S.hofDone !== run ? 'hallentry' : 'end');   // the League cleared card comes before the end screen
  if (run.levels && run.namePending?.length) return go('nickname');   // NICKNAMES (core run.namePending): the one-time prompt of a Pokemon that just joined, before anything else
  if (run.pending?.kind === 'recruit') return go('recruit');
  if (run.pending?.kind === 'warriorCamp') return go('warriorcamp');
  if (run.pending?.kind === 'gameCorner') return go('gamecorner');
  if (run.pending?.kind === 'gift') return go('gift');   // run events (core run_events.ts): item gift / stone find
  if (run.pending?.kind === 'legend') return go('legend');
  if (run.wandering) return go('wandering');   // a warrior offers to help raise the Pokemon just recruited (core wanderingWarriorRoll)
  if (run.levels && (run.pendingLevelUps?.length || S.before)) return go('results');
  if (run.wardrobe?.length) return go('wardrobe');   // a warrior reached its next form (holder level 40 / 60): the alert follows the level-up screen   // S.before = XP snapshot of a battle just won (battle.js): the XP section shows even when nobody levelled up   // LEVELS (beta): XP summary, then the move prompts, then the evolutions
  if (run.levels && run.army.some(u => u.pendingMoves?.length)) return go('moveprompt');
  if (run.evolutions?.length && evoSig(run) !== S.evoSeen) return go('evolution');
  if (run.pending?.kind === 'reward') return go(n.type === 'event' ? 'event' : 'reward');
  if (run.pending?.kind === 'wild') return go('wild');
  if (run.pending?.kind === 'tutor' || run.pending?.kind === 'relearner') return go('lessons');   // the shared lesson store (lessons.js); a saved run reopens it from run.pending
  if (showCleared(clearedDue(run, S.stageSeen))) return;   // a Gym boss was just beaten: the cleared card, then the world
  return go(atWorld(run) ? 'world' : 'map');   // WORLD MAP: the world screen at a stage's entry, else the area map
}
export const itemName = id => designItem(id)?.name ?? S.D.items[id]?.name ?? 'Item ' + id;   // design items (Link Cable, Ice Stone) are string ids that exist only in the design data
/** Item name with an 'i' chip: hover shows the ROM item Tip, click pins it. */
/** fit: the name takes the row's remaining width (role body) and ellipsizes (the 'i' chip Tip carries the full name); not squeezed. */
export function itemChip(id, { fill = '#ffffff', k = S.k, fit = false } = {}) {
  const nm = () => fit ? txt(itemName(id), 'body', { fill, align: 'left', nowrap: true }) : txt(itemName(id), 'body', { fill, nowrap: true }), box = (...kids) => { const b = el('span', fit ? 'line fit' : 'line', ...kids); return b; };
  if (designItem(id)) return box(nm(), noteChip(itemName(id) + ': ' + designItem(id).note));   // no ROM item Tip exists for it: our own plain note   // no ROM item Tip exists for it: our own plain note
  const i = el('i', 'info'); i.append(infoGlyph()); i.tabIndex = 0; i.setAttribute('aria-label', itemName(id) + ' details');
  i.onpointerenter = e => { if (e.pointerType === 'mouse') Tip.show('item', id, i.getBoundingClientRect(), { title: itemName(id), pin: false }); };
  i.onmouseleave = () => Tip.leave(); i.onclick = e => { e.stopPropagation(); Tip.show('item', id, i.getBoundingClientRect(), { title: itemName(id), pin: true }); };
  return box(nm(), i);
}
export const money = n => el('span', 'line', t('Gold ' + n, { role: 'body', fill: '#ffd24a' }));
/** Sticky action row (QA F4 / F5): the screen's final buttons stay at the bottom edge of the window while a long screen (6 cards) scrolls; css .stickybar in index.html. */
export const actionBar = (...kids) => el('div', 'win line stickybar', ...kids);
/** Header window of every run screen: stage, node, gold, Team button. */
export function header(title, { army = true } = {}) {
  const { run } = S, k = S.k, h = el('div', 'win line hdr');
  h.append(t(title, { role: 'title' }), el('span', 'sp'), t(stageName(run.stage) + '  Route ' + ((run.stage + 1) * 100 + run.node + 1), { role: 'body' }), money(run.money));
  if (army) { const b = el('button', '', 'Team'); b.onclick = () => go('army', { back: S.screen }); h.append(b); }
  return h;
}
export const bigImg = async (sp, size) => { const { bigArt } = await import('../shared/bigart.js'); const d = el('div'); d.innerHTML = bigArt(S.DATA, S.index[sp], size, size); d.style.cssText = `width:${size}px;height:${size}px`; return d; };
export const preload = async ids => (await import('../shared/bigart.js')).preloadBigArt(S.DATA, ids.map(i => S.index[i]));
export const warriorName = id => id >= 0 ? (S.book?.label(id) ?? S.D.warlords[id].name) : 'No warrior';
/** Run an engine call that may throw, showing the message in the status line. */
export const attempt = (fn, onErr) => { try { fn(); return true; } catch (e) { onErr?.(e.message); return false; } };
/** Text in the game font wrapped at `max` characters, one canvas per line. */
export function tw(str, opts = {}) { const { role = 'title', ...o } = opts; return txt(str, role, o); }
