/** Where the hover move card goes: beside `rect` (right, left, above, below, first that fits whole), clamped inside the window; never over `rect` unless no side has room (then the side with the most room). Pure (no DOM): tools/movecard_hover_check.mjs. */
export function floatSpot(rect, cw, ch, vw, vh, M = 8) {
  const clampY = y => Math.max(4, Math.min(vh - ch - 4, y)), clampX = x => Math.max(4, Math.min(vw - cw - 4, x)), cy = clampY(rect.top + rect.height / 2 - ch / 2), cx = clampX(rect.left);
  const spots = [{ x: rect.right + M, y: cy, room: vw - rect.right - M - 4, need: cw }, { x: rect.left - M - cw, y: cy, room: rect.left - M - 4, need: cw }, { x: cx, y: rect.top - M - ch, room: rect.top - M - 4, need: ch }, { x: cx, y: rect.bottom + M, room: vh - rect.bottom - M - 4, need: ch }];
  const s = spots.find(q => q.room >= q.need) || spots.reduce((b, q) => q.room > b.room ? q : b);
  return { x: clampX(s.x), y: clampY(s.y) };
}
