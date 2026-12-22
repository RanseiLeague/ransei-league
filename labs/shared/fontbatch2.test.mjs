// FONT RULE regression for #4 #5 #8 #9 #10: no sans-serif / serif text stand-ins, no arrow / emoji text glyphs outside the ROM charset.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
test('#4 info cue "i" is the ROM small font', () => {
  for (const p of ['../skirmish/docks.js', '../skirmish/infoscreen.js']) { const s = read(p), cue = s.slice(s.indexOf('  cue(ctx, k, x, y)'), s.indexOf('  cue(ctx, k, x, y)') + 900).split('\n').slice(0, 4).join('\n'); assert.match(cue, /drawRole\(ctx, this\.small, 'chip', 'i'/); assert.doesNotMatch(cue, /sans-serif|fillText/); }
});
test('#5 info screen error text uses the ROM font', () => { const s = read('../skirmish/infoscreen.js'); assert.match(s, /ensureDsUi\(this\.root\)/); assert.doesNotMatch(s, /font:16px sans-serif/); });
test('#8 arrows are drawn shapes, dead serif rules gone', () => {
  assert.doesNotMatch(read('../singleplayer/maplab_variants.js'), /'›'/); assert.doesNotMatch(read('../dex/dex.js'), /'→'/);
  assert.doesNotMatch(read('../singleplayer/mapui.css'), /serif/); assert.match(read('./dsui/arrow.js'), /createElement\('canvas'\)/);
});
test('#9 info chip CSS has no serif stand-in', () => assert.doesNotMatch(read('../singleplayer/index.html'), /i\.info\{[^}]*serif/));
test('#10 rotate overlay: ROM font text, no emoji', () => { const s = read('./fitscale.js'); assert.match(s, /dsText/); assert.doesNotMatch(s, /\u{1F4F1}/u); assert.match(s, /dsFontOk = 'rotate prompt/); });
