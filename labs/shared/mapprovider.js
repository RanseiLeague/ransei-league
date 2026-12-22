// MAP PROVIDER of the single-player game. DESIGN CHOICE, NOT ROM: it replaces the ROM's fixed arena per scenario battle (Map.dat BattleConfig) and the
// table `arenasFor` of core/src/arenas.ts for single-player runs. PURE and DETERMINISTIC (no DOM, no storage, no clock): the decisions are the route lab's own,
// because every call goes through labs/mapbuilder/arenapick.js (planRun, regionOfPlace, pickArena, remember); this file only holds the glue that labs/mapbuilder/routelab.js
// keeps inline in buildRoute / regionOf (home place, quota plan, history per run). Same run seed + same army sizes + same fights = same arenas.
//
//   const mp = createMapProvider(core, { originals });             core = the built core (streamFrom, mixSeed, randInt, placeOfStage, homeOf, bossKind)
//   const { pick, hist } = mp.pick(run, stage, node, units);        units = max(army, enemy) when the node is entered; pick = arenapick pickArena result
//   run.arenaLog = mp.enter(run, stage, node, pick)                 record the entered node (history for the no-repeat rules); the log is saved with the run
import { pickArena, remember, planRun, regionOfPlace, DEFAULTS, tierOf, legalSources, neverFight, isIgnored } from '../mapbuilder/arenapick.js';
import { armyBand, suggest } from '../mapbuilder/originals_review.js';

export const FIGHT_TYPES = new Set(['trainer', 'gym', 'elite', 'champion']);
/** The engine's own key of a node, used for the saved pick. */
export const nodeKey = (stage, node) => stage + '.' + node;
/** The engine's own arena table (core.ARENAS) is the truth for what a fight can start on: `slots` start cells and `maxArmy` per side (>= 14 playable cells per unit AND the armies' start cells far enough apart).
 *  The review band (armyBand) counts playable cells only, so it can promise more units than the engine accepts (32_00: band 2-4, maxArmy 3; 34_01: maxArmy 0). Clamp the band to the table; an arena that cannot hold even its lowest band is dropped. */
export function fitToEngine(originals, arenas) {
  if (!arenas) return originals;
  return originals.map(o => { const a = arenas.find(x => x.id === o.id); if (!a) return null; const hi = Math.min(o.band[1], a.maxArmy, a.slots); return hi < o.band[0] ? null : hi === o.band[1] ? o : { ...o, band: [o.band[0], hi] }; }).filter(Boolean);
}
/** LAST RESORT candidates (design choice, not ROM): when nothing else fits, the ORIGINAL table arenas with enough start slots that hold the most units (maxArmy >= size when any does, else the largest). Never empty while one arena has `size` slots. */
export function lastResortArenas(arenas, size) {
  const ok = arenas.filter(a => a.slots >= size), top = Math.max(0, ...ok.map(a => Math.min(a.maxArmy, size)));
  return ok.filter(a => Math.min(a.maxArmy, size) === top);
}
/** Is a saved pick still right for `units` on the board? original: still in the (engine-fitted) list and its band reaches units; generated: its recipe band reaches units. */
export function pickFits(p, units, originals) {
  const u = Math.max(1, Math.min(6, Math.round(units)));
  if (p.kind === 'original') { const o = originals.find(x => x.id === p.id); return !!o && u <= o.band[1]; }   // only the upper bound is a failure; a boss recipe is sized above a small squad on purpose
  const b = p.recipe?.band; return !b || u <= b[1];
}
/** The empty history (what a new run starts with). `picks` = the picks of the nodes entered, by nodeKey, so re-entering a node (resume, retry) returns the SAME arena. */
export const newArenaLog = () => ({ v: 1, hist: { recent: [], usedOriginals: [] }, picks: {} });

/** [{ id, family, band, pool }] of the ORIGINAL arenas a fight may use. rows = _out/mapbuilder/originals_review.json rows (ROM-derived numbers, built locally / in the player's pack),
 *  decisions = data/design/map_originals.json `decisions` (ids only). useSuggest: an arena with no decision uses the review lab's suggested pool (the route lab's default; the committed file covers most of them). */
export function buildOriginals(rows, decisions = {}, { useSuggest = true } = {}) {
  return (rows || []).filter(r => !r.debug && !isIgnored(r.id) && !neverFight(r.id)).map(r => {
    const mk = decisions[r.id]?.pool, pool = mk || (useSuggest && r.lanes !== undefined ? suggest(r).pool : null);   // the compact rows of the player's build (originals_rows.json) carry no readability numbers: only decided arenas count
    return { id: r.id, family: r.family, band: armyBand(r), pool };
  }).filter(o => o.pool && o.pool !== 'excluded');
}

/** The seven-place arena region of a node: the home rival fight is at the HOME place, other stages at the stage's place, the League (Elite 4 / Champion) is place 14. */
export function createMapProvider(core, { originals: rawOriginals = [], opts = DEFAULTS } = {}) {
  const need = ['streamFrom', 'mixSeed', 'randInt', 'placeOfStage', 'homeOf'].filter(k => typeof core[k] !== 'function');
  if (need.length) throw new Error('The built core lacks ' + need.join(', ') + ': rebuild it (cd core && npm run build).');
  const originals = fitToEngine(rawOriginals, core.ARENAS);
  const deps = { streamFrom: core.streamFrom, mixSeed: core.mixSeed, randInt: core.randInt }, plans = new Map();
  /** The run's quota plan (arenapick planRun) over the 8 gym places in stage order; one per run seed (pure, cached). */
  const planOf = run => { let p = plans.get(run.seed); if (!p) { p = planRun(deps, run.seed, Array.from({ length: 8 }, (_, st) => core.placeOfStage(run, st))); plans.set(run.seed, p); if (plans.size > 8) plans.delete(plans.keys().next().value); } return p; };
  const regionOf = (run, stage, node) => { const home = stage === 0 && node.rival === 0, place = home ? core.homeOf(run) : core.placeOfStage(run, stage); return { home, ...regionOfPlace(deps, run.seed, place, null, planOf(run)) }; };
  const logOf = run => run.arenaLog || newArenaLog();
  return {
    deps, planOf, regionOf, originals,
    /** The arena pick of fight node `node` (run.nodes[stage][id]) for `units` on the board. If the node was entered before (saved pick), that pick is returned unchanged. { pick, region, saved } */
    pick(run, stage, node, units, { fresh = false } = {}) {
      const log = logOf(run), key = nodeKey(stage, node.id ?? run.node), saved = !fresh && log.picks[key] && pickFits(log.picks[key], units, originals) && log.picks[key];   // a saved pick made for a smaller squad (prefetch predicts the army) is redrawn when it no longer fits
      if (saved) return { pick: saved, region: saved.region, saved: true };
      const region = regionOf(run, stage, node);
      const pick = pickArena({ runSeed: run.seed, nodeSeed: node.seed, nodeType: node.type, units, region, originals, history: log.hist }, deps, opts);
      return { pick, region: pick.region || region, saved: false };
    },
    /** Record `pick` for the node entered; returns the new log (the caller stores it as run.arenaLog, which saves with the run). */
    enter(run, stage, node, pick) {
      const log = logOf(run), key = nodeKey(stage, node.id ?? run.node);
      if (log.picks[key]?.key === pick.key) return log;
      return { ...log, hist: remember(log.hist, pick), picks: { ...log.picks, [key]: slim(pick) } };
    },
    /** The ids of the ORIGINAL arenas that are legal for a recipe (the generator's last resort): arenapick legalSources over this provider's originals. */
    legalIds: recipe => [...legalSources(originals, { ...recipe, used: log0(recipe) }, opts)],
  };
}
const log0 = r => r.used || [];
/** The pick as it is saved (JSON, small): keeps what the generator and the battle need, drops the explanation text. */
export const slim = p => ({ kind: p.kind, key: p.key, tier: p.tier, units: p.units, nodeType: p.nodeType, ...(p.kind === 'original' ? { id: p.id } : { recipe: p.recipe }), region: p.region });
export { tierOf };
