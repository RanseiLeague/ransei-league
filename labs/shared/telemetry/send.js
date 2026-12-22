// The sender: one POST per report, built from the exact bytes the viewer shows. No cookies (credentials 'omit'), keepalive, no retries,
// every failure swallowed silently, never awaited by the game. With `enabled()` false NO request is prepared and fetch is never called.
import { ENDPOINT } from './config.js';
import { serialize } from './event.js';

/** Send one event. Returns a promise that ALWAYS resolves (true = the server answered with a 2xx, false = anything else). `fetchImpl` is injected in tests. */
export async function sendEvent(event, { enabled, fetchImpl = globalThis.fetch, endpoint = ENDPOINT } = {}) {
  try {
    if (typeof enabled !== 'function' || !enabled()) return false;
    const body = serialize(event); if (!body || typeof fetchImpl !== 'function') return false;
    const r = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body, credentials: 'omit', keepalive: true, cache: 'no-store', referrerPolicy: 'no-referrer' });
    return !!r && r.status >= 200 && r.status < 300;
  } catch { return false; }
}

/** Launch step: the pending record is deleted FIRST (so it can never be sent twice, whatever happens next), then sent once if telemetry is On. Off: deleted, not sent. Returns what happened. */
export async function sendPendingOnce({ enabled, read, clear, fetchImpl, endpoint }) {
  let ev = null; try { ev = read(); } catch { /* none */ }
  if (!ev) return 'none';
  try { clear(); } catch { /* ignore */ }
  if (!enabled()) return 'dropped';
  return (await sendEvent(ev, { enabled, fetchImpl, endpoint })) ? 'sent' : 'failed';
}
