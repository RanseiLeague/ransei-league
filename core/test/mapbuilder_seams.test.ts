// Hard ground seams (labs/mapbuilder/seams.js) on synthetic tile border colours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab module
import { seamMetrics, pairDiff } from '../../labs/mapbuilder/seams.js';
const col = (r: number, g: number, b: number) => Array(8).fill([r, g, b]), sig = (c: number[][]) => ({ N: c, S: c, W: c, E: c });
const S: Record<string, any> = { grass: sig(col(100, 180, 50)), sand: sig(col(220, 200, 150)) };
test('pairDiff is 0 for equal borders and large for sand against grass', () => { assert.equal(pairDiff(S.grass.E, S.grass.W), 0); assert.ok(pairDiff(S.grass.E, S.sand.W) > 0.2); });
test('a sand column against grass is one straight hard run; a lone grass cell in sand is an island', () => {
  const rows = ['ggss', 'ggss', 'ggss', 'ggss'].map(r => [...r].map(c => (c === 'g' ? 'grass' : 'sand'))), play = () => true;
  const m = seamMetrics((id: string) => S[id], rows, 4, 4, play);
  assert.equal(m.hard, 4); assert.equal(m.runMax, 4);
  const iso = [['sand', 'sand', 'sand'], ['sand', 'grass', 'sand'], ['sand', 'sand', 'sand']];
  assert.equal(seamMetrics((id: string) => S[id], iso, 3, 3, play).islands, 1);
});
