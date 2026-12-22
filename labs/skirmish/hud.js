// DS-style board HUD for the Skirmish lab: under each unit its HP number (blue digits for side 0, red for side 1...) (no HP bar: the
// original has none), drawn at a fixed pixel size and layered with the Pokemon (a nearer Pokemon's sprite covers the numbers behind it),
// a bouncing selection arrow, and the command menu (Fight / Wait) beside the selected unit. Pieces come from the player's own ROM:
// The HUD atlases and hud.json come from the player's own data pack. The button labels are not part of that art
// graphics (the game draws them with its font, which is not extracted yet): they use the small 5x7 pixel font below, written for this lab.
// Everything is drawn at an integer pixel scale with nearest-neighbour filtering, as a screen-space overlay that follows the camera.

import { Tip } from './tip.js';
import { reduceMotion } from '../shared/settingsdef.js';
import { longPress } from '../shared/longpress.js';
import { growHit } from '../shared/hit.js';
import { drawFrame, drawSkillFace } from './skillcard.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont as loadDsFont, drawText as dsDrawText } from '../shared/dsui/text.js';
import * as THREE from 'three';
import { markOverlay } from '../../fx/look.js';
import { spriteDepth } from '../../fx/spritedepth.js';
import { previewOption } from './preview.js';
import { MoveUi, loadMoveArt } from './moveui.js';   // LEVELS (slice E2): the four-move stack + attack card; only created while game.levels
import { DirArrows } from './dirarrows.js';
import { loadGameFont } from '../../fx/gamefont.js';
import { SIDE_COLORS } from '../viewer/grid.js';

// HP numbers are 3D overlay sprites so the scene's depth hides them: each one takes the depth of its own Pokemon (its anchor, pulled
// toward the camera a little more than the sprite's own flat-depth bias), so walls, terrain and Pokemon in front cover it like they
// cover that Pokemon. Fixed size in screen pixels (sizeAttenuation off), corners snapped to whole pixels so the digits stay crisp.
const numUniforms = { uRes: { value: new THREE.Vector2(1, 1) } };
const NUM_VERT = /* glsl */`
  {
    vec4 a = projectionMatrix * viewMatrix * vec4(uAnchor + uBias * normalize(cameraPosition - uAnchor), 1.0);
    gl_Position.z = a.z / a.w * gl_Position.w;
    vec2 n = gl_Position.xy / gl_Position.w;
    n = floor((n * 0.5 + 0.5) * uRes + 0.5) / uRes * 2.0 - 1.0;
    gl_Position.xy = n * gl_Position.w;
  }
  #include <logdepthbuf_vertex>`;
function numMaterial(tex) {
  const m = new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.3, depthTest: true, depthWrite: false, sizeAttenuation: false, fog: false });
  m.userData.anchor = { value: new THREE.Vector3() }; m.userData.bias = { value: 80 };
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, numUniforms, { uAnchor: m.userData.anchor, uBias: m.userData.bias });
    shader.vertexShader = 'uniform vec3 uAnchor;\nuniform float uBias;\nuniform vec2 uRes;\n' +
      shader.vertexShader.replace('#include <logdepthbuf_vertex>', NUM_VERT);
  };
  m.customProgramCacheKey = () => 'hudnum1';
  return m;
}
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

// 5x7 uppercase font (rows top to bottom, 5 bits each), original to this project.
const FONT = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110', C: '01110 10001 10000 10000 10000 10001 01110',
  D: '11110 10001 10001 10001 10001 10001 11110', E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001', I: '01110 00100 00100 00100 00100 00100 01110',
  J: '00111 00010 00010 00010 00010 10010 01100', K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001', O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000', Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100', U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100', W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
};
function textWidth(s) { return s.length * 6 - 1; }
function drawText(ctx, s, x, y, fill, shadow) {              // 1x pixels on a small canvas; the caller scales it up
  const glyph = ch => (FONT[ch] || '').split(' ');
  for (const [dx, dy, col] of [[1, 1, shadow], [0, 0, fill]]) {
    ctx.fillStyle = col;
    let cx = x + dx;
    for (const ch of s) {
      glyph(ch).forEach((row, r) => { for (let c = 0; c < 5; c++) if (row[c] === '1') ctx.fillRect(cx + c, y + dy + r, 1, 1); });
      cx += 6;
    }
  }
}

// Army colour classes of the original game. It picks the class per UNIT from two tests, not from an army index:
// unit.kingdom == player's kingdom, and the team flag (byte +0xA2C+10*id bit 7, set only by the multiplayer setup):
// player + no flag = blue digits / blue bar, other + no flag = red / red, player + flag = green2 / green, other + flag = brown / red
// (the bar is red for every other-kingdom unit). The lab maps its side index onto the four classes in that order: side 0 = player,
// side 1 = first enemy, sides 2 / 3 = flagged player-team / flagged enemy-team (only the multiplayer maps have 3 or 4 start groups) [G for the
// side -> class assignment; the four classes themselves are ROM].
// 3rd / 4th army (user decision 2026-11-07, A): yellow #ffd800 and purple #b45cff [G, modern; the ROM's green2 / brown classes are the
// multiplayer team flag and are not used]. Their numbers / bars reuse the blue class art with the blue pixels recoloured (tint), keeping the ROM's shading.
const ARMY_CLASS = [{ digits: 'blue', bar: 'blue' }, { digits: 'red', bar: 'red' }, { digits: 'blue', bar: 'blue', tint: [0xff, 0xd8, 0x00] }, { digits: 'blue', bar: 'blue', tint: [0xb4, 0x5c, 0xff] }];
// ring / silhouette colour per class: the bar-fill pixel of the matching colour (blue, red) read from the ROM atlas; armies 3 / 4 keep SIDE_COLORS (grid.js)
const RING_BAR = ['blue', 'red'];
const BLUE_LUM = 0.587 * 197 + 0.114 * 255;      // luminance of the ROM blue bar fill (0, 197, 255): the shade that maps to the tint itself
/** Recolour the blue-ish pixels (b > r + 30; white digit fills are left alone) of `cv` to `tint`, scaled by each pixel's luminance relative to the bar fill. */
function tintBlue(cv, tint) {
  const c = cv.getContext('2d'), im = c.getImageData(0, 0, cv.width, cv.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3] || d[i + 2] <= d[i] + 30) continue;
    const f = Math.min(1.3, (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / BLUE_LUM);
    for (let j = 0; j < 3; j++) d[i + j] = Math.min(255, Math.round(tint[j] * f));
  }
  c.putImageData(im, 0, 0);
}
// army icon (option 'Army icons', default off): a 5 x 5 shape per army so the army is not told by colour alone
const ARMY_ICON = [['01110', '11111', '11111', '11111', '01110'], ['11111', '11111', '11111', '11111', '11111'], ['00100', '01110', '01110', '11111', '11111'], ['00100', '01110', '11111', '01110', '00100']];

export class BoardHud {
  /** getGame: () => the live Game or null. */
  constructor({ stage, root, getGame }) {
    Object.assign(this, { stage, getGame, dataRoot: root });
    this.mode = lsGet('skirmish.hud', 'ds') === 'modern' ? 'modern' : 'ds';
    this.ready = false; this.atlas = {}; this.doc = null;
    this.cmn = null; this.dsFont = null; loadAtlas(root, 'cmn').then(a => { this.cmn = a; this.menuKey = ''; }); loadDsFont(root, 'small').then(f => { this.dsFont = f; this.menuKey = ''; });   // the ROM small font: the size of the baked Fight / Wait labels   // Skill button (design D1)
    this.font = null; loadGameFont(root).then(f => { this.font = f; this.menuKey = ''; });   // the game's own font for labels (fx/gamefont.js)
    this.scale = Math.min(3, Math.max(1, +lsGet('skirmish.hudscale', '1.5') || 1.5));   // CSS px per DS pixel (setting: HUD size)
    this.armyIcons = lsGet('skirmish.armyicons', '0') === '1';
    this.menuKey = ''; this.menuMode = 'main'; this.focus = 0;
    this.root = document.createElement('div'); this.root.id = 'hud';
    this.root.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:visible;z-index:3;pointer-events:none';
    this.cv = document.createElement('canvas'); this.cv.style.cssText = 'position:absolute;left:0;top:0;image-rendering:pixelated;pointer-events:none';
    this.menu = document.createElement('div'); this.menu.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
    this.root.append(this.cv, this.menu); document.body.appendChild(this.root);
    this.root.dataset.mode = this.mode;
    this.load(root);
    const loop = t => { this.frame(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    document.addEventListener('visibilitychange', () => { /* rAF pauses with the tab; nothing else to do */ });
  }
  async load(root) {
    try {
      const doc = await (await fetch(root + 'hud/hud.json')).json(); this.doc = doc;
      for (const [key, a] of Object.entries(doc.atlases)) {
        const img = new Image(); await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('HUD atlas failed to load: ' + img.src)); img.src = root + 'hud/' + a.image; });   // (decode() can stall in a hidden tab)
        this.atlas[key] = { img, ...a };
      }
      this.sampleArmyColours();
      this.ready = true;
      for (const v of this.stage.views?.values?.() || []) this.stage._drawHp?.(v);   // Modern HUD bars now use the ROM bar art
    } catch (e) { console.warn('Board HUD graphics not found (run tools/hud.py); falling back to the modern HUD', e); this.mode = 'modern'; this.root.dataset.mode = 'modern'; }
    this.onReady?.();
  }
  /** Unit rings / silhouettes use the game's army colours: the bar-fill pixel of each class, read from the ROM atlas (never stored). */
  sampleArmyColours() {
    const lo = this.atlas.lo, g = this.doc.groups.lo; if (!lo || !g?.bar_fill) return;
    const cv = document.createElement('canvas'); cv.width = lo.img.naturalWidth; cv.height = lo.img.naturalHeight;
    const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(lo.img, 0, 0);
    RING_BAR.forEach((name, i) => {
      const r = lo.cells[g.bar_fill[name]]; if (!r) return;
      const [R, G, B] = c.getImageData(r[0], r[1], 1, 1).data; SIDE_COLORS[i] = (R << 16) | (G << 8) | B;
    });
    this.stage.applySideColors?.();
  }
  /** On-board pixel scale: device pixels per DS pixel, a whole number so the art stays crisp (the HUD size setting, default 1.5 CSS px). */
  get k() { return Math.max(1, Math.round(this.scale * (window.devicePixelRatio || 1))); }
  setScale(v) { this.scale = Math.min(3, Math.max(1, +v || 1.5)); lsSet('skirmish.hudscale', String(this.scale)); this.menuKey = ''; }
  setArmyIcons(on) { this.armyIcons = !!on; lsSet('skirmish.armyicons', on ? '1' : '0'); }
  get ds() { return this.mode === 'ds' && this.ready; }
  setMode(m) { this.mode = m === 'modern' ? 'modern' : 'ds'; lsSet('skirmish.hud', this.mode); this.root.dataset.mode = this.mode; this.menuKey = ''; }
  bindSelect(sel) {
    sel.innerHTML = '<option value="ds">DS (original style)</option><option value="modern">Modern (rings + bars)</option>';
    sel.value = this.mode; sel.onchange = () => this.setMode(sel.value);
    this.onReady = () => { if (!this.ready) { sel.value = 'modern'; sel.querySelector('option[value=ds]').disabled = true; sel.title = 'Run tools/hud.py (or the launcher) to extract the HUD graphics from your ROM'; } };
    if (this.doc === null && !this.ready) { /* still loading */ } else this.onReady();
  }

  // ---------- atlas drawing ----------
  piece(ctx, key, cell, x, y, k) {            // draw cell `cell` of atlas `key`; (x, y) is the cell origin in canvas px
    const a = this.atlas[key], r = a.cells[cell]; if (!r) return 0;
    ctx.drawImage(a.img, r[0], r[1], r[2], r[3], Math.round(x + r[4] * k), Math.round(y + r[5] * k), r[2] * k, r[3] * k); return r[2];
  }
  digits(ctx, set, n, x, y, k) {             // right-aligned? no: left edge x. Returns width in DS px.
    const first = this.doc.groups.lo.digits[set], s = String(Math.max(0, n | 0)); let w = 0;
    // fixed 7 DS px per digit (HP number object), each cell drawn at its own OAM offset (r[4], r[5]): the narrow '1' (5 px, x +1) sits inside its slot
    for (const ch of s) { const r = this.atlas.lo.cells[first + +ch]; ctx.drawImage(this.atlas.lo.img, r[0], r[1], r[2], r[3], Math.round(x + (w + r[4]) * k), Math.round(y + (r[5] - 2) * k), r[2] * k, r[3] * k); w += 7; }
    return w + 1;
  }
  numWidth(n) { return String(Math.max(0, n | 0)).length * 7 + 1; }

  // ---------- per-frame ----------
  frame(now) {
    const st = this.stage, g = this.getGame(), host = st.host;
    if (st.quality && !st.quality.every('hudEvery')) return;   // Quality Low: the HUD canvas redraws every 2nd frame (qualityrt.js)
    const active = !!g && !g.dead && g.S && st.views.size > 0;
    // modern pieces: the lab's own rings / HP bars. In DS mode the HP sprite is hidden and the rings follow the 'Unit rings' option.
    if (active) for (const v of st.views.values()) {
      if (v.dead) continue;
      const ring = st.opts.rings || !this.ds;   // side ring + facing arrow: part of the Modern mode, a lab option in DS mode
      if (v.ring.visible !== ring) v.ring.visible = v.arrow.visible = ring;
      if (this.ds) { if (v.hpSprite.visible) { v.hpSprite.visible = false; v._hudHid = true; } }
      else if (v._hudHid) { v.hpSprite.visible = true; v._hudHid = false; }
    }
    const rect = host.getBoundingClientRect(), W = Math.round(rect.width), H = Math.round(rect.height), dpr = window.devicePixelRatio || 1;
    Object.assign(this.root.style, { left: rect.left + 'px', top: rect.top + 'px' });
    const cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    if (this.cv.width !== cw || this.cv.height !== ch) { this.cv.width = cw; this.cv.height = ch; this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px'; }
    const ctx = this.cv.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, cw, ch);
    if (!active || !this.ds || document.body.classList.contains('setup')) { this.menu.style.display = 'none'; this.hideNumbers(); return; }
    const S = st.model.S, proj = (p) => { const q = p.clone().project(st.camera); return { x: (q.x + 1) / 2 * W * dpr, y: (1 - q.y) / 2 * H * dpr }; };
    // fixed size (HUD size setting, default 1.5 CSS px per DS pixel), rounded to whole device pixels (crisp, never grows with zoom)
    const k = this.k;
    const idleMs = now || 0;
    const sel = g.sel;
    // HP bar rule: only under the unit being commanded (yours selected, or the enemy unit that is
    // acting), also while it walks; during an attack scene the bar is gone and only the targets keep their number.
    this.numbers(k, g.scene ? null : (g.acting ?? sel), g.scene || null);
    // the board cursor (captured in tut_a): on the selected unit, else on the unit under the pointer
    const hc = st.hoverCell, cur = sel ?? (hc ? g.S.units.find(u => u.x === hc.x && u.y === hc.y)?.id : null);
    const cv = cur != null && st.views.get(cur);
    if (cv && !cv.dead && !g.busy) this.arrow(ctx, cv, proj, S, idleMs, k);
    this.targetBubble(ctx, g, sel, proj, S, k);
    (this.dirArrows ||= new DirArrows(this)).bind(g); this.dirArrows.draw(ctx, g, proj, S, k);   // attack-direction arrowheads (dirarrows.js)
    this.syncMenu(g, proj, k, cw, ch, dpr);
  }
  /** Attack target flag (captured: a yellow 24x24 bubble above the target with the predicted damage over the hit chance). */
  targetBubble(ctx, g, sel, proj, S, k) {
    const o = g.hotOpt, u = sel != null && g.S.units.find(x => x.id === sel); if (!o || !u || g.busy) return;
    const lo = this.doc.groups.lo, mid = g.levels && g.moveSlot != null ? g.core.slotMoveIdIn(g.S, u, g.moveSlot) : undefined, key = o.cells.map(c => c.x + ',' + c.y).join(';') + '|' + o.dir + '|' + u.x + ',' + u.y + '|' + mid + '|' + u.dir + (o.targets || []).map(id => { const t = g.S.units.find(x => x.id === id); return t ? ':' + t.dir + '.' + t.hp : ''; }).join(',');   // LEVELS: the chosen slot's move; the target's facing and HP change the flank and damage, so they are part of the key
    if (this._bk !== key) { this._bk = key; try { this._bp = previewOption(g.core, g.S, u, o, mid); } catch { this._bp = []; } }
    for (const p of this._bp || []) {
      const v = this.stage.views.get(p.t.id); if (!v || v.dead) continue;
      const top = v.group.position.clone(); top.y += S * 1.0; const q = proj(top), x = q.x - 12 * k, y = q.y - 26 * k;
      this.piece(ctx, 'lo', lo.bubble[p.koSure ? 'orange' : 'yellow'], x, y, k);
      this.bubbleNums(ctx, lo, p.mid, Math.round(p.hit), x, y, k);
      this.bonusTab(ctx, p, x, y, k); this.decoyTab(ctx, p, x, y, k);
    }
  }
  /** DESIGN (user 2026-12-03, cue A2; not ROM): the flank (f38) and height (f3c) bonuses of the previewed attack as a tab flush against the bubble, in the
   *  bubble's own palette (yellow = bonus, grey = reduction): the combined factor on the damage row, the reasons on the hit row. Nothing is drawn when both factors are 1. */
  bonusTab(ctx, p, bx, by, k) {
    const f = this.dsFont; if (!f || !(p.mid > 0)) return;
    const f34 = p.f34 || 1, tot = Math.round((f34 * p.f38 * p.f3c - 1) * 100); if (!tot) return;   // terrain affinity (f34) joins flank and height in the one tab
    const hp = Math.round((p.f3c - 1) * 100), why = [p.flank ? (p.flank >= 2 ? 'BACK' : 'SIDE') : '', hp ? (hp > 0 ? 'HIGH' : 'LOW') : '', f34 > 1 ? 'TERRAIN' : ''].filter(Boolean).join(' + ');
    const pal = tot > 0 ? { fill: '#f8d230', edge: '#b87810', ink: '#3a2400' } : { fill: '#b8b8b8', edge: '#707070', ink: '#202020' }, tab = (str, y) => {
      const c = f.draw(str, pal.ink, pal.fill), w = c.width * k + 4 * k, h = 11 * k;
      ctx.fillStyle = pal.edge; ctx.fillRect(Math.round(bx + 23 * k), Math.round(y), w, h); ctx.fillStyle = pal.fill; ctx.fillRect(Math.round(bx + 24 * k), Math.round(y + k), w - 2 * k, h - 2 * k);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(c, Math.round(bx + 25 * k), Math.round(y + (h - c.height * k) / 2), c.width * k, c.height * k);
    };
    tab((tot > 0 ? '+' : '') + tot + '%', by + k); if (why) tab(why, by + 12 * k);
  }
  /** DESIGN Substitute (core/src/guard.ts, not ROM): tabs flush against the bubble (pink palette) when the target has a decoy: the bubble's number is the damage the UNIT takes (0), the tabs say who takes it:
   *  'DECOY ABSORBS' + the expected decoy damage and what is left (or BREAKS); a move with no damage reads 'DECOY BLOCKS' (its effect is stopped). */
  decoyTab(ctx, p, bx, by, k) {
    const f = this.dsFont, d = p.decoy; if (!f || !d) return;
    const pal = { fill: '#ffb3e0', edge: '#a02a78', ink: '#3a1230' }, tab = (str, y) => {
      const c = f.draw(str, pal.ink, pal.fill), w = c.width * k + 4 * k, h = 11 * k;
      ctx.fillStyle = pal.edge; ctx.fillRect(Math.round(bx + 23 * k), Math.round(y), w, h); ctx.fillStyle = pal.fill; ctx.fillRect(Math.round(bx + 24 * k), Math.round(y + k), w - 2 * k, h - 2 * k);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(c, Math.round(bx + 25 * k), Math.round(y + (h - c.height * k) / 2), c.width * k, c.height * k);
    };
    tab(d.absorbs ? 'DECOY ABSORBS' : 'DECOY BLOCKS', by + k);
    if (d.absorbs) tab(d.breaks ? 'BREAKS ' + d.hp : d.mayBreak ? '-' + d.mid + ' / MAY BREAK' : '-' + d.mid + ' LEFT ' + (d.hp - d.mid), by + 12 * k);
  }
  /** Target bubble numbers, ROM layout (object, code; bx, by = the bubble cell origin).
   *  Damage: lo 'white' set (0xB5 + digit), 3 slots 7 px apart at bx + 7 sb - ((7 (3 - n)) >> 1) + 1, y = by + 1 (cell offset y 2), leading slots hidden.
   *  Hit %: lo 149..158 (0x95 + digit, 6x7 yellow set), slots 5 px apart at bx + 5 sb - ((5 (3 - n)) >> 1) + 1, y = by + 11; the % cell 159 at
   *  bx + ((24 - 5 (n + 1)) >> 1) + 5 n - 1. n = digit count 1..3. [C code; layout checked against the ROM frame re_dir for 3 digits + 2 digit damage] */
  bubbleNums(ctx, lo, dmg, hit, bx, by, k) {
    const L = this.atlas.lo, put = (cell, x, y) => { const r = L.cells[cell]; if (r) ctx.drawImage(L.img, r[0], r[1], r[2], r[3], Math.round(bx + (x + r[4]) * k), Math.round(by + (y + r[5]) * k), r[2] * k, r[3] * k); };
    const run = (val, base, pitch, y) => {
      const s = String(Math.max(0, Math.min(999, val | 0))), n = s.length, sh = (pitch * (3 - n)) >> 1;
      for (let i = 0; i < n; i++) put(base + +s[i], pitch * (3 - n + i) - sh + 1, y);
      return n;
    };
    run(dmg, lo.digits.white, 7, 1);
    const nh = String(Math.max(0, Math.min(999, hit | 0))).length;
    // the ROM's % sits 1 px (n = 3) or 2 px (n = 2) inside the last digit's box; which one is on top is not traced [G]: digits on top keep the last digit whole
    put(lo.percent, ((24 - 5 * (nh + 1)) >> 1) + 5 * nh - 1, 11);
    run(hit, lo.digits.link ?? 149, 5, 11);
  }
  /** One overlay sprite per unit: its HP digits (ROM digit set for its side) rendered once into a small canvas texture. */
  /** Size step of the HP numbers: 1 while the 3-digit block (22 DS px) fits in the cell's on-screen width, else 3/4 or 1/2 (whole-ish steps keep the pixels even). S = cell size in world units, fy = buffer height * P[5], dist = camera distance. */
  numFit(S, fy, dist, k) {
    const cellPx = S * fy / 2 / Math.max(dist, 1e-3), r = cellPx / (22 * k);
    return r >= 1 ? 1 : r >= 0.75 ? 0.75 : 0.5;
  }
  numbers(k, sel = null, only = null) {
    const S = this.stage.model.S;
    const st = this.stage, buf = st.renderer.getDrawingBufferSize(new THREE.Vector2()), P = st.camera.projectionMatrix.elements;
    numUniforms.uRes.value.copy(buf);
    this.nums ||= new Map();
    const seen = new Set(), badge = !!this.armyIcons;
    for (const v of st.views.values()) {
      if (v.dead || v.hp <= 0) continue;
      seen.add(v.id);
      if (only && !only.has(v.id)) { this.nums.get(v.id) && (this.nums.get(v.id).sp.visible = false, this.nums.get(v.id).ss && (this.nums.get(v.id).ss.visible = false), this.nums.get(v.id).sd && (this.nums.get(v.id).sd.visible = false)); continue; }
      let n = this.nums.get(v.id);
      const hp = Math.round(v.hp), bar = v.id === sel, sc = this.statusCell(v.status),
        key = hp + '|' + (v.army % 4) + '|' + (v.marker ? 1 : 0) + '|' + (bar ? Math.round(24 * hp / v.maxHp) : -1) + '|' + (badge ? 1 : 0);
      if (!n) { n = { key: '' }; this.nums.set(v.id, n); }
      if (n.key !== key) {
        const lo = this.doc.groups.lo, digit = this.atlas.lo.cells[lo.digits[ARMY_CLASS[v.army % 4].digits]], icon = v.marker ? 8 : 0;
        // the original shows an HP bar only under the unit being commanded: a 24 px track, the number right-aligned above its end
        // the status condition icon (the game's ikusamap_jotai_01..07 animation, a 16 px wide column) sits left of the marker and the number [G: position]
        const sw = badge ? 8 : 0;
        const nw = icon + this.numWidth(hp), w0 = bar ? Math.max(nw, 24) : nw, w = sw + w0, h = digit[3] + 1 + (bar ? 3 : 0);
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const c = cv.getContext('2d'); c.imageSmoothingEnabled = false;
        if (icon) this.piece(c, 'lo', lo.marker, w - nw, 1, 1);
        const cls = ARMY_CLASS[v.army % 4];
        const lay = document.createElement('canvas'); lay.width = w; lay.height = h;      // number + bar layer (recoloured as a whole for armies 3 / 4)
        const L = lay.getContext('2d'); L.imageSmoothingEnabled = false;
        this.digits(L, cls.digits, hp, w - nw + icon, 0, 1);
        if (bar) {
          const col = cls.bar, by = digit[3] + 1, fill = Math.max(hp > 0 ? 1 : 0, Math.round(24 * hp / v.maxHp));
          for (let i = 0; i < 3; i++) this.piece(L, 'lo', lo.bar_bg[col], w - 24 + i * 8, by, 1);
          const fc = this.atlas.lo.cells[lo.bar_fill[col]];
          for (let i = 0; i < fill; i += 8) { const fw = Math.min(8, fill - i); L.drawImage(this.atlas.lo.img, fc[0], fc[1], fw, 1, w - 24 + i, by + 1, fw, 1); }
        }
        if (cls.tint) tintBlue(lay, cls.tint);
        c.drawImage(lay, 0, 0);
        if (badge) {                    // army icon: white shape, outline in the army colour, left of the number
          const sh = ARMY_ICON[v.army % 4], hex = '#' + SIDE_COLORS[v.army % 4].toString(16).padStart(6, '0'), bx = sw - 7, by2 = 3;
          c.fillStyle = hex; sh.forEach((row, r) => { for (let q = 0; q < 5; q++) if (row[q] === '1') c.fillRect(bx + q - 1, by2 + r - 1, 3, 3); });
          c.fillStyle = '#fff'; sh.forEach((row, r) => { for (let q = 0; q < 5; q++) if (row[q] === '1') c.fillRect(bx + q, by2 + r, 1, 1); });
        }
        const tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
        if (n.sp) { n.sp.material.map.dispose(); n.sp.material.map = tex; n.sp.material.needsUpdate = true; }
        else { n.sp = markOverlay(new THREE.Sprite(numMaterial(tex))); n.sp.renderOrder = 30; st.scene.add(n.sp); }
        Object.assign(n, { key, w, h, sw, w0 });
      }
      const sp = n.sp; sp.visible = true;
      sp.position.copy(v.group.position);
      sp.center.set((n.sw + n.w0 / 2) / n.w, 1 + 2 / n.h);       // the number block stays centred under the unit, the status icon hangs to its left                         // top edge 2 DS px below the feet
      const m = this.numFit(S, buf.y * P[5], st.camera.position.distanceTo(v.group.position), k);   // zoomed far out the numbers step down so they stay inside their cell (design choice, not ROM; 1 at every closer zoom)
      sp.scale.set(n.w * k * m * 2 / (buf.x * P[0]), n.h * k * m * 2 / (buf.y * P[5]), 1);
      sp.material.opacity = v.dim ? 0.6 : 1;
      // status icon (jotai anim, 16 px cell): its own sprite, origin = anchor + (-8, -25) DS px [C: x = ax + [obj+0xF84] - 8, y = ay + [obj+0xF86] - 0x19]
      if (sc) {
        const key2 = String(sc);
        if (!n.ss) { n.ss = markOverlay(new THREE.Sprite(numMaterial(new THREE.Texture()))); n.ss.renderOrder = 31; st.scene.add(n.ss); n.sk = ''; }
        if (n.sk !== key2) {
          const cv = document.createElement('canvas'); cv.width = cv.height = 24; const c2 = cv.getContext('2d'); c2.imageSmoothingEnabled = false; this.piece(c2, 'lo', sc, 0, 0, 1);
          const tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
          n.ss.material.map.dispose(); n.ss.material.map = tex; n.ss.material.needsUpdate = true; n.sk = key2;
        }
        const ss = n.ss; ss.visible = true; ss.position.copy(v.group.position);
        ss.center.set(8 / 24, 1 - 25 / 24);
        ss.scale.set(24 * k * m * 2 / (buf.x * P[0]), 24 * k * m * 2 / (buf.y * P[5]), 1);
        ss.material.opacity = v.dim ? 0.6 : 1;
        v.sprite.getWorldPosition(ss.material.userData.anchor.value); ss.material.userData.bias.value = spriteDepth.bias + 42;
      } else if (n.ss) n.ss.visible = false;
      this.decoy(n, v, k, m, buf, P);
      this.rootIcon(n, v, k, m, buf, P);
      this.stanceIcon(n, v, k, m, buf, P);
      v.sprite.getWorldPosition(sp.material.userData.anchor.value);
      sp.material.userData.bias.value = spriteDepth.bias + 42;
    }
    for (const [id, n] of this.nums) if (!seen.has(id)) { this.dropDecoy(n); if (n.rt) { st.scene.remove(n.rt); n.rt.material.map.dispose(); n.rt.material.dispose(); } if (n.ss) { st.scene.remove(n.ss); n.ss.material.map.dispose(); n.ss.material.dispose(); } st.scene.remove(n.sp); n.sp.material.map.dispose(); n.sp.material.dispose(); this.nums.delete(id); }
  }
  /** DESIGN Substitute (core/src/guard.ts, not ROM art): a small plum chip with a pink shield and the decoy's HP (ROM white digits) right of the unit, mirror of the status icon on its left; drawn from `v.sub`.
   *  v.subFx plays a short animation: raise (pop in), hit (shake + pulse), break (the chip splits into four shards that fall). Reduce screen motion: no animation, the chip just changes / vanishes. */
  decoyCanvas(hp) {
    const lo = this.doc.groups.lo, nw = this.numWidth(hp) - 1, w = 13 + nw, h = 13, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d'); c.imageSmoothingEnabled = false;
    c.fillStyle = '#ff9ad5'; c.fillRect(0, 0, w, h); c.fillStyle = '#3a1230'; c.fillRect(1, 1, w - 2, h - 2);
    const SH = ['.#####.', '#ooooo#', '#ooooo#', '#ooooo#', '#ooooo#', '.#ooo#.', '..#o#..', '...#...'];
    SH.forEach((row, r) => { for (let q = 0; q < 7; q++) { const ch = row[q]; if (ch === '.') continue; c.fillStyle = ch === '#' ? '#ff9ad5' : '#ffd6f0'; c.fillRect(2 + q, 2 + r + 1, 1, 1); } });
    this.digits(c, 'white', hp, 10, 2, 1);
    return cv;
  }
  decoy(n, v, k, m, buf, P) {
    const st = this.stage, now = performance.now(), fx = v.subFx, calm = reduceMotion(), hp = v.sub || 0;
    const sprite = (tex) => { const sp = markOverlay(new THREE.Sprite(numMaterial(tex))); sp.renderOrder = 32; st.scene.add(sp); return sp; };
    const texOf = cv => { const t = new THREE.CanvasTexture(cv); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace; return t; };
    const place = (sp, w, h, left, topUp, sc, alpha) => {   // DS px from the unit's feet: left edge, top edge above them
      sp.visible = true; sp.position.copy(v.group.position); sp.center.set(-left / w, (h - topUp) / h);
      sp.scale.set(w * k * m * sc * 2 / (buf.x * P[0]), h * k * m * sc * 2 / (buf.y * P[5]), 1); sp.material.opacity = alpha;
      v.sprite.getWorldPosition(sp.material.userData.anchor.value); sp.material.userData.bias.value = spriteDepth.bias + 43;
    };
    if (hp > 0) {
      if (n.sdHp !== hp) {   // the chip texture only changes with the HP
        n.dc = this.decoyCanvas(hp); n.sdHp = hp; const tex = texOf(n.dc);
        if (n.sd) { n.sd.material.map.dispose(); n.sd.material.map = tex; n.sd.material.needsUpdate = true; } else n.sd = sprite(tex);
      }
      const w = n.dc.width, h = n.dc.height; let sc = 1, dx = 0, a = v.dim ? 0.6 : 1;
      if (fx && !calm) {
        const t = now - fx.t0;
        if (fx.kind === 'raise' && t < 380) { const q = t / 380; sc = q < 0.6 ? q / 0.6 * 1.25 : 1.25 - 0.25 * (q - 0.6) / 0.4; a = Math.min(a, 0.3 + q); }
        else if (fx.kind === 'hit' && t < 320) { const q = 1 - t / 320; dx = Math.sin(t / 25) * 2 * q; sc = 1 + 0.25 * q; a = (Math.floor(t / 60) % 2 ? 0.45 : 1) * (v.dim ? 0.6 : 1); }
      }
      place(n.sd, w, h, 3 + dx - (w * (sc - 1)) / 2, 22 + (h * (sc - 1)) / 2, sc, a);
      if (n.shards) this.dropShards(n);
    } else {
      if (n.sd) { n.sd.visible = false; }
      n.sdHp = 0;
      const t = fx && fx.kind === 'break' ? now - fx.t0 : Infinity;
      if (!calm && t < 520 && n.dc) {
        if (!n.shards || n.shardAt !== fx.t0) {   // four quarters of the last chip
          this.dropShards(n); n.shardAt = fx.t0; const w = n.dc.width, h = n.dc.height, hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
          n.shards = [[0, 0, -1.2, 0.5], [hw, 0, 1.2, 0.5], [0, hh, -0.8, 0.1], [hw, hh, 0.8, 0.1]].map(([sx, sy, vx, vy]) => {
            const cw = Math.min(hw, w - sx), ch = Math.min(hh, h - sy), cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
            const c = cv.getContext('2d'); c.imageSmoothingEnabled = false; c.drawImage(n.dc, sx, sy, cw, ch, 0, 0, cw, ch);
            return { sp: sprite(texOf(cv)), w: cw, h: ch, ox: sx, oy: sy, vx, vy };
          });
        }
        const q = t / 520;
        for (const sh of n.shards) place(sh.sp, sh.w, sh.h, 3 + sh.ox + sh.vx * t / 30, 22 - sh.oy + sh.vy * t / 30 - 40 * q * q, 1, 1 - q * q);
      } else { if (n.shards) this.dropShards(n); n.dc = null; }
    }
  }
  /** DESIGN Rooted (core/src/roots.ts, not ROM art): a small green chip with a root / web mark above the decoy chip while the unit is rooted (`v.rootN` > 0, stage.setRooted); same palette idea as the decoy chip, ours, no ROM pixels. */
  rootCanvas() {
    const w = 13, h = 13, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d'); c.imageSmoothingEnabled = false;
    c.fillStyle = '#8fdc7a'; c.fillRect(0, 0, w, h); c.fillStyle = '#12301a'; c.fillRect(1, 1, w - 2, h - 2);
    const RT = ['...#.#.#...', '...#.#.#...', '....###....', '.....#.....', '....###....', '...#.#.#...', '..#..#..#..', '.#...#...#.'];
    RT.forEach((row, r) => { for (let q = 0; q < 11; q++) if (row[q] === '#') { c.fillStyle = '#8fdc7a'; c.fillRect(1 + q, 2 + r, 1, 1); } });
    return cv;
  }
  rootIcon(n, v, k, m, buf, P) {
    if (!(v.rootN > 0)) { if (n.rt) n.rt.visible = false; return; }
    if (!n.rt) {
      const cv = this.rootCanvas(), t = new THREE.CanvasTexture(cv); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
      n.rt = markOverlay(new THREE.Sprite(numMaterial(t))); n.rt.renderOrder = 32; this.stage.scene.add(n.rt);
    }
    const sp = n.rt, w = 13, h = 13;
    sp.visible = true; sp.position.copy(v.group.position); sp.center.set(-3 / w, (h - 37) / h);
    sp.scale.set(w * k * m * 2 / (buf.x * P[0]), h * k * m * 2 / (buf.y * P[5]), 1); sp.material.opacity = v.dim ? 0.6 : 1;
    v.sprite.getWorldPosition(sp.material.userData.anchor.value); sp.material.userData.bias.value = spriteDepth.bias + 43;
  }
  /** DESIGN Pursuit (core/src/pursuit.ts, not ROM art): a small orange chip with a forward arrow above the root chip's place while the unit holds a Pursuit stance (`v.stanceOn`, stage.setStance); ours, no ROM pixels. The ROM-font message comes from the event line (game.js). */
  stanceCanvas() {
    const w = 13, h = 13, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d'); c.imageSmoothingEnabled = false;
    c.fillStyle = '#ff9a5c'; c.fillRect(0, 0, w, h); c.fillStyle = '#3a1a0c'; c.fillRect(1, 1, w - 2, h - 2);
    const AR = ['.....#.....', '....###....', '...#####...', '..#######..', '.....#.....', '.....#.....', '.....#.....', '.....#.....'];
    AR.forEach((row, r) => { for (let q = 0; q < 11; q++) if (row[q] === '#') { c.fillStyle = '#ff9a5c'; c.fillRect(1 + q, 2 + r, 1, 1); } });
    return cv;
  }
  stanceIcon(n, v, k, m, buf, P) {
    if (!v.stanceOn) { if (n.st) n.st.visible = false; return; }
    if (!n.st) {
      const cv = this.stanceCanvas(), t = new THREE.CanvasTexture(cv); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
      n.st = markOverlay(new THREE.Sprite(numMaterial(t))); n.st.renderOrder = 32; this.stage.scene.add(n.st);
    }
    const sp = n.st, w = 13, h = 13;
    sp.visible = true; sp.position.copy(v.group.position); sp.center.set(-3 / w, (h - 51) / h);
    sp.scale.set(w * k * m * 2 / (buf.x * P[0]), h * k * m * 2 / (buf.y * P[5]), 1); sp.material.opacity = v.dim ? 0.6 : 1;
    v.sprite.getWorldPosition(sp.material.userData.anchor.value); sp.material.userData.bias.value = spriteDepth.bias + 43;
  }
  dropShards(n) { for (const q of n.shards || []) { this.stage.scene.remove(q.sp); q.sp.material.map.dispose(); q.sp.material.dispose(); } n.shards = null; }
  dropDecoy(n) { this.dropShards(n); if (n.sd) { this.stage.scene.remove(n.sd); n.sd.material.map.dispose(); n.sd.material.dispose(); n.sd = null; } }
  /** Cell of the status icon animation (hud.json anims ikusamap_jotai_01..07 = status 1..7 [L: the numbering follows the status ids]) at the current time; 0 = none / blank frame. */
  statusCell(status) {
    const a = status >= 1 && status <= 7 && this.atlas.lo?.anims?.['ikusamap_jotai_0' + status]; if (!a) return 0;
    const total = a.dur.reduce((x, d) => x + d, 0), t = (performance.now() / 1000 * 60) % total;
    let acc = 0;
    for (let i = 0; i < a.cells.length; i++) { acc += a.dur[i]; if (t < acc) return a.cells[i]; }
    return a.cells[0];
  }
  hideNumbers() { if (this.nums) for (const n of this.nums.values()) { n.sp.visible = false; if (n.ss) n.ss.visible = false; if (n.sd) n.sd.visible = false; if (n.rt) n.rt.visible = false; if (n.st) n.st.visible = false; if (n.shards) for (const q of n.shards) q.sp.visible = false; } }
  /** The original's board cursor over a unit: the pulsing orange triangle (lo anim ikusamap_cursor_focus, 16x17) with the white A badge
   *  (ikusamap_cursor_A) overlapping its lower right. Measured in tut_a: triangle centred on the unit, its tip about 7 DS px above
   *  the sprite's head; badge drawn over its lower right. */
  arrow(ctx, v, proj, S, now, k) {
    const an = this.atlas.lo.anims, tri = an.ikusamap_cursor_focus; if (!tri) return;
    const frame = (a) => { const total = a.dur.reduce((s, d) => s + d, 0), t = (now / 1000 * 60) % total; let acc = 0;
      for (let i = 0; i < a.cells.length; i++) { acc += a.dur[i]; if (t < acc) return a.cells[i]; } return a.cells[0]; };
    const top = v.group.position.clone(); top.y += S * 1.15;
    // cell origins (cells carry their own offsets; the pulse frames rely on them): the badge's origin is the triangle's + (0, 2)
    const p = proj(top), x = Math.round(p.x - 11 * k), y = Math.round(p.y - 26 * k);
    this.piece(ctx, 'lo', frame(tri), x, y, k);
    // brief 8: the white A badge (ikusamap_cursor_A) is a DS button-letter glyph: not drawn
  }


  // ---------- command menu ----------
  items(g) {
    const u = g.S.units.find(x => x.id === g.sel); if (!u) return null;

    // Like the original: Fight puts you into aiming on the board (the yellow target tile + damage bubble); you pick the target
    // there (click it, or Tab to cycle and Enter to confirm). The only button while aiming is Back.
    if (this.menuMode === 'target') return [{ label: 'BACK', cmd: 'back', run: () => { this.menuMode = 'main'; g.setHot(null); } }];
    if (g.levels) return [{ label: 'FIGHT', cmd: 'fight', off: !g.slots?.some(x => x.ok), run: () => {   // LEVELS: Fight opens the four slots (moveui.js), Use on a card starts the aiming
      if (!g.slots?.some(x => x.ok)) return; this.menuMode = 'slots'; this.menuKey = ''; if (this.moveUi) { this.moveUi.mode = 'slots'; this.moveUi.card = null; this.moveUi.key = ''; }
    } }, { label: 'WAIT', cmd: 'wait', run: () => g.act({ type: 'wait', unit: u.id }) }, ...this.skillItem(g, u)];
    return [{ label: 'FIGHT', cmd: 'fight', off: !g.opts.length, run: () => {
      if (!g.opts.length) return;
      this.menuMode = 'target'; g.setHot(g.opts[0]);
    } }, { label: 'WAIT', cmd: 'wait', run: () => g.act({ type: 'wait', unit: u.id }) },
      ...this.skillItem(g, u)];     // Back is in the lower dock's button row (UI-3, lowerdock.js)
  }
  /** Skill button under Wait = lab design D1: a full DS button, same size and style as the blank cmn buttons (cells 42 normal / 43 hover / 45 press / 44 disabled, 55x24),
   *  label "Skill" in the ROM font (dsui drawText, centred at x + 27, y + 3 like the Yes / No and strip buttons), greyed label for unusable, green-grey for already used. Modern option 'Skill button in
   *  the command menu', default ON; the original's Warrior button stays in the lower dock. Shown when the unit's warrior has a
   *  skill; greyed with the reason when ui.skillState says it cannot be used. Click asks "Use <skill>?" (a skill is one use per battle, so a slip is costly). */
  skillItem(g, u) {
    const sk = g.ui?.skillState(u), it = g.ui?.itemState(u), out = [];
    if (it?.show) out.push({ label: 'Item', icon: 'bag', skillBtn: true, off: !it.ok, reason: it.ok ? '' : it.reason, title: it.name, run: () => g.ui.skillCard?.show(u, 'item') });   // the held item, same card (Use / Cancel)
    if (!sk?.show) return out;
    return [{ label: 'Skill', icon: 'fan', skillBtn: true, off: !sk.ok, used: !sk.ok && /^already/.test(sk.reason), reason: sk.ok ? '' : sk.reason, title: sk.name,
      run: () => g.ui.skillCard?.show(u) }, ...out];   // opens the skill card (Use / Cancel; readable when greyed too, with the reason)
  }
  /** LEVELS: one step back out of the aiming / card / slots (Esc, right-click, the dock's Back). True when it was used. */
  backLevels(g) { return !!(g.levels && this.moveUi?.back(g)); }
  /** Column input of the DS D-pad / A: Up / Down move the cursor, A runs it. Returns true when the key was used. */
  columnKey(key, g) {
    const items = g.sel != null && this.menu.style.display !== 'none' ? this.items(g) : null; if (!items || items.length < 1) return false;
    if (this.menuMode === 'target') return false;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const d = key === 'ArrowDown' ? 1 : -1; let i = this.focus;
      for (let n = 0; n < items.length; n++) { i = (i + d + items.length) % items.length; if (!items[i].off) break; }
      this.focus = i; this.menuKey = ''; return true;
    }
    if (key === 'Enter' || key === 'z' || key === 'Z') { const it = items[this.focus]; if (it && !it.off) { it.run(); this.menuKey = ''; return true; } }
    return false;
  }
  syncMenu(g, proj, k, cw, ch, dpr) {
    const show = g.sel != null && !g.busy && !g.S.over && g.isHuman(g.S.side) && !g.dead;
    const panelOnly = () => { if (!g.levels) return this.moveUi?.hide(); if (!this.moveUi) { this.moveUi = new MoveUi(this); loadMoveArt(this.dataRoot).then(() => { this.menuKey = ''; }); } this.moveUi.syncPanel(g, k, dpr); };   // LEVELS: the read-only move card for any hovered / tapped plate (enemy or allied unit not under control)
    if (!show) { this.menu.style.display = 'none'; this.menuMode = 'main'; this.menuKey = ''; panelOnly(); return; }
    const v = this.stage.views.get(g.sel); if (!v || v.dead) { this.menu.style.display = 'none'; panelOnly(); return; }
    const items = this.items(g); if (!items) return;
    if (g.levels) {   // LEVELS: no floating Fight / Wait / Skill menu. The info panel is the command surface (cmdpanel.js, V2); only the attack card (greyed slot / Re-order) floats, above the panel
      if (!this.moveUi) { this.moveUi = new MoveUi(this); loadMoveArt(this.dataRoot).then(() => { this.menuKey = ''; }); }
      this.menu.style.display = 'none'; this.menuKey = '';
      if (this.lastSel !== g.sel) { this.moveUi.hide(); this.menuMode = 'main'; }
      this.lastSel = g.sel;
      this.moveUi.syncPanel(g, k, dpr);
      return;
    }
    if (this.menuMode === 'target') { this.menu.style.display = 'none'; this.menuKey = ''; return; }   // aiming: no floating Back (the dock's Back / Esc / right-click stay)
    const key = [g.sel, this.menuMode, g.opts.length, k, v.x, v.y, items.length, items.map(i => i.off ? 1 : 0).join('')].join('|');
    if (key !== this.menuKey) {
      if (this.lastSel !== g.sel) { this.menuMode = 'main'; this.focus = 0; }
      this.lastSel = g.sel; this.menuKey = key;
      this.menu.innerHTML = '';
      items.forEach((it, i) => this.menu.appendChild(this.button(it, i === this.focus, k, i, items, g)));
    }
    // the ROM puts the stack LEFT of the unit (right when there is no room); 'Follow unit' (default) keeps it clear of every clickable tile (placeMenu)
    const feet = proj(v.group.position), bw = 64 * k, bh = items.length * 20 * k + 2 * k * (items.length - 1);
    let [x, y] = this.menuPos(g, v, feet, proj, bw, bh, k, cw, ch);
    this.menu.style.display = 'block'; this.menu.style.transition = this.menuMoved ? 'transform 110ms ease-out' : 'none'; this.menuMoved = true;
    this.menu.style.transform = `translate(${Math.round(x / dpr)}px,${Math.round(y / dpr)}px)`;
    this.menu.style.width = Math.round(bw / dpr) + 'px';
  }
  /** Stack position (device px). Candidates in order: BEHIND the unit (opposite its facing / nearest enemy on screen), the two sides, the front last (no corners; if none is free 'behind' clamped into the viewport is used and kept until a near spot has been free for 400 ms); the first whose rect overlaps no clickable tile
   *  (move range, units; padded) and lies inside the board wins. Hysteresis: the current anchor is kept while it stays free; the verdict is recomputed at most every 80 ms or when the camera /
   *  selection changes. The old option 'Command menu position: Fixed' was removed 2026-11-23 (user decision): Follow unit is always on; `rom()` stays as the fallback. */
  menuPos(g, v, feet, proj, bw, bh, k, cw, ch) {
    const rom = () => { let x = feet.x - 12 * k - bw, y = feet.y - 24 * k - bh / 2; if (x < 0) x = feet.x + 12 * k; return [x, Math.max(2, Math.min(y, ch - bh - 2))]; };
    const st = this.stage, now = performance.now(), m = st.camera.matrixWorldInverse.elements, sig = g.sel + '|' + g.reach.length + '|' + cw + '|' + ch + '|' + k + '|' + bw + '|' + bh + '|' + feet.x.toFixed(0) + ',' + feet.y.toFixed(0) + '|' + m[0].toFixed(3) + m[5].toFixed(3) + m[12].toFixed(1) + m[13].toFixed(1);
    if (this.menuSig === sig && this.menuXY) return this.menuXY;
    if (this.menuSig && now - this.menuAt < 80 && this.menuXY && this.menuSel === g.sel) return this.menuXY;   // throttle while the camera moves
    this.menuSig = sig; this.menuAt = now; this.menuSel = g.sel;
    const S = st.model.S, cen = (cx, cy) => proj(st.model.center(cx, cy, S * 0.5)), pad = 3 * k, rects = [];
    const cells = new Map(); for (const c of g.reach) cells.set(c.x + ',' + c.y, c); for (const u of g.S.units) if (!u.dead && u.hp !== 0 && u.id !== g.sel) cells.set(u.x + ',' + u.y, u);
    for (const c of cells.values()) {
      const a = cen(c.x, c.y), b = cen(c.x + 1, c.y), d = cen(c.x, c.y + 1), hw = (Math.abs(b.x - a.x) + Math.abs(d.x - a.x)) / 2, hh = (Math.abs(b.y - a.y) + Math.abs(d.y - a.y)) / 2;
      rects.push([a.x - hw - pad, a.y - hh - pad, a.x + hw + pad, a.y + hh + pad]);
    }
    const own = [feet.x - 14 * k, feet.y - 50 * k, feet.x + 14 * k, feet.y + 6 * k], gap = 10 * k;
    const cand = { left: [feet.x - 12 * k - bw, feet.y - 24 * k - bh / 2], right: [feet.x + 12 * k, feet.y - 24 * k - bh / 2], above: [feet.x - bw / 2, feet.y - 52 * k - bh - gap], below: [feet.x - bw / 2, feet.y + 8 * k + gap],
    };
    const free = n => {
      const [x, y] = cand[n]; if (x < 0 || y < 0 || x + bw > cw || y + bh > ch) return false;
      const r = [x, y, x + bw, y + bh];
      if (r[0] < own[2] && r[2] > own[0] && r[1] < own[3] && r[3] > own[1]) return false;
      return !rects.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
    };
    // BEHIND the unit (design choice, not ROM): 'front' = screen direction of the unit's facing (core facing 0..3 = N E S W = cell dy-1 / dx+1 / dy+1 / dx-1), or toward the nearest enemy when that points elsewhere
    const me = g.S.units.find(u => u.id === g.sel), sd = (dx, dy) => { const a = cen(v.x, v.y), b = cen(v.x + dx, v.y + dy); return [b.x - a.x, b.y - a.y]; };
    let front = sd(...[[0, -1], [1, 0], [0, 1], [-1, 0]][(v.facing ?? 0) & 3]), best = 1e9;
    for (const u of g.S.units) if (me && !u.dead && u.hp !== 0 && u.side !== me.side) { const d = Math.abs(u.x - v.x) + Math.abs(u.y - v.y); if (d < best && d <= 8) { best = d; const e = sd(u.x - v.x, u.y - v.y); front = e; } }
    const horiz = Math.abs(front[0]) * 0.6 >= Math.abs(front[1]) * 0.45 ? front[0] : null;   // dominant axis on screen (the board is wider than tall)
    const fn = horiz != null ? (front[0] > 0 ? 'right' : 'left') : (front[1] > 0 ? 'below' : 'above'), opp = { left: 'right', right: 'left', above: 'below', below: 'above' }, behind = opp[fn];
    const room = n => { const [x, y] = cand[n]; return Math.min(x, y, cw - x - bw, ch - y - bh); };
    const sides = (fn === 'left' || fn === 'right' ? ['above', 'below'] : ['left', 'right']).sort((p, q) => room(q) - room(p));
    const order = [behind, ...sides, fn];   // behind, the two sides (more room first), front last; no corners
    const keep = this.menuSelA === g.sel && order.includes(this.menuAnchor) && this.menuAnchor !== 'rom' && free(this.menuAnchor);   // on a near spot: keep it while free
    let pick = keep ? this.menuAnchor : order.find(free);
    if (!keep && pick && this.menuSelA === g.sel && this.menuAnchor === 'rom') {   // on the fallback: leave only after the near spot has been free for 400 ms
      if (this.menuFreeN !== pick) { this.menuFreeN = pick; this.menuFreeAt = now; }
      if (now - this.menuFreeAt < 400) { pick = null; this.menuSig = null; }
    } else if (!pick || keep) this.menuFreeN = null;
    if (this.menuSelA !== g.sel) this.menuFreeN = null;
    this.menuSelA = g.sel;
    if (!pick) { this.menuAnchor = 'rom'; const [x, y] = cand[behind]; return this.menuXY = [Math.max(2, Math.min(x, cw - bw - 2)), Math.max(2, Math.min(y, ch - bh - 2))]; }   // fallback: behind, clamped (never in front)
    this.menuAnchor = pick; const [x, y] = cand[pick];
    return this.menuXY = [x, Math.max(2, Math.min(y, ch - bh - 2))];
  }
  /** A complete button from the ROM (label baked in), drawn at the HUD's pixel scale. */
  cmdButton(it, cmd, selected, k, i, g) {
    const dpr = window.devicePixelRatio || 1, c = document.createElement('canvas');
    // redraws itself in place for hover (rebuilding the menu under the pointer would swallow the click)
    c.draw = sel => {
      const r = this.atlas.lo.cells[cmd[(it.off ? 2 : 0) + (sel ? 1 : 0)]];
      if (c.width !== r[2] * k || c.height !== r[3] * k) { c.width = r[2] * k; c.height = r[3] * k; }
      const cx = c.getContext('2d'); cx.imageSmoothingEnabled = false; cx.clearRect(0, 0, c.width, c.height);
      cx.drawImage(this.atlas.lo.img, r[0], r[1], r[2], r[3], 0, 0, r[2] * k, r[3] * k);
      c.style.width = Math.round(r[2] * k / dpr) + 'px'; c.style.height = Math.round(r[3] * k / dpr) + 'px';
    };
    c.style.cssText = `display:block;margin-bottom:${Math.round(2 * k / dpr)}px;image-rendering:pixelated;pointer-events:${it.off ? 'none' : 'auto'};cursor:pointer`;
    c.draw(selected);
    c.onmouseenter = () => {
      this.focus = i;
      for (const b of this.menu.children) b.draw?.(b === c);
      if (it.opt) g.setHot(it.opt);
    };
    c.onmouseleave = () => { if (it.opt) g.setHot(null); };
    const lp = longPress(c, () => { if (it.reason) Tip.note(c, `${it.title}: not usable (${it.reason}).`, { pin: true }); }); c.onclick = e => { e.stopPropagation(); if (lp.fired()) { lp.reset(); return; } /* touch: a long-press showed the reason Tip (hover has none) */ it.run(); this.menuKey = ''; };
    return growHit(c);
  }
  /** Design D1 button: see skillItem. Redraws itself in place for hover / press (rebuilding the menu under the pointer would swallow the click). */
  skillButton(it, selected, k, i, g) {
    const dpr = window.devicePixelRatio || 1, c = document.createElement('canvas');
    // Exactly the ROM Fight / Wait behaviour (cmdButton): the canvas is the size of the state's cell, normal 61x15 (lo 115 / 120), selected 63x17 (lo 116 / 121, cell origin (1, 1)); the cell is drawn at (0, 0), so
    // the body and the label sit 1 px right / down inside the yellow ring when highlighted, and the buttons below move 2 px down, as they do under a highlighted Fight / Wait.
    c.draw = (hot, prs) => {
      const sel = hot || prs, W = sel ? 63 : 61, H = sel ? 17 : 15;
      if (c.width !== W * k || c.height !== H * k) { c.width = W * k; c.height = H * k; c.style.width = Math.round(W * k / dpr) + 'px'; c.style.height = Math.round(H * k / dpr) + 'px'; }
      const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.clearRect(0, 0, c.width, c.height); if (!this.cmn || !this.dsFont || !this.atlas.lo) return;
      const at = this.doc.groups.lo.buttons, [atlas, cell] = it.off ? (sel ? [this.atlas.lo, at.off_sel] : [this.cmn, 44]) : prs ? [this.cmn, 45] : hot ? [this.cmn, 43] : [this.cmn, 42], o = atlas.cells[cell];
      drawFrame(x, atlas, cell, -o[4], -o[5], W, H, k);   // cell origin cancelled: the frame fills the canvas from (0, 0)
      drawSkillFace(x, { lo: this.atlas.lo, small: this.dsFont, label: it.label, kind: it.icon || 'fan', x: sel ? 1 : 0, y: sel ? 1 : 0, k, grey: it.off, fill: it.off ? (it.used ? '#9bcf9b' : '#b0b0b0') : undefined });   // icon + label placed like the ROM Wait cell
    };
    c.style.cssText = `display:block;margin-bottom:${Math.round(2 * k / dpr)}px;image-rendering:pixelated;pointer-events:auto;cursor:${it.off ? 'default' : 'pointer'}`;
    c.draw(selected, false); let prs = false;
    c.onmouseenter = () => { this.focus = i; for (const b of this.menu.children) b.draw?.(b === c);   /* one highlight in the column, like Fight / Wait */ if (it.reason && !g.ui.skillCard?.open) Tip.note(c, `${it.title}: not usable (${it.reason}).`); };
    c.onmouseleave = () => { prs = false; c.draw(this.focus === i, false); if (it.reason) Tip.leave(); };
    c.onpointerdown = e => { if (e.button === 0) { prs = !it.off; c.draw(true, prs); } };
    c.onpointerup = () => { prs = false; c.draw(true, false); };
    const lp = longPress(c, () => { if (it.reason) Tip.note(c, `${it.title}: not usable (${it.reason}).`, { pin: true }); }); c.onclick = e => { e.stopPropagation(); if (lp.fired()) { lp.reset(); return; } /* touch: a long-press showed the reason Tip (hover has none) */ it.run(); this.menuKey = ''; };
    return growHit(c);
  }
  button(it, selected, k, i, items, g) {
    if (it.skillBtn) return this.skillButton(it, selected, k, i, g);
    const cmd = it.cmd && this.doc.groups.lo.cmd?.[it.cmd];
    if (cmd) return this.cmdButton(it, cmd, selected, k, i, g);
    const lo = this.doc.groups.lo.buttons, key = it.off ? (selected ? lo.off_sel : lo.off) : (selected ? lo.normal_sel : lo.normal);
    // a blank ROM button frame (sized from its atlas cell) with the label drawn on it
    const c = document.createElement('canvas'), dpr = window.devicePixelRatio || 1, r = this.atlas.lo.cells[key], W = r[2], H = r[3];
    const bcv = document.createElement('canvas'); bcv.width = W; bcv.height = H; const bx = bcv.getContext('2d'); bx.imageSmoothingEnabled = false;
    bx.drawImage(this.atlas.lo.img, r[0], r[1], W, H, 0, 0, W, H);
    const fill = it.off ? '#c8c8c8' : '#ffffff', edge = it.off ? '#505050' : '#1a2a6a';
    if (this.font) { const t = this.font.draw(it.label, fill, edge); bx.drawImage(t, Math.round((W - t.width) / 2), Math.round((H - t.height) / 2)); }
    else { const tw = textWidth(it.label); drawText(bx, it.label, Math.round((W - tw) / 2), Math.round((H - 7) / 2) - 1, fill, edge); }
    c.width = W * k; c.height = H * k;
    const cx = c.getContext('2d'); cx.imageSmoothingEnabled = false; cx.drawImage(bcv, 0, 0, W * k, H * k);
    c.style.cssText = `display:block;margin-bottom:${Math.round(2 * k / dpr)}px;width:${Math.round(W * k / dpr)}px;height:${Math.round(H * k / dpr)}px;image-rendering:pixelated;pointer-events:${it.off && !it.reason ? 'none' : 'auto'};cursor:${it.off ? 'default' : 'pointer'}`;
    c.onmouseenter = () => { this.focus = i; if (it.opt) g.setHot(it.opt); if (it.reason) Tip.note(c, `${it.title}: not usable (${it.reason}).`); };
    c.onmouseleave = () => { if (it.opt) g.setHot(null); if (it.reason) Tip.leave(); };
    const lp = longPress(c, () => { if (it.reason) Tip.note(c, `${it.title}: not usable (${it.reason}).`, { pin: true }); }); c.onclick = e => { e.stopPropagation(); if (lp.fired()) { lp.reset(); return; } /* touch: a long-press showed the reason Tip (hover has none) */ it.run(); this.menuKey = ''; };
    return growHit(c);
  }
}
