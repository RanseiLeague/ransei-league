// Draws an attack-range shape on a 9x9 grid relative to the user (centre), facing North (up). Cells are [dx, dy] with y growing south, as the ROM table
// the same cells the game's Tip range grid lights (labs/skirmish/tip.js, 14 cells of the 30-entry table within +-3).
export function drawShape(canvas, cells, { free = false, size = 22 } = {}) {
  const N = 9, c = canvas, ctx = c.getContext('2d'); c.width = c.height = N * size + 1; ctx.clearRect(0, 0, c.width, c.height);
  const lit = new Set((cells || []).map(([x, y]) => x + ',' + y));
  for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) {
    const dx = gx - 4, dy = gy - 4, on = lit.has(dx + ',' + dy), me = dx === 0 && dy === 0;
    ctx.fillStyle = me ? '#2d5fd0' : on ? (free ? '#7a5a1c' : '#d2562f') : ((gx + gy) & 1 ? '#161a24' : '#1b2030');
    ctx.fillRect(gx * size, gy * size, size, size);
    if (me && on) { ctx.fillStyle = '#d2562f'; ctx.fillRect(gx * size + size * .55, gy * size + size * .55, size * .4, size * .4); }
    ctx.strokeStyle = '#2c3344'; ctx.strokeRect(gx * size + .5, gy * size + .5, size, size);
  }
  ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.floor(size * .55)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('U', 4 * size + size / 2, 4 * size + size / 2); ctx.fillStyle = '#9097a6'; ctx.fillText('▲ front', 4 * size + size / 2, size / 2 - 1);
}
