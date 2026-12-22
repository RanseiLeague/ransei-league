// LEVELS battle command surface (design choice, not ROM; variant V2, user pick 2026-11-15): the bottom-left info panel (C2 / C4, docks.js) is where the unit is commanded.
//  * Click a move slot = select that attack (gold look, Tip on hover as before), then click the target / direction on the board (the engine's aiming, hud.menuMode 'target').
//    A greyed slot opens the attack card (moveui.js attackCard) above the panel with Use greyed + the reason; right-click / long-press on any slot opens the card too (Re-order is card-only).
//    A self move (stat raise) latches on the first click and is used by a second click on the same slot (a slot click alone never fires a move).
//  * V2 column right of the 2x2 slots: Wait, Skill, Item, Back (52 x 15 DS px, pitch 17; the hit box is the whole pitch). Skill: 'Skill' / 'Used' / 'Skill N' (turns left) / greyed 'Skill' when the warlord has none;
//    opens the existing skill card (skillcard.js, Use / Cancel). Item: the unit's held item through the same card. Wait = the engine's wait action. Back = the lower dock's one-step-out (aiming > card > undo / deselect).
//  * Keys: 1-4 slots (display order), Q Wait, E Skill, R Item; X (the DS key, lowerdock) still opens Skill / Item; Esc / Backspace / right-click = Back.
//  * Labels centred by the measured glyph box (btnlabel.js); window.__btnAudit() measures them at 1x..4x.
// Frames are the blank cmn cells 42 normal / 43 hover / 44 disabled / 45 pressed or latched, stretched with drawFrame (no DS letter is cropped); labels are the ROM small font.
import { drawFrame } from './skillcard.js';
import { drawBtnLabel, btnAudit, faceRect } from './btnlabel.js';
import { moveArt } from './moveui.js';
import { kP } from '../shared/dsui/scale.js';
import { UI } from '../shared/uiprofile.js';
import { hitMin, nearestSloppy } from '../shared/hit.js';   // mobile profile: the column is drawn as big lower-dock buttons instead (lowerdock.js CMD_IDS)

const GOLD = '#ffd23c', GREY = '#b0b0b0';
export const BTN = { w: 52, h: 15, pitch: 17 };
export const COL_X = { c2: 290, c4: 241 };   // button column x relative to the plate origin
const slotRect = (c4, i) => c4 ? [149, 4 + 14 * i, 82, 13] : [149 + (i % 2) * 64, 5 + Math.floor(i / 2) * 26, 62, 24];

export class CmdPanel {
  constructor(docks) {
    Object.assign(this, { docks, hover: null, down: null, latched: null, longT: 0 });
    this.bind();
    if (typeof window !== 'undefined') window.__btnAudit = (scales = [1, 2, 3, 4]) => this.audit(scales);
  }
  get g() { return this.docks.getGame(); }
  get hud() { return this.docks.getStage?.()?.hud; }
  get ui() { return this.docks.getUi(); }
  /** The unit being commanded (levels, your turn, nothing animating) or null. */
  unit() {
    const g = this.g, h = this.hud; if (h && !h.panelRect) h.panelRect = () => this.docks.panelRect();   // the HUD places the attack card above the panel
    if (h && !h.panelState) h.panelState = () => ({ hover: this.docks.hoverSlot ?? null, unit: this.docks.plateUnit ?? null, cmdUnit: this.unit(), latched: this.latched, cmd: this, pin: this.docks.pinSlot ?? null, btnHover: this.hover, ui: this.ui });
    if (g && this.lastSel !== g.sel) { this.lastSel = g.sel; this.latched = null; }
    this.syncSelfCell(g);
    if (!g?.levels || !g.S || g.dead || g.sel == null || g.busy || g.S.over || !g.isHuman(g.S.side)) return null;
    return g.S.units.find(x => x.id === g.sel) || null;
  }
  get c4() { return this.docks.c4(); }
  /** Button definitions for unit u: [{ id, label, en, latched }] in column order. */
  items(u) {
    const ui = this.ui, ss = ui.skillState(u), is = ui.itemState(u), run = (ui.skillBadges?.(u) ?? []).reduce((m, b) => Math.max(m, b.turns), 0), sc = ui.skillCard;
    const used = ss.show && /^already/.test(ss.reason || '');
    const skill = !ss.show ? 'Skill' : ss.ok ? 'Skill' : run > 0 ? 'Skill ' + run : used ? 'Used' : 'Skill';
    return [
      { id: 'wait', label: 'Wait', en: true },
      { id: 'skill', label: skill, en: !!ss.show && ss.ok, latched: !!sc?.open && sc.kind !== 'item', reason: !ss.show ? 'No warrior skill' : ss.reason },
      { id: 'item', label: 'Item', en: !!is.show && is.ok, latched: !!sc?.open && sc.kind === 'item', reason: !is.show ? 'No item' : is.reason },
      { id: 'back', label: 'Back', en: true },
    ];
  }
  /** Rect of the column in plate DS px. */
  colX() { return this.c4 ? COL_X.c4 : COL_X.c2; }
  btnRect(i) { return [this.colX(), -1 + i * BTN.pitch, BTN.w, BTN.h]; }

  // ---------- drawing (called by docks.plate with the plate origin) ----------
  draw(ctx, k, u, ox, oy) {
    const A = this.docks, cmn = A.mw, small = A.small; if (!cmn || !small) return;
    if (UI.mobile) return;
    const items = this.items(u), x0 = ox + this.colX();
    ctx.fillStyle = '#4a6ab8'; ctx.fillRect((x0 - 4) * k, (oy - 3) * k, (BTN.w + 8) * k, (4 * BTN.pitch + 5) * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect((x0 - 3) * k, (oy - 2) * k, (BTN.w + 6) * k, (4 * BTN.pitch + 3) * k);
    items.forEach((it, i) => {
      const [bx, by, w, h] = this.btnRect(i), hot = it.en && this.hover === it.id, down = it.en && this.down === it.id, cell = !it.en ? 44 : (down || it.latched) ? 45 : hot ? 43 : 42, x = ox + bx, y = oy + by;
      drawFrame(ctx, cmn, cell, x, y, w, h, k);
      if (it.latched) { ctx.save(); ctx.strokeStyle = GOLD; ctx.lineWidth = k; ctx.strokeRect((x + 0.5) * k, (y + 0.5) * k, (w - 1) * k, (h - 1) * k); ctx.restore(); }
      const [fx, fy, fw, fh] = faceRect(cmn, cell, w, h, drawFrame);   // centre on the solid blue face (not the frame bbox: the shadow rows pulled the text 1 px low)
      drawBtnLabel(ctx, small, it.label, [x + fx, y + fy, fw, fh], k, { fill: !it.en ? GREY : it.latched ? GOLD : undefined });
    });
  }
  /** Runtime audit of every label state at the given scales (see btnlabel.js). */
  audit(scales) {
    const A = this.docks; if (!A.mw || !A.small) return { error: 'assets not loaded' };
    const labels = ['Wait', 'Skill', 'Item', 'Back', 'Used', 'Skill 1', 'Skill 2', 'Skill 3'], specs = [];
    for (const label of labels) for (const cell of [42, 43, 44, 45]) specs.push({ id: label + '/' + cell, label, w: BTN.w, h: BTN.h, cell });
    const r = btnAudit(A.small, A.mw, specs, scales, drawFrame); return { checked: r.rows.length, bad: r.bad };
  }

  // ---------- pointer ----------
  /** [dx, dy] of the pointer in plate DS px, or null when the plate is not slid in. */
  pointer(ev) {
    const A = this.docks; if (A.host.hidden || A.plateY !== 120) return null;
    const c = A.dc.canvas, r = c.getBoundingClientRect(), W = c.width, H = c.height, [x, y] = A.docks.plate.toDS(W, H, kP(W, H), (ev.clientX - r.left) * W / r.width, (ev.clientY - r.top) * H / r.height);
    return [x - 9, y - 120];   // PLATE_X, PLATE_Y
  }
  /** What is under the pointer: { kind: 'btn', id } | { kind: 'slot', i } | null. */
  hit(ev) {
    const u = this.unit(); if (!u) return null; const p = this.pointer(ev); if (!p) return null; const [x, y] = p;
    const items = this.items(u), bx = this.colX();
    if (!UI.mobile && x >= bx && x < bx + BTN.w) for (let i = 0; i < items.length; i++) { const top = -1 + i * BTN.pitch; if (y >= top - 1 && y < top + BTN.pitch - 1) return { kind: 'btn', id: items[i].id }; }
    if (this.docks.plateUnit?.id === u.id) {
      for (let i = 0; i < 4; i++) { const [sx, sy, sw, sh] = slotRect(this.c4, i); if (x >= sx && x < sx + sw && y >= sy && y < sy + sh) return { kind: 'slot', i }; }
      // touch / pen (hit.js): the slots are 24 DS px (about 26 screen px) tall, so a finger that lands just outside the art (the gaps, the panel rim, above the top row) still picks the nearest slot; mouse pointers never get this
      const cv = this.docks.dc.canvas, i = nearestSloppy([0, 1, 2, 3].map(j => { const [sx, sy, sw, sh] = slotRect(this.c4, j); return { id: j, x: sx, y: sy, w: sw, h: sh }; }), x, y, kP(cv.width, cv.height), window.devicePixelRatio || 1, hitMin());
      if (i != null) return { kind: 'slot', i };
    }
    return null;
  }
  bind() {
    const key = h => h ? h.kind + (h.id ?? h.i) : null;
    addEventListener('pointermove', ev => { const h = this.hit(ev), id = h?.kind === 'btn' ? h.id : null; if (id !== this.hover) { this.hover = id; this.docks.invalidate(); } }, true);
    addEventListener('pointerdown', ev => {
      const h = this.hit(ev); clearTimeout(this.longT);
      if (!h) return; if (ev.button !== 0) { ev.stopImmediatePropagation(); return; }   // a right press on the panel must not reach the board (it would deselect); its contextmenu opens the card
      this.downHit = key(h); if (h.kind === 'btn') { this.down = h.id; this.docks.invalidate(); }
      if (h.kind === 'slot' && ev.pointerType !== 'mouse') this.longT = setTimeout(() => { this.downHit = null; this.openCard(h.i); }, 520);   // touch: long-press = the card (right-click on a mouse)
      ev.stopImmediatePropagation(); ev.preventDefault();
    }, true);
    addEventListener('pointerup', ev => {
      clearTimeout(this.longT); const d = this.downHit, was = this.down; this.downHit = null; this.down = null; if (was) this.docks.invalidate();
      if (ev.button !== 0) { if (this.hit(ev)) ev.stopImmediatePropagation(); return; } if (!d) return; const h = this.hit(ev); if (!h || key(h) !== d) { ev.stopImmediatePropagation(); return; }
      ev.stopImmediatePropagation(); if (h.kind === 'btn') this.press(h.id); else this.slot(h.i);
    }, true);
    addEventListener('click', ev => { if (this.hit(ev)) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
    addEventListener('contextmenu', ev => { const h = this.hit(ev); if (h?.kind === 'slot') { ev.stopImmediatePropagation(); ev.preventDefault(); this.openCard(h.i); } }, true);   // before the lower dock's right-click = Back
  }

  // ---------- actions ----------
  press(id) {
    const g = this.g, u = this.unit(), ui = this.ui; if (!u) return; const it = this.items(u).find(x => x.id === id); if (!it) return;
    if (id === 'back') return this.back();
    if (id === 'wait') { this.clear(); return void g.act({ type: 'wait', unit: u.id }); }
    if (id === 'skill') { if (ui.skillState(u).show) { this.clear(); ui.skillCard?.show(u); } return; }
    if (id === 'item') { if (ui.itemState(u).show) { this.clear(); ui.skillCard?.show(u, 'item'); } }
  }
  /** A latched self move (Substitute, Protect, a stat boost...) shows the user's own cell as a yellow, selectable square; clicking it casts the move like the second click on the slot. */
  syncSelfCell(g) {
    const u = g?.S && this.latched != null && !g.busy && g.sel != null ? g.S.units.find(x => x.id === g.sel) : null, key = u ? u.x + ',' + u.y : '';
    if (key === this._selfCell) return; this._selfCell = key;
    g?.stage?.setMarks('selfCast', u ? [{ x: u.x, y: u.y }] : [], 0xffd400, 0.7, 0.08);
  }
  /** Use the latched self move now (second click on its slot, or a click on the user's own cell). */
  castLatched(u) {
    const g = this.g, hud = this.hud, slot = this.latched; if (slot == null || !u) return false;
    this.latched = null; this.syncSelfCell(g); hud.menuMode = 'main'; g.moveSlot = null; this.docks.invalidate();
    g.act({ type: 'attack', unit: u.id, dir: u.dir, moveSlot: slot }); return true;
  }
  back() { this.ui.lower?.doBack?.(); this.docks.invalidate(); }
  clear() {   // leave any aiming / card / latch before another command
    const g = this.g, hud = this.hud; this.latched = null; if (!hud) return;
    if (hud.menuMode === 'target') { g.moveSlot = null; g.refreshSelection(); g.setHot(null); }
    hud.menuMode = 'main'; hud.moveUi?.hide(); hud.menuKey = ''; this.docks.invalidate();
  }
  /** Slot click (display index i). */
  slot(i) {
    const g = this.g, u = this.unit(), hud = this.hud, mu = hud?.moveUi; if (!u || !mu) return;
    const s = mu.slots(g, u)[i]; if (!s || s.id == null) return;
    if (mu.mode === 'reorder' && hud.menuMode === 'slots') {   // Re-order from the card: pick the slot to swap with (immediate swap, no animation in the panel)
      if (i === mu.src) { mu.mode = 'slots'; mu.src = null; } else { mu.swap(g, u, mu.src, i); hud.menuMode = 'main'; mu.hide(); }
      mu.key = ''; this.docks.invalidate(); return;
    }
    if (!s.ok) { if (mu.card === i && hud.menuMode === 'slots') return this.back(); return this.openCard(i); }
    if (g.moveSlot === s.slot && hud.menuMode === 'target') return this.back();   // the aimed slot again = cancel the selection
    if (s.info?.self) {   // a self move has nothing to aim: the first click latches it, the second uses it
      if (this.latched === s.slot) return void this.castLatched(u);
      this.clear(); this.latched = s.slot; this.docks.invalidate(); return;
    }
    this.latched = null; mu.mode = 'slots'; mu.card = null; mu.use(g, u, i); this.docks.invalidate();
  }
  openCard(i) {
    const g = this.g, u = this.unit(), hud = this.hud, mu = hud?.moveUi; if (!u || !mu) return; const s = mu.slots(g, u)[i]; if (!s || s.id == null) return;
    if (hud.menuMode === 'target') { g.moveSlot = null; g.refreshSelection(); g.setHot(null); }
    this.latched = null; hud.menuMode = 'slots'; mu.mode = 'slots'; mu.src = null; mu.card = i; mu.key = ''; hud.menuKey = ''; this.docks.invalidate();
  }
  /** Keys while a unit is commanded: 1-4 slots, Q Wait, E Skill, R Item. True when used. */
  keyDown(k) {
    const u = this.unit(); if (!u || this.docks.getInfo?.()?.open) return false;
    const n = '1234'.indexOf(k); if (n >= 0) { this.slot(n); return true; }
    const id = { q: 'wait', e: 'skill', r: 'item' }[k.toLowerCase()]; if (!id) return false; this.press(id); return true;
  }
  /** Which slot (display index) is the selected one: the aimed slot, or the latched self move. null = none. */
  selectedCore() { const g = this.g; return g.moveSlot ?? this.latched ?? null; }
}
