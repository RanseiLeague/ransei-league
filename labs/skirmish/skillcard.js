// Warrior Skill card (variant C chosen): the DS-style panel with the skill name, the ROM description, Effect / Lasts / Targets / Uses / Status rows, the range grid and
// Use / Cancel buttons. One drawing code for the lab (skilllab.js) and the game (SkillCard below). Built from the original DS pieces: cmn blank buttons 42 normal / 43 selected / 44 disabled / 45 pressed,
// the plate's range-grid cells `up` 93 / 94, the ROM fonts through dsui drawText. Text: the original description (read from the player's text data); the effect lines (fx) are the port's own wording [G].
// The grid has no ROM art for a skill's shape: lit cells follow `area` (self = marker only, adjacent = 4 orthogonal, all allies / all under a skill = every cell).
import { drawRole } from '../shared/text.js';
import { cardAbovePanel } from './skillcard_place.js';
import { paintWindow, frameAtlas } from '../shared/dsui/frame.js';

export const AREA_TXT = ['This unit', 'This unit and adjacent allies', 'All allies', 'Every unit under a skill'];
/** Saihai effect id -> name (enums.json saihai_effect). */
export const EFFECT_NAMES = ['attack_up', 'defense_up', 'speed_up', 'accuracy_up', 'crit_up', 'range_up', 'defense_down', 'heal_hp', 'sleep', 'cure_all_status', 'cure_paralysis', 'cure_sleep', 'cure_poison', 'cure_burn', 'cure_freeze', 'cure_confusion', 'cancel_skills', 'regen', 'cannot_move', 'climb_high', 'always_hit', 'evade_all', 'hp_to_1', 'block_crits', 'status_chance_up', 'block_status', 'flinch_chance', 'viper_bite', 'energy', 'move_twice', 'double_treasure', 'confuse_chance'];
export const fx = (e, levels = false) => {   // effect line, the port's own wording [G] from the SAIHAI_EFFECT names. LEVELS (design choice, not ROM): an Attack skill raises Attack AND Sp. Atk, a Defense skill Defense AND Sp. Def (Gen V stages, core skills.ts syncSkillStages)
  const a = e.arg, n = e.name ?? EFFECT_NAMES[e.id]; const s = { attack_up: levels ? `Attack and Sp. Atk +${a}` : `Attack +${a}`, defense_up: levels ? `Defense and Sp. Def +${a}` : `Defense +${a}`, speed_up: `Speed +${a}`, accuracy_up: `Accuracy +${a}`, crit_up: `Critical hits more likely`, range_up: `Move range +${a}`,
    defense_down: levels ? `Defense and Sp. Def -${a}` : `Defense -${a}`, heal_hp: a ? (levels ? `Restores ${a / 2}% of max HP` : `Restores ${a} HP`) : 'Restores all HP',   // levels: the arg is twice the percent (core skillHealAmount) cure_all_status: 'Cures any status', cure_paralysis: 'Cures paralysis', cure_poison: 'Cures poison', cure_sleep: 'Cures sleep',
    cure_burn: 'Cures burn', cure_freeze: 'Cures freeze', cure_confusion: 'Cures confusion', sleep: 'Puts the target to sleep', cancel_skills: 'Cancels skills in effect', regen: 'Recovers HP each turn',
    cannot_move: 'Cannot move', climb_high: 'Climbs higher ledges', always_hit: 'Attacks always hit', status_chance_up: `Status chance +${a}%`, flinch_chance: `${a}% chance to flinch`, double_treasure: 'Double treasure',
    move_twice: 'Acts twice', energy: 'Energy rises', block_crits: 'Blocks critical hits', block_status: 'Blocks status ailments', evade_all: 'Evades all attacks', viper_bite: levels ? 'Extra damage to male Pokemon' : `${a}% poison on hit`,
    hp_to_1: 'HP drops to 1', confuse_chance: `${a}% chance to confuse` }[n]; return s || n.replace(/_/g, ' ');
};

/** The blank DS button cell `i` of atlas `cmn` drawn at any size up to its own height: the left / right halves (and top / bottom halves) of the ROM frame are joined, a wider target stretches the
 *  frame's centre column [G]. Used for the command stack's Skill button (61x15 like the ROM Fight / Wait cells 115 / 117) and the lab's small designs. x, y = top-left in DS px; k = device px per DS px. */
export function drawFrame(ctx, cmn, i, x, y, w, h, k) {
  const c = cmn.cells[i]; if (!c) return; const [sx, sy, sw, sh, ox, oy] = c; ctx.imageSmoothingEnabled = false;
  const lw = Math.min(Math.floor(sw / 2), Math.floor(w / 2)), mid = Math.max(0, w - 2 * lw), th = Math.min(Math.floor(sh / 2), Math.floor(h / 2)), bh = h - th;
  const put = (a, b, dw, dh, dx, dy, tw = dw) => ctx.drawImage(cmn.img, a, b, dw, dh, Math.round((x + ox + dx) * k), Math.round((y + oy + dy) * k), tw * k, dh * k);
  for (const [sy0, dh, dy] of [[sy, th, 0], [sy + sh - bh, bh, th]]) { put(sx, sy0, lw, dh, 0, dy); if (mid) put(sx + lw, sy0, 1, dh, lw, dy, mid); put(sx + sw - lw, sy0, lw, dh, lw + mid, dy); }
}

// ---- Skill button icon: pieces of ROM button art that contain NO letters: the gold Warrior emblem (left of lo 337, colour-filtered so none of the frame or the label comes along) and the white
// fan emblem of the Warrior list bar (lo 342, left 24 columns, near-white pixels only) [G: crop + filter; the ROM's own Fight / Wait icons are baked into their cells with the label] ----
const iconCache = new Map();
export function skillIcon(lo, kind = 'fan') {
  const key = kind; if (iconCache.has(key)) return iconCache.get(key);
  const fanShape = kind === 'fan' || kind === 'fangold' || kind === 'bag', cell = kind === 'bag' ? 347 : fanShape ? 342 : 337, c = lo.cells[cell], w = fanShape ? 24 : 26, h = c[3], cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(lo.img, c[0], c[1], w, h, 0, 0, w, h); const im = x.getImageData(0, 0, w, h), p = im.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], g = p[i + 1], b = p[i + 2], px = (i / 4) % w, py = Math.floor(i / 4 / w);
    let keep = fanShape ? Math.min(r, g, b) > 170 : (r > 150 && r > b * 1.8 && g > b * 1.3) || (r < 90 && g < 70 && b < 60 && p[i + 3] > 0);
    if (kind === 'core' && Math.hypot(px - 13.5, py - 15) > 9.5) keep = false;   // 'core': the emblem's inner disc (fan + gold ring) without the flame tips [G, radius by eye]
    if (!keep) p[i + 3] = 0; else if (kind === 'fangold') { const v = (r + g + b) / 3 / 255; p[i] = 255 * (0.55 + 0.45 * v); p[i + 1] = 200 * (0.5 + 0.5 * v); p[i + 2] = 40 * v; }   // the white fan tinted to the emblem's gold
  }
  x.putImageData(im, 0, 0); let x0 = w, x1 = 0, y0 = h, y1 = 0; for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if (p[(yy * w + xx) * 4 + 3]) { x0 = Math.min(x0, xx); x1 = Math.max(x1, xx + 1); y0 = Math.min(y0, yy); y1 = Math.max(y1, yy + 1); }
  const ic = { cv, box: [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)] }; iconCache.set(key, ic); return ic;
}
/** Face of the Skill button, laid out like the ROM Fight / Wait cells (61x15, measured on lo 115 / 120): icon box x 5..11, y 4..11 (8 tall), label left edge x 18, cap top y 4. (x, y) = the cell's
 *  top-left in DS px. `small` = ROM small font (glyph cap top is 3 rows below the draw y, so the label is drawn at y; both nudged up 1 px after review, they looked a hair low). grey: unusable (icon desaturated, label colour `fill`). */
export function drawSkillFace(ctx, { lo, small, label, kind = 'fan', x, y, k, grey = false, fill }) {
  const ic = skillIcon(lo, kind), [bx, by, bw, bh] = ic.box, h = 8, w = Math.max(1, Math.round(bw * h / bh));
  ctx.save(); ctx.imageSmoothingEnabled = false; if (grey) ctx.filter = 'grayscale(1) opacity(0.6)';
  ctx.drawImage(ic.cv, bx, by, bw, bh, Math.round((x + 5 + (7 - w) / 2) * k), Math.round((y + 3) * k), Math.round(w * k), Math.round(h * k)); ctx.restore();
  drawRole(ctx, small, 'body', label, x + 18, y, k, { align: 'l', ...(fill ? { fill } : {}), box: [x + 17, x + 59, y, y + 14] });
}

/** Card info from a Saihai def (core SaihaiDef or the decoded row: effects [{id|name, arg}], turns, area). `names` = effect id -> name map (core `SE`-like) when the effects carry ids only. */
export function skillInfo({ name, effects, turns, area, text, ok, reason, who = '', levels = false }) {
  return { name, text, effects: effects.map(e => fx(e, levels)), turns: turns ? `${turns} turn${turns > 1 ? 's' : ''}` : 'Instant', area, areaTxt: AREA_TXT[area], uses: '1 per battle', ok, reason, who };
}

/** R = { cmn, up, font, small, d } (d = battle data with range.offsets). Returns { panel(inf, k, opts) -> { c, btn, h, w } }. */
export function makeCard(R) {
  const { cmn, up, font, small, d } = R;
  // ---------- range grid (tip.js grid(): the plate's 14 cells; user marker 93, lit cell 94) ----------
  const CELLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 24, 25, 26, 29], OFF = d.range.offsets;
  const gb = (() => { let x0 = 165, x1 = 172, y0 = 41, y1 = 46; for (const t of CELLS) { const o = OFF[t], x = 163 + 6 * (o.dx - o.dy), y = 40 + 3 * (o.dx + o.dy); x0 = Math.min(x0, x); x1 = Math.max(x1, x + 12); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 7); } return { x0, y0, w: x1 - x0 + 10, h: y1 - y0 + 10 }; })();
  const lit = (area, t) => area === 0 ? false : area === 1 ? Math.abs(OFF[t].dx) + Math.abs(OFF[t].dy) === 1 : true;   // 2 / 3: the whole army / board, drawn as every cell lit
  function grid(ctx, ox, oy, k, area) {   // gb.w x (gb.h + 12) framed block at (ox, oy) in DS px with caption
    ctx.fillStyle = '#0c1440'; ctx.fillRect(ox * k, oy * k, gb.w * k, (gb.h + 12) * k);
    const gx = ox + 5 - gb.x0, gy = oy + 5 - gb.y0;
    ctx.save(); ctx.scale(k, k);
    for (const t of CELLS) { const o = OFF[t], x = gx + 163 + 6 * (o.dx - o.dy) + 6, y = gy + 40 + 3 * (o.dx + o.dy) + 3.5; ctx.beginPath(); ctx.moveTo(x, y - 3.5); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 3.5); ctx.lineTo(x - 6, y); ctx.closePath(); ctx.fillStyle = '#0c1440'; ctx.fill(); ctx.strokeStyle = '#5a78c8'; ctx.lineWidth = 0.6; ctx.stroke(); }
    ctx.restore();
    for (const t of CELLS) if (lit(area, t)) up.draw(ctx, 94, gx + 163 + 6 * (OFF[t].dx - OFF[t].dy), gy + 40 + 3 * (OFF[t].dx + OFF[t].dy), k);
    up.draw(ctx, 93, gx + 165, gy + 41, k);
    drawRole(ctx, small, 'body', area === 0 ? 'Self' : area === 1 ? 'Adjacent' : area === 2 ? 'All allies' : 'All under skill', ox + gb.w / 2, oy + gb.h + 1, k, { align: 'c', fill: '#9fc0ff' });
  }

  // ---------- panel (Tip C2 look: blue panel, gold band header, info rows, grid) ----------
  const wrap = (f, t, w) => { const out = []; let c = ''; for (const wd of (t || 'No description.').split(' ')) { const n = c ? c + ' ' + wd : wd; if (c && f.width(n) > w) { out.push(c); c = wd; } else c = n; } if (c) out.push(c); return out; };
  /** Panel canvas. opts: { w, below (grid under the text, for narrow cards), buttons (Use / Cancel) }. Returns { c, btn: {use:[x,y,w,h], cancel:[...]} } in DS px. */
  function panel(inf, k, { w = 230, below = false, buttons = false, hover = null, focus = null, press = null } = {}) {
    const gW = gb.w, gH = inf.noGrid ? 0 : gb.h + 12, textW = below || inf.noGrid ? w - 16 : w - 16 - gW - 6, lines = wrap(small, inf.text, textW);
    const rows = (inf.who ? [['Holder', inf.who]] : []).concat(inf.rows || [['Effect', inf.effects.join(', ')], ['Lasts', inf.turns], ['Targets', inf.areaTxt], ['Uses', inf.uses], ['Status', inf.ok ? 'Ready' : 'Not usable: ' + inf.reason]]);
    const rowL = rows.map(([l, v]) => wrap(small, v, w - 16 - (below ? 44 : 46) - (below ? 0 : 0)));
    let y = 24 + lines.length * 12 + 4, rh = 0; rowL.forEach(r => { rh += r.length * 12; });
    const gridY = below ? y + rh + 4 : 22, bottom = below ? gridY + gH + 4 : Math.max(y + rh, gridY + gH) + 2, bh = buttons ? 26 : 0, H = Math.ceil(bottom + bh + 6);
    const c = document.createElement('canvas'); c.width = w * k; c.height = H * k; const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false;
    if (!paintWindow(ctx, frameAtlas(), w, H, k, '#1c2c66')) { ctx.fillStyle = '#e8eef8'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#4a6ab8'; ctx.fillRect(k, k, (w - 2) * k, (H - 2) * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect(3 * k, 3 * k, (w - 6) * k, (H - 6) * k); }   // ROM msgwin frame (shared/dsui/frame.js, art audit B1); the old 3-step rect frame when the atlas is absent
    ctx.fillStyle = '#b8902c'; ctx.fillRect(3 * k, 3 * k, (w - 6) * k, 16 * k);
    drawRole(ctx, font, 'title', inf.name, 8, 5, k, { fill: '#fff' }); drawRole(ctx, small, 'body', inf.kindLabel || 'Warrior Skill', w - 7, 7, k, { align: 'r', fill: '#ffeebb' });
    let ty = 24; for (const l of lines) { drawRole(ctx, small, 'body', l, 8, ty, k); ty += 12; }
    ty += 4; rows.forEach(([lab, val], i) => { drawRole(ctx, small, 'label', lab, 8, ty, k, { fill: '#9fc0ff' }); rowL[i].forEach((l, j) => { drawRole(ctx, small, 'body', l, 8 + (below ? 44 : 46), ty + j * 12, k, { fill: lab === 'Status' ? (inf.ok ? '#9be89b' : '#ff9a9a') : undefined }); }); ty += rowL[i].length * 12; });
    if (!inf.noGrid) grid(ctx, below ? Math.round((w - gW) / 2) : w - gW - 6, gridY, k, inf.area);
    const btn = {};
    if (buttons) {   // Use / Cancel: cmn 42.. blank buttons (battlestrip.js) with ROM-font labels
      const by = H - 6 - 24; [['use', 'Use', Math.round(w / 2) - 57, inf.ok], ['cancel', 'Cancel', Math.round(w / 2) + 2, true]].forEach(([id, label, bx, ok]) => {
        btn[id] = [bx, by, 55, 24]; const hot = (hover === id || focus === id) && ok; cmn.draw(ctx, !ok ? 44 : press === id ? 45 : hot ? 43 : 42, bx, by, k);
        const sh = ok && press !== id && hot ? 1 : 0;   // the selected frame (cmn 43, origin 1) insets the button body 1 px right / down, so the label moves with it (as in the ROM Wait cell 121 vs 120)
        drawRole(ctx, font, 'button', label, bx + 27 + sh, by + 3 + sh, k, { align: 'c', ...(!ok ? { fill: '#b0b0b0' } : {}), box: [bx + 2 + sh, bx + 52 + sh, by + 3 + sh, by + 20 + sh] }); });
    }
    return { c, btn, h: H, w };
  }

  return { panel, grid };
}

// ---------------- the card in the game (Skirmish) ----------------
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { Tip, tipText } from './tip.js';

/** Opens beside the command stack: from the stack's Skill button and from the lower dock's Warrior button. Use runs the real skill command (game.skillSelected, same engine path as before);
 *  Cancel / Esc / a click outside closes it; it also closes when the selection changes, the turn changes or the battle ends. Default focus = Cancel (Left / Right / Tab move it, Enter / Z / Space press). */
export class SkillCard {
  constructor({ root, getGame, getUi, getHud }) {
    Object.assign(this, { root, getGame, getUi, getHud }); this.el = null; this.unit = null; this.focus = 'cancel'; this.hover = null; this.press = null; this.timer = 0; this.drawn = null;
    this.assets = Promise.all([loadAtlas(root, 'cmn'), loadAtlas(root, 'up'), loadGameFont(root, 'font'), loadGameFont(root, 'small')]).then(([cmn, up, font, small]) => ({ cmn, up, font, small }));
    addEventListener('keydown', e => this.key(e), true);
    addEventListener('pointerdown', e => { if (this.el && !this.el.contains(e.target) && !e.target.closest?.('#hud')) { this.close(); e.stopPropagation(); e.preventDefault(); this.eat = true; setTimeout(() => { this.eat = false; }, 400); } }, true);
    addEventListener('click', e => { if (this.eat) { this.eat = false; e.stopPropagation(); e.preventDefault(); } }, true);   // the click that closed the card does nothing else
  }
  get open() { return !!this.el; }
  async show(u, kind = 'skill') {
    const g = this.getGame(), ui = this.getUi(); if (!g?.S || !u) return; const ss = kind === 'item' ? ui.itemState(u) : ui.skillState(u); if (!ss.show) return;
    Tip.hideAll(); this.close(); this.kind = kind; this.unit = u.id; this.sel = g.sel; this.side = g.S.side; this.focus = 'cancel'; this.hover = this.press = null;
    const R = await this.assets; if (this.unit !== u.id) return; this.R = { ...R, d: g.S.data }; this.card = makeCard(this.R);
    const el = this.el = document.createElement('canvas'); el.id = 'skillcard'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', (kind === 'item' ? 'Item ' : 'Warrior Skill ') + ss.name);
    el.style.cssText = 'position:fixed;z-index:25;image-rendering:pixelated;touch-action:none;cursor:default;filter:drop-shadow(0 3px 8px #0009)'; document.body.append(el);
    el.onpointermove = e => { const h = this.at(e); if (h !== this.hover) { this.hover = h; this.draw(); } };
    el.onpointerleave = () => { this.hover = this.press = null; this.draw(); };
    el.onpointerdown = e => { const h = this.at(e); if (h) { this.press = h; this.focus = h; this.draw(); } e.stopPropagation(); };
    el.onpointerup = e => { const h = this.at(e), p = this.press; this.press = null; this.draw(); if (h && h === p) this.activate(h); e.stopPropagation(); };
    el.oncontextmenu = e => { e.preventDefault(); this.close(); };
    this.draw(); this.place(); addEventListener('resize', this.onResize = () => { this.placed = false; this.draw(); }); this.timer = setInterval(() => this.watch(), 100);
  }
  info(ss, u, kind = this.kind) {
    if (kind === 'item') return { name: ss.name, text: ss.desc || '', kindLabel: 'Item', who: this.holder(u), noGrid: true, ok: ss.ok, reason: ss.reason, rows: [['Uses', 'Once, then it is gone'], ['Status', ss.ok ? 'Ready' : 'Not usable: ' + ss.reason]] };
    const g = this.getGame(), S = g.S, ui = this.getUi(), c = ui.core, def = c.skillDef(S, c.warlordSkill(S, u));
    return skillInfo({ who: this.holder(u), name: ss.name, effects: def.effects, turns: def.turns, area: def.area, text: ss.desc || tipText('skill', def.id), ok: ss.ok, reason: ss.reason, levels: !!S.rules.levels });
  }
  holder(u) { return u?.warlord >= 0 ? this.getUi()?.book?.get(u.warlord)?.name || '' : ''; }
  /** The hover preview (labs/skirmish/moveui.js syncPanel): the same card without Use / Cancel, null until the assets are loaded. One card component for moves, skill and item. */
  preview(u, kind, k) {
    const ui = this.getUi(), ss = kind === 'item' ? ui.itemState(u) : ui.skillState(u); if (!ss.show) return null;
    if (!this.card0) { this.assets.then(R => { this.card0 = makeCard({ ...R, d: this.getGame().S.data }); }); return null; }
    return this.card0.panel(this.info(ss, u, kind), k, { w: 124, below: true });
  }
  k() { const h = this.getHud(), dpr = window.devicePixelRatio || 1; return Math.max(1, Math.round((h?.scale || 1.5) * dpr)); }
  draw() {
    const g = this.getGame(), u = g?.S.units.find(x => x.id === this.unit); if (!u || !this.el) return this.close();
    const ss = this.kind === 'item' ? this.getUi().itemState(u) : this.getUi().skillState(u), k = this.k(), dpr = window.devicePixelRatio || 1;
    const pr = this.getHud()?.panelRect?.(), avail = pr && pr.width > 0 && g.levels ? (pr.top - 10) * dpr : 0, info = this.info(ss, u), opt = { w: 124, below: true, buttons: true, hover: this.hover, focus: this.focus, press: this.press };
    let kk = k, p = this.card.panel(info, kk, opt); while (avail && p.c.height > avail && kk > 1) p = this.card.panel(info, --kk, opt);   // too tall above the panel: render at a smaller whole pixel scale (crisp, same look) before the CSS shrink in place()
    this.drawn = p;
    const c = this.el; if (c.width !== p.c.width || c.height !== p.c.height) { c.width = p.c.width; c.height = p.c.height; this.placed = false; }
    c.style.width = Math.round(c.width / dpr) + 'px'; c.style.height = Math.round(c.height / dpr) + 'px'; c.getContext('2d').drawImage(p.c, 0, 0);
    if (!this.placed) this.place();
  }
  /** Placement. Levels (and any time the command stack is not shown): bottom-left, directly above the bottom-left info / command panel (hud.panelRect, the same anchor as the move card and the
   *  hover preview in moveui.js), left-aligned with it, never over the panel. If the space above the panel is shorter than the card the card is shrunk to fit (hit testing in at() follows the
   *  CSS size). ROM mode with the DS command stack shown: beside the stack as before (left of it, right when no room). Clamped inside the viewport. */
  place() {
    const c = this.el; if (!c) return; this.placed = true; const hud = this.getHud(), dpr = window.devicePixelRatio || 1, m = hud?.menu, r = m && m.style.display !== 'none' && m.childElementCount ? m.getBoundingClientRect() : null;
    const pr = hud?.panelRect?.(), usePanel = pr && pr.width > 0 && (this.getGame()?.levels || !r);
    c.style.width = Math.round(c.width / dpr) + 'px'; c.style.height = Math.round(c.height / dpr) + 'px'; let w = c.offsetWidth, h = c.offsetHeight, x, y;
    if (usePanel) {
      const b = cardAbovePanel(pr, w, h, innerWidth); if (b.w !== w) { c.style.width = b.w + 'px'; c.style.height = b.h + 'px'; } w = b.w; h = b.h; x = b.x; y = b.y;
    } else {
      const plate = 100 * ((hud?.scale || 1.5) / 1.5), maxY = innerHeight - plate - h; y = 60; x = 12;
      if (r) { const right = hud?.menuAnchor === 'right'; x = right ? r.right + 8 : r.left - 8 - w; y = r.top + r.height / 2 - h / 2; if (x < 4 || x + w > innerWidth - 4) x = right ? r.left - 8 - w : r.right + 8; }
      y = Math.min(maxY < 4 ? innerHeight - h - 4 : maxY, y);
    }
    x = Math.max(4, Math.min(innerWidth - w - 4, x)); y = Math.max(4, y); c.style.left = Math.round(x) + 'px'; c.style.top = Math.round(y) + 'px';
  }
  at(e) {
    const r = this.el.getBoundingClientRect(), s = (this.drawn?.w ?? this.el.width / this.k()) / r.width, x = (e.clientX - r.left) * s, y = (e.clientY - r.top) * s;
    for (const [id, b] of Object.entries(this.drawn?.btn || {})) if (x >= b[0] && x < b[0] + b[2] && y >= b[1] && y < b[1] + b[3]) return id; return null;
  }
  activate(id) {
    if (id === 'cancel') return this.close();
    const g = this.getGame(), u = g?.S.units.find(x => x.id === this.unit); if (!u || !(this.kind === 'item' ? this.getUi().itemState(u) : this.getUi().skillState(u)).ok) return;   // greyed Use does nothing
    const item = this.kind === 'item'; this.close(); if (item) g.itemSelected(); else g.skillSelected();
  }
  key(e) {
    if (!this.el) return; const k = e.key;
    if (k === 'Escape' || k === 'Backspace') this.close();
    else if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'Tab') { this.focus = this.focus === 'cancel' ? 'use' : 'cancel'; this.draw(); }
    else if (k === 'Enter' || k === 'z' || k === 'Z' || k === ' ') this.activate(this.focus);
    else return;
    e.stopImmediatePropagation(); e.preventDefault();
  }
  /** Closes when the selection, the side to move or the battle state changes (a move, another unit, the turn end, game over). */
  watch() {
    const g = this.getGame(); if (!g?.S || g.dead || g.S.over || g.sel !== this.sel || g.S.side !== this.side || g.busy) return this.close();
    const u = g.S.units.find(x => x.id === this.unit); if (!u || u.hp <= 0) return this.close();
  }
  close() { if (this.onResize) removeEventListener('resize', this.onResize); this.onResize = null; clearInterval(this.timer); this.timer = 0; this.el?.remove(); this.el = null; this.unit = null; }
}
