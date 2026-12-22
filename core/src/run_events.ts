// RUN EVENTS (levels runs; design choice, not ROM): variants of the plain 'event' Route, marked on the map by route_rules.ts markRunEventsFromRules (RunNode.ev).
//   'gift'   ITEM GIFT: a choice of up to 3 healing / Block / Grace items whose price fits the stage (GIFT_* below); take one or leave.
//   'stone'  STONE FIND: ONE evolution stone that evolves at least one team member (Gen V rows of evolutions.json: stone / gender stone, gender respected); none applies -> the node is an item gift.
//   'legend' LEGENDARY: one fixed-list legendary (RouteRules.events.legend.species, dex numbers) at the strongest level of the stage; Take = it joins like a recruit (full team: replace or decline), Leave = walk on. No stat rebalancing.
// Every draw uses its own stream keyed by (run seed, node seed): no leader, battle or reward draw moves. There is NO bag cap in the engine (items are unlimited counts); nothing to respect here.
// Text: none (the UI shows neutral labels). No ROM names in this file.
import { randInt } from './rng.ts';
import { mixSeed, shuffle, streamFrom } from './run_data.ts';
import type { RunData } from './run_data.ts';
import { itemEnabled, levelsStock } from './store.ts';
import { nodeLevel, recruitLevel, unitGender } from './run_levels.ts';
import { DEFAULT_ROUTE_RULES } from './route_rules.ts';
import { LINK_MAX } from './run_data.ts';
import type { RunState, RunNode } from './run.ts';
import { advance, recruit } from './run.ts';

/** Item gift tier [design choice]: a gift item's shop price lies within GIFT_MIN_PER_STAGE * stage .. GIFT_BASE + GIFT_PER_STAGE * stage (stage index 0..7); an empty window falls back to the whole pool. */
export const GIFT_BASE = 600, GIFT_PER_STAGE = 350, GIFT_MIN_PER_STAGE = 100, GIFT_CHOICES = 3;

/** The items a gift can hold: ROM items of the levels shop's ALWAYS and rotating sections (heals, cures, Blocks, Graces), numeric ids only, item rules respected; stones are the stone find's job. */
export function giftPool(run: RunState, data: RunData): { item: number; price: number }[] {
  const all = levelsStock(run, data, () => undefined).filter(s => (s.section === 'always' || s.section === 'item') && typeof s.item === 'number' && itemEnabled(data, s.item)) as { item: number; price: number }[];
  const lo = GIFT_MIN_PER_STAGE * run.stage, hi = GIFT_BASE + GIFT_PER_STAGE * run.stage, fit = all.filter(s => s.price >= lo && s.price <= hi);
  return fit.length ? fit : all;
}
/** Up to GIFT_CHOICES distinct items of the pool, seeded by (run seed, node seed). */
export function giftOptions(run: RunState, data: RunData, node: RunNode): (number | string)[] {
  const rng = streamFrom(mixSeed(run.seed, node.seed ^ 0x61f7)).rng;
  return shuffle(rng, giftPool(run, data)).slice(0, GIFT_CHOICES).map(s => s.item);
}
/** Evolution stones that evolve at least one team member now-or-later (a stone / gender-stone row of its species, gender respected, item not switched off), ascending item key. */
export function usableStones(run: RunState, data: RunData): (number | string)[] {
  const rl = data.levels; if (!rl) return [];
  const out = new Set<number | string>();
  for (const u of run.army) {
    const dex = rl.design[u.species]?.dex; if (dex === undefined) continue;
    const g = unitGender(run, data, u);
    for (const r of rl.evolutions) if (r.from === dex && (r.kind === 'stone' || r.kind === 'gender_stone') && r.item !== undefined && itemEnabled(data, r.item) && (r.kind === 'stone' || r.gender === undefined || r.gender === g)) out.add(r.item);
  }
  return [...out].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
}
/** The species indexes of the legendary list the player does not own yet and that exist in the data (dex number -> species index). */
export function legendCandidates(run: RunState, data: RunData): number[] {
  const rl = data.levels; if (!rl) return [];
  const list = (data.routeRules ?? DEFAULT_ROUTE_RULES).events.legend.species, own = new Set(run.army.map(u => u.species));
  const idx = new Map(Object.values(rl.design).filter(d => d.dex !== undefined).map(d => [d.dex!, d.index]));
  return list.flatMap(d => { const i = idx.get(d); return i !== undefined && data.species[i]?.valid && !own.has(i) ? [i] : []; });
}
/** Level of the legendary: the strongest of the party's reward level and the stage's Gym leader level (a strong recruit, no stat changes). */
export const legendLevel = (run: RunState): number => Math.max(recruitLevel(run, 'reward'), nodeLevel(run.stage, 'gym'));

/** Called by openNode for a levels 'event' node with `ev`. */
export function openRunEvent(run: RunState, data: RunData, node: RunNode): RunState['pending'] {
  if (node.ev === 'legend') {
    const c = legendCandidates(run, data);
    if (c.length) return { kind: 'legend', species: c[randInt(streamFrom(mixSeed(run.seed, node.seed ^ 0x1e6e5)).rng, c.length)], level: legendLevel(run) };
  }
  if (node.ev === 'stone') {
    const s = usableStones(run, data);
    if (s.length) return { kind: 'gift', source: 'stone', options: [s[randInt(streamFrom(mixSeed(run.seed, node.seed ^ 0x5707e)).rng, s.length)]] };
  }
  const o = giftOptions(run, data, node);
  return o.length ? { kind: 'gift', source: 'item', options: o } : { kind: 'reward', options: [{ kind: 'money', gold: 0 }] };   // every item switched off: an empty gift is just a walk-on
}
/** Take option `index` of the pending gift: one of the item goes to the bag, the run moves on. */
export function pickGift(run: RunState, index: number): void {
  if (run.pending?.kind !== 'gift') throw new Error('no gift pending');
  const item = run.pending.options[index]; if (item === undefined) throw new Error('bad gift index');
  run.items[item] = (run.items[item] ?? 0) + 1; run.log.push(`Event: took item ${item}`);
  advance(run);
}
/** Take the legendary: it joins as a recruit of that level (a full team continues with replacePair / declineRecruit). Leave with leaveNode. */
export function takeLegend(run: RunState, data: RunData): void {
  if (run.pending?.kind !== 'legend') throw new Error('no legendary pending');
  const { species, level } = run.pending; run.log.push(`Event: the legendary joins (species ${species}, level ${level})`);
  recruit(run, data, species, LINK_MAX, level);
}
