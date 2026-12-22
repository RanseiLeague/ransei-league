// Single-player run engine, part 1: the data a run reads (species / warriors / items), the starter and warrior pick, strength helpers.
// No game data lives here. A RunData is built at run time from the player's local decoded pack (runDataFrom) or from invented fixtures in tests.
// Labels: [G] = design value, not ROM.
import { speciesStrength, linkFromPoints, linkThreshold, postBattleLinkPoints } from './stats.ts';
import { typeEffectiveness } from './damage.ts';
import type { GameData } from './data.ts';
import { randInt, sfc32, streamOf } from './rng.ts';
import type { Rng } from './rng.ts';
import { GROWTH, enemyTargetOf } from './growth.ts';
import type { EvoCond, EvoTarget } from './evolution.ts';
import { GEN5_BABY_DEX } from './babies.ts';
import type { RunLevelsData } from './run_levels.ts';
import { resolveLevelsConfig } from './levels.ts';
import { initialMoves } from './xp.ts';
import type { RouteRules } from './route_rules.ts';
import type { LeadersData } from './leaders.ts';
import type { TutorData } from './tutor.ts';

/** Mutable unit fields the evolution rules read. */
export interface RunUnit_ { species: number; warlord: number; link: number; grade: number; bonus: number[]; /** held item (Item.dat index), absent / -1 = none */ item?: number; /** JoinOffer-adapted flag [G] */ offer?: boolean; /** LEVEL RULES (Rules.levels, xp.ts), all optional: level 1..100, total xp, 4 move slots (null = empty), unresolved move prompts, happiness 0..255. Absent = ROM-rules unit. */ level?: number; xp?: number; moves?: (number | string | null)[]; pendingMoves?: { move: number | string; lv: number }[]; happiness?: number }

export interface RunSpecies {
  id: number; name: string; hp: number; atk: number; def: number; spd: number; types: number[];
  /** Pokemon.dat catch_rate (0x0b): the weight of a wild pick. */
  catchRate: number; legend: boolean;
  /** Power of the species' own move (Pokemon.move -> Waza.power); absent in fixtures without Waza. Used by the starter filter. */
  movePower?: number;
  /** The species' own Conquest move id (Pokemon.move), slot 0 of a levels unit (xp.ts initialMoves). Optional. */
  move?: number;
  /** Gen V baby Pokemon (national dex in GEN5_BABY_DEX; PokeAPI is_baby facts): never offered as a STARTER (design choice, not ROM), still wild / recruit / evolution. Absent in fixtures = false. */
  baby?: boolean;
  /** Evolution targets (Pokemon.dat evolution table). */
  evolvesTo: number[];
  /** Evolution targets with their ROM conditions, table order; absent in fixtures without conditions. */
  evo?: EvoTarget[];
  /** Lowest strength at which this species plausibly exists (0 = base form); see runDataFrom. Absent in hand-built fixtures = 0. */
  minStrength?: number;
  /** False = dummy record. */
  valid: boolean;
}
export interface RunWarlord {
  id: number; name: string; female?: boolean; group: number; rank: number; types: number[]; capacity: number; skill: number;
  /** Record of the next rank (rank II), -1 = none. */
  nextRank: number;
  /** Link cap of the warlord x species pair (BaseBushou max_sync), 100 = perfect. Indexed by species id. */
  maxSync: number[];
}
export interface RunItem { id: number; name: string; /** buy price in gold (Item.price * 100) */ buy: number; purchase: boolean; valid: boolean; effect: number }
export interface RunData { species: RunSpecies[]; warlords: RunWarlord[]; items: RunItem[];
  /** Type effectiveness in percent (100 neutral) of one attacking type on a defender's types (core damage.ts typeEffectiveness with the ROM chart). Optional: without it the rival's type-based starter choice sees every matchup as neutral (random). */
  typeEff?: (atkType: number, defTypes: number[]) => number;
  /** LEVEL RULES (RunState.levels, run_levels.ts): design species, learnsets, evolution rules. Required by a levels run, ignored otherwise. */
  levels?: RunLevelsData;
  /** LEVEL RULES: warrior record id -> passive id (passives.ts parseWarriorPassives of data/design/warrior_passives.json). Absent = no passives. */
  passives?: Record<number, string>;
  /** ITEM RULES (store.ts parseItemRules of data/design/items.json): ids (ROM item index, design string id, TM id 'tm70') switched off: never in a shop, reward or event. Absent = all enabled. */
  disabledItems?: ReadonlySet<number | string>;
  /** ROUTE RULES (route_rules.ts parseRouteRules of data/design/route_rules.json): how the route map is built. Absent = DEFAULT_ROUTE_RULES (the previous hard-coded rules). */
  routeRules?: RouteRules;
  /** TYPE LEADERS (leaders.ts parseLeaders of data/design/leaders.json): one leader per type, 8 Gym + 4 Elite types drawn per run seed. Absent = the old fixed lineup (LEGACY_LEADER_IDS). Levels runs only. */
  leaders?: LeadersData;
  /** MOVE TUTORS / RELEARNER (tutor.ts parseTutorData of the pack's design/tutor_pools.json). Absent = tutor nodes offer nothing and the relearner uses the default price. */
  tutor?: TutorData }

/** DESIGN CHOICE (user 2026-11-28 "do prices ... based on gen 5"): Gen V Poke Mart prices (gold) of ROM items whose ROM price differs; matched by ROM item name. Levels runs only (labs/singleplayer loadLevelsData). Source: Serebii / GamesRadar Gen V shop lists. */
export const GENV_PRICES: Readonly<Record<string, number>> = { Awakening: 250, 'Burn Heal': 250, 'Ice Heal': 250 };
/** Apply GENV_PRICES to the run items in place (a ROM item without a Gen V entry keeps its ROM price). */
export function applyGenVPrices(items: RunItem[]): void { for (const i of items) { const p = GENV_PRICES[i.name]; if (p !== undefined && i.buy > 0) i.buy = p; } }

/** Decoded JSON rows (_out/data/decoded: Pokemon.json, Warlord.json, Item.json) + the evolution table bytes (Pokemon.dat 0x25C4..). */
export interface RunTables {
  Pokemon: { index: number; name: string; hp: number; atk: number; def: number; spd: number; type_ids: number[]; catch_rate: number; flag_legend: number; evo_info: number; dummy?: boolean;
    /** Evolution condition fields of the species as a TARGET: types (unk_c10, unk_c14) and quantities (evo_link, evo_b | evo_type, move2) */
    unk_c10?: number; unk_c14?: number; evo_link?: number; evo_b?: number; evo_type?: number; move2?: number }[];
  Warlord: { index: number; name: string; female?: boolean; group: number; rank: number; type_ids: number[]; capacity: number; saihai: number | null; next_rank: number | null; max_sync: number[] }[];
  Item: { index: number; name: string; price: number; purchase?: number; price_gold?: number; cat_c?: number }[];
  /** Optional Waza.json rows (index, power): enables the starter attack filter. */
  Waza?: { index: number; power: number }[];
}
const NO_EVO = 0x2bc578;
/** Conditions of an evolved form: type 0..3 HP / Atk / Def / Spd, 4 Link, 5 Kingdom, 6 Gender, 7 Item, 8 JoinOffer, 9 none. */
function evoConds(p: RunTables['Pokemon'][number] | undefined): EvoCond[] {
  if (!p) return [];
  const one = (t: number | undefined, a = 0, b = 0): EvoCond | null => t === undefined ? null :
    t <= 3 ? { t: (['hp', 'atk', 'def', 'spd'] as const)[t], q: a } : t === 4 ? { t: 'link', q: a } : t === 5 ? { t: 'kingdom', q: [a, b].filter(x => x < 17) }
    : t === 6 ? { t: 'gender', q: a } : t === 7 ? { t: 'item', q: a } : t === 8 ? { t: 'offer' } : null;
  return [one(p.unk_c10, p.evo_link, p.evo_b), one(p.unk_c14, p.evo_type, p.move2)].filter((c): c is EvoCond => !!c);
}
export function runDataFrom(t: RunTables, evoTable: ArrayLike<number>): RunData {
  const species: RunSpecies[] = t.Pokemon.slice(0, 200).map((p, i) => {
    let evolvesTo: number[] = [];
    if (p.evo_info !== NO_EVO) {
      const mn = p.evo_info & 0x7ff, mx = (p.evo_info >> 11) & 0x7ff;
      if (mn < evoTable.length && mn <= mx) evolvesTo = Array.from({ length: mx - mn + 1 }, (_, k) => evoTable[mn + k]).filter(x => x < 200);
    }
    const evo = evolvesTo.map(to => ({ to, conds: evoConds(t.Pokemon[to]) }));
    const dex = (p as { dex?: number }).dex;
    return { id: i, name: p.name, hp: p.hp, atk: p.atk, def: p.def, spd: p.spd, types: p.type_ids, catchRate: p.catch_rate, legend: !!p.flag_legend, evolvesTo, evo, valid: !p.dummy,
      ...(dex !== undefined && GEN5_BABY_DEX.includes(dex) ? { baby: true } : {}),
      ...((p as { move?: number }).move !== undefined ? { move: (p as { move?: number }).move } : {}),
      ...(t.Waza && (p as { move?: number }).move !== undefined ? { movePower: t.Waza[(p as { move?: number }).move!]?.power ?? 0 } : {}) };
  });
  const warlords: RunWarlord[] = t.Warlord.map(w => ({ id: w.index, name: w.name, female: !!w.female, group: w.group, rank: w.rank, types: w.type_ids, capacity: w.capacity,
    skill: w.saihai ?? -1, nextRank: w.next_rank ?? -1, maxSync: w.max_sync }));
  const items: RunItem[] = t.Item.map(i => ({ id: i.index, name: i.name, buy: i.price_gold ?? i.price * 100, purchase: !!i.purchase, valid: i.price !== 0x1ff, effect: i.cat_c ?? 0 }));
  minStrengths(species);
  return { species, warlords, items };
}
/** MinStrength: base species 0; an evolved species = max(pre-evo minStrength, pre-evo strength at the Link its condition needs: the Link % of a Link condition, else DEFAULT_LINK for stat / item / kingdom / join-offer conditions [guessed: needs reverse engineering of the stat thresholds]); the lowest over its pre-evolutions. */
function minStrengths(species: RunSpecies[]): void {
  const pre = new Map<number, { from: RunSpecies; link: number }[]>();
  for (const s of species) for (const e of s.evo ?? []) {
    const l = e.conds.find(c => c.t === 'link') as { q: number } | undefined;
    (pre.get(e.to) ?? pre.set(e.to, []).get(e.to)!).push({ from: s, link: l ? Math.max(LINK_MIN, Math.min(LINK_MAX, l.q)) : DEFAULT_LINK });
  }
  const min = new Map<number, number>(species.map(s => [s.id, pre.has(s.id) ? Infinity : 0]));
  for (let it = 0; it < 8; it++) for (const [to, ps] of pre) for (const { from, link } of ps) {
    const m = min.get(from.id)!; if (m === Infinity) continue;
    const v = Math.max(m, strengthAt(from, link)); if (v < min.get(to)!) min.set(to, v);
  }
  for (const s of species) { const m = min.get(s.id)!; s.minStrength = m === Infinity ? 0 : m; }   // cycles / unreachable: no restriction
}

// ---------------------------------------------------------------- RNG helpers (sfc32 streams, state is a plain number[] in the run)
export const streamFrom = (seed: number): { st: number[]; rng: Rng } => { const st = sfc32.init(seed >>> 0); return { st, rng: streamOf(sfc32, st) }; };
/** A derived sub-seed: pure mix of (a, b) (32-bit). */
export function mixSeed(a: number, b: number): number {
  let h = (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return h >>> 0;
}
export function shuffle<T>(rng: Rng, a: T[]): T[] { const o = [...a]; for (let i = o.length - 1; i > 0; i--) { const j = randInt(rng, i + 1); [o[i], o[j]] = [o[j], o[i]]; } return o; }

// ---------------------------------------------------------------- strength
export const BONUS = Object.freeze([15, 15, 15, 15]) as readonly number[];   // Skirmish default bonuses (labs/skirmish/armies.js SKIRMISH_DEFAULTS)
export const DEFAULT_LINK = 70;                                                // EVENT_JOIN_LINK
export const LINK_MIN = 30, LINK_MAX = 100;
export const strengthAt = (sp: RunSpecies, link: number, bonus: readonly number[] = BONUS): number => speciesStrength(sp, link, bonus);
/** The Link in [lo, hi] whose strength is closest to `target` (ties: lower). Strength is monotonic in Link. */
export function linkForStrength(sp: RunSpecies, target: number, lo = LINK_MIN, hi = LINK_MAX, bonus: readonly number[] = BONUS): number {
  let best = lo, bd = Infinity;
  for (let l = lo; l <= hi; l++) { const d = Math.abs(strengthAt(sp, l, bonus) - target); if (d < bd) { bd = d; best = l; } }
  return best;
}

// ---------------------------------------------------------------- starters
/** Margin of the starter triple (max - min of the three starting strengths). */
export const STARTER_MARGIN = 15;

/** First stages of 3-stage lines (no pre-evolution, an evolution that evolves again). Ralts (2 finals) counts once. */
/** Minimum power of the starter's own move (GROWTH.start.minPower). Baby species (`RunSpecies.baby`) are excluded from the starter draw by `starterCandidates`. A species whose move is weaker (Abra: Teleport, power 0) is never a STARTER; still eligible as a wild pick / recruit. Species without move data are not filtered. */
export const hasStarterAttack = (s: RunSpecies): boolean => s.movePower === undefined || s.movePower >= GROWTH.start.minPower;
/** Levels data with a move-damage table: the species' kit at the start level (the same Gen V level-up kit `initialMoves` gives it) must hold at least one damaging move (Ralts starts with Growl only: never a starter). Without the table (or an empty one) it THROWS: the filter must never be silently off. */
function knowsAttackAtStart(d: RunData, s: RunSpecies): boolean {
  const rl = d.levels; if (!rl) return true;   // ROM-rules reference run (flag off)
  if (!rl.damagingMoves || rl.damagingMoves.size === 0) throw new Error('levels data needs damagingMoves (parseDamagingMoves(_out/design/moves.json)): the starter pool cannot exclude attack-less species without it');
  const dex = rl.design[s.id]?.dex, ls = dex === undefined ? undefined : rl.learnsets[dex], lv = resolveLevelsConfig(rl.cfg).startLevel;
  return initialMoves(null, ls, lv).some(m => m !== null && rl.damagingMoves!.has(m));
}
export function starterCandidates(d: RunData): number[] {
  const hasPre = new Set<number>(); for (const s of d.species) for (const t of s.evolvesTo) hasPre.add(t);
  return d.species.filter(s => s.valid && !s.legend && !s.baby && !hasPre.has(s.id) && hasStarterAttack(s) && knowsAttackAtStart(d, s) && s.evolvesTo.some(m => (d.species[m]?.evolvesTo.length ?? 0) > 0)).map(s => s.id);
}
/** Starting strength target of every starter: GROWTH.start.frac of the first Gym's enemy target (docs 'Progression model'). */
export const starterTarget = (): number => Math.round(enemyTargetOf(GROWTH, 0) * GROWTH.start.frac);
/** Starting Link by logic, never the pair max: the Link whose strength is nearest the starting target (floor GROWTH.start.minLink). This balances every species, Ralts / Pichu / Rhyhorn included. */
export function starterLink(d: RunData, species: number): number {
  return linkForStrength(d.species[species], starterTarget(), GROWTH.start.minLink, LINK_MAX);
}
export const starterStrength = (d: RunData, species: number): number => strengthAt(d.species[species], starterLink(d, species));

/** All type-disjoint triples of candidates within `margin` (starting strengths, adjusted Links). */
export function starterTriples(d: RunData, margin = STARTER_MARGIN): [number, number, number][] {
  const c = starterCandidates(d), out: [number, number, number][] = [];
  const st = new Map(c.map(i => [i, starterStrength(d, i)])), ty = new Map(c.map(i => [i, new Set(d.species[i].types)]));
  const disjoint = (a: number, b: number) => ![...ty.get(a)!].some(t => ty.get(b)!.has(t));
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
    if (!disjoint(c[i], c[j])) continue;
    for (let k = j + 1; k < c.length; k++) {
      if (!disjoint(c[i], c[k]) || !disjoint(c[j], c[k])) continue;
      const v = [st.get(c[i])!, st.get(c[j])!, st.get(c[k])!];
      if (Math.max(...v) - Math.min(...v) <= margin) out.push([c[i], c[j], c[k]]);
    }
  }
  return out;
}
/** Fairness weights of the triples [G]: iterative proportional fitting until every candidate species in some triple is offered with (nearly) the same probability.
 * A uniform draw over triples favours species that sit in many triples (a species in 70 triples vs one in 3); weights equalise that. Pure, cached per data object. */
const weightCache = new WeakMap<object, Map<number, { triples: [number, number, number][]; w: number[] }>>();
export function starterWeights(d: RunData, margin = STARTER_MARGIN, iterations = 400): { triples: [number, number, number][]; w: number[] } {
  let m = weightCache.get(d); if (!m) weightCache.set(d, m = new Map());
  const hit = m.get(margin); if (hit) return hit;
  const triples = starterTriples(d, margin), w = triples.map(() => 1), sp = [...new Set(triples.flat())];
  for (let it = 0; it < iterations; it++) {
    const mass = new Map<number, number>(sp.map(x => [x, 0])), tot = w.reduce((a, b) => a + b, 0);
    triples.forEach((t, i) => t.forEach(x => mass.set(x, mass.get(x)! + w[i] / tot)));
    const goal = 3 / sp.length;                                       // each species is in 1 of 3 slots: equal share = 3 / number of species
    triples.forEach((t, i) => { w[i] *= Math.pow(t.reduce((a, x) => a + goal / mass.get(x)!, 0) / 3, 0.7); });
  }
  const r = { triples, w }; m.set(margin, r); return r;
}
/** STARTER COVERAGE (design choice, not ROM): the types of the damaging moves a starter knows at the start level (initialMoves, the same kit it is created with). Undefined without move types. */
function startMoveTypes(d: RunData, id: number): number[] | undefined {
  const rl = d.levels; if (!rl?.moveTypes) return undefined;
  const dex = rl.design[id]?.dex, ls = dex === undefined ? undefined : rl.learnsets[dex];
  return [...new Set(initialMoves(null, ls, resolveLevelsConfig(rl.cfg).startLevel).flatMap(m => { const t = m === null ? undefined : rl.moveTypes!.get(m); return t === undefined ? [] : [t]; }))];
}
/** Ordered starter pairs (picked P, enemy E) of `triple` where P has NO damaging start move that is not immune against E's types (typeEff 0): the soft-lock cases. The rival always fields one of the other two starters,
 * So a triple is safe for every pick when this is empty. Without RunData.typeEff / levels move types the check cannot run and returns []. */
export function starterCoverageGaps(d: RunData, triple: readonly number[]): [number, number][] {
  const eff = d.typeEff; if (!eff) return [];
  const mt = triple.map(id => startMoveTypes(d, id)); if (mt.some(m => !m)) return [];
  const out: [number, number][] = [];
  triple.forEach((p, i) => triple.forEach((e, j) => { if (i !== j && !mt[i]!.some(t => eff(t, d.species[e].types) > 0)) out.push([p, e]); }));
  return out;
}
/** Seeded draw over the valid triples with the fairness weights. `recent` (optional run history, e.g. the species offered in the last N runs, repeats allowed) lowers a triple's weight
 * By `recentPenalty` per earlier appearance of each of its species, so the player sees different starters run after run; a species is never forbidden. */
export function drawStarterTriple(d: RunData, rng: Rng, margin = STARTER_MARGIN, recent: readonly number[] = [], recentPenalty = 0.25): [number, number, number] {
  const { triples, w } = starterWeights(d, margin);
  if (!triples.length) throw new Error('no valid starter triple');
  const seen = new Map<number, number>(); for (const x of recent) seen.set(x, (seen.get(x) ?? 0) + 1);
  const gaps = triples.map(t => starterCoverageGaps(d, t).length), ok = Math.min(...gaps);   // STARTER COVERAGE: only triples with no gap (no pick can be walled by an offered starter); if none is clean, the fewest gaps
  const ww = triples.map((t, i) => gaps[i] === ok ? w[i] * Math.pow(recentPenalty, t.reduce((a, x) => a + (seen.get(x) ?? 0), 0)) : 0);
  let r = (randInt(rng, 1 << 24) / (1 << 24)) * ww.reduce((a, b) => a + b, 0), k = 0;
  const last = ww.findLastIndex(x => x > 0);
  while (k < last && r >= ww[k]) r -= ww[k++];
  return triples[k];
}

// ---------------------------------------------------------------- warriors
/** Rank-1, non-Player (group > 1) warlord records that can link `species` (maxSync > 0). ids >= 242 are Merchant / Captain / Mob extras. */
export function warriorPool(d: RunData, species: number, exclude?: ReadonlySet<number>): RunWarlord[] {
  return d.warlords.filter(w => w.rank === 1 && w.group > 1 && w.id < 242 && (w.maxSync[species] ?? 0) > 0 && !exclude?.has(w.id));
}
/** Warrior offer config [G]. 'preferred' = type-matching warriors first, then the rest; 'required' = matches only (falls back to all only when the species has no matching warrior at all). */
export const WARRIOR_OFFER: { typeMatch: 'preferred' | 'required' } = { typeMatch: 'preferred' };
/** A warlord's speciality type (31 = none) is one of the species' types. */
export function warriorMatches(d: RunData, w: RunWarlord, species: number): boolean { return w.types.some(t => t !== 31 && d.species[species].types.includes(t)); }
/** Take `n` from `pool` by whole Link-value groups from the top (every perfect 100 is a candidate), ties shuffled. */
function bestLinks(pool: RunWarlord[], species: number, rng: Rng, n: number): RunWarlord[] {
  const vals = [...new Set(pool.map(w => w.maxSync[species]))].sort((a, b) => b - a), out: RunWarlord[] = [];
  for (const v of vals) { out.push(...shuffle(rng, pool.filter(w => w.maxSync[species] === v)).slice(0, n - out.length)); if (out.length >= n) break; }
  return out;
}
/** `n` (3) rank-1 warriors: type-matching ones first (best Link down, ties random), then non-matching best Link; 'required' mode drops the non-matching unless none match. */
export function warriorOptions(d: RunData, species: number, rng: Rng, n = 3, mode: 'preferred' | 'required' = WARRIOR_OFFER.typeMatch, exclude?: ReadonlySet<number>): RunWarlord[] {
  const pool = warriorPool(d, species, exclude), hit = pool.filter(w => warriorMatches(d, w, species)), rest = pool.filter(w => !warriorMatches(d, w, species));
  const out = bestLinks(hit, species, rng, n);
  if (out.length < n && (mode === 'preferred' || hit.length === 0)) out.push(...bestLinks(rest, species, rng, n - out.length));
  return out;
}

/** LEVEL RULES offer: `n` rank-1 warriors from the WHOLE pool (no Link / Specialty / species filter), seeded, never one in `exclude`, preferring records that have a skill and
 * Three different skills. Used by the run-start pick and the Warrior camp event. */
export function freeWarriorOffer(d: RunData, rng: Rng, n = 3, exclude?: ReadonlySet<number>): RunWarlord[] {
  const all = d.warlords.filter(w => w.rank === 1 && w.group > 1 && w.id < 242 && !exclude?.has(w.id));
  const withSkill = all.filter(w => w.skill >= 0), pool = shuffle(rng, withSkill.length >= n ? withSkill : all);
  const out: RunWarlord[] = [], skills = new Set<number>();
  for (const w of pool) if (out.length < n && !skills.has(w.skill)) { out.push(w); skills.add(w.skill); }
  for (const w of pool) if (out.length < n && !out.includes(w)) out.push(w);
  if (!out.length) throw new Error('no warrior left to offer');
  return out;
}

// ---------------------------------------------------------------- link growth
/** Link after `gain` more Link points-steps: the ROM clamp (postBattleLinkPoints) with the pair's cap. The amount of the gain is a design value [G]. */
export function growLink(link: number, gain: number, cap: number): number {
  const pts = postBattleLinkPoints(linkThreshold(Math.min(100, Math.max(0, link + gain))), cap);
  return Math.max(link > cap ? cap : link, linkFromPoints(pts));
}

/** PAIR RULE [G]: the warriors offered for a new pair of `species`: the type-match offer (warriorOptions) minus every warrior already used by a pair of the run (`used`: player army + rival).
 * Fewer than `n` best ones left -> filled with the next best; never fewer than 1 (throws only if the whole pool is used, which a 6 + 6 pair run never reaches). */
export function offerWarriors(d: RunData, species: number, rng: Rng, used: ReadonlySet<number>, n = 3): RunWarlord[] {
  const out = warriorOptions(d, species, rng, n, 'preferred', used);
  if (!out.length) throw new Error('no warrior left to offer for species ' + species);
  return out;
}

/** RunData.typeEff from the decoded rules.json type chart (`rules.typeChart`: n, code[][], dualCombine[][], codeMult[]); same maths as the battle core's typeEffectiveness. */
export function typeEffFromRules(rc: { n: number; code: number[][]; dualCombine: number[][]; codeMult: number[] }): (atk: number, def: number[]) => number {
  const g = { typeChart: { n: rc.n, code: ([] as number[]).concat(...rc.code), dualCombine: ([] as number[]).concat(...rc.dualCombine), codeMult: rc.codeMult.slice() } } as unknown as GameData;
  return (atk, def) => typeEffectiveness(g, atk, def);
}
