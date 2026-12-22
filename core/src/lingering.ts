// DESIGN wave B (levels rules, design choice, NOT ROM): over-time and condition effects the ROM has no counterpart for: Leech Seed / Nightmare / Curse (`linger`), Destiny Bond (`linger` bond),
// Thrash / Rollout rampage lock (`rampage`), Magnet Rise / Telekinesis / Smack Down (`levitate`). State is plain JSON on Unit (seed, nightmare, cursed, bond, lev, tk, grounded, chain), hashed only when present; every
// draw goes through the battle rng and only the rampage range draws. Gen V behaviour is followed; where the grid game has no counterpart (switching) the effect lasts until the unit falls.
import type { BattleEvent, BattleState, Fraction, MoveDef, MoveFx, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { unitById } from './grid.ts';
import { designInflict } from './status.ts';
import { healBlocked } from './locks.ts';
import { changeStage } from './stages.ts';
import { setMoveReverse } from './movebattle.ts';
import { levelSpeedOf } from './damage.ts';
import type { StageStat } from './stages.ts';
const STAT_OF: Record<string, StageStat> = { atk: 'atk', def: 'def', spa: 'spa', spd: 'sdf', sdf: 'sdf', spe: 'spe', acc: 'acc', eva: 'eva' };

type Emit = (e: BattleEvent) => void;
const isInt = (n: unknown, a: number, b: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= a && n <= b;
const frac = (f: unknown, maxD = 16): Fraction | null => Array.isArray(f) && f.length === 2 && isInt(f[0], 1, maxD) && isInt(f[1], 1, maxD) && f[0] <= f[1] ? [f[0], f[1]] : null;
const ST = { SLEEP: 2, CONFUSION: 6 } as const;   // status ids (abilities.ts ST; not imported: import cycle with status.ts)
const TY_GRASS = 4, TY_GHOST = 13;   // core type ids (ROM type order)
export const LINGER_DEFAULT: Record<string, Fraction> = { seed: [1, 8], nightmare: [1, 4], curse: [1, 4], bond: [1, 1], grudge: [1, 1] };
/** The user-side lingers (no enemy needed): Destiny Bond and Grudge. */
export const userLinger = (e: string): boolean => e === 'bond' || e === 'grudge';

/** Parse `linger` / `rampage` / `levitate` entries. */
export function lingerOfEntry(e: any, fx: MoveFx): boolean {
  switch (e.kind) {
    case 'linger': {
      if (e.effect !== 'seed' && e.effect !== 'nightmare' && e.effect !== 'curse' && e.effect !== 'bond' && e.effect !== 'grudge') return true;
      const f = e.fraction === undefined ? LINGER_DEFAULT[e.effect] : frac(e.fraction);
      if (f) fx.linger = { effect: e.effect, fraction: f };
      return true;
    }
    case 'rampage': {
      const t = Array.isArray(e.turns) ? e.turns : [e.turns, e.turns];
      if (t.length === 2 && isInt(t[0], 2, 8) && isInt(t[1], t[0], 8) && (e.confuse === undefined || typeof e.confuse === 'boolean')) fx.rampage = { min: t[0], max: t[1], confuse: e.confuse !== false };
      return true;
    }
    case 'levitate': {
      if ((e.op === 'raise' && (e.target === 'user' || e.target === 'enemy') && (e.turns === undefined || isInt(e.turns, 1, 8))) || (e.op === 'ground' && e.target === undefined)) {
        fx.levitate = { op: e.op, target: e.op === 'ground' ? 'enemy' : e.target, turns: e.turns ?? 5, tk: e.tk === true };
      }
      return true;
    }
    case 'bide': fx.bide = true; return true;
    case 'proxy': if (e.mode === 'pool' || e.mode === 'known' || e.mode === 'last') fx.proxy = { mode: e.mode }; return true;
    case 'room': if ((e.room === 'magic' || e.room === 'trick') && isInt(e.turns, 1, 8)) fx.room = { room: e.room, turns: e.turns }; return true;
    case 'me_first': fx.meFirst = true; return true;
    case 'side_stage': { const st = STAT_OF[e.stat]; if (st && isInt(e.stages, -6, 6) && e.stages !== 0 && isInt(e.turns, 1, 8)) fx.sideStage = { stat: st, stages: e.stages, turns: e.turns }; return true; }
    case 'snatch': fx.snatch = true; return true;
    case 'provoke': fx.provoke = true; return true;
    case 'hidden_type': if (e.mode === 'coverage' || e.mode === 'primary') fx.hiddenType = e.mode; return true;
    case 'stockpile': { if (e.op === 'add' || e.op === 'swallow' || e.op === 'spit') fx.stock = { op: e.op }; return true; }
    default: return false;
  }
}

const hasT = (s: BattleState, u: Unit, ty: number): boolean => s.data.species[u.species].types.indexOf(ty) >= 0;
/** Ghost-type user (Curse takes its cursing form). */
export const isGhost = (s: BattleState, u: Unit): boolean => hasT(s, u, TY_GHOST);

/** The user part of a `linger` (Destiny Bond) and the curse cost: call once per use. Returns false when the move failed. */
export function applyBond(u: Unit, mv: MoveDef, emit: Emit): void {
  if (!mv.fx || !mv.fx.linger || !userLinger(mv.fx.linger.effect)) return;
  if (mv.fx.linger.effect === 'grudge') { u.grudge = mv.id; emit({ type: 'lingerSet', unit: u.id, by: u.id, move: mv.id, effect: 'grudge' }); return; }
  u.bond = true; emit({ type: 'lingerSet', unit: u.id, by: u.id, move: mv.id, effect: 'bond' });
}

/** The enemy part: Leech Seed / Nightmare / Curse on `t` (a landed status move). Failures: `moveFailed` already / immune / hp_low. */
export function applyLinger(s: BattleState, u: Unit, t: Unit, mv: MoveDef, emit: Emit): void {
  const L = mv.fx && mv.fx.linger; if (!L || userLinger(L.effect) || t.hp <= 0) return;
  const fail = (reason: string): void => emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason });
  if (L.effect === 'seed') {
    if (t.seed) return fail('already');
    if (hasT(s, t, TY_GRASS)) return fail('immune');
    t.seed = { by: u.id, fraction: [L.fraction[0], L.fraction[1]] };
  } else if (L.effect === 'nightmare') {
    if (t.nightmare) return fail('already');
    if (t.status !== ST.SLEEP) return fail('immune');
    t.nightmare = true;
  } else {   // curse: only the Ghost form reaches here; the user pays half its max HP
    if (t.cursed) return fail('already');
    const cost = Math.max(1, Math.floor(u.maxHp / 2));
    if (u.hp <= cost) return fail('hp_low');
    u.hp -= cost; emit({ type: 'recoil', unit: u.id, move: mv.id, amount: cost, hp: u.hp });
    t.cursed = { by: u.id, fraction: [L.fraction[0], L.fraction[1]] };
  }
  emit({ type: 'lingerSet', unit: t.id, by: u.id, move: mv.id, effect: L.effect });
}

/** Phase END of the unit's own army: Leech Seed (the seeder heals what the unit loses), Nightmare (only while asleep), Curse. Returns true when the unit fell. */
export function lingerTicks(s: BattleState, u: Unit, emit: Emit): boolean {
  const hit = (effect: 'seed' | 'nightmare' | 'curse', f: Fraction, by?: Unit): void => {
    const amt = Math.min(u.hp, Math.max(1, Math.floor((u.maxHp * f[0]) / f[1])));
    u.hp -= amt;
    let healed = 0;
    if (by && by.hp > 0 && !healBlocked(by)) { healed = Math.min(by.maxHp - by.hp, amt); by.hp += healed; }
    emit({ type: 'lingerDamage', unit: u.id, effect, amount: amt, hp: u.hp, ...(by ? { by: by.id, healed } : {}) });
  };
  if (u.seed) {
    const by = unitById(s, u.seed.by);
    if (!by) { delete u.seed; emit({ type: 'lingerEnded', unit: u.id, effect: 'seed' }); } else hit('seed', u.seed.fraction, by);
  }
  if (u.hp > 0 && u.nightmare) {
    if (u.status !== ST.SLEEP) { delete u.nightmare; emit({ type: 'lingerEnded', unit: u.id, effect: 'nightmare' }); } else hit('nightmare', LINGER_DEFAULT.nightmare);
  }
  if (u.hp > 0 && u.cursed) hit('curse', u.cursed.fraction);
  return u.hp <= 0;
}

/** Grudge (design choice, not ROM; replaces Gen V 'the killer move's PP drops to 0'): the unit `k` that was knocked out by `attacker`'s move `mvId` seals that move for the attacker for the rest of the battle (a permanent `disable`
 *  lock). Only an enemy's move counts; a second seal of the same move is a no-op. Call for every KO by a move, after the KO is resolved. */
export function grudgeTriggered(k: Unit, attacker: Unit, mvId: number, emit: Emit): boolean {
  if (k.grudge === undefined || attacker.hp <= 0 || k.side === attacker.side) return false;
  if (attacker.locks && attacker.locks.some((l) => l.perm && l.arg === mvId)) return false;
  (attacker.locks ??= []).push({ lock: 'disable', turns: 0, by: k.id, move: k.grudge, arg: mvId, perm: true });
  emit({ type: 'grudgeSealed', unit: attacker.id, by: k.id, move: mvId });
  return true;
}
/** Destiny Bond: a bonded unit knocked out by an attack takes the attacker with it. Cleared when its army's next phase starts. */
export function bondTriggered(k: Unit, attacker: Unit, emit: Emit): boolean {
  if (!k.bond || attacker.hp <= 0 || k.side === attacker.side) return false;
  attacker.hp = 0; emit({ type: 'lingerDamage', unit: attacker.id, effect: 'bond', amount: 0, hp: 0, by: k.id }); return true;
}
export function clearBonds(s: BattleState, side: number): void { for (const u of s.units) if (u.side === side) { if (u.bond) delete u.bond; if (u.snatch) delete u.snatch; if (u.meFirst) delete u.meFirst; } }

/** Rampage (Thrash / Rollout): after the first use the unit is locked into the move for the rest of N uses (lock 'rampage', arg = move), then confused when `confuse`. One draw only for a range. */
export function startRampage(s: BattleState, u: Unit, mv: MoveDef, rng: Rng, emit: Emit): void {
  const R = mv.fx && mv.fx.rampage; if (!R || u.hp <= 0) return;
  if (u.locks && u.locks.some((l) => l.lock === 'rampage')) return;
  const n = R.min + (R.max > R.min ? randInt(rng, R.max - R.min + 1) : 0);
  (u.locks ??= []).push({ lock: 'rampage', turns: n, by: u.id, move: mv.id, arg: mv.id });
  emit({ type: 'lockApplied', unit: u.id, by: u.id, move: mv.id, lock: 'rampage', turns: n, arg: mv.id });
}
/** A rampage lock ran out: confusion for the user when the move says so. */
export function rampageEnded(s: BattleState, u: Unit, moveId: number, rng: Rng, emit: Emit): void {
  const mv = s.data.moves[moveId];
  if (mv && mv.fx && mv.fx.rampage && mv.fx.rampage.confuse && u.hp > 0) designInflict(s, u, u, ST.CONFUSION, 100, rng, emit);
}

/** Levitate: raise (user or enemy, `turns` of its own phase ends, `tk` = attacks always hit) or ground (Smack Down: Flying type / Levitate no longer count, for the battle). */
export function applyLevitate(s: BattleState, u: Unit, t: Unit, mv: MoveDef, emit: Emit): void {
  const L = mv.fx && mv.fx.levitate; if (!L || t.hp <= 0) return;
  if (L.op === 'ground') { if (t.grounded) return; t.grounded = true; delete t.lev; delete t.tk; emit({ type: 'levitated', unit: t.id, by: u.id, move: mv.id, grounded: true }); return; }
  if (t.grounded || (t.lev ?? 0) > 0) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: t.grounded ? 'immune' : 'already' }); return; }
  t.lev = L.turns + (t.side === u.side ? 1 : 0); if (L.tk) t.tk = true;
  emit({ type: 'levitated', unit: t.id, by: u.id, move: mv.id, turns: t.lev, tk: L.tk });
}
/** Phase end of the unit's army: the levitation falls by one. */
export function levitateTick(u: Unit, emit: Emit): void {
  if (!u.lev) return;
  u.lev--;
  if (u.lev <= 0) { delete u.lev; delete u.tk; emit({ type: 'levitateEnded', unit: u.id }); }
}

/** Stockpile family (design choice, Gen V). Returns false when the move failed (full / empty). `add` is checked before the stat change (stockFull), swallow / spit after. */
export const stockFull = (u: Unit, mv: MoveDef): boolean => !!mv.fx && !!mv.fx.stock && mv.fx.stock.op === 'add' && (u.stock ?? 0) >= 3;
export function applyStock(s: BattleState, u: Unit, mv: MoveDef, emit: Emit): void {
  const S = mv.fx && mv.fx.stock; if (!S || u.hp <= 0) return;
  const n = u.stock ?? 0;
  if (S.op === 'add') { if (n >= 3) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'already' }); return; } u.stock = n + 1; emit({ type: 'stockpiled', unit: u.id, move: mv.id, op: 'add', stock: u.stock }); return; }
  if (S.op === 'swallow' && n === 0) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'no_stock' }); return; }
  if (S.op === 'swallow' && !healBlocked(u)) {   // Gen V: 1 stack 1/4, 2 stacks 1/2, 3 stacks all of the max HP
    const amt = Math.max(0, Math.min(u.maxHp - u.hp, Math.floor((u.maxHp * [0, 1, 2, 4][n]) / 4)));
    u.hp += amt; emit({ type: 'healed', unit: u.id, move: mv.id, amount: amt, hp: u.hp });
  }
  if (n > 0) { const st = (u.stg ??= {}) as Record<string, number>; for (const k of ['def', 'sdf']) st[k] = Math.max(-6, (st[k] ?? 0) - n); }   // the stacked Def / Sp. Def go away
  delete u.stock; emit({ type: 'stockpiled', unit: u.id, move: mv.id, op: S.op, stock: 0 });
}

/** Bide (design choice, Gen V): the first use starts it (the user is locked into Bide for the next 2 uses, each of which only stores); the use after that releases twice the damage taken. Returns 'store' | 'release' | null (not a Bide). */
export function bidePhase(u: Unit, mv: MoveDef, emit: Emit): 'store' | 'release' | null {
  if (!mv.fx || !mv.fx.bide) return null;
  if (!u.bide) {
    u.bide = { n: 2, dmg: 0 };
    (u.locks ??= []).push({ lock: 'rampage', turns: 2, by: u.id, move: mv.id, arg: mv.id });
    emit({ type: 'bideStarted', unit: u.id, move: mv.id });
  }
  if (u.bide.n > 0) { u.bide.n--; return 'store'; }
  return 'release';
}

/** Moves Metronome / Sleep Talk never pick (design choice 9.60): other move-callers, battle-flow / guard moves that make no sense when called, and moves that need setup or a partner. */
const PROXY_DENY = ['metronome', 'sleep-talk', 'copycat', 'me-first', 'snatch', 'mimic', 'assist', 'struggle', 'transform', 'sketch', 'teleport', 'splash', 'counter', 'mirror-coat', 'metal-burst', 'protect', 'detect', 'endure', 'quick-guard', 'wide-guard', 'bide', 'focus-punch', 'after-you', 'rage-powder', 'follow-me', 'trick-room', 'magic-room', 'destiny-bond', 'mean-look', 'block', 'spider-web', 'baton-pass', 'helping-hand', 'fling', 'trick', 'switcheroo'];
/** The move a `proxy` move uses instead (-1 = none can be used). One rng draw. Metronome: the whole move list (sorted by id, deny list above, damaging or status alike); Sleep Talk: the user's other known moves. */
export function chooseProxy(s: BattleState, u: Unit, base: MoveDef, rng: Rng): number {
  const P = base.fx && base.fx.proxy; if (!P) return -1;
  const keys = s.data.moveKeys || {}, deny = new Set<number>(); for (const k of PROXY_DENY) if (keys[k] !== undefined) deny.add(keys[k]);
  for (let m = 0; m < s.data.moves.length; m++) if (s.data.moves[m] && s.data.moves[m].fx && (s.data.moves[m].fx!.charge || s.data.moves[m].fx!.away)) deny.add(m);   // two-turn moves need their own slot to release (fxstate.ts), so a called move never charges
  let pool: number[];
  if (P.mode === 'last') pool = s.lastUsed !== undefined && !deny.has(s.lastUsed) && s.lastUsed !== base.id && !!s.data.moves[s.lastUsed] ? [s.lastUsed] : [];   // Copycat: the last move anyone used
  else if (P.mode === 'known') pool = (u.moves || []).filter((m): m is number => m !== null && m !== base.id && !deny.has(m) && !!s.data.moves[m]);
  else pool = Object.values(keys).filter((m, i, a) => a.indexOf(m) === i && m !== base.id && !deny.has(m) && !!s.data.moves[m]).sort((a, b) => a - b);
  if (!pool.length) return -1;
  return P.mode === 'last' ? pool[0] : pool[randInt(rng, pool.length)];
}

/** Magic Room / Tailwind (design choices 9.61): start the state (user-side part of the move). */
export function applyRoomFx(s: BattleState, u: Unit, mv: MoveDef, emit: Emit): void {
  const fx = mv.fx; if (!fx) return;
  if (fx.room && fx.room.room === 'trick') {   // Trick Room (9.63): using it again while active ends it (Gen V); the Move reversal is movebattle.ts setMoveReverse
    if (s.trickRoom) { delete s.trickRoom; setMoveReverse(s, false, u.side); emit({ type: 'roomEnded', room: 'trick' }); }
    else { s.trickRoom = { turns: fx.room.turns, by: u.id }; setMoveReverse(s, true, u.side); emit({ type: 'roomStarted', room: 'trick', turns: fx.room.turns, by: u.id, move: mv.id }); }
  } else if (fx.room) { s.magicRoom = { turns: fx.room.turns, by: u.id }; emit({ type: 'roomStarted', room: 'magic', turns: fx.room.turns, by: u.id, move: mv.id }); }
  if (fx.sideStage) {
    const L = fx.sideStage, list = (s.sideBuffs ??= []), units: { id: number; d: number }[] = [];
    for (const x of s.units) {
      if (x.side !== u.side || x.hp <= 0) continue;
      const c = changeStage(x, L.stat, L.stages); units.push({ id: x.id, d: c.applied });
      emit({ type: 'statChange', unit: x.id, by: u.id, move: mv.id, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after });
    }
    const old = list.findIndex((b) => b.side === u.side && b.stat === L.stat); if (old >= 0) list.splice(old, 1);   // recast: the new one replaces the timer (its stages stack once)
    list.push({ side: u.side, stat: L.stat, turns: L.turns, units });
  }
}
/** Every round wrap: Magic Room and side stage buffs count down; an ended buff takes its stages back. */
export function tickRooms(s: BattleState, emit: Emit): void {
  if (s.magicRoom && --s.magicRoom.turns <= 0) { delete s.magicRoom; emit({ type: 'roomEnded', room: 'magic' }); }
  if (s.trickRoom && --s.trickRoom.turns <= 0) { delete s.trickRoom; setMoveReverse(s, false, s.side); emit({ type: 'roomEnded', room: 'trick' }); }
  if (s.sideBuffs) {
    for (const b of s.sideBuffs) b.turns--;
    for (const b of s.sideBuffs) if (b.turns <= 0) {
      for (const x of b.units) { const t = unitById(s, x.id); if (t && t.hp > 0 && x.d !== 0) { const c = changeStage(t, b.stat, -x.d); emit({ type: 'statChange', unit: t.id, by: t.id, move: 0, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after }); } }
      emit({ type: 'sideStageEnded', side: b.side, stat: b.stat });
    }
    s.sideBuffs = s.sideBuffs.filter((b) => b.turns > 0); if (!s.sideBuffs.length) delete s.sideBuffs;
  }
}

/** Provoked (design choice 9.62): set on the target; true when the unit can attack something from where it stands (any known move, any facing), so it must do that before it moves. */
export function mustAttackFirst(s: BattleState, u: Unit, canHit: (u: Unit) => boolean): boolean {
  return !!u.provoked && !u.hasActed && canHit(u);
}

/** Snatch (design choice 9.62): put the shield up. */
export function applySnatch(u: Unit, mv: MoveDef, emit: Emit): void { if (mv.fx && mv.fx.snatch && u.hp > 0) { u.snatch = true; emit({ type: 'snatchSet', unit: u.id, move: mv.id }); } }
/** Snatch: a buff (positive stat stages on the user) or a heal used by `u` within 5x5 of a shielded unit also lands on that unit. */
export function snatchMirror(s: BattleState, u: Unit, mv: MoveDef, buffs: { stat: StageStat; stages: number; target: string }[], emit: Emit): void {
  for (const z of s.units) {
    if (!z.snatch || z.hp <= 0 || z.id === u.id || Math.abs(z.x - u.x) > 2 || Math.abs(z.y - u.y) > 2) continue;
    for (const b of buffs) if (b.target === 'user' && b.stages > 0) {
      const c = changeStage(z, b.stat, b.stages);
      emit({ type: 'statChange', unit: z.id, by: u.id, move: mv.id, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after });
      emit({ type: 'snatchMirrored', unit: z.id, from: u.id, move: mv.id, what: 'stat' });
    }
    const f = (mv.fx && (mv.fx.heal || (mv.fx.healShape && mv.fx.healShape.self ? mv.fx.healShape.fraction : undefined))) as Fraction | undefined;
    if (f && !healBlocked(z)) {
      const amt = Math.max(0, Math.min(z.maxHp - z.hp, Math.max(1, Math.floor((z.maxHp * f[0]) / f[1]))));
      z.hp += amt; emit({ type: 'healed', unit: z.id, move: mv.id, amount: amt, hp: z.hp }); emit({ type: 'snatchMirrored', unit: z.id, from: u.id, move: mv.id, what: 'heal' });
    }
  }
}

/** Me First (design choice 9.63): the enemy part. Fails when the user is not currently faster than the target. */
export function applyMeFirst(s: BattleState, u: Unit, t: Unit, mv: MoveDef, emit: Emit): void {
  if (!mv.fx || !mv.fx.meFirst || t.hp <= 0 || u.hp <= 0) return;
  if (levelSpeedOf(s, u) <= levelSpeedOf(s, t)) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'slower' }); return; }
  u.meFirst = { target: t.id }; emit({ type: 'meFirstSet', unit: u.id, target: t.id, move: mv.id });
}
/** Me First: `t` is about to attack with `moveId`. Returns the shielded units that interrupt: each is faster now, alive, and can hit `t` with that damaging move from where it stands (one facing). The reaction is spent either way. */
export function meFirstReactors(s: BattleState, t: Unit, moveId: number, emit: Emit): { z: Unit; dir: 0 | 1 | 2 | 3 }[] {
  const out: { z: Unit; dir: 0 | 1 | 2 | 3 }[] = [], mv = s.data.moves[moveId];
  for (const z of s.units) {
    if (!z.meFirst || z.meFirst.target !== t.id) continue;
    delete z.meFirst;
    if (z.hp <= 0 || !mv || mv.power <= 0 || levelSpeedOf(s, z) <= levelSpeedOf(s, t)) { emit({ type: 'moveFailed', unit: z.id, move: moveId, reason: 'no_interrupt' }); continue; }
    out.push({ z, dir: 0 });
  }
  return out;
}
