// FONT RULE regression: the art modal's Close button is the ROM-font dsButton (same as the Dex Back / Close button); the plain <button> is only the pre-load fallback and must be marked data-ds-font-ok.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('./artmodal.js', import.meta.url), 'utf8');
test('Close uses the DS button (txtButton, label role button)', () => { assert.match(src, /import \{ dsButton, buttonsReady \} from '\.\/dsui\/domButton\.js'/); assert.match(src, /txtButton\('Close'/); });
test('plain fallback is a marked exception', () => { assert.match(src, /dataset\.dsFontOk = 'art modal Close/); });
test('no native title tooltip on the enlarge target', () => { assert.doesNotMatch(src, /el\.title\s*=/); });
