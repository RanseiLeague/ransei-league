// Stat-stage arrows (levels mode, T3): a short up / down arrow effect on the unit when a stage changes. Attack / Defense / Speed / Accuracy use the ROM's own battle-text cell
// (lo 322..333, shared/statarrows.js, art audit A2); Sp. Atk / Sp. Def / Evasion borrow the Attack / Defense / Speed chevron with our label (user decision 2026-11-28); the code-drawn arrows below are the no-pack fallback. 0.6 s;
// skipped when the OS asks for reduced motion. Same overlay mechanism as stage.floatText (three.js sprite in fxGroup).
import * as THREE from 'three';
import { markOverlay } from '../../fx/look.js';
import { STAT_COL } from './levelsbattle.js';
import { loadGameFont } from '../../fx/gamefont.js';
import { loadStatArt } from '../shared/statarrows.js';

const UP = ['...#...', '..###..', '.#####.', '#######', '..###..', '..###..'];   // 7x6 arrow, up; down = mirrored rows
function arrows(up, col, n) {
  const k = 4, w = 9 * n + 1, c = document.createElement('canvas'); c.width = w * k; c.height = 8 * k; const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
  const rows = up ? UP : [...UP].reverse();
  for (let i = 0; i < n; i++) for (const [dx, dy, f] of [[-1, 0, '#101830'], [1, 0, '#101830'], [0, -1, '#101830'], [0, 1, '#101830'], [0, 0, col]]) {
    x.fillStyle = f; rows.forEach((r, j) => [...r].forEach((ch, q) => { if (ch === '#') x.fillRect((1 + i * 9 + q + dx) * k, (1 + j + dy) * k, k, k); }));
  }
  return c;
}
/** Play the arrows on unit `id` (stat key, up = rose); resolves when done. n = 1 or 2 arrows (sharp change). */
export async function stageArrows(stage, id, stat, up, n = 1) {
  const v = stage.views.get(id); if (!v) return;
  try { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch { /* no matchMedia: play */ }
  const art = await loadStatArt(stage.root), font = await loadGameFont(stage.root, 'small').catch(() => null), rom = art?.canvas(stat, up, n, font);
  if (rom) {   // ROM cell at the HUD's pixel scale (like stage.cellText), rising above (or sinking over) the unit
    const sp = stage._pxSprite(rom, 37), S = stage.model.S, base = stage.model.center(v.x, v.y, S * (up ? 0.6 : 1.5));
    return stage.tween(600, t => { stage._pxScale(sp, rom.width, rom.height); sp.position.copy(base); sp.position.y += S * 0.9 * (up ? 1 : -1) * t; sp.material.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3; })
      .then(() => { stage.fxGroup.remove(sp); sp.material.map.dispose(); sp.material.dispose(); });
  }
  const S = stage.model.S, cv = arrows(up, STAT_COL[stat] || '#fff', n), tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })); sp.scale.set(S * 0.14 * cv.width / 4 / 2, S * 0.14 * cv.height / 4 / 2, 1);
  const start = stage.model.center(v.x, v.y, S * (up ? 0.6 : 1.5)); sp.position.copy(start); markOverlay(sp); stage.fxGroup.add(sp);
  return stage.tween(600, t => { sp.position.y = start.y + S * 0.9 * (up ? 1 : -1) * t; sp.material.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3; })
    .then(() => { stage.fxGroup.remove(sp); tex.dispose(); sp.material.dispose(); });
}
