// Battle minimap (UI-9, tools/minimap.py): the pre-rendered picture of the map (cell = camera view) at DS
// (64, 46) plus one pawn per unit / camp from the `up` atlas. Art choice, cell -> pixel and pawn rules are [C]; the view is read from the lab camera (below, [G]); which side gets which colour is [L].
import { loadAtlas } from '../shared/dsui/atlas.js';

const ORIGIN = [0x80, 0x54], UNIT_OFS = [-3, -7], MARK_OFS = [-4, -5], PIC = [64, 46];
export const MINIMAP_RECT = { x: 72, y: 55, w: 112, h: 60 };       // the biggest picture (minimap05) on the DS top screen

/** cell index, grid size, view 0..3 -> the pawn's ground point on the top screen. */
export function cellToPx(cell, W, H, rot) {
  const y = Math.floor(cell / W), x = cell % W;
  const [a, b] = [[x, y], [H - 1 - y, x], [W - 1 - x, H - 1 - y], [y, W - 1 - x]][rot];
  let ox = 2 * (W - 1) - 2 * (H - 1); if (W !== H && (rot & 1)) ox = -ox;
  const oy = (W - 1) + (H - 1);
  return [(a - b) * 4 + ORIGIN[0] - ox, (a + b) * 2 + ORIGIN[1] - oy];
}

export class Minimap {
  constructor(root) {
    this.root = root; this.atlases = new Map(); this.recs = null;
    fetch(root + 'minimap/minimap.json').then(r => r.ok ? r.json() : null).then(j => { this.recs = j; this.onload?.(); }).catch(() => {});
  }
  /** Map.dat record -> minimap id from the map id "NN_MM" ([C] Map.dat word 0 = file NN, variant MM; word 2 bits 13..17 = picture). */
  pictureFor(mapId) {
    const m = /^(\d+)_(\d+)$/.exec(mapId || ''); if (!m || !this.recs) return null;
    return this.recs.records.find(r => r.map === +m[1] && r.variant === +m[2]) || null;
  }
  atlas(id) {
    const k = 'minimap' + String(id).padStart(2, '0');
    if (!this.atlases.has(k)) { this.atlases.set(k, null); loadAtlas(this.root, k).then(a => { this.atlases.set(k, a); this.onload?.(); }); }
    return this.atlases.get(k);
  }
  /** Camera view 0..3 [G]: the view whose "toward the viewer" grid diagonal (a + b rising on screen) points most at the lab camera. */
  static view(stage) {
    const m = stage?.model; if (!m) return 0;
    const c = (x, y) => m.center(x, y, 0), o = c(0, 0), ex = c(1, 0).sub(o), ey = c(0, 1).sub(o);
    const cx = stage.camera.position.x - stage.controls.target.x, cz = stage.camera.position.z - stage.controls.target.z;
    const dirs = [[1, 1], [1, -1], [-1, -1], [-1, 1]];          // views 0..3: +x+y, +x-y, -x-y, -x+y
    let best = 0, bd = -Infinity;
    dirs.forEach(([sx, sy], v) => { const d = (ex.x * sx + ey.x * sy) * cx + (ex.z * sx + ey.z * sy) * cz; if (d > bd) { bd = d; best = v; } });
    return best;
  }
  /** Draw at the current DS origin. g = Game, up = `up` atlas, view = 0..3. */
  draw(ctx, k, g, up, view) {
    const rec = this.pictureFor(g.mapEntry?.id); if (!rec) return;
    const at = this.atlas(rec.minimap); if (!at) return;
    const S = g.S, W = g.mapEntry.w || rec.w, H = g.mapEntry.h || rec.h;
    at.draw(ctx, view, PIC[0], PIC[1], k);
    const pawns = [];
    const player = S.playerSide ?? S.rules.turnOrder[0];
    for (const u of S.units) {
      if (u.hp <= 0) continue;
      const [px, py] = cellToPx(u.y * W + u.x, W, H, view), mine = u.side === player;
      pawns.push({ y: py, cell: (mine ? 110 : 112) + (u.hasActed ? 1 : 0), x: px + UNIT_OFS[0], oy: py + UNIT_OFS[1] });
    }
    for (const [side, c] of Object.entries(S.rules.camps || {})) {          // camp marker: 114 / 115 by side [L]
      const [px, py] = cellToPx(c.y * W + c.x, W, H, view);
      pawns.push({ y: py, cell: 114 + (+side === player ? 0 : 1), x: px + MARK_OFS[0], oy: py + MARK_OFS[1] });
    }
    pawns.sort((a, b) => a.y - b.y);                                         // ascending sprite y: lower pawns overlap higher
    for (const p of pawns) up.draw(ctx, p.cell, p.x, p.oy, k);
  }
}
