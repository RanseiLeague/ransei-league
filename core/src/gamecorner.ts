// GAME CORNER (run event; design choice, not ROM; user 2026-11-23): a double-or-nothing game with the run's gold, on an 'event' Route marked RunNode.gc (levels runs only).
// Rules: the player picks a STAKE (presets 25 / 50 / 100 % of the gold, or any amount 1..gold; paid into the pot at once), then each round picks the LEFT or RIGHT button (50 / 50). A win doubles the pot, a loss
// empties it (the stake is gone and the game ends). At most GC_MAX_ROUNDS (3) rounds; after a win the player may cash out (the pot goes to the purse) or play again; after the last win the pot must be cashed out.
// Leaving the node with a live pot (leaveNode) cashes it out first: walking away always keeps what is in the pot.
// SAVE SAFE: the winning side of every round (`rolls`) is drawn ONCE when the node is opened, from (run seed, stage, node, salt 0x6a3c02), and stored in the pending state, so a reload never changes a result. The stake does not
// influence the rolls. No ROM data, no text: the UI draws the screen.
import { randInt } from './rng.ts';
import { mixSeed, streamFrom } from './run_data.ts';
import type { RunState, RunNode } from './run.ts';

export const GC_MAX_ROUNDS = 3;
export const GC_STAKE_PCT = [25, 50, 100] as const;
export type GcSide = 0 | 1;   // 0 = left button, 1 = right button
export interface GameCornerState {
  kind: 'gameCorner';
  /** winning side of rounds 1..3, drawn when the node opened */
  rolls: GcSide[];
  /** gold put in at the start (0 = not started: the stake screen) */
  stake: number;
  /** gold in the pot now (doubles on a win, 0 after a loss or after the cash-out) */
  pot: number;
  /** rounds played so far; `picks[i]` = the side picked in round i + 1 */
  round: number; picks: GcSide[];
  /** 'stake' = choosing the stake, 'play' = staked (a pick is due while rounds are left, else only the cash-out), 'lost' = pot gone, 'cashed' = pot paid out */
  phase: 'stake' | 'play' | 'lost' | 'cashed';
  /** the gold paid to the purse by the cash-out (result summary) */
  paid?: number;
}

/** Called by openNode for a Game Corner node. */
export function gameCornerOpen(run: RunState, node: RunNode): GameCornerState {
  const { rng } = streamFrom(mixSeed(mixSeed(run.seed, 0x6a3c02), (run.stage << 8) | node.id! ));
  const rolls: GcSide[] = []; for (let i = 0; i < GC_MAX_ROUNDS; i++) rolls.push(randInt(rng, 2) as GcSide);
  return { kind: 'gameCorner', rolls, stake: 0, pot: 0, round: 0, picks: [], phase: 'stake' };
}
const gc = (run: RunState): GameCornerState => { if (run.pending?.kind !== 'gameCorner') throw new Error('no game corner pending'); return run.pending; };
/** The stake presets for the current gold: 25 / 50 / 100 %, rounded down, at least 1, without duplicates ({ pct, gold }). Empty when the player has no gold. */
export function gameCornerStakes(run: RunState): { pct: number; gold: number }[] {
  const out: { pct: number; gold: number }[] = [];
  for (const pct of GC_STAKE_PCT) { const gold = Math.max(1, Math.floor(run.money * pct / 100)); if (run.money >= 1 && !out.some(o => o.gold === gold)) out.push({ pct, gold }); }
  return out;
}
/** Put `stake` gold (an integer 1..money) into the pot and start round 1. */
export function gameCornerStart(run: RunState, stake: number): GameCornerState {
  const g = gc(run);
  if (g.phase !== 'stake') throw new Error('game corner: already started');
  if (!Number.isInteger(stake) || stake < 1 || stake > run.money) throw new Error('game corner: bad stake');
  run.money -= stake; g.stake = stake; g.pot = stake; g.phase = 'play';
  run.log.push(`Game Corner: staked ${stake} gold`);
  return g;
}
/** Pick a button for the next round: returns the outcome. A win doubles the pot (the 3rd win leaves only the cash-out), a loss empties it. */
export function gameCornerPick(run: RunState, side: GcSide): { win: boolean; winning: GcSide; pot: number; round: number; final: boolean } {
  const g = gc(run);
  if (g.phase !== 'play' || g.round >= GC_MAX_ROUNDS) throw new Error('game corner: no round to play');
  if (side !== 0 && side !== 1) throw new Error('game corner: bad side');
  const winning = g.rolls[g.round], win = side === winning;
  g.picks.push(side); g.round++;
  if (win) { g.pot *= 2; run.log.push(`Game Corner: round ${g.round} won, pot ${g.pot}`); }
  else { g.pot = 0; g.phase = 'lost'; run.log.push(`Game Corner: round ${g.round} lost, ${g.stake} gold gone`); }
  return { win, winning, pot: g.pot, round: g.round, final: !win || g.round >= GC_MAX_ROUNDS };
}
/** Can the player play another round (staked, last round won, rounds left)? */
export const gameCornerCanPlay = (g: GameCornerState): boolean => g.phase === 'play' && g.round < GC_MAX_ROUNDS;
/** Pay the pot to the purse (only after at least one round was won or none played: the player walks away). Returns the gold paid. Safe to call twice. */
export function gameCornerCashOut(run: RunState): number {
  const g = gc(run);
  if (g.phase === 'lost' || g.phase === 'cashed') return g.paid ?? 0;
  const paid = g.pot; run.money += paid; g.pot = 0; g.phase = 'cashed'; g.paid = paid;
  if (g.stake > 0) run.log.push(`Game Corner: cashed out ${paid} gold`);
  return paid;
}
/** Net result of the game so far: gold gained (negative = lost). */
export const gameCornerNet = (g: GameCornerState): number => g.stake === 0 ? 0 : (g.phase === 'cashed' ? (g.paid ?? 0) : g.pot) - g.stake;
