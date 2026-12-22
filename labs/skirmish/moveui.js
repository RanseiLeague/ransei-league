// FOUR-MOVE BATTLE UI (levels mode, slice E2, mock: movesuilab.js, whose drawing code is reused here). Design choice, not ROM: categories, 4 slots, re-order, the code-drawn category icons.
//  * MoveUi (command stack A3 + attack card B): Fight opens the 2x2 slots (61x24 each) + Back; a slot opens the card (name band in the type colour, badge, category, Power, Accuracy, range grid, effects,
//    status, Use / Cancel / Re-order); Use starts the engine's aiming for that move (hud.menuMode 'target': range tiles, direction arrows, damage bubble, all from core). Greyed slots open the card with Use greyed.
//  * Re-order is the display order only (game.slotPerm per unit): the core keeps its slots, the action carries the core slot (moveSlot), so replays and results are untouched.
//  * drawSlot / drawPanelSlot / attackCard are also used by the bottom-left info panel C2 (docks.js).
// No ROM data is committed: art is read at runtime from the player's own data (cmn / up atlases, ROM fonts, type badges). Never called outside levels mode.
import { loadAtlas } from '../shared/dsui/atlas.js';
import { floatSpot } from '../shared/floatspot.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole, txtButton } from '../shared/text.js';
import { loadTypeIcons, typeIconInfo } from '../shared/typeicons.js';
import { drawFrame } from './skillcard.js';
import { tipText, tipWaza } from './tip.js';
import { shapeCells, slotInfos, shownPerm } from './levelsbattle.js';

export const TYPE_COL = ['#a8a878', '#f08030', '#6890f0', '#f8d030', '#78c850', '#98d8d8', '#c03028', '#a040a0', '#e0c068', '#a890f0', '#f85888', '#a8b820', '#b8a038', '#705898', '#7038f8', '#705848', '#b8b8d0'];
export const CAT = { physical: ['Physical', '#e8602c'], special: ['Special', '#5a94f0'], status: ['Status', '#b4b4c0'] };
const GREY = '#b0b0b0', GOLD = '#ffd23c', INK = '#3a2a10';
const ICONS = {   // 9x9 [G, own art; keep in sync with labs/singleplayer/levels.js]
  physical: ['#...#...#', '.#..#..#.', '..#.#.#..', '...###...', '#########', '...###...', '..#.#.#..', '.#..#..#.', '#...#...#'],
  special: ['..#####..', '.#.....#.', '#..###..#', '#.#...#.#', '#.#.#.#.#', '#.#...#.#', '#..###..#', '.#.....#.', '..#####..'],
  status: ['..#####..', '.#######.', '#########', '.........', '#########', '.........', '#########', '.#######.', '..#####..'],
};
let ART = null;
/** Load (once) the atlases, fonts and type badges. */
export async function loadMoveArt(root) {
  if (ART) return ART;
  const [cmn, up, font, small] = await Promise.all([loadAtlas(root, 'cmn'), loadAtlas(root, 'up'), loadGameFont(root, 'font'), loadGameFont(root, 'small')]);
  await loadTypeIcons(root);
  const badge = await Promise.all(Array.from({ length: 17 }, (_, t) => new Promise(res => { const i = typeIconInfo(root, t); if (!i) return res(null); const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = root + 'hud/' + i.file; })));
  return ART = { cmn, up, font, small, badge };
}
export const moveArt = () => ART;

function badge(ctx, t, x, y, k, grey = false) {
  const im = ART.badge[t]; if (!im) return 0; ctx.save(); ctx.imageSmoothingEnabled = false; if (grey) ctx.filter = 'grayscale(1) opacity(0.6)';
  ctx.drawImage(im, 0, 0, im.width, im.height, Math.round(x * k), Math.round(y * k), im.width * k, im.height * k); ctx.restore(); return im.width;
}
export function catIcon(ctx, cat, x, y, k, grey = false) {
  const rows = ICONS[cat]; if (!rows) return; const col = grey ? '#8a8a94' : CAT[cat][1];
  for (const [dx, dy, c] of [[-1, 0, '#101830'], [1, 0, '#101830'], [0, -1, '#101830'], [0, 1, '#101830'], [0, 0, col]]) {
    ctx.fillStyle = c; rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '#') ctx.fillRect(Math.round((x + i + dx) * k), Math.round((y + j + dy) * k), k, k); }));
  }
}
const fitName = (f, s, w) => { if (f.width(s) + 2 <= w) return s; let a = Array.from(s); while (a.length > 1 && f.width(a.join('') + '.') + 2 > w) a.pop(); return a.join('') + '.'; };
const wrap = (f, t, w) => { const out = []; let c = ''; for (const wd of String(t || '').split(' ')) { const n = c ? c + ' ' + wd : wd; if (c && f.width(n) + 2 > w) { out.push(c); c = wd; } else c = n; } if (c) out.push(c); return out; };

/** Face of a slot (stack A3 and panel C2): name on line 1, badge + category icon + power on line 2 (the icon moves up to line 1 when a 3 digit power leaves no room). x, y, w, h in DS px. */
function slotFace(ctx, k, x, y, w, h, info, grey, sh, ink, halo) {
  const { small } = ART, pw = info.power ? small.width(String(info.power)) : small.width('-'), iconUp = pw > 9;
  drawRole(ctx, small, 'body', fitName(small, info.name, w - 8 - (iconUp ? 11 : 0)), x + 4 + sh, y + 1 + sh, k, { fill: ink, halo, box: [x + 3, x + w - 3 - (iconUp ? 11 : 0), y, y + 12] });
  const bw = badge(ctx, info.type, x + 3 + sh, y + 12 + sh, k, grey);
  if (iconUp) catIcon(ctx, info.cat, x + w - 12 + sh, y + 2.5 + sh, k, grey); else catIcon(ctx, info.cat, x + 3 + bw + 3 + sh, y + 12.5 + sh, k, grey);
  drawRole(ctx, small, 'body', info.power ? String(info.power) : '-', x + w - 3 + sh, y + 11 + sh, k, { align: 'r', fill: ink, halo, box: [x + 3 + bw + 2, x + w - 2, y + 11, y + 23] });
}
const frameCell = s => s === 'press' ? 45 : (s === 'hover' || s === 'moving' || s === 'targethover') ? 43 : (s === 'off' || s === 'empty') ? 44 : 42;
/** One slot as a DS stack button (state: normal hover press off empty moving target targethover). info = describeMove(), null = empty slot. */
export function drawSlot(ctx, k, x, y, w, h, info, state, t = 0) {
  const { cmn, small } = ART; drawFrame(ctx, cmn, frameCell(state), x, y, w, h, k); const sh = frameCell(state) === 43 ? 1 : 0, grey = state === 'off' || state === 'empty';
  if (state === 'moving' || state === 'target' || state === 'targethover') {   // gold frame: solid = the slot being moved, pulsing = swap targets
    ctx.save(); ctx.strokeStyle = GOLD; ctx.globalAlpha = state === 'moving' ? 1 : 0.55 + 0.4 * Math.sin(t / 1000 * 5); ctx.lineWidth = k; ctx.strokeRect((x + 0.5) * k, (y + 0.5) * k, (w - 1) * k, (h - 1) * k); ctx.restore();
  }
  if (!info) { drawRole(ctx, small, 'body', state === 'target' || state === 'targethover' ? 'Move here' : 'Empty', x + w / 2 + sh, y + (h - 11) / 2, k, { align: 'c', fill: GREY, box: [x + 2, x + w - 2, y, y + h] }); return; }
  slotFace(ctx, k, x, y, w, h, info, grey, sh, grey ? GREY : undefined, undefined);
}
/** One slot of the bottom-left panel C2 (62x24 on the light plate: dark ink, no halo). */
export function drawPanelSlot(ctx, k, x, y, w, h, info, ok, hover, selected) {
  const { small } = ART; ctx.fillStyle = '#8a7a58'; ctx.fillRect(x * k, y * k, w * k, h * k); ctx.fillStyle = selected ? '#ffd451' : hover ? '#fff8e4' : '#f2ead8'; ctx.fillRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (h - 2) * k);
  if (selected) { ctx.strokeStyle = '#c47a00'; ctx.lineWidth = 2 * k; ctx.strokeRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (h - 2) * k); ctx.strokeStyle = '#fff'; ctx.lineWidth = k; ctx.strokeRect((x + 2.5) * k, (y + 2.5) * k, (w - 5) * k, (h - 5) * k); }   // SELECTED slot (aiming / latched / card): warm fill + gold double frame until deselected
  if (!info) { drawRole(ctx, small, 'body', 'Empty', x + w / 2, y + 7, k, { align: 'c', fill: '#8a7a58', halo: 'transparent' }); return; }
  slotFace(ctx, k, x, y, w, h, info, !ok, 0, ok ? INK : '#8a8a94', 'transparent');
}

/** One row of the compact C4 list (82x13: badge, cut name, category icon, power) used below 1280x720 where the 281 px C2 panel does not fit [G]. */
export function drawPanelRow(ctx, k, x, y, w, h, info, ok, hover, selected) {
  const { small } = ART; ctx.fillStyle = '#8a7a58'; ctx.fillRect(x * k, y * k, w * k, h * k); ctx.fillStyle = hover ? '#fff8e4' : '#f2ead8'; ctx.fillRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (h - 2) * k);
  if (selected) { ctx.strokeStyle = GOLD; ctx.lineWidth = k; ctx.strokeRect((x + 1.5) * k, (y + 1.5) * k, (w - 3) * k, (h - 3) * k); }
  if (!info) { drawRole(ctx, small, 'body', 'Empty', x + w / 2, y - 1, k, { align: 'c', fill: '#8a7a58', halo: 'transparent' }); return; }
  const ink = ok ? INK : '#8a8a94', bw = badge(ctx, info.type, x + 1, y + 1, k, !ok);
  drawRole(ctx, small, 'body', fitName(small, info.name, w - bw - 28), x + bw + 3, y - 1, k, { fill: ink, halo: 'transparent', box: [x + bw + 2, x + w - 25, y - 1, y + 12] });
  catIcon(ctx, info.cat, x + w - 24, y + 2, k, !ok); drawRole(ctx, small, 'body', info.power ? String(info.power) : '-', x + w - 2, y - 1, k, { align: 'r', fill: ink, halo: 'transparent', box: [x + w - 14, x + w - 1, y - 1, y + 12] });
}

/** Iso grid of a range (the plate's projection: x = 6 (dx - dy), y = 3 (dx + dy), cell 94 lit, marker 93). Returns {w, h}; draws at (ox, oy) when ctx is given. */
function grid(ctx, cells, ox, oy, k) {
  const { up } = ART; let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
  for (const [dx, dy] of [...cells, [0, 0]]) { x0 = Math.min(x0, dx - 1); x1 = Math.max(x1, dx + 1); y0 = Math.min(y0, dy - 1); y1 = Math.max(y1, dy + 1); }
  x0 = Math.max(x0, -4); x1 = Math.min(x1, 4); y0 = Math.max(y0, -5); y1 = Math.min(y1, 2);
  const P = (dx, dy) => [6 * (dx - dy), 3 * (dx + dy)]; let a = 1e9, b = -1e9, c0 = 1e9, d0 = -1e9;
  for (let dy = y0; dy <= y1; dy++) for (let dx = x0; dx <= x1; dx++) { const [x, y] = P(dx, dy); a = Math.min(a, x); b = Math.max(b, x + 12); c0 = Math.min(c0, y); d0 = Math.max(d0, y + 7); }
  const w = b - a + 4, h = d0 - c0 + 4; if (!ctx) return { w, h };
  ctx.fillStyle = '#0c1440'; ctx.fillRect(ox * k, oy * k, w * k, h * k); const gx = ox + 2 - a, gy = oy + 2 - c0;
  ctx.save(); ctx.scale(k, k);
  for (let dy = y0; dy <= y1; dy++) for (let dx = x0; dx <= x1; dx++) { const [x, y] = P(dx, dy); ctx.beginPath(); ctx.moveTo(gx + x + 6, gy + y); ctx.lineTo(gx + x + 12, gy + y + 3.5); ctx.lineTo(gx + x + 6, gy + y + 7); ctx.lineTo(gx + x, gy + y + 3.5); ctx.closePath(); ctx.fillStyle = '#0c1440'; ctx.fill(); ctx.strokeStyle = '#5a78c8'; ctx.lineWidth = 0.6; ctx.stroke(); }
  ctx.restore();
  for (const [dx, dy] of cells) if (dx >= x0 && dx <= x1 && dy >= y0 && dy <= y1) { const [x, y] = P(dx, dy); up.draw(ctx, 94, gx + x, gy + y, k); }
  const [mx, my] = P(0, 0); up.draw(ctx, 93, gx + mx + 2, gy + my + 1, k); return { w, h };
}

/** The attack card B (as in the lab). info = describeMove(); cells = range cells; o = { buttons, hover, press, reorder (latched), reason (greyed: why), noEffectsNote }. Returns { c, btn:{use,cancel,reorder}, w, h } (DS px rects). */
export function attackCard(info, cells, k, o = {}) {
  const { cmn, small, font, up } = ART, w = o.w || 156, gb = grid(null, cells, 0, 0, 1), w2 = w - 8 - 118, below = gb.w > w2, lines = wrap(small, o.desc || info.desc || '', w - 16);
  const rows = []; for (const e of info.effects) rows.push(['Effect', e, null]); if (info.notImpl) rows.push(['Effect', info.notImpl, '#8a93a6']); for (const e of info.drawbacks) rows.push(['Drawback', e, '#ffb090']);
  if (!o.noStatus) rows.push(['Status', o.reason ? 'Not usable: ' + o.reason : 'Ready', o.reason ? '#ff9a9a' : '#9be89b']);
  const rl = rows.map(([l, v]) => wrap(small, v, w - 16 - 44)); let y = 24; const topH = Math.max(38, below ? 38 : gb.h + 2); y += topH + 4; const descY = y; y += lines.length * 12 + (lines.length ? 4 : 0);
  const rowsY = y; rl.forEach(r => { y += r.length * 12; }); y += 4; const gridY = y; if (below) y += gb.h + 4;
  const chip = o.chip ?? o.buttons, bh = o.buttons && !o.slim ? 28 : 0, H = Math.ceil(y + bh + 4);
  const c = document.createElement('canvas'); c.width = w * k; c.height = H * k; const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#e8eef8'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#4a6ab8'; ctx.fillRect(k, k, (w - 2) * k, (H - 2) * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect(3 * k, 3 * k, (w - 6) * k, (H - 6) * k);
  ctx.fillStyle = TYPE_COL[info.type] || '#888'; ctx.fillRect(3 * k, 3 * k, (w - 6) * k, 16 * k);
  drawRole(ctx, font, 'title', info.name, 8, 5, k, { fill: '#fff', box: [6, chip ? w - 54 : w - 50] });
  const btn = {}, grey = !!o.reason;
  if (chip) {   // small Re-order chip in the band: the blank cmn frame shortened (drawFrame), ROM small label
    btn.reorder = [w - 52, 5, 46, 12]; const cell = o.reorder || o.press === 'reorder' ? 45 : (o.hover === 'reorder' || o.focus === 'reorder') ? 43 : 42;
    drawFrame(ctx, cmn, cell, w - 52, 5, 46, 12, k); drawRole(ctx, small, 'choice', 'Re-order', w - 29 + (cell === 43 ? 1 : 0), 4 + (cell === 43 ? 1 : 0), k, { align: 'c', ...(o.reorder ? { fill: GOLD } : {}), box: [w - 51, w - 7, 4, 17] });
  } else drawRole(ctx, small, 'choice', 'Attack', w - 7, 7, k, { align: 'r', fill: '#fff' });
  badge(ctx, info.type, 8, 25, k); catIcon(ctx, info.cat, 51, 25, k); drawRole(ctx, small, 'body', CAT[info.cat][0], 63, 23, k, { fill: CAT[info.cat][1] });
  drawRole(ctx, small, 'label', 'Power', 50, 35, k, { fill: '#9fc0ff' }); drawRole(ctx, small, 'body', info.power ? String(info.power) : '-', 82, 35, k);
  drawRole(ctx, small, 'label', 'Accuracy', 50, 47, k, { fill: '#9fc0ff' }); drawRole(ctx, small, 'body', info.acc + '%', 98, 47, k);
  if (!below) grid(ctx, cells, w - 8 - gb.w, 24, k);
  let ty = descY; for (const l of lines) { drawRole(ctx, small, 'body', l, 8, ty, k); ty += 12; }
  ty = rowsY; rows.forEach(([lab, , fill], i) => { drawRole(ctx, small, 'label', lab, 8, ty, k, { fill: '#9fc0ff' }); rl[i].forEach((l, j) => drawRole(ctx, small, 'body', l, 52, ty + j * 12, k, fill ? { fill } : {})); ty += rl[i].length * 12; });
  if (below) grid(ctx, cells, Math.round((w - gb.w) / 2), gridY, k);
  if (o.buttons && !o.slim) {
    const by = H - 4 - 24; [['use', 'Use', Math.round(w / 2) - 57, !grey], ['cancel', 'Cancel', Math.round(w / 2) + 2, true]].forEach(([id, label, bx, ok]) => {
      btn[id] = [bx, by, 55, 24]; const hot = (o.hover === id || o.focus === id) && ok; cmn.draw(ctx, !ok ? 44 : o.press === id ? 45 : hot ? 43 : 42, bx, by, k);
      const sh = ok && o.press !== id && hot ? 1 : 0; drawRole(ctx, font, 'button', label, bx + 27 + sh, by + 3 + sh, k, { align: 'c', ...(!ok ? { fill: GREY } : {}), box: [bx + 2 + sh, bx + 52 + sh, by + 3 + sh, by + 20 + sh] });
    });
  }
  return { c, btn, w, h: H };
}

/** A canvas of w x h DS px at scale k with hit rects: draw(ctx, k, view, t) fills it and calls view.hit(id, x, y, w, h). Handlers: view.onclick(id), view.onhover(id). */
class View {
  constructor(w, h, k, draw) {
    const c = this.canvas = document.createElement('canvas'); Object.assign(this, { w, h, k, draw, hover: null, press: null, hits: [], onclick: null, onhover: null });
    c.width = w * k; c.height = h * k; c.style.cssText = 'display:block;image-rendering:pixelated;pointer-events:auto;touch-action:manipulation';
    const at = e => { const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * w, y = (e.clientY - r.top) / r.height * h; for (let i = this.hits.length - 1; i >= 0; i--) { const [id, a, b, cw, ch] = this.hits[i]; if (x >= a && x < a + cw && y >= b && y < b + ch) return id; } return null; };
    c.onpointermove = e => { const id = at(e); if (id !== this.hover) { this.hover = id; this.paint(); this.onhover?.(id); } };
    c.onpointerleave = () => { this.hover = this.press = null; this.paint(); this.onhover?.(null); };
    c.onpointerdown = e => { if (e.button !== 0) return; e.stopPropagation(); this.press = at(e); this.hover = this.press; this.paint(); };
    c.onpointerup = e => { if (e.button !== 0) return; const id = at(e), p = this.press; this.press = null; this.paint(); if (id && id === p) this.onclick?.(id); };
    c.onclick = e => e.stopPropagation(); c.oncontextmenu = e => e.preventDefault();
  }
  hit(id, x, y, w, h) { this.hits.push([id, x, y, w, h]); }
  paint(t = performance.now()) { const ctx = this.canvas.getContext('2d'); ctx.imageSmoothingEnabled = false; this.hits = []; ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); this.draw(ctx, this.k, this, t); }
}

const SLOT = i => [(i % 2) * 63, Math.floor(i / 2) * 26, 61, 24], BACK = [0, 52, 124, 15], STACK_W = 124, STACK_H = 67 + 14;
/** The command stack (A3) + attack card (B) of the unit being commanded; owned by the HUD (hud.moveUi), shown while hud.menuMode is 'slots'. */
export class MoveUi {
  constructor(hud) {
    this.hud = hud; this.root = document.createElement('div'); this.root.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;display:none'; hud.root.append(this.root);
    this.mode = 'slots'; this.card = null; this.src = null; this.anim = null; this.sel = null; this.stack = null; this.cardV = null; this.msg = ''; this.key = ''; this.raf = 0;
  }
  hide() { if (this.root.style.display !== 'none') { this.root.style.display = 'none'; this.mode = 'slots'; this.card = null; this.src = null; this.anim = null; this.stack = this.cardV = this.hintV = null; this.root.replaceChildren(); this.key = ''; } }
  get open() { return this.root.style.display !== 'none'; }
  rawPerm(g, u) { return (g.slotPerm ??= new Map()).get(u.id) ?? [0, 1, 2, 3]; }
  perm(g, u) { return shownPerm(this.rawPerm(g, u), !!g.slots?.[4]); }   // Struggle as an extra entry (core slot 4) takes the last display position (levelsbattle.js shownPerm)
  /** Slot states in DISPLAY order (display i shows core slot perm[i]). */
  slots(g, u) { const p = this.perm(g, u); return p.map(c => g.slots?.[c] ?? { slot: c, id: null, ok: false, reason: '' }); }
  /** Esc / right-click / Back: one step out. Returns true when the key was used here (hud.backLevels). */
  back(g) {
    const hud = this.hud;
    if (hud.menuMode === 'target') { const u = g.S.units.find(x => x.id === g.sel), cs = g.moveSlot; g.moveSlot = null; g.refreshSelection(); g.setHot(null); hud.menuMode = 'main'; hud.menuKey = ''; this.card = null; this.key = ''; return true; }   // LEVELS: the panel is the slots view, so Back from aiming just drops the selected attack
    if (hud.menuMode !== 'slots') return false;
    if (this.mode === 'reorder') this.mode = 'slots'; else if (this.card != null) { this.card = null; hud.menuMode = 'main'; hud.menuKey = ''; } else { hud.menuMode = 'main'; this.hide(); hud.menuKey = ''; return true; }
    this.key = ''; this.kick(); return true;
  }
  kick() { this.dirty = true; if (!this.raf) this.raf = requestAnimationFrame(t => this.loop(t)); }
  loop(t) { this.raf = 0; if (!this.open) return; if (this.dirty || this.anim || this.mode === 'reorder') { this.dirty = false; this.stack?.paint(t); } if (this.anim || this.mode === 'reorder') this.raf = requestAnimationFrame(t2 => this.loop(t2)); }
  use(g, u, d) {   // Use: the engine's aiming for THAT move (range tiles, direction arrows, damage bubble)
    const s = this.slots(g, u)[d]; if (!s?.ok) return;
    if (s.info?.self) {   // T3: a self stat move needs no target: the card's Use is the confirmation, the action goes at once
      this.hide(); this.hud.menuMode = 'main'; this.hud.menuKey = ''; g.moveSlot = null; g.act({ type: 'attack', unit: u.id, dir: u.dir, moveSlot: s.slot }); return;
    }
    g.moveSlot = s.slot; g.refreshSelection();
    if (!g.opts.length) { g.moveSlot = null; g.refreshSelection(); return; }
    this.hud.menuMode = 'target'; g.setHot(g.opts[0]); this.hud.menuKey = ''; this.hide();
  }
  swap(g, u, a, b) { const p = [...this.rawPerm(g, u)]; [p[a], p[b]] = [p[b], p[a]]; g.slotPerm.set(u.id, p); this.card = null; this.src = null; this.mode = 'slots'; this.sel = b; this.key = ''; }
  /** Called by the HUD's syncMenu every frame while menuMode is 'slots'. Positions with the stack placement logic (behind the unit, no corners) and builds the canvases when the state changed. */
  sync(g, v, feet, proj, k, cw, ch, dpr) {
    if (!ART) return; const u = g.S.units.find(x => x.id === g.sel); if (!u || !g.slots) return this.hide();
    const sl = this.slots(g, u), kk = k, key = [g.sel, kk, this.mode, this.card, this.src, sl.map(s => (s.ok ? 1 : 0) + ':' + s.id).join(','), this.msg].join('|');
    const bw = STACK_W * k, bh = STACK_H * k; this.root.style.display = 'block';
    if (key !== this.key) {
      this.key = key; this.root.replaceChildren();
      const st = this.stack = new View(STACK_W, STACK_H, k, (ctx, kx, V, t) => this.drawStack(ctx, kx, V, t, g, u)); st.canvas.style.cssText += `;width:${Math.round(STACK_W * k / dpr)}px;height:${Math.round(STACK_H * k / dpr)}px`;
      st.onclick = id => this.click(g, u, id); st.onhover = () => { this.kick(); }; this.root.append(st.canvas); st.paint();
      this.cardV = null; const ci = this.card != null ? sl[this.card] : null; if (ci?.info) this.makeCard(g, u, ci, k, dpr);
    }
    let [x, y] = this.hud.menuPos(g, v, feet, proj, bw, bh, k, cw, ch);
    const cvw = this.cardV ? this.cardV.w * k : 0, cvh = this.cardV ? this.cardV.h * k : 0;
    if (this.cardV) {   // beside the stack, on the side away from the unit; flips when it does not fit, then clamps to the window
      const gap = 6 * k, left = this.hud.menuAnchor === 'left' || this.hud.menuAnchor === 'rom' && x < feet.x; let cx = left ? x - gap - cvw : x + bw + gap; if (cx < 2 || cx + cvw > cw - 2) cx = left ? x + bw + gap : x - gap - cvw;
      cx = Math.max(2, Math.min(cx, cw - cvw - 2)); const cy = Math.max(2, Math.min(y, ch - cvh - 2)); this.cardV.canvas.style.transform = `translate(${Math.round((cx - x) / dpr)}px,${Math.round((cy - y) / dpr)}px)`;
    }
    this.root.style.transition = this.moved ? 'transform 110ms ease-out' : 'none'; this.moved = true; this.root.style.transform = `translate(${Math.round(x / dpr)}px,${Math.round(y / dpr)}px)`;
    if (this.mode === 'reorder' || this.anim) this.kick();
  }
  /** LEVELS panel mode (cmdpanel.js): ONE move card, floating above the bottom-left info panel (no stack, no separate hover Tip). Shown for the hovered slot (temporary, 350 ms grace + while the pointer is on the card) and PINNED
   *  for the selected slot (aiming, latched self move, or a greyed slot opened by click) until the move is deselected (Back / same slot again / another slot). Fields: name, type badge, category + icon, Power, Accuracy, range
   *  grid, description, Effect / Drawback rows, Status (Ready / Not usable: reason), Re-order chip (own units only; the swap is picked in the panel). A one-line hint shows while a Re-order target is picked.
   *  Called by the HUD every frame in levels mode. */
  syncPanel(g, k, dpr) {
    if (!ART) return; const hud = this.hud, ps = hud.panelState?.(), now = performance.now();
    const cu = ps?.cmdUnit ?? null;
    const bh = cu && (ps.btnHover === 'skill' || ps.btnHover === 'item') && !ps.ui?.skillCard?.open && this.mode !== 'reorder' ? ps.btnHover : null;   // hover on the Skill / Item button: the same card component previews it (temporary; the click still opens the Use / Cancel card)
    if (this.syncPreview(g, cu, bh, ps, k, dpr)) return;
    let unit = null, idx = null, pinned = false;
    if (this.mode === 'reorder' && cu) unit = cu;
    else {
      if (cu) { const perm = this.perm(g, cu), aim = g.moveSlot != null && hud.menuMode === 'target' ? perm.indexOf(g.moveSlot) : -1, lat = ps.latched != null ? perm.indexOf(ps.latched) : -1, pin = aim >= 0 ? aim : lat >= 0 ? lat : this.card; if (pin != null) { unit = cu; idx = pin; pinned = true; } }
      if (idx == null && ps?.pin) { const pu = g.S.units.find(x => x.id === ps.pin.id && x.hp > 0); if (pu && pu.id !== cu?.id) { unit = pu; idx = ps.pin.idx; pinned = true; } }   // a tapped slot of an enemy / allied plate stays until the next tap
      if (idx == null && ps?.unit && ps.hover != null) { unit = ps.unit; idx = ps.hover; this.lastHover = { id: unit.id, idx, t: now }; }
      else if (idx == null && this.lastHover && (now - this.lastHover.t < 350 || this.cardOver)) { unit = g.S.units.find(x => x.id === this.lastHover.id); idx = this.lastHover.idx; }
    }
    if (!unit || (idx == null && this.mode !== 'reorder')) { if (this.card == null && hud.menuMode === 'slots' && this.mode !== 'reorder') { hud.menuMode = 'main'; hud.menuKey = ''; } return this.hide(); }
    const own = !!cu && unit.id === cu.id, perm = this.perm(g, unit), cs = idx != null ? perm[idx] : null;
    const st = own && g.slots ? this.slots(g, unit)[idx] : null, mid = idx != null ? g.c.slotMoveIdIn(g.S, unit, cs) ?? null : null;
    const info = st?.info ?? (mid != null ? slotInfos(g.c, g.pack, g.S, unit, tipWaza())[cs] : null);
    const hint = this.mode === 'reorder' ? `Swap ${this.slots(g, cu)[this.src]?.info?.name ?? 'this move'} with which slot? (click it, Back cancels)` : '';
    if (!info && !hint) return this.hide();
    this.shown = own ? idx : null;
    const reason = st && !st.ok ? st.reason : '', key = ['P', unit.id, k, this.mode, idx, pinned, mid, reason, own, hint].join('|');
    this.root.style.display = 'block'; this.root.style.transition = 'none'; this.root.style.transform = 'none';
    if (key !== this.key) {
      this.key = key; this.root.replaceChildren(); this.stack = this.cardV = this.hintV = null;
      if (hint) {
        const w = Math.ceil(ART.small.width(hint)) + 10, hv = this.hintV = new View(w, 16, k, ctx => { ctx.fillStyle = '#4a6ab8'; ctx.fillRect(0, 0, w * k, 16 * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect(k, k, (w - 2) * k, 14 * k); drawRole(ctx, ART.small, 'body', hint, 5, 2, k, { fill: GOLD }); });
        hv.canvas.style.cssText += `;width:${Math.round(w * k / dpr)}px;height:${Math.round(16 * k / dpr)}px;position:absolute;left:0;top:0`; this.root.append(hv.canvas); hv.paint();
      } else this.makeCard(g, unit, info, mid, reason, own, k, dpr);
    }
    const pr = hud.panelRect?.(), par = this.root.parentElement?.getBoundingClientRect(); if (!pr || !par) return;
    const left = pr.left - par.left, top = pr.top - par.top, gap = 6, v = this.cardV || this.hintV; if (!v) return;
    const w = v.canvas.offsetWidth, h = v.canvas.offsetHeight; v.canvas.style.transform = `translate(${Math.round(Math.max(2, Math.min(left, par.width - w - 2)))}px,${Math.round(Math.max(2, top - gap - h))}px)`;
  }
  /** Skill / Item hover preview in the move card's place (bottom-left, above the panel). Returns true while it is shown (the move card is then only hidden, its pinned state is kept). */
  syncPreview(g, cu, kind, ps, k, dpr) {
    const pv = this.pv;
    if (!kind) { if (pv) pv.style.display = 'none'; return false; }
    const hide = () => { if (pv) pv.style.display = 'none'; this.pvSig = ''; return false; };
    const ui = ps.ui, ss = kind === 'item' ? ui.itemState(cu) : ui.skillState(cu), sig = [kind, cu.id, k, ss.show, ss.ok, ss.reason, ss.name].join('|');
    if (!ss.show) return hide();
    if (sig !== this.pvSig || !pv) {
      const p = ui.skillCard?.preview(cu, kind, k); if (!p) return hide();
      const c = this.pv ??= Object.assign(document.createElement('canvas'), {}); if (!c.parentElement) { c.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;image-rendering:pixelated;filter:drop-shadow(0 3px 8px #000a)'; this.hud.root.append(c); }
      c.width = p.c.width; c.height = p.c.height; c.style.width = Math.round(c.width / dpr) + 'px'; c.style.height = Math.round(c.height / dpr) + 'px'; c.getContext('2d').drawImage(p.c, 0, 0); this.pvSig = sig;
    }
    const c = this.pv, pr = this.hud.panelRect?.(), par = this.hud.root.getBoundingClientRect(); if (!pr) return hide();
    this.root.style.display = 'none'; c.style.display = 'block'; const w = c.offsetWidth, h = c.offsetHeight, left = pr.left - par.left, top = pr.top - par.top;
    c.style.transform = `translate(${Math.round(Math.max(2, Math.min(left, par.width - w - 2)))}px,${Math.round(Math.max(2, top - 6 - h))}px)`; return true;
  }
  makeCard(g, u, info, mid, reason, own, k, dpr) {
    const cells = shapeCells(g.S, g.S.data.moves[mid]), mk = (hover, press) => attackCard(info, cells, k, { chip: own, slim: true, noStatus: !own, hover, press, reason, desc: (mid < (g.pack.levels?.romCount ?? 1e9) ? tipText('move', mid) : '') || info.desc, reorder: false }), first = mk(null, null);   // tipText is keyed by the ROM Waza index: a design-only move (id >= romCount) must not read another move's ROM text
    const cv = this.cardV = new View(first.w, first.h, k, (ctx, kx, V) => { const p = mk(V.hover, V.press); ctx.drawImage(p.c, 0, 0); for (const [id, b] of Object.entries(p.btn)) V.hit(id, ...b); });
    cv.canvas.style.cssText += `;width:${Math.round(first.w * k / dpr)}px;height:${Math.round(first.h * k / dpr)}px;position:absolute;left:0;top:0;filter:drop-shadow(0 3px 8px #000a)`; cv.onclick = id => this.click(g, u, 'c_' + id);
    cv.canvas.addEventListener('pointerenter', () => { this.cardOver = true; }); cv.canvas.addEventListener('pointerleave', () => { this.cardOver = false; });
    this.root.append(cv.canvas); cv.paint();
  }
  drawStack(ctx, k, V, t, g, u) {
    const sl = this.slots(g, u), anim = this.anim; let pa = 0;
    if (anim) { pa = Math.min(1, (t - anim.t0) / 260); if (pa >= 1) { this.anim = null; this.swap(g, u, anim.a, anim.b); this.kick(); return; } }
    for (let i = 0; i < 4; i++) {
      let [x, y, w, h] = SLOT(i); const s = sl[i], info = s.info ?? null;
      if (anim && (i === anim.a || i === anim.b)) { const o = SLOT(i === anim.a ? anim.b : anim.a), e = pa * pa * (3 - 2 * pa); x += (o[0] - x) * e; y += (o[1] - y) * e; }
      const st = anim ? 'normal' : this.mode === 'reorder' ? (i === this.src ? 'moving' : V.hover === 's' + i ? 'targethover' : 'target') : !info ? 'empty' : !s.ok ? 'off' : V.press === 's' + i ? 'press' : V.hover === 's' + i || this.card === i ? 'hover' : 'normal';
      drawSlot(ctx, k, x, y, w, h, info, st, t); if (!anim) V.hit('s' + i, ...SLOT(i));
    }
    drawFrame(ctx, ART.cmn, V.press === 'back' ? 45 : V.hover === 'back' ? 43 : 42, ...BACK, k); drawRole(ctx, ART.small, 'body', this.mode === 'reorder' ? 'Cancel' : 'Back', BACK[0] + BACK[2] / 2, BACK[1] + 3, k, { align: 'c', box: [BACK[0] + 2, BACK[0] + BACK[2] - 2, BACK[1], BACK[1] + 15] });
    if (!anim) V.hit('back', ...BACK);
    const hv = V.hover?.startsWith('s') ? +V.hover[1] : -1; let line = '', fill;
    if (this.mode === 'reorder') { line = `Swap ${sl[this.src]?.info?.name ?? 'this move'} with which slot?`; fill = GOLD; }
    else if (hv >= 0 && sl[hv]?.id != null && !sl[hv].ok) { line = 'Not usable: ' + sl[hv].reason; fill = '#ff9a9a'; }
    else if (hv >= 0 && sl[hv]?.id == null) line = 'Empty slot.';
    if (line) drawRole(ctx, ART.small, 'body', line, 0, BACK[1] + 18, k, { fill, box: [0, STACK_W + 60, BACK[1] + 18, BACK[1] + 31] });
  }
  click(g, u, id) {
    if (this.anim) return; const sl = this.slots(g, u);
    if (id === 'back') { this.back(g); return; }
    if (id === 'c_cancel') { this.card = null; this.key = ''; return; }
    if (id === 'c_use') { this.use(g, u, this.card); return; }
    if (id === 'c_reorder') { this.hud.panelState?.().cmd?.clear?.(); this.src = this.shown ?? this.card; this.card = null; this.mode = 'reorder'; this.hud.menuMode = 'slots'; this.key = ''; this.kick(); return; }
    if (id?.[0] !== 's') return; const i = +id[1];
    if (this.mode === 'reorder') { if (i === this.src) { this.mode = 'slots'; this.src = null; this.key = ''; return; } this.anim = { a: this.src, b: i, t0: performance.now() }; this.kick(); return; }
    if (sl[i]?.id != null) { this.card = i; this.key = ''; }
  }
}

/** FULL move card as a modal over another screen (the Info screen, ROM-style fixed layout): the SAME attackCard() as the battle panel's move card (type badge, category, Power, Accuracy, range grid, ROM / design description,
 *  Effect / Drawback rows), no buttons. Scale = the largest whole k that fits the window; taller than the window scrolls. Closes with the Close button (48 px), a tap outside, or Esc (the caller's `onClose`). Returns { el, close }. */
/** Hover version of the move card (same attackCard() builder as the modal): a floating, non-interactive card beside `rect` (client px) that never covers it and stays inside the window. Scale = the largest whole k <= 3 that fits.
 *  Returns { el, close }. Used by the Info screen (labs/skirmish/infoscreen.js) for mouse hover; click / tap opens moveCardModal. */
export function moveCardFloat(parent, g, mid, info, rect) {
  const cells = shapeCells(g.S, g.S.data.moves[mid]), desc = (mid < (g.pack?.levels?.romCount ?? 1e9) ? tipText('move', mid) : '') || info.desc, w = 156, o = { w, slim: true, noStatus: true, desc }, h1 = attackCard(info, cells, 1, o).h;
  const kk = Math.max(1, Math.min(3, Math.floor((innerHeight - 16) / h1), Math.floor((innerWidth - 16) / w))), p = attackCard(info, cells, kk, o), cw = p.w * kk, ch = p.h * kk, M = 8;
  const el = document.createElement('div'); el.className = 'movefloat'; el.setAttribute('role', 'tooltip'); el.style.cssText = 'position:fixed;z-index:60;pointer-events:none;filter:drop-shadow(0 3px 8px #000a)';
  p.c.style.cssText = `display:block;image-rendering:pixelated;width:${cw}px;height:${ch}px`; el.append(p.c);
  const s = floatSpot(rect, cw, ch, innerWidth, innerHeight); el.style.left = s.x + 'px'; el.style.top = s.y + 'px'; parent.append(el);
  return { el, close: () => el.remove(), rect: () => el.getBoundingClientRect() };
}
export function moveCardModal(parent, g, mid, info, { onClose = null } = {}) {
  const cells = shapeCells(g.S, g.S.data.moves[mid]), desc = (mid < (g.pack?.levels?.romCount ?? 1e9) ? tipText('move', mid) : '') || info.desc;   // tipText is keyed by the ROM Waza index (as makeCard)
  const w = 156, kMax = Math.max(1, Math.min(4, Math.floor((innerWidth - 24) / w))), o = { w, slim: true, noStatus: true, desc }, h1 = attackCard(info, cells, 1, o).h, kFit = Math.floor((innerHeight - 96) / h1), kk = Math.max(Math.min(2, kMax), Math.min(kMax, kFit)), p = attackCard(info, cells, kk, o);   // largest whole scale that fits the window height (min 2: smaller scrolls)
  const wrap = document.createElement('div'); wrap.className = 'movemodal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', info.name + ' move info');
  wrap.style.cssText = 'position:fixed;inset:0;z-index:30;background:#000a;display:flex;align-items:flex-start;justify-content:center;overflow:auto;overscroll-behavior:contain;padding:12px;box-sizing:border-box;touch-action:pan-y';
  const col = document.createElement('div'); col.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:8px;margin:auto 0';
  p.c.style.cssText = `display:block;image-rendering:pixelated;width:${p.w * kk}px;height:${p.h * kk}px;max-width:100%;filter:drop-shadow(0 3px 8px #000a)`;
  let done = false; const close = () => { if (done) return; done = true; wrap.remove(); onClose?.(); };
  const b = txtButton('Close', close, { frameK: 3 }); wrap.onclick = e => { if (e.target === wrap) close(); };
  col.append(p.c, b); wrap.append(col); parent.append(wrap); b.focus({ preventScroll: true });
  return { el: wrap, close };
}
