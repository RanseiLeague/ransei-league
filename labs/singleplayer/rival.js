// RIVAL screens: pre-battle ("Rival <name> challenges you!" + his fielded team with attacks) and the result view (his team again + his reaction), plus the meeting log helper.
// All numbers come from the engine (core/src/rival.ts: run.rival, battleRequest.rival). Dialogue lines come from lines.js (lines.json, user-edited)
// (ROM-sourced since 2026-11-23: per-warlord battle-start / defeat shouts).
import { el, t, tFit, go, show, once } from './main.js';
import { teamPreview } from './mapui.js';
import { stageName, bigImg, preload, warriorName, actionBar } from './flow.js';
import { planBattle, arenaLabel } from './squad.js'; import { debugOn } from '../shared/debugmode.js';
import { launchBattle } from './map.js';
import { line as say } from './lines.js';
const quote = s => s.startsWith('(line:') || !s ? s : '"' + s + '"';
const line = (S, s, fill) => el('div', '', t(s, { role: 'body', fill }));
/** [{meeting, stage, won}] of the rival fights so far, as text lines. */
export const meetingLines = S => (S.run.rival?.log ?? []).map(m => `Rival fight ${m.meeting + 1}, ${stageName(m.stage)}: ${m.won ? 'won' : 'lost'}`);
/** After the fight: just the opponent's Pokémon as sprites in a row, like the battle preview on the map (no levels, moves or details). */
const teamSprites = units => teamPreview(units.map(u => u.species), { dir: 'row', sc: 3 });
const head = (S, r, title, m) => {
  const w = el('div', 'win line'), pt = el('div'); pt.innerHTML = r.warlord >= 0 && S.book ? S.book.portrait(r.warlord, 88, 84) : ''; pt.style.cssText = 'width:88px;height:84px';
  w.append(pt, el('div', '', t(title, { role: 'title' }), line(S, `${warriorName(r.warlord)}   ${stageName(S.run.stage)}   Meeting ${m + 1}`, '#7fe0ff'))); return w;
};
/** arg.result = the screen after the fight (his team + his reaction); otherwise the pre-battle screen. */
export default async function rival(S, arg) {
  const { core, run, k } = S, node = core.currentNode(run), r = run.rival, m = arg?.result ? r.log[r.log.length - 1].meeting : node.rival;
  const ctx = { warlord: r.warlord, unit: S.D.species[r.team[0]?.species]?.name };   // speaker's ROM line variant + the Pokémon the line names
  if (arg?.result) {
    const won = r.log[r.log.length - 1]?.won, team = S.lastRivalTeam?.length ? S.lastRivalTeam : r.team.slice(0, S.lastRivalFielded ?? r.team.length);   // the units that fought (the pre-battle request; levels runs build the rival party from the node level)
    const go2 = el('button', 'go', 'Continue'); go2.onclick = once(() => { S.rivalFight = null; import('./flow.js').then(f => f.next()); });
    return show(head(S, r, won ? `${r.name} was defeated!` : `${r.name} wins!`, m), el('div', 'win', t(quote(say(`rival.${won ? 'win' : 'lose'}.${Math.min(m, 5)}`, ctx)), { role: 'title' })), teamSprites(team), go2);
  }
  const plan = planBattle(run), rq = plan.request; S.lastRivalFielded = rq.enemy.length; S.lastRivalTeam = rq.enemy;
  const fight = el('button', 'go', 'Fight!'); fight.onclick = async () => { S.rivalFight = run.stage + '.' + run.node; fight.disabled = true; try { if (!plan.arena) throw new Error(plan.error); if (!await launchBattle(S, plan)) fight.disabled = false; } catch (e) { fight.disabled = false; S.rivalFight = null; fight.after(line(S, 'Battle failed: ' + e.message, '#ffb0a0')); } };
  const back = el('button', '', 'Back'); back.onclick = () => go('map');
  const goal = { banners: 'Objective: claim all banners.', hold: 'Objective: hold all banners for 5 turns.' }[plan.arena?.winMode];
  show(head(S, r, `${r.name} challenges you!`, m), el('div', 'win', t(quote(say('rival.challenge.' + Math.min(m, 5), ctx)), { role: 'title' }),
    debugOn() && plan.arena ? line(S, 'Arena: ' + arenaLabel(plan.arena), '#9fe0a0') : '', goal ? line(S, goal, '#ffd86a') : ''), actionBar(fight, back));   // PRE-BATTLE SPLASH (design choice, not ROM): no 'N v N' line and no fielded team with attacks here; the splash shows the rival's Pokémon when the fight starts
}
