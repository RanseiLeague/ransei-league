// node --test labs/singleplayer/worldgate.test.mjs : where the lead TOKEN stands on the world screen (worldState.at): at home only in the home area, on the CURRENT town while the player is inside its area
// (entered this session, or a resumed run mid-area), on the previous stop only at the entry of the next area (about to walk). Pure state, several stages and every possible home.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as core from '../../core/src/index.ts';
import { worldState } from './worldgate.js';
import { LEAGUE, areaNow } from './worldgate.js';
const mk = (home, route, stage, node, trailLen, phase = 'map') => { const nodes = core.generateRouteMap(5), trail = nodes.map(() => []); trail[stage] = Array.from({ length: trailLen }, (_, i) => i);
  return { seed: 5, world: { home, route }, phase, status: 'active', stage, node, nodes, trail }; };
const place = (run, i) => core.worldRoute(run).order[i] ?? LEAGUE;

test('home area: the token is on the home whatever happened', () => {
  for (const home of core.HOME_PLACES) {
    const run = mk(home, 3, 0, 0, 0, 'starter'); for (const entered of [undefined, { run, area: areaNow(run) }]) { const W = worldState(core, run, entered); assert.equal(W.at, 0); assert.equal(W.stops[W.at], home); assert.equal(W.nextI, 0); }
    const rival = mk(home, 3, 0, 0, 0); assert.equal(worldState(core, rival, undefined).stops[0], home);
  }
});

test('inside a town the token is on that town; at an area entry it is on the previous stop; from a save mid-area it is on the town', () => {
  for (const home of core.HOME_PLACES) for (const route of [0, 80, 159].map(r => Math.min(r, core.worldRoutes(home).length - 1))) for (let stage = 0; stage <= 8; stage++) {
    const probe = mk(home, route, stage, 0, 0), r = core.worldRoute(probe), here = stage < 8 ? r.order[stage] : LEAGUE, prev = stage === 0 ? home : r.order[stage - 1];
    const entry = stage === 0 ? mk(home, route, 0, 1, 1) : mk(home, route, stage, 0, 0);   // Gym 1's entry = right after the opening rival fight
    const before = worldState(core, entry, undefined); assert.equal(before.stops[before.at], prev, `entry stage ${stage}: previous stop`); assert.equal(before.nextK, here);
    const inside = worldState(core, entry, { run: entry, area: areaNow(entry) }); assert.equal(inside.stops[inside.at], here, `entered stage ${stage}: current town`);
    if (stage < 8) { const mid = mk(home, route, stage, 3, 3), W = worldState(core, mid, undefined); assert.equal(W.stops[W.at], here, `resumed mid-area stage ${stage}`); assert.equal(place(mid, stage), here); }
    if (stage > 0 || true) { const other = { run: {}, area: areaNow(entry) }; const W = worldState(core, entry, other); assert.equal(W.stops[W.at], prev, 'a different run object does not count as entered'); }
  }
});
