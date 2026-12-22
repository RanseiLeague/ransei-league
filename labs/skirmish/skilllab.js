// WARRIOR SKILL LAB: mock-ups for previewing a Warrior Skill before it is used, plus the small Skill button of the command stack.
//   A  DS Tip (Tip C2 style) on the Skill / Warrior buttons and the warrior plate: hover shows, click pins.
//   B  Board preview: hovering the button lights the target tiles + affected units on the board, with a small caption.
//   C  Skill card docked beside the command stack (name, effect, range grid, cost, ready state, Use / Cancel).
// Real data: Saihai.json (name, effects, turns, area), the original description (read from the player's text data), the target / usefulness / readiness rules of
// DS art (cmn buttons, lo Warrior cells, up range-grid cells) and the ROM fonts.
// Mock: the board, the army (hp / status / buffs are switches) and the screen composition. The board highlight is drawn here [G]; the real build would reuse
// reach.js / pathmark.js overlays. Effect-line wording (fx()) is the port's own [G]; the original description is the authoritative text. No ROM data is committed.
import { tipLoad, tipText } from './tip.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole } from '../shared/text.js';
import { loadDataPack } from './datapack.js';
import { bigArtUrl } from '../shared/bigart.js';
import { makeCard, skillInfo } from './skillcard.js';
import { WarlordBook } from '../shared/warlords.js';
import { mountButtons, DESIGNS } from './skillbtn_lab.js';

const ROOT = '../../_out/viewer/', DEC = '../../_out/data/decoded/', Q = new URLSearchParams(location.search), EMBED = Q.has('embed');
const KEY = 'conquest.skilllab', $ = id => document.getElementById(id);
const DEF = { rules: 'classic', variant: 'A', skill: 3, mode: 'auto', hurt: true, k: 2, bk: 2, bdesign: 'all', bbg: 'both', blabel: 'skill', bforce: 'none', bicon: 'fan' };
const load = () => { try { return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEF }; } };
let st = load(); if (Q.get('v')) st.variant = Q.get('v'); if (Q.get('skill')) st.skill = +Q.get('skill'); if (Q.get('mode')) st.mode = Q.get('mode'); if (Q.get('rules')) st.rules = Q.get('rules'); if (Q.get('k')) st.k = +Q.get('k'); for (const q of ['bk']) if (Q.get(q)) st[q] = +Q.get(q); for (const q of ['bdesign', 'bbg', 'blabel', 'bforce', 'bicon']) if (Q.get(q)) st[q] = Q.get(q);
const save = () => { if (EMBED) return; try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
if (EMBED) document.body.classList.add('embed');

const SW = 360, SH = 236;                        // stage in DS px
const OX = 244, OY = 52, N = 6;                  // board: tile (c, r) centre = (OX + 16 (c - r), OY + 8 (c + r))
const SIDE = ['#4a9bff', '#ff6a5a'];
const STATUS = ['', 'Paralysis', 'Sleep', 'Poison', 'Bad poison', 'Burn', 'Confusion', 'Freeze'];

try {
  const core = await import('../../core/dist/core.js'), index = await (await fetch(ROOT + 'index.json')).json(), pack = await loadDataPack(core, index.pokemon), d = pack.data;
  const saihai = (await (await fetch(DEC + 'Saihai.json')).json()), warlords = await (await fetch(DEC + 'Warlord.json')).json();
  const noiseName = pack.itemNames?.[37] || 'an item effect';   // item 37's name, read from the player's ROM data at run time (the pack carries Item.json names)
  await tipLoad(ROOT);
  const [cmn, lo, up, font, small] = await Promise.all([loadAtlas(ROOT, 'cmn'), loadAtlas(ROOT, 'lo'), loadAtlas(ROOT, 'up'), loadGameFont(ROOT, 'font'), loadGameFont(ROOT, 'small')]);
  const hudj = await (await fetch(ROOT + 'hud/hud.json')).json(), ARROW = hudj.groups.up.arrow_down;
  const R = { cmn, lo, up, font, small };
  const real = saihai.filter(s => !s.dummy);

  // ---------- mock army: [c, r, side, species name, hp %, status, under a skill] ----------
  const SP = n => index.pokemon.find(p => p.name === n) || index.pokemon[0];
  const LIST = [['hero', 3, 3, 0, 'Eevee'], ['n', 3, 2, 0, 'Pikachu'], ['e', 4, 3, 0, 'Charmander'], ['far', 1, 4, 0, 'Squirtle'], ['far2', 1, 1, 0, 'Bulbasaur'],
    ['en1', 5, 2, 1, 'Rattata'], ['en2', 2, 5, 1, 'Pidgey']];
  const units = LIST.map(([id, c, r, side, n]) => ({ id, c, r, side, sp: SP(n), name: n, hp: 100, max: 100, status: 0, buff: false }));
  const U = id => units.find(u => u.id === id), hero = U('hero');
  function mockArmy() {   // the switch: hurt / ailing allies make heal and cure skills usable
    for (const u of units) { u.hp = 100; u.status = 0; u.buff = false; }
    if (st.hurt) { U('n').hp = 55; U('far').status = 5; U('e').status = 2; U('far2').hp = 30; U('en1').status = 3; }
    U('e').buff = true; U('en1').buff = true;   // two units under a skill (skill 45 clears them; area 3 has no army test)
  }
  const imgs = new Map(); for (const u of units) { const im = new Image(); im.src = bigArtUrl(ROOT, u.sp); imgs.set(u.id, im); im.onload = () => redraw(); }

  // ---------- skill model (Saihai) ----------
  const slots = sk => [sk.effect1, sk.effect2, sk.effect3];
  function useful(sk, u) {
    const [a, b, c] = slots(sk);
    if (u.hp === u.max && a === 7 && (b === 8 || b === 18)) return false;
    for (const e of [a, b, c]) {
      if (e === 64) continue;
      if (e === 7 ? u.hp < u.max : e === 8 ? u.status !== 2 : e === 9 ? u.status !== 0 : e === 10 ? u.status === 1 : e === 11 ? u.status === 2 : e === 12 ? (u.status === 3 || u.status === 4)
        : e === 13 ? u.status === 5 : e === 14 ? u.status === 7 : e === 15 ? u.status === 6 : true) return true;
    }
    return false;
  }
  function targetsOf(sk) {   // area -> list, then the usefulness filter (the Share ability is not modelled in the lab)
    const mine = units.filter(u => u.side === 0); let L;
    if (sk.area === 0) L = [hero];
    else if (sk.area === 1) L = [hero, ...mine.filter(u => u !== hero && Math.abs(u.c - hero.c) + Math.abs(u.r - hero.r) === 1)];
    else if (sk.area === 2) L = mine;
    else L = units.filter(u => u.buff);
    return L.filter(u => useful(sk, u));
  }
  const cur = () => saihai[st.skill];
  const state = () => {   // mirrors ui.skillState (labs/skirmish/ui.js): ok + reason
    const sk = cur(), t = targetsOf(sk);
    const reason = st.mode === 'used' ? 'already used this battle' : st.mode === 'noise' ? 'blocked by ' + noiseName : !t.length ? 'nobody would change' : '';
    return { ok: !reason, reason, targets: t };
  };
  const warlordOf = sk => warlords.find(w => w.saihai === sk.index && w.rank >= 1)?.name || warlords.find(w => w.saihai === sk.index)?.name || 'Warlord';
  const wsj = await (await fetch('../../data/design/warrior_skills.json').catch(() => null))?.json().catch(() => null);   // levels wording (design choice, not ROM): skill id -> our text
  const lvText = new Map(((wsj && wsj.data) || []).filter(r => r.rework && r.text).map(r => [r.skill, r.text]));
  const info = () => { const sk = cur(), s = state(), lv = st.rules === 'levels', eff = lv && core.LEVELS_SKILL_EFFECTS[sk.index] ? core.LEVELS_SKILL_EFFECTS[sk.index] : sk.effects;   // levels: the reworked effects and the port wording (ROM description stays in classic)
    return { ...skillInfo({ levels: lv, name: sk.name, effects: eff, turns: sk.turns, area: sk.area, text: (lv && lvText.get(sk.index)) || tipText('skill', sk.index), ok: s.ok, reason: s.reason, who: warlordOf(sk) }), sk, targets: s.targets }; };

  // range grid + panel: shared with the game (skillcard.js)
  const { panel } = makeCard({ cmn, up, font, small, d });

  // ---------- stage ----------
  const K = () => st.k, cv = document.createElement('canvas'); cv.id = 'stage';
  let hover = null, pinned = null, card = null, cardHover = null, tipEl = null;   // hover: hit id; pinned: tip anchor id (A); card: open (C)
  const hits = [];   // [id, x, y, w, h] DS px
  const tile = (c, r) => [OX + 16 * (c - r), OY + 8 * (c + r)];
  const stackX = OX - 16 - 57 - 4, FY = 66;   // Fight / Wait / Skill stack, left of the unit (hud.js syncMenu)
  const BTN = { fight: [stackX, FY, 55, 24], wait: [stackX, FY + 26, 55, 24], skill: [stackX + 14, FY + 52, 41, 18] };
  const WARR = [276, 196, 60, 24];

  function drawBoard(ctx, k, show) {
    ctx.fillStyle = '#3a2e22'; for (let c = 0; c < N; c++) { const [x, y] = tile(c, N - 1); ctx.beginPath(); ctx.moveTo((x - 16) * k, y * k); ctx.lineTo(x * k, (y + 8) * k); ctx.lineTo(x * k, (y + 16) * k); ctx.lineTo((x - 16) * k, (y + 8) * k); ctx.fill(); }
    for (let r = 0; r < N; r++) { const [x, y] = tile(N - 1, r); ctx.beginPath(); ctx.moveTo(x * k, (y + 8) * k); ctx.lineTo((x + 16) * k, y * k); ctx.lineTo((x + 16) * k, (y + 8) * k); ctx.lineTo(x * k, (y + 16) * k); ctx.fill(); }
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const [x, y] = tile(c, r); ctx.beginPath(); ctx.moveTo(x * k, (y - 8) * k); ctx.lineTo((x + 16) * k, y * k); ctx.lineTo(x * k, (y + 8) * k); ctx.lineTo((x - 16) * k, y * k); ctx.closePath();
      ctx.fillStyle = (c + r) % 2 ? '#79a456' : '#6c9a4c'; ctx.fill(); ctx.strokeStyle = '#4a6e34'; ctx.lineWidth = 1; ctx.stroke();
    }
    if (show) {   // B / C: the targeted tiles [G mock of the reach overlay: yellow stripes pulsing to orange,]
      const t = performance.now() / 1000, mix = 0.5 - 0.5 * Math.cos(t * 6.283 / 1.07);
      const col = `rgb(${Math.round(255 - 8 * mix)},${Math.round(226 - 92 * mix)},${Math.round(48 * mix)})`;
      for (const u of show) { const [x, y] = tile(u.c, u.r); ctx.beginPath(); ctx.moveTo(x * k, (y - 8) * k); ctx.lineTo((x + 16) * k, y * k); ctx.lineTo(x * k, (y + 8) * k); ctx.lineTo((x - 16) * k, y * k); ctx.closePath();
        ctx.save(); ctx.clip(); ctx.fillStyle = 'rgba(255,226,0,0.30)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,230,60,0.55)'; ctx.lineWidth = k; for (let s = -16; s < 16; s += 4) { ctx.beginPath(); ctx.moveTo((x + s - 8) * k, (y + 8) * k); ctx.lineTo((x + s + 8) * k, (y - 8) * k); ctx.stroke(); } ctx.restore();
        ctx.strokeStyle = col; ctx.lineWidth = 2 * k / 2; ctx.beginPath(); ctx.moveTo(x * k, (y - 8) * k); ctx.lineTo((x + 16) * k, y * k); ctx.lineTo(x * k, (y + 8) * k); ctx.lineTo((x - 16) * k, y * k); ctx.closePath(); ctx.stroke(); }
    }
  }
  function drawUnits(ctx, k, show) {
    const t = performance.now() / 1000;
    for (const u of [...units].sort((a, b) => a.c + a.r - b.c - b.r)) {
      const [x, y] = tile(u.c, u.r), im = imgs.get(u.id);
      ctx.strokeStyle = SIDE[u.side]; ctx.lineWidth = k; ctx.beginPath(); ctx.ellipse(x * k, (y + 3) * k, 11 * k, 5 * k, 0, 0, 7); ctx.stroke();
      if (im?.complete && im.naturalWidth) { ctx.imageSmoothingEnabled = true; ctx.drawImage(im, (x - 17) * k, (y - 29) * k, 34 * k, 34 * k); ctx.imageSmoothingEnabled = false; }
      ctx.fillStyle = '#202020'; ctx.fillRect((x - 11) * k, (y + 7) * k, 22 * k, 3 * k); ctx.fillStyle = u.hp > 50 ? '#40d060' : '#e8c030'; ctx.fillRect((x - 10) * k, (y + 8) * k, 20 * k * u.hp / u.max, 1 * k);
      if (u.status) drawRole(ctx, small, 'body', STATUS[u.status].slice(0, 3).toUpperCase(), x, y - 29, k, { align: 'c', fill: '#ffd0d0' });
      if (u === hero) { const f = Math.floor(t * 8) % 2; up.draw(ctx, ARROW[f] ?? ARROW[0], x - 8, y - 42 + f, k); }
      if (show?.includes(u)) { const b = Math.round(Math.abs(Math.sin(t * 5)) * 3); ctx.fillStyle = '#ffe200'; ctx.beginPath(); ctx.moveTo((x - 5) * k, (y - 33 - b) * k); ctx.lineTo((x + 5) * k, (y - 33 - b) * k); ctx.lineTo(x * k, (y - 27 - b) * k); ctx.fill(); }
    }
  }
  function btn(ctx, k, id, label, cell, kk, fill) { const [x, y] = BTN[id]; cmn.draw(ctx, cell, x, y, kk); drawRole(ctx, font, 'button', label, x + (id === 'skill' ? 20.5 : 27), y + (id === 'skill' ? 2 : 3), kk, { align: 'c', ...(fill ? { fill } : {}), box: [x + 2, x + (id === 'skill' ? 39 : 52), y + 2, y + 21] }); }
  let cardPanel = null, cardPos = [4, 8];
  function draw() {
    const k = K(), ctx = cv.getContext('2d'), inf = info(), s = state(); hits.length = 0;
    ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, cv.width, cv.height);
    const prevOn = (st.variant === 'B' && (hover === 'skill' || hover === 'warrior')) || (st.variant === 'C' && card);
    const show = prevOn && s.ok ? s.targets : null;
    drawBoard(ctx, k, show); drawUnits(ctx, k, show);
    // command stack (Fight focused like the game, Wait, small Skill)
    btn(ctx, k, 'fight', 'Fight', 43, k); btn(ctx, k, 'wait', 'Wait', 42, k);
    btn(ctx, k * 0.75, 'skill', 'Skill', !s.ok ? 44 : hover === 'skill' || card ? 43 : 42, k * 0.75, !s.ok ? '#b0b0b0' : null);
    hits.push(['fight', ...BTN.fight], ['wait', ...BTN.wait], ['skill', ...BTN.skill]);
    // lower dock mock: Warrior button (lo 337 / 338 / 339) and warrior plate
    lo.draw(ctx, 337 + (!s.ok ? 2 : hover === 'warrior' ? 1 : 0), WARR[0], WARR[1], k); hits.push(['warrior', ...WARR]);
    ctx.fillStyle = '#e8eef8'; ctx.fillRect(4 * k, 192 * k, 168 * k, 40 * k); ctx.fillStyle = '#4a6ab8'; ctx.fillRect(5 * k, 193 * k, 166 * k, 38 * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect(7 * k, 195 * k, 162 * k, 34 * k);
    drawRole(ctx, font, 'title', inf.who + ' / ' + hero.name, 12, 198, k); drawRole(ctx, small, 'label', 'Warrior Skill', 12, 213, k, { fill: '#9fc0ff' }); drawRole(ctx, font, 'title', inf.name, 66, 211, k);
    const cx = 66 + font.width(inf.name) + 10; ctx.fillStyle = hover === 'chip' ? '#fff' : '#e8eef8'; ctx.beginPath(); ctx.arc((cx + 5) * k, 216 * k, 5 * k, 0, 7); ctx.fill(); drawRole(ctx, small, 'chip', 'i', cx + 5, 212, k, { align: 'c', fill: '#1c2c66', halo: 'rgba(0,0,0,0)' });
    hits.push(['chip', cx, 210, 12, 12], ['plate', 4, 192, 168, 40]);
    // variant B caption: small panel under the Skill button
    if (st.variant === 'B' && (hover === 'skill' || hover === 'warrior')) {
      const l1 = `${inf.name}: ${inf.effects.join(', ')}`, l2 = s.ok ? `${inf.turns}, ${s.targets.length} unit${s.targets.length > 1 ? 's' : ''}` : 'Not usable: ' + s.reason, w = Math.max(small.width(l1), small.width(l2), font.width(inf.name)) + 14, x = Math.min(SW - w - 4, BTN.skill[0] - 8), y = BTN.skill[1] + 26;
      ctx.fillStyle = '#e8eef8'; ctx.fillRect(x * k, y * k, w * k, 30 * k); ctx.fillStyle = '#1c2c66'; ctx.fillRect((x + 1.5) * k, (y + 1.5) * k, (w - 3) * k, 27 * k);
      drawRole(ctx, small, 'body', l1, x + 6, y + 4, k); drawRole(ctx, small, 'body', l2, x + 6, y + 16, k, { fill: s.ok ? '#9be89b' : '#ff9a9a' });
    }
    // variant C card
    if (st.variant === 'C' && card) { cardPanel = panel(inf, k, { w: 124, below: true, buttons: true, hover: cardHover }); cardPos = [4, 6]; ctx.drawImage(cardPanel.c, cardPos[0] * k, cardPos[1] * k);
      hits.push(['card', cardPos[0], cardPos[1], cardPanel.w, cardPanel.h]); for (const [id, b] of Object.entries(cardPanel.btn)) hits.push(['card.' + id, cardPos[0] + b[0], cardPos[1] + b[1], b[2], b[3]]); }
  }
  const sig = () => JSON.stringify([st, hover, pinned, card, cardHover]);
  let last = ''; const redraw = () => { last = ''; };
  let btnUi = null, headImg = null, headFor = -1;
  const headOf = () => { const sk = cur(), row = warlords.find(w => w.saihai === sk.index && w.rank >= 1) || warlords.find(w => w.saihai === sk.index); if (!row) return null; if (headFor !== row.index) { headFor = row.index; headImg = new Image(); headImg.src = `${ROOT}stills/stl_busho_s/${String(WarlordBook.bustRecord(row.portrait)).padStart(3, '0')}.png`; } return headImg; };
  const loop = () => { if (st.variant === 'D') { btnUi?.tick(performance.now()); requestAnimationFrame(loop); return; } const needAnim = (st.variant === 'B' && (hover === 'skill' || hover === 'warrior')) || (st.variant === 'C' && card) || true; if (needAnim) { cv.width = SW * K(); cv.height = SH * K(); draw(); } requestAnimationFrame(loop); };

  // ---------- Tip (variant A): hover shows, click pins ----------
  function closeTip() { tipEl?.remove(); tipEl = null; pinned = null; }
  function showTip(anchorId, pin) {
    const r = cv.getBoundingClientRect(), k = K(), h = hits.find(x => x[0] === anchorId); if (!h) return;
    if (tipEl && tipEl.dataset.a === anchorId && (pinned || !pin)) return; tipEl?.remove();
    const p = panel(info(), k, { w: 230 }); const c = p.c; c.className = 'ds-sktip'; c.dataset.a = anchorId; c.style.pointerEvents = 'none'; c.style.width = c.width + 'px'; document.body.append(c); tipEl = c; pinned = pin ? anchorId : null;
    const sc = r.width / cv.width, ax = r.left + h[1] * k * sc, ay = r.top + h[2] * k * sc, aw = h[3] * k * sc, w = c.offsetWidth, hh = c.offsetHeight;
    c.style.left = Math.max(4, Math.min(innerWidth - w - 4, ax + aw - w)) + 'px'; c.style.top = Math.max(4, ay - hh - 8) + 'px';
  }
  const say = t => { $('log').textContent = t; };
  const at = e => { const r = cv.getBoundingClientRect(), s = cv.width / r.width / K(), x = (e.clientX - r.left) * s, y = (e.clientY - r.top) * s; for (let i = hits.length - 1; i >= 0; i--) { const h = hits[i]; if (x >= h[1] && x < h[1] + h[3] && y >= h[2] && y < h[2] + h[4]) return h[0]; } return null; };
  cv.addEventListener('pointermove', e => {
    const id = at(e); if (id === hover) return; hover = id; cardHover = id?.startsWith('card.') ? id.slice(5) : null; cv.style.cursor = id && id !== 'plate' && id !== 'card' ? 'pointer' : '';
    if (st.variant === 'A') { const anchor = id === 'skill' || id === 'warrior' || id === 'chip' || id === 'plate' ? id : null; if (anchor) showTip(anchor, false); else if (!pinned) closeTip(); }
  });
  cv.addEventListener('pointerleave', () => { hover = null; cardHover = null; if (st.variant === 'A' && !pinned) closeTip(); });
  cv.addEventListener('click', e => {
    const id = at(e); e.stopPropagation(); const s = state(), inf = info();
    if (st.variant === 'A') { if (id === 'skill' || id === 'warrior' || id === 'chip' || id === 'plate') { if (pinned === id) closeTip(); else showTip(id, true); } else closeTip(); }
    if (id === 'skill' || id === 'warrior') {
      if (!s.ok) say(`${inf.name}: not usable (${s.reason}).`);
      else if (st.variant === 'C') { card = true; say(`${inf.name}: card open (Use / Cancel).`); }
      else say(`(mock) ${id === 'skill' ? 'Skill button' : 'Warrior button'}: the real game would ask "Use ${inf.name}?" or open the Warrior window. ${inf.targets?.length ?? s.targets.length} unit(s) would change.`);
    }
    if (id === 'card.use' && s.ok) { st.mode = 'used'; card = false; save(); syncBar(); say(`(mock) ${inf.name} used on ${s.targets.map(u => u.name).join(', ')}. The button is greyed: already used this battle.`); }
    if (id === 'card.cancel') { card = false; say('Cancelled.'); }
    if (id === 'fight' || id === 'wait') say(`(mock) ${id}`);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') { closeTip(); card = false; } });
  addEventListener('click', e => { if (e.target !== cv) closeTip(); });

  // ---------- page ----------
  const bar = $('bar'), main = $('main');
  const mk = (l, el) => { const x = document.createElement('label'); x.append(l, el); return x; };
  function syncBar() { bar.querySelectorAll('[data-k]').forEach(el => { el.value = st[el.dataset.k]; if (el.type === 'checkbox') el.checked = !!st[el.dataset.k]; }); }
  function controls() {
    const sel = (k, opts, parse = String) => { const s = document.createElement('select'); s.dataset.k = k; for (const [v, l] of opts) s.append(new Option(l, v)); s.value = st[k]; s.onchange = () => { st[k] = parse(s.value); card = false; closeTip(); save(); if (k === 'variant') { controls(); mount(); } }; return s; };
    const hurt = document.createElement('input'); hurt.type = 'checkbox'; hurt.dataset.k = 'hurt'; hurt.checked = st.hurt; hurt.onchange = () => { st.hurt = hurt.checked; mockArmy(); save(); };
    const note = document.createElement('span'); note.className = 'dim'; note.textContent = 'Switch the skill and its state; the Skill button, Warrior button and plate all follow.';
    const rs = document.createElement('button'); rs.textContent = 'Reset lab + reload'; rs.title = 'Clears this lab\'s saved settings and reloads the page'; rs.onclick = () => { try { localStorage.removeItem(KEY); } catch {} location.href = location.pathname; };
    bar.replaceChildren(rs, mk('View ', sel('variant', [['A', 'A: DS Tip (not chosen)'], ['D', 'D: Button design'], ['B', 'B: board preview (not chosen)'], ['C', 'C: skill card (CHOSEN, now in the game)'], ['all', 'A | B | C side by side']])),
      mk('Skill ', sel('skill', real.map(s => [s.index, `${s.index} ${s.name}`]), Number)),
      mk('Rules ', sel('rules', [['classic', 'Classic (ROM text)'], ['levels', 'Levels (port wording: Attack and Sp. Atk, Defense and Sp. Def)']])),
      mk('State ', sel('mode', [['auto', 'Ready (computed from the mock team)'], ['used', 'Already used'], ['noise', 'Blocked by ' + noiseName]])),
      mk('Hurt / ailing allies ', hurt), ...(st.variant === 'D' ? [mk('Design ', sel('bdesign', [['all', 'All six'], ...DESIGNS])), mk('Label ', sel('blabel', [['skill', 'Skill'], ['name', 'Skill name'], ['warrior', 'Warrior']])),
      mk('Background ', sel('bbg', [['both', 'Dark + light'], ['dark', 'Dark'], ['light', 'Light']])), mk('Scale ', sel('bk', [[1, '1x'], [2, '2x']], Number)), mk('Icon (design 7) ', sel('bicon', [['fan', 'White fan emblem'], ['fangold', 'Gold fan emblem (no flames)'], ['core', 'Emblem core (no flame tips)'], ['emblem', 'Gold Warrior emblem']])), mk('Force ', sel('bforce', [['none', 'none'], ['hover', 'hover'], ['press', 'press']]))]
      : [mk('Scale ', sel('k', [[2, '2x'], [3, '3x']], Number))]), note);
  }
  function mount() {
    closeTip(); main.replaceChildren();
    if (st.variant === 'all' && !EMBED) {
      const g = document.createElement('div'); g.className = 'frames';
      for (const v of ['A', 'B', 'C']) { const w = document.createElement('div'), h = document.createElement('h3'); h.textContent = { A: 'A: DS Tip (hover / click)', B: 'B: board preview (hover the Skill button)', C: 'C: skill card (click the Skill button)' }[v]; const f = document.createElement('iframe'); f.src = `skilllab.html?embed=1&v=${v}&k=2`; w.append(h, f); g.append(w); } main.append(g); return;
    }
    if (st.variant === 'all') st.variant = 'A';
    if (st.variant === 'D') { const h = document.createElement('div'); main.append(h); btnUi = mountButtons(h, R, () => ({ st, info, head: headOf() })); return; }
    const w = document.createElement('div'); w.id = 'stagewrap'; w.append(cv); const lg = document.createElement('div'); lg.id = 'log'; lg.className = 'dim';
    const hint = { A: 'A: hover the small Skill button, the Warrior button, the plate or its i chip for the Tip; click pins it (Esc closes).', B: 'B: hover the Skill or Warrior button: the targeted tiles and units light up with a caption.', C: 'C: click the Skill button: the card opens beside the stack; Use / Cancel.' }[st.variant];
    main.append(w, lg); say(hint);
  }
  mockArmy(); if (!EMBED) controls(); mount(); loop();
  window.__skilllab = { st, state, info, targetsOf, saihai: real, hits };
} catch (e) { $('err').textContent = 'Could not load (' + e.message + '). Needs the built data and core: run the Skirmish launcher once.'; console.error(e); }
