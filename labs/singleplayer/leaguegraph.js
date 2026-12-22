// LEAGUE AS ONE AREA (PURE, no DOM; design choice, not ROM). The engine keeps 13 stages and stores Elite 1..4 and the Champion (stages 8..12) as five
// boss-only segments; the UI shows them as ONE area: five bosses in a row on the League's picture (AREA_ROAD[14]), one rank each. This builds the same shape as core.runGraph(run) so areamap.js draws it unchanged.
export const LEAGUE_STAGE = 8, LEAGUE_BOSSES = 5;
export const ELITE_NAMES = ['Elite 1', 'Elite 2', 'Elite 3', 'Elite 4', 'Champion'];
/** The five boss nodes as graph nodes {...engine node, id: i, rank: i, lane: 0, next: [i + 1]}; i = engine stage - 8. */
export const leagueNodes = run => Array.from({ length: LEAGUE_BOSSES }, (_, i) => { const seg = run.nodes[LEAGUE_STAGE + i]; return { ...seg[seg.length - 1], id: i, rank: i, lane: 0, next: i < LEAGUE_BOSSES - 1 ? [i + 1] : [] }; });
/** The League graph in the shape of core.runGraph: current = the boss to fight now (the bosses before it are the trail), no open choices (a chain). */
export function leagueGraph(run) {
  const nodes = leagueNodes(run), cur = Math.max(0, Math.min(LEAGUE_BOSSES - 1, run.stage - LEAGUE_STAGE)), edges = nodes.slice(1).map((_, i) => [i, i + 1]);
  return { stage: run.stage, nodes, edges, current: cur, visited: Array.from({ length: cur }, (_, i) => i), options: [], next: cur < LEAGUE_BOSSES - 1 ? [cur + 1] : [], ranks: LEAGUE_BOSSES };
}
export const isLeagueStage = stage => stage >= LEAGUE_STAGE;
