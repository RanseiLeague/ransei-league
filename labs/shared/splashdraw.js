// Pre-battle splash drawing (design choice, not ROM). Shared by the lab (labs/prebattle) and the run (labs/singleplayer/prebattle.js).
// ROM art only: the `start` atlas (VS plates 6 / 7, X 34, VS 35, spark anim), big art stl_pokemon_l scaled down whole (never cropped, pixels not edited), the warlord portrait
// stl_busho_wu (whole, scaled down smoothly) on BOTH sides (the head icon is no longer used), the ROM fonts. The layout follows the skirmish VS intro (scenes.js vsIntro).
// Pure drawing: the caller owns the clock (prebattle/splash.js Splash) and the images.
import { overlayScreen, drawScreen } from './dsui/scene.js';
import { drawRole } from './text.js';
import { lineOf } from '../prebattle/splash.js';

const ease = x => 1 - (1 - x) * (1 - x), TILE_W = 36, TILE_H = 34, COLS = 3;
/** The leader's portrait (stl_busho_wu 176 x 168) drawn whole in a box: `PW x PH` DS px at the side's outer bottom corner, under the plate. */
export const PORTRAIT = { w: 65, h: 62, y: 106 };

function tiles(ctx, k, list, right, sp, env) {
  list.forEach((e, i) => {
    const p = ease(sp.tileP(i)); if (p <= 0) return; const im = env.img(env.bigUrl(e)); if (!im) return;
    const col = i % COLS, row = Math.floor(i / COLS), x0 = right ? 256 - 4 - COLS * TILE_W : 4, x = x0 + (right ? col : COLS - 1 - col) * TILE_W + (right ? 1 : -1) * Math.round(40 * (1 - p)), y = 4 + row * TILE_H;
    ctx.save(); ctx.globalAlpha = p; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const s = Math.min(TILE_W / 128, TILE_H / 128) * 1.3, w = 128 * s * k, h = 128 * s * k; ctx.drawImage(im, Math.round((x + TILE_W / 2) * k - w / 2), Math.round((y + TILE_H / 2) * k - h / 2), w, h); ctx.restore();
  });
}
/** st = { sp: Splash, frame, stage, progress, sc: { mine: [species entry], theirs: [entry], enc: encounterOf(), leader: warlord id | -1 | null, player: warlord id | -1 | null } }
 *  env = { start, font, small, img(url) -> HTMLImageElement | null, bigUrl(entry), book (WarlordBook) } */
export function drawSplash(ctx, W, H, st, env) {
  const { k, lo } = overlayScreen(W, H), sp = st.sp, sc = st.sc, off = sp.offset(), { start, font, small, book } = env;
  ctx.fillStyle = '#0b0d16'; ctx.fillRect(0, 0, W, H);
  drawScreen(ctx, lo, k, (c, kk) => {
    start.draw(c, start.animCell('ikusastart_spark_anim', Math.floor(st.frame)), 128, 96, kk);
    tiles(c, kk, sc.mine, false, sp, env); tiles(c, kk, sc.theirs, true, sp, env);
    for (const right of [false, true]) {
      const plate = right ? 7 : 6, ox = right ? 256 - 109 : 0, dx = (right ? 1 : -1) * off, a = right ? sc.enc.plate : 'Your team';
      start.draw(c, plate, ox + dx, 76, kk); drawRole(c, font, 'title', a, ox + 54 + dx, 81, kk, { align: 'c', box: [ox + 6 + dx, ox + 104 + dx] });
      const w = right ? sc.leader : sc.player, sub = right ? sc.enc.sub : 'Squad';
      // BOTH sides: the same FULL portrait (stl_busho_wu, smooth-scaled whole, never cropped) at the side's outer bottom corner; the role line sits on the inner side of it (mirrored layout only)
      const has = w != null && w >= 0, u = has ? env.img(book.portraitUrl(w)) : null, sx = right ? 256 - PORTRAIT.w - 4 : 4;
      if (u) { c.save(); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.globalAlpha = Math.max(0, 1 - Math.abs(off) / 140); c.drawImage(u, Math.round((sx + dx) * kk), PORTRAIT.y * kk, PORTRAIT.w * kk, PORTRAIT.h * kk); c.restore(); }
      if (sub) {
        if (has) drawRole(c, small, 'body', sub, right ? sx - 4 + dx : sx + PORTRAIT.w + 4 + dx, PORTRAIT.y + 8, kk, { align: right ? 'r' : 'l', fill: '#ffd86a', box: right ? [96 + dx, sx - 2 + dx] : [sx + PORTRAIT.w + 2 + dx, 160 + dx] });
        else drawRole(c, small, 'body', sub, ox + 54 + dx, 118, kk, { align: 'c', fill: '#ffd86a', box: [ox + dx, ox + 109 + dx] });   // no portrait on this side (plain trainer, no warlord set): the role line alone, centred under the plate
      }
    }
    start.draw(c, 34, 96, 70, kk); start.draw(c, 35, 108, 76, kk);
    // the loading line + bar (the loader's stage; an estimate: the generator reports no percentage), low on the screen so the leader portrait stays whole
    drawRole(c, small, 'body', lineOf(st.stage), 128, 172, kk, { align: 'c', box: [8, 248] });
    const bw = 160, bx = 48, by = 184; c.fillStyle = '#303030'; c.fillRect((bx - 1) * kk, (by - 1) * kk, (bw + 2) * kk, 6 * kk); c.fillStyle = '#5a6a9a'; c.fillRect(bx * kk, by * kk, bw * kk, 4 * kk);
    c.fillStyle = '#ffffff'; c.fillRect(bx * kk, by * kk, Math.round(bw * st.progress) * kk, 4 * kk);
  }, false);
}
