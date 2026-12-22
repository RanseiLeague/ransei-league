// HARD GROUND SEAMS (user feedback 2026-12-03: "these seam lines"): where two neighbouring tiles that are not neighbours in their own arena meet with an abrupt colour change along the whole border
// (sand band against grass with a straight cut; a grass square inside sand). Border colours come from the tile art itself (tools/map_tile_edges.py -> _out/mapbuilder/edgesigs.json: 8 segment colours per side).
// Pure (node + browser). sigOf(tileId) -> { N, S, W, E } | undefined.
export const MILD = 0.1;   // visible but soft colour steps: MILD < distance <= HARD
export const HARD = 0.2;   // mean segment colour distance (0..1 of the RGB diagonal) above which a border counts as a hard cut; source-adjacent borders of the ROM average 0.07 (pixel-art noise floor)
export function pairDiff(A, B) { let s = 0, n = 0; for (let k = 0; k < 8; k++) { const p = A?.[k], q = B?.[k]; if (p && q) { s += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / 441.7; n++; } } return n ? s / n : 0; }
/** board: H rows of W tile ids; play(x, y) -> bool. Returns { pairs, hard, hardFrac, runMax, runMean, islands, hardCells } for the playable neighbour pairs. */
export function seamMetrics(sigOf, board, W, H, play, tau = HARD) {
  const hardE = [], hardS = []; let pairs = 0, hard = 0, mild = 0;   // hardE[y][x]: border between (x, y) and (x + 1, y)
  for (let y = 0; y < H; y++) { hardE.push(new Array(W).fill(false)); hardS.push(new Array(W).fill(false)); }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!play(x, y)) continue; const a = sigOf(board[y][x]); if (!a) continue;
    if (x + 1 < W && play(x + 1, y)) { const b = sigOf(board[y][x + 1]); if (b) { pairs++; { const d = pairDiff(a.E, b.W); if (d > tau) { hardE[y][x] = true; hard++; } else if (d > MILD) mild++; } } }
    if (y + 1 < H && play(x, y + 1)) { const b = sigOf(board[y + 1][x]); if (b) { pairs++; { const d = pairDiff(a.S, b.N); if (d > tau) { hardS[y][x] = true; hard++; } else if (d > MILD) mild++; } } }
  }
  const runs = []; // straight runs of hard borders: along a vertical line (E borders, consecutive y) and along a horizontal line (S borders, consecutive x)
  for (let x = 0; x < W; x++) { let r = 0; for (let y = 0; y <= H; y++) { if (y < H && hardE[y][x]) r++; else { if (r) runs.push(r); r = 0; } } }
  for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x <= W; x++) { if (x < W && hardS[y][x]) r++; else { if (r) runs.push(r); r = 0; } } }
  // islands: groups of 1..4 playable cells joined by soft borders and cut off from the rest by hard borders on every side that has a playable neighbour
  const seen = new Set(), key = (x, y) => y * W + x; let islands = 0;
  const soft = (x, y, dx, dy) => { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H || !play(nx, ny)) return null; const h = dx === 1 ? hardE[y][x] : dx === -1 ? hardE[ny][nx] : dy === 1 ? hardS[y][x] : hardS[ny][nx]; return !h; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!play(x, y) || seen.has(key(x, y))) continue; const comp = [[x, y]], st = [[x, y]]; seen.add(key(x, y)); let leaks = false;
    while (st.length) { const [cx, cy] = st.pop(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const s = soft(cx, cy, dx, dy); if (s === true && !seen.has(key(cx + dx, cy + dy))) { seen.add(key(cx + dx, cy + dy)); comp.push([cx + dx, cy + dy]); st.push([cx + dx, cy + dy]); } } }
    if (comp.length <= 4) { let cut = 0; for (const [cx, cy] of comp) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (soft(cx, cy, dx, dy) === false) cut++; if (cut >= 2 * Math.sqrt(comp.length) * 2 - 1 && !leaks) islands++; }
  }
  return { pairs, hard, mild, mildFrac: pairs ? +(mild / pairs).toFixed(3) : 0, hardFrac: pairs ? +(hard / pairs).toFixed(3) : 0, runMax: runs.length ? Math.max(...runs) : 0, runMean: runs.length ? +(runs.reduce((a, b) => a + b, 0) / runs.length).toFixed(2) : 0, islands };
}
