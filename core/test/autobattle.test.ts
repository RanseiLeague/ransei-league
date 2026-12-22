// Auto battle (labs/skirmish/autobattle.js) plays the PLAYER's side with the enemy AI: core chooseActions on side 0, same rules, same rng stream.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Action } from '../src/index.ts';
import { chooseActions, hashState, newBattle, sfc32, step, streamOf, validate } from '../src/index.ts';
import { skirmishSetup } from './fixture.ts';

/** The lab loop: whoever's turn it is gets chooseActions; `manual` (player takes over after n actions) hands side 0 to a scripted "human" that just ends the turn. */
function play(seed: number, handBackAfter = -1) {
  const aiRng = streamOf(sfc32, sfc32.init((seed ^ 0x5a5a5a5a) >>> 0));
  let s = newBattle(skirmishSetup(), seed); const log: Action[] = []; let guard = 0;
  while (!s.over && guard++ < 400) {
    const human = handBackAfter >= 0 && s.side === 0 && log.length >= handBackAfter;
    const acts: Action[] = human ? [{ type: 'endTurn' }] : chooseActions(s, s.side, aiRng);
    for (const a of acts) {
      const v = validate(s, a); assert.equal(v.ok, true, `illegal ${JSON.stringify(a)}: ${(v as any).reason}`);
      s = step(s, a).state; log.push(a); if (s.over) break;
    }
  }
  return { s, log };
}
test('AI on the player side: only legal actions, terminates, deterministic per seed', () => {
  for (const seed of [1, 2, 3, 7, 11]) {
    const a = play(seed), b = play(seed);
    assert.equal(a.s.over, true);
    assert.equal(hashState(a.s), hashState(b.s)); assert.deepEqual(a.log, b.log);
  }
});
test('auto can be switched off mid-battle: control returns, the result is still decided by the rules', () => {
  const r = play(5, 6); assert.equal(r.s.over, true);
});
