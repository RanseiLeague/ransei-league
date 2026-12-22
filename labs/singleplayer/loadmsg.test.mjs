import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = f => readFileSync(new URL(f, import.meta.url), 'utf8');
// the loading line must be hooked to the REAL load stages and add no delay (shared/loadmsg.test.mjs covers the logic)
test('arena wait box takes its text from the job state; no sleep was added', () => {
  const a = src('./arenaload.js'); assert.match(a, /arenaWaitText\(r\.entry\?\.state\)/); assert.equal((a.match(/sleep\(/g) || []).length, 1);   // only the existing 500 ms poll
});
test('battle page: data / board / units steps hooked, done before the VS intro, only in run mode', () => {
  const m = src('../skirmish/main.js'), g = src('../skirmish/game.js');
  assert.match(m, /if \(RUN && !SPLASH\) \{ loadFont = null;.*LOAD_STEPS\.data/); assert.match(m, /LOAD_STEPS\.board/); assert.match(m, /g\.onLoad = /);
  assert.ok(g.indexOf("onLoad?.('units')") > g.indexOf('stage.loadMap') && g.indexOf("onLoad?.('done')") < g.indexOf('this.intro(this)'));
  assert.match(m, /function fatal\(html\) \{ loadMsg\?\.done\(\)/);
});
test('splash mode (&splash=1): the battle page has no own loading line and no VS intro, reports sp-ready and waits for sp-go; skirmish keeps its VS intro', () => {
  const m = src('../skirmish/main.js'), b = src('./battle.js');
  assert.match(m, /const SPLASH = RUN && params\.get\('splash'\) === '1'/); assert.match(m, /intro: SPLASH \? \(\) => splashGo : g2 => scenes\.vsIntro\(g2\)/);
  assert.match(m, /type: 'sp-ready'/); assert.match(m, /type === 'sp-go'/);
  assert.match(b, /'&splash=1'/); assert.match(b, /type: 'sp-go'/);
});
