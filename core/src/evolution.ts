// Run-engine evolution, following the original rules. Pure functions over a RunUnit + RunData; run.ts applies them.
// Labels: [C] = ROM rule, [G] = adaptation for the run (reason given). Conditions belong to the evolved form; all of them must hold; candidates are tried
// Item > Kingdom > table order [C]; the first that passes evolves, at most one evolution per unit per check [C].
import { battleStat, hpStat, DEFAULT_GRADE } from './stats.ts';
import type { StageTables } from './stats.ts';
import type { RunData, RunUnit_ } from './run_data.ts';

export type EvoCond =
  | { t: 'hp' | 'atk' | 'def' | 'spd'; q: number }   // stat >= q at the current Link / bonus / grade, stage 4 [C]
  | { t: 'link'; q: number }                         // Link % >= q [C]
  | { t: 'kingdom'; q: number[] }                    // kingdom id (Kuni index) equals one of q [C, adapted: see kingdomOf]
  | { t: 'gender'; q: number }                       // warlord female bit == q [C]
  | { t: 'item'; q: number }                         // holds Item q; consumed on success; only when items are allowed [C]
  | { t: 'offer' };                                  // JoinOffer flag; only when items are allowed [C, adapted: unit.offer]
export interface EvoTarget { to: number; conds: EvoCond[] }
export interface PendingEvo { uid: number; from: number; to: number; /** human-readable conditions that held */ why: string[] }
export interface EvoCtx { data: RunData; stage: number; /** between battles (items and JoinOffer allowed) vs right after a battle (neither) [C] */ allowItemOffer?: boolean; items?: Record<string, number> }

/** Kuni ids of the four Eevee kingdoms (Kuni.json): kingdom 4, kingdom 5, kingdom 10, kingdom 15. */
export const EEVEE_KINGDOMS = [10, 15, 4, 5];
/** [G] The run has no kingdom map (the ROM uses the warlord instance's kingdom, word 0 bits 12..16): a unit's kingdom is the region theme of the stage,
 * Cycling kingdom 10, kingdom 15, kingdom 4, kingdom 5 over the 13 stages, so an Eevee at Link >= 70 (Espeon / Umbreon) or the right stat (Leafeon / Glaceon) evolves into the form of the region it is in. */
export const kingdomOf = (stage: number): number => EEVEE_KINGDOMS[((stage % 4) + 4) % 4];

const NO_STAGES: StageTables = { normal: [], doubled: [] };
/** Stat of the current form at the unit's Link, bonus and grade, stage 4. */
export function evoStat(data: RunData, u: { species: number; link: number; grade: number; bonus: number[] }, kind: 'hp' | 'atk' | 'def' | 'spd'): number {
  const sp = data.species[u.species], k = { hp: 0, atk: 1, def: 2, spd: 3 }[kind];
  const i = { link: u.link, base: sp[kind], bonus: u.bonus[k] ?? 0, grade: u.grade ?? DEFAULT_GRADE };
  return kind === 'hp' ? hpStat(i) : battleStat(kind, i, NO_STAGES);
}
const NAMES = { hp: 'HP', atk: 'Atk', def: 'Def', spd: 'Spd' };
function condOk(c: EvoCond, u: RunUnit_, ctx: EvoCtx): string | null {
  const d = ctx.data;
  switch (c.t) {
    case 'hp': case 'atk': case 'def': case 'spd': return evoStat(d, u, c.t) >= c.q ? `${NAMES[c.t]} >= ${c.q}` : null;
    case 'link': return u.link >= c.q ? `Link >= ${c.q}%` : null;
    case 'kingdom': return c.q.includes(kingdomOf(ctx.stage)) ? 'kingdom' : null;
    case 'gender': { const w = u.warlord >= 0 ? d.warlords[u.warlord] : undefined; return w && (w.female ? 1 : 0) === c.q ? (c.q ? 'female warlord' : 'male warlord') : null; }
    case 'item': return ctx.allowItemOffer && u.item === c.q ? `holds ${d.items[c.q]?.name ?? c.q}` : null;
    case 'offer': return ctx.allowItemOffer && u.offer ? 'join offer' : null;
  }
}
/** Candidate order [C]: key = count - index, +1000 if it has a Kingdom condition, +2000 if an Item condition; highest first (sort direction L). */
export function evoCandidates(data: RunData, species: number): EvoTarget[] {
  const ts = data.species[species]?.evo ?? [];
  const key = (t: EvoTarget, i: number) => ts.length - i + (t.conds.some(c => c.t === 'kingdom') ? 1000 : 0) + (t.conds.some(c => c.t === 'item') ? 2000 : 0);
  return ts.map((t, i) => ({ t, k: key(t, i) })).sort((a, b) => b.k - a.k).map(x => x.t);
}
/** The evolution of a unit now, or null. Pure. */
export function evolutionOf(u: RunUnit_, ctx: EvoCtx): { to: number; why: string[]; item: number | null } | null {
  for (const t of evoCandidates(ctx.data, u.species)) {
    const why: string[] = []; let ok = true;
    for (const c of t.conds) { const r = condOk(c, u, ctx); if (r) why.push(r); else { ok = false; break; } }
    if (ok && t.conds.length) return { to: t.to, why, item: (t.conds.find(c => c.t === 'item') as { q: number } | undefined)?.q ?? null };
  }
  return null;
}
/** The stones / items an evolution of this unit could still need (for UIs and the simulation): item conditions of its targets. */
export const evoItemsWanted = (data: RunData, species: number): number[] =>
  (data.species[species]?.evo ?? []).flatMap(t => t.conds.filter(c => c.t === 'item').map(c => (c as { q: number }).q));

// ---------------------------------------------------------------- LEVEL RULES evolution (design choice, NOT ROM)
// With Rules.levels the ROM conditions above (stat at Link, Kingdom, JoinOffer) are replaced by data/design/evolutions.json rows: level, happiness, stone, cable, item, ...
// Evolution is checked at battle END only (mainline). Level and happiness fire by themselves; stone / cable / item are used from the bag (itemEvolutionsFor).
import type { LevelProgress } from './xp.ts';
import type { Rng } from './rng.ts';

/** One row of `evolutions.json`; `from` / `to` are dex numbers. Rows sharing a `group` are one random reroll (chance each), e.g. Espeon / Umbreon 0.5 / 0.5. */
export interface LevelEvoRule { from: number; to: number; kind: 'level' | 'happiness' | 'stone' | 'cable' | 'item' | 'gender_stone'; level?: number; /** NON-level rows: the level from which an enemy may field the evolved form (data/design/evolution_enemy_levels.json) */ enemy_level?: number; item?: string | number; gender?: 'male' | 'female'; group?: string; chance?: number }
export const parseEvolutionRules = (json: unknown): LevelEvoRule[] => {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  if (!Array.isArray(rows)) throw new Error('evolutions: expected an array of rows');
  return (rows as any[]).map((r) => { if (typeof r?.from !== 'number' || typeof r?.to !== 'number' || typeof r?.kind !== 'string') throw new Error('evolutions: bad row'); return { ...r } as LevelEvoRule; });
};
export interface LevelEvoEvent { uid?: number; from: number; to: number; kind: LevelEvoRule['kind'] }
export interface LevelEvoCtx {
  /** The unit levelled up during this battle (happiness evolutions fire at the end of the battle in which it levelled up, 6.2.1). */
  levelledUp: boolean;
  /** The unit was alive at the end (a fainted unit does not evolve). Default true. */
  alive?: boolean;
  /** Needed only for rerolls (rows with `group`). */
  rng?: Rng;
  /** Happiness threshold (LevelsConfig.happinessEvolve, default 150) */
  happinessAt?: number;
  gender?: 'male' | 'female';
}
const rollOf = (rng: Rng | undefined): number => (rng ? rng.u32() / 4294967296 : 0);

/** Evolutions that fire BY THEMSELVES at the end of a battle: `level` rows (level >= threshold) and `happiness` rows (happiness >= threshold and levelledUp). A group is rolled once
 * (cumulative chances); the first single row of the unit wins otherwise (at most one evolution per unit per check, as the ROM rule). `dexOf` maps the unit's species index to its dex. */
export function evolutionsAtBattleEnd(u: LevelProgress, dex: number, rules: ReadonlyArray<LevelEvoRule>, ctx: LevelEvoCtx): LevelEvoEvent | null {
  if (ctx.alive === false) return null;
  const mine = rules.filter((r) => r.from === dex);
  const ready = mine.filter((r) =>
    (r.kind === 'level' && r.level !== undefined && u.level >= r.level) ||
    (r.kind === 'happiness' && ctx.levelledUp && (u.happiness ?? 70) >= (ctx.happinessAt ?? 150)));
  if (!ready.length) return null;
  const grouped = ready.filter((r) => r.group !== undefined);
  const single = ready.find((r) => r.group === undefined);
  if (single) return { from: dex, to: single.to, kind: single.kind };
  const g = grouped[0].group;
  const members = grouped.filter((r) => r.group === g);
  let x = rollOf(ctx.rng), acc = 0;
  for (const r of members) { acc += r.chance ?? 1 / members.length; if (x < acc) return { from: dex, to: r.to, kind: r.kind }; }
  const last = members[members.length - 1];
  return { from: dex, to: last.to, kind: last.kind };
}

/** Evolutions a unit can take NOW by using `item` from the bag (stone / cable / item / gender_stone rows). `cable` rows need the item 'link-cable'; `item` rows (Gen V trade-with-item) need ONLY that item (design choice 2026-11-22). */
export function itemEvolutionsFor(dex: number, rules: ReadonlyArray<LevelEvoRule>, has: ReadonlyArray<string | number>, gender?: 'male' | 'female'): LevelEvoEvent[] {
  const out: LevelEvoEvent[] = [];
  for (const r of rules) {
    if (r.from !== dex) continue;
    const ok = r.kind === 'cable' ? has.includes('link-cable')
      : r.kind === 'stone' || r.kind === 'item' ? r.item !== undefined && has.includes(r.item)
      : r.kind === 'gender_stone' ? r.item !== undefined && has.includes(r.item) && (r.gender === undefined || r.gender === gender) : false;
    if (ok) out.push({ from: dex, to: r.to, kind: r.kind });
  }
  return out;
}

/** Apply an evolution: the unit becomes `toIndex` (stats follow from level + base, nothing else changes; known moves stay). Happiness is kept. */
export function applyLevelEvolution(u: LevelProgress, toIndex: number): void { u.species = toIndex; }
