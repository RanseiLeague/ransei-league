// Wall needle (user bug 2026-12-06): one ground sample far above both neighbours must not shape a wall vertex.
import { test } from 'node:test';
import assert from 'node:assert/strict';
test('clipSpikes: the reported board profile loses its needle, real slopes and steps stay', async () => {
  // @ts-ignore
  const { clipSpikes } = await import('../../labs/mapbuilder/wallprof.js');
  const user = [252, 177, 177, 177, 177, 177, 177, 177, 177, 177, 177, 177, 177, 177, 177, 177, 177];   // rl_34_crossing_13x13_17, cell 1,4 side W: sample 0 hit the neighbouring cell
  assert.equal(Math.max(...clipSpikes(user)), 177);
  assert.equal(Math.max(...clipSpikes([100, 100, 252, 100, 100])), 100, 'an interior needle');
  const ramp = [100, 108, 116, 124, 132, 140, 148, 156, 164, 172]; assert.deepEqual(clipSpikes(ramp), ramp);   // a ramp rises 8 per sample: untouched
  const step = [100, 100, 100, 150, 150, 150]; assert.deepEqual(clipSpikes(step), step);   // a cliff (two samples wide on both sides) stays
});
