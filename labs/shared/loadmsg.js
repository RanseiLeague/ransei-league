// Loading message (single-player battle load). DESIGN CHOICE, NOT ROM: while a battle loads (data, board, units) the page would only show the background. This shows ONE short line in the ROM
// font that follows the REAL stages (step() is called where each stage actually starts), appears only if the load is still running after `delay` ms (an instant load shows nothing),
// and never waits for anything: no timer gates the load, the timer only decides when the line becomes visible. Pure logic here (tested in loadmsg.test.mjs); the DOM line is domLoadLine().
export const LOAD_MSG_DELAY = 350;   // ms before the first line shows (design choice)
export const LOAD_STEPS = { data: 'Loading the game...', board: 'Building the battleground...', units: 'Placing the units...' };   // plain wording, never a map / theme name
/** Line while the generated arena is awaited (single-player, arenaload.js): the job's real state, queued behind other jobs or running now. */
export const arenaWaitText = state => (state === 'running' ? LOAD_STEPS.board : 'Preparing the battleground...');
/** show(text) / update(text) / hide() are the view; timers are injectable for tests. */
export function createLoadMsg({ show, update, hide, delay = LOAD_MSG_DELAY, setT = setTimeout, clearT = clearTimeout } = {}) {
  let text = '', timer = null, visible = false, finished = false;
  const reveal = () => { timer = null; if (finished || !text) return; visible = true; show(text); };
  timer = setT(reveal, delay);
  return {
    /** The next real stage started. Same text again: nothing. */
    step(s) { if (finished || s === text) return; text = s; if (visible) update(s); },
    /** The load ended (or failed): cancel the pending reveal and remove the line. Safe to call twice. */
    done() { if (finished) return; finished = true; if (timer != null) clearT(timer); timer = null; if (visible) { visible = false; hide(); } },
    get visible() { return visible; }, get text() { return text; },
  };
}
/** DOM view: a centred line in the ROM font (`font` = loadGameFont result, drawn like dsui text), no box, pointer-transparent. Returns { show, update, hide }. */
export function domLoadLine(parent, getFont) {
  let wrap = null; const draw = s => {
    const font = getFont(); if (!font || !wrap) return;
    const c = font.draw(s, '#ffffff', '#303030'), o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0);
    const k = Math.max(1, Math.round(Math.min(innerWidth / 256, innerHeight / 192))); o.style.cssText = `width:${c.width * k}px;height:${c.height * k}px;image-rendering:pixelated;max-width:90vw`; wrap.replaceChildren(o);
  };
  return {
    show(s) { wrap = document.createElement('div'); wrap.style.cssText = 'position:fixed;left:0;right:0;bottom:12%;display:flex;justify-content:center;pointer-events:none;z-index:40'; parent.append(wrap); draw(s); },
    update: draw, hide() { wrap?.remove(); wrap = null; },
  };
}
