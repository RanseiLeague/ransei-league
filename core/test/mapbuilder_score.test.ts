// Map Builder rule scorer (labs/mapbuilder/score.js): bands, groups, batch shares, range derivation. Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { bandScore, score, scoreBatch, deriveRanges, metricValue, GROUP_OK } from '../../labs/mapbuilder/score.js';

const R = { lo: 2, p10: 4, p90: 8, hi: 12 };
test('bandScore: typical 1, observed 0.5, outside <= 0.25 and falls to 0', () => {
  assert.deepEqual(bandScore(6, R), { s: 1, state: 'typical' });
  assert.deepEqual(bandScore(3, R), { s: 0.5, state: 'observed' });
  assert.deepEqual(bandScore(12, R), { s: 0.5, state: 'observed' });
  const o = bandScore(13, R); assert.equal(o.state, 'outside'); assert.ok(o.s > 0 && o.s <= 0.25);
  assert.equal(bandScore(100, R).s, 0);
});

const rules = [
  { id: 'R2', name: 'relief', metric: 'hLevels', ...R }, { id: 'R2', name: 'relief', metric: 'hRange', lo: 0, p10: 3, p90: 12, hi: 20 },
  { id: 'R8', name: 'connected', metric: 'connectedNum', weight: 2, lo: 1, p10: 1, p90: 1, hi: 1 },
  { id: 'R11', name: 'water', metric: 'waterMeanArea', when: { metric: 'waterFrac', gt: 0 }, lo: 2, p10: 3, p90: 6, hi: 13 },
];
test('score: groups, wet-only rule skipped on dry maps, derived metric', () => {
  const dry = { hLevels: 6, hRange: 5, connected: true, waterFrac: 0 };
  const s = score(dry, rules);
  assert.equal(s.groupCount, 2); assert.equal(s.groupsOk, 2); assert.ok(Math.abs(s.total - 1) < 1e-9);
  assert.equal(s.rules.some((r: any) => r.metric === 'waterMeanArea'), false);
  const flat = { hLevels: 1, hRange: 0, connected: true, waterFrac: 0.1, waterMeanArea: 1 };
  const f = score(flat, rules);
  assert.ok(f.groups.R2 < GROUP_OK); assert.deepEqual(f.failed.sort(), ['R11', 'R2']); assert.ok(f.total < 1);
  assert.equal(metricValue({ connected: false }, 'connectedNum'), 0);
  assert.equal(metricValue({}, 'connectedNum'), undefined);
});

test('scoreBatch: share inside tolerance', () => {
  const maps = [{ lanes: 1 }, { lanes: 2 }, { lanes: 5 }, { lanes: 6 }];
  const [b] = scoreBatch(maps, [{ id: 'B1', name: 'corridor', metric: 'lanes', op: '<=', thr: 2, share: 0.5, tol: 0.2 }]);
  assert.equal(b.share, 0.5); assert.equal(b.ok, true);
  assert.equal(scoreBatch(maps, [{ id: 'B1', name: 'c', metric: 'lanes', op: '<=', thr: 2, share: 0.1, tol: 0.2 }])[0].ok, false);
});

test('deriveRanges: min / p10 / p90 / max, conditional rules use only maps where the condition holds, tiny samples dropped', () => {
  const maps = Array.from({ length: 10 }, (_, i) => ({ hLevels: i + 1, waterFrac: i < 4 ? 0 : 0.1, waterMeanArea: i + 1 }));
  const out = deriveRanges([{ id: 'R2', metric: 'hLevels' }, { id: 'R11', metric: 'waterMeanArea', when: { metric: 'waterFrac', gt: 0 } }, { id: 'RX', metric: 'nothing' }], maps);
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].lo, out[0].hi, out[0].n], [1, 10, 10]);
  assert.deepEqual([out[1].lo, out[1].hi, out[1].n], [5, 10, 6]);
});
