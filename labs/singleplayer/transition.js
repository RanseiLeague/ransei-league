// SCREEN COVER for leaving the title (design choice, not ROM). Without it go() drops the title backdrop at once while the title's menu and warlords stay until the next screen has loaded, so things pop out and in one by one.
// The window fades to dark, the action swaps screens and loads underneath, and the cover fades out once the new screen has drawn. Timers only (no requestAnimationFrame), so a background tab never stays covered.
import { CURTAIN_COLOR } from './anim.js';
import { reduced } from './motion.js';

export const COVER_IN_MS = 220, COVER_OUT_MS = 300;
const QUIET_MS = 150, STEP_MS = 50, MAX_MS = 15000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Image addresses the screen under the cover draws: <img> elements and CSS background images of #bg and #app. */
function pictures(roots) {
  const urls = new Set();
  for (const root of roots) for (const e of [root, ...root.querySelectorAll('*')]) {
    if (e.tagName === 'IMG' && e.src) urls.add(e.src);
    for (const m of getComputedStyle(e).backgroundImage.matchAll(/url\("([^"]*)"\)/g)) urls.add(m[1]);
  }
  return urls;
}

/** Fade to dark, run `act` (it swaps the screen), wait until the new screen is up with its pictures loaded and has stopped rebuilding itself, then fade out. A failing `act` still uncovers. */
export async function covered(act) {
  const app = document.getElementById('app'), cover = document.createElement('div');
  cover.className = 'scover'; cover.setAttribute('aria-hidden', 'true'); cover.style.cssText = `position:fixed;inset:0;z-index:2147483000;background:${CURTAIN_COLOR}`;   // takes the clicks while it is up
  const fade = async (from, to, ms) => { cover.style.opacity = to; if (reduced() || !cover.animate) return; cover.animate([{ opacity: from }, { opacity: to }], { duration: ms, easing: 'ease-in-out' }); await sleep(ms); };
  document.body.append(cover);
  let swapped = false, changed = performance.now();
  const screen = new MutationObserver(() => { swapped = true; });   // show() replaces #app's children; the cleared card (cleared.js) is added to <body> instead
  const card = new MutationObserver(() => { if (document.querySelector('.clearedcard')) swapped = true; });
  const busy = new MutationObserver(() => { changed = performance.now(); });
  try {
    await fade(0, 1, COVER_IN_MS);
    screen.observe(app, { childList: true }); card.observe(document.body, { childList: true }); busy.observe(app, { childList: true, subtree: true });
    const end = performance.now() + MAX_MS, loaded = new Map();
    await act();
    while (performance.now() < end) {
      await sleep(STEP_MS);
      if (!swapped || performance.now() - changed < QUIET_MS) continue;
      const fresh = [...pictures([document.getElementById('bg'), app])].filter(u => !loaded.has(u));
      if (!fresh.length) break;
      await Promise.race([Promise.all(fresh.map(u => { const i = new Image(); i.src = u; const p = i.decode().catch(() => {}); loaded.set(u, p); return p; })), sleep(end - performance.now())]);
      changed = performance.now();   // one more quiet spell: a picture's onload may resize or redraw
    }
  } finally {
    screen.disconnect(); card.disconnect(); busy.disconnect();
    await fade(1, 0, COVER_OUT_MS); cover.remove();
  }
}
