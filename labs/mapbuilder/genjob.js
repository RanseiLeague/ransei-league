// ONE generation job of the route lab (the part of routelab.js generate() that needs no DOM): ladder -> board -> objects. Runs on the main thread or in a Web Worker (genworker.js) with the same result.
// runGen(recipe, O, E, { props, okIds }) -> { g: plain result (board, layout, objects, ...), fell, ms }; E = { ctxOf, wide, rules? } (routelab env() or ctxpack unpackEnv()).
import { genSetup, GENERATABLE } from './arenapick.js';
import { setStructures, setChangeMax, setStructJoin, generateLadder, generateBest, generateMap, generateRobust, boardToMeasure } from './tilesolve.js';
import { overlayRequests, OVERLAY_ALLOW } from './overlay.js';
import { ladderSteps } from './ladder.js';
import { structureLibOn, setStructureLib, setStructShift, structShiftOn, setStructRetry } from './structlib.js';
import { measure } from './measure.js';
import { finalizeObjects } from './objfinal.js';
import { placeProps } from './objects.js';
import { placeMechanics } from './mechobjects.js';
/** Final gate for EVERY returned board (user rule 2026-12-06, river-split bug): the two start zones must be connected on foot (water and blockers are not walkable, up 3.0 / down 4.0 per step) and no walkable cell may be cut off from both zones. A board that fails is treated as "no map" (next ladder step / seed). */
export function zonesConnected(ctx, g) {
  if (!g.board || !g.layout?.zones) return false;
  const M = measure(boardToMeasure(ctx, g.board, g.W, g.H, g.layout.zones)); return !!M.directedOk;   // directed since 2026-12-07 (one-way cliffs: up 3.0 / down 4.0): A reaches B, B reaches A, no dead cell, no trap cell
}
/** SOLID CELLS of a placed structure (boardbuild.js am.solid): the cells of its rectangle whose tile is a margin (non-playable) cell of the source arena (House, Building): drawn as solid mesh, never walkable. [] when there is no structure. */
export function solidCells(ctx, g) {
  const s = g.structure; if (!s || !g.board || typeof s.x !== 'number') return []; const out = [];
  for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) { const id = g.board[s.y + j]?.[s.x + i]; const t = id && (ctx.T(id) || null); if (t && t.margin?.[0]) out.push([s.x + i, s.y + j]); }
  return out;
}
const RETRIES = 2;   // fresh seeds tried before a source arena is considered
const now = () => (globalThis.performance || Date).now();
export function runGen(recipe, O, E, { props = null, okIds = new Set() } = {}) {
  const gs = genSetup(recipe), famIds = [gs.family], wp = ['32', '34', '35', '36', '38'].includes(gs.family), prim = E.ctxOf(famIds), t0 = now();
  const ovId = recipe.overlay || null, ovCtx = ovId ? E.ctxOf([ovId]) : null, ovOpts = ovId ? { overlayMaps: new Set([...ovCtx.tileById.values()].map(t => t.map)), features: overlayRequests(ovCtx, { seed: recipe.seed, size: Math.max(recipe.w, recipe.h), units: recipe.units, allow: OVERLAY_ALLOW[ovId] || [] }), ...(O.flatStep ? { flatStep: O.flatStep } : {}) } : {};   // FLAT STEP RULE (relief.js, design choice not ROM): O.flatStep (the game sets 2) applies to OVERLAY recipes only; ordinary boards never see it   // an overlay theme adds its stamps to the board (overlay.js): the donor sets below hold the overlay's source arenas
  const donors = (mode) => mode === 'all' ? (ovId ? E.ctxOf([...GENERATABLE, ovId]) : E.wide) : mode === 'own' ? (ovId ? E.ctxOf([gs.family, ovId]) : null) : E.ctxOf([...gs.donors, ...(ovId ? [ovId] : [])]);
  const cap = O.cap || 9000; if (O.structures !== undefined) setStructures(!!O.structures);
  // STRUCTURES IN THE GAME (design choice, not ROM; user decision 2026-12-07): O.structShift turns the shift-only structure library on (needs its data, genworker init), O.changeMax is the acceptance ceiling of the height-change band (0.75). Undefined = leave the module state (env switches of the labs / tools).
  if (O.structShift !== undefined) { setStructShift(!!O.structShift); setStructureLib(!!O.structShift); } if (O.changeMax !== undefined) setChangeMax(O.changeMax); if (O.structJoin !== undefined) setStructJoin(O.structJoin); if (O.structRetry !== undefined) setStructRetry(O.structRetry);   /* structure retry (structlib.js RETRY, default 0 = off) */   // join tolerance of shifted structures in levels (tilesolve.js, default 2)
  const run1 = mode => { const o = { layout: recipe.layout, seed: recipe.seed, size: [recipe.w, recipe.h], units: recipe.units, ...(wp ? { waterPatch: true } : {}), ...gs.opts, ...ovOpts, borrow: donors(mode) }; return O.cands > 1 ? generateBest(prim, E.rules.rules, { ...o, candidates: O.cands }) : generateMap(prim, o); };
  let g, fell = null; const trace = [];
  if (O.cands > 1) { g = run1(O.donors); if (!g.board || (!g.ok && !g.near)) { fell = `${O.donors === 'all' ? 'all-family' : O.donors === 'own' ? 'own-tiles' : 'primary + secondary'} donors found no map (${g.fail || 'no accepted candidate'}): retried with all families as filler`; if (O.donors !== 'all') g = run1('all'); } }
  else {   // generateRobust: a hard per-map cap (O.cap ms), a labelled single-stage fallback chain, and a source-arena last resort so a route never has a "no map" board
    // Legality (user rule 2026-12-06): a source arena is only ever a LEGAL stage for the node (okIds = arenapick legalSources: tier pool, army band, region, not used this run, never-fight excluded).
    // Order: the ladder with NO source arena (full recipe, then the cheaper steps), then up to RETRIES fresh seeds of the same recipe, and only then a legal source arena; none legal = a hard "no legal stage" failure.
    const attempt = (rec, capMs, allow) => {
      const chain = O.donors === 'all' ? [donors('all')] : O.donors === 'own' ? [ovId ? donors('own') : null, donors('all')] : [donors('pair'), donors('all')];
      const steps = ladderSteps(rec, gs, { prim, chain, ctxOf: ids => E.ctxOf(ids), wide: E.wide, ovId, ovOpts, wp, structureThemes: structureLibOn() ? [gs.family, gs.secondary, ovId].filter(Boolean) : null });
      const r = generateLadder(O.single ? steps.slice(0, 1) : steps, { budgetMs: capMs, allow, strictNear: recipe.tier === 'boss' });
      trace.push({ seed: rec.seed, cap: capMs, src: !!allow && allow !== none, ms: r.ms ?? null, step: r.ladderStep ?? null, tried: (r.tried || []).map(t => ({ l: t.label, ms: t.ms ?? null, b: !!t.board, ok: !!t.ok, v: t.viol ?? null, u: !!t.usable, why: t.why || null, vp: t.vp || null, st: t.stages || null, to: !!t.timedOut, sk: !!t.skipped })) });   // profiling record per attempt (tools/gen_sweep.mjs)
      if (r.board && !zonesConnected(r.pool || prim, r)) { if (globalThis.__zcRej) globalThis.__zcRej.push({ structure: r.structure?.kind || null, ok: !!r.ok }); return { ...r, board: null, ok: false, near: false, source: false, fail: 'board rejected: the start zones are not connected on foot' }; }
      return r;
    };
    const none = () => false; let retried = 0;
    g = attempt(recipe, cap, none);
    for (let k = 1; k <= RETRIES && !g.board && !O.single; k++) { retried = k; g = attempt({ ...recipe, seed: (recipe.seed + 7919 * k) % 1000003 || 1 }, Math.round(cap / 2), none); if (g.board) g.seedUsed = (recipe.seed + 7919 * k) % 1000003 || 1; }
    if (!g.board) { g = attempt(recipe, Math.round(cap / 2), id => okIds.has(id)); if (!g.board) g = { ...g, noLegal: true, fail: 'NO LEGAL STAGE: no generated map after ' + (RETRIES + 1) + ' seeds and no legal source arena (tier pool, army band, region, not used this run) fits' }; }
    if (retried && g.board && !g.source) fell = `the first seed found no map; fresh seed ${g.seedUsed} (retry ${retried}) did`;
    if (g.ladderStep > 0 && !g.source) fell = (fell ? fell + '; ' : '') + `fallback ladder: the full recipe found no map in its share of the time cap; step ${g.ladderStep + 1} (${g.ladderLabel}) produced it`; if (g.source) fell = `no generated map on ${RETRIES + 1} seeds / any ladder step: SOURCE ARENA FALLBACK (the LEGAL ${recipe.tier === 'boss' ? 'boss' : 'regular'}-pool ROM arena ${g.sourceMap}, band-fit, unused this run)`; if (g.noLegal) fell = g.fail; if (g.capped && !g.source) fell = (fell ? fell + '; ' : '') + `time cap ${(cap / 1000).toFixed(0)} s reached`;
  }
  if (gs.note) fell = gs.note + (fell ? '; ' + fell : '');
  let propsReport = null, mechReport = null;
  if (g.board && (O.props || O.mech) && props && !g.source) { try { const ctxP = g.pool || prim, L = boardToMeasure(ctxP, g.board, g.W, g.H, g.layout.zones), reserved = new Set((g.features || []).flatMap(f => { const c = []; for (let j = 0; j < (f.h || 0); j++) for (let i = 0; i < (f.w || 0); i++) c.push((f.y + j) * g.W + f.x + i); return c; })); const th = [recipe.overlay, recipe.family, recipe.secondary].filter(Boolean), M = O.mech ? placeMechanics({ W: g.W, H: g.H, cells: L.cells, zones: g.layout.zones, reserved, seed: recipe.seed, themes: th }) : { objects: [], cells: new Set(), report: {} }; for (const i of M.cells) reserved.add(i); const r = O.props ? placeProps({ W: g.W, H: g.H, cells: L.cells, zones: g.layout.zones, reserved, seed: recipe.seed, themes: [recipe.family, recipe.overlay, recipe.secondary].filter(Boolean) }, props) : { objects: [], report: null }; const fin = finalizeObjects([...M.objects, ...r.objects]); g.objects = fin.objects; if (fin.dropped.length) console.warn('objects dropped by the final pass', fin.dropped); propsReport = r.report; mechReport = { ...M.report, finalDropped: fin.dropped.length }; } catch (e) { console.error('props', e); } }
  // the plain result the lab needs (no donor contexts, no solver internals): survives postMessage
  const lite = { structure: g.structure || null, solid: g.board && !g.source ? solidCells(g.pool || prim, g) : [], ok: !!g.ok, near: !!g.near, degenerate: !!g.degenerate, board: g.board || null, W: g.W, H: g.H, violation: g.violation ?? null, fail: g.fail || null, source: !!g.source, sourceMap: g.sourceMap || null, quiltDropped: !!g.quiltDropped, wpDropped: !!g.wpDropped, capped: !!g.capped, objects: g.objects || null, features: (g.features || []).map(f => ({ x: f.x ?? f.x0, y: f.y ?? f.y0, w: f.w, h: f.h })), layout: g.layout ? { zones: g.layout.zones, play: g.layout.play || null, objects: g.layout.objects || null } : null, ladderStep: g.ladderStep ?? null, ladderLabel: g.ladderLabel || null, trace };
  return { g: lite, fell, ms: Math.round(now() - t0), props: propsReport, mech: mechReport };
}

/** The authored-map JSON the route lab stores under mapbuilder.gen.<name> and arena.html?gen=<name> loads. `objectsRun` says the object step ran for this board (a board stored before 2026-12-06 has no flag and no objects: the viewer says so instead of showing an empty board silently). */
export const authoredJson = (recipe, g, shell, name, objectsRan) => ({ format: 1, kind: 'authored-map', name: 'route lab ' + name, family: recipe.family, w: g.W, h: g.H, shell, tileSize: 1, tiles: g.board, objects: g.objects || [], objectsRun: !!objectsRan });
