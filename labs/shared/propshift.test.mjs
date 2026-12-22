// node --test labs/shared/propshift.test.mjs: the half-cell prop draw shift table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROP_SHIFT, propShift } from './propshift.js';
test('shift table', () => {
  assert.deepEqual(propShift(78), [0.5, 0.5]); assert.deepEqual(propShift(75), [0.5, 0]); assert.deepEqual(propShift(70), [0, -0.5]); assert.deepEqual(propShift(1), [0, 0]);
  assert.deepEqual(Object.keys(PROP_SHIFT).sort(), ['70', '75', '78']);
});
