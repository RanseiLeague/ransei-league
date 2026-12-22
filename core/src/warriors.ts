// WARRIORS AS RUN-OWNED SKILL ITEMS (design choice, NOT ROM, user 2026-11-21). Levels runs only: the ROM-rules reference run keeps the pair rule in run.ts.
// A warrior is `{ id (BaseBushou rank-1 record), rank (1..3, art only), holder: uid | null }` in `RunState.warriors`. Invariants (validateWarriors): a warrior has at most one holder, a Pokemon holds at most
// one, the holder is an army unit, the unheld warriors (the bench) are at most BENCH_MAX = 2, so at most 8 are owned (user 2026-11-23; recruiting a warrior with no room replaces one or is declined). The battle layer is untouched:
// `RunUnit.warlord` stays the holder link, derived from `warriors[].holder` by syncHolders (a Pokemon without a warrior has warlord -1: no skill, no passive).
// Assigning / benching is for between battles (phase 'map'), like giveItem / takeItem. The wandering warrior (run.ts wanderingWarriorRoll / accept / decline) offers one warrior per recruit with a 1/3 chance.
import type { RunState } from './run.ts';
import type { RunData } from './run_data.ts';
import { passiveOfWarrior } from './passives.ts';
import type { PassiveId } from './passives.ts';

export interface RunWarrior { id: number; /** wardrobe form 1..3 (art only; the skill and passive follow the record `id`) */ rank: number; holder: number | null }
/** Holder levels at which the wardrobe (form) changes: rank 2 at 40, rank 3 at 60. Only warriors whose record has a next rank change. */
export const WARRIOR_RANK_LEVELS: readonly number[] = [40, 60];
export interface WardrobeChange { warrior: number; rank: number; /** the uid of the holder that triggered it */ holder: number }

const need = (run: RunState): RunWarrior[] => {
  if (!run.levels || !run.warriors) throw new Error('warriors: only levels runs own warriors');
  return run.warriors;
};
const unitIx = (run: RunState, uid: number): number => run.army.findIndex(u => u.uid === uid);
const between = (run: RunState): void => { if (run.status !== 'active' || run.phase !== 'map') throw new Error('warriors can only be handed around on the map, between battles'); };

export const warriorsOf = (run: Pick<RunState, 'warriors'>): readonly RunWarrior[] => run.warriors ?? [];
export const warriorById = (run: Pick<RunState, 'warriors'>, wid: number): RunWarrior | undefined => run.warriors?.find(w => w.id === wid);
/** The warrior a Pokemon holds, null when none. */
export const warriorOfUnit = (run: Pick<RunState, 'warriors'>, uid: number): RunWarrior | null => run.warriors?.find(w => w.holder === uid) ?? null;
/** Owned warriors nobody holds. */
export const warriorsFree = (run: Pick<RunState, 'warriors'>): RunWarrior[] => (run.warriors ?? []).filter(w => w.holder === null);
/** BENCH (design choice, user 2026-11-23, replaces 'cap = team size'): owned warriors nobody holds wait on the bench, at most BENCH_MAX of them; holders are Pokemon (max team 6), so a run owns at most WARRIOR_MAX = 8. */
export const BENCH_MAX = 2;
export const WARRIOR_MAX = 8;
/** How many warriors the run may own now: one per Pokemon plus the bench (never above WARRIOR_MAX). */
export const warriorCap = (run: Pick<RunState, 'army'>): number => Math.min(WARRIOR_MAX, run.army.length + BENCH_MAX);
export const benchRoom = (run: Pick<RunState, 'warriors'>): boolean => warriorsFree(run).length < BENCH_MAX;
/** A new warrior can be placed without replacing one: the bench has room or a Pokemon holds none. */
export const warriorRoom = (run: Pick<RunState, 'army' | 'warriors'>): boolean => benchRoom(run) || run.army.some(u => !warriorOfUnit(run, u.uid));

/** Re-derive `RunUnit.warlord` (the holder link the battle layer reads) from `warriors`. Called by every API below. */
export function syncHolders(run: RunState): void {
  const by = new Map<number, number>(); for (const w of run.warriors ?? []) if (w.holder !== null) by.set(w.holder, w.id);
  for (const u of run.army) u.warlord = by.get(u.uid) ?? -1;
}
/** Structural check of the holder model (null = fine). Used by checkRun and the tests. */
export function validateWarriors(run: Pick<RunState, 'army' | 'warriors'>): string | null {
  const ws = run.warriors; if (!Array.isArray(ws)) return 'warriors missing';
  const ids = new Set<number>(), holders = new Set<number>();
  for (const w of ws) {
    if (!w || !Number.isInteger(w.id) || w.id < 0 || !Number.isInteger(w.rank) || w.rank < 1 || w.rank > 3 || !(w.holder === null || Number.isInteger(w.holder))) return 'bad warrior record';
    if (ids.has(w.id)) return 'warrior ' + w.id + ' owned twice';
    ids.add(w.id);
    if (w.holder !== null) {
      if (!run.army.some(u => u.uid === w.holder)) return 'warrior ' + w.id + ' held by a Pokemon that is not in the army';
      if (holders.has(w.holder)) return 'a Pokemon holds two warriors';
      holders.add(w.holder);
    }
  }
  if (ws.filter(w => w.holder === null).length > BENCH_MAX) return 'bench holds more than ' + BENCH_MAX + ' warriors';
  if (ws.length > WARRIOR_MAX) return 'more than ' + WARRIOR_MAX + ' warriors';
  for (const u of run.army) { const h = ws.find(w => w.holder === u.uid); if ((h ? h.id : -1) !== u.warlord) return 'unit ' + u.uid + ' warlord does not match its holder'; }
  return null;
}

/** Assign owned warrior `wid` (held by a Pokemon, or on the bench) to Pokemon `uid`. When `uid` already holds one, the two swap: the displaced warrior goes where the moved one came from (its Pokemon, or the bench). */
export function assignWarrior(run: RunState, wid: number, uid: number): void {
  const ws = need(run); between(run);
  if (unitIx(run, uid) < 0) throw new Error('no unit ' + uid);
  const w = ws.find(x => x.id === wid); if (!w) throw new Error('warrior ' + wid + ' is not owned');
  if (w.holder === uid) return;
  const cur = warriorOfUnit(run, uid), from = w.holder;
  if (cur) cur.holder = from;
  w.holder = uid; syncHolders(run);
}
/** Put the warrior Pokemon-held `wid` on the bench. Throws when it is not held or the bench is full (BENCH_MAX). */
export function benchWarrior(run: RunState, wid: number): void {
  const ws = need(run); between(run);
  const w = ws.find(x => x.id === wid); if (!w) throw new Error('warrior ' + wid + ' is not owned');
  if (w.holder === null) throw new Error('warrior ' + wid + ' is already on the bench');
  if (!benchRoom(run)) throw new Error('the bench is full (' + BENCH_MAX + ')');
  w.holder = null; syncHolders(run);
}
/** The run gains warrior `wid` (rank 1): handed to `uid` (that Pokemon's own warrior goes to the bench: needs bench room) `null` = the bench; or, without `uid`, to the first Pokemon without a warrior, else the bench. Throws when there is no room: use replaceWarrior. */
export function addWarrior(run: RunState, wid: number, uid?: number | null): void {
  const ws = need(run);
  if (ws.some(w => w.id === wid)) throw new Error('warrior ' + wid + ' already owned');
  if (uid != null && unitIx(run, uid) < 0) throw new Error('no unit ' + uid);
  const target = uid === null ? undefined : uid ?? run.army.find(u => !warriorOfUnit(run, u.uid))?.uid, cur = target === undefined ? null : warriorOfUnit(run, target);
  if ((cur || target === undefined) && !benchRoom(run)) throw new Error('warrior cap reached (bench full): replace one');
  if (cur) cur.holder = null;
  ws.push({ id: wid, rank: 1, holder: target ?? null }); syncHolders(run);
}
/** Cap reached: the new warrior `newWid` takes the place of owned warrior `oldWid`, which leaves the run; the newcomer takes over its holder (or bench slot). */
export function replaceWarrior(run: RunState, oldWid: number, newWid: number): void {
  const ws = need(run);
  const i = ws.findIndex(w => w.id === oldWid); if (i < 0) throw new Error('warrior ' + oldWid + ' is not owned');
  if (ws.some(w => w.id === newWid)) throw new Error('warrior ' + newWid + ' already owned');
  ws[i] = { id: newWid, rank: 1, holder: ws[i].holder }; syncHolders(run);
}
/** The passive of the warrior `uid` holds ('vigor' ...), null when it holds none or the data has no passive table. */
export const passiveOfUnit = (run: Pick<RunState, 'warriors'>, data: Pick<RunData, 'passives'>, uid: number): PassiveId | null => {
  const w = warriorOfUnit(run, uid); return w ? passiveOfWarrior(data.passives, w.id) : null;
};
/** The passive of warrior record `wid` (the offer cards show it before the warrior is owned). */
export const passiveOfWarriorId = (data: Pick<RunData, 'passives'>, wid: number): PassiveId | null => passiveOfWarrior(data.passives, wid);
/** Wardrobe forms: when a holder reaches level 40 / 60 its warrior's rank becomes at least 2 / 3, one-way and kept when the warrior changes holder; only records with a next rank have the form
 *  (RunWarlord.nextRank). Art only: the skill stays. Returns the changes (the UI shows the 'upgraded wardrobe' alert). */
export function upgradeWarriorRanks(run: RunState, data: Pick<RunData, 'warlords'>): WardrobeChange[] {
  const out: WardrobeChange[] = [];
  for (const w of run.warriors ?? []) {
    if (w.holder === null) continue;
    const u = run.army.find(x => x.uid === w.holder); if (!u || u.level === undefined) continue;
    let rec = data.warlords[w.id], want = 1; for (const L of WARRIOR_RANK_LEVELS) if (u.level >= L) want++;
    for (let r = 1; r < Math.min(want, 3); r++) {       // the form exists only while the record chain goes on
      const nx = rec && rec.nextRank >= 0 ? data.warlords[rec.nextRank] : undefined;
      if (!nx) { want = r; break; }
      rec = nx;
    }
    if (want > w.rank) { w.rank = want; out.push({ warrior: w.id, rank: want, holder: u.uid }); }
  }
  return out;
}
