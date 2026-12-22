// LEVEL RULES slice T2 (design choice, NOT ROM): Gen V stat stages and the design-only moves
// Under Rules.levels a unit has stat stages -6..+6 for Atk, Def, SpA, SpD and Speed (Unit.stg). They multiply the level stat (damage formula, hit-chance Speed); `acc` / `eva` (9.18) combine into the move accuracy multiplier (accuracyStageOf),
// live only for the battle (units are rebuilt per battle, nothing persists) and are separate from the ROM's 0..8 stage engine (Unit.stages), which keeps serving abilities.
import { rangeCells } from './attack.ts';
import { fxMoreOfEntry, stagesOfEntry } from './fxmore.ts';
import type { GameData, MoveDef, MoveFx, Offset, ShapeDef, Unit } from './types.ts';
import { cellFx } from './cellfx.ts';
import { guardFx } from './guard.ts';

export type StageStat = 'atk' | 'def' | 'spa' | 'sdf' | 'spe' | 'acc' | 'eva';
export const STAGE_STATS: readonly StageStat[] = ['atk', 'def', 'spa', 'sdf', 'spe', 'acc', 'eva'];
export const STAGE_MIN = -6, STAGE_MAX = 6;
/** What a stat-stage move does (design `effect: {kind: 'stat_stage', stat, stages, target, chance}`); `stat` as the design file names it: atk, def, spa, spd (= Special Defense), spe. */
export interface StageEffect { stat: StageStat; stages: number; target: 'user' | 'enemy'; chance: number }

/** ACCURACY / EVASION (user choice B; Gen V multipliers 3/9 .. 9/3, Bulbapedia 'Stat modifier'): the two stages combine Gen III+ style, `e = clamp(accuracy stage - evasion stage, -6, +6)`, and the multiplier of the move's
 *  accuracy is (3 + e) / 3 for e >= 0 and 3 / (3 - e) for e < 0. `romStage` = the ROM's own attacker accuracy stage (0..8, 4 neutral; Warrior Skills / abilities) is folded in as `romStage - 4`. */
export const accuracyStageOf = (attacker: Pick<Unit, 'stg'>, defender: Pick<Unit, 'stg'>, romStage: number = 4): number =>
  Math.max(STAGE_MIN, Math.min(STAGE_MAX, stageOf(attacker, 'acc') + (romStage - 4) - stageOf(defender, 'eva')));
/** floor(moveAccuracy x multiplier) of a combined accuracy / evasion stage e (exact integer fraction). */
export const applyAccuracyStage = (accuracy: number, e: number): number => (e >= 0 ? Math.floor((accuracy * (3 + e)) / 3) : Math.floor((accuracy * 3) / (3 - e)));

/** Gen V multiplier of a stage: n >= 0: (2 + n) / 2, n < 0: 2 / (2 - n). */
export const stageMultiplier = (n: number): number => (n >= 0 ? (2 + n) / 2 : 2 / (2 - n));
/** floor(stat * multiplier) with the exact integer fraction (no float error). */
export function applyStage(stat: number, n: number): number {
  return n >= 0 ? Math.floor((stat * (2 + n)) / 2) : Math.floor((stat * 2) / (2 - n));
}
export const stageOf = (u: Pick<Unit, 'stg'>, stat: StageStat): number => (u.stg ? u.stg[stat] ?? 0 : 0);

export interface StageChange { stat: StageStat; before: number; after: number; /** the stages actually applied (after - before) */ applied: number; requested: number; direction: 'rose' | 'fell'; atLimit: boolean }
/** Change a stage (mutates the unit), clamped to -6..+6. `atLimit` = nothing moved because the stage was already at the cap in that direction ("won't go any higher / lower"). */
export function changeStage(u: Unit, stat: StageStat, delta: number): StageChange {
  const stg = (u.stg ??= {});
  const before = stg[stat] ?? 0, after = Math.max(STAGE_MIN, Math.min(STAGE_MAX, before + delta));
  stg[stat] = after;
  return { stat, before, after, applied: after - before, requested: delta, direction: delta >= 0 ? 'rose' : 'fell', atLimit: after === before };
}

const STAT_OF_DESIGN: Record<string, StageStat> = { atk: 'atk', def: 'def', spa: 'spa', spd: 'sdf', sdf: 'sdf', spe: 'spe', acc: 'acc', eva: 'eva' };
/** Design `ailment.status` -> status engine id (abilities.ts ST). */
const AILMENT_STATUS: Record<string, number> = { paralysis: 1, sleep: 2, poison: 3, bad_poison: 4, burn: 5, confusion: 6, freeze: 7 };
const fraction = (f: unknown): [number, number] | null => Array.isArray(f) && f.length === 2 && Number.isInteger(f[0]) && Number.isInteger(f[1]) && f[0] > 0 && f[1] >= f[0] ? [f[0], f[1]] : null;
/**
 * 9.26: the Gen V effect kinds of `effect` / `side_effects` that are not stat stages -> MoveFx (undefined when the row has none). Kinds: `ailment` {status, chance, target:'enemy'}, `flinch` {chance}, `recoil` / `drain` / `heal` {fraction:[n,d]},
 * `multi_hit` {min, max}, `crit` {stage}, `ohko`, `push` {cells, direction away|toward, chance}, `dash` {cells, afterHit}, `trap` {turns:[min,max], fraction:[n,d]}, `power_by_hp` {formula}, `zone` {zone, turns, scope}, `charge` {hide?, sunSkip?}, `recharge`. Malformed entries are ignored.
 */
export function fxOfRow(r: any): MoveFx | undefined {
  const fx: MoveFx = {};
  for (const e of [r.effect, ...(Array.isArray(r.side_effects) ? r.side_effects : [])]) {
    if (!e || typeof e !== 'object') continue;
    const fr = fraction(e.fraction);
    if (fxMoreOfEntry(e, fx)) continue;
    guardFx(e, fx);
    cellFx(e, fx, r.power > 0);   // cell_effect / cell_clear (cellfx.ts)   // protect / substitute / counter / screen (guard.ts)
    if (e.kind === 'ailment' && AILMENT_STATUS[e.status] !== undefined) (fx.ailments ??= []).push({ status: AILMENT_STATUS[e.status], chance: typeof e.chance === 'number' ? e.chance : 100 });
    else if (e.kind === 'flinch' && typeof e.chance === 'number' && e.chance > 0) fx.flinch = e.chance;
    else if (e.kind === 'recoil' && fr) fx.recoil = fr;
    else if (e.kind === 'drain' && fr) fx.drain = fr;
    else if (e.kind === 'heal' && fr) { fx.heal = fr; if (e.weather === true) fx.healWeather = true; }
    else if (e.kind === 'multi_hit' && Number.isInteger(e.min) && Number.isInteger(e.max) && e.min >= 1 && e.max >= e.min && e.max <= 6) fx.hits = { min: e.min, max: e.max };
    else if (e.kind === 'crit' && Number.isInteger(e.stage) && e.stage > 0) fx.crit = Math.min(4, e.stage);
    else if (e.kind === 'ohko') fx.ohko = true;
    else if (e.kind === 'weather_acc' && (e.sure === undefined || e.sure === 'rain' || e.sure === 'hail') && (e.sun === undefined || (Number.isInteger(e.sun) && e.sun >= 1 && e.sun <= 100)) && (e.sure !== undefined || e.sun !== undefined)) fx.weatherAcc = { ...(e.sure ? { sure: e.sure } : {}), ...(e.sun !== undefined ? { sun: e.sun } : {}) };   // Gen V weather accuracy
    else if (e.kind === 'push' && Number.isInteger(e.cells) && e.cells >= 1 && e.cells <= 4 && (e.direction === 'away' || e.direction === 'toward')) fx.push = { cells: e.cells, dir: e.direction, chance: typeof e.chance === 'number' ? e.chance : 100 };
    else if (e.kind === 'dash' && Number.isInteger(e.cells) && e.cells >= 1 && e.cells <= 4) fx.dash = { cells: e.cells, after: e.afterHit === true };
    else if (e.kind === 'power_by_hp' && (e.formula === 'user_hp_fraction' || e.formula === 'target_hp_fraction' || e.formula === 'low_hp_user')) fx.hpPower = e.formula;
    else if (e.kind === 'zone' && (e.zone === 'sun' || e.zone === 'rain' || e.zone === 'sand' || e.zone === 'hail') && (e.scope === undefined || e.scope === 'battlefield') && (e.turns === undefined || (Number.isInteger(e.turns) && e.turns >= 1 && e.turns <= 8))) fx.zone = { zone: e.zone, turns: e.turns ?? 5 };
    else if (e.kind === 'charge' && (e.sunSkip === undefined || typeof e.sunSkip === 'boolean')) fx.charge = { sunSkip: e.sunSkip === true, ...(e.stage && ['atk', 'def', 'spa', 'sdf', 'spe'].indexOf(e.stage.stat) >= 0 && Number.isInteger(e.stage.stages) && e.stage.stages !== 0 && Math.abs(e.stage.stages) <= 6 ? { stage: { stat: e.stage.stat, stages: e.stage.stages } } : {}) };
    else if (e.kind === 'away' && (e.hide === undefined || e.hide === 'underground' || e.hide === 'airborne' || e.hide === 'underwater' || e.hide === 'shadow') && (e.carry === undefined || typeof e.carry === 'boolean')) fx.away = { ...(e.hide ? { hide: e.hide } : {}), ...(e.carry ? { carry: true } : {}) };
    else if (e.kind === 'recharge') fx.recharge = true;
    else if (e.kind === 'root' && (e.fraction === undefined || (Array.isArray(e.fraction) && e.fraction.length === 2 && Number.isInteger(e.fraction[0]) && Number.isInteger(e.fraction[1]) && e.fraction[0] > 0 && e.fraction[0] <= e.fraction[1] && e.fraction[1] <= 16))) fx.root = e.fraction ? { fraction: [e.fraction[0], e.fraction[1]] } : {};   // DESIGN Rooted (roots.ts): Block / Mean Look / Spider Web
    else if (e.kind === 'trap' && Array.isArray(e.turns) && e.turns.length === 2 && Number.isInteger(e.turns[0]) && Number.isInteger(e.turns[1]) && e.turns[0] >= 1 && e.turns[1] >= e.turns[0] && e.turns[1] <= 6 && fr) fx.trap = { min: e.turns[0], max: e.turns[1], fraction: fr };
  }
  if (r && r.never_miss === true) fx.neverMiss = true;   // row flag: Gen V accuracy null, no hit roll in levels mode
  return Object.keys(fx).length ? fx : undefined;
}

const TYPE_IDS = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];

/**
 * Give the design-only moves (design `moves.json` rows with `rom_move: null`) a full MoveDef so they act like ROM moves: appended to `GameData.moves` with new ids, slug -> id added to
 * `GameData.moveKeys`. Fields: type id, `acc` = accuracy, `shape` = the resolved WazaRange id (`shape.id`, kind 'rom'), `rangeId` the same (ranged moves get no flank bonus), `dmgClass` = the design category,
 * `levelPower` = the design (Gen V scale) power, so `powerScale` does not apply, `multiStrike` for damaging moves, `stageEffect` for `effect.kind == 'stat_stage'`. Rows with a non-ROM shape kind or
 * unknown type are skipped. Returns a NEW GameData (the input is not changed); calling it twice on the result adds nothing (slugs already mapped).
 */
export function withDesignMoves(data: GameData, json: unknown, shapesJson?: unknown): GameData {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  if (!Array.isArray(rows)) throw new Error('design moves: expected an array of rows');
  const moves = data.moves.slice(), keys: Record<string, number> = { ...(data.moveKeys ?? {}) };
  const shapes = data.shapes.slice(), authored = authoredShapes(shapesJson);
  const customId = (slug: string): number => {   // 9.21: an authored `{kind:'new', id}` shape becomes a ShapeDef (once per slug); -1 = unknown / needs a new engine step / malformed
    const have = shapes.findIndex((s) => s.custom === slug);
    if (have >= 0) return have;
    const a = authored.get(slug), def = a && customShapeDef(data, a, shapes.length);
    if (!def) return -1;
    shapes.push(def); return def.id;
  };
  for (const r of rows as any[]) {
    // 9.22 (user 2026-11-16: Gen V in all cases): a ROM move row with Gen V facts takes the Gen V type, power (levelPower, not scaled), accuracy and stat-stage effects; the ROM's own stat-stage effects are skipped in levels mode (status.ts).
    if (r && Number.isInteger(r.index) && typeof r.rom_move === 'string' && r.gen5 && moves[r.index] && moves[r.index].id === r.index) {
      const base = moves[r.index], g = r.gen5, mv: MoveDef = { ...base }, ty = TYPE_IDS.indexOf(g.type);
      if (ty >= 0) mv.type = ty;
      if (base.power > 0 && Number(g.power) > 0) mv.levelPower = Number(g.power);
      if (Number(g.accuracy) > 0) mv.acc = Number(g.accuracy);
      const list = stageListOfRow(r, base.power > 0);
      if (list.length) { mv.stageEffect = list[0]; if (list.length > 1) mv.stageList = list; }
      const se = Array.isArray(r.side_effects) ? r.side_effects.flatMap(stagesOfEntry) : [];
      if (se.length && base.power > 0) mv.sideStages = se;
      const fx = fxOfRow(r); if (fx) { mv.fx = fx; if (fx.recharge) mv.effects = [...(mv.effects || []), { id: 23, chance: 100 }]; }   // recharge = the ROM's effect 23
      moves[r.index] = mv; continue;
    }
    if (!r || typeof r.id !== 'string' || r.rom_move !== null && r.rom_move !== undefined) continue;
    if (keys[r.id] !== undefined) continue;
    const type = TYPE_IDS.indexOf(r.type), sh = r.shape;
    let shapeId = -1;
    if (sh && sh.kind === 'rom' && Number.isInteger(sh.id) && sh.id < data.shapes.length) shapeId = sh.id;
    else if (sh && sh.kind === 'new' && typeof sh.id === 'string') shapeId = customId(sh.id);
    if (type < 0 || shapeId < 0) continue;
    const id = moves.length, power = r.category === 'status' ? 0 : Number(r.power) || 0;
    const mv: MoveDef = { id, name: String(r.name ?? r.id), type, power, acc: Number(r.accuracy) || 100, shape: shapeId, rangeId: shapeId, multiStrike: power > 0, levelPower: power };
    if (r.category === 'physical' || r.category === 'special') mv.dmgClass = r.category;
    // DESIGN (user 2026-12-03, not ROM): a physical damaging move on the ROM adjacent-cell shape (id 1) counts as a direct / contact move, like the ROM's
    // category 6, so the height factor f3c and the contact abilities apply to it (the ROM flags such moves; moves with no ROM row had no category at all).
    if (power > 0 && r.category === 'physical' && sh && sh.kind === 'rom' && sh.id === 1) mv.category = 6;
    const list = stageListOfRow(r, power > 0);   // multi-stat: `stats: {atk: 1, spe: 1}` and several stat_stage entries of a status move (one accuracy roll for all)
    if (list.length) { mv.stageEffect = list[0]; if (list.length > 1) mv.stageList = list; }
    // 9.19 secondary stat-stage effects of a damaging move (design `side_effects`: stat_stage entries sharing one chance, like Gen V's single roll); a damaging row never has `effect`
    if (power > 0 && Array.isArray(r.side_effects)) {
      const se: StageEffect[] = r.side_effects.flatMap(stagesOfEntry);
      if (se.length) mv.sideStages = se;
    }
    const fx = fxOfRow(r); if (fx) { mv.fx = fx; if (fx.recharge) mv.effects = [...(mv.effects || []), { id: 23, chance: 100 }]; }
    if (r.aoe_mode === 'split' || r.aoe_mode === 'random') mv.aoeMode = r.aoe_mode;   // 9.34 design aoe_mode
    moves.push(mv); keys[r.id] = id;
  }
  const struggleId = addStruggle(data, moves, shapes, keys);
  return { ...data, moves, shapes, moveKeys: keys, ...(struggleId !== undefined ? { struggleId } : {}) };
}

/** The ONE definition of Struggle (design choice, 9.73): `addStruggle` builds the MoveDef from it and the Dex (labs/dex/data.js) shows it. `cells` = [dx, dy] facing up. */
export const STRUGGLE_ROW = { id: 'struggle', name: 'Struggle', category: 'physical', power: 50, accuracy: null as number | null, cells: [[0, -1], [1, 0], [0, 1], [-1, 0]] as [number, number][], recoilMaxHp: [1, 4] as [number, number], contact: true, typeless: true, neverMiss: true, learnable: false } as const;

/** STRUGGLE (design choice, not ROM): appended as the LAST move so no id shifts. Gen V values (PokeAPI move 'struggle', see the doc): physical, power 50, typeless, contact, never misses,
 *  recoil 1/4 of the user's MAX HP. Shape = the 4 orthogonal neighbours (facing does not matter). Returns its id, or undefined when the board's cell table has no such cells / it already exists. */
function addStruggle(data: GameData, moves: MoveDef[], shapes: ShapeDef[], keys: Record<string, number>): number | undefined {
  if (keys.struggle !== undefined) return keys.struggle;
  const def = customShapeDef({ ...data, shapes }, { id: 'struggle-plus', cells: STRUGGLE_ROW.cells }, shapes.length);
  if (!def) return undefined;
  shapes.push(def);
  const id = moves.length;
  const R = STRUGGLE_ROW; moves.push({ id, name: R.name, type: 0, power: R.power, acc: 100, shape: def.id, rangeId: def.id, multiStrike: true, levelPower: R.power, dmgClass: R.category, category: 6, typeless: R.typeless, fx: { neverMiss: R.neverMiss, recoilMax: [R.recoilMaxHp[0], R.recoilMaxHp[1]] } } as MoveDef);
  keys.struggle = id;
  return id;
}

/** The stat-stage entries of a status move (DESIGN multi-stat): `effect` first, then stat_stage `side_effects` (a status move may carry extra effects there); a damaging move has none here (its entries are `sideStages`). */
function stageListOfRow(r: any, damaging: boolean): StageEffect[] {
  if (damaging) return [];
  return [r.effect, ...(Array.isArray(r.side_effects) ? r.side_effects : [])].flatMap(stagesOfEntry);
}

/** Authored shape rows (data/design/shapes.json, `{data: [...]}` or the array) by slug. */
function authoredShapes(json: unknown): Map<string, any> {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] } | undefined)?.data;
  const m = new Map<string, any>();
  if (Array.isArray(rows)) for (const r of rows as any[]) if (r && typeof r.id === 'string') m.set(r.id, r);
  return m;
}

/** A ShapeDef for an authored shape (cells = [dx, dy] facing North, y south). null when it needs an engine step the game lacks (`needs_engine`: chain, free aim) or has no valid cells.
 *  Cells all inside the ROM's 30-cell table become a mask (the exact ROM ray / height path); otherwise explicit `cells` (see attack.ts rangeCells, 9.21). */
export function customShapeDef(data: GameData, a: any, id: number): ShapeDef | null {
  if (!a || a.needs_engine || a.aim === 'free' || !Array.isArray(a.cells) || !a.cells.length) return null;
  const cells: Offset[] = [];
  for (const c of a.cells) {
    if (!Array.isArray(c) || c.length !== 2 || !Number.isInteger(c[0]) || !Number.isInteger(c[1]) || Math.abs(c[0]) > 4 || Math.abs(c[1]) > 4) return null;
    if (!cells.some((o) => o.dx === c[0] && o.dy === c[1])) cells.push({ dx: c[0], dy: c[1] });
  }
  let mask = 0;
  for (const c of cells) {
    const k = data.range.offsets.findIndex((o) => o.dx === c.dx && o.dy === c.dy);
    if (k < 0) return { id, mask: 0, custom: a.id, cells };
    mask |= 1 << k;
  }
  // A shape inside the ROM table normally takes the exact ROM path (seed rays). Those rays only mark cells connected to the front ray, so a shape of diagonal cells (X burst) or parallel lanes
  // would be EMPTY on flat ground: probe it once on an open board and give it explicit `cells` (the line-of-fire-only path of rangeCells) when the ROM path loses cells. Connected shapes keep the ROM path.
  const def: ShapeDef = { id, mask: mask >>> 0, custom: a.id };
  const arr = data.shapes.slice(); arr[id] = def;
  const probe = rangeCells({ ...data, shapes: arr }, { w: 13, h: 13, cells: Array.from({ length: 169 }, () => ({ h: 0, t: 0 })) }, 6, 6, 0, id);
  return probe.length === cells.length ? def : { ...def, cells };
}
