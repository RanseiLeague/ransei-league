// Code / data version skew. The player's browser holds two things that can come from different deploys: the CODE (page scripts + service worker, cached
// by the HTTP cache and the worker registration) and the DATA PACK (built in this browser, stamped with the PACK_VERSION of the builder that made it). Only the stored pack
// version and the code's own PACK_VERSION are compared here, and only here (the service worker, the start page and, mirrored, labs/shared/errorbox.js use these rules).
//   stored > needed  -> 'code-stale': this code is OLDER than the data. Never ask for a rebuild: update the service worker and reload once.
//   stored < needed  -> 'pack-old'  : the data is older than this code. Rebuild from the ROM.
//   same version but files missing -> 'incomplete' (rebuild).  No manifest -> 'none'.
export type PackState = 'none' | 'ok' | 'code-stale' | 'pack-old' | 'incomplete';

export function classifyPack(stored: number | null | undefined, needed: number, missing = 0): PackState {
  if (stored == null) return 'none';
  if (stored > needed) return 'code-stale';
  if (stored < needed) return 'pack-old';
  return missing > 0 ? 'incomplete' : 'ok';
}

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem?(k: string): void }
export const GUARD_KEY = 'conquest.skewReloads';
export const GUARD_MAX = 2, GUARD_WINDOW_MS = 120000;

/** Reload-loop guard: 'reload' (and the attempt is counted) while this tab has reloaded fewer than GUARD_MAX times in the last GUARD_WINDOW_MS, else 'stop' (show the prompt). Pass sessionStorage. */
export function reloadGuard(kv: KV, now: number): { action: 'reload' | 'stop'; count: number } {
  let a: number[] = [];
  try { a = (JSON.parse(kv.getItem(GUARD_KEY) || '[]') as number[]).filter((t) => now - t < GUARD_WINDOW_MS); } catch { a = []; }
  if (a.length >= GUARD_MAX) return { action: 'stop', count: a.length };
  a.push(now);
  try { kv.setItem(GUARD_KEY, JSON.stringify(a)); } catch { return { action: 'stop', count: a.length - 1 }; }   // cannot count -> never risk a loop
  return { action: 'reload', count: a.length };
}
export function clearReloadGuard(kv: KV): void { try { kv.removeItem?.(GUARD_KEY); } catch { /* ignore */ } }

/** The 409 headers the service worker sends: the state, and `stored=A;needed=B`. */
export function skewHeaders(state: PackState, stored: number | null, needed: number): Record<string, string> {
  return { 'X-Cq-Pack-State': state, 'X-Cq-Pack': 'stored=' + stored + ';needed=' + needed };
}

// Minimal shapes of the service worker API, so tests can pass a fake registration.
export interface WorkerLike { state: string; addEventListener(t: 'statechange', f: () => void): void; postMessage?(m: unknown): void }
export interface RegistrationLike { installing: WorkerLike | null; waiting: WorkerLike | null; active: WorkerLike | null; update(): Promise<unknown> }
export interface SwContainerLike { register(url: string, opts: Record<string, unknown>): Promise<RegistrationLike> }

/**
 * Register the worker so the browser never serves it (or its imported builder.js) from the HTTP cache (updateViaCache 'none'; GitHub Pages sends max-age=600),
 * check for a new version NOW, and wait until a new worker is active. Resolves { updated } = a new worker was installed by this call.
 */
export async function refreshWorker(sw: SwContainerLike, url: string, timeoutMs = 5000): Promise<{ updated: boolean; reg: RegistrationLike }> {
  const reg = await sw.register(url, { type: 'module', scope: './', updateViaCache: 'none' });
  const before = reg.active;
  try { await reg.update(); } catch { /* offline: keep the current worker */ }
  const w = reg.installing || reg.waiting;
  if (w && w !== before) {
    if (w.state === 'installed') w.postMessage?.('skip');
    if (w.state !== 'activated') await new Promise<void>((res) => { const t = setTimeout(res, timeoutMs); w.addEventListener('statechange', () => { if (w.state === 'activated' || w.state === 'redundant') { clearTimeout(t); res(); } }); });
    return { updated: true, reg };
  }
  return { updated: false, reg };
}
