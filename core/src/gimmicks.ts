import type { BattleEvent, BattleState, Cell, GameData, GimmickPlacement, GimmickType, GObject, MapDef, MoveDef, Pos, Setup, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { HEIGHT_UNIT, inBounds, unitAt } from './grid.ts';
import { canEnd, flies, passClass, TYPE } from './movement.ts';
import { typeCode, objectDamage } from './damage.ts';
import { skillsOn, hasSkillEffect, SE } from './skills.ts';
import { abilityOf, AB, itemOf } from './abilities.ts';
import { objectInflict } from './status.ts';
import { unitStrength } from './stats.ts';

// Gimmick objects (trees, logs, rocks, pillars of fire, lifts, warps, flood gates ...): runtime state and rules.
// Behaviour follows the original game.
//
// State the object list on BattleState.objects (the game's 96-slot instance pool) and the per-cell fields Cell.g / Cell.o / Cell.i / Cell.l
// The movement and attack code already read; they are rewritten here whenever an object changes (copy-on-write, the base map is never mutated)
// Attack hitObjects: kind 7 destroy, kind 8 gimmick, kind 1 roll; targetable
// Landing landingOf / onLanded (and the handlers it calls)
// Gates toggleFloodGate (+ helpers), the unit sweep 
// Load initGimmicks: spawn order, footprint, per-battle exclusion
//
// Confidence: [C] confirmed in code, [L] likely, [G] guess. Randomness: every draw goes through randInt(rng, n) on the battle stream, in the order documented at each use.

/** Gimmick.dat type ids the rules name explicitly (rule constants: immediates in the game's code, not table data).
 *  Naming: a type that has a ROM-only name is `GIMMICK_<id>` (decimal id); generic descriptive keys keep their words. */
export const GT = {
  PILLAR_A: 25, PILLAR_B: 26,                 // gimmick (compares the type with 0x19 / 0x1a)
  GIMMICK_32: 32, GIMMICK_33: 33, GIMMICK_34: 34, GIMMICK_35: 35,   //  (0x20 / 0x22)
  GIMMICK_68: 68, GRASS: 49, GRASS_Y: 117, GRASS_L: 118, GRASS_B: 119, GRASS_G: 120,   // landing: 0x44, 0x31, 0x75..0x78
  LIFT: 73, GIMMICK_74: 74, GIMMICK_79: 79, GIMMICK_80: 80, GIMMICK_81: 81, CUBE: 84,          // 0x49, 0x4a, 0x4f..0x51, 0x54
  LOG: 24, POKEMARI_BALL: 87, BALL_DROPPER: 88, GIMMICK_89: 89, BOX_MAP: 13, BOX_DROP: 14, GIMMICK_54: 54,   // KO drop (0x0E), its excluded cells; (0x0D)
  GIMMICK_41: 41, GIMMICK_91: 91, GIMMICK_92: 92,
  HOLE_A: 9, HOLE_B: 10, GIMMICK_47: 47, ROULETTE: 108,   // kind-4 step-on; gold (0x6C)
  TRAP: 22, FENCE_SWITCH: 86, SLOT_90: 90,     // trap handler (0x16 / 0x56), slot release (0x16 / 0x56 / 0x5A) // gimmick 41 tick (0x29 in the tick); gimmick 92 handler (0x5B / 0x5C)
  FIREBALL_95: 95, FIREBALL_98: 98, CAMERA: 113, SLOT_82: 82,   // step-on kind 2: 0x62, 0x5F in; area kind 0: 0x71; arrival slot release = {0x52, 0x16}
  VOLCANO: 27, GIMMICK_51: 51, VINE: 44, GIMMICK_75: 75, GIMMICK_56: 56, GIMMICK_70: 70, FIREBALL_SPAWNER: 94, STATUE: 96, NODE_FIRST: 100, NODE_LAST: 105, GIMMICK_131: 131,   // tick (4.9)
  GIMMICK_112: 112,                             // kind-0 step-on (0x70); anchor search compares type 0x70
  GIMMICK_48: 48, CRANE: 116, BANNER: 1,  // messages: picks 0x82 for 0x30; the Camera catch names its w18_d 116; the banner announcer names type 1
  SCREEN_A: 66, SCREEN_B: 67, SCREEN_C: 110,  // Screen handler (0x42 / 0x43, 0x6E) // roll handler (0x57) and the Log test of the path builder / (0x18)
} as const;

/** Action kinds (Gimmick.dat tagC / tagD): the jump table of (attack) and (step on). Kind 1 is a roll when attacked and an
 * Gimmick / area object when stepped on. */
export const KIND = { STEP_BY_TYPE: 0, ROLL: 1, SHOCK: 1, BELL: 2, STATUS: 2, HEAL: 3, PICKUP: 4, DESTROY: 7, PILLAR: 8, SCREEN: 9, SWITCH: 10 } as const;

/** The gimmick types that sends to (0x28, 0x79..0x7B, 0x80). */
const ELECTRIC_SWITCHES = [40, 121, 122, 123, 128];

/** Trigger classes asked by the battle code: 0 a unit ends its move on the cell, 1 the cell is hit by an attack, 4 inside the area. */
export const CLASS = { STEP: 0, ATTACKED: 1, AREA: 4 } as const;

const NO_PROP = 100;
const TERRAIN_FIRE = 1;       // gimmick relit
const TERRAIN_PLAIN = 27;     //  value written by the pillar and the gates ("plain ground")
const TERRAIN_WATER = 2;
const TERRAIN_HIDDEN = 23, TERRAIN_HIDDEN_POISON = 24, TERRAIN_POISON = 7;   // kingdom 7's hidden rooms
const TERRAIN_VOID = 26;      // void / map border: ends a Pokemari Ball's path

// ---------------------------------------------------------------------------------------------------------------------
// Tables

export function typeOf(data: GameData, o: GObject): GimmickType | undefined {
  return data.gimmicks ? data.gimmicks.types[o.type] : undefined;
}

/** Which of the type's two trigger slots answers trigger class `cls` (0 = slot A, 1 = slot B, -1 = none). */
export function respondsTo(t: GimmickType, cls: number): number {
  if (t.armyA === cls) return 0;
  if (t.armyB === cls) return 1;
  return -1;
}

/** The action kind of a trigger slot. */
export function actionKind(t: GimmickType, slot: number): number {
  return slot === 0 ? t.tagC : t.tagD;
}

const rotate = (dx: number, dy: number, facing: number): Pos => {
  // The attack-shape transform: 0 (a,b), 1 (-b,a), 2 (a,-b), 3 (b,-a)
  switch (facing & 3) {
    case 0: return { x: dx, y: dy };
    case 1: return { x: 0 - dy, y: dx };
    case 2: return { x: dx, y: 0 - dy };
    default: return { x: dy, y: 0 - dx };
  }
};

/** Cells of a GimmickRange mask around (x, y) for a facing (-1 = none, treated as 0), on the board, in table order. */
export function maskCells(data: GameData, w: number, h: number, mask: number, x: number, y: number, facing: number): number[] {
  const out: number[] = [];
  const f = facing < 0 ? 0 : facing;
  for (let k = 0; k < data.range.offsets.length && k < 30; k++) {
    if (!((mask >>> k) & 1)) continue;
    const r = rotate(data.range.offsets[k].dx, data.range.offsets[k].dy, f);
    const cx = x + r.x, cy = y + r.y;
    if (cx >= 0 && cy >= 0 && cx < w && cy < h) out.push(cy * w + cx);
  }
  return out;
}

/** The cells an object occupies (blocking footprint): its own cell and, when Gimmick.dat has a footprint index, the cells of that GimmickRange mask rotated by the
 * Facing (..0x0212A7xx: only when the index is non-zero). NOT the activation area (maskCells of `area`). */
export function footprintOf(data: GameData, w: number, h: number, t: GimmickType, x: number, y: number, facing: number): number[] {
  const g = data.gimmicks as NonNullable<GameData['gimmicks']>;
  const out = [y * w + x];
  if (t.footprint !== 0) for (const c of maskCells(data, w, h, g.ranges[t.footprint] === undefined ? 0 : g.ranges[t.footprint], x, y, facing)) if (out.indexOf(c) < 0) out.push(c);
  return out;
}

/** Height (1/100 unit) the object adds to the centre and the edge midpoints of its cells, only for the 10 lift props and only while the lift flag is set. */
export function liftHeight(data: GameData, o: GObject): number {
  const g = data.gimmicks;
  if (!g || !o.alive || !o.lift) return 0;
  const t = g.types[o.type];
  if (!t || g.liftProps.indexOf(t.objA) < 0) return 0;
  return (g.propLift[t.objA] || 0) * HEIGHT_UNIT;
}

// ---------------------------------------------------------------------------------------------------------------------
// Per-cell derived state (copy-on-write)

/** The state's objects are live (Rules.gimmicks not false and the list was built). */
export function gimmicksOn(s: BattleState): boolean {
  return s.objects !== undefined && s.rules.gimmicks !== false && !!s.data.gimmicks;
}

/** The live object registered on a cell (its Cell.i), or undefined. */
export function objectAt(s: BattleState, x: number, y: number): GObject | undefined {
  if (!s.objects || !inBounds(s, x, y)) return undefined;
  const i = s.map.cells[y * s.map.w + x].i;
  if (i === undefined) return undefined;
  const o = s.objects[i];
  return o && o.alive ? o : undefined;
}

/** Replace a cell with a patched copy; a key set to undefined is removed. The cell objects of a shared map are never mutated: cloneState (battle.ts) gives each state
 * Its own `cells` array, so this is safe on any working copy. */
function patchCell(s: BattleState, idx: number, patch: Partial<Record<keyof Cell, number | number[] | undefined>>): void {
  const c = { ...s.map.cells[idx] } as Record<string, unknown>;
  for (const k of Object.keys(patch)) {
    const v = (patch as Record<string, unknown>)[k];
    if (v === undefined) delete c[k]; else c[k] = v;
  }
  s.map.cells[idx] = c as unknown as Cell;
}

/** Make the lift contribution of the cell equal `want` (1/100 unit): shifts the centre and all four edge midpoints (grid.ts edgeHeight), remembering it in Cell.l. */
function setCellLift(s: BattleState, idx: number, want: number): void {
  const c = s.map.cells[idx];
  const have = c.l || 0;
  if (have === want) return;
  const d = want - have;
  patchCell(s, idx, { h: c.h + d, e: c.e ? c.e.map((v) => v + d) : undefined, l: want === 0 ? undefined : want });
}

/** The cell's registered object takes its cells' fields: pass class, gimmick id, instance index and lift. */
function registerCell(s: BattleState, idx: number, objIdx: number): void {
  const o = (s.objects as GObject[])[objIdx];
  const t = (s.data.gimmicks as NonNullable<GameData['gimmicks']>).types[o.type];
  patchCell(s, idx, { g: t.passClass, o: o.type, i: objIdx });
  setCellLift(s, idx, liftHeight(s.data, o));
}

/** Recompute the lift of every cell of an object (after its lift flag changed). */
function refreshLift(s: BattleState, objIdx: number): void {
  const o = (s.objects as GObject[])[objIdx];
  for (const idx of o.foot) if (s.map.cells[idx].i === objIdx) setCellLift(s, idx, liftHeight(s.data, o));
}

/** (instance reset + cell release): the object disappears; its cells lose the registration and the lift. The pass class is NOT touched here
 * (the destroy handler writes class 0 on the hit cell). */
function releaseObject(s: BattleState, objIdx: number): void {
  const o = (s.objects as GObject[])[objIdx];
  o.alive = false;
  for (const idx of o.foot) {
    if (s.map.cells[idx].i !== objIdx) continue;
    setCellLift(s, idx, 0);
    patchCell(s, idx, { i: undefined, o: undefined });
  }
}

const cellOf = (s: BattleState, idx: number): Pos => ({ x: idx % s.map.w, y: Math.floor(idx / s.map.w) });

type MsgVars = { unit?: number; objType?: number; item?: number; gold?: number; army?: number; number?: number };
/** The battle message with its variables (I). With `record`: the first-time gate of the call site,
 * Skips the message when the record is set, else the message is shown and sets it (BattleState.seen; the versus default `d` is not modelled). */
function message(s: BattleState, emit: (e: BattleEvent) => void, id: number, vars: MsgVars = {}, record?: number): void {
  if (record !== undefined) {
    if (s.seen?.includes(record)) return;
    (s.seen || (s.seen = [])).push(record);
  }
  emit({ type: 'message', id, ...vars, ...(record !== undefined ? { record } : {}) });
}

// ---------------------------------------------------------------------------------------------------------------------
// Load

/** Random object removal of a scenario: the draws are made in order on the battle stream, one randInt(n) each. */
export function drawExclusions(data: GameData, key: number, rng: Rng): Pos[] {
  const e = data.gimmicks && data.gimmicks.exclusions ? data.gimmicks.exclusions[String(key)] : undefined;
  const out: Pos[] = [];
  if (!e) return out;
  for (const c of e.fixed || []) out.push({ x: c.x, y: c.y });
  for (let p = 0; p < e.draws.length; p++) {
    const k = randInt(rng, e.draws[p]);
    for (const c of e.outcomes[p][k] || []) out.push({ x: c.x, y: c.y });
  }
  return out;
}

/** Build the object list from the map's placements in file order. A placement whose record cell is in `removed` is skipped (bit table test). */
export function buildObjects(data: GameData, map: MapDef, removed: Pos[] = [], noTreasure = false): GObject[] {
  const g = data.gimmicks;
  const out: GObject[] = [];
  if (!g || !map.objects) return out;
  const skip = new Set(removed.map((p) => p.y * map.w + p.x));
  for (const p of map.objects) {
    const t = g.types[p.type];
    if (!t || skip.has(p.y * map.w + p.x)) continue;
    if (noTreasure && p.type === GT.BOX_MAP) continue;   //: event flag 0x2C set -> type-13 records are not placed (Setup.noTreasure)
    out.push({
      type: p.type, x: p.x, y: p.y, facing: p.facing, mode: p.mode, cells: p.cells.map((c) => ({ x: c.x, y: c.y })), params: p.params.slice(),
      state: t.initState, lift: t.liftInit !== 0, alive: true, foot: footprintOf(data, map.w, map.h, t, p.x, p.y, p.facing),
    });
  }
  return out;
}

/** Called by newBattle: builds the objects and rewrites the cells they stand on. Does nothing without GameData.gimmicks / MapDef.objects or with Rules.gimmicks === false.
 * `rng` is only used for a scenario exclusion key (Setup.objectExclusion as a number). */
export function initGimmicks(s: BattleState, setup: Setup, rng: Rng): void {
  if (s.rules.gimmicks === false || !s.data.gimmicks || !s.map.objects) return;
  let removed: Pos[] = [];
  const ex = setup.objectExclusion;
  if (typeof ex === 'number') removed = drawExclusions(s.data, ex, rng);
  else if (ex) removed = ex;
  // Own copy of the map (the setup's map is shared with the caller); drop the exporter's static object marks and their baked lift, then register the live objects
  s.map = { ...s.map, cells: s.map.cells.map((c) => ({ ...c })) };
  for (let i = 0; i < s.map.cells.length; i++) {
    const c = s.map.cells[i];
    if (c.o === undefined && c.i === undefined && !c.l) continue;
    setCellLift(s, i, 0);
    patchCell(s, i, { g: undefined, o: undefined, i: undefined });
  }
  s.objects = buildObjects(s.data, s.map, removed, !!setup.noTreasure);
  for (let oi = 0; oi < s.objects.length; oi++) for (const idx of s.objects[oi].foot) registerCell(s, idx, oi);
  // The creator per record, in spawn order after the exclusion draws: the counter (may draw), then the item choice (may draw)
  for (const o of s.objects) { o.handle = initialCounter(s.data.gimmicks.types[o.type], o.type, rng); spawnItem(s, o, rng); }
  // Scenario overrides: applied to the object registered on the cell, after all objects exist
  for (const ov of setup.objectOverrides || []) {
    if (!inBounds(s, ov.x, ov.y)) continue;
    const oi = s.map.cells[ov.y * s.map.w + ov.x].i;
    if (oi === undefined) continue;
    if (ov.kind === 'state') s.objects[oi].state = ov.value;
    else setObjectLift(s, oi, ov.value !== 0);
  }
}

/** The creator's counter rule (pool +0 bits 21..25), the only RNG of the object load besides the exclusions. Only types with a slot
 * For trigger class 2 (driven by the turn tick: armyA or armyB == 2) count: Pillars of Fire 25 / 26 -> 2 + rand(5); 44, 75, 84, 88, 98, 113 -> 1; Volcano 27 and
 * The gimmick 41 -> 3; gimmick 70 -> 0; gimmick 108 -> 2; any other (Hot Spring, gimmick 65, Oasis, gimmick 51, the warps, Statue, the nodes, Camera,
 * 63, 94 ...) -> 1 + rand(4). Without class 2: types 43 and 89 -> 1, the rest 0x1F (none). [C code; that the battle RNG is not reseeded after the load is L: no
 * Observed in play on a map with such objects.] */
function initialCounter(t: GimmickType, type: number, rng: Rng): number {
  if (t.armyA !== 2 && t.armyB !== 2) return type === 89 || type === 43 ? 1 : HANDLE_NONE;
  if (type === GT.PILLAR_A || type === GT.PILLAR_B) return 2 + randInt(rng, 5);
  if ([44, 75, 113, 84, 88, 98].indexOf(type) >= 0) return 1;
  if (type === 27 || type === GT.GIMMICK_41) return 3;
  if (type === 70) return 0;
  if (type === 108) return 2;
  return 1 + randInt(rng, 4);
}

/** The end of the creator, with the battle ctx global set (it is stored before the map
 * Spawn): a type whose action kind of slot A or B is 4 (tagC / tagD: Holes, Treasure Boxes, gimmick 47, Tree, gimmick,
 * Rock, Ice, Icicle...) or the gimmick 108 gets its item from -> chooseItem (byte:= 0). Any other keeps item 0x86 and byte =
 * InitByte. RNG: chooseItem's draws. */
function spawnItem(s: BattleState, o: GObject, rng: Rng): void {
  const t = s.data.gimmicks!.types[o.type];
  if (t.tagC === KIND.PICKUP || t.tagD === KIND.PICKUP || o.type === GT.ROULETTE) chooseItem(s, o, rng);
}

/** CloneState helper: own cells array (cell objects are replaced, never mutated) and copied objects (arrays inside are immutable after build). */
export function cloneGimmickState(s: BattleState): { map: MapDef; objects?: GObject[] } {
  if (!s.objects) return { map: s.map };
  return { map: { ...s.map, cells: s.map.cells.slice() }, objects: s.objects.map((o) => ({ ...o })) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Attack side

/** Is the effectiveness of a move type against the object's elemA "super effective"? (code 3 or 4) */
function superEffective(data: GameData, moveType: number, elem: number): boolean {
  if (elem >= data.typeChart.n) return false;
  const code = typeCode(data, moveType, [elem]);
  return code === 3 || code === 4;
}

/** (minus the "attacker is valid" test): may an attacker with a move of `moveType` target this object? Instance present, lift flag set, answers the
 * Attack trigger; kind 8 (gimmick) additionally needs a super effective move and state 0; kind 7 always. */
export function isTargetable(s: BattleState, o: GObject, moveType: number): boolean {
  const t = typeOf(s.data, o);
  if (!t || !o.alive || !o.lift) return false;
  const slot = respondsTo(t, CLASS.ATTACKED);
  if (slot < 0) return false;
  const kind = actionKind(t, slot);
  if (kind !== KIND.DESTROY && kind !== KIND.PILLAR) return true;
  if (kind === KIND.DESTROY) return true;
  return superEffective(s.data, moveType, t.elemA) && o.state === 0;
}

/** Objects an attack can target among the stage-1 cells of the move (cells with no unit on them whose registered object is targetable). Object indexes. */
export function targetableObjects(s: BattleState, moveType: number, cells: Pos[]): number[] {
  const out: number[] = [];
  if (!gimmicksOn(s)) return out;
  for (const c of cells) {
    if (unitAt(s, c.x, c.y)) continue;
    const i = s.map.cells[c.y * s.map.w + c.x].i;
    if (i === undefined) continue;
    const o = (s.objects as GObject[])[i];
    if (o && isTargetable(s, o, moveType) && out.indexOf(i) < 0) out.push(i);
  }
  return out;
}

/** `dir` = the attack facing (0 N, 1 E, 2 S, 3 W; the game's battle field read by), `cells` = the move's stage-1 candidate list (the roll handlers read both). */
export interface HitCtx { attacker: Unit; move: MoveDef; rng: Rng; emit: (e: BattleEvent) => void; dir?: number; cells?: Pos[] }

/** Objects of kinds without a handler (0, 4, 5, 6 do nothing in the game's table): the call is reported here so a host can react. Default: nothing happens [G]. */
export type UnhandledHit = (s: BattleState, objIdx: number, kind: number, cell: Pos, ctx: HitCtx) => void;

/** Second loop: for every stage-1 cell of the attack (in table order) whose registered object answers the attack trigger, run its action kind.
 * Kind 7 (Tree, gimmick, Rock, Ice, Icicle), kind 8 (gimmick), kind 1 (roll), kind 2 (gimmick), kind 3 (area heal,
 *) and kind 9 (Screen) are implemented;
 * The others call `unhandled`.
 * The cell's object is read at each cell, so an object a roll moved onto a later cell of the list reacts again (as the game's loop does). This runs BEFORE the damage
 * Loop and the line-of-fire filter: the cells are the candidate list, not the marks. */
export function hitObjects(s: BattleState, ctx: HitCtx, cells: Pos[], unhandled?: UnhandledHit): void {
  if (!gimmicksOn(s)) return;
  const objs = s.objects as GObject[];
  for (const c of cells) {
    const idx = c.y * s.map.w + c.x;
    const oi = s.map.cells[idx].i;
    if (oi === undefined) continue;
    const o = objs[oi];
    if (!o || !o.alive) continue;
    const t = s.data.gimmicks!.types[o.type];
    const slot = respondsTo(t, CLASS.ATTACKED);
    if (slot < 0) continue;
    const kind = actionKind(t, slot);
    if (kind === KIND.DESTROY || kind === KIND.PILLAR) destroyHandler(s, oi, idx, kind === KIND.PILLAR, ctx);
    else if (kind === KIND.ROLL) rollHandler(s, oi, { ...ctx, cells: ctx.cells || cells });
    else if (kind === KIND.SCREEN) screenHandler(s, oi, ctx);
    else if (kind === KIND.BELL) bellHandler(s, oi, ctx);
    else if (kind === KIND.HEAL) areaHealHandler(s, oi, ctx);
    else if (unhandled) unhandled(s, oi, kind, c, ctx);
  }
}

/** . The debris effect is presentation. A non-Pillar object with a prop gives its item to the attacker (ctx+0x68AC) on rand(4) != 0
 * (no draw when the attacker is KO-flagged): the prop is detached first, then a message, then (giveTreasure: the item the
 * Creator chose at spawn, or gold), then the instance is reset. */
function destroyHandler(s: BattleState, oi: number, cellIdx: number, isPillarKind: boolean, ctx: HitCtx): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  if (isPillarKind) {
    // Super effective against elemA (the attacker's move type) and state 0, else nothing happens
    if (!superEffective(s.data, ctx.move.type, t.elemA)) return;
    if (o.state !== 0) return;
  }
  const isPillar = o.type === GT.PILLAR_A || o.type === GT.PILLAR_B;
  const cell = cellOf(s, cellIdx);
  let item = false;
  if (t.objA === NO_PROP) {
    releaseObject(s, oi);                                   // 
  } else if (!isPillar) {
    // Unless the attacker is KO-flagged (the core's attacker is alive while its strike is resolved) rand(4), and on 1..3 the
    // Item is given after the message (keeps the instance); on 0 the instance is reset at once
    item = s.units.indexOf(ctx.attacker) >= 0 && randInt(ctx.rng, 4) !== 0;
    if (!item) releaseObject(s, oi);
  }
  patchCell(s, cellIdx, { g: 0 });                           //: pass class:= 0 on the hit cell
  if (isPillar) {
    // Terrain:= 27, state:= 1 (prop B, burnt); the sound 3 + rand(3) is skipped (no state effect, so no RNG draw here [G])
    patchCell(s, cellIdx, { t: TERRAIN_PLAIN });
    o.state = 1;
    ctx.emit({ type: 'terrainChanged', cells: [{ ...cell, terrain: TERRAIN_PLAIN, passClass: 0 }], reason: 'burnt' });
    ctx.emit({ type: 'objectChanged', object: oi, objType: o.type, cell, state: o.state, lift: o.lift, reason: 'burnt' });
    message(s, ctx.emit, 0x63, { objType: o.type });         //  object-removed notice, every time
  } else {
    ctx.emit({ type: 'objectDestroyed', object: oi, objType: o.type, cell, item });
    message(s, ctx.emit, 0x63, { objType: o.type });         // before the item
    if (item) { giveTreasure(s, oi, ctx.attacker, ctx.rng, ctx.emit); releaseObject(s, oi); }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Rolling objects (kind 1: Log, Boulder, Pokemari Ball) [C]

/** Item boxes (the map Treasure Boxes 12 / 13 and the KO drop box 14): a roller breaks at them. */
const ITEM_BOXES = new Set<number>([12, GT.BOX_MAP, GT.BOX_DROP]);
const STEP: Pos[] = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];   //  stack table: ahead, right, behind, left (facing North)

/** Where `b` lies seen from `a` in the frame of the attack facing: 0 ahead, 1 right, 2 behind, 3 left; `diag` = ahead and also to a side.
 * (The facing is turned by = (f + 2) % 4 for 1 / 3, i.e. the inverse of the rotation, before the delta is rotated.) */
export function relativeSide(ax: number, ay: number, bx: number, by: number, facing: number): { rel: number; diag: boolean } {
  const f = facing & 3;
  const r = rotate(bx - ax, by - ay, f === 1 || f === 3 ? (f + 2) & 3 : f);
  if (r.y < 0) return { rel: 0, diag: r.x !== 0 };
  if (r.y > 0) return { rel: 2, diag: false };
  return { rel: r.x > 0 ? 1 : 3, diag: false };
}

/** The Log's roll distance for a move range shape id and the relative side (table; 0 -> 1), capped at 4 by the caller. */
export function rollDistance(data: GameData, shape: number, rel: number, diag: boolean): number {
  const t = data.gimmicks && data.gimmicks.rollTable;
  const row = t ? t[shape] : undefined;
  const v = row ? (rel === 0 && diag ? row[4] : row[rel]) || 0 : 0;
  return Math.min(4, v === 0 ? 1 : v);
}

/** The instance byte (pool +4 bits 0..7): the creator's initByte until a handler writes it. */
const byteOf = (o: GObject, t: GimmickType): number => (o.byte === undefined ? t.initByte : o.byte);
const unitOn = (s: BattleState, idx: number): Unit | undefined => unitAt(s, idx % s.map.w, Math.floor(idx / s.map.w));

/** The object attacks the unit on a cell (move 0x8F; damage.ts objectDamage). A unit brought to 0 HP is defeated at once. */
/** Returns the hit's result code (unit +0x78 bits 10..12: 1 = no effect, 5 = missed), -1 when no unit stands there. */
function objectAttack(s: BattleState, oi: number, idx: number, ctx: { rng: Rng; emit: (e: BattleEvent) => void }, kills?: Unit[]): number {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  const u = unitOn(s, idx);
  if (!u) return -1;
  const evade = skillsOn(s) && hasSkillEffect(s, u, SE.EVADE);
  const r = objectDamage(s.data, s.units, u, t.elemA, byteOf(o, t), ctx.rng, evade);
  u.hp -= r.damage;
  ctx.emit({ type: 'objectHit', object: oi, objType: o.type, target: u.id, damage: r.damage, hit: r.hit, effectiveness: r.effectiveness });
  if (u.hp <= 0) {
    // [L] the KO is applied right after the object's attack (the executor's own KO step); no ability of the attacking unit fires for it
    s.units = s.units.filter((x) => x.id !== u.id);
    ctx.emit({ type: 'ko', unit: u.id });
    if (kills) kills.push(u); else koDrop(s, undefined, u, ctx.rng, ctx.emit);
  }
  return r.code;
}

/** One run of the attack executor for an object (the attacker index is 0x15, no unit): the hits in cell order,
 * Then its post-attack loop drops boxes for the defeated units in unit index order (koDrop with no killer). */
function objectStrike(s: BattleState, oi: number, cells: number[], ctx: { rng: Rng; emit: (e: BattleEvent) => void }, skip?: (idx: number) => boolean): void {
  const kills: Unit[] = [];
  for (const idx of cells) if (!skip || !skip(idx)) objectAttack(s, oi, idx, ctx, kills);
  for (const v of kills.sort((a, b) => a.id - b.id)) koDrop(s, undefined, v, ctx.rng, ctx.emit);
}

/** Move an object to another cell: the old cell gets pass class 3 on water terrain, else 0, and loses the registration; the object is
 * Registered on `dest` with pass class 1. (Only single-cell objects roll.) */
function moveObject(s: BattleState, oi: number, dest: number, cube = false): void {
  const o = (s.objects as GObject[])[oi];
  const old = o.y * s.map.w + o.x;
  releaseObject(s, oi);
  o.alive = true;
  // Gimmick 84: (called by at): the OLD cell becomes class 1 (void again), the object is registered on
  // `dest` with the type's own pass class; the rolling objects use (1, 1): old cell 3 on water else 0, dest class 1
  patchCell(s, old, { g: cube ? 1 : s.map.cells[old].t === TERRAIN_WATER ? 3 : 0 });
  o.x = dest % s.map.w; o.y = Math.floor(dest / s.map.w);
  o.foot = [dest];
  registerCell(s, dest, oi);
  if (!cube) patchCell(s, dest, { g: 1 });
}

/** A copy of the state in which the far cell of every live gimmick 84 already holds the cube (pass class 0, the cube's lift): what the cell is once the cube has ferried a unit there
 * (moves the cube BEFORE the unit arrives). For path planning (ai_paths.ts); the state itself is not changed. */
export function withCubeDestinations(s: BattleState): BattleState {
  if (!gimmicksOn(s)) return s;
  const t = { ...s, map: { ...s.map, cells: s.map.cells.slice() } } as BattleState;
  for (const o of s.objects as GObject[]) {
    if (!o.alive || o.type !== GT.CUBE || o.cells.length === 0) continue;
    const p = o.cells[o.state !== 0 ? 0 : o.cells.length - 1], d = p.y * s.map.w + p.x;
    if (t.map.cells[d].i !== undefined) continue;
    patchCell(t, d, { g: 0 });
    setCellLift(t, d, liftHeight(s.data, o));
  }
  return t;
}

/** The object breaks after its roll: resets the instance registered on its ORIGIN cell, then the origin's pass class is written
 * (`cls`). The active flag is cleared first by the Ball / Boulder branches. */
function breakObject(s: BattleState, oi: number, cls: number): void {
  const o = (s.objects as GObject[])[oi];
  const origin = o.y * s.map.w + o.x;
  o.lift = false;
  releaseObject(s, oi);
  patchCell(s, origin, { g: cls });
}

/** (attack trigger, kind 1). Inactive objects do nothing. Three branches:
 * - Pokemari Ball (type 87): rolls in the direction from the attacker (side turned back by the facing) over every cell up to the board edge or
 * Void terrain 26, at most 16; every unit on the path is hit; then it breaks (origin pass class 0).
 * - mode 2 (Boulder, with a cell list): rolls along its points 1.. while their pass class is 0 (nothing when the first is blocked); every unit on
 * The path is hit unless one of its types is the object's elemA (spared, reaction); then it breaks (origin pass class 0).
 * - else (Log): distance from rollDistance (move shape, side relative to the attack facing), path from the origin in that direction: stops off the board,
 * At a unit (included), at any object (a Log included), at pass class 1; continues only while the cell is one of the attack's candidate cells (the first cell outside
 * Is included). A Log on the path: the struck Log breaks, nothing else. Else a unit on the path: the units on the path are hit, the Log breaks. Else it slides to the
 * Last cell and stays. A broken Log leaves pass class 3 on water terrain, else 0. */
function rollHandler(s: BattleState, oi: number, ctx: HitCtx): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  if (!o.alive || !o.lift) return;
  const t = s.data.gimmicks!.types[o.type];
  const w = s.map.w, h = s.map.h;
  const origin = o.y * w + o.x;
  const from = { x: o.x, y: o.y };
  const facing = ctx.dir === undefined ? ctx.attacker.dir : ctx.dir;
  const path: number[] = [];
  const pos = (list: number[]): Pos[] => list.map((i) => cellOf(s, i));
  if (o.type === GT.POKEMARI_BALL) {
    const side = relativeSide(ctx.attacker.x, ctx.attacker.y, o.x, o.y, facing);
    const d = STEP[(side.rel + facing) & 3];                       //: (side + facing) % 4 = the absolute direction
    let x = o.x, y = o.y;
    while (path.length < 16) {
      x += d.x; y += d.y;
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      if (s.map.cells[y * w + x].t === TERRAIN_VOID) break;
      path.push(y * w + x);
    }
    ctx.emit({ type: 'objectRolled', object: oi, objType: o.type, from, path: pos(path), end: 'break' });
    objectStrike(s, oi, path, ctx);
    breakObject(s, oi, 0);
    message(s, ctx.emit, 0xA0, { objType: o.type }, 0x1A8);   //, after the hits, the effect and active:= 0 (the ball branch only)
    return;
  }
  if (o.mode === 2) {
    for (let k = 1; k < o.cells.length; k++) {
      const c = o.cells[k];
      if (!inBounds(s, c.x, c.y)) break;
      const idx = c.y * w + c.x;
      if (passClass(s.map.cells[idx]) !== 0) break;               //: the cell's pass class (a unit does not change it)
      path.push(idx);
    }
    if (path.length === 0) return;
    ctx.emit({ type: 'objectRolled', object: oi, objType: o.type, from, path: pos(path), end: 'break' });
    objectStrike(s, oi, path, ctx, (idx) => {
      const u = unitOn(s, idx);
      if (!u) return true;
      if (t.elemA < 17 && s.data.species[u.species].types.indexOf(t.elemA) >= 0) {
        ctx.emit({ type: 'objectHit', object: oi, objType: o.type, target: u.id, damage: 0, hit: false, effectiveness: 0 });
        return true;
      }
      return false;
    });
    breakObject(s, oi, 0);
    return;
  }
  const side = relativeSide(ctx.attacker.x, ctx.attacker.y, o.x, o.y, facing);
  const n = rollDistance(s.data, ctx.move.shape, side.rel, side.diag);
  const d = rotate(STEP[side.rel].x, STEP[side.rel].y, facing);
  const cand = new Set((ctx.cells || []).map((c) => c.y * w + c.x));
  // DESIGN CHOICES, NOT ROM (owner, 2026-12-22): per cell the roller meets, in this order: the board edge (it falls off, gone for good),
  // a unit (ROM), another Log (ROM), an item box (it breaks AT the box), pass class 1 (ROM stop), pass class 2 / 3 (it sinks, gone), a cell at least one whole level
  // lower than the one it leaves (it falls onto it and breaks there; a unit below takes the object attack). The ROM stops at the edge and before any registered object.
  let x = o.x, y = o.y, cur = origin;
  let edge = false, sink = false, boxIdx = -1, fall = 0;
  for (let k = 0; k < n; k++) {
    x += d.x; y += d.y;
    if (x < 0 || y < 0 || x >= w || y >= h) { edge = true; break; }
    const idx = y * w + x;
    const drop = Math.floor((s.map.cells[cur].h - s.map.cells[idx].h) / HEIGHT_UNIT);
    if (unitOn(s, idx)) { path.push(idx); if (drop >= 1) fall = drop; break; }
    const ii = s.map.cells[idx].i;
    if (ii !== undefined) {
      if (objs[ii].type === GT.LOG) path.push(idx);
      else if (ITEM_BOXES.has(objs[ii].type)) boxIdx = idx;
      break;
    }
    const pc = passClass(s.map.cells[idx]);
    if (pc === 1) break;
    path.push(idx);
    if (pc === 2 || pc === 3) { sink = true; break; }
    if (drop >= 1) { fall = drop; break; }
    cur = idx;
    if (cand.size > 0 && !cand.has(idx)) break;
  }
  const waterCls = s.map.cells[origin].t === TERRAIN_WATER ? 3 : 0;
  const gone = (): void => { releaseObject(s, oi); patchCell(s, origin, { g: waterCls }); };   //: the Log is not moved first, so its origin holds it
  const lastDir = { x: d.x, y: d.y };
  if (edge) {
    ctx.emit({ type: 'objectRolled', object: oi, objType: o.type, from, path: pos(path), end: 'edge', dir: lastDir });
    gone(); return;
  }
  if (sink) {
    ctx.emit({ type: 'objectRolled', object: oi, objType: o.type, from, path: pos(path), end: 'sink', dir: lastDir });
    gone(); return;
  }
  const logOnPath = path.some((idx) => { const ii = s.map.cells[idx].i; return ii !== undefined && objs[ii].type === GT.LOG; });
  const unitOnPath = !logOnPath && path.some((idx) => !!unitOn(s, idx));
  if (logOnPath || unitOnPath || fall > 0 || boxIdx >= 0) {
    // path empty + nothing hit = the ROM no-op, here also a break (design choice, owner 2026-12-22, a push that cannot move an object breaks it)
    ctx.emit({ type: 'objectRolled', object: oi, objType: o.type, from, path: pos(path), end: 'break',
      ...(fall > 0 && !logOnPath ? { fall } : {}), ...(boxIdx >= 0 ? { blockedBy: cellOf(s, boxIdx) } : {}) });
    if (unitOnPath) objectStrike(s, oi, path, ctx);
    gone();
    return;
  }
  if (path.length === 0) {
    // DESIGN CHOICE, NOT ROM (owner, 2026-12-22): the ROM leaves a Log / non-scripted Boulder that cannot move (wall or class 1 cell right behind it)
    // standing, which can shut a one-cell bridge for good. Here it breaks instead (no hit, no damage), freeing the cell. Mode-2 Boulders keep the ROM rule.
    ctx.emit({ type: 'objectRolled', object: oi, objType: o.type, from, path: [], end: 'break' });
    gone();
    return;
  }
  ctx.emit({ type: 'objectRolled', object: oi, objType: o.type, from, path: pos(path), end: 'stay' });
  moveObject(s, oi, path[path.length - 1]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Gimmick (kind 2) [C]

const HANDLE_NONE = 0x1f;

/** An inactive bell (active flag clear) does nothing. Else the bell's linked type (`linked` = w18_d: 130 for the bell)
 * Gives `ref` = its first live instance (none = 0x60, here -1). Every unit in slot order that is valid, not gone (+4 bit 30), without
 * The +0xC bit-0 flag (Unit.noStatusKill), and whose "player's kingdom" test equals `param[0] == 0`, gets `ref` in a gimmick slot:
 * The slot already holding `ref` is only refreshed; else the first free one (none: the unit is skipped) takes it, after the move effect of
 * The linked type (= w14_f, 0x40 = none) went through: for 28 (raise Atk) that applier needs a valid
 * User and the bell passes 0x15 (none), so nothing happens there [C]; the Atk +1 comes from the slot (stage engine, gimmickSlotChannels).
 * Each such slot's value:= 3. Then the ring counter (pool +0 bits 21..25): 0x1F (first ring) -> 2 and the bell stays; else decremented,
 * And at 0 the bell breaks: effect w18_c, destroyed, the origin's pass class:= 0. So the third ring breaks it.
 * [L] "player's kingdom" = the army of turn slot 0 (rules.turnOrder[0]): the campaign's player always opens the phase order. No RNG. First-time messages
 * Before the slots and 0x89 (0x1A4) after the break. Not modelled: sounds; the stage popup (kind 0: effect 179 on the unit, skipped for every later unit once a
 * Unit is at Atk stage 8) is drawn by the lab from `units` (I.3). */
function bellHandler(s: BattleState, oi: number, ctx: HitCtx): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  if (!o.alive || !o.lift) return;
  const t = s.data.gimmicks!.types[o.type];
  const ref = objs.findIndex((p) => p.alive && p.type === t.linked);
  const forPlayer = (o.params[0] || 0) === 0;
  const playerSide = s.rules.turnOrder[0];
  const rung: number[] = [];
  message(s, ctx.emit, 0x88, { objType: o.type }, 0x1A2);   //, after the sound, before the slots
  for (const u of s.units) {
    if (u.hp <= 0 || u.noStatusKill) continue;
    if ((u.side === playerSide) !== forPlayer) continue;
    const slots = u.gimmickSlots || (u.gimmickSlots = [{ obj: -1, value: 0 }, { obj: -1, value: 0 }, { obj: -1, value: 0 }, { obj: -1, value: 0 }]);
    let k = slots.findIndex((g) => g.obj === ref);
    if (k < 0) {
      k = slots.findIndex((g) => g.obj === -1);
      if (k < 0) continue;
      slots[k].obj = ref;
    }
    slots[k].value = 3;
    rung.push(u.id);
  }
  ctx.emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'rung', units: rung });
  if (o.handle === undefined || o.handle === HANDLE_NONE) { o.handle = 2; return; }
  o.handle = Math.max(0, o.handle - 1);
  if (o.handle !== 0) return;
  const origin = o.y * s.map.w + o.x;
  releaseObject(s, oi);
  patchCell(s, origin, { g: 0 });
  ctx.emit({ type: 'objectDestroyed', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, item: false });
  message(s, ctx.emit, 0x89, { objType: o.type }, 0x1A4);   // 
}

/** Heal `floor(maxHP * initByte / 100)` (100 by 0x51EB851F), capped at maxHP - HP; nothing at full HP, for a
 * Reset instance (type 0x94) or when the amount is 0. Shared by the attack kind 3 and the recovery site. */
function objectHeal(s: BattleState, oi: number, u: Unit, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  if (!o.alive || u.hp >= u.maxHp) return;
  let a = Math.floor((u.maxHp * byteOf(o, s.data.gimmicks!.types[o.type])) / 100);
  if (a === 0) return;
  if (u.hp + a > u.maxHp) a = u.maxHp - u.hp;
  u.hp += a;
  emit({ type: 'objectHeal', object: oi, objType: o.type, unit: u.id, amount: a });
}

const EFFECT_NONE = 0x40, EFFECT_CURE_POISON = 0x27, EFFECT_HEAL_CURE = 0x37;
/** Types that are spent after use and refilled by the turn tick: Hot Spring, gimmick 65, Oasis, 71. */
const REFILL_TYPES = [28, 65, 69, 71];

/** (step-on kind 3: Hot Spring 28, gimmick 65, Oasis 69, type 71, gimmick 99). Only in state 0. By the type's `effect` (w14_f):
 * 0x40: only a unit below max HP (= HP full); 0x27: only a poisoned / badly poisoned unit (status 3 / 4), cured; 0x37: below max HP -> heal and cure
 * (whatever the status), at full HP -> cure unless the status is 0 or 8; any other effect: nothing. Then types 28 / 65 / 69 / 71 are spent: state := 1 (prop objB) and the
 * Counter (pool +0 bits 21..25):= 2 + rand(4); then, when initByte != 0 and the unit is below max HP, objectHeal (initByte % of max HP); then
 * The cure (status:= 0). Not modelled: sounds, messages (type 99, nodes 100 / 101),. */
function recoverySite(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  if (!o.alive || o.state !== 0) return;
  const t = s.data.gimmicks!.types[o.type];
  const eff = t.effect === undefined ? EFFECT_NONE : t.effect;
  const full = u.hp >= u.maxHp;
  let doCure = false;
  if (eff === EFFECT_NONE) { if (full) return; }
  else if (eff === EFFECT_CURE_POISON) { if (u.status !== 3 && u.status !== 4) return; doCure = true; }
  else if (eff === EFFECT_HEAL_CURE) { if (full && (u.status === 0 || u.status === 8)) return; doCure = true; }
  else return;
  if (REFILL_TYPES.indexOf(o.type) >= 0) {
    o.state = 1;
    o.handle = 2 + randInt(rng, 4);
    emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'spent' });
  }
  if (t.initByte !== 0 && u.hp < u.maxHp) objectHeal(s, oi, u, emit);
  if (doCure && u.status !== 0) {
    const st = u.status;
    u.status = 0;
    emit({ type: 'statusCured', unit: u.id, status: st, reason: 'object' });
  }
}

/** The gimmick turn tick (run from when the turn counter steps, i.e. after the phase of turn slot 0) Three loops
 * Over the pool in slot order:
 * 1. every live instance except a gimmick (0x38) has its counter decremented (saturating at 0; 0x1F = none stays). New value 0: Volcano 27 erupts
 * . New value 1: gimmick 26 in state 1 is marked 2 (about to relight); Volcano 27 and gimmick 41: unless the turn counter (TurnState +0
 * Bits 14..18) is 2, rand(5) > 2 postpones (counter:= 2 + rand(5)), else the Volcano warns (presentation). Then, whatever the counter, type 131.
 * 2. counter 0: the handler of the type (jump table): 26, 41, 51, 44 / 75, 98, 100..105,
 * 108, 113, 70, 79..81 (76..78 and the Fences 114 / 115 have none).
 * 3. counter 0: the recovery sites 28 / 65 / 69 / 71 refill, Statue 96 walks; type 94 spawns gimmicks whatever its counter.
 * (The ROM's banner timer is removed with the banner win types.) A handler that leaves its counter at 0 runs again on every tick.
 * Without `rng` (a test) only the decrements and the handlers without draws run. Loops stop when the battle is over (ctx +0x75A8). */
export function gimmickTurnTick(s: BattleState, emit: (e: BattleEvent) => void, rng?: Rng, turnCounter = 0): void {
  if (!gimmicksOn(s)) return;
  const objs = s.objects as GObject[];
  const live = (oi: number): boolean => !!objs[oi] && objs[oi].alive && !s.over;
  for (let oi = 0; oi < objs.length; oi++) {
    if (!live(oi)) continue;
    const o = objs[oi];
    let c = 0;
    if (o.type !== GT.GIMMICK_56 && o.handle !== undefined && o.handle !== HANDLE_NONE) c = o.handle = Math.max(0, o.handle - 1);
    else if (o.type !== GT.GIMMICK_56) c = HANDLE_NONE;
    if (c === 0 && o.type === GT.VOLCANO && rng) volcano(s, oi, rng, emit);
    else if (c === 1) {
      if (o.type === GT.PILLAR_B) { if (o.state === 1) o.state = 2; }    // 
      else if ((o.type === GT.VOLCANO || o.type === GT.GIMMICK_41) && rng) {
        if (turnCounter !== 2 && randInt(rng, 5) > 2) o.handle = 2 + randInt(rng, 5);            //  (41)
        else if (o.type === GT.VOLCANO) {
          emit({ type: 'objectWarning', object: oi, objType: o.type });
          message(s, emit, 0x77, { objType: o.type }, 0x193);   //, after the pan, the sound and the shake
        }
      }
    }
    if (o.type === GT.GIMMICK_131 && rng && s.nodeWave) nodeWave(s, oi, rng, emit);
  }
  for (let oi = 0; oi < objs.length; oi++) {
    if (!live(oi) || objs[oi].handle !== 0) continue;
    const t = objs[oi].type;
    if (t === GT.PILLAR_B && rng) pillarTick(s, oi, rng, emit);
    else if (t === GT.GIMMICK_41 && rng) gimmick41(s, oi, rng, emit);
    else if (t === GT.GIMMICK_51) thinIceTick(s, oi, emit);
    else if (t === GT.VINE || t === GT.GIMMICK_75) vineTick(s, oi, emit);
    else if (t === GT.FIREBALL_98 && rng) fireballTick(s, oi, rng, emit);
    else if (t >= GT.NODE_FIRST && t <= GT.NODE_LAST && rng) nodeTick(s, oi, rng, emit);
    else if (t === GT.ROULETTE && rng) rouletteTick(s, oi, rng, emit);
    else if (t === GT.CAMERA && rng) cameraTick(s, oi, rng, emit);
    else if (t === GT.GIMMICK_70 && rng) gimmick70(s, oi, rng, emit);
    else if ((t === GT.GIMMICK_79 || t === GT.GIMMICK_80 || t === GT.GIMMICK_81) && rng) warpDeal(s, oi, rng, emit);
  }
  for (let oi = 0; oi < objs.length; oi++) {
    if (!live(oi)) continue;
    const o = objs[oi];
    if (o.handle === 0 && REFILL_TYPES.indexOf(o.type) >= 0) {
      if (o.state === 1) {      // 
        o.state = 0;
        emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'refilled' });
      }
    } else if (o.handle === 0 && o.type === GT.STATUE && rng) statueTick(s, oi, rng, emit);
    if (o.type === GT.FIREBALL_SPAWNER && rng) fireballSpawn(s, oi, rng, emit);
  }
  // Called by the turn routine right after the tick: every type-88 instance in pool order runs the Pokemari Ball dropper (no battle-over test)
  if (rng) for (let oi = 0; oi < objs.length; oi++) if (objs[oi] && objs[oi].alive && objs[oi].type === GT.BALL_DROPPER) ballDropper(s, oi, rng, emit);
}

/** (attack kind 3): an active object heals every unit standing in its area (= GimmickRange[area], 4.11), any army, in area order
 * (objectHeal). [C] code; no Gimmick.dat type answers an attack with kind 3, so the game never reaches it with its own data. Not modelled: a message and the
 * First-time records of (presentation). No RNG. */
function areaHealHandler(s: BattleState, oi: number, ctx: HitCtx): void {
  const o = (s.objects as GObject[])[oi];
  if (!o.alive || !o.lift) return;
  const t = s.data.gimmicks!.types[o.type];
  const mask = s.data.gimmicks!.ranges[t.area] || 0;
  message(s, ctx.emit, 0x7C, { objType: o.type });          //, after the effect, before the heal (no type of the game data reaches it)
  for (const idx of maskCells(s.data, s.map.w, s.map.h, mask, o.x, o.y, o.facing)) {
    const u = unitOn(s, idx);
    if (u) objectHeal(s, oi, u, ctx.emit);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Screens (kind 9) [C]

/** A struck Screen (state 0 only) opens its hidden room. The origin cell gets pass class 0; the map material group of the type
 * Fades out (types 66 / 67, type 110; presentation, the host follows `objectDestroyed`); on the record's points terrain 23 -> 27 and 24 -> 7
 * (rewrites only the points whose terrain equals the old id); the Screen is destroyed. A type 66 Screen also destroys the first
 * Other live type 66 instance (that one keeps its cells' pass class and its points are not rewritten). No RNG. */
function screenHandler(s: BattleState, oi: number, ctx: HitCtx): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  if (!o.alive || o.state !== 0) return;
  const w = s.map.w;
  const origin = o.y * w + o.x;
  patchCell(s, origin, { g: 0 });
  const changed: { x: number; y: number; terrain: number; passClass: number }[] = [];
  for (const [from, to] of [[TERRAIN_HIDDEN, TERRAIN_PLAIN], [TERRAIN_HIDDEN_POISON, TERRAIN_POISON]]) {
    for (const c of o.cells) {
      if (!inBounds(s, c.x, c.y)) continue;
      const idx = c.y * w + c.x;
      if (s.map.cells[idx].t !== from) continue;
      patchCell(s, idx, { t: to });
      changed.push({ x: c.x, y: c.y, terrain: to, passClass: passClass(s.map.cells[idx]) });
    }
  }
  releaseObject(s, oi);
  ctx.emit({ type: 'objectDestroyed', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, item: false });
  if (changed.length) ctx.emit({ type: 'terrainChanged', cells: changed, reason: 'screen' });
  if (o.type === GT.SCREEN_A) {
    const j = objs.findIndex((p) => p.alive && p.type === GT.SCREEN_A);       //: the first live instance in pool order
    if (j >= 0) {
      releaseObject(s, j);
      ctx.emit({ type: 'objectDestroyed', object: j, objType: objs[j].type, cell: { x: objs[j].x, y: objs[j].y }, item: false, reason: 'companion' });
    }
  }
  message(s, ctx.emit, 0x91, { objType: o.type });          //, after the rewrite, every time
}

// ---------------------------------------------------------------------------------------------------------------------
// Landing hooks

export type LandingKind = 'warp' | 'lift' | 'ramp' | 'cube' | 'passage';
export interface Landing { object: number; kind: LandingKind; /** the cell index the game's `landing()` returns */ dest: number; /** warps: the destination warp (object index) */ destObject?: number }

/** Any unit on the cell (the mover included) makes it occupied. */
const free = (s: BattleState, idx: number, _u: Unit): boolean => !unitAt(s, idx % s.map.w, Math.floor(idx / s.map.w));
const enterable = (s: BattleState, u: Unit, idx: number): boolean => canEnd(s, u, s.map.cells[idx]);   // 

/** `landing(cell, unit)` as a pure function: what happens to `u` standing on `cellIdx`. null = no hook (the game returns 0x100).
 * The unit is assumed to already stand on the cell (the game asks after the move), so a "free cell" test never accepts the unit's own cell. */
export function landingOf(s: BattleState, u: Unit, cellIdx: number): Landing | null {
  if (!gimmicksOn(s)) return null;
  const oi = s.map.cells[cellIdx].i;
  if (oi === undefined) return null;
  const objs = s.objects as GObject[];
  const o = objs[oi];
  if (!o || !o.alive) return null;
  const t = s.data.gimmicks!.types[o.type];
  const slot = respondsTo(t, CLASS.STEP);
  if (slot < 0) return null;
  if (t.groundOnly && flies(s, u)) return null;                      //  +: fliers / levitators are not carried
  if (actionKind(t, slot) !== KIND.STEP_BY_TYPE) return null;       // only kind 0 (by type) has a landing hook
  const w = s.map.w, h = s.map.h;
  const pt = (k: number): number => o.cells[k].y * w + o.cells[k].x;
  switch (o.type) {
    case GT.GIMMICK_74: {
      // The first point (record order) that is unoccupied and enterable
      for (let k = 0; k < o.cells.length; k++) {
        if (!inBounds(s, o.cells[k].x, o.cells[k].y)) continue;
        if (free(s, pt(k), u) && enterable(s, u, pt(k))) return { object: oi, kind: 'ramp', dest: pt(k) };
      }
      return null;
    }
    case GT.GIMMICK_79: case GT.GIMMICK_80: case GT.GIMMICK_81: {
      // The first other live instance of the same type (pool order) whose cell is not this one
      for (let j = 0; j < objs.length; j++) {
        const p = objs[j];
        if (!p.alive || p.type !== o.type || p.y * w + p.x === o.y * w + o.x) continue;
        return { object: oi, kind: 'warp', dest: p.y * w + p.x, destObject: j };
      }
      return null;
    }
    case GT.LIFT: {
      // One cell in the object's facing (clamped to the board), which must be free and enterable
      let x = o.x, y = o.y;
      if (o.facing === 0) y = Math.max(0, y - 1);
      else if (o.facing === 1) x = Math.min(w - 1, x + 1);
      else if (o.facing === 2) y = Math.min(h - 1, y + 1);
      else if (o.facing === 3) x = Math.max(0, x - 1);
      const d = y * w + x;
      return free(s, d, u) && enterable(s, u, d) ? { object: oi, kind: 'lift', dest: d } : null;
    }
    case GT.CUBE: {
      // Points[N-1], or points[0] when the cube's state is not 0; invalid when that cell holds an object or a unit
      if (o.cells.length === 0) return null;
      const d = pt(o.state !== 0 ? 0 : o.cells.length - 1);
      return s.map.cells[d].i === undefined && free(s, d, u) ? { object: oi, kind: 'cube', dest: d } : null;
    }
    case GT.GIMMICK_68: case GT.GRASS: case GT.GRASS_Y: case GT.GRASS_L: case GT.GRASS_B: case GT.GRASS_G: {
      // Dest = point[0], or with N > 1 the first of point[1..] that is free and enterable; point[0] must itself be free and enterable
      if (o.cells.length === 0) return null;
      let dest = pt(0);
      if (o.cells.length > 1) {
        dest = -1;
        for (let k = 1; k < o.cells.length; k++) if (free(s, pt(k), u) && enterable(s, u, pt(k))) { dest = pt(k); break; }
        if (dest < 0) return null;
      }
      return free(s, pt(0), u) && enterable(s, u, pt(0)) ? { object: oi, kind: 'passage', dest } : null;
    }
    default: return null;
  }
}

/** Where the unit actually comes to rest after the hook. Warps put the unit on a free cell of the destination warp's AREA chosen with rand(n)
 * [L: candidates = area cells except the warp cell, unoccupied, enterable, no foreign object, |height difference| <= 3.0; fallback = the warp cell itself when free].
 * Every other hook lands exactly on `dest`. */
export function warpArrivalCells(s: BattleState, u: Unit, l: Landing): number[] | null {
  const objs = s.objects as GObject[];
  const w = s.map.w, h = s.map.h;
  const dest = l.destObject === undefined ? undefined : objs[l.destObject];
  if (!dest) return null;
  const t = s.data.gimmicks!.types[dest.type];
  const mask = s.data.gimmicks!.ranges[t.area] || 0;
  const list: number[] = [];
  for (const c of maskCells(s.data, w, h, mask, dest.x, dest.y, dest.facing)) {
    if (c === l.dest || !free(s, c, u) || !enterable(s, u, c)) continue;
    const oi = s.map.cells[c].i;
    if (oi !== undefined && objs[oi].alive && objs[oi].type !== dest.type) continue;
    if (Math.abs(s.map.cells[l.dest].h - s.map.cells[c].h) > 3 * HEIGHT_UNIT) continue;
    list.push(c);
  }
  if (list.length === 0) { if (!free(s, l.dest, u)) return null; list.push(l.dest); }
  return list;
}
function arrivalCell(s: BattleState, u: Unit, l: Landing, rng: Rng): number | null {
  if (l.kind !== 'warp') return l.dest;
  const list = warpArrivalCells(s, u, l);
  if (!list) return null;
  return list[randInt(rng, list.length)];
}

/** The arrival routine on the unit's current cell, for the callers outside this module: the end of every unit action
 * The end of the army's phase for units that did not act, displaced victims after the attack executor,
 * The confusion hop. Not after the `move` step. RNG: one randInt(n) for a warp arrival (n = candidate count, drawn even for n = 1), plus whatever the
 * Step-on / area handlers draw. */
export function onLanded(s: BattleState, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  if (!gimmicksOn(s)) return;
  place(s, u, rng, emit, 0);   //: arrival (the ROM's banner pick-up and victory check are removed)
}

/** LEVEL RULES only (design choice, NOT ROM): the item pickup of a unit whose action decides the battle. The ROM's runs the victory check
 * BEFORE the arrival and skips the arrival once ctx +0x75A8 is set, so a unit that wins from a Treasure Box cell never opens it. Here the box on
 * The unit's cell is still opened (boxHandler, the same events and spoils as the arrival), before the battle end is announced. Boxes only (types 12, 13, 14):
 * Traps, holes, grasses, warps and areas stay skipped, as in the ROM. */
export function finalPickup(s: BattleState, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  if (!gimmicksOn(s) || u.noStatusKill || s.units.indexOf(u) < 0) return;
  const o = objectAt(s, u.x, u.y);
  if (!o || !o.alive) return;
  const t = s.data.gimmicks!.types[o.type];
  const slot = respondsTo(t, CLASS.STEP);
  if (slot < 0 || actionKind(t, slot) !== KIND.PICKUP) return;
  if (o.type === GT.HOLE_A || o.type === GT.HOLE_B || o.type === GT.GIMMICK_47) return;
  if (t.groundOnly && flies(s, u)) return;
  boxHandler(s, s.map.cells[u.y * s.map.w + u.x].i!, u, rng, emit);
}

/** The arrival of a unit that did not act, at the end of its army's phase: bit 1 of the bit array ctx + 0xBEE4 is set around it
 * (the only other setter is the wireless auto-finish). That bit is what lets the flag-0 unit pans of run, so the
 * Step-on / area handlers pan to the unit only here (H.4c); `unitPanGate` events mirror the set / clear for the host. */
export function phaseEndArrival(s: BattleState, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  if (!gimmicksOn(s) || u.noStatusKill) return;
  emit({ type: 'unitPanGate', unit: u.id, on: true });
  arrive(s, u, rng, emit, 0);
  emit({ type: 'unitPanGate', unit: u.id, on: false });
}

/** Arrival slot release: for the two types, a gimmick slot holding an instance of that type is freed
 * When no instance of that type is registered on the unit's new cell. */
const ARRIVAL_RELEASE = [GT.SLOT_82, GT.TRAP];
const TERRAIN_HOT = 22;           // arrival terrain status: 7 -> poison (0x27), 22 -> burn (0x29)
const MAX_ARRIVAL_DEPTH = 4;      // [L] guard: a Camera relocation re-enters the arrival routine; the game has no guard

/** The "unit arrived" routine (callers: the move end, and after a Camera relocation). `cell` is read ONCE at the start
 * And used by every step below, even when the step-on handler moved the unit (a warp): only the "other type" handler asks for a re-run
 * (its return value). Order: the slot release, the step-on dispatcher, the terrain status (not for fliers / levitators),
 * Then the class-4 loop over the 96 instances in pool order. */
function arrive(s: BattleState, u: Unit, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  // Every caller tests the unit flag +0xC bit 0 (Unit.noStatusKill) first: attack, endPhase [C]
  if (u.noStatusKill) return;
  const w = s.map.w;
  const cell = u.y * w + u.x;
  const objs = s.objects as GObject[];
  if (u.gimmickSlots) {
    const here = s.map.cells[cell].i;
    for (const type of ARRIVAL_RELEASE) {
      const k = u.gimmickSlots.findIndex((g) => g.obj >= 0 && objs[g.obj] && objs[g.obj].type === type);
      if (k >= 0 && (here === undefined || objs[here].type !== type)) u.gimmickSlots[k].obj = -1;
    }
  }
  stepOn(s, u, cell, rng, emit, depth);
  if (s.units.indexOf(u) < 0) return;       // [L] a KO'd unit is removed at once in the core
  if (!flies(s, u)) {
    // Eligible (non-unit source) and not immune, then; objectInflict runs the same two tests
    const ter = s.map.cells[cell].t;
    if (ter === TERRAIN_POISON) objectInflict(s, u, 0x27, rng, emit);
    else if (ter === TERRAIN_HOT) objectInflict(s, u, 0x29, rng, emit);
  }
  areaTriggers(s, u, cell, rng, emit, depth);
}

/** The class-4 loop: every live instance (type != 0x94) whose type answers class 4, skipped for a
 * Flier / levitator when the type has `w1c_h`, whose area contains `cell`: kind 1, 3 (recovery site),
 * 11 (no type has class 4 with kind 11), 0 (Camera). */
function areaTriggers(s: BattleState, u: Unit, cell: number, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  const objs = s.objects as GObject[];
  const g = s.data.gimmicks!;
  for (let oi = 0; oi < objs.length; oi++) {
    const o = objs[oi];
    if (!o || !o.alive) continue;
    const t = g.types[o.type];
    const slot = respondsTo(t, CLASS.AREA);
    if (slot < 0) continue;
    if (t.groundOnly && flies(s, u)) continue;
    if (maskCells(s.data, s.map.w, s.map.h, g.ranges[t.area] || 0, o.x, o.y, o.facing).indexOf(cell) < 0) continue;
    const kind = actionKind(t, slot);
    if (kind === KIND.SHOCK) shockHandler(s, oi, u, slot, rng, emit);
    else if (kind === KIND.HEAL) recoverySite(s, oi, u, rng, emit);
    else if (kind === KIND.STEP_BY_TYPE) cameraHandler(s, oi, u, rng, emit, depth);
    if (s.units.indexOf(u) < 0) return;     // [L] the game's loop goes on with a KO-flagged unit; the core has removed it
  }
}

/** The step-on dispatcher on the unit's arrival cell (class 0). A type with `w1c_h` is skipped for fliers / levitators before the jump table
 * (every kind). Kind 0 by type (landing hooks, Trap / Switch 86), 1, 2 (gimmick 98), 3,
 * 4 -> holes / boxes / grass, 10 -> switches; 5..9 and 11 -> nothing. */
function stepOn(s: BattleState, u: Unit, cell: number, rng: Rng, emit: (e: BattleEvent) => void, depth = 0): void {
  const w = s.map.w;
  const from = { x: u.x, y: u.y };
  const l = landingOf(s, u, cell);
  if (l) {
    // The warp handler returns at once while ctx +0xBEE4 bit 0 is set (before the arrival draw): the warp's own placement sets it (..
    //), so a unit that lands on a warp cell (no free neighbour: the fallback) is NOT carried on by that warp [C]
    if ((l.kind === 'warp' || l.kind === 'passage' || l.kind === 'cube') && bit0Busy) return;   // cube: return; passage / grasses: the same bit-0 test, before the landing is asked) [C]
    const to = arrivalCell(s, u, l, rng);
    if (to !== null && to !== cell) {
      const lt = (s.objects as GObject[])[l.object].type, vars = { unit: u.id, objType: lt };
      if (l.kind === 'cube') {
        // The cube moves to the destination (before the unit), its state flips (next ride goes the other way)
        const co = (s.objects as GObject[])[l.object];
        moveObject(s, l.object, to, true);
        co.state = co.state === 0 ? 1 : 0;
        emit({ type: 'objectChanged', object: l.object, objType: co.type, cell: { x: co.x, y: co.y }, state: co.state, lift: co.lift, reason: 'moved', units: [u.id] });
      }
      u.x = to % w; u.y = Math.floor(to / w);
      emit({ type: 'transported', unit: u.id, object: l.object, kind: l.kind, from, to: { x: u.x, y: u.y } });
      // First-time messages (I): lift / ramp / passage / grasses after the carry animation and before the rule move (the passage's and the grasses'
      // Come between the sink and the rise; the event cannot split the carry [L]), warp / cube after the rule move
      if (l.kind === 'lift') message(s, emit, 0x9A, vars, 0x1A7);                               // 
      else if (l.kind === 'ramp') message(s, emit, 0x9B, vars, 0x1A6);                          // 
      else if (l.kind === 'passage') {
        if (lt === GT.GIMMICK_68) message(s, emit, 0x92, vars, 0x1AA);                    // 
        else message(s, emit, 0x83, { unit: u.id }, 0x1A9);                                     //  (grasses 49, 117..120)
      }
      // Each carrying handler places the unit with (ramp, warp, lift, cube,
      // Passage / grasses): a nested arrival at the destination [C]
      if (l.kind === 'warp' || l.kind === 'passage' || l.kind === 'cube') {
        bit0Busy = true;                                                                        // warp.. (0); passage / grasses
        try { place(s, u, rng, emit, depth + 1); } finally { bit0Busy = false; }
      } else place(s, u, rng, emit, depth + 1);
      if (l.kind === 'warp') message(s, emit, 0x9C, vars, 0x1B0);                               // 
      else if (l.kind === 'cube') message(s, emit, 0x9D, vars, 0x198);                          // 
    }
    return;
  }
  const o = objectAt(s, u.x, u.y);
  if (!o) return;
  const oi = s.map.cells[cell].i!;
  const t = s.data.gimmicks!.types[o.type];
  const slot = respondsTo(t, CLASS.STEP);
  if (slot < 0) return;
  if (t.groundOnly && flies(s, u)) return;
  const kind = actionKind(t, slot);
  if (kind === KIND.STEP_BY_TYPE) {
    // 0x16 / 0x56, gimmick 0x33; the landing types above; any type not in the list
    if (o.type === GT.TRAP || o.type === GT.FENCE_SWITCH) trapHandler(s, oi, u, emit);
    else if (o.type === GT.GIMMICK_51) thinIceStep(s, oi, u, rng, emit, depth);
    else if (o.type === GT.GIMMICK_112) gimmick112(s, oi, u, rng, emit, depth);
    else if (o.type === GT.GIMMICK_54) gimmick54(s, oi, u, rng, emit, depth);
    else if (BY_TYPE.indexOf(o.type) < 0) randomTeleport(s, oi, u, rng, emit, depth);
    return;
  }
  if (kind === KIND.HEAL) { recoverySite(s, oi, u, rng, emit); return; }
  if (kind === KIND.SHOCK) { shockHandler(s, oi, u, slot, rng, emit); return; }
  if (kind === KIND.STATUS) {
    // Type 0x62, any other
    if (o.type === GT.FIREBALL_98) fireballStep(s, oi, u, rng, emit); else statusTile(s, oi, u, rng, emit);
    return;
  }
  if (kind === KIND.PICKUP) {
    // Step-on kind 4: for the holes 9 / 10, for gimmick 47, for the rest (Treasure Boxes 12, 13, 14)
    if (o.type === GT.HOLE_A || o.type === GT.HOLE_B) holeHandler(s, oi, u, rng, emit);
    else if (o.type === GT.GIMMICK_47) grassHandler(s, oi, u, rng, emit);
    else boxHandler(s, oi, u, rng, emit);
    return;
  }
  if (kind !== KIND.SWITCH) return;
  if (o.type === GT.GIMMICK_92) { gimmick92(s, oi, emit); return; }
  // The switch prop plays its press once: object command 0 (restarts animation slot 1),
  // Issued by the Gate, Door and gimmick handlers alike [C]; [G] the press is reported before the gate toggles (the order inside is not checked).
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'pressed' });
  if (o.type === GT.GIMMICK_33 || o.type === GT.GIMMICK_35) {
    // The dispatcher passes the gate type as an immediate (33 -> 0x20, 35 -> 0x22; w18_d holds the same ids): its first live instance
    const gateType = o.type === GT.GIMMICK_33 ? GT.GIMMICK_32 : GT.GIMMICK_34;
    const target = (s.objects as GObject[]).findIndex((p) => p.alive && p.type === gateType);
    if (target >= 0) {
      const was = (s.objects as GObject[])[target].state;
      const sw = toggleFloodGate(s, target, emit, rng);
      message(s, emit, was === 0 ? 0x6B : 0x6C, { objType: gateType });   //: by the gate's previous state, before the units move
      if (sw) runSweep(s, sw, target, oi, rng, emit, depth);
    }
  }
}

/** The types the kind-0 step-on switch handles by type (jump table 0x4A..0x56 and compares): Trap 22 / 86, grasses 49, 68, 117..120
 * Gimmick 51, gimmick 54, Lift 73, gimmick 74, warps 79..81, gimmick 84, type 112. Any other. */
const BY_TYPE = [22, 49, 51, 54, 68, 73, 74, 79, 80, 81, 84, 86, 112, 117, 118, 119, 120];

/** The kind-0 step-on of a type outside the by-type list (gimmick 48 on 04_00, gimmick 109 on 15_00 / 30_01, dummy 111):
 * Candidates = the cells of the object's area in area order that hold no unit and where the unit may stand; none -> nothing
 * (always so for the gimmick 109: its area is its own cell, where the unit stands). Else (presentation: the effect, object command 0, sound w20_b + 0x22,
 * Message 0x82 for type 48 else 0xB9) dest = candidate rand(n) (one draw, also for n = 1), the unit hops there and is placed by a nested arrival:
 * The nested arrival is at dest; effect. Every step-on, any side, fliers too (w1c_h 0); no state change. It returns 0: no re-run of the outer
 * Arrival, which goes on with the old cell. */
function randomTeleport(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  const cand = maskCells(s.data, s.map.w, s.map.h, s.data.gimmicks!.ranges[t.area] || 0, o.x, o.y, o.facing).filter((c) => free(s, c, u) && enterable(s, u, c));
  if (!cand.length) return;
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'triggered', units: [u.id] });
  const dest = cand[randInt(rng, cand.length)];
  const from = { x: u.x, y: u.y };
  u.x = dest % s.map.w; u.y = Math.floor(dest / s.map.w);
  emit({ type: 'transported', unit: u.id, object: oi, kind: 'teleport', from, to: { x: u.x, y: u.y } });
  message(s, emit, o.type === GT.GIMMICK_48 ? 0x82 : 0xB9, { unit: u.id, objType: o.type });   //: after the hop and the shake, before the rule move
  place(s, u, rng, emit, depth + 1);
}

/** Ctx +0xBEE4 bit 0 (get, put): set by gimmick 112 around the relocation of its rotated units and by the gimmick 54 around the placement
 * Of its rider, so their nested arrivals do not turn a wheel / drift an ice again (tested at and). Only held inside one synchronous call. */
let bit0Busy = false;
/** The handler's stack table: the 2x2 footprint from the anchor, in rotation order (0,0) (0,1) (1,1) (1,0). */
export const WHEEL_OFS: [number, number][] = [[0, 0], [0, 1], [1, 1], [1, 0]];

/** The kind-0 step-on of gimmick 112 (16_00) F. The core keeps the 2x2 as one object registered on its
 * Four cells with the record cell first, so the anchor search over the filler instances (flag19 = 0) lands on (o.x, o.y) [L].
 * Nothing when a unit with +0xC bit 0 (noStatusKill) stands on any footprint cell. Else every unit on the footprint (j order, no RNG) is slid
 * 3 quarter steps forward (kind 0xF, 15 frames each) and so ends on cell (j - 1) mod 4; then, under bits[0], each is placed by
 * (setCell + arrival) in list order. Then the record points in order (n of the stepped instance): a Fence `w18_d` (114, closed) becomes `w24_b` (115,
 * Open, pass class 0); a 115 becomes 114 (pass class 1) unless a noStatusKill unit stands in it or none of the fence's area cells (w20_d) is free and fits the
 * STEPPING unit, else that unit hops (kind 3) to candidate rand(n) and is placed with an arrival. Presentation (objcmd 0 / 0x33 frames on the wheel,
 * 0xF on each new fence, effects, sounds 125 / 103, a message) is the lab's. */
function gimmick112(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  if (bit0Busy) return;
  const objs = s.objects as GObject[];
  const o = objs[oi];
  const t = s.data.gimmicks!.types[o.type];
  const w = s.map.w;
  const foot = WHEEL_OFS.map(([dx, dy]) => (inBounds(s, o.x + dx, o.y + dy) ? (o.y + dy) * w + o.x + dx : -1));
  const on = foot.map((c) => (c >= 0 ? unitOn(s, c) : undefined));
  if (on.some((v) => v && v.noStatusKill)) return;
  const moved: { v: Unit; from: Pos; dest: number }[] = [];
  for (let j = 0; j < 4; j++) { const v = on[j]; if (v) moved.push({ v, from: { x: v.x, y: v.y }, dest: foot[(j + 3) % 4] }); }
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'turned', units: moved.map((m) => m.v.id) });
  message(s, emit, 0xB8, { objType: o.type }, 0x1A1);       //, before the placements and the fence pass
  bit0Busy = true;
  try {
    for (const m of moved) {
      if (s.units.indexOf(m.v) < 0) continue;
      m.v.x = m.dest % w; m.v.y = Math.floor(m.dest / w);
      emit({ type: 'transported', unit: m.v.id, object: oi, kind: 'wheel', from: m.from, to: { x: m.v.x, y: m.v.y } });
      place(s, m.v, rng, emit, depth + 1);
    }
  } finally { bit0Busy = false; }
  for (const c of pointIdx(s, o)) {
    const fi = instOn(s, c);
    if (fi === undefined || !objs[fi].alive) continue;
    const ft = objs[fi].type;
    if (ft === t.linked) {
      swapObject(s, fi, t.linked2!, -1, 'swap', rng, emit);
      patchCell(s, c, { g: 0 });
    } else if (ft === t.linked2) {
      let dest = -1;
      const v = unitOn(s, c);
      if (v) {
        if (v.noStatusKill) continue;
        const f = objs[fi];
        const ftt = s.data.gimmicks!.types[ft];
        const cand = maskCells(s.data, w, s.map.h, s.data.gimmicks!.ranges[ftt.area] || 0, f.x, f.y, f.facing).filter((a) => !unitOn(s, a) && enterable(s, u, a));
        if (!cand.length) continue;
        dest = cand[randInt(rng, cand.length)];
      }
      swapObject(s, fi, t.linked, -1, 'swap', rng, emit);
      if (v && dest >= 0) {
        const from = { x: v.x, y: v.y };
        v.x = dest % w; v.y = Math.floor(dest / w);
        emit({ type: 'transported', unit: v.id, object: fi, kind: 'fence', from, to: { x: v.x, y: v.y } });
        place(s, v, rng, emit, depth + 1);
      }
      patchCell(s, c, { g: 1 });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Kind 1 (nodes, Fountain, area strikes), kind 2 status tiles, the Camera  [C]

/** Action kind 1 of a step-on or an area trigger: the gimmicks (0x28, 0x79..0x7B, 0x80); any other type
 * When it answers class 4 (the nodes, Fountain, 23), else. `elem` =: `elemA` for slot A,
 * `elemB` for slot B. */
function shockHandler(s: BattleState, oi: number, u: Unit, slot: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  if (ELECTRIC_SWITCHES.indexOf(o.type) >= 0) gimmick40(s, oi, rng, emit);
  else if (respondsTo(t, CLASS.AREA) >= 0) nodeHandler(s, oi, u, rng, emit);
  else areaStrike(s, oi, u, slot === 1 ? t.elemB : t.elemA, rng, emit);
}

/** A unit inside a node's (102..105, also Fountain 29 and type 23) area. The effect on the unit's cell, the first-time
 * A message for 102..105, effects `w18_c` / `w18_b` (presentation); then ****: the executor reduces the
 * Object's area to the unit's own cell, so the object attacks that unit only (move 0x8F, power = the byte, `elemA`); then, when the unit
 * Has no status, its hit result is neither 1 (no effect) nor 5 (missed) and `w14_f` != 0x40, the move effect `w14_f` with no source:
 * Gimmick 102 burn (0x29), gimmick 105 paralysis (0x25), Aqua / gimmick 104, Fountain, 23 none. Any side, every entry; no state, no RNG besides the hit. */
function nodeHandler(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'triggered', units: [u.id] });
  if (o.type >= 102 && o.type <= 105) message(s, emit, 0xAC, { objType: o.type }, 0x1A3);   //  (type - 0x66 <= 3), before the attack
  const kills: Unit[] = [];
  const code = objectAttack(s, oi, u.y * s.map.w + u.x, { rng, emit }, kills);
  for (const v of kills) koDrop(s, undefined, v, rng, emit);
  const effect = t.effect === undefined ? EFFECT_NONE : t.effect;
  if (s.units.indexOf(u) >= 0 && u.status === 0 && code !== 1 && code !== 5 && effect !== EFFECT_NONE) objectInflict(s, u, effect, rng, emit);
}

/** The generic kind-1 area strike (gimmick 47's 1-in-5 outcome; the kind-1 step-on types without class 4: 50, 53, 57, 64,
 * None placed by a map). The effect; an object whose prop `objA` is 5 (a switch) is pressed; cells = the area
 * The units there whose types do not include `elem` (31 = all) are collected and, with any, the effect is applied (ctx, inst, 0x15,
 * NULL, 0) strikes the whole area (the executor takes the area when the list is NULL); a message; then `w14_f` (not 0x40) on each collected unit whose status
 * Is 0, no hit-result test. */
function areaStrike(s: BattleState, oi: number, u: Unit, elem: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  if (t.objA === 5) pressSwitch(s, oi, emit);
  const area = maskCells(s.data, s.map.w, s.map.h, s.data.gimmicks!.ranges[t.area] || 0, o.x, o.y, o.facing);
  const hit: Unit[] = [];
  // The effect (on every area cell) plays before the units are collected, whether or not any is hit
  if (area.length) emit({ type: 'objectStrike', object: oi, objType: o.type, cells: area.map((idx) => cellOf(s, idx)) });
  for (const idx of area) { const v = unitOn(s, idx); if (v && s.data.species[v.species].types.indexOf(elem) < 0) hit.push(v); }
  if (!hit.length) return;
  objectStrike(s, oi, area, { rng, emit });
  message(s, emit, 0x62, { objType: o.type });              //  damage notice, after the hits
  const effect = t.effect === undefined ? EFFECT_NONE : t.effect;
  if (effect === EFFECT_NONE) return;
  for (const v of hit) if (s.units.indexOf(v) >= 0 && v.status === 0) objectInflict(s, v, effect, rng, emit);
}

const freeSlot = (u: Unit): boolean => !u.gimmickSlots || u.gimmickSlots.some((g) => g.obj === -1);   //  != -1

/** Step-on kind 2 of every type but 0x62 (59..61, 78, 83, 90, 95, 106, 107; none placed by a map; 63 has kind 2 on class 2,
 * Which never fires by itself). Nothing when the unit has a status, has `elemA` among its types or has no free gimmick slot.
 * Else the effect, sound `w20_a`, effect `w18_b`; **only type 0x5F (95)** goes on: a message and, the unit still without a status, the move effect
 * 0x35 (53, invincible, status 8) with no source. `w14_f` is not read; the instance is not changed. */
function statusTile(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  if (u.status !== 0) return;
  if (s.data.species[u.species].types.indexOf(t.elemA) >= 0 || !freeSlot(u)) return;
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'triggered', units: [u.id] });
  if (o.type !== GT.FIREBALL_95) return;
  message(s, emit, 0xA6, { unit: u.id, objType: o.type });  //, every time
  if (u.status === 0) objectInflict(s, u, 0x35, rng, emit);
}

/** Step-on kind 2 of the gimmick 0x62 (98; 13_00). `ok` = the unit has no status and a free gimmick slot. When ok:
 * Effect `w18_c`, a first-time message, then ****: `rand(7)` picks 0x25..0x2B from (paralysis, sleep, poison, bad poison,
 * Burn, freeze, confusion) and applies it with no source; sound `w20_a`. When not ok or no status was set: the unit's shrug reaction.
 * Then always: object command 0x17 on the gimmick, a wait, and it is destroyed (pass class kept). */
function fireballStep(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'triggered', units: [u.id] });
  if (u.status === 0 && freeSlot(u)) {
    message(s, emit, 0xAA, { unit: u.id }, 0x1AC);           //, before the status draw
    objectInflict(s, u, 0x25 + randInt(rng, 7), rng, emit);
  }
  releaseObject(s, oi);
  emit({ type: 'objectDestroyed', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, item: false });
}

/** Area kind 0: only the Camera (0x71, 113; maps 16_00 and 31_04). `g` = the first live instance of its linked type `w18_d`
 * (the gimmick 116; none on 31_04, so nothing there). Candidates = g's record points in order that hold no unit
 * And have pass class 0; none -> nothing. Then (presentation: effect, effects `w18_c` / `w18_b`, the gimmick 116's
 * Commands 0x0F / 0x10 / 0x11 lifting the unit, a first-time message) the list is shuffled: for i = 0..n-1, `j = rand(n)`, swap
 * I and j (no draw for n <= 1); the unit is moved to the first cell by ****, which re-runs the arrival routine on it when the unit is
 * Not KO-flagged. Any side. The turn tick also calls this handler (4.9). */
function cameraHandler(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  if (o.type !== GT.CAMERA) return;
  const t = s.data.gimmicks!.types[o.type];
  const gi = objs.findIndex((p) => p.alive && p.type === t.linked);
  if (gi < 0) return;
  const w = s.map.w;
  const list: number[] = [];
  for (const c of objs[gi].cells) {
    const idx = c.y * w + c.x;
    if (!unitOn(s, idx) && passClass(s.map.cells[idx]) === 0) list.push(idx);
  }
  if (!list.length) return;
  if (list.length > 1) for (let i = 0; i < list.length; i++) { const j = randInt(rng, list.length); const v = list[i]; list[i] = list[j]; list[j] = v; }
  const from = { x: u.x, y: u.y };
  u.x = list[0] % w; u.y = Math.floor(list[0] / w);
  emit({ type: 'transported', unit: u.id, object: gi, kind: 'crane', from, to: { x: u.x, y: u.y } });
  message(s, emit, 0xBA, { unit: u.id, objType: objs[gi].type }, 0x1AF);   //: names the gimmick 116 (w18_d), after the carry, before the rule move
  place(s, u, rng, emit, depth + 1);
}

// ---------------------------------------------------------------------------------------------------------------------
// Holes, Treasure Boxes, gimmick 47 (step-on kind 4) and the treasure they give  [C]

const ITEM_NONE = 0x86;
const ABILITY_GOLD_3 = 0x51, ABILITY_GOLD_4 = 0x52;   //: the gold multiplier gets +3 / +4
const GRASS_BYTE = 50;                                 //  (strike power) and (heal %)

const itemValid = (s: BattleState, item: number): boolean => item >= 0 && item < ITEM_NONE && !!s.data.items && !!s.data.items[item] && s.data.items[item].valid;

const rankLimit = (s: BattleState): number => ((s.progress || 0) >= 3 ? 4 : (s.progress || 0) + 1);   //  on records 0x180..0x182
const configOf = (s: BattleState) => (s.battleConfig !== undefined && s.data.battleConfigs ? s.data.battleConfigs[s.battleConfig] : undefined);

/** Reached from with flag 0 (the creator, holes, gimmick 47): candidates = the 10 treasure ids of the battle's Map.dat
 * Record that are valid and whose rank passes the progress filter (record 0x182 -> any rank, else 0x181 ->
 * Rank < 3, else 0x180 -> rank < 2, else rank < 1); with n >= 1 the item = candidate rand(n), the instance's item := it and its byte := 0. With none: the fallback
 * (every Map.dat record lists item 0, Potion rank 0, in its even slots, so the game's data never gets there). Without data: nothing changes, no draw.
 * The unit (0x15 = none from the creator; the digging / stepping unit for holes and grass) is passed on to the fallback. RNG: one rand(n). */
function chooseItem(s: BattleState, o: GObject, rng: Rng, u?: Unit): void {
  const cfg = configOf(s);
  if (!cfg || !s.data.items) return;
  const limit = rankLimit(s);
  const cand = cfg.treasure.filter((it) => itemValid(s, it) && s.data.items![it].rank < limit);
  if (!cand.length) { fallbackItem(s, o, u, rng); return; }
  o.item = cand[randInt(rng, cand.length)];
  o.byte = 0;
}

/** The item fallback (an empty Map.dat choice, or the KO drop of a unit without a warlord, flag 1). v = the gold value
 * Of the instance's type, clamped to 254 by an unsigned compare (a negative v counts as 254); row = the number of dropTable thresholds <= v;
 * R = rand(100); class = the first column j of that row whose running sum of weights is >= r (else 0); candidates = items 0..0x85 that are valid, pass the rank
 * Filter, have PurchaseMethod == class and, for a live unit with flag +0x10 bit 22 (no warlord), the Item bit 0x14:8; item = candidate
 * Rand(n), Potion (0) with none; byte := 0. Without the table or the item data: nothing changes. RNG: rand(4), rand(100), rand(100), rand(n) when n > 0. */
function fallbackItem(s: BattleState, o: GObject, u: Unit | undefined, rng: Rng): void {
  const tab = s.data.gimmicks && s.data.gimmicks.dropTable;
  const items = s.data.items;
  if (!tab || !items) return;
  let v = goldValue(s, o.type, rng);
  if (v < 0 || v > 0xFE) v = 0xFE;
  let row = 0;
  while (row < tab.thresholds.length && v >= tab.thresholds[row]) row++;
  const r = randInt(rng, 100);
  const w = tab.weights[row];
  let cls = 0, sum = 0;
  for (let j = 0; j < w.length; j++) { sum += w[j]; if (sum >= r) { cls = j; break; } }
  const limit = rankLimit(s);
  const warlordless = !!u && !(u.warlord >= 0 && u.warlord < WARLORD_NONE);     // a valid unit slot: the KO-dropping victim counts
  const cand: number[] = [];
  for (let it = 0; it < ITEM_NONE && it < items.length; it++) {
    const d = items[it];
    if (!d.valid || d.rank >= limit || (d.purchase || 0) !== cls) continue;
    if (warlordless && !d.dropFlag) continue;
    cand.push(it);
  }
  o.item = cand.length ? cand[randInt(rng, cand.length)] : 0;
  o.byte = 0;
}

/** A side's spoils record (army inventory / gold). */
function spoilsOf(s: BattleState, side: number): { items: number[]; gold: number } {
  const sp = s.spoils || (s.spoils = {});
  return sp[side] || (sp[side] = { items: [], gold: 0 });
}

/** The player's picks at the item menus of this step (Action.choices, set by battle.ts `step` through setItemChoices), consumed in order; empty = the cursor default. */
let itemChoices: number[] = [];
export function setItemChoices(c?: number[]): void { itemChoices = c ? c.slice() : []; }

/** A valid item: when the unit's warlord holds nothing (= 0x86) and the item can be held,
 * The warlord holds it (a message). Else, for a unit of the player's army whose warlord holds a valid item and a new
 * Holdable item that differs: a message, then the item menu ([E]; the held item first, where the
 * Cursor starts), which waits until the player picks one; the new item picked -> the held one goes to the army's inventory, the warlord holds the new
 * One, a message; else the new item goes to the inventory [C, E 2026-11-01]. The Yes / No prompt behind is
 * Unreachable (its branch at tests the player flag that already required). Every other case: a message and the inventory. The pick
 * Comes from Action.choices (`itemChoices`, in menu order), default = the held item. Nothing when the army is not a kingdom (0x11 or no leader;
 * Every skirmish army is one). Not modelled: the versus mode (0x65 + 0x66, a remote pick). No RNG. */
function giveItem(s: BattleState, oi: number, u: Unit, item: number, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const held = itemOf(s, u);
  const holdable = s.data.items![item].holdable;
  if (held < 0 && holdable) {
    u.item = item;
    emit({ type: 'treasure', object: oi, objType: o.type, unit: u.id, item, to: 'held' });
    message(s, emit, 0x64, { unit: u.id, item });            //  item acquired and equipped notice
    return;
  }
  if (u.side === playerOf(s) && held >= 0 && holdable && held !== item) {
    message(s, emit, 0x65, { unit: u.id, item });            //, before the menu
    const swap = itemChoices.length > 0 && itemChoices.shift() === item;
    emit({ type: 'itemChoice', object: oi, unit: u.id, held, found: item, pick: swap ? item : held });
    if (swap) {
      spoilsOf(s, u.side).items.push(held);
      u.item = item;
      emit({ type: 'treasure', object: oi, objType: o.type, unit: u.id, item, to: 'held', swapped: held });
      message(s, emit, 0x68, { unit: u.id, item });          //  equipped notice
    } else {
      spoilsOf(s, u.side).items.push(item);
      emit({ type: 'treasure', object: oi, objType: o.type, unit: u.id, item, to: 'inventory' });
    }
    return;
  }
  spoilsOf(s, u.side).items.push(item);
  emit({ type: 'treasure', object: oi, objType: o.type, unit: u.id, item, to: 'inventory' });
  message(s, emit, 0x65, { unit: u.id, item });              //  item acquired notice
}

/** No valid item: gold. k = rand(3); m = 1, then k times m = m * state * rand(3) (every draw is made); the multiplier
 * Is max(2, m + 3 for ability 0x51 / + 4 for 0x52), 2 for the gimmick 108 (0x6C); gold = floor(multiplier * byte * 10 / 2). The army's gold grows by it (
 * Message 0x6A). RNG: 1 + k draws of rand(3). */
function giveGold(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  const k = randInt(rng, 3);
  let m = 1;
  for (let i = 0; i < k; i++) m = m * o.state * randInt(rng, 3);
  const ab = abilityOf(s.data, u);
  let mult = m + (ab === ABILITY_GOLD_3 ? 3 : ab === ABILITY_GOLD_4 ? 4 : 0);
  if (mult < 2) mult = 2;
  if (o.type === GT.ROULETTE) mult = 2;
  const gold = Math.floor((mult * byteOf(o, t) * 10) / 2);
  spoilsOf(s, u.side).gold += gold;
  emit({ type: 'treasure', object: oi, objType: o.type, unit: u.id, item: -1, gold, to: 'inventory' });
  if (o.type !== GT.ROULETTE) message(s, emit, 0x6A, { unit: u.id, gold });   //  gold acquired notice (not for 0x6C)
}

/** . gimmick 47 reads its outcome from the instance byte: 0 -> byte:= 50 and objectHeal (50 % of max HP); 1 -> full
 * Heal; 2 -> move effect 0x27 poison, else 0x2B confusion. The grass handler always resets the byte to 0 first (chooseItem), so only
 * Outcome 0 is reachable and only it is modelled. Any other type: a valid item id -> giveItem, else giveGold. */
function giveTreasure(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  if (o.type === GT.GIMMICK_47) {
    if (byteOf(o, s.data.gimmicks!.types[o.type]) !== 0) return;   // [C] outcomes 1..3 unreachable (see above)
    message(s, emit, 0x7E, { unit: u.id, objType: o.type });      //: 0x7E + outcome, after the effect, before the outcome
    o.byte = GRASS_BYTE;
    objectHeal(s, oi, u, emit);
    return;
  }
  const item = o.item === undefined ? ITEM_NONE : o.item;
  if (itemValid(s, item)) giveItem(s, oi, u, item, emit);
  else giveGold(s, oi, u, rng, emit);
}

/** (Holes 9 / 10). State 0: effect `w18_c` and the treasure. State != 0: rand(10), the treasure only on 0 (a message). The treasure (giveTreasure)
 * Is the instance's current item: the one the creator chose at spawn (spawnItem), gold only when it is 0x86 (a scenario override, or no Map.dat data:
 * Byte = initByte 35 / 100); then state:= 1 and chooseItem picks the item the next lucky dig gives. A hidden hole (active flag 0) with a prop appears (active:= 1). RNG: rand(10) on later visits, the gold / choice draws. */
function holeHandler(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  if (!o.alive) return;
  if (o.state !== 0 && randInt(rng, 10) !== 0) return;
  if (o.state !== 0) message(s, emit, 0x61);                 //  nothing-happened notice
  giveTreasure(s, oi, u, rng, emit);
  o.state = 1;
  chooseItem(s, o, rng, u);
  if (!o.lift && s.data.gimmicks!.types[o.type].objA !== NO_PROP) setObjectLift(s, oi, true);
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'dug', units: [u.id] });
}

/** (Treasure Boxes 12, 13, 14): the prop is detached, the treasure (giveTreasure: the item the creator chose at spawn;
 * Gold when it is 0x86: byte 50 -> 500, type 14 13 -> 130), then the instance is reset (pass class untouched). One use. */
function boxHandler(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  if (!o.alive) return;
  emit({ type: 'objectDestroyed', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, item: false });   // the prop goes first (no open animation)
  giveTreasure(s, oi, u, rng, emit);
  releaseObject(s, oi);
}

/** (gimmick 47): the press (object command 0, its sound), then rand(5): 0 -> byte:= 50 and: the units in the
 * Object's area (GimmickRange[0] = its own cell) whose types do not include elemA (31 = none) are collected and, with any, the object attacks its area
 * (with no list uses the area itself; power = byte 50, elemA 31 neutral); its `effect` 0x40 inflicts nothing. Else chooseItem then
 * GiveTreasure (the 50 % heal). The grass stays. RNG: rand(5), then the hit's draws or the choice's rand(n). */
function grassHandler(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  if (!o.alive) return;
  const t = s.data.gimmicks!.types[o.type];
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'pressed', units: [u.id] });
  if (randInt(rng, 5) === 0) {
    o.byte = GRASS_BYTE;
    areaStrike(s, oi, u, t.elemA, rng, emit);
    return;
  }
  chooseItem(s, o, rng, u);
  giveTreasure(s, oi, u, rng, emit);
}

// ---------------------------------------------------------------------------------------------------------------------
// KO drop of Treasure Boxes  [C]

const POOL_SIZE = 0x60;          // 96 instance slots (a free slot exists)
const WARLORD_NONE = 0xFC;       //: the unit's warlord instance -> its BaseBushou record id, 0xFC = none (core Unit.warlord, -1 = none)
const GOLD_LEVEL = 4;            //: L = 4 unless battle +4 bit 7 [L: never set in a skirmish; else G30 record / 100 + 1]
// 3 x 3 offsets of the stack table, in table order
const DROP_OFS: [number, number][] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

/** The gold base of a dropped gold box. A = trunc(sum / count) of unitStrength over every live unit, both armies;
 * W = the type's initByte; r = rand(4), negated when rand(100) < 50; v = r + floor(floor(floor((A * (A + 200) + w * 4000) / 1000) * w / 30)
 *  * (L + 9) / 10); byte = v clamped by unsigned compares: 0 -> 1, above 254 or negative -> 254. RNG: rand(4), rand(100). */
function goldBoxByte(s: BattleState, type: number, rng: Rng): number {
  const v = goldValue(s, type, rng);
  return v < 0 || v > 254 ? 254 : Math.max(1, v);
}

/** Unclamped (its callers clamp: to 1..254, the fallback to <= 254). */
function goldValue(s: BattleState, type: number, rng: Rng): number {
  const live = s.units.filter((v) => v.hp > 0);
  const A = live.length ? Math.trunc(live.reduce((n, v) => n + unitStrength(s.data, v), 0) / live.length) : 0;
  const w = s.data.gimmicks!.types[type].initByte;
  let r = randInt(rng, 4);
  if (randInt(rng, 100) < 50) r = -r;
  return r + Math.floor((Math.floor((Math.floor((A * (A + 200) + w * 4000) / 1000) * w) / 30) * (GOLD_LEVEL + 9)) / 10);
}

const playerOf = (s: BattleState): number => s.playerSide || 0;

/** After setCell: the arrival routine unless the battle is over (ctx +0x75A8). The ROM's banner pick-up
 * And banner victory check that run before it are removed. */
function place(s: BattleState, u: Unit, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  if (s.over) return;
  if (depth < MAX_ARRIVAL_DEPTH) arrive(s, u, rng, emit, depth);
}

/** A defeated unit drops Treasure Boxes. Callers (all skipped in the versus mode, all only for a victim outside the
 * Player's army): the attack executor's post-attack loop (unit attacks, and object attacks with no killer), the status damage KO
 * Kind 3 from (no killer), Explode (not modelled). Nothing when event flag 0x2C is set (Setup.noTreasure), when the victim's army
 * Has no other live unit and side slot 0's win-condition type (winTypeA) is 0, or when killer and victim share an army.
 * Cells: the 3 x 3 around the victim in table order, on the board, not a record point of a gimmick 54, with no unit and no
 * Registered instance, pass class 0 or 3; score (u32) = 0xFFFFFFFF on the victim's own cell, else (255 - Manhattan distance to the killer (
 * 0 without one)) << 16 plus 0x10 for pass class 0, or 1 when a killer's type is the cell's terrain id (class 3: water for a Water type); stable sort,
 * Descending (comparator with flag 0). Boxes: 1, or 2 when the killer has skill effect 0x1E and there are 2+ cells. Each box is
 * A new type-14 instance (state 0, active, facing 0, mode 0, counter 0x1F) on the next cell: item = the victim's held item when valid (byte 0; the victim loses it,
 * So a second box is gold), else: a victim with a warlord gets a gold box (goldBoxByte), one without
 * (fallbackItem). Presentation: sound 0x2F, the prop thrown from the victim's cell, wait. */
export function koDrop(s: BattleState, killer: Unit | undefined, victim: Unit, rng: Rng, emit: (e: BattleEvent) => void): void {
  if (!gimmicksOn(s) || !s.data.gimmicks || s.noTreasure) return;
  if (victim.side === (s.playerSide || 0)) return;
  if (!s.units.some((v) => v.side === victim.side && v.id !== victim.id && v.hp > 0)) return;   //: last unit of a kill-all battle (every battle is kill-all: the banner win types are removed)
  if (killer && killer.side === victim.side) return;
  const objs = s.objects as GObject[];
  const { w, h } = s.map;
  const iced = new Set<number>();
  for (const o of objs) if (o.alive && o.type === GT.GIMMICK_54) for (const c of o.cells) if (iced.size < 0x14) iced.add(c.y * w + c.x);
  const home = victim.y * w + victim.x;
  const types = killer ? s.data.species[killer.species].types.filter((ty) => ty < 0x11) : [];
  const cand: { idx: number; score: number }[] = [];
  for (const [dx, dy] of DROP_OFS) {
    const x = victim.x + dx, y = victim.y + dy;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const idx = y * w + x;
    const c = s.map.cells[idx];
    if (iced.has(idx) || unitAt(s, x, y) || c.i !== undefined) continue;
    const cls = passClass(c);
    if (cls !== 0 && cls !== 3) continue;
    let score: number;
    if (idx === home) score = 0xFFFFFFFF;
    else {
      const dist = killer ? Math.abs(killer.x - x) + Math.abs(killer.y - y) : 0;
      score = (255 - dist) * 0x10000 + (cls === 0 ? 0x10 : types.indexOf(c.t) >= 0 ? 1 : 0);
    }
    cand.push({ idx, score });
  }
  if (!cand.length) return;
  cand.sort((a, b) => b.score - a.score);   // Array.prototype.sort is stable
  const boxes = killer && cand.length >= 2 && skillsOn(s) && hasSkillEffect(s, killer, SE.TREASURE) ? 2 : 1;
  let held = itemOf(s, victim);
  for (let b = 0; b < boxes; b++) {
    if (objs.filter((o) => o.alive).length >= POOL_SIZE) continue;
    const idx = cand[b].idx;
    const cell = cellOf(s, idx);
    const o: GObject = { type: GT.BOX_DROP, x: cell.x, y: cell.y, facing: 0, mode: 0, cells: [], params: [], state: 0, lift: true, alive: true, foot: [idx], handle: HANDLE_NONE };
    objs.push(o);
    const oi = objs.length - 1;
    registerCell(s, idx, oi);
    if (itemValid(s, held)) {
      o.item = held; o.byte = 0;
      victim.item = -1; held = -1;
    } else if (victim.warlord >= 0 && victim.warlord < WARLORD_NONE) {
      o.byte = goldBoxByte(s, o.type, rng); o.item = ITEM_NONE;
    } else fallbackItem(s, o, victim, rng);      //  flag 1 without a BaseBushou warlord
    emit({ type: 'objectCreated', object: oi, objType: o.type, cell, from: { x: victim.x, y: victim.y }, unit: victim.id, item: o.item === ITEM_NONE || o.item === undefined ? -1 : o.item, byte: byteOf(o, s.data.gimmicks.types[o.type]), reason: 'drop' });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Gimmick 92, gimmicks, gimmick 41  [C]

/** Shared by the switch handlers: the switch's active flag:= 1 and object command 0 (its press plays once); the rest is
 * Presentation (the unit's hop, sound w20_b + 0x22). */
function pressSwitch(s: BattleState, oi: number, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  setObjectLift(s, oi, true);
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'pressed' });
}

/** (step-on kind 10, type 92; the dispatcher calls it directly). Nothing unless the switch's record mode is 2 and its state 0.
 * The press (pressSwitch), then for each record point k (count, cell) holding a registered instance: the debris-style effect,
 * The instance's joint animation 0 (a gimmick 91 opens), its sound, a wait for the animation and the point cell's pass
 * Class:= 0. Then flag 0x5B and a message (presentation) and EVERY live instance of type 91 (gimmick 91) or 92 (gimmick 92) in pool order is
 * Destroyed, which leaves the pass class alone. So one press opens the doors on its points and removes all doors
 * And all door switches of the map (12_00: three switches share the same three doors). `w18_d` (93, Boulder) is not read. No RNG. */
function gimmick92(s: BattleState, oi: number, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  const sw = objs[oi];
  if (sw.mode !== 2 || sw.state !== 0) return;
  pressSwitch(s, oi, emit);
  const changed: { x: number; y: number; terrain: number; passClass: number }[] = [];
  for (const c of sw.cells) {
    if (!inBounds(s, c.x, c.y)) continue;
    const idx = c.y * s.map.w + c.x;
    const di = s.map.cells[idx].i;
    if (di === undefined || !objs[di].alive) continue;
    const d = objs[di];
    emit({ type: 'objectChanged', object: di, objType: d.type, cell: { x: d.x, y: d.y }, state: d.state, lift: d.lift, reason: 'opened' });
    patchCell(s, idx, { g: 0 });
    changed.push({ x: c.x, y: c.y, terrain: s.map.cells[idx].t, passClass: 0 });
  }
  if (changed.length) emit({ type: 'terrainChanged', cells: changed, reason: 'door' });
  message(s, emit, 0x6B, { objType: GT.GIMMICK_91 });       //  door-opened notice with the constant 0x5B, before the doors are removed
  objs.forEach((p, pi) => {
    if (!p.alive || (p.type !== GT.GIMMICK_91 && p.type !== GT.GIMMICK_92)) return;
    releaseObject(s, pi);
    emit({ type: 'objectDestroyed', object: pi, objType: p.type, cell: { x: p.x, y: p.y }, item: false });
  });
}

/** (step-on kind 1 for the gimmicks 40, 121, 122, 123, 128). The press (pressSwitch; the switch stays live and can be pressed again), the
 * Effect and message `w18_c` on record point 0 and the effect on point 1 (presentation), then the struck cells are points 1..N-1: when any of them holds
 * A unit with ability 0x19 Lightningrod, only the Lightningrod units are struck (message `w18_b` on
 * Their cells, else on every point), otherwise every unit on those points. The switch instance attacks them in point order (
 * Object damage with its elemA 3 Electric and initByte 50, move 0x8F; objectAttack). Counter is presentation. No other RNG. */
function gimmick40(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  pressSwitch(s, oi, emit);
  const area = o.cells.slice(1).filter((c) => inBounds(s, c.x, c.y));
  const rod = (c: Pos): boolean => { const v = unitAt(s, c.x, c.y); return !!v && abilityOf(s.data, v) === AB.LIGHTNINGROD; };
  const anyRod = area.some(rod);
  emit({ type: 'objectStrike', object: oi, objType: o.type, cells: area.map((c) => ({ x: c.x, y: c.y })) });
  objectStrike(s, oi, area.filter((c) => !!unitAt(s, c.x, c.y) && (!anyRod || rod(c))).map((c) => c.y * s.map.w + c.x), { rng, emit });
}

/** (step-on kind 0 for type 22 Trap and type 86 Switch, the hidden "fence" switch of 11_00 / 11_01). `slot` = the unit's first free gimmick slot.
 * When the unit flies / levitates, has the object's `elemA` among its types (31 = none for both types) or has no free slot: a Trap does nothing
 * (a message), a Switch 86 is only pressed (with flag 1: active flag:= 1, its press, a message). Else: a Trap's active flag:= 1 (it appears); a Switch 86 is
 * Pressed and its state:= 1 (drawn as objB 74, the fence), object command 0x14; the slot takes the instance with value 2; messages
 * `w18_b` and 0x74 / 0x9E (presentation); and the unit's "acted" flag:= 1: its action ends on the cell. A unit holding a Trap / Switch 86 in a slot
 * Cannot be commanded or move (abilities.ts objectHeld) until the phase start releases it (gimmickPhaseStart). No RNG. */
function trapHandler(s: BattleState, oi: number, u: Unit, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  const slots = u.gimmickSlots || (u.gimmickSlots = [{ obj: -1, value: 0 }, { obj: -1, value: 0 }, { obj: -1, value: 0 }, { obj: -1, value: 0 }]);
  const free = slots.findIndex((g) => g.obj < 0);
  if (flies(s, u) || s.data.species[u.species].types.indexOf(t.elemA) >= 0 || free < 0) {
    if (o.type === GT.FENCE_SWITCH) pressSwitch(s, oi, emit);
    message(s, emit, 0x60);                                  // nothing-happened notice: (Trap), (the Switch's press with flag 1)
    return;
  }
  setObjectLift(s, oi, true);
  if (o.type === GT.FENCE_SWITCH) o.state = 1;
  slots[free] = { obj: oi, value: 2 };
  u.hasActed = true; u.hasMoved = true;
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'sprung', units: [u.id] });
  message(s, emit, o.type === GT.TRAP ? 0x74 : 0x9E, { unit: u.id, objType: o.type });   //, every time
}

/** Gimmick part of the phase start of army `side`, after the cure processor. `countdown`: also run the slot countdown (every slot value
 * >= 1 minus 1) when abilities.ts turnStartTimers did not (it holds it for the ability rules). Then, units in state order:
 * - release: each slot whose value is 0 and holds a valid instance: a Trap (0x16) frees the slot (0x60) and the instance registered on the UNIT's cell is
 * Destroyed (effect `w18_c`, a message); a Switch 86 (0x56) frees the slot (object command 0x15, a message; the fence stays,
 * State 1); type 90 (0x5A) frees the slot (a message). Other types (the gimmick) keep their slot.
 * - hold: a unit with a slot of value != 0 holding a Trap / Switch 86 gets its "acted" flag: it skips the phase.
 * So a trap sprung in the unit's own phase (value 2) holds it through its next phase and releases it at the start of the one after. No RNG. */
export function gimmickPhaseStart(s: BattleState, side: number, countdown: boolean, emit: (e: BattleEvent) => void): void {
  if (!gimmicksOn(s)) return;
  const objs = s.objects as GObject[];
  for (const u of s.units) {
    if (u.side !== side || !u.gimmickSlots) continue;
    if (countdown) for (const g of u.gimmickSlots) if (g.value >= 1) g.value--;
    for (const g of u.gimmickSlots) {
      const o = g.obj >= 0 ? objs[g.obj] : undefined;
      if (g.value !== 0 || !o || !o.alive) continue;
      if (o.type === GT.TRAP) {
        const gi = g.obj;
        g.obj = -1;
        emit({ type: 'objectChanged', object: gi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'released', units: [u.id] });
        const here = s.map.cells[u.y * s.map.w + u.x].i;
        if (here !== undefined && objs[here].alive) {
          const h = objs[here];
          releaseObject(s, here);
          emit({ type: 'objectDestroyed', object: here, objType: h.type, cell: { x: h.x, y: h.y }, item: false });
        }
        message(s, emit, 0x75, { unit: u.id, objType: GT.TRAP });                      // 
      } else if (o.type === GT.FENCE_SWITCH || o.type === GT.SLOT_90) {
        const gi = g.obj;
        g.obj = -1;
        emit({ type: 'objectChanged', object: gi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'released', units: [u.id] });
        message(s, emit, o.type === GT.FENCE_SWITCH ? 0x9F : 0xA4, { unit: u.id, objType: o.type });   //  /
      }
    }
  }
  for (const u of s.units) {
    if (u.side !== side || !u.gimmickSlots) continue;
    const held = u.gimmickSlots.some((g) => g.value !== 0 && g.obj >= 0 && objs[g.obj] && objs[g.obj].alive && (objs[g.obj].type === GT.TRAP || objs[g.obj].type === GT.FENCE_SWITCH));
    if (!held) continue;
    u.hasActed = true; u.hasMoved = true;
    emit({ type: 'actionSkipped', unit: u.id, reason: 'trapped' });
  }
}

/** The gimmick 41 (type 41) in the turn tick's second loop when its counter is 0. Candidates = its record points in order (all of them, point 0
 * Included) that are empty or hold a unit of the army of turn slot 0 (vs; the player's side, rules.turnOrder[0]). With any: up to
 * Min(n, 3) are struck: the list is shuffled by (for n >= 2: for i = 0..n-1, swap entries i and rand(n)) and the first ones are taken, each an object
 * Attack of the system (Electric, initByte 80) when a unit stands there (effects `w18_c` / `w18_b`; a first-time message: presentation).
 * Always: counter:= 2 + rand(4). */
function gimmick41(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const player = s.rules.turnOrder[0];
  const list: Pos[] = [];
  for (const c of o.cells) {
    if (!inBounds(s, c.x, c.y)) continue;
    const v = unitAt(s, c.x, c.y);
    if (!v || v.side === player) list.push(c);
  }
  if (list.length) {
    const n = Math.min(list.length, 3);
    if (list.length > 1) for (let i = 0; i < list.length; i++) { const j = randInt(rng, list.length); const tmp = list[j]; list[j] = list[i]; list[i] = tmp; }
    const struck = list.slice(0, n);
    emit({ type: 'objectStrike', object: oi, objType: o.type, cells: struck.map((c) => ({ x: c.x, y: c.y })) });
    message(s, emit, 0x79, { objType: o.type }, 0x194);      //, after the pan and the w18_c effect, before the strikes
    objectStrike(s, oi, struck.map((c) => c.y * s.map.w + c.x), { rng, emit }, (idx) => !unitOn(s, idx));
  }
  o.handle = 2 + randInt(rng, 4);
}

// ---------------------------------------------------------------------------------------------------------------------
// Turn tick handlers  [C, 2026-11-01; not observed: no battle state reaches these maps]

/** For i = 0..n-1 swap entries i and rand(n); nothing for n <= 1 (n draws). */
function shuffleList<T>(list: T[], rng: Rng): void {
  const n = list.length;
  if (n <= 1) return;
  for (let i = 0; i < n; i++) { const j = randInt(rng, n); const tmp = list[i]; list[i] = list[j]; list[j] = tmp; }
}

/** 0 when `to` lies at a smaller y, 2 at a larger y, else 1 when x grows, else 3. */
function faceTo(a: Pos, b: Pos): number {
  if (b.y < a.y) return 0;
  if (b.y > a.y) return 2;
  return b.x > a.x ? 1 : 3;
}

const pointIdx = (s: BattleState, o: GObject): number[] => o.cells.filter((c) => inBounds(s, c.x, c.y)).map((c) => c.y * s.map.w + c.x);
const instOn = (s: BattleState, idx: number): number | undefined => s.map.cells[idx].i;
const POINT_VARIANT = [0, 0, 1, 2, 3, 4];   //  /: the prop variant of node type 100 + k

/** -> creator: the LOWEST free pool slot (a reset slot has
 * Type 0x94), registered on the cell (pass class untouched), mode 3 with point byte 0 = `param` (the prop variant), state = initState, facing 0, the counter by the
 * Creator rule (initialCounter, may draw); param -1 sets no mode / point byte. Returns the slot, -1 when the pool is full. */
function createObject(s: BattleState, type: number, idx: number, param: number, rng: Rng): number {
  const objs = s.objects as GObject[];
  const t = s.data.gimmicks!.types[type];
  let oi = objs.findIndex((o) => !o.alive);
  if (oi < 0) { if (objs.length >= POOL_SIZE) return -1; oi = objs.length; }
  const cell = cellOf(s, idx);
  // Param -1 (gimmick 112's fences): no mode 3 / point byte (tests param != -1); the reset slot's mode 0 [L: the reset value is not checked]
  objs[oi] = { type, x: cell.x, y: cell.y, facing: 0, mode: param < 0 ? 0 : 3, cells: [], params: param < 0 ? [] : [param], state: t.initState, lift: true, alive: true, foot: [idx] };
  objs[oi].handle = initialCounter(t, type, rng);
  spawnItem(s, objs[oi], rng);
  patchCell(s, idx, { o: type, i: oi });
  setCellLift(s, idx, liftHeight(s.data, objs[oi]));
  return oi;
}

/** Move an instance to `dest`: keeps both pass classes (gimmick); writes class 0 on the old
 * Cell and 1 on the new one (Camera, Statue). */
function shiftObject(s: BattleState, oi: number, dest: number, solid: boolean): void {
  const o = (s.objects as GObject[])[oi];
  const old = o.y * s.map.w + o.x;
  releaseObject(s, oi);
  o.alive = true;
  if (solid) patchCell(s, old, { g: 0 });
  const c = cellOf(s, dest);
  o.x = c.x; o.y = c.y; o.foot = [dest];
  patchCell(s, dest, solid ? { o: o.type, i: oi, g: 1 } : { o: o.type, i: oi });
  setCellLift(s, dest, liftHeight(s.data, o));
}

/** A unit relocated by a tick handler: = setCell, then the arrival routine on the new cell (4.6a). */
function relocate(s: BattleState, u: Unit, oi: number, dest: number, kind: 'ice' | 'roulette' | 'gust', rng: Rng, emit: (e: BattleEvent) => void, depth = 0): void {
  const from = { x: u.x, y: u.y };
  u.x = dest % s.map.w; u.y = Math.floor(dest / s.map.w);
  emit({ type: 'transported', unit: u.id, object: oi, kind, from, to: { x: u.x, y: u.y } });
  place(s, u, rng, emit, depth + 1);
}

/** Volcano 27, (first loop, new counter 0): its record points are shuffled; walking them in that order each cell rolls a strike (a unit there:
 * Rand(2) != 0, an empty cell: rand(3) > 1), forced for the last four entries (i > n - 5) and for every cell when n <= 5; a struck cell gets the effect and, when a
 * Unit stands there, the Volcano's object attack (Fire, initByte 80), each its own executor run (with one cell); at most 5 strikes. Always: counter:=
 * 2 + rand(2). RNG: the shuffle, per visited cell its roll then the attack's draws, the counter. */
function volcano(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const list = pointIdx(s, o);
  const n = list.length;
  shuffleList(list, rng);
  let hits = 0;
  for (let i = 0; i < n && hits < 5; i++) {
    const idx = list[i];
    let strike = unitOn(s, idx) ? randInt(rng, 2) !== 0 : randInt(rng, 3) > 1;
    if (n <= 5 || i > n - 5) strike = true;
    if (!strike) continue;
    emit({ type: 'objectStrike', object: oi, objType: o.type, cells: [cellOf(s, idx)] });
    if (unitOn(s, idx)) objectStrike(s, oi, [idx], { rng, emit });
    hits++;
  }
  o.handle = 2 + randInt(rng, 2);
}

/** Gimmick 26: a clock on its own cell. State 0 (burning) -> 1: terrain 27, pass class 0, counter:= 2 + rand(2). State 2 (marked by
 * The first loop at counter 1) -> 0 unless a unit stands there (then retried every tick): terrain 1, pass class 2, counter := 3 + rand(3). State 1: nothing (a pillar
 * Burnt by an attack with one tick left therefore stays burnt). Pillar 25 has no tick handler. No unit is hurt. */
function pillarTick(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const idx = o.y * s.map.w + o.x;
  let terrain: number, cls: number, reason: 'burnt' | 'relit';
  if (o.state === 2) {
    if (unitOn(s, idx)) return;
    o.state = 0; terrain = TERRAIN_FIRE; cls = 2; reason = 'relit';
    o.handle = 3 + randInt(rng, 3);
  } else if (o.state === 0) {
    o.state = 1; terrain = TERRAIN_PLAIN; cls = 0; reason = 'burnt';
    o.handle = 2 + randInt(rng, 2);
  } else return;
  patchCell(s, idx, { t: terrain, g: cls });
  emit({ type: 'terrainChanged', cells: [{ ...cellOf(s, idx), terrain, passClass: cls }], reason });
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason, tick: true });
}

/** Gimmick 54, step-on (class 0, kind 0 by type; fliers are skipped by the dispatcher, `w1c_h`)
 * Nothing while ctx +0xBEE4 bit 0 is set (the rider's own nested arrival), or when any record point other than the ice's own cell holds an instance
 * Or any point holds a live unit other than the stepping one. The ice drifts forward along its points
 * 1..n-1 when the unit stands on point 0, else backward n-2..0. Per step the cell it leaves becomes
 * Water (terrain 2, pass class 3), the new one ice (terrain 27, pass class 0), and it plays command 0x0E (a flat glide at the new cell's height)
 * Over v frames, v = 6, 10, 14, 18, 20, 20... (+4 per step, capped 0x14), with the unit's actor attached to its prop and the command's wait. After at
 * Least one step the unit is placed on the ice's cell under bit 0 by (arrival). Then the first-time
 * A message and a 20-frame wait. No RNG; the instance's state, lift and counter are not touched.
 * With no record points (30_01, n = 0) pt(0) is the 0 the instance reset writes: no blocking test, no step, only a 0-tick pan to
 * Cell 0 (not emitted) and the message. */
function gimmick54(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  if (bit0Busy) return;
  const o = (s.objects as GObject[])[oi];
  const w = s.map.w, own = o.y * w + o.x;
  const pts = pointIdx(s, o), n = pts.length;
  for (const c of pts) {
    if (instOn(s, c) !== undefined && c !== own) return;
    const v = unitOn(s, c);
    if (v && v !== u) return;
  }
  const back = n > 0 && pts[0] !== u.y * w + u.x;
  const path: number[] = [];
  for (let k = 1; k < n; k++) path.push(pts[back ? n - 1 - k : k]);
  const from = cellOf(s, own);
  if (path.length) {
    emit({ type: 'objectMoved', object: oi, objType: o.type, from, path: path.map((c) => cellOf(s, c)), facing: o.facing, rider: u.id });
    for (const c of path) driftObject(s, oi, c);
    const end = path[path.length - 1];
    emit({ type: 'terrainChanged', cells: [{ ...from, terrain: TERRAIN_WATER, passClass: 3 }, { ...cellOf(s, end), terrain: TERRAIN_PLAIN, passClass: 0 }], reason: 'ice' });
    const was = { x: u.x, y: u.y };
    u.x = end % w; u.y = Math.floor(end / w);
    emit({ type: 'transported', unit: u.id, object: oi, kind: 'drift', from: was, to: { x: u.x, y: u.y } });
    bit0Busy = true;
    try { place(s, u, rng, emit, depth + 1); } finally { bit0Busy = false; }
  }
  message(s, emit, 0x87, { unit: u.id, objType: o.type }, 0x1A0);   //, after the placement
}

/** One step of the gimmick 54: the old cell gets pass class 3 and water terrain and
 * Loses the registration; the instance is set on `dest` and registered there, which gets ice terrain 27 and pass class 0. */
function driftObject(s: BattleState, oi: number, dest: number): void {
  const o = (s.objects as GObject[])[oi];
  const old = o.y * s.map.w + o.x;
  releaseObject(s, oi);
  o.alive = true;
  patchCell(s, old, { g: 3, t: TERRAIN_WATER });
  o.x = dest % s.map.w; o.y = Math.floor(dest / s.map.w);
  o.foot = [dest];
  registerCell(s, dest, oi);
  patchCell(s, dest, { g: 0, t: TERRAIN_PLAIN });
}

/** Gimmick 51, step-on (class 0, kind 0 by type; fliers are skipped by the dispatcher, `w1c_h`): nothing for an Ice-type unit or an inactive ice.
 * Intact (state 0): it cracks (state 1). Cracked: a unit without the Water type is shoved to a random cell of the ice's area that holds no unit and that
 * It can stand on, rand(m) (no candidate: nothing at all happens); the ice breaks: state 2, inactive, counter:= 2 + rand(5), terrain 2 (water) and pass
 * Class 3 on its cell; the shoved unit arrives at its cell. A Water-type unit stays and swims. */
function thinIceStep(s: BattleState, oi: number, u: Unit, rng: Rng, emit: (e: BattleEvent) => void, depth: number): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  const types = s.data.species[u.species].types;
  if (types.indexOf(t.elemA) >= 0 || !o.lift) return;
  let dest = -1;
  if (o.state !== 0 && types.indexOf(TYPE.WATER) < 0) {
    const cand = maskCells(s.data, s.map.w, s.map.h, s.data.gimmicks!.ranges[t.area] || 0, o.x, o.y, o.facing)
      .filter((idx) => !unitOn(s, idx) && enterable(s, u, idx));
    if (!cand.length) return;
    dest = cand[randInt(rng, cand.length)];
  }
  const cell = { x: o.x, y: o.y };
  if (o.state === 0) {
    o.state = 1;
    emit({ type: 'objectChanged', object: oi, objType: o.type, cell, state: o.state, lift: o.lift, reason: 'cracked' });
    message(s, emit, 0x84, { objType: o.type });             //, every time
    return;
  }
  o.state = 2; o.lift = false;
  refreshLift(s, oi);
  o.handle = 2 + randInt(rng, 5);
  const idx = o.y * s.map.w + o.x;
  patchCell(s, idx, { t: TERRAIN_WATER, g: 3 });
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell, state: o.state, lift: o.lift, reason: 'broken' });
  emit({ type: 'terrainChanged', cells: [{ ...cell, terrain: TERRAIN_WATER, passClass: 3 }], reason: 'ice' });
  message(s, emit, 0x85, { objType: o.type });               //, every time, before the shove
  if (dest >= 0) relocate(s, u, oi, dest, 'ice', rng, emit, depth);
}

/** Gimmick 51 tick: a broken ice (state 2) with no unit on its cell re-forms: state 0, active, terrain 27, pass class 0. The counter is not rewritten. */
function thinIceTick(s: BattleState, oi: number, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const idx = o.y * s.map.w + o.x;
  if (o.state !== 2 || unitOn(s, idx)) return;
  o.state = 0; o.lift = true;
  refreshLift(s, oi);
  patchCell(s, idx, { t: TERRAIN_PLAIN, g: 0 });
  emit({ type: 'terrainChanged', cells: [{ ...cellOf(s, idx), terrain: TERRAIN_PLAIN, passClass: 0 }], reason: 'ice' });
  emit({ type: 'objectChanged', object: oi, objType: o.type, cell: { x: o.x, y: o.y }, state: o.state, lift: o.lift, reason: 'refrozen' });
  message(s, emit, 0x86, { objType: o.type }, 0x196);        // 
}

/** Vine 44 / gimmick 75: the head and its two segment instances (45 / 46, 76 / 77), found as the instances registered on its point cells 0 and 1.
 * Head state 0: extend (no occupancy test): the three cells pass class 0, the three instances active, state 1. Else retract unless a unit stands on any of the three
 * Cells (then retried next tick): pass class 1, state 0, and for the Vine the parts become inactive (the bridge keeps them drawn). The counter is never written, so it
 * Toggles every tick from tick 1. No RNG. */
function vineTick(s: BattleState, oi: number, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  const pts = pointIdx(s, o).slice(0, 2);
  const head = o.y * s.map.w + o.x;
  if (pts.length < 2 || instOn(s, pts[0]) === undefined) return;
  const extend = o.state === 0;
  if (!extend && [head, ...pts].some((idx) => unitOn(s, idx))) return;
  const parts: [number, number][] = [[head, oi], [pts[0], instOn(s, pts[0])!], [pts[1], instOn(s, pts[1]) ?? -1]];
  if (!extend) parts.reverse();             // the retract plays segment 1, segment 0, then the head (..)
  const changed: { x: number; y: number; terrain: number; passClass: number }[] = [];
  for (const [idx, pi] of parts) {
    patchCell(s, idx, { g: extend ? 0 : 1 });
    changed.push({ ...cellOf(s, idx), terrain: s.map.cells[idx].t, passClass: extend ? 0 : 1 });
    if (pi < 0) continue;
    const p = objs[pi];
    p.state = extend ? 1 : 0;
    if (extend) p.lift = true; else if (o.type === GT.VINE) p.lift = false;
    refreshLift(s, pi);
    emit({ type: 'objectChanged', object: pi, objType: p.type, cell: { x: p.x, y: p.y }, state: p.state, lift: p.lift, reason: extend ? 'extended' : 'retracted' });
  }
  emit({ type: 'terrainChanged', cells: changed, reason: 'bridge' });
  if (extend) message(s, emit, 0x7D, { objType: o.type }, 0x195);   //, the extend half only
}

/** Gimmick spawner 94, (third loop, every tick): with at most 2 live gimmicks, the point cells with no instance, no unit and pass
 * Class 0 are shuffled and a gimmick (98) is created on the first; its counter:= 0, so it moves from the next tick. RNG: the shuffle. */
function fireballSpawn(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  if (objs.filter((o) => o.alive && o.type === GT.FIREBALL_98).length > 2) return;
  const cand = pointIdx(s, objs[oi]).filter((idx) => instOn(s, idx) === undefined && !unitOn(s, idx) && passClass(s.map.cells[idx]) === 0);
  if (!cand.length) return;
  shuffleList(cand, rng);
  const f = createObject(s, GT.FIREBALL_98, cand[0], 0, rng);
  if (f < 0) return;
  objs[f].handle = 0;
  const cell = cellOf(s, cand[0]);
  emit({ type: 'objectCreated', object: f, objType: GT.FIREBALL_98, cell, from: cell, unit: -1, item: -1, byte: byteOf(objs[f], s.data.gimmicks!.types[GT.FIREBALL_98]), reason: 'spawn' });
}

/** Pokemari Ball dropper 88, (map 11_00 H.4e): nothing while 4 or more Pokemari Balls (87) exist (counts
 * The slots of that type). The dropper's record points with no instance and no unit are listed; none -> nothing. Then r = rand(2) picks the
 * (r + 1)-th live gimmick 89 in pool order (none -> its pan / command are skipped), the list is shuffled and a Ball is
 * Created on the first cell, whose pass class:= 1. Presentation (labs): pan 4 to the gimmick 89, its object
 * Command 0 (frames -1), waits 10 + 10 frames with the sound w20_b(89) + 0x22 between, the command's wait; pan 4 to the new cell; the Ball's command 0x12
 * (40 frames: a fall from 0xF000 above, then bounces of 0x8000 / 0x4000 / 0x2000), its wait, a 16-frame wait. RNG: rand(2), then the shuffle. */
function ballDropper(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  if (objs.filter((o) => o.alive && o.type === GT.POKEMARI_BALL).length >= 4) return;
  const cand = pointIdx(s, objs[oi]).filter((idx) => instOn(s, idx) === undefined && !unitOn(s, idx));
  if (!cand.length) return;
  const r = randInt(rng, 2);
  const source = nthLive(objs, GT.GIMMICK_89, r + 1);
  shuffleList(cand, rng);
  const type = s.data.gimmicks!.types[objs[oi].type].linked2!;      //  = w24_b (87 for the dropper)
  const b = createObject(s, type, cand[0], -1, rng);
  if (b < 0) return;
  patchCell(s, cand[0], { g: 1 });
  const cell = cellOf(s, cand[0]);
  emit({ type: 'objectCreated', object: b, objType: type, cell, from: cell, unit: -1, item: -1, byte: byteOf(objs[b], s.data.gimmicks!.types[type]), reason: 'dropped', source });
}

/** The n-th live instance of `type` in pool order, -1 when there are fewer. */
function nthLive(objs: GObject[], type: number, n: number): number {
  for (let i = 0, k = 0; i < objs.length; i++) if (objs[i] && objs[i].alive && objs[i].type === type && ++k === n) return i;
  return -1;
}

/** Gimmick 98 tick, (every tick once its counter is 0; it never rewrites it): the cells of its area (GimmickRange w20_d, 13 cells) with no instance and
 * Pass class 0; a unit there is skipped (cell dropped) when it has skill effect 21 (evade all), has the gimmick's element (31: none), has no free gimmick slot or has a
 * Status. Cells of the remaining units are preferred: that list (else all) is shuffled and the gimmick moves to the first (pass classes kept); a unit
 * There gets the step-on dispatcher (the gimmick's kind-2 roll, fireballStep, which removes it). [G] the unit +0xC bit-0 flag is taken as clear. */
function fireballTick(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  const all: number[] = [], units: number[] = [];
  for (const idx of maskCells(s.data, s.map.w, s.map.h, s.data.gimmicks!.ranges[t.area] || 0, o.x, o.y, o.facing)) {
    if (instOn(s, idx) !== undefined || passClass(s.map.cells[idx]) !== 0) continue;
    const u = unitOn(s, idx);
    const hasElem = !!u && s.data.species[u.species].types.indexOf(t.elemA) >= 0;
    if (u && ((skillsOn(s) && hasSkillEffect(s, u, SE.EVADE)) || hasElem || !freeSlot(u) || u.status !== 0)) continue;
    all.push(idx);
    if (u) { const code = typeCode(s.data, t.elemA, s.data.species[u.species].types); if (code !== 1 && code !== 5) units.push(idx); }
  }
  if (!all.length) return;
  const list = units.length ? units : all;
  shuffleList(list, rng);
  const dest = list[0];
  const from = { x: o.x, y: o.y };
  shiftObject(s, oi, dest, false);
  emit({ type: 'objectMoved', object: oi, objType: o.type, from, path: [cellOf(s, dest)], facing: o.facing });
  const u = unitOn(s, dest);
  if (u) stepOn(s, u, dest, rng, emit);
}

/** Nodes 100..105: r = rand(3); on 0 / 1 the node is replaced on its cell by its linked type (r = 0: `w18_d`, 1: `w24_b`; only 100..105 count):
 * Destroyed and recreated (the creator draws its counter); then the counter of the SLOT:= 1 + rand(2) (the new node took the freed slot when
 * No lower one is free). Chains {100, 102, 103} and {101, 104, 105}. Units in the new area are not triggered. */
function nodeTick(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  const r = randInt(rng, 3);
  if (r < 2) {
    const t = s.data.gimmicks!.types[o.type];
    const t2 = r === 0 ? t.linked : t.linked2;
    if (t2 !== undefined && t2 >= GT.NODE_FIRST && t2 <= GT.NODE_LAST) swapObject(s, oi, t2, POINT_VARIANT[t2 - GT.NODE_FIRST], 'swap', rng, emit);
  }
  objs[oi].handle = 1 + randInt(rng, 2);
}

/** Destroy instance `oi` (pass class kept) and create `type` on its cell. */
function swapObject(s: BattleState, oi: number, type: number, param: number, reason: 'swap' | 'deal', rng: Rng, emit: (e: BattleEvent) => void): number {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  const idx = o.y * s.map.w + o.x;
  releaseObject(s, oi);
  emit({ type: 'objectDestroyed', object: oi, objType: o.type, cell: cellOf(s, idx), item: false, reason });
  const n = createObject(s, type, idx, param, rng);
  if (n >= 0) emit({ type: 'objectCreated', object: n, objType: type, cell: cellOf(s, idx), from: cellOf(s, idx), unit: -1, item: -1, byte: byteOf(objs[n], s.data.gimmicks!.types[type]), reason });
  return n;
}

/** Gimmick 131, (first loop, every tick, any counter), only while scenario flag 0x1B7 is set (Setup.nodeWave): three stages, the 131 itself
 * Then the first instances of 132, 133 (134.. have no points: the loop ends); in each, every node on the stage's points 1.. is replaced by its `w18_d` type (only
 * 100..105). RNG: the creator's counter draw per replaced node. */
function nodeWave(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  for (let k = 0; k < 6; k++) {
    const si = k === 0 ? oi : objs.findIndex((p) => p.alive && p.type === GT.GIMMICK_131 + k);
    if (si < 0) return;
    const pts = pointIdx(s, objs[si]);
    if (!pts.length) return;
    for (let j = 1; j < pts.length; j++) {
      const ni = instOn(s, pts[j]);
      if (ni === undefined) continue;
      const t2 = s.data.gimmicks!.types[objs[ni].type].linked;
      if (t2 === undefined || t2 < GT.NODE_FIRST || t2 > GT.NODE_LAST) continue;
      swapObject(s, ni, t2, POINT_VARIANT[t2 - GT.NODE_FIRST], 'swap', rng, emit);
    }
  }
}

/** Camera 113 tick, (every tick once its counter is 0): it patrols the ring of its record points (its own cell is one of them; none: it never moves):
 * Up to 3 steps to the next ring cells, stopping before a cell with an instance or a unit; per step it moves (old cell class 0, new class 1), faces the
 * Ring cell after it and then catches, area cell by area cell (GimmickRange at the new cell and facing), every unit without skill effect 21 (
 * CameraHandler, 4.6a). [G] the unit +0xC bit-0 flag is taken as clear. */
function cameraTick(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const t = s.data.gimmicks!.types[o.type];
  const ring = pointIdx(s, o);
  const n = ring.length;
  let k = ring.indexOf(o.y * s.map.w + o.x);
  if (k < 0) return;
  const steps: { idx: number; face: number }[] = [];
  for (let i = 0; i < 3; i++) {
    k = (k + 1) % n;
    const idx = ring[k];
    if (instOn(s, idx) !== undefined || unitOn(s, idx)) break;
    steps.push({ idx, face: faceTo(cellOf(s, idx), cellOf(s, ring[(k + 1) % n])) });
  }
  for (const st of steps) {
    const from = { x: o.x, y: o.y };
    shiftObject(s, oi, st.idx, true);
    o.facing = st.face;
    emit({ type: 'objectMoved', object: oi, objType: o.type, from, path: [cellOf(s, st.idx)], facing: o.facing });
    for (const a of maskCells(s.data, s.map.w, s.map.h, s.data.gimmicks!.ranges[t.area] || 0, o.x, o.y, o.facing)) {
      const u = unitOn(s, a);
      if (!u || (skillsOn(s) && hasSkillEffect(s, u, SE.EVADE))) continue;
      cameraHandler(s, oi, u, rng, emit, 0);
      if (s.over) return;
      message(s, emit, 0xBA, { unit: u.id, objType: o.type }, 0x1AF);   //: the tick's own copy, naming the Camera (the catch has set 0x1AF when it carried)
    }
  }
}

/** Warps 79..81: the cells of the first 6 warps in pool order (fewer: nothing) lose their warps, are shuffled and get new ones, colours 79, 80, 81,
 * 79, 80, 81 (variant i mod 3): a new random pairing (the step-on pairs by type). Then the ticking SLOT's counter := 2 + rand(3). A unit on a warp is not moved.
 * RNG: rand(6) x 6, the creator's rand(4) per new warp, rand(3). */
function warpDeal(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  const WARPS = [GT.GIMMICK_79, GT.GIMMICK_80, GT.GIMMICK_81];
  const six = objs.map((o, i) => i).filter((i) => objs[i].alive && WARPS.indexOf(objs[i].type as typeof WARPS[number]) >= 0).slice(0, 6);
  if (six.length !== 6) return;
  const cells = six.map((i) => objs[i].y * s.map.w + objs[i].x);
  for (const i of six) {
    const o = objs[i];
    releaseObject(s, i);
    emit({ type: 'objectDestroyed', object: i, objType: o.type, cell: { x: o.x, y: o.y }, item: false, reason: 'deal' });
  }
  shuffleList(cells, rng);
  cells.forEach((idx, i) => {
    const n = createObject(s, WARPS[i % 3], idx, i % 3, rng);
    if (n >= 0) emit({ type: 'objectCreated', object: n, objType: WARPS[i % 3], cell: cellOf(s, idx), from: cellOf(s, idx), unit: -1, item: -1, byte: 0, reason: 'deal' });
  });
  objs[oi].handle = 2 + randInt(rng, 3);
}

/** Gimmick 108, (first at tick 2): A = its point cells with no unit and pass class 0, B = the live units of either army without skill effect 21. Both
 * Shuffled, then i = rand(|B|) and (|B| > 1) 20 spin steps j = rand(|B|) (a repeat moves on by one); the unit picked last time (instance byte) is skipped for the next
 * One, and the byte := the pick. With a gimmick 109 (`w18_d`, 109) on the map the unit is teleported to the first A cell with terrain 23 (the vault), else A[0], and
 * Arrives there (a Treasure Box on the cell opens). A vault landing turns the terrain-23 points of the cage dummy (`w24_b`, 110) into 27 and its state
 * = 1. Always at the end: counter := 2 + rand(2) (early returns leave it at 0). [G] the unit +0xC bit-0 flag is taken as clear; the byte holds the unit id (the
 * ROM stores the unit slot, 0..20). */
function rouletteTick(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const objs = s.objects as GObject[];
  const o = objs[oi];
  const t = s.data.gimmicks!.types[o.type];
  const A = pointIdx(s, o).filter((idx) => !unitOn(s, idx) && passClass(s.map.cells[idx]) === 0);
  if (!A.length) return;
  const B = s.units.filter((u) => !(skillsOn(s) && hasSkillEffect(s, u, SE.EVADE)));
  if (!B.length) return;
  const box = objs.findIndex((p) => p.alive && p.type === t.linked);
  message(s, emit, 0xAF, { objType: o.type });               //  announcement on every spin; then sets a first-time record (read nowhere else)
  if (!(s.seen || (s.seen = [])).includes(0x1AE)) s.seen.push(0x1AE);
  shuffleList(A, rng);
  shuffleList(B, rng);
  let i = randInt(rng, B.length);
  let u = B[i];
  if (B.length > 1) {
    for (let r = 0; r < 20; r++) { let j = randInt(rng, B.length); if (j === i) j = (i + 1) % B.length; i = j; }
    u = B[i];
    if (o.byte === u.id + 1) u = B[(i + 1) % B.length];
    o.byte = u.id + 1;      // [L] 0 = none (the creator's byte); the core keeps id + 1 so unit id 0 is not "none"
  }
  if (box < 0) return;
  let dest = A[0], vault = false;
  for (const idx of A) if (s.map.cells[idx].t === TERRAIN_HIDDEN) { dest = idx; vault = true; break; }
  if (vault) {
    const cage = objs.findIndex((p) => p.alive && p.type === t.linked2);
    if (cage >= 0) {
      const changed: { x: number; y: number; terrain: number; passClass: number }[] = [];
      for (const idx of pointIdx(s, objs[cage])) {
        if (s.map.cells[idx].t !== TERRAIN_HIDDEN) continue;
        patchCell(s, idx, { t: TERRAIN_PLAIN });
        changed.push({ ...cellOf(s, idx), terrain: TERRAIN_PLAIN, passClass: passClass(s.map.cells[idx]) });
      }
      objs[cage].state = 1;
      emit({ type: 'terrainChanged', cells: changed, reason: 'vault' });
    }
  }
  message(s, emit, 0xB6, { unit: u.id, objType: t.linked }, 0x19B);   //: names the gimmick 109 (w18_d), before the rule move
  relocate(s, u, oi, dest, 'roulette', rng, emit);
  o.handle = 2 + randInt(rng, 2);
}

/** As the gimmick 70 calls it: the 24 cells around within 2 (offset table: the 8
 * Neighbours from north clockwise, then ring 2 clockwise from (0,-2)) that are on the map, hold no unit and no instance, have pass class 0, are not taken yet and lie
 * At least 4.0 height units (20.12 0x4000) below the source; one rand(k) when k > 0, -1 = none. */
const GUST_RING: Pos[] = [{ x: 0, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 }, { x: -1, y: 0 }, { x: -1, y: -1 },
  { x: 0, y: -2 }, { x: 1, y: -2 }, { x: 2, y: -2 }, { x: 2, y: -1 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }, { x: 0, y: 2 }, { x: -1, y: 2 },
  { x: -2, y: 2 }, { x: -2, y: 1 }, { x: -2, y: 0 }, { x: -2, y: -1 }, { x: -2, y: -2 }, { x: -1, y: -2 }];
function gustCell(s: BattleState, idx: number, taken: number[], rng: Rng): number {
  const c = cellOf(s, idx);
  const top = s.map.cells[idx].h;
  const cand: number[] = [];
  for (const d of GUST_RING) {
    const x = c.x + d.x, y = c.y + d.y;
    if (!inBounds(s, x, y)) continue;
    const j = y * s.map.w + x;
    if (unitOn(s, j) || instOn(s, j) !== undefined || passClass(s.map.cells[j]) !== 0 || taken.indexOf(j) >= 0) continue;
    if (top < s.map.cells[j].h + 4 * HEIGHT_UNIT) continue;
    cand.push(j);
  }
  return cand.length ? cand[randInt(rng, cand.length)] : -1;
}

/** Gimmick 70, (counter 0 at load: from tick 1): every unit on its 12 point cells (three raised 2x2 platforms), skipping skill effect 21, gets a
 * Destination (gustCell, point order); with none listed nothing happens (counter stays 0). The list is shuffled and only the first 4 are blown: each arrives at its
 * Cell and, unless it has the Ground, Rock or Steel type, takes the Gust's object attack (Ground, initByte 20) there. Then counter:= 2 + rand(3).
 * [G] the unit +0xC bit-0 flag is taken as clear. */
function gimmick70(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const list: { u: Unit; dest: number }[] = [];
  for (const idx of pointIdx(s, o)) {
    const u = unitOn(s, idx);
    if (!u || (skillsOn(s) && hasSkillEffect(s, u, SE.EVADE))) continue;
    const dest = gustCell(s, idx, list.map((e) => e.dest), rng);
    if (dest >= 0 && list.length < 21) list.push({ u, dest });
  }
  if (!list.length) return;
  shuffleList(list, rng);
  message(s, emit, 0x99, { objType: o.type }, 0x1A5);        //, after the effect, before the blows
  for (const { u, dest } of list.slice(0, 4)) {
    if (s.units.indexOf(u) < 0) continue;
    relocate(s, u, oi, dest, 'gust', rng, emit);
    if (s.units.indexOf(u) < 0) continue;
    const types = s.data.species[u.species].types;
    if (types.indexOf(TYPE.GROUND) >= 0 || types.indexOf(TYPE.ROCK) >= 0 || types.indexOf(TYPE.STEEL) >= 0) continue;
    objectStrike(s, oi, [u.y * s.map.w + u.x], { rng, emit });
  }
  o.handle = 2 + randInt(rng, 3);
}

/** Statue 96, (third loop, counter 0): it walks its record path, state 0 forward / 1 backward: rand(3) + 1 steps, stopping before a cell with an
 * Instance, a unit or pass class != 0, and turning (state flips) when it reaches an end. Per step (old cell class 0, new 1) and it faces the step. Moved:
 * Counter := 1 + rand(2); no step: the counter stays 0 (the rand(3) is still drawn). Not on its path: nothing, no draw. */
function statueTick(s: BattleState, oi: number, rng: Rng, emit: (e: BattleEvent) => void): void {
  const o = (s.objects as GObject[])[oi];
  const pts = pointIdx(s, o);
  const n = pts.length;
  let cur = pts.indexOf(o.y * s.map.w + o.x);
  if (cur < 0) return;
  const dir = o.state;
  const steps = randInt(rng, 3) + 1;
  const path: number[] = [];
  let turn = false;
  for (let i = 0; i < steps; i++) {
    cur = dir === 0 ? Math.min(cur + 1, n - 1) : Math.max(cur - 1, 0);
    const idx = pts[cur];
    if (instOn(s, idx) !== undefined || unitOn(s, idx) || passClass(s.map.cells[idx]) !== 0) break;
    path.push(idx);
    if ((dir === 0 && cur === n - 1) || (dir !== 0 && cur === 0)) { turn = true; break; }
  }
  if (!path.length) return;
  const from = { x: o.x, y: o.y };
  for (const idx of path) {
    const face = faceTo({ x: o.x, y: o.y }, cellOf(s, idx));
    shiftObject(s, oi, idx, true);
    o.facing = face;
  }
  if (turn) o.state = dir === 0 ? 1 : 0;
  emit({ type: 'objectMoved', object: oi, objType: o.type, from, path: path.map((idx) => cellOf(s, idx)), facing: o.facing });
  message(s, emit, 0xA8, { objType: o.type }, 0x1AB);        //, after the walk
  o.handle = 1 + randInt(rng, 2);
}

// ---------------------------------------------------------------------------------------------------------------------
// Flood gates (+) [C]

/** Every live instance of `type` gets terrain (-1 = keep) and pass class on its origin cell. */
function setTypeCells(s: BattleState, type: number, terrain: number, cls: number, changed: Map<number, { terrain: number; passClass: number }>): void {
  for (const o of s.objects as GObject[]) {
    if (!o.alive || o.type !== type) continue;
    setCellTerrain(s, o.y * s.map.w + o.x, terrain, cls, changed);
  }
}

/** The instance's point cells (mode 2 record points). */
function setPointCells(s: BattleState, o: GObject, terrain: number, cls: number, changed: Map<number, { terrain: number; passClass: number }>): void {
  for (const c of o.cells) if (inBounds(s, c.x, c.y)) setCellTerrain(s, c.y * s.map.w + c.x, terrain, cls, changed);
}

function setCellTerrain(s: BattleState, idx: number, terrain: number, cls: number, changed: Map<number, { terrain: number; passClass: number }>): void {
  patchCell(s, idx, terrain >= 0 ? { t: terrain, g: cls } : { g: cls });
  changed.set(idx, { terrain: s.map.cells[idx].t, passClass: cls });
}

/** The toggle of a gimmick pair (types 32 / 34, both start in state 1): `gateIdx` is the pulled gate (the gimmick 33's linked instance). The pulled gate and the other
 * Gate (first live instance of the other type) are two states S and O; the rule:
 * S = 0: gate 32 -> its points WATER (terrain 2, class 3) and, when O = 1, the other gate's points WATER too; gate 34 -> both gates' points water when O = 1, ground (27 / 0) else
 * S = 1: gate 32 -> both ground; gate 34 -> its points ground, the other gate's points water when O = 1
 * And the gate object cells themselves: S = 0 -> water + class 3 (type 32 always; type 34 only when O = 1, else ground / 0); S = 1 -> terrain 27, class 1 (the closed gate is a wall).
 * Then S flips. With `rng` the tail of also picks the sweep: the units to move and their cells (sweepOf); without it (a test, or the caller's flag sp+0x44) none. */
export function toggleFloodGate(s: BattleState, gateIdx: number, emit: (e: BattleEvent) => void, rng?: Rng): Sweep | null {
  const objs = s.objects as GObject[];
  const g = objs[gateIdx];
  if (!g || !g.alive || (g.type !== GT.GIMMICK_32 && g.type !== GT.GIMMICK_34)) return null;
  const otherType = g.type === GT.GIMMICK_32 ? GT.GIMMICK_34 : GT.GIMMICK_32;
  const oIdx = objs.findIndex((p) => p.alive && p.type === otherType);
  if (oIdx < 0) return null;                                    //: no partner -> returns 0
  const other = objs[oIdx];
  const S = g.state, O = other.state;
  const changed = new Map<number, { terrain: number; passClass: number }>();
  let gWater = false, oWater = false;
  // `kase` = the game's r8, which picks the sweep below: 0..3 for S = 0, 4..7 for S = 1 (type 32: 0 / 1 or 4 / 5; type 34: 2 / 3 or 6 / 7; the lower one when O = 1)
  let kase: number;
  if (S === 0) {
    if (g.type === GT.GIMMICK_32) {
      gWater = true; kase = 1;
      if (O === 1) { setTypeCells(s, GT.GIMMICK_34, 2, 3, changed); oWater = true; kase = 0; }
      setTypeCells(s, GT.GIMMICK_32, 2, 3, changed);
    } else if (O === 1) {
      oWater = true; gWater = true; kase = 2;
      setTypeCells(s, GT.GIMMICK_34, 2, 3, changed);
    } else {
      kase = 3;
      setTypeCells(s, GT.GIMMICK_34, TERRAIN_PLAIN, 0, changed);
    }
    g.state = 1;
  } else {
    if (g.type === GT.GIMMICK_32) {
      kase = 5;
      if (O === 1) { setTypeCells(s, GT.GIMMICK_34, TERRAIN_PLAIN, 0, changed); kase = 4; }
    } else {
      kase = 7;
      if (O === 1) { oWater = true; kase = 6; }
    }
    setTypeCells(s, g.type, TERRAIN_PLAIN, 1, changed);
    g.state = 0;
  }
  if (gWater) setPointCells(s, g, 2, 3, changed); else setPointCells(s, g, TERRAIN_PLAIN, 0, changed);
  if (oWater) setPointCells(s, other, 2, 3, changed); else setPointCells(s, other, TERRAIN_PLAIN, 0, changed);
  const list = [...changed.entries()].map(([idx, v]) => ({ ...cellOf(s, idx), terrain: v.terrain, passClass: v.passClass }));
  emit({ type: 'terrainChanged', cells: list, reason: 'gate' });
  emit({ type: 'objectChanged', object: gateIdx, objType: g.type, cell: { x: g.x, y: g.y }, state: g.state, lift: g.lift, reason: 'toggled' });
  if (!rng || kase === 3) return null;                         //: no sweep for case 3 (nothing turns to water or closes)
  return sweepOf(s, gateIdx, oIdx, g.type, otherType, kase, rng);
}

// ---------------------------------------------------------------------------------------------------------------------
// Gimmick 32 sweep (tail of the arrival handler) [C]

/** The sweep the toggle hands back to the switch handler: `units` in collection order, each a cell that held a unit and the cell it goes to; `hit` = the switch hits
 * Each moved unit (every case but 7). */
export interface Sweep { units: { cell: number; dest: number }[]; hit: boolean }

const NO_CELL = 0x100;
/** No pool slot / type in a collector call (the game passes inst 0x60 and type 0x94, which no live instance has). */
const NO_SLOT = -1, NO_TYPE = -1;
/** Collector element 0x1F: no type / flyer test (the closing cases). */
const ELEM_ANY = 0x1f;
/** Offset table (filled on the first call): the cell itself, the 8 neighbours from North clockwise, then the 16 cells of ring 2 from
 * (0, -2) clockwise. A mask bit k selects entry k. */
const SWEEP_OFS: [number, number][] = [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
  [0, -2], [1, -2], [2, -2], [2, -1], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-2, -1], [-2, -2], [-1, -2]];

/** Pool order; for each live instance of typeA / typeB its ORIGIN cell when a unit stands there, then, for the
 * Instances instA / instB, each record point with a unit. With elem = 2 (Water, the flooding cases) a unit is left out when one of its types is `elem`
 * Or it flies / levitates, and on an origin also when it has unit flag +0xC bit 0 (Unit.noStatusKill). With ELEM_ANY the origin keeps only
 * The flag test and the points take every unit. A cell can be listed twice (an origin that is also a point). */
function sweepCollect(s: BattleState, typeA: number, instA: number, typeB: number, instB: number, elem: number): number[] {
  const objs = s.objects as GObject[];
  const w = s.map.w, out: number[] = [];
  const exempt = (u: Unit): boolean => elem !== ELEM_ANY && (s.data.species[u.species].types.indexOf(elem) >= 0 || flies(s, u));
  objs.forEach((o, i) => {
    if (o.alive && (o.type === typeA || o.type === typeB)) {
      const idx = o.y * w + o.x, u = unitOn(s, idx);
      if (u && !exempt(u) && !u.noStatusKill) out.push(idx);
    }
    if (i !== instA && i !== instB) return;
    for (const c of o.cells) {
      if (!inBounds(s, c.x, c.y)) continue;
      const idx = c.y * w + c.x, u = unitOn(s, idx);
      if (u && (elem === ELEM_ANY || !(exempt(u) || u.noStatusKill))) out.push(idx);
    }
  });
  return out;
}

/** A cell the sweep may put a unit on: no unit, no registered object (`objOk`: 's centre cell with its flag set), pass class 0,
 * Not already a destination. */
function sweepFree(s: BattleState, idx: number, taken: number[], objOk: boolean): boolean {
  if (unitOn(s, idx)) return false;
  if (!objOk && s.map.cells[idx].i !== undefined) return false;
  return passClass(s.map.cells[idx]) === 0 && taken.indexOf(idx) < 0;
}

/** The cells of SWEEP_OFS selected by `mask` around `cell`, on the board and free (sweepFree; the centre may hold
 * An object when `first`); `first` stops at the first one. rand(n) picks among them (drawn even for n = 1); none -> NO_CELL. The height window of the last argument
 * (stand points) is never used by the sweep (always 0). */
function sweepPick(s: BattleState, cell: number, mask: number, taken: number[], first: boolean, rng: Rng): number {
  const w = s.map.w, x0 = cell % w, y0 = Math.floor(cell / w), cand: number[] = [];
  for (let k = 0; k < SWEEP_OFS.length; k++) {
    if (!((mask >>> k) & 1)) continue;
    const x = x0 + SWEEP_OFS[k][0], y = y0 + SWEEP_OFS[k][1];
    if (!inBounds(s, x, y)) continue;
    const idx = y * w + x;
    if (!sweepFree(s, idx, taken, first && k === 0)) continue;
    cand.push(idx);
    if (first) break;
  }
  return cand.length ? cand[randInt(rng, cand.length)] : NO_CELL;
}

/** The tail of the sweep. Collector arguments by case: 0 / 2 -> (gate type, gate, other type, other gate, Water); 1 -> (gate type, gate,
 * None, none, Water); 4..7 -> (gate type, gate, 60, none, ELEM_ANY). [C quirk] in 4..7 typeB is whatever the register holds afterwards: 0x3C = type 60
 * (a sleep tile), so live type-60 instances' origin cells are swept too. Each listed cell gets a destination: mask 0xFE (ring 1 without its last entry (-1, -1)),
 * Then 0x1FFFFFE (both rings), then, when the unit's side has a camp cell, mask 0xFF around the camp taking the first free cell; else the first free
 * Cell of the board in index order (no RNG). The switch skips its hits only in case 7 (sp+0x18:= 1). */
function sweepOf(s: BattleState, g: number, o: number, gType: number, oType: number, kase: number, rng: Rng): Sweep {
  const cells = kase === 0 || kase === 2 ? sweepCollect(s, gType, g, oType, o, TYPE.WATER)
    : kase === 1 ? sweepCollect(s, gType, g, NO_TYPE, NO_SLOT, TYPE.WATER)
    : sweepCollect(s, gType, g, 60, NO_SLOT, ELEM_ANY);
  const taken: number[] = [];
  for (const c of cells) {
    let d = sweepPick(s, c, 0xfe, taken, false, rng);
    if (d === NO_CELL) d = sweepPick(s, c, 0x1fffffe, taken, false, rng);
    if (d === NO_CELL) {
      const u = unitOn(s, c), camp = u && s.rules.camps ? s.rules.camps[u.side] : undefined;
      if (camp && inBounds(s, camp.x, camp.y)) d = sweepPick(s, camp.y * s.map.w + camp.x, 0xff, taken, true, rng);
    }
    if (d === NO_CELL) {
      for (let i = 0; i < s.map.w * s.map.h; i++) if (sweepFree(s, i, taken, false)) { d = i; break; }
    }
    taken.push(d);
  }
  return { units: cells.map((cell, i) => ({ cell, dest: taken[i] })), hit: kase !== 7 };
}

/** After the toggle: for each swept cell that still holds a unit, the unit slides 16 frames onto its cell and is
 * Placed there (so the arrival routine runs on the destination); then, unless the sweep's `hit` is off, the SWITCH instance attacks it on its new cell ((ctx, switch,
 * 0x15, dest, 1): object damage with the switch type's elemA / initByte, Water 30 for both gimmicks). [G] a unit with no destination (NO_CELL) stays. */
function runSweep(s: BattleState, sw: Sweep, gateIdx: number, switchIdx: number, rng: Rng, emit: (e: BattleEvent) => void, depth = 0): void {
  for (const { cell, dest } of sw.units) {
    const u = unitOn(s, cell);
    if (!u || dest === NO_CELL) continue;
    const from = { x: u.x, y: u.y };
    u.x = dest % s.map.w; u.y = Math.floor(dest / s.map.w);
    emit({ type: 'transported', unit: u.id, object: gateIdx, kind: 'sweep', from, to: { x: u.x, y: u.y } });
    place(s, u, rng, emit, depth + 1);
    if (s.units.indexOf(u) < 0) continue;
    if (sw.hit) objectAttack(s, switchIdx, dest, { rng, emit });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Lift flag (used by the toggles and by tests / hosts that drive the drifting objects)

/** Set an object's lift-active flag and recompute the lift height of its cells (reads the flag). */
export function setObjectLift(s: BattleState, objIdx: number, lift: boolean): void {
  const o = (s.objects as GObject[])[objIdx];
  if (!o || o.lift === lift) return;
  o.lift = lift;
  refreshLift(s, objIdx);
}

// ---------------------------------------------------------------------------------------------------------------------
// Hashing

/** Feed the object runtime into the state hash: the objects and the cells they changed (terrain, pass class, registration, lift). */
export function hashObjects(s: BattleState, put: (v: number) => void): void {
  const objs = s.objects;
  if (!objs) return;
  put(objs.length);
  for (const o of objs) {
    put(o.type); put(o.x); put(o.y); put(o.facing); put(o.state); put(o.lift ? 1 : 0); put(o.alive ? 1 : 0); put(o.handle === undefined ? 0x1f : o.handle);
    put(o.byte === undefined ? -1 : o.byte); put(o.item === undefined ? ITEM_NONE : o.item);
  }
  for (const side of Object.keys(s.spoils || {}).map(Number).sort((a, b) => a - b)) {
    const sp = s.spoils![side];
    put(side); put(sp.gold); put(sp.items.length); for (const it of sp.items) put(it);
  }
  const cells = s.map.cells;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    put(c.t); put(c.g === undefined ? -1 : c.g); put(c.i === undefined ? -1 : c.i); put(c.l || 0);
  }
}
