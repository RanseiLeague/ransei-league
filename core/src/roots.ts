// DESIGN effect kind `root` (levels rules, design choice, NOT ROM): Block, Mean Look, Spider Web
// It replaces the Gen V rule "the target cannot switch out or flee" (the grid has no switching). Reuse check: the ROM's own holds (Trap / Switch 86 objects, canMove, the original game)
// Are map gimmick objects with a map timer; none is held by a unit's action, so the channel lock is new state. Where it overlaps (cannot move, may still attack) it plugs into the same canMove gate as `trap`.
//
// Rule: a rooted unit cannot MOVE (it can still attack, use skills and items). There is NO timer: the root is a channel that lasts exactly as long as the USER keeps it up. It ends (rootEnded) when
// UserMoved   the user's cell changes (its own move, a dash, or any forced displacement: push, pull, swap, teleport),
// UserAct     the user takes an attack action with any other move, or with the same move that does not aim at this target again (waiting, items and skills keep it),
// UserDown    the user is KO'd (or leaves the battle),
// Displaced   the TARGET is forced off its cell (push, pull, swap, teleport, scatter): forced displacement is allowed and tears it free, as for `trap`,
// (the target's KO removes it with the unit).
// Re-using the rooting move aimed at the same target keeps the root (nothing to refresh: no timer); with an area shape it roots every enemy it newly hits, and drops the roots on units it no longer aims at.
// Stacking: roots are per source (user + move); the target is rooted while at least one is up; each ends on its own conditions. A user that is asleep / flinched / paralysed / itself rooted loses nothing: only the
// Events above end a root. Spider Web carries `fraction`: at the end of each of the rooted unit's own army phases it loses floor(maxHP x fraction), min 1 (capped, as the `trap` chip), once per chip source.
// Accuracy: the move's authored accuracy, a miss roots nothing, speed dodge applies (the normal enemy-stage hit roll). Pure state, no rng of its own.
import type { BattleEvent, BattleState, MoveDef, Unit } from './types.ts';
import { unitById } from './grid.ts';

type Emit = (e: BattleEvent) => void;
/** Own army phases a unit is immune to being rooted again after its last root ends (anti-stunlock; user 2026-12-06, balance). */
export const ROOT_COOLDOWN = 2;
export type RootEnd = 'userMoved' | 'userAct' | 'userDown' | 'displaced';

/** The unit is rooted by at least one live source. */
export const isRooted = (s: BattleState, u: Unit): boolean => !!u.roots && u.roots.some((r) => !!unitById(s, r.by));

/** Root `t` (hit by `att`'s move `mv`, which carries `fx.root`). No effect on an ally, an away unit, or when this user's same move already roots it. true = newly rooted. */
export function applyRoot(s: BattleState, att: Unit, t: Unit, mv: MoveDef, emit: Emit): boolean {
  const rt = mv.fx && mv.fx.root;
  if (!rt || t.hp <= 0 || (t.side === att.side && !s.rules.friendlyFire) || t.noStatusKill) return false;
  if (t.roots) { emit({ type: 'moveFailed', unit: att.id, move: mv.id, reason: 'already_rooted', target: t.id }); return false; }   // a rooted unit cannot be refreshed or stacked (user 2026-12-06): only the user's channel rules end it
  if ((t.rootCd ?? 0) > 0) { emit({ type: 'moveFailed', unit: att.id, move: mv.id, reason: 'root_cooldown', target: t.id }); return false; }
  (t.roots ??= []).push({ by: att.id, move: mv.id, ax: att.x, ay: att.y, tx: t.x, ty: t.y, ...(rt.fraction ? { fraction: [rt.fraction[0], rt.fraction[1]] as [number, number] } : {}) });
  emit({ type: 'rooted', unit: t.id, by: att.id, move: mv.id, chip: !!rt.fraction });
  return true;
}

function drop(t: Unit, keep: (r: NonNullable<Unit['roots']>[number]) => boolean, reason: RootEnd, emit: Emit): void {
  if (!t.roots) return;
  const gone = t.roots.filter((r) => !keep(r));
  if (!gone.length) return;
  t.roots = t.roots.filter(keep);
  if (!t.roots.length) { delete t.roots; t.rootCd = ROOT_COOLDOWN; }
  for (const r of gone) emit({ type: 'rootEnded', unit: t.id, by: r.by, move: r.move, reason });
}

/** The attack action of `u` with move `mv` aiming at `aimed` (unit ids): every root of `u` survives only when it is this same rooting move and the target is aimed at again. Call before the move acts. */
export function rootsOnAttack(s: BattleState, u: Unit, mv: MoveDef, aimed: number[], emit: Emit): void {
  for (const t of s.units) if (t.roots && t.roots.some((r) => r.by === u.id)) drop(t, (r) => r.by !== u.id || (!!mv.fx && !!mv.fx.root && r.move === mv.id && aimed.indexOf(t.id) >= 0), 'userAct', emit);
}

/** Housekeeping after any action / KO (unit order): a root ends when its user is gone, the user's cell differs from where it applied the root, or the target was displaced. */
export function sweepRoots(s: BattleState, emit: Emit): void {
  for (const t of s.units) {
    if (!t.roots) continue;
    drop(t, (r) => !!unitById(s, r.by), 'userDown', emit);
    if (!t.roots) continue;
    drop(t, (r) => t.x === r.tx && t.y === r.ty, 'displaced', emit);
    if (!t.roots) continue;
    drop(t, (r) => { const o = unitById(s, r.by); return !!o && o.x === r.ax && o.y === r.ay; }, 'userMoved', emit);
  }
}

/** End of the unit's own army phase: the anti-stunlock cooldown runs down (only while it is not rooted). */
export function tickRootCd(u: Unit): void {
  if (u.rootCd && !u.roots) { u.rootCd--; if (u.rootCd <= 0) delete u.rootCd; }
}

/** End-of-phase chip of the rooted unit's own army (Spider Web): one hit per live chip source. Returns the total damage (0 = none); the caller removes a unit that fell. */
export function rootChip(s: BattleState, u: Unit, emit: Emit): number {
  if (!u.roots) return 0;
  let total = 0;
  for (const r of u.roots) {
    if (!r.fraction || !unitById(s, r.by) || u.hp <= 0) continue;
    let dmg = Math.max(1, Math.floor((u.maxHp * r.fraction[0]) / r.fraction[1]));
    if (u.noStatusKill) dmg = Math.min(dmg, u.hp - 1);
    dmg = Math.max(0, Math.min(dmg, u.hp));
    if (dmg <= 0) continue;
    u.hp -= dmg; total += dmg;
    emit({ type: 'rootDamage', unit: u.id, by: r.by, move: r.move, damage: dmg, hp: u.hp });
  }
  return total;
}
