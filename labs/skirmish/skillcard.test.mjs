// Layout assertion for the Skill / Item card in Levels: bottom-left, above the panel, left-aligned, never over it. Run: node labs/skirmish/skillcard.test.mjs
import assert from 'node:assert/strict';
import { cardAbovePanel } from './skillcard_place.js';
for (const [vw, vh, pl, pt, pw, w, h] of [[1280, 720, 20, 600, 500, 190, 230], [1920, 1080, 30, 900, 700, 285, 345], [812, 375, 8, 280, 400, 190, 230], [812, 375, 8, 120, 400, 190, 230]]) {
  const pr = { left: pl, top: pt, width: pw }, b = cardAbovePanel(pr, w, h, vw);
  assert.ok(b.y + b.h <= pt, `card bottom ${b.y + b.h} must clear the panel top ${pt}`);
  assert.ok(b.y >= 4 && b.x >= 4 && b.x + b.w <= vw - 4, 'inside the viewport');
  assert.equal(b.x, Math.max(4, pl), 'left aligned with the panel');
  if (pt - 10 >= h) assert.equal(b.y + b.h, pt - 6, 'directly above (6 px gap)');
}
console.log('skillcard: bottom-left placement ok');
