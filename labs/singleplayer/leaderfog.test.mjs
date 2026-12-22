import test from 'node:test'; import assert from 'node:assert/strict';
import { drawLeaderTypes } from '../../core/src/index.ts';
import { stopRevealed, typeShown, stopLabel } from './leaderfog.js';
test('fog: cleared and the next stop show their type, later stops show none', () => {
  const g = drawLeaderTypes(482913).gym;
  for (let cleared = 0; cleared <= 8; cleared++) for (let s = 0; s < 8; s++) {
    if (s <= cleared) assert.equal(typeShown(g, s, cleared), g[s]); else assert.equal(typeShown(g, s, cleared), null);
  }
  assert.equal(stopRevealed(0, 0), true); assert.equal(stopRevealed(1, 0), false); assert.equal(typeShown(g, 7, 6), null);
});
test('labels: revealed shows the name, hidden shows ???', () => { assert.equal(stopLabel(3, true, 'kingdom 2'), '3. kingdom 2'); assert.equal(stopLabel(4, false, 'kingdom 2'), '4. ???'); });
test('the draw: 8 distinct Gym types and 4 more distinct Elite types, per seed (no route input exists)', () => {
  for (let seed = 1; seed <= 200; seed++) { const d = drawLeaderTypes(seed), all = [...d.gym, ...d.elite]; assert.equal(d.gym.length, 8); assert.equal(d.elite.length, 4); assert.equal(new Set(all).size, 12); assert.deepEqual(drawLeaderTypes(seed), d); }
});
