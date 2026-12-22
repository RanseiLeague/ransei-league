// Direction-arrow lab: standalone iso board (own projection, no 3D) to iterate how the ROM arrowheads (lo cells 297 / 307 / 312 / 302)
// behave under free orbit. Art from the player's ROM (_out/viewer/hud). Variants: A snap to the 4 ROM slots, B rotate art on a circle, C rotate + true projection.
import { slotsFor, DIR_STATE } from './dirarrows.js';
const $ = id => document.getElementById(id), DATA = '../../_out/viewer/hud/';
const RECT = [[123, 68], [111, 94], [100, 73], [132, 83]], BASE = [297, 307, 312, 302], ANCHOR = [128.5, 91.5];
const CEN = RECT.map(([x, y]) => [x + 12 - ANCHOR[0], y + 12 - ANCHOR[1]]);
const DIRV = [[0, -1], [1, 0], [0, 1], [-1, 0]];        // N E S W on the board grid
const ENEMY = [true, true, false, false];
let doc, img, variant = 'C', yaw = 0, sel = 0, spin = false, hits = [];
const cv = $('c'), ctx = cv.getContext('2d');
// screen vector of grid direction d: board yaw about the vertical, then the tilt squashes the depth axis. yaw 0 puts N up-right like the original's first view.
function screenVec(d, yawDeg, tiltDeg) {
  const a = (yawDeg + 30) * Math.PI / 180, [x, y] = DIRV[d], c = Math.cos(a), s = Math.sin(a);
  const rx = x * c - y * s, ry = x * s + y * c;
  return [rx, ry * Math.sin(tiltDeg * Math.PI / 180)];
}
function cell(i, x, y, k, rot = 0, cx = 0, cy = 0) {   // draw lo cell i with origin (x, y); optional rotation about (cx, cy) in DS px from the origin
  const r = doc.atlases.lo.cells[i]; if (!r) return;
  ctx.save(); ctx.translate(Math.round(x), Math.round(y)); ctx.rotate(rot); ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, r[0], r[1], r[2], r[3], (r[4] - cx) * k, (r[5] - cy) * k, r[2] * k, r[3] * k); ctx.restore();
}
function draw() {
  const k = +$('k').value, tilt = +$('tilt').value, rad = +$('rad').value; yaw = +$('yaw').value;
  $('yawo').textContent = yaw + '°'; $('tilto').textContent = tilt + '°'; $('rado').textContent = rad;
  ctx.clearRect(0, 0, cv.width, cv.height); const ox = cv.width / 2, oy = cv.height / 2 + 20, T = 28 * k;   // tile pitch in px
  // board: 5x5 cells around the unit, drawn as projected quads
  for (let gx = -3; gx <= 3; gx++) for (let gy = -3; gy <= 3; gy++) {
    const P = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([a, b]) => { const a2 = (yaw + 30) * Math.PI / 180, X = gx + a, Y = gy + b; return [ox + (X * Math.cos(a2) - Y * Math.sin(a2)) * T, oy + (X * Math.sin(a2) + Y * Math.cos(a2)) * Math.sin(tilt * Math.PI / 180) * T]; });
    ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath();
    const dir = DIRV.findIndex(([x, y]) => x === gx && y === gy);
    ctx.fillStyle = dir >= 0 && ENEMY[dir] ? (dir === sel ? '#d8c020' : '#7a6a30') : (gx + gy) & 1 ? '#3b5c48' : '#356050'; ctx.fill(); ctx.strokeStyle = '#1d3326'; ctx.stroke();
  }
  ctx.fillStyle = '#6aa0ff'; ctx.beginPath(); ctx.arc(ox, oy - 14, 12, 0, 7); ctx.fill();   // the attacker (placeholder disc)
  ctx.fillStyle = '#e8504a'; DIRV.forEach((v, d) => { if (!ENEMY[d]) return; const sv = screenVec(d, yaw, tilt); ctx.beginPath(); ctx.arc(ox + sv[0] * T, oy + sv[1] * T - 14, 10, 0, 7); ctx.fill(); });
  hits = [];
  const ang = [0, 1, 2, 3].map(d => { const v = screenVec(d, yaw, tilt); return Math.atan2(v[1], v[0]); }), slots = slotsFor(ang);
  for (const d of [0, 1, 2, 3].sort((m, n) => screenVec(m, yaw, tilt)[1] - screenVec(n, yaw, tilt)[1])) {   // nearer (lower on screen) arrows on top
    const b = slots[d], state = !ENEMY[d] ? DIR_STATE.disabled : d === sel ? DIR_STATE.selected : DIR_STATE.normal, id = BASE[b] + state;
    const slotAng = Math.atan2(CEN[b][1], CEN[b][0]), len = Math.hypot(CEN[b][0], CEN[b][1]), v = screenVec(d, yaw, tilt), trueAng = Math.atan2(v[1], v[0]);
    let x, y, rot = 0;   // x, y = cell origin; rotation about the cell's 12,12 centre
    if (variant === 'A') { x = ox + (RECT[b][0] - ANCHOR[0]) * k; y = oy + (RECT[b][1] - ANCHOR[1]) * k; }
    else {
      let cx, cy;
      if (variant === 'B') { cx = ox + Math.cos(trueAng) * rad * k; cy = oy + Math.sin(trueAng) * rad * k; }
      else { const m = Math.hypot(v[0], v[1]) || 1; cx = ox + v[0] / 1 * T * (rad / 28); cy = oy + v[1] * T * (rad / 28); void m; }
      rot = trueAng - slotAng; x = cx - 12 * k; y = cy - 12 * k;
    }
    const ccx = 12 * k; ctx.save(); ctx.translate(x + ccx, y + ccx); ctx.rotate(rot); ctx.translate(-ccx, -ccx); cell(id, 0, 0, k); ctx.restore();
    if (ENEMY[d]) hits.push({ d, x: x - 0, y, w: 24 * k, h: 24 * k });
  }
}
function pick(e) { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return hits.find(h => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h); }
let drag = null;
cv.addEventListener('pointerdown', e => { const h = pick(e); if (h) { sel = h.d; draw(); } else drag = [e.clientX, +$('yaw').value]; });
addEventListener('pointerup', () => drag = null);
cv.addEventListener('pointermove', e => { if (drag) { let y = drag[1] + (e.clientX - drag[0]) * 0.5; y = ((y + 540) % 360) - 180; $('yaw').value = y; draw(); } });
for (const id of ['yaw', 'tilt', 'rad', 'k']) $(id).oninput = draw;
addEventListener('keydown', e => { const d = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 }[e.key]; if (d != null && ENEMY[d]) { sel = d; draw(); } });
$('spin').onclick = () => { spin = !spin; $('spin').classList.toggle('on', spin); };
(function tick() { if (spin) { $('yaw').value = ((+$('yaw').value + 181) % 360) - 180; draw(); } requestAnimationFrame(tick); })();
for (const v of ['A', 'B', 'C']) { const b = document.createElement('button'); b.textContent = v; b.onclick = () => { variant = v; for (const x of $('vars').children) x.classList.toggle('on', x === b); draw(); }; if (v === variant) b.classList.add('on'); $('vars').append(b); }
try {
  doc = await (await fetch(DATA + 'hud.json')).json(); img = new Image(); img.src = DATA + 'lo.png'; await img.decode(); draw();
} catch (e) { $('err').textContent = 'Needs the HUD art: run tools/hud.py (' + e.message + ')'; }
