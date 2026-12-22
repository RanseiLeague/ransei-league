// LEVEL RULES store (design choice, NOT ROM, user 2026-11-16): what a levels-run shop sells and how a TM / HM is taught.
// Stock = (1) ALWAYS: the healing and status-cure items (Potions ... Full Restore, cures); (2) a ROTATING item section: a few of the other items the core really applies (Blocks, Graces), plus EVERY evolution item
// A party Pokemon can use right now (ROM stones / items and the design Link Cable / Ice Stone: never rotated out, so an evolution is never unreachable); (3) a ROTATING TM / HM section: TM_ROTATION of the 101 Gen V machines,
// Expensive. Rotation is seeded by (run seed, stage, node): the same shop shows the same stock every visit, and buying does not reshuffle it. TMs / HMs are REUSABLE (design choice, user 2026-11-23; replaces the single use):
// TeachTm keeps the item and an owned one cannot be bought again. They are held in `run.items` under the lower-case slot id ('tm70', 'hm01').
// ITEM RULES (design choice, user decision per item, 2026-11-21): `data.disabledItems` (parseItemRules of data/design/items.json `rules`) removes an item from every shop, reward and event pool.
// An item already in a bag stays there harmlessly (sellable, usable); nothing else ever hands out a disabled item.
import { randInt } from './rng.ts';
import { mixSeed, shuffle, streamFrom } from './run_data.ts';
import type { RunData } from './run_data.ts';
import type { RunState, RunUnit } from './run.ts';
import type { TmEntry } from './xp.ts';
import { learnMove } from './tutor.ts';
import { IE } from './items.ts';

/** `data/design/items.json` `rules` rows { key: 'rom:<Item.dat index>' | 'design:<id>' | 'tm:<tm70>', enabled?: false } -> the set of item ids (ROM index number / design string / TM id string) switched off in the game. */
export function parseItemRules(json: unknown): Set<number | string> {
  const rows = (json as { rules?: unknown[] })?.rules, out = new Set<number | string>();
  if (!Array.isArray(rows)) return out;
  for (const r of rows as { key?: unknown; enabled?: unknown }[]) {
    if (r?.enabled !== false || typeof r.key !== 'string') continue;
    const m = /^(rom|design|tm):(.+)$/.exec(r.key); if (!m) continue;
    out.add(m[1] === 'rom' ? Number(m[2]) : m[2]);
  }
  return out;
}
/** False when the item is switched off by the item rules (it never appears in a shop, reward or event; an owned copy still works). */
export const itemEnabled = (data: Pick<RunData, 'disabledItems'>, item: number | string): boolean => !data.disabledItems?.has(item);

export const TM_ROTATION = 12;      // TMs / HMs on the shelf per shop
export const ITEM_ROTATION = 6;     // rotating (non-evolution) items per shop
/** DESIGN CHOICE (user 2026-11-21): the ALWAYS section is gated by stage like mainline. First stage index (Gym N = stage N-1) each heal / cure item is sold.
 * The ROM sells only Super Potion .. Full Restore and Full Heal; Potion (0) and the four basic cures (Parlyz Heal 11, Awakening 12, Antidote 13, Burn Heal 14, Ice Heal 15) have ROM prices but purchase tier 0 (not sold): sold here from Gym 1. */
export const ALWAYS_FROM: Readonly<Record<number, number>> = { 0: 0, 11: 0, 12: 0, 13: 0, 14: 0, 15: 0, 1: 2, 16: 3, 2: 5, 3: 7, 4: 7 };
export interface StockEntry { item: number | string; price: number; section: 'always' | 'item' | 'evo' | 'tm' }
type StoreRun = Pick<RunState, 'stage'> & Partial<Pick<RunState, 'army' | 'levels' | 'seed' | 'node' | 'items'>>;

const TM_ID = /^(tm|hm)\d{2}$/;
export const isTmItem = (item: number | string): item is string => typeof item === 'string' && TM_ID.test(item);
export const tmItemId = (slot: string): string => slot.toLowerCase();
export const tmOf = (data: RunData, item: number | string): TmEntry | undefined => (isTmItem(item) ? data.levels?.tms?.find((t) => tmItemId(t.slot) === item) : undefined);

/** Evolution items the party can use now: ROM item ids (stones / held evolution items) and design string ids (link-cable, ice-stone). Pure data: the evolution rows of the units' species. */
export function partyEvolutionItems(run: Pick<StoreRun, 'army'>, data: RunData): (number | string)[] {
  const rl = data.levels; if (!rl || !run.army) return [];
  const dexes = new Set(run.army.map((u) => rl.design[u.species]?.dex));
  const out = new Set<number | string>();
  for (const r of rl.evolutions) {
    if (!dexes.has(r.from)) continue;
    if (r.kind === 'cable') out.add('link-cable');
    const it = (r as { item?: number | string }).item;
    if (r.kind === 'stone' || r.kind === 'item' || r.kind === 'gender_stone') if (it !== undefined) out.add(it);
  }
  return [...out];
}

/** The shop of a levels run (see the file header). `designPrice(id)` = price of a string design item (link-cable / ice-stone). */
export function levelsStock(run: StoreRun, data: RunData, designPrice: (id: string) => number | undefined): StockEntry[] {
  const romBuy = (id: number): number => data.items[id]?.buy ?? 0;
  const on = (id: number | string): boolean => itemEnabled(data, id);
  const items = data.items.filter((i) => i.valid && i.purchase && i.buy > 0 && on(i.id));   // buy 0 = not for sale (item 125, crystals: they were offered free)
  const always = data.items.filter((i) => i.valid && i.buy > 0 && on(i.id) && ALWAYS_FROM[i.id] !== undefined && run.stage >= ALWAYS_FROM[i.id]).sort((a, b) => a.buy - b.buy || a.id - b.id)
    .map((i): StockEntry => ({ item: i.id, price: i.buy, section: 'always' }));
  const rng = streamFrom(mixSeed(run.seed ?? 0, (run.stage * 64 + (run.node ?? 0)) ^ 0x5407)).rng;
  const evo: StockEntry[] = [];
  for (const id of partyEvolutionItems(run, data)) {
    const price = typeof id === 'string' ? designPrice(id) : romBuy(id);
    if (price && price > 0 && on(id) && (typeof id === 'string' || data.items[id]?.valid)) evo.push({ item: id, price, section: 'evo' });
  }
  evo.sort((a, b) => a.price - b.price || String(a.item).localeCompare(String(b.item)));
  const evoIds = new Set(evo.map((e) => e.item));
  const pool = items.filter((i) => (i.effect === IE.BLOCK || i.effect === IE.GRACE) && !evoIds.has(i.id));
  const rotating = shuffle(rng, pool).slice(0, ITEM_ROTATION).sort((a, b) => a.buy - b.buy || a.id - b.id).map((i): StockEntry => ({ item: i.id, price: i.buy, section: 'item' }));
  const shelf = (data.levels?.tms ?? []).filter((t) => on(tmItemId(t.slot)));
  const picked = shuffle(rng, [...shelf]).slice(0, TM_ROTATION).sort((a, b) => a.price - b.price || a.slot.localeCompare(b.slot));   // chosen from the WHOLE shelf: buying one does not change the others, and a TM / HM stays on the shelf (single-use: you may need another)
  const tms = picked.map((t): StockEntry => ({ item: tmItemId(t.slot), price: t.price, section: 'tm' }));
  return [...always, ...evo, ...rotating, ...tms];
}

/** Where an item can come from in a levels run, computed from the SAME rules as `levelsStock` / `rewardOptions` (for the Items Review Lab; item rules are NOT applied: the lab layers them).
 * Section: 'always' (every shop from `fromStage` on) | 'rotating' (the rotating item section: Blocks / Graces, ITEM_ROTATION per shop) | 'evo' (an evolution item: sold while a party Pokemon can use it) | 'tm' (rotating TM / HM shelf) | 'none' (never sold).
 * Reward: can be the 'item' pick of a boss / event reward (numeric items of the shop stock only: design items and TMs never are). Keys 'rom:<index>' | 'design:<id>' | 'tm:<tm70>'. */
export interface ItemSource { section: 'always' | 'rotating' | 'evo' | 'tm' | 'none'; fromStage: number | null; reward: boolean }
export function itemSources(data: RunData, designIds: readonly string[] = ['link-cable', 'ice-stone']): Record<string, ItemSource> {
  const out: Record<string, ItemSource> = {}, rl = data.levels, evo = new Set<number | string>();
  for (const r of rl?.evolutions ?? []) {
    if (r.kind === 'cable') evo.add('link-cable');
    const it = (r as { item?: number | string }).item;
    if ((r.kind === 'stone' || r.kind === 'item' || r.kind === 'gender_stone') && it !== undefined) evo.add(it);
  }
  for (const i of data.items) {
    if (!i.valid) continue;
    out['rom:' + i.id] = ALWAYS_FROM[i.id] !== undefined && i.buy > 0 ? { section: 'always', fromStage: ALWAYS_FROM[i.id], reward: true }
      : evo.has(i.id) && i.buy > 0 ? { section: 'evo', fromStage: 0, reward: true }
      : i.purchase && i.buy > 0 && (i.effect === IE.BLOCK || i.effect === IE.GRACE) ? { section: 'rotating', fromStage: 0, reward: true }
      : { section: 'none', fromStage: null, reward: false };
  }
  for (const d of designIds) out['design:' + d] = { section: evo.has(d) ? 'evo' : 'none', fromStage: evo.has(d) ? 0 : null, reward: false };
  for (const t of rl?.tms ?? []) out['tm:' + tmItemId(t.slot)] = { section: 'tm', fromStage: 0, reward: false };
  return out;
}

/** Can the unit learn the TM / HM (Gen V machine list: `learnsets[dex].tm`) and does not know the move yet? */
export function canLearnTm(data: RunData, u: Pick<RunUnit, 'species' | 'moves'>, item: string): boolean {
  return tmStatus(data, u, item) === 'can';
}
/** Why a unit can or cannot use a TM / HM: 'can' | 'knows' (already has the move) | 'cannot' (not on its Gen V machine list). The ONE rule of the Shop and the Team screen. */
export function tmStatus(data: RunData, u: Pick<RunUnit, 'species' | 'moves'>, item: string): 'can' | 'knows' | 'cannot' {
  const rl = data.levels, t = tmOf(data, item); if (!rl || !t) return 'cannot';
  if ((u.moves ?? []).includes(t.move)) return 'knows';
  return rl.learnsets[rl.design[u.species]?.dex]?.tm?.includes(t.move) ? 'can' : 'cannot';
}
export interface TmCompat { can: number[]; knows: number[]; cannot: number[] }
/** Army uids by `tmStatus` for one TM / HM (empty lists for an unknown item). */
export function tmCompat(data: RunData, army: readonly Pick<RunUnit, 'uid' | 'species' | 'moves'>[], item: string): TmCompat {
  const out: TmCompat = { can: [], knows: [], cannot: [] };
  for (const u of army) out[tmStatus(data, u, item)].push(u.uid);
  return out;
}

/** Teach a TM / HM from the bag; the item is KEPT (reusable, 9.35). A free slot is used; with 4 moves known `slot` 0..3 must name the move to replace. Throws (and keeps the item) on anything else. */
export function teachTm(run: RunState, data: RunData, uid: number, item: string, slot: number | null = null): void {
  if (!run.levels) throw new Error('TMs need the level rules');
  const u = run.army.find((x) => x.uid === uid); if (!u) throw new Error('no such unit');
  const t = tmOf(data, item); if (!t) throw new Error('not a TM / HM');
  if (!(run.items[item] > 0)) throw new Error('you do not own it');
  if (!canLearnTm(data, u, item)) throw new Error('cannot learn it');
  learnMove(u, t.move, slot);   // free slot, or `slot` names the move to replace (remembered as forgotten for the relearner); the machine stays in the bag
}
