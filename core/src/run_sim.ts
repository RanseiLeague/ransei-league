// Average-player simulation: plays a whole run with a fixed greedy policy (always wins battles) and records, at every boss, the player's
// (policy: take a recruit while the army has room, else Link; the enemy size is fixed, so a player must out-recruit the curve) mean unit strength against the boss army's mean unit strength. Used to tune GROWTH (tests: "stays challenging but keeps pace").
import { speciesStrength } from './stats.ts';
import type { RunData } from './run_data.ts';
import { GROWTH } from './growth.ts';
import { evoItemsWanted } from './evolution.ts';
import { checkEvolutions, applyEvolution, giveItem, applyBattleResult, battleRequest, currentNode, leaveNode, newRun, openNode, pickReward, pickRecruitWarrior, replacePair, pickStarter, pickWarrior, pickWild, shopStock, buyItem, useLinkItem, STAGES } from './run.ts';
import type { RunState, UnitSpec } from './run.ts';

export interface CurvePoint { evolved: number; stage: number; player: number; enemy: number; ratio: number; units: number }
const meanStrength = (d: RunData, a: UnitSpec[]) => a.reduce((s, u) => s + speciesStrength(d.species[u.species], u.link, u.bonus), 0) / (a.length || 1);

export interface NodePoint extends CurvePoint { node: number; kind: string; enemyUnits: number }
export function simulateAveragePlayer(d: RunData, seed: number): { curve: CurvePoint[]; nodes: NodePoint[]; run: RunState } {
  const run = newRun(d, seed); pickStarter(run, d, 0); pickWarrior(run, d, 0);
  const curve: CurvePoint[] = [], nodes: NodePoint[] = [];
  const str = (u: { species: number; link: number; bonus: number[] }) => speciesStrength(d.species[u.species], u.link, u.bonus);
  let guard = 0, evolved = 0;
  /** Greedy evolution policy: give wanted stones from the inventory, then take every pending evolution. */
  const evolveAll = () => {
    for (const u of run.army) for (const it of evoItemsWanted(d, u.species)) if (run.items[it] > 0 && u.item === undefined) giveItem(run, d, u.uid, it);
    for (let k = 0; k < 12 && run.evolutions?.length; k++) { applyEvolution(run, d, run.evolutions[0].uid); evolved++; checkEvolutions(run, d, true); }
  };
  while (run.phase === 'map' && guard++ < 500) {
    evolveAll();
    const t = currentNode(run).type;
    if (t === 'trainer' || t === 'gym' || t === 'elite' || t === 'champion') {
      const q = battleRequest(run, d);
      const pt: CurvePoint = { evolved, stage: run.stage, player: meanStrength(d, q.player), enemy: meanStrength(d, q.enemy), ratio: meanStrength(d, q.player) / meanStrength(d, q.enemy), units: q.player.length };
      nodes.push({ ...pt, node: run.node, kind: t, enemyUnits: q.enemy.length });
      if (t !== 'trainer') curve.push(pt);
      applyBattleResult(run, d, { won: true });
      if (run.pending?.kind === 'reward') {
        const o = run.pending.options, rank = (k: string) => (run.army.length < 6 ? ['pokemon', 'link', 'warrior', 'item', 'money'] : ['link', 'pokemon', 'warrior', 'item', 'money']).indexOf(k);
        pickReward(run, d, o.map((x, i) => i).sort((a, b) => rank(o[a].kind) - rank(o[b].kind))[0]);
        if (run.pending?.kind === 'recruit') { pickRecruitWarrior(run, d, 0); if (run.pending?.kind === 'recruit') replacePair(run, d, weakest(run, str)); }   // the best-Link warrior offered
      }
      continue;
    }
    if (t === 'shop') {                              // spend everything on Link items, strongest effect first, used on the weakest-Link units
      for (let k = 0; k < 20; k++) {
        const buy = shopStock(run, d).filter(s => GROWTH.itemLink[d.items[s.item].effect] && s.price <= run.money).sort((a, b) => b.price - a.price)[0];
        if (!buy) break;
        buyItem(run, d, buy.item); const u = [...run.army].sort((a, b) => a.link - b.link)[0]; useLinkItem(run, d, buy.item, u.uid);
      }
      for (const u of run.army) for (const it of evoItemsWanted(d, u.species)) { const b = shopStock(run, d).find(x => x.item === it && x.price <= run.money); if (b && u.item === undefined && !(run.items[it] > 0)) buyItem(run, d, it); }
      evolveAll(); leaveNode(run); continue;
    }
    openNode(run, d);
    if (run.pending?.kind === 'wild') { const o = run.pending.options; const i = o.map((x, i) => i).sort((a, b) => str({ ...o[b], bonus: [15, 15, 15, 15] }) - str({ ...o[a], bonus: [15, 15, 15, 15] }))[0]; pickWild(run, d, i); if (run.pending?.kind === 'recruit') { pickRecruitWarrior(run, d, 0); if (run.pending?.kind === 'recruit') replacePair(run, d, weakest(run, str)); } }
    else if (run.pending?.kind === 'gameCorner') leaveNode(run);   // the sim never gambles
    else if (run.pending?.kind === 'reward') { const o = run.pending.options, rank = (k: string) => (run.army.length < 6 ? ['pokemon', 'link', 'warrior', 'item', 'money'] : ['link', 'pokemon', 'warrior', 'item', 'money']).indexOf(k); pickReward(run, d, o.map((x, i) => i).sort((a, b) => rank(o[a].kind) - rank(o[b].kind))[0]); if (run.pending?.kind === 'recruit') { pickRecruitWarrior(run, d, 0); if (run.pending?.kind === 'recruit') replacePair(run, d, weakest(run, str)); } }
  }
  return { curve, nodes, run };
}
/** uid of the weakest unit when the army is full (a recruit then replaces it), else undefined. */
function weakest(run: RunState, str: (u: { species: number; link: number; bonus: number[] }) => number): number | undefined {
  return run.army.length >= 6 ? [...run.army].sort((a, b) => str(a) - str(b))[0].uid : undefined;
}
export { STAGES };

/** Printed table of enemy-vs-player strength per battle (n-th battle of the run), averaged over seeds ('Opponent balance'). `battles` = rows listed. */
export function strengthTable(d: RunData, seeds: number[], battles = 6): string {
  const rows: NodePoint[][] = [];
  for (const sd of seeds) simulateAveragePlayer(d, sd).nodes.slice(0, battles).forEach((p, i) => (rows[i] ??= []).push(p));
  const avg = (a: NodePoint[], f: (p: NodePoint) => number) => a.reduce((x, p) => x + f(p), 0) / a.length;
  const out = ['| battle | kind | Gym segment | player units | enemy units | player strength | enemy strength | enemy / player |', '|---|---|---|---|---|---|---|---|'];
  rows.forEach((a, i) => out.push(`| ${i + 1} | ${a[0].kind} | ${a[0].stage + 1} | ${avg(a, p => p.units).toFixed(1)} | ${avg(a, p => p.enemyUnits).toFixed(1)} | ${avg(a, p => p.player).toFixed(0)} | ${avg(a, p => p.enemy).toFixed(0)} | ${(avg(a, p => 1 / p.ratio)).toFixed(2)} |`));
  return out.join('\n');
}
