// FOUR-MOVE UI LAB: mock-ups of the battle UI for 4 attacks per Pokemon (levels redesign; user notes H and I). Pattern: the Warrior Skill Lab.
//   A  Command stack: Fight replaces Fight / Wait / Skill / Item with the 4 attack slots (+ Back). A1 list with type badge, A2 list with type bar, A3 2x2 grid, A4 wide list (96 px).
//   B  Slot window: click a slot -> the attack card (type, category, power, accuracy, range grid, effects, drawback) with Use / Cancel and a small Re-order button; Re-order -> pick the slot to swap with.
//   C  Bottom-left info panel: C1 four identical slots in a row, C2 2x2 grid, C3 current move expanded + 3 chips, C4 vertical list; hover = Tip (C2 look), click = select + pin.
// Everything here is a MOCK: nothing in the real battle UI (hud.js / docks.js / skillcard.js / game.js) is touched. Reused by import: skillcard.js drawFrame, shared dsui (atlas, text, dsText, domButton),
// the AoE shapes of data/design/shapes.json. Copied / re-drawn here (minimal): the card panel (skillcard.js look), the grid projection of tip.js / skillcard.js, the Tip C2 colours (tip.js TYPE_COL).
// Design choices, not ROM: categories (physical / special / status), their icons (drawn here [G]), 4 slots, re-order. Move names / numbers are mock. Type badges = the ROM's (hud/types), at native
// size in the card and the big slots, half size (19x12, nearest) on the 15 px stack buttons [G]. No ROM data is committed.
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole } from '../shared/text.js';
import { dsFonts, dsText } from '../shared/dsui/dsText.js';
import { initDomButtons, dsButton } from '../shared/dsui/domButton.js';
import { txtButton, txt } from '../shared/text.js';
import '../shared/dsui/dsAudit.js';
import { drawFrame } from './skillcard.js';
import { bigArtUrl } from '../shared/bigart.js';

const ROOT = '../../_out/viewer/', Q = new URLSearchParams(location.search), KEY = 'conquest.movesuilab', $ = id => document.getElementById(id);
const DEF = { k: 2, bg: 'dark', var: 'A1', mon: 'full', narrow: 'off', cview: 'all' };
let st = { ...DEF }; try { st = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
for (const q of Object.keys(DEF)) if (Q.get(q)) st[q] = q === 'k' ? +Q.get(q) : Q.get(q);
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
const TYPE_COL = ['#a8a878', '#f08030', '#6890f0', '#f8d030', '#78c850', '#98d8d8', '#c03028', '#a040a0', '#e0c068', '#a890f0', '#f85888', '#a8b820', '#b8a038', '#705898', '#7038f8', '#705848', '#b8b8d0'];
const CAT = { physical: ['Physical', '#e8602c'], special: ['Special', '#5a94f0'], status: ['Status', '#b4b4c0'] };
const BG = { dark: '#27324f', light: '#d7e4bd' }, GREY = '#b0b0b0', GOLD = '#ffd23c', INK = '#3a2a10';
// Mock attacks (names / numbers are placeholders; shapes are real ids of data/design/shapes.json).
const MOVES = {
  bolt:  { name: 'Thunderbolt', type: 3, cat: 'special', power: 90, acc: 100, shape: 'line3-pierce', range: 'Line of 3, pierces', desc: 'A bolt of electricity strikes everything in a line ahead.', fx: ['May paralyze 10%'], drawback: null },
  quick: { name: 'Quick Attack', type: 0, cat: 'physical', power: 40, acc: 100, shape: 'front1', range: 'Front cell', desc: 'A fast rush at the foe next to you.', fx: [], drawback: null },
  wave:  { name: 'Thunder Wave', type: 3, cat: 'status', power: 0, acc: 90, shape: 'line2', range: 'Line of 2', desc: 'A weak shock that numbs the target.', fx: ['Paralyzes 100%'], drawback: null },
  hyper: { name: 'Hyper Beam', type: 0, cat: 'special', power: 120, acc: 85, shape: 'blast-r1-at3', range: 'Burst 3x3 at 3', desc: 'A huge blast centred three cells ahead.', fx: [], drawback: 'Recharge: cannot act next turn' },
};
const MONS = {   // slots: move key or null; off = { slot: reason }
  full:  { label: '4 moves', slots: ['bolt', 'quick', 'wave', 'hyper'], off: { 1: 'No target in range' } },
  three: { label: '3 moves', slots: ['bolt', 'quick', 'wave', null], off: {} },
  one:   { label: '1 move', slots: ['quick', null, null, null], off: {} },
  none:  { label: '0 moves', slots: [null, null, null, null], off: {} },
};
const mon = () => MONS[st.mon];

// ---- category icons 9x9 [G]: no ROM counterpart (the DS game has no physical / special split) ----
const ICONS = {
  physical: ['#...#...#', '.#..#..#.', '..#.#.#..', '...###...', '#########', '...###...', '..#.#.#..', '.#..#..#.', '#...#...#'],
  special:  ['..#####..', '.#.....#.', '#..###..#', '#.#...#.#', '#.#.#.#.#', '#.#...#.#', '#..###..#', '.#.....#.', '..#####..'],
  status:   ['..#####..', '.#######.', '#########', '.........', '#########', '.........', '#########', '.#######.', '..#####..'],
};
function catIcon(ctx, cat, x, y, k, grey = false) {
  const rows = ICONS[cat]; if (!rows) return; const col = grey ? '#8a8a94' : CAT[cat][1];
  for (const [dx, dy, c] of [[-1, 0, '#101830'], [1, 0, '#101830'], [0, -1, '#101830'], [0, 1, '#101830'], [0, 0, col]]) {
    ctx.fillStyle = c; rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '#') ctx.fillRect(Math.round((x + i + dx) * k), Math.round((y + j + dy) * k), k, k); }));
  }
}
const fitName = (f, s, w) => { if (f.width(s) + 2 <= w) return s; let a = Array.from(s); while (a.length > 1 && f.width(a.join('') + '.') + 2 > w) a.pop(); return a.join('') + '.'; };
const wrap = (f, t, w) => { const out = []; let c = ''; for (const wd of String(t || '').split(' ')) { const n = c ? c + ' ' + wd : wd; if (c && f.width(n) + 2 > w) { out.push(c); c = wd; } else c = n; } if (c) out.push(c); return out; };

try {
  const [cmn, lo, up, font, small, hudj, shapesDoc, index] = await Promise.all([loadAtlas(ROOT, 'cmn'), loadAtlas(ROOT, 'lo'), loadAtlas(ROOT, 'up'), loadGameFont(ROOT, 'font'), loadGameFont(ROOT, 'small'),
    fetch(ROOT + 'hud/hud.json').then(r => r.json()), fetch('../../data/design/shapes.json').then(r => r.json()), fetch(ROOT + 'index.json').then(r => r.json())]);
  dsFonts(font, small); await initDomButtons(ROOT, font);
  const SHAPES = Object.fromEntries(shapesDoc.data.map(s => [s.id, s.cells]));
  const badges = await Promise.all(hudj.typeicons.types.map(t => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = ROOT + 'hud/' + t.file; })));
  const art = new Image(); art.onload = () => dirtyAll(); art.src = bigArtUrl(ROOT, index.pokemon.find(p => p.name === 'Pikachu') || index.pokemon[0]);

  // ================= drawing helpers =================
  const badge = (ctx, t, x, y, k, half = false, grey = false) => {
    const im = badges[t]; if (!im) return; ctx.save(); ctx.imageSmoothingEnabled = false; if (grey) ctx.filter = 'grayscale(1) opacity(0.6)';
    ctx.drawImage(im, 0, 0, 38, 24, Math.round(x * k), Math.round(y * k), (half ? 19 : 38) * k, (half ? 12 : 24) * k); ctx.restore();
  };
  /** Iso grid of a shape (the plate's projection: x = 6 (dx - dy), y = 3 (dx + dy), cell 94 lit, marker 93). Returns the block size in DS px; draws at (ox, oy) when ctx is given. */
  function grid(ctx, cells, ox, oy, k) {
    const lit = new Set((cells || []).map(c => c + '')); let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const [dx, dy] of [...(cells || []), [0, 0]]) { x0 = Math.min(x0, dx - 1); x1 = Math.max(x1, dx + 1); y0 = Math.min(y0, dy - 1); y1 = Math.max(y1, dy + 1); }
    x0 = Math.max(x0, -4); x1 = Math.min(x1, 4); y0 = Math.max(y0, -5); y1 = Math.min(y1, 2);
    const P = (dx, dy) => [6 * (dx - dy), 3 * (dx + dy)]; let a = 1e9, b = -1e9, c0 = 1e9, d0 = -1e9;
    for (let dy = y0; dy <= y1; dy++) for (let dx = x0; dx <= x1; dx++) { const [x, y] = P(dx, dy); a = Math.min(a, x); b = Math.max(b, x + 12); c0 = Math.min(c0, y); d0 = Math.max(d0, y + 7); }
    const w = b - a + 4, h = d0 - c0 + 4; if (!ctx) return { w, h };
    ctx.fillStyle = '#0c1440'; ctx.fillRect(ox * k, oy * k, w * k, h * k); const gx = ox + 2 - a, gy = oy + 2 - c0;
    ctx.save(); ctx.scale(k, k);
    for (let dy = y0; dy <= y1; dy++) for (let dx = x0; dx <= x1; dx++) { const [x, y] = P(dx, dy); ctx.beginPath(); ctx.moveTo(gx + x + 6, gy + y); ctx.lineTo(gx + x + 12, gy + y + 3.5); ctx.lineTo(gx + x + 6, gy + y + 7); ctx.lineTo(gx + x, gy + y + 3.5); ctx.closePath(); ctx.fillStyle = '#0c1440'; ctx.fill(); ctx.strokeStyle = '#5a78c8'; ctx.lineWidth = 0.6; ctx.stroke(); }
    ctx.restore();
    for (const [dx, dy] of cells || []) if (dx >= x0 && dx <= x1 && dy >= y0 && dy <= y1) { const [x, y] = P(dx, dy); up.draw(ctx, 94, gx + x, gy + y, k); }
    const [mx, my] = P(0, 0); up.draw(ctx, 93, gx + mx + 2, gy + my + 1, k); return { w, h };
  }

  // ---- the attack card (B): skillcard.js look (blue panel, band header in the type colour as Tip C2, rows, grid) ----
  /** mv: MOVES entry; o: { w, buttons, hover, press, focus, reorder (Re-order latched), reason (greyed: why) }. Returns { c, btn:{use,cancel,reorder}, w, h } (DS px rects). */
  function card(mv, k, o = {}) {
    const w = o.w || 156, gb = grid(null, SHAPES[mv.shape], 0, 0, 1), w2 = w - 8 - 118, below = gb.w > w2, lines = wrap(small, mv.desc, w - 16);
    const rows = []; for (const e of mv.fx) rows.push(['Effect', e, null]); if (mv.drawback) rows.push(['Drawback', mv.drawback, '#ffb090']);
    rows.push(['Range', mv.range, null]); rows.push(['Status', o.reason ? 'Not usable: ' + o.reason : 'Ready', o.reason ? '#ff9a9a' : '#9be89b']);
    const rl = rows.map(([l, v]) => wrap(small, v, w - 16 - 44)); let y = 24; const topH = Math.max(38, below ? 38 : gb.h + 2); y += topH + 4; const descY = y; y += lines.length * 12 + 4;
    const rowsY = y; rl.forEach(r => { y += r.length * 12; }); y += 4; const gridY = y; if (below) y += gb.h + 4;
    const bh = o.buttons ? 28 : 0, H = Math.ceil(y + bh + 4);
    const c = document.createElement('canvas'); c.width = w * k; c.height = H * k; const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#e8eef8'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#4a6ab8'; ctx.fillRect(k, k, (w - 2) * k, (H - 2) * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect(3 * k, 3 * k, (w - 6) * k, (H - 6) * k);
    ctx.fillStyle = TYPE_COL[mv.type]; ctx.fillRect(3 * k, 3 * k, (w - 6) * k, 16 * k);
    drawRole(ctx, font, 'title', mv.name, 8, 5, k, { fill: '#fff', box: [6, o.buttons ? w - 54 : w - 50] });
    const btn = {}, grey = !!o.reason;
    if (o.buttons) {   // small Re-order chip in the band: the blank cmn frame shortened (drawFrame), ROM small label
      btn.reorder = [w - 52, 5, 46, 12]; const cell = o.reorder ? 45 : o.press === 'reorder' ? 45 : (o.hover === 'reorder' || o.focus === 'reorder') ? 43 : 42;
      drawFrame(ctx, cmn, cell, w - 52, 5, 46, 12, k); drawRole(ctx, small, 'choice', 'Re-order', w - 29 + (cell === 43 ? 1 : 0), 4 + (cell === 43 ? 1 : 0), k, { align: 'c', ...(o.reorder ? { fill: GOLD } : {}), box: [w - 51, w - 7, 4, 17] });
    } else drawRole(ctx, small, 'choice', 'Attack', w - 7, 7, k, { align: 'r', fill: '#fff' });
    badge(ctx, mv.type, 8, 24, k); catIcon(ctx, mv.cat, 51, 25, k); drawRole(ctx, small, 'body', CAT[mv.cat][0], 63, 23, k, { fill: CAT[mv.cat][1] });
    drawRole(ctx, small, 'label', 'Power', 50, 35, k, { fill: '#9fc0ff' }); drawRole(ctx, small, 'body', mv.power ? String(mv.power) : '-', 82, 35, k);
    drawRole(ctx, small, 'label', 'Accuracy', 50, 47, k, { fill: '#9fc0ff' }); drawRole(ctx, small, 'body', mv.acc + '%', 98, 47, k);
    if (!below) grid(ctx, SHAPES[mv.shape], w - 8 - gb.w, 24, k);
    let ty = descY; for (const l of lines) { drawRole(ctx, small, 'body', l, 8, ty, k); ty += 12; }
    ty = rowsY; rows.forEach(([lab, , fill], i) => { drawRole(ctx, small, 'label', lab, 8, ty, k, { fill: '#9fc0ff' }); rl[i].forEach((l, j) => drawRole(ctx, small, 'body', l, 52, ty + j * 12, k, fill ? { fill } : {})); ty += rl[i].length * 12; });
    if (below) grid(ctx, SHAPES[mv.shape], Math.round((w - gb.w) / 2), gridY, k);
    if (o.buttons) {
      const by = H - 4 - 24; [['use', 'Use', Math.round(w / 2) - 57, !grey], ['cancel', 'Cancel', Math.round(w / 2) + 2, true]].forEach(([id, label, bx, ok]) => {
        btn[id] = [bx, by, 55, 24]; const hot = (o.hover === id || o.focus === id) && ok; cmn.draw(ctx, !ok ? 44 : o.press === id ? 45 : hot ? 43 : 42, bx, by, k);
        const sh = ok && o.press !== id && hot ? 1 : 0; drawRole(ctx, font, 'button', label, bx + 27 + sh, by + 3 + sh, k, { align: 'c', ...(!ok ? { fill: GREY } : {}), box: [bx + 2 + sh, bx + 52 + sh, by + 3 + sh, by + 20 + sh] });
      });
    }
    return { c, btn, w, h: H };
  }

  // ---- one attack slot as a DS stack button (A). face: 'badge' (half badge + name), 'bar' (type bar + name), 'two' (two lines: name / half badge + category + power). state: normal hover press off empty moving target targethover ----
  const frameCell = s => s === 'press' ? 45 : (s === 'hover' || s === 'moving' || s === 'targethover') ? 43 : (s === 'off' || s === 'empty') ? 44 : 42;
  function slotButton(ctx, k, x, y, w, h, face, mv, state, t = 0) {
    drawFrame(ctx, cmn, frameCell(state), x, y, w, h, k); const sh = frameCell(state) === 43 ? 1 : 0, grey = state === 'off' || state === 'empty', fill = grey ? GREY : undefined;
    if (state === 'moving' || state === 'target' || state === 'targethover') {   // gold frame: solid = the slot being moved, pulsing = swap targets
      ctx.save(); ctx.strokeStyle = GOLD; ctx.globalAlpha = state === 'moving' ? 1 : 0.55 + 0.4 * Math.sin(t / 1000 * 5); ctx.lineWidth = k; ctx.strokeRect((x + 0.5) * k, (y + 0.5) * k, (w - 1) * k, (h - 1) * k); ctx.restore();
    }
    if (!mv) { drawRole(ctx, small, 'body', state === 'target' || state === 'targethover' ? 'Move here' : 'Empty', x + w / 2 + sh, y + (h > 15 ? (h - 11) / 2 : 0) - (h > 15 ? 0 : 0), k, { align: 'c', fill: GREY, box: [x + 2, x + w - 2, y, y + h] }); return; }
    const nameW = w - (face === 'badge' ? 26 : face === 'bar' ? 13 : 8);
    if (face === 'badge') { badge(ctx, mv.type, x + 3 + sh, y + 1.5 + sh, k, true, grey); drawRole(ctx, small, 'body', fitName(small, mv.name, nameW), x + 24 + sh, y + sh, k, { fill, box: [x + 23, x + w - 2, y, y + 15] }); }
    else if (face === 'bar') { ctx.fillStyle = grey ? '#8a8a94' : TYPE_COL[mv.type]; ctx.fillRect((x + 4 + sh) * k, (y + 3 + sh) * k, 3 * k, (h - 7) * k); drawRole(ctx, small, 'body', fitName(small, mv.name, nameW), x + 10 + sh, y + sh, k, { fill, box: [x + 9, x + w - 2, y, y + 15] }); }
    else {
      drawRole(ctx, small, 'body', fitName(small, mv.name, w - 8), x + 4 + sh, y + 1 + sh, k, { fill, box: [x + 3, x + w - 3, y, y + 15] });
      badge(ctx, mv.type, x + 4 + sh, y + 11 + sh, k, true, grey); catIcon(ctx, mv.cat, x + 25 + sh, y + 12.5 + sh, k, grey); drawRole(ctx, small, 'body', mv.power ? String(mv.power) : '-', x + w - 4 + sh, y + 10 + sh, k, { align: 'r', fill, box: [x + 35, x + w - 2, y + 10, y + 23] });
    }
  }

  // ================= small view framework =================
  const views = new Set(); let raf = 0;
  const dirtyAll = () => { for (const v of views) v.dirty = true; kick(); };
  function kick() { if (!raf) raf = requestAnimationFrame(loop); }
  function loop(t) {
    raf = 0; let again = false;
    for (const v of views) { if (!v.canvas.isConnected) { views.delete(v); continue; } if (v.dirty || v.live) { v.dirty = false; v.paint(t); } if (v.live) again = true; }
    if (again) kick();
  }
  /** A canvas of w x h DS px at scale k. draw(ctx, k, view, t) fills it and calls view.hit(id, x, y, w, h). Handlers: view.onclick(id), view.onhover(id). */
  function mkView(w, h, draw, { live = false } = {}) {
    const c = document.createElement('canvas'); c.className = 'v'; c.width = w * st.k; c.height = h * st.k; const v = { canvas: c, hover: null, press: null, hits: [], dirty: true, live, w, h, t: 0, onclick: null, onhover: null, k: st.k };
    v.hit = (id, x, y, ww, hh) => v.hits.push([id, x, y, ww, hh]);
    v.paint = t => { v.t = t; const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; v.hits = []; ctx.clearRect(0, 0, c.width, c.height); draw(ctx, v.k, v, t); };
    const at = e => { const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * w, y = (e.clientY - r.top) / r.height * h; for (let i = v.hits.length - 1; i >= 0; i--) { const [id, a, b, cw, ch] = v.hits[i]; if (x >= a && x < a + cw && y >= b && y < b + ch) return id; } return null; };
    c.onpointermove = e => { const id = at(e); if (id !== v.hover) { v.hover = id; v.dirty = true; kick(); v.onhover?.(id, e); } else if (id) v.onhover?.(id, e, true); };
    c.onpointerleave = e => { v.hover = v.press = null; v.dirty = true; kick(); v.onhover?.(null, e); };
    c.onpointerdown = e => { v.press = at(e); v.dirty = true; kick(); };
    c.onpointerup = e => { const id = at(e), p = v.press; v.press = null; v.dirty = true; kick(); if (id && id === p) v.onclick?.(id, e); };
    c.style.cursor = 'default'; views.add(v); return v;
  }
  const board = (ctx, k, w, h, bg) => { ctx.fillStyle = BG[bg]; ctx.fillRect(0, 0, w * k, h * k); ctx.fillStyle = bg === 'dark' ? '#1f2842' : '#c4d5a6'; for (let i = 0; i < h; i += 8) ctx.fillRect(0, i * k, w * k, k); };
  const cap = (str, { w = 220, fill = '#9fb0e8' } = {}) => txt(str, 'body', { fill, halo: '#101830', maxWidth: w * st.k, align: 'left' });
  const head = (str, fill = '#9fb0e8') => txt(str, 'title', { fill, halo: '#101830', align: 'left', nowrap: true });
  const sec = (title, note) => { const s = document.createElement('section'); s.append(head(title)); if (note) { const n = cap(note, { w: 640 }); n.style.margin = '2px 0 8px'; s.append(n); } return s; };
  const cellOf = (v, ...caps) => { const d = document.createElement('div'); d.className = 'cell'; d.append(v.canvas ?? v, ...caps); return d; };
  const row = (...els) => { const r = document.createElement('div'); r.className = 'row'; r.append(...els); return r; };

  // ================= A + B: the interactive flow =================
  const VARS = { A1: ['list', 'badge', 61, 15], A2: ['list', 'bar', 61, 15], A3: ['grid', 'two', 61, 24], A4: ['list', 'badge', 96, 15] };
  const slotRect = (variant, i) => { const [lay, , w, h] = VARS[variant]; return lay === 'grid' ? [10 + (i % 2) * 63, 8 + Math.floor(i / 2) * 26, w, h] : [10, 8 + 17 * i, w, h]; };
  const backRect = variant => VARS[variant][0] === 'grid' ? [10, 62, 124, 15] : [10, 76, VARS[variant][2], 15];
  const stateOf = (m, i, v, fl) => {
    const mv = m.slots[i] ? MOVES[m.slots[i]] : null;
    if (fl.mode === 'reorder') { if (i === fl.src) return 'moving'; return v.hover === 's' + i ? 'targethover' : 'target'; }
    if (!mv) return 'empty'; if (m.off[i]) return v.press === 's' + i ? 'off' : 'off';
    return v.press === 's' + i ? 'press' : v.hover === 's' + i || fl.card === i ? 'hover' : 'normal';
  };
  function flowView() {
    const fl = { mode: 'stack', card: null, src: null, anim: null, msg: '', msgT: 0, sel: 0, cardV: null, slots: [...mon().slots], off: { ...mon().off } };
    const m = () => ({ ...mon(), slots: fl.slots, off: fl.off });
    const W = 372, H = 206, v = mkView(W, H, (ctx, k, V, t) => {
      board(ctx, k, W, H, st.bg); const mm = m(), vr = st.var;
      if (fl.mode === 'stack') {
        [[115, 116, 'Fight', 0], [117, 121, 'Wait', 1]].forEach(([n, s, l, i]) => { const y = 8 + 17 * i; (l === 'Fight' && (V.hover === 'fight') ? lo.draw(ctx, 116, 10, y, k) : l === 'Wait' && V.hover === 'wait' ? lo.draw(ctx, 121, 10, y, k) : lo.draw(ctx, n === 117 ? 120 : n, 10, y, k)); V.hit(l.toLowerCase(), 10, y, 61, 15); });
        for (const [l, i] of [['Skill', 2], ['Item', 3]]) { const y = 8 + 17 * i; drawFrame(ctx, cmn, V.hover === l ? 43 : 42, 10, y, 61, 15, k); drawRole(ctx, small, 'body', l, 40.5, y + 3, k, { align: 'c', box: [12, 69, y, y + 15] }); V.hit(l, 10, y, 61, 15); }
        drawRole(ctx, small, 'body', 'Click Fight: the four buttons become the attack slots.', 10, 82, k, { fill: bgInk(), halo: bgHalo(), box: [10, W - 4, 82, 95] });
      } else {
        const anim = fl.anim; let pa = 0;
        if (anim) { pa = Math.min(1, (t - anim.t0) / 260); if (pa >= 1) { const [a, b] = [anim.a, anim.b]; [fl.slots[a], fl.slots[b]] = [fl.slots[b], fl.slots[a]]; [fl.off[a], fl.off[b]] = [fl.off[b], fl.off[a]]; fl.sel = anim.b; fl.anim = null; fl.mode = 'slots'; V.live = false; V.dirty = true; } }
        for (let i = 0; i < 4; i++) {
          let [x, y, w, h] = slotRect(vr, i); const key = mm.slots[i], mv = key ? MOVES[key] : null;
          if (anim && (i === anim.a || i === anim.b)) { const o = slotRect(vr, i === anim.a ? anim.b : anim.a), e = pa * pa * (3 - 2 * pa); x += (o[0] - x) * e; y += (o[1] - y) * e; }
          const s = anim ? 'normal' : stateOf(mm, i, V, fl); slotButton(ctx, k, x, y, w, h, VARS[vr][1], mv, s, t); if (!anim) V.hit('s' + i, ...slotRect(vr, i));
        }
        const br = backRect(vr); drawFrame(ctx, cmn, V.press === 'back' ? 45 : V.hover === 'back' ? 43 : 42, ...br, k); drawRole(ctx, small, 'body', fl.mode === 'reorder' ? 'Cancel' : 'Back', br[0] + br[2] / 2, br[1] + 3, k, { align: 'c', box: [br[0] + 2, br[0] + br[2] - 2, br[1], br[1] + 15] }); if (!anim) V.hit('back', ...br);
        const hv = V.hover?.startsWith('s') ? +V.hover[1] : -1; let line = '', fill = bgInk();
        if (fl.mode === 'reorder') { line = `Swap ${MOVES[mm.slots[fl.src]]?.name ?? 'this move'} with which slot?`; fill = '#c08a00'; }
        else if (hv >= 0 && mm.slots[hv] && mm.off[hv]) { line = 'Not usable: ' + mm.off[hv]; fill = st.bg === 'dark' ? '#ff9a9a' : '#a02828'; }
        else if (hv >= 0 && !mm.slots[hv]) line = 'Empty slot: learn a move or use Re-order.'; else if (fl.msg && t - fl.msgT < 2500) line = fl.msg;
        if (line) drawRole(ctx, small, 'body', line, 10, backRect(vr)[1] + 20, k, { fill, halo: bgHalo(), box: [10, W - 4, backRect(vr)[1] + 20, backRect(vr)[1] + 33] });
      }
      if (fl.cardV) { const cx = VARS[vr][0] === 'grid' ? 142 : 10 + VARS[vr][2] + 11; ctx.drawImage(fl.cardV.c, cx * k, 8 * k); V.hit('card', cx, 8, fl.cardV.w, fl.cardV.h); for (const [id, b] of Object.entries(fl.cardV.btn)) V.hit('c_' + id, cx + b[0], 8 + b[1], b[2], b[3]); }
    }, { live: false });
    const bgInk = () => st.bg === 'dark' ? '#9fb0e8' : '#2c3c64', bgHalo = () => st.bg === 'dark' ? '#101830' : '#f4f8e8';
    const openCard = i => { fl.card = i; rebuildCard(); v.live = true; };
    const rebuildCard = () => { if (fl.card == null) { fl.cardV = null; return; } const mv = MOVES[fl.slots[fl.card]], reason = fl.off[fl.card]; if (!mv) { fl.card = null; fl.cardV = null; return; } fl.cardV = card(mv, v.k, { buttons: true, hover: v.hover?.startsWith('c_') ? v.hover.slice(2) : null, press: v.press?.startsWith('c_') ? v.press.slice(2) : null, reason, reorder: false }); };
    const prePaint = v.paint; v.paint = t => { if (fl.card != null) rebuildCard(); prePaint(t); };
    v.onclick = id => {
      if (fl.mode === 'stack') { if (id === 'fight') { fl.mode = 'slots'; fl.card = null; fl.cardV = null; } return; }
      if (fl.anim) return;
      if (id === 'back') { if (fl.mode === 'reorder') { fl.mode = 'slots'; } else { fl.mode = 'stack'; fl.card = null; fl.cardV = null; } v.dirty = true; return; }
      if (id === 'c_cancel') { fl.card = null; fl.cardV = null; v.dirty = true; return; }
      if (id === 'c_use') { if (!fl.off[fl.card]) { fl.msg = 'Used ' + MOVES[fl.slots[fl.card]].name + ' (mock)'; fl.msgT = performance.now(); fl.card = null; fl.cardV = null; fl.mode = 'stack'; v.live = true; v.dirty = true; setTimeout(() => { v.dirty = true; v.live = false; kick(); }, 2600); } return; }
      if (id === 'c_reorder') { fl.src = fl.card; fl.card = null; fl.cardV = null; fl.mode = 'reorder'; v.live = true; v.dirty = true; return; }
      if (id?.[0] === 's') {
        const i = +id[1];
        if (fl.mode === 'reorder') { if (i === fl.src) { fl.mode = 'slots'; v.live = false; v.dirty = true; return; } fl.anim = { a: fl.src, b: i, t0: performance.now() }; v.live = true; return; }
        if (fl.slots[i]) openCard(i);
      }
    };
    const keyh = e => { if (e.key === 'Escape') { if (fl.mode === 'reorder') fl.mode = 'slots'; else if (fl.card != null) { fl.card = null; fl.cardV = null; } else if (fl.mode === 'slots') fl.mode = 'stack'; v.dirty = true; kick(); } };
    addEventListener('keydown', keyh); v.fl = fl; v.reset = () => { Object.assign(fl, { mode: 'stack', card: null, cardV: null, src: null, anim: null, slots: [...mon().slots], off: { ...mon().off } }); v.dirty = true; kick(); };
    return v;
  }

  // ================= state matrix (A) =================
  function matrixView() {
    const faces = VARS[st.var], [, face, bw, bh] = faces, M = MOVES, cols = [['normal', 'normal', M.bolt], ['hover', 'hover', M.bolt], ['press', 'pressed', M.bolt], ['off', 'disabled', M.quick], ['empty', 'empty slot', null], ['moving', 'moving', M.wave], ['target', 'target', M.hyper], ['targethover', 'target hover', M.hyper]];
    const pw = bw + 12, W = cols.length * pw + 4, H = bh + 40;
    return mkView(W, H, (ctx, k, V, t) => { board(ctx, k, W, H, st.bg); cols.forEach(([s, lab, mv], i) => { const x = 8 + i * pw; slotButton(ctx, k, x, 8, bw, bh, face, mv, s, t); drawRole(ctx, small, 'label', lab, x + bw / 2, 8 + bh + 5, k, { align: 'c', fill: st.bg === 'dark' ? '#9fb0e8' : '#2c3c64', halo: st.bg === 'dark' ? '#101830' : '#f4f8e8', box: [x - 5, x + bw + 5, 8 + bh + 5, 8 + bh + 19] }); }); }, { live: true });
  }

  // ================= C: bottom-left info panel options =================
  const PX = 6, PY = 4, OPT = {
    C1: { label: 'C1  Four identical slots in a row (user idea): the current slot x4', w: 6 + 149 + 4 * 82 },
    C2: { label: 'C2  2 x 2 grid of compact slots', w: 6 + 149 + 2 * 64 + 4 },
    C3: { label: 'C3  Current move expanded + 3 compact chips', w: 6 + 149 + 82 + 32 },
    C4: { label: 'C4  Vertical list (fits the existing plate width)', w: 6 + 238 },
  };
  function parchment(ctx, k, x, y, w, h, s, accent) {   // slot backdrop: the plate's light move panel look, drawn in code [G]
    ctx.fillStyle = '#8a7a58'; ctx.fillRect(x * k, y * k, w * k, h * k); ctx.fillStyle = s === 'hover' ? '#fff8e4' : '#f2ead8'; ctx.fillRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (h - 2) * k);
    if (accent) { ctx.strokeStyle = GOLD; ctx.lineWidth = 2 * k; ctx.strokeRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (h - 2) * k); }
  }
  function bigSlot(ctx, k, x, y, mv, off, s, cur) {   // C1 / C3: identical slot 80x44 = the old move panel (name, type badge, power number) + the new category icon
    parchment(ctx, k, x, y, 80, 44, s, cur); if (!mv) { drawRole(ctx, small, 'body', 'Empty', x + 40, y + 16, k, { align: 'c', fill: '#8a7a58', halo: 'transparent' }); return; }
    const ink = off ? '#8a8a94' : INK; drawRole(ctx, small, 'body', fitName(small, mv.name, 74), x + 4, y + 2, k, { fill: ink, halo: 'transparent', box: [x + 3, x + 78, y, y + 14] });
    badge(ctx, mv.type, x + 4, y + 17, k, false, off); catIcon(ctx, mv.cat, x + 47, y + 17, k, off); drawRole(ctx, small, 'body', mv.power ? String(mv.power) : '-', x + 76, y + 15, k, { align: 'r', fill: ink, halo: 'transparent', box: [x + 56, x + 78, y + 15, y + 28] });
  }
  const chip = (ctx, k, x, y, w, h, mv, off, s, cur) => { parchment(ctx, k, x, y, w, h, s, cur); if (!mv) return; badge(ctx, mv.type, x + 2, y + 1, k, true, off); catIcon(ctx, mv.cat, x + 22, y + 2.5, k, off); };
  function infoPanel(ctx, k, V, optId, bg, sel) {
    const o = OPT[optId], m = mon(), W = o.w + 6, H = 66; ctx.fillStyle = BG[bg]; ctx.fillRect(0, 0, W * k, H * k);
    const ox = PX, oy = PY; if (o.w > 6 + 238) { ctx.fillStyle = '#4a6ab8'; ctx.fillRect((ox + 236) * k, (oy + 2) * k, (o.w - 6 - 236) * k, 54 * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect((ox + 237) * k, (oy + 3) * k, (o.w - 6 - 238) * k, 52 * k); }   // extension of the plate body [G]
    up.draw(ctx, 57, ox, oy, k);   // the ROM plate body (class 0), 238 x 58
    drawRole(ctx, font, 'title', 'Pikachu', ox + 75, oy, k, { box: [ox + 75, ox + 145] }); drawRole(ctx, small, 'label', 'Lv 12', ox + 75, oy + 16, k);
    ctx.fillStyle = '#0c1440'; ctx.fillRect((ox + 100) * k, (oy + 24) * k, 40 * k, 4 * k); ctx.fillStyle = '#7ad87a'; ctx.fillRect((ox + 101) * k, (oy + 25) * k, 26 * k, 2 * k); drawRole(ctx, small, 'body', 'XP', ox + 75, oy + 21, k, { fill: '#9fc0ff' });
    drawRole(ctx, small, 'body', 'HP 41/41', ox + 75, oy + 34, k); if (art.complete && art.naturalWidth) { ctx.imageSmoothingEnabled = true; ctx.drawImage(art, (ox + 8) * k, (oy + 18) * k, 36 * k, 36 * k); ctx.imageSmoothingEnabled = false; }
    const rx = ox + 149, ry = oy + 8, key = i => m.slots[i] ? MOVES[m.slots[i]] : null, off = i => !!m.off[i], hv = i => V.hover === 's' + i ? 'hover' : '';
    const put = (i, x, y, w, h) => V.hit('s' + i, x, y, w, h);
    if (optId === 'C1') for (let i = 0; i < 4; i++) { bigSlot(ctx, k, rx + i * 82, ry, key(i), off(i), hv(i), sel === i); put(i, rx + i * 82, ry, 80, 44); }
    if (optId === 'C2') for (let i = 0; i < 4; i++) { const x = rx + (i % 2) * 64, y = ry - 2 + Math.floor(i / 2) * 26, mv = key(i); parchment(ctx, k, x, y, 62, 24, hv(i), sel === i);
      if (mv) { const g = off(i), ink = g ? '#8a8a94' : INK; drawRole(ctx, small, 'body', fitName(small, mv.name, 56), x + 3, y + 1, k, { fill: ink, halo: 'transparent', box: [x + 2, x + 60, y, y + 12] }); badge(ctx, mv.type, x + 3, y + 11, k, true, g); catIcon(ctx, mv.cat, x + 25, y + 12.5, k, g); drawRole(ctx, small, 'body', mv.power ? String(mv.power) : '-', x + 59, y + 10, k, { align: 'r', fill: ink, halo: 'transparent', box: [x + 36, x + 60, y + 10, y + 23] }); }
      else drawRole(ctx, small, 'body', 'Empty', x + 31, y + 7, k, { align: 'c', fill: '#8a7a58', halo: 'transparent' }); put(i, x, y, 62, 24); }
    if (optId === 'C3') {
      const cur = sel, others = [0, 1, 2, 3].filter(i => i !== cur); bigSlot(ctx, k, rx, ry, key(cur), off(cur), hv(cur), true); put(cur, rx, ry, 80, 44);
      others.forEach((i, j) => { const x = rx + 82, y = ry + j * 15; chip(ctx, k, x, y, 30, 14, key(i), off(i), hv(i), false); put(i, x, y, 30, 14); });
    }
    if (optId === 'C4') for (let i = 0; i < 4; i++) { const x = rx, y = ry - 4 + i * 14, mv = key(i), g = off(i), ink = g ? '#8a8a94' : INK; parchment(ctx, k, x, y, 82, 13, hv(i), sel === i);
      if (mv) { badge(ctx, mv.type, x + 1, y + 0.5, k, true, g); drawRole(ctx, small, 'body', fitName(small, mv.name, 33), x + 22, y - 1, k, { fill: ink, halo: 'transparent', box: [x + 21, x + 55, y - 1, y + 12] }); catIcon(ctx, mv.cat, x + 56, y + 2, k, g); drawRole(ctx, small, 'body', mv.power ? String(mv.power) : '-', x + 81, y - 1, k, { align: 'r', fill: ink, halo: 'transparent', box: [x + 66, x + 82, y - 1, y + 12] }); }
      else drawRole(ctx, small, 'body', 'Empty', x + 41, y - 1, k, { align: 'c', fill: '#8a7a58', halo: 'transparent' }); put(i, x, y, 82, 13); }
    return { W, H };
  }
  const tips = new Set(); let pinned = null;
  const hideTip = () => { for (const t of tips) t.remove(); tips.clear(); };
  function showTip(view, i, e) {
    hideTip(); const mv = mon().slots[i] ? MOVES[mon().slots[i]] : null; if (!mv) return; const p = card(mv, 2, { reason: mon().off[i] }); p.c.className = 'movetip'; p.c.style.width = p.c.width / 1 + 'px'; document.body.append(p.c); tips.add(p.c);
    const r = view.canvas.getBoundingClientRect(); let x = e.clientX + 14, y = r.top - p.c.height - 6; if (y < 4) y = r.bottom + 6; if (x + p.c.width > innerWidth - 4) x = innerWidth - p.c.width - 4; p.c.style.left = Math.max(4, x) + 'px'; p.c.style.top = y + 'px';
  }
  function infoView(optId, bg, avail) {
    const o = OPT[optId], st0 = { sel: 0 }, W = o.w + 6, H = 66;
    const v = mkView(W, H, (ctx, k, V) => { infoPanel(ctx, k, V, optId, bg, st0.sel); });
    v.onhover = (id, e, moving) => { if (pinned && pinned.v === v) return; if (id && id[0] === 's') { if (!moving) showTip(v, +id[1], e); } else if (!pinned) hideTip(); };
    v.onclick = (id, e) => { if (!id || id[0] !== 's') return; const i = +id[1]; if (!mon().slots[i]) return; st0.sel = i; pinned = { v, i }; showTip(v, i, e); for (const x of views) x.dirty = true; kick(); };
    return v;
  }
  addEventListener('pointerdown', e => { if (pinned && !e.target.closest?.('canvas.v')) { pinned = null; hideTip(); } else if (pinned && e.target.closest?.('canvas.v') && e.target !== pinned.v.canvas) { pinned = null; hideTip(); } });
  addEventListener('keydown', e => { if (e.key === 'Escape' && pinned) { pinned = null; hideTip(); } });

  // ================= page =================
  let flow = null;
  function bar() {
    const b = $('bar'); b.replaceChildren(); const g = (label, key, opts) => { const d = document.createElement('div'); d.className = 'grp'; d.append(txt(label, 'label', { fill: '#9fb0e8', halo: '#101830', nowrap: true, align: 'left' })); for (const [val, text] of opts) d.append(txtButton(text, () => { st[key] = val; save(); build(); }, { frameK: 2, on: String(st[key]) === String(val), w: Math.max(34, font.width(text) + 18) })); b.append(d); };
    g('Variant', 'var', [['A1', 'A1 list badge'], ['A2', 'A2 list bar'], ['A3', 'A3 2x2'], ['A4', 'A4 wide']]); g('Unit', 'mon', Object.entries(MONS).map(([k, m]) => [k, m.label])); g('Scale', 'k', [[1, '1x'], [2, '2x']]); g('Ground', 'bg', [['dark', 'Dark'], ['light', 'Light']]);
    g('Window', 'narrow', [['off', 'Wide'], ['480', '480 px'], ['360', '360 px']]); g('Panel', 'cview', [['all', 'All'], ['C1', 'C1'], ['C2', 'C2'], ['C3', 'C3'], ['C4', 'C4']]);
  }
  function build() {
    bar(); views.clear(); hideTip(); pinned = null; const main = $('main'); main.replaceChildren(); const k = st.k;
    // ---- A + B flow ----
    let s = sec('A + B  Command stack, slot window and re-order (click Fight, then a slot)', 'A1 / A2: the four buttons become 4 slot buttons (61x15 like Fight / Wait) + Back. A3: 2x2 slots of 61x24. Click a slot: the attack card opens beside the stack (Esc / Cancel closes). Re-order: pick the slot to swap with; the two slide past each other. Hover a greyed slot for the reason.');
    flow = flowView(); s.append(row(cellOf(flow))); main.append(s);
    // ---- state matrix ----
    s = sec('A  Slot button state matrix (' + st.var + ')', 'Every state of one slot button. Disabled shows its reason under the stack when hovered in the flow above.'); s.append(row(cellOf(matrixView()))); main.append(s);
    // ---- card states ----
    s = sec('B  Slot window states', 'Name band in the type colour (Tip C2 look), type badge, category icon, power, accuracy, range grid, effects, drawback, status. Use / Cancel are the skill card buttons; Re-order is the small chip in the band.');
    const cards = [['Ready, physical', MOVES.quick, {}], ['Special + drawback', MOVES.hyper, { hover: 'use' }], ['Status move, effect', MOVES.wave, {}], ['Disabled: no target', MOVES.quick, { reason: 'No target in range' }], ['Re-order active', MOVES.bolt, { reorder: true, hover: 'reorder' }], ['Pressed Use', MOVES.bolt, { press: 'use' }]];
    s.append(row(...cards.map(([l, mv, o]) => { const p = card(mv, k, { buttons: true, ...o }); p.c.className = 'v'; return cellOf(p.c, cap(l, { w: 150 })); }))); main.append(s);
    // ---- C ----
    s = sec('C  Bottom-left info panel options', 'The ROM plate (238 wide) with the move area redone. Hover a slot = Tip; click = make it the current move (gold frame) and pin the Tip (Esc / click elsewhere unpins). Window: wide, or a simulated narrow window (cut off at the width; the verdict tells if it fits).');
    const opts = st.cview === 'all' ? Object.keys(OPT) : [st.cview], avail = st.narrow === 'off' ? Infinity : +st.narrow;
    for (const oid of opts) {
      const o = OPT[oid], need = (o.w + 6) * k, fit = need <= avail, verdict = `Needs ${o.w + 6} DS px = ${need} px at ${k}x. ` + (avail === Infinity ? 'No window limit.' : fit ? `Fits ${avail} px.` : `Does NOT fit ${avail} px (cut off): ${Math.floor(avail / (o.w + 6) * 100) / 100}x would fit.`);
      const r = row(...['dark', 'light'].map(bg => { const v = infoView(oid, bg); const wrapEl = document.createElement('div'); wrapEl.append(v.canvas); if (avail !== Infinity) { wrapEl.className = 'narrow'; wrapEl.style.width = avail + 'px'; } return cellOf(wrapEl, cap(bg + ' ground', { w: 200 })); }));
      const lab = cap(o.label, { w: 700, fill: '#c8d8ff' }); lab.style.margin = '8px 0 4px'; s.append(lab, cap(verdict, { w: 700, fill: fit ? '#9be89b' : '#ff9a9a' }), r);
    }
    main.append(s); dirtyAll();
  }
  build();
  window.__lab = { st, build, flow: () => flow, views, OPT, card };
} catch (e) { $('err').textContent = 'Four-move UI Lab could not load: ' + e.message + ' (build the data pack first: tools/ pipeline, then reload)'; console.error(e); }
