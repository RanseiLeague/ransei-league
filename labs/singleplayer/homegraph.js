// HOME AS AN AREA (PURE, no DOM; design choice, not ROM). The run starts at its random home place with two Routes in a row: 1 = STARTER PICK, 2 = the first RIVAL BATTLE
// (the engine's stage 0, node 0: the same node, AI and rules as before; the engine keeps it in stage 0's graph). Built in the shape of core.runGraph(run) so areamap.js draws it unchanged (like leaguegraph.js).
// Route numbers: the home area is area -1 of mapui.routeNo, so its Routes are 001 and 002 (Gym 1's are 101..).
export const HOME_NODES = 2;
/** True once the starter and the warrior are picked (engine phase past 'starter' / 'warrior'): the rival Route is the current one. */
export const starterDone = run => run.phase !== 'starter' && run.phase !== 'warrior';
/** The two Routes: id 0 = the starter pick (a UI-only node type 'starter'), id 1 = the engine's stage 0 node 0 (the rival). */
export const homeNodes = run => [{ type: 'starter', seed: 0, id: 0, rank: 0, lane: 0, next: [1] }, { ...run.nodes[0][0], id: 1, rank: 1, lane: 0, next: [] }];
/** The home graph in the shape of core.runGraph: current = the Route to do now (the starter pick, then the rival), no open choices (a chain). */
export function homeGraph(run) {
  const cur = starterDone(run) ? 1 : 0;
  return { stage: 0, nodes: homeNodes(run), edges: [[0, 1]], current: cur, visited: cur ? [0] : [], options: [], next: cur ? [] : [1], ranks: HOME_NODES };
}
