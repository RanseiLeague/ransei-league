// Modal list windows on the L-dock: the Warrior window, the item pick and the Menu, all built on the
// kit's ListWindow (labs/shared/dsui/listwin.js, family). One layer, one open window at a time; `run` resolves with the pick or null (B).
// Layout [C] for the Warrior window and item pick: window origin (21, 110), entry 127 x 24, Y buttons (65, 165) / (96, 165), Back (194, 165) (
// I.6). [G] / [open]: the Menu's own position (the entry table is traced, its window origin is not: 5 entries from y 24 stand in),
// the item entry's label ('Item' [G]: the original's label text reads as a glyph, not text; the original shows the held item's name), the label x, the item pick's title (it belongs in the upper message window), the Y buttons' targets (Info / swap screens of UI-8: no-ops here).
import { Dock } from '../shared/dsui/dock.js';
import { deviceCanvas, kP } from '../shared/dsui/scale.js';
import { DS, KEYS } from '../shared/dsui/button.js';
import { warriorWindow, ListWindow, ENTRY_PITCH } from '../shared/dsui/listwin.js';
import { DsButton } from '../shared/dsui/button.js';
import { drawText } from '../shared/dsui/text.js';
import { formatMsg } from './battlemsg.js';

const MENU = [   // Menu entry bars `lo` 266 page, 271 wrench, 276 running figure, 281 door, 286 save arrow [C]; the labels come from the player's text data [L: 281 / 286 vs Save / Quit]
  { id: 'info', cell: 266, msg: 224 }, { id: 'settings', cell: 271, msg: 225 }, { id: 'run', cell: 276, msg: 226 },
  { id: 'save', cell: 286, msg: 227, enabled: false }, { id: 'quit', cell: 281, msg: 228 },
];
const backBtn = lo => new DsButton(lo, { code: 2, cell: 256, x: 194, y: 165, w: 59, h: 26, mask: DS.B });
const yBtns = lo => [new DsButton(lo, { code: 4, cell: 236, x: 65, y: 165, w: 28, h: 26, mask: DS.Y, mask2: DS.UP | DS.DOWN }), new DsButton(lo, { code: 5, cell: 241, x: 96, y: 165, w: 28, h: 26, mask: DS.Y, mask2: DS.LEFT | DS.RIGHT })];

export class ListLayer {
  constructor({ root, getStage, getDocks, loadAssets }) {
    Object.assign(this, { root, getStage, getDocks, win: null, sig: '', title: null, resolve: null });
    this.host = document.createElement('div'); this.host.className = 'safe-inset'; this.host.style.cssText = 'position:fixed;inset:0;z-index:6;pointer-events:none'; this.host.hidden = true;
    document.body.appendChild(this.host);
    this.dc = deviceCanvas(this.host, () => { this.sig = ''; });
    this.dock = new Dock('L-screen', { x: 0, y: 0, w: 256, h: 192 }, 'br');
    this.ready = loadAssets.then(a => { Object.assign(this, a); this.sig = ''; });
    this.bind();
    const loop = () => { this.tick(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  }
  get open() { return !!this.win; }
  msgText(id, fallback) { const raw = this.getStage?.()?.msg?.text.get(id); return raw ? formatMsg(raw)[0].map(r => r.text).join('') : fallback; }

  /** Open `win` and wait for a pick: resolves {type:'pick', id, entry} | {type:'button', code} | {type:'cancel'}. */
  run(win, title = null) {
    this.win = win; this.title = title; this.host.hidden = false; this.host.style.pointerEvents = 'auto'; this.sig = '';
    return new Promise(res => { this.resolve = r => { this.win = null; this.title = null; this.host.hidden = true; this.host.style.pointerEvents = 'none'; this.sig = ''; this.resolve = null; res(r); }; });
  }
  /** Warrior window. Resolves 0xA (skill), 0xB (item) or null. */
  async warrior({ skillLabel, canSkill, itemLabel = 'Item', canItem = false }) {
    await this.ready;
    const r = await this.run(warriorWindow(this.lo, this.font, { skillLabel, itemLabel, canSkill, canItem, se: this.se }));
    return r.type === 'pick' ? r.id : null;
  }
  /** Item pick: `options` = display names, the held item first (cursor default); the pick prompt is shown in the message window. Resolves the index. */
  async itemPick(options, ask) {
    await this.ready;
    const w = new ListWindow({ atlas: this.lo, font: this.font, x: 21, y: 110, w: 127, cols: 1, rows: options.length, se: this.se,
      entries: options.map((o, i) => ({ id: i, cell: 347, label: o })), buttons: [...yBtns(this.lo), backBtn(this.lo)] });
    w.noCancel = true;
    const raw = this.getStage?.()?.msg?.text.get(0x69), docks = this.getDocks?.();
    docks?.say(raw ? formatMsg(raw) : [[{ text: 'Choose an item to equip.', col: ['#3c3c3c', '#dfd7d7'] }]], { persist: true });   // the prompt goes in the message window
    const r = await this.run(w); docks?.closeMsg();
    return r.type === 'pick' ? r.entry : 0;
  }
  /** Menu (START). Resolves the entry id ('info' | 'settings' | 'run' | 'save' | 'quit') or null. */
  /** debug: [[id, label]] extra Menu entries (debug mode only; the caller passes them). */
  async menu(extra = []) {
    await this.ready;
    const w = new ListWindow({ atlas: this.lo, font: this.font, x: 21, y: 24, w: 127, cols: 1, rows: MENU.length + extra.length, se: this.se,
      entries: [...MENU.map(m => ({ id: m.id, cell: m.cell, label: this.msgText(m.msg, m.id), enabled: m.enabled !== false })), ...extra.map(([id, label]) => ({ id, cell: 276, label, enabled: true }))], buttons: [backBtn(this.lo)] });
    const r = await this.run(w);
    return r.type === 'pick' ? r.id : null;
  }
  se = () => {};   // pick SE 0x0A / move SE 4: no sound path yet

  // ---------- frame loop ----------
  tick() {
    if (!this.win || !this.lo) return;
    const W = this.dc.canvas.width, H = this.dc.canvas.height, sig = [this.win.cursor, this.hover, W, H].join('|');
    if (sig === this.sig) return;
    this.sig = sig; const { ctx, canvas } = this.dc, k = kP(W, H);
    ctx.clearRect(0, 0, W, H);
    this.dock.draw(ctx, W, H, k, c => {
      this.win.draw(c, k);
    });
  }
  toDS(ev) { const c = this.dc.canvas, r = c.getBoundingClientRect(), W = c.width, H = c.height; return this.dock.toDS(W, H, kP(W, H), (ev.clientX - r.left) * W / r.width, (ev.clientY - r.top) * H / r.height); }
  finish(r) { if (r && this.resolve) this.resolve(r); }
  // Y buttons open the Info / swap screens of the original: UI-8, no-ops here. A cancel is ignored by the item pick (the loop only ends on a pick).
  handle(r) { if (!r || r.type === 'button' && r.code !== 2) return; if (r.type === 'button') r = { type: 'cancel' }; if (r.type === 'cancel' && this.win.noCancel) return; this.finish(r); }
  bind() {
    addEventListener('keydown', ev => {
      if (!this.win || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      let m = KEYS[ev.key] || 0; if (ev.key === ' ') m = DS.A; if (!m) { ev.stopImmediatePropagation(); ev.preventDefault(); return; }
      if (ev.key === 'Tab' || ev.key === 'm' || ev.key === 'M') m = this.win.noCancel ? 0 : DS.B;   // START closes the Menu again
      ev.stopImmediatePropagation(); ev.preventDefault(); if (m) this.handle(this.win.press(m, !ev.repeat));
    }, true);
    addEventListener('pointermove', ev => { if (!this.win) return; const [x, y] = this.toDS(ev); this.win.point(x, y, false); this.hover = Math.round(x) + ',' + Math.round(y); this.sig = ''; }, true);
    addEventListener('pointerdown', ev => { if (this.win) { ev.stopPropagation(); ev.preventDefault(); } }, true);
    addEventListener('pointerup', ev => { if (!this.win || ev.button !== 0) return; ev.stopPropagation(); const [x, y] = this.toDS(ev); this.handle(this.win.point(x, y, true)); }, true);
    addEventListener('contextmenu', ev => { if (!this.win) return; ev.stopPropagation(); ev.preventDefault(); this.handle({ type: 'cancel' }); }, true);
  }
}
