// Skirmish upper docks: the DS top screen's army header (U-L / U-R), map / turns tags (U-tags) and unit plate (U-plate),
// drawn from the ROM art in the HUD `up` atlas and the stills at whole device pixels, anchored to the window corners (kit: shared/dsui).
// Cells, sizes and digit sets are [C]. The positions inside a dock are [OBS]
// (header and tags: measured on the original's screen; the plate sprites follow [C], its text / portrait positions are [OBS]) and the art-less parts (tag shapes)
// are flat [G] stand-ins.
import { Speed } from './speed.js';
import { debugOn } from '../shared/debugmode.js';
import { hpNumStyle, readSetting, byId } from '../shared/settingsdef.js';
import { autoHoldMs, canAutoAdvance } from '../shared/automsg.js';
import { drawDigit } from '../shared/hpdigits.js';
import { CmdPanel } from './cmdpanel.js';   // LEVELS: the V2 command column + slot clicks of the info panel
import { drawPanelSlot, drawPanelRow, loadMoveArt, moveArt } from './moveui.js';   // LEVELS (slice E2): the C2 panel; only used while game.levels
import { slotInfos, shownPerm, stageChips, lockChips, critChip, CRIT_COL, STAT_COL } from './levelsbattle.js';
import { tipWaza } from './tip.js';
import { nameRuns } from '../shared/gender.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadStatArt } from '../shared/statarrows.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole, fontRole } from '../shared/text.js';
import { Dock } from '../shared/dsui/dock.js';
import { MsgWindow } from '../shared/dsui/msgwin.js';
import { deviceCanvas, kP } from '../shared/dsui/scale.js';
import { WarlordBook } from '../shared/warlords.js';
import { armyOf, sideLabel } from './army.js';
import { Minimap, MINIMAP_RECT } from './minimap.js';

const UP = { w: 256, h: 192 };
const CLASS_PLATE = [57, 51, 53, 55];               // unit plate by class [C]; 59 = KO
const DIGITS = [134, 144, 154, 164];                // `up` digit sets per class (0x86 / 0x90 / 0x9A / 0xA4)
const HP_LABEL = [133, 131, 132, 130];              // [G] bar track cell per class (130 is the track at (57, 63))
// Ability text origin dx: the HP plate (cell 44 at dx 51, dy 55) reaches dx 153 in the ink rows (57..66: HP rows 2..11, opaque to cell x 102); ink starts 2 px right of that [measured from the atlas]
const AB_X = 155;
const PLATE_X = 9, PLATE_Y = 120, PLATE_Y0 = 0xC1;   // plate origin; the slide runs y = 0xC1 -> 0x78 [C speed [G]]
// Header bust y: the ROM bust sits at y 24 in the 44 px chevron plate (y 22..66) with the Strength pill below it; with the pill dropped (levels) it is centred in the plate (22 + (44 - 32) / 2) [G]
const BUST_Y = 28;
const GRID_CELLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 24, 25, 26, 29];   // range table slots shown by the 14 grid diamonds, in object order [C]
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };

export class UpperDocks {
  constructor({ root, getStage, getGame, getUi, book, pokemon, core }) {
    Object.assign(this, { root, getStage, getGame, getUi, book, pokemon, core });
    this.infoCues = true;   // Info cues: always on (option removed 2026-11-23)
    this.dirty = true; this.imgs = new Map(); this.bg = 'none';    // 'none' | 'parchment'
    this.host = document.createElement('div'); this.host.id = 'docks'; this.host.style.cssText = 'position:fixed;inset:0;z-index:2;pointer-events:none';
    document.body.appendChild(this.host);
    this.dc = deviceCanvas(this.host, () => { this.dirty = true; });
    this.docks = {
      ul: new Dock('U-L', { x: 0, y: 0, w: 128, h: 66 }, 'tl'),
      ur: new Dock('U-R', { x: 128, y: 0, w: 128, h: 66 }, 'tr'),
      tags: new Dock('U-tags', { x: 0, y: 66, w: 70, h: 40 }, 'tl', 0, 66),
      plate: new Dock('U-plate', { x: 0, y: 116, w: 360, h: 76 }, 'bl'),   // w 360: the levels plate is 281 px wide (C2 panel) + the 52 px V2 command column (cmdpanel.js); the dock is left anchored, so Classic is unchanged
      map: new Dock('U-map', MINIMAP_RECT, 'tr', 0, 66),
      msg: new Dock('MSG', { x: 0, y: 146, w: 256, h: 46 }, 'br'),   // message window: lower screen y 146, same origin as the L-dock [C]
    };
    this.msgwin = new MsgWindow(); this.cmd = new CmdPanel(this);
    this.minimap = new Minimap(root); this.minimap.onload = () => { this.dirty = true; };
    Promise.all([loadAtlas(root, 'cmn'), loadAtlas(root, 'up'), loadAtlas(root, 'usual_up'), loadAtlas(root, 'bg_ikusamap_up'), loadGameFont(root, 'font'), loadGameFont(root, 'small')])
      .then(([mw, up, ut, bgA, font, small]) => { Object.assign(this, { mw, up, ut, bgA, font, small }); this.dirty = true; });
    loadStatArt(root).then(a => { this.statArt = a; this.dirty = true; });   // ROM stat-stage art (art audit A2 / A3); null without a pack: the chips keep their code colours
    const loop = () => { this.msgwin.tick(performance.now()); const mv = Minimap.view(this.getStage?.()); if (mv !== this.mmView) { this.mmView = mv; this.dirty = true; } if (this.dirty || this.msgwin.active || this.msgWas || (this.plateY !== undefined && this.plateY !== (this.getUi()?.subject() ? PLATE_Y : PLATE_Y0))) { this.dirty = false; this.msgWas = this.msgwin.active; this.draw(); } requestAnimationFrame(loop); };
    addEventListener('keydown', e => { if (this.msgwin.active && !this.msgwin.cur.persist && ['Enter', 'z', 'Z', ' '].includes(e.key)) { this.msgwin.advance(); e.stopPropagation(); e.preventDefault(); } }, true);   // A = Enter / Z (+ the lab's Space)
    addEventListener('pointerdown', e => { if (this.msgwin.active && !this.msgwin.cur.persist && e.button === 0) { this.msgwin.advance(); e.stopPropagation(); e.preventDefault(); } }, true);
    // plate rows (move name / ability, DS positions of plate()): a click opens the Info screen on that unit's Pokemon page with the Help popup (details on demand)
    const rowAt = e => {   // which plate row (if any) is under the pointer: [kind, rect]
      if (this.plateY !== PLATE_Y || !this.plateUnit || !this.onRow || this.host.hidden) return null;
      const c = this.dc.canvas, r = c.getBoundingClientRect(), W = c.width, H = c.height, kk = kP(W, H), [x, y] = this.docks.plate.toDS(W, H, kk, (e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height);
      const dx = x - PLATE_X, dy = y - PLATE_Y, lv = this.getGame()?.levels;
      if (lv && this.c4() && dx >= 149 && dx < 231 && dy >= 4 && dy < 60) { const i = Math.floor((dy - 4) / 14); return (dy - 4) - i * 14 < 13 ? ['slot' + i, this.rowRect(r, W, H, kk, 4 + i * 14, 149, 82, 13)] : null; }   // C4 rows
      if (lv && !this.c4() && dx >= 149 && dx < 275 && dy >= 5 && dy < 55) {   // LEVELS C2 panel: the four slots (62x24 at x 149 + 64 col, y 5 + 26 row)
        const col = Math.floor((dx - 149) / 64), row = Math.floor((dy - 5) / 26), i = row * 2 + col; if (col < 2 && row < 2 && (dx - 149) - col * 64 < 62 && (dy - 5) - row * 26 < 24) return ['slot' + i, this.rowRect(r, W, H, kk, 5 + row * 26, 149 + col * 64, 62, 24)];
        return null;
      }
      if (lv && dx >= 4 && dx < 51 && dy >= 55 && dy < 68 && this.plateUnit.warlord >= 0 && this.getGame().S.data.passives?.[this.plateUnit.warlord]) return ['passive', this.rowRect(r, W, H, kk, 55, 4, 47, 13)];
      if (dx < 140 || dx >= 238) return null;
      if (lv) return dy >= (this.c4() ? 60 : 56) && dy < 68 ? ['ability', this.rowRect(r, W, H, kk, 50)] : null;
      return dy >= 14 && dy < 30 ? ['move', this.rowRect(r, W, H, kk, 14)] : dy >= 50 && dy < 66 ? ['ability', this.rowRect(r, W, H, kk, 50)] : null;
    };
    addEventListener('pointerup', e => {
      if (e.button !== 0) return; const h = rowAt(e); if (h) this.onRow(h[0], this.plateUnit, h[1], true);
      // LEVELS: a tap / click on a move slot of a unit that is NOT under control (enemy, allied) pins its move card (read-only) until the next tap elsewhere or on the same slot again; touch has no hover
      const lv = this.getGame()?.levels, cu = this.cmd.unit();
      if (lv && h?.[0].startsWith('slot') && this.plateUnit && cu?.id !== this.plateUnit.id) { const i = +h[0].slice(4), p = this.pinSlot; this.pinSlot = p && p.id === this.plateUnit.id && p.idx === i ? null : { id: this.plateUnit.id, idx: i }; this.dirty = true; }
      else if (this.pinSlot && !this.getStage?.()?.hud?.moveUi?.cardOver) { this.pinSlot = null; this.dirty = true; }
    });   // click / tap: pinned Tip (touch has no hover)
    addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; const h = rowAt(e), k = h ? h[0] : null; if (k === this.hoverRow) return; this.hoverRow = k; const hs = k && k.startsWith('slot') ? +k.slice(4) : null; if (hs !== this.hoverSlot) { this.hoverSlot = hs; this.dirty = true; } clearTimeout(this.hoverT); if (h) this.hoverT = setTimeout(() => this.onRow(h[0], this.plateUnit, h[1], false), 200); else this.onRowLeave?.(); });   // 200 ms hover delay so sweeping across the plate does not flicker Tips   // mouse hover: Tip while over the row
    requestAnimationFrame(loop);
  }
  /** DOM rect (CSS px) of the unit panel including the V2 command column (the attack card sits above it, cmdpanel.js / moveui.js syncPanel). */
  panelRect() { const c = this.dc.canvas, r = c.getBoundingClientRect(), W = c.width, H = c.height, kk = kP(W, H), [ox, oy] = this.docks.plate.origin(W, H, kk), sx = r.width / W, sy = r.height / H; return new DOMRect(r.left + (ox + PLATE_X * kk) * sx, r.top + (oy + PLATE_Y * kk) * sy, 345 * kk * sx, 72 * kk * sy); }
  /** DOM rect of a plate row (DS px dy 14 / 50, 98 x 16) for anchoring the Tip. */
  rowRect(r, W, H, kk, dy, dx0 = 140, rw = 98, rh = 16) { const [ox, oy] = this.docks.plate.origin(W, H, kk), sx = r.width / W, sy = r.height / H; const q = new DOMRect(r.left + (ox + (PLATE_X + dx0) * kk) * sx, r.top + (oy + (PLATE_Y + dy) * kk) * sy, rw * kk * sx, rh * kk * sy); q.avoid = [new DOMRect(r.left + (ox + PLATE_X * kk) * sx, r.top + (oy + PLATE_Y * kk) * sy, 240 * kk * sx, 72 * kk * sy)]; return q; }   // + the whole plate, which the Tip must not cover
  setInfoCues(v) { this.infoCues = v; this.dirty = true; }
  invalidate() { this.dirty = true; }
  /** In Auto battle the window closes itself (msgwin.js Auto timing, 15 updates after the text; no new timing) so no click is needed; Manual waits for A. Result / offer scenes (scenes.js) still need a click. */
  /** Show MSG lines (battlemsg.js formatMsg output) in the message window; resolves when it closes. persist: until closeMsg() (a question). */
  say(lines, opts) { if (!this.font) return Promise.resolve(); this.dirty = true; return this.msgwin.open(this.font, lines, { speed: this.msgSpeed ?? 1, rate: Speed.mult, auto: !!this.getGame()?.auto?.on, ...opts, holdFn: canAutoAdvance(opts) ? chars => autoHoldMs(chars, readSetting(byId('opt-automsg'))) : null, pausedFn: () => this.autoPaused() }); }   // msgSpeed: Settings > Message speed [G scale]
  /** Optional auto-advance (Display > Battle messages) stands still while the tab is hidden or the Settings window is open. */
  autoPaused() { return (typeof document !== 'undefined' && document.hidden) || !!this.getUi?.()?.lower?.getSettings?.()?.open; }
  closeMsg() { this.msgwin.close(); this.dirty = true; }
  setBackground(v) { this.bg = v; this.dirty = true; }
  show(on) { this.host.hidden = !on; }
  /** stills image (stl_busho_m / stl_pokemon_m ...) by URL; null until loaded (redraws when it arrives) */
  img(url) {
    if (!url) return null;
    if (!this.imgs) this.imgs = new Map();
    let e = this.imgs.get(url);
    if (!e) { e = { im: null }; this.imgs.set(url, e); const i = new Image(); i.onload = () => { e.im = i; this.dirty = true; }; i.onerror = () => console.warn('[docks] image missing', url); i.src = url; }
    return e.im;
  }
  bust(wid) {
    try { const w = this.book?.get(this.book.artId(wid)); return w ? this.img(`${this.root}stills/stl_busho_m/${String(WarlordBook.bustRecord(w.portrait)).padStart(3, '0')}.png`) : (console.warn('[docks] no bust record for warlord', wid), null); }
    catch (e) { console.warn('[docks] bust failed for warlord', wid, e); return null; }   // never throw from a draw
  }
  icon(sp) { return this.img(`${this.root}stills/stl_pokemon_m/${String(this.pokemon[sp].index - 1).padStart(3, '0')}.png`); }

  /** Warlord name as the header and plate print it: the name only, no rank numeral (the player character keeps the book's label). */
  wname(id) { const w = this.book.get(id); return w ? w.name : this.book.label(id); }   // ROM name_id 209 = "Player" for ids 0..5 (no gender tag on the plate)

  /** The army of a side: leader warlord (first unit with one, skirmish default [lab]), name. (The ROM's Strength total is dropped under levels: design choice, not ROM.) */
  army(S, side) {
    const us = S.units.filter(u => u.side === side && u.hp > 0), lead = S.units.filter(u => u.side === side && u.warlord >= 0).reduce((b, u) => (!b || ((u.level ?? 0) * 1e4 + u.maxHp) > ((b.level ?? 0) * 1e4 + b.maxHp) ? u : b), null) || undefined;   // the highest-level Pokemon's warrior names the army (no Strength under levels) (army.js setArmyNames)
   
    const info = this.getGame()?.sideInfo, ov = info?.[side];   // run mode: a plain trainer's borrowed warlord (runmode.trainerIdentity); run battles are never 'Wild'
    const wild = !lead && !ov && !info && us.length ? us[0] : null;   // no warlord on the side (wild Pokemon): "Wild <species>" and the species' art stand in for the name and bust [lab, user request]
    return { cls: armyOf(side), lead: lead || (ov ? { warlord: ov.warlord } : undefined), wild, name: sideLabel(side).replace(/ \([^)]*\)/, ''), /* lab-only player labels drop their (female) / (male) tag to fit the name bar */ };
  }

  draw() {
    const { ctx, canvas } = this.dc, g = this.getGame();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!this.up || !this.font || !g?.S) return;
    const W = canvas.width, H = canvas.height, k = kP(W, H), S = g.S, order = S.rules.turnOrder;
    this.k = k;
    const left = this.army(S, order[0]), right = this.army(S, order[1] ?? order[0]);
    const D = this.docks, wrap = (d, fn) => c => { this.backdrop(c, k, d.src); fn(c); };
    D.ul.draw(ctx, W, H, k, wrap(D.ul, c => this.header(c, k, left, false)));
    D.ur.draw(ctx, W, H, k, wrap(D.ur, c => this.header(c, k, right, true)));
    D.tags.draw(ctx, W, H, k, wrap(D.tags, c => this.tags(c, k, g)));
    D.map.draw(ctx, W, H, k, c => this.minimap.draw(c, k, g, this.up, this.mmView ?? 0));
    const u = this.getUi()?.subject();
    if (u) this.plateUnit = u;
    if (u && this.pinSlot && this.pinSlot.id !== u.id) this.pinSlot = null;
    // plate slide: y = 0xC1 (off screen) <-> 0x78 [C]; the speed (6 px / frame) and "shows hover, else selection" are [G]: the ROM's choice of subject is not traced
    const want = u ? PLATE_Y : PLATE_Y0;
    if (this.plateY === undefined) this.plateY = PLATE_Y0;
    if (this.plateY !== want) { this.plateY += Math.sign(want - this.plateY) * Math.min(6, Math.abs(want - this.plateY)); this.dirty = true; }
    if (this.plateUnit && this.plateY < PLATE_Y0) D.plate.draw(ctx, W, H, k, wrap(D.plate, c => this.plate(c, k, g, this.plateUnit, this.plateY)));
    if (this.msgwin.active) D.msg.draw(ctx, W, H, k, c => this.msgwin.draw(c, k, this.mw, this.font, performance.now()));
  }

  /** Option "Parchment behind docks": the upper BG strip (`04_00_BG_ikusamap_up`, 32 px wide, tiled across [L]) behind a dock. */
  backdrop(ctx, k, r) {
    if (this.bg !== 'parchment' || !this.bgA) return;
    const im = this.bgA.img;
    for (let x = r.x; x < r.x + r.w; x += 32) ctx.drawImage(im, 0, r.y, 32, r.h, x * k, r.y * k, 32 * k, r.h * k);
  }

  /** One half of the army header: name bar, chevron plate with the leader's bust (the ROM Strength label + digits are dropped, design choice). Right half mirrors the left. */
  header(ctx, k, a, right) {
    const up = this.up, f = this.font, ox = right ? 256 : 0, sx = right ? -1 : 1;
    const barCell = right ? 11 : 12, plateCell = right ? 13 : 16;
    up.draw(ctx, barCell, right ? 134 : 0, 0, k);                                                 // name bar objects (0, 0) / (134, 0), chevron plate (0, 20) / (160, 20) [C]
    ctx.save(); ctx.globalAlpha = 0.5; up.draw(ctx, plateCell, right ? 160 : 0, 20, k); ctx.restore();   // the chevron OBJs 13..16 are OAM mode 1 (semi-transparent, a0 bits 10-11 = 1 in the NCER): ROM frame = 0.5 src + 0.5 BG on all three channels [C mode, E 0.5: EVA = EVB = 8, register write not traced]
    const im = a.lead ? this.bust(a.lead.warlord) : a.wild ? this.img(`${this.root}stills/stl_pokemon_l/${String(this.pokemon[a.wild.species].index - 1).padStart(3, '0')}.png`) : null;   // wild: the species' big art instead of the bust
    if (im && a.wild) { const w = 32 * im.width / im.height; ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(im, (right ? 256 - 4 - 32 - w / 2 : 2 + 32 - w / 2) * k, BUST_Y * k, w * k, 32 * k); ctx.restore(); }   // aspect kept, centred in the bust slot
    else if (im) { ctx.save(); ctx.imageSmoothingEnabled = false; if (right) { ctx.translate((256 - 4) * k, 0); ctx.scale(-1, 1); ctx.drawImage(im, 0, BUST_Y * k, 64 * k, 32 * k); } else ctx.drawImage(im, 2 * k, BUST_Y * k, 64 * k, 32 * k); ctx.restore(); }
    drawRole(ctx, f, fontRole(f), a.wild ? a.name : a.name + "'s Team", right ? 154 : 4, 4, k, { align: 'l', box: right ? [150, 251] : [2, 119] });                  // "%s%s" with "'s Army", left aligned at (4, 4) / (154, 4) [C]; glyph offset [OBS]
  }
  /** Number from an `up` digit set: ten cells per class (0 at the base, `1` is the narrow cell, advance = cell width + 1). */
  digits(ctx, k, n, base, x, y, rightAlign, slot) {
    const s = String(Math.max(0, Math.floor(n))), up = this.up, adv = ch => slot || up.size(base + +ch)[0] + 1;
    let w = 0; for (const ch of s) w += adv(ch);
    let cx = rightAlign ? x - w : x;
    for (const ch of s) { up.draw(ctx, base + +ch, cx, y, k); cx += adv(ch); }
  }

  /** Map name tag `up` 19 at (0, 70) with its text at (3, 70); Turns tag `up` 17 at (0, 88), digits (22-set, 7 px slots) from x 41, y 92, no label text [C].
   *  The 22-set base cell and the digit order are [G] (cells 22..31 by analogy with the other sets). */
  tags(ctx, k, g) {
    const t = this.small, name = (g.mapEntry?.name || g.mapEntry?.id || '').split(' · ')[0], up = this.up;
    const showMap = !g.runMode || debugOn();   // single-player run: no theme / map id for players (design choice, not ROM); debug mode and the Skirmish lab keep it
    let y = 70;   // the tags that are present stack from y 70 at the ROM pitch of 18 (map 70, turns 88 [C]); a hidden Map name tag leaves no hole, Turns left moves up to 70
    if (showMap) { up.draw(ctx, 19, 0, y, k); if (t) drawRole(ctx, t, fontRole(t), name, 3, y, k, { fill: '#3a3a3a', halo: 'transparent', box: [2, 51] }); y += 18; }
    up.draw(ctx, 17, 0, y, k);
    this.digits(ctx, k, this.core.turnsLeft(g.S), 22, 41, y + 4, false, 7);
  }

  /** The unit plate (/ layout, [C]): class plate cell 57 / 51 / 53 / 55 (KO 59) is the whole 238 px body; the other
   *  sprites sit at the dx / dy of the table there from the plate origin (9, y). Portraits and text positions are [OBS] (not sprite objects). */
  plate(ctx, k, g, u, y0 = PLATE_Y) {
    const up = this.up, S = g.S, d = S.data, sp = d.species[u.species], mv = d.moves[sp.move], cls = u.hp > 0 ? armyOf(u.side) : 4;
    const cell = u.hp > 0 ? CLASS_PLATE[cls] : 59, big = this.font, sm = this.small;
    const ox = PLATE_X, oy = y0, at = (c, dx, dy) => up.draw(ctx, c, ox + dx, oy + dy, k);
    const lv = g.levels && u.level != null;   // LEVELS (slice E2): Lv instead of Link, the 2x2 move slots (C2), a plate body widened to 281 px
    at(cell, 0, 0); if (lv && !this.c4()) this.levelsBack(ctx, k, cls, ox, oy);
    if (lv) { drawRole(ctx, this.small, 'label', 'Lv ' + u.level, ox + 112, oy + 34, k, { box: [ox + 110, ox + 147] }); }
    else { const t = String(u.link); [...t].forEach((ch, i) => at(81 + +ch, 149 + 10 * (3 - t.length + i), 4)); at(91, 179, 3); }   // Link %: digit cells 81 (0) .. 90 (9) in slots dx 149 / 159 / 169, '%' = 91 [C digit order L], right-aligned [G]
    if (!lv || this.c4()) at(80, 152, 28); at(60, 149, 54);                                                              // move panel backdrop, ability plate
    const nm = g.names.get(u.id), wl = u.warlord >= 0 && this.book ? this.wname(u.warlord) : '';
    if (wl) { drawRole(ctx, big, 'title', wl, ox + 7, oy, k, { box: [ox + 7, ox + 66], clip: true }); drawRole(ctx, big, 'title', '/', ox + 67, oy, k); }       // text-object origins [C]; glyph offset inside the canvas [OBS] open
    drawRole(ctx, big, 'title', nameRuns(big, nm.name, u.gender, { maxDs: 120 }), ox + 75, oy, k, { box: [ox + 75, ox + 195], clip: true });   // + the ROM font's male / female sign right after the name
    const bm = u.warlord >= 0 && this.bust(u.warlord), ic = this.icon(u.species);
    if (bm) { ctx.imageSmoothingEnabled = false; ctx.drawImage(bm, (ox + 4) * k, (oy + 21) * k, 64 * k, 32 * k); }   // whole 64 x 32 bust [OBS frame x 12, y 139]
    if (ic) { ctx.imageSmoothingEnabled = false; ctx.drawImage(ic, (ox + 71) * k, (oy + 21) * k, 32 * k, 32 * k); }  // Pokemon image x 80 [OBS]
    at(7, 4, 40); at(7, 72, 40);   // portrait frame coins (up 7): ROM objects +0x23E8 / +0x2460 come AFTER the portrait images (+0x20D0 / +0x21D0) in the plate's object list, so they sit ON TOP of the image's bottom-left corner (the lab drew them first, so a wide Pokemon covered the coin) [C draw order L]
    const ut = this.ut; if (ut) { ut.draw(ctx, sp.types[0], ox + 112, oy + 22, k); if (!lv) ut.draw(ctx, mv.type, ox + 197, oy + 30, k); }   // type badges (cell = type id [L]); the Pokemon's own type below
    if (!lv) this.rangeGrid(ctx, k, d, mv, ox, oy);
    if (this.infoCues && !lv) for (const cy of [15, 51]) this.cue(ctx, k, ox + 226, oy + cy);   // ROM-mode plate: at the free right end of the move / ability rows (LEVELS: the ability chip follows its name, below)   // modern "i" cue (option, default on), inside the plate at the free right end of the rows, moves no ROM element
    if (lv) { this.slotPanel(ctx, k, g, u, ox, oy); const cu = this.cmd.unit(); if (cu) this.cmd.draw(ctx, k, cu, ox, oy); } else drawRole(ctx, this.small, 'body', mv.power > 0 ? String(mv.power) : '-', ox + 238, oy + 44, k, { align: 'r' });   // ROM-mode plate: Power as a number (stars removed)
    this.hp(ctx, k, u, cls === 4 ? 0 : cls, ox, oy, lv);
    if (lv) this.stageChips(ctx, k, u, ox + 108, oy + 44, 44, true);   // stat-stage chips AFTER the HP plate (cell 44 reaches x 163 from y 55) and between the Lv line (y 34..44) and the plate: never clipped by it
    // text on top of the HP plate: its diagonal right end (cell 44, x 156..163) reaches the text origin (161); the ROM text is not covered by it [C hp 0x1504 vs text +0x6F8/+0x7E4; draw order L]
    if (sm) {
      if (!lv) drawRole(ctx, sm, 'body', mv.name, ox + 151, oy + 17, k, { fill: '#3a2a10', halo: 'transparent', box: [ox + 151, ox + 223, oy + 17, oy + 28] });   // origin [C]; glyph offset [OBS]
      const pid = lv && u.warlord >= 0 ? S.data.passives?.[u.warlord] : null;   // LEVELS: the warrior's passive, name + 'i' chip left of the HP plate; click / hover = its Tip
      if (pid) { const pn = this.core.passiveName(pid), full = sm.width(pn), chip = this.infoCues && full <= 34, w = Math.min(full, chip ? 34 : 50); drawRole(ctx, sm, 'body', pn, ox + 4, oy + 55, k, { fill: '#3a2a10', halo: 'transparent', box: [ox + 4, ox + 4 + w, oy + 55, oy + 67], clip: true }); if (chip) this.cue(ctx, k, ox + 4 + w + 2, oy + 56); }
      const ab = this.getUi()?.abilityName(this.core.activeAbility(S, u));
      if (ab && lv) {   // LEVELS: the 2x2 slots end at oy + 55, so the ability row sits at oy + 56 and its 'i' chip follows the name on the same line (never wrapped, never under a slot); a long name is cut 13 px earlier to leave the chip room
        const ay = this.c4() ? 60 : 56, room = this.infoCues ? 210 : 223, w = Math.min(sm.width(ab), room - AB_X);
        drawRole(ctx, sm, 'body', ab, ox + AB_X, oy + ay, k, { fill: '#3a2a10', halo: 'transparent', box: [ox + AB_X, ox + room, oy + ay, oy + ay + 12], clip: true });
        if (this.infoCues) this.cue(ctx, k, ox + AB_X + w + 3, oy + ay + 1);
      } else if (ab) drawRole(ctx, sm, 'body', ab, ox + AB_X, oy + 54, k, { fill: '#3a2a10', halo: 'transparent', box: [ox + AB_X, ox + 223, oy + 54, oy + 68], clip: true });   // USER DEVIATION from ROM x 152: starts on the light background
    }
  }
  /** LEVELS T3: the unit's non-zero stat stages as coloured chips ("A+2 D-1"; short = 1-2 letters for the plate, else full names), left to right inside [x, x + w]. */
  stageChips(ctx, k, u, x, y, w, short) {
    const L = { atk: 'A', def: 'D', spa: 'SA', sdf: 'SD', spe: 'Sp', acc: 'Ac', eva: 'Ev' }, N = { atk: 'Atk', def: 'Def', spa: 'SpA', sdf: 'SpD', spe: 'Spe', acc: 'Acc', eva: 'Eva' }; let cx = x;
    const art = this.statArt;   // ROM art (shared/statarrows.js): Atk / Def / Spe / Acc have a battle-text cell (lo 322..333); SpA / SpD / Eva do not (kept: our colour, our text)
    if (u.sub > 0) { const t = short ? 'Decoy ' + u.sub : 'Decoy: ' + u.sub + ' HP'; if (cx + this.small.width(t) <= x + w) { drawRole(ctx, this.small, 'body', t, cx, y, k, { fill: '#ff9ad5' }); cx += this.small.width(t) + 4; } }   // DESIGN Substitute (guard.ts): the decoy's HP, first chip
    for (const c of stageChips(u)) {
      const romCol = art?.colour(c.stat, c.n > 0);
      if (!short && romCol) {   // Info: the stat word (game font, the chevron's ROM colour) + the ROM double chevron (14 x 16, at whole scale), + the count when it is 2 or more
        const cnt = Math.abs(c.n) > 1 ? String(Math.abs(c.n)) : '', nm = w < 150 ? L[c.stat] : N[c.stat], tw = this.small.width(nm), cw = cnt ? this.small.width(cnt) + 1 : 0;
        if (cx + tw + 2 + art.width(c.stat, c.n > 0, true) + cw > x + w) break;
        drawRole(ctx, this.small, 'body', nm, cx, y + 1, k, { fill: romCol }); cx += tw + 2;   // narrow strip (the Pokemon page, 120 px): the 1-2 letter names
        cx += art.draw(ctx, c.stat, c.n > 0, cx, y - 2, k, true);
        if (cnt) { drawRole(ctx, this.small, 'body', cnt, cx + 1, y + 1, k, { fill: romCol }); cx += cw; }
        cx += 3; continue;
      }
      const t = (short ? L : N)[c.stat] + (c.n > 0 ? '+' : '') + c.n; if (cx + this.small.width(t) > x + w) break; drawRole(ctx, this.small, 'body', t, cx, y, k, { fill: romCol || STAT_COL[c.stat] }); cx += this.small.width(t) + 3;   // plate: no room for the 16 px chevron (10 px row above the HP plate), so the ROM colour only
    }
    const cc = critChip(u);   // DESIGN Focus Energy: 'Crit +2' (plate: 'Crit+2') after the stat chips, same text style (no ROM chevron exists for it)
    if (cc) { const t = short ? 'Crit+' + cc.n : 'Crit +' + cc.n; if (cx + this.small.width(t) <= x + w) { drawRole(ctx, this.small, 'body', t, cx, y, k, { fill: CRIT_COL }); cx += this.small.width(t) + 3; } }
    for (const c of lockChips(u)) { const t = (short ? c.name.slice(0, 3) : c.name) + ' ' + c.turns; if (cx + this.small.width(t) > x + w) break; drawRole(ctx, this.small, 'body', t, cx, y, k, { fill: '#c9a0ff' }); cx += this.small.width(t) + 3; }   // DESIGN locks: name + own phases left
  }
  /** LEVELS: the panel variant by window size (user decision): C2 (2x2, 281 px plate) from 1280x720 CSS px, below that the compact C4 list that fits the ROM's 238 px plate. */
  c4() { return false; }   // user 2026-11-15: the 2x2 slot grid (C2) at every window size (kP keeps the 640 x 360 DS minimum, the 353 px panel always fits); the compact 1x4 list (C4) code stays but is never selected
  /** LEVELS: the body behind the 2x2 slots, in code (x 147..283 = the 281 px plate; the ROM's move panel and Link plate are not used here) in the plate's parchment colours [G]. */
  levelsBack(ctx, k, cls, ox, oy) {
    const [o, m, i] = ['#f2ead8', '#8a7a58', '#e0d4b4'];   // the plate's parchment (the move panel's colours)
    for (const [c, a, w, h] of [[o, 0, 136, 56], [m, 1, 134, 54], [i, 2, 132, 52]]) { ctx.fillStyle = c; ctx.fillRect((ox + 147 + a) * k, (oy + 1 + a) * k, w * k, h * k); }
  }
  /** LEVELS C2: the unit's four moves as 2x2 compact slots (62x24) where the ROM's move panel was; the unit being commanded shows its display order (re-order) and greys what cannot be used now; the last used / chosen move has the gold frame. */
  slotPanel(ctx, k, g, u, ox, oy) {
    if (!moveArt()) { loadMoveArt(this.root).then(() => { this.dirty = true; }); return; }
    const infos = slotInfos(this.core, g.pack, g.S, u, tipWaza()), perm = shownPerm(g.slotPerm?.get(u.id) ?? [0, 1, 2, 3], !!infos[4]), mine = u.id === g.sel && g.slots, cur = mine && this.cmd.unit()?.id === u.id ? this.cmd.selectedCore() : g.moveSlot ?? (u.moves ?? []).indexOf(u.moveId);   // commanding: only a SELECTED attack has the gold look (moves are picked in the panel)
    const c4 = this.c4();
    perm.forEach((cs, i) => { const info = infos[cs] ?? null, ok = !mine || !info || g.slots[cs]?.ok; if (c4) return drawPanelRow(ctx, k, ox + 149, oy + 4 + 14 * i, 82, 13, info, ok, this.hoverSlot === i && this.plateUnit === u, cs === cur); drawPanelSlot(ctx, k, ox + 149 + (i % 2) * 64, oy + 5 + Math.floor(i / 2) * 26, 62, 24, info, ok, this.hoverSlot === i && this.plateUnit === u, cs === cur); });
  }
  /** Small "i" badge (modern addition, Settings > Show info cues). */
  cue(ctx, k, x, y) {
    ctx.fillStyle = '#2a4a7a'; ctx.strokeStyle = '#f2ead8'; ctx.lineWidth = k * 0.8; ctx.beginPath(); ctx.arc((x + 5) * k, (y + 5) * k, 5 * k, 0, 7); ctx.fill(); ctx.stroke();
    if (this.small) drawRole(ctx, this.small, 'chip', 'i', x + 5, y - 0.5, k, { align: 'c', fill: '#f2ead8', halo: 'transparent' });   // the 'i' is the ROM small font (FONT RULE, #4), not a system font
  }
  /** Range grid: the 14 diamonds of table offsets 1..8, 9, 10, 24, 25, 26, 29 (positions of the objects 0x1688.. = user cell (163, 40) + 6 (dx - dy), 3 (dx + dy), facing North [C]);
   *  the move's WazaRange mask picks the lit ones; the user marker `up` 93 sits at (165, 41). */
  rangeGrid(ctx, k, d, mv, ox, oy) {
    const up = this.up, sh = d.shapes[mv.shape], offs = d.range.offsets;
    for (const t of GRID_CELLS) {
      if (!sh || !((sh.mask >>> t) & 1)) continue;
      const o = offs[t]; up.draw(ctx, 94, ox + 163 + 6 * (o.dx - o.dy), oy + 40 + 3 * (o.dx + o.dy), k);
    }
    up.draw(ctx, 93, ox + 165, oy + 41, k);
  }
  /** HP row [C]: plate 44 (51, 55), track (57, 63), fill (58, 63); digit slots 8x8, 7 px apart: current from dx 69, max from dx 94, dy 56 (right-aligned in 3 slots [G]). */
  hp(ctx, k, u, cls, ox, oy, lv = false) {
    const up = this.up, f = Math.max(0, u.hp) / u.maxHp;
    up.draw(ctx, 44, ox + 51, oy + 55, k);
    up.draw(ctx, HP_LABEL[cls], ox + 57, oy + 63, k);
    const w = Math.round(57 * f), fill = f > 0.5 ? 128 : f > 0.25 ? 127 : 129;                      // [G] fill colour by fraction
    if (w > 0) { const c = up.cells[fill]; ctx.drawImage(up.img, c[0], c[1], Math.max(1, w), c[3], (ox + 58) * k, (oy + 63 + c[5]) * k, Math.max(1, w) * k, c[3] * k); }
    const slots = (n, x0) => { const s = String(Math.max(0, n)); [...s].forEach((ch, i) => drawDigit(up, ctx, DIGITS[cls] + +ch, ox + x0 + 7 * (3 - s.length + i), oy + 56, k, hpNumStyle() === 'dark')); };
    slots(u.hp, 69); slots(u.maxHp, 94);
    if (!lv) up.draw(ctx, 98, ox + 117, oy + 58, k);                                                // the blue arrow after the HP numbers = the ROM's Energy mark; Energy is removed under levels (design choice), nothing is drawn
  }
}
