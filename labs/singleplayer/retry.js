// RETRY after a lost battle (Levels rules). DESIGN CHOICE, NOT ROM: replaces the ROM's game over (a loss ends the run) for single-player run mode. See
// Pure state helpers (no DOM, unit-tested in retry.test.mjs). The snapshot is taken in battle.js startBattle, after the arena is prepared and before the battle runs, so the run in it is exactly the run
// the player entered the battle with (squad, items, held items, gold, arena log); the lost attempt never touches it (applyBattleResult / itemsUsed work on the live run).
const clone = x => JSON.parse(JSON.stringify(x));   // a run is plain JSON (encodeSave stores it as JSON)
/** The state at the start of the battle: { run (deep copy), request (as prepared: arena id, seed), gen (generated board payload or null) }. */
export const makeSnapshot = (run, request, gen) => ({ run: clone(run), request: clone(request), gen: gen ? clone(gen) : null });
/** Retry offered: a snapshot exists, the run is lost (not abandoned, not won) and it is the very run and node the snapshot was taken at. */
export function retryAvailable(snap, run) {
  return !!(snap && run && run.levels && run.status === 'lost' && run.phase === 'over' && !snap.abandoned
    && snap.run.seed === run.seed && snap.run.stage === run.stage && snap.run.node === run.node);
}
/** What the retried battle starts from: a fresh copy of the snapshot run, the same prepared request (same arena / board, same enemy and squad) with a NEW battle seed. Copies, so the snapshot stays pristine for another retry. */
export function retryPlan(snap, seed) {
  return { run: clone(snap.run), request: { ...clone(snap.request), seed: seed >>> 0 }, gen: snap.gen ? clone(snap.gen) : null };
}
