// node --test labs/shared/splashdraw.test.mjs : the splash's leader portrait stays whole on the 256 x 192 DS screen and clear of the plates and the loading bar.
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { PORTRAIT } from './splashdraw.js';
test('the portrait box keeps the art ratio (176 x 168), lies on the screen and under the plate', () => {
  assert.ok(Math.abs(PORTRAIT.w / PORTRAIT.h - 176 / 168) < 0.03);
  assert.ok(PORTRAIT.y >= 76 + 30 && PORTRAIT.y + PORTRAIT.h <= 168 && PORTRAIT.w + 4 <= 256);   // plate ends about y 106; loading line at y 172
});
test('drawing never crops big art or edits pixels: smoothing downscale of the whole image, no source rectangle (source check)', () => {
  const src = readFileSync(new URL('./splashdraw.js', import.meta.url), 'utf8');
  for (const m of src.matchAll(/drawImage\(([^;]*)\)/g)) assert.equal(m[1].split(',').length <= 5, true, 'drawImage with a source rect would crop: ' + m[1]);
  assert.doesNotMatch(src, /getImageData|putImageData/);
});
test('both sides draw the same portrait art (portraitUrl), never the head icon; the left box mirrors the right (source check)', () => {
  const src = readFileSync(new URL('./splashdraw.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /headUrl/);
  assert.equal([...src.matchAll(/book\.portraitUrl\(/g)].length, 1, 'one shared draw path for both sides');
  assert.match(src, /sx = right \? 256 - PORTRAIT\.w - 4 : 4/);
});
