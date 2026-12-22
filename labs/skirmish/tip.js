// Tip: a tooltip-style popup with the ROM description of a move, ability, item or Warrior Skill (brief 4 A). Independent of infoscreen.js.
//   Tip.init({ root, getData })   root = decoded data root (as DATA in main.js); getData() -> S.data (for move shape / type), optional
//   Tip.show(kind, id, anchorRect, { title, move })   kind 'move' | 'ability' | 'item' | 'skill'; id = the raw id (Waza / ability / item / skill);
//   anchorRect = DOMRect of the clicked row (the Tip opens beside it, flips side, stays on screen). Closes on outside click / Esc; one at a time.
// Texts: read from the player's text blocks 0..3 by running line number (a fixed base per kind: item, skill, ability, move; see the constants below).
import { formatMsg } from './battlemsg.js';
import { msgUrl } from '../shared/msgurl.js';
import { drawRole, fontRole, txt } from '../shared/text.js';
import { dsText, fontsReady, infoGlyph } from '../shared/dsui/dsText.js';
import { STAT_TIPS } from '../shared/tiptext.js';
import { over, setTipTexts } from '../shared/tipover.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { drawFrame, frameReady, romFill, setFrameAtlas } from '../shared/dsui/frame.js';
const MSG_START = [0, 249, 498, 743, 993], BASE = { item: 0x3C1, skill: 0x382, ability: 0x29D, move: 0x307 };
const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
const KIND = { move: 'Attack', ability: 'Ability', item: 'Item', skill: 'Warrior Skill', passive: 'Warrior Passive' };
let frameAtlas = null, wz = null, art = { star: null, types: [] }, dk = null, root = '', getData = null, msg = null, loading = null, el = null;

function img(src) { return new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; }); }
function load() {
  return loading ??= Promise.all([(async () => { try { frameAtlas = await loadAtlas(root, 'msgwin'); setFrameAtlas(frameAtlas); } catch {} })(), (async () => { try { wz = await (await fetch(`${root}../data/decoded/Waza.json`)).json(); } catch {} })(), (async () => { art.star = await img(`${root}hud/star.png`); art.types = await Promise.all(Array.from({ length: 17 }, (_, i) => img(`${root}hud/types2/${String(i).padStart(2, '0')}.png`))); art.big = art.types.some(t => !t); if (art.big) art.types = await Promise.all(Array.from({ length: 17 }, (_, i) => img(`${root}hud/types/${String(i).padStart(2, '0')}.png`))); })(), ...[0, 1, 2, 3, 4].map(async b => { try { const t = await (await fetch(msgUrl(`${root}../text/`, b))).text(); for (const l of t.split('\n')) { const r = /^(\d{4}): (.*)$/.exec(l); if (r) (msg ??= new Map()).set(MSG_START[b] + +r[1], r[2]); } } catch {} })]);
}
function text(kind, id) { const o = over[kind]?.get(id); if (o) return o; const raw = msg?.get(BASE[kind] + id), t = raw ? formatMsg(raw)[0].map(r => r.text).join('').replace(/\s+/g, ' ').trim() : ''; const n = kind === 'ability' ? over.abilityNote.get(id) : null; return n ? (t ? t + ' ' : '') + n : t; }   // levels: an ability with an Attack / Defense stage kind gets the port's note (tipover.js abilityStageNotes)
// DS skin: drawn on a canvas with the game fonts ('font' names, 'small' body) and the plate's range-grid art; 1 DS px = K screen px. STYLES = the options the tip lab (tipmock.html) compares.
const K = 2, GRID_CELLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 24, 25, 26, 29];
export const STYLES = {
  c2: { label: 'C2  Band header (type colour / gold), info list, range grid (DECIDED)', panel: 'blue', diag: 'right', head: 'band', w: 230, bandAll: 1 },
};
const PANELS = { blue: ['#e8eef8', '#4a6ab8', '#1c2c66'], black: ['#c8c8d0', '#585868', '#101018'], cream: ['#6a5a3a', '#c9b27a', '#f4ecd0'] };
const TYPE_COL = ['#a8a878', '#f08030', '#6890f0', '#f8d030', '#78c850', '#98d8d8', '#c03028', '#a040a0', '#e0c068', '#a890f0', '#f85888', '#a8b820', '#b8a038', '#705898', '#7038f8', '#705848', '#b8b8d0'];
function wrap(font, t, w) { const out = []; let cur = ''; for (const wd of t.split(' ')) { const n = cur ? cur + ' ' + wd : wd; if (cur && font.width(n) > w) { out.push(cur); cur = wd; } else cur = n; } if (cur) out.push(cur); return out; }
// cells of an authored shape beyond the 14 ROM plate cells (design choice, not ROM: e.g. a 4-cell line): sh.extra = [{dx, dy}], drawn as extra diamonds so the grid never understates the reach (core shapeOffsets is the one source)
const extraCells = sh => sh?.extra ?? [];
const diamond = (ctx, o, ox, oy) => { const x = ox + 163 + 6 * (o.dx - o.dy) + 6, y = oy + 40 + 3 * (o.dx + o.dy) + 3.5; ctx.beginPath(); ctx.moveTo(x, y - 3.5); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 3.5); ctx.lineTo(x - 6, y); ctx.closePath(); ctx.fillStyle = '#0c1440'; ctx.fill(); ctx.strokeStyle = '#5a78c8'; ctx.lineWidth = 0.6; ctx.stroke(); };
function grid(ctx, up, d, mv, ox, oy) {   // docks.rangeGrid at an offset: user marker 93 at (ox + 165, oy + 41); all 14 cells drawn empty first so lit ones can be counted
  const offs0 = d.range.offsets; ctx.save(); ctx.scale(K, K); for (const t of GRID_CELLS) { const o = offs0[t], x = ox + 163 + 6 * (o.dx - o.dy) + 6, y = oy + 40 + 3 * (o.dx + o.dy) + 3.5; ctx.beginPath(); ctx.moveTo(x, y - 3.5); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 3.5); ctx.lineTo(x - 6, y); ctx.closePath(); ctx.fillStyle = '#0c1440'; ctx.fill(); ctx.strokeStyle = '#5a78c8'; ctx.lineWidth = 0.6; ctx.stroke(); } ctx.restore();
  const sh = d.shapes[mv.shape], offs = d.range.offsets;
  ctx.save(); ctx.scale(K, K); for (const o of extraCells(sh)) diamond(ctx, o, ox, oy); ctx.restore();
  for (const o of extraCells(sh)) up.draw(ctx, 94, ox + 163 + 6 * (o.dx - o.dy), oy + 40 + 3 * (o.dx + o.dy), K);
  for (const t of GRID_CELLS) { if (!sh || !((sh.mask >>> t) & 1)) continue; const o = offs[t]; up.draw(ctx, 94, ox + 163 + 6 * (o.dx - o.dy), oy + 40 + 3 * (o.dx + o.dy), K); }
  up.draw(ctx, 93, ox + 165, oy + 41, K);
}
function gridBox(d, sh) {   // bounds of the 14 cells (+ user marker) in the plate's grid coordinates
  const offs = d.range.offsets; let x0 = 165, x1 = 172, y0 = 41, y1 = 46; for (const o of [...GRID_CELLS.map(t => offs[t]), ...extraCells(sh)]) { const x = 163 + 6 * (o.dx - o.dy), y = 40 + 3 * (o.dx + o.dy); x0 = Math.min(x0, x); x1 = Math.max(x1, x + 12); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 7); }
  return { x0, y0, w: x1 - x0 + 10, h: y1 - y0 + 10 };
}
/** Canvas of one Tip. r = { font, small, up }; mv = move row (type, power, shape) or null; mid = Waza index (accuracy, effects from Waza.json). Moves list: Type icon, Power, Accuracy, Effect(s). */
export function drawTip(r, d, kind, title, body, mv, style = STYLES.c2, mid = -1, fixH = 0) {
  const { font, small, up } = r; if (!font || !small) return null;
  const st = style, TW = st.w, diag = kind === 'move' && mv && d?.shapes && up, strip = diag && st.layout === 'strip', gb = diag ? gridBox(d, d.shapes[mv.shape]) : null, pw = diag && !strip ? gb.w + 6 : 0, w = wz?.[mid];
  const lines = wrap(small, body || 'No description.', TW - 16 - pw), head = st.head === 'band' && (st.bandAll || (kind === 'move' && mv)) ? 18 : 0;
  const info = [];   // [label, value, kind]
  if (kind === 'move' && mv) {
    info.push(['Type', TYPES[mv.type] ?? '', 'type']); if (mv.cat) info.push(['Category', mv.cat[0].toUpperCase() + mv.cat.slice(1)]); info.push(['Power', mv.power != null ? String(mv.power) : '-', 'power']);
    if (w?.accuracy != null && !mv.lv) info.push(['Accuracy', w.accuracy + '%']); else if (mv.acc != null) info.push(['Accuracy', mv.acc + '%']);
    for (const e of w?.effect || []) if (e.name) info.push(['Effect', e.name + (e.chance ? ' ' + e.chance + '%' : '')]);
  }
  const top0 = head ? head + 8 : 36, textH = top0 + lines.length * 12 + (info.length ? info.length * 12 + 8 : 0) + 4;
  const H = fixH || 600, c = document.createElement('canvas'); c.width = TW * K; c.height = H * K;
  const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.scale(K, K); const [o, m, i] = PANELS[st.panel];
  if (frameReady(frameAtlas)) { ctx.fillStyle = st.panel === 'cream' ? romFill(frameAtlas) || i : i; ctx.fillRect(0, 0, TW, H); ctx.setTransform(1, 0, 0, 1, 0, 0); drawFrame(ctx, frameAtlas, 0, 0, TW, H, K); }   // ROM msgwin 3 px frame (shared/dsui/frame.js, art audit B1); interior colour stays ours (blue) so the white text keeps its contrast
  else { ctx.fillStyle = o; ctx.fillRect(0, 0, TW, H); ctx.fillStyle = m; ctx.fillRect(1, 1, TW - 2, H - 2); ctx.fillStyle = i; ctx.fillRect(3, 3, TW - 6, H - 6); ctx.setTransform(1, 0, 0, 1, 0, 0); }   // fallback: no msgwin atlas
  const cream = st.panel === 'cream', T = (f, t, x, y, fill, al) => drawRole(ctx, f, fontRole(f), t, x, y, K, { align: al || 'l', fill: fill || (cream ? '#2a2418' : undefined), ...(cream ? { halo: 'rgba(0,0,0,0)' } : {}) });
  const tx = 8; let y = 7;
  if (head) { ctx.fillStyle = mv ? TYPE_COL[mv.type] || '#888' : '#b8902c'; ctx.fillRect(3 * K, 3 * K, (TW - 6) * K, 16 * K); y = 5; T(font, title, 8, y, '#fff'); drawRole(ctx, small, 'body', KIND[kind], TW - 8, y + 3, K, { align: 'r', fill: '#fff' }); y = 26; }
  else { T(small, KIND[kind], tx, y, cream ? '#6a5a3a' : '#9fc0ff'); y += 12; T(font, title, tx, y); y += 16; }
  for (const l of lines) { T(small, l, tx, y); y += 12; }
  const dim = cream ? '#6a5a3a' : '#9fc0ff'; y += 4; const y0 = y, col2 = st.cols === 2, ix0 = strip ? gb.w + 16 : tx, half = Math.ceil(info.length / 2);
  let n = 0, bot = y; for (const [lab, val, k] of info) {
    if (col2) { y = y0 + (n % half) * 12 + 0; } const tx = col2 ? 8 + (n >= half ? 100 : 0) : ix0; n++; bot = Math.max(bot, y + (k === 'type' ? 18 : 12));
    T(small, lab, tx, y, dim);
    if (k === 'type' && art.types[mv.type]) { const t = art.types[mv.type]; if (art.big) ctx.drawImage(t, (tx + 46) * K, (y - 1) * K, t.width * K * 0.7, t.height * K * 0.7); else ctx.drawImage(t, (tx + 46) * K, y * K, t.width * K, t.height * K); y += art.big ? 4 : 0; }
    else T(small, val, tx + 46, y);
    y += 12;
  }
  if (diag) {   // framed cell grid, centred in a frame sized to the cells so none hang over the edge
    const fx = strip ? 8 : TW - gb.w - 6, fy = strip ? y0 - 2 : 4 + head; ctx.fillStyle = '#0c1440'; ctx.fillRect(fx * K, fy * K, gb.w * K, (gb.h + 12) * K);
    grid(ctx, up, d, mv, fx + 5 - gb.x0, fy + 5 - gb.y0); T(small, 'Range', fx + gb.w / 2, fy + gb.h + 1, '#9fc0ff', 'c');
  }
  if (!fixH) return drawTip(r, d, kind, title, body, mv, style, mid, Math.ceil(Math.max(bot, diag ? (strip ? y0 - 2 : 4 + head) + gb.h + 12 : 0)) + 5);   // measure pass drew on a tall canvas; redraw trimmed to the real content
  return c;
}
export function tipArt() { return art; }
export function tipWaza() { return wz; }
export function tipText(kind, id) { return text(kind, id); }
export { setTipTexts };
export function tipLoad(r) { root = r; return load(); }
// ---- lifecycle guard: every open Tip (ROM canvas Tip or plain note) is tied to its anchor and closes whenever the anchor goes away or the screen changes.
let live = null;   // { node, anchor, rect, pinned, last }
const GUARD = [['hashchange', 0], ['popstate', 0], ['visibilitychange', 0], ['blur', 0], ['resize', 0], ['scroll', 1], ['wheel', 1], ['keydown', 1], ['pointerdown', 1]];
let guardFn = null, mo = null, wd = 0, ptr = { x: -1, y: -1 };
const inRect = (r, x, y, p = 2) => x >= r.left - p && x <= r.right + p && y >= r.top - p && y <= r.bottom + p;
const alive = a => !a || (a.isConnected && !a.hidden && !a.closest('[hidden]') && getComputedStyle(a).display !== 'none' && getComputedStyle(a).visibility !== 'hidden');
function arm(node, anchor, rect, pinned) {
  disarm(); live = { node, anchor, rect, pinned, last: performance.now() };
  guardFn = e => {
    if (!live) return;
    if (e.type === 'visibilitychange' && !document.hidden) return;
    if (e.type === 'scroll' && live.node.contains(e.target)) return;
    if (e.type === 'keydown') { if (e.key === 'Escape') { Tip.hide(); if (live == null) e.stopPropagation(); } return; }
    if (e.type === 'pointerdown') { if (!live.node.contains(e.target) && !(live.anchor && live.anchor.contains(e.target))) Tip.hide(); return; }
    Tip.hide();
  };
  for (const [t, c] of GUARD) addEventListener(t, guardFn, c ? { capture: true, passive: true } : undefined);
  document.addEventListener('visibilitychange', guardFn);
  anchor?.addEventListener('focusout', guardFn); anchor?.addEventListener('pointerleave', onLeave); node.addEventListener('pointerleave', onLeave);
  mo = new MutationObserver(() => { if (live && !alive(live.anchor)) Tip.hide(); }); mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
  wd = setInterval(() => {   // watchdog: anchor gone, or (hover Tips) pointer on neither anchor nor tip for 1 s
    if (!live) return; if (!alive(live.anchor) || !node.isConnected) return Tip.hide();
    if (live.pinned) return;
    const ar = live.anchor ? live.anchor.getBoundingClientRect() : live.rect, nr = node.getBoundingClientRect(), on = inRect(ar, ptr.x, ptr.y) || inRect(nr, ptr.x, ptr.y);
    if (on) live.last = performance.now(); else if (performance.now() - live.last > 1000) Tip.hide();
  }, 200);
}
const trackPtr = e => { ptr = { x: e.clientX, y: e.clientY }; };
addEventListener('pointermove', trackPtr, true);   // always: a Tip opened by a delayed hover must know where the pointer already is
function onLeave() { if (live && !live.pinned) Tip.hide(); }
function disarm() {
  if (guardFn) { for (const [t, c] of GUARD) removeEventListener(t, guardFn, c ? { capture: true } : undefined); document.removeEventListener('visibilitychange', guardFn); live?.anchor?.removeEventListener('focusout', guardFn); }
  live?.anchor?.removeEventListener('pointerleave', onLeave); mo?.disconnect(); clearInterval(wd); guardFn = mo = null; wd = 0; live = null;
}
export const Tip = {
  init(o) { if (!this.keyed) this.keyed = addEventListener('keydown', e => { if (e.key === 'Escape' && el && this.pinned) { this.hide(); e.stopImmediatePropagation(); e.preventDefault(); } }, true) || true; root = o.root; getData = o.getData || null; dk = o.docks || null; load(); },
  get open() { return !!el; },
  hide() { el?.remove(); el = null; this.pinned = false; disarm(); document.querySelectorAll('.ds-tip').forEach(n => n.remove()); },
  hideAll() { this.hide(); },   // call on every screen / route change
  /** Plain note Tip (our own [G] wording) on an anchor element; same lifecycle as the ROM Tips. */
  note(anchor /* element or DOMRect */, text, { pin = false } = {}) {
    this.hide(); const n = document.createElement('div'); n.className = 'ds-tip'; n.setAttribute('role', 'tooltip'); n.style.cssText = 'position:fixed;z-index:60;max-width:260px;box-sizing:border-box;padding:7px 10px;color:#fff;background:#1c2c66;border:2px solid #4a6ab8;outline:1px solid #e8eef8;border-radius:3px;box-shadow:0 3px 8px #000a;pointer-events:' + (pin ? 'auto' : 'none'); if (fontsReady()) n.append(txt(text, 'tip', { maxWidth: 240, fill: '#ffffff', halo: '#1c2c66' })); else n.textContent = text; n.style.left = '0px'; n.style.top = '0px'; document.body.append(n);
    const isEl = !!anchor.nodeType, r = isEl ? anchor.getBoundingClientRect() : anchor; n.style.left = Math.max(4, Math.min(innerWidth - n.offsetWidth - 6, r.right - n.offsetWidth)) + 'px'; n.style.top = Math.max(4, r.top - n.offsetHeight - 8) + 'px';
    this.pinned = pin; arm(n, isEl ? anchor : null, r, pin);
  },
  leave() { if (!this.pinned) this.hide(); },   // mouse left the row: close a hover Tip, keep a clicked (pinned) one
  /** opts.pin: true for click / tap (stays until outside click / Esc); false for mouse hover (closes on leave). Placed ABOVE the row so the plate and the unit preview stay visible. */
  async show(kind, id, anchor, { title = '', move = null, pin = true, el: anchorEl = null, style = localStorage.getItem('tip.style') || 'c2' } = {}) {
    await load(); const key = kind + id; if (el && el.dataset.k === key && (this.pinned || !pin)) return; this.hide();
    const c = drawTip(dk, getData?.(), kind, title, text(kind, id), move, STYLES[style] || STYLES.c2, id); if (!c) return;
    el = c; el.className = 'tip'; el.dataset.k = key; el.setAttribute('role', 'tooltip'); this.pinned = pin;
    el.style.cssText = `position:fixed;z-index:60;width:${c.width * 0.75 * Math.max(0.8, Math.min(1.6, innerHeight / 760))}px;image-rendering:pixelated;pointer-events:none;filter:drop-shadow(0 3px 8px #000a)`;
    document.body.appendChild(el);
    const w = el.offsetWidth, h = el.offsetHeight, V = { w: innerWidth, h: innerHeight }, a = anchor || { left: V.w / 2, right: V.w / 2, top: V.h / 2, bottom: V.h / 2 };
    const av = a.avoid || [], top = Math.min(a.top, ...av.map(r => r.top)), right = Math.max(a.right, ...av.map(r => r.right)), bot = Math.max(a.bottom, ...av.map(r => r.bottom));   // keep clear of the plate (and any other rects handed in)
    let x = Math.max(4, Math.min(V.w - w - 4, a.left)), y = top - 8 - h;   // preferred: above everything avoided
    if (y < 4) { x = right + 8; y = Math.max(4, Math.min(V.h - h - 4, a.top + (a.bottom - a.top) / 2 - h / 2)); if (x + w > V.w - 4) { x = Math.max(4, a.left - 8 - w); } }   // no room above: beside
    el.style.left = x + 'px'; el.style.top = y + 'px';
    if (pin) el.style.pointerEvents = 'auto'; el.classList.add('ds-tip'); arm(el, anchorEl, a, pin);
  },
};
/** 'i' chip for HP / Attack / Defense / Speed (stat = 'HP' | 'Attack' | 'Defense' | 'Speed'; value optional, shown in the Tip). Hover opens, click pins; shared lifecycle. Text [G]: labs/shared/tiptext.js. */
export function statText(stat, value) { return (value != null ? stat + ' ' + value + ': ' : stat + ': ') + (STAT_TIPS[stat] || ''); }
export function statChip(stat, value) {
  const i = document.createElement('i'); i.className = 'info'; i.append(infoGlyph()); i.tabIndex = 0; i.setAttribute('aria-label', stat + ' info'); i.dataset.stat = stat;
  const txt = () => statText(stat, value);
  i.onpointerenter = e => { if (e.pointerType === 'mouse') Tip.note(i, txt()); }; i.onclick = e => { e.stopPropagation(); Tip.note(i, txt(), { pin: true }); };
  i.onfocus = () => Tip.note(i, txt());
  return i;
}
