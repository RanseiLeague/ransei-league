// node --test labs/skirmish/logspan.test.mjs : game.js log lines must never run name() / uname() (an HTML span) through esc() (U8: raw <span class="s1"> in the log)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('./game.js', import.meta.url), 'utf8');
test('no esc() around the HTML-returning name helpers', () => {
  const bad = src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /esc\(\s*(name|nm|this\.uname)\(/.test(l));
  assert.deepEqual(bad, [], 'double-escaped name span at line(s) ' + bad.map(b => b[0]).join(','));
});
