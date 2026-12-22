import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sinkFraction, liquidKind, SINK_FRAC } from './liquidrule.js';

test('terrain classes: water 2, lava 1, poison 7, swamp 20; dry ground none', () => {
  assert.equal(liquidKind(2), 'water'); assert.equal(liquidKind(1), 'lava'); assert.equal(liquidKind(7), 'poison'); assert.equal(liquidKind(20), 'swamp');
  for (const t of [0, 3, 5, 19, 21, 23, 26, undefined]) assert.equal(liquidKind(t), null);
});
test('grounded units sink by the kind fraction; lava less than poison', () => {
  assert.equal(sinkFraction('water'), 0.30); assert.equal(sinkFraction('poison', {}), 0.35); assert.equal(sinkFraction('lava', { hover: false }), 0.25);
  assert.ok(SINK_FRAC.lava < SINK_FRAC.water && SINK_FRAC.water < SINK_FRAC.poison);
});
test('hovering / flying units and dry cells never sink', () => {
  for (const k of ['water', 'lava', 'poison', 'swamp']) assert.equal(sinkFraction(k, { hover: true }), 0);
  assert.equal(sinkFraction(null), 0);
});
test("Settings 'Surface (ROM)' = no sink anywhere", () => {
  for (const k of ['water', 'lava', 'poison', 'swamp']) assert.equal(sinkFraction(k, {}, 'surface'), 0);
});
