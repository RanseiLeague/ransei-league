// node --test labs/skirmish/runend.test.mjs: run mode has no battle-side results scene (the parent's XP / level-up screen is the results step); standalone Skirmish keeps it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const main = readFileSync(new URL('./main.js', import.meta.url), 'utf8'), scenes = readFileSync(new URL('./scenes.js', import.meta.url), 'utf8');
test('runEnd skips the results scene but still posts the result to the parent', () => {
  const body = main.slice(main.indexOf('async function runEnd'), main.indexOf('async function showEnd'));
  assert.match(body, /scenes\.ending\(g, sum, \{ noResult: true \}\)/);
  assert.match(body, /runPost\(\{ result: res, map: runBattle\.mapEntry\.id \}\)/);
  assert.ok(body.indexOf('scenes.ending') < body.indexOf('runPost'), 'Victory / Defeat first, then the message to the parent');
});
test('scenes.ending shows the results scene unless noResult; Skirmish callers never pass it', () => {
  assert.match(scenes, /if \(A\.result && !handlers\.noResult\) await this\.result\(/);
  const showEnd = main.slice(main.indexOf('async function showEnd'), main.indexOf('async function showEnd') + 700);
  assert.ok(!/noResult/.test(showEnd));
});
