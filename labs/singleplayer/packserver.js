/** Published site only: the pack is served by the service worker. A page opened without its control (first visit, a hard reload) would fetch _out/
 *  from the network and 404: wait for control, else reload once. The sessionStorage flag stops a reload loop when the reload does not bring control;
 *  it is cleared as soon as a page is controlled, so a later hard reload in the same tab reloads again. showNote() puts up the waiting note and returns its remover; env = the window (both passed in by the test). */
export const RELOAD_KEY = 'cq.swReload';
export async function waitForPackServer(showNote, env = window) {
  const { navigator, location } = env;
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  if (!sw.controller) {
    const hideNote = showNote();
    try { await sw.ready; if (!sw.controller) await new Promise(r => { sw.addEventListener('controllerchange', r, { once: true }); setTimeout(r, 2500); }); } catch {}
    hideNote();
  }
  if (sw.controller) { try { env.sessionStorage.removeItem(RELOAD_KEY); } catch {} return; }
  // Reload only if the flag could be written: without storage nothing would stop a loop.
  try { if (env.sessionStorage.getItem(RELOAD_KEY) === '1') return; env.sessionStorage.setItem(RELOAD_KEY, '1'); } catch { return; }
  location.reload();
}
