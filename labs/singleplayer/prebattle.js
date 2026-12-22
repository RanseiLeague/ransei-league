// Pre-battle splash of a single-player run battle (design choice, not ROM). Replaces the old 'Next battle' panel + the dim 'Preparing the battleground...' box.
// Opened by battle.js startBattle before the arena load; follows prepareArena's onStage; holds until the battle page reports ready AND the animation has played in full (no skip). Art: shared/splashdraw.js.
import { S } from './main.js';
import { loadAtlas } from '../shared/dsui/atlas.js';
import { loadGameFont } from '../shared/dsui/text.js';
import { deviceCanvas } from '../shared/dsui/scale.js';
import { bigArtUrl } from '../shared/bigart.js';
import { drawSplash } from '../shared/splashdraw.js';
import { Splash, FPS, progressOf, handoff } from '../prebattle/splash.js';
import { splashApplies, sideOf, speciesOf, mineOf } from './splashplan.js';
import { warriorName } from './flow.js';
export { splashApplies };

let assets = null;
const loadAssets = () => assets ||= Promise.all([loadAtlas(S.DATA, 'start'), loadGameFont(S.DATA, 'font'), loadGameFont(S.DATA, 'small')]).then(([start, font, small]) => { if (!start || !font || !small) throw new Error('splash art missing'); return { start, font, small }; });
const images = new Map();
const img = url => { if (!url) return null; if (!images.has(url)) { const i = new Image(); i.src = url; images.set(url, i); } const i = images.get(url); return i.complete && i.naturalWidth ? i : null; };

/** Open the splash over everything (z 70, above the battle page's z 50). Returns null when its art is unavailable (the battle then loads without it, as before). */
export async function openSplash(run, request) {
  let A; try { A = await loadAssets(); } catch (e) { console.warn('[prebattle] splash unavailable:', e.message); return null; }
  const side = sideOf(request, run, warriorName), entry = sp => S.index[sp], book = S.book;
  const sc = { mine: mineOf(request, run).map(entry).filter(Boolean), theirs: speciesOf(request.enemy).map(entry).filter(Boolean), enc: side.enc, leader: side.leader, player: run.army?.find(u => u.warlord >= 0)?.warlord ?? null };
  const host = document.createElement('div'); host.className = 'prebattle'; host.style.cssText = 'position:fixed;inset:0;z-index:70;background:#0b0d16;cursor:wait'; document.body.append(host);
  const dc = deviceCanvas(host, () => {}), FRAME = 1000 / FPS, spl = new Splash(), env = { ...A, book, img, bigUrl: e => bigArtUrl(S.DATA, e) };
  const st = { sp: spl, sc, frame: 0, stage: 'resolve', progress: 0 }; let stageAt = performance.now(), last = performance.now(), loaded = false, closed = false, resolveDone;
  const done = new Promise(r => { resolveDone = r; });
  for (const e of [...sc.mine, ...sc.theirs]) img(bigArtUrl(S.DATA, e));
  for (const w of [sc.leader, sc.player]) if (w != null && w >= 0) img(book.portraitUrl(w));   // portraits start loading with the big art (they were first requested by the first draw, so a slow fetch popped them in late)
  const loop = () => {
    if (closed) return; const now = performance.now(), d = Math.min(4, (now - last) / FRAME); last = now;
    st.frame += d; spl.step(d, loaded); st.progress = progressOf(st.stage, now - stageAt);
    const { ctx, canvas } = dc; ctx.clearRect(0, 0, canvas.width, canvas.height); drawSplash(ctx, canvas.width, canvas.height, st, env);
    if (handoff({ animDone: spl.done, loadDone: loaded })) return resolveDone();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return {
    /** prepareArena's stages; its 'ready' = the arena is chosen, the battle page now loads ('load'). */
    onStage(id) { const s = id === 'ready' ? 'load' : id; if (s === st.stage) return; st.stage = s; stageAt = performance.now(); },
    /** The battle page is ready: the splash may hand off once its animation has played. */
    loaded() { loaded = true; st.stage = 'ready'; },
    done,
    close() { closed = true; host.remove(); },
  };
}
