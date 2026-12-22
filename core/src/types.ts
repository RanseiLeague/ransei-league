// Plain data types for the battle core. No classes, no methods: everything is JSON-serialisable
// (except GameData being large) so it ports to C structs one-to-one.
//
// Conventions
//  * Counts, HP and damage are integers. Percentages are integers where 100 = 1.0x. The damage chain
// Itself uses binary32 floats (Math.fround), as the original game does.
//  * Heights are integers in 1/100 of a game height unit (see HEIGHT_UNIT in grid.ts).
//  * Coordinates: x grows East (right), y grows South (down). North = (0,-1).
//  * Ids (species, move, shape, terrain, warlord, type) equal their index in the GameData array.

import type { LevelsConfig, SpeciesDesign } from './levels.ts';
import type { StageEffect, StageStat } from './stages.ts';
export type Dir = 0 | 1 | 2 | 3; // 0=N 1=E 2=S 3=W (clockwise)
export const DIR_N = 0, DIR_E = 1, DIR_S = 2, DIR_W = 3;

export interface Pos { x: number; y: number }
export interface Offset { dx: number; dy: number }

// ---------- data tables (supplied at runtime from the data pack) ----------

export interface TerrainDef {
  id: number;
  name: string;
  // LEGACY placeholder flags, honoured only when GameData.realMovement is falsy (see movement.ts).
  blocks: boolean;   // impassable for everyone
  water: boolean;    // only species with canSwim may enter
}

export interface SpeciesDef {
  id: number;
  name: string;
  hp: number;
  atk: number;
  def: number;
  spd: number;
  types: number[];   // 1 or 2 type ids
  mov: number;       // movement range in steps (clamped to 1..6 by the movement code)
  jumper: boolean;   // has the "jump" ability: height step limit 4.0 instead of 2.0 units
  move: number;      // move id
  ability: number;   // first ability id, -1 = none (hook only)
  abilities?: number[]; // all ability ids (hook only)
  canSwim: boolean; // legacy placeholder movement only
}

export interface WarlordDef {
  id: number;
  name: string;
  /** Warrior Skill = Saihai id (index into GameData.saihai), -1 = none (BaseBushou +8 bits 0..6, 73 = none in the ROM). */
  skill: number;
  /** BaseBushou `female` (+0 bit 16): skill 41 only bites units of male warlords, skill 51 counts female ones. Omitted = false. */
  female?: boolean;
  /** Final warlord stats as warlordStat gives them (base + trained + item, 0..100). Omitted = 0 ("counts as 0" in the ROM). */
  /** Held item id of the warlord (the item 62, 0x3E, adds the +2.0 climb bonus to every Pokemon linked to it). Omitted = none. */
  item?: number;
  power?: number;
  wisdom?: number;
  charisma?: number;
}

/** One attack range shape = one u32 of WazaRange.dat (ROM). Bit k of `mask` set = the shape covers the k-th cell of
 * `GameData.range.offsets` (cell 0 is the user's own cell, cell 1 the cell in front, ...).. */
export interface ShapeDef {
  id: number;
  mask: number;
  /** DESIGN-ONLY custom shape: the slug of the authored shape (data/design/shapes.json). A custom shape whose cells all lie in the ROM's 30-cell table is stored as a
   * Plain `mask` (the exact ROM path); one with cells outside the table keeps them in `cells` (facing North, [dx, dy], y south) and `mask` is 0. */
  custom?: string;
  cells?: Offset[];
}

/** Geometry shared by all range shapes, read from the player's ROM by the builder (rules.json rangeGeometry). */
export interface RangeGeometry {
  /** The cell table (dx, dy for a unit facing North 0, y grows south). Entry k is the cell of mask bit k. */
  offsets: Offset[];
  /** Ray modes: mode m has seedCounts[m] pairs (seedRows[m][k], seedRows[m][k+1]) of indices into `offsets`. A candidate cell
   * Is only kept when it is within 2 orthogonal steps of a seed cell that is itself a candidate (see attack.ts). */
  seedCounts: number[];
  seedRows: number[][];
  /** Line-of-fire limit: a target cell whose centre height differs from the attacker's by more than this (height units) is out. */
  heightLimit: number;
  /** Move ids that need no target (Splash, Teleport): always usable. */
  alwaysAllowedMoves: number[];
}

export interface MoveDef {
  id: number;
  name: string;
  type: number;
  power: number;
  acc: number;       // accuracy field A0 (0..100+)
  shape: number;     // shape id (index into GameData.shapes)
  category?: number; // Waza category; 6,7,12,13 are height-sensitive (default 0)
  /** LEVEL RULES only (Rules.levels, design choice not ROM): physical / special. Omitted = LevelsConfig.categoryByMove, then the type rule (levels.ts moveCategory). */
  dmgClass?: 'physical' | 'special';
  /** TYPELESS (design choice, 9.73, Struggle): no type chart (never resisted / immune), no STAB (damage.ts moveIgnoresType). `type` stays a valid index (Normal) for icons. */
  typeless?: boolean;
  /** LEVEL RULES only: the formula power as authored (ignores LevelsConfig.powerScale). Omitted = round(power * powerScale). */
  levelPower?: number;
  rangeId?: number;  // raw Waza range id; 4,5,13,14 are "ranged" and get no flank bonus
  effects?: { id: number; chance: number }[]; // secondary effect slots (Waza effect_a, effect_b); applied by status.ts
  /** The second effect set, used by an attacker at Link 100 (Waza f1c_effect_a, effect_b_id2). Omitted = same as `effects`. */
  effectsLink?: { id: number; chance: number }[];
  /** The move gets the multi-strike roll: rolls for every move whose power (Waza word +0x10
   * Bits 5..12) is not 0, so the adapter sets it to `power > 0` [C, E]. Move effect 0x0A (fixed 2 strikes) and effect 9 (high crit) are read from `effects`. */
  multiStrike?: boolean;
  /** The two effect slots in ROM order (slot 0 = Waza word +0x10 bits 13..19 `effect_b`, slot 1 = word +0x18 bits 0..6 `effect_a`), 64 = none.
   * `slotsLink` = the Link-100 pair (`effect_b_id2`, `f1c_effect_a`). Read by the move-effect factor f24 and the type code. */
  slots?: { id: number; chance: number }[];
  slotsLink?: { id: number; chance: number }[];
  /** Who moves (Waza word +0x1C bits 30..31): 0 = the user (charge moves), 2 = the target is pushed, 3 = nobody (default). */
  movement?: number;
  /** Landing / push cell: index into `GameData.range.offsets` (Waza byte +0x0F bits 0..4; >= 30 = none). */
  land?: number;
  /** LEVEL RULES (design-only stat-stage moves, stages.ts withDesignMoves): the move changes a stat stage instead of dealing damage. */
  stageEffect?: StageEffect;
  /** LEVEL RULES (DESIGN multi-stat, stages.ts): every stat-stage entry of a status move in authored order (`effect` + stat_stage `side_effects`, `stats: {atk: 1, spe: 1}` expanded); `stageEffect` = the first. One accuracy roll and one chance roll (the first enemy entry's) for the whole list. */
  stageList?: StageEffect[];
  /** LEVEL RULES (9.19, Gen V secondary effects of a DAMAGING move, stages.ts withDesignMoves): stat-stage changes applied after the hit when it dealt damage. One roll (`chance`, the first entry's) per hit enemy for the 'enemy' entries, one per use for the 'user' entries. */
  sideStages?: StageEffect[];
  /** LEVEL RULES (9.26, Gen V effect kinds of design-only moves, stages.ts withDesignMoves): ailments, flinch, recoil, drain, healing, multi-hit, crit stage, one-hit KO. Absent on every ROM move. */
  fx?: MoveFx;
  /** LEVEL RULES (design, not ROM, attack.ts aoeTargets): how a multi-unit shape shares the damage. Omitted = 'all' (the ROM: every unit in the shape takes full damage).
   * 'split' = each unit takes ceil(its damage / N), N = units in the shape; 'random' = one random unit in the shape takes the full damage. */
  aoeMode?: AoeMode;
}
export type AoeMode = 'all' | 'split' | 'random';

/** Fraction [numerator, denominator]: recoil / drain of the damage dealt, healing of the user's max HP. */
export type Fraction = [number, number];
/** Design `ailment` kinds -> the status engine's ids (abilities.ts ST): paralysis 1, sleep 2, poison 3, bad poison 4, burn 5, confusion 6, freeze 7. */
export interface AilmentFx { status: number; chance: number }
export interface MoveFx {
  /** One roll per entry per hit enemy (damaging move) / per enemy in the shape after the accuracy roll (status move). */
  ailments?: AilmentFx[];
  /** Flinch chance in percent (damaging moves): the ROM flinch (status.ts applyFlinch). */
  flinch?: number;
  /** Recoil: the user loses this fraction of the damage it dealt (HP actually removed). */
  recoil?: Fraction;
  /** STRUGGLE recoil (design choice, not ROM): the user loses this fraction of its MAX HP (not of the damage dealt) after the move hit; abilities do not reduce it (Rock Head / Magic Guard). */
  recoilMax?: Fraction;
  /** Drain: the user heals this fraction of the damage it dealt. */
  drain?: Fraction;
  /** Healing move (no target): the user heals this fraction of its max HP. */
  heal?: Fraction;
  /** `heal` scaled by the battle weather (Moonlight / Morning Sun / Synthesis, Gen V: the authored fraction in clear weather, 2/3 in sun, 1/4 in rain / sand / hail; fxmore.ts weatherHeal). */
  healWeather?: boolean;
  /** Multi-hit: min..max hits (equal = fixed); 2..5 uses the Gen V 35 / 35 / 15 / 15 distribution. */
  hits?: { min: number; max: number };
  /** Critical-hit stage added to the move (Gen V stage table 1/16, 1/8, 1/4, 1/3, 1/2; damage x2). Only moves with a stage roll a crit. */
  crit?: number;
  /** One-hit KO: accuracy 30 + level difference, fails against a higher level, the target loses all its HP. */
  ohko?: boolean;
  /** PUSH / PULL (design, not ROM; generalises the ROM knockback, attack.ts designPush): after a damaging hit the target is moved up to `cells` cells away from / toward the attacker along the
   * Attack line (the dominant axis from the attacker to the target, the facing on a tie), stopping before a wall, unit, board edge or a cell it may not enter. `chance` in percent (100 = sure, no roll). */
  push?: { cells: number; dir: 'away' | 'toward'; chance: number };
  /** DASH (design, not ROM): `after` false = the user advances up to `cells` cells along the facing BEFORE the hit (the smallest advance that puts a target in the shape; the shape starts from the landing cell);
   * `after` true = hit-and-run: it retreats up to `cells` cells opposite the facing AFTER the hit. Stops before a unit, wall or cell it may not end on (attack.ts dashWalk). */
  dash?: { cells: number; after: boolean };
  /** TRAP (design, not ROM; core/src/fxstate.ts): a unit that takes damage from the move cannot MOVE (it may still attack, use skills and items) for `min..max` of its own army phases and loses `fraction` of its
   * Max HP at the end of each of them. It breaks early when the trapper is defeated or the victim is displaced (pushed). The ROM has no such status (its Trap / Switch 86 holds are map gimmick objects). */
  trap?: { min: number; max: number; fraction: Fraction };
  /** ROOT (design, not ROM; core/src/roots.ts): the unit hit cannot MOVE (it may still act and attack) for as long as the user keeps the channel up (no timer; ends when the user moves, uses another move or aims elsewhere, or is KO'd,
   * Or the target is displaced). `fraction` = Spider Web's chip at the end of each of the rooted unit's own phases. Block / Mean Look / Spider Web. */
  root?: { fraction?: Fraction };
  /** HP-SCALED POWER (design, not ROM; fxstate.ts hpScaledPower): the formula power is computed per target from remaining HP: `user_hp_fraction` = authored power x user HP / max (Eruption, Water Spout), `target_hp_fraction` = authored
   * Power x target HP / max (Crush Grip), `low_hp_user` = the Gen V Flail / Reversal table of the user's HP (the authored power is ignored). Minimum 1. */
  hpPower?: 'user_hp_fraction' | 'target_hp_fraction' | 'low_hp_user';
  /** WEATHER ZONE (design, not ROM; fxstate.ts): the move sets the battle-wide weather `zone` for `turns` rounds (BattleState.zone). */
  zone?: { zone: ZoneKind; turns: number };
  /** CHARGE TURNS (design, not ROM; fxstate.ts): the user spends its action charging (`charging` event) and must release the attack on its next phase (`chargedHit`); `hide` = semi-invulnerable while charging (only moves of the
   * Counter type reach it: underground = Ground, airborne = Flying, underwater = Water, shadow = none); `sunSkip` = no charge in harsh sunlight, and half power in rain / sand / hail (Solar Beam). */
  charge?: { sunSkip: boolean; stage?: { stat: StageStat; stages: number } };   // `stage` = a stat stage the user gets when the charge STARTS (Skull Bash: +1 Def)
  /** LEAVE THE ARENA (type A two-turn moves: Fly, Bounce, Shadow Force, Dig, Dive, Sky Drop; design, not ROM; user 2026-12-05): on the use turn the user picks a target, leaves the board (`BattleState.away`, untargetable, no ticks), and at the
   * Start of its own next phase lands next to the target and strikes it. `hide` = the flavour (animation / text only); `carry` = Sky Drop: the target leaves with it, cannot act meanwhile, Flying targets are immune. */
  away?: { hide?: ChargeHide; carry?: boolean };
  /** RECHARGE (design; reuses the ROM's effect 23 machinery): after the attack the user cannot act on its next phase. */
  recharge?: boolean;
  /** DESIGN cell effects (core/src/cellfx.ts): `cells` = layers the move leaves on cells (`cell_effect` entries), `clear` = layers it removes (`cell_clear`). */
  cells?: CellFxSpec[];
  clear?: CellClearSpec;
  /** DESIGN stat mechanics (core/src/fxmore.ts). `random` = `stat_random`: `count` times one random main stat (atk / def / spa / sdf / spe) that is below +6 gets `stages` (target user, or each enemy hit). `ops` = `stage_op` entries in order. */
  random?: { stages: number; count: number; target: 'user' | 'enemy' };
  ops?: StageOp[];
  /** `cure`: removes the status (`any` or a list of status ids) of the user (`self`) or of the user and every ally in the shape (`allies`). */
  cure?: { status: number[] | 'any'; target: 'self' | 'allies' };
  /** `self_ailment` (Rest): the user cures its own status first (when `cureFirst`), then gets `status` for `turns`. */
  selfAilment?: { status: number; turns: number; cureFirst: boolean };
  /** `heal` with target `allies` / `user_and_allies`: the allies in the shape (and the user) heal this fraction of THEIR max HP. */
  healShape?: { fraction: Fraction; self: boolean; weather?: boolean };
  /** `regen`: heal-over-time on the user (`self`) or the user and the allies in the shape (`allies`): `fraction` of max HP at the end of each of the unit's own phases for `turns` phases, the first `delay` skipped (Wish = delay 1). */
  regen?: { fraction: Fraction; turns: number; delay: number; target: 'self' | 'allies' };
  /** `fixed_damage`: the hit deals a fixed amount instead of the formula (type immunity still applies, weakness / resistance do not). */
  fixed?: FixedDamage;
  /** `power_by`: formula power by a condition (fxmore.ts powerByPower); runs through DamageCtx.powerOverride like `hpPower`. */
  powerBy?: PowerBy;
  /** `self_ko`: the user faints after using the move (hit or miss), like Explosion / Memento / Final Gambit. */
  selfKo?: boolean;
  /** `perish`: every unit in the shape and the user get a countdown of `turns` of their own phase ends; at 0 they faint. */
  perish?: { turns: number };
  /** `yawn`: each enemy hit falls asleep at the end of its own phase `turns` phases later (when it has no status then). */
  yawn?: { turns: number };
  /** HELPING HAND (design, not ROM): each ally in the shape that has not acted yet deals `mult` damage with its next damaging attack this round. */
  assist?: { mult: Fraction };
  /** SKILL SWAP / ROLE PLAY / ENTRAINMENT / SIMPLE BEAM (9.51): op swap = user and target exchange abilities, copy = the user takes the target's, give = the target takes the user's, set = the target gets the named ability (`id` = ROM ability id). */
  abilityFx?: { op: 'swap' | 'copy' | 'give' | 'set'; id?: number };
  /** MIMIC (9.51): the user's slot holding this move becomes the move the target used last, for the rest of the battle. */
  mimic?: boolean;
  /** ITEM MOVES (design, not ROM; 9.53, battle-only): op take = the user takes the target's held item (only when it holds none; Thief / Covet), remove = the target loses it (Knock Off; `boost` = x[n, d] damage against a holder), swap = exchange (Trick / Switcheroo). Changes `Unit.item` for this battle only; the run's items are untouched. */
  itemFx?: { op: 'take' | 'remove' | 'swap' | 'throw'; boost?: Fraction };   // 'throw' = Fling lite: the USER's held item is used up by the hit
  /** `attract`: an enemy of the opposite gender hit is infatuated until the user falls; it loses its action 50 % of its phases. */
  attract?: { chance: number };
  /** DESIGN damage rules (wave A): `noKo` = the hit never takes the target below 1 HP (False Swipe); `ignoreStages` = the hit ignores the target's stat stages (Chip-Away: Def / Sp. Def / evasion). */
  noKo?: boolean; ignoreStages?: boolean;
  /** `hp_split` (Pain Split): the user and each enemy hit take the average of their current HP (each capped by its max). */
  hpSplit?: boolean;
  /** `crit_boost` (Focus Energy): the user's crit stage is raised by this many stages for the rest of the battle (`Unit.critBoost`, Gen V +2). */
  critBoost?: number;
  /** Stockpile stacks (0..3, lingering.ts). */
  stock?: number;
  /** Revenge (9.59): the unit took damage from an enemy since its own last phase end. */
  hurt?: boolean;
  /** Provoked (9.62): until its own army's phase end the unit must attack (from where it stands) before it can move or wait, when something is in range. */
  provoked?: boolean;
  /** Snatch shield (9.62): until the unit's own army's next phase start. */
  snatch?: boolean;
  /** Me First (9.63): the enemy it waits for; until the unit's own army's next phase start. */
  meFirst?: { target: number };
  /** Bide: remaining storing uses and the damage stored so far. */
  bide?: { n: number; dmg: number };
  /** `ailment_random` (Tri Attack): one roll of `chance` %, then ONE status of the list is picked at random (not one roll per status). */
  ailmentPick?: { statuses: number[]; chance: number };
  /** DESIGN wave B (lingering.ts, 9.57): `linger` seed (Leech Seed: 1/8 of max HP each of the target's phase ends, the seeder heals it) / nightmare (while asleep, 1/4) / curse (Ghost user pays half its HP, 1/4 each phase end) on the enemy, bond (Destiny Bond) on the user. */
  linger?: { effect: 'seed' | 'nightmare' | 'curse' | 'bond' | 'grudge'; fraction: Fraction };
  /** `rampage` (Thrash, Rollout): the user is locked into the move for `min`..`max` uses (one draw for a range), then confused when `confuse`. */
  rampage?: { min: number; max: number; confuse: boolean };
  /** `levitate` raise (Magnet Rise: user; Telekinesis: enemy, `tk` = attacks always hit it) for `turns` of its own phase ends; ground (Smack Down) = Flying type / Levitate no longer count. */
  /** `stockpile` (Stockpile / Swallow / Spit Up, lingering.ts): add a stack (max 3, Def + Sp. Def +1 each), swallow (heal by stacks, drop the stages) or spit (power 100 per stack, then reset). */
  stock?: { op: 'add' | 'swallow' | 'spit' };
  /** `bide` (Bide, lingering.ts): store damage for 2 uses, release double on the third. */
  bide?: boolean;
  /** `hidden_type` (Hidden Power, 9.60): the move's type is a fixed coverage type of the user's primary type (damage.ts HIDDEN_POWER_TYPE). */
  /** `proxy` (Metronome / Sleep Talk, 9.60): using the move uses another one instead: a random move of the whole pool, or a random other move the user knows (the user may act while asleep for it). */
  proxy?: { mode: 'pool' | 'known' | 'last' };
  /** `room` (Magic Room, 9.61): a battle-wide state for `turns` rounds in which held items and the Item command are suppressed. `side_stage` (Tailwind): a stat stage for the user's whole side that is taken back after `turns` rounds. */
  room?: { room: 'magic' | 'trick'; turns: number };
  sideStage?: { stat: StageStat; stages: number; turns: number };
  /** `provoke` (After You / Rage Powder, 9.62): the target is Provoked: on its next turn it must attack before it can move. */
  provoke?: boolean;
  /** `snatch` (Snatch, 9.62): the user is shielded until its next turn: an ailment or stat drop an enemy applies to it goes to the applier instead, and a buff or heal anyone uses within 5x5 of it also lands on it. */
  snatch?: boolean;
  /** `me_first` (Me First, 9.63): set on the user when it hits the target: if the user is faster when that target attacks, the user first uses the same attack on it at x1.5. */
  meFirst?: boolean;
  hiddenType?: 'coverage' | 'primary';
  levitate?: { op: 'raise' | 'ground'; target: 'user' | 'enemy'; turns: number; tk: boolean };
  /** LOCKS (design, not ROM; core/src/locks.ts): a status on the target (or, for `imprison`, on the user) that restricts its legal actions for `turns` of ITS OWN army phases. One lock per move; `cureLock` clears them. */
  lock?: LockFx;
  cureLock?: { lock: LockKind[] | 'any'; target: 'self' | 'allies' };
  /** PRIORITY / turn order analogue (design, not ROM; core/src/reposition.ts): `afterMove` = after the attack the user may still move up to that many cells if it had not moved this phase (strike first, then reposition);
   * `last` = the move can only be used once every other unit of the army has acted ("moves last"). */
  priority?: { afterMove: number; last: boolean };
  /** FIRST ATTACK ONLY (Fake Out; design, not ROM; user 2026-11-28): the move works only on the user's FIRST attack of the battle (`Unit.attacked` unset); later it fails with `moveFailed` reason `not_first`. */
  firstAttack?: boolean;
  /** PURSUIT (design, not ROM; core/src/pursuit.ts; user 2026-12-06): using the move sets a STANCE instead of attacking; the first enemy that tries to leave the user's reach (dash included) is struck first at double power. */
  pursuit?: boolean;
  /** UNMOVED ONLY (Focus Punch; design, not ROM; user 2026-12-05): the move can only be chosen while the unit has NOT moved this phase (`Unit.hasMoved` false); it is hidden / greyed with reason 'moved' afterwards (locks.ts moveLockReason). No charge turn, no priority change. */
  unmovedOnly?: boolean;
  /** Gen V 'never misses' (accuracy null): no hit roll, accuracy / evasion stages and the Speed term do not apply (levels only; protect, away, immunities still do). */
  neverMiss?: boolean;
  /** Gen V weather accuracy (Thunder / Hurricane / Blizzard; Bulbapedia): `sure` = never misses while that weather is active, `sun` = the move's accuracy while harsh sunlight is active (replaces it, before stages). Levels only. */
  weatherAcc?: { sure?: 'rain' | 'hail'; sun?: number };
  /** LAST RESORT (design, not ROM; Gen V rule, user 2026-12-05): usable only after every OTHER move the unit knows has been used this battle (`Unit.usedMoves`); a unit with no other move can never use it. Reason 'last_resort'. */
  lastResort?: boolean;
  /** SUCKER PUNCH (design, not ROM): works only when a target in the shape has NOT acted yet this round and knows a damaging move; otherwise `moveFailed` reason `not_attacking`. */
  sucker?: boolean;
  /** QUASH (design, not ROM; 9.50): each enemy hit that has not acted yet this round must act LAST in its army's phase (`Unit.quashed`, reuses the 'moves last' rule of priority { last }). */
  quash?: boolean;
  /** SCATTER (Roar / Whirlwind / Dragon Tail / Circle Throw / Teleport): each enemy hit (`target` 'enemy') or the user (`user`) is placed on a random free cell within `radius` cells of where it stands. */
  scatter?: { radius: number; target: 'user' | 'enemy' };
  /** SWAP PLACES (Ally Switch / Baton Pass): the user and the nearest ally in the shape exchange cells; `passStages` = the ally takes the user's stat stages, the user's are reset. */
  swap?: { passStages: boolean };
  /** GUARD family (design, not ROM; core/src/guard.ts). Each is the `effect` of a power-0 move: PROTECT / endure (block or survive every attack until the user's next phase), SUBSTITUTE (a decoy that takes the hits),
   * COUNTER (reflect the damage taken until the user's next phase), SCREEN (a side-wide damage reduction / status immunity for some rounds). */
  protect?: ProtectFx;
  substitute?: SubstituteFx;
  counter?: CounterFx;
  screen?: ScreenFx;
}
export type LockKind = 'taunt' | 'encore' | 'disable' | 'torment' | 'imprison' | 'heal_block' | 'embargo' | 'rampage';
export interface LockFx { lock: LockKind; turns: number; chance: number }
/** An active lock on a unit: `turns` of its own phase ends left; `by` the unit that applied it, `move` the move; `arg` = the move id Encore forces / Disable seals. */
export interface ActiveLock { lock: LockKind; turns: number; by: number; move: number; arg?: number; /** PERMANENT (Grudge seal, core/src/lingering.ts): never ticks, is not cured and does not count as 'already locked' for a new Disable. */ perm?: boolean }
/** Which attacks a protect blocks: all, `melee` (the attacker stands next to the user), `ranged` (2+ cells away), `spread` (the move's area covers several cells: wide guard). `only` 'damage' = status effects pass (Mat Block). */
export type ProtectBlocks = 'all' | 'melee' | 'ranged' | 'spread';
export interface ProtectFx { variant: 'block' | 'endure'; blocks: ProtectBlocks; only: 'any' | 'damage'; /** allies within this many cells of the user (Manhattan) are covered too (Wide Guard) */ radius: number; /** the user's reflected damage on contact (Spiky Shield / King's Shield style) */ punish?: { fraction: Fraction } }
export interface SubstituteFx { cost: Fraction }
export interface CounterFx { against: 'physical' | 'special' | 'any'; mult: Fraction }
/** DESIGN cell effects (cellfx.ts): catalogue keys (CELL_KINDS). */
export type CellKind = 'spikes' | 'stealth_rock' | 'toxic_spikes' | 'sticky_web' | 'fire_pool' | 'poison_pool' | 'sun_field' | 'rain_field' | 'sand_field' | 'hail_field'
  | 'electric_terrain' | 'grassy_terrain' | 'misty_terrain' | 'psychic_terrain' | 'mud_sport' | 'water_sport' | 'gravity_field';
export type CellCause = 'cast' | 'refreshed' | 'stacked' | 'replaced';
/** One layer on a cell: owner side, creator unit, rounds left, stack level. */
export interface CellLayer { id: number; kind: CellKind; side: number; unit: number; turns: number; level: number; born: number }
/** `cell_effect` authoring: `at` 'range' = the move's shape cells, 'user' / 'front' = a diamond of `radius` around the user / the cell in front. */
export interface CellFxSpec { kind: CellKind; turns: number; level: number; at: 'range' | 'user' | 'front'; radius: number; needsHit: boolean }
export interface CellClearSpec { kinds: 'all' | 'hazard' | 'pool' | 'weather' | 'terrain' | 'field' | CellKind[]; owner: 'foe' | 'own' | 'any'; at: 'range' | 'user' | 'front'; radius: number; needsHit: boolean }
export type ScreenKind = 'physical' | 'special' | 'both' | 'status' | 'stats' | 'crit';   // stats = Mist (enemy stat drops blocked), crit = Lucky Chant (no critical hits against the side)
export interface ScreenFx { screen: ScreenKind; turns: number; reduction: Fraction }
/** DESIGN stage operations (`stage_op`). reset: set every stage of the targets to 0 (`target` user, enemy = each enemy hit, shape = the user and every unit in the shape). copy: the user takes the target's stages (Psych Up). swap: user and target exchange stages (Heart Swap; `stats` restricts it, Power / Guard Swap).
 * Invert: each enemy's stages change sign (Topsy-Turvy). set: the user's `stat` goes to `stage` after paying `cost` of its max HP; fails when HP <= cost or the stat already is there (Belly Drum). */
export type StageOp =
  | { op: 'reset'; target: 'user' | 'enemy' | 'shape' }
  | { op: 'copy'; stats?: StageStat[] }
  | { op: 'swap'; stats?: StageStat[] }
  | { op: 'invert' }
  | { op: 'set'; stat: StageStat; stage: number; cost?: Fraction };
/** DESIGN `fixed_damage` modes: `amount` (n HP), `level` (user level), `level_random` (Psywave: 0.5..1.5 x level), `target_hp_fraction` / `user_hp_fraction` (min 1), `to_match_hp` (Endeavor: target HP down to the user's, fails if not higher). */
export interface FixedDamage { mode: 'amount' | 'level' | 'level_random' | 'target_hp_fraction' | 'user_hp_fraction' | 'to_match_hp'; amount?: number; fraction?: Fraction }
/** DESIGN `power_by` conditions. target_status / user_status: x `mult` (any status, or one of `status` ids). target_hp_below_half: x `mult`. user_stages: power + `per` x the user's positive stages (Stored Power). level / level_inverse: power = level x `max` / 100 (Return) or max - that (Frustration).
 * Weight_target / weight_ratio: weight is not modelled, so base-stat total bands of the target (Low Kick, Grass Knot) / of user over target (Heavy Slam, Heat Crash). */
export interface PowerBy { /** item_rank only: the power range the rank is spread over (default 60..80, Natural Gift; Fling 30..100). */ lo?: number; hi?: number; group?: 'bolt' | 'flare'; by: 'item_rank' | 'user_damaged' | 'fusion' | 'stock' | 'chain' | 'target_acted' | 'target_hidden' | 'user_no_item' | 'target_status' | 'user_status' | 'target_hp_below_half' | 'user_stages' | 'level' | 'level_inverse' | 'weight_target' | 'weight_ratio' | 'speed_target_ratio' | 'speed_user_ratio'; status?: number[] | 'any'; mult?: number; per?: number; max?: number; hide?: ChargeHide; mode?: 'linear' | 'double' }
/** Semi-invulnerable states of a charging unit (design). */
export interface AwayEntry {
  unit: Unit; move: number; hide?: ChargeHide;
  target: number; targetSide: number; origin: Pos; dir: Dir;
  /** Sky Drop: the target that left with the user and the cell it left from. */
  carried?: Unit; carriedFrom?: Pos;
}
export type ChargeHide = 'underground' | 'airborne' | 'underwater' | 'shadow';
/** Battle-wide weather zones (design): sun, rain, sand, hail. */
export type ZoneKind = 'sun' | 'rain' | 'sand' | 'hail';

/** One effect slot of a Warrior Skill: effect id (64 = none is dropped by the adapter) and its argument. */
export interface SkillEffect { id: number; arg: number }

/** One Saihai.dat record (Warrior Skill), only what the rules read. */
export interface SaihaiDef {
  id: number;
  name: string;
  /** The used effect slots in slot order (at most 3). */
  effects: SkillEffect[];
  /** Counter value written per target (0 = instant, no counter). */
  turns: number;
  /** Target area: 0 self, 1 self + orthogonal allies, 2 all allies, 3 every unit under a skill (4.4). */
  area: number;
}

/** One Tokusei (ability) record, only what the rules read: `param` and the two stage-channel kinds. */
export interface TokuseiDef { id: number; param: number; kinds: [number, number] }

// Type effectiveness is data: a code table, the dual-type combine table and the code->multiplier floats.
export interface TypeChart {
  n: number;           // number of types
  code: number[];      // n*n, index = atkType*n + defType, value = effectiveness code 0..3
  dualCombine: number[]; // 4*4, index = c1*4 + c2, value = combined code (0..6)
  codeMult: number[];  // code -> float multiplier (7 entries)
}

export interface StageTable { num: number[]; den: number[] } // index = stage 0..8, 4 = neutral

// Rule tables read from the player's ROM at build time (never stored in source).
export interface RuleTables {
  terrainAffinity: number[][]; // [pokemonType][terrain] -> 0/1
  accuracyStage: StageTable;
  statStage: StageTable;
  /** The doubled stage table used by the ability "Simple". Omitted = same as statStage. */
  statStageDoubled?: StageTable;
  flankTables: number[][];     // 4 tables of 16 entries, [defenderFacing*4 + attackerFacing] -> 0..2
  /** Multi-strike roll tables (rules.json multiStrike): index = crit level 0..4. Omitted = no strike rolls. */
  multiStrike?: { denominator: number[]; denominatorSimple: number[]; thresholdSimple: number[] };
}

export interface GameData {
  terrains: TerrainDef[];
  species: SpeciesDef[];
  warlords: WarlordDef[];
  moves: MoveDef[];
  shapes: ShapeDef[];
  range: RangeGeometry;
  typeChart: TypeChart;
  tables: RuleTables;
  /** True: real passability rules (terrain ids, pass classes, types, abilities).
   * Falsy: legacy placeholder rules (TerrainDef.blocks/water + SpeciesDef.canSwim). */
  realMovement?: boolean;
  /** Tokusei records by ability id (Tokusei.json param + kinds). Omitted = the ability stage engine is off. */
  tokusei?: TokuseiDef[];
  /** Gimmick object tables (Gimmick.dat, GimmickObject.dat, GimmickRange.dat). Omitted = objects are static (Cell.g / Cell.o only). */
  gimmicks?: GimmickData;
  /** Warrior Skills (Saihai.dat). Omitted = no skill can be used and no skill effect exists. */
  saihai?: SaihaiDef[];
  /** Item.dat fields the treasure code reads. Omitted = holes, boxes and gimmick 47 give nothing. */
  items?: ItemDef[];
  /** Map.dat battle configs (24 B x 47): the 10 treasure item ids per battle. Omitted = no treasure list (every pick fails). */
  battleConfigs?: BattleConfigDef[];
  /** LEVEL RULES only (Rules.levels): the six Gen V-style base values per species index (levels.ts parseDesignSpecies of `_out/design/species.json`). */
  design?: Record<number, SpeciesDesign>;
  /** LEVEL RULES: design move slug -> MoveDef id for the moves that exist in the ROM (multimove.ts moveKeysFromDesign). */
  moveKeys?: Record<string, number>;
  /** LEVEL RULES (design choice, 9.73): the MoveDef id of Struggle, appended by withDesignMoves; it is in no unit's move list, learnset or shop (locks.ts struggleSlot offers it as a virtual slot). */
  struggleId?: number;
  /** LEVEL RULES (design choice, not ROM): warrior record id -> passive id (passives.ts), from data/design/warrior_passives.json (`parseWarriorPassives`). Omitted = no passives. */
  passives?: Record<number, string>;
}

/** Item.dat (36 B): `valid` = word 0x1C bits 9..17 != 0x1FF, `rank` = word 0x14 bits 14..15 (the treasure rank filtered by the
 * Progress records), `holdable` = word 0x14 bit 31 (a warlord can hold it). */
export interface ItemDef {
  valid: boolean; rank: number; holdable: boolean;
  /** Word 0x14 bits 16..18 ([R] PurchaseMethod) and bit 8: the class and the warlord-less filter of the item fallback. */
  purchase?: number; dropFlag?: boolean;
  /** Use-item fields: `category` = halfword 0x16 bits 3..4 (0 = consumable: the only class that can be used), `effect` = bits 5..9
   * (the ItemEffectId / "cat_c"), `duration` = bits 10..14, `value` = word 0x1C bits 18..26, `kind` = word 0x1C bits 27..31. */
  category?: number; effect?: number; duration?: number; value?: number; kind?: number;
}
/** Map.dat record [R: BattleConfig]: map NN / variant MM (byte 0 bits 0..5 / 6..8) and bytes 0x0C..0x15 = 10 treasure item ids. */
export interface BattleConfigDef {
  map: number; variant: number; treasure: number[];
  /** Win-condition types of side slots 0 / 1 (record word +8 bits 3..7 / 8..12, written to TurnState at battle setup;):
   * 0 defeat all, 1 capture the main camp, 2 claim all banners, 3 hold all banners. Data only: the core ignores them (every battle is won by defeat). */
  winA?: number; winB?: number;
}

// ---------- map ----------

// H = centre height, e = edge-midpoint heights [N, E, S, W] (defaults to h), both in 1/100 height units.
// M = 1: map margin / out-of-bounds cell (MLSP cell byte 37 == 1) -> pass class 1.
// G = pass class (0..3) of the gimmick object standing on the cell (Gimmick.dat), o = that object's gimmick id (only 25 / 26 matter: pillars of fire
// Override the lava class). Both come from the exporter (obj / cls). Objects are static: appearing / disappearing ones are not simulated.
export interface Cell {
  h: number; t: number; e?: number[]; m?: number; g?: number; o?: number;
  /** Gimmick runtime (core/src/gimmicks.ts): index into BattleState.objects of the object registered on this cell (the cell
   * Word's instance index). Written by the object runtime only; `g` / `o` then follow the live object. */
  i?: number;
  /** Height (1/100 unit) the lift of the registered object currently adds to `h` and `e`, so the lift can be recomputed when the flag changes. */
  l?: number;
}
export interface MapDef {
  w: number; h: number; cells: Cell[]; // row-major, index = y*w + x
  /** Gimmick object placements of this map. With GameData.gimmicks they become live objects. */
  objects?: GimmickPlacement[];
}

// ---------- rules ----------

export interface Rules {
  turnOrder: number[];            // side ids in the order they play, e.g. [0,1]
  turnLimit: number;              // battle ends when a round beyond this would start
  attackerSide: number;           // the side that loses on timeout (if timeout='attackerLoses')
  timeout: 'attackerLoses' | 'draw';
  passThroughAllies: boolean;     // default true
  friendlyFire: boolean;          // attacks also hit allies in the area (ROM: true; false is a modern option, not the original)
  allowEmptyAttack: boolean;      // attack when the area holds no enemy (ROM: false; a direction needs an enemy unit in its area)
  /** Run the ability rules (hit step, f40, hooks, stage engine). Default true; the hit step / f40 / hooks work without GameData.tokusei,
   * Only the stage engine needs it. */
  abilities?: boolean;
  /** Run the status / turn-structure rules (core/src/status.ts +): status effects, move effects, stat-stage timers, flinch,
   * The ROM phase order and time-up. Default true. false = legacy: statuses are inert values, alternating sides with `turnLimit` full rounds. */
  status?: boolean;
  /** Run the gimmick object rules (core/src/gimmicks.ts): live objects, destruction, landing hooks, gates. Default true when GameData.gimmicks
   * And MapDef.objects are supplied; false = the static Cell.g / Cell.o snapshot only. */
  gimmicks?: boolean;
  /** HOOK [L]: each side's camp cell, by side id (the side record's word +8 bits 22..30, reached through). Only the gimmick 32 sweep
   * Reads it (third try). Where the game fills it is not modelled; omitted = none (the game's 0x100). */
  camps?: Record<number, Pos>;
  /** LEVEL RULES (design choice, NOT ROM 'Phase 1 slice A'). Default false = the ROM rules exactly. true = level stats (levels.ts), physical / special
   * Damage on the Gen V base formula, STAB; Link and Energy neutral. Needs GameData.design. */
  levels?: boolean;
  /** TUTORIAL BATTLE (levels runs, design choice not ROM; the opening rival battle only): the AI of THIS side plays deliberately dumb (ai.ts TUTORIAL_SKIP_PCT: a seeded per-unit chance to skip its attack: a stat move or just advancing). Absent = normal AI. */
  tutorialSide?: number;
  /** AI difficulty of a levels run (design choice, NOT ROM): 'easy' makes the AI ignore Pursuit stances (ai.ts pursuitDanger); absent / 'normal' / 'hard' = it avoids a deadly or heavy strike. Set only for Easy / Hard so Normal stays byte-identical. */
  aiDifficulty?: 'easy' | 'normal' | 'hard';
  /** Tuning override of the tutorial skip chance in percent (default ai.ts TUTORIAL_SKIP_PCT); only read when `tutorialSide` is set. */
  tutorialSkipPct?: number;
  /** Percent chance (default ai.ts TUTORIAL_DMG_PCT = 5) that a tutorial unit with a usable non-damaging move attacks anyway. */
  tutorialDmgPct?: number;
  /** Percent chance (default ai.ts TUTORIAL_WAIT_PCT = 50) that a tutorial unit just advances / waits this turn (no attack, no status move). */
  tutorialWaitPct?: number;
  /** Tuning knobs of the level rules (powerScale, stab, defaultLevel, ...). Omitted = LEVELS_DEFAULTS. */
  levelsConfig?: Partial<LevelsConfig>;
}

// ---------- units ----------

export interface UnitSetup {
  id: number;
  side: number;
  species: number;
  warlord: number;   // warlord id, -1 = none
  x: number;
  y: number;
  dir?: Dir;
  hp?: number;       // default: the unit's max HP (hpStat)
  ability?: number;  // active ability id; omitted/-1 = the species' first ability
  /** Link % 1..100 (default 100 = species values). The game's own value for an event-joined Pokemon is 70 (stats.ts EVENT_JOIN_LINK). */
  link?: number;
  /** Grade 0..4, multiplies stats by (grade + 18) / 20 (default 2 = x1.0). */
  grade?: number;
  /** Per-Pokemon stat bonuses 0..31: [hp, atk, def, spd] (default 0 each). */
  bonus?: [number, number, number, number];
  /** Stat stages 0..8, 4 = neutral: [atk, def, spd] (default 4 each). */
  stages?: [number, number, number];
  /** Status value as stat reads it (1 = Spd quartered, 5 = Atk halved; default 0). */
  status?: number;
  /** The status counter (unit +0x10 bits 24..27, 0..15): sleep / confusion / invincible turns, bad-poison and freeze count-up. Default 0. */
  statusCount?: number;
  /** Held item id (f28 Link-tier bonus: 0x2D, 0x42, 0x4C). -1 / omitted = no item. */
  item?: number;
  /** LEVEL RULES only: 1..100 (default LevelsConfig.defaultLevel). Ignored while Rules.levels is off. */
  level?: number;
  /** LEVEL RULES only: known moves, MoveDef ids or design slugs (GameData.moveKeys resolves slugs); unresolved keys are dropped; none left = the species' own move. */
  moves?: (number | string | null)[];
  /** LEVEL RULES only: the Pokemon's gender (skill 41 bites male Pokemon, skill 51 counts female ones). Omitted = genderless. */
  gender?: 'male' | 'female' | 'genderless';
}

export interface Unit {
  id: number;
  side: number;
  species: number;
  warlord: number;
  x: number;
  y: number;
  dir: Dir;
  hp: number;
  maxHp: number;     // hpStat at battle start
  link: number;      // Link % 1..100
  grade: number;     // 0..4
  bonus: [number, number, number, number]; // [hp, atk, def, spd] 0..31
  stages: [number, number, number];        // [atk, def, spd] 0..8, 4 = neutral
  item: number;      // held item id, -1 = none
  ability?: number;  // active ability id; omitted/-1 = the species' first ability
  /** LEVEL RULES only: set by newBattle when Rules.levels is on (1..100). Absent otherwise. */
  level?: number;
  /** LEVEL RULES only (slice E1): the known moves as MoveDef ids, 4 slots, null = empty (never all empty: the species' own move is the fallback). Absent = the species' single ROM move. */
  moves?: (number | null)[];
  /** LEVEL RULES only: the active / last used move (MoveDef id). Everything that reads "the unit's move" (areas, effects, movement) reads this, see unitMoveId; default = slot 0. */
  moveId?: number;
  /** LEVEL RULES only (slice T2): Gen V stat stages -6..+6 (missing = 0) for this battle only (stages.ts). */
  stg?: Partial<Record<StageStat, number>>;
  /** LEVELS non-move Atk / Def stage sources (skills.ts syncSkillStages: warrior skills, abilities, gimmick objects, ROM move effects): the stage change they have asked for so far (`srcGrant`) and the part of it that really moved Unit.stg (`srcStg`, the +-6 cap can swallow some). Absent when none is active. */
  srcGrant?: Partial<Record<StageStat, number>>;
  srcStg?: Partial<Record<StageStat, number>>;
  hasMoved: boolean;
  hasActed: boolean;
  status: number;    // status value read by stat (1 / 5 matter); other effects are hooks
  // ---- ability state. All optional: omitted = 0 (accStage: 4). ----
  /** Cells moved this turn 0..7 (unit +0x74 bits 27..29): ability 66 / ability 97. Cleared when the unit's army starts its turn [L]. */
  cellsMoved?: number;
  /** Crit level 0..4 (unit +0x10): feeds the multi-strike roll. Derived by the stage engine. */
  critLevel?: number;
  /** Accuracy stage 0..8, 4 = neutral (unit +8 bits 8..11). Derived by the stage engine. */
  accStage?: number;
  /** Net Move modifier (bonus - penalty, max 6) from the stage engine; feed it to moveStat (stats.ts). */
  moveMod?: number;
  /** LEVEL RULES only (design choice, not ROM; movebattle.ts): the unit's base Move 2..4, set once at newBattle from the pooled Speed stats (replaces the species' ROM `mov`). Absent = ROM rules. */
  moveBase?: number;
  /** LEVEL RULES (movebattle.ts): the current Speed (stat x stages x status, damage.ts levelSpeedOf) this unit had at the last Move recalculation; a different Speed now triggers the next one. */
  moveSpd?: number;
  /** LEVEL RULES (movebattle.ts): a Move DECREASE waiting for the end of the round of side `by` (the side whose action / phase caused the Speed change); `to` is the base Move it will drop to. */
  movePend?: { to: number; by: number };
  /** The unit's own pair entry (i, i): kill counter n (ability 0x62 / 0x68) or a trigger marker 2 / 1 (Steadfast, Justified, Spirit, Moxie, absorbers). */
  counter?: number;
  /** Consecutive-use counter 0..31 for move effect 3 (Ice Ball, Fury Cutter): the unit's own pair entry (i, i) bits 0..4.
   * F24 = 2 / 4 / 8 / 16 for 1 / 2 / 3 / >= 4. What raises and clears it is not modelled yet [L]; omitted = 0 (f24 1.0). */
  useStreak?: number;
  /** Unit +0x10 bit 23: move effect 7 (Assurance) doubles against a unit with it set. Meaning [L]: hit earlier this turn; setter not modelled. */
  hitThisTurn?: boolean;
  /** One-shot already used (unit +0x74 bit 30): ability 45, Spirit. */
  usedOneShot?: boolean;
  /** Status counter 0..15 (unit +0x10 bits 24..27): sleep / confusion / status 8 count DOWN (cured at 0),
   * Bad poison and freeze count UP. */
  statusCount?: number;
  /** "Cannot act this phase" (unit +0x74 bit 14): set by the paralysis roll, cleared at the end of the army's phase. */
  cantAct?: boolean;
  /** Flinch counter 0..2 (unit +0x74 bits 15..16): 1 = lost the action this phase, 2 = loses it at the next own phase start. */
  flinch?: number;
  /** Unit flag +0xC bit 0 (get, set). Status damage then leaves 1 HP; the unit cannot move, does not block a
   * Step, is not pushed, ability 87 and confusion skip it. Set / cleared by the multi-phase moves (Dig, Sky Drop, Teleport scene code /
   * Sky Drop's landing, the arrival) [C addresses, L meaning "away from the board"]; not in core yet: nothing sets it. */
  noStatusKill?: boolean;
  /** DESIGN `trap` (levels rules, core/src/fxstate.ts): this unit is held by unit `by` (its move `move`): it cannot move for `turns` more of its own army phases and loses `fraction` of its max HP at the end of each. */
  trap?: { by: number; move: number; turns: number; fraction: Fraction };
  /** DESIGN Grudge (core/src/lingering.ts): the user has set Grudge with move id `grudge`: an enemy that knocks it out with a move has that move sealed for the rest of the battle. Lasts until the user falls. */
  grudge?: number;
  /** DESIGN Pursuit (core/src/pursuit.ts): the stance set by move `move` on the cell (x, y); lasts until the user's next phase, used up by one strike. */
  pursuit?: { move: number; x: number; y: number };
  /** Transient (never stored after a step): this unit is making a Pursuit strike on unit id N (damage.ts doubles the power, battle.ts keeps the strike to that target). */
  pursuitStrike?: number;
  /** DESIGN `root` (core/src/roots.ts): one entry per source (user `by` + its move); `ax,ay` = the user's cell and `tx,ty` = this unit's cell when applied (a change of either ends it). `fraction` = chip per own phase (Spider Web). */
  /** DESIGN `root` anti-stunlock (roots.ts ROOT_COOLDOWN): own army phases left during which this unit cannot be rooted again (set when its last root ends; counts down only while it is not rooted). */
  rootCd?: number;
  roots?: { by: number; move: number; ax: number; ay: number; tx: number; ty: number; fraction?: Fraction }[];
  /** DESIGN fxmore.ts: heal-over-time (`regen`: Wish, Ingrain, Aqua Ring), Perish Song countdown (own phase ends left), Yawn (own phase ends until sleep), infatuation (`attract`, by unit `by`). Absent = none; hashed only when present. */
  regen?: { fraction: Fraction; turns: number; delay: number; by: number; move: number };
  perish?: number;
  yawn?: { turns: number; by: number; move: number };
  attract?: { by: number; move: number };
  /** DESIGN `crit_boost` (Focus Energy): crit stages added to every move of this unit for the rest of the battle. */
  critBoost?: number;
  /** DESIGN wave B (lingering.ts): Leech Seed source, Nightmare, Curse, Destiny Bond; levitation turns / Telekinesis (always hit) / Smack Down; consecutive-use counter of a `power_by chain` move. */
  seed?: { by: number; fraction: Fraction }; nightmare?: boolean; cursed?: { by: number; fraction: Fraction }; bond?: boolean; lev?: number; tk?: boolean; grounded?: boolean; chain?: number;
  /** DESIGN locks (locks.ts): active action restrictions, the move id this unit used last (Encore / Disable / Torment read it; levels runs only), and the cells it may still move after a `priority` attack this phase. */
  locks?: ActiveLock[];
  lastMove?: number;
  afterMove?: number;
  /** QUASH (reposition.ts): this unit may act only after every other unit of its army has acted; cleared when its phase ends. */
  quashed?: boolean;
  /** HELPING HAND (fxmore.ts): the next damaging attack this round deals x[n, d]; consumed by it, cleared when the unit's phase ends. `mimic`: the slot / move Mimic installed (hashed). */
  helped?: Fraction;
  mimic?: { slot: number; move: number };
  /** DESIGN guard family (core/src/guard.ts): `prot` = the unit is protected (or endures) until its own army's next phase starts; `guard` = it reflects damage taken until then; `sub` = HP of its substitute decoy (0 / absent = none);
   * `protStreak` = consecutive protect uses (each halves the success chance). */
  prot?: { move: number; variant: 'block' | 'endure'; blocks: ProtectBlocks; only: 'any' | 'damage'; punish?: Fraction };
  guard?: { move: number; against: 'physical' | 'special' | 'any'; mult: Fraction };
  sub?: number;
  protStreak?: number;
  /** DESIGN cell effects (cellfx.ts): the cell key the unit's arrival effects were last resolved on (a hazard fires once per arrival, never while it stays). */
  fxCell?: number;
  /** DESIGN `charge` (fxstate.ts): the unit has spent its action charging move `move` (facing `dir`) and must release it on its next phase; `hide` = semi-invulnerable meanwhile. */
  charging?: { move: number; dir: Dir };
  /** DESIGN `away` (away.ts): transient flag while the returning unit performs its strike (so the attack code does not start a new departure). */
  awayStrike?: boolean;
  /** Temporary status protection (unit +0x74 bits 9..13): item kind (18 paralysis, 19 sleep, 20 poison, 22 burn, 23 freeze, 28 all) and
   * The phases left (3 when granted, decremented at each own phase start). Set through grantStatusBlock. */
  blockKind?: number;
  blockTimer?: number;
  /** The unit's active (used) item slot, unit +0x74 bits 0..8 (sets, reads): written by the use routine for the timed items (Grace, Block...);
   * The Grace heal reads it, `blockTimer` is its timer. Distinct from `item`, the warlord's held item that consumes [C]. */
  activeItem?: number;
  /** Pair-table entries (i, j): this unit is under the effect of unit `from`'s ability. kind 0 = stage channels of that ability, 1 = Medic heal marker.
   * Value 2 / 1 = turns of the owner's army it still lasts (2 when set on the enemy's turn); decremented when the owner's army starts its turn [L]. */
  relations?: { from: number; kind: number; value: number; effect?: number }[];
  // ---- Warrior Skills (core/src/skills.ts). All optional: omitted = false / none. ----
  /** The unit's warlord has used its skill (unit +4 bit 31): set at every use, cleared only by the unit (re)initialisation and the item item 32. */
  skillUsed?: boolean;
  /** LEVEL RULES: the Pokemon's gender (UnitSetup.gender); absent = genderless. */
  gender?: 'male' | 'female' | 'genderless';
  /** LEVEL RULES passives (passives.ts), once-per-battle flags: Sharp Eye's first attack was made, Steady blocked its ailment. */
  sharpEyeUsed?: boolean; steadyUsed?: boolean;
  /** LEVEL RULES (design, not ROM): this unit has already used a damaging attack this battle (a first-attack-only move such as Fake Out then fails). Per battle: units are rebuilt for every battle, so it starts unset; hashed once set. */
  attacked?: boolean;
  /** MOVES USED this battle (design, not ROM; Last Resort needs it): ids of the moves this unit has used, in first-use order. Per battle. */
  usedMoves?: number[];
  /** Per-pair skill counters (unit +0x1C + 4*src bits 5..9): turns left of the skill of unit `from` on this unit. `skill` is the source's Warrior Skill id,
   * Kept here because the core drops defeated units (the ROM reads it from the source's record). Entries at 0 stay. */
  skillCounters?: { from: number; skill: number; turns: number }[];
  /** Second-action flag of a move-twice skill (halfword units + 0xA34 + 10*u bit 10): keeps the unit's own skill 24 / 25 / 26 / 50 active until its army's next phase. */
  secondAction?: boolean;
  /** The unit's 4 gimmick slots (unit +0x70..+0x73 instance, 0x60 = free -> obj -1) and their values (0..31): a gimmick
   * Puts its linked instance there with value 3; values count down at the owner's army phase start; while >= 1 the instance type's `effect`
   * 27..36 adds its +-1 to the stage channels. Omitted = all free. */
  gimmickSlots?: { obj: number; value: number }[];
}

export interface Setup {
  data: GameData;
  map: MapDef;
  rules: Rules;
  units: UnitSetup[];
  /** Objects removed at load: explicit cells whose object is not created (the game's per-battle bit table), or a
   * Scenario key (= the map number NN of mapNN_MM) whose random removal draws (GimmickData.exclusions) run on the battle RNG in newBattle. */
  objectExclusion?: number | Pos[];
  /** Scenario overrides of freshly created instances (the 10-entry table after the spawn loop; filled by scenario code that is not
   * Decoded): kind 'lift' sets the lift flag (value 0 / 1), 'state' the instance state, of the object registered on (x, y). */
  objectOverrides?: { x: number; y: number; kind: 'lift' | 'state'; value: number }[];
  /** The battle's Map.dat record (battle +4 bits 0..6; the same key as a scenario exclusion): its treasure list feeds the item choice of holes and
   * Gimmick 47. Omitted = no list. */
  battleConfig?: number;
  /** Story progress records 0x180..0x182 (set by story code not modelled): 0 none, 1 = 0x180, 2 = 0x181, 3 = 0x182. A treasure of
   * Rank r is allowed when r < progress + 1 (3: any). Omitted = 0. */
  progress?: number;
  /** Event flag 0x2C (bit 0x2C of the flag set at ctx+0x6C +0x4DC, written by the event-script flag setter): no Treasure Box drops on a
   * Defeat and the map's type-13 boxes are not placed. Which battles set it is not modelled (event scripts). Omitted = false. */
  noTreasure?: boolean;
  /** The player's army (side id; tests the unit's army against the player's kingdom): the KO drop skips its units. Omitted = 0. */
  playerSide?: number;
  /** Scenario flag 0x1B7: the gimmick 131 swaps the nodes of 14_00 every tick. Nothing in the original game sets it
   * (event scripts, not modelled). Omitted = false. */
  nodeWave?: boolean;
  /** First-time records already set in the save (bits of the flag store at ctx+0x6C): a gimmick
   * Message gated by record r (I) is shown only while r is not set, and showing it sets r. Omitted = none set. */
  seen?: number[];
}

export interface BattleState {
  data: GameData;    // immutable, shared between states, NOT hashed
  map: MapDef;       // shared; hooks that mutate terrain (switches, trapdoors) must replace it
  rules: Rules;
  turn: number;      // 1-based round counter
  /** 1-based phase counter (BattleInfo +0): +1 per endTurn. The ROM turn counter is floor(phase / 2) (status.ts turnCounter). */
  phase: number;
  orderIdx: number;  // index into rules.turnOrder
  side: number;      // side whose turn it is
  units: Unit[];     // living units only, stable order
  rngState: number[];
  over: boolean;
  winner: number;    // side id, or -1 for draw / not over
  /** LEVEL RULES (movebattle.ts, design choice): the the Move thresholds of the LAST recalculation (speed < cut2 = Move 2, < cut4 = Move 3, else 4), recomputed whenever a Speed changes. */
  moveCut2?: number;
  moveCut4?: number;
  /** LEVEL RULES (movebattle.ts): the Move ranking is reversed (slowest = 4, fastest = 2): the hook for a Trick Room style effect. Set it through setMoveReverse. Hashed when present. */
  moveRev?: boolean;
  /** Live gimmick objects (the game's 96-slot instance pool), in spawn order; destroyed ones stay with alive = false so indexes (Cell.i) are stable.
   * Present only when the gimmick rules are on. Hashed (hash.ts) and deep-copied by cloneState. */
  objects?: GObject[];
  /** Setup.battleConfig / Setup.progress, kept for the treasure code (not hashed: constant for the battle). */
  battleConfig?: number;
  progress?: number;
  /** Setup.noTreasure / Setup.playerSide, kept for the KO drop (not hashed: constant for the battle). */
  noTreasure?: boolean;
  playerSide?: number;
  nodeWave?: boolean;
  /** Setup.seen plus the records set during the battle (gimmick messages shown once per save). Not hashed (presentation only). */
  seen?: number[];
  /** What each side found that did not go to a held item (army inventory, army gold), by side id. Hashed. */
  spoils?: Record<number, { items: number[]; gold: number }>;
  /** DESIGN weather zone (levels rules, fxstate.ts): the active battle-wide weather and the rounds it still lasts (counted down at every round wrap; 0 = ended). One at a time. Hashed when present. */
  zone?: { kind: ZoneKind; turns: number; by: number; move: number };
  /** DESIGN `away` (away.ts): units that have left the arena with a type-A two-turn move; they are NOT in `units` until they land (victory checks count them). */
  away?: AwayEntry[];
  /** Fusion Bolt / Flare (9.59): the round (BattleState.turn) each last used. */
  fusion?: { bolt?: number; flare?: number };
  /** Copycat (9.62): the last move anyone used in the battle (never a move-caller itself). Hashed when present. */
  lastUsed?: number;
  /** Magic Room (9.61): rounds left (counted at every round wrap). Hashed when present. */
  magicRoom?: { turns: number; by: number };
  /** Trick Room (9.63): rounds left; while it lasts `moveRev` reverses the Move ranking (movebattle.ts setMoveReverse). */
  trickRoom?: { turns: number; by: number };
  /** Tailwind (9.61): side stage buffs still to be taken back: `d` is the stages each unit actually gained. */
  sideBuffs?: { side: number; stat: StageStat; turns: number; units: { id: number; d: number }[] }[];
  /** DESIGN screens (levels rules, guard.ts): the active side-wide screens, one per kind per side; `turns` rounds left (counted down at every round wrap). Hashed when present. */
  screens?: ScreenState[];
  /** DESIGN cell effects (cellfx.ts): layers per cell key (y * w + x), oldest first, and the next layer id. Both absent until the first layer exists. Hashed when present. */
  cellFx?: Record<number, CellLayer[]>;
  nextLayerId?: number;
}
export interface ScreenState { side: number; kind: ScreenKind; turns: number; by: number; move: number; reduction: Fraction }

// ---------- actions & events ----------

export type Action = (
  | { type: 'move'; unit: number; to: Pos }
  /** `moveSlot` (LEVEL RULES, Rules.levels): which of the unit's known moves (Unit.moves[slot]) is used; omitted = the unit's active move (slot 0 at the start), so old callers keep working. */
  | { type: 'attack'; unit: number; dir: Dir; target?: Pos; moveSlot?: number }
  | { type: 'wait'; unit: number }
  /** Use the unit's Warrior Skill. Does not end the unit's action. */
  | { type: 'skill'; unit: number }
  /** Use the unit's held item: heal / cure / Grace / Block; does not end the unit's action. */
  | { type: 'item'; unit: number }
  | { type: 'endTurn' }
  /** Menu > Run: the acting side retreats and loses. */
  | { type: 'surrender' }
) & {
  /** The player's picks at the item menus this action opens (`itemChoice` events), in order: the item id to keep
   * Equipped. Omitted / shorter = the cursor default (the held item). */
  choices?: number[];
};

export type BattleEvent =
  | { type: 'turnStart'; side: number; turn: number }
  | { type: 'moved'; unit: number; from: Pos; to: Pos; /** the cell the unit chose (an ice cell) when it then slid on to `to` */ ice?: Pos }
  | { type: 'waited'; unit: number }
  /** `land`: charge moves only (Waza movement 0), the cell the attacker's sprite goes to, null = none; the unit's own cell does not change. */
  | { type: 'teleported'; unit: number; from: Pos; to: Pos }   // move 78, destination
  | { type: 'attacked'; unit: number; dir: Dir; move: number; land?: Pos | null }
  /** Volt Switch partner: the unit on the attacker's landing cell is set onto the attacker's cell after the strikes;
   * The attacker keeps its cell, so both stand on one cell. A cell set, not a walk: no landing hooks. */
  | { type: 'displaced'; unit: number; by: number; from: Pos; to: Pos; push?: boolean }   // Volt Switch partner, or push: true for a knockback
  | { type: 'damaged'; unit: number; target: number; damage: number; hit: boolean; crit: boolean; effectiveness: number;
      /** Set when an ability stopped the attack (immune = absorbed / Levitate, perception, dodge). */ blocked?: 'immune' | 'perception' | 'dodge'; strikes?: number;
      /** Positioning factors that changed this hit (% change: terrain affinity f34, flank f38, height f3c); absent when all were 1. Display only. */ pos?: { terrain: number; flank: number; height: number } }
  | { type: 'ko'; unit: number }
  /** An ability took effect (for the log). `unit` = the ability's owner, `target` = the other unit when there is one, `amount` = HP / stage count when it applies. */
  | { type: 'itemUsed'; unit: number; item: number; by?: number; amount?: number; effect: 'heal' | 'cure' | 'full' | 'timed'; stolen?: boolean }   //  /
  | { type: 'itemDestroyed'; unit: number; item: number; by: number }   // move effect 47, effect 51 steal-use emits itemUsed stolen + this
  | { type: 'graceHeal'; unit: number; item: number; amount: number }   //  (popup type 4 + heal)
  | { type: 'ability'; unit: number; ability: number; effect: AbilityEffect; target?: number; amount?: number }
  /** Status rules (core/src/status.ts). `unit` is always the affected unit, `by` the source unit when there is one. */
  | { type: 'statusInflicted'; unit: number; status: number; by?: number; count: number }
  | { type: 'statusBlocked'; unit: number; status: number; by?: number; reason: 'type' | 'item' | 'ability' | 'charm' | 'skill' | 'passive' | 'screen' | 'mist' | 'cell' }
  | { type: 'statusCured'; unit: number; status: number; reason: 'timer' | 'thaw' | 'fire' | 'wakeUp' | 'immune' | 'flameWheel' | 'skill' | 'object' | 'item' | 'move' }
  | { type: 'statusDamage'; unit: number; status: number; damage: number }
  | { type: 'actionSkipped'; unit: number; reason: 'paralysis' | 'sleep' | 'freeze' | 'flinch' | 'trapped' | 'recharge' | 'attract' | 'confusion' }
  | { type: 'confusionHop'; unit: number; from: Pos; to: Pos; dir?: Dir }
  | { type: 'flinched'; unit: number; by?: number; delayed: boolean }
  /** LEVEL RULES (slice T2): a stat stage moved. `unit` = the unit whose stage changed, `by` = the user of the move, `stages` = the amount asked (+2 / -1), `applied` = the amount that happened, `atLimit` = it could not go any
   * Further (print "won't go any higher / lower"), `stage` = the new stage -6..+6. UI text: `${name}'s ${statName} ${direction}!` (harshly / sharply when |stages| >= 2); `stat` also 'acc' ("accuracy") and 'eva' ("evasiveness", Gen V wording), 9.18. */
  | { type: 'statChange'; unit: number; by: number; move: number; stat: StageStat; stages: number; applied: number; direction: 'rose' | 'fell'; atLimit: boolean; stage: number }
  /** LEVEL RULES (slice T2): an enemy-targeted stat move failed its accuracy roll. */
  | { type: 'statMissed'; unit: number; target: number; move: number }
  | { type: 'stageEffect'; unit: number; target: number; effect: number; channel: 'atk' | 'def' | 'spd' | 'acc' | 'move' | 'crit'; delta: number }
  /** LEVEL RULES 9.26 (design move effect kinds). `unit` = the unit the event is about, `by` = the user of the move where it differs. HP fields are the HP after the change. */
  | { type: 'recoil'; unit: number; move: number; amount: number; hp: number }                    // the user was hurt by recoil
  | { type: 'drained'; unit: number; target: number; move: number; amount: number; hp: number }   // the user drained HP from `target`
  | { type: 'healed'; unit: number; move: number; amount: number; hp: number }                    // the user healed itself (healing move), amount 0 = already full
  | { type: 'multiHit'; unit: number; target: number; move: number; hits: number; landed: number }   // after the last `damaged` event of the series: hits planned / landed (stops when the target faints)
  | { type: 'ohko'; unit: number; target: number; move: number; result: 'ko' | 'missed' | 'failed' | 'noEffect' }   // failed = the target's level is higher, noEffect = type immunity
  /** DESIGN effect kinds `push` / `dash`. `pushed`: a push / pull move acted on `unit` (`by` = the attacker); `from` == `to` and `blocked` = it could not move (fewer cells than asked when `blocked`, a moved unit also gets a `displaced` event with push: true). */
  | { type: 'pushed'; unit: number; by: number; move: number; from: Pos; to: Pos; blocked: boolean; direction: 'away' | 'toward' }
  /** `dashed`: the user slid from `from` to `to` (`phase` 'before' = gap-closing dash ahead of the hit, 'after' = hit-and-run retreat); `to` == `from` is never emitted. The cell change is already in the state; arrival effects run at the action end. */
  | { type: 'dashed'; unit: number; move: number; from: Pos; to: Pos; phase: 'before' | 'after' }
  /** DESIGN effect kind `trap` (levels rules). `trapped`: `unit` is held by `by` for `turns` of its own phases. `trapDamage`: the end-of-phase chip. `trapEnded`: it let go (`timer` ran out, `trapperDown` the holder fell, `displaced` the victim was pushed away). */
  /** DESIGN `aoe_mode` (levels rules): a damaging move with mode `split` / `random` picked its targets. `targets` = the units in the shape (N), `chosen` = the unit that took the whole hit (random only). One per attack; not emitted for mode all. */
  | { type: 'aoeResult'; unit: number; move: number; mode: 'split' | 'random'; targets: number[]; chosen?: number }
  /** DESIGN stat / effect mechanics (fxmore.ts). `stagesChanged`: a stage operation (op reset / copy / swap / invert / set) left `unit` with the stages `stg` (statChange events carry the single-stat results of `set` and random-stat). `moveFailed`: the move's effect could not happen (`reason`).
   * `healedBy`: `unit` was healed by ally `by`'s move. `regenSet` / `regenTick` / `regenEnded`: heal over time. `perishSet` / `perishCount` (count left; 0 = faints). `yawnSet` / `yawnEnded` (`asleep` = it fell asleep). `attractSet` / `attractEnded`. `selfKo`: the user fainted by its own move. */
  | { type: 'stagesChanged'; unit: number; by: number; move: number; op: 'reset' | 'copy' | 'swap' | 'invert' | 'set'; stg: Partial<Record<StageStat, number>> }
  | { type: 'moveFailed'; unit: number; move: number; reason: 'stat_max' | 'hp_low' | 'no_target' | 'not_higher' | 'already' | 'immune' | 'no_last_move' | 'no_room' | 'not_first' | 'not_attacking' | 'acted' | 'no_item' | 'root_cooldown' | 'already_rooted' | 'already_disabled' | 'no_move'; /** the unit the failure is about (root and already_disabled failures) */ target?: number }
  | { type: 'healedBy'; unit: number; by: number; move: number; amount: number; hp: number }
  | { type: 'regenSet'; unit: number; by: number; move: number; fraction: Fraction; turns: number; delay: number }
  | { type: 'regenTick'; unit: number; amount: number; hp: number }
  | { type: 'regenEnded'; unit: number }
  | { type: 'perishSet'; unit: number; by: number; move: number; count: number }
  | { type: 'perishCount'; unit: number; count: number }
  | { type: 'yawnSet'; unit: number; by: number; move: number; turns: number }
  | { type: 'yawnEnded'; unit: number; asleep: boolean }
  | { type: 'attractSet'; unit: number; by: number; move: number }
  | { type: 'attractEnded'; unit: number; reason: 'attractorDown' }
  /** DESIGN locks / repositioning (locks.ts, reposition.ts). `lockApplied`: `unit` is under `lock` for `turns` of its own phases (`arg` = the move id Encore forces / Disable seals); `lockEnded` (reason timer | cured);
   * `scattered`: `unit` was placed on a random cell (`from` -> `to`) by `by`'s move; `swapped`: `unit` and `with` exchanged cells (`passed` = stat stages passed); `afterMoveReady`: `unit` may still move `cells` after its priority attack. */
  | { type: 'lockApplied'; unit: number; by: number; move: number; lock: LockKind; turns: number; arg?: number }
  | { type: 'lockEnded'; unit: number; lock: LockKind; reason: 'timer' | 'cured' }
  | { type: 'scattered'; unit: number; by: number; move: number; from: Pos; to: Pos }
  /** DESIGN Fling (fxmore.ts): `unit` threw its held `item` with `move`: used up, no item effect. A player unit's item is lost for the rest of the RUN (the run drops every held item the battle spent), an enemy's for the battle. */
  | { type: 'itemThrown'; unit: number; move: number; item: number }
  | { type: 'itemMoved'; unit: number; by: number; move: number; from: number; to: number }
  | { type: 'helped'; unit: number; by: number; move: number }
  | { type: 'lingerSet'; unit: number; by: number; move: number; effect: 'seed' | 'nightmare' | 'curse' | 'bond' | 'grudge' }
  /** DESIGN Grudge (lingering.ts): `unit` (the killer) can no longer use `move` (the move that knocked out `by`) for the rest of the battle. */
  | { type: 'grudgeSealed'; unit: number; by: number; move: number }
  /** DESIGN Pursuit (pursuit.ts): `pursuitSet` = the stance is up; `pursuitStrike` = `unit` struck `target` as it tried to leave (the strike itself follows as dashed / attacked / damaged events); `pursuitBlocked` = the target's move was lost
   * After the strike; `pursuitEnded` = the stance is gone (`wasted`: nobody fled, `displaced`: the user was moved). */
  | { type: 'pursuitSet'; unit: number; move: number }
  | { type: 'pursuitStrike'; unit: number; target: number; move: number }
  | { type: 'pursuitBlocked'; unit: number }
  | { type: 'pursuitEnded'; unit: number; move: number; reason: 'wasted' | 'displaced' }
  | { type: 'lingerDamage'; unit: number; effect: 'seed' | 'nightmare' | 'curse' | 'bond'; amount: number; hp: number; by?: number; healed?: number }
  | { type: 'lingerEnded'; unit: number; effect: 'seed' | 'nightmare' | 'curse' }
  | { type: 'levitated'; unit: number; by: number; move: number; turns?: number; tk?: boolean; grounded?: boolean }
  | { type: 'levitateEnded'; unit: number }
  | { type: 'snatchSet'; unit: number; move: number }
  | { type: 'snatchReflected'; unit: number; to: number; what: 'status' | 'stat' }
  | { type: 'snatchMirrored'; unit: number; from: number; move: number; what: 'stat' | 'heal' }
  | { type: 'provoked'; unit: number; by: number; move: number }
  | { type: 'roomStarted'; room: 'magic' | 'trick'; turns: number; by: number; move: number }
  | { type: 'roomEnded'; room: 'magic' | 'trick' }
  | { type: 'meFirstSet'; unit: number; target: number; move: number }
  | { type: 'meFirstUsed'; unit: number; target: number; move: number }
  | { type: 'sideStageEnded'; side: number; stat: StageStat }
  | { type: 'moveChosen'; unit: number; from: number; move: number }   // Metronome / Sleep Talk picked `move`
  | { type: 'bideStarted'; unit: number; move: number }
  | { type: 'bideReleased'; unit: number; move: number; damage: number }
  | { type: 'stockpiled'; unit: number; move: number; op: 'add' | 'swallow' | 'spit'; stock: number }   // Stockpile stacks now `stock` (0 after Swallow / Spit Up)
  | { type: 'critBoosted'; unit: number; move: number; stages: number }   // Focus Energy: the user's crit stage is now `stages` higher
  | { type: 'hpSplit'; unit: number; with: number; move: number; hp: number; withHp: number }   // Pain Split: `unit` now has `hp`, `with` has `withHp`
  | { type: 'abilityChanged'; unit: number; by: number; move: number; from: number; to: number }
  | { type: 'mimicked'; unit: number; move: number; learned: number; slot: number }
  | { type: 'quashed'; unit: number; by: number; move: number }
  | { type: 'swapped'; unit: number; with: number; move: number; passed: boolean }
  | { type: 'afterMoveReady'; unit: number; move: number; cells: number }
  | { type: 'selfKo'; unit: number; move: number }
  | { type: 'trapped'; unit: number; by: number; move: number; turns: number }
  | { type: 'trapDamage'; unit: number; by: number; damage: number; hp: number }
  | { type: 'trapEnded'; unit: number; by: number; reason: 'timer' | 'trapperDown' | 'displaced' }
  /** DESIGN `root` (roots.ts): `rooted` = `unit` cannot move while `by` keeps move `move` up; `rootDamage` = Spider Web's end-of-phase chip; `rootEnded` = one source let go (reason: userMoved, userAct, userDown, displaced). */
  | { type: 'rooted'; unit: number; by: number; move: number; chip: boolean }
  | { type: 'rootDamage'; unit: number; by: number; move: number; damage: number; hp: number }
  | { type: 'rootEnded'; unit: number; by: number; move: number; reason: 'userMoved' | 'userAct' | 'userDown' | 'displaced' }
  /** DESIGN weather zones. `zoneStarted`: unit `by` used `move`; `turns` rounds of `zone` (it replaced `replaced`, which gets its own `zoneEnded`). `zoneEnded`: `timer` = it ran out, `replaced` = another weather took over. `zoneDamage`: the end-of-phase chip of sand / hail. */
  /** DESIGN cell effects (cellfx.ts). `cellLayerAdded`: a layer was put on `cell` (`cause`: cast, stacked, refreshed, replaced; `level` / `turns` after); `cellLayerRemoved`: `expired`, `cleared` (a clear move or rain on Sea of Fire), `replaced`, `absorbed`;
   * `cellLayerTriggered`: a layer acted on `unit` (`enter` = arrival, `phaseEnd`); `result` carries damage / hp, status, stat + stages, heal or blocked. */
  | { type: 'cellLayerAdded'; kind: CellKind; layerId: number; cell: Pos; side: number; by: number; move: number; level: number; turns: number; cause: CellCause }
  | { type: 'cellLayerRemoved'; kind: CellKind; layerId: number; cell: Pos; side: number; reason: 'expired' | 'cleared' | 'replaced' | 'absorbed' }
  | { type: 'cellLayerTriggered'; kind: CellKind; layerId: number; cell: Pos; trigger: 'enter' | 'phaseEnd'; unit: number; result: Record<string, number | boolean | string> }
  | { type: 'zoneStarted'; zone: ZoneKind; turns: number; by: number; move: number; replaced?: ZoneKind }
  | { type: 'zoneEnded'; zone: ZoneKind; reason: 'timer' | 'replaced' }
  | { type: 'zoneDamage'; unit: number; zone: ZoneKind; damage: number; hp: number }
  /** DESIGN effect kind `charge`. `charging`: the user spent its action charging (`hide` = semi-invulnerable); `chargedHit`: it released the move (`instant` = no charge was needed, harsh sunlight); `chargeCancelled`: the charge was lost (`flinch`, `incapacitated` = could not act at its phase start). */
  | { type: 'charging'; unit: number; move: number; dir: Dir }
  /** DESIGN `away` (away.ts). `leftArena`: `unit` left the board for `target` (`carried` = Sky Drop took that unit along); `returned`: it landed on `to` (`strike`: it now attacks `target`; `retargeted`: the first target was gone; `cancelled`: it lost the strike; `battleEnd`: put back at the end of the battle). */
  | { type: 'leftArena'; unit: number; move: number; target: number; from: Pos; hide?: ChargeHide; carried?: number }
  | { type: 'returned'; unit: number; move: number; to: Pos; reason: 'strike' | 'cancelled' | 'battleEnd'; target?: number; retargeted?: boolean; carried?: number; carriedTo?: Pos }
  | { type: 'chargedHit'; unit: number; move: number; instant: boolean }
  | { type: 'chargeCancelled'; unit: number; move: number; reason: 'flinch' | 'incapacitated' }
  /** DESIGN guard family (guard.ts). `protected`: `unit` is protected until its next phase (`variant`); `blockedHit`: `unit`'s move `move` was stopped by `target`'s protect / substitute; `endured`: the hit left `unit` on 1 HP;
   * `substituteStarted` / `substituteHit` (`damage` taken by the decoy, `hp` left, `broken`) / `substituteBroken`; `counterReady`: `unit` will reflect `against` damage; `countered`: `unit` reflected `damage` onto `target`;
   * `screenStarted` / `screenEnded` (side-wide); `guardFailed`: the move had no effect (`reason`); `guardEnded`: `unit`'s protect / counter ran out at its phase start. */
  | { type: 'protected'; unit: number; move: number; variant: 'block' | 'endure'; blocks: ProtectBlocks }
  | { type: 'blockedHit'; unit: number; target: number; move: number; reason: 'protect' | 'substitute' }
  | { type: 'endured'; unit: number }
  | { type: 'substituteStarted'; unit: number; move: number; hp: number; cost: number; unitHp: number }
  | { type: 'substituteHit'; unit: number; target: number; damage: number; hp: number; broken: boolean }
  | { type: 'substituteBroken'; unit: number }
  | { type: 'counterReady'; unit: number; move: number; against: 'physical' | 'special' | 'any' }
  | { type: 'countered'; unit: number; target: number; damage: number; hp: number; reason: 'counter' | 'punish' }
  | { type: 'screenStarted'; side: number; kind: ScreenKind; turns: number; by: number; move: number }
  | { type: 'screenEnded'; side: number; kind: ScreenKind; reason: 'timer' }
  | { type: 'guardFailed'; unit: number; move: number; reason: 'streak' | 'substituteExists' | 'lowHp' | 'screenActive' }
  | { type: 'guardEnded'; unit: number; what: 'protect' | 'counter' }
  | { type: 'timeUp'; winner: number }
  /** Warrior Skills (core/src/skills.ts). skillUsed: `unit` used skill `skill` on `targets` (after the final filter, Share units included). */
  | { type: 'skillUsed'; unit: number; skill: number; targets: number[] }
  /** LEVEL RULES warrior passive that acted (passives.ts): 'heal' (Scavenger, `amount` HP), 'block' (Steady blocked `status`). */
  | { type: 'passive'; unit: number; passive: string; effect: 'heal' | 'block'; amount?: number; status?: number }
  /** A skill effect took effect on `unit` (the target); `by` = the source unit, `effect` = Saihai effect id, `amount` = HP healed / set when it applies.
   * `actAgain` = move twice gave the unit a second action; `expired` = a range-only skill ended with the action. */
  | { type: 'skillEffect'; unit: number; by: number; effect: number; amount?: number; kind?: 'actAgain' | 'expired' | 'cancelled' }
  /** Gimmick objects (core/src/gimmicks.ts). `object` = index into BattleState.objects, `objType` = Gimmick.dat type, `cell` = the cell concerned. */
  /** A defeated unit dropped a Treasure Box: a new type-14 instance on `cell`, thrown from the victim's cell `from`; `item` = the victim's held item it
   * Took, -1 = a gold box (`byte` = its gold base). */
  /** Also a new instance made by a tick handler: `spawn` a gimmick of the spawner 94, `swap` a node of another
   * Element (nodes 100..105, gimmick 131), `deal` a re-dealt warp; then `unit` is -1 and `from` = `cell`. */
  | { type: 'objectCreated'; object: number; objType: number; cell: Pos; from: Pos; unit: number; item: number; byte: number; reason: 'drop' | 'spawn' | 'swap' | 'deal' | 'dropped'; /** 'dropped' (Pokemari Ball dropper): the gimmick 89 whose command plays first, -1 none */ source?: number }
  | { type: 'objectDestroyed'; object: number; objType: number; cell: Pos; /** the 3-in-4 item roll of came up (the item itself is not modelled) */ item: boolean; /** set when a tick handler removes it to put another instance on its cell (nodes, warps); companion: the second Screen 66 a struck one takes with it (no object command) */ reason?: 'swap' | 'deal' | 'companion' }
  /** `rung`: a gimmick was struck; `units` = the units whose gimmick slot now holds the bell's effect. */
  | { type: 'objectChanged'; object: number; objType: number; cell: Pos; state: number; lift: boolean; reason: 'burnt' | 'toggled' | 'pressed' | 'rung' | 'spent' | 'refilled' | 'opened' | 'sprung' | 'released' | 'dug' | 'triggered' | 'relit' | 'cracked' | 'broken' | 'refrozen' | 'extended' | 'retracted' | 'vault' | 'turned' | 'moved'; units?: number[]; /** reason 'burnt' by the turn tick, not by an attack: the ROM plays no effect (the w18_c smoke belongs to) */ tick?: boolean }
  /** A tick handler moved an object along `path`: gimmick 98, Camera 113, Statue 96; `facing` = its facing at the end.
   * Also the gimmick 54 step-on: `rider` = the unit whose actor rides its prop; its 'drift' transported event follows. */
  | { type: 'objectMoved'; object: number; objType: number; from: Pos; path: Pos[]; facing: number; rider?: number }
  /** The Volcano's warning one tick before an eruption (effect at the map centre, a first-time message). Presentation only. */
  | { type: 'objectWarning'; object: number; objType: number }
  | { type: 'unitPanGate'; unit: number; /** bit 1 of ctx + 0xBEE4 set / cleared around an endPhase arrival: the flag-0 pans of run only while it is set */ on: boolean }
  /** An object strikes `cells` (after the effect on each cell): a gimmick's points 1.. or the cells a gimmick 41 picked
   *. The hits follow as objectHit events for the units standing there. */
  | { type: 'objectStrike'; object: number; objType: number; cells: Pos[] }
  /** A rolling object (Log, Boulder, Pokemari Ball) was struck: it moves along `path` (cells in order, may be empty). `end`: 'stay' = it now stands on the
   * Last path cell (a Log that slid), 'break' = it is gone (destroyed at its origin after the roll). */
  | { type: 'objectRolled'; object: number; objType: number; from: Pos; path: Pos[]; end: 'stay' | 'break' | 'edge' | 'sink';
      /** Unit step of the push (Log branch only). */ dir?: Pos;
      /** end 'break': the last step dropped this many whole levels (the roller fell onto the last path cell and broke there). */ fall?: number;
      /** end 'break': the item box cell the roller broke at (path = the cells before it). end 'edge': the roller left the board past the last path cell (or its origin). end 'sink': the last path cell is water. */ blockedBy?: Pos }
  /** A rolling object hit a unit on its path (move 0x8F, damage.ts objectDamage). `hit` false = missed (skill effect 21) or not hurt (a Boulder spares its own type). */
  /** An object heals a unit by `amount` HP (initByte % of max HP, capped at the missing HP). */
  | { type: 'objectHeal'; object: number; objType: number; unit: number; amount: number }
  | { type: 'objectHit'; object: number; objType: number; target: number; damage: number; hit: boolean; effectiveness: number }
  /** A unit took a treasure: `item` (-1 = gold) went to the unit's warlord (`held`) or to its army's spoils (`inventory`); `gold` for money. */
  | { type: 'treasure'; object: number; objType: number; unit: number; item: number; gold?: number; to: 'held' | 'inventory'; /** the warlord's previous item, now in the inventory (the player picked the new one) */ swapped?: number }
  /** The equip item menu of a player unit whose warlord already holds an item: `held` first (the cursor default), then
   * `found`; `pick` = the answer used (Action.choices, else `held`). A host re-runs the step with `choices` to give another answer. */
  | { type: 'itemChoice'; object: number; unit: number; held: number; found: number; pick: number }
  | { type: 'terrainChanged'; cells: { x: number; y: number; terrain: number; passClass: number }[]; reason: 'burnt' | 'gate' | 'screen' | 'door' | 'relit' | 'ice' | 'bridge' | 'vault' }
  /** A unit was carried by an object when it ended its move (landing hooks). */
  /** `sweep`: a unit on a cell a gimmick 32 turned to water (or closed) slides 16 frames to its new cell; `object` = the pulled gate. */
  | { type: 'transported'; unit: number; object: number; kind: 'warp' | 'lift' | 'ramp' | 'cube' | 'passage' | 'sweep' | 'crane' | 'ice' | 'roulette' | 'gust' | 'teleport' | 'wheel' | 'fence' | 'drift'; from: Pos; to: Pos }
  /** A battle message window (I): global MSG id `id` (block 0 for every gimmick site) with the
   * Variables the caller set: `unit` = {02}F (the unit's Pokemon; its warlord = {02}P), `objType` = {02}x (Gimmick.dat name), `item` = {02}d,
   * `gold` = {02}2, `army` = {02}Z (an army / side id), `number` = {02}2 (a count: turns). `record`: the first-time record that gated it (now set in BattleState.seen). Presentation only. */
  | { type: 'message'; id: number; unit?: number; objType?: number; item?: number; gold?: number; army?: number; number?: number; record?: number }
  | { type: 'battleEnd'; winner: number; reason: 'annihilation' | 'timeout' | 'surrender' };

export type AbilityEffect =
  | 'absorb' | 'immune' | 'perception' | 'dodge' | 'solidRock' | 'thickFat' | 'unaware' | 'sturdy' | 'armor' | 'strikes'
  | 'retaliate' | 'status' | 'statusBlocked' | 'heal' | 'cure' | 'drain' | 'aura' | 'shackle' | 'dodgeDebuff' | 'oneShot'
  | 'moxie' | 'conqueror' | 'celebrate' | 'sleepSong' | 'ability68' | 'sequence' | 'flinch' | 'disgust' | 'bodyguard' | 'explode' | 'shield';

export type ValidateResult = { ok: true } | { ok: false; reason: string };

// ---------- gimmick objects ----------

/** One Gimmick.dat record, only the fields the rules read (names). */
export interface GimmickType {
  id: number;
  name: string;
  /** Cell pass class while the object stands (0 free, 1 solid, 2 hazard). */
  passClass: number;
  /** 0 normal, 1, 2 "tall" (statues, doors, fences, invisible blockers): blocks the attack ray. */
  category: number;
  /** Initial lift-active flag of the instance. */
  liftInit: number;
  /** Prop numbers (OBJnnn) of state A / B, 100 = none. */
  objA: number; objB: number;
  /** Pokemon type ids (1..17 as in the type chart ids of the game), 31 = none. elemA is the weakness checked by the destroy handlers. */
  elemA: number; elemB: number;
  /** Trigger slots: army class (0 step on, 1 attacked, 4 inside the area, 20 = none) and the action kind run for each slot. */
  armyA: number; tagC: number; armyB: number; tagD: number;
  initState: number;
  /** Footprint index (Gimmick.dat w1c_f): 0 = the object's own cell, else the GimmickRange mask of that index adds cells. */
  footprint: number;
  /** Area index (w20_d): GimmickRange mask of the object's area (landing candidate cells of warps, lift target, ...). */
  area: number;
  /** W1c_h: the landing hook does not apply to flying / levitating units. */
  groundOnly: number;
  /** W18_d: linked type (gimmick 32 of a gimmick 33, ...), 148 = none. */
  linked: number;
  /** W24_b: second linked type (a node's other element, the gimmick 108's cage dummy 110), 148 = none. Optional: omitted = none. */
  linked2?: number;
  /** InitByte: the instance byte (pool +4 bits 0..7). For an object that attacks (Log, Boulder, Pokemari Ball) it is the power of its hit. */
  initByte: number;
  /** W14_f [R: Effect]: a move-effect id (64 = none). gimmick's linked type 130 holds 28 (Atk +1): the stage engine reads it through the unit's gimmick slots
   * . Optional: omitted = 64. */
  effect?: number;
  /** W18_b / w18_c: WazaEffect keys of the type's particle effects (presentation only; H.2), 255 = none.
   * Optional: omitted = none. */
  fxB?: number;
  fxC?: number;
}

/** Tables of Gimmick.dat / GimmickObject.dat / GimmickRange.dat (adapters: data.ts dataFromTables). */
export interface GimmickData {
  types: GimmickType[];
  /** GimmickRange.dat: 30 bit masks over GameData.range.offsets (same cell table as the attack shapes). */
  ranges: number[];
  /** Prop numbers whose lift height applies. */
  liftProps: number[];
  /** Log roll distance table (read by): one row per move range shape id, [ahead, right, behind, left, diagonal-ahead]
   * Relative to the attack facing; 0 = 1. Absent = every distance 1. */
  rollTable?: number[][];
  /** The item fallback: 6 ascending thresholds on the gold value and 7 rows x 5 percent weights per item class. */
  dropTable?: { thresholds: number[]; weights: number[][] };
  /** Lift height by prop number in whole height units (GimmickObject.dat bits 0..4); only meaningful for liftProps. */
  propLift: number[];
  /** Random object removal per scenario key: `draws[p]` = n of the p-th rand(n), `outcomes[p][k]` = the cells
   * Whose object is not created when that draw gave k. Absent key = nothing removed. */
  exclusions?: Record<string, { draws: number[]; fixed?: Pos[]; outcomes: Pos[][][] }>;
}

/** One object record of a map (MLSP object table, gimmicks.json maps[].objects). */
export interface GimmickPlacement {
  type: number;
  x: number; y: number;
  /** MLSP byte 3 when < 4 (0 N, 1 E, 2 S, 3 W), else -1 (none). */
  facing: number;
  /** MLSP record dword 4 (0..3). */
  mode: number;
  /** Mode 2: the listed cells (flood channel, landing cells, switch targets). */
  cells: Pos[];
  /** Other modes: the low byte of each point (colour / variant / channel). */
  params: number[];
}

/** A live object = one instance of the game's pool. */
export interface GObject {
  type: number;
  x: number; y: number;
  facing: number;
  mode: number;
  cells: Pos[];
  params: number[];
  /** Instance state 0..9 (pool +4 bits 27..30): 0 intact, 1 burnt / spent / gate state ... per type. */
  state: number;
  /** Lift-active flag (pool +0 bit 20); the lift height and the "targetable" test read it. */
  lift: boolean;
  /** False once the instance was reset. */
  alive: boolean;
  /** Footprint cell indexes (y*w + x), origin first. */
  foot: number[];
  /** Pool +0 bits 21..25 (get, set, decrement to 0), 0x1F = none; omitted = 0x1F. Set at creation by the type's rule
   *; counted down by the turn tick (4.9). gimmick: its ring counter. */
  handle?: number;
  /** Instance byte (pool +4 bits 0..7); omitted = the type's initByte (the creator's value). Power of an object's hit, heal %, gold base. */
  byte?: number;
  /** Item id (pool +4 bits 8..16); omitted = 0x86 none (the creator's value). What a hole / box / gimmick 47 gives. */
  item?: number;
}
