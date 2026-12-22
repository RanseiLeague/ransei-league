// SP-4: hand-off of a run battle node to a REAL Skirmish battle (labs/skirmish, run mode ?run=1) and the result back to the run.
// The Skirmish page runs in a full-window same-origin iframe: the engine's BattleRequest goes in through sessionStorage 'sp.battle', the result comes back with postMessage.
// No game rules here: win / lose, items, kills come from the Skirmish game; the run changes only through core.applyBattleResult.
import { S, el, t, go, show, unitName } from './main.js';
import { levelsResult } from './levelsresult.js';
import { newLevelsRun, randomSeed } from './levels.js';
import { makeSnapshot, retryAvailable, retryPlan } from './retry.js';
import { reportBattle, reportAbandon } from './telemetry.js';

/** Deployed title-only preview (site/start.js sets sessionStorage 'cq.missing' = the run files the player's in-browser build cannot produce yet); null = battles available. */
const previewMissing = () => { try { const m = JSON.parse(sessionStorage.getItem('cq.missing') || 'null'); return m && m.length ? m : null; } catch { return null; } };
/** DS-style notice instead of a failed fetch; resolves when the player closes it (the caller then leaves the run like a quit). */
function battleUnavailable(missing) {
  return new Promise(resolve => {
    const ok = el('button', '', 'OK'), box = el('div', 'win', t('Battles are not available yet', { role: 'title' }), t('This preview has no battle data yet.', { role: 'body' }),
      t('Missing: ' + missing.slice(0, 3).map(p => p.split('/').pop()).join(', ') + (missing.length > 3 ? ' and ' + (missing.length - 3) + ' more' : ''), { role: 'body' }), el('div', 'line', ok));
    const wrap = el('div', '', box); wrap.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center';
    ok.onclick = () => { wrap.remove(); resolve(); }; document.body.append(wrap);
  });
}

/** LEVELS (beta): XP / level snapshot of every unit before the result is applied (the results screen shows XP gained and level before > after from it). */
function snapshotBefore(run) { S.before = run.levels ? Object.fromEntries(run.army.map(u => [u.uid, { xp: u.xp, level: u.level }])) : null; }
export { levelsResult };

/** Play the battle of the current node. Resolves {won, fought, gold?, ...report} or {quit: true}. Debug: the Menu button in the battle page's control strip (skirmish battlestrip.js) skips the battle (win / lose) or quits the run. */
export async function startBattle(request, run = S.run, prepared = null) {
  const missing = previewMissing();
  if (missing) return battleUnavailable(missing).then(() => ({ quit: true }));
  let gen = null, splash = null;
  if (prepared) gen = prepared.gen;   // RETRY: the arena of the lost attempt is reused as it was prepared (same board); the snapshot stays as it is
  else {
    // PRE-BATTLE SPLASH (design choice, not ROM): trainer / gym / elite / champion / rival battles open the VS splash (enemy Pokémon + role only) while the arena loads behind it; it replaces the old 'Next battle' panel and the loading box. A retry reuses the prepared arena and skips it.
    try { const pb = await import('./prebattle.js'); if (pb.splashApplies(request)) splash = await pb.openSplash(run, request); } catch (e) { console.warn('[prebattle] splash failed, loading without it:', e); }
    try { ({ request, gen } = await (await import('./arenaload.js')).prepareArena(run, request, { onStage: splash?.onStage })); } catch (e) { console.warn('[maps] arena preparation failed, using the planned arena:', e); splash?.onStage('ready'); }   // generated arenas
    try { S.battleStart = makeSnapshot(run, request, gen); } catch (e) { splash?.close(); throw e; }   // RETRY snapshot (retry.js): the run exactly as this battle starts
  }
  return new Promise(resolve => {
    // Every error path of the hand-off ends the splash (z-index 70, covers the whole page) and releases the battle page, so the error box shows and the player can go back.
    const fail = e => { splash?.close(); try { fr?.contentWindow?.__disposeBattle?.(); } catch { /* ignore */ } wrap?.remove(); delete window.__genBoardDump; resolve({ error: e?.message || String(e) }); };
    let fr = null, wrap = null, on = null;
    try {
    window.sfx?.stopBGM({ fade: 0.3 });   // the battle page (iframe) plays its own music
    import('./save.js').then(m => m.saveNow({ inBattle: true }));   // reload during the battle resumes at the start of this node
    const held = run.army.filter(u => u.item !== undefined && u.item >= 0).map(u => [u.uid, u.item]);
    // forms: warrior id -> wardrobe rank (art only), for the figure / cut-in / plate / Info
    try { sessionStorage.setItem('sp.battle', JSON.stringify({ request, ...(gen ? { gen } : {}), items: run.items, held, forms: Object.fromEntries((run.warriors ?? []).filter(w => w.rank > 1).map(w => [w.id, w.rank])) })); } catch (e) { fail(e); return; }
    wrap = el('div', 'spbattle'); wrap.style.cssText = 'position:fixed;inset:0;z-index:50;background:#000';
    fr = el('iframe'); fr.src = '../skirmish/index.html?run=1&data=' + encodeURIComponent(S.DATA) + (splash ? '&splash=1' : '') + (/[?&](mute|silent)=/.test(location.search) ? '&mute=1' : ''); fr.style.cssText = 'width:100%;height:100%;border:0';
    window.__genBoardDump = () => fr.contentWindow.__genBoardDump?.();   // debug hook: same call from the top frame while the battle runs (labs/skirmish/main.js defines it)
    const done = r => { removeEventListener('message', on); splash?.close(); delete window.__genBoardDump; try { fr.contentWindow?.sfx?.stopBGM({ fade: 0.4 }); } catch { /* ignore */ } window.sfx?.resumeScene?.(); wrap.style.transition = 'opacity .4s'; wrap.style.opacity = '0'; setTimeout(() => { try { fr.contentWindow?.__disposeBattle?.(); } catch { /* ignore */ } wrap.remove(); }, 450); resolve(r); };   // after the fade: release the battle page's WebGL context now (shared/glrecover.js); a removed iframe's context otherwise lives until the garbage collector, and the browser drops the OLDEST beyond about 16
    on = ev => { if (ev.origin === location.origin && ev.data?.type === 'sp-battle') done(ev.data.quit ? { quit: true } : ev.data.skip ? { won: ev.data.skip === 'win', fought: all, debug: 'skipped' } : ev.data.result); };
    addEventListener('message', on);
    const all = request.player.map(u => u.uid);   // the skip / quit buttons live in the Skirmish page's control strip's Menu button (battlestrip.js) and arrive as messages
    wrap.append(fr); document.body.append(wrap);
    if (splash) {   // the battle page loads under the splash (its own loading line and VS intro are off with &splash=1): 'sp-ready' = loaded; the splash then finishes its full animation and 'sp-go' lets the battle begin
      const ready = new Promise(r => { const h = ev => { if (ev.origin === location.origin && ev.data?.type === 'sp-ready') { removeEventListener('message', h); r(); } }; addEventListener('message', h); setTimeout(r, 60000); });   // 60 s: a battle page that never reports still ends the splash (its error box shows)
      ready.then(() => { splash.loaded(); return splash.done; }).then(() => { try { fr.contentWindow.postMessage({ type: 'sp-go' }, location.origin); } catch { /* ignore */ } splash.close(); });
    }
    } catch (e) { if (on) removeEventListener('message', on); fail(e); }
  });
}

/** Whole battle node: request from the engine, play it, apply the result. Returns 'won' | 'lost' | 'quit'. A loss shows Run Over; a win leaves run.pending (reward) for the caller's screens. */
export async function playBattleNode(run = S.run, request = S.core.battleRequest(run, S.D), prepared = null) {
  const { core, D } = S, r = await startBattle(request, run, prepared);
  if (r.quit) { if (S.battleStart) S.battleStart.abandoned = true; runOver(true); return 'quit'; }
  if (r.error) throw new Error(r.error);
  // items spent in the battle leave the run: inventory counts / a unit's own held item (the engine has no field for it yet)
  for (const u of r.itemsUsed || []) { if (u.src === 'inv') { run.items[u.item]--; if (!run.items[u.item]) delete run.items[u.item]; } else { const ru = run.army.find(x => x.uid === u.uid); if (ru) delete ru.item; } }
  snapshotBefore(run);
  core.applyBattleResult(run, D, run.levels ? levelsResult(run, request, r) : { won: r.won, fought: r.fought, gold: r.gold });
  S.lastBattle = r;
  reportBattle(run, request, r);   // opt-in anonymous run report (labs/singleplayer/telemetry.js); a no-op unless the player said yes
  if (!r.won) runOver(false);
  return r.won ? 'won' : 'lost';
}

/** DEBUG (debug mode only, map menu): resolve the current battle Route without launching it, through the SAME engine result path as a played battle (applyBattleResult: gold, Link growth, rewards, evolutions, rival log, save). The whole army counts as fought. */
export function instantResult(won, run = S.run) {
  snapshotBefore(run);
  S.core.applyBattleResult(run, S.D, levelsResult(run, S.core.battleRequest(run, S.D), { won, fought: run.army.map(u => u.uid) }));
  S.lastBattle = { won, instant: true };
  if (!won) runOver(false);
  return won ? 'won' : 'lost';
}

/** RETRY (design choice, not ROM; retry.js): replay the lost battle from the snapshot taken when it started. Same board, enemy and squad; a NEW battle seed (fresh dice). Unlimited, free. Returns 'won' | 'lost' | 'quit' like playBattleNode. */
export async function retryBattle() {
  const snap = S.battleStart; if (!retryAvailable(snap, S.run)) return null;
  const plan = retryPlan(snap, randomSeed());
  S.run = plan.run; S.before = null; S.evoSeen = null; S.rivalFight = null; S.routePick = null; S.lastBattle = null;
  const node = S.core.currentNode(S.run), res = await playBattleNode(S.run, plan.request, { gen: plan.gen });
  if (res === 'won') { const f = await import('./flow.js'); if (node.rival !== undefined) { const m = await import('./main.js'); m.go('rival', { result: true }); } else f.next(); }
  return res;
}
export const canRetry = () => retryAvailable(S.battleStart, S.run);

const stageName = s => s < 8 ? 'Gym ' + (s + 1) : s < 12 ? 'Elite ' + (s - 7) : 'Champion';
/** Run Over screen: stage reached, army, seed, New run (a NEW random seed, fresh starter triple; the ended run's seed stays shown here). */
export async function runOver(quit) {
  window.sfx?.scene(quit ? 'quiet' : 'gameover');
  if (quit) { reportAbandon(S.run); S.run.phase = 'over'; S.run.status = 'lost'; (await import('./save.js')).finish(S.run); }   // abandoned run: no save left
  const { D, run, k } = S, line = s => el('div', '', t(s, { role: 'body' }));
  const army = run.army.map(u => `${S.core.displayName(u, D.species[u.species].name)} (Level ${u.level})`).join(', ');
  const again = el('button', '', 'New run'), retry = !quit && canRetry() ? el('button', 'go', 'Try again') : null;
  if (retry) retry.onclick = () => { retry.disabled = true; retryBattle().catch(e => { retry.disabled = false; console.warn('[retry]', e); }); };
  again.onclick = async () => { (await import('./save.js')).finish(run); S.seed = randomSeed(); S.run = newLevelsRun(S.seed); S.before = null; S.evoSeen = null; import('./flow.js').then(f => f.next()); };   // Levels rules; the seed of the run that ended is not reused (a debug seed typed on the title still replays exactly)
  show(el('div', 'win', el('div', '', t(quit ? 'Run abandoned' : 'Run over', { role: 'title' })), line(`Reached: ${stageName(run.stage)}, Route ${(run.stage + 1) * 100 + run.node + 1}`),
    line(`Battles won: ${Math.max(0, run.battles - (quit ? 0 : 1))}`), line('Team: ' + army), line(`Gold ${run.money}, seed ${S.seed}`), el('div', 'line', ...(retry ? [retry] : []), again)));
}
