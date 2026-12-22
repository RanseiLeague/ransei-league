// Skirmish / run-mode battle SETTINGS screen. Chrome from the ROM's own Settings screen (`config/07_01_parts_config_lo`,
// builder: stripes cells 76 / 77, highlight 75, Yes / No buttons 10 + 5 j, Back cell 0, the BG, the ROM font); the CONTENT is a design choice, not ROM:
// four player tabs SOUND / DISPLAY / GAMEPLAY / CONTROLS from the registry labs/shared/settingsdef.js, every row with a one-line description, changes apply live and are remembered at once
// (no Confirm / Back-reverts; Back just closes), 'Reset' = defaults after a DS Yes / No question (default No). The DEBUG tab (the old lab options and the ROM rows with no traced effect) exists only
// while debug mode is on (labs/shared/debugmode.js); its controls are also taken out of the DOM while it is off (devDom). The ROM rows Message speed, Animation speed and
// Square display are kept as 'Text speed', 'Walk speed' and 'Square display' (option word `skirmish.romopts`, bit layout [C]).
import { loadAtlas } from '../shared/dsui/atlas.js';
import { debugOn, onDebugChange } from '../shared/debugmode.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole, fontRole } from '../shared/text.js';
import { deviceCanvas } from '../shared/dsui/scale.js';
import { overlayScreen, drawScreen, toScreen } from '../shared/dsui/scene.js';
import { DS, KEYS } from '../shared/dsui/button.js';
import { TABS, SETTINGS, PLAYER_SETTINGS, DEBUG_SETTINGS, byId, KEY_HELP, isAdvanced, readSetting, writeSetting, storageKey, labelOf } from '../shared/settingsdef.js';
import { Speed } from './speed.js';

const MSG_SCALE = [0.5, 1, 2];                           // typing speed per Slow / Normal / Fast [G]: the field `1 - value` is not traced
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, String(v)); } catch {} };
const PER_PAGE = 5, Y0 = 24, PITCH = 22;
/** Hidden form controls the lab keeps as the live source of truth for the options created in JS (not in index.html). */
function makeSelect(id, options, key, def) {
  if (document.getElementById(id)) return;
  const sel = document.createElement('select'); sel.id = id; sel.hidden = true;
  for (const [v, t] of options) sel.add(new Option(t, v));
  const cur = lsGet(key, def); sel.value = cur; if (sel.value !== cur) sel.value = def;
  sel.onchange = () => lsSet(key, sel.value); document.body.appendChild(sel);
}

// ---------- developer controls out of the DOM while debug mode is off ----------
const devHeld = new Map();      // id -> element taken out of the page
const devIds = () => DEBUG_SETTINGS.map(s => s.el).filter(Boolean);
/** While debug mode is OFF the developer option controls are removed from the document (their handlers and stored values keep working); ON puts them back. */
export function devDom() {
  const apply = () => {
    if (debugOn()) { for (const [id, el] of devHeld) { document.getElementById('settings')?.appendChild(el); } devHeld.clear(); return; }
    for (const id of devIds()) { const el = document.getElementById(id); if (!el) continue; devHeld.set(id, el); (el.closest('label') && el.closest('label') !== el ? el.closest('label') : el).remove(); }
  };
  apply(); onDebugChange(apply);
}
const elOf = id => devHeld.get(id) ?? document.getElementById(id);

export class SettingsScreen {
  constructor({ root, getStage, getDocks, camCtl }) {
    Object.assign(this, { root, getStage, getDocks, camCtl, advOpen: false, open: false, tab: 'sound', page: 0, row: 0, ask: null });
    this.host = document.createElement('div'); this.host.className = 'safe-inset'; this.host.style.cssText = 'position:fixed;inset:0;z-index:8;pointer-events:none'; this.host.hidden = true;
    document.body.appendChild(this.host);
    this.dc = deviceCanvas(this.host, () => {});
    this.assets = Promise.all([loadAtlas(root, 'config'), loadAtlas(root, 'bg_usual_lo'), loadGameFont(root, 'font'), loadGameFont(root, 'small')]).then(([cfg, bg, font, small]) => ({ cfg, bg, font, small }));
    // Options that have no control in index.html: Attack camera (attackcam.js, default Gentle) and Reduce screen motion (settingsdef.js reduceMotion(); stage / attackcam / banner read the stored value).
    makeSelect('opt-attackcam', [['gentle', 'Gentle'], ['original', 'Faithful'], ['off', 'Off'], ['custom', 'Custom']], 'skirmish.opt-attackcam', 'gentle');
    makeSelect('opt-reducemotion', [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']], 'skirmish.opt-reducemotion', 'auto');
    this.sndInputs();
    this.bind();
    addEventListener('storage', e => this.fromStorage(e));      // the run page <-> its battle iframe share the options (same origin)
    const loop = () => { if (this.open) this.draw(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    this.applyStored();
  }
  /** Sound rows (design choice, not ROM: the ROM's Sound row is greyed out): hidden inputs wired to window.sfx (labs/shared/sound). */
  sndInputs() {
    const sfx = window.sfx; if (!sfx) return;
    const mk = (id, type, attrs) => { const i = document.createElement('input'); i.id = id; i.type = type; i.hidden = true; Object.assign(i, attrs); document.body.appendChild(i); return i; };
    const m = mk('snd-mute', 'checkbox', { checked: sfx.muted }), a = mk('snd-master', 'range', { min: 0, max: 1, step: 0.1 }), b = mk('snd-sfx', 'range', { min: 0, max: 1, step: 0.1 }), c = mk('snd-bgm', 'range', { min: 0, max: 1, step: 0.1 }), d = mk('snd-dyn', 'checkbox', { checked: sfx.dynamic });
    a.value = sfx.getVolume('master'); b.value = sfx.getVolume('sfx'); c.value = sfx.getVolume('bgm');
    c.oninput = () => sfx.setVolume('bgm', +c.value); d.onchange = () => sfx.setDynamic(d.checked);
    m.onchange = () => sfx.setMute(m.checked); a.oninput = () => sfx.setVolume('master', +a.value); b.oninput = () => { sfx.setVolume('sfx', +b.value); sfx.ui('decide'); };
    const sync = () => { m.checked = sfx.muted; d.checked = sfx.dynamic; a.value = sfx.getVolume('master'); b.value = sfx.getVolume('sfx'); c.value = sfx.getVolume('bgm'); };
    sfx.onChange?.(sync);
  }

  // ---------- values ----------
  rowsOf(tab = this.tab) {
    const base = tab === 'controls' ? KEY_HELP.filter(r => r[2] !== 'dev' || debugOn()).map(([a, b]) => ({ kind: 'info', label: a, desc: b })) : [];
    const all = SETTINGS.filter(s => s.tab === tab && !s.spOnly), adv = all.filter(isAdvanced);
    const rows = [...base, ...all.filter(s => !isAdvanced(s))];
    if (adv.length) rows.push({ kind: 'fold', label: 'Advanced', desc: this.advOpen ? 'Less common options. Press to close.' : 'Less common options. Press to open.' }, ...(this.advOpen ? adv : []));   // the Advanced fold (settingsdef.js adv)
    return rows;
  }
  tabs() { return TABS.filter(t => t.id !== 'debug' || debugOn()); }
  /** Current value of a row (controls: the live object; the rest: the form control, else the store). */
  get(s) {
    if (s.ctl) { const v = this.camCtl?.get(s.ctl); return s.kind === 'bool' ? !!v : v; }
    if (s.id === 'speed') return String(Speed.mult);
    const el = s.el && elOf(s.el);
    if (el) {
      if (s.kind === 'bool') return !!el.checked;
      if (s.kind === 'range') return +el.value;
      const o = s.options.find(([v]) => String(v) === el.value); return o ? o[0] : s.def;
    }
    return readSetting(s);
  }
  /** Set a row: the live form control when there is one (its own handler applies and stores it), else store + apply. */
  set(s, v) {
    if (s.ctl) { this.camCtl?.set(s.ctl, s.kind === 'bool' ? (v ? 1 : 0) : +v); return; }
    if (s.id === 'speed') { Speed.set(+v); return; }
    const el = s.el && elOf(s.el);
    if (el) {
      if (s.kind === 'bool') { el.checked = !!v; el.dispatchEvent(new Event('change')); }
      else if (s.kind === 'range') { el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }
      else { el.value = String(v); el.dispatchEvent(new Event('change')); }
      if (!s.store?.json) writeSetting(s, v);       // the handler already stored most; this makes the stored value exact (idempotent)
      return;
    }
    writeSetting(s, v); this.applyRom();
    if (s.id === 'opt-quality' || s.id === 'opt-fps') this.getStage?.()?.quality?.refresh();
    if (s.id === 'opt-cbpatterns') { const c = this.getStage?.()?.cellfx; c?.view?.set(c.options()); }   // colour-blind patterns: redraw the cell effects now
  }
  /** A stored option changed in the other frame: refresh the control (which re-applies it). */
  fromStorage(e) {
    if (e.key === null) return;
    if (e.key === 'skirmish.romopts') { this.applyRom(); return; }
    if (e.key === 'skirmish.opt-quality' || e.key === 'skirmish.opt-fps') { this.getStage?.()?.quality?.refresh(); return; }
    const s = SETTINGS.find(x => x.el && !x.session && storageKey(x) === e.key && !x.store.json); if (!s) return;
    const el = elOf(s.el), v = readSetting(s); if (!el) return;
    if (s.kind === 'bool') { if (el.checked !== v) { el.checked = v; el.dispatchEvent(new Event('change')); } }
    else if (el.value !== String(v)) { el.value = String(v); el.dispatchEvent(new Event(s.kind === 'range' ? 'input' : 'change')); }
  }
  /** ROM option word -> the lab: Text speed -> the message window's typing speed (Animation speed was merged into Battle speed 2026-11-23). */
  applyRom() {
    const w = +lsGet('skirmish.romopts', '') || 0, has = lsGet('skirmish.romopts', '') !== '', d = this.getDocks?.();
        if (d) d.msgSpeed = MSG_SCALE[Math.min(2, has ? w & 3 : 1)];
  }
  applyStored() { setTimeout(() => this.applyRom(), 0); }
  /** Ids of the developer controls currently in the document (must be empty while debug mode is off; test / runtime check). */
  devPresent() { return devIds().filter(id => document.getElementById(id)); }
  /** Back to the defaults of the given settings (Reset). */
  reset(list) { for (const s of list) { if (s.session) { this.set(s, s.def); continue; } this.set(s, s.def); } }

  // ---------- run ----------
  /** Open the window; resolves when it closes. */
  async run() {
    if (this.open) return;
    this.A = await this.assets; this.row = 0; this.page = 0; this.ask = null; this.pressed = null; if (!this.tabs().some(t => t.id === this.tab)) this.tab = 'sound';
    this.open = true; this.host.hidden = false; this.host.style.pointerEvents = 'auto';
    return new Promise(res => { this.done = () => { this.open = false; this.host.hidden = true; this.host.style.pointerEvents = 'none'; res(); }; });
  }
  back() { if (this.ask) { this.ask = null; return; } this.done(); }
  pages() { return Math.max(1, Math.ceil(this.rowsOf().length / PER_PAGE)); }
  pageRows() { return this.rowsOf().slice(this.page * PER_PAGE, this.page * PER_PAGE + PER_PAGE); }
  gotoTab(id) { this.tab = id; this.page = 0; this.row = 0; }

  // ---------- layout (DS px of the lower screen) ----------
  tabRect(i, n) { const w = Math.floor((242 - 3 * (n - 1)) / n); return { x: 7 + i * (w + 3), y: 3, w, h: 17 }; }
  rowY(i) { return Y0 + PITCH * i; }
  /** Widget rects of a row: choice = n plates, bool = Yes / No, range = - value +. */
  widgets(s, i) {
    const y = this.rowY(i);
    if (s.kind === 'fold') return [{ x: 112, y, w: 60, h: 18, v: true }];
    if (s.kind === 'bool') return [{ x: 148, y, w: 36, h: 18, v: true }, { x: 190, y, w: 36, h: 18, v: false }];
    if (s.kind === 'range') return [{ x: 150, y, w: 22, h: 18, d: -1 }, { x: 222, y, w: 22, h: 18, d: 1 }];
    const n = s.options.length, span = 138 - 3 * (n - 1), small = this.A?.small;
    // plate widths: equal shares, but each at least its label's measured width + 8 (the plate text is clamped to plate - 4); the spare width is shared out evenly (a long label such as 'Bubble only' spilled over its neighbours in equal thirds)
    const need = small ? s.options.map(o => small.width(String(o[1])) + 8) : s.options.map(() => 0), eq = Math.floor(span / n);
    let ws = need.every(x => x <= eq) ? need.map(() => eq) : need.map(x => x + Math.floor(Math.max(0, span - need.reduce((a, b) => a + b, 0)) / n));
    let x = 112; return s.options.map(([v], j) => { const w = ws[j], r = { x, y, w, h: 18, v }; x += w + 3; return r; });
  }
  prevRect() { return { x: 8, y: 166, w: 36, h: 19 }; }   // plates of the pager: the measured label '< Prev' / 'Next >' is 28 DS px + 8 (text standard)
  nextRect() { return { x: 47, y: 166, w: 36, h: 19 }; }
  resetRect() { return { x: 142, y: 166, w: 48, h: 19 }; }
  backRect() { return { x: 196, y: 165, w: 56, h: 19 }; }
  askRects() { return { box: { x: 20, y: 54, w: 216, h: 84 }, yes: { x: 56, y: 100, w: 56, h: 22 }, no: { x: 144, y: 100, w: 56, h: 22 } }; }

  draw() {
    const { canvas, ctx } = this.dc, W = canvas.width, H = canvas.height, { k, lo } = overlayScreen(W, H), A = this.A;
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, W, H);
    drawScreen(ctx, lo, k, (c, kk) => {
      c.imageSmoothingEnabled = false; c.drawImage(A.bg.img, 0, 0, 256 * kk, 192 * kk);
      const cfg = A.cfg, small = A.small, ink = { fill: '#3c3c3c', halo: '#dfd7d7' };
      const plate = (r, text, on) => {
        c.fillStyle = on ? '#4a56c4' : '#8a8a96'; c.fillRect(r.x * kk, r.y * kk, r.w * kk, r.h * kk); c.strokeStyle = '#1b1f55'; c.lineWidth = kk; c.strokeRect(r.x * kk + kk / 2, r.y * kk + kk / 2, r.w * kk - kk, r.h * kk - kk);
        drawRole(c, small, 'choice', text, r.x + r.w / 2, r.y + 5, kk, { align: 'c', box: [r.x + 2, r.x + r.w - 2] });   // box = text-fit check (labs/shared/dsui/text.js)
      };
      const tabs = this.tabs(); tabs.forEach((t, i) => plate(this.tabRect(i, tabs.length), t.label.toUpperCase(), t.id === this.tab));
      const rows = this.pageRows();
      rows.forEach((s, i) => {
        const y = this.rowY(i); cfg.draw(c, 76 + (i & 1), 8, y, kk); if (this.row === i) cfg.draw(c, 75, 8, y, kk);
        if (s.kind === 'info') { drawRole(c, small, 'body', s.label, 11, y + 1, kk, { fill: '#3c3c3c', halo: '#dfd7d7' }); drawRole(c, small, 'body', s.desc, 11, y + 10, kk, { fill: '#6a2a2a', halo: '#dfd7d7' }); return; }
        drawRole(c, small, 'body', s.label, 11, y + 5, kk, { ...ink, box: [11, 110] });
        if (s.kind === 'fold') { plate({ x: 112, y, w: 60, h: 18 }, this.advOpen ? 'Hide' : 'Show', this.advOpen); return; }
        const v = this.get(s);
        if (s.kind === 'bool') { cfg.draw(c, 10 + 5 * 7 + (v ? 1 : 0), 148, y, kk); cfg.draw(c, 10 + 5 * 8 + (v ? 0 : 1), 190, y, kk); }
        else if (s.kind === 'range') { const [a, b] = this.widgets(s, i); plate(a, '-', true); plate(b, '+', true); drawRole(c, small, 'body', labelOf(s, v), 197, y + 5, kk, { align: 'c', ...ink }); }
        else this.widgets(s, i).forEach((r, j) => plate(r, s.options[j][1], String(s.options[j][0]) === String(v)));
      });
      const sel = rows[this.row];
      if (sel) { this.wrap(c, small, sel.kind === 'info' ? `${sel.label}: ${sel.desc}` : sel.desc + (sel.noEffect ? ' (no effect yet)' : ''), 8, 132, 240, kk, 11); }   // y 132: three wrapped lines end at 165, above the pager / Back row (y 166); at 136 the third line ran under the buttons
      plate(this.prevRect(), '< Prev', true); plate(this.nextRect(), 'Next >', true);
      drawRole(c, small, 'body', `${this.pages() > 1 ? '' : ''}${this.page + 1} / ${this.pages()}`, 90, 171, kk, ink);
      plate(this.resetRect(), 'Reset', false);
      const b = this.backRect(); cfg.draw(c, this.pressed === 'back' ? 1 : 0, b.x, b.y, kk);
      if (this.ask) {   // DS question: Reset to defaults? (default No)
        const { box, yes, no } = this.askRects(); c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(0, 0, 256 * kk, 192 * kk);
        c.fillStyle = '#f7f1e6'; c.fillRect(box.x * kk, box.y * kk, box.w * kk, box.h * kk); c.strokeStyle = '#6d6565'; c.lineWidth = kk; c.strokeRect(box.x * kk, box.y * kk, box.w * kk, box.h * kk);
        this.wrap(c, small, this.ask.text, box.x + 10, box.y + 12, box.w - 20, kk, 12);
        cfg.draw(c, 10 + 5 * 7 + (this.ask.sel === 1 ? 1 : 0), yes.x, yes.y, kk); cfg.draw(c, 10 + 5 * 8 + (this.ask.sel === 0 ? 1 : 0), no.x, no.y, kk);
      }
    }, false);
  }
  wrap(c, font, text, x, y, w, k, pitch = 16) {   // word wrap with the game font
    const words = text.split(' '); let line = '', ly = y;
    for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (font.width(t) > w && line) { drawRole(c, font, fontRole(font), line, x, ly, k, { fill: '#3c3c3c', halo: '#dfd7d7' }); ly += pitch; line = wd; } else line = t; }
    if (line) drawRole(c, font, fontRole(font), line, x, ly, k, { fill: '#3c3c3c', halo: '#dfd7d7' });
  }

  // ---------- input ----------
  pointDS(ev) {
    const { canvas } = this.dc, r = canvas.getBoundingClientRect(), W = canvas.width, H = canvas.height, { k, lo } = overlayScreen(W, H);
    return toScreen(lo, k, (ev.clientX - r.left) * W / r.width, (ev.clientY - r.top) * H / r.height);
  }
  inR(r, x, y) { return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h; }
  /** Cycle / step a row by dir (-1 / +1); dir 0 on a bool toggles. */
  change(s, dir) {
    if (!s || s.kind === 'info') return;
    if (s.kind === 'fold') { if (dir === 0) { this.advOpen = !this.advOpen; this.page = Math.min(this.page, this.pages() - 1); } return; }
    const v = this.get(s);
    if (s.kind === 'bool') this.set(s, dir === 0 ? !v : dir > 0);
    else if (s.kind === 'range') { const n = Math.round((v + (dir || 1) * s.step) / s.step) * s.step; this.set(s, Math.max(s.min, Math.min(s.max, n))); }
    else { const i = s.options.findIndex(([o]) => String(o) === String(v)), n = s.options.length; this.set(s, s.options[(i + (dir || 1) + n) % n][0]); }
  }
  askReset() { const dbg = this.tab === 'debug'; this.ask = { sel: 0, text: dbg ? 'Reset the debug options to their defaults?' : 'Reset all settings to their defaults?', list: dbg ? DEBUG_SETTINGS : PLAYER_SETTINGS }; }
  answer(yes) { const a = this.ask; this.ask = null; if (yes && a) { this.reset(a.list); } }
  move(d) {
    const n = this.pageRows().length; if (d > 0 && this.row < n - 1) { this.row++; return; } if (d < 0 && this.row > 0) { this.row--; return; }
    const p = this.pages(); this.page = (this.page + (d > 0 ? 1 : p - 1)) % p; this.row = d > 0 ? 0 : this.pageRows().length - 1;
  }
  press(m, shift) {
    if (this.ask) { if (m & (DS.LEFT | DS.RIGHT)) this.ask.sel = this.ask.sel ? 0 : 1; else if (m & DS.A) this.answer(this.ask.sel === 1); else if (m & (DS.B | DS.START)) this.ask = null; return; }
    const s = this.pageRows()[this.row];
    if (m & DS.DOWN) this.move(1); else if (m & DS.UP) this.move(-1); else if (m & DS.LEFT) this.change(s, -1); else if (m & DS.RIGHT) this.change(s, 1);
    else if (m & DS.A) this.change(s, 0);
    else if (m & DS.START) { const t = this.tabs(), i = t.findIndex(x => x.id === this.tab); this.gotoTab(t[(i + (shift ? t.length - 1 : 1)) % t.length].id); }
    else if (m & DS.B) this.back();
  }
  click(x, y) {
    if (this.ask) { const { yes, no } = this.askRects(); if (this.inR(yes, x, y)) this.answer(true); else if (this.inR(no, x, y)) this.answer(false); return; }
    if (this.inR(this.backRect(), x, y)) return this.back();
    if (this.inR(this.resetRect(), x, y)) return this.askReset();
    const tabs = this.tabs(); for (let i = 0; i < tabs.length; i++) if (this.inR(this.tabRect(i, tabs.length), x, y)) return this.gotoTab(tabs[i].id);
    if (this.inR(this.prevRect(), x, y)) { this.page = (this.page + this.pages() - 1) % this.pages(); this.row = 0; return; }
    if (this.inR(this.nextRect(), x, y)) { this.page = (this.page + 1) % this.pages(); this.row = 0; return; }
    this.pageRows().forEach((s, i) => {
      if (y < this.rowY(i) || y >= this.rowY(i) + 20) return; this.row = i;
      if (s.kind === 'info') return;
      if (s.kind === 'fold') { for (const w of this.widgets(s, i)) if (this.inR(w, x, y)) this.change(s, 0); return; }
      for (const w of this.widgets(s, i)) if (this.inR(w, x, y)) { if (s.kind === 'range') this.change(s, w.d); else this.set(s, w.v); return; }
    });
  }
  bind() {
    addEventListener('keydown', ev => {
      if (!this.open || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      ev.stopImmediatePropagation(); ev.preventDefault();
      let m = KEYS[ev.key] || 0; if (ev.key === ' ') m = DS.A; if (m) this.press(m, ev.shiftKey);
    }, true);
    this.host.addEventListener('pointerdown', ev => { if (!this.open) return; ev.stopPropagation(); ev.preventDefault(); if (ev.button === 2) return this.back(); }, true);
    this.host.addEventListener('pointerup', ev => { if (!this.open || ev.button !== 0) return; ev.stopPropagation(); const [x, y] = this.pointDS(ev); this.click(x, y); }, true);
    this.host.addEventListener('contextmenu', ev => { if (this.open) { ev.preventDefault(); ev.stopPropagation(); } }, true);
  }
}
