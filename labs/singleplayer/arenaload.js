// Arena of the battle about to start. DESIGN CHOICE, NOT ROM. Resolves the node's arena through the arena service (waiting for the background generation, falling back to the nearest
// READY legal board / a legal original, never an illegal stage), records it in the run's arena log, and returns the payload part the battle page needs.
import { S, el, t } from './main.js';
import { genLabel } from './squad.js';
import { arenaWaitText } from '../shared/loadmsg.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
function loadingBox(text) {
  const box = el('div', 'win', t(text, { role: 'title' })), wrap = el('div', '', box); wrap.__box = box;
  wrap.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center'; document.body.append(wrap); return wrap;
}
/** -> { request, gen } ; gen = null for an original ROM arena. Mutates run.arenaLog (caller saves). maxWaitMs: after that the table arena of the request is kept (never reached when anything legal is ready). */
export async function prepareArena(run, request, { maxWaitMs = 90000, onStage = null } = {}) {
  const out = await prepareInner(run, request, maxWaitMs, onStage);
  try { onStage?.('ready'); } catch (e) { console.warn('[maps] onStage failed', e); }   // every return path (also nothing-legal-ready and no arena service) ends with 'ready'
  return out;
}
async function prepareInner(run, request, maxWaitMs, onStage) {
  // onStage(id): the pre-battle splash follows the real stages (prebattle/splash.js STAGES: resolve, wait, enter, ready). With it the dim 'Preparing...' box is not shown: the splash carries the loading line.
  const stage = id => { try { onStage?.(id); } catch (e) { console.warn('[maps] onStage failed', e); } };
  const svc = S.arenaSvc, pk = request.arenaPick; if (!svc || !pk) return { request, gen: null };
  stage('resolve');
  const { core } = S, node = { ...core.currentNode(run), id: run.node }, units = Math.max(1, run.army.length, request.enemy.length);
  let r = await svc.resolve(run, run.stage, node, units, { wait: 400 }), box = null; const t0 = Date.now();
  if (r.loading) stage('wait');
  while (r.loading && Date.now() - t0 < maxWaitMs) { const txt = arenaWaitText(r.entry?.state); if (!onStage) { if (!box) box = loadingBox(txt); else if (box.__txt !== txt) box.__box.replaceChildren(t(txt, { role: 'title' })); box.__txt = txt; } await sleep(500); r = await svc.resolve(run, run.stage, node, units, { wait: 1500 }); }
  box?.remove();
  if (r.loading) return { request, gen: null };   // nothing legal ready within the limit: keep the request as planned (its arena is a table / original id); reported in the console
  stage('enter'); run.arenaLog = svc.provider.enter(run, run.stage, node, r.pick);
  if (r.pick.kind === 'original') return { request: { ...request, arena: r.pick.id, arenaPick: undefined }, gen: null };
  const g = r.board.result.g;
  if (g.source && g.sourceMap) return { request: { ...request, arena: g.sourceMap, arenaPick: undefined }, gen: null };   // the generator's last resort is a LEGAL original arena (genjob legalSources): played as that ROM arena
  const id = 'gen:' + r.board.key.length + ':' + hash(r.board.key);
  return { request: { ...request, arena: id, arenaPick: undefined }, gen: { id, recipe: r.pick.recipe, g: { W: g.W, H: g.H, board: g.board, solid: g.solid || [], objects: g.objects || [], layout: { zones: g.layout?.zones, play: g.layout?.play || null }, source: g.source, sourceMap: g.sourceMap }, label: genLabel(r.pick.recipe) } };
}
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
