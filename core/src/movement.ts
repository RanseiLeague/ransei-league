import { hasPassive, PASSIVE_VALUES } from './passives.ts';
import type { BattleState, Unit, Cell, SpeciesDef } from './types.ts';
import { isTrapped } from './fxstate.ts';
import { isRooted } from './roots.ts';
import { moveBonusPenalty, moveHas, selfTimer, ST, objectHeld, REL_MOVE } from './abilities.ts';
import { hasSkillEffect, SE } from './skills.ts';
import { moveStat } from './stats.ts';
import { DX, DY, inBounds, cellAt, unitAt, unitById, unitMoveId, edgeHeight, heightDiffUnits, STEP_LIMIT, STEP_LIMIT_JUMP, HEIGHT_UNIT } from './grid.ts';

export interface ReachCell { x: number; y: number; cost: number }

/** Waza effect 25 (Volt Tackle, Brave Bird): range 1 while the unit's own pair timer is >= 1. */
const EFFECT_RANGE_1 = 25;
/** Waza effect 24 (Outrage, Petal Dance; "user range 0 for a turn" [R]): no move while a pair timer from such a unit runs. */
const EFFECT_NO_MOVE = 24;

/** Some unit j (slots 0..20, the unit itself included) has a running move pair timer on `u` (>= 1, pair word bits 0..4)
 * And j's move has effect `id` in its active set (both slots, Link-aware) [C]. [L] the core drops defeated units, the ROM still reads their record. */
function pairTimerEffect(s: BattleState, u: Unit, id: number): boolean {
  for (const r of u.relations || []) {
    if (r.kind !== REL_MOVE || r.value < 1) continue;
    const j = unitById(s, r.from);
    if (j && moveHas(j, s.data.moves[unitMoveId(s, j)], id)) return true;
  }
  return false;
}

// ---- ids (these are rule constants, not game data tables) ----
// Same naming as AB in abilities.ts: `ABILITY_<id>` for abilities that have a ROM-only name.
export const ABILITY = { LEVITATE: 0, MOUNTAINEER: 1, ABILITY_2: 2, SKATER: 3, ABILITY_51: 51, OMNIPOTENT: 0x55, ABILITY_87: 0x57, HOLD_TO_ONE: 0x69 } as const;
export const ITEM_62 = 0x3e;
export const TYPE = { FIRE: 1, WATER: 2, ELECTRIC: 3, ICE: 5, GROUND: 8, FLYING: 9, ROCK: 12, GHOST: 13, STEEL: 16 } as const;
export const TERRAIN = { FIRE: 1, WATER: 2, ELECTRIC: 3, ICE: 5, SNOW: 19, SWAMP: 20, BOG: 21, BLOCKED_A: 23, BLOCKED_B: 24, VOID: 26 } as const;

const hasType = (sp: SpeciesDef, t: number): boolean => sp.types.indexOf(t) >= 0;

/** The unit's active ability id: Unit.ability when set (>= 0), else the species' first ability (-1 = none). */
export function activeAbility(s: BattleState, u: Unit): number {
  if (u.ability !== undefined && u.ability >= 0) return u.ability;
  return s.data.species[u.species].ability;
}

/** Flying type or the active ability Levitate: ignores pass classes, no slipping. */
export const flies = (s: BattleState, u: Unit): boolean =>
  !u.grounded && ((u.lev ?? 0) > 0 || hasType(s.data.species[u.species], TYPE.FLYING) || activeAbility(s, u) === ABILITY.LEVITATE);   // lingering.ts: Magnet Rise / Telekinesis raise, Smack Down grounds

/** Pass class 0..3 of a cell, the result of the game's battle-start loop:
 * Terrain 2 / 3 -> 3; terrain 1 -> 3 unless gimmick 25 / 26 stands there; otherwise the pass class of the object on the
 * Cell (Cell.g, from Gimmick.dat); without an object, 1 on a margin cell (Cell.m) else 0. */
export function passClass(c: Cell): number {
  if (c.t === TERRAIN.WATER || c.t === TERRAIN.ELECTRIC) return 3;
  if (c.t === TERRAIN.FIRE && c.o !== 25 && c.o !== 26) return 3;
  if (c.g !== undefined && c.g >= 0) return c.g & 3;
  // Margin byte, with terrain 26 (void) as a fallback for grids exported without it
  return c.m === 1 || c.t === TERRAIN.VOID ? 1 : 0;
}

/** MayEnter: may `u` stand on a cell with this terrain and pass class? Occupants and heights not considered. */
export function mayEnter(s: BattleState, u: Unit, terrain: number, cls: number): boolean {
  if (terrain === TERRAIN.BLOCKED_A || terrain === TERRAIN.BLOCKED_B) return false;
  if (cls <= 0 || cls > 3) return true;
  if (flies(s, u)) return true;
  if (cls === 1) return false;
  return hasType(s.data.species[u.species], terrain)
    || (terrain === TERRAIN.FIRE && activeAbility(s, u) === ABILITY.ABILITY_51);
}

/** Step-height limits,. All in 1/100 height units. */
const LIMIT_MODE0 = 2 * HEIGHT_UNIT;        // mode 0: 2.0 up and down
const LIMIT_FLYER = 10 * HEIGHT_UNIT;       // mode != 0, flying / levitating unit (sl = 1): 10.0 up and down
const LIMIT_DOWN = 4 * HEIGHT_UNIT;         // mode != 0, grounded unit: down 4.0
const LIMIT_UP = 3 * HEIGHT_UNIT;           // mode != 0, grounded unit: up 3.0
const BONUS_CLIMB = 2 * HEIGHT_UNIT;        // +2.0 for a grounded unit with the climb test true
/** The step limits in height units, exported for the Mechanics Dex (labs/mechanics). */
export const STEP_LIMITS = { up: LIMIT_UP / HEIGHT_UNIT, down: LIMIT_DOWN / HEIGHT_UNIT, flyer: LIMIT_FLYER / HEIGHT_UNIT, climbBonus: BONUS_CLIMB / HEIGHT_UNIT } as const;

/** The "climb" test: active ability 1 or ability 85 (0x55), the warlord's held item 0x3E (item 62), or Warrior Skill
 * Effect 19 (hasEffect; skill 11, skill 42, skill 48, skill 49). */
export function canClimb(s: BattleState, u: Unit): boolean {
  const ab = activeAbility(s, u);
  if (ab === ABILITY.MOUNTAINEER || ab === ABILITY.OMNIPOTENT) return true;
  // The held item of the unit's WARLORD, not the Link item of the unit record
  const wl = u.warlord >= 0 ? s.data.warlords[u.warlord] : undefined;
  return (!!wl && wl.item === ITEM_62) || hasSkillEffect(s, u, SE.CLIMB);
}

/** Height rule of for one step, with the edge-midpoint heights hs (source) and hd (destination).
 * `mode` is the function's 6th argument. The reachable-set wrapper always passes 1 (ordinary movement,
 * Any driver mode other than 3/4/5); mode 0 is used by other callers (e.g.). */
export function heightOk(s: BattleState, u: Unit, hs: number, hd: number, mode: number = 1): boolean {
  const air = flies(s, u);                       // sl: == 0, i.e. Flying type or Levitate
  const bonus = (!air && s.data.realMovement && canClimb(s, u) ? BONUS_CLIMB : 0) + (!air && s.data.realMovement && hasPassive(s, u, 'climber') ? PASSIVE_VALUES.climberHeight * HEIGHT_UNIT : 0);   // levels passive Climber: +1 height
  const down = hs > hd;
  const dh = down ? hs - hd : hd - hs;
  const limit = mode === 0 ? LIMIT_MODE0 : air ? LIMIT_FLYER : down ? LIMIT_DOWN : LIMIT_UP;
  return limit + bonus >= dh;
}

/** May `u` END a move on this cell (the driver clears the reach mark of every cell where this is false, the start
 * Cell included). Class 2 and class 1 cells are never end cells (even for flyers, who may only pass over class 1); class 3 needs the
 * MayEnter privilege (Flying type or Levitate, or type == terrain, or ability 51 on lava). Class 0 is always fine. */
export function canEnd(s: BattleState, u: Unit, c: Cell): boolean {
  const cls = passClass(c);
  if (cls === 2 || cls === 1) return false;
  if (cls === 3) return mayEnter(s, u, c.t, cls);
  return true;
}

// Can `u` step from (fx,fy) onto adjacent (tx,ty)? Terrain/height only, ignores occupants.
// Height rule: heights of the two edge midpoints on the SHARED edge compared by heightOk (mode 1: ground units go down
// At most 4.0 and up at most 3.0, flyers 10.0, +2.0 with the climb test). NOT symmetric.
export function canStep(s: BattleState, u: Unit, fx: number, fy: number, tx: number, ty: number, mode: number = 1): boolean {
  if (!inBounds(s, tx, ty)) return false;
  const sp = s.data.species[u.species];
  const to = cellAt(s, tx, ty);
  if (s.data.realMovement) {
    if (!mayEnter(s, u, to.t, passClass(to))) return false;
  } else {
    const ter = s.data.terrains[to.t];
    if (!ter || ter.blocks) return false;
    if (ter.water && !sp.canSwim) return false;
  }
  // Direction index of the step: 0=N 1=E 2=S 3=W
  const d = tx > fx ? 1 : tx < fx ? 3 : ty > fy ? 2 : 0;
  const hs = edgeHeight(cellAt(s, fx, fy), d), hd = edgeHeight(to, (d + 2) & 3);
  if (!s.data.realMovement) { // legacy placeholder: symmetric 2.0 / jumper 4.0
    const dh = hs > hd ? hs - hd : hd - hs;
    return dh <= (sp.jumper ? STEP_LIMIT_JUMP : STEP_LIMIT);
  }
  return heightOk(s, u, hs, hd, mode);
}

/** Movement range in steps: stat 4 = species `mov` (levels: Unit.moveBase) + stage bonus - penalty (Unit.moveMod, abilities.ts), clamped to 1..6. Every step costs exactly 1. */
export function moveRange(s: BattleState, u: Unit): number {
  const [b, p] = moveBonusPenalty(u);
  return moveStat(u.moveBase !== undefined ? u.moveBase : s.data.species[u.species].mov, b, p);   // LEVEL RULES: the per-battle base Move (movebattle.ts); ROM rules: the species' ROM Move
}

/** LEVEL RULES: the Move range the unit will have when its pending Move drop lands at the end of a round (movebattle.ts), or undefined when none is pending. UI note "Move 4 (3 at end of round)". */
export function moveRangePending(s: BattleState, u: Unit): number | undefined {
  if (!u.movePend || u.moveBase === undefined || u.movePend.to >= u.moveBase) return undefined;
  const [b, p] = moveBonusPenalty(u);
  const r = moveStat(u.movePend.to, b, p);
  return r === moveRange(s, u) ? undefined : r;
}

/** `slippery(unit, cell, mode != 7)`: an ice cell (terrain 5) is slippery for a unit that is not Flying, not Levitate and not Ice type. */
export function slippery(s: BattleState, u: Unit, c: Cell): boolean {
  if (!s.data.realMovement || c.t !== TERRAIN.ICE) return false;
  return !flies(s, u) && !hasType(s.data.species[u.species], TYPE.ICE);
}

/** An orthogonal neighbour of the cell (x, y) holds an enemy of `u` with ability `ab` standing within 3 height units of that cell (army
 * Compare, active ability, height difference in -3..3). The shared loop of the ability 87 test (which
 * Skips a neighbour with unit flag +0xC bit 0) and the 0x69 range limit (which skips an off-field one:
 * The core has none on the board) [C]. Each looks at the first unit on the cell. */
function enemyNeighbourWith(s: BattleState, u: Unit, ab: number, x: number, y: number): boolean {
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d], ny = y + DY[d];
    if (!inBounds(s, nx, ny)) continue;
    const o = unitAt(s, nx, ny);
    if (!o || o.side === u.side || activeAbility(s, o) !== ab) continue;
    if (ab === ABILITY.ABILITY_87 && o.noStatusKill) continue;
    const dh = heightDiffUnits(cellAt(s, x, y).h, cellAt(s, nx, ny).h);
    if (dh >= -3 && dh <= 3) return true;
  }
  return false;
}

/** As called by the reach driver (it returns an empty set when this fails): may `u` move at all from (x, y)?
 * Every mode: not while held by a Trap / Switch 86 (`objectHeld`). Mode 2: not when
 * Reports the unit held (flinch counter, the cannot-act flag, asleep, frozen) or unit flag +0xC bit 0 is set. Modes 3 / 4: not with flag +0xC bit 0. Other
 * Modes: frozen -> only in mode 7 with move 15 Flame Wheel, which returns "may" at once; flag +0xC bit 0, asleep, paralysed with the cannot-act flag
 * A pair timer from a unit whose move has effect 24 (Outrage / Petal Dance after their hit), Warrior Skill effect 18
 * Skill 16 -> not; then the ability 87 loop (third argument != 0, which the driver passes): not next to an enemy with ability 0x57.
 * Flag +0xC bit 0 is `Unit.noStatusKill`, set by the multi-phase moves (Dig, Sky Drop, Teleport...; not in core yet, so nothing sets it). */
export function canMove(s: BattleState, u: Unit, mode: number = 1, x: number = u.x, y: number = u.y): boolean {
  if (objectHeld(s, u)) return false;
  if (u.roots && mode !== 3 && mode !== 4 && isRooted(s, u)) return false;   // DESIGN `root` (roots.ts): the channel lock; the push reach (modes 3 / 4) still sees the unit
  if (u.trap && mode !== 3 && mode !== 4 && isTrapped(s, u)) return false;   // DESIGN `trap` (fxstate.ts): held like a Trap / Switch 86 unit, but the push reach (modes 3 / 4) still sees it
  if (mode === 2) return !((u.flinch || 0) > 0 || u.cantAct || u.status === ST.SLEEP || u.status === ST.FREEZE || u.noStatusKill);
  if (mode === 3 || mode === 4) return !u.noStatusKill;
  if (u.status === ST.FREEZE) return mode === 7 && unitMoveId(s, u) === 15;
  if (u.noStatusKill || u.status === ST.SLEEP || (u.status === ST.PARALYSIS && u.cantAct)) return false;
  if (s.data.realMovement && pairTimerEffect(s, u, EFFECT_NO_MOVE)) return false;
  if (hasSkillEffect(s, u, SE.NO_MOVE)) return false;
  return !(s.data.realMovement && enemyNeighbourWith(s, u, ABILITY.ABILITY_87, x, y));
}

/** Range for this move from the start cell (x, y) (default: the unit's cell), driver in this order: 1 in modes 2 / 4; 1 after a move with
 * Effect 25 (Volt Tackle, Brave Bird) while the unit's own pair timer is >= 1, or next to an enemy with ability 0x69 (every mode but 2 / 4) [C];
 * 1 on ice (4.3, not in reach mode 7); else the base range minus the start-cell terrain penalties (4.2). */
export function effectiveRange(s: BattleState, u: Unit, mode: number = 1, x: number = u.x, y: number = u.y): number {
  let r = moveRange(s, u);
  if (mode === 2 || mode === 4) return 1;                         //  returns "limit" for modes 2 / 4 outright
  if (!s.data.realMovement) return r;
  if (moveHas(u, s.data.moves[unitMoveId(s, u)], EFFECT_RANGE_1) && selfTimer(u) >= 1) return 1;
  if (enemyNeighbourWith(s, u, ABILITY.HOLD_TO_ONE, x, y)) return 1;
  if (mode !== 7 && slippery(s, u, cellAt(s, x, y))) return 1;
  if (flies(s, u)) return r;
  const t = cellAt(s, x, y).t, sp = s.data.species[u.species];
  if (t === TERRAIN.SWAMP || (t === TERRAIN.BOG && !hasType(sp, TYPE.GROUND)) || (t === TERRAIN.SNOW && !hasType(sp, TYPE.ICE))) {
    r = r > 1 ? r - 1 : 0;
  }
  return r;
}

/** One step of the one-step wrapper in driver modes 3 / 4 (the push test): mayEnter (3.1) as always, then the destination
 * May be at most 1.0 higher (on the centre heights, whole units rounded up: result > -2), or else the source's edge midpoint AWAY from the step
 * And the destination's edge midpoint along it (table: N step -> source S / destination N) must differ by at most 0x200 = 0.125 [C].
 * No climb bonus, no flyer limit: falling any depth is allowed. */
export function pushStep(s: BattleState, u: Unit, fx: number, fy: number, tx: number, ty: number): boolean {
  if (!inBounds(s, tx, ty)) return false;
  const to = cellAt(s, tx, ty), from = cellAt(s, fx, fy);
  if (!mayEnter(s, u, to.t, passClass(to))) return false;
  if (heightDiffUnits(from.h, to.h) > -2) return true;
  const d = tx > fx ? 1 : tx < fx ? 3 : ty > fy ? 2 : 0;
  const a = edgeHeight(from, (d + 2) & 3), b = edgeHeight(to, d);
  return 8 * (a > b ? a - b : b - a) <= HEIGHT_UNIT;
}

/** The reach set of the driver in `mode` from the unit's cell (empty when the can-move test fails): the cells marked afterwards. */
export function reachSet(s: BattleState, u: Unit, mode: number): ReachCell[] {
  const r = reach(s, u, mode, u.x, u.y);
  return r ? r.cells : [];
}

// Cells the unit can END on this move (origin included, cost 0), sorted by (y, x).
// Layered BFS, uniform step cost 1. Enemies block; allies are passable but not endable
// (unless rules.passThroughAllies is false, then they block). [Ally handling: spec open question 7.]
export function reachableCells(s: BattleState, unitId: number): ReachCell[] {
  const u = unitById(s, unitId);
  const r = u ? reach(s, u, 1, u.x, u.y) : null;
  return r ? r.cells : [];
}

/** The Volt Switch tests at execution: the reach driver in mode 2. Range 1, no occupant
 * Blocking, the unit cells are NOT cleared (modes 2 / 4 / 8 skip that pass), mayStand applies. Can-move in mode 2
 * (`canMove`): not when says the unit is held: flinch counter set (+0x74 bits 15..16), the cannot-act flag, asleep or frozen,
 * Nor while a Trap / Switch 86 holds it, nor with flag +0xC bit 0 [C]. The mark plane (flag 0 = bit 0,
 * Flag 1 = bit 29 of the cell word) does not change the set. */
export function switchReaches(s: BattleState, u: Unit, to: { x: number; y: number }): boolean {
  if (!inBounds(s, to.x, to.y)) return false;
  const r = reach(s, u, 2, u.x, u.y);
  return !!r && r.cells.some((c) => c.x === to.x && c.y === to.y);
}

/** May a charge move carry `u` from (x, y) (default: its cell) to `to`? The reach driver in mode 7
 * With the normal range: the can-move test (`canMove` mode 7: a frozen unit only with move 15 Flame Wheel; holds, asleep, the cannot-act
 * Flag, skill 16 and ability 87 block), the range limit (effect 25, ability 0x69), no occupant blocking while expanding, no ice rules, then the cells of every
 * Unit and the cells the unit cannot end on are cleared. Units therefore never block the path, only the landing cell itself. [C] */
export function chargeReaches(s: BattleState, u: Unit, to: { x: number; y: number }, x: number = u.x, y: number = u.y): boolean {
  if (!inBounds(s, to.x, to.y)) return false;
  const r = reach(s, u, 7, x, y);
  return !!r && r.cells.some((c) => c.x === to.x && c.y === to.y);
}

/** The walk from the unit's cell to reachable cell `to`, following the same expansion as reachableCells (each cell is reached first from the
 * Cell recorded when the BFS found it; ties go to the earlier layer cell and direction order N, E, S, W). [L] The game's own walk route
 * (UnitObj move) is not modelled: this is a legal shortest path, not necessarily the one the game animates. null = not reachable. */
export function reachPath(s: BattleState, unitId: number, to: { x: number; y: number }): { x: number; y: number }[] | null {
  const u = unitById(s, unitId);
  const r = u ? reach(s, u, 1, u.x, u.y) : null;
  if (!r || !r.cells.some((c) => c.x === to.x && c.y === to.y)) return null;
  const w = s.map.w, path: { x: number; y: number }[] = [];
  for (let i = to.y * w + to.x; i >= 0; i = r.parent[i]) path.unshift({ x: i % w, y: (i - (i % w)) / w });
  return path;
}

/** The ice slide, (called by the move-candidate builder at when the chosen cell is terrain 5, is not the unit's own cell and the unit is
 * Slippery). The direction is the sign of (chosen cell - start cell); the unit keeps stepping that way while the next cell is on the board, canStep allows it (the wrapper 's 4th argument, 0 for the slide, is the driver mode: only 3 / 4 / 5 differ, it always calls the height rule with mode 1, so
 * Height mode 1 is exact [C]) and no live unit, the mover included, stands on it; it ends on the first cell that is not terrain 5 (that cell is entered), or on the last ice cell when
 * The next step is refused. Returns the final cell (the chosen cell itself when it does not slide). [G] the player's own move executor is not modelled: the ROM's candidate builder
 * Is the only routine found that applies the slide, and the user saw it in the original (video 10:00). */
export function iceSlide(s: BattleState, u: Unit, start: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
  if ((start.x === to.x && start.y === to.y) || !inBounds(s, to.x, to.y) || !slippery(s, u, cellAt(s, to.x, to.y))) return { x: to.x, y: to.y };
  const dx = Math.sign(to.x - start.x), dy = Math.sign(to.y - start.y);
  let cur = { x: to.x, y: to.y };
  if (dx !== 0 && dy !== 0) return cur;                       // diagonal: d = (0, 0), next = cur, canStep(cur, cur) finds no neighbour direction -> false [C]
  for (;;) {
    const n = { x: cur.x + dx, y: cur.y + dy };
    if (!inBounds(s, n.x, n.y) || !canStep(s, u, cur.x, cur.y, n.x, n.y)) return cur;
    if (s.units.some((o) => o.hp > 0 && o.x === n.x && o.y === n.y)) return cur;
    cur = n;
    if (cellAt(s, n.x, n.y).t !== TERRAIN.ICE) return cur;
  }
}

// Driver from (sx, sy). mode 1 = ordinary movement; mode 7 = the charge-move test (chargeReaches): no occupant blocking, no ice;
// Mode 2 = the Volt Switch test (switchReaches): range 1, no occupant blocking, unit cells kept; mode 3 / 4 = the push test of a knocked-back target
// (attack.ts pushCell): the push step rule, mode 4 also range 1, no occupant blocking and unit cells kept.
function reach(s: BattleState, u: Unit, mode: number, sx: number, sy: number): { cells: ReachCell[]; parent: number[] } | null {
  const { w, h } = s.map;
  if (!canMove(s, u, mode, sx, sy)) return null;              //: the driver gives up before marking anything
  const mov = effectiveRange(s, u, mode, sx, sy);
  const real = !!s.data.realMovement;
  const passEnemies = real && (flies(s, u) || hasType(s.data.species[u.species], TYPE.GHOST));
  const ab = real ? activeAbility(s, u) : -1;
  const extra = ab === ABILITY.ABILITY_2 ? TERRAIN.WATER : ab === ABILITY.SKATER ? TERRAIN.ICE : -1;
  const dist: number[] = new Array(w * h).fill(-1);
  const parent: number[] = new Array(w * h).fill(-1);
  dist[sy * w + sx] = 0;
  let layer: number[] = [sy * w + sx];
  // One BFS layer, the expander with its own mode m (the driver's mode for the normal layers, always 1 for the extension).
  // OnlyTerrain >= 0 restricts the cells that are EXPANDED (the source cell) to that terrain id: the ability 2 / ability 3
  // Extension step may only leave a water / ice cell, the destination is unrestricted.
  const expand = (c: number, onlyTerrain: number, m: number): number[] => {
    const ice = real && m !== 7;                    // slippery is false in mode 7
    const free = m === 2 || m === 4 || m === 7;     //: no occupant test while expanding
    const push = real && (m === 3 || m === 4);      // the one-step wrapper's push rule
    const next: number[] = [];
    for (const idx of layer) {
      const x = idx % w, y = (idx - x) / w;
      if (onlyTerrain >= 0 && cellAt(s, x, y).t !== onlyTerrain) continue;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        const ni = ny * w + nx;
        if (!inBounds(s, nx, ny) || dist[ni] !== -1) continue;
        // Ice (layer c >= 2): nothing expands out of a slippery cell reached after the first step, and a step
        // Onto a slippery cell must stay in the start cell's row or column.
        if (ice && c >= 2) {
          if (slippery(s, u, cellAt(s, x, y))) continue;
          if (slippery(s, u, cellAt(s, nx, ny)) && nx !== sx && ny !== sy) continue;
        }
        if (!(push ? pushStep(s, u, x, y, nx, ny) : canStep(s, u, x, y, nx, ny))) continue;
        // BlockedByUnit scans every unit on the cell: one of another army blocks, even when it shares the cell (Volt Switch); a unit with
        // Flag +0xC bit 0 never blocks
        let blocked = false;
        if (!free) for (const o of s.units) {
          if (o.x !== nx || o.y !== ny || o.id === u.id || o.noStatusKill) continue;
          if (o.side !== u.side) { if (!passEnemies) blocked = true; }
          else if (!s.rules.passThroughAllies) blocked = true;
        }
        if (blocked) continue;
        dist[ni] = c; parent[ni] = idx; next.push(ni);
      }
    }
    return next;
  };
  for (let c = 1; c <= mov && layer.length > 0; c++) layer = expand(c, -1, mode);
  if (extra >= 0 && layer.length > 0) expand(mov + 1, extra, 1);
  const out: ReachCell[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dd = dist[y * w + x];
      if (dd < 0) continue;
      // Modes 2 / 4 / 8 keep the unit cells; the others clear every unit's cell, then mark the start cell again
      if (mode !== 2 && mode !== 4 && !(x === sx && y === sy) && s.units.some((o) => o.x === x && o.y === y && o.id !== u.id)) continue;
      if (mode === 7 && x === sx && y === sy) continue;   // mode 7 clears the cell of every unit, its own included
      if (real && !canEnd(s, u, cellAt(s, x, y))) continue;
      out.push({ x, y, cost: dd });
    }
  }
  return { cells: out, parent };
}

// Unlimited-range step distance from the nearest of `goals`, ignoring units and move cost.
// Used by the AI to path toward enemies. Unreachable = -1.
export function distanceField(s: BattleState, u: Unit, goals: { x: number; y: number }[]): number[] {
  const { w, h } = s.map;
  const dist: number[] = new Array(w * h).fill(-1);
  const q: number[] = [];
  for (const g of goals) { dist[g.y * w + g.x] = 0; q.push(g.y * w + g.x); }
  for (let qi = 0; qi < q.length; qi++) {
    const idx = q[qi];
    const x = idx % w, y = (idx - x) / w;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d], ny = y + DY[d];
      if (!inBounds(s, nx, ny)) continue;
      // Walking from (nx,ny) to (x,y) must be legal for u (the height rule is NOT symmetric: canStep takes the direction)
      if (!canStep(s, u, nx, ny, x, y)) continue;
      const ni = ny * w + nx;
      if (dist[ni] !== -1) continue;
      dist[ni] = dist[idx] + 1;
      q.push(ni);
    }
  }
  return dist;
}
