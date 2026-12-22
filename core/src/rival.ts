// The Rival (single-player, user design 2026-11-08): a trainer who picks one of the 2 starters the player did NOT take and recurs at set
// points of the run (RIVAL_MEETINGS). His starter line keeps growing (Link / stats by Gym per the growth model, evolution by the ROM rules through evolutionOf) and he adds
// Pokemon between meetings up to the army-size ramp. Labels: [G] = design value (not ROM). Pure + deterministic: every draw comes from streams seeded by (run seed, salt).
import { randInt } from './rng.ts';
import { GROWTH, linkGain, statGain } from './growth.ts';
import { evolutionOf } from './evolution.ts';
import type { RunData, RunSpecies } from './run_data.ts';
import { BONUS, LINK_MAX, LINK_MIN, growLink, linkForStrength, mixSeed, shuffle, starterLink, streamFrom, strengthAt, offerWarriors } from './run_data.ts';
import { trainersFought } from './route_graph.ts';
import { MAX_ARMY, nodeTarget, enemyCount, usedWarriors } from './run.ts';
import type { RunLevelsData } from './run_levels.ts';
import { nodeLevel, playerTeam, dynamicSize, enemyLevelTargets, armyLevelList, speciesMaxLevel, cfgOf, runGold, levelEnemyCount, partyLevel, levelsOf, speciesMinLevel, enemyFitsLevel, enemyFormAt, freshLevelFields, START_LEVEL } from './run_levels.ts';
import { evolutionsAtBattleEnd } from './evolution.ts';
import type { LevelProgress } from './xp.ts';
import type { BattleRequest, RunNode, RunState, RunUnit, UnitSpec } from './run.ts';

/** Where the rival is met [G]: `stage` = segment (0 = the Gym 1 segment, so "after Gym n" = stage n), `node` = index in the segment; omitted = the segment's last trainer node (the fight right before the leader),
 *  `insert` = a new trainer node is added at that index (segments without a trainer: Elite 1's, "before the Elite 4"). Meeting 0 is always node 1 of segment 1. */
export interface RivalMeeting { stage: number; node?: number; insert?: number }
export const RIVAL_MEETINGS: RivalMeeting[] = [{ stage: 0, node: 0 }, { stage: 1 }, { stage: 2 }, { stage: 4 }, { stage: 6 }, { stage: 7 }];   // the sixth meeting is the last trainer of the Gym 8 segment (the Elite stretch holds boss Routes only)
export const RIVAL = {
  /** Rival unit strength = the trainer target of the stage * scale: slightly above a trainer, below a Gym leader (the player's expected strength tracks that curve). */
  scale: 1.10,
  /** TUTORIAL [G, design choice, not ROM]: extra strength factor per meeting index (missing = 1). Meeting 0 is an easy fight a fresh starter wins without Link growth. */
  meetingScale: [0.55] as number[],
  /** Meetings (index) after which one new Pokemon joins his team, while the army ramp allows [G]. */
  addAt: [1, 2, 3, 4, 5],
  /** New team members start at this fraction of the meeting's target strength (like recruits). */
  newFrac: 0.85,
  /** A starter's warrior must link the rival's starter at least this high (else the best-link warrior is used instead). */
  minLink: 50,
  /** Win reward [G]: extra gold = trainer reward * goldMult, Link steps (the 'trainer' gain of the stage) on every army unit. */
  reward: { goldMult: 1.0, link: true },
  /** The Link of his units may differ from the curve by this much (strength factor): growth by Gym is kept inside [lo, hi] * target. */
  band: { lo: 0.95, hi: 1.10 },
};
export interface RivalLogEntry { meeting: number; stage: number; won: boolean }
export interface RivalState {
  name: string; /** the rival's own starter (first stage; team[0] is its current form) */ starter: number; warlord: number;
  team: RunUnit[]; nextUid: number;
  /** meetings prepared (growth applied) so far, and the stage of the last one */
  prepared: number; lastStage: number; log: RivalLogEntry[];
}

const stream = (run: Pick<RunState, 'seed'>, salt: number) => streamFrom(mixSeed(run.seed, salt)).rng;
const capOf = (data: RunData, species: number, warlord: number): number => warlord >= 0 ? (data.warlords[warlord]?.maxSync[species] ?? 100) : 100;

/** RULE (user 2026-11-08): the rival chooses ONCE, right after the player's pick (the player never chooses for him). Starter = one of the 2 triple starters the player did not take, by tier:
 *  1. one of its types is SUPER EFFECTIVE against the player's starter (RunData.typeEff > 100); 2. else one that is NOT weak to the player's starter's types; 3. else any. Seeded random inside the tier.
 *  His warrior = the same type-match offer as any pair (offerWarriors, minus the player's warriors), a seeded pick among the offered ones that link the starter >= RIVAL.minLink (else the first). Name = 'Rival <warrior>'. */
export function rivalStarterTier(data: RunData, cand: number, playerStarter: number): 1 | 2 | 3 {
  const eff = data.typeEff; if (!eff) return 2;
  const ct = data.species[cand].types, pt = data.species[playerStarter].types;
  if (ct.some(t => eff(t, pt) > 100)) return 1;
  return pt.some(t => eff(t, ct) > 100) ? 3 : 2;
}
export function createRival(run: Pick<RunState, 'seed' | 'start' | 'army'>, data: RunData): RivalState {
  const rng = stream(run, 0x71fa1);
  const others = run.start.triple.filter(s => s !== run.start.starter);
  const tiers = others.map(c => rivalStarterTier(data, c, run.start.starter)), best = Math.min(...tiers, 3);
  const pool = others.filter((_, i) => tiers[i] === best), starter = pool.length ? pool[randInt(rng, pool.length)] : run.start.triple[0];
  const offer = offerWarriors(data, starter, rng, usedWarriors(run), 3), good = offer.filter(w => w.maxSync[starter] >= RIVAL.minLink), from = good.length ? good : offer;
  const warlord = from[randInt(rng, from.length)].id;
  return { name: 'Rival ' + (data.warlords[warlord]?.name ?? 'Rival'), starter, warlord, team: [], nextUid: 1, prepared: 0, lastStage: -1, log: [] };
}

/** Mark the rival nodes (RIVAL_MEETINGS) on a generated node list: trainer nodes carrying `rival` = meeting index. Segments without a trainer get an inserted node. */
export function markRivalNodes(nodes: RunNode[][], seed: number, meetings: RivalMeeting[] = RIVAL_MEETINGS): RunNode[][] {
  meetings.forEach((m, i) => {
    const seg = nodes[m.stage]; if (!seg) return;
    const last = seg.map(n => n.type).lastIndexOf('trainer');
    if (m.insert !== undefined || (m.node === undefined && last < 0)) seg.splice(m.insert ?? 0, 0, { type: 'trainer', seed: mixSeed(seed, (m.stage << 8) | 0xf0 | i), rival: i });
    else { const k = m.node ?? last, n = seg[k]; n.type = 'trainer'; n.rival = i; }
  });
  return nodes;
}

const meetingOf = (node: RunNode): number => node.rival ?? -1;
const trainerOrdinal = (run: RunState): number => trainersFought(run);

/** Evolve every team member that meets its ROM condition now (items / JoinOffer excluded). */
function evolveTeam(r: RivalState, data: RunData, stage: number): void {
  for (const u of r.team) for (let k = 0; k < 2; k++) {
    const e = evolutionOf(u, { data, stage, allowItemOffer: false }); if (!e) break;
    u.species = e.to; u.link = Math.min(u.link, capOf(data, u.species, u.warlord));
  }
}
/** Growth applied once per meeting, from the last meeting's stage to this one: each finished segment gives its trainer fights + boss win (Link and stat gains of the growth model), then evolution,
 *  then Link is kept inside the curve band, then one new Pokemon joins at RIVAL.addAt meetings while the army ramp allows. Idempotent per meeting. */
export function prepareMeeting(run: RunState, data: RunData, meeting: number): RivalState {
  const r = run.rival ?? (run.rival = createRival(run, data));
  if (r.prepared > meeting) return r;
  const stage = run.stage, ord = trainerOrdinal(run);
  const target = Math.round(nodeTarget(stage, 'trainer', GROWTH, ord) * RIVAL.scale * (RIVAL.meetingScale[meeting] ?? 1));
  const rng = stream(run, 0x71fa2 + meeting);
  if (!r.team.length) {
    const cap = capOf(data, r.starter, r.warlord);
    r.team.push({ uid: r.nextUid++, species: r.starter, warlord: r.warlord, link: Math.min(cap, Math.max(starterLink(data, r.starter), 0)), grade: GROWTH.grade, bonus: [...BONUS] });
  } else {
    for (let s = Math.max(0, r.lastStage); s < stage; s++) {
      const lg = GROWTH.pacing.layout.filter(t => t === 'trainer').length * linkGain(GROWTH, 'trainer', s) + linkGain(GROWTH, 'boss', s), sg = statGain(GROWTH, true, s);
      for (const u of r.team) { u.link = growLink(u.link, lg, capOf(data, u.species, u.warlord)); if (sg) u.bonus = u.bonus.map(b => Math.min(GROWTH.stat.cap, b + sg)); }
    }
  }
  if (meeting > 0 && !run.levels) evolveTeam(r, data, stage);   // levels run: the line evolves by level at fight time (rivalBattleRequest)   // the first meeting is always the unevolved starter
  for (const u of r.team) {   // keep strength inside the band of the curve (never lower than grown)
    const sp = data.species[u.species], cap = capOf(data, u.species, u.warlord);
    const floor = (RIVAL.meetingScale[meeting] ?? 1) < 1 ? 1 : LINK_MIN;   // the tutorial meeting may go below the usual Link floor
    const lo = linkForStrength(sp, Math.round(target * RIVAL.band.lo), floor, cap, u.bonus), hi = linkForStrength(sp, Math.round(target * RIVAL.band.hi), floor, cap, u.bonus);
    u.link = Math.min(hi, Math.max(lo, u.link));
  }
  const size = run.levels ? Math.min(MAX_ARMY, playerTeam(run.army).n) : enemyCount(stage, 'trainer', ord);   // levels: the roster grows to EXACTLY the player's team size (9.16)
  for (let k = 0; k < (run.levels ? MAX_ARMY : 1) && (run.levels ? meeting > 0 : RIVAL.addAt.includes(meeting)) && r.team.length < Math.min(size, MAX_ARMY); k++) {
    const taken = new Set(r.team.map(u => u.species)), tl = run.levels ? playerTeam(run.army).highest : 0;
    const pool = data.species.filter(s => s.valid && !s.legend && s.catchRate > 0 && !taken.has(s.id) && (!run.levels || enemyFitsLevel(levelsOf(data), s, tl)));   // levels run: gated by level
    const t = Math.round(target * RIVAL.newFrac), fit = pool.filter(s => strengthAt(s, LINK_MIN) <= t && strengthAt(s, LINK_MAX) >= t), from = fit.length ? fit : pool;
    const sp: RunSpecies = from[randInt(rng, from.length)];
    const wl = offerWarriors(data, sp.id, rng, usedWarriors(run), 3);   // PAIR RULE: the new Pokemon comes with a warrior no pair of the run uses
    const warlord = wl[randInt(rng, wl.length)].id;
    r.team.push({ uid: r.nextUid++, species: sp.id, warlord, link: linkForStrength(sp, t, LINK_MIN, capOf(data, sp.id, warlord)), grade: GROWTH.grade, bonus: [...BONUS] });
  }
  r.prepared = meeting + 1; r.lastStage = stage;
  return r;
}

/**
 * TUTORIAL kit [D, design choice not ROM, 9.14]: the meeting-0 rival Pokemon must know a NON-damaging move (the tutorial AI prefers those, ai.ts). When its Gen V kit at its level has none, its earliest learnset move that is not
 * damaging (design power 0, `damagingMoves`; Leer / Growl / Tail Whip / String Shot / Harden ...) replaces the LAST filled slot (or fills an empty one). Mutates `moves`. Species with no such move up to level 10 stay as they are.
 */
export function tutorialStatusMove(rl: RunLevelsData, species: number, level: number, moves: (number | null)[]): void {
  const dmg = rl.damagingMoves; if (!dmg) return;
  if (moves.some(mv => mv !== null && !dmg.has(mv))) return;
  const ls = rl.learnsets[rl.design[species]?.dex ?? -1]; if (!ls) return;
  const row = ls.level.filter(r => !dmg.has(r.move) && !moves.includes(r.move) && r.lv <= Math.max(level, 10)).sort((a, b) => a.lv - b.lv)[0]; if (!row) return;
  const empty = moves.indexOf(null);
  if (empty >= 0) moves[empty] = row.move; else moves[moves.length - 1] = row.move;
}

/** The battle request of the current (rival) node. Fields min(team, army ramp) units, starter first; strength = the stage's trainer target * RIVAL.scale. every `enemy` unit carries its own warrior (pair rule). */
export function rivalBattleRequest(run: RunState, data: RunData, node: RunNode, spec: (u: RunUnit) => UnitSpec): BattleRequest {
  const m = meetingOf(node);
  const r = prepareMeeting(run, data, m), n = enemyCount(run.stage, 'trainer', trainerOrdinal(run));
  if (run.levels) {   // LEVEL RULES [D]: rival units fight at the trainer level of the node (levels plus level evolutions by the design rules), Link neutral; party size per 4.6
    // ENEMY LEVELS FOLLOW THE ARMY (9.75, replaces the rival's power budget): meeting 0 = the tutorial at the player's own level, size 1; later meetings field EXACTLY the player's team size (the roster grows to it
    // in prepareMeeting) at levels drawn from the army's own spread (enemyLevelTargets), the rival's line form picked for that level and forced into its stage range
    const rl = levelsOf(data), maxLv = cfgOf(data).maxLevel, pt = playerTeam(run.army, rl);
    const cnt = m === 0 ? 1 : dynamicSize(pt.n, 'rival', 0), team = r.team.slice(0, Math.max(1, Math.min(cnt, r.team.length)));
    const jr = streamFrom(mixSeed(run.seed, node.seed ^ 0x1e7e2)).rng;
    const targets = enemyLevelTargets(armyLevelList(run.army), team.length, 'rival', run.stage, run.difficulty, k => randInt(jr, k), nodeLevel(run.stage, 'trainer', 0), maxLv);
    const enemy = team.map((u, i) => {
      let species = u.species, level: number;
      if (m === 0) { level = Math.max(1, Math.min(maxLv, Math.round(pt.avg))); species = enemyFormAt(rl, u.species, level); }
      else {
        species = enemyFormAt(rl, u.species, targets[i]);   // the line's form for this slot's level
        const lo = speciesMinLevel(rl, species), hi = Math.max(lo, speciesMaxLevel(rl, species) - 1);
        level = Math.max(1, Math.min(maxLv, Math.max(lo, Math.min(hi, targets[i]))));
      }
      const moves = freshLevelFields(data, species, level).moves;
      if (m === 0) tutorialStatusMove(rl, species, level, moves);
      return { ...spec(u), uid: undefined, species, link: 100, level, moves };
    });
    return { kind: 'trainer', stage: run.stage, node: run.node, seed: mixSeed(run.seed, node.seed ^ 0xba771e), player: run.army.map(spec), enemy, leader: -1, rival: m, levels: true, ...(m === 0 ? { tutorial: true } : {}) };
  }
  const enemy = r.team.slice(0, Math.max(1, Math.min(n, r.team.length))).map(u => ({ ...spec(u), uid: undefined }));
  return { kind: 'trainer', stage: run.stage, node: run.node, seed: mixSeed(run.seed, node.seed ^ 0xba771e), player: run.army.map(spec), enemy, leader: -1, rival: m };
}

/** Result of a rival fight: logged; on a win: extra gold and Link on every army unit (RIVAL.reward). A loss ends the run in applyBattleResult like any loss. */
export function applyRivalResult(run: RunState, data: RunData, node: RunNode, won: boolean, trainerGold: number): void {
  const r = run.rival; if (!r) return;
  r.log.push({ meeting: meetingOf(node), stage: run.stage, won });
  if (!won) return;
  run.money += runGold(run, data, Math.round(trainerGold * RIVAL.reward.goldMult / 50) * 50);
  if (RIVAL.reward.link) { const g = linkGain(GROWTH, 'trainer', run.stage); for (const u of run.army) u.link = growLink(u.link, g, capOf(data, u.species, u.warlord)); }
}
/** The rival's team as it will be fielded at `meeting` (preview for the UI; prepares the meeting). */
export const rivalTeamNow = (run: RunState): RunUnit[] => run.rival?.team ?? [];
export { LINK_MAX, shuffle };
