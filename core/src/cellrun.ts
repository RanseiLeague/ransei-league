// DESIGN cell effects, the part of the engine that needs the rest of the core (movement, status, damage, stages, gimmicks): creation / removal, triggers, AI. The light half (catalogue, authoring, queries, damage factor)
// is cellfx.ts and is import-free so damage.ts / stages.ts / hash.ts can use it without an import cycle.
import type { BattleEvent, BattleState, CellLayer, CellFxSpec, CellClearSpec, CellCause, MoveDef, Pos, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { unitById } from './grid.ts';
import { moveUsable } from './locks.ts';
import { rangeCells } from './attack.ts';
import { flies, passClass } from './movement.ts';
import { typeEffectiveness } from './damage.ts';
import { changeStage } from './stages.ts';
import { koDrop } from './gimmicks.ts';
import { sweepTraps } from './fxstate.ts';
import { CELL_KINDS, CELL_LAYER_CAP, CAT_PRIORITY, TY, ST_POISON, ST_BAD_POISON, cellKey, posOf, typesOf, layersAt, layersOf, layerOfKind, actsOn, hasCellFx } from './cellfx.ts';
import type { CellKindDef } from './cellfx.ts';

type Emit = (e: BattleEvent) => void;
type Inflict = (s: BattleState, att: Unit, def: Unit, status: number, chance: number, rng: Rng, emit: Emit) => boolean;
/** status.ts hands over `designInflict` at load time (a direct import would make an import cycle through abilities.ts). */
let designInflict: Inflict = () => false;
export function bindCellInflict(f: Inflict): void { designInflict = f; }

/** Whether a cell can host layers: on the board, pass class 0 (no water / lava / void / solid object). */
export function canHost(s: BattleState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= s.map.w || y >= s.map.h) return false;
  return passClass(s.map.cells[cellKey(s, x, y)]) === 0;
}

/** Grounded for hazards and pools: not Flying and no Levitate, unless a gravity field covers the unit's cell. */
export function isGrounded(s: BattleState, u: Unit): boolean {
  return !flies(s, u) || !!layerOfKind(layersOf(s, u), 'gravity_field');
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Creation and removal

const dist = (a: Pos, b: Pos): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** The cells a spec covers for user `u` facing `dir`: 'range' = the move's own shape cells (`rangeCells`, passed in), 'user' = the user's cell + radius, 'front' = the cell in front of the user + radius. Sorted by distance from the user, then key. */
export function specCells(s: BattleState, u: Unit, at: 'range' | 'user' | 'front', radius: number, dir: number, range: Pos[]): Pos[] {
  let cells: Pos[] = [];
  if (at === 'range') cells = range.slice();
  else {
    const dx = [0, 1, 0, -1][dir] ?? 0, dy = [-1, 0, 1, 0][dir] ?? 0;   // facing 0 = north, 1 = east, 2 = south, 3 = west (grid.ts DX / DY)
    const c = at === 'user' ? { x: u.x, y: u.y } : { x: u.x + dx, y: u.y + dy };
    for (let y = c.y - radius; y <= c.y + radius; y++) for (let x = c.x - radius; x <= c.x + radius; x++) if (Math.abs(x - c.x) + Math.abs(y - c.y) <= radius) cells.push({ x, y });
  }
  const o = { x: u.x, y: u.y };
  return cells.filter((p) => canHost(s, p.x, p.y)).sort((a, b) => dist(a, o) - dist(b, o) || cellKey(s, a.x, a.y) - cellKey(s, b.x, b.y));
}

function removeAt(s: BattleState, key: number, layer: CellLayer, reason: 'expired' | 'cleared' | 'replaced' | 'absorbed', emit: Emit): void {
  const list = s.cellFx && s.cellFx[key];
  if (!list) return;
  const i = list.indexOf(layer);
  if (i < 0) return;
  list.splice(i, 1);
  if (!list.length) { delete s.cellFx![key]; if (!Object.keys(s.cellFx!).length) delete s.cellFx; }
  emit({ type: 'cellLayerRemoved', kind: layer.kind, layerId: layer.id, cell: posOf(s, key), side: layer.side, reason });
}

/** The unit's move casts `spec` on the cells. Per cell (cast order): the same kind from the same side stacks (`level` + spec.level up to the kind's cap, rounds refreshed; at the cap only refreshed), an exclusive-group layer on the cell
 *  is replaced, past the cap of 4 layers the oldest layer of the lowest-priority category goes. Units already standing on a cell are marked as resolved (a hazard never hurts a unit that is already there). Returns the cells that took it. */
export function castCells(s: BattleState, u: Unit, mv: MoveDef, spec: CellFxSpec, cells: Pos[], emit: Emit): Pos[] {
  const def = CELL_KINDS[spec.kind], done: Pos[] = [];
  for (const p of cells) {
    const key = cellKey(s, p.x, p.y);
    const cx = (s.cellFx ??= {});
    const list = (cx[key] ??= []);
    let cause: CellCause = 'cast';
    const same = list.find((l) => l.kind === spec.kind && l.side === u.side);
    if (same) {
      cause = same.level < def.maxLevel ? 'stacked' : 'refreshed';
      same.level = Math.min(def.maxLevel, same.level + spec.level); same.turns = Math.max(same.turns, spec.turns); same.unit = u.id;
      emit({ type: 'cellLayerAdded', kind: spec.kind, layerId: same.id, cell: { ...p }, side: u.side, by: u.id, move: mv.id, level: same.level, turns: same.turns, cause });
    } else {
      if (def.group) for (const o of list.slice()) if (CELL_KINDS[o.kind].group === def.group) { cause = 'replaced'; removeAt(s, key, o, 'replaced', emit); }
      const cur = s.cellFx![key] ??= [];
      while (cur.length >= CELL_LAYER_CAP) {   // cap: drop the oldest layer of the lowest-priority category
        const victim = cur.slice().sort((a, b) => CAT_PRIORITY.indexOf(CELL_KINDS[a.kind].category) - CAT_PRIORITY.indexOf(CELL_KINDS[b.kind].category) || a.id - b.id)[0];
        removeAt(s, key, victim, 'replaced', emit);
        s.cellFx![key] ??= [];
      }
      const layer: CellLayer = { id: (s.nextLayerId = (s.nextLayerId ?? 0) + 1), kind: spec.kind, side: u.side, unit: u.id, turns: spec.turns, level: spec.level, born: s.turn };
      (s.cellFx![key] ??= []).push(layer);
      emit({ type: 'cellLayerAdded', kind: spec.kind, layerId: layer.id, cell: { ...p }, side: u.side, by: u.id, move: mv.id, level: layer.level, turns: layer.turns, cause });
      if (spec.kind === 'rain_field') for (const f of (s.cellFx![key] || []).filter((l) => l.kind === 'fire_pool')) removeAt(s, key, f, 'cleared', emit);   // the one explicit weather-vs-pool rule
    }
    for (const v of s.units) if (v.x === p.x && v.y === p.y) v.fxCell = key;   // already standing here: not an arrival
    done.push(p);
  }
  if (s.cellFx && !Object.keys(s.cellFx).length) delete s.cellFx;
  return done;
}

/** Remove the layers `spec` selects in `cells`. `owner` is relative to the user (foe = layers of another side). Returns the number removed. Layers are taken in cell key then layer id order. */
export function clearCells(s: BattleState, u: Unit, spec: CellClearSpec, cells: Pos[], emit: Emit): number {
  if (!s.cellFx) return 0;
  let n = 0;
  const keys = cells.map((p) => cellKey(s, p.x, p.y)).sort((a, b) => a - b);
  for (const key of keys) {
    for (const l of (s.cellFx && s.cellFx[key] ? s.cellFx[key].slice() : [])) {
      const cat = CELL_KINDS[l.kind].category;
      const kindOk = spec.kinds === 'all' || (Array.isArray(spec.kinds) ? spec.kinds.indexOf(l.kind) >= 0 : spec.kinds === cat);
      const ownerOk = spec.owner === 'any' || (spec.owner === 'own' ? l.side === u.side : l.side !== u.side);
      if (kindOk && ownerOk) { removeAt(s, key, l, 'cleared', emit); n++; }
    }
  }
  return n;
}

/** The move was used: apply every `cells` entry and the `clear` entry. `hit` = at least one target was damaged (entries with `needsHit` wait for it). `range` = the move's shape cells. Returns whether anything was marked or cleared. */
export function useCellMove(s: BattleState, u: Unit, mv: MoveDef, dir: number, range: Pos[], hit: boolean, emit: Emit): boolean {
  const fx = mv.fx;
  if (!fx) return false;
  let any = false;
  if (fx.clear && (hit || !fx.clear.needsHit)) {
    const cells = specCellsAll(s, u, fx.clear.at, fx.clear.radius, dir, range);
    any = clearCells(s, u, fx.clear, cells, emit) > 0 || any;
  }
  if (fx.cells) for (const spec of fx.cells) {
    if (spec.needsHit && !hit) continue;
    const cells = specCells(s, u, spec.at, spec.radius, dir, range);
    any = castCells(s, u, mv, spec, cells, emit).length > 0 || any;
  }
  return any;
}
/** Like specCells but without the hosting filter (clearing reaches every cell of the shape). */
function specCellsAll(s: BattleState, u: Unit, at: 'range' | 'user' | 'front', radius: number, dir: number, range: Pos[]): Pos[] {
  if (at === 'range') return range.slice();
  const dx = [0, 1, 0, -1][dir] ?? 0, dy = [-1, 0, 1, 0][dir] ?? 0, c = at === 'user' ? { x: u.x, y: u.y } : { x: u.x + dx, y: u.y + dy }, out: Pos[] = [];
  for (let y = c.y - radius; y <= c.y + radius; y++) for (let x = c.x - radius; x <= c.x + radius; x++) if (Math.abs(x - c.x) + Math.abs(y - c.y) <= radius && x >= 0 && y >= 0 && x < s.map.w && y < s.map.h) out.push({ x, y });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Triggers

const chipOf = (u: Unit, n: number, d: number): number => {
  let dmg = Math.max(1, Math.floor((u.maxHp * n) / d));
  if (u.noStatusKill) dmg = Math.min(dmg, u.hp - 1);
  return Math.max(0, Math.min(dmg, u.hp));
};
const SPIKE_FRACTION: [number, number][] = [[1, 8], [1, 6], [1, 4]];

function faint(s: BattleState, u: Unit, rng: Rng, emit: Emit): void {
  if (!unitById(s, u.id)) return;
  s.units = s.units.filter((x) => x.id !== u.id);
  emit({ type: 'ko', unit: u.id });
  koDrop(s, undefined, u, rng, emit);
  sweepTraps(s, emit);
}

const trig = (s: BattleState, l: CellLayer, key: number, trigger: 'enter' | 'phaseEnd', u: Unit, result: Record<string, number | boolean | string>, emit: Emit): void =>
  emit({ type: 'cellLayerTriggered', kind: l.kind, layerId: l.id, cell: posOf(s, key), trigger, unit: u.id, result });

/** `u` has finished an action (or its phase) on its cell: layers with an `enter` trigger fire once per arrival (not while it stays: `Unit.fxCell` remembers the last resolved cell). Hazards act on foes of the owner; layers in
 *  id order; a unit that falls is removed here. Call after the ROM arrival hooks (onLanded). Returns false when the unit fell. */
export function onEnter(s: BattleState, u: Unit, rng: Rng, emit: Emit): boolean {
  if (!s.cellFx) return true;
  const key = cellKey(s, u.x, u.y);
  if (u.fxCell === key) return true;
  u.fxCell = key;
  const list = s.cellFx[key];
  if (!list || u.hp <= 0 || u.noStatusKill) return true;
  for (const l of list.slice()) {
    const def = CELL_KINDS[l.kind];
    if (def.category !== 'hazard' || !actsOn(def, l, u) || (def.grounded && !isGrounded(s, u))) continue;
    const types = typesOf(s, u);
    if (l.kind === 'spikes' || l.kind === 'stealth_rock') {
      const f: [number, number] = l.kind === 'spikes' ? SPIKE_FRACTION[Math.min(3, l.level) - 1] : [1, 8];
      let dmg: number;
      if (l.kind === 'stealth_rock') {   // chip 1/8 x Rock effectiveness (x1/4 .. x4), at least 1
        const eff = typeEffectiveness(s.data, TY.ROCK, types);
        dmg = Math.max(1, Math.floor((u.maxHp * eff) / (100 * f[1])));
        if (u.noStatusKill) dmg = Math.min(dmg, u.hp - 1);
        dmg = Math.max(0, Math.min(dmg, u.hp));
      } else dmg = chipOf(u, f[0], f[1]);
      u.hp -= dmg;
      trig(s, l, key, 'enter', u, { damage: dmg, hp: u.hp }, emit);
      if (u.hp <= 0) { faint(s, u, rng, emit); return false; }
    } else if (l.kind === 'toxic_spikes') {
      if (types.indexOf(TY.POISON) >= 0) { trig(s, l, key, 'enter', u, { blocked: 'absorbed' }, emit); removeAt(s, key, l, 'absorbed', emit); continue; }
      const by = unitById(s, l.unit) ?? u, status = l.level >= 2 ? ST_BAD_POISON : ST_POISON;
      if (designInflict(s, by, u, status, 100, rng, emit)) trig(s, l, key, 'enter', u, { status }, emit);
      else trig(s, l, key, 'enter', u, { blocked: 'status' }, emit);
    } else if (l.kind === 'sticky_web') {
      const c = changeStage(u, 'spe', -1);
      emit({ type: 'statChange', unit: u.id, by: l.unit, move: -1, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after });
      trig(s, l, key, 'enter', u, { stat: 'spe', stages: c.applied }, emit);
    }
  }
  return true;
}

/** The end of the phase of `side`: pools and fields act on the units of that side standing on them (unit id order, layers in id order); healing terrain heals; a unit that falls is removed (faint). */
export function onPhaseEnd(s: BattleState, side: number, rng: Rng, emit: Emit): void {
  if (!s.cellFx) return;
  for (const u of s.units.slice()) {
    if (u.side !== side || u.hp <= 0) continue;
    const key = cellKey(s, u.x, u.y), list = s.cellFx && s.cellFx[key];
    if (!list) continue;
    const types = typesOf(s, u);
    for (const l of list.slice()) {
      const def = CELL_KINDS[l.kind];
      if (!actsOn(def, l, u)) continue;
      if (l.kind === 'fire_pool') {
        if (types.indexOf(TY.FIRE) >= 0 || !isGrounded(s, u)) continue;
        const dmg = chipOf(u, 1, 16); if (dmg <= 0) continue;
        u.hp -= dmg; trig(s, l, key, 'phaseEnd', u, { damage: dmg, hp: u.hp }, emit);
        if (u.hp <= 0) { faint(s, u, rng, emit); break; }
      } else if (l.kind === 'poison_pool') {
        if (!isGrounded(s, u) || types.indexOf(TY.POISON) >= 0 || types.indexOf(TY.STEEL) >= 0) continue;
        const by = unitById(s, l.unit) ?? u;
        if (designInflict(s, by, u, ST_POISON, 100, rng, emit)) trig(s, l, key, 'phaseEnd', u, { status: ST_POISON }, emit);
      } else if (l.kind === 'sand_field' || l.kind === 'hail_field') {
        const immune = l.kind === 'sand_field' ? [TY.ROCK, TY.GROUND, TY.STEEL] : [TY.ICE];
        if (types.some((t) => immune.indexOf(t) >= 0)) continue;
        const dmg = chipOf(u, 1, 16); if (dmg <= 0) continue;
        u.hp -= dmg; trig(s, l, key, 'phaseEnd', u, { damage: dmg, hp: u.hp }, emit);
        if (u.hp <= 0) { faint(s, u, rng, emit); break; }
      } else if (l.kind === 'grassy_terrain') {
        if (u.hp >= u.maxHp) continue;
        const heal = Math.min(u.maxHp - u.hp, Math.max(1, Math.floor(u.maxHp / 16)));
        u.hp += heal; trig(s, l, key, 'phaseEnd', u, { heal, hp: u.hp }, emit);
      }
    }
  }
}

/** The round wrap: one round of every layer used (cell key, then layer id order); at 0 a layer is removed (`expired`). */
export function onRoundTick(s: BattleState, emit: Emit): void {
  if (!s.cellFx) return;
  for (const key of Object.keys(s.cellFx).map(Number).sort((a, b) => a - b)) {
    for (const l of (s.cellFx && s.cellFx[key] ? s.cellFx[key].slice() : []).sort((a, b) => a.id - b.id)) {
      if (l.turns >= 9999) continue;
      l.turns--;
      if (l.turns <= 0) removeAt(s, key, l, 'expired', emit);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// AI (ai.ts): deterministic terms, no draws

/** The score (higher = better) of standing on (x, y) for unit `u`: minus the chip it would take from a hazard it would trigger now (as a percent of its max HP, weighted up when hurt), plus a small bonus for a boosting layer of its side. */
export function cellScore(s: BattleState, u: Unit, x: number, y: number, best?: MoveDef): number {
  if (!s.cellFx) return 0;
  const here = u.x === x && u.y === y;   // standing still: arrival hazards do not fire
  const list = layersAt(s, x, y);
  if (!list.length) return 0;
  const hurt = 1 + (1 - u.hp / Math.max(1, u.maxHp));
  const types = typesOf(s, u), ground = !flies(s, u) || !!layerOfKind(list, 'gravity_field');
  let sc = 0;
  for (const l of list) {
    const def = CELL_KINDS[l.kind];
    if (def.category === 'hazard' && here) continue;
    if (def.category === 'hazard' && u.side !== l.side && (!def.grounded || ground)) {
      if (l.kind === 'spikes') { const f = SPIKE_FRACTION[Math.min(3, l.level) - 1]; sc -= (100 * f[0]) / f[1] * hurt; }
      else if (l.kind === 'stealth_rock') sc -= (12.5 * typeEffectiveness(s.data, TY.ROCK, types)) / 100 * hurt;
      else if (l.kind === 'toxic_spikes') sc -= types.indexOf(TY.POISON) >= 0 ? 0 : 10 * hurt;
      else if (l.kind === 'sticky_web') sc -= 6;
    } else if ((l.kind === 'fire_pool' && types.indexOf(TY.FIRE) < 0 && ground) || (l.kind === 'poison_pool' && ground && types.indexOf(TY.POISON) < 0 && types.indexOf(TY.STEEL) < 0)) sc -= 6.25 * hurt;
    else if (l.kind === 'sand_field' && !types.some((t) => t === TY.ROCK || t === TY.GROUND || t === TY.STEEL)) sc -= 6.25 * hurt;
    else if (l.kind === 'hail_field' && types.indexOf(TY.ICE) < 0) sc -= 6.25 * hurt;
    else if (l.kind === 'grassy_terrain' && u.side === l.side && u.hp * 10 < u.maxHp * 7) sc += 6;
    else if (best) {
      const boost = (l.kind === 'sun_field' && best.type === TY.FIRE) || (l.kind === 'rain_field' && best.type === TY.WATER) || (l.kind === 'electric_terrain' && best.type === TY.ELECTRIC) || (l.kind === 'grassy_terrain' && best.type === TY.GRASS) || (l.kind === 'psychic_terrain' && best.type === TY.PSYCHIC);
      if (boost) sc += 8;
    }
  }
  return sc;
}

/** The slot of a cell move worth using now (AI), or -1: a setter with cells that are not yet covered by this side at max level (hazards score more while foes are within 8 cells, terrains / fields only when the unit has a move of the boosted type),
 *  a clear move when it would remove more foe layers than own ones. Deterministic, no draws. */
export function cellSlot(s: BattleState, u: Unit): number {
  if (!u.moves || !s.cellFx && !u.moves.some((m) => m !== null && hasCellFx(s.data.moves[m]?.fx))) return -1;
  const foes = s.units.filter((v) => v.side !== u.side);
  if (!foes.length) return -1;
  let best = -1, bestScore = 0;
  const boosts: Partial<Record<string, number>> = { sun_field: TY.FIRE, rain_field: TY.WATER, electric_terrain: TY.ELECTRIC, grassy_terrain: TY.GRASS, psychic_terrain: TY.PSYCHIC };
  u.moves.forEach((id, slot) => {
    const mv = id === null ? undefined : s.data.moves[id];
    if (!mv || id === null || mv.power !== 0 || !mv.fx || !hasCellFx(mv.fx) || !moveUsable(s, u, id)) return;
    let sc = 0;
    for (const spec of mv.fx.cells ?? []) {
      const def = CELL_KINDS[spec.kind];
      const range = spec.at === 'range' ? rangeCells(s.data, s.map, u.x, u.y, u.dir, mv.shape, mv.id) : [];
      const cells = specCells(s, u, spec.at, spec.radius, u.dir, range);
      if (!cells.length) continue;
      const open = cells.filter((p) => !layersAt(s, p.x, p.y).some((l) => l.kind === spec.kind && l.side === u.side && l.level >= def.maxLevel && l.turns >= spec.turns)).length;
      if (!open) continue;
      if (def.category === 'hazard' || def.category === 'pool') sc += foes.some((f) => dist(f, u) <= 8) ? 3 : 1;
      else if (u.moves!.some((m) => m !== null && boosts[spec.kind] === s.data.moves[m]?.type)) sc += 2;
    }
    if (mv.fx.clear && s.cellFx) {
      let own = 0, foe = 0;
      for (const list of Object.values(s.cellFx)) for (const l of list) { if (l.side === u.side) own++; else foe++; }
      sc += (mv.fx.clear.owner === 'own' ? own : mv.fx.clear.owner === 'foe' ? foe : own - foe) * 4;
    }
    if (sc > bestScore) { bestScore = sc; best = slot; }
  });
  return best;
}
