import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMovesParam, formatMovesParam, movesFor } from './movesparam.js';
const names = { tackle: 1, surf: 2, substitute: 3, 'thunder wave': 4, growl: 5 }, nameOf = id => ({ 1: 'Tackle', 2: 'Surf', 3: 'Substitute', 4: 'Thunder Wave', 5: 'Growl' })[id];
const resolve = t => /^\d+$/.test(t) ? +t : names[t.toLowerCase()];
test('old all-units form', () => {
  const p = parseMovesParam('Substitute,Tackle,thunder wave', resolve);
  assert.deepEqual(p.all, [3, 1, 4]); assert.deepEqual(p.units, {}); assert.deepEqual(movesFor(p, 1, 5), [3, 1, 4, null]);
});
test('per-unit form, 1-based keys, ids and names, cut to 4, duplicates dropped', () => {
  const p = parseMovesParam('1.1=Substitute|Tackle;2.3=2|Surf|Growl|Tackle|Thunder Wave', resolve);
  assert.deepEqual(p.units, { '0.0': [3, 1], '1.2': [2, 5, 1, 4] }); assert.equal(p.all, null);
  assert.equal(movesFor(p, 0, 1), undefined); assert.deepEqual(movesFor(p, 0, 0), [3, 1, null, null]);
});
test('mixed: bare list is the default, unit entries override', () => {
  const p = parseMovesParam('Tackle;1.2=Surf', resolve);
  assert.deepEqual(movesFor(p, 0, 0), [1, null, null, null]); assert.deepEqual(movesFor(p, 0, 1), [2, null, null, null]);
});
test('unknown moves and bad keys are reported, empty entries ignored', () => {
  const p = parseMovesParam('1.1=Nope|Surf;x=Tackle;2.1=Nope;;', resolve);
  assert.deepEqual(p.units, { '0.0': [2] }); assert.deepEqual(p.unknown, ['Nope', 'x', 'Nope']);
});
test('format round-trips', () => {
  const s = 'Tackle,Growl;1.1=Substitute|Tackle;2.3=Surf', p = parseMovesParam(s, resolve);
  assert.equal(formatMovesParam(p, nameOf), s); assert.equal(formatMovesParam({}, nameOf), '');
});
