// An enclosed hole (void cells with no way to the board edge) whose playable neighbours are ALL water is filled with water (user rule 2026-12-06: a gap enclosed by one terrain gets that terrain, never an empty slot). Pure; layout cells = { play, role }.
// Design choice, not ROM. A void hole bordered by ground or mixed terrain stays a chasm (the arena viewer floors every enclosed void cell, arena.js pits).
export function enclosedVoids(lay) {
  const { W, H, cells } = lay, outside = new Uint8Array(W * H), q = [];
  const edge = i => { const x = i % W, y = (i - x) / W; return x === 0 || y === 0 || x === W - 1 || y === H - 1; };
  for (let i = 0; i < W * H; i++) if (!cells[i].play && edge(i)) { outside[i] = 1; q.push(i); }
  while (q.length) { const i = q.pop(), x = i % W, y = (i - x) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (!outside[j] && !cells[j].play) { outside[j] = 1; q.push(j); } } }
  const seen = new Uint8Array(W * H), comps = [];
  for (let s = 0; s < W * H; s++) { if (cells[s].play || outside[s] || seen[s]) continue; const comp = [s], nb = new Set(); seen[s] = 1;
    for (let k = 0; k < comp.length; k++) { const i = comp[k], x = i % W, y = (i - x) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (cells[j].play) nb.add(cells[j].role); else if (!seen[j]) { seen[j] = 1; comp.push(j); } } }
    comps.push({ cells: comp, around: [...nb] }); }
  return comps;
}
/** Fills the enclosed voids that only touch water; returns the number of cells filled. */
export function fillEnclosedWater(lay) {
  let n = 0; for (const c of enclosedVoids(lay)) if (c.around.length && c.around.every(r => r === 'water')) for (const i of c.cells) { lay.cells[i] = { ...lay.cells[i], play: true, role: 'water' }; n++; }
  return n;
}
