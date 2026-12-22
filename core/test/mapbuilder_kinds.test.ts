// Object kinds by gimmick TYPE id (labs/mapbuilder/measure.js SCENERY_TYPES, originals_review.js DECOR_TYPES / MILD_TYPES): the ids cover exactly the objects the old name lists covered.
// The expected id lists were derived once from the old name lists and are now plain ids (no ROM name and no data file needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { SCENERY_TYPES } from '../../labs/mapbuilder/measure.js';
// @ts-ignore
import { DECOR_TYPES, MILD_TYPES, kindOfType } from '../../labs/mapbuilder/originals_review.js';
const ids = (a: number[]) => [...a].sort((x, y) => x - y);
test('object kinds by type id equal the old name lists', () => {
  assert.deepEqual(ids([...SCENERY_TYPES]), [1, 3, 4, 5, 6, 7, 8, 15, 16, 19, 20, 30, 43, 72, 85]);
  assert.deepEqual(ids([...DECOR_TYPES]), [0, 1, 2, 3, 4, 5, 6, 7, 8, 15, 16, 19, 20, 21, 23, 24, 30, 43, 47, 48, 49, 62, 63, 66, 67, 72, 82, 85, 89, 96, 113, 114, 115, 117, 118, 119, 120]);
  assert.deepEqual(ids([...MILD_TYPES]), [9, 10, 11, 12, 13, 14, 28, 65, 69, 74, 93, 109]);
  assert.equal(kindOfType(undefined), 'strong');
  assert.equal(kindOfType(28), 'mild');
  assert.equal(kindOfType(4), 'decor');
});
