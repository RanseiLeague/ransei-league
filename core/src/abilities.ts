// Pokemon abilities (Tokusei). Rule constants and algorithms only; nothing here is game data. The numbers
// That ARE data (stage kinds / param per ability) come from GameData.tokusei (Tokusei.json, supplied at runtime).
//
// Confidence labels as in the doc: [C] code confirmed, [L] code read / meaning inferred, [G] guess (a stand-in, to be replaced).
// Sections below follow the doc: 4 hit step, 5 damage chain pieces, 3 stage engine, 6..9 hooks.
import type { AbilityEffect, BattleEvent, BattleState, GameData, MoveDef, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { cellAt, heightDiffUnits, unitAt, DX, DY } from './grid.ts';
import { canEnd } from './movement.ts';
import { skillChannels, hasSkillState, energize, hasSkillEffect, syncSkillStages, SE } from './skills.ts';
import { unitStrength } from './stats.ts';

const f = Math.fround;

// ---------------------------------------------------------------- ids (rule constants)

// Ability ids; a key with a ROM-only name is `ABILITY_<id>` (decimal id),
export const AB = {
  LEVITATE: 0x00, MOLD_BREAKER: 0x05, TURBOBLAZE: 0x06, TERAVOLT: 0x07, SNIPER: 0x08, SOLID_ROCK: 0x09, BATTLE_ARMOR: 0x0A, SHELL_ARMOR: 0x0B,
  STURDY: 0x0C, UNAWARE: 0x0D, THICK_FAT: 0x0E, LIMBER: 0x0F, IMMUNITY: 0x10, OWN_TEMPO: 0x11, INNER_FOCUS: 0x12, CLEAR_BODY: 0x13,
  KEEN_EYE: 0x14, FLASH_FIRE: 0x15, WATER_ABSORB: 0x16, VOLT_ABSORB: 0x17, MOTOR_DRIVE: 0x18, LIGHTNINGROD: 0x19, PERCEPTION: 0x1A,
  PARRY: 0x1B, INSTINCT: 0x1C, DODGE: 0x1D, ABILITY_30: 0x1E, POISON_POINT: 0x1F, STATIC: 0x20, FLAME_BODY: 0x21, FROSTBITE: 0x22,
  TENACITY: 0x23, BLAZE: 0x24, TORRENT: 0x25, OVERGROW: 0x26, SWARM: 0x27, GUTS: 0x28, PRIDE: 0x29, STEADFAST: 0x2A, JUSTIFIED: 0x2B,
  ABILITY_44: 0x2C, ABILITY_45: 0x2D, SPIRIT: 0x2E, ABILITY_47: 0x2F, GULP: 0x30, HERBIVORE: 0x31, SANDPIT: 0x32, ABILITY_51: 0x33,
  MEDIC: 0x34, ABILITY_53: 0x35, LUNCHBOX: 0x36, SHED_SKIN: 0x37, HEALER: 0x38, NURSE: 0x39, SPONGE: 0x3B, HERO: 0x3D, ABILITY_62: 0x3E,
  STEALTH: 0x40, VANGUARD: 0x41, NOMAD: 0x42, SEQUENCE: 0x43, ABILITY_68: 0x44, COMPOUNDEYES: 0x45, SIMPLE: 0x46, MOXIE: 0x47, CELEBRATE: 0x48,
  LULLABY: 0x49, CALMING: 0x4A, DAZE: 0x4B, INTIMIDATE: 0x4C, FRIGHTEN: 0x4D, INTERFERENCE: 0x4E, CONFIDENCE: 0x50, OMNIPOTENT: 0x55,
  ABILITY_90: 0x5A, SPRINT: 0x5B, DISGUST: 0x5C, ABILITY_93: 0x5D, CLIMBER: 0x5E, ABILITY_95: 0x5F, ABILITY_96: 0x60, ABILITY_97: 0x61, CONQUEROR: 0x62,
  SHACKLE: 0x63, STATS_SURROUNDED: 0x68, BODYGUARD: 0x3C, EXPLODE: 0x53, SHIELD: 0x65, DECOY: 0x64,
} as const;

/** Move type ids (enums.json `types`), rule constants. */
export const T = { FIRE: 1, WATER: 2, ELECTRIC: 3, ICE: 5, POISON: 7, GROUND: 8, DARK: 15, STEEL: 16 } as const;
/** Waza id after which ability 34 never freezes. */
export const WAZA_NO_FROSTBITE = 0x0F;
/** Terrain id of grass (ability 68). */
export const TERRAIN_GRASS = 4;

/** Status values. */
export const ST = { NONE: 0, PARALYSIS: 1, SLEEP: 2, POISON: 3, BAD_POISON: 4, BURN: 5, CONFUSION: 6, FREEZE: 7, UNTARGETABLE: 8 } as const;
/** Guts / Pride / Shed Skin: "any ailment except confusion". */
const AILMENTS = [1, 2, 3, 4, 5, 7];

export const isMoldBreaker = (ab: number): boolean => ab === AB.MOLD_BREAKER || ab === AB.TURBOBLAZE || ab === AB.TERAVOLT;
/** Move categories that are direct (melee, "contact") attacks. */
export const isDirectCategory = (c: number | undefined): boolean => c === 6 || c === 7 || c === 12 || c === 13;

/** The unit's active ability id (-1 = none). */
export function abilityOf(data: GameData, u: Unit): number {
  if (u.ability !== undefined && u.ability >= 0) return u.ability;
  return data.species[u.species].ability;
}

const n0 = (v: number | undefined): number => (v === undefined ? 0 : v);
const hasEffect = (m: MoveDef, id: number): boolean => !!m.effects && m.effects.some((e) => e.id === id);

// ---------------------------------------------------------------- context (state-derived inputs of the hit step and the damage chain)

/** Everything the ability rules need to know about one attacker / defender / move combination. Build with buildAbilityCtx (or by hand in tests). */
export interface AbilityCtx {
  /** Ability ids, -1 = none. */
  att: number;
  def: number;
  /** Attacker and defender are in the same army (ally fire): ability 26. */
  sameArmy: boolean;
  /** Defender's status value (0..8). */
  defStatus: number;
  /** Defender stands on a terrain that is a favourite of its types (Stealth; same table as f34) [C]. */
  defOnFavourite: boolean;
  /** Terrain id of the defender's cell (ability 68: 4). */
  defTerrain: number;
  /** Attacker: cells moved this turn 0..7 (ability 66 / ability 97). */
  cellsMoved: number;
  /** Attacker's army: no OTHER unit has acted this turn (ability 65). */
  nobodyActed: boolean;
  /** An orthogonally adjacent ally (height within 3) has ability 95 / ability 96. */
  flameBoostAlly: boolean;
  aquaBoostAlly: boolean;
  /** Orthogonally adjacent Electric-type allies of the attacker (ability 67). */
  electricNeighbours: number;
  /** Attacker's crit level 0..4 (multi-strike roll). */
  critLevel: number;
  /** The attacker holds the warlord item 0x3F "high crit" (a hook; item data not modelled) [L]. */
  highCritItem?: boolean;
  /** The defender is under Warrior Skill effect 23 "block critical hits": strikes forced to 1. Set by damage.ts buildDamageCtx. */
  forceSingleStrike?: boolean;
}

/** Neutral context: no abilities, nothing special. */
export const NO_ABILITY_CTX: AbilityCtx = {
  att: -1, def: -1, sameArmy: false, defStatus: 0, defOnFavourite: false, defTerrain: -1, cellsMoved: 0, nobodyActed: false,
  flameBoostAlly: false, aquaBoostAlly: false, electricNeighbours: 0, critLevel: 0,
};

export const heightWithin3 = (s: BattleState, a: Unit, b: Unit): boolean => {
  const d = heightDiffUnits(cellAt(s, a.x, a.y).h, cellAt(s, b.x, b.y).h);
  return d >= -3 && d <= 3;
};

/** Orthogonal neighbours of `u` that are allies of `side` (not `u` itself), height within 3. */
function allyNeighbours(s: BattleState, u: Unit, x: number = u.x, y: number = u.y): Unit[] {
  const out: Unit[] = [];
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d], ny = y + DY[d];
    if (nx < 0 || ny < 0 || nx >= s.map.w || ny >= s.map.h) continue;
    const v = unitAt(s, nx, ny);
    if (v && v.id !== u.id && v.side === u.side && heightWithin3(s, u, v)) out.push(v);
  }
  return out;
}

function favouriteTerrain(data: GameData, species: number, terrain: number): boolean {
  if (terrain < 0 || terrain >= 25 || terrain === 27) return false;
  for (const t of data.species[species].types) { const row = data.tables.terrainAffinity[t]; if (row && row[terrain] === 1) return true; }
  return false;
}

/** Build the ability context for `attacker` standing at (x,y) hitting `defender`. */
export function buildAbilityCtx(s: BattleState, attacker: Unit, defender: Unit, x: number = attacker.x, y: number = attacker.y): AbilityCtx {
  const d = s.data;
  const att = abilityOf(d, attacker), def0 = abilityOf(d, defender), def = defender.grounded && def0 === AB.LEVITATE ? -1 : def0;   // a grounded unit (Smack Down) loses Levitate's Ground immunity
  const dc = cellAt(s, defender.x, defender.y);
  let nobodyActed = true;
  for (const v of s.units) if (v.side === attacker.side && v.id !== attacker.id && v.hasActed) { nobodyActed = false; break; }
  let flame = false, aqua = false, elec = 0;
  const ns = allyNeighbours(s, attacker, x, y);
  for (const v of ns) {
    const a = abilityOf(d, v);
    if (a === AB.ABILITY_95) flame = true;
    if (a === AB.ABILITY_96) aqua = true;
    if (d.species[v.species].types.indexOf(T.ELECTRIC) >= 0) elec++;
  }
  return {
    att, def, sameArmy: attacker.side === defender.side, defStatus: defender.status,
    defOnFavourite: favouriteTerrain(d, defender.species, dc.t), defTerrain: dc.t,
    cellsMoved: n0(attacker.cellsMoved), nobodyActed, flameBoostAlly: flame, aquaBoostAlly: aqua, electricNeighbours: elec,
    critLevel: n0(attacker.critLevel),
  };
}

// ---------------------------------------------------------------- 5. f40 [C, executed]

/**
 * Ability damage factor #2 of the chain, first match wins, default 1.0. `heightDiff` = whole units attacker minus defender (ctx.heightDiff).
 * Values are binary32 as in the ROM (ability 66 1 + d/5, ability 97 1 + d/8).
 */
export function f40Factor(a: AbilityCtx, move: MoveDef, heightDiff: number): number {
  const mb = isMoldBreaker(a.att);
  if (a.def === AB.THICK_FAT && !mb && (move.type === T.FIRE || move.type === T.ICE)) return f(0.5);
  if (a.att === AB.VANGUARD && a.nobodyActed) return f(1.5);
  // (ability 65 also holds on a gimmick object of type 0x16 / 0x56 and when == 1: not modelled.)
  if (a.att === AB.NOMAD && a.cellsMoved > 0) return f(1 + f(a.cellsMoved / 5));
  if (a.att === AB.ABILITY_97 && a.cellsMoved > 0) return f(1 + f(a.cellsMoved / 8));
  if (a.att === AB.ABILITY_93 && heightDiff > 0) return f(1.5);
  if (a.att === AB.CLIMBER && heightDiff < 0) return f(1.5);
  if (a.flameBoostAlly && move.type === T.FIRE) return f(1.5);
  if (a.aquaBoostAlly && move.type === T.WATER) return f(1.5);
  return 1;
}

/** F3c (height factor) clamp: Climber never gets the penalty. */
export function climberFloor(a: AbilityCtx, v: number): number { return a.att === AB.CLIMBER && v < 1 ? 1 : v; }

// ---------------------------------------------------------------- 4. hit step [C]

export type BlockKind = 'immune' | 'perception' | 'dodge';
export interface HitStepResult {
  /** Why the attack does nothing; undefined = it goes on to the hit roll. */
  blocked?: BlockKind;
  /** The defender ability responsible (absorber / ability 26 / the dodger). */
  by?: number;
  /** The absorber effect applies (heal / stage). */
  absorbed?: boolean;
}

/** Absorbers and immunities: the defender ability that makes `moveType` no effect, or -1. Mold Breaker is handled by the caller. */
export function absorberFor(a: AbilityCtx, moveType: number): number {
  const d = a.def;
  if (d === AB.FLASH_FIRE && moveType === T.FIRE && a.defStatus !== ST.FREEZE) return d;   // freeze disables Flash Fire [C]
  if (d === AB.WATER_ABSORB && moveType === T.WATER) return d;
  if ((d === AB.VOLT_ABSORB || d === AB.MOTOR_DRIVE || d === AB.LIGHTNINGROD) && moveType === T.ELECTRIC) return d;
  if (d === AB.LEVITATE && moveType === T.GROUND) return d;
  return -1;
}

/** Dodge parameters of the defender: [N, T-needs] or null. T = max(50, defender Link %). */
function dodgeN(a: AbilityCtx, move: MoveDef): number {
  const mb = isMoldBreaker(a.att), direct = isDirectCategory(move.category);
  switch (a.def) {
    case AB.PARRY: return !mb && direct ? 300 : 0;
    case AB.INSTINCT: return !mb ? 400 : 0;
    case AB.DODGE: return !mb && direct ? 400 : 0;
    case AB.STEALTH: return !mb && a.defOnFavourite ? 300 : 0;
    // Ability 85: not ignored by Mold Breaker. (T = 400 under global flag 0xB5 + unit flag +0x10 bit 22: unknown flags, not modelled [L].)
    case AB.OMNIPOTENT: return 400;
    default: return 0;
  }
}

/**
 * The ability part of the hit step. The game splits it around the hit roll: immunities (skipped by Mold Breaker) and
 * Ability 26 come BEFORE `rand(100)` (immunityStep), the dodge rolls only AFTER a hit (dodgeStep, first strike,
 * Real attacks only, defender not asleep / frozen / untargetable) [C, E].
 * HitStep = both, for callers that do not roll the hit. The Shield redirect (0x65) and the Lightningrod area redirect are not modelled [L].
 */
export function immunityStep(a: AbilityCtx, move: MoveDef): HitStepResult {
  const mb = isMoldBreaker(a.att);
  if (!mb) {
    const ab = absorberFor(a, move.type);
    if (ab >= 0) return { blocked: 'immune', by: ab, absorbed: true };
  }
  const idle = a.defStatus === ST.SLEEP || a.defStatus === ST.FREEZE || a.defStatus === ST.UNTARGETABLE;
  if (a.def === AB.PERCEPTION && a.sameArmy && !idle && !mb) return { blocked: 'perception', by: a.def };
  return {};
}

/** The dodge rolls after a successful hit roll: `rand(N) < max(50, defender Link)`, N = 300 / 400 by ability. Consumes 0 or 1 draws. */
export function dodgeStep(a: AbilityCtx, move: MoveDef, defenderLink: number, rng: Rng | null, firstStrike: boolean = true): HitStepResult {
  const idle = a.defStatus === ST.SLEEP || a.defStatus === ST.FREEZE || a.defStatus === ST.UNTARGETABLE;
  if (rng && firstStrike && !idle) {
    const N = dodgeN(a, move);
    if (N > 0 && randInt(rng, N) < Math.max(50, defenderLink)) return { blocked: 'dodge', by: a.def };
  }
  return {};
}

export function hitStep(a: AbilityCtx, move: MoveDef, defenderLink: number, rng: Rng | null, firstStrike: boolean = true): HitStepResult {
  const pre = immunityStep(a, move);
  return pre.blocked ? pre : dodgeStep(a, move, defenderLink, rng, firstStrike);
}

/** Type code adjustment of the attacker: ability 85 turns 1 (no effect), 2 (not very effective) and 6 (quarter) into 0 (neutral). */
export function adjustTypeCode(a: AbilityCtx, code: number): number {
  return a.att === AB.OMNIPOTENT && (code === 1 || code === 2 || code === 6) ? 0 : code;
}

/** Solid Rock (defender, attacker not Mold Breaker): a super-effective factor (codes 3, 4) is multiplied by 3/4, in binary32. */
export function solidRockFactor(a: AbilityCtx, code: number, mult: number): number {
  if (a.def === AB.SOLID_ROCK && !isMoldBreaker(a.att) && (code === 3 || code === 4)) return f(f(mult * 3) / 4);
  return mult;
}

// ---------------------------------------------------------------- 5. strikes [C]

export interface StrikeTables { denominator: number[]; denominatorSimple: number[]; thresholdSimple: number[] }

export interface StrikeResult { strikes: number; /** the roll succeeded (stage resets apply) */ success: boolean; armor: boolean; rolled: boolean }

/**
 * Number of strikes 1..3. Move effect 0x0A = fixed 2; a move with the multi-strike flag rolls with the crit level (raised to 1 by move effect 9 or the
 * High-crit item); success = 2 strikes, 3 with Sniper. Battle / Shell Armor on the defender (attacker not Mold Breaker) force 1.
 * RNG: one draw when a roll is made. Order of the armor test relative to the roll is [G] (the roll is made first).
 */
export function strikeCount(a: AbilityCtx, move: MoveDef, tables: StrikeTables | undefined, rng: Rng): StrikeResult {
  // Warrior Skill effect 0x17 (block crits) on the defender: the resolver returns before the roll, nothing is drawn
  if (a.forceSingleStrike) return { strikes: 1, success: false, armor: false, rolled: false };
  let n = 1, success = false, rolled = false;
  if (hasEffect(move, 0x0A)) { n = 2; success = true; }
  else if (move.multiStrike && tables) {
    let L = Math.max(0, Math.min(4, a.critLevel));
    if (hasEffect(move, 9) || a.highCritItem) L = Math.max(L, 1);
    rolled = true;
    if (a.att === AB.SIMPLE) success = randInt(rng, tables.denominatorSimple[L]) < tables.thresholdSimple[L];
    else success = randInt(rng, tables.denominator[L]) === 0;
    if (success) n = a.att === AB.SNIPER ? 3 : 2;
  }
  let armor = false;
  if (n > 1 && !isMoldBreaker(a.att) && (a.def === AB.BATTLE_ARMOR || a.def === AB.SHELL_ARMOR)) { n = 1; armor = true; }
  return { strikes: n, success: success && n > 1, armor, rolled };
}

// ---------------------------------------------------------------- 3. stage engine (recompute)

/** Channel indices A..F. */
const CH = { ATK: 0, DEF: 1, SPD: 2, ACC: 3, CRIT: 4, MOVE: 5 } as const;

/** Stage kinds (Tokusei kind 1..11) -> [channel, sign]. */
const KIND_CHANNEL: Record<number, [number, number]> = {
  1: [CH.ATK, 1], 2: [CH.DEF, 1], 3: [CH.MOVE, 1], 4: [CH.SPD, 1], 5: [CH.ACC, 1], 6: [CH.CRIT, 1],
  7: [CH.ATK, -1], 8: [CH.DEF, -1], 9: [CH.MOVE, -1], 10: [CH.SPD, -1], 11: [CH.ACC, -1],
};

/** Apply(id): add the ability's two kinds (x param x mult) to the channels. No-op without the Tokusei table or for kind 20 / unknown. */
export function applyTokusei(data: GameData, id: number, ch: number[], mult: number = 1): void {
  const t = data.tokusei && data.tokusei[id];
  if (!t) return;
  for (const k of t.kinds) {
    const c = KIND_CHANNEL[k];
    if (c) ch[c[0]] += c[1] * t.param * mult;
  }
}

/** Abilities whose own channels are switched by the unit's own counter (pair entry (i, i)): the counter is a 2 / 1 trigger marker [L]. */
export const COUNTER_TRIGGERED: readonly number[] = [AB.BODYGUARD, AB.STEADFAST, AB.JUSTIFIED, AB.SPIRIT, AB.MOXIE, AB.FLASH_FIRE, AB.MOTOR_DRIVE, AB.LIGHTNINGROD];

/** Hero: over units 0..0x14 that are valid and not KO-flagged (the core removes KO'd units at once), the strength
 * (unitStrength mode 0) summed for the tested unit's side (`own`, the unit included) and for every other army (`others`). */
function armyStrength(s: BattleState, side: number): [number, number] {
  let own = 0, others = 0;
  for (const u of s.units) { if (u.hp <= 0) continue; const v = unitStrength(s.data, u, 0); if (u.side === side) own += v; else others += v; }
  return [own, others];
}

/** Ability 90 isolation: no other living unit within 3 steps (and none adjacent). [G] Manhattan distance stands in for the BFS path distance. */
function isolated(s: BattleState, u: Unit): boolean {
  for (const v of s.units) {
    if (v.id === u.id) continue;
    if (Math.abs(v.x - u.x) + Math.abs(v.y - u.y) <= 3) return false;
  }
  return true;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * One unit's channels A..F from its gimmick slots, own ability, own counter, active relations (the pair-table abilities of other units) and Warrior Skills (skills.ts).
 * Items (the other source of the game's recompute) are not modelled.
 */
export function unitChannels(s: BattleState, u: Unit): number[] {
  const ch = rawChannels(s, u);
  if (s.rules.levels) { ch[CH.ATK] = 0; ch[CH.DEF] = 0; }   // LEVELS: Atk / Def are Gen V stages on Unit.stg (levelChannelStages), the ROM channels stay neutral
  return ch;
}

/** LEVELS (user 2026-12-21, design choice, not ROM): the Atk / Def change the unit's ability, gimmick objects and ROM move-effect relations ask for right now, as ordinary Gen V stages for BOTH stats (Atk + SpA, Def + SpD). */
export function levelChannelStages(s: BattleState, u: Unit): { atk: number; def: number } {
  const ch = rawChannels(s, u);
  return { atk: ch[CH.ATK], def: ch[CH.DEF] };
}

function rawChannels(s: BattleState, u: Unit): number[] {
  const d = s.data, ch = [0, 0, 0, 0, 0, 0];
  gimmickSlotChannels(s, u, ch);
  const ab = abilityOf(d, u);
  switch (ab) {
    case AB.BLAZE: case AB.TORRENT: case AB.OVERGROW: case AB.SWARM:
      if (3 * u.hp <= u.maxHp) applyTokusei(d, ab, ch); break;                    // the move type does not matter [C]
    case AB.GUTS: case AB.PRIDE:
      if (AILMENTS.indexOf(u.status) >= 0) applyTokusei(d, ab, ch); break;
    case AB.HERO: {
      const [own, others] = armyStrength(s, u.side);
      if (3 * own <= others) applyTokusei(d, ab, ch); break;                      //  [C]
    }
    case AB.ABILITY_62:
      if (!s.units.some((v) => v.id !== u.id && v.side === u.side)) applyTokusei(d, ab, ch); break;
    case AB.COMPOUNDEYES: case AB.SPRINT: applyTokusei(d, ab, ch); break;
    case AB.ABILITY_90: if (isolated(s, u)) ch[CH.MOVE] += 2; break;              // hard-coded +2 [C]
    default:
      if (COUNTER_TRIGGERED.indexOf(ab) >= 0 && n0(u.counter) > 0) applyTokusei(d, ab, ch);
  }
  if (u.relations) {
    for (const r of u.relations) {
      if (r.value <= 0) continue;
      if (r.kind === REL_MOVE) {
        // Stat-stage move effects: each active source adds its +-1 to its channel [L: one entry per effect, see status.ts].
        const e = MOVE_STAGE_EFFECTS[r.effect === undefined ? -1 : r.effect];
        if (e) ch[e.channel] += e.delta;
        continue;
      }
      if (r.kind !== 0) continue;
      const src = s.units.find((v) => v.id === r.from);
      if (src) applyTokusei(d, abilityOf(d, src), ch);
    }
  }
  skillChannels(s, u, ch);
  return ch;
}

/**
 * Recompute: reset every living unit's stages / accStage / critLevel / moveMod and apply the channels. Also the one-shot rescues
 * (ability 0x2D, Spirit 0x2E: 3*HP < maxHP and not used yet). Needs GameData.tokusei (otherwise it only runs the one-shots).
 * `rng` is needed for ability 45's sleep length; without it ability 45 waits for the next call that has one.
 */
export function recompute(s: BattleState, rng?: Rng, emit?: (u: Unit, ab: number, effect: AbilityEffect, amount?: number) => void, emitEvent?: (e: BattleEvent) => void): void {
  const d = s.data;
  for (const u of s.units) {
    const ab = abilityOf(d, u);
    if ((ab === AB.ABILITY_45 || ab === AB.SPIRIT) && !u.usedOneShot && 3 * u.hp < u.maxHp) {
      if (ab === AB.SPIRIT) { u.hp = u.maxHp; u.counter = 2; u.usedOneShot = true; if (emit) emit(u, ab, 'oneShot', u.maxHp); }
      else if (rng) {
        // Sleep length 4 - rand(3), counted down and cured by status.ts.
        u.status = ST.SLEEP; u.statusCount = 4 - randInt(rng, 3); u.hp = u.maxHp; u.usedOneShot = true;
        if (emit) emit(u, ab, 'oneShot', u.maxHp);
      }
    }
  }
  for (const u of s.units) {
    energize(s, u);                             // Warrior Skill effect 28: grade 4 (skills.ts)
    if (u.hp > 0 && s.rules.levels) syncSkillStages(s, u, emitEvent, levelChannelStages(s, u));   // LEVELS: skill, ability, object and ROM move-effect Atk / Def as Gen V stages on Unit.stg (skills.ts)
    // Without the Tokusei table only units under a move stage effect or a Warrior Skill are derived; the others keep their stages.
    if (!d.tokusei && !(u.relations && u.relations.some((r) => r.kind === REL_MOVE)) && !hasSkillState(u) && !(u.gimmickSlots && u.gimmickSlots.length)) continue;
    const ch = unitChannels(s, u);
    const st = (c: number): number => clamp(4 + ch[c], 0, 8);
    u.stages = [st(CH.ATK), st(CH.DEF), st(CH.SPD)];
    u.accStage = st(CH.ACC);
    u.critLevel = clamp(ch[CH.CRIT], 0, 4);
    u.moveMod = Math.min(6, ch[CH.MOVE]);
  }
}

/** (unit, 0x56): one of the unit's gimmick slots holds a live Trap (22) or Switch (86) instance, whatever the slot's value (the
 * Test reads only the instance type). Such a unit cannot be commanded (canCommand, after the recharge test) and cannot move (can-move,
 * And) until the phase start releases the slot (gimmicks.ts gimmickPhaseStart). */
export function objectHeld(s: BattleState, u: Unit): boolean {
  if (!u.gimmickSlots || !s.objects) return false;
  for (const g of u.gimmickSlots) {
    if (g.obj < 0) continue;
    const o = s.objects[g.obj];
    if (o && o.alive && (o.type === 22 || o.type === 86)) return true;
  }
  return false;
}

/** First source of: each of the unit's 4 gimmick slots with value >= 1 whose instance has a valid
 * Type (< 0x94; a reset instance has none) adds the type's `effect` (= Gimmick.dat w14_f): 0x1C / 0x1F / 0x22 raise Atk / Def / Spd, 0x1B and 0x1D, 0x1E and 0x20,
 * 0x21 and 0x23 lower them, 0x24 lowers Acc, one point each: the channels of MOVE_STAGE_EFFECTS for ids 27..36. */
export function gimmickSlotChannels(s: BattleState, u: Unit, ch: number[]): void {
  if (!u.gimmickSlots || !s.objects || !s.data.gimmicks) return;
  for (const g of u.gimmickSlots) {
    if (g.value < 1 || g.obj < 0) continue;
    const o = s.objects[g.obj];
    if (!o || !o.alive) continue;
    const id = s.data.gimmicks.types[o.type]?.effect;
    if (id === undefined || id < 0x1b || id > 0x24) continue;
    const e = MOVE_STAGE_EFFECTS[id];
    ch[e.channel] += e.delta;
  }
}

/** Move bonus / penalty for moveStat: (bonus, penalty) from Unit.moveMod. */
export function moveBonusPenalty(u: Unit): [number, number] {
  const m = n0(u.moveMod);
  return m >= 0 ? [m, 0] : [0, -m];
}

// ---------------------------------------------------------------- relations (pair table)

export const REL_STAGE = 0, REL_MEDIC = 1;
/** Relation kind 2: the unit is under the stat-stage effect `effect` of unit `from`'s move. */
export const REL_MOVE = 2;

/** The unit's active effect set: the Link-100 copies at Link 100, else the normal slots. */
export const activeEffects = (u: Unit, m: MoveDef): { id: number; chance: number }[] => (u.link >= 100 && m.effectsLink ? m.effectsLink : (m.effects || []));
/** Whether the unit's move has effect `id` in its active set: Link 100 drops e.g. recharge, recoil and rampage [E]. */
export const moveHas = (u: Unit, m: MoveDef, id: number): boolean => activeEffects(u, m).some((e) => e.id === id);

/** The unit's own pair timer (unit +0x1C + 4 * own slot): the largest timer of its move relations on itself. */
export function selfTimer(u: Unit): number {
  let t = 0;
  for (const r of u.relations || []) if (r.kind === REL_MOVE && r.from === u.id && r.value > t) t = r.value;
  return t;
}

/**
 * The stat-stage move effects: effect id -> channel, delta (+-1) and whom it applies to ('target' = the defender, 'user' = the attacker).
 * Effect 25 is listed as "lower user Def (recoil-like)" in the table; the same section also lists 25 among the recharge moves [L: table taken].
 */
export const MOVE_STAGE_EFFECTS: Record<number, { channel: number; delta: number; on: 'target' | 'user' }> = {
  27: { channel: CH.ATK, delta: -1, on: 'target' }, 30: { channel: CH.DEF, delta: -1, on: 'target' }, 33: { channel: CH.SPD, delta: -1, on: 'target' },
  36: { channel: CH.ACC, delta: -1, on: 'target' }, 58: { channel: CH.MOVE, delta: -1, on: 'target' },
  28: { channel: CH.ATK, delta: 1, on: 'user' }, 31: { channel: CH.DEF, delta: 1, on: 'user' }, 34: { channel: CH.SPD, delta: 1, on: 'user' },
  29: { channel: CH.ATK, delta: -1, on: 'user' }, 32: { channel: CH.DEF, delta: -1, on: 'user' }, 35: { channel: CH.SPD, delta: -1, on: 'user' },
  25: { channel: CH.DEF, delta: -1, on: 'user' },
  // Effect 59 lowers the user's Atk and Def: two sources, the Def half is stored under the pseudo id EFFECT_59_DEF (status.ts applies both).
  59: { channel: CH.ATK, delta: -1, on: 'user' }, 0x13B: { channel: CH.DEF, delta: -1, on: 'user' },
};
export const EFFECT_59_DEF = 0x13B;

/** Value for a new relation on `u`: 2 when the owner's army is not the one whose turn it is, else 1 [L]. */
export function relationValue(s: BattleState, u: Unit): number { return u.side === s.side ? 1 : 2; }

export function addRelation(s: BattleState, target: Unit, from: Unit, kind: number = REL_STAGE): void {
  const v = relationValue(s, target);
  const rels = target.relations || (target.relations = []);
  for (const r of rels) if (r.from === from.id && r.kind === kind) { if (r.value < v) r.value = v; return; }
  rels.push({ from: from.id, kind, value: v });
}

const hasRelation = (u: Unit, from: number, kind: number): boolean => !!u.relations && u.relations.some((r) => r.from === from && r.kind === kind && r.value > 0);

// ---------------------------------------------------------------- statuses (shared primitives; the rules proper are in status.ts)

/** Warlord-item ids that block statuses 1..7 and 9 (item 54, item 125; kind 28): the ids are not modelled [G], so the list is empty. */
export const STATUS_CHARM_ITEMS: number[] = [];
/** Warlord item 0x2C: prevents burning and freezing. */
export const ITEM_44 = 0x2C;
/** Item kind -> statuses it blocks while Unit.blockTimer > 0 [L]. */
const BLOCK_KIND_STATUSES: Record<number, number[]> = { 18: [1], 19: [2], 20: [3, 4], 22: [5], 23: [7], 28: [1, 2, 3, 4, 5, 6, 7, 9] };

/** The unit's item id: its own Unit.item, else the warlord's. -1 = none. */
export function itemOf(s: BattleState, u: Unit): number {
  if (s.magicRoom) return -1;   // DESIGN Magic Room (lingering.ts, 9.61): held items and the Item command are suppressed
  if (u.item >= 0) return u.item;
  const w = u.warlord >= 0 ? s.data.warlords[u.warlord] : undefined;
  return w && w.item !== undefined ? w.item : -1;
}

/** Give the unit the temporary status protection of an item kind for 3 phases. */
export function grantStatusBlock(u: Unit, kind: number): void { u.blockKind = kind; u.blockTimer = 3; }

/**
 * Eligibility step (unit source): alive, status 0, type immunities (Poison / Steel vs poison and bad poison, Fire vs burn, Ice vs freeze),
 * Item 44 (burn, freeze), and no Warrior Skill effect 25 `block_status` on the target (status 8 is not tested for it). Null = eligible. [C]
 */
export function statusIneligible(s: BattleState, target: Unit, status: number): 'type' | 'item' | 'skill' | null {
  if (target.hp <= 0 || target.status !== ST.NONE) return 'type';
  const types = s.data.species[target.species].types;
  if ((status === ST.POISON || status === ST.BAD_POISON) && (types.indexOf(T.POISON) >= 0 || types.indexOf(T.STEEL) >= 0)) return 'type';
  if (status === ST.BURN && types.indexOf(T.FIRE) >= 0) return 'type';
  if (status === ST.FREEZE && types.indexOf(T.ICE) >= 0) return 'type';
  if (status !== ST.UNTARGETABLE && hasSkillEffect(s, target, SE.BLOCK_STATUS)) return 'skill';
  if ((status === ST.BURN || status === ST.FREEZE) && itemOf(s, target) === ITEM_44) return 'item';
  return null;
}

/**
 * Immunity step (run by the apply step, i.e. AFTER the chance roll of a move effect): Limber / Immunity / Own Tempo unless the source is a
 * Mold Breaker, the protection item timer, the status charm. [C] Not modelled: a story-flag (0xB5) exemption of warlord 0xC6 [L].
 */
export function statusProtected(s: BattleState, target: Unit, status: number, moldBreaker: boolean): 'item' | 'ability' | 'charm' | null {
  if (!moldBreaker && statusImmune(abilityOf(s.data, target), status)) return 'ability';
  if (n0(target.blockTimer) > 0 && n0(target.blockKind) > 0) {
    const l = BLOCK_KIND_STATUSES[n0(target.blockKind)];
    if (l && l.indexOf(status) >= 0) return 'item';
  }
  if (STATUS_CHARM_ITEMS.indexOf(itemOf(s, target)) >= 0 && [1, 2, 3, 4, 5, 6, 7, 9].indexOf(status) >= 0) return 'charm';
  return null;
}

/** Why `status` cannot be put on `target` (null = it can): the eligibility step, then the immunity step. */
export function statusBlockReason(s: BattleState, target: Unit, status: number, moldBreaker: boolean): 'type' | 'item' | 'ability' | 'charm' | 'skill' | null {
  return statusIneligible(s, target, status) || statusProtected(s, target, status, moldBreaker);
}

/**
 * The counter a new status starts with (draws it before the chance roll): sleep `sleepBase - rand(3)`, confusion / 8 / 9 `4 - rand(4)`;
 * Undefined = no draw (the apply step then leaves the counter, bad poison aside: see setStatus).
 */
export function statusDuration(status: number, rng: Rng, sleepBase: number = 4): number | undefined {
  if (status === ST.SLEEP) return sleepBase - randInt(rng, 3);
  if (status === ST.CONFUSION || status === ST.UNTARGETABLE || status === 9) return 4 - randInt(rng, 4);
  return undefined;
}

/** Set the status and its counter: `count` from statusDuration; bad poison 1 when the victim's army is the army whose phase is running. */
export function setStatus(s: BattleState, target: Unit, status: number, count: number | undefined): void {
  target.status = status;
  if (count !== undefined) target.statusCount = count;
  else if (status === ST.BAD_POISON && target.side === s.side) target.statusCount = 1;
}

/**
 * Put `status` on the unit with the game's counter rules: sleep `4 - rand(3)`, confusion `4 - rand(4)`,
 * Status 8 / 9 `4 - rand(4)`, bad poison 1 when the victim's army is the army whose phase is running (else untouched). `sleepBase` = 6 for ability 75.
 */
export function applyStatus(s: BattleState, target: Unit, status: number, rng: Rng, sleepBase: number = 4): void {
  setStatus(s, target, status, statusDuration(status, rng, sleepBase));
}

/** Whether `ab` makes the unit immune to `status`. Mold Breaker of the source is the caller's check. */
export function statusImmune(ab: number, status: number): boolean {
  if (ab === AB.LIMBER && status === ST.PARALYSIS) return true;
  if (ab === AB.IMMUNITY && (status === ST.POISON || status === ST.BAD_POISON)) return true;
  if (ab === AB.OWN_TEMPO && status === ST.CONFUSION) return true;
  return false;
}

// ---------------------------------------------------------------- hooks used by battle.ts

type Emit = (e: { type: 'ability'; unit: number; ability: number; effect: AbilityEffect; target?: number; amount?: number }) => void;

function heal(u: Unit, amount: number): number {
  const a = Math.min(u.maxHp - u.hp, amount);
  if (a > 0) u.hp += a;
  return a > 0 ? a : 0;
}

/** Effects after an absorbed move: Water / Volt Absorb heal maxHP/4; Flash Fire, Motor Drive, Lightningrod set their trigger marker. */
export function onAbsorb(s: BattleState, defender: Unit, ab: number, emit: Emit): void {
  emit({ type: 'ability', unit: defender.id, ability: ab, effect: ab === AB.LEVITATE ? 'immune' : 'absorb' });
  if (ab === AB.WATER_ABSORB || ab === AB.VOLT_ABSORB) {
    const a = heal(defender, defender.maxHp >> 2);
    if (a > 0) emit({ type: 'ability', unit: defender.id, ability: ab, effect: 'heal', amount: a });
  } else if (ab === AB.FLASH_FIRE || ab === AB.MOTOR_DRIVE || ab === AB.LIGHTNINGROD) {
    defender.counter = 2;                       // [L] marker value; the stage change is the ability's Tokusei kinds (unitChannels)
  }
}

/**
 * Status application from an ability (contact effects, songs): eligibility and immunities (statusBlockReason: type, item 44, abilities unless the source
 * Is a Mold Breaker, protection items), never overwrites an existing status; durations by applyStatus.
 */
export function inflictStatus(s: BattleState, target: Unit, status: number, sourceAbility: number, rng: Rng): boolean {
  if (statusBlockReason(s, target, status, isMoldBreaker(sourceAbility)) !== null) return false;
  applyStatus(s, target, status, rng);
  return true;
}

/**
 * OnHit: abilities that react to a damaged defender (contact retaliation, ability 99). `dealt` = damage > 0.
 * Contact = the attacker's own move category is direct (6, 7, 12, 13).
 */
export function onHit(s: BattleState, attacker: Unit, defender: Unit, move: MoveDef, dealt: boolean, rng: Rng, emit: Emit,
  flinch?: (target: Unit, by: Unit) => void): void {
  if (!dealt) return;
  const d = s.data, dab = abilityOf(d, defender), aab = abilityOf(d, attacker);
  if (aab === AB.SHACKLE && abilityOf(d, defender) !== AB.CLEAR_BODY) {
    addRelation(s, defender, attacker);
    emit({ type: 'ability', unit: attacker.id, ability: aab, effect: 'shackle', target: defender.id });
  }
  if (dab === AB.JUSTIFIED && move.type === T.DARK && n0(defender.counter) < 2) {   //  [L]
    defender.counter = 2;
    emit({ type: 'ability', unit: defender.id, ability: dab, effect: 'oneShot', target: attacker.id });
  }
  if (!isDirectCategory(move.category)) return;
  if (dab === AB.ABILITY_30) {
    const loss = attacker.maxHp >> 3, before = attacker.hp;
    attacker.hp = Math.max(1, attacker.hp - loss);                                  // never below 1 [C]
    emit({ type: 'ability', unit: defender.id, ability: dab, effect: 'retaliate', target: attacker.id, amount: before - attacker.hp });
    return;
  }
  const status = dab === AB.POISON_POINT ? ST.POISON : dab === AB.STATIC ? ST.PARALYSIS : dab === AB.FLAME_BODY ? ST.BURN
    : dab === AB.FROSTBITE ? ST.FREEZE : 0;
  if (status !== 0) {
    if (dab === AB.FROSTBITE && move.id === WAZA_NO_FROSTBITE) return;
    // ROM order (ROM_AUDIT 12): attacker status 0 -> eligibility -> immunity / block -> ONLY THEN the 30 % roll;
    // A blocked attacker draws nothing and shows nothing.
    if (attacker.status !== ST.NONE) return;
    if (statusBlockReason(s, attacker, status, false) !== null) return;
    if (randInt(rng, 100) < 30) {
      inflictStatus(s, attacker, status, -1, rng);
      emit({ type: 'ability', unit: defender.id, ability: dab, effect: 'status', target: attacker.id, amount: status });
    }
  } else if (dab === AB.TENACITY) {
    if (randInt(rng, 100) < 30) {
      // Flinch is applied by the caller's callback (status.ts applyFlinch); without it only the log event exists.
      emit({ type: 'ability', unit: defender.id, ability: dab, effect: 'flinch', target: attacker.id });
      if (flinch) flinch(attacker, defender);
    }
  }
}

/** The attacker was dodged: Dodge (0x1D) lowers the attacker's Def and Spd by its Tokusei kinds; Clear Body blocks it. */
export function onDodged(s: BattleState, attacker: Unit, defender: Unit, emit: Emit): void {
  const dab = abilityOf(s.data, defender);
  emit({ type: 'ability', unit: defender.id, ability: dab, effect: 'dodge', target: attacker.id });
  if (dab === AB.DODGE && abilityOf(s.data, attacker) !== AB.CLEAR_BODY) {
    addRelation(s, attacker, defender);
    emit({ type: 'ability', unit: defender.id, ability: dab, effect: 'dodgeDebuff', target: attacker.id });
  }
}

/** OnDefeat: the killer's reactions: Moxie (counter 2), ability 98 (kill counter, max 31), ability 72 (acts again). */
export function onDefeat(s: BattleState, killer: Unit, victim: Unit, emit: Emit): void {
  if (killer.side === victim.side) return;
  const ab = abilityOf(s.data, killer);
  if (ab === AB.MOXIE) { killer.counter = 2; emit({ type: 'ability', unit: killer.id, ability: ab, effect: 'moxie', target: victim.id }); }
  else if (ab === AB.CONQUEROR) { killer.counter = Math.min(31, n0(killer.counter) + 1); emit({ type: 'ability', unit: killer.id, ability: ab, effect: 'conqueror', target: victim.id, amount: killer.counter }); }
  else if (ab === AB.CELEBRATE) {
    killer.hasActed = false;                                   // [L] "own counter 1 clears its acted state"
    emit({ type: 'ability', unit: killer.id, ability: ab, effect: 'celebrate', target: victim.id });
  }
  // TODO(Explode 0x53): on defeat a power-100 hit step on the 8 neighbours; the move/type it uses is not modelled [L].
}


/** Cells of `a` and `b` may be exchanged: each can end on the other's cell (mode 8, approximated by `canEnd`; the height rule of mode 8 is not applied [G]). */
function canSwap(s: BattleState, a: Unit, b: Unit): boolean {
  return canEnd(s, a, cellAt(s, b.x, b.y)) && canEnd(s, b, cellAt(s, a.x, a.y));
}
export const unitHeldFlag = (s: BattleState, u: Unit): boolean => (u.flinch || 0) > 0 || !!u.cantAct || u.status === ST.SLEEP || u.status === ST.FREEZE || objectHeld(s, u);

/**
 * Ability 0x5C, (ROM_AUDIT 10): after the attack the ATTACKER (ability 0x5C, not the +0xC unit, not held) swaps every hit victim that is still
 * On the board with one random orthogonal neighbour of that victim: same army as the victim, not the attacker, not the +0xC unit, not held, swap legal both ways.
 * One `rand(count)` per victim that has candidates. Returns the units that moved (they get the arrival routine like other displaced units).
 */
export function onDisgust(s: BattleState, attacker: Unit, victims: Unit[], rng: Rng, emit: Emit): Unit[] {
  const moved: Unit[] = [];
  if (abilityOf(s.data, attacker) !== AB.DISGUST || attacker.noStatusKill || unitHeldFlag(s, attacker)) return moved;
  for (const v of victims) {
    if (!s.units.includes(v) || v.hp <= 0) continue;
    const cands: Unit[] = [];
    for (let k = 0; k < 4; k++) {
      const o = unitAt(s, v.x + DX[k], v.y + DY[k]);
      if (o && o !== v && o.side === v.side && o.id !== attacker.id && !o.noStatusKill && !unitHeldFlag(s, o) && canSwap(s, v, o)) cands.push(o);
    }
    if (!cands.length) continue;
    const o = cands[randInt(rng, cands.length)];
    const vf = { x: v.x, y: v.y }, of = { x: o.x, y: o.y };
    v.x = of.x; v.y = of.y; o.x = vf.x; o.y = vf.y;
    emit({ type: 'ability', unit: attacker.id, ability: AB.DISGUST, effect: 'disgust', target: v.id });
    moved.push(v, o);
  }
  return moved;
}


/**
 * Ability 0x3C, (ROM_AUDIT 10), before the hit loop: for each target, the first orthogonal neighbour (direction order) that is an ALLY of the target with
 * Ability 0x3C, own marker 0, not the attacker, not the +0xC unit, not held (flinch, cannot-act flag, sleep, freeze) and NOT itself a target of this attack, and whose cell swap
 * With the target is legal both ways, swaps cells with the target and takes the hit; its marker becomes 1 (runs down at its army's next turn start: once per enemy phase).
 * No draw. [G]: only the first guard per target (the ROM keeps scanning the neighbours of the victim's new cell), legality = `canEnd` both ways (mode 8 also has the height rule).
 * Returns the new target list (a guard replaces the unit it protects) and the units that changed cells.
 */
export function applyBodyguards(s: BattleState, attacker: Unit, targets: number[], emit: Emit): { targets: number[]; moved: Unit[] } {
  const moved: Unit[] = [], out = targets.slice();
  const isTarget = (id: number): boolean => targets.includes(id);
  for (let i = 0; i < out.length; i++) {
    const v = s.units.find((x) => x.id === out[i]);
    if (!v || v.hp <= 0) continue;
    for (let k = 0; k < 4; k++) {
      const g = unitAt(s, v.x + DX[k], v.y + DY[k]);
      if (!g || g.id === v.id || g.id === attacker.id || g.side !== v.side || abilityOf(s.data, g) !== AB.BODYGUARD || n0(g.counter) !== 0) continue;
      if (g.noStatusKill || unitHeldFlag(s, g) || isTarget(g.id) || !canSwap(s, v, g)) continue;
      const vf = { x: v.x, y: v.y }, gf = { x: g.x, y: g.y };
      v.x = gf.x; v.y = gf.y; g.x = vf.x; g.y = vf.y;
      g.counter = 1;
      emit({ type: 'ability', unit: g.id, ability: AB.BODYGUARD, effect: 'bodyguard', target: v.id });
      out[i] = g.id; moved.push(v, g);
      break;
    }
  }
  return { targets: out, moved };
}

/** After the unit moved: the sleep songs (0x49, 0x4A, 0x4B),. Units under Warrior Skill effect 21 or 25 are skipped [L]. */
export function onMoved(s: BattleState, u: Unit, rng: Rng, emit: Emit): void {
  const ab = abilityOf(s.data, u);
  if (ab !== AB.LULLABY && ab !== AB.CALMING && ab !== AB.DAZE) return;
  const N = ab === AB.DAZE ? 400 : 500;
  for (const v of s.units) {
    if (v.side === u.side || v.status !== ST.NONE) continue;
    // (ROM_AUDIT 15): per victim, BEFORE the roll: not the +0xC unit, status 0, no Warrior Skill 21 / 25, no Block item and no
    // Sleep immunity (Insomnia family); only then distance <= 2 and height within 3, then rand(N) in. Immune victims draw nothing.
    if (v.noStatusKill) continue;
    if (hasSkillEffect(s, v, SE.EVADE) || hasSkillEffect(s, v, SE.BLOCK_STATUS)) continue;
    if (statusBlockReason(s, v, ST.SLEEP, false) !== null) continue;
    if (Math.abs(v.x - u.x) + Math.abs(v.y - u.y) > 2 || !heightWithin3(s, u, v)) continue;
    if (randInt(rng, N) < Math.max(50, v.link)) {
      applyStatus(s, v, ST.SLEEP, rng, ab === AB.DAZE ? 6 : 4);
      emit({ type: 'ability', unit: u.id, ability: ab, effect: 'sleepSong', target: v.id });
    }
  }
}

const TERRAIN_HEAL: Record<number, number[]> = {
  [AB.ABILITY_47]: [1, 22], [AB.GULP]: [2, 20], [AB.HERBIVORE]: [4], [AB.SANDPIT]: [8, 17, 18, 21], [AB.ABILITY_51]: [1, 8, 17, 18, 21, 22],
};

/** Grace items (Item.dat ids 5..10, item category 0x13): pairs, identical in / /. */
export const GRACE_TERRAINS: Record<number, number[]> = { 5: [4], 6: [2, 0x14], 7: [1, 0x16], 8: [7], 9: [0xC], 10: [5, 0x13] };
/** Item.dat +0x16 bits 10..14 of items 5..10 (read at the use write): 3 phases, read from the shipped Item.dat [E]. */
export const GRACE_DURATION = 3;
export const isGraceItem = (id: number): boolean => id >= 5 && id <= 10;

/**
 * Use a held Grace item (generic use branch): the unit's item slot (+0x74 bits 0..8, the held item, unchanged) is rewritten with the item and
 * Its timer (bits 9..13, shared with the Block items = Unit.blockTimer) set to the duration. The item is NOT consumed [C]; decremented at each own phase
 * Start (statusTick). No other condition is tested by the branch (the menu / AI gates are and the Item list). Returns false when no Grace is held.
 */
export function useGraceItem(u: Unit): boolean {
  if (u.hp <= 0 || !isGraceItem(u.item)) return false;
  u.activeItem = u.item; u.blockKind = 0; u.blockTimer = GRACE_DURATION;
  return true;
}

/** End-of-phase Grace heal: not noStatusKill, held Grace item, timer >= 1, own cell terrain in the item's pair -> heal floor(maxHP / 3), capped. */
export function graceHeal(s: BattleState, u: Unit, emit: (e: BattleEvent) => void): number {
  if (u.noStatusKill || u.hp <= 0 || n0(u.blockTimer) < 1 || !isGraceItem((u.activeItem ?? -1))) return 0;
  if (GRACE_TERRAINS[(u.activeItem ?? -1)].indexOf(cellAt(s, u.x, u.y).t) < 0) return 0;
  const a = heal(u, Math.floor(u.maxHp / 3));
  if (a > 0) emit({ type: 'graceHeal', unit: u.id, item: (u.activeItem ?? -1), amount: a });
  return a;
}

/** The unit's own turn ends (after its attack or wait): terrain heals, Medic, Healer / Nurse. */
export function onUnitTurnEnd(s: BattleState, u: Unit, waited: boolean, emit: (e: BattleEvent) => void): void {
  const d = s.data, ab = abilityOf(d, u);
  if (u.status === ST.SLEEP || u.status === ST.FREEZE) { graceHeal(s, u, emit); return; }
  const terr = TERRAIN_HEAL[ab];
  if (terr && terr.indexOf(cellAt(s, u.x, u.y).t) >= 0) {
    const a = heal(u, u.maxHp >> 3);
    if (a > 0) emit({ type: 'ability', unit: u.id, ability: ab, effect: 'heal', amount: a });
  }
  graceHeal(s, u, emit);
  if (ab === AB.LUNCHBOX && waited) {
    const a = heal(u, Math.floor(u.maxHp / 6));
    if (a > 0) emit({ type: 'ability', unit: u.id, ability: ab, effect: 'heal', amount: a });
  }
  const ns = allyNeighbours(s, u);
  if (ab === AB.MEDIC) {
    for (const v of ns) {
      if (v.hp >= v.maxHp || hasRelation(v, u.id, REL_MEDIC) || v.noStatusKill) continue;       // once per turn per ally (pair marker); the +0xC bit-0 unit is skipped [C]
      const a = heal(v, v.maxHp >> 3);
      addRelation(s, v, u, REL_MEDIC);
      if (a > 0) emit({ type: 'ability', unit: u.id, ability: ab, effect: 'heal', target: v.id, amount: a });
    }
  }
  // (ROM_AUDIT 14): no roll; ANY status (!= 0: also confusion 6 and the gimmick states 8 / 9) of an ally within height 3 is set back to 0,
  // Except for the +0xC bit-0 unit; the unit itself is cured the same way when a Healer / Nurse stands next to it. The two ids behave alike.
  const cures = ab === AB.HEALER || ab === AB.NURSE;
  for (const v of ns) {
    if (cures && v.status !== ST.NONE && !v.noStatusKill) { v.status = ST.NONE; emit({ type: 'ability', unit: u.id, ability: ab, effect: 'cure', target: v.id }); }
    const vab = abilityOf(d, v);
    if ((vab === AB.HEALER || vab === AB.NURSE) && u.status !== ST.NONE && !u.noStatusKill) {
      u.status = ST.NONE; emit({ type: 'ability', unit: v.id, ability: vab, effect: 'cure', target: u.id });
    }
  }
}

/**
 * The army `side` starts its turn: relation / marker lifetimes tick down for its units, then ability 53 heals,
 * Shed Skin, ability 59, and the auras register on the qualifying units. Draw order: units in state order.
 */
export function onTurnStart(s: BattleState, side: number, rng: Rng, emit: Emit): void {
  turnStartTimers(s, side, s.rules.status === false);
  turnStartHeals(s, side, rng, emit, true);
  turnStartAuras(s, side, emit);
}

/** First part of onTurnStart: relation / marker lifetimes tick, cells moved reset, counter markers run down. `legacySleep` = the old placeholder sleep timer (rules.status false). */
export function turnStartTimers(s: BattleState, side: number, legacySleep: boolean = false): void {
  const d = s.data;
  for (const u of s.units) {
    if (u.side !== side) continue;
    u.cellsMoved = 0;                                                   // [L] cleared when the army's turn starts
    // Gimmick slot values -1 (min 0) for each slot with value >= 1
    if (u.gimmickSlots) for (const g of u.gimmickSlots) if (g.value >= 1) g.value--;
    if (u.relations) {
      const hadMove = u.relations.some((r) => r.kind === REL_MOVE);
      // A move stage effect outlives its source unit [G]; the others need the source's ability
      u.relations = u.relations.map((r) => ({ ...r, value: r.value - 1 })).filter((r) => r.value > 0 && (r.kind === REL_MOVE || s.units.some((v) => v.id === r.from)));
      if (hadMove && !d.tokusei && !u.relations.some((r) => r.kind === REL_MOVE)) { u.stages = [4, 4, 4]; u.accStage = 4; u.critLevel = 0; u.moveMod = 0; }
    }
    const ab = abilityOf(d, u);
    if (COUNTER_TRIGGERED.indexOf(ab) >= 0 && n0(u.counter) > 0) u.counter = n0(u.counter) - 1;
    // [G] legacy sleep timer, only with rules.status === false (the real counters are status.ts statusTick / statusCure).
    if (legacySleep && u.status === ST.SLEEP && u.statusCount !== undefined && u.statusCount > 0) {
      u.statusCount--;
      if (u.statusCount <= 0) { u.status = ST.NONE; u.statusCount = 0; }
    }
  }
}

/** Shed Skin (0x37): status in {1,2,3,4,5,7}: 50 % (rand(2) == 0) cured. Units of the army in state order. Returns the cured units. */
export function turnStartShedSkin(s: BattleState, side: number, rng: Rng, emit: Emit): Unit[] {
  const cured: Unit[] = [];
  for (const u of s.units.slice()) {
    if (u.side !== side || abilityOf(s.data, u) !== AB.SHED_SKIN || AILMENTS.indexOf(u.status) < 0) continue;
    if (randInt(rng, 2) === 0) { u.status = ST.NONE; cured.push(u); emit({ type: 'ability', unit: u.id, ability: AB.SHED_SKIN, effect: 'cure', target: u.id }); }
  }
  return cured;
}

/** Heals of the phase start (ability 53, ability 85, ability 44, Shed Skin when `shedSkin`, ability 59). Draw order: units in state order. */
export function turnStartHeals(s: BattleState, side: number, rng: Rng, emit: Emit, shedSkin: boolean = true): void {
  const d = s.data;
  for (const u of s.units.slice()) {
    if (u.side !== side) continue;
    const ab = abilityOf(d, u);
    if ((ab === AB.ABILITY_53 || ab === AB.OMNIPOTENT) || (ab === AB.ABILITY_44 && u.status === ST.SLEEP)) {
      const a = heal(u, u.maxHp >> 3);
      if (a > 0) emit({ type: 'ability', unit: u.id, ability: ab, effect: 'heal', amount: a });
    } else if (shedSkin && ab === AB.SHED_SKIN && AILMENTS.indexOf(u.status) >= 0) {
      if (randInt(rng, 2) === 0) { u.status = ST.NONE; emit({ type: 'ability', unit: u.id, ability: ab, effect: 'cure', target: u.id }); }
    } else if (ab === AB.SPONGE) {
      // (ROM_AUDIT 15): the ability 59 unit must not be the +0xC bit-0 unit or held (flinched, cannot-act flag, asleep, frozen, held by a Trap);
      // Candidates = the 4 neighbours in direction order that are enemies with HP > 1, not the +0xC unit, height within 3; ONE rand(count) picks the victim;
      // Warrior Skill effect 21 (evade) on the victim: nothing happens (no damage, no heal); else fp = maxHP(victim) >> 4, the victim's HP becomes max(1, HP - fp)
      // (so fp = 0 takes nothing) and the ability 59 unit heals max(1, fp >> 1) (from fp, NOT from the damage actually taken).
      if (u.noStatusKill || (u.flinch || 0) > 0 || u.cantAct || u.status === ST.SLEEP || u.status === ST.FREEZE || objectHeld(s, u)) continue;
      const cands: Unit[] = [];
      for (let k = 0; k < 4; k++) {
        const v = unitAt(s, u.x + DX[k], u.y + DY[k]);
        if (v && v.side !== u.side && v.hp > 1 && !v.noStatusKill && heightWithin3(s, u, v)) cands.push(v);
      }
      if (cands.length) {
        const v = cands[randInt(rng, cands.length)];
        if (hasSkillEffect(s, v, SE.EVADE)) continue;
        const fp = v.maxHp >> 4, take = v.hp - Math.max(1, v.hp - fp);
        v.hp -= take;
        const a = heal(u, Math.max(1, fp >> 1));
        emit({ type: 'ability', unit: u.id, ability: ab, effect: 'drain', target: v.id, amount: take });
        if (a > 0) emit({ type: 'ability', unit: u.id, ability: ab, effect: 'heal', amount: a });
      }
    }
  }
}

/** Auras register on the qualifying units. */
export function turnStartAuras(s: BattleState, side: number, emit: Emit): void {
  const d = s.data;
  // Auras: sources of the army whose turn starts. Targets: not the source, height within 3, cell distance <= 2 [L: Manhattan].
  for (const src of s.units) {
    if (src.side !== side) continue;
    const ab = abilityOf(d, src);
    if (ab !== AB.INTIMIDATE && ab !== AB.FRIGHTEN && ab !== AB.INTERFERENCE && ab !== AB.CONFIDENCE) continue;
    for (const t of s.units) {
      if (t.id === src.id) continue;
      if (Math.abs(t.x - src.x) + Math.abs(t.y - src.y) > 2 || !heightWithin3(s, src, t)) continue;
      const tab = abilityOf(d, t);
      if (ab === AB.CONFIDENCE) { if (t.side !== src.side) continue; }
      else {
        if (t.side === src.side) continue;
        if (tab === AB.CLEAR_BODY || (ab === AB.INTERFERENCE && tab === AB.KEEN_EYE)) continue;
        if (hasSkillEffect(s, t, SE.EVADE)) continue;                        // Warrior Skill effect 21 [L]
      }
      addRelation(s, t, src);
      emit({ type: 'ability', unit: src.id, ability: ab, effect: 'aura', target: t.id });
    }
  }
}

/** Sturdy: a defender at full HP survives a lethal hit with 1 HP (attacker not Mold Breaker). Returns the adjusted damage. */
export function sturdyDamage(a: AbilityCtx, defender: Unit, dmg: number): number {
  if (a.def === AB.STURDY && !isMoldBreaker(a.att) && defender.hp === defender.maxHp && dmg >= defender.hp) return defender.hp - 1;
  return dmg;
}
