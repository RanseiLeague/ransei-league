// Cell effect drawing: the four channels (A floor fill, B ground stamp, C edge ring, D corner icons) for the layer stack of every
// cell, drawn on the real map: each cell with layers gets ONE terrain-following mesh (the cell's 3x3 vertex heights) textured by a 128 px canvas that this
// file repaints (fill + stamps + edges), plus camera-facing icon sprites at the corners. Ground meshes go through fx/look markOverlay like the start-cell
// markers (lit scene pass, covered by units, faded by Look.groundAlpha); icons are overlay sprites (never touch a unit's pixels).
// Art: ROM prop sheets (_out/viewer/props/OBJnnn.png, tinted copy of the frame) where the catalogue names one, else code-drawn shapes (placeholder / field).
import * as THREE from 'three';
import { markOverlay } from '../../fx/look.js';
import { KIND, CATS } from './catalog.js';

export const SIDE_COL = ['#00c5ff', '#ff4100', '#ffd800', '#b45cff'];   // army colours (labs/viewer/grid.js SIDE_COLORS; placeholder until the HUD atlas is sampled)
const N = 128, ease = t => t, back = t => { const c = 1.70158; t -= 1; return 1 + (c + 1) * t * t * t + c * t * t; };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const hex = (c, a = 1) => { const n = parseInt(c.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`; };
const DUR = { add: 450, rem: 450, flash: 520 };

// ---------- glyphs (code-drawn vector icons, not art) ----------
export function glyph(ctx, g, cx, cy, r, col = '#111') {
  ctx.save(); ctx.translate(cx, cy); ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.5, r * 0.18); ctx.lineJoin = ctx.lineCap = 'round';
  const poly = pts => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x * r, y * r) : ctx.moveTo(x * r, y * r)); ctx.closePath(); ctx.fill(); };
  switch (g) {
    case 'spike': poly([[-.8, .6], [-.5, -.5], [-.2, .6]]); poly([[-.25, .6], [.05, -.8], [.35, .6]]); poly([[.3, .6], [.55, -.4], [.85, .6]]); break;
    case 'rock': poly([[-.7, .3], [-.4, -.5], [.2, -.7], [.7, -.1], [.5, .6], [-.3, .65]]); break;
    case 'drop': ctx.beginPath(); ctx.moveTo(0, -.8 * r); ctx.quadraticCurveTo(.8 * r, .1 * r, 0, .75 * r); ctx.quadraticCurveTo(-.8 * r, .1 * r, 0, -.8 * r); ctx.fill(); break;
    case 'web': for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * .85 * r, Math.sin(a) * .85 * r); ctx.stroke(); }
      for (const k of [.4, .75]) { ctx.beginPath(); for (let i = 0; i <= 6; i++) { const a = i * Math.PI / 3; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * k * r, Math.sin(a) * k * r); } ctx.stroke(); } break;
    case 'flame': ctx.beginPath(); ctx.moveTo(0, -.9 * r); ctx.quadraticCurveTo(.9 * r, -.1 * r, .45 * r, .6 * r); ctx.quadraticCurveTo(0, .95 * r, -.45 * r, .6 * r); ctx.quadraticCurveTo(-.9 * r, -.1 * r, 0, -.9 * r); ctx.fill(); break;
    case 'sun': ctx.beginPath(); ctx.arc(0, 0, .4 * r, 0, 7); ctx.fill(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(Math.cos(a) * .6 * r, Math.sin(a) * .6 * r); ctx.lineTo(Math.cos(a) * .9 * r, Math.sin(a) * .9 * r); ctx.stroke(); } break;
    case 'rain': for (const [x, y] of [[-.45, -.2], [.1, -.5], [.4, .15], [-.1, .3]]) { ctx.beginPath(); ctx.moveTo(x * r, y * r); ctx.lineTo((x - .18) * r, (y + .45) * r); ctx.stroke(); } break;
    case 'sand': for (const y of [-.4, 0, .4]) { ctx.beginPath(); for (let i = 0; i <= 8; i++) { const x = -.85 + i * .21; ctx[i ? 'lineTo' : 'moveTo'](x * r, (y + Math.sin(i * 1.3 + y * 4) * .12) * r); } ctx.stroke(); } break;
    case 'flake': for (let i = 0; i < 3; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(Math.cos(a) * .85 * r, Math.sin(a) * .85 * r); ctx.lineTo(-Math.cos(a) * .85 * r, -Math.sin(a) * .85 * r); ctx.stroke(); } break;
    case 'bolt': poly([[.15, -.9], [-.55, .15], [-.05, .15], [-.2, .9], [.55, -.2], [.05, -.2]]); break;
    case 'leaf': ctx.beginPath(); ctx.moveTo(-.7 * r, .6 * r); ctx.quadraticCurveTo(-.7 * r, -.8 * r, .75 * r, -.7 * r); ctx.quadraticCurveTo(.8 * r, .6 * r, -.7 * r, .6 * r); ctx.fill(); break;
    case 'mist': for (const [x, y, k] of [[-.35, -.15, .35], [.3, -.2, .3], [0, .3, .4]]) { ctx.beginPath(); ctx.arc(x * r, y * r, k * r, 0, 7); ctx.fill(); } break;
    case 'shield': poly([[-.65, -.7], [.65, -.7], [.65, .1], [0, .85], [-.65, .1]]); break;
    case 'diamond': poly([[0, -.9], [.7, 0], [0, .9], [-.7, 0]]); break;
    case 'star': for (let i = 0, pts = []; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, k = i % 2 ? .4 : .9; pts.push([Math.cos(a) * k, Math.sin(a) * k]); if (i === 9) poly(pts); } break;
    case 'down': poly([[-.25, -.8], [.25, -.8], [.25, 0], [.65, 0], [0, .8], [-.65, 0], [-.25, 0]]); break;
    case 'mud': ctx.beginPath(); ctx.ellipse(0, .1 * r, .8 * r, .5 * r, 0, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(-.2 * r, -.45 * r, .2 * r, 0, 7); ctx.fill(); break;
    default: ctx.beginPath(); ctx.arc(0, 0, .5 * r, 0, 7); ctx.fill();
  }
  ctx.restore();
}

/** Category patterns for colour-blind-safe identity (hatch / wave / dots / grid), drawn clipped to the canvas. */
export function pattern(ctx, kind, col, a, w = N) {
  ctx.save(); ctx.strokeStyle = hex(col, a); ctx.fillStyle = hex(col, a); ctx.lineWidth = 3;
  const p = CATS[KIND[kind].cat].pattern;
  if (p === 'hatch') for (let i = -w; i < w * 2; i += 16) { ctx.beginPath(); ctx.moveTo(i, w); ctx.lineTo(i + w, 0); ctx.stroke(); }
  else if (p === 'wave') for (let y = 12; y < w; y += 20) { ctx.beginPath(); for (let x = 0; x <= w; x += 4) ctx[x ? 'lineTo' : 'moveTo'](x, y + Math.sin(x / 8) * 4); ctx.stroke(); }
  else if (p === 'dots') for (let y = 8; y < w; y += 18) for (let x = (y / 18 & 1) ? 17 : 8; x < w; x += 18) { ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 7); ctx.fill(); }
  else if (p === 'grid') for (let i = 0; i <= w; i += 22) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, w); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke(); }
  ctx.restore();
}

function placeholderShape(ctx, id, s) {   // code-drawn stand-ins for the kinds without a ROM sheet (labelled PLACEHOLDER in the lab)
  ctx.save(); ctx.scale(s / 64, s / 64); ctx.lineJoin = 'round';
  if (id === 'stealth_rock') {
    for (const [x, y, k] of [[20, 40, 1], [42, 36, 1.2], [32, 22, .9], [50, 48, .8], [14, 24, .7]]) { ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + k, r = 9 * k + (i % 2) * 4; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.stroke(); }
  } else {                                              // sticky web
    ctx.lineWidth = 2; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(32, 32); ctx.lineTo(32 + Math.cos(a) * 30, 32 + Math.sin(a) * 30); ctx.stroke(); }
    for (const r of [10, 19, 28]) { ctx.beginPath(); for (let i = 0; i <= 8; i++) { const a = i * Math.PI / 4, k = r * (i % 2 ? .93 : 1); ctx[i ? 'lineTo' : 'moveTo'](32 + Math.cos(a) * k, 32 + Math.sin(a) * k); } ctx.stroke(); }
  }
  ctx.restore();
}

// ---------- geometry ----------
function cellGeom(model, c, lift) {
  const pos = new Float32Array(27), uv = new Float32Array(18), S = model.S;
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
    const k = j * 3 + i, p = model.origin.clone().addScaledVector(model.xv, (c.x + i / 2) * S).addScaledVector(model.yv, (c.y + j / 2) * S);
    p.y = model.height(c.h && c.h.length === 9 ? c.h[k] : c.top) + lift + model.liftOf(c.x, c.y); pos.set([p.x, p.y, p.z], k * 3); uv.set([i / 2, j / 2], k * 2);
  }
  const idx = []; for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const a = j * 3 + i; idx.push(a, a + 1, a + 4, a, a + 4, a + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeBoundingSphere(); return g;
}

export class CellFxView {
  constructor({ scene, model, root, has, look = null }) {
    this.look = look;   // fx/Look: ground stamps become lit, shadowed floor decals (the technique of the W3 switch / button props, labs/shared/props.js) instead of flat canvas pixels
    this.scene = scene; this.model = model; this.root = root; this.has = has;     // has(x, y, kindId) -> bool: does that cell hold this kind (edge boundaries)
    this.group = new THREE.Group(); scene.add(this.group);
    this.cells = new Map(); this.sheets = new Map(); this.tinted = new Map(); this.iconTex = new Map(); this.floats = [];
    this.o = { fillOpacity: 0.38, stampOpacity: 0.95, outline: 'auras', outlineW: 5, iconCorner: 'corners', iconSize: 0.3, iconScale: 'screen', patterns: 'subtle', maxIcons: 4,
      ambient: true, pulse: true, speed: 1, tint: 0.5, reduceMotion: false };
    this.round = 0; this.lastDraw = 0; this.nowMs = 0;
  }
  async loadSheets(kinds) {   // ROM prop sheets (decoded by tools/gimmicks.py); a missing file leaves the kind on its placeholder shape
    const need = [...new Set(kinds.filter(k => k.art === 'rom').map(k => k.sheet))];
    await Promise.all(need.map(n => new Promise(res => { const im = new Image(); im.onload = () => { this.sheets.set(n, im); res(); }; im.onerror = () => res(); im.src = `${this.root}props/OBJ${String(n).padStart(3, '0')}.png`; })));
    this.tinted.clear();
  }
  hasRomArt(kind) { return kind.art === 'rom' && this.sheets.has(kind.sheet); }
  artLabel(kind) { return kind.art === 'rom' ? (this.sheets.has(kind.sheet) ? 'ROM art' : 'PLACEHOLDER (ROM sheet missing)') : kind.art === 'placeholder' ? 'PLACEHOLDER' : 'code field'; }
  set(opts) { Object.assign(this.o, opts); this.dirty = true; this.tinted.clear(); }

  /** Replace the layers of one cell. New ids pop in after `delay` ms, ids that vanished play their removal (`reason`). layers: [{id, kind, side, level, turnsLeft}] */
  setCell(x, y, layers, { delay = 0, reason = 'expired', now = this.nowMs } = {}) {
    const key = y * this.model.w + x; let v = this.cells.get(key);
    if (!v && !layers.length) return;
    if (!v) v = this._make(x, y, key);
    const seen = new Set(layers.map(l => l.id));
    for (const l of layers) { const it = v.items.get(l.id); if (it) { it.l = l; if (it.dying) it.dying = null; } else v.items.set(l.id, { l, t0: now, delay, dying: null, flashAt: -1e9 }); }
    for (const [id, it] of v.items) if (!seen.has(id) && !it.dying) it.dying = { t0: now + delay, reason };
    v.dirty = true; v.iconSig = '';
  }
  _make(x, y, key) {
    const m = this.model, c = m.cell(x, y), cv = document.createElement('canvas'); cv.width = cv.height = N;
    const tex = new THREE.CanvasTexture(cv); tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const mesh = new THREE.Mesh(cellGeom(m, c, m.S * 0.05), mat); mesh.frustumCulled = false; mesh.renderOrder = 5; markOverlay(mesh); this.group.add(mesh);
    const v = { x, y, key, c, cv, ctx: cv.getContext('2d'), tex, mesh, items: new Map(), icons: [], dirty: true, iconSig: '' };
    this.cells.set(key, v); return v;
  }
  flash(x, y, layerId, delay = 0, now = this.nowMs) { const it = this.cells.get(y * this.model.w + x)?.items.get(layerId); if (it) it.flashAt = now + delay; }
  /** Floating text over a cell (damage numbers, status names). */
  float(x, y, text, col = '#fff', delay = 0) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96; const g = cv.getContext('2d');
    g.font = 'bold 54px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 10; g.strokeStyle = '#000'; g.strokeText(text, 128, 48); g.fillStyle = col; g.fillText(text, 128, 48);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
    markOverlay(sp); sp.renderOrder = 60; sp.visible = false; this.group.add(sp); this.floats.push({ sp, x, y, t0: this.nowMs + delay });
  }

  // ---- drawing ----
  _stampImg(kind, frame, flash) {
    const key = kind.id + ':' + frame + (flash ? ':f' : ''), got = this.tinted.get(key); if (got) return got;
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    if (this.hasRomArt(kind)) {
      const im = this.sheets.get(kind.sheet), fs = im.height, n = Math.max(1, Math.round(im.width / fs)), f = ((frame % n) + n) % n;
      const sc = Math.min(64 / fs, 64 / fs); g.drawImage(im, f * fs, 0, fs, fs, 32 - fs * sc / 2, 64 - fs * sc, fs * sc, fs * sc);   // the frame's foot on the stamp's bottom edge
      g.globalCompositeOperation = 'source-atop'; g.fillStyle = flash ? '#fff' : hex(kind.color, this.o.tint); g.fillRect(0, 0, 64, 64);
    } else {
      g.fillStyle = flash ? '#fff' : hex(kind.color, 0.9); g.strokeStyle = flash ? '#fff' : '#1a1a1a'; if (kind.art === 'placeholder') placeholderShape(g, kind.id, 64);
    }
    this.tinted.set(key, cv); return cv;
  }
  _phase(it, now) {   // appear / remove / flash progress of one layer
    let a = 1, s = 1;
    const t = (now - it.t0 - it.delay) / DUR.add * this.speedInv(); if (!this.o.reduceMotion) { if (t < 1) { a = clamp(t * 1.6); s = t <= 0 ? 0 : back(clamp(t)); } }
    else if (now < it.t0 + it.delay) { a = 0; s = 0; }
    if (it.dying) { const q = this.o.reduceMotion ? (now >= it.dying.t0 ? 1 : 0) : clamp((now - it.dying.t0) / DUR.rem * this.speedInv()); a *= 1 - q; s *= it.dying.reason === 'cleared' ? 1 + q * 0.25 : 1 - 0.45 * q; if (q >= 1) it.gone = true; }
    const f = this.o.reduceMotion ? 0 : clamp(1 - (now - it.flashAt) / DUR.flash * this.speedInv()) * (now >= it.flashAt ? 1 : 0);
    return { a, s, f };
  }
  speedInv() { return this.o.speed || 1; }
  _draw(v, now) {
    const g = v.ctx, o = this.o, prio = it => CATS[KIND[it.l.kind].cat].prio, items = [...v.items.values()].sort((a, b) => prio(a) - prio(b) || a.l.id - b.l.id);
    g.clearRect(0, 0, N, N); g.save(); g.beginPath(); g.rect(0, 0, N, N); g.clip();
    const ph = new Map(items.map(it => [it, this._phase(it, now)]));
    // A: floor fill (one: the highest-priority field / pool layer)
    const fills = items.filter(it => { const k = KIND[it.l.kind]; return k.cat === 'weather' || k.cat === 'terrain' || k.fill; });
    const top = fills[fills.length - 1];
    if (top) { const k = KIND[top.l.kind], p = ph.get(top), pulse = o.pulse && !o.reduceMotion && k.cat === 'pool' ? 0.85 + 0.15 * Math.sin(now / 260) : 1;
      g.fillStyle = hex(k.color, o.fillOpacity * p.a * pulse); g.fillRect(0, 0, N, N);
      const pa = o.patterns === 'off' ? 0 : o.patterns === 'strong' ? 0.75 : 0.34; if (pa) pattern(g, k.id, k.color, pa * p.a, N);
      if (p.f > 0) { g.fillStyle = `rgba(255,255,255,${p.f * 0.5})`; g.fillRect(0, 0, N, N); } }
    // B: ground stamps (hazards, pools, pads): at most the top two by priority; level adds copies
    const stamps = this.look ? [] : items.filter(it => KIND[it.l.kind].art !== 'field' && KIND[it.l.kind].cat !== 'screen').slice(-2).sort((a, b) => !!KIND[b.l.kind].fill - !!KIND[a.l.kind].fill);   // fill-type art (pools, terrains) underneath, hazards on top
    stamps.forEach((it, si) => {
      const k = KIND[it.l.kind], p = ph.get(it), lvl = it.l.level, two = stamps.length === 2, shrink = two && k.fill ? 0.62 : 1;
      const big = (k.fill ? 0.8 : lvl === 1 ? 0.64 : lvl === 2 ? 0.48 : 0.42) * shrink, lay = (k.fill || lvl === 1 ? [[0.5, 0.86]] : lvl === 2 ? [[0.32, 0.8], [0.68, 0.64]] : [[0.3, 0.84], [0.7, 0.84], [0.5, 0.52]]).map(([x, y]) => [x, two && k.fill ? y - 0.3 : two ? y + 0.1 : y]);
      const off = 0, frame = k.frames ? Math.floor(now / 130) % k.frames : (k.frame || 0);
      for (const [px, py] of lay) {
        const sz = big * N * p.s, x = (px + off * (lay.length === 1 ? 1 : 0)) * N - sz / 2, y = py * N - sz;
        g.save(); g.globalAlpha = o.stampOpacity * p.a; g.imageSmoothingEnabled = false; g.shadowColor = 'rgba(0,0,0,.7)'; g.shadowBlur = 8; g.shadowOffsetY = 2;
        g.fillStyle = hex(k.color, 0.9); g.strokeStyle = '#1a1a1a';
        g.drawImage(this._stampImg(k, frame, false), x, y, sz, sz); g.shadowColor = 'transparent';
        if (p.f > 0) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = p.f; g.drawImage(this._stampImg(k, frame, true), x, y, sz, sz); }
        g.restore();
      }
    });
    // C: edge ring: screens dashed with chevrons, fields solid, only on the sides where the neighbour lacks the same kind (a region reads as one area)
    if (o.outline !== 'off') for (const it of items) {
      const k = KIND[it.l.kind], isScreen = k.cat === 'screen', isField = k.cat === 'weather' || k.cat === 'terrain';
      if (!(isScreen || (isField && o.outline === 'all'))) continue; const p = ph.get(it);
      const W = o.outlineW, d = this.dash ?? 0, col = hex(k.color, p.a), side = SIDE_COL[it.l.side % 4];
      for (const [dx, dy, x0, y0, x1, y1] of [[0, -1, 0, 0, N, 0], [1, 0, N, 0, N, N], [0, 1, N, N, 0, N], [-1, 0, 0, N, 0, 0]]) {
        if (this.has(v.x + dx, v.y + dy, k.id)) continue;
        const ix = (x0 === 0 && x1 === 0 ? W : x0 === N && x1 === N ? -W : 0) / 2 + (dx === 0 ? 0 : 0), iy = (y0 === 0 && y1 === 0 ? W : y0 === N && y1 === N ? -W : 0) / 2;
        g.save(); g.lineCap = 'butt'; if (isScreen) g.setLineDash([14, 9]);
        for (const [c, w, a] of [['rgba(10,12,18,' + 0.75 * p.a + ')', W + 4, 1], [col, W, 1]]) { g.strokeStyle = c; g.lineWidth = w; g.lineDashOffset = -d; g.beginPath(); g.moveTo(x0 + ix, y0 + iy); g.lineTo(x1 + ix, y1 + iy); g.stroke(); }
        g.setLineDash([]); g.strokeStyle = hex(side, p.a * 0.95); g.lineWidth = 2; g.beginPath(); g.moveTo(x0 + ix * 3.2, y0 + iy * 3.2); g.lineTo(x1 + ix * 3.2, y1 + iy * 3.2); g.stroke();   // owner side rim (inner thin line)
        g.restore();
      }
    }
    g.restore(); v.tex.needsUpdate = true;
  }
  _icon(layer, badge, hi) {
    const k = KIND[layer.kind], key = [layer.kind, layer.side, layer.level, badge, hi].join('|'); let t = this.iconTex.get(key); if (t) return t;
    const cv = document.createElement('canvas'); cv.width = cv.height = 96; const g = cv.getContext('2d'), side = SIDE_COL[layer.side % 4];
    g.fillStyle = 'rgba(8,10,16,.88)'; g.beginPath(); g.arc(48, 46, 38, 0, 7); g.fill();
    g.fillStyle = k.color; g.beginPath(); g.arc(48, 46, 31, 0, 7); g.fill();
    g.strokeStyle = side; g.lineWidth = 6; g.beginPath(); g.arc(48, 46, 34, 0, 7); g.stroke();                         // rim = owner side
    glyph(g, k.glyph, 48, 46, 21, '#0d0f14');
    if (layer.level > 1) for (let i = 0; i < layer.level; i++) { g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); g.arc(48 + (i - (layer.level - 1) / 2) * 15, 88, 5.5, 0, 7); g.fill(); g.stroke(); }   // level pips
    if (badge !== '') { g.fillStyle = '#000'; g.beginPath(); g.arc(76, 20, 16, 0, 7); g.fill(); g.fillStyle = badge === '!' ? '#ff6a4a' : '#fff'; g.font = 'bold 24px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(badge, 76, 21); }   // turns left in the last 2 rounds
    t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; this.iconTex.set(key, t); return t;
  }
  _overflow(n) {
    const key = 'ov' + n; let t = this.iconTex.get(key); if (t) return t;
    const cv = document.createElement('canvas'); cv.width = cv.height = 96; const g = cv.getContext('2d');
    g.fillStyle = 'rgba(8,10,16,.9)'; g.beginPath(); g.arc(48, 46, 38, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.arc(48, 46, 33, 0, 7); g.stroke();
    g.fillStyle = '#fff'; g.font = 'bold 38px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('+' + n, 48, 48);
    t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; this.iconTex.set(key, t); return t;
  }
  _icons(v, now, camera) {
    const o = this.o, S = this.model.S, items = [...v.items.values()].filter(it => !it.gone).sort((a, b) => CATS[KIND[b.l.kind].cat].prio - CATS[KIND[a.l.kind].cat].prio || b.l.id - a.l.id);
    const sig = items.map(it => it.l.id + ':' + it.l.level + ':' + it.l.turnsLeft + (it.dying ? 'd' : '')).join(',') + o.iconCorner + o.maxIcons;
    if (sig !== v.iconSig) {
      v.iconSig = sig; for (const s of v.icons) { this.group.remove(s.sp); s.sp.material.dispose(); } v.icons = [];
      if (o.iconCorner !== 'off') {
        const lim = o.maxIcons, shown = items.length > lim ? items.slice(0, lim - 1) : items, more = items.length - shown.length;
        shown.forEach((it, i) => v.icons.push(this._mkIcon(v, it, this._icon(it.l, it.l.turnsLeft <= 2 && it.l.turnsLeft < 9000 ? (it.l.turnsLeft <= 1 ? '!' : String(it.l.turnsLeft)) : '', 0), i)));
        if (more > 0) v.icons.push(this._mkIcon(v, null, this._overflow(more), shown.length));
      }
    }
    const CO = [[-1, -1], [1, -1], [1, 1], [-1, 1]];   // NW NE SE SW (cell-axis corners)
    for (const ic of v.icons) {
      const p = ic.it ? this._phase(ic.it, now) : { a: 1, s: 1, f: 0 }, bounce = ic.it && !this.o.reduceMotion ? Math.sin(clamp(1 - (now - ic.it.flashAt) / 400) * Math.PI) * 0.35 : 0;
      const slot = o.iconCorner === 'centre' ? [0, 0] : CO[ic.i % 4], cx = o.iconCorner === 'centre' ? (ic.i - (v.icons.length - 1) / 2) * 0.34 : slot[0] * 0.34, cy = o.iconCorner === 'centre' ? 0 : slot[1] * 0.34;
      const pos = this.model.center(v.x, v.y, S * (0.2 + bounce * 0.25)).addScaledVector(this.model.xv, cx * S).addScaledVector(this.model.yv, cy * S);
      ic.sp.position.copy(pos);
      const dist = camera.position.distanceTo(pos), world = S * o.iconSize * (o.iconScale === 'world' ? 1 : 1), screen = Math.max(dist * 0.062 * o.iconSize / 0.3 * 0.5, S * 0.12);
      const sz = (o.iconScale === 'world' ? world : Math.min(screen, S * 0.5)) * p.s; ic.sp.scale.set(sz, sz, 1); ic.sp.material.opacity = p.a; ic.sp.visible = p.a > 0.02 && sz > 0;
    }
  }
  _mkIcon(v, it, tex, i) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })); markOverlay(sp); sp.renderOrder = 50; this.group.add(sp); return { sp, it, i }; }

  // ---- ground stamps as floor decals (pseudo-3D): the same path as the ROM's switch / button props (labs/shared/props.js floor decal): a flat quad lying on the cell, ROM art with its own shading
  // (only a light kind tint), alphaTest edges, lit + shadowed like the terrain through Look.addDecal, polygon offset -2 / -2, lifted above the surface (SWITCH_LIFT = 8 of 100 = 0.08 cell, +0.03 per stacked layer),
  // turned with the camera yaw so the art's top points up the screen (props.turnSwitches). Never touches unit sprites: units draw at their own fixed tiers (fx/spriteorder.js) above floor decals.
  _stampList(v) {
    const items = [...v.items.values()].filter(it => !it.gone && KIND[it.l.kind].art !== 'field' && KIND[it.l.kind].cat !== 'screen').sort((a, b) => CATS[KIND[a.l.kind].cat].prio - CATS[KIND[b.l.kind].cat].prio || a.l.id - b.l.id).slice(-2);
    items.sort((a, b) => !!KIND[b.l.kind].fill - !!KIND[a.l.kind].fill);   // fill-type art (pools) underneath, hazards on top
    return items;
  }
  _stamps(v, now, camera) {
    const items = this._stampList(v), two = items.length === 2, sig = items.map(it => it.l.id + ':' + it.l.level).join(',') + this.o.tint;
    if (sig !== v.stampSig) {
      v.stampSig = sig;
      for (const d of v.stamps || []) this._dropStamp(d);
      v.stamps = [];
      items.forEach((it, si) => {
        const k = KIND[it.l.kind], lvl = it.l.level, shrink = two && k.fill ? 0.62 : 1;
        const big = (k.fill ? 0.8 : lvl === 1 ? 0.64 : lvl === 2 ? 0.48 : 0.42) * shrink;
        const lay = (k.fill || lvl === 1 ? [[0.5, 0.62]] : lvl === 2 ? [[0.3, 0.56], [0.7, 0.44]] : [[0.3, 0.6], [0.7, 0.6], [0.5, 0.3]]).map(([x, y]) => [x, two && k.fill ? y - 0.22 : two ? y + 0.08 : y]);
        for (const [px, py] of lay) {
          const cv = document.createElement('canvas'); cv.width = cv.height = 64;
          const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
          const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, transparent: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
          m.frustumCulled = false; this.look.addDecal(m); this.group.add(m);
          v.stamps.push({ m, tex, cv, it, k, big, px, py, layer: si, frame: -1 });
        }
      });
    }
    const S = this.model.S, o = this.o;
    for (const d of v.stamps || []) {
      const ph = this._phase(d.it, now), frame = d.k.frames ? Math.floor(now / 130) % d.k.frames : (d.k.frame || 0), fl = ph.f > 0.25 ? 1 : 0, key = frame * 2 + fl;
      if (d.frame !== key) {   // repaint the stamp texture (frame / flash); decals take only a light tint so the ROM art keeps its own shading
        d.frame = key; const g = d.cv.getContext('2d'); g.clearRect(0, 0, 64, 64); g.imageSmoothingEnabled = false;
        const save = this.o.tint; this.o.tint = Math.min(save, 0.28); this.tinted.delete(d.k.id + ':' + frame); g.drawImage(this._stampImg(d.k, frame, !!fl), 0, 0); this.o.tint = save; this.tinted.delete(d.k.id + ':' + frame);
        d.tex.needsUpdate = true;
      }
      const sc = Math.max(0.001, d.big * S * ph.s), pos = this.model.stand(v.x, v.y, S * (0.08 + 0.03 * d.layer)).addScaledVector(this.model.xv, (d.px - 0.5) * S).addScaledVector(this.model.yv, (d.py - 0.5) * S);
      d.m.position.copy(pos); d.m.scale.set(sc, 1, sc); d.m.visible = ph.a > 0.02;
      const dx = this.model.center(v.x, v.y).x - camera.position.x, dz = this.model.center(v.x, v.y).z - camera.position.z;
      d.m.rotation.y = Math.atan2(-dx, -dz);
    }
  }
  _dropStamp(d) { this.group.remove(d.m); this.look.removeDecal(d.m); d.m.geometry.dispose(); d.m.material.dispose(); d.tex.dispose(); }
  update(nowMs, camera) {
    this.nowMs = nowMs; this.dash = this.o.reduceMotion ? 0 : (nowMs / 90 * this.speedInv()) % 23;
    const step = nowMs - this.lastDraw > 66; if (step) this.lastDraw = nowMs;
    for (const [key, v] of this.cells) {
      for (const [id, it] of v.items) if (it.gone) { v.items.delete(id); v.dirty = true; v.iconSig = ''; }
      if (!v.items.size) { this.group.remove(v.mesh); v.mesh.geometry.dispose(); v.mesh.material.dispose(); v.tex.dispose(); for (const d of v.stamps || []) this._dropStamp(d); for (const s of v.icons) { this.group.remove(s.sp); s.sp.material.dispose(); } this.cells.delete(key); continue; }
      const animating = this.o.ambient || [...v.items.values()].some(it => it.dying || nowMs - it.t0 - it.delay < 700 || nowMs - it.flashAt < 700);
      if ((v.dirty || (step && animating)) && (step || v.dirty)) { this._draw(v, nowMs); v.dirty = false; }
      this._icons(v, nowMs, camera); if (this.look) this._stamps(v, nowMs, camera);
    }
    this.floats = this.floats.filter(f => {
      const t = (nowMs - f.t0) / 1100; if (t < 0) return true; if (t >= 1) { this.group.remove(f.sp); f.sp.material.map.dispose(); f.sp.material.dispose(); return false; }
      const S = this.model.S; f.sp.visible = true; f.sp.position.copy(this.model.center(f.x, f.y, S * (0.55 + t * 0.7))); const d = Math.max(S * 0.8, camera.position.distanceTo(f.sp.position) * 0.075); f.sp.scale.set(d * 2.2, d * 0.825, 1); f.sp.material.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3; return true;
    });
  }
  clear() { for (const [, v] of this.cells) { this.group.remove(v.mesh); v.mesh.geometry.dispose(); v.mesh.material.dispose(); v.tex.dispose(); for (const d of v.stamps || []) this._dropStamp(d); for (const s of v.icons) { this.group.remove(s.sp); s.sp.material.dispose(); } } this.cells.clear(); for (const f of this.floats) this.group.remove(f.sp); this.floats = []; }
  dispose() { this.clear(); this.scene.remove(this.group); }
}
