// Move Power stars of the battle info panel. The game computes 1..5 stars from the move's power
// (>= 51 -> 5, >= 41 -> 4, >= 31 -> 3, >= 21 -> 2, >= 1 -> 1, 0 -> none); it is not stored in Waza.dat.
// Art: _out/viewer/hud/star.png (9x9, hud.py export_star). Empty slots are not drawn in the game, so only the filled stars are drawn.
const thresholds = [[51, 5], [41, 4], [31, 3], [21, 2], [1, 1]];

/** Stars (0..5) for a move: accepts a Waza record (`power_stars` or `power`) or a plain power number. */
export function moveStars(move) {
  if (move && typeof move === 'object' && Number.isInteger(move.power_stars)) return move.power_stars;
  const p = typeof move === 'number' ? move : (move?.power ?? 0);
  for (const [t, n] of thresholds) if (p >= t) return n;
  return 0;
}

/** HTML of `n` star images (integer `scale`, pixelated). `root` = data root ('../../_out/viewer/'). Falls back to text stars (labelled) if the art is missing. */
export function starsHtml(root, n, scale = 2) {
  n = Math.max(0, Math.min(5, n | 0));
  if (!n) return '';
  const k = Math.max(1, Math.round(scale)), s = 9 * k;
  const img = `<img class="movestar" src="${root}hud/star.png" width="${s}" height="${s}" alt="" style="image-rendering:pixelated;vertical-align:middle" onerror="this.replaceWith(Object.assign(document.createElement('span'),{textContent:'\\u2605',title:'text fallback: star art not extracted'}))">`;
  return `<span class="movestars" style="white-space:nowrap" aria-label="Power ${n} of 5 stars">${img.repeat(n)}</span>`;
}
