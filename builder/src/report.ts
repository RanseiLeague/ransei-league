// Plain-text failure report for the in-browser build (site/start.js): everything a maintainer needs from a phone, in ONE paste-ready block.
// Pure formatting (testable in Node) plus a feature-detected environment collector. Nothing personal goes in: no ROM name, no file contents, no file paths
// beyond the pack's own relative store keys (e.g. sound/raw/seqarc/0005.ssar).
export interface ErrorInfo { name: string; message: string; extra: string[] }
export interface Env {
  userAgent?: string; platform?: string; deviceMemory?: number; hardwareConcurrency?: number; maxTouchPoints?: number;
  quota?: number; usage?: number; persisted?: boolean;
  swSupported?: boolean; swControlled?: boolean; swScript?: string; swState?: string;
  displayMode?: string; secure?: boolean; online?: boolean;
}
export interface BuildReportInput {
  time: string;                 // ISO timestamp
  stamp?: string;               // version.json "version", e.g. 20261129.0420+b343462
  packExpected: number;         // PACK_VERSION this page builds
  packStored?: number | null;   // manifest.packVersion found in the store (null: none)
  step?: string;                // label of the failing step
  done?: number; total?: number; // step progress (units depend on the step: MB for the ROM read, files otherwise)
  filesStored?: number; bytesStored?: number;
  storeStart?: string; storeNow?: string; storeNote?: string;   // store kind at the start and at the failure, plus a switch note
  attempts?: number; failedKey?: string; groupFiles?: number; groupBytes?: number;
  error: ErrorInfo;
  env: Env;
}

const mb = (n: number): string => Math.round(n / 1048576) + ' MB';

/** Name, message and any nested detail (DOMException name, tx.error, cause, the writePack group facts) of whatever was thrown. Never throws. */
export function describeError(e: unknown): ErrorInfo {
  const x = e as { name?: unknown; message?: unknown; cause?: unknown; cqInfo?: Record<string, unknown>; txError?: unknown; code?: unknown; idbAttempts?: unknown } | null | undefined;
  const extra: string[] = [];
  const one = (v: unknown): string => { const o = v as { name?: unknown; message?: unknown } | null; return o && typeof o === 'object' ? `${String(o.name ?? 'Error')}: ${String(o.message ?? '')}`.trim() : String(v); };
  try {
    if (x && typeof x === 'object') {
      if (x.cause) extra.push('cause: ' + one(x.cause));
      if (x.txError) extra.push('tx.error: ' + one(x.txError));
      if (x.idbAttempts) extra.push('indexeddb attempts: ' + String(x.idbAttempts));
      if (x.code !== undefined && x.code !== null) extra.push('code: ' + String(x.code));
    }
    return { name: String(x?.name ?? (typeof e === 'string' ? 'Error' : 'Unknown')), message: String((x && typeof x === 'object' ? x.message : undefined) ?? (typeof e === 'string' ? e : String(e))), extra };
  } catch { return { name: 'Unknown', message: 'unprintable error', extra }; }
}

export function formatBuildReport(i: BuildReportInput): string {
  const e = i.env, L: string[] = [];
  L.push('RANSEI LEAGUE BUILD REPORT');
  L.push('time: ' + i.time);
  L.push('build stamp: ' + (i.stamp || 'unknown'));
  L.push(`pack version: page expects ${i.packExpected}, stored ${i.packStored == null ? 'none' : i.packStored}`);
  L.push('step: ' + (i.step || 'before the first step') + (i.total ? ` (${i.done ?? 0} of ${i.total})` : ''));
  if (i.filesStored !== undefined) L.push(`stored so far: ${i.filesStored} file(s)` + (i.bytesStored !== undefined ? `, ${i.bytesStored} bytes` : ''));
  L.push('store: ' + [i.storeNow || i.storeStart || 'unknown', i.storeStart && i.storeNow && i.storeStart !== i.storeNow ? `(started in ${i.storeStart})` : '', i.storeNote || ''].filter(Boolean).join(' '));
  if (i.attempts !== undefined) L.push('attempts: ' + i.attempts);
  if (i.failedKey) L.push(`failing write: ${i.groupFiles ?? '?'} file(s) from ${i.failedKey}` + (i.groupBytes !== undefined ? `, ${i.groupBytes} bytes` : ''));
  L.push(`error: ${i.error.name}: ${i.error.message}`);
  for (const x of i.error.extra) L.push('  ' + x);
  L.push('user agent: ' + (e.userAgent || 'unknown'));
  L.push('device: ' + [`platform ${e.platform || 'unknown'}`, e.deviceMemory ? `memory ${e.deviceMemory} GB` : '', e.hardwareConcurrency ? `${e.hardwareConcurrency} cores` : '', e.maxTouchPoints !== undefined ? `touch ${e.maxTouchPoints}` : ''].filter(Boolean).join(', '));
  L.push('storage: ' + (e.quota ? `free ${mb(e.quota - (e.usage ?? 0))} of ${mb(e.quota)} (usage ${mb(e.usage ?? 0)})` : 'estimate unavailable') + (e.persisted === undefined ? '' : e.persisted ? ', persistent' : ', not persistent'));
  L.push('service worker: ' + (e.swSupported === false ? 'not supported' : `${e.swControlled ? 'controls this page' : 'does not control this page'}${e.swScript ? ', script ' + e.swScript : ''}${e.swState ? ', ' + e.swState : ''}`));
  L.push('display mode: ' + (e.displayMode || 'unknown') + (e.secure === false ? ', INSECURE context' : '') + (e.online === false ? ', offline' : ''));
  return L.join('\n');
}

/** Browser facts, each feature-detected (a missing API just leaves the field out). The ROM name and any URL query are never read. */
export async function collectEnv(g: Record<string, any> = globalThis as any): Promise<Env> {
  const nav = g.navigator ?? {}, env: Env = { userAgent: nav.userAgent, platform: nav.userAgentData?.platform || nav.platform, deviceMemory: nav.deviceMemory, hardwareConcurrency: nav.hardwareConcurrency, maxTouchPoints: nav.maxTouchPoints, secure: g.isSecureContext, online: nav.onLine };
  try { const est = await nav.storage?.estimate?.(); if (est) { env.quota = est.quota; env.usage = est.usage; } } catch { /* no estimate */ }
  try { if (nav.storage?.persisted) env.persisted = await nav.storage.persisted(); } catch { /* unknown */ }
  env.swSupported = !!nav.serviceWorker;
  try {
    const sw = nav.serviceWorker;
    if (sw) {
      env.swControlled = !!sw.controller;
      const w = sw.controller || (await sw.getRegistration?.())?.active;
      if (w) { env.swScript = String(w.scriptURL || '').replace(/[?#].*$/, ''); env.swState = w.state; }
    }
  } catch { /* none */ }
  try {
    const mm = (q: string): boolean => !!g.matchMedia?.(q)?.matches;
    env.displayMode = nav.standalone === true || mm('(display-mode: standalone)') ? 'standalone (home screen app)' : mm('(display-mode: fullscreen)') ? 'fullscreen' : 'browser tab';
  } catch { /* unknown */ }
  return env;
}

/** Copy `text` to the clipboard. Modern path first (navigator.clipboard, needs a user gesture); iOS Safari fallback: a selected, off-screen but real <textarea> and execCommand('copy').
 *  Returns 'copied', or 'selected' when only the text is selected (the player then uses the system Copy), or 'failed'. */
export async function copyText(text: string, g: Record<string, any> = globalThis as any): Promise<'copied' | 'selected' | 'failed'> {
  try { if (g.navigator?.clipboard?.writeText) { await g.navigator.clipboard.writeText(text); return 'copied'; } } catch { /* fall through to the textarea path */ }
  const doc = g.document;
  if (!doc?.body) return 'failed';
  const ta = doc.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.setAttribute('aria-hidden', 'true');
  ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px';   // 16 px: iOS zooms into smaller fields on focus
  doc.body.appendChild(ta);
  try {
    ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange?.(0, text.length);
    return doc.execCommand?.('copy') ? 'copied' : 'selected';
  } catch { return 'failed'; }
  finally { if (!doc.getSelection?.()?.toString?.()) ta.remove(); else setTimeout(() => ta.remove(), 8000); }
}
