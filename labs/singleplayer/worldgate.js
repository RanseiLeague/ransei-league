// WORLD GATE (PURE, no DOM): when the run shows the WORLD screen instead of the area map, and what the world screen shows (stops, cleared count, next stop, the fog).
// flow.js / world.js wrap these with the session's `S.entered`; sp_e2e plays a whole run through them in Node.
import { stopRevealed } from './leaderfog.js';
export const LEAGUE = 14, HOME_AREA = -1;
/** The area (UI group) of a stage: Gym 1..8 = areas 0..7, the League (Elite 1..4 + Champion) = area 8. The HOME area (HOME_AREA = -1) comes before Gym 1 (see inHome). */
export const areaOf = stage => Math.min(stage, 8);
/** HOME (design choice): the run's first area, at its random home place: the starter pick (engine phases 'starter' / 'warrior') and the first rival battle (the engine's stage 0, node 0, which keeps its place in the
 *  engine graph). True until that rival battle is fought. Gym 1's area is the rest of stage 0 (its node 0 is not drawn there). */
export const inHome = run => run.phase !== 'over' && (run.phase === 'starter' || run.phase === 'warrior' || (run.stage === 0 && run.nodes?.[0]?.[0]?.rival !== undefined && run.node === 0 && !run.trail?.[0]?.length));
/** The area the run stands in now: HOME_AREA, else areaOf(stage). */
export const areaNow = run => inHome(run) ? HOME_AREA : areaOf(run.stage);
/** The run stands at the ENTRY of its current area: at home before anything is done, at Gym 1 right after the opening rival fight (node 1, only node 0 in the trail), else node 0 of a stage with nothing walked. */
export const atEntry = run => inHome(run) || (run.stage === 0 ? run.trail?.[0]?.length === 1 && run.trail[0][0] === 0 : run.node === 0 && !run.trail?.[run.stage]?.length);
/** True when the run stands at the ENTRY of an area that was not entered with this run object in this session (`entered` = { run, area } or undefined). */
export const worldDue = (run, entered) => run.phase !== 'over' && atEntry(run) && !(entered?.run === run && entered.area === areaNow(run));
/** The CLEARED CARD is due: `seen` = { run, stage, done? } = what the area / world screen last showed for THIS run object. A Gym boss beaten (the run moved on from a Gym stage 0..7) = { gymNo };
 *  the Champion beaten (status 'won') = { league: true } once. Anything else (a new run, a debug jump, a resumed run, nothing shown yet) = null. */
export function clearedDue(run, seen) {
  if (!seen || seen.run !== run || seen.done) return null;
  if (run.status === 'won' && seen.stage >= 8) return { league: true };
  if (run.stage > seen.stage && seen.stage < 8) return { gymNo: seen.stage + 1 };
  return null;
}
/** What the world screen shows: stops = [the run's home, the 8 Gym places in order, League]; nGyms cleared; nextI = the stop 'Enter' opens (0 = the home itself until the opening rival fight is done); nextK = its place; shown(i) = revealed (fog, Q9);
 *  state(i) = cleared | next | locked; at = the stop the lead TOKEN stands on: the home while the run is in the home area, the CURRENT town while the player is inside its area (entered this session, or a resumed run mid-area), and the previous stop
 *  (the one just cleared) only while the player stands at the entry of the next area and is about to walk the road to it. `entered` = S.entered ({ run, area } or undefined). */
export function worldState(core, run, entered) {
  const route = core.worldRoute(run), nGyms = Math.min(run.stage, 8), stops = [route.home, ...route.order, LEAGUE], home = inHome(run), nextI = home ? 0 : nGyms + 1;
  const inside = !home && (!atEntry(run) || (entered?.run === run && entered.area === areaNow(run))), at = home ? 0 : inside ? nGyms + 1 : nGyms;
  return { route, nGyms, stops, home, nextI, at, nextK: stops[nextI], shown: i => i === 0 || (i === 9 ? nGyms >= 8 : stopRevealed(i - 1, nGyms)), state: i => i === nextI ? 'next' : i < nextI ? 'cleared' : 'locked' };
}
