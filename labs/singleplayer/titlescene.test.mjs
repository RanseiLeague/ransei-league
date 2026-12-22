// node --test labs/singleplayer/titlescene.test.mjs : the title's random rivals (two different characters, two different Pokemon, any combination).
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawRivals } from './titlescene.js';

const row = (index, group) => ({ index, group });
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };

test('two characters, two species, records without art left out', () => {
  const rows = [row(0, 0), row(1, 0), row(2, 1), row(3, 2)];
  for (let n = 0; n < 200; n++) {
    const [a, b] = drawRivals(rows, id => id !== 3);
    assert.notEqual(rows[a.id].group, rows[b.id].group); assert.notEqual(a.species, b.species);
    for (const p of [a, b]) { assert.notEqual(p.id, 3); assert.ok(p.species >= 0 && p.species < 200); }
  }
});
test('the draw is over characters, not rank records; too few characters give fewer entries', () => {
  assert.deepEqual(drawRivals([row(0, 0), row(1, 0)], () => true, seq(0)), [{ id: 0, species: 0 }]);
  assert.deepEqual(drawRivals([]), []);
});
