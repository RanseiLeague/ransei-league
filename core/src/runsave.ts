// Save codec for a single-player run (labs/singleplayer stores it in localStorage). Pure: no storage, no ROM data (ids and numbers only).
// The run engine is a pure function of RunState (seed + node seeds), and every pending choice (starter triple, warrior options, reward / wild picks,
// recruit offers, rival team) lives IN RunState, so saving the state alone makes rerolling on reload impossible: draws come out identical.
// Envelope: format tag + version + FNV checksum of the run JSON; a mismatch is reported (never thrown) so the UI can offer Abandon.
import { isDifficulty } from './difficulty.ts';
import { parseRun } from './run.ts';
import { cleanNickname } from './nickname.ts';
import type { RunState } from './run.ts';
import { validateWarriors } from './warriors.ts';
import { ROUTE_COUNT, HOME_PLACES } from './world_route.ts';

export const SAVE_FORMAT = 'conquest.sp.save';
/** Current save version. v1 = ROM-rules runs (flag off, pair rule). v2 = the first levels runs (optional level fields of army units, pair rule): REFUSED since v3 (warriors are run-owned items now; the old pair-rule saves cannot be read), with the 'version' message.
 *  v3 = levels runs with `RunState.warriors` (holder model): REFUSED since v4 (tutor / relearner nodes, `RunState.usedPools`, `RunUnit.forgotten`: a v3 map has none of the new nodes; start a new run).
 *  v4 = levels runs with tutor / relearner nodes: REFUSED since v5 (route graph: `RunNode.id / rank / lane / next`, `RunState.trail / options`; a v4 map is a bare chain without them; start a new run).
 *  v5 = levels runs with the fork-and-merge route graph: REFUSED since v6 (warrior bench: `RunState.warriors` may hold at most 2 unheld warriors, up to 8 owned, `RunState.wandering` section 'Bench and wandering warriors'; start a new run).
 *  v6 = levels runs with the warrior bench: REFUSED since v7 (type leaders: the Gym / Elite leaders are drawn per run seed; a v6 run's later bosses would change; start a new run).
 *  v7 = levels runs with type leaders: REFUSED since v8 (world map: `RunState.world` holds the run's route; Dragon is no Gym / Elite type any more, so a v7 run's bosses could change; start a new run).
 *  v8 = levels runs with the world route: REFUSED since v9 (a random HOME place: `RunState.world = { home, route }`, the starter pick and the first rival battle happen at home; a v8 run has no home; start a new run).
 *  v9 = levels runs with a random home place: REFUSED since v10 (run events: the maps carry `RunNode.ev` item gift / stone find / legendary nodes, `RunState.pending` kinds 'gift' / 'legend' 'Run events'; a v9 map has none; start a new run).
 *  v10 = levels runs with run events: REFUSED since v11 (difficulty: `RunState.difficulty` 'easy' | 'normal' | 'hard'; a v10 run has no difficulty and its enemy teams would be built without the selector; start a new run).
 *  v11 = levels runs with a difficulty: REFUSED since v12 (the 'rest' node type was removed, design choice not ROM 2026-12-06: a v11 map may hold rest nodes the UI no longer has; start a new run).
 *  v12 = levels runs without rest nodes: REFUSED since v13 (arena log: `RunState.arenaLog` holds the arena picked for every fight entered, design choice not ROM 2026-12-06; a v12 run would get other arenas mid-run; start a new run).
 *  v13 = levels runs with the arena log. encodeSave writes v13 for a levels run (or any unit with a `level`), v1 otherwise. */
export const SAVE_VERSION = 13;
/** Versions decodeSave refuses even though they are in range (see SAVE_VERSION). */
export const SAVE_VERSIONS_REFUSED: readonly number[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
export const SAVE_VERSION_MIN = 1;
export interface SaveSummary { stage: number; node: number; nodes: number; army: number[]; gold: number; seed: number; battles: number; phase: string }
export interface RunSave {
  format: typeof SAVE_FORMAT; v: number; savedAt: number;
  /** Screen the player was on (UI hint; the lab resumes by run state when it cannot restore that screen). */
  screen: string;
  /** A battle was started and not finished: resume at the start of that node (the request is a pure function of the run). */
  inBattle: boolean;
  summary: SaveSummary; sum: string; run: RunState;
}
export type DecodeResult = { ok: true; save: RunSave } | { ok: false; reason: 'empty' | 'corrupt' | 'version' | 'invalid'; message: string };

/** 32-bit FNV-1a over a string, two lanes (hex 16). */
export function checksum(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul((b + c + 1) | 0, 0x85ebca6b) ^ (b >>> 13); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
export const runChecksum = (run: RunState): string => checksum(JSON.stringify(run));

export function summarize(run: RunState): SaveSummary {
  return { stage: run.stage, node: run.node, nodes: run.nodes[run.stage]?.length ?? 0, army: run.army.map(u => u.species), gold: run.money, seed: run.seed, battles: run.battles, phase: run.phase };
}
/** A run worth saving: not over (a lost / won run clears the save). */
export const isSavable = (run: RunState): boolean => run.phase !== 'over' && run.status === 'active';

export function encodeSave(run: RunState, meta: { screen: string; savedAt?: number; inBattle?: boolean }): string {
  const v = run.levels || run.army.some(u => u.level !== undefined) ? SAVE_VERSION : SAVE_VERSION_MIN;   // a flag-off run with level fields cannot exist in the product; it is written as v3 too
  const save: RunSave = { format: SAVE_FORMAT, v, savedAt: meta.savedAt ?? Date.now(), screen: meta.screen, inBattle: !!meta.inBattle, summary: summarize(run), sum: runChecksum(run), run };
  return JSON.stringify(save);
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
/** Structural check of a RunState (enough that the screens cannot crash on it); returns a message or null. */
export function checkRun(r: unknown): string | null {
  if (!isObj(r)) return 'run is not an object';
  for (const k of ['seed', 'stage', 'node', 'nextUid', 'money', 'battles']) if (typeof r[k] !== 'number' || !Number.isFinite(r[k] as number)) return 'bad field ' + k;
  if (!['starter', 'warrior', 'map', 'over'].includes(r.phase as string)) return 'bad phase';
  if (!['active', 'won', 'lost'].includes(r.status as string)) return 'bad status';
  if (!Array.isArray(r.nodes) || r.nodes.length !== 13 || !r.nodes.every(Array.isArray)) return 'bad nodes';
  if (!Array.isArray(r.army) || r.army.length > 6 || !r.army.every(u => isObj(u) && typeof u.uid === 'number' && typeof u.species === 'number' && typeof u.link === 'number' && Array.isArray(u.bonus))) return 'bad army';
  if (r.levels === true) { const bad = validateWarriors(r as unknown as Pick<RunState, 'army' | 'warriors'>); if (bad) return 'warriors: ' + bad; }   // LEVEL RULES: the holder model
  else if (r.levels === undefined || r.levels === false) { const ws = (r.army as { warlord?: number }[]).map(u => u.warlord);   // ROM-rules run, PAIR RULE: every Pokemon has its own warrior
    if (ws.some(w => typeof w !== 'number' || w < 0) || new Set(ws).size !== ws.length) return 'pair rule violated (Pokemon without a warrior, or a warrior twice)'; }
  { const bad = (r.army as Record<string, unknown>[]).find(u => (u.level !== undefined && !(Number.isInteger(u.level) && (u.level as number) >= 1 && (u.level as number) <= 100)) || (u.xp !== undefined && !(typeof u.xp === 'number' && (u.xp as number) >= 0)) || (u.moves !== undefined && !(Array.isArray(u.moves) && u.moves.length === 4)) || (u.pendingMoves !== undefined && !Array.isArray(u.pendingMoves)));
    if (bad) return 'bad level fields'; }
  if ((r.army as Record<string, unknown>[]).some(u => u.gender !== undefined && !['male', 'female', 'genderless'].includes(u.gender as string))) return 'bad gender';
  if (r.levels !== undefined && typeof r.levels !== 'boolean') return 'bad levels flag';
  if (r.difficulty !== undefined && !isDifficulty(r.difficulty)) return 'bad difficulty';
  if (r.pendingLevelUps !== undefined && !(Array.isArray(r.pendingLevelUps) && r.pendingLevelUps.every(x => isObj(x) && typeof x.uid === 'number' && Array.isArray(x.events)))) return 'bad level fields';
  if (r.wandering !== undefined && !(isObj(r.wandering) && Number.isInteger(r.wandering.uid) && Number.isInteger(r.wandering.warrior))) return 'bad wandering';
  if (r.world !== undefined && !(isObj(r.world) && HOME_PLACES.includes(r.world.home as number) && Number.isInteger(r.world.route) && (r.world.route as number) >= 0 && (r.world.route as number) < ROUTE_COUNT)) return 'bad world';
  if (r.debug !== undefined && !(isObj(r.debug) && Number.isInteger(r.debug.jumps) && Array.isArray(r.debug.log) && r.debug.log.every(x => typeof x === 'string'))) return 'bad debug';
  if (r.usedPools !== undefined && !(Array.isArray(r.usedPools) && r.usedPools.every(x => typeof x === 'string'))) return 'bad usedPools';
  if ((r.army as Record<string, unknown>[]).some(u => u.forgotten !== undefined && !(Array.isArray(u.forgotten) && u.forgotten.every(m => typeof m === 'number' || typeof m === 'string')))) return 'bad forgotten';
  if (isObj(r.pending) && ((r.pending.kind === 'tutor' && !(r.pending.pool === null || typeof r.pending.pool === 'string')) || !['reward', 'wild', 'recruit', 'warriorCamp', 'tutor', 'relearner', 'gameCorner', 'gift', 'legend'].includes(r.pending.kind as string))) return 'bad pending';
  if (isObj(r.pending) && r.pending.kind === 'gameCorner') { const g = r.pending as Record<string, unknown>; if (!(Array.isArray(g.rolls) && g.rolls.length === 3 && g.rolls.every(x => x === 0 || x === 1) && Array.isArray(g.picks) && g.picks.every(x => x === 0 || x === 1) && Number.isInteger(g.round) && (g.round as number) >= 0 && (g.round as number) <= 3 && typeof g.pot === 'number' && (g.pot as number) >= 0 && typeof g.stake === 'number' && ['stake', 'play', 'lost', 'cashed'].includes(g.phase as string))) return 'bad pending'; }
  if (isObj(r.pending) && r.pending.kind === 'gift' && !(Array.isArray(r.pending.options) && r.pending.options.length >= 1 && r.pending.options.every(x => typeof x === 'number' || typeof x === 'string') && ['item', 'stone'].includes(r.pending.source as string))) return 'bad pending';
  if (isObj(r.pending) && r.pending.kind === 'legend' && !(Number.isInteger(r.pending.species) && Number.isInteger(r.pending.level))) return 'bad pending';
  if (!isObj(r.items) || !isObj(r.start) || !Array.isArray((r.start as Record<string, unknown>).triple) || !Array.isArray(r.log)) return 'bad items / start / log';
  if ((r.nodes as Record<string, unknown>[][]).some(seg => seg.some(n => isObj(n) && n.ev !== undefined && !['gift', 'stone', 'legend'].includes(n.ev as string)))) return 'bad route graph';
  { const nodes = r.nodes as Record<string, unknown>[][], trail = r.trail;
    if (!Array.isArray(trail) || trail.length !== 13 || !trail.every((t, s) => Array.isArray(t) && t.every(id => Number.isInteger(id) && id >= 0 && id < nodes[s].length))) return 'bad trail';
    if (!nodes.every(seg => seg.every((n, i) => isObj(n) && n.id === i && Array.isArray(n.next) && (n.next as unknown[]).every(j => Number.isInteger(j) && (j as number) > i && (j as number) < seg.length)))) return 'bad route graph';
    if (r.options !== undefined && !(Array.isArray(r.options) && r.options.every(id => Number.isInteger(id) && id >= 0 && id < nodes[r.stage as number]?.length))) return 'bad options'; }
  if ((r.stage as number) < 0 || (r.stage as number) > 12 || (r.node as number) < 0 || (r.node as number) >= (r.nodes as unknown[][])[r.stage as number].length) return 'stage / node out of range';
  return null;
}

/** NICKNAMES: drop anything in a loaded run that is not a valid nickname / pending uid (hand-edited or corrupt data). Idempotent. */
export function sanitizeNicknames(run: RunState): void {
  for (const u of run.army) { const n = cleanNickname(u.nickname, true); if (n) u.nickname = n; else delete u.nickname; }
  if (run.namePending) { const ids = new Set(run.army.map(u => u.uid)); const p = Array.isArray(run.namePending) ? run.namePending.filter(x => Number.isInteger(x) && ids.has(x)) : []; if (p.length) run.namePending = p; else delete run.namePending; }
}
/** Decode + validate. Never throws. Unknown / newer versions -> 'version'; broken JSON, checksum or structure -> 'corrupt' / 'invalid'. */
export function decodeSave(text: string | null | undefined): DecodeResult {
  if (text == null || text === '') return { ok: false, reason: 'empty', message: 'no save' };
  let o: unknown;
  try { o = JSON.parse(text); } catch { return { ok: false, reason: 'corrupt', message: 'not valid JSON' }; }
  if (!isObj(o) || o.format !== SAVE_FORMAT) return { ok: false, reason: 'invalid', message: 'not a Ransei League run save' };
  if (typeof o.v !== 'number' || !Number.isInteger(o.v) || o.v < SAVE_VERSION_MIN || o.v > SAVE_VERSION || SAVE_VERSIONS_REFUSED.includes(o.v)) return { ok: false, reason: 'version', message: 'save version ' + String(o.v) };
  const bad = checkRun(o.run);
  if (bad) return { ok: false, reason: 'corrupt', message: bad };
  const run = o.run as RunState;
  if (run.version !== 1) return { ok: false, reason: 'version', message: 'run version ' + String(run.version) };
  if (o.sum !== runChecksum(run)) return { ok: false, reason: 'corrupt', message: 'checksum mismatch' };
  sanitizeNicknames(run);   // NICKNAMES: cleaned AFTER the checksum (the stored text is what was saved); the optional fields keep v13 saves valid, no version bump
  if (typeof o.screen !== 'string' || typeof o.savedAt !== 'number') return { ok: false, reason: 'corrupt', message: 'bad envelope' };
  return { ok: true, save: { format: SAVE_FORMAT, v: o.v, savedAt: o.savedAt, screen: o.screen, inBattle: !!o.inBattle, summary: summarize(run), sum: o.sum as string, run } };
}
/** Round trip of the engine's own text form (kept next to the codec so tests can compare). */
export const cloneRun = (run: RunState): RunState => parseRun(JSON.stringify(run));
