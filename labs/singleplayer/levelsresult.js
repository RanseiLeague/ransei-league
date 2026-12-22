// LEVELS (beta): pure (DOM-free) builder of the result the engine's XP award expects; tested by tools/sp_e2e.mjs.
/** LEVELS (beta): the result the engine's XP award expects (`fielded`, `kills`). The Skirmish battle sends its own (slice E2: core ResultTracker, r.fielded / r.kills are used as they arrive).
 *  Debug paths only (Skip win / Insta win / simulate, no battle was played) the values are SYNTHESISED: the whole army was fielded, every enemy was defeated, the killing blows rotate over the army (all alive). */
export function levelsResult(run, request, r) {
  const fought = r.fought ?? run.army.map(u => u.uid), fielded = r.fielded ?? fought, order = fielded.length ? fielded : run.army.map(u => u.uid);
  const kills = r.kills ?? request.enemy.map((_, i) => ({ victimIndex: i, killerUid: order[i % order.length], alive: [...order] }));
  return { won: r.won, fought, gold: r.gold, fielded, kills, ...(r.greed ? { greed: true } : {}) };
}

