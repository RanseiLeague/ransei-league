// LEVEL RULES slice E1 (design choice, NOT ROM): several moves per unit in battle
// A unit has up to 4 move slots (Unit.moves, MoveDef ids). `attack` actions carry `moveSlot`; the engine uses the chosen move's own shape, effects, power, type,
// accuracy and (levels formula) category. M1 pool = the ROM's 143 moves, so every move keeps its ROM shape / effect. Flag off: nothing here is used.
import type { BattleState, BattleEvent, GameData, MoveDef, Unit } from './types.ts';
import type { AttackOption } from './attack.ts';
import { attackTargets } from './attack.ts';
import { withMoveId } from './grid.ts';
import { moveLockReason, struggleSlot } from './locks.ts';
import type { BattleResult } from './run.ts';
import type { LevelsConfig } from './levels.ts';
import { moveCategory } from './levels.ts';
import { MOVE_SLOTS } from './xp.ts';

/** Slug (design `moves.json` id) -> MoveDef id for the design moves that wrap a ROM move (`rom_move` = the ROM move name). Moves without `rom_move` are not in the M1 pool and are left out. */
export function moveKeysFromDesign(json: unknown, moves: ReadonlyArray<{ id: number; name: string }>): Record<string, number> {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  const out: Record<string, number> = {};
  if (!Array.isArray(rows)) return out;
  const byName = new Map(moves.map((m) => [m.name.toLowerCase(), m.id]));
  for (const r of rows as any[]) {
    if (!r || typeof r.id !== 'string' || typeof r.rom_move !== 'string') continue;
    const id = byName.get(r.rom_move.toLowerCase());
    if (id !== undefined) out[r.id] = id;
  }
  return out;
}

/** Resolve move keys (MoveDef ids or design slugs) to MoveDef ids in slot order, 4 slots, null = empty. Unresolved keys and duplicates are dropped. Never all empty: the species' own move is used. */
export function resolveSlots(data: Pick<GameData, 'moves' | 'moveKeys'>, keys: ReadonlyArray<number | string | null> | undefined, own: number): (number | null)[] {
  const out: number[] = [];
  for (const k of keys ?? []) {
    const id = typeof k === 'number' ? k : typeof k === 'string' ? data.moveKeys?.[k] : undefined;
    if (id !== undefined && data.moves[id] && !out.includes(id)) out.push(id);
    if (out.length >= MOVE_SLOTS) break;
  }
  if (!out.length) out.push(own);
  const slots: (number | null)[] = out;
  while (slots.length < MOVE_SLOTS) slots.push(null);
  return slots;
}

export type MoveClass = 'physical' | 'special' | 'status';
/** physical / special by the levels config; a move with no power and no fixed damage is 'status' (accepted as an action, no damage in M1). */
export const moveClassOf = (cfg: LevelsConfig, mv: MoveDef): MoveClass => mv.power <= 0 && !(mv.slots ?? mv.effects ?? []).some((e) => e.id === 0) ? 'status' : moveCategory(cfg, mv);

export interface MoveOption {
  slot: number; moveId: number; move: MoveDef; category: MoveClass;
  /** attack options per facing for THIS move (same shape as attackTargets: cells, targets, enemies, objects); empty = no target from the unit's cell */
  attacks: AttackOption[];
  /** DESIGN locks (locks.ts): why the move cannot be used now (taunt / encore / disable / torment / heal_block / imprison / last); absent = usable */
  locked?: string;
}
/** The legal-action API of slice E1 for one unit: every known move with its own shape / targets from the unit's current cell. Choose with `{type: 'attack', unit, dir, moveSlot}`. */
export function moveOptions(s: BattleState, unitId: number, cfg: LevelsConfig): MoveOption[] {
  const u = s.units.find((v) => v.id === unitId);
  if (!u || !u.moves) return [];
  const out: MoveOption[] = [];
  u.moves.forEach((m, slot) => {
    if (m === null) return;
    const move = s.data.moves[m];
    const locked = moveLockReason(s, u, m);   // DESIGN locks (locks.ts): shown greyed with the reason
    out.push({ slot, moveId: m, move, category: moveClassOf(cfg, move), attacks: locked ? [] : withMoveId(u, m, () => attackTargets(s, unitId)), ...(locked ? { locked } : {}) });
  });
  const st = struggleSlot(s, u);   // Struggle (9.73): the virtual entry while no known move is usable (first empty slot, else an extra entry)
  if (st !== undefined) { const move = s.data.moves[s.data.struggleId as number]; out.push({ slot: st, moveId: move.id, move, category: moveClassOf(cfg, move), attacks: withMoveId(u, move.id, () => attackTargets(s, unitId)) }); out.sort((a, b) => a.slot - b.slot); }
  return out;
}

export interface KillRecord { victimIndex: number; killerUid?: number; alive: number[] }
/**
 * Collects what slice C's BattleResult needs from the events of a levels battle (docs 9.3): `fielded` (all units of the player's side at the start: on the field = participation),
 * `kills` {victimIndex, killerUid, alive} and the optional `movesUsed` (uid -> move id -> times used). Create it at battle start; `feed(s, events)` after every action with the state AFTER it;
 * `result(s)` when the battle is over. Map battle unit ids to run uids / enemy indices with `uidOf` / `indexOf` (default: the unit id; enemy index = position among the enemy units at start).
 */
export class ResultTracker {
  readonly playerSide: number; readonly uidOf: (id: number) => number; readonly indexOf: (id: number) => number;
  readonly fielded: number[]; readonly kills: KillRecord[] = []; readonly movesUsed: Record<number, Record<number, number>> = {};
  /** Per MoveDef id (all player units together): `uses` = attack actions, `hits` = uses that landed at least one hit on an enemy, `damage` = total HP damage dealt to enemies. Observation only (telemetry v2): nothing here feeds a rule. */
  readonly moveStats: Record<number, { uses: number; hits: number; damage: number }> = {};
  private side = new Map<number, number>(); private lastHit = new Map<number, number>();
  constructor(s0: BattleState, playerSide: number, uidOf: (id: number) => number = (x) => x, indexOf?: (id: number) => number) {
    this.playerSide = playerSide; this.uidOf = uidOf;
    const enemies = s0.units.filter((u) => u.side !== playerSide).map((u) => u.id);
    this.indexOf = indexOf ?? ((id) => enemies.indexOf(id));
    for (const u of s0.units) this.side.set(u.id, u.side);
    this.fielded = s0.units.filter((u) => u.side === playerSide).map((u) => uidOf(u.id));
  }
  feed(s: BattleState, events: ReadonlyArray<BattleEvent>): void {
    const cur = new Map<number, { move: number; landed: boolean }>();   // the move each player unit is using in THIS action: later `damaged` events of that unit belong to it
    for (const e of events) {
      if (e.type === 'attacked') {
        if (this.side.get(e.unit) === this.playerSide) {
          const m = (this.movesUsed[this.uidOf(e.unit)] ??= {}); m[e.move] = (m[e.move] ?? 0) + 1;
          (this.moveStats[e.move] ??= { uses: 0, hits: 0, damage: 0 }).uses++; cur.set(e.unit, { move: e.move, landed: false });
        }
      } else if (e.type === 'damaged') {
        if (e.damage > 0) this.lastHit.set(e.target, e.unit);
        const c = cur.get(e.unit), ts = this.side.get(e.target);
        if (c && ts !== undefined && ts !== this.playerSide) {
          const st = this.moveStats[c.move];
          if (e.hit && !e.blocked && !c.landed) { c.landed = true; st.hits++; }
          if (e.hit && !e.blocked) st.damage += Math.max(0, e.damage);
        }
      }
      else if (e.type === 'ko') {
        const sd = this.side.get(e.unit);
        if (sd === undefined || sd === this.playerSide) continue;
        const k = this.lastHit.get(e.unit);
        const killer = k !== undefined && this.side.get(k) === this.playerSide ? this.uidOf(k) : undefined;
        this.kills.push({ victimIndex: this.indexOf(e.unit), ...(killer !== undefined ? { killerUid: killer } : {}), alive: s.units.filter((u) => u.side === this.playerSide && u.hp > 0).map((u) => this.uidOf(u.id)) });
      }
    }
  }
  /** The run engine's BattleResult (run.ts applyBattleResult). `won` = the player's side won. */
  result(s: BattleState): BattleResult & { movesUsed: Record<number, Record<number, number>>; moveStats: Record<number, { uses: number; hits: number; damage: number }> } {
    return { won: s.over && s.winner === this.playerSide, fielded: [...this.fielded], kills: this.kills.map((k) => ({ ...k, alive: [...k.alive] })), movesUsed: this.movesUsed, moveStats: Object.fromEntries(Object.entries(this.moveStats).map(([k, v]) => [k, { ...v }])) };
  }
}
