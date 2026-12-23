// Telemetry controller: the in-memory run session, the opt-in switch, the pending record and the sender in one place.
// Everything is injectable (storage, fetch, random source) so tests never touch the network. The game calls: battle() after each battle, finish() when a run is won or lost,
// abandon() when a run is abandoned or replaced, pageHide() when the tab closes mid-run, launch() once at start. Every entry point is a no-op while the switch is Off
// and NEVER throws and never waits (the sender is fire-and-forget).
import { OPTIN_KEY, ASKED_KEY, CONSENT_KEY, SPECIES_CONSENT, MAX_BATTLES } from './config.js';
import { buildEvent, battleEntry, newRunId, sampleEvent } from './event.js';
import { savePending, readPending, clearPending } from './pending.js';
import { sendEvent, sendPendingOnce } from './send.js';

export function createTelemetry({ storage = (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })(), fetchImpl = undefined, rng = undefined, endpoint = undefined } = {}) {
  let cur = null, last = null, meta = null;
  const rd = k => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const wr = (k, v) => { try { storage?.setItem(k, v); } catch { /* private mode */ } };
  const enabled = () => rd(OPTIN_KEY) === '1';
  const species = () => rd(CONSENT_KEY) === SPECIES_CONSENT;
  const safe = f => (...a) => { try { return f(...a); } catch (e) { return undefined; } };   // telemetry must never break the game
  const send = ev => { sendEvent(ev, { enabled, fetchImpl: fetchImpl ?? globalThis.fetch?.bind(globalThis), endpoint }); };   // not awaited

  function finishRun(end, warriors, known) {
    const run = cur; cur = null;
    if (!run || !enabled() || !run.battles.length || !meta) return null;
    const ev = buildEvent({ run: run.run, build: meta.build, pack: meta.pack, diff: run.diff, rules: run.rules, end, warriors, known, battles: run.battles, species: species() });
    if (!ev) return null;
    last = ev;
    if (end === 'abandoned') savePending(ev, storage); else send(ev);
    return ev;
  }
  return {
    enabled,
    asked: () => rd(ASKED_KEY) === '1',
    markAsked: () => wr(ASKED_KEY, '1'),
    /** Show the question: never answered, or On since before species numbers were part of the wording. */
    needsAsk: () => rd(ASKED_KEY) !== '1' || (enabled() && !species()),
    /** The Yes / No switch (every way to turn it On shows the wording that names species, so On records that consent). Off deletes the pending record and drops everything in memory. */
    setEnabled(on) { wr(OPTIN_KEY, on ? '1' : '0'); if (on) wr(CONSENT_KEY, SPECIES_CONSENT); if (!on) { clearPending(storage); cur = null; last = null; } },
    /** { build: '0.1.0', pack: 93 }: resolved once by the page; without it nothing is reported. */
    setMeta(m) { meta = m && typeof m.build === 'string' && Number.isInteger(m.pack) ? { build: m.build, pack: m.pack } : null; },
    /** One finished battle. The run id is made at its first battle (kept in memory only). `b` = { kind, slot, won, turns, army: [{ level, types, species }], moves: moveStats }, `info` = { diff, rules }. */
    battle: safe((b, info) => {
      if (!enabled()) return;
      const e = battleEntry(b); if (!e) return;
      if (!cur) { const id = newRunId(rng); if (!id) return; cur = { run: id, diff: info.diff, rules: info.rules, battles: [] }; }
      if (cur.battles.length < MAX_BATTLES) cur.battles.push(e);
    }),
    /** The run was won or lost (end = 'won' | 'lost'; `known` = the move ids of every unit, arrays of numbers). Builds the report, keeps it for the viewer and sends it. */
    finish: safe((end, warriors, known) => finishRun(end, warriors, known)),
    /** Abandoned or replaced run (menu abandon, a new run over it, the Run Over quit): the report waits as the pending record. */
    abandon: safe((warriors, known) => finishRun('abandoned', warriors, known)),
    /** The tab closes mid-run (pagehide): same as abandon. A run that is resumed later starts a new report. */
    pageHide: safe((warriors, known) => finishRun('abandoned', warriors, known)),
    /** At launch: send the pending record once (deleted first). Resolves, never rejects. */
    launch: async () => { try { return await sendPendingOnce({ enabled, read: () => readPending(storage), clear: () => clearPending(storage), fetchImpl: fetchImpl ?? globalThis.fetch?.bind(globalThis), endpoint }); } catch { return 'failed'; } },
    /** What the viewer shows: the pending report, else the last finished run of this visit, else a clearly marked sample. */
    preview() { const p = readPending(storage); if (p) return { event: p, kind: 'pending' }; if (last) return { event: last, kind: 'last' }; return { event: sampleEvent(), kind: 'sample' }; },
    /** Only for tests and the e2e: is a run in progress in memory? */
    active: () => !!cur,
  };
}

let shared = null;
/** The page's own instance (real localStorage and fetch). */
export const telemetry = () => shared ??= createTelemetry();
