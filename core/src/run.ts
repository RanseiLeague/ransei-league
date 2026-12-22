// Single-player run engine (SP-1): a deterministic, JSON-serialisable roguelite run state. No UI, no battle simulation:
// It builds battle requests (two armies of unit specs) and applies results. 
// Labels: [G] = design value (not ROM), [C] = ROM rule. All randomness comes from sfc32 streams seeded by (run seed, node seed).
import { randInt } from './rng.ts';
import { cleanNickname } from './nickname.ts';
import type { Rng } from './rng.ts';
import { GROWTH, enemyTargetOf, linkGain, statGain } from './growth.ts';
import type { GainKind, GrowthConfig } from './growth.ts';
import type { RunData, RunSpecies, RunWarlord } from './run_data.ts';
import { evolutionOf } from './evolution.ts';
import type { EvoCtx, PendingEvo } from './evolution.ts';
import { applyRivalResult, createRival, markRivalNodes, rivalBattleRequest } from './rival.ts';
import type { RivalState } from './rival.ts';
import { levelsOf, cfgOf, runGold, playerTeam, dynamicSize, enemyLevelTargets, armyLevelList, speciesMaxLevel, nodeLevel, levelEnemyCount, partyLevel, speciesMinLevel, enemyFitsLevel, freshLevelFields, recruitLevel, awardBattleXp, rollGender, START_LEVEL, offerEvolutionMovesFor } from './run_levels.ts';
import type { LevelUpSummary } from './run_levels.ts';
import { levelsStock, tmOf, itemEnabled } from './store.ts';
import { pickTutorPool } from './tutor.ts';
import type { Difficulty } from './difficulty.ts';
import { isDifficulty } from './difficulty.ts';
import { openRunEvent } from './run_events.ts';
import { gameCornerOpen, gameCornerCashOut } from './gamecorner.ts';
import type { GameCornerState } from './gamecorner.ts';
import { buildRouteGraph, defaultPath, nextOf, pathTo, trainersFought } from './route_graph.ts';
import { BONUS, DEFAULT_LINK, LINK_MAX, LINK_MIN, drawStarterTriple, growLink, linkForStrength, mixSeed, shuffle, starterLink, streamFrom, strengthAt, offerWarriors, warriorOptions, warriorPool, freeWarriorOffer } from './run_data.ts';
import { addWarrior, replaceWarrior, syncHolders, validateWarriors, warriorRoom, warriorsOf, warriorOfUnit, benchRoom, upgradeWarriorRanks } from './warriors.ts';
import type { RunWarrior, WardrobeChange } from './warriors.ts';
import { GREED_GOLD_PCT } from './skills.ts';
import { DEFAULT_ROUTE_RULES, EXTRA_KINDS as EXTRA_KINDS_RULES, addExtraRoutesFromRules, generateNodesFromRules, markCampsFromRules, markGameCornerFromRules, markRunEventsFromRules } from './route_rules.ts';
import type { RouteRules } from './route_rules.ts';
import { pickWorld } from './world_route.ts';
import { LEGACY_LEADER_IDS, stageLeader, leaderTeam, championTeam } from './leaders.ts';

// ---------------------------------------------------------------- constants
export const MAX_ARMY = 6;
/** Link of a recruit at `stage`: the Link whose strength is `frac` of the stage's trainer enemy target (never below GROWTH.recruit.minLink). */
export const recruitLink = (sp: RunSpecies, stage: number, frac: number): number =>
  linkForStrength(sp, Math.round(nodeTarget(stage, 'trainer') * frac), GROWTH.recruit.minLink, LINK_MAX);
/** Use a Link consumable (Item.cat_c 14 / 15) on a unit: Link steps from GROWTH.itemLink scaled by the stage. Returns false if the item has no Link effect. */
export function useLinkItem(run: RunState, data: RunData, item: number, uid: number): boolean {
  const steps = GROWTH.itemLink[data.items[item]?.effect ?? -1];
  if (!steps || !(run.items[item] > 0)) return false;
  const u = unitOf(run, uid), n = Math.round(steps * GROWTH.stageMult[Math.min(run.stage, GROWTH.stageMult.length - 1)]);
  u.link = growLink(u.link, n, capOf(data, u)); run.items[item]--; if (!run.items[item]) delete run.items[item];
  return true;
}
/** Stages: 0..7 = Gym 1..8, 8..11 = Elite 1..4, 12 = Champion. */
export const STAGES = 13, GYMS = 8;
export type BossKind = 'gym' | 'elite' | 'champion';
export const bossKind = (stage: number): BossKind => stage < GYMS ? 'gym' : stage < GYMS + 4 ? 'elite' : 'champion';
/** Leader warlord record ids (rank I; Elite use their rank II record). */
export const LEADER_IDS = LEGACY_LEADER_IDS;   // the old fixed lineup; with RunData.leaders the leaders are drawn per seed (leaders.ts stageLeader)
/** Enemy unit strength target of a stage (config: GROWTH.enemy). */
export const enemyTarget = (stage: number, g: GrowthConfig = GROWTH): number => enemyTargetOf(g, stage);

// ---------------------------------------------------------------- types
/** Gender of a levels-run unit (Gen V ratio, run_levels.ts rollGender); absent on units of older saves (derived by the same hash). */
export type Gender = 'male' | 'female' | 'genderless';
export interface RunUnit { uid: number; /** LEVEL RULES: stored gender; the UIs show the symbol from it */ gender?: Gender; species: number; /** warlord record id, -1 = none */ warlord: number; link: number; grade: number; bonus: number[]; /** held item (Item.dat index; the ROM's warlord item), absent = none */ item?: number; /** JoinOffer-adapted flag [G]: set after a won boss battle, cleared on evolving */ offer?: boolean; /** LEVEL RULES (Rules.levels, xp.ts), all optional: level 1..100, total xp, 4 move slots (null = empty), unresolved move prompts, happiness 0..255. Absent = ROM-rules unit. */ level?: number; xp?: number; moves?: (number | string | null)[]; pendingMoves?: { move: number | string; lv: number }[]; happiness?: number; /** moves the unit replaced / forgot (xp.ts noteForgotten): the Move Relearner gives back its level-up moves */ forgotten?: (number | string)[]; /** NICKNAMES (nickname.ts, design choice not ROM): the player's own name for this Pokemon, set once at join (setNickname); absent = the species name */ nickname?: string }
/** 'tutor' = a Move Tutor store, 'relearner' = the Move Relearner (levels runs; the extra Route of a stage converted by markTutorEvents). */
export type NodeType = 'trainer' | 'wild' | 'shop' | 'event' | 'gym' | 'elite' | 'champion' | 'tutor' | 'relearner';
export interface RunNode { type: NodeType; seed: number; /** GAME CORNER (gamecorner.ts): this 'event' Route is the Game Corner (levels runs; markGameCorner). */ gc?: boolean; /** LEVEL RULES: this 'event' Route is a Warrior camp (pending kind 'warriorCamp': pick 1 of 3 warriors; markWarriorCamps) */ camp?: boolean; /** RUN EVENTS (run_events.ts): the kind of this plain 'event' Route: 'gift' = item gift, 'stone' = evolution-stone find, 'legend' = the once-per-run legendary offer (levels runs; markRunEventsFromRules). Absent = the pick-1-of-3 event. */ ev?: 'gift' | 'stone' | 'legend'; /** Rival meeting index (src/rival.ts): a trainer node fought against the rival */ rival?: number;
  /** ROUTE GRAPH (route_graph.ts, set by buildRouteGraph; absent only on hand-made maps): id = index in `run.nodes[stage]`, rank = column of the stage graph (edges go to rank + 1), lane = row, next = successor ids (empty only on the boss). */ id?: number; rank?: number; lane?: number; next?: number[] }
export interface UnitSpec { species: number; warlord: number; link: number; grade: number; bonus: number[]; uid?: number; /** LEVEL RULES: level / xp / moves of the unit (absent = ROM rules) */ level?: number; xp?: number; moves?: (number | string | null)[]; /** LEVEL RULES: the Pokemon's gender (forward it to UnitSetup.gender: skill 41 / skill 51 read it) */ gender?: Gender; /** NICKNAMES: display name of a player unit (never set on enemies) */ nickname?: string }
export interface BattleRequest { kind: 'trainer' | BossKind; stage: number; node: number; seed: number; player: UnitSpec[]; enemy: UnitSpec[]; leader: number; /** TYPE LEADERS (levels runs with a roster): the Gym / Elite leader's type id, null = the Champion's mixed team */ leaderType?: number | null; /** TUTORIAL (levels, the opening rival battle only): the lab sets Rules.tutorialSide on the enemy side (the enemy AI plays dumb, ai.ts) */ tutorial?: boolean; /** rival meeting index when the enemy is the rival */ rival?: number; /** LEVEL RULES run: the whole army fights (no squad selection), units carry levels */ levels?: boolean; /** run difficulty when it is Easy or Hard (absent = Normal); the lab sets Rules.aiDifficulty from it */ difficulty?: Difficulty }
export interface BattleResult { won: boolean; /** uids that fought (default: the whole army) */ fought?: number[]; /** extra gold from the battle (treasure) */ gold?: number;
  /** LEVEL RULES: player uids that were on the field (default `fought`, then the whole army) */ fielded?: number[];
  /** LEVEL RULES: one entry per enemy defeated: `victimIndex` into BattleRequest.enemy, `killerUid` = the player unit that landed the killing blow (omit for status / gimmick KOs), `alive` = player uids alive at that KO (default fielded). Omitted = every enemy defeated, no killing blow. */
  kills?: { victimIndex: number; killerUid?: number; alive?: number[] }[];
  /** LEVEL RULES: a skill 22 skill (id 22) was used in the battle: +GREED_GOLD_PCT % gold from it (the UI sets it from the `skillUsed` event). */ greed?: boolean;
  /** LEVEL RULES (slice E1, optional): uid -> move id -> times used (multimove.ts ResultTracker). Informational. */
  movesUsed?: Record<number, Record<number, number>> }
export type RewardOption =
  | { kind: 'pokemon'; species: number; link: number; /** LEVEL RULES */ level?: number }
  | { kind: 'item'; item: number; count: number }
  | { kind: 'link'; unit: number; gain: number }
  | { kind: 'money'; gold: number };
export interface WildOption { species: number; link: number; /** LEVEL RULES */ level?: number }
export type Pending = { kind: 'reward'; options: RewardOption[] } | { kind: 'wild'; options: WildOption[] } | { kind: 'recruit'; species: number; link: number; /** LEVEL RULES */ level?: number; warriors: number[]; /** the warrior picked, once the army is full and a pair to replace is still to be chosen (replacePair) */ warrior?: number }
  /** LEVEL RULES: a Warrior camp event: pick 1 of `options` (warrior record ids) with pickWarriorCamp, or skip with leaveNode. */
  | { kind: 'warriorCamp'; options: number[] }
  /** LEVEL RULES: an open Move Tutor store (tutor.ts): `pool` = the pool id chosen when the node was opened (null = no usable pool: nothing to buy, leave). Buy with buyTutorLesson, leave with leaveNode. */
  | { kind: 'tutor'; pool: string | null }
  /** LEVEL RULES: the open Move Relearner (tutor.ts): buy with buyRelearn, leave with leaveNode. */
  | { kind: 'relearner' }
  /** GAME CORNER (gamecorner.ts): the double-or-nothing event; play with gameCornerStart / Pick / CashOut, leave with leaveNode (cashes out a live pot). */
  /** RUN EVENTS (run_events.ts): an item gift / stone find: `options` = item keys (ROM item index or design id; a stone find offers one); take one with pickGift, or leave with leaveNode. `source` = what the node was (a stone find with no usable stone becomes an 'item' gift). */
  | { kind: 'gift'; source: 'item' | 'stone'; options: (number | string)[] }
  /** RUN EVENTS: the legendary offer: take it with takeLegend (it then joins like a recruit), or leave with leaveNode. */
  | { kind: 'legend'; species: number; level: number }
  | GameCornerState | null;
// 'recruit' = a wild / reward Pokemon was chosen and its warrior is now picked from `warriors` (PAIR RULE: offerWarriors, type match, never a warrior already used by the army or the rival; [G] design, the ROM has no run mode).
// With 6 pairs the pick is followed by replacePair (which pair leaves the run) or declineRecruit (skip).
export type Phase = 'starter' | 'warrior' | 'map' | 'over';
export interface RunState {
  version: 1; seed: number; phase: Phase; status: 'active' | 'won' | 'lost';
  /** `node` = id of the CURRENT node (its index in `nodes[stage]`; the map position). `trail[s]` = ids of the nodes already left in stage s (route graph: the path the player took; stageProgress = trail[stage].length). */
  stage: number; node: number; nodes: RunNode[][]; trail: number[][];
  /** ROUTE GRAPH: set while the player may still pick WHICH successor to enter: the ids to choose from (`node` = the default one; chooseNext commits). Cleared by chooseNext / openNode / applyBattleResult. */
  options?: number[];
  army: RunUnit[]; nextUid: number; items: Record<string, number>; money: number;
  pending: Pending;
  /** Evolutions available now (set by checkEvolutions after a battle / between battles; the UI presents them, applyEvolution applies one). */
  evolutions?: PendingEvo[];
  /** Start picks: the starter triple, then the warrior options for the chosen starter. */
  start: { triple: number[]; starter: number; warriors: number[] };
  battles: number; log: string[];
  /** The rival (created at the warrior pick, src/rival.ts) */
  rival?: RivalState;
  /** LEVEL RULES (design choice, not ROM; run_levels.ts): enemy levels, XP, level evolutions. Set by newRun(..., {levels: true}); absent = the ROM-rules run. */
  levels?: boolean;
  /** DIFFICULTY (difficulty.ts): Easy / Normal / Hard of a levels run, chosen at the start and never changed. Absent = 'normal' (today's game, the identity). Written by newRun in a levels run. */
  difficulty?: Difficulty;
  /** LEVEL RULES: level-ups of the last battle (the UI shows them, clearLevelUps dismisses them); unresolved move prompts stay on the units (`pendingMoves`). */
  pendingLevelUps?: LevelUpSummary[];
  /** LEVEL RULES: the warriors the run owns, each with its holder (warriors.ts). Present on every levels run (empty until the starting warrior is picked). */
  warriors?: RunWarrior[];
  /** LEVEL RULES: wardrobe forms reached after the last battle (a holder hit level 40 / 60); the UI shows the alert, clearWardrobe dismisses it. */
  wardrobe?: WardrobeChange[];
  /** LEVEL RULES, WANDERING WARRIOR (design choice, user 2026-11-23): a warrior offers to help raise the Pokemon `uid` that was just recruited (wanderingWarriorRoll). Resolve with acceptWanderingWarrior / declineWanderingWarrior. */
  wandering?: { uid: number; warrior: number };
  /** NICKNAMES (nickname.ts): uids of Pokemon that just joined and still wait for the one-time 'Give a nickname?' answer (setNickname). The UI router shows the prompt while this is non-empty. Absent / empty = nothing to ask. */
  namePending?: number[];
  /** LEVEL RULES: ids of the tutor pools already offered in this run (a pool never repeats; tutor.ts pickTutorPool). */
  usedPools?: string[];
  /** WORLD MAP (design choice, user 2026-11-29; world_route.ts): the run's HOME place (drawn on its own stream) and its route = index 0..159 into that home's generated routes, drawn from the seed by newRun (pickWorld). Fixed for the whole run (no re-roll); places only, it never changes the leader types. */
  world?: { home: number; route: number };
  /** ARENA LOG (design choice, not ROM; written by the UI map provider labs/shared/mapprovider.js, core only stores it): the arena picked for each fight node entered ({ v, hist, picks }), so a resumed run gets the same arenas. Plain JSON. */
  arenaLog?: { v: number; hist: Record<string, unknown>; picks: Record<string, unknown> };
  /** DEBUG (run_debug.ts debugJump, Debug tab only): this run was set up by a debug jump; Run info shows 'debug-modified run'. Never set by normal play. */
  debug?: { jumps: number; log: string[] };
}

// ---------------------------------------------------------------- creation + node generator
/** Route counts per segment [G] (without the boss): Gym segments come from GROWTH.pacing.layout (Gym 8 adds `preElite`); the Elite 1..4 and Champion segments hold ONLY their boss (five battles in a row).
 */
export function segmentCounts(stage: number): Partial<Record<NodeType, number>> {
  if (stage >= GYMS) return {};
  const o = GROWTH.pacing.layout.reduce((o, t) => { const k = t === 'choice' ? 'wild' : t; o[k] = (o[k] ?? 0) + 1; return o; }, {} as Partial<Record<NodeType, number>>);
  if (stage === GYMS - 1) for (const t of GROWTH.pacing.preElite) o[t] = (o[t] ?? 0) + 1;
  return o;
}
/** LEVELS RUN extra Route [design choice, not ROM; user 2026-11-17]: every Gym segment (Gym 1..8; the Elite / Champion segments stay boss-only) gets ONE more Route that is never a trainer battle:
 * Event, shop or wild encounter (seeded by run seed + stage, own stream so the other Routes and their seeds are unchanged), at a seeded position before the boss; in Gym 1 never before the opening rival (Route 101 stays the tutorial). */
export const EXTRA_KINDS = EXTRA_KINDS_RULES;
/** Data-driven since the Route Rules Lab (src/route_rules.ts, data/design/route_rules.json -> RunData.routeRules); `rules` default = DEFAULT_ROUTE_RULES = the rules this function used to hard-code. */
export const addExtraRoutes = (nodes: RunNode[][], seed: number, rules: RouteRules = DEFAULT_ROUTE_RULES): RunNode[][] => addExtraRoutesFromRules(nodes, seed, rules);
/** The base route map: per stage the rule slots then the boss; `opts.extra` adds the levels-run extra Route. Rules: DEFAULT_ROUTE_RULES (same maps as before) or RunData.routeRules. */
export const generateNodes = (seed: number, opts: { extra?: boolean; rules?: RouteRules } = {}): RunNode[][] => generateNodesFromRules(seed, opts.rules ?? DEFAULT_ROUTE_RULES, opts);
/** LEVELS ONLY (user 2026-11-15): a run uses the level rules by default whenever the data carries them (`RunData.levels`, built from the player's
 * ROM); `opts.levels = false` is the flag-off original-rules run kept as the reference (tests / goldens only, not a product mode). */
export function newRun(data: RunData, seed: number, history: readonly number[] = [], opts: { levels?: boolean; difficulty?: Difficulty } = {}): RunState {
  opts = { ...opts, levels: opts.levels ?? data.levels !== undefined };
  if (opts.difficulty !== undefined && !isDifficulty(opts.difficulty)) throw new Error('bad difficulty ' + String(opts.difficulty));
  if (opts.levels) levelsOf(data);   // throws without RunData.levels
  const { rng } = streamFrom(mixSeed(seed, 0x57a27e2));
  const triple = drawStarterTriple(data, rng, undefined, history);
  const rr = data.routeRules ?? DEFAULT_ROUTE_RULES, nodes = generateRouteMap(seed, rr, !!opts.levels);
  return { version: 1, seed: seed >>> 0, phase: 'starter', status: 'active', stage: 0, node: 0, nodes, trail: nodes.map(() => []), army: [], nextUid: 1, items: {}, money: 0,
    world: pickWorld(seed), pending: null, start: { triple, starter: -1, warriors: [] }, battles: 0, log: [], ...(opts.levels ? { levels: true, warriors: [], difficulty: opts.difficulty ?? 'normal' } : {}) };
}
/** WARRIOR CAMP FREQUENCY [design choice, not ROM; user 2026-11-21 'about 3 to 5 offers per run']: a levels run has ~4.6 'event' Routes (2..8; the Gym 4 / 8 choice cycle plus the extra Route); a seeded
 * Share of them are Warrior camps: round(WARRIOR_CAMP_SHARE * events) clamped to [CAMP_MIN, CAMP_MAX] (never more than there are events), picked by a run-seed shuffle (own stream), so a normal run sees 3 to 5 offers and the
 * Rest of the events stay item / money / Pokemon picks. The camps are marked on the nodes (`RunNode.camp`) so the map can show them. */
export const WARRIOR_CAMP = DEFAULT_ROUTE_RULES.camp;   // defaults; the live values come from RunData.routeRules.camp (data/design/route_rules.json)
export const markWarriorCamps = (nodes: RunNode[][], seed: number, camp: typeof WARRIOR_CAMP = WARRIOR_CAMP): RunNode[][] => markCampsFromRules(nodes, seed, camp);

/** The whole route map of a run (the pipeline newRun uses, also for the Route Rules Lab and tests): linear generator + rival meetings + (levels) Warrior camps, then the route graph (levels runs fork the Gym stages, ROM-rules runs stay chains). */
export function generateRouteMap(seed: number, rules: RouteRules = DEFAULT_ROUTE_RULES, levels = true): RunNode[][] {
  const nodes = markRivalNodes(generateNodes(seed, { extra: levels, rules }), seed, rules.rivals);
  if (levels) markWarriorCamps(nodes, seed, rules.camp);
  const graph = buildRouteGraph(nodes, seed, rules, { fork: levels });
  if (levels) markGameCornerFromRules(graph, seed, rules.gameCorner);   // after the graph: the lane events exist now; own stream, no other node moves
  if (levels) markRunEventsFromRules(graph, seed, rules.events);   // item gift / stone find / legendary: own per-node streams, no other node moves
  return graph;
}

// ---------------------------------------------------------------- helpers
const stream = (run: RunState, salt: number): Rng => streamFrom(mixSeed(run.seed, salt)).rng;
const capOf = (data: RunData, u: { species: number; warlord: number }): number => u.warlord >= 0 ? (data.warlords[u.warlord]?.maxSync[u.species] ?? 100) : 100;
/** PAIR RULE: warriors in use by a pair of the run: the player's army and the rival's team (starter included). A warrior serves ONE pair for the whole run. */
export const usedWarriors = (run: Pick<RunState, 'army' | 'rival'> & Partial<Pick<RunState, 'warriors' | 'levels'>>): Set<number> =>
  new Set<number>([...(run.levels ? warriorsOf(run).map(w => w.id) : run.army.map(u => u.warlord)), ...(run.rival ? [run.rival.warlord, ...run.rival.team.map(u => u.warlord)] : [])].filter(w => w >= 0));   // levels: every OWNED warrior (held or not) is taken
/** PAIR RULE check (throws): every army (and rival) unit is a pair, i.e. has a warrior, and no warrior is used twice. */
export function validatePairs(run: Pick<RunState, 'army' | 'rival'> & Partial<Pick<RunState, 'warriors' | 'levels'>>): void {
  if (run.levels) {   // LEVEL RULES: no pair rule; the holder invariant instead (warriors.ts), and the rival still has its own warriors
    const bad = validateWarriors(run as Pick<RunState, 'army' | 'warriors'>); if (bad) throw new Error('warriors: ' + bad);
    const owned = new Set(warriorsOf(run).map(w => w.id));
    for (const u of run.rival?.team ?? []) if (!(u.warlord >= 0)) throw new Error('pair rule: rival Pokemon without a warrior'); else if (owned.has(u.warlord)) throw new Error('pair rule: warrior ' + u.warlord + ' used by two pairs');
    return;
  }
  const seen = new Set<number>(), chk = (u: { species: number; warlord: number }, who: string) => {
    if (!(u.species >= 0)) throw new Error('pair rule: ' + who + ' unit without a Pokemon');
    if (!(u.warlord >= 0)) throw new Error('pair rule: ' + who + ' Pokemon without a warrior');
    if (seen.has(u.warlord)) throw new Error('pair rule: warrior ' + u.warlord + ' used by two pairs');
    seen.add(u.warlord);
  };
  for (const u of run.army) chk(u, 'army');
  if (run.rival) for (const u of run.rival.team) chk(u, 'rival');
}
const addUnit = (run: RunState, data: RunData, species: number, warlord: number, link: number, level?: number): RunUnit => {
  if (!run.levels) {   // ROM-rules reference run: the pair rule. LEVEL RULES: a Pokemon may have no warrior (warlord -1); warriors are handed out by warriors.ts
    if (!(warlord >= 0)) throw new Error('pair rule: a Pokemon is never added without its warrior');
    if (run.army.some(u => u.warlord === warlord)) throw new Error('pair rule: warrior ' + warlord + ' already has a pair');
  }
  const u: RunUnit = { uid: run.nextUid++, species, warlord, link, grade: GROWTH.grade, bonus: [...BONUS] };
  if (run.levels) Object.assign(u, freshLevelFields(data, species, level ?? START_LEVEL), { gender: rollGender(run, data, species, u.uid) });   // LEVEL RULES: starters at level 10 (D-6), recruits at the given level
  run.army.push(u); if (run.levels) (run.namePending ??= []).push(u.uid); return u;   // NICKNAMES: every join asks once (starter, recruit, wild / reward pick, legendary, full-team replacement)
};
/** NICKNAMES: answer the one-time nickname prompt of a newly joined Pokemon. `raw` = the typed name (null / '' = keep the species name). Only a uid in `run.namePending` can be named (no later renaming); an invalid
 * String throws and leaves the prompt pending. Evolution keeps the nickname (applyEvolution only changes `species`). */
export function setNickname(run: RunState, uid: number, raw: string | null): void {
  if (!run.namePending?.includes(uid)) throw new Error('no nickname prompt pending for unit ' + uid);
  const nick = cleanNickname(raw); if (nick === undefined) throw new Error('bad nickname');
  const u = unitOf(run, uid); if (nick) u.nickname = nick; else delete u.nickname;
  run.namePending = run.namePending.filter(x => x !== uid); if (!run.namePending.length) delete run.namePending;
}
const unitOf = (run: RunState, uid: number): RunUnit => { const u = run.army.find(x => x.uid === uid); if (!u) throw new Error('no unit ' + uid); return u; };
const spec = (u: RunUnit): UnitSpec => ({ species: u.species, warlord: u.warlord, link: u.level !== undefined ? LINK_MAX : u.link,   /* LEVEL RULES: Link is the neutral constant whatever an old save stored */ grade: u.grade, bonus: [...u.bonus], uid: u.uid,
  ...(u.level !== undefined ? { level: u.level, xp: u.xp, moves: u.moves ? [...u.moves] : undefined } : {}), ...(u.gender ? { gender: u.gender } : {}), ...(u.nickname ? { nickname: u.nickname } : {}) });
export const currentNode = (run: RunState): RunNode => run.nodes[run.stage][run.node];
/** Leave the current node: it joins the trail, then the player stands on its first successor (the default route; `run.options` lists the alternatives when the graph forks, chooseNext picks one). A stage's boss leads to the next stage's entry. */
export function advance(run: RunState): void {
  run.pending = null; delete run.options;
  const seg = run.nodes[run.stage]; (run.trail[run.stage] ??= []).push(run.node);
  const nx = nextOf(seg, run.node);
  if (nx.length) { run.node = nx[0]; if (nx.length > 1) run.options = [...nx]; return; }
  if (run.stage + 1 < STAGES) { run.stage++; run.node = 0; return; }
  run.status = 'won'; run.phase = 'over';
}
/** Nodes already left in the current stage: the old linear `run.node` for growth / rival / camp / tutor code (equal to it on a chain stage). */
export const stageProgress = (run: Pick<RunState, 'stage' | 'trail'>): number => run.trail[run.stage]?.length ?? 0;
/** ROUTE GRAPH API for the map UI: the current stage as nodes + edges ([from, to] ids), where the player stands, the path taken (`visited`, ids left), the alternatives he may pick now (`options`, empty when none) and the successors of the current node (`next`). */
export interface RunGraph { stage: number; nodes: RunNode[]; edges: [number, number][]; current: number; visited: number[]; options: number[]; next: number[]; ranks: number }
export function runGraph(run: RunState): RunGraph {
  const seg = run.nodes[run.stage], edges: [number, number][] = [];
  seg.forEach((_, i) => { for (const j of nextOf(seg, i)) edges.push([i, j]); });
  return { stage: run.stage, nodes: seg, edges, current: run.node, visited: [...(run.trail[run.stage] ?? [])], options: [...(run.options ?? [])], next: nextOf(seg, run.node), ranks: (seg[seg.length - 1].rank ?? seg.length - 1) + 1 };
}
/** ROUTE GRAPH: choose which node to enter next. `id` must be one of `run.options` (the successors of the node just left; the default one included = confirm). Commits (the options close). Throws on a non-edge, a pending pick or a closed choice. */
export function chooseNext(run: RunState, id: number): void {
  need(run, 'map');
  if (run.pending) throw new Error('finish the current node first');
  if (!run.options?.includes(id)) throw new Error('node ' + id + ' is not a choice here');
  run.node = id; delete run.options;
}
/** Put the run at (stage, node id) with a consistent trail: earlier stages have their default route behind them, the current stage the shortest path to the node (tests and debug jumps; never mid-flow). */
export function placeAt(run: RunState, stage: number, node: number): void {
  run.stage = Math.max(0, Math.min(STAGES - 1, stage)); run.node = Math.max(0, Math.min(run.nodes[run.stage].length - 1, node)); delete run.options;
  run.trail = run.nodes.map((seg, s) => (s < run.stage ? defaultPath(seg) : s === run.stage ? (pathTo(seg, run.node) ?? [0]).slice(0, -1) : []));
}
/** DEBUG: skip the current node (no reward, no XP, a battle node too) and stand on the next one on the default route. */
export function skipNode(run: RunState): void { need(run, 'map'); advance(run); }
const need = (run: RunState, phase: Phase): void => { if (run.phase !== phase) throw new Error(`run phase is ${run.phase}, expected ${phase}`); };

// ---------------------------------------------------------------- start: starter then warrior
export function pickStarter(run: RunState, data: RunData, index: number): void {
  need(run, 'starter');
  const sp = run.start.triple[index]; if (sp === undefined) throw new Error('bad starter index');
  run.start.starter = sp;
  run.start.warriors = (run.levels ? freeWarriorOffer(data, stream(run, 0x3a221), 3) : warriorOptions(data, sp, stream(run, 0x3a221), 3)).map(w => w.id);   // levels: from the whole rank-1 pool, no type match / Link
  run.phase = 'warrior';
}
export function pickWarrior(run: RunState, data: RunData, index: number): void {
  if (run.phase !== 'warrior' && run.rival) return;   // idempotent: the starting warrior was already picked (a stale / doubled click must not throw 'run phase is map, expected warrior'; the first pick stands)
  need(run, 'warrior');
  const w = run.start.warriors[index]; if (w === undefined) throw new Error('bad warrior index');
  const sp = run.start.starter;
  if (run.levels) { const u = addUnit(run, data, sp, -1, LINK_MAX); (run.warriors ??= []).push({ id: w, rank: 1, holder: u.uid }); syncHolders(run); }   // the starting warrior is owned and held by the starter
  else addUnit(run, data, sp, w, Math.min(starterLink(data, sp), capOf(data, { species: sp, warlord: w })));
  run.rival = createRival(run, data);
  run.phase = 'map';
}

// ---------------------------------------------------------------- enemy armies
/** Target strength per enemy unit for a node: a SET progression, a pure function of (stage, kind, trainer number), never of the player's army [G]. Stage 0 uses the opening ramp (GROWTH.enemy.early) as a
 * Fraction of the starter's start target (the constants of GROWTH.start), so it holds for every starter. */
export function nodeTarget(stage: number, kind: 'trainer' | BossKind, g: GrowthConfig = GROWTH, trainerNo = 0): number {
  if (stage === 0) {
    const e = g.enemy.early, base = Math.round(enemyTarget(0, g) * g.start.frac);
    return Math.round(base * (kind === 'trainer' ? e.trainer[Math.min(trainerNo, e.trainer.length - 1)] : e.gym));
  }
  return Math.round(enemyTarget(stage, g) * (kind === 'trainer' ? g.enemy.trainerScale : g.enemy.bossScale));
}
/** Enemy unit count (config: GROWTH.army): a SET curve of (stage, kind, trainer number), never of the player's army [G design choice, not ROM]. Trainers: `army.trainer[trainer number of the run]` while it
 * Lasts, then `army.trainerStage[stage]`; Gym leaders `army.gym[stage]`; Gym 7+ / Elite / Champion (`fullFrom`) field MAX_ARMY. `trainerNo` = trainer fights fought so far in the run. */
export function enemyCount(stage: number, kind: 'trainer' | BossKind, trainerNo = 1 << 20, g: GrowthConfig = GROWTH): number {
  const a = g.army;
  if (kind === 'trainer') return Math.min(MAX_ARMY, trainerNo < a.trainer.length ? a.trainer[trainerNo] : a.trainerStage[Math.min(stage, a.trainerStage.length - 1)]);
  if (stage >= a.fullFrom) return MAX_ARMY;                                   // Gym 7, Gym 8, the Elite Four and the Champion field 6
  return Math.min(MAX_ARMY, a.gym[Math.min(stage, a.gym.length - 1)]);
}
/** ENEMY PAIR RULE [G] (user 2026-11-08): every enemy Pokemon fights with a warrior. The warrior comes from the same offer as the player's (offerWarriors: type match, best Link, seeded), is never one in
 * Use by the player's army / the rival (`used`) and unique inside the battle (`used` grows). Among the offered ones the first that can reach the target Link wins (else the best offered), so the pair cap
 * (Warlord maxSync) never drags the unit below its strength target. */
function enemyUnit(data: RunData, sp: RunSpecies, target: number, rng: Rng, inUse: ReadonlySet<number>, local: Set<number>): UnitSpec {
  // Fallback chain when the species has few linkable warriors: avoid the run's pairs and the battle's warriors, else only the battle's, else anyone who links it
  const want = linkForStrength(sp, target, 1, LINK_MAX), offer = [new Set([...inUse, ...local]), local, new Set<number>()].map(x => warriorOptions(data, sp.id, rng, 3, 'preferred', x)).find(o => o.length)!;
  const w = offer.find(o => (o.maxSync[sp.id] ?? 100) >= want) ?? offer[0];
  local.add(w.id);
  return { species: sp.id, warlord: w.id, link: linkForStrength(sp, target, 1, w.maxSync[sp.id] || LINK_MAX), grade: GROWTH.grade, bonus: [...BONUS] };
}
const reachable = (sp: RunSpecies, t: number) => strengthAt(sp, 1) <= t && strengthAt(sp, LINK_MAX) >= t;
/** Type-themed team for a boss: species sharing a type with the leader and linkable at >= 80 by the leader's record, strongest first. */
function bossTeam(data: RunData, leader: RunWarlord, n: number, target: number, rng: Rng, lv?: number): RunSpecies[] {
  const ok = (s: RunSpecies) => s.valid && warriorPool(data, s.id).length > 0 && (leader.maxSync[s.id] ?? 0) >= 80;
  let pool = data.species.filter(s => ok(s) && s.types.some(t => leader.types.includes(t)));
  if (pool.length < n) pool = pool.concat(shuffle(rng, data.species.filter(s => ok(s) && !pool.includes(s))));
  if (pool.length < n) pool = pool.concat(shuffle(rng, data.species.filter(s => s.valid && warriorPool(data, s.id).length > 0 && !pool.includes(s))));
  // Evolved forms only when plausible: by strength (ROM rules) or, in a levels run, by level (run_levels.ts speciesMinLevel)
  let early = pool.filter(s => lv === undefined ? (s.minStrength ?? 0) <= target : enemyFitsLevel(levelsOf(data), s, lv));
  if (lv !== undefined && early.length < n) early = early.concat(shuffle(rng, data.species.filter(s => s.valid && warriorPool(data, s.id).length > 0 && !early.includes(s) && enemyFitsLevel(levelsOf(data), s, lv))));   // levels run: the stage rule beats the type theme
  if (early.length >= n) pool = early;
  // Levels run: no strength; the more evolved forms (higher minimum level, run_levels.ts) first, ties in the shuffled order
  const rank = (s: RunSpecies): number => lv === undefined ? strengthAt(s, LINK_MAX) : speciesMinLevel(levelsOf(data), s.id);
  const top = (lv === undefined ? [...pool] : shuffle(rng, pool)).sort((a, b) => rank(b) - rank(a)).slice(0, n + 2);
  return shuffle(rng, top).slice(0, n);
}
/** The enemy army of a battle node: pure function of (run seed, node seed, stage, trainer number); the player's army is never an input. */
export function enemyArmy(data: RunData, run: Pick<RunState, 'seed' | 'levels'> & Partial<Pick<RunState, 'army' | 'difficulty'>>, stage: number, node: RunNode, trainerNo = 0, trainerOrdinal?: number, inUse: ReadonlySet<number> = new Set()): { enemy: UnitSpec[]; leader: number; leaderType?: number | null } {
  const kind = node.type === 'trainer' ? 'trainer' : bossKind(stage);
  const rng = streamFrom(mixSeed(run.seed, node.seed ^ 0xe11e)).rng;
  if (run.levels) return enemyArmyLevels(data, stage, node, kind, trainerNo, trainerOrdinal ?? 0, inUse, rng, run.army, run.seed, run.difficulty);
  const n = enemyCount(stage, kind, trainerOrdinal), target = nodeTarget(stage, kind, GROWTH, trainerNo);
  if (kind === 'trainer') {
    const pool = data.species.filter(s => s.valid && !s.legend && warriorPool(data, s.id).length);
    const early = pool.filter(s => (s.minStrength ?? 0) <= target);   // evolved forms only when plausible
    const fit = early.filter(s => reachable(s, target));
    const from = fit.length ? fit : early.length ? early : [...pool].sort((a, b) => (a.minStrength ?? 0) - (b.minStrength ?? 0)).slice(0, 10);
    const local = new Set<number>();
    return { enemy: Array.from({ length: n }, () => enemyUnit(data, from[randInt(rng, from.length)], target, rng, inUse, local)), leader: -1 };
  }
  // Boss: leader warlord (Elite: its rank II record) on the first unit, the rest of the team type-matched, each with its own offered warrior (enemyUnit)
  const base = data.warlords[LEADER_IDS[stage]];
  const lead = base ? (kind === 'elite' && base.nextRank >= 0 ? data.warlords[base.nextRank] : base)
    : shuffle(rng, data.warlords.filter(w => w.rank === 1 && w.group > 1 && w.id < 242))[0];
  const team = bossTeam(data, lead, n, target, rng);
  const local = new Set<number>([lead.id]);
  const enemy = team.map((t, i) => i === 0
    ? { species: t.id, warlord: lead.id, link: linkForStrength(t, target, LINK_MIN, lead.maxSync[t.id] || LINK_MAX), grade: GROWTH.grade, bonus: [...BONUS] }
    : enemyUnit(data, t, target, rng, inUse, local));
  return { enemy, leader: lead.id };
}
/** LEVEL RULES enemy army: level targets replace the strength curve (nodeLevel: leaders on the 4.5 table, trainers by segment interpolation, Elite / Champion), party sizes per 4.6 (levelEnemyCount), species gated by
 * Level (speciesMinLevel replaces minStrength: an evolved form only when its evolution level <= the unit's level), Link neutral (100). Still a pure function of (seed, node, stage, trainer number): never of the player's army. */
function enemyArmyLevels(data: RunData, stage: number, node: RunNode, kind: 'trainer' | BossKind, trainerNo: number, ordinal: number, inUse: ReadonlySet<number>, rng: Rng, army?: ReadonlyArray<{ level?: number; species?: number; bonus?: number[] }>, seed = 0, difficulty?: Difficulty): { enemy: UnitSpec[]; leader: number; leaderType?: number | null } {
  const rl = levelsOf(data), maxLv = cfgOf(data).maxLevel;
  // ENEMY LEVELS FOLLOW THE ARMY (9.75, replaces the power budget of 9.16 for levels): with the player's army the size comes from the player's team (dynamicSize) and the levels from the army's own levels (quantile map,
  // + difficulty offset, seeded jitter, caps); without one (tests, callers without a run) the old fixed curve
  const pt = army ? playerTeam(army, rl) : null;
  const n = pt ? dynamicSize(pt.n, kind, randInt(rng, 100), stage, difficulty) : levelEnemyCount(stage, kind, ordinal, GROWTH.army.trainer, GROWTH.army.trainerStage);
  // TYPE LEADERS: a per-type `power` factor (data/design/leaders.json, 0.5..1) eases the leader: it was a budget factor, it is now a level shift of that team (levels ~ sqrt of power)
  const bossPower = kind !== 'trainer' && data.leaders && seed !== undefined ? stageLeader(data, seed, stage).def?.power ?? 1 : 1;
  const L = nodeLevel(stage, kind, trainerNo), lvAt: number[] = [], jr = streamFrom(mixSeed(seed, node.seed ^ 0x1e7e1)).rng;   // jitter has its own stream: no other draw moves
  const targets = pt ? enemyLevelTargets(armyLevelList(army!), n, kind, stage, difficulty, k => randInt(jr, k), L, maxLv, pt.avg * (Math.sqrt(bossPower) - 1)) : null;
  const plan = targets;   // truthy = the army-following path
  const refLv = (i: number): number => targets![i];   // the target level of this slot: picks species that fit it
  /** The level of unit i for its species: the slot's target, forced into the species' stage range (never a baby, never an evolved form below its evolution level). */
  const levelFor = (sp: RunSpecies, i: number): number => {
    const lo = speciesMinLevel(rl, sp.id), hi = Math.max(lo, speciesMaxLevel(rl, sp.id) - 1);
    return Math.max(1, Math.min(maxLv, Math.max(lo, Math.min(hi, targets![i]))));
  };
  const lvl = (i: number): number => plan ? lvAt[i] : kind === 'trainer' ? L : partyLevel(L, i);
  const done = (sp: RunSpecies, w: number, i: number): UnitSpec => ({ species: sp.id, warlord: w, link: LINK_MAX, grade: GROWTH.grade, bonus: [...BONUS], level: lvl(i), moves: freshLevelFields(data, sp.id, lvl(i)).moves });   // enemy moves by the same rule as the player's (initialMoves)
  const pickWarrior = (sp: RunSpecies, local: Set<number>): number => {
    const offer = [new Set([...inUse, ...local]), local, new Set<number>()].map(x => warriorOptions(data, sp.id, rng, 3, 'preferred', x)).find(o => o.length)!;
    local.add(offer[0].id); return offer[0].id;
  };
  if (kind === 'trainer') {
    const pool = data.species.filter(s => s.valid && !s.legend && warriorPool(data, s.id).length);
    const local = new Set<number>(), enemy: UnitSpec[] = [];
    for (let i = 0; i < n; i++) {
      const at = plan ? refLv(i) : L, ok = pool.filter(s => enemyFitsLevel(rl, s, at)), from = ok.length ? ok : pool, sp = from[randInt(rng, from.length)];
      if (plan) lvAt[i] = levelFor(sp, i);
      enemy.push(done(sp, pickWarrior(sp, local), i));
    }
    return { enemy, leader: -1 };
  }
  if (data.leaders) {   // TYPE LEADERS (leaders.ts): the drawn type's warlord and themed team; the Champion fights a mixed team
    const sl = stageLeader(data, seed, stage), lead = data.warlords[sl.warlord], at = plan ? refLv(Math.floor((n - 1) / 2)) : L, local = new Set<number>([lead.id]);
    const team = sl.def ? leaderTeam(data, sl.def, sl.def.coreShare ?? data.leaders.coreShare, n, rng, at) : championTeam(data, n, rng, at);
    if (plan) team.forEach((t, i) => { lvAt[i] = levelFor(t, i); });
    const enemy = team.map((t, i) => done(t, i === 0 ? lead.id : pickWarrior(t, local), i));
    return { enemy, leader: lead.id, leaderType: sl.type };
  }
  const base = data.warlords[LEADER_IDS[stage]];
  const lead = base ? (kind === 'elite' && base.nextRank >= 0 ? data.warlords[base.nextRank] : base)
    : shuffle(rng, data.warlords.filter(w => w.rank === 1 && w.group > 1 && w.id < 242))[0];
  const team = bossTeam(data, lead, n, 0, rng, plan ? refLv(Math.floor((n - 1) / 2)) : L), local = new Set<number>([lead.id]);
  if (plan) team.forEach((t, i) => { lvAt[i] = levelFor(t, i); });
  return { enemy: team.map((t, i) => done(t, i === 0 ? lead.id : pickWarrior(t, local), i)), leader: lead.id };
}
export function battleRequest(run: RunState, data: RunData): BattleRequest {
  need(run, 'map');
  const node = currentNode(run), t = node.type;
  if (t !== 'trainer' && t !== 'gym' && t !== 'elite' && t !== 'champion') throw new Error('not a battle node: ' + t);
  if (node.rival !== undefined) return withEnemyGenders(run, data, node, rivalBattleRequest(run, data, node, spec));
  const trainerNo = (run.trail[run.stage] ?? []).filter(id => run.nodes[run.stage][id]?.type === 'trainer').length;
  const { enemy, leader, leaderType } = enemyArmy(data, run, run.stage, node, trainerNo, trainersFought(run), usedWarriors(run));
  return withEnemyGenders(run, data, node, { kind: t, stage: run.stage, node: run.node, seed: mixSeed(run.seed, node.seed ^ 0xba771e), player: run.army.map(spec), enemy, leader, ...(leaderType !== undefined ? { leaderType } : {}), ...(run.levels ? { levels: true } : {}) });
}
/** LEVEL RULES: enemy Pokemon get a gender too (skill 41 / skill 51 read it): the Gen V ratio drawn by a fixed hash of (run seed, node seed, enemy index), so no rng stream moves and the request stays a pure function of the run. */
function withEnemyGenders(run: RunState, data: RunData, node: RunNode, q: BattleRequest): BattleRequest {
  if (!run.levels) return q;
  if (run.difficulty === 'easy' || run.difficulty === 'hard') q.difficulty = run.difficulty;   // AI vs Pursuit (ai.ts pursuitDanger): the lab maps it to Rules.aiDifficulty; Normal adds nothing
  q.player = q.player.map(u => u.link === LINK_MAX ? u : { ...u, link: LINK_MAX });   // LEVEL RULES: Link is the neutral constant for every unit, whatever an old save / a debug jump stored (the battle setup rejects a Link outside 1..100)
  q.enemy = q.enemy.map((u, i) => (u.gender ? u : { ...u, gender: rollGender(run, data, u.species, mixSeed(node.seed, 0x6e0 + i)) }));
  return q;
}

// ---------------------------------------------------------------- shop (sell = half of buy; stock = purchasable items unlocked by progress)
/** Design items of a levels run that exist only in the design data (data/design/items.json; the ROM has no Link Cable / Ice Stone): string ids, kept in RunState.items under that id. */
export const DESIGN_SHOP_ITEMS: readonly { id: string; name: string; price: number; evoKind: 'cable' | 'stone' }[] = [
  { id: 'link-cable', name: 'Link Cable', price: 3000, evoKind: 'cable' }, { id: 'ice-stone', name: 'Ice Stone', price: 2100, evoKind: 'stone' }];
/** DESIGN CHOICE (user 2026-11-15): from Gym 1 on a levels shop also sells a design item, but only when a party Pokemon has an evolution that uses it (Link Cable: a `cable` row; Ice Stone: a stone row with that id). The pool rotates with the army, never with the player's gold. */
const designShopItems = (run: Pick<RunState, 'stage' | 'army' | 'levels'>, data: RunData): { item: string; price: number }[] => {
  if (!run.levels || !data.levels) return [];
  const rl = data.levels, dexes = new Set(run.army.map(u => rl.design[u.species]?.dex));
  return DESIGN_SHOP_ITEMS.filter(d => itemEnabled(data, d.id) && rl.evolutions.some(r => dexes.has(r.from) && (d.evoKind === 'cable' ? r.kind === 'cable' : r.kind === 'stone' && r.item === d.id)))
    .map(d => ({ item: d.id, price: d.price }));
};
/** Purchasable items sorted by price (then id): the first ceil(N * min(1, (stage + 2) / 10)) are in stock after `stage` bosses are beaten [G]; a levels run adds the design items its army can use. */
/** Levels runs sell / reward no item 23 (item effect 13 = the ROM Energy / grade raise): Energy plays no part under the level rules. */
export function shopStock(run: Pick<RunState, 'stage'> & Partial<Pick<RunState, 'army' | 'levels' | 'seed' | 'node' | 'items'>>, data: RunData): { item: number | string; price: number; section?: 'always' | 'item' | 'evo' | 'tm' }[] {
  if (run.levels && run.army && data.levels) return levelsStock(run, data, (id) => DESIGN_SHOP_ITEMS.find((d) => d.id === id)?.price);   // 9.21: always / rotating / TM sections (store.ts)
  const all = data.items.filter(i => i.valid && i.purchase && itemEnabled(data, i.id) && !(run.levels && i.effect === 13)).sort((a, b) => a.buy - b.buy || a.id - b.id);
  const rom: { item: number | string; price: number }[] = all.slice(0, Math.ceil(all.length * Math.min(1, (run.stage + 2) / 10))).map(i => ({ item: i.id, price: i.buy }));
  return run.army && run.levels ? [...rom, ...designShopItems(run as Pick<RunState, 'stage' | 'army' | 'levels'>, data)] : rom;
}
export const sellPrice = (data: RunData, item: number | string): number =>
  typeof item === 'string' ? Math.floor((DESIGN_SHOP_ITEMS.find(d => d.id === item)?.price ?? tmOf(data, item)?.price ?? 0) / 2) : Math.floor((data.items[item]?.buy ?? 0) / 2);
/** Buy `count` (default 1) of an item in stock; all or nothing (a TM / HM is reusable, 9.35: one copy only, an owned machine cannot be bought again). */
export function buyItem(run: RunState, data: RunData, item: number | string, count = 1): void {
  const s = shopStock(run, data).find(x => x.item === item);
  if (!Number.isInteger(count) || count < 1) throw new Error('bad quantity');
  if (!s) throw new Error('not in stock');
  if (typeof item === 'string' && tmOf(data, item)) { if (run.items[item] > 0) throw new Error('already owned'); if (count > 1) throw new Error('a TM / HM is bought once'); }
  if (run.money < s.price * count) throw new Error('not enough money');
  run.money -= s.price * count; run.items[item] = (run.items[item] ?? 0) + count;
}
export function sellItem(run: RunState, data: RunData, item: number | string): void {
  if (!(run.items[item] > 0)) throw new Error('none to sell');
  const p = sellPrice(data, item); if (typeof item === 'number' && (!data.items[item]?.valid || !(data.items[item].buy > 0))) throw new Error('cannot sell');
  run.items[item]--; if (!run.items[item]) delete run.items[item]; run.money += p;
}

// ---------------------------------------------------------------- wild picks + rewards
/** 3 distinct species weighted by catch_rate [G: Gym 8 and later may include legendaries]. */
export function wildOptions(run: RunState, data: RunData, node: RunNode): WildOption[] {
  const rng = streamFrom(mixSeed(run.seed, node.seed ^ 0x31d)).rng;
  const all = data.species.filter(s => s.valid && s.catchRate > 0 && (!s.legend || run.stage >= GYMS - 1));
  const tgt = nodeTarget(run.stage, 'trainer'), tl = nodeLevel(run.stage, 'trainer', 0);
  const early = all.filter(s => run.levels ? speciesMinLevel(levelsOf(data), s.id) <= tl : (s.minStrength ?? 0) <= tgt);   // evolved forms only when plausible (levels run: by level)
  let pool = early.length >= 3 ? early : [...all].sort((a, b) => (a.minStrength ?? 0) - (b.minStrength ?? 0)).slice(0, 12);
  const out: WildOption[] = [];
  for (let k = 0; k < 3 && pool.length; k++) {
    const wt = (s: RunSpecies) => Math.max(s.catchRate, GROWTH.wild.rarityFloor);
    const total = pool.reduce((a, s) => a + wt(s), 0); let r = randInt(rng, total), i = 0;
    while (r >= wt(pool[i])) r -= wt(pool[i++]);
    out.push({ species: pool[i].id, link: run.levels ? LINK_MAX : recruitLink(pool[i], run.stage, GROWTH.recruit.wildFrac), ...(run.levels ? { level: recruitLevel(run, 'wild') } : {}) }); pool = pool.filter((_, j) => j !== i);
  }
  return out;
}
/** Pick-1-of-3 reward: distinct kinds where possible (pokemon: it carries the warrior pick, never a lone warrior; item from the shop stock, link, money). */
export function rewardOptions(run: RunState, data: RunData, node: RunNode): RewardOption[] {
  const rng = streamFrom(mixSeed(run.seed, node.seed ^ 0x2e3a2d)).rng;
  const kinds: RewardOption['kind'][] = run.levels ? ['item', 'money'] : ['item', 'link', 'money'];   // levels run: Link plays no part, so no Link reward
  if (run.army.length < MAX_ARMY) kinds.push('pokemon');
  const out: RewardOption[] = [];
  for (const k of shuffle(rng, kinds).slice(0, 3)) {
    if (k === 'pokemon') { const w = wildOptions(run, data, { ...node, seed: node.seed ^ 0x5 })[0]; out.push({ kind: 'pokemon', species: w.species, link: run.levels ? LINK_MAX : recruitLink(data.species[w.species], run.stage, GROWTH.recruit.rewardFrac), ...(run.levels ? { level: recruitLevel(run, 'reward') } : {}) }); }
    else if (k === 'item') { const s = shopStock(run, data).filter(x => typeof x.item === 'number') as { item: number; price: number }[]; if (s.length) out.push({ kind: 'item', item: s[randInt(rng, s.length)].item, count: 1 }); else out.push({ kind: 'money', gold: runGold(run, data, GROWTH.money.rewardBase + GROWTH.money.rewardPerStage * Math.min(run.stage, 8)) }); }   // every item switched off: gold instead
    else if (k === 'link') out.push({ kind: 'link', unit: run.army[randInt(rng, run.army.length)].uid, gain: linkGain(GROWTH, 'reward', run.stage) });
    else out.push({ kind: 'money', gold: runGold(run, data, GROWTH.money.rewardBase + GROWTH.money.rewardPerStage * Math.min(run.stage, 8)) });
  }
  return out;
}
export function pickReward(run: RunState, data: RunData, index: number): void {
  if (run.pending?.kind !== 'reward') throw new Error('no reward pending');
  const o = run.pending.options[index]; if (!o) throw new Error('bad reward index');
  if (o.kind === 'pokemon') { recruit(run, data, o.species, o.link, o.level); return; }
  else if ((o as { kind: string }).kind === 'warrior') throw new Error('pair rule: a warrior is never a reward on its own');
  else if (o.kind === 'item') run.items[o.item] = (run.items[o.item] ?? 0) + o.count;
  else if (o.kind === 'link') { const u = unitOf(run, o.unit); u.link = growLink(u.link, o.gain, capOf(data, u)); }
  else run.money += o.gold;
  advance(run); checkEvolutions(run, data, true);
}
/** Choosing a wild / reward Pokemon: offers up to 3 warriors for it (offerWarriors: type match, minus every warrior used by the army or the rival; fewer than 3 left -> next best, never fewer than 1).
 * Nothing is added until the pair is complete (pickRecruitWarrior; with a full army also replacePair). */
export function recruit(run: RunState, data: RunData, species: number, link: number, level?: number): void {
  if (run.levels) {   // LEVEL RULES: a Pokemon needs no warrior. Room in the army: it joins now (warriors come from Warrior camp events); a full army waits for replacePair / declineRecruit
    run.pending = { kind: 'recruit', species, link, warriors: [], ...(level !== undefined ? { level } : {}) };
    if (run.army.length < MAX_ARMY) finishRecruit(run, data, -1);
    return;
  }
  const warriors = offerWarriors(data, species, stream(run, 0x7c1 ^ (run.nextUid * 131 + species)), usedWarriors(run), 3).map(w => w.id);
  run.pending = { kind: 'recruit', species, link, warriors, ...(level !== undefined ? { level } : {}) };
}
/** Finish a recruit: `index` into pending.warriors. With room in the army the pair joins (Link = min(offered link, pair cap)); with 6 pairs the warrior is remembered and the pick
 * Continues with replacePair / declineRecruit. */
export function pickRecruitWarrior(run: RunState, data: RunData, index: number): void {
  if (run.pending?.kind !== 'recruit') throw new Error('no recruit pending');
  if (run.levels) throw new Error('levels run: a recruit has no warrior pick (warriors come from Warrior camp events)');
  if (run.pending.warrior !== undefined) throw new Error('warrior already chosen: replacePair or declineRecruit');
  const w = run.pending.warriors[index]; if (w === undefined) throw new Error('bad warrior index');
  if (usedWarriors(run).has(w)) throw new Error('pair rule: warrior ' + w + ' already has a pair');
  if (run.army.length >= MAX_ARMY) { run.pending.warrior = w; return; }
  finishRecruit(run, data, w);
}
function finishRecruit(run: RunState, data: RunData, w: number): void {
  if (run.pending?.kind !== 'recruit') throw new Error('no recruit pending');
  const { species, link } = run.pending;
  const nu = addUnit(run, data, species, w, run.levels ? link : Math.min(link, capOf(data, { species, warlord: w })), run.pending.level);
  advance(run); if (run.levels) wanderingWarriorRoll(run, data, nu.uid); checkEvolutions(run, data, true);
}
/** FULL ARMY: the new pair (Pokemon + the chosen warrior) takes the place of the pair `uid`, which leaves the run (its held item returns to the inventory; its warrior is free again). */
export function replacePair(run: RunState, data: RunData, uid: number): void {
  if (run.pending?.kind !== 'recruit' || (!run.levels && run.pending.warrior === undefined)) throw new Error('no full-army recruit awaiting a replacement');
  if (run.levels && run.army.length < MAX_ARMY) throw new Error('no full-army recruit awaiting a replacement');
  const out = unitOf(run, uid), w = run.levels ? -1 : run.pending.warrior!;
  if (out.item !== undefined) run.items[out.item] = (run.items[out.item] ?? 0) + 1;
  run.army.splice(run.army.indexOf(out), 1); if (run.namePending) run.namePending = run.namePending.filter(x => x !== uid);
  if (run.levels) {   // LEVEL RULES: the newcomer takes over the leaving Pokemon's warrior (the team size, and so the warrior cap, is unchanged)
    const held = warriorsOf(run).find(x => x.holder === uid);
    finishRecruit(run, data, -1);
    if (held) { held.holder = run.army.at(-1)!.uid; syncHolders(run); }
    return;
  }
  finishRecruit(run, data, w);
}
/** Skip the pending recruit (at the warrior pick or at the replacement choice): nobody joins, nobody leaves. */
export function declineRecruit(run: RunState): void {
  if (run.pending?.kind !== 'recruit') throw new Error('no recruit pending');
  advance(run);
}
/** The warriors a Warrior camp offers: WARRIOR_CAMP.offer rank-1 records from the whole pool (freeWarriorOffer), never one the run already owns or the rival uses; seeded by (run seed, node seed). */
export function warriorCampOptions(run: RunState, data: RunData, node: RunNode): number[] {
  return freeWarriorOffer(data, streamFrom(mixSeed(run.seed, node.seed ^ 0xca3ba)).rng, (data.routeRules ?? DEFAULT_ROUTE_RULES).camp.offer, usedWarriors(run)).map(w => w.id);
}
/** Pick option `index` of the pending Warrior camp. Room (see warriorRoom): the warrior joins the run, handed to `uid` (default: the first Pokemon without a warrior, else the bench; a Pokemon that holds one sends it to the bench, which needs room).
 * No room (every Pokemon holds one and the bench is full): `replace` (an owned warrior id) must be given; the newcomer takes that warrior's place and holder. Then the run moves on. To decline use leaveNode. */
export function pickWarriorCamp(run: RunState, data: RunData, index: number, opts: { uid?: number; replace?: number; bench?: boolean } = {}): void {
  void data;
  if (run.pending?.kind !== 'warriorCamp') throw new Error('no warrior camp pending');
  const wid = run.pending.options[index]; if (wid === undefined) throw new Error('bad warrior index');
  if (opts.replace !== undefined) replaceWarrior(run, opts.replace, wid);
  else if (warriorRoom(run)) { if (opts.uid !== undefined) unitOf(run, opts.uid); addWarrior(run, wid, opts.bench ? null : opts.uid); }
  else throw new Error('team full: choose an owned warrior to replace');
  advance(run);
}
// ---------------------------------------------------------------- wandering warrior (design choice, user 2026-11-23, NOT ROM)
/** Chance (1 in N) that a recruit draws a wandering warrior. */
export const WANDERING_ODDS = 3;
/** After recruit `uid` joined: a seeded 1-in-3 chance that a random warrior (rank-1 record, never owned and never one the rival uses) offers to help raise it. Own random stream keyed by (run seed, uid), so no other draw moves. Sets and returns `run.wandering`. */
export function wanderingWarriorRoll(run: RunState, data: RunData, recruitedUid: number): RunState['wandering'] {
  delete run.wandering;
  if (!run.levels) return undefined;
  const rng = stream(run, 0x3a0d3 ^ Math.imul(recruitedUid + 1, 0x9e3779b1));
  if (randInt(rng, WANDERING_ODDS) !== 0) return undefined;
  let pool: RunWarlord[]; try { pool = freeWarriorOffer(data, rng, 1, usedWarriors(run)); } catch { return undefined; }   // nobody left to offer
  run.wandering = { uid: recruitedUid, warrior: pool[0].id }; return run.wandering;
}
/** The offer cannot be handed to the recruit without losing a warrior: it holds one and the bench is full. Then acceptWanderingWarrior needs `replaceId` (an owned warrior that leaves the run). */
export const wanderingNeedsReplace = (run: RunState): boolean =>
  !!run.wandering && !!warriorOfUnit(run, run.wandering.uid) && !benchRoom(run);
/** Accept the wandering warrior: it is assigned to the newly recruited Pokemon (`uid`, must match the offer); a warrior that Pokemon held goes to the bench. When that is impossible (bench full) `replaceId` is required: that warrior leaves the run and the Pokemon's own warrior takes its place. */
export function acceptWanderingWarrior(run: RunState, uid: number, replaceId?: number): void {
  const o = run.wandering; if (!o || !run.levels) throw new Error('no wandering warrior');
  if (o.uid !== uid) throw new Error('the wandering warrior offers to help unit ' + o.uid);
  unitOf(run, uid);
  const ws = run.warriors ??= [];
  if (ws.some(w => w.id === o.warrior)) throw new Error('warrior ' + o.warrior + ' already owned');
  const cur = warriorOfUnit(run, uid);
  if (replaceId !== undefined) {
    const i = ws.findIndex(w => w.id === replaceId); if (i < 0) throw new Error('warrior ' + replaceId + ' is not owned');
    const slot = ws[i].holder; ws.splice(i, 1);
    if (cur && cur.id !== replaceId) cur.holder = slot;   // the Pokemon's own warrior moves into the freed place (its Pokemon or the bench)
  } else if (cur) { if (!benchRoom(run)) throw new Error('team full: choose an owned warrior to replace, or decline'); cur.holder = null; }
  ws.push({ id: o.warrior, rank: 1, holder: uid }); delete run.wandering; syncHolders(run);
}
/** Decline the wandering warrior: nothing changes. */
export function declineWanderingWarrior(run: RunState): void { if (!run.wandering) throw new Error('no wandering warrior'); delete run.wandering; }
/** LEVEL RULES: dismiss the wardrobe alerts after the UI showed them. */
export function clearWardrobe(run: RunState): void { delete run.wardrobe; }

/** Open the current node: wild / event nodes create their pending pick, battle / shop nodes need nothing. */
export function openNode(run: RunState, data: RunData): void {
  need(run, 'map'); if (run.pending) return;
  delete run.options;
  const node = currentNode(run);
  if (node.type === 'wild') run.pending = { kind: 'wild', options: wildOptions(run, data, node) };
  else if (node.type === 'event' && node.gc && run.levels) run.pending = gameCornerOpen(run, node);
  else if (node.type === 'event' && node.ev && run.levels) run.pending = openRunEvent(run, data, node);
  else if (node.type === 'event') run.pending = node.camp && run.levels ? { kind: 'warriorCamp', options: warriorCampOptions(run, data, node) } : { kind: 'reward', options: rewardOptions(run, data, node) };
  else if (node.type === 'tutor' && run.levels) { const pool = pickTutorPool(run, data, node); run.pending = { kind: 'tutor', pool: pool?.id ?? null }; if (pool) (run.usedPools ??= []).push(pool.id); }
  else if (node.type === 'relearner' && run.levels) run.pending = { kind: 'relearner' };
  if (node.type !== 'trainer' && node.type !== 'gym' && node.type !== 'elite' && node.type !== 'champion') checkEvolutions(run, data, true);
}
export function pickWild(run: RunState, data: RunData, index: number): void {
  if (run.pending?.kind !== 'wild') throw new Error('no wild pick pending');
  const o = run.pending.options[index]; if (!o) throw new Error('bad wild index');
  recruit(run, data, o.species, o.link, o.level);
}
/** Leave a shop (or skip a pending wild pick / reward) and move to the next node. */
export function leaveNode(run: RunState): void { need(run, 'map'); const t = currentNode(run).type; if (t === 'trainer' || t === 'gym' || t === 'elite' || t === 'champion') throw new Error('battle not finished'); if (run.pending?.kind === 'gameCorner') gameCornerCashOut(run); advance(run); }

// ---------------------------------------------------------------- battle result
/** Evolution hook: the species a unit evolves into now per the ROM rules, or null. Pure; ctx.allowItemOffer defaults to false (right after a battle). */
export const evolveCheck = (unit: RunUnit, ctx: EvoCtx): number | null => evolutionOf(unit, ctx)?.to ?? null;
/** Recompute `run.evolutions` for the whole army: the ROM check, one candidate per unit. Right after a battle items / JoinOffer are not allowed (phase 3), between battles they are [C]. */
export function checkEvolutions(run: RunState, data: RunData, allowItemOffer: boolean): PendingEvo[] {
  if (run.levels) return run.evolutions ?? [];   // LEVEL RULES: evolutions are queued at battle END by awardBattleXp (run_levels.ts); stone / cable evolutions are slice D
  const out: PendingEvo[] = [];
  for (const u of run.army) { const e = evolutionOf(u, { data, stage: run.stage, allowItemOffer }); if (e) out.push({ uid: u.uid, from: u.species, to: e.to, why: e.why }); }
  return run.evolutions = out;
}
/** Apply a pending evolution (ROM scene): species changes, bonuses and grade stay, Link is clamped to the new pair cap, the item of an Item condition is consumed, the JoinOffer flag resets. Costs nothing else. */
export function applyEvolution(run: RunState, data: RunData, uid: number): PendingEvo {
  const pe = (run.evolutions ?? []).find(e => e.uid === uid); if (!pe) throw new Error('no pending evolution for unit ' + uid);
  const u = unitOf(run, uid);
  if (run.levels) { const from = u.species; u.species = pe.to; run.evolutions = run.evolutions!.filter(x => x.uid !== uid); offerEvolutionMovesFor(data, u, from); return pe; }   // LEVEL RULES: queued by awardBattleXp; stats follow from level + species
  const e = evolutionOf(u, { data, stage: run.stage, allowItemOffer: true });
  if (!e || e.to !== pe.to) throw new Error('evolution no longer valid');
  u.species = e.to; u.link = Math.min(u.link, capOf(data, u)); u.offer = false; if (e.item !== null) delete u.item;
  run.evolutions = run.evolutions!.filter(x => x.uid !== uid);
  return pe;
}
/** Hand a unit an item from the inventory (the ROM's warlord held item); a previously held item returns to the inventory. Refreshes the pending evolutions (items allowed). */
export function giveItem(run: RunState, data: RunData, uid: number, item: number): void {
  if (!(run.items[item] > 0)) throw new Error('none to give'); const u = unitOf(run, uid);
  if (u.item !== undefined) run.items[u.item] = (run.items[u.item] ?? 0) + 1;
  run.items[item]--; if (!run.items[item]) delete run.items[item]; u.item = item; checkEvolutions(run, data, true);
}
export function takeItem(run: RunState, data: RunData, uid: number): void {
  const u = unitOf(run, uid); if (u.item === undefined) return;
  run.items[u.item] = (run.items[u.item] ?? 0) + 1; delete u.item; checkEvolutions(run, data, true);
}
/** Link (and, after battles, stat) growth of the listed units from a source, scaled by the stage (GROWTH). */
function growAll(run: RunState, data: RunData, uids: number[], kind: GainKind, battle: boolean): void {
  const lg = run.levels ? 0 : linkGain(GROWTH, kind, run.stage), sg = battle ? statGain(GROWTH, kind === 'boss', run.stage) : 0;
  for (const u of run.army) if (uids.includes(u.uid)) {
    if (lg) u.link = growLink(u.link, lg, capOf(data, u));   // levels run: Link is neutral, only the 0..31 bonus grows
    if (sg) u.bonus = u.bonus.map(b => Math.min(GROWTH.stat.cap, Math.max(b, b + sg)));
  }
}
export function trainerReward(run: RunState, node: RunNode): number {
  const rng = streamFrom(mixSeed(run.seed, node.seed ^ 0x601d)).rng, p = run.stage / (STAGES - 1);
  const { trainerMin: mn, trainerMax: mx } = GROWTH.money, lo = mn + (mx - mn) * p * 0.6, hi = mn + (mx - mn) * (0.4 + 0.6 * p);
  return Math.round((lo + (randInt(rng, 1001) / 1000) * (hi - lo)) / 50) * 50;
}
/** Apply a battle result. Loss: the run is over. Win: the army is fully healed and revived (no HP is stored), Link grows, gold is paid, a pick-1-of-3 reward is pending (except after the Champion). */
export function applyBattleResult(run: RunState, data: RunData, res: BattleResult): void {
  need(run, 'map'); const node = currentNode(run), t = node.type;
  if (t !== 'trainer' && t !== 'gym' && t !== 'elite' && t !== 'champion') throw new Error('not a battle node');
  delete run.options;
  const req = run.levels && res.won ? battleRequest(run, data) : null;   // LEVEL RULES: the enemy army (levels, species) the XP is paid for; a pure function of the run
  run.battles++;
  if (node.rival !== undefined) applyRivalResult(run, data, node, res.won, res.won ? trainerReward(run, node) : 0);
  if (!res.won) { run.status = 'lost'; run.phase = 'over'; run.pending = null; return; }
  const boss = t !== 'trainer';
  const base = (res.gold ?? 0) + (t === 'trainer' ? trainerReward(run, node) : t === 'gym' ? GROWTH.money.gym : t === 'elite' ? GROWTH.money.elite : GROWTH.money.champion);
  run.money += run.levels ? runGold(run, data, battleGold(base, !!res.greed)) : base;
  growAll(run, data, res.fought ?? run.army.map(u => u.uid), boss ? 'boss' : 'trainer', true);
  if (boss) for (const u of run.army) if ((res.fought ?? run.army.map(x => x.uid)).includes(u.uid)) u.offer = true;
  if (req) {   // LEVEL RULES: XP (slice B pot / split), level-ups, move prompts on the units, level evolutions at battle end
    const { ups, evos } = awardBattleXp(run, data, req, res, stream(run, 0x7e1 ^ run.battles));
    run.pendingLevelUps = ups; run.evolutions = evos;
    const wd = upgradeWarriorRanks(run, data); if (wd.length) run.wardrobe = wd;   // wardrobe forms at holder level 40 / 60 (warriors.ts)
  } else checkEvolutions(run, data, false);
  if (t === 'champion') { run.status = 'won'; run.phase = 'over'; run.pending = null; return; }
  // Rewards: ROM-rules run = pick-1-of-3 after every battle. LEVELS run [D]: trainer battles give gold + XP only (no pick); Gym / Elite bosses keep the pick of 3 (item / money / Pokemon, no Link option)
  if (run.levels && !boss) { advance(run); return; }
  run.pending = { kind: 'reward', options: rewardOptions(run, data, node) };
}
/** LEVEL RULES gold of a won battle: base + GREED_GOLD_PCT % when a skill 22 skill was used (no warrior passive changes gold or XP, user 2026-11-21). */
export const battleGold = (base: number, greed: boolean): number => base + (greed ? Math.floor((base * GREED_GOLD_PCT) / 100) : 0);
/** LEVEL RULES: dismiss the level-up summaries after the UI showed them (move prompts stay on the units until resolveMovePrompt). */
export function clearLevelUps(run: RunState): void { delete run.pendingLevelUps; }

// ---------------------------------------------------------------- serialisation + debug
export const serializeRun = (run: RunState): string => JSON.stringify(run);
/** The product loader: a saved run must be a levels run; an old Classic save (no `levels` flag) is rejected with a clear message. */
export function parseLevelsRun(s: string): RunState {
  const r = parseRun(s);
  if (r.levels !== true) throw new Error('This saved run uses the old Classic rules, which are no longer supported. Abandon it and start a new run.');
  return r;
}
export function parseRun(s: string): RunState { const r = JSON.parse(s) as RunState; if (r.version !== 1) throw new Error('unsupported run version'); return r; }

export interface JumpSpec { gym?: number; node?: number; army?: { species: number; warlord?: number; link?: number }[]; items?: Record<number, number>; money?: number }
/** DEBUG: a run standing at stage `gym` (0 = Gym 1 .. 12 = Champion), node index `node`, with a chosen army, items and money; no starter / warrior pick. Default army: min(6, 2 + gym) random species at the stage's strength. */
export function runJumpTo(data: RunData, seed: number, j: JumpSpec = {}): RunState {
  const run = newRun(data, seed);
  placeAt(run, j.gym ?? 0, j.node ?? 0);
  run.phase = 'map'; run.start.starter = run.start.triple[0];
  const rng = stream(run, 0x7a3b);
  const army = j.army ?? Array.from({ length: Math.min(MAX_ARMY, 2 + run.stage) }, () => {
    const sp = data.species.filter(s => s.valid && !s.legend);
    const s = sp[randInt(rng, sp.length)];
    return { species: s.id, link: linkForStrength(s, nodeTarget(run.stage, 'trainer') - 20) };
  });
  for (const a of army.slice(0, MAX_ARMY)) {   // ROM rules, PAIR RULE: a debug unit without a chosen warrior gets the first type-match offer. LEVEL RULES: the same debug convenience through the holder model (a free-pool warrior unless `warlord` is given)
    if (run.levels) {
      const u = addUnit(run, data, a.species, -1, a.link ?? LINK_MAX), w = a.warlord ?? freeWarriorOffer(data, rng, 1, usedWarriors(run))[0].id;
      (run.warriors ??= []).push({ id: w, rank: 1, holder: u.uid }); syncHolders(run); continue;
    }
    const w = a.warlord ?? offerWarriors(data, a.species, rng, usedWarriors(run), 1)[0].id;
    addUnit(run, data, a.species, w, a.link ?? DEFAULT_LINK);
  }
  run.items = Object.fromEntries(Object.entries(j.items ?? {}).filter(([, n]) => n > 0).map(([k, n]) => [k, n]));
  run.money = j.money ?? 0;
  run.rival = createRival(run, data);
  return run;
}
