// Near-miss selection flag (tilesolve.js nearRank / setNearPrefer, default OFF): a flat board with the lowest violation wins today; with the flag a usable board ranks ahead of a degenerate one. The acceptance gate itself (nearUsable) is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab module
import { nearRank, setNearPrefer, nearUsable } from '../../labs/mapbuilder/tilesolve.js';
const flat = { uniqueTileFrac: 0.6, topTileShare: 0.1, hLevels: 1, dominantLevelFrac: 1, rimRidge: 0 }, good = { uniqueTileFrac: 0.6, topTileShare: 0.1, hLevels: 3, dominantLevelFrac: 0.6, rimRidge: 0 };
test('nearRank: OFF = the violation alone; ON = a usable board beats a lower-violation flat one; the gate is unchanged', () => {
  setNearPrefer(false); assert.equal(nearRank(0.1, flat), 0.1); assert.ok(nearRank(0.1, flat) < nearRank(0.9, good), 'default: lowest violation wins (flat board)');
  setNearPrefer(true); try { assert.ok(nearRank(0.9, good) < nearRank(0.1, flat), 'flag: usable board first'); assert.equal(nearRank(0.9, good), 0.9); assert.ok(nearRank(0.1, flat) >= 100); } finally { setNearPrefer(false); }
  assert.equal(nearUsable({ board: 1, M: flat, violation: 0.1 }), false); assert.equal(nearUsable({ board: 1, M: good, violation: 0.9 }), true);
});
