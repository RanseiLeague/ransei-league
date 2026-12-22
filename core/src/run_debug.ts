// DEBUG RUN SETUP (design choice, not ROM 'Debug jumps'): a pure function that turns a levels run into a valid run standing at any point of the game WITH a leveled-up team,
// so late-game content (Gyms, the League, legendary events, warrior forms) can be tested quickly. Reachable only from the Debug tab (Konami code); a normal run never calls anything here.
// The result is an ordinary run: same seed, same map, same leader draws, same home place and starter triple (only the army, bag, money, position and rival are rebuilt), `checkRun` passes, it saves and
// resumes, and the next stages play normally. It records itself in `RunState.debug` (Run info shows 'debug-modified run').
// Team levels follow the pacing target of the design (median FIELDED level of the average player at each boss, xpMultiplier 6.4); species are drawn from the run seed.
import { BONUS, LINK_MAX, freeWarriorOffer, mixSeed, shuffle, streamFrom } from './run_data.ts';
import type { RunData } from './run_data.ts';
import { GROWTH } from './growth.ts';
import { cfgOf, enemyFormAt, freshLevelFields, levelsOf, rollGender, scaleGold, speciesMinLevel, START_LEVEL } from './run_levels.ts';
import type { Rng } from './rng.ts';
import { createRival } from './rival.ts';
import { generateRouteMap, newRun, placeAt, STAGES, GYMS, MAX_ARMY } from './run.ts';
import type { RunNode, RunState, RunUnit } from './run.ts';
import { DEFAULT_ROUTE_RULES } from './route_rules.ts';
import { BENCH_MAX, syncHolders, upgradeWarriorRanks, WARRIOR_MAX } from './warriors.ts';
import { levelsStock, itemEnabled } from './store.ts';
import { usableStones } from './run_events.ts';
import type { MoveKey } from './xp.ts';

/** Median FIELDED level of the average player at the boss of each stage (Gym 1..8, Elite 1..4, Champion): the 'average, after' design table; Elite 2 / 3 interpolated between the table's Elite 1 and Elite 4. */
export const DEBUG_BOSS_LEVELS: readonly number[] = [13.7, 16.9, 20.1, 24.0, 28.9, 33.8, 39.3, 45.4, 47.2, 49.3, 51.4, 53.5, 55.6];
/** Team size of a normal run by stage (9.13 'about 6 units by Gym 3 to 4'); the opening of a run is the starter alone. */
export const DEBUG_TEAM_SIZES: readonly number[] = [2, 3, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6];
/** Gold of a normal run when it reaches a stage: DEBUG_GOLD_BASE gold (before the multiplier) per cleared stage plus a start purse, then times `goldMult` (cfg, 9.x gold): about what a player holds after shopping. */
export const DEBUG_GOLD_PER_STAGE = 2500, DEBUG_GOLD_START = 1000;
/** The standard bag: every healing / cure item of the shop's 'always' section the stage has unlocked, this many each, plus one of each stone a team member can use (at most DEBUG_BAG_STONES). */
export const DEBUG_BAG_EACH = 5, DEBUG_BAG_STONES = 3;

export type DebugNodeKind = 'battle' | 'rival' | 'wild' | 'shop' | 'event' | 'gift' | 'stone' | 'legend' | 'camp' | 'gamecorner' | 'tutor' | 'relearner';
/** Where in the stage the run stands: the entry (node 0), the boss, or the first node of a kind (a node of that kind is made out of a plain Route when the map has none in that stage; recorded in the debug log). */
export type DebugWhere = 'entry' | 'boss' | { kind: DebugNodeKind };
export interface DebugCustomUnit { species: number; level: number; /** up to 4 move keys; each must be a level-up move at or below the level, or a TM of the species. Absent = the latest four level-up moves. */ moves?: MoveKey[]; /** held item (Item.dat index) */ item?: number }
export interface DebugTeam {
  mode: 'auto' | 'custom'; /** auto: 1..6, default by stage (DEBUG_TEAM_SIZES) */ size?: number; /** auto: mean level of the team, default by stage (DEBUG_BOSS_LEVELS); the units spread +-1 level apart around it */ level?: number;
  /** custom: the units (1..6) */ units?: DebugCustomUnit[];
  /** warriors held (default one per unit) and on the bench (default 1, at most BENCH_MAX); wardrobe forms follow the holders' levels */ warriors?: number; bench?: number;
}
export interface DebugJumpSpec { stage: number; where?: DebugWhere; team?: DebugTeam; /** default by stage (scaleGold of DEBUG_GOLD_*) */ money?: number; /** 'standard' (default) or 'none' */ bag?: 'standard' | 'none' }
export const DEBUG_NODE_KINDS: readonly DebugNodeKind[] = ['battle', 'rival', 'wild', 'shop', 'event', 'gift', 'stone', 'legend', 'camp', 'gamecorner', 'tutor', 'relearner'];

const isBattle = (n: RunNode): boolean => n.type === 'trainer' || n.type === 'gym' || n.type === 'elite' || n.type === 'champion';
const matches = (n: RunNode, k: DebugNodeKind): boolean => {
  const plain = n.type === 'event' && !n.gc && !n.camp && !n.ev;
  switch (k) {
    case 'battle': return n.type === 'trainer' && n.rival === undefined;
    case 'rival': return n.type === 'trainer' && n.rival !== undefined;
    case 'wild': case 'shop': case 'tutor': case 'relearner': return n.type === k;
    case 'event': return plain;
    case 'gift': case 'stone': case 'legend': return n.type === 'event' && n.ev === k;
    case 'camp': return n.type === 'event' && !!n.camp;
    case 'gamecorner': return n.type === 'event' && !!n.gc;
  }
};
/** Make node `n` of kind `k` (a non-boss, non-battle plain Route turned into it). */
function makeKind(n: RunNode, k: DebugNodeKind): void {
  delete n.ev; delete n.camp; delete n.gc; delete n.rival;
  if (k === 'wild' || k === 'shop' || k === 'tutor' || k === 'relearner') n.type = k;
  else { n.type = 'event'; if (k === 'gift' || k === 'stone' || k === 'legend') n.ev = k; else if (k === 'camp') n.camp = true; else if (k === 'gamecorner') n.gc = true; }
}
/** The node id to stand on and a note when the map had to be edited. Throws for a kind that cannot exist in the stage. */
function pickNode(run: RunState, stage: number, where: DebugWhere): { id: number; note?: string } {
  const seg = run.nodes[stage];
  if (where === 'entry') return { id: 0 };
  if (where === 'boss') return { id: seg.length - 1 };
  const k = where.kind;
  if (stage >= GYMS) throw new Error('the League stages hold only their boss: no ' + k + ' node');
  if (k === 'battle' || k === 'rival') { const id = seg.findIndex(n => matches(n, k)); if (id < 0) throw new Error('no ' + k + ' node in this stage'); return { id }; }
  const have = seg.findIndex(n => matches(n, k)); if (have >= 0) return { id: have };
  const spare = [...seg.keys()].filter(i => i > 0 && i < seg.length - 1 && (seg[i].type === 'wild' || seg[i].type === 'shop' || (seg[i].type === 'event' && !seg[i].gc && !seg[i].camp && !seg[i].ev)));
  if (!spare.length) throw new Error('no plain Route in this stage to make a ' + k + ' node from');
  makeKind(seg[spare[0]], k);
  return { id: spare[0], note: `node ${spare[0]} made a ${k} node` };
}

/** Mean level a normal player has at (stage, where): the boss table at the boss, the previous boss's level at the entry, in between by the share of the stage walked (level-based). */
export function debugMeanLevel(stage: number, where: DebugWhere, nodeId: number, nodeCount: number): number {
  const cur = DEBUG_BOSS_LEVELS[stage], prev = stage === 0 ? START_LEVEL : DEBUG_BOSS_LEVELS[stage - 1];
  if (where === 'boss') return cur;
  if (where === 'entry' || nodeCount <= 1) return prev;
  return prev + (cur - prev) * Math.min(1, nodeId / (nodeCount - 1));
}
/** Default team size of a normal run at (stage, where): the starter alone at the very start. */
export const debugTeamSize = (stage: number, where: DebugWhere): number => stage === 0 && where === 'entry' ? 1 : DEBUG_TEAM_SIZES[stage];

const makeUnit = (run: RunState, data: RunData, species: number, level: number, moves?: MoveKey[], item?: number): RunUnit => {
  const f = freshLevelFields(data, species, level), u: RunUnit = { uid: run.nextUid++, species, warlord: -1, link: LINK_MAX, grade: GROWTH.grade, bonus: [...BONUS], ...f, gender: rollGender(run, data, species, run.nextUid - 1) };
  if (moves) u.moves = [...moves, null, null, null, null].slice(0, 4);
  if (item !== undefined) u.item = item;
  return u;
};
/** The first species the seeded draw offers for a line: base forms (no pre-evolution) that are valid, not legendary, evolved to the form of `level` (Gen V rules via enemyFormAt), with at least one damaging move at that level. */
function autoTeam(run: RunState, data: RunData, rng: Rng, levels: number[]): { species: number; level: number }[] {
  const rl = levelsOf(data), out: { species: number; level: number }[] = [], dexes = new Set<number>();
  const pool = shuffle(rng, data.species.filter(s => s.valid && !s.legend && rl.design[s.id] && speciesMinLevel(rl, s.id) <= 1 && !s.baby));
  const starter = run.start.triple[0]; if (starter !== undefined) pool.unshift(data.species[starter]);   // unit 0 = the run's own starter line
  for (const lv of levels) {
    for (let i = 0; i < pool.length; i++) {
      const s = pool[i], sp = enemyFormAt(rl, s.id, lv), d = rl.design[sp]?.dex ?? -sp - 1, dex0 = rl.design[s.id]?.dex ?? -s.id - 1;
      if (dexes.has(dex0) || dexes.has(d) || !data.species[sp]?.valid || data.species[sp].legend) continue;
      if (speciesMinLevel(rl, sp) > lv) continue;
      const mv = freshLevelFields(data, sp, lv).moves;
      if (!mv.some(m => m !== null && rl.damagingMoves.has(m))) continue;
      dexes.add(dex0); dexes.add(d); pool.splice(i, 1); out.push({ species: sp, level: lv }); break;
    }
  }
  if (out.length < levels.length) throw new Error('not enough species for a team of ' + levels.length);
  return out;
}
/** Levels of an n-unit team around `mean`, one level apart, highest first: n=6 -> mean +2.5 .. -2.5 (rounded). Clamped to [1, max]. */
export const debugSpread = (mean: number, n: number, max = 100): number[] => Array.from({ length: n }, (_, i) => Math.max(1, Math.min(max, Math.round(mean + (n - 1) / 2 - i))));

/** The debug-modified copy of `run` standing at `spec`. Pure (the input is not changed); deterministic per (run seed, spec). Throws on a spec that is not legal (see DebugTeam). */
export function debugJump(run: RunState, data: RunData, spec: DebugJumpSpec): RunState {
  if (!run.levels) throw new Error('debug jumps need a levels run');
  const rl = levelsOf(data), cfg = cfgOf(data);
  const stage = Math.floor(spec.stage); if (!(stage >= 0 && stage < STAGES)) throw new Error('stage out of range 0..' + (STAGES - 1));
  const where = spec.where ?? 'entry', tm = spec.team ?? { mode: 'auto' as const };
  // a fresh run of the same seed (map, leaders, world) with the original starter triple; only the army / bag / money / position / rival are rebuilt
  const out = newRun(data, run.seed, [], { levels: true, ...(run.difficulty ? { difficulty: run.difficulty } : {}) });
  out.nodes = generateRouteMap(run.seed, data.routeRules ?? DEFAULT_ROUTE_RULES, true); out.trail = out.nodes.map(() => []);
  out.start = { triple: [...run.start.triple], starter: run.start.triple[0], warriors: [] };
  if (run.world) out.world = { ...run.world };
  const notes: string[] = [], { id, note } = pickNode(out, stage, where); if (note) notes.push(note);
  placeAt(out, stage, id);
  const mean = debugMeanLevel(stage, where, id, out.nodes[stage].length);
  // ---- team
  const rng = streamFrom(mixSeed(run.seed, 0xdeb06 ^ stage)).rng;
  const maxLevel = cfg.maxLevel;
  let specs: { species: number; level: number; moves?: MoveKey[]; item?: number }[];
  if (tm.mode === 'custom') {
    const us = tm.units ?? []; if (us.length < 1 || us.length > MAX_ARMY) throw new Error('a custom team has 1..' + MAX_ARMY + ' units');
    specs = us.map(u => {
      const lv = Math.floor(u.level); if (!(lv >= 1 && lv <= maxLevel)) throw new Error('level out of range 1..' + maxLevel);
      const sp = data.species[u.species]; if (!sp?.valid || !rl.design[u.species]) throw new Error('unknown species ' + u.species);
      if (speciesMinLevel(rl, u.species) > lv) throw new Error(sp.name + ' cannot be this form at level ' + lv);
      if (u.moves) {
        const dex = rl.design[u.species].dex, ls = dex !== undefined ? rl.learnsets[dex] : undefined, legal = new Set<MoveKey>([...(ls?.level ?? []).filter(r => r.lv <= lv).map(r => r.move), ...(ls?.tm ?? [])]);
        if (u.moves.length > 4 || u.moves.some(m => !legal.has(m))) throw new Error('illegal move for ' + sp.name);
      }
      if (u.item !== undefined && !data.items[u.item]?.valid) throw new Error('unknown item ' + u.item);
      return { species: u.species, level: lv, moves: u.moves, item: u.item };
    });
  } else {
    const n = Math.floor(tm.size ?? debugTeamSize(stage, where)); if (!(n >= 1 && n <= MAX_ARMY)) throw new Error('team size 1..' + MAX_ARMY);
    const m = tm.level ?? mean; if (!(m >= 1 && m <= maxLevel)) throw new Error('level out of range 1..' + maxLevel);
    specs = autoTeam(out, data, rng, debugSpread(m, n, maxLevel));
  }
  out.army = []; out.nextUid = 1;
  for (const s of specs) out.army.push(makeUnit(out, data, s.species, s.level, s.moves, s.item));
  // ---- a Stone find node only stays a stone find when a team member can use a stone (run_events openRunEvent turns it into an item gift otherwise): give the debug team one such unit
  if (typeof where !== 'string' && where.kind === 'stone' && !usableStones(out, data).length) {
    const lv = out.army.length ? out.army[Math.floor(out.army.length / 2)].level ?? 1 : 1, byDex = new Map(Object.entries(rl.design).filter(([, d]) => d.dex !== undefined).map(([i, d]) => [d.dex!, Number(i)]));
    const line = (d: number): Set<number> => { const seen = new Set([d]); for (let grew = true; grew;) { grew = false; for (const e of rl.evolutions) if ((seen.has(e.from) !== seen.has(e.to))) { seen.add(e.from); seen.add(e.to); grew = true; } } return seen; };   // every dex number of d's evolution line
    const mine = new Set(out.army.flatMap(u => [...line(rl.design[u.species].dex ?? -1)]));
    for (const r of rl.evolutions) {
      if (mine.has(r.from)) continue;
      if (r.kind !== 'stone' || r.item === undefined || !itemEnabled(data, r.item)) continue;
      const sp = byDex.get(r.from); if (sp === undefined || !data.species[sp]?.valid || data.species[sp].legend || speciesMinLevel(rl, sp) > lv) continue;
      const u = makeUnit(out, data, sp, lv); if (out.army.length < MAX_ARMY) out.army.push(u); else out.army[out.army.length - 1] = u;
      notes.push(`${data.species[sp].name} joined the team so the stone find can use a stone`); break;
    }
  }
  // ---- warriors: held by the first units, then the bench; forms follow the holders' levels
  const held = Math.max(0, Math.min(out.army.length, Math.floor(tm.warriors ?? out.army.length))), bench = Math.max(0, Math.min(BENCH_MAX, Math.floor(tm.bench ?? 1)));
  out.warriors = []; const taken = new Set<number>();
  for (let i = 0; i < Math.min(WARRIOR_MAX, held + bench); i++) {
    const w = freeWarriorOffer(data, rng, 1, taken)[0]; taken.add(w.id);
    out.warriors.push({ id: w.id, rank: 1, holder: i < held ? out.army[i].uid : null });
  }
  syncHolders(out); upgradeWarriorRanks(out, data); delete out.wardrobe;
  // ---- bag + money
  out.items = {};
  if ((spec.bag ?? 'standard') === 'standard') {
    for (const s of levelsStock(out, data, () => undefined)) if (s.section === 'always' && typeof s.item === 'number' && itemEnabled(data, s.item)) out.items[s.item] = DEBUG_BAG_EACH;
    for (const st of usableStones(out, data).slice(0, DEBUG_BAG_STONES)) out.items[st] = (out.items[st] ?? 0) + 1;
  }
  out.money = Math.max(0, Math.floor(spec.money ?? scaleGold(cfg, DEBUG_GOLD_START + DEBUG_GOLD_PER_STAGE * stage)));
  // ---- progress counters + rival (the rival is built after the warriors so it never takes one of them)
  let fought = 0; for (let s = 0; s < stage; s++) fought += out.nodes[s].filter(isBattle).length;   // every earlier stage counts as fully fought
  fought += (out.trail[stage] ?? []).filter(i => isBattle(out.nodes[stage][i])).length; out.battles = fought;
  out.phase = 'map'; out.status = 'active'; out.pending = null; out.rival = createRival(out, data);
  const where_ = typeof where === 'string' ? where : where.kind;
  out.debug = { jumps: (run.debug?.jumps ?? 0) + 1, log: [...(run.debug?.log ?? []), `stage ${stage} ${where_}, ${tm.mode} team of ${out.army.length} (mean level ${Math.round(out.army.reduce((a, u) => a + (u.level ?? 0), 0) / out.army.length)})${notes.length ? '; ' + notes.join('; ') : ''}`].slice(-10) };
  out.log.push('Debug jump: ' + out.debug.log[out.debug.log.length - 1]);
  return out;
}
