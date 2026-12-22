// node --test labs/shared/quality_isolation.test.mjs: Quality is RENDERING ONLY. The rules (core/src), the battle driver (game.js / autobattle.js / runmode.js) and the data never import or read the
// quality tier, so a battle replayed at High and at Low runs the identical rules code on identical inputs (final state hash equal by construction; core's own replay tests cover the state).
// Only the render modules below may use it, and none of them writes to the battle state (they read `stage` views, Look settings and the HUD).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
const root = new URL('../../', import.meta.url);
const walk = d => readdirSync(new URL(d, root)).flatMap(f => { const p = d + f; return statSync(new URL(p, root)).isDirectory() ? walk(p + '/') : /\.(ts|js|mjs)$/.test(f) ? [p] : []; });
const uses = /quality|opt-quality|qualityrt|\.quality\b/i;

test('core and the battle driver never see the quality tier', () => {
  const files = [...walk('core/src/'), 'labs/skirmish/game.js', 'labs/skirmish/autobattle.js', 'labs/skirmish/runmode.js', 'labs/skirmish/levelsbattle.js', 'labs/skirmish/objects.js', 'labs/skirmish/army.js', 'labs/skirmish/armies.js'];
  for (const f of files) assert.ok(!uses.test(readFileSync(new URL(f, root), 'utf8')), f + ' must not depend on Quality');
});
test('quality.js is pure: no imports, no DOM, no clock', () => {
  const s = readFileSync(new URL('labs/shared/quality.js', root), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
  assert.ok(!/^\s*import\s/m.test(s) && !/document\.|window\.|performance\.now|Math\.random|Date\.now/.test(s));
});
test('the render hooks only touch view objects (no game.S writes)', () => {
  const s = readFileSync(new URL('labs/skirmish/qualityrt.js', root), 'utf8');
  assert.ok(!/\bS\.\w+\s*=[^=]|game\.|\.units\b/.test(s));
});
