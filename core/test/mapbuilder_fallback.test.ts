// Source-arena fallback never picks an arena the node's tier may not fight on (user bug 2026-12-05: boss node fell back to the excluded 10_00).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { sourceArena } from '../../labs/mapbuilder/tilesolve.js';
const ctxOf = (ids: string[], seen: string[]) => ({ tmaps: Object.fromEntries(ids.map(id => [id, { meta: { w: 11, h: 11, tiles: { map() { seen.push(id); return []; } } } }])) });
test('sourceArena: only allowed arenas are even considered; none allowed -> null', () => {
  const seen: string[] = [], ctx = ctxOf(['10_00', '34_01', '34_00', '15_00', '30_01'], seen);
  assert.equal(sourceArena(ctx, { seed: 1, size: 13 }, () => false), null); assert.deepEqual(seen, []);
  sourceArena(ctx, { seed: 1, size: 13 }, (id: string) => id === '34_01'); assert.deepEqual(seen, ['34_01']);
  seen.length = 0; sourceArena(ctx, { seed: 1, size: 13 }); assert.ok(!seen.includes('15_00') && !seen.includes('30_01'), 'never-fight and ignored arenas are never tried, with or without a predicate');
});
