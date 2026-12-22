// Skirmish full-screen scenes: the battle start (VS intro), the Victory / Defeat overlay and the result screen, drawn from the ROM art
// (`start`, `victory` / `defeat`, `result` atlases + the result BGs, tools/uiart.py) with the DS UI kit at whole device pixels.
// [C] from the ROM data: every cell, its origin and size, the NANR sequences and their durations (durations are in 60 Hz frames [L]),
//   the texts (the result and army headings, read from the player's text data), the army colours (red / blue cells).
// [G] not traced (the scene objects' constructors and state code were not found, UI-6 leftovers): every position on the screen, the
//   intro's length and entrance motion, the title's scale pop, which result rows skirmish shows, text colours, the flat extension of the black bands.
import { Speed } from './speed.js';
import { bannerAlpha, extensionSpans, BANNER_BG } from '../shared/bannerbg.js';
import { verdictOf } from './runmode.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { drawRole } from '../shared/text.js';
import { deviceCanvas } from '../shared/dsui/scale.js';
import { twoScreen, overlayScreen, drawScreen, drawNumber, toScreen } from '../shared/dsui/scene.js';

const FRAME = 1000 / 60;
const INTRO_FRAMES = 150, SLIDE = 16;                 // [G] intro length and banner entrance
const PLAIN = { fill: '#3c3c3c', halo: '#dfd7d7' };   // [G] text on the light result boxes (battlemsg.js COL.plain)
const ease = t => 1 - (1 - t) * (1 - t);

export class Scenes {
  constructor({ root, getGame, getDocks, getMsgText }) {
    Object.assign(this, { root, getGame, getDocks, getMsgText });
    this.host = document.createElement('div'); this.host.id = 'scenes'; this.host.style.cssText = 'position:fixed;inset:0;z-index:6;pointer-events:none'; this.host.hidden = true;
    document.body.appendChild(this.host);
    this.dc = deviceCanvas(this.host, () => {});
    this.cur = null;
    this.assets = Promise.all(['start', 'victory', 'defeat', 'result', 'bg_result_up', 'bg_result_lo'].map(k => loadAtlas(root, k)))
      .then(async ([start, victory, defeat, result, bgU, bgL]) => ({ start, victory, defeat, result, bgU, bgL, font: await loadGameFont(root, 'font'), small: await loadGameFont(root, 'small') }));
    const key = e => { if (this.cur && ['Enter', 'z', 'Z', ' ', 'Escape'].includes(e.key)) { this.cur.a(); e.stopPropagation(); e.preventDefault(); } };
    addEventListener('keydown', key, true);
    this.host.addEventListener('pointerdown', e => { if (this.cur && e.button === 0) { this.cur.a(e); e.stopPropagation(); } });
    requestAnimationFrame(() => this.loop());
  }
  loop() {
    const c = this.cur;
    if (c) { const { ctx, canvas } = this.dc; ctx.clearRect(0, 0, canvas.width, canvas.height); c.draw(ctx, canvas.width, canvas.height, (performance.now() - c.t0) * Speed.mult / FRAME); }
    requestAnimationFrame(() => this.loop());
  }
  /** Run a scene: {draw(ctx, W, H, frame), a(event?)}; resolves when finish() is called. */
  run(scene) {
    return new Promise(res => {
      const s = { t0: performance.now(), ...scene }; s.finish = () => { if (this.cur === s) { this.cur = null; this.host.hidden = true; this.host.style.pointerEvents = 'none'; } res(); };
      this.cur = s; this.host.hidden = false; this.host.style.pointerEvents = 'auto';
    });
  }
  names(g) {
    const d = this.getDocks(), S = g.S, order = S.rules.turnOrder, a = d.army(S, order[0]), b = d.army(S, order[1] ?? order[0]);
    return [{ side: order[0], ...a }, { side: order[1] ?? order[0], ...b }];
  }

  // ---------- battle start: the VS intro (`ikusastart_lo`) ----------
  /** Layout [G] in lower-screen DS coordinates; the cells are [C]: spark anim 0..2, name plates 6 (red) / 7 (blue), chevrons 8 / 10, Strength labels 12 / 13, X 34, VS 35,
   *  Turns plate 3, digits 14..23 (small) and 24..33. The date plate (cell 4 + month cells 36..47, year digits) belongs to a scenario date: skirmish has none. */
  async vsIntro(g) {
    const A = await this.assets, st = A.start, [L, R] = this.names(g), turns = g.S.rules.turnLimit;
    if (!st || !A.font) return;
    let slide = 0;
    const PLATE_Y = 76;
    const army = (ctx, k, a, right, off) => {
      const plate = right ? 7 : 6, ox = right ? 256 - 109 : 0, dx = (right ? 1 : -1) * off;
      // The ROM chevron under the name plate only carried the Strength pill; with Strength dropped it would be an empty band, so it is not drawn and the name plate is centred on the X / VS art (y 70..107, centre 88) [G]
      st.draw(ctx, plate, ox + dx, PLATE_Y, k);
      drawRole(ctx, A.font, 'title', a.name, ox + 54 + dx, PLATE_Y + 5, k, { align: 'c', box: [ox + 6 + dx, ox + 104 + dx] });
    };
    await this.run({
      a: () => this.cur.finish(),
      draw: (ctx, W, H, f) => {
        const { k, lo } = overlayScreen(W, H); if (f >= INTRO_FRAMES) return this.cur.finish();
        slide = ease(Math.min(1, f / SLIDE));
        const out = f > INTRO_FRAMES - SLIDE ? ease((f - (INTRO_FRAMES - SLIDE)) / SLIDE) : 0, off = Math.round(140 * (1 - slide + out));
        ctx.fillStyle = `rgba(0,0,0,${0.35 * slide * (1 - out)})`; ctx.fillRect(0, 0, W, H);
        drawScreen(ctx, lo, k, (c, kk) => {
          st.draw(c, st.animCell('ikusastart_spark_anim', Math.floor(f)), 128, 96, kk);
          army(c, kk, L, false, off); army(c, kk, R, true, off);
          st.draw(c, 34, 96, 70, kk); st.draw(c, 35, 108, 76, kk);
          st.draw(c, 3, 96, 132, kk); drawNumber(c, st, 14, turns, 132, 136, kk, { align: 'r', gap: 1, box: [99, 133], name: 'VS Turns' });   // [G] interim: digits right-aligned 3 px left of the plate's own "Turns" word (art cols 39..56), their bottom row on the word's baseline (art row 11 -> y 143; digit cell oy 1, h 7 gives y 136, but the user-checked render needed y 137, then 1 px up by eye -> 136); ROM layout untraced: TODO brief 6 'scene constructors'
        }, false);
      },
    });
  }

  // ---------- end of the battle: Victory / Defeat, then the result screen ----------
  /** sum = game.summary(). handlers {onRematch, onNew, onCopy, onStats} feed the lab bar shown after "Next". */
  async ending(g, sum, handlers) {
    const A = await this.assets, w = sum.winner;
    const kind = w < 0 ? null : verdictOf(g, w);
    if (kind && A[kind] && A.font) await this.winLose(g, A[kind], kind, sum, A);
    if (A.result && !handlers.noResult) await this.result(g, sum, A, handlers.extra);   // run mode (noResult): the parent's XP / level-up screen is the results step, so the battle goes straight from Victory / Defeat to `ending`
    handlers.showBar && handlers.showBar();
  }
  /** `winlose` overlay: gold frame (`*_waku_open_anim`) over a black band (`*_shitaji_open_anim`), the title cell 10 (`*_font_*_anim`); lower-screen art centred at kP over the board.
   *  Cells, origins and the NANR timing are [C]; the screen position (origin y 96 = the middle of the screen), the title's centring and the flat black extension of the band to the
   *  window width are [G] (the NANR scale / slide transform of the title is not exported: the title shows with its anim's cell timing only). */
  winLose(g, art, kind, sum, A) {
    const waku = `${kind}_waku_open_anim`, band = `${kind}_shitaji_open_anim`, title = Object.keys(art.anims).find(n => n.includes('font'));
    const total = art.anims[waku].dur.reduce((s, d) => s + d, 0);
    const bandRgb = (() => { const c = art.cells[9], cv = document.createElement('canvas'); cv.width = cv.height = 1; const x = cv.getContext('2d'); x.drawImage(art.img, c[0] + 128, c[1] + (c[3] >> 1), 1, 1, 0, 0, 1, 1); return x.getImageData(0, 0, 1, 1).data; })();
    const text = w => w < 0 ? '' : g.mode === 'ai' ? '' : `${this.names(g).find(a => a.side === w)?.name}'s team wins`;
    return this.run({
      a: () => this.cur.finish(),
      draw: (ctx, W, H, f) => {
        if (f >= total) return this.cur.finish();
        const { k, lo } = overlayScreen(W, H), bc = art.animCell(band, Math.floor(f)), wc = art.animCell(waku, Math.floor(f)), tc = art.animCell(title, Math.floor(f));
        drawScreen(ctx, lo, k, (c, kk) => {
          const b = art.cells[bc];
          // Display > Banner background (modern option, not ROM): Dim draws the band (ROM cell + flat extension) at half opacity; the frame and the title are never dimmed.
          const alpha = bannerAlpha(BANNER_BG);
          if (b) {
            ctx.fillStyle = `rgb(${bandRgb[0]},${bandRgb[1]},${bandRgb[2]})`;
            const y = Math.round((96 + b[5]) * kk), h = b[3] * kk;
            if (alpha >= 1) ctx.fillRect(-lo.x, y, W, h);                                                                                                      // flat extension [G]
            else { ctx.save(); ctx.globalAlpha = alpha; const cl = Math.round((128 + b[4]) * kk); for (const [x0, x1] of extensionSpans(-lo.x, -lo.x + W, cl, cl + Math.round(b[2] * kk))) ctx.fillRect(x0, y, x1 - x0, h); art.draw(c, bc, 128, 96, kk); ctx.restore(); }   // no overlap = no seam
          }
          if (alpha >= 1) art.draw(c, bc, 128, 96, kk);
          art.draw(c, wc, 128, 96, kk);
          const t = art.cells[tc];
          if (t && tc === 10) art.draw(c, tc, 128 - (t[4] + t[2] / 2), 96 - (t[5] + t[3] / 2), kk);                                                          // centred both ways [G]: Victory's cell origin (oy -52, h 45) sits half above the band (its NANR scale transform is not exported)
        }, false);
        const t = text(sum.winner);
        if (t && art.animCell(title, Math.floor(f)) === 10) { const kk = overlayScreen(W, H).k; drawScreen(ctx, lo, kk, (c, k2) => drawRole(c, A.font, 'title', t, 128, 128, k2, { align: 'c' }), false); }
      },
    });
  }
  /** Result screen (`ikusaresult`). Art [C]: BGs `04_00_BG_ikusaresult_00_up` / `04_01_BG_ikusaresult_lo`, ribbon cell 93 (the results heading), army name boxes 96 (winner, gold) /
   *  95 (grey) with two portrait slots + name field, Strength label 103 + digit set 110..119, Next button cell 105. Everything else is [G] (constructors untraced):
   *  the content choice (what matters: winner, turns, units lost / KO'd, damage dealt / taken, MVP, items used, run rewards), all positions, the stat rows
   *  (own cream bars, the ROM has none for these), the winner text, the Next button (its chip OAM is dropped at export, tools/uiart.py).
   *  All numbers come from game.summary() (no randomness). `extra` = optional [[label, value], ...] rows from the caller (run mode: items used, rewards). */
  async result(g, sum, A, extra = []) {
    const R = A.result, text = await this.getMsgText(), t = id => (text.get(id) || '').replace(/\{[^}]*\}"?/g, '').trim(), d = this.getDocks();
    const rows = this.names(g).map(a => ({ ...a, win: a.side === sum.winner }));
    const viewer = sum.winner >= 0 && g.mode === 'ai' ? (verdictOf(g, sum.winner) === 'victory' ? sum.winner : this.sideOther(g, sum.winner)) : (sum.winner >= 0 ? sum.winner : g.S.rules.turnOrder[0]);
    const mine = sum.units.filter(u => u.side === viewer), foes = sum.units.filter(u => u.side !== viewer), sm = (l, f) => l.reduce((n, u) => n + f(u), 0);
    const mvp = sum.mvp != null ? sum.units.find(u => u.id === sum.mvp) : null;
    const verdict = sum.winner < 0 ? 'Draw' : sum.winner === viewer && g.mode === 'ai' ? 'Victory!' : g.mode === 'ai' ? 'Defeat' : `${rows.find(r => r.win)?.name}'s Team wins!`;
    const stats = [['Turns taken', sum.turns + (sum.timeout ? ' (limit)' : '')], ['Units lost', `${mine.filter(u => !u.alive).length} / ${mine.length}`], ['Enemies KO\'d', `${foes.filter(u => !u.alive).length} / ${foes.length}`],
      ['Damage dealt', sm(mine, u => u.dmg)], ['Damage taken', sm(mine, u => u.taken)], ...(mvp ? [['MVP', mvp.name]] : []), ...extra].slice(0, 8);
    const NEXT = [186, 160];                                          // Next button origin on the lower screen [G]
    const slot = (c, k, r, x, y) => {                                 // the box's two 32x32 portrait cells (cell 95 / 96 frames at x 4 / 36, y 3) [C]: the leader's whole 64x32 bust; no warlord: the army's first two Pokemon icons (32x32 whole), one Pokemon: its big art centred over both cells [G]
      c.imageSmoothingEnabled = false;
      const bm = r.lead && d.bust(r.lead.warlord);
      if (bm) { c.drawImage(bm, (x + 4) * k, (y + 3) * k, 64 * k, 32 * k); return; }
      const us = sum.units.filter(u => u.side === r.side).slice(0, 2);   // no warlord: the army's first two Pokemon, each as the SAME 32 x 32 preview the unit plate / Info use (docks.icon = stl_pokemon_m), whole size inside its own 32 x 32 cell; one Pokemon fills the first cell [G]
      us.forEach((u, i) => { const im = d.icon(u.species); if (im) c.drawImage(im, (x + 4 + i * 32) * k, (y + 3) * k, 32 * k, 32 * k); });
    };
    const bar = (c, k, x, y, w, h) => { c.fillStyle = '#fcf8ec'; c.fillRect(x * k, y * k, w * k, h * k); c.fillStyle = '#b89a48'; c.fillRect(x * k, y * k, w * k, k); c.fillRect(x * k, (y + h - 1) * k, w * k, k); c.fillRect(x * k, y * k, k, h * k); c.fillRect((x + w - 1) * k, y * k, k, h * k); };
    return this.run({
      a: e => {
        if (e && e.clientX != null) {                                  // click: only on the Next button
          const { canvas } = this.dc, lay = twoScreen(canvas.width, canvas.height), r = canvas.getBoundingClientRect();
          const [x, y] = toScreen(lay.lo, lay.k, (e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height);
          if (!(x >= NEXT[0] && x < NEXT[0] + 62 && y >= NEXT[1] && y < NEXT[1] + 28)) return;
        }
        this.cur.finish();
      },
      draw: (ctx, W, H) => {
        const lay = twoScreen(W, H), k = lay.k; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
        drawScreen(ctx, lay.up, k, c => {
          c.imageSmoothingEnabled = false; c.drawImage(A.bgU.img, 0, 0, 256 * k, 192 * k);
          R.draw(c, 93, 4, 8, k); drawRole(c, A.font, 'title', t(29) || 'Results', 10, 14, k, { ...PLAIN, box: [8, 72] });
          drawRole(c, A.font, 'title', verdict, 128, 36, k, { align: 'c', fill: '#fff6c0', halo: '#6a4a10', box: [8, 248] });
          rows.forEach((r, i) => {
            const x = 40, y = 74 + i * 52;   // pitch 62 -> 52 and the pair centred: the Strength pill that used to fill the 28..44 band under each box is gone
            R.draw(c, r.win ? 96 : 95, x, y, k); slot(c, k, r, x, y);
            drawRole(c, A.font, 'title', r.name + "'s Team", x + 74, y + 5, k, { ...PLAIN, box: [x + 72, x + 172] });
          });
        });
        drawScreen(ctx, lay.lo, k, c => {
          c.imageSmoothingEnabled = false; c.drawImage(A.bgL.img, 0, 0, 256 * k, 192 * k);
          R.draw(c, 93, 4, 8, k); drawRole(c, A.font, 'title', 'Record', 10, 14, k, { ...PLAIN, box: [8, 72] });   // [G] text (the original's lower screen lists the enemy warriors)
          stats.forEach(([l, v], i) => {
            const y = 34 + i * 15; bar(c, k, 24, y, 208, 14);
            drawRole(c, A.small, 'body', l, 30, y + 2, k, { ...PLAIN, box: [26, 130] });
            const sv = String(v), f = /^[\d]+$/.test(sv) ? A.small : A.small;
            drawRole(c, f, 'body', sv, 226, y + 2, k, { ...PLAIN, align: 'r', box: [132, 230] });
          });
          R.draw(c, 105, NEXT[0], NEXT[1], k);                        // the atlas cell is exported without the DS 'A' chip (tools/uiart.py): no draw-time crop
        });
      },
    });
  }
  sideOther(g, side) { const o = g.S.rules.turnOrder; return o.find(s => s !== side) ?? side; }
}
