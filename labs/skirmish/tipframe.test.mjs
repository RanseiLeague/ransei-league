// Art audit item 4 (B1): Tip and Skill card canvases frame themselves with the shared ROM msgwin frame and keep the old 3-step rect frame as the no-atlas fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const tip = readFileSync(new URL('./tip.js', import.meta.url), 'utf8'), card = readFileSync(new URL('./skillcard.js', import.meta.url), 'utf8');
test('tip.js: loads msgwin, frames with drawFrame, falls back to the fillRect frame', () => {
  assert.match(tip, /loadAtlas\(root, 'msgwin'\)/); assert.match(tip, /if \(frameReady\(frameAtlas\)\)[^\n]*drawFrame\(ctx, frameAtlas, 0, 0, TW, H, K\)/);
  assert.match(tip, /else \{ ctx\.fillStyle = o;/); assert.match(tip, /PANELS = /);
});
test('skillcard.js: paintWindow from the shared atlas first, the old frame when it returns false', () => {
  assert.match(card, /if \(!paintWindow\(ctx, frameAtlas\(\), w, H, k, '#1c2c66'\)\)/); assert.match(card, /ctx\.fillStyle = '#e8eef8'; ctx\.fillRect\(0, 0, c\.width, c\.height\)/);
});
