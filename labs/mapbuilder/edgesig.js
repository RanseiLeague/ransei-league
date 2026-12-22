// Seam cost of two tiles from their rendered border colours (tile.sig, thumbs.js edgeSig). Pure, so a Web Worker can use it (genworker.js).
/** Seam cost 0..1 between tile a and tile b = b east of a (dir 'E') or south of a ('S'): mean RGB distance of the facing border strips. 0 for missing art. */
export function edgeCost(a, b, dir) {
  const A = a?.sig?.[dir === 'E' ? 'E' : 'S'], B = b?.sig?.[dir === 'E' ? 'W' : 'N']; if (!A || !B) return 0;
  let s = 0, n = 0; for (let k = 0; k < A.length; k++) if (A[k] && B[k]) { s += Math.hypot(A[k][0] - B[k][0], A[k][1] - B[k][1], A[k][2] - B[k][2]) / 441.7; n++; }
  return n ? s / n : 0;
}
