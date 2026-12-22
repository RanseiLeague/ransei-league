// Page-text audit (node --test labs/skirmish/messages.test.mjs): no battle message window text may carry markup (the stat-change bug showed
// `<span class="s1">Meowth</span>'s ... fell sharply!`), and the window callers must never feed the HTML `uname` span into `say`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { statMessage, STAT_NAME } from './levelsbattle.js';

test('statMessage is plain text for every stat / direction / size', () => {
  for (const stat of Object.keys(STAT_NAME)) for (const direction of ['rose', 'fell']) for (const stages of [1, 2, 3]) for (const atLimit of [false, true]) {
    const t = statMessage("Meowth", { stat, direction, stages, atLimit });
    assert.ok(!/[<>]/.test(t), t); assert.ok(t.startsWith("Meowth's "), t);
  }
});

test('game.js: say() text never comes from uname() / HTML', () => {
  const src = readFileSync(new URL('./game.js', import.meta.url), 'utf8');
  for (const m of src.matchAll(/\.say\(([^\n]*)/g)) assert.ok(!/uname|name\(e\.|nm\(|<span/.test(m[1]), m[0]);
  assert.ok(!/GT_BANNER|bannerGoal|objectiveHint/.test(src), 'banner gimmick code is removed');
});

test('accuracy / evasion stage messages, chips and effect text', async () => {
  const { critChip, statMessage, stageChips, stageEffectText, STAT_COL } = await import('./levelsbattle.js');
  assert.equal(statMessage('Pidgey', { stat: 'acc', direction: 'fell', stages: -1 }), "Pidgey's accuracy fell!");
  assert.equal(statMessage('Pidgey', { stat: 'eva', direction: 'rose', stages: 2 }), "Pidgey's evasiveness rose sharply!");
  assert.equal(statMessage('Pidgey', { stat: 'eva', atLimit: true, direction: 'rose' }), "Pidgey's evasiveness won't go any higher!");
  assert.equal(critChip({}), null); assert.deepEqual(critChip({ critBoost: 2 }), { n: 2 });
  assert.deepEqual(stageChips({ stg: { atk: 1, acc: -2, eva: 0 } }), [{ stat: 'atk', n: 1 }, { stat: 'acc', n: -2 }]);
  assert.equal(stageEffectText({ stat: 'acc', stages: -1, target: 'enemy', chance: 100 }), "Lowers the target's accuracy by 1 stage.");
  assert.ok(STAT_COL.acc && STAT_COL.eva);
});
