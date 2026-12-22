// Placement maths of the Skill / Item card (no imports, node-testable).
/** Box of the Skill / Item card in Levels: bottom-left, left-aligned with the panel rect `pr` and directly above it (6 px gap), shrunk when the room above is shorter, clamped to the viewport width.
 *  Pure, so skillcard.test.mjs can assert it (box bottom <= panel top, left aligned). */
export function cardAbovePanel(pr, w, h, vw) {
  const avail = pr.top - 6 - 4; if (h > avail && avail > 40) { const f = avail / h; w = Math.floor(w * f); h = Math.floor(h * f); }
  return { w, h, x: Math.max(4, Math.min(vw - w - 4, pr.left)), y: Math.max(4, pr.top - 6 - h) };
}

