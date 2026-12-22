// node --test --experimental-strip-types labs/singleplayer/movetile.test.mjs : the learn-move screen shows the new move in ONE tile (table row + extras), no duplicated move card, no empty 'Range' line.
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
const mp = readFileSync(new URL('./moveprompt.js', import.meta.url), 'utf8'), lv = readFileSync(new URL('./levels.js', import.meta.url), 'utf8');
test('moveprompt uses the table row + extras tile in every step, never the full move card', () => {
  assert.ok(!/moveCard/.test(mp)); assert.match(mp, /moveExtras/);
  assert.equal((mp.match(/await tile\('/g) ?? []).length, 2);
  assert.match(mp, /tile\('New move'\)/); assert.match(mp, /tile\('Learn'\)/);
});
test('the card no longer prints the Range line (the ROM range grid is in the table row i)', () => {
  assert.ok(!/t\('Range'/.test(lv)); assert.ok(!/Hover the move in the Team screen/.test(lv));
});
test('moveExtras holds only what the row lacks: effect lines and the new-move range grid', () => {
  const f = lv.slice(lv.indexOf('export async function moveExtras'), lv.indexOf('export async function moveCard'));
  assert.match(f, /moveEffectLines/); assert.match(f, /drawShape/); assert.ok(!/typeIcon|catIcon|Power|Accuracy/.test(f));
});
