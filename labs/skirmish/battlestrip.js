// Battle control strip: a small fixed column of DS buttons stacked above the lower dock's End Turn button (battle speed, Auto).
// It replaces the floating draggable battle menu (fmenu.js, commit ffa6202). Lab UI, but built only from ROM art and the ROM font:
//  - button frame = the blank `cmn` cells 42..45, the same cells the End Turn Yes / No buttons use (lowerdock.js; cell buttons, kit: shared/dsui/button.js STATE):
//    42 normal, 43 selected (yellow frame; hover), 44 disabled, 45 selected + pressed (56 x 25, origin -1). No letter is cropped out of any button image.
//  - label = the ROM 'font' through shared/dsui/text.js drawText, centred exactly like the Yes / No labels (x + 27, y + 3, box x + 2 .. x + 52).
//  - states: hover = 43, pressed (pointer down) = 45, ON (latched: x2 / x4, Auto) = 45 with a yellow label, disabled (a Menu entry that cannot run) = 44.
// Scale: the cells exist at one size (55 x 24 DS px), so the strip is drawn at the dock scale kP (a whole factor, never smoothed): the same pixel size as the lower dock's Menu button (27 px tall). Anchoring below the minimap rect (docks.js U-map) and the half scale are lab choices, not ROM layout [G].
import { safeSetCapture } from '../shared/safecapture.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole } from '../shared/text.js';
import { kP } from '../shared/dsui/scale.js';

const CELL = { normal: 42, hover: 43, disabled: 44, pressed: 45 }, BW = 55, BH = 24, ROW = 26;   // buttons are stacked; the pressed cell is 56 x 25 at origin -1, so they sit 26 apart
const ON_FILL = '#ffe070';   // label of a latched button: the lab's existing "on" gold (#ffd86a family), same ROM font + halo
/** ONE look for every latched toggle (Auto here, Orbit in the lower dock): cell 45 + gold label while on, 45 while pressed, 43 on hover, else 42. No extra rim. */
export const toggleLook = ({ on, hot, prs }) => ({ cell: on || prs ? CELL.pressed : hot ? CELL.hover : CELL.normal, fill: on ? ON_FILL : undefined });
/** Label of a toggle: 'Auto' / 'Orbit' when off, 'AUTO' / 'ORBIT' when on. */
export const toggleLabel = (text, on) => (on ? text.toUpperCase() : text);

export const BattleStrip = {
  root: null, getDocks: null, controls: [], hover: null, down: null, canvas: null, assets: null, sig: '',
  /** Wire once (main.js): root = data root, getDocks = () => UpperDocks, getLower = () => LowerDock. */
  init({ root, getDocks, getLower }) {
    if (this.canvas || typeof document === 'undefined') return;
    Object.assign(this, { root, getDocks, getLower });
    const c = this.canvas = document.createElement('canvas'); c.id = 'battlestrip';
    c.style.cssText = 'position:fixed;z-index:3;image-rendering:pixelated;display:none;touch-action:none;cursor:pointer'; document.body.append(c);
    Promise.all([loadAtlas(root, 'cmn'), loadGameFont(root, 'font')]).then(([cmn, font]) => { this.assets = { cmn, font }; this.sig = ''; });
    c.addEventListener('pointermove', e => this.point(e, id => { if (id !== this.hover) { this.hover = id; this.sig = ''; } }));
    c.addEventListener('pointerleave', () => { this.hover = this.down = null; this.sig = ''; });
    c.addEventListener('pointerdown', e => { if (e.button !== 0) return; this.point(e, id => { this.down = id; this.sig = ''; }); safeSetCapture(c, e.pointerId); e.stopPropagation(); });
    c.addEventListener('pointerup', e => { const d = this.down; this.down = null; this.sig = ''; this.point(e, id => { if (id && id === d) this.click(id); }); });
    const loop = () => { this.tick(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  },
  /** Register a control: { id, order, label: () => string, on: () => bool, hidden: () => bool, title, click }. Replaces one with the same id. */
  add(def) { this.remove(def.id); this.controls.push(def); this.controls.sort((a, b) => (a.order ?? 9) - (b.order ?? 9)); this.sig = ''; },
  remove(id) { this.controls = this.controls.filter(x => x.id !== id); this.sig = ''; },
  invalidate() { this.sig = ''; },

  /** Visible buttons, left to right: the controls, then Menu. */
  items() {
    const L = this.controls.filter(c => !c.hidden?.()).map(c => ({ id: c.id, label: c.label(), on: !!c.on?.(), title: c.title, click: c.click }));
    return L;
  },
  /** Hit test: which button id (strip or open menu column) is under the pointer. */
  point(e, fn) {
    const r = this.canvas.getBoundingClientRect(), s = this.canvas.width / r.width, x = (e.clientX - r.left) * s / this.ks, y = (e.clientY - r.top) * s / this.ks;
    fn(this.rects.find(q => x >= q.x && x < q.x + BW && y >= q.y && y < q.y + BH)?.id ?? null);
  },
  click(id) {
    const q = this.rects.find(r => r.id === id); if (!q) return;
    this.items().find(i => i.id === id)?.click?.(); this.sig = '';
  },
  /** Test / keyboard hook: click a control or menu entry by id or label. */
  press(id) { const q = this.rects?.find(r => r.id === id || r.label === id); if (q) this.click(q.id); return !!q; },

  tick() {
    const d = this.getDocks?.(), c = this.canvas; if (!c) return;
    const on = !!d && !d.host.hidden && !!d.getGame?.()?.S && !!this.assets;
    if (!on) { if (c.style.display !== 'none') c.style.display = 'none'; return; }
    const dc = d.dc.canvas, W = dc.width, H = dc.height, k = kP(W, H), ks = k, dpr = W / (dc.getBoundingClientRect().width || W);
    const items = this.items(), sig = [W, H, this.hover, this.down, items.map(i => i.label + i.on).join()].join('|');
    if (sig === this.sig && c.style.display !== 'none') return; this.sig = sig;
    // layout in strip DS px: one column (controls); rects in canvas DS px
    this.ks = ks; const n = items.length;
    this.rects = items.map((it, i) => ({ id: it.id, label: it.label, x: 1, y: 1 + (n - 1 - i) * ROW }));   // x1 at the bottom (next to End Turn), Auto, Run on top
    const w = 2 + BW, h = (Math.max(n, 1) - 1) * ROW + BH + 2;
    c.width = w * ks; c.height = h * ks; c.style.width = c.width / dpr + 'px'; c.style.height = c.height / dpr + 'px';
    // anchor: right edge of the minimap, 2 dock px below it (docks.js U-map: origin() already includes the dock margin and stacking offset)
    const [ox, oy] = this.getLower().dock.origin(W, H, k), L = this.getLower().layout, right = ox + (L.buttons.end.x + 75 + L.strip.dx) * k, bottom = oy + (L.buttons.end.y - 1 + L.strip.dy) * k;   // follows the End Turn place of the dock layout (docklayout.js) plus the strip offset (default x 254, y 164).
    // a column stacked above End Turn (lower dock cell `lo` 261: x 179..253, y 165, 74 x 21): button right edge 253 (canvas pad 1), button bottom 163 = a 2 DS px gap, the same as between the stacked buttons
    c.style.left = (right - w * ks) / dpr + 'px'; c.style.top = (bottom - h * ks) / dpr + 'px'; c.style.display = items.length ? '' : 'none';
    const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, c.width, c.height);
    const { cmn, font } = this.assets;
    for (const q of this.rects) {
      const it = items.find(i => i.id === q.id), on = it ? it.on : false, hot = this.hover === q.id, prs = this.down === q.id && hot;
      const look = toggleLook({ on, hot, prs });
      cmn.draw(ctx, look.cell, q.x, q.y, ks);
      drawRole(ctx, font, 'button', q.label, q.x + 27, q.y + 3, ks, { align: 'c', ...(look.fill ? { fill: look.fill } : {}), box: [q.x + 2, q.x + 52, q.y + 3, q.y + 20] });
    }
    c.title = this.hover ? (items.find(i => i.id === this.hover)?.title || '') : '';
  },
};
