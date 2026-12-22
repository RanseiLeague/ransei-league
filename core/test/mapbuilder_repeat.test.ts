// Repetition control (user bug 2026-12-05): rare-texture tiles are DISTINCTIVE (capped per map by the solver / breakRuns).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab module
import { distinctOf, DISTINCT_MAX } from '../../labs/mapbuilder/tilesolve.js';
const tile = (id: string, surface: string) => ({ id, surface, terrain: [27], margin: [0], cls: 'clean', playable: true });
test('distinctOf: a texture under 6 % of the family is distinctive, common floors are not; water is never', () => {
  const tiles = new Map<string, any>(); for (let i = 0; i < 60; i++) tiles.set('a' + i, tile('a' + i, 'floorA')); for (let i = 0; i < 30; i++) tiles.set('b' + i, tile('b' + i, 'floorB')); for (let i = 0; i < 3; i++) tiles.set('g' + i, tile('g' + i, 'gateFloor'));
  const d = distinctOf({ tileById: tiles });
  assert.equal(d(tiles.get('a1')), false); assert.equal(d(tiles.get('b1')), false); assert.equal(d(tiles.get('g1')), true);
  assert.ok(DISTINCT_MAX >= 1 && DISTINCT_MAX <= 3);
  assert.equal(d({ ...tile('w', 'gateFloor'), terrain: [2] }), false);
});
