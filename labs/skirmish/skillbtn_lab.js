// BUTTON DESIGN section of the Warrior Skill Lab (skilllab.js, view "D"): six designs for the "how do I get to my Warrior Skill" button, each in
// ready / greyed (with reason) / used states, hover + press, dark / light stack backgrounds, 1x / 2x DS scale. All pieces are built from the original DS
// button assets and ROM fonts, never cropped letters: cmn blank buttons 42 normal / 43 selected / 44 disabled / 45 pressed (the Auto / x1 strip and Yes / No
// cells, battlestrip.js), lo 337 / 338 / 339 Warrior button (lowerdock.js), the warlord head icon stl_busho_s, labels through drawText with the ROM 'font' / 'small'.
// The half-height pill and the small chip / badge reuse the blank cell's frame: its left half and right half (top half and bottom half) are joined at a smaller
// size, so the frame is the ROM's, only shorter [G]. Glow / shine / pulse are drawn with canvas gradients [G] and stay still under prefers-reduced-motion.
// Mock only: nothing here changes the real game; the real stack button (hud.js skillItem) stays until the user picks.
import { drawRole, fontRole } from '../shared/text.js';
import { drawFrame, drawSkillFace } from './skillcard.js';

export const DESIGNS = [
  ['1', '1  Full DS button, same size as Fight / Wait (CHOSEN, now the real stack button)'],
  ['2', '2  Half-height pill below the stack (not chosen)'],
  ['3', '3  Warlord portrait chip + tiny label (not chosen)'],
  ['4', '4  Ready glow + shine on the full button (not chosen)'],
  ['5', '5  Corner badge on the unit plate (not in the stack) (not chosen)'],
  ['6', '6  Dock Warrior button glows when ready (stack button removed) (not chosen)'],
  ['7', '7  Chosen button (61x15, same height as Fight / Wait) + an icon like theirs: gold Warrior emblem or white fan emblem'],
];
const PW = 176, PH = 124, BG = { dark: '#27324f', light: '#d7e4bd' };
const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const GREY = '#b0b0b0', USED = '#9bcf9b';

/** host: element to fill. R: { cmn, lo, font, small }. get(): { st (page state), info(), head (Image|null) }. */
export function mountButtons(host, R, get) {
  const { cmn, lo, font, small } = R, cvs = [];
  // ---- frame: the blank cell at any size up to its own (halves joined) ----
  function frame(ctx, i, x, y, w, h, k) {
    const c = cmn.cells[i]; if (!c) return;
    const lw = Math.floor(w / 2), rw = w - lw, th = Math.floor(h / 2), bh = h - th, [sx, sy, sw, sh, ox, oy] = c;
    ctx.imageSmoothingEnabled = false;
    const part = (a, b, dw, dh, dx, dy) => ctx.drawImage(cmn.img, a, b, dw, dh, Math.round((x + ox + dx) * k), Math.round((y + oy + dy) * k), dw * k, dh * k);
    part(sx, sy, lw, th, 0, 0); part(sx + sw - rw, sy, rw, th, lw, 0); part(sx, sy + sh - bh, lw, bh, 0, th); part(sx + sw - rw, sy + sh - bh, rw, bh, lw, th);
  }
  const cellOf = (s, hov, prs) => s.state !== 'ready' ? 44 : prs ? 45 : hov ? 43 : 42;
  const labelFill = s => s.state === 'greyed' ? GREY : s.state === 'used' ? USED : undefined;
  const text = (ctx, f, t, x, y, k, s, extra = {}) => { const fill = labelFill(s); drawRole(ctx, f, fontRole(f), t, x, y, k, { align: 'c', ...(fill ? { fill } : {}), ...extra }); };
  const pulse = t => REDUCED ? 0.55 : 0.5 + 0.5 * Math.sin(t / 1000 * 2.6);
  function glow(ctx, x, y, w, h, k, t, a = 1) {
    const p = pulse(t); ctx.save(); ctx.shadowColor = `rgba(255,226,80,${0.55 + 0.4 * p})`; ctx.shadowBlur = (4 + 5 * p) * k * a; ctx.fillStyle = 'rgba(255,226,80,0.28)';
    ctx.fillRect(x * k, y * k, w * k, h * k); ctx.restore();
  }
  function shine(ctx, x, y, w, h, k, t) {
    if (REDUCED) return; const ph = (t % 2400) / 2400, bx = x - 16 + (w + 32) * ph; ctx.save(); ctx.beginPath(); ctx.rect((x + 2) * k, (y + 2) * k, (w - 4) * k, (h - 5) * k); ctx.clip();
    const g = ctx.createLinearGradient(bx * k, 0, (bx + 14) * k, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(x * k, y * k, w * k, h * k); ctx.restore();
  }
  const reasonOf = (inf, s) => s.state === 'greyed' ? 'Not usable: nobody would change' : s.state === 'used' ? 'Already used this battle' : 'Ready: ' + inf.name;

  /** Draw one mock stack panel; returns the hit rect [x, y, w, h] of the skill control in DS px. */
  function panel(ctx, k, s, t) {
    const inf = get().info(), head = get().head, hov = s.hover, prs = s.press, d = s.design, ready = s.state === 'ready';
    ctx.fillStyle = BG[s.bg]; ctx.fillRect(0, 0, PW * k, PH * k);
    ctx.fillStyle = s.bg === 'dark' ? '#1f2842' : '#c4d5a6'; for (let i = 0; i < PH; i += 8) ctx.fillRect(0, i * k, PW * k, k);   // faint board ground lines
    const lab = s.label === 'name' ? inf.name : s.label === 'warrior' ? 'Warrior' : 'Skill';
    // Fight (focused) / Wait, as in the game
    lo.draw(ctx, 116, 10, 8, k); lo.draw(ctx, 120, 10, 25, k);   // the ROM Fight (focused) / Wait cells, icon + label baked, 61x15
    let hit = null;
    const boxText = (cx, y, w) => ({ box: [cx - w / 2 + 2, cx + w / 2 - 2, y, y + 17] });
    if (d === '1' || d === '4' || d === '7') {   // 61x15 at (10, 42): same size and height as Fight / Wait (the real stack button, hud.js skillButton)
      if (d === '4' && ready) glow(ctx, 10, 42, 61, 15, k, t);
      drawFrame(ctx, cmn, cellOf(s, hov, prs), 10, 42, 61, 15, k);
      if (d === '7') {
        drawSkillFace(ctx, { lo, small, label: lab, kind: get().st.bicon, x: 10, y: 42, k, grey: !ready, fill: labelFill(s) });   // laid out like the ROM Fight / Wait cells
      } else text(ctx, small, lab, 40.5, 45, k, s, { box: [12, 69, 45, 57] });
      if (d === '4' && ready) shine(ctx, 10, 42, 61, 15, k, t);
      hit = [10, 42, 61, 15];
    } else if (d === '2') {
      frame(ctx, cellOf(s, hov, prs), 10, 44, 55, 14, k); text(ctx, small, lab, 37, 46, k, s, boxText(37, 46, 55)); hit = [10, 44, 55, 14];
    } else if (d === '3') {
      frame(ctx, cellOf(s, hov, prs), 10, 42, 55, 24, k);
      if (head?.complete && head.naturalWidth) { ctx.save(); ctx.imageSmoothingEnabled = false; if (!ready) ctx.filter = 'grayscale(1) opacity(0.55)'; ctx.drawImage(head, 13 * k, 44 * k, 20 * k, 20 * k); ctx.restore(); }
      text(ctx, small, lab, 49, 50, k, s, { box: [35, 63, 48, 62] }); hit = [10, 42, 55, 24];
    }
    // unit plate (mock): head icon + names; design 5 puts the badge on the portrait corner
    ctx.fillStyle = '#e8eef8'; ctx.fillRect(6 * k, 92 * k, 102 * k, 28 * k); ctx.fillStyle = '#4a6ab8'; ctx.fillRect(7 * k, 93 * k, 100 * k, 26 * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect(8 * k, 94 * k, 98 * k, 24 * k);
    if (head?.complete && head.naturalWidth) { ctx.imageSmoothingEnabled = false; ctx.drawImage(head, 10 * k, 96 * k, 20 * k, 20 * k); }
    drawRole(ctx, small, 'body', inf.who, 34, 97, k); drawRole(ctx, small, 'body', inf.name, 34, 108, k, { fill: '#9fc0ff' });
    if (d === '5') {
      if (ready) glow(ctx, 22, 93, 22, 11, k, t, 0.6);
      frame(ctx, cellOf(s, hov, prs), 22, 93, 22, 11, k); text(ctx, small, lab === 'Warrior' ? 'War' : lab.length > 4 ? lab.slice(0, 4) : lab, 33, 93, k, s, { box: [23, 43, 93, 104] }); hit = [22, 93, 22, 11];
    }
    // lower dock Warrior button (lo 337 / 338 / 339); design 6 glows it when ready
    const wx = 112, wy = 92, wc = !ready ? 339 : hov && d === '6' ? 338 : 337;
    if (d === '6' && ready) glow(ctx, wx + 2, wy + 2, 56, 20, k, t);
    lo.draw(ctx, d === '6' && prs && ready ? 338 : wc, wx, wy, k); if (d === '6') hit = [wx, wy, 60, 24];
    // state line
    const col = s.state === 'ready' ? '#9be89b' : s.state === 'used' ? '#c8d8f0' : '#ff9a9a', ink = s.bg === 'dark' ? col : (s.state === 'ready' ? '#1d6a2a' : s.state === 'used' ? '#2c3c64' : '#a02828');
    let ty = 10; for (const l of wrapText(reasonOf(inf, s), 96)) { drawRole(ctx, small, 'body', l, 72, ty, k, { fill: ink, halo: s.bg === 'dark' ? '#101830' : '#f4f8e8' }); ty += 11; }
    if (d === '6') drawRole(ctx, small, 'body', '(no stack button)', 72, 46, k, { fill: s.bg === 'dark' ? '#9fb0e8' : '#44558a', halo: s.bg === 'dark' ? '#101830' : '#f4f8e8' });
    return hit;
  }
  const wrapText = (t, w) => { const out = []; let c = ''; for (const wd of t.split(' ')) { const n = c ? c + ' ' + wd : wd; if (c && small.width(n) > w) { out.push(c); c = wd; } else c = n; } if (c) out.push(c); return out; };

  // ---- page ----
  function build() {
    host.replaceChildren(); cvs.length = 0; iconStrip(); const g = get().st, k = g.bk, designs = g.bdesign === 'all' ? DESIGNS.map(x => x[0]) : [g.bdesign];
    for (const d of designs) {
      const sec = document.createElement('section'); sec.style.cssText = 'margin:0 0 14px'; const h = document.createElement('h3'); h.textContent = DESIGNS.find(x => x[0] === d)[1]; h.style.cssText = 'margin:0 0 6px;font-size:13px;color:#9fb0e8'; sec.append(h);
      const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap';
      for (const bg of g.bbg === 'both' ? ['dark', 'light'] : [g.bbg]) for (const state of ['ready', 'greyed', 'used']) {
        const wrap = document.createElement('div'), c = document.createElement('canvas'); c.width = PW * k; c.height = PH * k; c.style.cssText = 'image-rendering:pixelated;display:block;border:1px solid #3a4160;border-radius:4px;touch-action:none';
        const cap = document.createElement('div'); cap.className = 'dim'; cap.textContent = `${bg} / ${state}`; wrap.append(c, cap); row.append(wrap);
        const s = { design: d, bg, state, hover: false, press: false, label: g.blabel, canvas: c, hit: null }; cvs.push(s);
        const inHit = e => { const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / k * (c.width / r.width), y = (e.clientY - r.top) / k * (c.width / r.width), h = s.hit; return !!h && x >= h[0] && x < h[0] + h[2] && y >= h[1] && y < h[1] + h[3]; };
        c.onpointermove = e => { s.hover = inHit(e); c.style.cursor = s.hover && s.state === 'ready' ? 'pointer' : ''; };
        c.onpointerleave = () => { s.hover = s.press = false; };
        c.onpointerdown = e => { if (inHit(e)) s.press = true; };
        c.onpointerup = () => { s.press = false; };
      }
      sec.append(row); host.append(sec);
    }
  }
  function iconStrip() {   // every icon option side by side on the chosen button, ready state, next to the ROM Wait cell for scale
    const g = get().st, k = g.bk, kinds = [['fan', 'White fan emblem'], ['fangold', 'Gold fan emblem'], ['core', 'Emblem core'], ['emblem', 'Gold emblem']], c = document.createElement('canvas'), W = 70 * kinds.length + 10, H = 58;
    c.width = W * k; c.height = H * k; c.style.cssText = 'image-rendering:pixelated;display:block;border:1px solid #3a4160;border-radius:4px;margin:0 0 14px;background:#27324f'; const x = c.getContext('2d'); x.fillStyle = '#27324f'; x.fillRect(0, 0, c.width, c.height);
    kinds.forEach(([kind, name], i) => { const bx = 8 + i * 70; lo.draw(x, 120, bx, 6, k); drawFrame(x, cmn, 42, bx, 24, 61, 15, k); drawSkillFace(x, { lo, small, label: 'Skill', kind, x: bx, y: 24, k }); drawRole(x, small, 'body', name, bx + 30, 41, k, { align: 'c', fill: '#9fb0e8' }); });
    const h = document.createElement('h3'); h.textContent = 'Icon options at a glance (ROM Wait cell on top for scale)'; h.style.cssText = 'margin:0 0 6px;font-size:13px;color:#9fb0e8'; host.append(h, c);
  }
  let key = '';
  function frameTick(t) {
    const g = get().st, kk = [g.bk, g.bdesign, g.bbg, g.blabel, g.skill, g.bicon].join();
    if (kk !== key) { key = kk; build(); }
    for (const s of cvs) { s.label = g.blabel; const ctx = s.canvas.getContext('2d'); ctx.imageSmoothingEnabled = false; const f = g.bforce; const sh = { ...s, hover: s.hover || f === 'hover' || f === 'press', press: s.press || f === 'press' }; s.hit = panel(ctx, g.bk, sh, t); }
  }
  return { tick: frameTick, rebuild: () => { key = ''; } };
}
