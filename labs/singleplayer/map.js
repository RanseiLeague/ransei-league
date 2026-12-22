// RUN MAP = the AREA MAP (areamap.js); the selected Route's action runs from here.
// Battle nodes call startBattle(request) of ./battle.js (SP-4); while that module is missing, 'Simulate win / loss' stand in (engine applyBattleResult).
import { el, t, go, show } from './main.js';
import { planBattle, chooseSquad } from './squad.js';
import { next, isBattle, evoSig, atWorld, enterArea } from './flow.js';
import { inHome } from './worldgate.js';
import { starterDone } from './homegraph.js';
import { crossfadeIn } from './motion.js';
import { loadCities, MENU, openPanel, ink } from './mapui.js';
import { txt } from '../shared/text.js';
import areaMap from './areamap.js';
import { selectedNode, viewRun, makePick, commitRoute } from './routepick.js';
import { S as GS } from './main.js';
import { debugOn, onDebugChange, dsConfirm } from '../shared/debugmode.js';
import { dsSelect } from '../shared/dsui/dsField.js';
import { dsButton, buttonWidth } from '../shared/dsui/domButton.js';
import { stageName } from './flow.js';
import { debugSetupButton } from './debugjump_button.js';
import { settingsPanel as playerSettings } from '../shared/settingspanel.js';
onDebugChange(() => { if (GS.screen === 'map' && GS.run) go('map'); });   // the Konami toggle redraws the menu bar (debug entries appear / vanish)
let battleMod;   // undefined = not tried, null = missing
async function battleModule() { if (battleMod === undefined) { try { battleMod = await import('./battle.js'); } catch { battleMod = null; } } return battleMod; }
/** The one battle launch (map 'Battle' and the rival 'Fight!'): squad screen only when the army exceeds the battle size, then the battle, then the post-battle screen. Returns false when the squad screen was cancelled. Throws on failure. */
export async function launchBattle(S, plan, mod = null) {
  const { core, D, run } = S, node = core.currentNode(run); mod ||= await battleModule(); let req = plan.request;
  if (!run.levels && plan.size < run.army.length) {   // LEVELS (beta): the whole army fights, no squad screen
    const sq = await new Promise(r => chooseSquad(plan, r)); if (!sq) return false; req = { ...req, player: sq }; }
  if (mod.playBattleNode) { if (await mod.playBattleNode(run, req) === 'won') { node.rival !== undefined ? go('rival', { result: true }) : next(); } else S.rivalFight = null; }
  else { const r = await mod.startBattle(req); if (r.quit) go('title'); else { core.applyBattleResult(run, D, r); next(); } }
  return true;
}
/** RUN MAP = the area map: the stage's real graph on its place's picture, one card for the selected Route with the Confirm button, the menu bar. The engine is unchanged. */
export default async function map(S) {
  const { core, D, run } = S, k = S.k;
  if (run.phase === 'over') return go('end');
  if (S.arenaInit && run.levels) { await S.arenaInit; if (S.arenaSvc) { try { S.arenaSvc.prefetch(run, run.stage); if (run.stage < 12) S.arenaSvc.prefetch(run, run.stage + 1); } catch (e) { console.warn('[maps] prefetch failed', e); } } }   // generated arenas: queue the boards of this area and the next in the background
  if (run.pending || (run.evolutions?.length && evoSig(run) !== S.evoSeen) || (run.levels && (run.pendingLevelUps?.length || S.before || run.army.some(u => u.pendingMoves?.length)))) return next();   // finish what is pending first
  if (atWorld(run)) return go('world');   // an area's entry always passes the world screen (run start, after a Gym boss); its Enter button calls enterArea
  await loadCities();
  const vrun = viewRun(run, S.routePick), sel = selectedNode(run, S.routePick);   // ROUTE PICK: the map shows the SELECTED open choice (UI only); the action button commits it (routepick.js)
  const home = inHome(run), starter = home && !starterDone(run);   // HOME (homegraph.js): Route 001 = the starter pick, Route 002 = the opening rival fight (engine stage 0, node 0)
  const node = core.currentNode(vrun), battle = !starter && isBattle(node.type), mod = battle ? await battleModule() : null, plan = battle ? planBattle(vrun) : null;
  const msg = el('div'), say = s => msg.replaceChildren(t(s, { role: 'body', fill: '#ffb0a0' }));
  let busy = false;
  const act = async () => {   // the hero button: one click does the whole step
    if (busy) return;
    if (starter) return go('starter');
    if (battle) {
      if (!plan.arena) return say(plan.error);
      commitRoute(core, run, sel); S.routePick = null;   // confirm = the only commit of a route choice (idempotent)
      if (node.rival !== undefined && S.rivalFight !== run.stage + '.' + run.node) return go('rival');   // rival Routes meet the opponent first; its 'Fight!' calls launchBattle itself
      busy = true; try { if (!await launchBattle(S, plan, mod)) busy = false; } catch (e) { busy = false; say('Battle failed: ' + e.message); }
    } else {
      commitRoute(core, run, sel); S.routePick = null;
      core.openNode(run, D);
      if (node.type === 'shop') (run.evolutions?.length && evoSig(run) !== S.evoSeen) ? next() : go('shop'); else next();
    }
  };
  const evoN = run.evolutions?.length ?? 0;
  const settingsPanel = c => { const b = el('button', '', 'Abandon run'); b.onclick = c.abandon; const r = el('button', '', 'Rules and mechanics'); r.onclick = async () => (await import('../dex/dex.js')).openDex({ inGame: true, k: S.k, data: S.DATA, tab: 'mechanics' }); return el('div', 'stack', playerSettings({ ink, dsButton, buttonWidth, el, k: c.k, debugExtra: debugSetupButton(c), viewReport: () => import('./telemetry.js').then(m => m.openViewer(c.k)) }), r, b); };   // Rules and mechanics = the Dex on its Mechanics tab, over the run (Back returns here)
  const debugPanel = () => {   // forced squad size / arena (S.debug; planBattle reads them only in debug mode) + the plan error
    const sz = dsSelect(['auto', 1, 2, 3, 4, 5, 6].map(v => ({ value: v === 'auto' ? '' : v, label: 'squad ' + v })), S.debug?.size || '', { font: S.small, k, w: 90 });
    const ar = dsSelect([{ value: '', label: 'arena auto' }, ...core.ARENAS.map(a => ({ value: a.id, label: `${a.id} max${a.maxArmy} ${a.themes.join('/')}` }))], S.debug?.arena ?? '', { font: S.small, k, w: 200 });
    sz.onchange = ar.onchange = () => { S.debug = { size: +sz.value || 0, arena: ar.value }; document.querySelector('.overlay')?.remove(); map(S); };
    const perr = el('div'); if (plan?.error) perr.append(t('ERROR: ' + plan.error, { role: 'body', fill: '#ff8070' }));
    return el('div', 'stack', sz, ar, perr);
  };
  // DEBUG entries (labs/shared/debugmode.js; hidden while debug mode is off): all go through the real engine paths
  const dbgOn = () => debugOn();
  const instant = async won => { if (!battle) return say('Not a battle Route.'); const r = (await import('./battle.js')).instantResult(won); if (r === 'won') node.rival !== undefined ? go('rival', { result: true }) : next(); };
  const skipRoute = async () => {   // battle Route = a normal win (all rewards); any other Route = left as done WITHOUT its rewards / choices (engine leaveNode)
    if (battle) return instant(true);
    core.leaveNode(run); next();
  };
  const jumpPanel = c => {   // a NEW run at the chosen stage (engine runJumpTo: the army is generated for that stage), same seed, gold and items kept
    const sel = dsSelect(Array.from({ length: 13 }, (_, s) => ({ value: s, label: stageName(s) })), Math.min(12, run.stage + 1), { font: S.small, k, w: 90 });
    const go1 = dsButton('Jump', async () => {
      const s = +sel.value; if (!await dsConfirm(`Jump to ${stageName(s)}? Your team is replaced by a new one made for that stage (gold and items are kept).`)) return;
      document.querySelector('.overlay')?.remove(); S.run = core.runJumpTo(D, run.seed, { gym: s, node: 0, items: { ...run.items }, money: run.money }); S.evoSeen = null; S.rivalFight = null; enterArea(S.run); go('map');
    }, { k, w: buttonWidth('Jump') });
    return el('div', 'stack', sel, go1);
  };
  const menu = [
    { id: 'army', label: 'Team', hidden: () => starter, run: () => go('army', { back: 'map' }) },
    ...MENU.filter(m => m.id === 'items' || m.id === 'info'),
    ...(evoN ? [{ id: 'evo', label: `Evolutions (${evoN})`, run: () => { S.evoSeen = null; go('evolution'); } }] : []),
    { id: 'dex', label: 'Dex', run: async () => (await import('../dex/dex.js')).openDex({ inGame: true, k: S.k, data: S.DATA, team: run.army.map(u => u.species), level: run.army[0]?.level }) },   // in-game Pokedex / Movedex
    { id: 'settings', label: 'Settings', run: c => c.open('Settings', settingsPanel) },
    { id: 'dskip', label: 'Skip Route', hidden: () => !dbgOn() || starter, run: skipRoute },
    { id: 'dwin', label: 'Insta win', hidden: () => !dbgOn() || !battle, run: () => instant(true) },
    { id: 'dlose', label: 'Insta lose', hidden: () => !dbgOn() || !battle, run: () => instant(false) },
    { id: 'djump', label: run.levels ? 'Debug setup' : 'Jump to stage', hidden: () => !dbgOn(),   // levels runs: the leveled-team jump (debugjump.js, core debugJump); the old runJumpTo panel only for ROM-rules runs
     run: async c => { if (run.levels) { const m = await import('./debugjump.js'); c.open('Debug run setup', m.debugJumpPanel); } else c.open('Jump to stage', jumpPanel); } },
    { id: 'debug', label: 'Debug', hidden: () => !dbgOn(), run: c => c.open('Debug', debugPanel) },
  ];
  const ctx = { run: vrun, base: run, home, plan, msg, focusId: S.routeFocus, k, team: 'panel', art: 352, revealAll: false,
     real: true, say, act, menu, world: () => { GS.crossfade = true; go('world'); }, abandon: async () => { if (await dsConfirm('Abandon the run? It cannot be restored.')) { (await import('./telemetry.js')).reportAbandon(); (await import('./save.js')).clearSave(); go('title'); } } };
  ctx.open = (title, body) => openPanel(ctx, title, body);
  ctx.select = id => { S.routePick = makePick(run, id); S.routeFocus = id; go('map'); };   // ROUTE GRAPH: SELECT an open choice (preview only, any number of times); nothing is committed until the action button
  let root;
  const extras = [msg];
  if (battle && !mod?.startBattle) {   // no battle module: simulate the result (kept from the old screen)
    const finish = res => { core.applyBattleResult(run, D, res); next(); }, w = el('button', 'go', 'Simulate win'), l = el('button', '', 'Simulate loss'); w.onclick = () => finish({ won: true }); l.onclick = () => finish({ won: false });
    extras.push(el('div', 'line', txt('Battle module (battle.js) not found: simulate the result.', 'body', { fill: '#ffd24a' }), w, l));
  }
  ctx.extras = extras;
  GS.stageSeen = { run, stage: run.stage };   // the cleared card (flow.js next) compares it with the run's stage
  root = areaMap(ctx); show(root); crossfadeIn(GS, root);
  requestAnimationFrame(() => root.__draw());
}

/** The screen always fits the window: no page scroll (the area map is sized to the window; sp_fit_sweep calls this). */
export function mapFits() { const b = document.body; return !(b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1); }
