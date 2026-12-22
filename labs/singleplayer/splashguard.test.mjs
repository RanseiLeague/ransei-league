// node --test labs/singleplayer/splashguard.test.mjs : source guard for review 2026-12-12 finding 2. battle.js needs the DOM, so this checks the structure:
// every error path of the battle hand-off (sessionStorage.setItem throwing, any exception while building the iframe) goes through `fail`, which closes the splash (z-70 overlay) and releases the battle page.
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('./battle.js', import.meta.url), 'utf8');
test('hand-off errors close the splash', () => {
  const fail = src.match(/const fail = e => \{[^\n]*\};/)?.[0] ?? ''; assert.match(fail, /splash\?\.close\(\)/); assert.match(fail, /__disposeBattle/); assert.match(fail, /resolve\(\{ error/);
  const setItem = src.match(/sessionStorage\.setItem\('sp\.battle'[^\n]*\n/)?.[0] ?? ''; assert.match(setItem, /catch \(e\) \{ fail\(e\); return; \}/); assert.doesNotMatch(setItem, /return resolve\(\{ error/);
  assert.match(src, /catch \(e\) \{ if \(on\) removeEventListener\('message', on\); fail\(e\); \}/);
});
