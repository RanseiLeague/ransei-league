// Battle Info screen (UI-8), the two-screen Info of the Menu (result 1).
// Built on dsui/scene.js twoScreen. Positions / cells are the live-verified tables ([E] pass); strings are the lab's own data.
// PLACEHOLDERS (labelled [?], not in the ROM tables yet): pose / big art (a still stands in), text canvas positions inside the frames, bubble y per line count
// (live pairs only, others interpolated), lower roster (portrait + icon), "Ally" button cell, Link decimals (the lab's Link is a whole number), Item swap (X).
// DS button-letter chips are not drawn: the button cells are clipped to the button rect (the chips sit under it).
import { debugOn } from '../shared/debugmode.js';
import { hpNumStyle } from '../shared/settingsdef.js';
import { drawDigit } from '../shared/hpdigits.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont, textWidth } from '../shared/dsui/text.js';
import { drawRole, fontRole } from '../shared/text.js';
import { deviceCanvas } from '../shared/dsui/scale.js';
import { hitMin, nearestSloppy, slopDS } from '../shared/hit.js';
import { twoScreen, drawScreen, toScreen } from '../shared/dsui/scene.js';
import { Tip, statText } from './tip.js';
import { ensureDsUi, txt } from '../shared/dsui/modalkit.js';
import { catIcon, TYPE_COL, moveArt, loadMoveArt, moveCardModal, moveCardFloat } from './moveui.js';
import { slotInfos } from './levelsbattle.js';
import { STATUS_NAMES } from './status.js';
import { nameRuns } from '../shared/gender.js';   // the ROM font's male / female sign after the Pokemon's name
const swallowClick = () => { const f = e => e.stopImmediatePropagation(), off = () => { removeEventListener('pointerup', f, true); removeEventListener('click', f, true); removeEventListener('mouseup', f, true); }; for (const t of ['pointerup', 'click', 'mouseup']) addEventListener(t, f, true); setTimeout(off, 400); };   // the closing click must not reach the board (no ghost unit selection)
const cueOn = () => true;   // Info cues: always on (option removed 2026-11-23)

const GRID_CELLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 24, 25, 26, 29];
const GRID_POS = [[174, 136], [180, 139], [174, 142], [168, 145], [162, 142], [157, 139], [162, 136], [168, 133], [180, 133], [186, 136], [174, 130], [186, 130], [192, 133], [180, 127]];
const ROW_Y0 = 1, ROW_PITCH = 27, ROW_VIS = 6;   // roster rows: [OBS] from info_tap_row0 (2 rows, pitch 28); own: pitch 27 so up to 6 units fit above the bottom buttons (y 162 end)
const BTN = {   // lower buttons: code -> [cell, x, y, w, h] ( table)
  back: [168, 198, 165, 56, 19], enemy: [173, 2, 165, 67, 19], t0: [32, 72, 166, 42, 15], t1: [37, 113, 166, 42, 15], t2: [42, 154, 166, 42, 15],   // own layout [mock-up C, decided]: Item and the L / R arrows dropped, tabs moved to the bottom between Enemy and Back
};

export class InfoScreen {
  constructor({ root, getStage, getGame, getCore, getBook, getUi, pokemon }) {
    Object.assign(this, { root, pokemon, getStage, getGame, getCore, getBook, getUi, units: [], i: 0, tab: 1, enemy: false, resolve: null, sig: '', imgs: new Map() });
    this.host = document.createElement('div'); this.host.style.cssText = 'position:fixed;inset:0;z-index:7;background:#101010;pointer-events:auto'; this.host.hidden = true;
    document.body.appendChild(this.host);
    this.dc = deviceCanvas(this.host, () => { this.sig = ''; });
    this.ready = Promise.all(['info_up', 'info_lo', 'info_lo2', 'usual_up', 'bg_info_up', 'bg_info_lo', 'bg_usual_lo'].map(k => loadAtlas(root, k)).concat([loadGameFont(root, 'font'), loadGameFont(root, 'small')]))
      .then(([up, lo, lo2, ut, bu, bl, bul, font, small]) => {
        const miss = Object.entries({ info_up: up, info_lo: lo, usual_up: ut, bg_info_up: bu, bg_info_lo: bl, bg_usual_lo: bul, font, small }).filter(([, v]) => !v).map(([k]) => k);
        if (miss.length) throw new Error(`not in ${root}uiart/uiart.json or fonts: ${miss.join(', ')}`);
        this.dbg = Object.entries({ info_up: up, info_lo: lo, usual_up: ut, bg_info_up: bu, bg_info_lo: bl, bg_usual_lo: bul }).map(([k, v]) => `${k} ${v.img.width}x${v.img.height}`);
        Object.assign(this, { up, lo, lo2, ut, bu, bl, bul, font, small }); this.blKey = this.keyed(bl.img); this.sig = ''; })
      .catch(e => { this.err = `Info art missing (${e?.message || e}). Needs _out/viewer/uiart/{info_up,info_lo,usual_up,bg_info_up,bg_info_lo,bg_usual_lo}.png + .json: run tools/uiart.py`; console.error(this.err); });
    this.bind(); const loop = () => { try { if (!this.host.hidden) this.tick(); } catch (e) { console.error('InfoScreen tick failed', e); this.sig = ''; } requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  }
  get open() { return !this.host.hidden; }
  /** bg_info_lo uses magenta as its transparent index: the parchment bg_usual_lo shows through (as on the real lower screen). */
  keyed(img) { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height), a = d.data; for (let i = 0; i < a.length; i += 4) if (a[i] === 255 && a[i + 1] === 0 && a[i + 2] === 255) a[i + 3] = 0; x.putImageData(d, 0, 0); return c; }
  img(url) { let e = this.imgs.get(url); if (!e) { e = { im: null }; this.imgs.set(url, e); const i = new Image(); i.onload = () => { e.im = i; this.sig = ''; }; i.src = url; } return e.im; }

  /** Open for the army's units; `unit` = the unit shown first, `tab` 0 Warlord / 1 Warlord + Pokemon / 2 Pokemon. Resolves when Back is pressed. */
  async show({ unit = null, tab = 1 } = {}) {
    Tip.hideAll(); await this.ready; const g = this.getGame(), S = g.S;
    this.side = unit ? unit.side : S.side; this.enemy = false; this.list(); this.i = Math.max(0, this.units.findIndex(u => u.id === unit?.id)); this.scroll = 0; this.tab = tab;
    this.host.hidden = false; this.sig = '';
    if (this.err) {   // FONT RULE (#5): ROM font; plain text only when the font data itself is missing (txt() marks that fallback data-ds-font-ok)
      const box = document.createElement('div'); box.style.cssText = 'padding:40px;max-width:640px;margin:auto;position:relative;top:30%;display:flex;flex-direction:column;gap:20px';
      this.host.replaceChildren(box); this.host.style.pointerEvents = 'auto';
      ensureDsUi(this.root).then(() => box.append(txt(this.err, { role: 'body', maxLines: Infinity, overflow: 'wrap' }), txt('Press Esc to close.', { role: 'body' })));
    }
    return new Promise(res => { this.resolve = () => { Tip.hide(); this.closeMoveCard(); this.hoverKey = null; this.host.hidden = true; this.resolve = null; res(); }; });
  }
  list() { const S = this.getGame().S; this.units = S.units.filter(u => u.hp > 0 && (this.enemy ? u.side !== this.side : u.side === this.side)); if (!this.units.length) { this.enemy = false; this.units = S.units.filter(u => u.hp > 0 && u.side === this.side); } this.i = Math.min(this.i, this.units.length - 1); }
  get unit() { return this.units[this.i]; }

  // ---------- data of the shown unit ----------
  info(u) {
    const g = this.getGame(), S = g.S, d = S.data, core = this.getCore(), book = this.getBook(), sp = d.species[u.species], mvId = g.levels && u.moveId != null ? u.moveId : sp.move, mv = d.moves[mvId], wl = u.warlord >= 0 ? book?.get(u.warlord) : null;   // LEVELS: the unit's active move (slice E2)
    const st = core.unitStats(d, u), ab = core.activeAbility(S, u);
    return { u, sp, mv, mvId, wl, st, ab, abName: this.getUi()?.abilityName(ab), skill: wl?.saihai >= 0 && wl ? wl.saihai : -1, item: u.item ?? -1,
      wname: wl ? book.label(book.artId(u.warlord)) : '', pname: g.names.get(u.id)?.name || sp.name, maxLink: wl ? book.maxLink(u.warlord, u.species) : 100 };
  }

  // ---------- drawing ----------
  tick() {
    if (!this.up) return;
    const { ctx, canvas } = this.dc, W = canvas.width, H = canvas.height, sig = [W, H, this.i, this.tab, this.enemy, this.scroll, this.imgs.size, [...this.imgs.values()].filter(e => e.im).length].join('|');
    if (sig === this.sig) return; this.sig = sig;
    ctx.fillStyle = '#101010'; ctx.fillRect(0, 0, W, H);
    const L = twoScreen(W, H), u = this.unit; if (!u) return; const I = this.info(u);
    this.L = L;
    const safe = (name, o, fn) => { try { drawScreen(ctx, o, L.k, fn); } catch (e) { ctx.restore?.(); console.error(`InfoScreen ${name} draw failed`, e); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#c00'; ctx.fillRect(o.x, o.y, 256 * L.k, 192 * L.k); ctx.fillStyle = '#fff'; ctx.font = '14px sans-serif'; ctx.fillText(`${name} draw failed: ${e?.message || e}`.slice(0, 90), o.x + 8, o.y + 24); ctx.restore(); } };
    safe('upper', L.up, (c, k) => this.drawUp(c, k, I));
    safe('lower', L.lo, (c, k) => this.drawLo(c, k, I));
    if (debugOn()) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#fff'; ctx.font = '12px monospace'; [`canvas ${W}x${H} k=${L.k}`, `up ${JSON.stringify(L.up)} lo ${JSON.stringify(L.lo)}`, ...(this.dbg || [])].forEach((t, j) => ctx.fillText(t, 6, 14 + j * 14)); ctx.restore(); }
  }
  digits(ctx, k, base, n, xs, y, atlas = this.up, hp = false) {   // slots right-aligned, leading zeros hidden, last place always shown
    const s = String(Math.max(0, Math.floor(n))).padStart(xs.length, ' ').slice(-xs.length);
    [...s].forEach((ch, i) => { if (ch !== ' ') drawDigit(atlas, ctx, base + +ch, xs[i], y, k, hp && hpNumStyle() === 'dark'); });
  }
  statBase(ctx, k, v, base0, xs, y) { const cell = v === base0.b ? 145 : v < base0.b ? 156 : 167; this.digits(ctx, k, cell, v, xs, y); }
  drawUp(ctx, k, I) {
    const up = this.up, ut = this.ut, big = this.font, sm = this.small, ink = { fill: '#3a2a10', halo: 'transparent' };
    ctx.drawImage(this.bu.img, 0, 0, 256, 192, 0, 0, 256 * k, 192 * k);
    const at = (c, x, y) => up.draw(ctx, c, x, y, k), tx = (t, x, y, f = big, o) => t && drawRole(ctx, f, fontRole(f), t, x, y, k, o);
    const art = (url, x, y, w, h) => { const im = this.img(url); if (im) { const s = Math.min(w / im.width, h / im.height); ctx.imageSmoothingEnabled = true; ctx.drawImage(im, (x + (w - im.width * s) / 2) * k, (y + (h - im.height * s)) * k, im.width * s * k, im.height * s * k); ctx.imageSmoothingEnabled = false; } };
    const warlordArt = (x, y, w, h) => { const rec = this.getBook()?.wuRecord.get(this.getBook().get(this.getBook().artId(I.u.warlord))?.portrait); if (rec != null) art(`${this.root}stills/stl_busho_wu/${String(rec).padStart(3, '0')}.png`, x, y, w, h); };   // pose art placeholder [?]
    const pokeArt = (x, y, w, h) => art(`${this.root}stills/stl_pokemon_l/${String(this.pokemon[I.u.species].index - 1).padStart(3, '0')}.png`, x, y, w, h);   // big art stands in for the pose art [?]
    if (this.tab === 0) {            // Warlord page (mode 0), draw back-to-front = reverse creation order
      warlordArt(128, 8, 126, 176);
      if (this.getGame().levels) { this.lvRows = this.levelsWarlordPage(ctx, k, I, at, tx, sm, ink); }   // LEVELS: own page (no Power / Wisdom / Charisma / Specialty rows)
      else {
      at(106, 7, 44); at(113, 4, 3); at(119, 4, 93); at(4, 2, 1);
      const w = I.wl, vals = w ? [w.power, w.wisdom, w.charisma, w.capacity] : [0, 0, 0, 0];
      vals.forEach((v, r) => this.digits(ctx, k, 145, v, [89, 96, 103], 29 + 14 * r));
      const ty = w?.type_ids || []; if (ty[0] != null) ut.draw(ctx, ty[0], 79, 95, k); if (ty[1] != null) ut.draw(ctx, ty[1], 43, 95, k);
      tx(I.wname, 30, 5); tx(I.skill >= 0 ? this.getCore().skillDef(this.getGame().S, I.skill)?.name : '', 15, 121, sm, ink); tx(I.item >= 0 ? (this.getGame().S.data.items?.[I.item]?.name || 'Item ' + I.item) : '', 15, 149, sm, ink);
      }   // skill / item names in the boxes below their label tabs (cell 119 rows 29..41 / 57..69 at y 93); name right of the corner badge   // text canvas positions [?]
    } else if (this.tab === 1) {     // Warlord + Pokemon banner page (mode 1)
      warlordArt(0, 22, 126, 150); pokeArt(128, 30, 126, 130);
      const lvl = this.getGame().levels && I.u.level != null;   // LEVELS (slice E2): Lv N instead of the Link label and digits
      if (!lvl) { at(28, 164, 173); at(26, 163, 173); at(38, 62, 0); }
      else { const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x * k, y * k, w * k, h * k); }; R(64, 0, 132, 22, '#b89a48'); R(64, 1, 132, 20, '#fcf8ec'); }   // LEVELS: the ROM's Link plate (cell 38: baked 'Link ./%' word and separators) would sit empty between the name bars; a plain plate of its size carries the level instead [G, code-drawn]
      at(30, 0, -2); at(31, 176, 4);
      if (I.wl) { at(5, 1, 18); at(5, 244, 24); }
      if (lvl) tx('Lv ' + I.u.level, 130 - big.width('Lv ' + I.u.level) / 2, 4, big, { fill: '#3a2a10', halo: 'transparent', box: [66, 194, 4, 18] });   // centred in the plate between the name bars (x 66..194)
      else { const link = I.u.link; this.digits(ctx, k, 200, link, [101, 111, 123], 3); this.digits(ctx, k, 189, 0, [137, 144], 8); this.digits(ctx, k, 189, I.maxLink, [156, 162, 169], 8); }   // ROM rules: Link digits; decimals 00: the lab's Link is whole [?]
      tx(I.wname, 6, 1, big, { box: [6, 62, 1, 13], clip: true }); tx(nameRuns(big, I.pname, I.u.gender, { maxDs: 62 }), 192, 7, big, { box: [192, 252, 7, 19], clip: true });   // names inside their bars (cell 30 blue y 0..14 x 2..66, cell 31 blue y 6..20 from x 190); a long name is cut at the 64 px text canvas edge [G]
    } else {                         // Pokemon page (mode 2)
      pokeArt(0, 24, 130, 150);
      if (this.getGame().levels && I.u.level != null) this.lvRows = this.levelsPage(ctx, k, I, at, tx, sm, ink);   // LEVELS: the new stats (own panel, below)
      else {
        at(106, 135, 44); at(107, 132, 3); at(117, 132, 95); at(118, 132, 98); at(4, 231, 1); at(218, 143, 28); at(239, 182, 26);
        at(236, 182, 33); const f = Math.max(0, I.u.hp) / I.u.maxHp, c = up.cells[233]; if (f > 0) ctx.drawImage(up.img, c[0], c[1], Math.max(1, Math.round(c[2] * f)), c[3], (183 + c[4]) * k, (33 + c[5]) * k, Math.max(1, Math.round(c[2] * f)) * k, c[3] * k);
        this.digits(ctx, k, 242, I.u.hp, [194, 201, 208], 26, this.up, true); at(241, 213, 26); this.digits(ctx, k, 242, I.u.maxHp, [219, 226, 233], 26, this.up, true);
        this.digits(ctx, k, 145, I.sp.mov, [231], 43);
        [['atk', 57], ['def', 71], ['spd', 85]].forEach(([s, y]) => this.statBase(ctx, k, I.st[s], { b: this.baseOf(I, s) }, [210, 217, 224, 231], y));
        const t = I.sp.types || []; if (t[1] != null && t[1] !== t[0]) { ut.draw(ctx, t[0], 170, 98, k); ut.draw(ctx, t[1], 206, 98, k); } else ut.draw(ctx, t[0], 206, 98, k);   // one type = right slot only
        ut.draw(ctx, I.mv.type, 203, 129, k);
        drawRole(ctx, this.small, 'body', I.mv.power > 0 ? String(I.mv.power) : '-', 238, 141, k, { align: 'r' });   // Power as a number (the 1..5 stars were removed, levels design: numbers only)
        at(213, 169, 139);
        const sh = this.getGame().S.data.shapes[I.mv.shape], offs = this.getGame().S.data.range.offsets;
        GRID_CELLS.forEach((t, j) => { if (sh && (sh.mask >>> t) & 1) at(214, GRID_POS[j][0], GRID_POS[j][1]); });
        if (this.getGame().levels) this.getUi()?.docks?.stageChips(ctx, k, I.u, 6, 178, 240, false);   // T3: stat stage chips ("Atk+2 Def-1")
        tx(nameRuns(big, I.pname, I.u.gender, { maxDs: 112 }), 138, 5); tx(I.mv.name, 177, 111, sm, { ...ink, box: [177, 225, 111, 123], clip: true }); tx(I.abName, 177, 156, sm, { ...ink, box: [177, 225, 156, 168], clip: true });   // move / ability names: cell 117 label tabs end at x 170 (Move) / 173 (Ability) (art cols 38 / 41 + 132), so origin 177 = 4 px clear of the wider tab; text slot origin itself is not traced ( [?]) [G]   // positions [?]
    
      }
    }
    this.tipRows = this.tab === 0 && this.getGame().levels ? this.lvRows : this.tab === 0 ? [I.skill >= 0 && I.skill < 0x49 && { kind: 'skill', id: I.skill, title: this.getCore().skillDef(this.getGame().S, I.skill)?.name || '', r: [12, 111, 102, 24], cue: [15 + Math.min(sm.width(this.getCore().skillDef(this.getGame().S, I.skill)?.name || ''), 82) + 3, 120] }, I.item >= 0 && { kind: 'item', id: I.item, title: this.getGame().S.data.items?.[I.item]?.name || '', r: [12, 138, 102, 25], cue: [15 + Math.min(sm.width(this.getGame().S.data.items?.[I.item]?.name || 'Item ' + I.item), 82) + 3, 148] }]
      : this.tab === 2 && this.getGame().levels && I.u.level != null ? this.lvRows : this.tab === 2 ? [{ kind: 'move', id: I.mvId, title: I.mv.name, move: I.mv, r: [166, 113, 84, 14], cue: [177 + Math.min(sm.width(I.mv.name), 48) + 3, 110] }, I.ab >= 0 && I.ab < 0x80 && { kind: 'ability', id: I.ab, title: I.abName || '', r: [166, 157, 84, 11], cue: [177 + Math.min(sm.width(I.abName || ''), 48) + 3, 155] }] : [];
    if (this.tab === 2 && !(this.getGame().levels && I.u.level != null)) this.tipRows.push(...[['HP', 26, I.u.hp + ' / ' + I.u.maxHp], ['Attack', 57, I.st.atk], ['Defense', 71, I.st.def], ['Speed', 85, I.st.spd]].map(([id, y, value]) => ({ kind: 'stat', id, value, r: [150, y - 2, 104, 12], cue: [245, y] })));   // 'i' Tips for the four stats ([G] text, labs/shared/tiptext.js)
    this.tipRows = this.tipRows.filter(Boolean);
    if (cueOn()) for (const t of this.tipRows) this.cue(ctx, k, t.cue[0], t.cue[1]);   // modern "i" cue (option 'Show info cues', default on) in the free right end of the row, moves no ROM element
  }
  /** LEVELS Pokemon page (design choice, not ROM; the ROM rows Link / Energy / Strength / Attack / Defense / Speed / move stars are replaced): own cream panel in the ROM font, one row per stat on the same x grid, the 'i' chip
   *  directly after each label on the same line (never wrapped): Level, HP (bar), Attack, Defense, Sp. Atk, Sp. Def, Speed, Move, the types, the ability, then the 4 moves (type colour bar, name + chip, category icon, power).
   *  Returns the tip rows ({ kind, id, value, r, cue }). Stats = core levelStats (Gen V formula at the unit's level; stat stages are shown by the chip line under the art). */
  levelsPage(ctx, k, I, at, tx, sm, ink) {
    const core = this.getCore(), g = this.getGame(), S = g.S, ut = this.ut, up = this.up, big = this.font, st = core.levelStats(core.designOf(S.data, I.u.species), I.u.level, I.u.bonus), rows = [];
    const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x * k, y * k, w * k, h * k); };
    // ROM chrome: header tab + corner icon (cell 107 rows 0..22 cropped, its four baked stat rows are NOT used: they cannot hold the levels rows), white backing (cell 106), gold frame lines sampled from cell 107 / 117
    ctx.drawImage(up.img, 115, 0, 123, 23, 132 * k, 1 * k, 123 * k, 23 * k); at(4, 231, 1);
    at(106, 135, 44); R(135, 164, 114, 26, '#ffffff');
    for (const [x, c] of [[132, '#836241'], [133, '#eecd7b'], [134, '#cdac6a'], [252, '#cdac6a'], [253, '#eecd7b'], [254, '#836241']]) R(x, 23, 1, 168, c);
    R(132, 190, 123, 1, '#836241');
    tx(nameRuns(big, I.pname, I.u.gender, { maxDs: 90 }), 138, 5);
    // HP row exactly as the ROM page (label 239, bar 236 / 233, digits 242, '/' 241)
    at(239, 182, 26); at(236, 182, 33); const f = Math.max(0, I.u.hp) / I.u.maxHp, c = up.cells[233]; if (f > 0) ctx.drawImage(up.img, c[0], c[1], Math.max(1, Math.round(c[2] * f)), c[3], (183 + c[4]) * k, (33 + c[5]) * k, Math.max(1, Math.round(c[2] * f)) * k, c[3] * k);
    this.digits(ctx, k, 242, I.u.hp, [194, 201, 208], 26, this.up, true); at(241, 213, 26); this.digits(ctx, k, 242, I.u.maxHp, [219, 226, 233], 26, this.up, true);
    rows.push({ kind: 'stat', id: 'HP', value: I.u.hp + ' / ' + I.u.maxHp, r: [180, 24, 74, 14], cue: [245, 26] });
    if (I.u.status != null && I.u.status !== 0 && up.cells[218]) at(218, 143, 28);
    // ROM-style rows (tan label tab with slanted end + cream bar, pitch 11): the tab carries the label in the ROM font and, for stats, the 'i' chip right after it
    const X = 136, W = 112, bar = (y, tw) => { R(X, y, W, 10, '#ded5c5'); R(X, y + 1, W, 8, '#eee6de'); R(X, y, tw, 10, '#836241'); R(X, y + 1, tw - 1, 8, '#cdac6a'); R(X, y + 1, 1, 8, '#eecd7b'); R(X + tw - 1, y + 1, 1, 8, '#cdac6a'); R(X + tw, y + 1, 1, 8, '#cdac6a'); };
    const lab = (y, t, tw) => { bar(y, tw); tx(t, X + 4, y - 1, sm, { ...ink, fill: '#4a3410' }); };
    const stat = (y, label, value, id) => { lab(y, label, 50); const v = String(value); tx(v, X + W - 4 - sm.width(v), y - 1, sm, { ...ink }); rows.push({ kind: 'stat', id, value, r: [X, y, W, 10], cue: [X + 4 + sm.width(label) + 3, y + 0.5] }); };
    [['Level', I.u.level, 41], ['Attack', st.atk, 52], ['Defense', st.def, 63], ['Sp. Atk', st.spa, 74], ['Sp. Def', st.sdf, 85], ['Speed', st.spe, 96], ['Move', core.moveRange(S, I.u), 107]].forEach(([l, v, y]) => stat(y, l, l === 'Move' && core.moveRangePending(S, I.u) !== undefined ? v + ' (' + core.moveRangePending(S, I.u) + ' at end)' : v, l));
    lab(118, 'Type', 36); [...new Set(I.sp.types || [])].filter(x => x != null).forEach((ty, i) => ut.draw(ctx, ty, X + 40 + i * 36, 118, k));
    if (I.ab >= 0) { const nm = I.abName || '', w = Math.min(sm.width(nm), 52); lab(129, 'Ability', 42); tx(nm, X + 46, 128, sm, { ...ink, box: [X + 46, X + 46 + 52, 128, 139], clip: true }); rows.push({ kind: 'ability', id: I.ab, title: nm, r: [X, 129, W, 10], cue: [X + 46 + w + 3, 129.5] }); }
    if (!moveArt()) loadMoveArt(this.root).then(() => { this.sig = ''; });
    const mu = moveArt(), infos = slotInfos(core, g.pack, S, I.u, null);
    (I.u.moves || []).forEach((mid, i) => {
      const info = infos[i], y = 141 + i * 12; if (!info) return;
      bar(y, 4); R(X, y, 4, 10, TYPE_COL[info.type] || '#888'); const nm = info.name, w = Math.min(sm.width(nm), 62), pw = info.power ? String(info.power) : '-';
      tx(nm, X + 8, y - 1, sm, { ...ink, box: [X + 8, X + 8 + 62, y - 1, y + 10], clip: true });
      if (mu) catIcon(ctx, info.cat, X + W - 20 - sm.width(pw), y, k);
      tx(pw, X + W - 4 - sm.width(pw), y - 1, sm, { ...ink });
      rows.push({ kind: 'movetext', id: mid, title: nm, text: info.desc || '', info, r: [X, y, W, 10], cue: [X + 8 + w + 3, y + 0.5] });
    });
    this.getUi()?.docks?.stageChips(ctx, k, I.u, 6, 178, 120, false);   // stat stage chips under the art, as the ROM-rules page
    return rows;
  }
  /** LEVELS Warlord page (design choice, not ROM): the ROM page's Power / Wisdom / Charisma digits, capacity and type-match icons are gone (no Link / Specialty under levels). One cream panel in the ROM font:
   *  the warrior's name in its current FORM (rank II / III art at holder level 40 / 60), who holds it, then Skill and Passive (name + 'i' chip + description) and the Pokemon's item. A Pokemon without a warrior shows a short note.
   *  Rows re-flow from the top (no gaps whatever is missing). Returns the tip rows. */
  levelsWarlordPage(ctx, k, I, at, tx, sm, ink) {
    const core = this.getCore(), g = this.getGame(), S = g.S, big = this.font, book = this.getBook(), DIM = '#8a7a58', R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x * k, y * k, w * k, h * k); }, rows = [];
    const wrap = t => { const out = []; let c = ''; for (const wd of String(t || '').split(' ')) { const n = c ? c + ' ' + wd : wd; if (c && sm.width(n) > 112) { out.push(c); c = wd; } else c = n; } if (c) out.push(c); return out; };
    { const up = this.up, c = up.cells[113]; ctx.drawImage(up.img, c[0], c[1], c[2], 23, (4 + c[4]) * k, (3 + c[5]) * k, c[2] * k, 23 * k); at(4, 2, 1);   // ROM chrome: header tab of cell 113 (its baked Power / Wisdom / Charisma rows are not used) + corner icon, white backing, gold frame lines
      R(7, 24, 116, 166, '#ffffff'); for (const [x, col] of [[4, '#836241'], [5, '#eecd7b'], [6, '#cdac6a'], [123, '#cdac6a'], [124, '#eecd7b'], [125, '#836241']]) R(x, 24, 1, 167, col); R(4, 190, 122, 1, '#836241'); }
    if (!I.wl) { tx('No warrior', 30, 5, big); wrap('This Pokemon holds no warrior: it has no Warrior Skill and no passive. Give it one between battles.').forEach((l, i) => tx(l, 8, 32 + i * 12, sm, { ...ink })); return rows; }
    tx(I.wname, 30, 5, big, { box: [30, 120, 5, 19], clip: true });
    const form = book.get(book.artId(I.u.warlord))?.rank || 1; let y = 30;
    tx('Form', 8, y, sm, { fill: DIM, halo: 'transparent' }); tx(['', 'I', 'II', 'III'][form] || String(form), 121 - sm.width(['', 'I', 'II', 'III'][form] || String(form)), y, sm, { ...ink }); y += 12;
    tx('Holder', 8, y, sm, { fill: DIM, halo: 'transparent' }); { const pr = nameRuns(sm, I.pname, I.u.gender, { maxDs: 80, fill: ink.fill, dark: true }); tx(pr, 121 - Math.min(textWidth(sm, pr), 80), y, sm, { ...ink, box: [40, 121, y, y + 12], clip: true }); } y += 16;
    const block = (label, name, kind, id, text) => {
      tx(label, 8, y, sm, { fill: DIM, halo: 'transparent' }); y += 11;
      const w = Math.min(sm.width(name), 100); tx(name, 8, y, sm, { ...ink, box: [8, 108, y, y + 12], clip: true }); rows.push({ kind, id, title: name, r: [3, y - 1, 122, 12], cue: [8 + w + 3, y - 1] }); y += 13;
      for (const l of wrap(text)) { tx(l, 8, y, sm, { ...ink }); y += 11; } y += 6;
    };
    if (I.skill >= 0) { const sk = core.skillDef(S, I.skill); block('Warrior Skill', sk?.name || '', 'skill', I.skill, this.getUi()?.skillState(I.u).desc || ''); }
    const pid = S.data.passives?.[I.u.warlord]; if (pid) block('Passive', core.passiveName(pid), 'passive', pid, core.passiveText(pid));
    if (I.item >= 0) { const nm = S.data.items?.[I.item]?.name || 'Item ' + I.item; tx('Item', 8, y, sm, { fill: DIM, halo: 'transparent' }); y += 11; const w = Math.min(sm.width(nm), 100); tx(nm, 8, y, sm, { ...ink }); rows.push({ kind: 'item', id: I.item, title: nm, r: [3, y - 1, 122, 12], cue: [8 + w + 3, y - 1] }); }
    return rows;
  }
  cue(ctx, k, x, y) {   // 9 px "i" badge, same look as docks.js cue()
    ctx.fillStyle = '#2a4a7a'; ctx.strokeStyle = '#f2ead8'; ctx.lineWidth = k * 0.7; ctx.beginPath(); ctx.arc((x + 4.5) * k, (y + 4.5) * k, 4.5 * k, 0, 7); ctx.fill(); ctx.stroke();
    if (this.small) drawRole(ctx, this.small, 'chip', 'i', x + 4.5, y - 1, k, { align: 'c', fill: '#f2ead8', halo: 'transparent' });   // ROM small font (FONT RULE, #4)
  }
  /** Tip row under a pointer event: the up-screen row (DS rect) hit, with its DOM rect for Tip placement, or null. */
  tipAt(ev) {
    if (!this.L?.up || !this.tipRows?.length) return null; const c = this.dc.canvas, r = c.getBoundingClientRect(), sx = r.width / c.width, sy = r.height / c.height, k = this.L.k;
    const [x, y] = toScreen(this.L.up, k, (ev.clientX - r.left) / sx, (ev.clientY - r.top) / sy);
    for (const t of this.tipRows) { const [bx, by, w, h] = t.r; if (x >= bx && y >= by && x < bx + w && y < by + h) { const q = new DOMRect(r.left + (this.L.up.x + bx * k) * sx, r.top + (this.L.up.y + by * k) * sy, w * k * sx, h * k * sy); return [t, q]; } }
    return null;
  }
  showTip(t, rect, pin) { if (t.kind === 'movetext') { Tip.hide(); if (!pin) return this.hoverMoveCard(t, rect); this.closeHoverCard(); return this.openMoveCard(t); } /* hover: the same card floats beside the row; click / tap opens it as a modal (Esc / outside / Close) */ if (t.kind === 'stat') return Tip.note(rect, statText(t.id, t.value), { pin }); Tip.show(t.kind, t.id, rect, { title: t.title, move: t.move || null, pin }); }
  /** The FULL move card (moveui.js, the battle panel's own card) as a modal over the Info screen: click / tap on a move row. */
  openMoveCard(t) {
    this.closeMoveCard(); if (!t.info || !moveArt()) return;
    this.modal = moveCardModal(this.host, this.getGame(), t.id, t.info, { onClose: () => { this.modal = null; } }).el;
  }
  /** Mouse hover on a move row (after the 150 ms delay): the same full card, floating beside the row; one at a time; gone when the pointer leaves the row (closeHoverCard) or on click (modal), Esc, tab change, close. */
  hoverMoveCard(t, rect) { this.closeHoverCard(); if (!t.info || !moveArt() || this.modal) return; this.hoverCard = moveCardFloat(this.host, this.getGame(), t.id, t.info, rect); }
  closeHoverCard() { if (this.hoverCard) { this.hoverCard.close(); this.hoverCard = null; } }
  closeMoveCard() { this.closeHoverCard(); if (this.modal) { this.modal.remove(); this.modal = null; } }
  inModal(ev) { return !!this.modal && this.modal.contains(ev.target); }
  baseOf(I, s) { return I.sp[s]; }
  drawLo(ctx, k, I) {
    const lo = this.lo; ctx.drawImage(this.bul.img, 0, 0, 256, 192, 0, 0, 256 * k, 192 * k); ctx.drawImage(this.blKey, 0, 0, 256, 192, 0, 0, 256 * k, 192 * k);
    this.drawRows(ctx, k);
    const btn = (key, state = 0) => { const [c, x, y, w, h] = BTN[key], cell = lo.cells[c + state] ? c + state : c, r = lo.cells[cell]; if (!r) return;
      const hh = r[3];   // the DS letter chips are dropped at export (tools/uiart.py), no draw-time clip
      const dx = Math.round((x + r[4]) * k), dy = Math.round((y + r[5]) * k);
      ctx.drawImage(lo.img, r[0], r[1], r[2], hh, dx, dy, r[2] * k, hh * k);
      if (key === 'L' || key === 'R') {   // plain arrow on the tab-arrow body (the letter OAM is dropped at export, tools/uiart.py)
        ctx.fillStyle = '#fff'; const mx = dx + (r[2] / 2) * k, my = dy + (r[3] / 2) * k, d = key === 'L' ? -1 : 1;
        ctx.beginPath(); ctx.moveTo(mx + 3 * d * k, my); ctx.lineTo(mx - 2 * d * k, my - 3 * k); ctx.lineTo(mx - 2 * d * k, my + 3 * k); ctx.fill();
      } };
    this.drawTeam(ctx, k); btn('back'); btn('enemy');
    ['t0', 't1', 't2'].forEach((t, j) => btn(t, this.tab === j ? 1 : 0));
  }
  /** Team overview [own design, labs/skirmish/infolower_mock.html variant C]: one DS-blue panel beside each roster row (same y): name, Link, HP bar + numbers, status when afflicted. */
  drawTeam(ctx, k) {
    const X = 86, W = 168, RH = 26, d = this.getGame().S.data, core = this.getCore(), R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x * k, y * k, w * k, h * k); };
    const T = (t, x, y, f, o) => drawRole(ctx, f, fontRole(f), String(t), x, y, k, o);
    for (let r = 0; r < ROW_VIS && this.scroll + r < this.units.length; r++) {
      const u = this.units[this.scroll + r], sel = this.scroll + r === this.i, y = ROW_Y0 + ROW_PITCH * r, f = Math.max(0, u.hp) / u.maxHp, name = this.getGame().names.get(u.id)?.name || d.species[u.species].name;
      R(X, y, W, RH, sel ? '#ffd860' : '#e8eef8'); R(X + 1, y + 1, W - 2, RH - 2, '#4a6ab8'); R(X + 3, y + 3, W - 6, RH - 6, sel ? '#3a52b0' : '#1c2c66');
      drawRole(ctx, this.font, 'title', nameRuns(this.font, name.slice(0, 9), u.gender, { fill: u.status ? '#ffb060' : '#ffffff' }), X + 6, y + 7, k);   // status colours the name
      T(u.hp + '/' + u.maxHp, X + 80, y + 3, this.small); R(X + 80, y + 14, 48, 5, '#0c1440'); R(X + 81, y + 15, 46 * f, 3, f > .5 ? '#58d868' : f > .2 ? '#f0c030' : '#e84848');
      if (this.getGame().levels && u.level != null) { T('Level', X + 134, y + 3, this.small, { fill: '#9fc0ff' }); T(u.level, X + W - 6, y + 3, this.small, { align: 'r' }); } else { T('Link', X + 134, y + 3, this.small, { fill: '#9fc0ff' }); T(u.link, X + W - 6, y + 3, this.small, { align: 'r' }); }   // LEVELS: Level instead of Link T('Str', X + 134, y + 14, this.small, { fill: '#9fc0ff' }); T(core.unitStrength(d, u, 0), X + W - 6, y + 14, this.small, { align: 'r' });
    }
  }
  /** Roster rows (live real_info / info_tap_row0 [E]): one 81x26 frame (info_lo cell 88) per unit, warlord head left, Pokemon icon right, 9x9 marker (info_lo2 cell 0 at +66,+3);
   *  the selected row uses the yellow-border frame cell 91 (82x27 at -1,-1) instead of 88. Pitch 28, first row y 1 and the visible row count are [OBS] / [?] (rows beyond the tutorial's 2 not captured). */
  drawRows(ctx, k) {
    const lo = this.lo, n = this.units.length, vis = ROW_VIS;
    this.scroll = Math.max(0, Math.min(this.scroll || 0, Math.max(0, n - vis)));
    if (this.i < this.scroll) this.scroll = this.i; else if (this.i >= this.scroll + vis) this.scroll = this.i - vis + 1;
    for (let r = 0; r < vis && this.scroll + r < n; r++) {
      const u = this.units[this.scroll + r], y = ROW_Y0 + ROW_PITCH * r;
      const sel = this.scroll + r === this.i; lo.draw(ctx, sel ? 91 : 88, 0, y, k);   // 91 = the whole frame with the yellow border (not an overlay)
      const clip = (url, x) => { const im = this.img(url); if (!im) return; ctx.save(); ctx.beginPath(); ctx.rect(x * k, (y + 3) * k, 32 * k, 19 * k); ctx.clip(); ctx.imageSmoothingEnabled = false; ctx.drawImage(im, x * k, (y + 3) * k, 32 * k, 32 * k); ctx.restore(); };   // the 32x32 icon holds a 32x19 picture in its top rows (measured) that fills the frame's inner field rows 3..21 of cell 88 (no grey bar, as in the capture s_info_t1)
      const head = u.warlord >= 0 ? this.getBook()?.headUrl(u.warlord) : null; if (head) clip(head, 3);
      clip(`${this.root}stills/stl_pokemon_s/${String(this.pokemon[u.species].index - 1).padStart(3, '0')}.png`, 35);
      // 9x9 marker box (info_lo2 cell 0) removed by decision: empty white box on every portrait
    }
    if (n > vis) { const th = ROW_PITCH * vis - 4; ctx.fillStyle = 'rgba(60,40,10,.45)'; ctx.fillRect(82 * k, (ROW_Y0 + th * this.scroll / n) * k, 2 * k, th * vis / n * k); }   // scroll bar [own, not in the ROM]
  }
  rowAt(x, y) { if (x < 0 || x >= 82 || y < ROW_Y0) return -1; const r = Math.floor((y - ROW_Y0) / ROW_PITCH), i = (this.scroll || 0) + r; return r < ROW_VIS && i < this.units.length ? i : -1; }

  // ---------- input ----------
  setTab(t) { Tip.hide(); this.closeMoveCard(); this.tab = (t + 3) % 3; this.sig = ''; }
  act(code) {
    if (code === 'back') { if (Tip.open) Tip.hide(); else this.resolve?.(); }   // Esc / Back: a Tip first, then the screen
    else if (code === 'L') this.setTab(this.tab - 1); else if (code === 'R') this.setTab(this.tab + 1);
    else if (code === 'enemy') { this.enemy = !this.enemy; this.i = 0; this.scroll = 0; this.list(); if (this.enemy) this.tab = 2; }
    else if (code[0] === 't') this.setTab(+code[1]);
    else if (code === 'prev' || code === 'next') { this.i = (this.i + (code === 'next' ? 1 : this.units.length - 1)) % this.units.length; }
    this.sig = '';
  }
  hitBtn(x, y) { for (const [key, [, bx, by, w, h]] of Object.entries(BTN)) if (x >= bx && y >= by && x < bx + w && y < by + h) return key; return null; }
  /** Touch / pen (hit.js): a finger just outside the art of a lower button (tabs are 15 DS px, about 22 screen px tall) still picks the nearest one within the 44 px minimum. Only used after the exact button and roster-row tests found nothing, so rows never lose taps. Mouse: null. */
  hitBtnSloppy(x, y) { return nearestSloppy(Object.entries(BTN).map(([id, [, bx, by, w, h]]) => ({ id, x: bx, y: by, w, h })), x, y, this.L.k, window.devicePixelRatio || 1, hitMin()); }
  /** Touch audit (labs/shared/touchaudit.js): the lower buttons as layout-px rects. */
  auditTargets() {
    if (!this.open || !this.L?.lo) return []; const c = this.dc.canvas, r = c.getBoundingClientRect(), sx = r.width / c.width, sy = r.height / c.height, k = this.L.k, dpr = window.devicePixelRatio || 1, hm = hitMin();
    return Object.entries(BTN).map(([id, [, bx, by, w, h]]) => ({ label: 'info-' + id, x: r.left + (this.L.lo.x + bx * k) * sx, y: r.top + (this.L.lo.y + by * k) * sy, w: w * k * sx, h: h * k * sy, slopX: slopDS(w, k, dpr, hm) * k * sx, slopY: slopDS(h, k, dpr, hm) * k * sy }));
  }
  bind() {
    addEventListener('pointermove', ev => {   // hover Tip with the 200 ms delay of the plate rows; touch has no hover
      if (!this.open || this.modal || ev.pointerType !== 'mouse') return; const h = this.tipAt(ev), key = h ? h[0].kind + ':' + h[0].id + ':' + h[0].r[1] : null; if (key === this.hoverKey) return; this.hoverKey = key; clearTimeout(this.hoverT);
      if (h) this.hoverT = setTimeout(() => this.showTip(h[0], h[1], false), h[0].kind === 'movetext' ? 150 : 200); else { Tip.leave(); this.closeHoverCard(); }
    }, true);
    document.addEventListener('pointerleave', () => { clearTimeout(this.hoverT); this.hoverKey = null; this.closeHoverCard(); }, true);   // pointer left the page / window: no hover card is left behind
    addEventListener('pointerup', ev => { if (!this.open || ev.button !== 0 || this.modal) return; const h = this.tipAt(ev); if (h) { ev.stopImmediatePropagation(); this.showTip(h[0], h[1], true); } }, true);   // click / tap pins it (Esc or an outside click closes)
    addEventListener('pointerdown', ev => {   // click OFF the two screens closes Info like Esc: an open Tip closes first, then Info; Tip / buttons / rows (inside the screens) never close it
      if (!this.open || ev.button !== 0 || !this.L || ev.target.closest?.('.tip') || this.inModal(ev)) return;
      const c = this.dc.canvas, r = c.getBoundingClientRect(), sx = r.width / c.width, sy = r.height / c.height, k = this.L.k;
      const inside = s => ev.clientX >= r.left + s.x * sx && ev.clientX < r.left + (s.x + 256 * k) * sx && ev.clientY >= r.top + s.y * sy && ev.clientY < r.top + (s.y + 192 * k) * sy;
      if (inside(this.L.up) || inside(this.L.lo)) return;
      ev.stopImmediatePropagation(); ev.preventDefault(); swallowClick();
      if (Tip.open) Tip.hide(); else this.resolve?.();
    }, true);
    addEventListener('keydown', ev => {
      if (!this.open || ev.ctrlKey || ev.metaKey || ev.altKey) return; ev.stopImmediatePropagation(); ev.preventDefault(); if (this.hoverCard && ev.key === 'Escape') { this.closeHoverCard(); return; } if (this.modal) { if (ev.key === 'Escape' || ev.key === 'Backspace' || ev.key === 'Enter') this.closeMoveCard(); return; }
      const m = { Escape: 'back', Backspace: 'back', b: 'back', q: 'L', Q: 'L', e: 'R', E: 'R', ArrowLeft: 'L', ArrowRight: 'R', c: 'enemy', C: 'enemy', ArrowUp: 'prev', ArrowDown: 'next' }[ev.key]; if (m) this.act(m);
    }, true);
    addEventListener('pointerup', ev => {
      if (!this.open || ev.button !== 0 || !this.L || this.inModal(ev)) return; if (this.modal) return; ev.stopPropagation(); const c = this.dc.canvas, r = c.getBoundingClientRect();
      const [x, y] = toScreen(this.L.lo, this.L.k, (ev.clientX - r.left) * c.width / r.width, (ev.clientY - r.top) * c.height / r.height), key = this.hitBtn(x, y); if (key) this.act(key); else { const r = this.rowAt(x, y); if (r >= 0) { this.i = r; this.sig = ''; } else { const sk = this.hitBtnSloppy(x, y); if (sk) this.act(sk); } }
    }, true);
    addEventListener('wheel', ev => {
      if (!this.open || !this.L || this.inModal(ev)) return; ev.preventDefault(); ev.stopPropagation();
      this.scroll = Math.max(0, Math.min((this.scroll || 0) + Math.sign(ev.deltaY), Math.max(0, this.units.length - ROW_VIS))); this.sig = '';
    }, { capture: true, passive: false });
    addEventListener('contextmenu', ev => { if (this.open && this.modal) { ev.preventDefault(); ev.stopPropagation(); this.closeMoveCard(); return; } if (this.open) { ev.preventDefault(); ev.stopPropagation(); this.act('back'); } }, true);
  }
}
