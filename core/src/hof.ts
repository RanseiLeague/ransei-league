// HALL OF FAME (design choice, not ROM: a new system). Pure: no storage API, no ROM data, no network.
// One tiny versioned record per won run (Champion beaten), a store with an injected backend (IndexedDB in the browser, memory here and in tests),
// newest-first paged reads (never the whole set), and a JSON export / import with dedupe by the record id (sync-ready for a later global board).
import { isDifficulty } from './difficulty.ts';
import type { Difficulty } from './difficulty.ts';
import type { RunState } from './run.ts';
import { cleanNickname } from './nickname.ts';

export const HOF_VERSION = 2;
export const HOF_FORMAT = 'conquest.hof';
export const HOF_TEAM_MAX = 6;
/** Hard caps for an import file (a corrupt or hostile file must not exhaust memory). */
export const HOF_IMPORT_MAX = 200000;
/** Member = [species id, level 1..100, warrior record id (-1 none), gender 0 male / 1 female / 2 genderless, moves (v2: up to 4 move keys, null = empty slot), extras (v2, only when set: `b` stat bonuses when not the default, `it` held item, `n` nickname 2026-12-06: optional, same v2 record, an older reader drops it)].
 *  Art, names and STATS are looked up / computed at display time from these (stats = core levelStats(species design, level, bonus)); v1 records have the first four only. */
export type HofMember = [number, number, number, number] | [number, number, number, number, (number | string | null)[]] | [number, number, number, number, (number | string | null)[], { b?: number[]; it?: number; n?: string }];
const DEFAULT_BONUS = [15, 15, 15, 15];
/** Record (v2 about 300 bytes as JSON; v1 had no moves). `i` stable id (128-bit random, 32 hex), `v` schema version, `t` win time (UTC ms), `d` difficulty, `s` run seed, `m` team, `x` 1 = won in debug mode (hidden unless debug is on). */
export interface HofRecord { i: string; v: number; t: number; d: Difficulty; s: number; m: HofMember[]; x?: 1 }
export type HofScope = 'normal' | 'all';

const GENDERS = ['male', 'female', 'genderless'];
/** 128-bit random id as 32 lowercase hex; `bytes` = a 16-byte source (crypto.getRandomValues in the browser). */
export function newHofId(bytes: Uint8Array): string { let s = ''; for (let k = 0; k < 16; k++) s += (bytes[k] & 255).toString(16).padStart(2, '0'); return s; }
/** Record of a WON levels run, or null (failed / abandoned / not over / classic runs never count). `genderOf` resolves a unit without a stored gender. */
export function hofRecordFromRun(run: RunState, o: { now: number; id: string; debug?: boolean; genderOf?: (u: RunState['army'][number]) => string | null }): HofRecord | null {
  if (!run || !run.levels || run.phase !== 'over' || run.status !== 'won' || !run.army?.length) return null;
  const m: HofMember[] = run.army.slice(0, HOF_TEAM_MAX).map(u => {
    const g = GENDERS.indexOf(String(u.gender ?? o.genderOf?.(u) ?? 'genderless'));
    const base: [number, number, number, number] = [u.species, Math.max(1, Math.min(100, Math.round(u.level ?? 1))), u.warlord ?? -1, g < 0 ? 2 : g];
    const moves = Array.from({ length: 4 }, (_, k) => u.moves?.[k] ?? null), ex: { b?: number[]; it?: number; n?: string } = {};
    if (u.bonus && u.bonus.length === 4 && u.bonus.some((v, k) => v !== DEFAULT_BONUS[k])) ex.b = [...u.bonus];
    if (u.item !== undefined && u.item >= 0) ex.it = u.item;
    const nick = cleanNickname(u.nickname, true); if (nick) ex.n = nick;
    return Object.keys(ex).length ? [...base, moves, ex] : [...base, moves];
  });
  const r: HofRecord = { i: o.id, v: HOF_VERSION, t: Math.round(o.now), d: isDifficulty(run.difficulty) ? run.difficulty : 'normal', s: run.seed >>> 0, m };
  if (o.debug) r.x = 1;
  return r;
}
const int = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
/** Structure check of a record (import / read). Newer schema versions are refused, never guessed. */
export function validHofRecord(r: unknown): r is HofRecord {
  const o = r as HofRecord; if (!o || typeof o !== 'object') return false;
  if (typeof o.i !== 'string' || !/^[0-9a-f]{32}$/.test(o.i) || !int(o.v, 1, HOF_VERSION) || !int(o.t, 0, 8.64e15) || !isDifficulty(o.d) || !int(o.s, 0, 0xffffffff)) return false;
  if (o.x !== undefined && o.x !== 1) return false;
  return Array.isArray(o.m) && o.m.length >= 1 && o.m.length <= HOF_TEAM_MAX && o.m.every(validMember);
}
const moveKey = (x: unknown) => x === null || int(x, 0, 65535) || (typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,48}$/.test(x));
function validMember(u: unknown): boolean {
  if (!Array.isArray(u) || u.length < 4 || u.length > 6 || !int(u[0], 0, 4095) || !int(u[1], 1, 100) || !int(u[2], -1, 4095) || !int(u[3], 0, 2)) return false;
  if (u.length >= 5 && !(Array.isArray(u[4]) && u[4].length <= 4 && u[4].every(moveKey))) return false;
  if (u.length === 6) { const e = u[5]; if (!e || typeof e !== 'object' || Array.isArray(e)) return false; if (e.b !== undefined && !(Array.isArray(e.b) && e.b.length === 4 && e.b.every((v: unknown) => int(v, 0, 255)))) return false; if (e.it !== undefined && !int(e.it, 0, 4095)) return false; }   // `n` of any shape is accepted here and cleaned by cleanMember (a hostile / odd nickname is dropped or trimmed, never a reason to lose the record)
  return true;
}
const cleanMember = (u: any): HofMember => u.length === 4 ? [u[0], u[1], u[2], u[3]] : u.length === 5 ? [u[0], u[1], u[2], u[3], [...u[4]]] : [u[0], u[1], u[2], u[3], [...u[4]], { ...(u[5].b ? { b: [...u[5].b] } : {}), ...(u[5].it !== undefined ? { it: u[5].it } : {}), ...(cleanNickname(u[5].n, true) ? { n: cleanNickname(u[5].n, true) as string } : {}) }];
/** Keep only the known fields (an import never stores stray data). */
export const cleanHofRecord = (r: HofRecord): HofRecord => ({ i: r.i, v: r.v, t: r.t, d: r.d, s: r.s, m: r.m.map(cleanMember), ...(r.x ? { x: 1 as const } : {}) });

/** Storage backend (IndexedDB: labs/shared/hofidb.js). Order is always newest first: win time descending, ties by id descending. */
export interface HofBackend {
  /** Add records the backend does not hold yet (by id); returns how many were added. */
  add(recs: HofRecord[]): Promise<number>;
  count(scope: HofScope): Promise<number>;
  /** `n` records starting at `offset` in newest-first order of the scope. */
  page(scope: HofScope, offset: number, n: number): Promise<HofRecord[]>;
  has(id: string): Promise<boolean>;
}
export interface HofExport { format: typeof HOF_FORMAT; v: number; exportedAt: number; count: number; entries: HofRecord[] }
export type HofImportResult = { ok: true; added: number; duplicates: number; invalid: number } | { ok: false; message: string };

export class HofStore {
  backend: HofBackend;
  constructor(backend: HofBackend) { this.backend = backend; }
  /** Store a record once (by id). True when it was new. */
  async record(r: HofRecord): Promise<boolean> { return (await this.backend.add([cleanHofRecord(r)])) === 1; }
  count(scope: HofScope = 'normal') { return this.backend.count(scope); }
  /** One page, newest first. Never reads more than `n` records. */
  page(scope: HofScope, pageNo: number, perPage: number) { return this.backend.page(scope, Math.max(0, pageNo) * perPage, perPage); }
  /** Export: JSON text, read in chunks (`chunk` records at a time) so a huge store never sits in memory twice as objects. */
  async exportText(scope: HofScope = 'all', chunk = 500, now = Date.now()): Promise<string> {
    const total = await this.backend.count(scope), parts: string[] = [];
    for (let off = 0; off < total; off += chunk) for (const r of await this.backend.page(scope, off, chunk)) parts.push(JSON.stringify(r));
    return `{"format":"${HOF_FORMAT}","v":${HOF_VERSION},"exportedAt":${Math.round(now)},"count":${parts.length},"entries":[${parts.join(',')}]}`;
  }
  /** Import an export file: invalid entries are skipped, known ids are not added twice. */
  async importText(text: string, chunk = 1000): Promise<HofImportResult> {
    let d: HofExport; try { d = JSON.parse(text); } catch { return { ok: false, message: 'not a Hall of Fame file' }; }
    if (!d || d.format !== HOF_FORMAT || !Array.isArray(d.entries)) return { ok: false, message: 'not a Hall of Fame file' };
    if (!int(d.v, 1, HOF_VERSION)) return { ok: false, message: 'file is from a newer version' };
    if (d.entries.length > HOF_IMPORT_MAX) return { ok: false, message: 'too many entries' };
    let added = 0, invalid = 0, seen = 0; const ok: HofRecord[] = [];
    for (const e of d.entries) { if (validHofRecord(e)) ok.push(cleanHofRecord(e)); else invalid++; }
    for (let k = 0; k < ok.length; k += chunk) added += await this.backend.add(ok.slice(k, k + chunk));
    seen = ok.length; return { ok: true, added, duplicates: seen - added, invalid };
  }
}

const cmpNewest = (a: HofRecord, b: HofRecord) => b.t - a.t || (a.i < b.i ? 1 : a.i > b.i ? -1 : 0);
/** In-memory backend: sorted array with binary insertion (tests, and the debug fake entries which are never persisted). */
export class MemoryHofBackend implements HofBackend {
  private list: HofRecord[] = []; private ids = new Set<string>();
  async add(recs: HofRecord[]) {
    let n = 0; const fresh = recs.filter(r => !this.ids.has(r.i) && (this.ids.add(r.i), true)); n = fresh.length;
    if (n > 64) { this.list.push(...fresh); this.list.sort(cmpNewest); } else for (const r of fresh) { let lo = 0, hi = this.list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (cmpNewest(this.list[mid], r) <= 0) lo = mid + 1; else hi = mid; } this.list.splice(lo, 0, r); }
    return n;
  }
  private view(scope: HofScope) { return scope === 'all' ? this.list : this.list.filter(r => !r.x); }
  async count(scope: HofScope) { return scope === 'all' ? this.list.length : this.list.reduce((n, r) => n + (r.x ? 0 : 1), 0); }
  async page(scope: HofScope, offset: number, n: number) {
    if (scope === 'all') return this.list.slice(offset, offset + n);
    const out: HofRecord[] = []; let skip = offset; for (const r of this.list) { if (r.x) continue; if (skip > 0) { skip--; continue; } out.push(r); if (out.length >= n) break; } return out;
  }
  async has(id: string) { return this.ids.has(id); }
}

/** Deterministic fake entries for the debug switch (never persisted): `n` records, one per hour back from `now`, species / levels / difficulty cycling. */
export function fakeHofEntries(n: number, now: number, speciesCount = 200, moveKeys: (number | string)[] = [1, 2, 3, 4]): HofRecord[] {
  const out: HofRecord[] = [];
  for (let k = 0; k < n; k++) {
    const size = 1 + (k * 5) % HOF_TEAM_MAX, m: HofMember[] = [];
    for (let j = 0; j < size; j++) m.push([(k * 37 + j * 11) % speciesCount, 20 + ((k * 7 + j * 3) % 70), (k * 13 + j * 29) % 200, (k + j) % 3, [0, 1, 2, 3].map(q => moveKeys[(k + j * 5 + q * 7) % moveKeys.length])]);
    out.push({ i: (k + 1).toString(16).padStart(32, '0'), v: HOF_VERSION, t: now - k * 3600_000 - (k % 7) * 61_000, d: (['easy', 'normal', 'hard'] as const)[k % 3], s: (k * 2654435761) >>> 0, m });
  }
  return out;
}
