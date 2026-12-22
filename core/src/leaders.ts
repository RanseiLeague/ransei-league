// TYPE LEADERS (design choice, not ROM; user decision 2026-11-23): a leader for EVERY type, drawn per run. The Gyms get 8 distinct random types in random order, the Elite Four 4 more
// Distinct types (none of the Gym types) in random order, the Champion keeps a mixed team. The draw is a pure function of the run seed on its OWN stream (nothing else of a seed's map or battles moves).
// Roster data: data/design/leaders.json -> RunData.leaders. Without it the engine keeps the old fixed lineup (LEGACY_LEADER_IDS): tests and goldens of the old rules.
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import type { RunData, RunSpecies, RunWarlord } from './run_data.ts';
import { mixSeed, shuffle, streamFrom, warriorPool } from './run_data.ts';
import { enemyFitsLevel, levelsOf, speciesMinLevel } from './run_levels.ts';

/** Pokemon.dat type ids 0..16 in order. */
export const LEADER_TYPE_NAMES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'] as const;
export const TYPE_COUNT = 17, GYM_COUNT = 8, ELITE_COUNT = 4;
/** The fixed lineup of the old rules (Gym 1..8, Elite 1..4, Champion; rank I record ids): used when RunData has no leader roster. */
export const LEGACY_LEADER_IDS: readonly number[] = [31, 15, 13, 17, 53, 33, 19, 21, 35, 29, 25, 39, 6];
export interface LeaderDef {
  type: number; /** rank I warlord record id (Elite use its rank II record, `nextRank`) */ warlord: number;
  coverageTypes: number[]; include: number[]; exclude: number[];
  /** Per-type tuning of the difficulty (data/design/leaders.json): own team share of the type; absent = the file-wide value */
  coreShare?: number; /** factor on the whole enemy power budget of this leader, 0.5..1 */ power?: number;
  /** Which warlord record an ELITE battle of this type fights: 2 (default) = the rank II record (`nextRank`), 1 = the rank I record (data/design/leaders.json `elite_rank`) */ eliteRank?: 1 | 2;
}
export interface LeadersData { /** share of a team (at least) of the leader's type */ coreShare: number; /** the Champion's warlord record id */ champion: number; leaders: LeaderDef[] }

export function parseLeaders(json: unknown): LeadersData {
  const j = (json && typeof json === 'object' && 'rules' in json ? (json as { rules: unknown }).rules : json) as { version?: number; core_share?: number; champion?: { warlord?: number }; leaders?: any[] } | null;
  if (!j || typeof j !== 'object') throw new Error('leaders: not an object');
  if (j.version !== 1) throw new Error('leaders: unsupported version');
  const cs = j.core_share; if (typeof cs !== 'number' || !(cs >= 0.5 && cs <= 1)) throw new Error('leaders: core_share must be 0.5..1');
  const champion = j.champion?.warlord; if (!Number.isInteger(champion)) throw new Error('leaders: champion.warlord');
  if (!Array.isArray(j.leaders) || j.leaders.length !== TYPE_COUNT) throw new Error('leaders: one entry per type (17)');
  const byType: (LeaderDef | undefined)[] = [], used = new Set<number>([champion as number]);
  const tid = (n: unknown): number => { const i = LEADER_TYPE_NAMES.indexOf(n as never); if (i < 0) throw new Error('leaders: unknown type ' + String(n)); return i; };
  for (const l of j.leaders) {
    const type = tid(l.type); if (byType[type]) throw new Error('leaders: type listed twice: ' + l.type);
    if (!Number.isInteger(l.warlord) || used.has(l.warlord)) throw new Error('leaders: a warlord leads one type only (' + l.warlord + ')');
    used.add(l.warlord);
    if (!Array.isArray(l.coverage_types) || l.coverage_types.length < 2) throw new Error('leaders: coverage_types of ' + l.type);
    const coverageTypes = l.coverage_types.map(tid); if (coverageTypes.includes(type)) throw new Error('leaders: coverage_types of ' + l.type + ' holds the type itself');
    const def: LeaderDef = { type, warlord: l.warlord, coverageTypes, include: l.include ?? [], exclude: l.exclude ?? [] };
    if (l.core_share !== undefined) { if (typeof l.core_share !== 'number' || !(l.core_share >= 0.5 && l.core_share <= 1)) throw new Error('leaders: core_share of ' + l.type + ' must be 0.5..1'); def.coreShare = l.core_share; }
    if (l.power !== undefined) { if (typeof l.power !== 'number' || !(l.power >= 0.5 && l.power <= 1)) throw new Error('leaders: power of ' + l.type + ' must be 0.5..1'); def.power = l.power; }
    if (l.elite_rank !== undefined) { if (l.elite_rank !== 1 && l.elite_rank !== 2) throw new Error('leaders: elite_rank of ' + l.type + ' must be 1 or 2'); def.eliteRank = l.elite_rank; }
    byType[type] = def;
  }
  return { coreShare: cs, champion: champion as number, leaders: byType as LeaderDef[] };
}

// ---------------------------------------------------------------- the draw
/** Own random stream of the leader draw (never shared with the route map, battles or rewards). */
const DRAW_STREAM = 0x1ead3e5;
/** Dragon (type 14) is reserved for the League / Champion (design choice, user 2026-11-29): a Gym or Elite leader is never Dragon. */
export const DRAGON_TYPE = 14;
/** The types of the run's bosses: `gym[0..7]` = Gym 1..8, `elite[0..3]` = Elite 1..4; 12 distinct types out of the 16 non-Dragon types (a pure function of the seed; the route of the world map never enters it).
 * The shuffle is the same shuffle of all 17 types as before with Dragon removed afterwards, so a seed whose first 12 types held no Dragon draws exactly what it drew before. */
export function drawLeaderTypes(seed: number): { gym: number[]; elite: number[] } {
  const all = shuffle(streamFrom(mixSeed(seed, DRAW_STREAM)).rng, Array.from({ length: TYPE_COUNT }, (_, i) => i)).filter(t => t !== DRAGON_TYPE);
  return { gym: all.slice(0, GYM_COUNT), elite: all.slice(GYM_COUNT, GYM_COUNT + ELITE_COUNT) };
}
/** Type of the leader of an engine stage (0..7 Gyms, 8..11 Elite), null for the Champion (mixed team). */
export function stageLeaderType(seed: number, stage: number): number | null {
  const d = drawLeaderTypes(seed);
  return stage < GYM_COUNT ? d.gym[stage] ?? null : stage < GYM_COUNT + ELITE_COUNT ? d.elite[stage - GYM_COUNT] : null;
}
export interface StageLeader {
  /** The warlord record that fights (Elite: its rank II record) */ warlord: number;
  /** Leader type, null for the Champion; absent without a roster (legacy lineup: the warlord's first type) */ type: number | null; def?: LeaderDef; champion: boolean }
/** Who leads engine stage `stage` of the run `seed`: the roster's warlord of the drawn type (RunData.leaders), else the old fixed lineup. */
export function stageLeader(data: Pick<RunData, 'warlords' | 'leaders'>, seed: number, stage: number): StageLeader {
  const L = data.leaders, rankFor = (id: number, eliteRank: 1 | 2 = 2): number => { const b = data.warlords[id]; return eliteRank === 2 && stage >= GYM_COUNT && stage < GYM_COUNT + ELITE_COUNT && b && b.nextRank >= 0 ? b.nextRank : id; };
  if (!L) { const id = LEGACY_LEADER_IDS[Math.min(stage, LEGACY_LEADER_IDS.length - 1)]; return { warlord: rankFor(id), type: data.warlords[id]?.types[0] ?? null, champion: stage >= GYM_COUNT + ELITE_COUNT }; }
  if (stage >= GYM_COUNT + ELITE_COUNT) return { warlord: L.champion, type: null, champion: true };
  const type = stageLeaderType(seed, stage)!, def = L.leaders[type];
  return { warlord: rankFor(def.warlord, def.eliteRank), type, def, champion: false };
}
/** The 12 boss types of a seed with their warlords, for the Route Rules Lab and tests: [{stage, name, type, typeName, warlord}] (Champion last). */
export function leaderLineup(data: Pick<RunData, 'warlords' | 'leaders'>, seed: number): { stage: number; type: number | null; typeName: string; warlord: number; name: string }[] {
  return Array.from({ length: GYM_COUNT + ELITE_COUNT + 1 }, (_, stage) => {
    const l = stageLeader(data, seed, stage);
    return { stage, type: l.type, typeName: l.type === null ? 'Mixed' : LEADER_TYPE_NAMES[l.type], warlord: l.warlord, name: data.warlords[l.warlord]?.name ?? '?' };
  });
}

// ---------------------------------------------------------------- teams
const usable = (data: RunData, s: RunSpecies): boolean => s.valid && !s.legend && warriorPool(data, s.id).length > 0;
/** Draw `k` distinct species from `pool` for the level: the more evolved forms of the stage rule first (higher minimum level), ties and the final pick shuffled; same rule as the old bossTeam. */
function take(data: RunData, rng: Rng, pool: RunSpecies[], k: number, taken: Set<number>): RunSpecies[] {
  if (k <= 0) return [];
  const rl = levelsOf(data), fresh = pool.filter(s => !taken.has(s.id));
  const top = shuffle(rng, fresh).sort((a, b) => speciesMinLevel(rl, b.id) - speciesMinLevel(rl, a.id)).slice(0, k + 2);
  const out = shuffle(rng, top).slice(0, k); for (const s of out) taken.add(s.id); return out;
}
/** A type leader's team of `n` at the level `lv` (the typical level of the unit's budget share): at least coreShare of it of the leader's type (mono or dual), the rest coverage species; evolution stage by
 * Level (enemyFitsLevel). Position 0 is always a leader-type species (the warlord's Pokemon). Falls back to any species that fits the level when a pool runs dry, so a team always exists. */
export function leaderTeam(data: RunData, def: LeaderDef, coreShare: number, n: number, rng: Rng, lv: number): RunSpecies[] {
  const rl = levelsOf(data), fits = (s: RunSpecies): boolean => usable(data, s) && !def.exclude.includes(s.id) && enemyFitsLevel(rl, s, lv);
  const isCore = (s: RunSpecies): boolean => s.types.includes(def.type) || def.include.includes(s.id);
  const kCore = Math.min(n, Math.max(1, Math.ceil(n * coreShare - 1e-9))), taken = new Set<number>();
  const core = take(data, rng, data.species.filter(s => fits(s) && isCore(s)), kCore, taken);
  const cov = take(data, rng, data.species.filter(s => fits(s) && !isCore(s) && s.types.some(t => def.coverageTypes.includes(t))), n - core.length, taken);
  const any = take(data, rng, data.species.filter(s => fits(s)), n - core.length - cov.length, taken);
  const rest = take(data, rng, data.species.filter(s => usable(data, s) && !def.exclude.includes(s.id)), n - core.length - cov.length - any.length, taken);   // last resort: ignore the stage rule
  return [...core, ...shuffle(rng, [...cov, ...any, ...rest])];
}
/** The Champion's mixed team: n distinct types drawn at random (the leader's Dragon or Electric first), one species of each that fits the level. */
export function championTeam(data: RunData, n: number, rng: Rng, lv: number): RunSpecies[] {
  const rl = levelsOf(data), fits = (s: RunSpecies): boolean => usable(data, s) && enemyFitsLevel(rl, s, lv), taken = new Set<number>(), out: RunSpecies[] = [];
  const lead = [14, 3][randInt(rng, 2)], order = [lead, ...shuffle(rng, Array.from({ length: TYPE_COUNT }, (_, i) => i).filter(t => t !== lead))];
  for (const t of order) {
    if (out.length >= n) break;
    const one = take(data, rng, data.species.filter(s => fits(s) && s.types.includes(t)), 1, taken); out.push(...one);
  }
  if (out.length < n) out.push(...take(data, rng, data.species.filter(fits), n - out.length, taken));
  if (out.length < n) out.push(...take(data, rng, data.species.filter(s => usable(data, s)), n - out.length, taken));
  return out;
}
/** True when the species is of the leader's type (or on its include list). Moves are NOT touched: a leader's units learn from their species' own Gen V list like every other enemy (signature moves removed 2026-12-21). */
export const isLeaderCore = (def: LeaderDef, sp: Pick<RunSpecies, 'id' | 'types'>): boolean => sp.types.includes(def.type) || def.include.includes(sp.id);
export type { RunWarlord };
