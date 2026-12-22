// DESIGN cell effects (levels rules, design choice, NOT ROM): moves that leave a layer on cells (hazards, pools, local weather fields, terrains, gravity, mud sport) and moves that clear them.
//(model, catalogue, triggers) Reuse check: the ROM has map objects with ticks (poison swamp, gimmick 25,
// gimmick 51, holes) but nothing a move can leave behind; those object ticks run unchanged in gimmicks.ts and layers are an independent, additive system (a swamp cell with a Spikes layer hurts twice).
//
// State: `BattleState.cellFx` (cell key y * w + x -> layers, oldest first) and `nextLayerId`; both absent until the first layer exists, so flag-off and old-seed battles hash and play as before.
// Determinism: layers fire in unit id order, then layer id order; NO draw from the battle rng (poison from a layer goes through designInflict with chance 100, which draws nothing for poison).
// Screens are NOT cell layers: Reflect / Light Screen / Safeguard are the side-wide guard screens of guard.ts (open question 'screens as auras only if not built by guard': they are, so skipped).
import type { BattleEvent, BattleState, CellLayer, CellFxSpec, CellClearSpec, CellKind, CellCause, MoveDef, MoveFx, Pos, Unit } from './types.ts';

type Emit = (e: BattleEvent) => void;
export const TY = { NORMAL: 0, FIRE: 1, WATER: 2, ELECTRIC: 3, GRASS: 4, ICE: 5, POISON: 7, GROUND: 8, FLYING: 9, PSYCHIC: 10, ROCK: 12, DRAGON: 14, STEEL: 16 } as const;
export const ST_POISON = 3, ST_BAD_POISON = 4, ST_SLEEP = 2;

export type CellCategory = 'hazard' | 'pool' | 'weather' | 'terrain' | 'field';
export interface CellKindDef {
  kind: CellKind; name: string; category: CellCategory;
  /** Default rounds (the move may override, 1..8) and the stack depth (levels of one layer; 1 = no stacking). */
  turns: number; maxLevel: number;
  /** Exclusive group on one cell: a new layer of the group replaces the old one (either side). */
  group?: 'weather' | 'terrain';
  /** Who the layer acts on: foes of the owner (hazards), allies of the owner (healing), everyone (pools, weather). */
  affects: 'foes' | 'allies' | 'all';
  /** Hazards act only on grounded units (not Flying, no Levitate, unless gravity is on the cell). */
  grounded?: boolean;
  /** Short English text for the formatter / UI (our own wording, not extracted). */
  text: string;
}

/** The catalogue. Numbers are first proposals, tuned like move power in the review lab. Screens, Wish and Gravity's Ground-move rule are not built (see the doc). */
export const CELL_KINDS: Record<CellKind, CellKindDef> = {
  spikes: { kind: 'spikes', name: 'Spikes', category: 'hazard', turns: 5, maxLevel: 3, affects: 'foes', grounded: true, text: 'foes that step here lose 1/8 of their max HP (1/6 with 2 layers, 1/4 with 3)' },
  stealth_rock: { kind: 'stealth_rock', name: 'Stealth Rock', category: 'hazard', turns: 6, maxLevel: 1, affects: 'foes', text: 'foes that step here lose 1/8 of their max HP, scaled by Rock-type effectiveness against them' },
  toxic_spikes: { kind: 'toxic_spikes', name: 'Toxic Spikes', category: 'hazard', turns: 5, maxLevel: 2, affects: 'foes', grounded: true, text: 'grounded foes that step here are poisoned (badly poisoned with 2 layers); a grounded Poison-type foe absorbs it' },
  sticky_web: { kind: 'sticky_web', name: 'Sticky Web', category: 'hazard', turns: 4, maxLevel: 1, affects: 'foes', grounded: true, text: 'grounded foes that step here lose a Speed stage' },
  fire_pool: { kind: 'fire_pool', name: 'Sea of Fire', category: 'pool', turns: 3, maxLevel: 1, affects: 'all', text: 'units here lose 1/16 of their max HP at the end of their phase (Fire types are spared); rain puts it out' },
  poison_pool: { kind: 'poison_pool', name: 'Toxic Pool', category: 'pool', turns: 3, maxLevel: 1, affects: 'all', grounded: true, text: 'grounded units here are poisoned at the end of their phase (Poison and Steel types are spared)' },
  sun_field: { kind: 'sun_field', name: 'Harsh Sunlight', category: 'weather', turns: 4, maxLevel: 1, group: 'weather', affects: 'all', text: 'attackers here deal 50% more Fire and 50% less Water damage' },
  rain_field: { kind: 'rain_field', name: 'Rain', category: 'weather', turns: 4, maxLevel: 1, group: 'weather', affects: 'all', text: 'attackers here deal 50% more Water and 50% less Fire damage; puts out Sea of Fire on these cells' },
  sand_field: { kind: 'sand_field', name: 'Sandstorm', category: 'weather', turns: 4, maxLevel: 1, group: 'weather', affects: 'all', text: 'units here that are not Rock, Ground or Steel lose 1/16 of their max HP each phase; Rock units take less special damage' },
  hail_field: { kind: 'hail_field', name: 'Hail', category: 'weather', turns: 4, maxLevel: 1, group: 'weather', affects: 'all', text: 'units here that are not Ice lose 1/16 of their max HP each phase' },
  electric_terrain: { kind: 'electric_terrain', name: 'Electric Terrain', category: 'terrain', turns: 4, maxLevel: 1, group: 'terrain', affects: 'all', text: 'Electric moves of attackers here deal 30% more damage; units here cannot fall asleep' },
  grassy_terrain: { kind: 'grassy_terrain', name: 'Grassy Terrain', category: 'terrain', turns: 4, maxLevel: 1, group: 'terrain', affects: 'allies', text: 'Grass moves of attackers here deal 30% more damage; allies of the caster here heal 1/16 of their max HP each phase' },
  misty_terrain: { kind: 'misty_terrain', name: 'Misty Terrain', category: 'terrain', turns: 4, maxLevel: 1, group: 'terrain', affects: 'all', text: 'units here cannot get a status condition; Dragon moves against units here deal half damage' },
  psychic_terrain: { kind: 'psychic_terrain', name: 'Psychic Terrain', category: 'terrain', turns: 4, maxLevel: 1, group: 'terrain', affects: 'all', text: 'Psychic moves of attackers here deal 30% more damage' },
  mud_sport: { kind: 'mud_sport', name: 'Mud Sport', category: 'field', turns: 4, maxLevel: 1, affects: 'all', text: 'Electric moves used by or against units here deal half damage' },
  water_sport: { kind: 'water_sport', name: 'Water Sport', category: 'field', turns: 4, maxLevel: 1, affects: 'all', text: 'Fire moves used by or against units here deal half damage' },
  gravity_field: { kind: 'gravity_field', name: 'Gravity', category: 'field', turns: 4, maxLevel: 1, affects: 'all', text: 'Flying and Levitate units here count as grounded for hazards and pools' },
};
export { CELL_KIND_IDS } from './cellkinds.ts';
/** Draw priority and the cap rule: the category that is replaced first is the last one in this list (screen > terrain > weather > hazard > pool). */
export const CAT_PRIORITY: CellCategory[] = ['pool', 'hazard', 'field', 'weather', 'terrain'];
/** Hard cap of layers on one cell (open question 6: yes). */
export const CELL_LAYER_CAP = 4;
/** Combined damage-factor clamp [1/2, 2]. */
const MUL_MIN = 0.5, MUL_MAX = 2;

export const cellKey = (s: BattleState, x: number, y: number): number => y * s.map.w + x;
export const posOf = (s: BattleState, key: number): Pos => ({ x: key % s.map.w, y: Math.floor(key / s.map.w) });
export const typesOf = (s: BattleState, u: Unit): number[] => s.data.species[u.species].types;
const isKind = (k: unknown): k is CellKind => typeof k === 'string' && Object.prototype.hasOwnProperty.call(CELL_KINDS, k);

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Authoring: design effect entries `cell_effect` / `cell_clear` -> MoveFx (stages.ts fxOfRow calls this for every effect entry).

/** `cell_effect` {cell (catalogue key), turns? (kind default, 1..8), level? (1..maxLevel, 1), at? 'range' | 'user' | 'front' ('range'), radius? 0..3 (0; 'user' and 'front' only), needs_hit? (false for a power-0 move, true for a damaging one)};
 *  `cell_clear` {kinds? [kind..] | 'hazard' | 'pool' | 'weather' | 'terrain' | 'field' | 'all' ('all'), owner? 'foe' | 'own' | 'any' ('any'), at?, radius?, needs_hit?}. Malformed entries are ignored (the validator reports them). */
export function cellFx(e: any, fx: MoveFx, damaging: boolean): void {
  if (!e || typeof e !== 'object') return;
  const at = e.at === undefined ? 'range' : e.at, radius = e.radius === undefined ? 0 : e.radius;
  const placeOk = (at === 'range' || at === 'user' || at === 'front') && Number.isInteger(radius) && radius >= 0 && radius <= 3 && (at !== 'range' || radius === 0) && (e.needs_hit === undefined || typeof e.needs_hit === 'boolean');
  if (!placeOk) return;
  const needsHit = e.needs_hit === undefined ? damaging : e.needs_hit;
  if (e.kind === 'cell_effect' && isKind(e.cell)) {
    const def = CELL_KINDS[e.cell as CellKind];
    const turns = e.turns === undefined ? def.turns : e.turns, level = e.level === undefined ? 1 : e.level;
    if (!Number.isInteger(turns) || turns < 1 || turns > 8 || !Number.isInteger(level) || level < 1 || level > def.maxLevel) return;
    (fx.cells ??= []).push({ kind: e.cell, turns, level, at, radius, needsHit } as CellFxSpec);
  } else if (e.kind === 'cell_clear') {
    const kinds = e.kinds === undefined ? 'all' : e.kinds, owner = e.owner === undefined ? 'any' : e.owner;
    const okKinds = kinds === 'all' || ['hazard', 'pool', 'weather', 'terrain', 'field'].indexOf(kinds) >= 0 || (Array.isArray(kinds) && kinds.length > 0 && kinds.every(isKind));
    if (!okKinds || ['foe', 'own', 'any'].indexOf(owner) < 0) return;
    fx.clear = { kinds, owner, at, radius, needsHit } as CellClearSpec;
  }
}

export const hasCellFx = (fx: MoveFx | undefined): boolean => !!fx && (!!fx.cells || !!fx.clear);
/** A power-0 move that only marks / clears cells (acts on the board, needs no target). */
export const isCellSetter = (fx: MoveFx | undefined): boolean => hasCellFx(fx);

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Queries

/** The layers on a cell, oldest first (a shared empty array when none; do not mutate). */
const NONE: CellLayer[] = [];
export function layersAt(s: BattleState, x: number, y: number): CellLayer[] {
  return (s.cellFx && s.cellFx[cellKey(s, x, y)]) || NONE;
}
export const layersOf = (s: BattleState, u: Unit): CellLayer[] => layersAt(s, u.x, u.y);
export const layerOfKind = (list: CellLayer[], kind: CellKind): CellLayer | undefined => list.find((l) => l.kind === kind);

/** Whether the layer acts on this unit (owner side vs unit side, by the kind's `affects`). */
export function actsOn(def: CellKindDef, layer: CellLayer, u: Unit): boolean {
  if (def.affects === 'all') return true;
  return def.affects === 'foes' ? u.side !== layer.side : u.side === layer.side;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Damage factor and status gate

/** The combined factor [n, d] of the layers for `mv` of `att` against `def` (undefined = none), clamped to [1/2, 2]. Boosts and weather read the ATTACKER's cell, protection (misty vs Dragon, sand vs special on Rock) the DEFENDER's cell
 * (open question 4). Mud sport counts once when either unit stands on it. */
export function cellDamageMul(s: BattleState, att: Unit, def: Unit, mv: MoveDef, special: boolean): [number, number] | undefined {
  if (!s.cellFx) return undefined;
  let n = 1, d = 1;
  const ty = mv.type;
  for (const l of layersOf(s, att)) {
    switch (l.kind) {
      case 'sun_field': if (ty === TY.FIRE) { n *= 3; d *= 2; } else if (ty === TY.WATER) d *= 2; break;
      case 'rain_field': if (ty === TY.WATER) { n *= 3; d *= 2; } else if (ty === TY.FIRE) d *= 2; break;
      case 'electric_terrain': if (ty === TY.ELECTRIC) { n *= 13; d *= 10; } break;
      case 'grassy_terrain': if (ty === TY.GRASS) { n *= 13; d *= 10; } break;
      case 'psychic_terrain': if (ty === TY.PSYCHIC) { n *= 13; d *= 10; } break;
    }
  }
  const defList = layersOf(s, def);
  if (ty === TY.FIRE && (defList.some((l) => l.kind === 'water_sport') || layersOf(s, att).some((l) => l.kind === 'water_sport'))) d *= 2;
  if (ty === TY.ELECTRIC && (defList.some((l) => l.kind === 'mud_sport') || layersOf(s, att).some((l) => l.kind === 'mud_sport'))) d *= 2;
  for (const l of defList) {
    if (l.kind === 'misty_terrain' && ty === TY.DRAGON) d *= 2;
    if (l.kind === 'sand_field' && special && typesOf(s, def).indexOf(TY.ROCK) >= 0) { n *= 2; d *= 3; }
  }
  if (n === d) return undefined;
  const v = n / d;
  if (v < MUL_MIN) return [1, 2];
  if (v > MUL_MAX) return [2, 1];
  return [n, d];
}

/** A status would be put on `u` by a move / layer: blocked by a misty terrain (any status) or an electric terrain (sleep) on its cell. */
export function cellStatusBlocked(s: BattleState, u: Unit, status: number): boolean {
  if (!s.cellFx) return false;
  return layersOf(s, u).some((l) => l.kind === 'misty_terrain' || (l.kind === 'electric_terrain' && status === ST_SLEEP));
}

