// The ONE pending record: the finished report of an abandoned run, kept in localStorage until the next launch sends it once and deletes it.
// Never more than one (a newer abandoned run replaces it). Everything is try / catch: storage may be missing or full. Only valid events are stored or returned.
import { PENDING_KEY } from './config.js';
import { serialize, validateEvent } from './event.js';
const defStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function savePending(event, st = defStorage()) {
  const text = serialize(event); if (!text) return false;
  try { st.setItem(PENDING_KEY, text); return true; } catch { return false; }
}
/** The pending event, or null (none, damaged, or not valid: a damaged record is deleted). */
export function readPending(st = defStorage()) {
  let raw = null; try { raw = st?.getItem(PENDING_KEY) ?? null; } catch { return null; }
  if (raw === null) return null;
  try { const v = validateEvent(JSON.parse(raw)); if (v.ok) return v.event; } catch { /* fall through */ }
  clearPending(st); return null;
}
export function clearPending(st = defStorage()) { try { st?.removeItem(PENDING_KEY); } catch { /* ignore */ } }
