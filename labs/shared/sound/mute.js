// Silent test runs: automated browsers (headless, webdriver, the Claude built-in pane after one `localStorage.setItem('cq.mute','1')`, `?mute=1`) must never play game audio out loud.
// Pure and tiny: `isSilentRun(env)` reads only what `env` offers (default: globalThis), never throws. A normal player visit is NEVER silent (the in-game audio settings are separate).
// Only the OUTPUT is muted (the engine never connects to the speakers); cues, timing and logic run unchanged. See.
const ON = (v) => v === '1' || v === 'true' || v === 'on';
function get(store, key) { try { return store?.getItem?.(key) ?? null; } catch { return null; } }

/** True for an automated / explicitly muted run. env: a window-like object ({ location, navigator, localStorage, sessionStorage }). */
export function isSilentRun(env = globalThis) {
  try {
    const search = env?.location?.search ?? '', q = new URLSearchParams(search);
    if (ON(q.get('mute')) || ON(q.get('silent')) || q.get('audio') === 'off' || q.has('e2e')) return true;
    const nav = env?.navigator;
    if (nav?.webdriver === true || /HeadlessChrome/i.test(nav?.userAgent ?? '')) return true;
    if (get(env?.localStorage, 'cq.mute') === '1' || get(env?.sessionStorage, 'cq.mute') === '1') return true;
  } catch { /* never block the game on a probe */ }
  return false;
}

/** Announce once per page: `window.__cqSilent = true` and one console.info line (no on-screen text). */
export function announceSilent(env = globalThis) {
  if (!env || env.__cqSilent) return;
  env.__cqSilent = true;
  try { env.console?.info?.('[sound] silent run (mute.js): audio output is muted; cues and timing still run'); } catch { /* ignore */ }
}

/** Query suffix for a child frame URL ('' or '&mute=1'): the localStorage key already covers same-origin frames, this covers `?mute=1` and e2e runs. */
export function muteQuery(env = globalThis) { return isSilentRun(env) ? 'mute=1' : ''; }
