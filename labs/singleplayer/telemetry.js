// Single-player hooks of the opt-in run reports (labs/shared/telemetry/). Reads the run and battle state, holds NO rules, and never throws:
// every export is a no-op while the player has not said yes (the controller checks), and debug-modified runs are never reported.
import { S, el } from './main.js';
import { telemetry } from '../shared/telemetry/control.js';
import { kindOf } from '../shared/telemetry/event.js';
import { askOptIn, viewerBody } from '../shared/telemetry/viewer.js';
import { debugOn, dsChoice } from '../shared/debugmode.js';
import { openPanel, ink } from './mapui.js';
import { retryAvailable } from './retry.js';

const tele = telemetry();
const reportable = run => !!run && !run.debug && !debugOn();   // a debug jump / debug mode run is not a real run

/** Build number and pack version of this site, once: version.json (release) and the pack manifest. Without both nothing is reported (controller). VERIFY in the packaged site: where the pack version is readable. */
export async function loadMeta() {
  const get = async u => { try { const r = await fetch(u, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } };
  const root = new URL('../../', location.href).href;
  // The packaged site has version.json (with `pack`) and serves no _out/manifest.json (it would 404); only a dev checkout, which has no version.json, reads the manifest.
  const v = await get(root + 'version.json'), packaged = !!v, m = packaged ? null : await get(root + '_out/manifest.json');
  const build = typeof v?.release === 'string' ? v.release : '0.0.0', pack = Number.isInteger(m?.packVersion) ? m.packVersion : Number.isInteger(v?.pack) ? v.pack : null;
  tele.setMeta(pack === null ? null : { build, pack });
}

/** The moves every unit of the run knows right now, as engine move NUMBERS (MoveDef ids): a number is kept, a design slug is looked up in S.lvMoveKeys, anything unresolved is dropped. No names leave this function. */
export function knownOf(run) {
  try { const keys = S.lvMoveKeys ?? {}; return (run?.army ?? []).map(u => (u.moves ?? []).map(m => typeof m === 'number' ? m : typeof m === 'string' ? keys[m] : undefined).filter(x => Number.isInteger(x))); } catch { return []; }
}

/** After a battle was applied to the run (playBattleNode): `request` = the battle request, `result` = what the battle page returned. */
export function reportBattle(run, request, result) {
  try {
    if (!reportable(run) || !run.levels || !tele.enabled()) return;
    const sp = S.D.species, kind = kindOf(request.kind);
    tele.battle({ kind, slot: request.stage, won: !!result.won, turns: result.turns ?? 1, army: request.player.map(u => ({ level: u.level ?? 1, types: sp[u.species]?.types ?? [], species: u.species })), moves: result.moveStats }, { diff: run.difficulty ?? 'normal', rules: 'levels' });
    if (run.status === 'won' || (run.status === 'lost' && !retryAvailable(S.battleStart, run))) tele.finish(run.status, run.warriors?.length ?? 0, knownOf(run));   // a loss with Retry on offer stays open: the run may go on
  } catch { /* telemetry never breaks the game */ }
}
/** The run is abandoned or replaced by a new one (the report waits for the next launch). */
export const reportAbandon = (run = S.run) => { try { const n = run?.warriors?.length ?? 0; if (run?.status === 'lost') tele.finish('lost', n, knownOf(run)); else tele.abandon(n, knownOf(run)); } catch { /* ignore */ } };   // a lost run whose Retry was not used ends as 'lost'

/** Start of the page: send last visit's abandoned-run report once, learn the build, and hook the tab closing. */
export function startTelemetry() {
  try {
    loadMeta().then(() => tele.launch()).catch(() => {});
    addEventListener('pagehide', () => { const r = S.run; if (r && reportable(r)) { if (r.status === 'lost') tele.finish('lost', r.warriors?.length ?? 0, knownOf(r)); else if (r.status === 'active') tele.pageHide(r.warriors?.length ?? 0, knownOf(r)); } });
  } catch { /* ignore */ }
}

/** The window 'View what will be sent' (title, Settings). */
export const openViewer = k => openPanel({ k }, 'What will be sent', c => viewerBody({ tele, el, ink, k: c.k }));
/** Title screen: the question (No preselected), once; once more for a player who said Yes before species were added. */
export async function maybeAsk(k) {
  try { if (!tele.needsAsk()) return; await askOptIn({ tele, dsChoice, showExample: () => new Promise(res => { const ov = openViewer(k); const obs = new MutationObserver(() => { if (!ov.isConnected) { obs.disconnect(); res(); } }); obs.observe(document.body, { childList: true }); }) }); } catch { /* ignore */ }
}
