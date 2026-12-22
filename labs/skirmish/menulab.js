// BATTLE MENU LAYOUT LAB. User spec 2026-11-15: no floating Fight / Wait / Skill buttons, no bottom-right Warrior button. The bottom-left info panel (C2: 4 move slots with
// category icon + numeric power, no stars) is the command surface: click a slot, then click the target / direction on the board. Skill, Item, Wait (proposed) and Back live in that panel;
// bottom-right keeps only layout / camera / speed buttons. Four layout variants of where those buttons go, one shared state, all clickable.
//   V1 row under the panel (full width)   V2 column beside the slots   V3 tabs on the plate's top edge   V4 compact icon strip left of the plate
// MOCK ONLY: nothing in the real battle UI (hud.js / docks.js / game.js) is touched. Design choices, not ROM: categories + their icons (code-drawn [G]), 4 slots, the whole menu flow.
// ROM art: plate cell `up` 57, type badges (hud/types), cmn frames 42..45 via skillcard.js drawFrame, ROM fonts. Button letters are always drawn with the ROM font on a shortened blank frame (never cropped DS letters).
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole } from '../shared/text.js';
import { dsFonts, dsText } from '../shared/dsui/dsText.js';
import { initDomButtons, dsButton } from '../shared/dsui/domButton.js';
import { txtButton, txt } from '../shared/text.js';
import '../shared/dsui/dsAudit.js';
import { drawFrame } from './skillcard.js';
import { bigArtUrl } from '../shared/bigart.js';

const ROOT = '../../_out/viewer/', Q = new URLSearchParams(location.search), KEY = 'conquest.menulab', $ = id => document.getElementById(id);
const DEF = { k: 1, var: 'V2all', phase: 'after', skill: 'ready', item: 'yes', slots: 'full', wait: 'button', ground: 'dark' };
let st = { ...DEF }; try { st = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
for (const q of Object.keys(DEF)) if (Q.get(q)) st[q] = q === 'k' ? +Q.get(q) : Q.get(q);
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

const TYPE_COL = ['#a8a878', '#f08030', '#6890f0', '#f8d030', '#78c850', '#98d8d8', '#c03028', '#a040a0', '#e0c068', '#a890f0', '#f85888', '#a8b820', '#b8a038', '#705898', '#7038f8', '#705848', '#b8b8d0'];
const CAT = { physical: ['Physical', '#e8602c'], special: ['Special', '#5a94f0'], status: ['Status', '#b4b4c0'] };
const GREY = '#b0b0b0', GOLD = '#ffd23c', INK = '#3a2a10';
// Mock attacks (names / numbers are placeholders; shapes are real ids of data/design/shapes.json). Same set as the Four-move UI Lab.
const MOVES = {
  bolt:  { name: 'Thunderbolt', type: 3, cat: 'special', power: 90, acc: 100, shape: 'line3-pierce', desc: 'A bolt of electricity strikes everything in a line ahead.' },
  quick: { name: 'Quick Attack', type: 0, cat: 'physical', power: 40, acc: 100, shape: 'front1', desc: 'A fast rush at the foe next to you.' },
  wave:  { name: 'Thunder Wave', type: 3, cat: 'status', power: 0, acc: 90, shape: 'line2', desc: 'A weak shock that numbs the target.' },
  hyper: { name: 'Hyper Beam', type: 0, cat: 'special', power: 120, acc: 85, shape: 'blast-r1-at3', desc: 'A huge blast centred three cells ahead.' },
};
const SLOTSETS = {
  full:   { label: '4 moves', slots: ['bolt', 'quick', 'wave', 'hyper'], off: {} },
  greyed: { label: 'Some greyed', slots: ['bolt', 'quick', 'wave', 'hyper'], off: { 1: 'No target in range', 3: 'Recharging (1 turn)' } },
  three:  { label: '3 moves', slots: ['bolt', 'quick', 'wave', null], off: {} },
};
const SKILLS = { ready: 'Ready', used: 'Used', count: 'Countdown 2', none: 'Not available' };
const ITEMS = { yes: 'Available', none: 'None' };
const BTN_TIP = {
  wait: ['Wait', 'End this unit\'s turn without attacking. Faces the way you last moved.'],
  skill: ['Warrior Skill', 'Use the linked warrior\'s skill (replaces the old bottom-right Warrior button).'],
  item: ['Item', 'Use a held / carried item on this unit or an adjacent ally.'],
  back: ['Back', 'Cancel the selected attack; with none selected, undo this turn\'s move.'],
};
const fitName = (f, s, w) => { if (f.width(s) + 2 <= w) return s; let a = Array.from(s); while (a.length > 1 && f.width(a.join('') + '.') + 2 > w) a.pop(); return a.join('') + '.'; };
const wrap = (f, t, w) => { const out = []; let c = ''; for (const wd of String(t || '').split(' ')) { const n = c ? c + ' ' + wd : wd; if (c && f.width(n) + 2 > w) { out.push(c); c = wd; } else c = n; } if (c) out.push(c); return out; };
const ICONS = {   // 9x9 [G] category icons (same as the Four-move UI Lab) + command icons for V4
  physical: ['#...#...#', '.#..#..#.', '..#.#.#..', '...###...', '#########', '...###...', '..#.#.#..', '.#..#..#.', '#...#...#'],
  special:  ['..#####..', '.#.....#.', '#..###..#', '#.#...#.#', '#.#.#.#.#', '#.#...#.#', '#..###..#', '.#.....#.', '..#####..'],
  status:   ['..#####..', '.#######.', '#########', '.........', '#########', '.........', '#########', '.#######.', '..#####..'],
  wait:  ['.#######.', '.#######.', '..#...#..', '...#.#...', '....#....', '...#.#...', '..#...#..', '.#######.', '.#######.'],
  skill: ['....#....', '....#....', '...###...', '#########', '.#######.', '..#####..', '..##.##..', '.##...##.', '.#.....#.'],
  item:  ['...###...', '..#...#..', '...###...', '.#######.', '#########', '#########', '#########', '#########', '.#######.'],
  back:  ['....#....', '...##....', '..###....', '.########', '#########', '.########', '..###....', '...##....', '....#....'],
};
function icon(ctx, name, x, y, k, col, shadow = '#101830') {
  const rows = ICONS[name]; if (!rows) return;
  for (const [dx, dy, c] of [[-1, 0, shadow], [1, 0, shadow], [0, -1, shadow], [0, 1, shadow], [0, 0, col]]) {
    ctx.fillStyle = c; rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '#') ctx.fillRect(Math.round((x + i + dx) * k), Math.round((y + j + dy) * k), k, k); }));
  }
}

try {
  const [cmn, up, font, small, hudj, shapesDoc, index] = await Promise.all([loadAtlas(ROOT, 'cmn'), loadAtlas(ROOT, 'up'), loadGameFont(ROOT, 'font'), loadGameFont(ROOT, 'small'),
    fetch(ROOT + 'hud/hud.json').then(r => r.json()), fetch('../../data/design/shapes.json').then(r => r.json()), fetch(ROOT + 'index.json').then(r => r.json())]);
  dsFonts(font, small); await initDomButtons(ROOT, font);
  const SHAPES = Object.fromEntries(shapesDoc.data.map(s => [s.id, s.cells]));
  const badges = await Promise.all(hudj.typeicons.types.map(t => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = ROOT + 'hud/' + t.file; })));
  const art = new Image(); art.onload = () => dirtyAll(); art.src = bigArtUrl(ROOT, index.pokemon.find(p => p.name === 'Pikachu') || index.pokemon[0]);

  // ================= state shared by every view =================
  const S = { sel: null, msg: '', msgT: 0, hoverCell: null, logs: [] };   // sel: slot index | 'skill' | 'item' | null
  const slotSet = () => SLOTSETS[st.slots];
  const mv = i => slotSet().slots[i] ? MOVES[slotSet().slots[i]] : null;
  const say = m => { S.msg = m; S.msgT = performance.now(); S.logs.push(m); if (S.logs.length > 40) S.logs.shift(); };
  const skillOk = () => st.skill === 'ready', itemOk = () => st.item === 'yes';
  const backOk = () => S.sel != null || st.phase === 'after';
  const skillLabel = () => st.skill === 'count' ? 'Skill 2' : 'Skill';

  // ================= drawing helpers =================
  const badge = (ctx, t, x, y, k, half = false, grey = false) => {
    const im = badges[t]; if (!im) return; ctx.save(); ctx.imageSmoothingEnabled = false; if (grey) ctx.filter = 'grayscale(1) opacity(0.6)';
    ctx.drawImage(im, 0, 0, 38, 24, Math.round(x * k), Math.round(y * k), (half ? 19 : 38) * k, (half ? 12 : 24) * k); ctx.restore();
  };
  function catIcon(ctx, cat, x, y, k, grey) { icon(ctx, cat, x, y, k, grey ? '#8a8a94' : CAT[cat][1]); }
  function parchment(ctx, k, x, y, w, h, s, accent) {
    ctx.fillStyle = '#8a7a58'; ctx.fillRect(x * k, y * k, w * k, h * k); ctx.fillStyle = s === 'hover' ? '#fff8e4' : '#f2ead8'; ctx.fillRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (h - 2) * k);
    if (accent) { ctx.strokeStyle = GOLD; ctx.lineWidth = 2 * k; ctx.strokeRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (h - 2) * k); }
  }
  /** A DS command button: cmn frame (42 normal, 43 hover, 44 disabled, 45 pressed / latched) on a shortened blank frame + ROM small-font label (never cropped DS letters). */
  function cmdButton(ctx, k, V, id, label, x, y, w, h, { enabled = true, latched = false, ic = null, tab = false } = {}) {
    const hot = enabled && V.hover === id, down = enabled && V.press === id, cell = !enabled ? 44 : (down || latched) ? 45 : hot ? 43 : 42, sh = cell === 43 ? 1 : 0;
    drawFrame(ctx, cmn, cell, x, y, w, h, k);
    if (latched) { ctx.save(); ctx.strokeStyle = GOLD; ctx.lineWidth = k; ctx.strokeRect((x + 0.5) * k, (y + 0.5) * k, (w - 1) * k, (h - 1) * k); ctx.restore(); }
    const fill = !enabled ? GREY : latched ? GOLD : undefined;
    if (ic) icon(ctx, ic, x + (w - 9) / 2 + sh, y + (h - 9) / 2 + sh, k, !enabled ? '#8a8a94' : latched ? GOLD : '#fff');
    else drawRole(ctx, small, 'body', label, x + w / 2 + sh, y + (h > 15 ? (h - 11) / 2 : 3) + sh, k, { align: 'c', fill, box: [x + 2, x + w - 2, y, y + h] });
    V.hit(id, x, y, w, h);
  }

  // ================= the info panel (C2 look) with the command buttons of one variant =================
  const SIZE = { V1: { w: 293, h: 84 }, V2: { w: 349, h: 72 }, V2b: { w: 349, h: 76 }, V2c: { w: 339, h: 72 }, V2d: { w: 349, h: 56 }, V3: { w: 293, h: 82 }, V4: { w: 311, h: 66 }, V0: { w: 293, h: 66 } };
  const VLAB = {
    V1: 'V1  Button row under the plate (full width, four 70x15 buttons)',
    V2: 'V2  Button column beside the 2x2 slots (four 52x15 buttons)',
    V2b: 'V2b  Column, Back set apart at the bottom (order Skill, Item, Wait, then a gap, Back)',
    V2c: 'V2c  Narrow column (42 px buttons, panel 10 px narrower)',
    V2d: 'V2d  Compact column: Wait + Back share the top row (25 px each), Skill and Item below (3 rows, panel stays 56 tall)',
    V3: 'V3  Tabs on the plate\'s top edge (Wait / Skill / Item) + Back tab left',
    V4: 'V4  Compact icon strip left of the plate (four 16x16 icon buttons, hover = Tip)',
    V0: 'Reference: today\'s info panel (C2) with no command buttons',
  };
  function drawPanel(ctx, k, V, variant, ax, ay) {
    const sz = SIZE[variant]; let ox = ax + 6, oy = ay + 4;
    if (variant === 'V3') oy += 16;
    if (variant === 'V4') ox += 18;
    ctx.fillStyle = '#1c2c66'; ctx.fillRect(ax * k, (variant === 'V3' ? ay + 16 : ay) * k, sz.w * k, (variant === 'V3' ? sz.h - 16 : sz.h) * k);   // panel ground
    ctx.fillStyle = '#4a6ab8'; ctx.fillRect((ox + 236) * k, (oy + 2) * k, 51 * k, 54 * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect((ox + 237) * k, (oy + 3) * k, 49 * k, 52 * k);   // plate body extension [G]
    up.draw(ctx, 57, ox, oy, k);
    drawRole(ctx, font, 'title', 'Pikachu', ox + 75, oy, k, { box: [ox + 75, ox + 145] }); drawRole(ctx, small, 'label', 'Lv 12', ox + 75, oy + 16, k);
    ctx.fillStyle = '#0c1440'; ctx.fillRect((ox + 100) * k, (oy + 24) * k, 40 * k, 4 * k); ctx.fillStyle = '#7ad87a'; ctx.fillRect((ox + 101) * k, (oy + 25) * k, 26 * k, 2 * k); drawRole(ctx, small, 'body', 'XP', ox + 75, oy + 21, k, { fill: '#9fc0ff' });
    drawRole(ctx, small, 'body', 'HP 41/41', ox + 75, oy + 34, k);
    if (art.complete && art.naturalWidth) { ctx.imageSmoothingEnabled = true; ctx.drawImage(art, (ox + 8) * k, (oy + 18) * k, 36 * k, 36 * k); ctx.imageSmoothingEnabled = false; }
    const rx = ox + 149, ry = oy + 8, set = slotSet();
    for (let i = 0; i < 4; i++) {   // the 4 slots: each is the command surface for an attack
      const x = rx + (i % 2) * 64, y = ry - 2 + Math.floor(i / 2) * 26, m = mv(i), off = !!set.off[i], cur = S.sel === i, hov = V.hover === 's' + i, grey = off;
      parchment(ctx, k, x, y, 62, 24, hov || V.press === 's' + i ? 'hover' : '', cur);
      if (m) { const ink = grey ? '#8a8a94' : INK; drawRole(ctx, small, 'body', fitName(small, m.name, 56), x + 3, y + 1, k, { fill: ink, halo: 'transparent', box: [x + 2, x + 60, y, y + 12] }); badge(ctx, m.type, x + 3, y + 11, k, true, grey); catIcon(ctx, m.cat, x + 25, y + 12.5, k, grey); drawRole(ctx, small, 'body', m.power ? String(m.power) : '-', x + 59, y + 10, k, { align: 'r', fill: ink, halo: 'transparent', box: [x + 36, x + 60, y + 10, y + 23] }); }
      else drawRole(ctx, small, 'body', 'Empty', x + 31, y + 7, k, { align: 'c', fill: '#8a7a58', halo: 'transparent' });
      if (m) V.hit('s' + i, x, y, 62, 24);
    }
    // ---- command buttons by variant ----
    const bw = !!(st.wait !== 'cell');   // Wait button present unless "click your own cell" only
    const defs = [['wait', 'Wait', true, 'wait'], ['skill', skillLabel(), skillOk(), 'skill'], ['item', 'Item', itemOk(), 'item'], ['back', 'Back', backOk(), 'back']];
    const latched = id => (id === 'skill' && S.sel === 'skill') || (id === 'item' && S.sel === 'item');
    const list = defs.filter(d => d[0] !== 'wait' || bw);
    if (variant === 'V1') { const n = list.length, w = Math.floor((sz.w - 12 - (n - 1) * 3) / n), y = oy + 60; list.forEach(([id, lab, en], i) => cmdButton(ctx, k, V, id, lab, ax + 6 + i * (w + 3), y, w, 15, { enabled: en, latched: latched(id) })); }
    if (variant === 'V2') { const x = ox + 286 + 4; list.forEach(([id, lab, en], i) => cmdButton(ctx, k, V, id, lab, x, ay + 3 + i * 17, 52, 15, { enabled: en, latched: latched(id) })); }
    if (variant === 'V2b') { const x = ox + 286 + 4, ord = ['skill', 'item', 'wait', 'back'].map(id => list.find(d => d[0] === id)).filter(Boolean); ord.forEach(([id, lab, en], i) => cmdButton(ctx, k, V, id, lab, x, ay + 3 + i * 17 + (id === 'back' ? 3 : 0), 52, 15, { enabled: en, latched: latched(id) })); }
    if (variant === 'V2c') { const x = ox + 286 + 4; list.forEach(([id, lab, en], i) => cmdButton(ctx, k, V, id, lab, x, ay + 3 + i * 17, 42, 15, { enabled: en, latched: latched(id) })); }
    if (variant === 'V2d') { const x = ox + 286 + 4, top = list.filter(d => d[0] === 'wait' || d[0] === 'back'), low = list.filter(d => d[0] === 'skill' || d[0] === 'item');
      top.forEach(([id, lab, en], i) => cmdButton(ctx, k, V, id, lab, x + i * 27, ay + 3, top.length === 1 ? 52 : 25, 15, { enabled: en, latched: latched(id) }));
      low.forEach(([id, lab, en], i) => cmdButton(ctx, k, V, id, lab, x, ay + 20 + i * 17, 52, 15, { enabled: en, latched: latched(id) })); }
    if (variant === 'V3') {
      const right = list.filter(d => d[0] !== 'back'); right.forEach(([id, lab, en], i) => cmdButton(ctx, k, V, id, lab, ax + sz.w - 6 - (right.length - i) * 48, ay + 2, 46, 15, { enabled: en, latched: latched(id), tab: true }));
      cmdButton(ctx, k, V, 'back', 'Back', ax + 6, ay + 2, 46, 15, { enabled: backOk() });
    }
    if (variant === 'V4') list.forEach(([id, lab, en, ic], i) => cmdButton(ctx, k, V, id, lab, ax + 1, ay + 1 + i * 16, 16, 15, { enabled: en, latched: latched(id), ic }));
    // ---- hints + tips (above the panel) ----
    const lines = hintLines(V); if (lines.length) tipBox(ctx, k, ax, ay - 2, lines);
    return sz;
  }
  /** Tip / hint above a panel: [{title, band, body[]}]. Drawn as the Tip C2 look (type colour band + light parchment body); canvas-drawn so every lab canvas keeps its own. */
  function hintLines(V) {
    const h = V.hover, out = [];
    if (h && h[0] === 's') { const i = +h[1], m = mv(i), off = slotSet().off[i]; out.push({ band: TYPE_COL[m.type], title: m.name, rows: [`${CAT[m.cat][0]}   Power ${m.power || '-'}   Acc ${m.acc}%`, ...wrap(small, m.desc, 140)], warn: off ? 'Not usable: ' + off : null }); }
    else if (h && BTN_TIP[h]) {
      const reasons = { skill: { used: 'Already used this battle.', count: 'Skill recharging: usable in 2 turns.', none: 'This unit has no linked warrior skill.' }, item: { none: 'No item to use.' }, back: {} };
      const warn = h === 'skill' && !skillOk() ? reasons.skill[st.skill] : h === 'item' && !itemOk() ? reasons.item.none : h === 'back' && !backOk() ? 'Nothing to go back to yet.' : null;
      out.push({ band: '#4a6ab8', title: BTN_TIP[h][0], rows: wrap(small, BTN_TIP[h][1], 140), warn });
    }
    return out;
  }
  function tipBox(ctx, k, x, bottom, lines) {
    const t = lines[0], w = 156, rows = t.rows.slice(0, 6), hh = 16 + 4 + rows.length * 12 + (t.warn ? 13 : 0) + 3, y = bottom - hh - 2;
    ctx.fillStyle = '#e8eef8'; ctx.fillRect(x * k, y * k, w * k, hh * k); ctx.fillStyle = '#f4efe0'; ctx.fillRect((x + 1) * k, (y + 1) * k, (w - 2) * k, (hh - 2) * k);
    ctx.fillStyle = t.band; ctx.fillRect((x + 1) * k, (y + 1) * k, (w - 2) * k, 15 * k); drawRole(ctx, small, 'body', t.title, x + 6, y + 3, k, { fill: '#fff', box: [x + 4, x + w - 4, y, y + 16] });
    rows.forEach((r, i) => drawRole(ctx, small, 'body', r, x + 6, y + 19 + i * 12, k, { fill: INK, halo: 'transparent' }));
    if (t.warn) drawRole(ctx, small, 'body', t.warn, x + 6, y + 19 + rows.length * 12, k, { fill: '#a02828', halo: 'transparent', box: [x + 4, x + w - 2, y + 19 + rows.length * 12, y + hh] });
  }

  // ================= small view framework (same pattern as the Four-move UI Lab) =================
  const views = new Set(); let raf = 0;
  const dirtyAll = () => { for (const v of views) v.dirty = true; kick(); };
  function kick() { if (!raf) raf = requestAnimationFrame(loop); }
  function loop(t) { raf = 0; for (const v of views) { if (!v.canvas.isConnected) { views.delete(v); continue; } if (v.dirty) { v.dirty = false; v.paint(t); } } }
  function mkView(w, h, draw) {
    const c = document.createElement('canvas'); c.className = 'v'; c.width = Math.floor(w * st.k); c.height = Math.floor(h * st.k);
    const v = { canvas: c, hover: null, press: null, hits: [], dirty: true, w, h, onclick: null };
    v.hit = (id, x, y, ww, hh) => v.hits.push([id, x, y, ww, hh]);
    v.paint = t => { const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; v.hits = []; ctx.clearRect(0, 0, c.width, c.height); draw(ctx, st.k, v, t); };
    const pos = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * w, (e.clientY - r.top) / r.height * h]; };
    const at = e => { const [x, y] = pos(e); for (let i = v.hits.length - 1; i >= 0; i--) { const [id, a, b, cw, ch] = v.hits[i]; if (x >= a && x < a + cw && y >= b && y < b + ch) return id; } return null; };
    c.onpointermove = e => { const id = at(e); v.pos = pos(e); if (id !== v.hover) { v.hover = id; v.dirty = true; kick(); } v.onmove?.(pos(e)); };
    c.onpointerleave = () => { v.hover = v.press = null; v.dirty = true; S.hoverCell = null; kick(); };
    c.onpointerdown = e => { v.press = at(e); v.dirty = true; kick(); };
    c.onpointerup = e => { const id = at(e), p = v.press; v.press = null; v.dirty = true; kick(); if (id && id === p) v.onclick?.(id, e); };
    views.add(v); return v;
  }

  // ================= actions (the click flow; shared by every view) =================
  function act(id) {
    if (id[0] === 's') { const i = +id[1], off = slotSet().off[i]; if (S.sel === i) { S.sel = null; say('Selection cleared'); } else { S.sel = i; say(off ? `${mv(i).name}: not usable (${off})` : `${mv(i).name} selected: click a target or direction on the board`); } }
    else if (id === 'back') { if (S.sel != null) { S.sel = null; say('Back: attack deselected'); } else if (st.phase === 'after') { st.phase = 'before'; save(); say('Back: move undone (unit returns to its start cell)'); build(); return; } }
    else if (id === 'wait') { S.sel = null; say('Wait: unit ends its turn (mock)'); }
    else if (id === 'skill') { if (skillOk()) { S.sel = S.sel === 'skill' ? null : 'skill'; say(S.sel ? 'Skill: click a target on the board (Back cancels)' : 'Skill cancelled'); } }
    else if (id === 'item') { if (itemOk()) { S.sel = S.sel === 'item' ? null : 'item'; say(S.sel ? 'Item: the item list / target pick opens (mock)' : 'Item cancelled'); } }
    dirtyAll();
  }

  // ================= the mock board (1280x720 scene) =================
  const P = (dx, dy) => [12 * (dx - dy), 6 * (dx + dy)];   // 24x12 DS-px diamond cells
  const ROT = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]];   // facings: a b c d -> (dx,dy) -> (a dx + b dy, c dx + d dy)
  const rot = (r, [dx, dy]) => [ROT[r][0] * dx + ROT[r][1] * dy, ROT[r][2] * dx + ROT[r][3] * dy];
  const ENEMIES = [[0, -1], [0, -3], [-2, 0]], ALLY = [2, 1];
  /** Cells a selected move can aim at, per facing: facing r -> Set of 'dx,dy' */
  const reach = () => { if (typeof S.sel !== 'number') return null; const m = mv(S.sel); if (!m || slotSet().off[S.sel]) return null; return [0, 1, 2, 3].map(r => (SHAPES[m.shape] || []).map(c => rot(r, c))); };
  function scene(W, H) {
    const v = mkView(W, H, (ctx, k, V) => {
      ctx.fillStyle = st.ground === 'dark' ? '#2e4a3a' : '#9fb878'; ctx.fillRect(0, 0, W * k, H * k);
      const cx = Math.round(W / 2), cy = Math.round(H * 0.3);
      const hot = S.hoverCell, rr = reach(), lit = new Map(), chosen = new Set();
      if (rr) rr.forEach((cells, r) => cells.forEach(c => { const key = c + ''; if (!lit.has(key)) lit.set(key, r); }));
      if (hot && lit.has(hot)) { const r = lit.get(hot); rr[r].forEach(c => chosen.add(c + '')); }
      const diamond = (dx, dy, fill, line) => { const [x, y] = P(dx, dy); ctx.beginPath(); ctx.moveTo((cx + x) * k, (cy + y - 6) * k); ctx.lineTo((cx + x + 12) * k, (cy + y) * k); ctx.lineTo((cx + x) * k, (cy + y + 6) * k); ctx.lineTo((cx + x - 12) * k, (cy + y) * k); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = k; ctx.stroke(); };
      const R = 6; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const key = dx + ',' + dy, move = st.phase === 'before' && S.sel == null && Math.abs(dx) + Math.abs(dy) <= 2 && !(dx === 0 && dy === 0);
        let fill = (dx + dy) & 1 ? '#3b5a47' : '#355240'; if (st.ground !== 'dark') fill = (dx + dy) & 1 ? '#a9c283' : '#a1bb7c';
        let line = 'rgba(0,0,0,0.25)';
        if (move) { fill = 'rgba(90,150,240,0.55)'; line = '#9fc0ff'; }
        if (lit.has(key)) { fill = chosen.has(key) ? 'rgba(255,210,60,0.75)' : 'rgba(232,96,44,0.55)'; line = chosen.has(key) ? GOLD : '#ffb090'; }
        if (S.sel === 'skill' || S.sel === 'item') { if (Math.abs(dx) + Math.abs(dy) <= 2) { fill = hot === key ? 'rgba(255,210,60,0.75)' : 'rgba(155,232,155,0.45)'; line = '#9be89b'; } }
        diamond(dx, dy, fill, line); const [x, y] = P(dx, dy); V.hit('c' + key, cx + x - 12 + 6, cy + y - 6 + 3, 12, 6);   // centre half of each diamond is the hit box
      }
      const unit = (dx, dy, col, label, own) => { const [x, y] = P(dx, dy); ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse((cx + x) * k, (cy + y - 4) * k, 8 * k, 9 * k, 0, 0, 7); ctx.fill(); ctx.strokeStyle = own ? GOLD : '#101830'; ctx.lineWidth = own ? 2 * k : k; ctx.stroke(); drawRole(ctx, small, 'body', label, cx + x, cy + y - 22, k, { align: 'c' }); };
      ENEMIES.forEach(([dx, dy], i) => unit(dx, dy, '#c04040', 'Foe', false)); unit(ALLY[0], ALLY[1], '#4a90d0', 'Ally', false); unit(0, 0, '#e8c840', 'Pikachu', true);
      // layout-only buttons, bottom-right: camera / view / speed (the real UI keeps these; the Warrior button is gone)
      const br = [['cam', 'Cam'], ['view', 'View'], ['spd', '1x']]; br.forEach(([id, lab], i) => cmdButton(ctx, k, V, id, lab, W - 6 - (br.length - i) * 42, H - 19, 40, 15, {}));
      drawRole(ctx, small, 'body', 'Layout / camera / speed only', W - 6, H - 33, k, { align: 'r', fill: '#9fb0e8', halo: '#101830' });
      // the panel, anchored bottom-left; top-left caption + message line
      const pv = st.var === 'V2all' || st.var === 'all' ? 'V2' : st.var, sz = SIZE[pv]; drawPanel(ctx, k, V, pv, 4, H - sz.h - 4);
      drawRole(ctx, small, 'body', 'Board (mock)  -  state: ' + (st.phase === 'before' ? 'before move' : 'after move') + (typeof S.sel === 'number' ? '  -  slot ' + (S.sel + 1) + ' selected' : S.sel ? '  -  ' + S.sel + ' selected' : ''), 6, 4, k, { fill: '#fff', halo: '#101830' });
      const msg = S.msg ? S.msg : st.phase === 'before' ? 'Blue cells: move there, or pick an attack in the panel first.' : 'Pick an attack in the panel (or Skill / Item / Wait), then click the board.';
      drawRole(ctx, small, 'body', msg, 6, 17, k, { fill: GOLD, halo: '#101830' });
    });
    v.onmove = ([x, y]) => { const cell = v.hover && v.hover[0] === 'c' ? v.hover.slice(1) : null; if (cell !== S.hoverCell) { S.hoverCell = cell; v.dirty = true; kick(); } };
    v.onclick = id => {
      if (id[0] === 'c') {
        const key = id.slice(1), rr = reach();
        if (key === '0,0') { if (S.sel == null && st.wait !== 'button') { say('Wait (own cell clicked): unit ends its turn (mock)'); } else if (S.sel == null) say('Own cell: nothing (Wait is the button in this setting)'); else say('Cannot target own cell'); }
        else if (typeof S.sel === 'number') { const off = slotSet().off[S.sel]; if (off) say(`Not usable: ${off}`); else if (rr.flat().some(c => c + '' === key)) { say(`Used ${mv(S.sel).name} toward ${key} (mock)`); S.sel = null; } else say('Out of range: pick a lit cell'); }
        else if (S.sel) { say(`${S.sel === 'skill' ? 'Skill' : 'Item'} used on cell ${key} (mock)`); S.sel = null; }
        else if (st.phase === 'before') { st.phase = 'after'; save(); say(`Moved to ${key} (mock)`); build(); return; }
        dirtyAll(); return;
      }
      act(id);
    };
    return v;
  }

  // ================= page =================
  const BG = '#27324f';
  const cap = (str, { w = 220, fill = '#9fb0e8' } = {}) => txt(str, 'body', { fill, halo: '#101830', maxWidth: w, align: 'left' });
  const head = (str, fill = '#9fb0e8') => txt(str, 'title', { fill, halo: '#101830', align: 'left', nowrap: true });
  const sec = (title, note) => { const s = document.createElement('section'); s.append(head(title)); if (note) { const n = cap(note, { w: 760 }); n.style.margin = '2px 0 8px'; s.append(n); } return s; };
  const cellOf = (v, ...caps) => { const d = document.createElement('div'); d.className = 'cell'; d.append(v.canvas ?? v, ...caps); return d; };
  const row = (...els) => { const r = document.createElement('div'); r.className = 'row'; r.append(...els); return r; };
  /** One variant panel on its own canvas (clickable, shares S). Extra headroom above for the Tip. */
  function panelView(variant) {
    const sz = SIZE[variant], H = sz.h + 74, v = mkView(sz.w + 6, H, (ctx, k, V) => { ctx.fillStyle = BG; ctx.fillRect(0, 0, (sz.w + 6) * k, H * k); drawPanel(ctx, k, V, variant, 3, 72); });
    v.onclick = id => act(id); return v;
  }
  function bar() {
    const b = $('bar'); b.replaceChildren(); const g = (label, key, opts) => { const d = document.createElement('div'); d.className = 'grp'; d.append(txt(label, 'label', { fill: '#9fb0e8', halo: '#101830', nowrap: true, align: 'left' })); for (const [val, text] of opts) d.append(txtButton(text, () => { st[key] = val; save(); if (key !== 'k' && key !== 'ground' && key !== 'var') { S.sel = null; } build(); }, { frameK: 2, on: String(st[key]) === String(val), w: Math.max(34, font.width(text) + 18) })); b.append(d); };
    g('Variant', 'var', [['V2all', 'V2 family'], ['V2', 'V2'], ['V2b', 'V2b apart'], ['V2c', 'V2c narrow'], ['V2d', 'V2d compact'], ['all', 'Old: all']]);
    g('Unit', 'phase', [['before', 'Before move'], ['after', 'After move']]); g('Slots', 'slots', Object.entries(SLOTSETS).map(([k, s]) => [k, s.label]));
    g('Skill', 'skill', Object.entries(SKILLS)); g('Item', 'item', Object.entries(ITEMS)); g('Wait', 'wait', [['button', 'Button'], ['cell', 'Own cell'], ['both', 'Both']]);
    g('DS scale', 'k', [[1, '1x'], [2, '2x'], [3, '3x']]); g('Ground', 'ground', [['dark', 'Dark'], ['light', 'Light']]);
  }
  function build() {
    bar(); views.clear(); const main = $('main'); main.replaceChildren(); const k = st.k;
    const sw = 1280, sh = 720;
    let s = sec('Scene at 1280 x 720 (DS scale ' + k + 'x)', 'The board with the chosen variant bottom-left and layout buttons bottom-right. Click a slot (gold frame), then a lit cell (the cell you hover decides the facing); Back / Skill / Item / Wait as in the bar. Below: every variant on its own, same state.');
    const real = scene(sw / k, sh / k); s.append(row(cellOf(real, cap(st.var === 'all' || st.var === 'V2all' ? 'Showing V2 in the scene; pick a variant in the bar to see another here. All are in the comparison below.' : VLAB[st.var], { w: 760 })))); main.append(s);
    s = sec('Variants side by side (' + k + 'x)', 'All panels share the same state: the unit state, slots, Skill, Item and Wait settings from the bar and your selection. Hover a button or slot for its Tip.');
    const vs = st.var === 'all' ? ['V0', 'V1', 'V2', 'V3', 'V4'] : st.var === 'V2all' ? ['V0', 'V2', 'V2b', 'V2c', 'V2d'] : ['V0', st.var]; for (const id of vs) { const pv = panelView(id); const lab = cap(VLAB[id], { w: 760, fill: '#c8d8ff' }); lab.style.margin = '8px 0 2px'; const need = (SIZE[id].w + 6) * k; s.append(lab, cap(`Panel ${SIZE[id].w} x ${SIZE[id].h} DS px = ${need} px wide at ${k}x` + (need > 1280 ? ' (does not fit 1280 wide)' : ''), { w: 760, fill: need > 640 ? '#ffd23c' : '#9be89b' }), row(cellOf(pv))); }
    main.append(s);
    s = sec('Log of this session', 'Every click flow result (mock).'); const log = document.createElement('div'); log.id = 'log'; log.style.cssText = 'color:#9fb0e8;font:12px monospace;white-space:pre'; s.append(log); main.append(s); updateLog();
    dirtyAll();
  }
  function updateLog() { const l = $('log'); if (l) l.textContent = S.logs.slice(-12).join('\n') || '(nothing yet)'; }
  setInterval(updateLog, 500);
  build();
  window.__lab = { st, S, build, views, act, SIZE, MOVES, SLOTSETS };
} catch (e) { $('err').textContent = 'Battle Menu Layout Lab could not load: ' + e.message + ' (build the data pack first: tools/ pipeline, then reload)'; console.error(e); }
