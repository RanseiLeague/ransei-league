// node --test labs/singleplayer/movenav.test.mjs : Team button of the move-learn screen returns to the SAME step, decision untouched.
import test from 'node:test'; import assert from 'node:assert/strict';
import { rememberStep, armyBackTarget, MP_BACK } from './movenav.js';
test('remembers each step and Back returns to it (once)', () => {
  for (const arg of [{}, { pick: true }, { confirm: 2 }, { confirm: 0 }]) {
    const S = {}; rememberStep(S, arg);
    assert.deepEqual(armyBackTarget(S, MP_BACK), [MP_BACK, arg]); assert.equal(S.mpStep, null);
  }
});
test('the remembered step is a copy; other args are dropped; no decision state is held', () => {
  const S = {}, arg = { pick: true, junk: 1 }; rememberStep(S, arg); arg.pick = false;
  assert.deepEqual(S.mpStep, { pick: true });
});
test('without a remembered step Back opens the first step; map / world / others unchanged', () => {
  assert.deepEqual(armyBackTarget({}, MP_BACK), [MP_BACK, {}]);
  assert.deepEqual(armyBackTarget({}, 'map'), ['map', undefined]); assert.deepEqual(armyBackTarget({}, 'world'), ['world', undefined]);
  assert.equal(armyBackTarget({}, 'shop'), null);
});
