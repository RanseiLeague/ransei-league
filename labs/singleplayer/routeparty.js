// ROUTE PARTY PREVIEW (design choice, not ROM): the Pokémon a node of the route map will put in front of the player, as species ids, so branches can be compared before one is taken. Pure, no DOM; tested in routeparty.test.mjs.
// Which nodes: a Trainer or Rival fight (the enemy army of the battle request) and a Wild node (its three offered species). Gym / Elite / Champion keep their own preview (the leader's type only, areamap.js).
// Exact, never an estimate: only the CURRENT node and the OPEN choices (successors of the node just left) are previewed. For them the inputs of the engine (run seed, node seed, stage, trail, army, owned warriors)
// are the same now as when the fight starts, so the preview is the party the battle later uses. A node further ahead depends on the route taken and on the army by then: it is never previewed (the map shows 'Not reached yet').
/** Kinds that have a party to show. */
export const PARTY_KINDS = ['trainer', 'rival', 'wild'];
/** -> { kind: 'trainer' | 'rival' | 'wild', species: number[] (at most 6) } | null. `run` = the real run on the map (phase 'map'); `core` = the engine module; `data` = its RunData. */
export function routeParty(core, data, run, id) {
  const n = run?.nodes?.[run.stage]?.[id]; if (!n || run.pending) return null;
  const kind = n.rival !== undefined ? 'rival' : n.type; if (!PARTY_KINDS.includes(kind)) return null;
  if (!(id === run.node || (run.options ?? []).includes(id)) || (run.trail?.[run.stage] ?? []).includes(id)) return null;   // not the current node nor an open choice (or already left): no exact party
  try {
    const view = { ...run, node: id, pending: null };
    const species = kind === 'wild' ? core.wildOptions(view, data, n).map(o => o.species) : core.battleRequest(view, data).enemy.map(u => u.species);
    return species.length ? { kind, species: species.slice(0, 6) } : null;
  } catch { return null; }
}
