// The map-name tag (theme name / map id, top left of the board UI) is hidden in single-player run mode unless debug mode is on; the Skirmish lab keeps it.
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
const docks = readFileSync(new URL('./docks.js', import.meta.url), 'utf8'), main = readFileSync(new URL('./main.js', import.meta.url), 'utf8');
test('docks.tags draws the map tag only outside run mode or in debug mode', () => {
  assert.match(docks, /const showMap = !g\.runMode \|\| debugOn\(\)/);
  assert.match(docks, /if \(showMap\) \{ up\.draw\(ctx, 19, 0, y, k\)/);
  assert.match(docks, /let y = 70;/); assert.match(docks, /y \+= 18; \}\s+up\.draw\(ctx, 17, 0, y, k\)/);   // Turns left stacks under whatever tags are present
});
test('run battles set game.runMode', () => assert.match(main, /g\.runMode = RUN/));
