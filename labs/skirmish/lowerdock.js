// Skirmish lower dock: the DS touch screen's button row (L-dock), drawn from the ROM `lo` atlas with the DS UI kit at whole
// device pixels, anchored bottom right, plus the End Turn Yes / No dialog and the input map of
// Button table [C] = the constructor calls,:
//   code 2 Menu `lo` 246 (3, 165) 60x27, key START; code 4 Y magnifier 236 (65, 165) 28x26; code 5 Y swap 241 (96, 165) 28x26 (both Y, plus Up / Down and
//   Left / Right as mask2); code 1 Warrior 337 (126, 158) 60x24, key X; code 3 End Turn 261 (179, 165) 60x24, key X; code 0 Back 256 (194, 165) 60x26, key B.
// Which buttons show is decided by the button-state function and the state machine around
// (visible flag = object +0x30 bit 2) [C]:
//   no unit selected: Menu, End Turn, Y, Y; unit selected (before it moves): Back, Warrior, Y, Y; after it moved (command column): Back, Y, Y.
// A button hidden by the block flags 0x28 (Menu), 0x27 (End Turn), 0x21 (Warrior), 0x26 (code 8) is a tutorial rule, not used here. Only the human's turn shows them
// (gate [L]). Buttons slide up from below on show (offsets 28, 21, 15, 10, 6, 3, 1, 0, one step per frame [L]) and down on hide
// (1, 3, 6, 10, 15, 21, 28, 36 [C]:).
// [G] / [open]: the Warrior button is drawn greyed when the unit's skill cannot be used and hidden for a unit without one; the Yes / No dialog layout and art
// (the question's text is in the upper message window (UI-5); the `cmn` 20 panel behind Yes / No and the 42.. buttons are [G]; labels are the ASCII strings);
// Menu opens the UI-4 window (not built: logs a line); Y buttons turn / zoom the camera (stage.rotateView / zoomToggle, [E] for the turn).
import { Tip } from './tip.js';
import { debugOn } from '../shared/debugmode.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole } from '../shared/text.js';
import { Dock } from '../shared/dsui/dock.js';
import { deviceCanvas, kP } from '../shared/dsui/scale.js';
import { hitMin, nearestSloppy, slopDS } from '../shared/hit.js';
import { DsButton, DS } from '../shared/dsui/button.js';
import { formatMsg } from './battlemsg.js';
import { ListLayer } from './listlayer.js';
import { drawFrame } from './skillcard.js';
import { drawBtnLabel, faceRect } from './btnlabel.js';
import { BattleStrip, toggleLook, toggleLabel } from './battlestrip.js';
import { DEFAULT_LAYOUT, normalizeLayout as normalizeDesktop, mobileLayout, loadLayout, wantedIds, SIZES } from './docklayout.js';
import { UI } from '../shared/uiprofile.js';
const normalizeLayout = L => (UI.mobile ? mobileLayout(L) : normalizeDesktop(L));   // mobile profile: more room between the buttons (docklayout.js mobileLayout)

const SLIDE_IN = [28, 21, 15, 10, 6, 3, 1, 0], SLIDE_OUT = [1, 3, 6, 10, 15, 21, 28, 36];
const FRAME_MS = 1000 / 60;
const ROW = [   // order = draw order; code = the game's button code
  // Orbit toggle [G, user decision 2026-11-28; no ROM counterpart]: a blank cmn frame with the ROM-font label, looking exactly like the Auto chip (battlestrip.js toggleLook / toggleLabel). A plain drag pans; while this is on it orbits.
  // Positions below are the ROM ones; the live positions come from the dock layout (docklayout.js, data/design/dock_layout.json), applied in applyLayout().
  { id: 'orbit', code: 6, cell: 42, x: 65, y: 165, w: 44, h: 24, mask: 0, single: true },
  { id: 'menu', code: 2, cell: 246, x: 3, y: 165, w: 59, h: 27, mask: DS.START },
  { id: 'ymag', code: 4, cell: 236, x: 65, y: 165, w: 28, h: 26, mask: DS.Y, single: true },
  { id: 'yswap', code: 5, cell: 241, x: 96, y: 165, w: 28, h: 26, mask: DS.Y, single: true },
  { id: 'warrior', code: 1, cell: 337, x: 126, y: 158, w: 60, h: 24, mask: DS.X },
  { id: 'end', code: 3, cell: 261, x: 179, y: 165, w: 60, h: 24, mask: DS.X },
  { id: 'back', code: 0, cell: 256, x: 194, y: 165, w: 60, h: 26, mask: DS.B },
  // MOBILE PROFILE command buttons (design choice, not ROM; labs/shared/uiprofile.js): in a Levels battle the info panel's Wait / Skill / Item / Back column is 15 DS px tall (about 16 screen px on a phone), too small for a thumb.
  // With the mobile profile the same four commands (cmdpanel.js items / press) are drawn here as big dock buttons, 59 x 27 DS px with 8 DS px between them, in the free right half of the dock row; the panel column is hidden then. Blank cmn frame + ROM-font label, like Orbit.
  { id: 'cskill', code: 7, cell: 42, x: 127, y: 130, w: 59, h: 27, mask: 0, single: true }, { id: 'citem', code: 8, cell: 42, x: 194, y: 130, w: 59, h: 27, mask: 0, single: true },
  { id: 'cconfirm', code: 11, cell: 42, x: 127, y: 165, w: 59, h: 27, mask: 0, single: true },
  { id: 'cwait', code: 9, cell: 42, x: 127, y: 165, w: 59, h: 27, mask: 0, single: true }, { id: 'cback', code: 10, cell: 42, x: 194, y: 165, w: 59, h: 27, mask: 0, single: true },
];
const CMD_IDS = ['cskill', 'citem', 'cwait', 'cback', 'cconfirm'];   // cconfirm replaces Wait while a direction is being chosen (mobile: a tap on an arrow only selects, Confirm attacks)
// Yes / No question panel by line count 1 / 2 / 3 [C window]: panel (0, y) of height h, text x 16, Yes (56, y) / No (139, y).
// The panel art (cmn 20 stretched to h), the line pitch 14, the text y offset 8 and Yes / No cells cmn 42.. are [OBS] / [G]; the line count is the formatted line breaks (no wrap).
const DLG_ROWS = [{ py: 66, h: 53, by: 91 }, { py: 58, h: 72, by: 102 }, { py: 50, h: 92, by: 114 }];
const dlgRow = cf => DLG_ROWS[Math.min(3, Math.max(1, cf.lines.length)) - 1];
const DLG = { panel: 20, yes: 56, no: 139 };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };

export class LowerDock {
  constructor({ root, getGame, getUi, getStage, getDocks }, opts = {}) {
    Object.assign(this, { root, getGame, getUi, getStage, getDocks });
    this.host = document.createElement('div'); this.host.id = 'lowerdock'; this.host.style.cssText = 'position:fixed;inset:0;z-index:3;pointer-events:none';
    document.body.appendChild(this.host);
    this.dc = deviceCanvas(this.host, () => { this.sig = ''; });
    this.dock = new Dock('L-dock', { x: 0, y: 40, w: 256, h: 152 }, 'br');
    this.anim = new Map(ROW.map(b => [b.id, { vis: false, f: 99, dir: 0 }]));
    this.hover = null; this.down = null; this.yHeld = false; this.confirm = null; this.sig = ''; this.t = 0; this.visible = false;
    const assets = Promise.all([loadAtlas(root, 'lo'), loadAtlas(root, 'cmn'), loadGameFont(root, 'font')]).then(([lo, cmn, font]) => ({ lo, cmn, font }));
    assets.then(a => { Object.assign(this, a); this.sig = ''; });
    this.layer = new ListLayer({ root, getStage, getDocks, loadAssets: assets });   // Warrior window, item pick, Menu (UI-4)
    this.buttons = ROW.map(r => new DsButton(null, { code: r.code, cell: r.cell, x: r.x, y: r.y, w: r.w, h: r.h, mask: r.mask }));
    this.buttons.forEach((b, i) => { b.id = ROW[i].id; b.single = !!ROW[i].single; });
    this.layout = normalizeLayout(null); this.applyLayout();
    if (!opts.noLayoutFile) loadLayout(new URL('../../data/design/dock_layout.json', import.meta.url)).then(L => this.setLayout(L));
    this.bindInput();
    const loop = now => { this.tick(now); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  /** Dock layout (docklayout.js): buttons take the layout's x / y; the old ROM-position row stays the fallback for ids the layout lacks. */
  applyLayout() { for (const b of this.buttons) { const p = this.layout.buttons[b.id]; if (p) { b.x = p.x; b.y = p.y; } } }
  setLayout(L) { this.layout = normalizeLayout(L); this.applyLayout(); this.sig = ''; BattleStrip.invalidate(); }
  show(on) { this.visible = on; this.host.hidden = !on; this.sig = ''; }
  invalidate() { this.sig = ''; }
  get confirmOpen() { return !!this.confirm; }

  // ---------- which buttons are shown (see the header) ----------
  /** null (hidden) | 'free' | 'sel' | 'cmd'. */
  mode() {
    const g = this.getGame(); if (!g?.S || g.dead || this.confirm || this.layer.open) return null;   // a list window replaces the row (its own Y / Back buttons sit at the same places)
    if (g.S.over) return null;
    if (g.auto?.on) return 'cam';   // Auto battle plays the player's side: only the camera buttons stay (Zoom, Rotate, Orbit); no unit command is possible
    if (g.busy || !g.isHuman(g.S.side)) return null;
    if (g.sel == null) return g.insp != null ? 'sel' : 'free';
    const u = g.S.units.find(x => x.id === g.sel);
    return u && u.hasMoved ? 'cmd' : 'sel';
  }
  wanted() {
    const m = this.mode(), g = this.getGame(), ui = this.getUi(); let warrior = false;
    if (m === 'sel' && !g.levels) { const u = g.S.units.find(x => x.id === g.sel), ss = u && ui?.skillState(u), is = u && ui?.itemState(u); warrior = !!(ss?.show || is?.show); }
    const on = wantedIds({ mode: m, levels: !!g.levels, warrior, layout: this.layout });
    if (UI.mobile && g.levels && (m === 'sel' || m === 'cmd') && this.cmdUnit()) {   // mobile: the info panel's command column as dock buttons; while aiming only Confirm + Back
      if (this.aiming()) { on.add('cconfirm'); on.add('cback'); } else for (const id of ['cskill', 'citem', 'cwait', 'cback']) on.add(id);
    }
    return on;   // LEVELS: Back and Warrior moved into the info panel (cmdpanel.js); only the camera / view buttons stay
  }
  /** The unit the info panel is commanding (cmdpanel.js), or null. Mobile profile command buttons follow it. */
  cmdUnit() { return this.getDocks?.()?.cmd?.unit?.() || null; }
  /** A direction is being chosen (hud.menuMode 'target', dirarrows.js). */
  aiming() { return this.getStage?.()?.hud?.menuMode === 'target'; }
  cmdItem(id) {
    if (id === 'cconfirm') return this.cmdUnit() ? { label: 'Confirm', en: !!this.getGame()?.hotOpt } : null; const u = this.cmdUnit(), cmd = this.getDocks?.()?.cmd; return u && cmd ? cmd.items(u).find(x => 'c' + x.id === id) : null; }
  drawCmd(c, k, b, off, hot) {
    const it = this.cmdItem(b.id); if (!it) return;
    const cell = !it.en ? 44 : (this.down === b.id && hot) || it.latched ? 45 : hot ? 43 : 42, x = b.x, y = b.y + off;
    drawFrame(c, this.cmn, cell, x, y, b.w, b.h, k);
    if (it.latched) { c.save(); c.strokeStyle = '#ffd23c'; c.lineWidth = k; c.strokeRect((x + 0.5) * k, (y + 0.5) * k, (b.w - 1) * k, (b.h - 1) * k); c.restore(); }
    const [fx, fy, fw, fh] = faceRect(this.cmn, cell, b.w, b.h, drawFrame);
    drawBtnLabel(c, this.font, it.label, [x + fx, y + fy, fw, fh], k, { fill: !it.en ? '#b0b0b0' : it.latched ? '#ffd23c' : undefined });
  }
  warriorOk() { const g = this.getGame(), u = g?.sel != null && g.S.units.find(x => x.id === g.sel), ss = u && this.getUi()?.skillState(u); return !!ss?.ok; }

  // ---------- frame loop ----------
  tick(now) {
    if (!this.visible || !this.lo || !this.cmn || !this.font) return;
    const on = this.wanted(), steps = Math.floor((now - (this.t || now)) / FRAME_MS); if (steps > 0 || !this.t) this.t = now;
    let animating = false;
    for (const b of ROW) {
      const a = this.anim.get(b.id), v = on.has(b.id);
      if (v !== a.vis) { a.vis = v; a.f = 0; }
      if (steps > 0 && a.f < 8) a.f = Math.min(8, a.f + steps);
      if (a.f < 8) animating = true;
    }
    const W = this.dc.canvas.width, H = this.dc.canvas.height;
    const sig = [[...on].join(), CMD_IDS.some(i => on.has(i)) ? CMD_IDS.map(i => { const t = this.cmdItem(i); return t ? t.label + t.en + !!t.latched : ''; }).join() : '', this.getStage?.()?.orbitOn, this.hover, this.down, this.warriorOk(), this.confirm?.cur, W, H, animating ? now : 0].join('|');
    if (sig === this.sig) return;
    this.sig = sig; this.draw();
  }
  offset(id) {
    const a = this.anim.get(id); if (a.f >= 8) return a.vis ? 0 : null;
    return (a.vis ? SLIDE_IN : SLIDE_OUT)[Math.min(7, a.f)];
  }
  draw() {
    const { ctx, canvas } = this.dc, W = canvas.width, H = canvas.height, k = kP(W, H);
    document.documentElement.style.setProperty('--ldock', Math.round((192 - 158 + 8) * k / (window.devicePixelRatio || 1)) + 'px');   // keeps the lab's side panel above the button row
    ctx.clearRect(0, 0, W, H);
    this.dock.draw(ctx, W, H, k, c => {
      for (const b of this.buttons) {
        const off = this.offset(b.id); if (off == null) continue;
        const hot = this.hover === b.id, ok = b.id !== 'warrior' || this.warriorOk();
        if (b.id === 'orbit') { this.drawOrbit(c, k, b, off, hot); continue; }
        if (CMD_IDS.includes(b.id)) { this.drawCmd(c, k, b, off, hot); continue; }
        const cell = b.single ? b.cell + (hot && this.down === b.id ? 1 : 0) : b.cell + (!ok ? (hot ? 4 : 2) : hot ? 1 : 0);
        this.lo.draw(c, this.lo.has(cell) ? cell : b.cell + (!ok ? 2 : 0), b.x, b.y + off, k);
      }
      if (this.confirm) this.drawConfirm(c, k);
    });
  }

  /** The Orbit toggle: cmn blank frame + ROM-font label centred on the solid face (never a cropped DS letter), the same look and label rule as the Auto chip (toggleLook / toggleLabel). */
  drawOrbit(c, k, b, off, hot) {
    const on = !!this.getStage?.()?.orbitOn, look = toggleLook({ on, hot, prs: this.down === 'orbit' && hot }), x = b.x, y = b.y + off;
    drawFrame(c, this.cmn, look.cell, x, y, b.w, b.h, k);
    const [fx, fy, fw, fh] = faceRect(this.cmn, look.cell, b.w, b.h, drawFrame);
    drawBtnLabel(c, this.font, toggleLabel('Orbit', on), [x + fx, y + fy, fw, fh], k, look.fill ? { fill: look.fill } : {});
  }

  // ---------- End Turn dialog ----------
  drawConfirm(c, k) {
    const cf = this.confirm, row = dlgRow(cf), cell = this.cmn.cells[DLG.panel], ph = cell[3] || 47;
    c.save(); c.translate(0, row.py * k); c.scale(1, row.h / ph); this.cmn.draw(c, DLG.panel, 0, 0, k); c.restore();   // [OBS] stretch of cell 20 to the panel height
    cf.lines.forEach((line, n) => { let x = 16; for (const r of line) { drawRole(c, this.font, 'title', [[r.text, (r.col || ['#3c3c3c'])[0]]], x, row.py + 8 + 14 * n, k, { halo: (r.col || [0, 'transparent'])[1], box: [8, 248] }); x += this.font.width(r.text); } });
    [['Yes', DLG.yes, 0], ['No', DLG.no, 1]].forEach(([label, x, i]) => {
      const sel = cf.cur === i, cl = 42 + (sel ? 1 : 0);
      this.cmn.draw(c, cl, x, row.by, k);
      drawRole(c, this.font, 'button', label, x + 27, row.by + 3, k, { align: 'c', box: [x + 2, x + 52, row.by + 3, row.by + 20] });
    });
  }
  /** The end-turn confirmation with Yes / No; No is the default cursor. */
  askEndTurn(onYes) { this.askConfirm(6, 'End the turn?', onYes); }
  /** A Yes / No question: the player's own text entry `id` when present, else `fallback` (our wording); No is the default cursor. */
  askConfirm(id, fallback, onYes) {
    const raw = this.getStage?.()?.msg?.text.get(id);
    this.confirm = { cur: 1, onYes, lines: raw ? formatMsg(raw) : [[{ text: fallback, col: ['#3c3c3c', '#dfd7d7'] }]] }; this.sig = ''; this.hover = null;   // the question is drawn inside the Yes / No panel, not the message window
  }
  closeConfirm(yes) { const c = this.confirm; this.confirm = null; this.sig = ''; if (yes && c) c.onYes(); }

  // ---------- actions ----------
  press(id) {
    const g = this.getGame(), st = this.getStage?.(); if (!g || !this.wanted().has(id)) return;
    if (id === 'cconfirm') { const u = g.sel != null && g.hotOpt && g.S.units.find(x => x.id === g.sel); if (u && this.aiming() && !g.busy) g.act(g.attackAction(g.sel, g.hotOpt, null)); }   // same action as a tap on the arrow on desktop (dirarrows.js)
    else if (CMD_IDS.includes(id)) this.getDocks?.()?.cmd?.press(id.slice(1));
    else if (id === 'end') g.requestEndTurn();
    else if (id === 'warrior') {   // the Warrior window (Skill / Item) when the unit also holds a usable item; otherwise the skill card straight away (readable when greyed)
      const u = g.S.units.find(x => x.id === g.sel), ui = this.getUi(), is = u && ui?.itemState(u), ss = u && ui?.skillState(u);
      if (is?.show && ss?.show) { if (this.warriorOk() || is.ok) this.openWarrior(); } else if (is?.show) ui.skillCard?.show(u, 'item'); else if (u) ui?.skillCard?.show(u);
    }
    else if (id === 'back') this.doBack();
    else if (id === 'menu') this.openMenu();
    else if (id === 'ymag') st?.zoomToggle();
    else if (id === 'yswap') st?.rotateView(1);
    else if (id === 'orbit') st?.setOrbitMode(!st.orbitOn);
    this.sig = '';
  }
  /** Back = one step out: Info / inspection, then (LEVELS) aiming > card > slots, then (Classic) aiming, then undo the move, then deselect. Also the info panel's Back button (cmdpanel.js) and Esc / right-click. */
  doBack() {
    const g = this.getGame(), st = this.getStage?.(); if (!g || !this.mode()) return; const hud = st?.hud;
    if (g.insp != null) g.select(null);
    else if (hud?.backLevels?.(g)) { hud.menuKey = ''; }   // LEVELS: aiming > card > slots
    else if (g.levels && this.getDocks?.()?.cmd) { const cmd = this.getDocks().cmd; if (cmd.latched != null) cmd.latched = null; else if (g.canUndo() && g.S.units.find(x => x.id === g.sel)?.hasMoved) g.undoMove(); else g.select(null); }
    else if (hud && hud.menuMode === 'target') { hud.menuMode = 'main'; g.setHot(null); hud.menuKey = ''; }
    else if (this.mode() === 'cmd' && g.canUndo()) g.undoMove(); else g.select(null);
    this.sig = ''; this.getDocks?.()?.invalidate();
  }
  /** Warrior window: Skill (0xA) greyed when canUseSkill fails; Item (0xB) = the unit's held item, greyed when core canUseItem fails (G-07). */
  async openWarrior() {
    const g = this.getGame(), u = g.S.units.find(x => x.id === g.sel), ui = this.getUi(), ss = u && ui?.skillState(u), is = u && ui?.itemState(u); if (!ss || !is) return;
    this.sig = ''; const id = await this.layer.warrior({ skillLabel: ss.name || 'Warrior Skill', canSkill: !!ss.show && ss.ok, itemLabel: is.name || 'Item', canItem: is.ok });
    this.sig = ''; if (id === 0xA && this.warriorOk()) this.getUi()?.skillCard?.show(u);
    else if (id === 0xB && this.getUi()?.itemState(u)?.ok) this.getUi()?.skillCard?.show(u, 'item');
  }
  /** Menu window (START): Settings opens the Settings window (settings.js), Info is a stub until UI-8, Run = surrender after a confirmation, Save greyed, Quit back to the setup screen. */
  async openMenu() {
    const g = this.getGame(); if (!g || this.layer.open || g.busy) return;
    Tip.hideAll(); this.sig = ''; const id = await this.layer.menu(debugOn() && this.onSkip ? [['skipwin', 'Skip win (debug)'], ['skiplose', 'Skip lose (debug)']] : []); this.sig = '';
    if (id === 'run') this.askConfirm(8, 'Retreat and lose this battle?', () => g.act({ type: 'surrender' }));   // [open] a second wording variant exists
    else if (id === 'quit') this.onQuit?.();
    else if (id === 'skipwin' || id === 'skiplose') this.onSkip?.(id === 'skipwin' ? 'win' : 'lose');
    else if (id === 'settings') { await this.getSettings?.()?.run(); this.sig = ''; }
    else if (id === 'info') { const u = g.S.units.find(x => x.id === g.sel); await this.getInfo?.()?.show({ unit: u || g.S.units.find(x => x.hp > 0 && x.side === g.S.side), tab: 1 }); this.sig = ''; }
  }
  /** The key of the DS button: X is End Turn with no unit selected and Warrior while one is (two buttons share it, only one is ever shown). */
  pressX() {
    const g = this.getGame(), ui = this.getUi(), u = g?.levels && this.mode() && g.sel != null && g.S.units.find(x => x.id === g.sel);
    if (u) {   // LEVELS: no Warrior button; X opens the Skill / Item choice (both), or the one the unit has (the panel's Skill / Item buttons do the same)
      const ss = ui.skillState(u), is = ui.itemState(u);
      if (ss.show && is.show) { if (ss.ok || is.ok) this.openWarrior(); } else if (is.show) ui.skillCard?.show(u, 'item'); else if (ss.show) ui.skillCard?.show(u);
      return;
    }
    const w = this.wanted(); if (w.has('warrior')) this.press('warrior'); else if (w.has('end')) this.press('end'); }

  // ---------- input ----------
  pointDS(ev) {
    const c = this.dc.canvas, r = c.getBoundingClientRect(), W = c.width, H = c.height;
    return this.dock.toDS(W, H, kP(W, H), (ev.clientX - r.left) * W / r.width, (ev.clientY - r.top) * H / r.height);
  }
  hitId(ev) {
    const [x, y] = this.pointDS(ev);
    if (this.confirm) { for (const [i, bx] of [DLG.yes, DLG.no].entries()) if (x >= bx && x < bx + 55 && y >= dlgRow(this.confirm).by && y < dlgRow(this.confirm).by + 24) return i ? 'no' : 'yes'; return null; }
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i], off = this.offset(b.id); if (off == null || off > 0) continue;
      const bx = b.x; if (x >= bx && x < bx + b.w && y >= b.y && y < b.y + b.h) return b.id;
    }
    // touch / pen: the art stays as drawn, the invisible hit area grows to the 44 px minimum (labs/shared/hit.js)
    const cv = this.dc.canvas, k = kP(cv.width, cv.height), dpr = window.devicePixelRatio || 1;
    return nearestSloppy(this.buttons.filter(b => { const o = this.offset(b.id); return o != null && o <= 0; }).map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h })), x, y, k, dpr, hitMin());
  }
  /** Touch audit (labs/shared/touchaudit.js): the visible buttons as layout-px rects [{ label, x, y, w, h, slop }]; `slop` = how far (layout px) the touch hit area reaches beyond the art. Read only. */
  auditTargets() {
    if (!this.visible || !this.dc) return [];
    const cv = this.dc.canvas, r = cv.getBoundingClientRect(), W = cv.width, H = cv.height, k = kP(W, H), [ox, oy] = this.dock.origin(W, H, k), f = r.width / W, dpr = window.devicePixelRatio || 1, hm = hitMin();
    const list = this.confirm ? [] : this.buttons.filter(b => { const o = this.offset(b.id); return o != null && o <= 0; });
    return list.map(b => ({ label: b.id, x: r.left + (ox + b.x * k) * f, y: r.top + (oy + b.y * k) * f, w: b.w * k * f, h: b.h * k * f, slopX: slopDS(b.w, k, dpr, hm) * k * f, slopY: slopDS(b.h, k, dpr, hm) * k * f }));
  }
  bindInput() {
    const own =(ev, fn) => { if (!this.visible) return; const id = this.hitId(ev); if (id || this.confirm) { fn(id); ev.stopPropagation(); ev.preventDefault(); } };
    addEventListener('pointermove', ev => {
      if (!this.visible) return; const id = this.hitId(ev);
      if (this.confirm) { if (id) this.confirm.cur = id === 'yes' ? 0 : 1; this.sig = ''; return; }
      if (id !== this.hover) { this.hover = id; this.sig = ''; document.body.style.cursor = id ? 'pointer' : ''; }   // the buttons are drawn on a click-through canvas: the hand comes from the body
    }, true);
    addEventListener('pointerdown', ev => own(ev, id => { if (ev.button === 0) { this.down = id; this.sig = ''; } }), true);
    addEventListener('pointerup', ev => {
      const d = this.down; this.down = null; this.sig = '';
      if (!this.visible || ev.button !== 0) return;
      const id = this.hitId(ev);
      if (this.confirm) { if (id) { this.closeConfirm(id === 'yes'); ev.stopPropagation(); } return; }
      if (id && id === d) { this.press(id); ev.stopPropagation(); }
    }, true);
    addEventListener('click', ev => { if (this.visible && (this.hitId(ev) || this.confirm)) { ev.stopPropagation(); ev.preventDefault(); } }, true);
    // right click = B (a click without a drag: the right button also pans the camera)
    let rdown = null;
    addEventListener('pointerdown', ev => { if (ev.button === 2) rdown = [ev.clientX, ev.clientY]; }, true);
    addEventListener('contextmenu', ev => {
      if (!this.visible) return; const moved = rdown && Math.hypot(ev.clientX - rdown[0], ev.clientY - rdown[1]) > 4; rdown = null;
      if (this.confirm) { this.closeConfirm(false); return; }
      if (!moved && (this.getGame()?.sel != null || this.getGame()?.insp != null)) this.doBack();
    }, true);
    addEventListener('keyup', ev => { if (ev.key === 'y' || ev.key === 'Y') this.yHeld = false; }, true);
    addEventListener('keydown', ev => { if (this.key(ev)) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
  }
  /** Key map of Returns true when consumed (the confirm dialog consumes everything). */
  key(ev) {
    if (this.layer.open || this.getInfo?.()?.open || this.getUi?.()?.skillCard?.open) return false;   // the Info screen owns the keys (Esc = its Back); the dock must not cancel the selection underneath
    if (!this.visible || ev.ctrlKey || ev.metaKey || ev.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target?.tagName)) return false;
    const k = ev.key, g = this.getGame();
    if (this.confirm) {
      const c = this.confirm;
      if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') { c.cur = c.cur ? 0 : 1; this.sig = ''; }
      else if (k === 'Enter' || k === 'z' || k === 'Z' || k === ' ') this.closeConfirm(c.cur === 0);
      else if (k === 'Escape' || k === 'Backspace') this.closeConfirm(false);
      return true;
    }
    if (!g?.S || g.dead) return false;
    if (k === 'y' || k === 'Y') { if (!ev.repeat) { this.yHeld = true; this.press('ymag'); } return true; }
    if (this.yHeld && (k === 'ArrowUp' || k === 'ArrowDown')) { if (!ev.repeat) this.press('ymag'); return true; }
    if (this.yHeld && (k === 'ArrowLeft' || k === 'ArrowRight')) { if (!ev.repeat) this.getStage?.()?.rotateView(k === 'ArrowRight' ? 1 : -1); return true; }
    if (k === 'x' || k === 'X') { this.pressX(); return true; }
    if (k === 'm' || k === 'M' || (k === 'Tab' && !g.opts?.length)) { this.press('menu'); return true; }
    if (k === 'Escape' && g.auto?.on) { g.auto.set(false); return true; }   // Esc stops Auto battle
    if (k === 'Escape' || k === 'Backspace') { if (g.sel != null || g.insp != null) this.doBack(); return true; }
    if (g.levels && !ev.repeat && this.getDocks?.()?.cmd?.keyDown(k)) return true;   // 1-4 move slots, Q Wait, E Skill, R Item (cmdpanel.js)
    const hud = this.getStage?.()?.hud;
    if (hud?.columnKey && g.sel != null && !g.busy && hud.columnKey(k, g)) return true;
    return false;
  }
}
