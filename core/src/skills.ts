// Warrior Skills (Saihai). Rule constants and algorithms only; the skill records come from GameData.saihai (Saihai.json).
//
// Confidence labels: [C] confirmed, meaning certain; [L] code read, meaning inferred; [G] guess (a stand-in, to be replaced).
// "Source" = the unit whose warlord used the skill.
//
// State (types.ts Unit): skillUsed (unit +4 bit 31), skillCounters (unit +0x1C + 4*src bits 5..9), secondAction (units + 0xA34 + 10*u bit 10).
// The skill id of a counter is always the source's warlord skill; the core keeps it in the entry because defeated units leave BattleState.units.
//
// Where the effects are read:
// Stage channels 0..6 + skill 31/skill 46 combo + Energy 28 ... abilities.ts recompute (skillChannels / energize below)
// 7 heal, 8 sleep, 9..15 cure, 16 cancel, 22 HP = 1 .................. useSkill (instant)
// 17 regen ............................................................ status.ts startPhase -> skillRegen
// 18 cannot move ...................................................... battle.ts validate / legalActions
// 19 climb ............................................................ movement.ts canClimb
// 20 sure hit, 21 evade all, 23 block crits, skill 51 (51) ............... damage.ts buildDamageCtx / calcDamage
// 21 / 25 aura and sleep-song immunity, 25 block status ............... abilities.ts turnStartAuras / onMoved / statusBlockReason
// 24 status chance, 26 flinch, 27 skill 41, 31 confusion .......... status.ts inflict / onMoveEffects
// 29 move twice, range-only end ........................................ skillActionEnd (battle.ts, at the end of an action)
// 30 two treasure boxes .................................................. not modelled (no treasure boxes in the core)
import type { BattleEvent, BattleState, SaihaiDef, Unit } from './types.ts';
import { unitAt, DX, DY } from './grid.ts';
import { hpStat } from './stats.ts';
import { attackTargets } from './attack.ts';
import { changeStage } from './stages.ts';
import type { StageStat } from './stages.ts';

type Emit = (e: BattleEvent) => void;

/** Saihai effect ids, rule constants. */
export const SE = {
  ATK: 0, DEF: 1, SPD: 2, ACC: 3, CRIT: 4, MOVE: 5, DEF_DOWN: 6, HEAL: 7, SLEEP: 8, CURE_ALL: 9, CURE_PARALYSIS: 10, CURE_SLEEP: 11, CURE_POISON: 12,
  CURE_BURN: 13, CURE_FREEZE: 14, CURE_CONFUSION: 15, CANCEL: 16, REGEN: 17, NO_MOVE: 18, CLIMB: 19, SURE_HIT: 20, EVADE: 21, HP_TO_1: 22, BLOCK_CRITS: 23,
  STATUS_CHANCE: 24, BLOCK_STATUS: 25, FLINCH: 26, VIPER: 27, ENERGY: 28, MOVE_TWICE: 29, TREASURE: 30, CONFUSE: 31, NONE: 64,
} as const;

/** Skill ids the rules test by id (rule constants of the code / 4.6 / 4.7). */
// Warrior skill ids; `SKILL_<id>` where the skill has a ROM-only name.
export const SK = { SKILL_16: 16, MOTIVATE: 24, DESIRE: 25, AMBITION: 26, THUNDERCLAP: 31, GRACE: 39, TYPHOON: 46, WILLPOWER: 50, CUPID: 51, SACRIFICE: 62 } as const;
/** The move-twice skills whose own effects stay active in the second action and that Share does not copy. */
export const MOVE_TWICE_SKILLS: readonly number[] = [SK.MOTIVATE, SK.DESIRE, SK.AMBITION, SK.WILLPOWER];
/** Ability Share (0x56): the unit also receives its allies' skills (4.4). */
export const AB_SHARE = 0x56;
/** Item item 37 (0x25) in a unit's item slot with a running timer blocks skill use (4.2). */
export const ITEM_NOISEMAKER = 0x25;
/** Skill 41 outcomes: move-effect ids paralysis, sleep, poison, bad poison, confusion, flinch; picked by rand(6). */
export const VIPER_EFFECTS: readonly number[] = [0x25, 0x26, 0x27, 0x28, 0x2B, 0x2C];
/** Energy: the unit's grade is set to this. */
export const ENERGY_GRADE = 4;

const n0 = (v: number | undefined): number => (v === undefined ? 0 : v);

export const skillsOn = (s: BattleState): boolean => !!s.data.saihai;

/** LEVEL RULES skill rework (design choice, NOT ROM 'Skills'): skills whose ROM effects read systems a levels run does not have. Energy (28) is neutral under levels and treasure boxes are not modelled,
 * So the skills that were built on them get real stat effects instead (ATK 0, DEF 1 channels). Keyed by Saihai id; the `effects` replace the ROM's, `turns` / `area` are kept. skill 22 (22) keeps its TREASURE marker (effect 30):
 * Its payoff is +GREED_GOLD_PCT % gold from the battle, paid by applyBattleResult when BattleResult.greed is set (the UI sets it from the `skillUsed` event of skill 22). */
export const GREED_GOLD_PCT = 50;
export const LEVELS_SKILL_EFFECTS: Readonly<Record<number, readonly { id: number; arg: number }[]>> = {
  28: [{ id: SE.ATK, arg: 1 }, { id: SE.DEF, arg: 1 }],          // skill 28 (was Energy + treasure): Atk +1, Def +1
  29: [{ id: SE.ATK, arg: 1 }, { id: SE.DEF, arg: 1 }],          // skill 29 (was Atk +1, Energy, treasure): Atk +1, Def +1
  40: [{ id: SE.DEF, arg: 1 }, { id: SE.BLOCK_CRITS, arg: 0 }],  // skill 40 (was Energy, block crits): Def +1, block crits
  55: [{ id: SE.ATK, arg: 1 }],                                   // skill 55 (was Atk +1, Energy): Atk +1 on all allies
};
const levelsSaihaiCache = new WeakMap<readonly SaihaiDef[], SaihaiDef[]>();
/** The skill table as a levels run plays it: LEVELS_SKILL_EFFECTS applied (a new array, cached; the ROM table is untouched). UIs that show skill effects read this under levels. */
export function levelsSaihai(t: readonly SaihaiDef[]): SaihaiDef[] {
  let o = levelsSaihaiCache.get(t);
  if (!o) { o = t.map((sk) => (LEVELS_SKILL_EFFECTS[sk.id] ? { ...sk, effects: LEVELS_SKILL_EFFECTS[sk.id].map((e) => ({ ...e })) } : sk)); levelsSaihaiCache.set(t, o); }
  return o;
}
/** Heal amount of a skill heal effect: ROM = `arg` HP (0 = full); LEVEL RULES = arg / 2 percent of the target's max HP (50 -> 25%, 80 -> 40%, 100 -> 50%; HP scales with level), at least 1. */
export function skillHealAmount(s: BattleState, t: Unit, arg: number): number {
  const raw = arg === 0 ? t.maxHp - t.hp : s.rules.levels ? Math.max(1, Math.floor((t.maxHp * arg) / 200)) : arg;
  return Math.min(t.maxHp - t.hp, raw);
}

/** The Saihai record of a skill id, undefined for none / out of range (73 = none in the ROM, -1 in WarlordDef). Under Rules.levels the reworked table (levelsSaihai). */
export function skillDef(s: BattleState, id: number): SaihaiDef | undefined {
  const t = s.data.saihai ? (s.rules.levels ? levelsSaihai(s.data.saihai) : s.data.saihai) : undefined;
  return t && id >= 0 && id < t.length ? t[id] : undefined;
}

/** The skill id of the unit's warlord, -1 without a warlord or skill. */
export function warlordSkill(s: BattleState, u: Unit): number {
  const w = u.warlord >= 0 ? s.data.warlords[u.warlord] : undefined;
  return w && skillDef(s, w.skill) ? w.skill : -1;
}

const hasSlot = (sk: SaihaiDef, effect: number): boolean => sk.effects.some((e) => e.id === effect);

// ---------------------------------------------------------------- counters (4.1)

/** Counter(u, src): turns left of src's skill on u (get). */
export function skillCounter(u: Unit, src: number): number {
  const e = u.skillCounters && u.skillCounters.find((c) => c.from === src);
  return e ? e.turns : 0;
}

/** Counter(u, src) = turns (set): overwrites, no stacking, no max (4.5). */
export function setSkillCounter(u: Unit, src: number, skill: number, turns: number): void {
  const list = u.skillCounters || (u.skillCounters = []);
  const e = list.find((c) => c.from === src);
  if (e) { e.turns = turns; e.skill = skill; } else list.push({ from: src, skill, turns });
}

/**
 * ActiveSkill(u, src): the unit's own move-twice skill (24 / 25 / 26 / 50) while its second-action flag is set, whatever the counter; else src's skill
 * When counter(u, src) >= 1; else none.
 */
export function activeSkill(s: BattleState, u: Unit, src: number): SaihaiDef | undefined {
  if (src === u.id && u.secondAction) {
    const own = warlordSkill(s, u);
    if (MOVE_TWICE_SKILLS.indexOf(own) >= 0) return skillDef(s, own);
  }
  const e = u.skillCounters && u.skillCounters.find((c) => c.from === src);
  return e && e.turns >= 1 ? skillDef(s, e.skill) : undefined;
}

/**
 * HasEffect(u, effect, &arg): the argument of `effect` in the active skill of the first LIVE source that has it, null when none. A defeated source's
 * Skills stop working here. Sources are visited in BattleState.units order (the ROM's unit slots 0..20).
 */
export function skillEffectArg(s: BattleState, u: Unit, effect: number): number | null {
  if (!skillsOn(s)) return null;
  for (const v of s.units) {
    const sk = activeSkill(s, u, v.id);
    if (!sk) continue;
    for (const e of sk.effects) if (e.id === effect) return e.arg;
  }
  return null;
}

export const hasSkillEffect = (s: BattleState, u: Unit, effect: number): boolean => skillEffectArg(s, u, effect) !== null;

/** The argument of the LAST live source with `effect` (effect 24: "not summed"), 0 when none. */
export function lastSkillEffectArg(s: BattleState, u: Unit, effect: number): number {
  if (!skillsOn(s)) return 0;
  let arg = 0;
  for (const v of s.units) {
    const sk = activeSkill(s, u, v.id);
    if (sk) for (const e of sk.effects) if (e.id === effect) arg = e.arg;
  }
  return arg;
}

/** HasSkill(u, skillId): counter >= 1 from any source, alive or not. */
export function hasSkill(s: BattleState, u: Unit, skillId: number): boolean {
  return skillsOn(s) && !!u.skillCounters && u.skillCounters.some((c) => c.skill === skillId && c.turns >= 1);
}

/** Some counter >= 1, or the unit's own move-twice skill in its second action. */
export function underSkill(s: BattleState, u: Unit): boolean {
  if (u.skillCounters && u.skillCounters.some((c) => c.turns >= 1)) return true;
  return !!u.secondAction && MOVE_TWICE_SKILLS.indexOf(warlordSkill(s, u)) >= 0;
}

// ---------------------------------------------------------------- availability and targets (4.2, 4.4)

/** Useful(skill, unit): whether the skill would change something on the unit. */
export function skillUseful(sk: SaihaiDef, v: Unit): boolean {
  const e0 = sk.effects[0] ? sk.effects[0].id : SE.NONE, e1 = sk.effects[1] ? sk.effects[1].id : SE.NONE;
  if (v.hp >= v.maxHp && e0 === SE.HEAL && (e1 === SE.SLEEP || e1 === SE.NO_MOVE)) return false;   // Grace, skill 16 at full HP
  for (const e of sk.effects) {
    switch (e.id) {
      case SE.HEAL: if (v.hp < v.maxHp) return true; break;
      case SE.SLEEP: if (v.status !== 2) return true; break;
      case SE.CURE_ALL: if (v.status !== 0) return true; break;
      case SE.CURE_PARALYSIS: if (v.status === 1) return true; break;
      case SE.CURE_SLEEP: if (v.status === 2) return true; break;
      case SE.CURE_POISON: if (v.status === 3 || v.status === 4) return true; break;
      case SE.CURE_BURN: if (v.status === 5) return true; break;
      case SE.CURE_FREEZE: if (v.status === 7) return true; break;
      case SE.CURE_CONFUSION: if (v.status === 6) return true; break;
      default: return true;
    }
  }
  return false;
}

const activeAbility = (s: BattleState, u: Unit): number => (u.ability !== undefined && u.ability >= 0 ? u.ability : s.data.species[u.species].ability);

/**
 * The target list of the unit's skill (also the availability test). Area 0 self; 1 self, then the allies on the N / E / S / W cells (no height limit);
 * 2 every unit of the running phase's army; 3 every unit under a skill (no army test). Then, unless the skill is a move-twice one, every ally with the active ability
 * Share not yet listed. Final filter: drop units with +0xC bit 0 (Unit.noStatusKill, the same bit) and units the skill would not change.
 * `share` = the Share units that were added (they get the one-shot flag).
 */
export function skillTargets(s: BattleState, u: Unit): { targets: Unit[]; share: Unit[] } {
  const sk = skillDef(s, warlordSkill(s, u));
  if (!sk) return { targets: [], share: [] };
  let list: Unit[] = [];
  if (sk.area === 0) list = [u];
  else if (sk.area === 1) {
    list = [u];
    for (let d = 0; d < 4; d++) {
      const nx = u.x + DX[d], ny = u.y + DY[d];
      if (nx < 0 || ny < 0 || nx >= s.map.w || ny >= s.map.h) continue;
      const v = unitAt(s, nx, ny);
      if (v && v.side === u.side) list.push(v);
    }
  } else if (sk.area === 2) list = s.units.filter((v) => v.side === s.side);
  else if (sk.area === 3) list = s.units.filter((v) => underSkill(s, v));
  const share: Unit[] = [];
  if (MOVE_TWICE_SKILLS.indexOf(sk.id) < 0) {
    for (const v of s.units) {
      if (v.side === u.side && activeAbility(s, v) === AB_SHARE && list.indexOf(v) < 0) { list.push(v); share.push(v); }
    }
  }
  const targets = list.filter((v) => !v.noStatusKill && skillUseful(sk, v));
  return { targets, share: share.filter((v) => targets.indexOf(v) >= 0) };
}

/**
 * CanUseSkill(ctx, unit): alive, has a warlord with a skill, not used yet, not under the enemy's item 37 (item slot 0x25 with its timer running:
 * Unit.blockKind / blockTimer are that slot and timer), and the target list is not empty. No HP, turn or cost condition. The command-level tests (own phase,
 * Not acted) are battle.ts validate's.
 */
export function canUseSkill(s: BattleState, u: Unit): boolean {
  if (!skillsOn(s) || u.hp <= 0 || warlordSkill(s, u) < 0) return false;
  if (u.skillUsed) return false;
  if (u.blockKind === ITEM_NOISEMAKER && n0(u.blockTimer) !== 0) return false;
  return skillTargets(s, u).targets.length > 0;
}

/** Item 32 (item 0x20): the unit may use its Warrior Skill again. The item use itself is not modelled; this is its rule effect. */
export function item32Refresh(u: Unit): void { u.skillUsed = false; }

// ---------------------------------------------------------------- use (4.3)

/**
 * UseSkill(ctx, unit), after canUseSkill: target list; if turns >= 1, counter(target, user) = turns for every target; Share units get the
 * One-shot flag; then the effect slots in order, the instant ones acting now (7 heal, 8 sleep, 9..15 cure, 16 cancel, 22 HP = 1; classifier);
 * Then the used flag. The caller runs recompute. The unit's acted / moved flags are not touched: the skill does not use up the action.
 */
export function useSkill(s: BattleState, u: Unit, emit: Emit): void {
  const sk = skillDef(s, warlordSkill(s, u)) as SaihaiDef;
  const { targets, share } = skillTargets(s, u);
  if (sk.turns >= 1) for (const t of targets) setSkillCounter(t, u.id, sk.id, sk.turns);
  for (const v of share) v.usedOneShot = true;
  emit({ type: 'skillUsed', unit: u.id, skill: sk.id, targets: targets.map((t) => t.id) });
  for (const e of sk.effects) {
    if (e.id === SE.HEAL) {
      // Original game: heal = min(maxHP - HP, arg), arg 0 = full heal; arg is HP [C]
      for (const t of targets) {
        const a = skillHealAmount(s, t, e.arg);
        if (a > 0) { t.hp += a; emit({ type: 'skillEffect', unit: t.id, by: u.id, effect: e.id, amount: a }); }
      }
    } else if (e.id === SE.SLEEP) {
      // Original game: setStatus(t, 2), status counter = the skill's turns [C]
      for (const t of targets) {
        t.status = 2; t.statusCount = sk.turns;
        emit({ type: 'statusInflicted', unit: t.id, status: 2, by: u.id, count: sk.turns });
      }
    } else if (e.id >= SE.CURE_ALL && e.id <= SE.CURE_CONFUSION) {
      // Original game: setStatus(t, 0) for every listed target [C]
      for (const t of targets) {
        if (t.status === 0) continue;
        const st = t.status;
        t.status = 0;
        emit({ type: 'statusCured', unit: t.id, status: st, reason: 'skill' });
      }
    } else if (e.id === SE.CANCEL) {
      // Original game: counter(t, src) = 0 for every source; later use is not blocked [C]
      for (const t of targets) {
        if (t.skillCounters) for (const c of t.skillCounters) c.turns = 0;
        emit({ type: 'skillEffect', unit: t.id, by: u.id, effect: e.id, kind: 'cancelled' });
      }
    } else if (e.id === SE.HP_TO_1) {
      // Original game: setHP(t, 1) [C]
      for (const t of targets) { t.hp = Math.min(1, t.maxHp); emit({ type: 'skillEffect', unit: t.id, by: u.id, effect: e.id, amount: t.hp }); }
    }
  }
  u.skillUsed = true;
}

// ---------------------------------------------------------------- stage channels (4.6, recompute)

/**
 * The skill part of one unit's channels A..F (Atk, Def, Spd, Acc, crit level, Move): for every live source, the active skill's slots 0..5 add their arg to
 * Their channel and 6 subtracts from Def (summed over slots and sources); a unit under both skill 31 (31) and skill 46 (46) gets Atk +1 and Move +1 more.
 */
export function skillChannels(s: BattleState, u: Unit, ch: number[]): void {
  if (!skillsOn(s)) return;
  const lv = !!s.rules.levels;   // LEVELS: the Atk / Def effects are Gen V stages on Unit.stg instead (levelSkillStages / syncSkillStages)
  for (const v of s.units) {
    const sk = activeSkill(s, u, v.id);
    if (!sk) continue;
    for (const e of sk.effects) {
      if (e.id <= SE.MOVE) { if (!lv || (e.id !== SE.ATK && e.id !== SE.DEF)) ch[e.id] += e.arg; }
      else if (e.id === SE.DEF_DOWN && !lv) ch[SE.DEF] -= e.arg;
    }
  }
  if (hasSkill(s, u, SK.THUNDERCLAP) && hasSkill(s, u, SK.TYPHOON)) { if (!lv) ch[SE.ATK] += 1; ch[SE.MOVE] += 1; }
}

// ---------------------------------------------------------------- LEVELS: skill stages (design choice, NOT ROM 'Skills')

/** LEVELS: the Atk / Def stage change the unit's active skills ask for right now (sum over live sources: effect 0 +arg, effect 1 +arg, effect 6 -arg; the skill 31 + skill 46 combo +1 Atk).
 *  `atk` goes to BOTH Atk and SpA, `def` to BOTH Def and SpD. */
export function levelSkillStages(s: BattleState, u: Unit): { atk: number; def: number } {
  const o = { atk: 0, def: 0 };
  if (!skillsOn(s)) return o;
  for (const v of s.units) {
    const sk = activeSkill(s, u, v.id);
    if (!sk) continue;
    for (const e of sk.effects) { if (e.id === SE.ATK) o.atk += e.arg; else if (e.id === SE.DEF) o.def += e.arg; else if (e.id === SE.DEF_DOWN) o.def -= e.arg; }
  }
  if (hasSkill(s, u, SK.THUNDERCLAP) && hasSkill(s, u, SK.TYPHOON)) o.atk += 1;
  return o;
}

const SKILL_STAT_PAIRS: readonly (readonly [keyof ReturnType<typeof levelSkillStages>, readonly StageStat[]])[] = [['atk', ['atk', 'spa']], ['def', ['def', 'sdf']]];

/**
 * LEVELS: bring Unit.stg in line with the unit's active non-move stage sources (skills, plus `extra` = the ability / object / ROM move-effect Atk / Def channels, user 2026-12-21), called from recompute (so after every skill use, phase start and action). Two records per stat on the unit:
 * `srcGrant` = the change those sources have asked for so far, `srcStg` = the part of it that actually moved the stage (the cap at +-6 may swallow some). A new grant applies once
 * (grant -> desired, never twice for the same desired value), and when a skill ends only the part still applied is undone, so move stages stay and nothing leaks into the next battle (units are rebuilt per battle).
 * Emits a `statChange` (move -1 = no move: a skill, ability or object) per stat that moved.
 */
export function syncSkillStages(s: BattleState, u: Unit, emit?: Emit, extra?: { atk: number; def: number }): void {
  if (!s.rules.levels) return;
  const want = levelSkillStages(s, u);
  if (extra) { want.atk += extra.atk; want.def += extra.def; }   // abilities / objects / ROM move effects: the same record, so the sum is capped once at +-6 (abilities.ts levelChannelStages)
  if (!u.srcGrant && !want.atk && !want.def) return;
  const grant = (u.srcGrant ??= {}), applied = (u.srcStg ??= {});
  const move = (st: StageStat, delta: number): number => {
    const c = changeStage(u, st, delta);
    if (emit) emit({ type: 'statChange', unit: u.id, by: u.id, move: -1, stat: st, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after });
    return c.applied;
  };
  for (const [k, stats] of SKILL_STAT_PAIRS) {
    for (const st of stats) {
      const g = grant[st] ?? 0, d = want[k];
      if (g === d) continue;
      let a = applied[st] ?? 0;
      const kept = g > 0 ? Math.min(g, Math.max(d, 0)) : g < 0 ? Math.max(g, Math.min(d, 0)) : 0;   // the part of the old grant that stays
      const take = g > 0 ? Math.min(a, g - kept) : Math.max(a, g - kept);   // undo only what really moved the stage
      if (g !== kept && take !== 0) { move(st, -take); a -= take; }
      if (d !== kept) a += move(st, d - kept);
      applied[st] = a; grant[st] = d;
    }
  }
  if (!Object.values(grant).some((v) => v) && !Object.values(applied).some((v) => v)) { u.srcGrant = undefined; u.srcStg = undefined; }
}

/** Whether recompute must derive the unit's stages because of skills (it has had a skill entry, or is in a second action). */
export const hasSkillState = (u: Unit): boolean => (!!u.skillCounters && u.skillCounters.length > 0) || !!u.secondAction;

/**
 * Energy (28): grade = 4 at every recompute while the effect is active, max HP recomputed.
 * Nothing resets the grade when the skill ends [L]. [G] current HP is kept (clamped to the new max); the HP setter's behaviour on a max change is not modelled.
 */
export function energize(s: BattleState, u: Unit): void {
  if (s.rules.levels) return;   // level rules: Energy (grade) is neutral, HP comes from the level
  if (u.grade === ENERGY_GRADE || !hasSkillEffect(s, u, SE.ENERGY)) return;
  u.grade = ENERGY_GRADE;
  const sp = s.data.species[u.species];
  u.maxHp = hpStat({ link: u.link, base: sp.hp, bonus: u.bonus[0], grade: u.grade, status: u.status, ability: activeAbility(s, u) });
  if (u.hp > u.maxHp) u.hp = u.maxHp;
}

/** Skill 51 (51): Atk multiplier m2 = 10 + 3 * cnt, cnt = live units whose warlord is female [L]. undefined = no skill 51. */
export function cupidM2(s: BattleState, u: Unit): number | undefined {
  if (!hasSkill(s, u, SK.CUPID)) return undefined;
  let cnt = 0;
  for (const v of s.units) {
    if (s.rules.levels) { if (v.gender === 'female') cnt++; continue; }   // LEVEL RULES: the Pokemon's gender, not its warrior's
    const w = v.warlord >= 0 ? s.data.warlords[v.warlord] : undefined; if (w && w.female) cnt++;
  }
  return 10 + 3 * cnt;
}

// ---------------------------------------------------------------- phase start / action end (4.5, 4.6)

/** Phase start of army `side`: every counter on its units -1 (min 0; also for defeated sources), and the second-action flag clears. */
export function skillPhaseStart(s: BattleState, side: number): void {
  for (const u of s.units) {
    if (u.side !== side) continue;
    if (u.skillCounters) for (const c of u.skillCounters) if (c.turns > 0) c.turns--;
    u.secondAction = false;
  }
}

/** Regen (17) at the running army's phase start: HP < maxHP heals floor(maxHP / 8) (clamped to the max [L]). */
export function skillRegen(s: BattleState, side: number, emit: Emit): void {
  if (!skillsOn(s)) return;
  for (const u of s.units) {
    if (u.side !== side || u.hp >= u.maxHp || !hasSkillEffect(s, u, SE.REGEN)) continue;
    const a = Math.min(u.maxHp - u.hp, Math.floor(u.maxHp / 8));
    u.hp += a;
    emit({ type: 'skillEffect', unit: u.id, by: u.id, effect: SE.REGEN, amount: a });
  }
}

/**
 * Range-only skills end with the action: every counter on the unit that is exactly 1 and whose skill has exactly one effect, id 5 (skill 2,
 * Bustle, skill 37 in its last turn), is set to 0. [L] the callers' meaning: the core runs it at the end of an attack or wait and, for units that did not
 * Act, at the phase end.
 */
export function skillRangeEnd(s: BattleState, u: Unit, emit: Emit): void {
  if (!skillsOn(s) || !u.skillCounters) return;
  for (const c of u.skillCounters) {
    const sk = skillDef(s, c.skill);
    if (c.turns === 1 && sk && sk.effects.length === 1 && sk.effects[0].id === SE.MOVE) {
      c.turns = 0;
      emit({ type: 'skillEffect', unit: u.id, by: c.from, effect: SE.MOVE, kind: 'expired' });
    }
  }
}

/**
 * Move twice (29), when the unit's action ends and it is not in its second action: it may act again ([L]: the core clears
 * The acted and moved flags [G]), its skill entries with effect 29 are cleared, and for its own skill 24 / 25 / 26 / 50 the second-action flag keeps
 * That skill's other effects active until its army's next phase start.
 */
export function skillMoveTwice(s: BattleState, u: Unit, emit: Emit): void {
  if (!skillsOn(s) || u.secondAction || !hasSkillEffect(s, u, SE.MOVE_TWICE)) return;
  if (u.skillCounters) {
    for (const c of u.skillCounters) { const sk = skillDef(s, c.skill); if (sk && hasSlot(sk, SE.MOVE_TWICE)) c.turns = 0; }
  }
  if (MOVE_TWICE_SKILLS.indexOf(warlordSkill(s, u)) >= 0) u.secondAction = true;
  u.hasActed = false; u.hasMoved = false;
  emit({ type: 'skillEffect', unit: u.id, by: u.id, effect: SE.MOVE_TWICE, kind: 'actAgain' });
}

/** Everything at the end of a unit's action (attack or wait): range-only skills end, then move twice. */
export function skillActionEnd(s: BattleState, u: Unit, emit: Emit): void {
  skillRangeEnd(s, u, emit);
  skillMoveTwice(s, u, emit);
}

// ---------------------------------------------------------------- CPU (4.7)

/**
 * [G] PLACEHOLDER for the CPU use rule (only partly modelled). What is modelled: no when canUseSkill is false; skill 16 (16) /
 * Grace (39) when floor(10 * HP / maxHP) < 5 (plus a warlord bias and a banner-map check, not modelled); skill 62 (62) with at least 2 other allies
 * And an attack from the current cell (its strength comparison and random gate are not modelled); offensive slot-0 effects (0 / 2 / 4 / 20 / 28) when an attack
 * From the current cell would land. Everything else (the defensive branch, the AI mode test) is a guess: use it.
 */
export function cpuWantsSkill(s: BattleState, u: Unit): boolean {
  if (!canUseSkill(s, u)) return false;
  const sk = skillDef(s, warlordSkill(s, u)) as SaihaiDef;
  const attackNow = (): boolean => attackTargets(s, u.id).length > 0;
  if (sk.id === SK.SKILL_16 || sk.id === SK.GRACE) return Math.floor((10 * u.hp) / u.maxHp) < 5;
  if (sk.id === SK.SACRIFICE) return s.units.filter((v) => v.side === u.side && v.id !== u.id).length >= 2 && attackNow();
  const e0 = sk.effects[0] ? sk.effects[0].id : SE.NONE;
  if (e0 === SE.ATK || e0 === SE.SPD || e0 === SE.CRIT || e0 === SE.SURE_HIT || e0 === SE.ENERGY) return attackNow();
  return true;
}
