// ROUTE PICK (UI-only, design choice, not ROM): at a fork the engine already stands on the DEFAULT successor (run.node) and lists the open choices in run.options.
// The map lets the player SELECT any open choice as often as they like (preview only, kept in S.routePick, never saved); the confirm button is the only thing that commits (engine chooseNext).
// Pure helpers, no DOM, so tools/sp_e2e.mjs can run them.
const forkKey = run => ({ stage: run.stage, from: run.trail?.[run.stage]?.at(-1) ?? -1 });
/** The pick for the fork the run stands at (what S.routePick should hold after the player selects `id`). */
export const makePick = (run, id) => ({ ...forkKey(run), id });
/** The node the map shows / would enter: the picked open choice, else the engine's default (run.node). A stale pick (other fork, closed choice) is ignored. */
export function selectedNode(run, pick) {
  const f = forkKey(run);
  return run.options?.length && pick && pick.stage === f.stage && pick.from === f.from && run.options.includes(pick.id) ? pick.id : run.node;
}
/** A run object standing on the selected node (display and battle planning only; never stored, never passed to the engine's commit calls). */
export const viewRun = (run, pick) => { const s = selectedNode(run, pick); return s === run.node ? run : { ...run, node: s }; };
/** Confirm: commit the selected node. Idempotent (no choice open = nothing to do), so a double click or a re-render never throws 'run phase is map, expected ...' or 'not a choice here'. */
export function commitRoute(core, run, sel) { if (run.options?.includes(sel)) core.chooseNext(run, sel); return run.node; }
