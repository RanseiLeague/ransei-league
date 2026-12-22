import { hasPassive } from './passives.ts';
import { isTrapped } from './fxstate.ts';
import { isRooted } from './roots.ts';
import type { BattleState, AoeMode, MoveDef, Unit, Dir, Pos, Offset, GameData, RangeGeometry, MapDef, GObject } from './types.ts';
import { unitAt, inBounds, DX, DY, HEIGHT_UNIT, unitMoveId, withMoveId } from './grid.ts';
import { moveLockReason, struggleSlot } from './locks.ts';
import { passClass, chargeReaches, switchReaches, reachSet, reachableCells } from './movement.ts';
import { moveHas, abilityOf } from './abilities.ts';
import { isGuardFx } from './guard.ts';
import { hasCellFx } from './cellfx.ts';
import { fxUserOnly } from './fxmore.ts';
import { CLASS, respondsTo, targetableObjects, gimmicksOn } from './gimmicks.ts';

// Attack range shapes and targeting, as in the original game.
// Target-cell builder (mask bit k -> cell k of the 30-cell table, rotated by the facing)
// Ray / connectivity filter (+ line of fire, height test)
// Damage loop (every unit standing on a resulting cell)

export interface AttackOption {
  dir: Dir;
  cells: Pos[];       // cells the move covers from the current position, ROM list order
  targets: number[];  // every unit standing on those cells (allies included unless rules.friendlyFire is off)
  enemies: number[];  // the subset belonging to another side: a direction can be chosen when this is not empty ...
  /** ... or when the area holds a targetable gimmick object (a tree, rock, ice block, gimmick 25 against a super effective move): indexes into BattleState.objects
   * (/ [L: that an object alone makes a facing selectable]). Empty without the gimmick rules. */
  objects: number[];
}

/** Cell k of the offset table seen from facing `dir`. The ROM's four transforms (jump table, same):
 * 0:(a,b)  1:(-b,a)  2:(a,-b)  3:(b,-a). Facing 2 is a mirror, not a half turn; every shipped shape is left/right symmetric
 * So the difference never shows, and it is kept literally. */
export function cellOffset(g: RangeGeometry, index: number, dir: Dir): Offset {
  const o = g.offsets[index];
  return turnOffset(o.dx, o.dy, dir);
}

/** The same four transforms for an arbitrary offset (custom shapes, the shape builder preview). */
export function turnOffset(a: number, b: number, dir: Dir): Offset {
  switch (dir) {
    case 0: return { dx: a, dy: b };
    case 1: return { dx: 0 - b, dy: a };
    case 2: return { dx: a, dy: 0 - b };
    default: return { dx: b, dy: 0 - a };
  }
}

/** The shape's cells for a unit facing North, in table order (for icons and diagrams). */
export function shapeOffsets(data: GameData, shapeId: number): Offset[] {
  const sh = data.shapes[shapeId];
  const out: Offset[] = [];
  if (!sh) return out;
  if (sh.cells) return sh.cells.map((c) => ({ ...c }));
  for (let k = 0; k < data.range.offsets.length; k++) if ((sh.mask >>> k) & 1) out.push({ ...data.range.offsets[k] });
  return out;
}

const cellH = (m: MapDef, x: number, y: number): number => m.cells[y * m.w + x].h;
const inMap = (m: MapDef, x: number, y: number): boolean => x >= 0 && y >= 0 && x < m.w && y < m.h;
const ND = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** Stage 1: the candidate cells of a shape for an attacker at (x,y) facing `dir`: every set mask bit in table order, rotated, on the board. */
export function candidateCells(data: GameData, map: MapDef, x: number, y: number, dir: Dir, shapeId: number): Pos[] {
  const g = data.range, sh = data.shapes[shapeId];
  const cand: Pos[] = [];
  if (!sh) return cand;
  if (sh.cells) {   // custom shape with cells outside the ROM table: the same four facing transforms on the explicit cells
    for (const o of sh.cells) {
      const r = turnOffset(o.dx, o.dy, dir), cx = x + r.dx, cy = y + r.dy;
      if (inMap(map, cx, cy)) cand.push({ x: cx, y: cy });
    }
    return cand;
  }
  for (let k = 0; k < g.offsets.length; k++) {
    if (!((sh.mask >>> k) & 1)) continue;
    const r = cellOffset(g, k, dir), cx = x + r.dx, cy = y + r.dy;
    if (inMap(map, cx, cy)) cand.push({ x: cx, y: cy });
  }
  return cand;
}

// Waza ids and the effect id the object mark clearing tests (immediates of that function).
const MARK_CLEAR_MOVES = [0x47, 0x4b, 0x55, 0x51];
const EFFECT_DRAIN = 0x15;

/** Entry test: the marks of objects are cleared for the four special moves (Dig, Sky Drop, Future Sight, Dream Eater), for moves with base power 0 (the
 * Byte reads is Waza `power`) and for moves with effect 0x15 in either effect slot; every other move leaves them (the old note had it inverted). */
function clearsObjectMarks(data: GameData, moveId: number): boolean {
  if (MARK_CLEAR_MOVES.indexOf(moveId) >= 0) return true;
  const mv = data.moves[moveId];
  if (!mv) return false;
  if (mv.power === 0) return true;
  return (mv.effects || []).some((e) => e.id === EFFECT_DRAIN);
}

/** Cells covered by `shapeId` for an attacker at (x,y) facing `dir`, as the ROM's two stages compute them.
 * With `objs` (BattleState.objects; the gimmick rules) three object rules apply: a category 2 object on a cell blocks the line of fire there
 * Marks on origin cells of category 0/1 objects with pass class 1/2 are cleared for some moves (`moveId`), and in the final filter a
 * Pass class 1 cell survives only with a live object that answers the attack trigger (..). */
export function rangeCells(data: GameData, map: MapDef, x: number, y: number, dir: Dir, shapeId: number, moveId?: number, objs?: GObject[]): Pos[] {
  const g = data.range, sh = data.shapes[shapeId];
  if (!sh) return [];
  const limit = Math.round(g.heightLimit * HEIGHT_UNIT);
  const gt = objs && data.gimmicks ? data.gimmicks.types : undefined;
  const objOf = (cx: number, cy: number): GObject | undefined => {
    if (!objs) return undefined;
    const i = map.cells[cy * map.w + cx].i;
    const o = i === undefined ? undefined : objs[i];
    return o && o.alive ? o : undefined;
  };
  // Stage 1: candidate cells = set mask bits, rotated, on the board
  const cand = candidateCells(data, map, x, y, dir, shapeId);
  if (cand.length === 0) return [];
  // 9.21: a custom shape with cells outside the ROM table has no seed rays (the ray filter walks the 30-cell table): every candidate that passes the line-of-fire test is covered
  // (no connectivity through the table); the object rules and the stage-3 height filter still apply. Shapes inside the table use the exact ROM path below.
  const extended = !!sh.cells;
  const isCand = new Set(cand.map((c) => c.y * map.w + c.x));
  const h0 = cellH(map, x, y);
  // Line of fire to B: a category 2 gimmick object on B blocks it outright (the call gets flag 0 here; the "flipped" test seen in
  // Belongs to the final filter, which already checks both directions); otherwise B may not stand more than `limit` above the attacker.
  const los = (bx: number, by: number): boolean => {
    if (gt) { const o = objOf(bx, by); if (o && gt[o.type] && gt[o.type].category === 2) return false; }
    return !(cellH(map, bx, by) - h0 > limit);
  };
  // Stage 2: mark the cells reachable from the seed cells (front ray + the three other neighbours)
  const mark = new Set<number>();
  const at = (idx: number): Pos | null => {
    const r = cellOffset(g, idx, dir), cx = x + r.dx, cy = y + r.dy;
    return inMap(map, cx, cy) ? { x: cx, y: cy } : null;
  };
  if (extended) { for (const c of cand) if (los(c.x, c.y)) mark.add(c.y * map.w + c.x); }
  else for (let m = 0; m < g.seedCounts.length; m++) {
    for (let k = 0; k < g.seedCounts[m]; k++) {
      const A = at(g.seedRows[m][k]), B = at(g.seedRows[m][k + 1]);
      if (!A || !B) continue;
      if (!los(B.x, B.y)) break;                     // the ray stops at the first cell that fails the line of fire
      if (!isCand.has(B.y * map.w + B.x)) continue;  // not part of the shape: the ray continues past it
      mark.add(B.y * map.w + B.x);
      for (const [ax, ay] of ND) {                   // the seed's neighbours and their neighbours (distance <= 2)
        const n1x = B.x + ax, n1y = B.y + ay;
        if (!inMap(map, n1x, n1y) || !los(n1x, n1y)) continue;
        mark.add(n1y * map.w + n1x);
        for (const [bx, by] of ND) {
          const n2x = n1x + bx, n2y = n1y + by;
          if (inMap(map, n2x, n2y) && los(n2x, n2y)) mark.add(n2y * map.w + n2x);
        }
      }
    }
  }
  // Clear the marks on the origin cell of every live category 0/1 object whose cell has pass class 1 or 2
  if (gt && objs && moveId !== undefined && clearsObjectMarks(data, moveId)) {
    for (const o of objs) {
      const t = gt[o.type];
      if (!o.alive || !t || t.category > 1) continue;
      const idx = o.y * map.w + o.x;
      const cls = passClass(map.cells[idx]);
      if (mark.has(idx) && (cls === 1 || cls === 2)) mark.delete(idx);
    }
  }
  // Stage 3 (..): keep marked candidates whose height differs from the attacker's by at most `limit` both ways (flags 1 and 0 of); a pass class 1
  // Cell must hold a live object answering the attack trigger (!= -1)
  const out: Pos[] = [];
  for (const c of cand) {
    if (gt && data.realMovement && passClass(map.cells[c.y * map.w + c.x]) === 1) {
      const o = objOf(c.x, c.y);
      if (!o || !gt[o.type] || respondsTo(gt[o.type], CLASS.ATTACKED) < 0) continue;
    }
    if (!mark.has(c.y * map.w + c.x)) continue;
    const dh = cellH(map, c.x, c.y) - h0;
    if (dh > limit || 0 - dh > limit) continue;
    out.push(c);
  }
  return out;
}

const moveOf = (s: BattleState, u: Unit) => s.data.moves[unitMoveId(s, u)];

// Cells covered by the unit's move from (x,y) facing dir.
export function attackCells(s: BattleState, u: Unit, x: number, y: number, dir: Dir): Pos[] {
  const o = attackOrigin(s, u, x, y, dir);   // a dash move's shape starts from its landing cell
  return attackCellsRaw(s, u, o.x, o.y, dir);
}
export function attackCellsRaw(s: BattleState, u: Unit, x: number, y: number, dir: Dir): Pos[] {
  const mv = moveOf(s, u);
  return rangeCells(s.data, s.map, x, y, dir, mv.shape, mv.id, gimmicksOn(s) ? s.objects : undefined);
}

/** Stage-1 cells of the unit's move (what the object reactions of iterate, whatever the line of fire). */
export function moveCandidateCells(s: BattleState, u: Unit, x: number, y: number, dir: Dir): Pos[] {
  return candidateCells(s.data, s.map, x, y, dir, moveOf(s, u).shape);
}

/** Gimmick objects the unit's move can target from (x,y) facing `dir` (indexes into BattleState.objects). */
export function objectTargetsFrom(s: BattleState, u: Unit, x: number, y: number, dir: Dir): number[] {
  const o = attackOrigin(s, u, x, y, dir);
  return objectTargetsRaw(s, u, o.x, o.y, dir);
}
function objectTargetsRaw(s: BattleState, u: Unit, x: number, y: number, dir: Dir): number[] {
  if (!gimmicksOn(s)) return [];
  return targetableObjects(s, moveOf(s, u).type, moveCandidateCells(s, u, x, y, dir));
}

// Unit ids hit when `u` attacks from (x,y) facing dir: every unit on a covered cell (no first-only rule, no side test in the
// ROM's damage loop). Allies are skipped only when rules.friendlyFire is switched off (a modern option).
export function targetsFrom(s: BattleState, u: Unit, x: number, y: number, dir: Dir): number[] {
  const o = attackOrigin(s, u, x, y, dir);
  return targetsRaw(s, u, o.x, o.y, dir);
}
function targetsRaw(s: BattleState, u: Unit, x: number, y: number, dir: Dir): number[] {
  const hits: number[] = [];
  for (const c of attackCellsRaw(s, u, x, y, dir)) {
    const t = unitAt(s, c.x, c.y);
    if (!t || t.id === u.id) continue;
    if (t.side === u.side && !s.rules.friendlyFire) continue;
    hits.push(t.id);
  }
  return hits;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// DESIGN `aoe_mode` (levels rules, design choice not ROM). The ROM damage loop hits every unit on a covered cell for full damage ('all', the default).

/** The AoE mode in force for the unit's move: 'split' / 'random' only for a damaging design move under the levels rules, else 'all'. */
export function aoeModeOf(s: BattleState, u: Unit): AoeMode {
  const mv = moveOf(s, u);
  return s.rules.levels && mv.power > 0 && mv.aoeMode ? mv.aoeMode : 'all';
}

/** Split damage: one unit's computed damage shared between `n` units in the shape = ceil(damage / n), at least 1 while the hit does damage (0 stays 0: immune, miss). N = every unit the move targets in the shape
 * (targetsFrom: enemies, plus allies when rules.friendlyFire; counted before the accuracy rolls, so a unit that dodges still shares). */
export function splitDamage(damage: number, n: number): number {
  return damage > 0 && n > 1 ? Math.max(1, Math.ceil(damage / n)) : damage;
}

/** Waza effect 19 (0x13): Volt Switch. Its landing cell is not checked when the facing is chosen. */
const EFFECT_SWITCH = 19;

/** The landing cell of a charge move used from (x, y) facing `dir`: only for Waza movement 0; offset `land` (< 30) of the range table
 * Turned by the facing as a true half turn for facing 2 (0 (a, b), 1 (-b, a), 2 (-a, -b), 3 (b, -a), jump table), added to (x, y).
 * Null = the move has no landing cell or it is off the board (the ROM's 0x100). The unit's own cell never changes: only its sprite goes there
 *. */
export function chargeLanding(s: BattleState, u: Unit, x: number, y: number, dir: Dir): Pos | null {
  const mv = moveOf(s, u);
  if (mv.movement !== 0 || mv.land === undefined || mv.land >= 30 || mv.land >= s.data.range.offsets.length) return null;
  const o = s.data.range.offsets[mv.land];
  const d = dir === 0 ? [o.dx, o.dy] : dir === 1 ? [0 - o.dy, o.dx] : dir === 2 ? [0 - o.dx, 0 - o.dy] : [o.dy, 0 - o.dx];
  const lx = x + d[0], ly = y + d[1];
  if (lx < 0 || ly < 0 || lx >= s.map.w || ly >= s.map.h) return null;
  return { x: lx, y: ly };
}

/** Facing test of for charge moves: a move with Waza movement 0 and without effect 19 (Volt Switch) may face `dir` from (x, y) only
 * When its landing cell is one the unit could move to (mode 7, movement.ts chargeReaches): on the board, free of units, a cell it may
 * End on and within its move range around terrain. Other moves always pass. [C] */
export function chargeAllowed(s: BattleState, u: Unit, x: number, y: number, dir: Dir): boolean {
  const mv = moveOf(s, u);
  if (mv.movement !== 0 || needsNoTarget(s, u)) return true;
  if (moveHas(u, mv, EFFECT_SWITCH)) return true;
  const to = chargeLanding(s, u, x, y, dir);
  return !!to && chargeReaches(s, u, to, x, y);
}

/** What a Volt Switch (Waza movement 0 with effect 19) does when it is used facing `dir` (before the strikes): the landing cell is kept only
 * When the attacker passes the mode-2 reach test to it (switchReaches); a unit standing there (the first in unit order, scans slots
 * 0..20 [L: core's unit order = slot order]) becomes the partner when it passes the same test to the attacker's cell, else the landing is dropped.
 * The partner is moved after the strikes (battle.ts); the attacker's own cell never changes. null = not a Volt Switch. */
export function voltSwitch(s: BattleState, u: Unit, dir: Dir): { land: Pos | null; partner?: number } | null {
  const mv = moveOf(s, u);
  if (mv.movement !== 0 || !moveHas(u, mv, EFFECT_SWITCH)) return null;
  const to = chargeLanding(s, u, u.x, u.y, dir);
  if (!to || !switchReaches(s, u, to)) return { land: null };
  const x = unitAt(s, to.x, to.y);
  if (!x) return { land: to };
  if (s.units.some((o) => o.id !== u.id && o.id !== x.id && o.x === u.x && o.y === u.y)) return { land: null };   // [L] the partner lands on the attacker's cell: a unit already sharing it (an earlier switch) would make three on one cell (found by the fuzz harness once the base crit shifted the seeds, seed 424368)
  return switchReaches(s, x, { x: u.x, y: u.y }) ? { land: to, partner: x.id } : { land: null };
}

/** Waza effect 20 (0x14, Dragon Tail): the unit behind a pushed target swaps with it. Ability 4 pushes every damaged target. */
const EFFECT_SWAP_BEHIND = 20;
const ABILITY_THRUST = 4;

/** The push cell of a target the attacker's move has just damaged (called by the damage loop at when
 * The result is neither 1 nor 5, the damage is > 0 and the attacker is still in play) [C]. Only for Waza movement 2 or an attacker with
 * Ability 4; not for a target with unit flag +0xC bit 0. The target's reach set in driver mode 3 (mode 4 when the move has effect 20) is walked from
 * Its cell along the attack facing (the two camera tables / cancel out) for `land` cells (ability 4: land + 1 for a push move, else 1),
 * Stopping at the first cell off the board or not in the set. Returns null when it does not move. With effect 20 a unit standing on the push cell
 * (the first in unit order) must have flag +0xC bit 0 clear and the target's cell in its own mode-4 reach set,
 * Else null; it then gets the target's cell as its push cell (`swap`). */
export function pushCell(s: BattleState, att: Unit, t: Unit, dir: Dir): { to: Pos; swap?: number } | null {
  if (t.noStatusKill || hasPassive(s, t, 'anchor')) return null;   // levels passive Anchor: no knockback
  const mv = moveOf(s, att);
  const thrust = abilityOf(s.data, att) === ABILITY_THRUST;
  if (mv.movement !== 2 && !thrust) return null;
  const swapMove = moveHas(att, mv, EFFECT_SWAP_BEHIND);
  const set = reachSet(s, t, swapMove ? 4 : 3);
  const marked = (x: number, y: number): boolean => set.some((c) => c.x === x && c.y === y);
  const land = mv.land || 0;
  const n = thrust ? (mv.movement === 2 ? land + 1 : 1) : land;
  let x = t.x, y = t.y;
  for (let k = 0; k < n; k++) {
    const nx = x + DX[dir], ny = y + DY[dir];
    if (!inBounds(s, nx, ny) || !marked(nx, ny)) break;
    x = nx; y = ny;
  }
  if (x === t.x && y === t.y) return null;
  if (!swapMove) return { to: { x, y } };
  const o = unitAt(s, x, y);
  if (!o) return { to: { x, y } };
  if (o.noStatusKill || !reachSet(s, o, 4).some((c) => c.x === t.x && c.y === t.y)) return null;
  return { to: { x, y }, swap: o.id };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// DESIGN effect kinds `dash` and `push` (levels mode, design choice, not ROM). They are MoveFx entries of design moves (stages.ts fxOfRow).

/** The dash of the unit's move (levels rules only; not for ROM charge moves, which have their own landing cell, nor for a move without damage). */
export function dashSpec(s: BattleState, u: Unit): { cells: number; after: boolean } | null {
  if (!s.rules.levels) return null;
  const mv = moveOf(s, u), d = mv.fx && mv.fx.dash;
  if (u.trap && isTrapped(s, u)) return null;   // a held unit cannot dash
  if (u.roots && isRooted(s, u)) return null;   // a rooted unit cannot dash
  return d && mv.movement !== 0 && mv.power > 0 ? d : null;
}

/** The cells a dash from (x, y) along `dir` passes, in order, at most `n`: each must be on the board, free of other units and a cell the user may end on within its move range
 * (the charge test chargeReaches mode 7: units never block the path itself, here they stop it by choice). The walk stops before the first cell that fails. */
export function dashWalk(s: BattleState, u: Unit, x: number, y: number, dir: Dir, n: number): Pos[] {
  const out: Pos[] = [];
  let cx = x, cy = y;
  for (let k = 0; k < n; k++) {
    const nx = cx + DX[dir], ny = cy + DY[dir];
    if (!inBounds(s, nx, ny)) break;
    const o = unitAt(s, nx, ny);
    if (o && o.id !== u.id) break;
    if (!chargeReaches(s, u, { x: nx, y: ny }, x, y)) break;
    out.push({ x: nx, y: ny }); cx = nx; cy = ny;
  }
  return out;
}

/** Where the attack from (x, y) facing `dir` is actually made from: for a gap-closing dash (not afterHit) the first cell of the dash walk (0 = no advance) from which the shape holds an enemy or a targetable object,
 * (x, y) itself when it already does or when no step helps. Every planner (legal facings, AI, threat range, the step reducer) reads targets through this, so a facing is legal when the dash makes it so. */
export function attackOrigin(s: BattleState, u: Unit, x: number, y: number, dir: Dir): Pos {
  const d = dashSpec(s, u);
  if (!d || d.after) return { x, y };
  const hits = (cx: number, cy: number): boolean => hasEnemyIn(s, u, targetsRaw(s, u, cx, cy, dir)) || objectTargetsRaw(s, u, cx, cy, dir).length > 0;
  if (hits(x, y)) return { x, y };
  for (const c of dashWalk(s, u, x, y, dir, d.cells)) if (hits(c.x, c.y)) return c;
  return { x, y };
}

/** The hit-and-run retreat after an `afterHit` dash: as far as `cells` along the opposite of `dir` the walk allows (null = it cannot move). */
export function retreatCell(s: BattleState, u: Unit, dir: Dir): Pos | null {
  const d = dashSpec(s, u);
  if (!d || !d.after) return null;
  const w = dashWalk(s, u, u.x, u.y, ((dir + 2) & 3) as Dir, d.cells);
  return w.length ? w[w.length - 1] : null;
}

/** The axis a design push acts on: from the attacker to the target along the dominant axis (the attack facing on a tie), so rings and cones push radially. */
export function pushAxis(att: { x: number; y: number }, t: { x: number; y: number }, facing: Dir): Dir {
  const dx = t.x - att.x, dy = t.y - att.y;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 1 : 3;
  if (Math.abs(dy) > Math.abs(dx)) return dy > 0 ? 2 : 0;
  return facing;
}

/** A design `push` on target `t` (the unit has just been damaged): walk `cells` cells away from / toward the attacker, stopping before the first cell that is off the board, occupied by a unit (the attacker
 * Too, so a pull ends adjacent), already claimed by another push of this attack (`taken`), or not in the target's push reach set (driver mode 3: terrain, walls, the height step rules, the same set the ROM
 * Knockback uses). Anchor / flagged units (+0xC bit 0) do not move. A collision deals no damage. `moved` = cells actually travelled; `to` = the final cell (the target's own when it did not move). */
export function designPush(s: BattleState, att: Unit, t: Unit, facing: Dir, taken: Set<number> = new Set()): { to: Pos; moved: number } {
  const sp = moveOf(s, att).fx && moveOf(s, att).fx!.push;
  const from = { x: t.x, y: t.y };
  if (!sp || t.noStatusKill || hasPassive(s, t, 'anchor')) return { to: from, moved: 0 };
  const axis = pushAxis(att, t, facing), d = (sp.dir === 'away' ? axis : (axis + 2) & 3) as Dir;
  const set = reachSet(s, t, 3);
  let x = t.x, y = t.y, moved = 0;
  for (let k = 0; k < sp.cells; k++) {
    const nx = x + DX[d], ny = y + DY[d];
    if (!inBounds(s, nx, ny) || unitAt(s, nx, ny) || taken.has(ny * s.map.w + nx) || !set.some((c) => c.x === nx && c.y === ny)) break;
    x = nx; y = ny; moved++;
  }
  return { to: { x, y }, moved };
}

/** The facing test for a unit that may act (is the caller's): Splash / Teleport always; a charge move only when its
 * Landing cell is reachable (chargeAllowed); then the area test: an enemy, or a targetable gimmick object [L], in the move's area. */
export function facingAllowed(s: BattleState, u: Unit, dir: Dir): boolean {
  if (needsNoTarget(s, u)) return true;
  if (!chargeAllowed(s, u, u.x, u.y, dir)) return false;
  if (!(hasEnemyIn(s, u, targetsFrom(s, u, u.x, u.y, dir)) || hasAllyForSwap(s, u, targetsFrom(s, u, u.x, u.y, dir)) || objectTargetsFrom(s, u, u.x, u.y, dir).length > 0)) return false;
  return !decoyElsewhere(s, u, dir);
}

/** Decoy 0x64, (ROM_AUDIT 13): the facing is refused when ANOTHER facing's area holds an enemy Decoy (a unit of another army, not the +0xC unit) that this facing's
 * Area does not hold: the attacker has to aim at the Decoy. [G] the ROM adds a predicate whose meaning is not modelled (treated as true). */
function decoyElsewhere(s: BattleState, u: Unit, dir: Dir): boolean {
  const decoys = s.units.filter((v) => v.side !== u.side && v.hp > 0 && !v.noStatusKill && abilityOf(s.data, v) === 0x64 /* Decoy */);
  if (!decoys.length) return false;
  const here = targetsFrom(s, u, u.x, u.y, dir);
  for (let d = 0; d < 4; d++) {
    if (d === dir) continue;
    const there = targetsFrom(s, u, u.x, u.y, d as Dir);
    if (decoys.some((v) => there.includes(v.id) && !here.includes(v.id))) return true;
  }
  return false;
}

/** True when `dir` may be chosen: the area holds an enemy (ROM: a unit of another army that is still in play). */
export function hasEnemyIn(s: BattleState, u: Unit, ids: number[]): boolean {
  for (const id of ids) { const t = s.units.find((v) => v.id === id); if (t && t.side !== u.side) return true; }
  return false;
}

/** DESIGN swap_places (reposition.ts): a swap move may be aimed at a facing that holds an ally (and no enemy). */
export function hasAllyForSwap(s: BattleState, u: Unit, ids: number[]): boolean {
  const mv = moveOf(s, u);
  if (!s.rules.levels || !mv.fx || !mv.fx.swap) return false;
  return ids.some((id) => { const t = s.units.find((v) => v.id === id); return !!t && t.side === u.side && t.id !== u.id && t.hp > 0; });
}

/** Moves that need no target (Splash, Teleport): ROM. */
/** Type B two-turn moves (`charge`) may START the charge with nobody in the shape (user 2026-12-05, TWO_TURN_MOVES Q2 A): the beam is aimed when it is released. Type A (`away`) needs its target. */
export const chargeCommitsEmpty = (s: BattleState, u: Unit): boolean => s.rules.levels && !u.charging && !!moveOf(s, u).fx?.charge;
export function needsNoTarget(s: BattleState, u: Unit): boolean { const mv = moveOf(s, u); return moveNeedsNoTarget(s, mv) || (s.rules.levels && !!mv.fx && !!mv.fx.proxy) || (s.rules.levels && !!mv.fx && !!mv.fx.pursuit) || (s.rules.levels && !!mv.fx && !!mv.fx.linger && mv.fx.linger.effect === 'curse' && s.data.species[u.species].types.indexOf(13) < 0); }   // 13 = Ghost (lingering.ts isGhost; not imported here: import cycle)   // Curse (9.57): a non-Ghost user aims at nothing
/** The same rule for a move id's definition (UI: a self / guard move such as Substitute has nothing to aim). */
export function moveNeedsNoTarget(s: { data: GameData }, mv: MoveDef): boolean {
  return s.data.range.alwaysAllowedMoves.indexOf(mv.id) >= 0 || (mv.stageEffect !== undefined && (mv.stageList ?? [mv.stageEffect]).every((e) => e.target === 'user') && !mv.fx)   // a self stat move needs no target
    || (mv.power === 0 && !!mv.fx && fxUserOnly(mv.fx) && !mv.fx.ailments && !mv.fx.ohko && !mv.fx.trap && (!mv.stageEffect || (mv.stageList ?? [mv.stageEffect]).every((e) => e.target === 'user')))   // DESIGN wave 1 (fxmore.ts): self ops, cure, party heal, Perish Song act without a target
    || (mv.power === 0 && (isGuardFx(mv.fx) || hasCellFx(mv.fx)) && !mv.fx!.ailments && !mv.fx!.ohko && !mv.fx!.trap && (!mv.stageEffect || mv.stageEffect.target === 'user'))   // a guard move acts on the user / its side only
    || (mv.power === 0 && !!mv.fx && (!!mv.fx.heal || !!mv.fx.zone) && !mv.fx.ailments && !mv.fx.ohko && !mv.fx.trap && (!mv.stageEffect || mv.stageEffect.target === 'user'));   // 9.26: a healing move acts on the user only; a weather zone move acts on the whole field
}

// Attack options from the unit's current position: one per facing whose area holds an enemy.
export function attackTargets(s: BattleState, unitId: number): AttackOption[] {
  const u = s.units.find((v) => v.id === unitId);
  if (!u) return [];
  if (needsNoTarget(s, u)) return [{ dir: u.dir, cells: [], targets: [], enemies: [], objects: [] }];
  if (u.charging && moveOf(s, u).id !== u.charging.move) return [];   // DESIGN `charge`: the unit is locked to the charged move (fxstate.ts)
  const out: AttackOption[] = [];
  for (let d = 0; d < 4; d++) {
    const dir = d as Dir;
    if (!chargeAllowed(s, u, u.x, u.y, dir)) continue;
    const targets = targetsFrom(s, u, u.x, u.y, dir);
    const enemies = targets.filter((id) => { const t = s.units.find((v) => v.id === id); return !!t && t.side !== u.side; });
    const objects = objectTargetsFrom(s, u, u.x, u.y, dir);
    if (enemies.length > 0 || objects.length > 0 || u.charging || chargeCommitsEmpty(s, u) || hasAllyForSwap(s, u, targets)) out.push({ dir, cells: attackCells(s, u, u.x, u.y, dir), targets, enemies, objects });
  }
  return out;
}

/** Threat range of a unit as if it were its turn on the CURRENT board (lab aid, not in the ROM): the cells it can walk to (the player's own reach search,
 * Origin excluded) and the cells ANY of its moves can hit from any of those cells or its own (union over the four facings, charge rule applied).
 * Levels runs (design choice, not ROM): a unit has up to 4 moves (Unit.moves), so the union runs over every usable slot, each evaluated with the SAME attackCells /
 * ChargeAllowed the attack code uses (withMoveId); moves locked by Taunt / Disable / ... are skipped. Before this, only the active move was read, so a unit whose
 * Slot 0 was a self / status move, or whose reach came from another slot, showed no red range. ROM rules: one move per unit, the union has a single member. */
export function threatRange(s: BattleState, unitId: number): { move: Pos[]; attack: Pos[] } {
  const u = s.units.find((v) => v.id === unitId);
  if (!u) return { move: [], attack: [] };
  const from = reachableCells(s, unitId);
  const seen = new Set<number>(), attack: Pos[] = [];
  const cells = from.some((r) => r.x === u.x && r.y === u.y) ? from : [{ x: u.x, y: u.y, cost: 0 }, ...from];
  const ids: (number | undefined)[] = s.rules.levels && u.moves ? [...u.moves.filter((m): m is number => m !== null && !moveLockReason(s, u, m)), ...(struggleSlot(s, u) !== undefined ? [s.data.struggleId as number] : [])] : [undefined];
  for (const id of ids) {
    const scan = () => {
      if (needsNoTarget(s, u)) return;
      const stay = !!(id !== undefined && s.data.moves[id]?.fx?.unmovedOnly);   // DESIGN Focus Punch: reach from the unit's own cell only
      for (const c of cells) {
        if (stay && (c.x !== u.x || c.y !== u.y)) continue;
        for (let d = 0; d < 4; d++) {
          if (!chargeAllowed(s, u, c.x, c.y, d as Dir)) continue;
          for (const p of attackCells(s, u, c.x, c.y, d as Dir)) { const k = p.y * s.map.w + p.x; if (!seen.has(k)) { seen.add(k); attack.push({ x: p.x, y: p.y }); } }
        }
      }
    };
    if (id === undefined) scan(); else withMoveId(u, id, scan);
  }
  return { move: from.filter((r) => r.x !== u.x || r.y !== u.y).map((r) => ({ x: r.x, y: r.y })), attack };
}
