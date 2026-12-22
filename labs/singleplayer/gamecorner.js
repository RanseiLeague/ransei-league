// GAME CORNER (an event Route marked RunNode.gc; core/src/gamecorner.ts; design choice, not ROM): a double-or-nothing game with the run's gold.
// run.pending = { kind: 'gameCorner', rolls, stake, pot, round, picks, phase }. The screen is a pure view of that state: the winning side of every round is stored in the run when the node opens (a reload never
// rerolls). Steps: choose a stake (Quarter / Half / All of the gold; All asks a DS confirm) -> pick LEFT or RIGHT (50 / 50) -> a win doubles the pot (Cash out / Play again, 3 rounds at most), a loss ends the game.
// Walking on with a live pot cashes it out (core leaveNode). ROM font only (t / DS buttons), no dialogue. Sound hook for the sound session: window.__gcSound?.('win' | 'lose').
import { el, t, show, once } from './main.js';
import { header, next } from './flow.js';
import { dsHeroButton } from '../shared/dsui/domButton.js';
import { txtHeroButton } from '../shared/text.js';
import { dsConfirm } from '../shared/debugmode.js';

const MAX_ROUNDS = 3, SIDES = ['Left', 'Right'], STAKE_LABEL = { 25: 'Quarter', 50: 'Half', 100: 'All' };
const CSS = `.gcpanel{display:flex;flex-direction:column;align-items:center;gap:10px}.gcstats{display:flex;gap:18px;flex-wrap:wrap;justify-content:center;align-items:center}
.gcsides{display:flex;gap:22px;flex-wrap:wrap;justify-content:center;perspective:700px}.gcside{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:140px}
.gcface{display:flex;align-items:center;justify-content:center;width:150px;height:96px;box-sizing:border-box;border:3px solid #e8eef8;outline:3px solid #4a6ab8;border-radius:6px;background:#2a3d85;transition:filter .2s}
.gcface.win{background:#1f7a3d;border-color:#b6ffcb;outline-color:#4fbf72;box-shadow:0 0 18px #4fbf72}.gcface.lose{background:#52283a;outline-color:#8a4a62;filter:saturate(.6) brightness(.8)}
.gcface.picked{border-color:#ffd24a}.gcface.flip{animation:gcflip .7s ease-out}@keyframes gcflip{0%{transform:rotateY(0)}50%{transform:rotateY(90deg)}100%{transform:rotateY(360deg)}}
.gcface.win.flip{animation:gcflip .7s ease-out,gcflash .5s .7s 3}@keyframes gcflash{50%{filter:brightness(1.8)}}.gcrow{display:flex;gap:12px;flex-wrap:wrap;justify-content:center;align-items:center}
@media (prefers-reduced-motion:reduce){.gcface.flip,.gcface.win.flip{animation:none}}`;
let styled = false;
const stat = (k, label, value, fill) => el('span', 'line', t(label + ' ' + value, { role: 'body', fill }));

export default async function gamecorner(S, arg = {}) {
  const { core, run } = S, k = S.k, g = run.pending;
  if (g?.kind !== 'gameCorner') return next();
  if (!styled) { styled = true; document.head.append(Object.assign(document.createElement('style'), { textContent: CSS })); }
  const last = g.round > 0 ? { pick: g.picks[g.round - 1], winning: g.rolls[g.round - 1] } : null;
  const ready = S.gcReady === g.round + ':' + run.stage + ':' + run.node;   // the player pressed Play again for the round that is due
  const finalWin = g.phase === 'play' && g.round >= MAX_ROUNDS;
  const between = g.phase === 'play' && g.round > 0 && !ready && !finalWin;
  const msg = el('div');
  const walk = el('button', '', 'Walk on'); walk.onclick = once(() => { core.leaveNode(run); next(); });

  const panel = el('div', 'win scene gcpanel');
  panel.append(t('Game Corner', { role: 'title' }));
  const stats = el('div', 'gcstats');
  stats.append(stat(k, 'Gold', run.money, '#ffd24a'));
  if (g.phase !== 'stake') stats.append(stat(k, 'Stake', g.stake, '#7fe0ff'), stat(k, 'Pot', g.pot, g.pot > g.stake ? '#9dffb0' : g.phase === 'lost' ? '#ff9aa8' : '#ffffff'));
  panel.append(stats);
  if (g.phase === 'play' && !finalWin) panel.append(t(`Round ${Math.min(g.round + 1, MAX_ROUNDS)} of ${MAX_ROUNDS}`, { role: 'body' }));

  // the two buttons: live (hero buttons, pick one) or revealed (last round: flip + win / lose caption)
  const sides = el('div', 'gcsides');
  const pickSide = side => once(async () => {
    try { const o = core.gameCornerPick(run, side); window.__gcSound?.(o.win ? 'win' : 'lose'); S.gcReady = null; gamecorner(S, { anim: true }); }
    catch (e) { msg.replaceChildren(t(String(e.message ?? e), { role: 'body', fill: '#ff9aa8' })); }
  });
  const revealed = !!last && (g.phase === 'lost' || between || finalWin);
  if (g.phase === 'play' && !between && !finalWin) {
    SIDES.forEach((label, i) => { const c = el('div', 'gcside'); c.append(txtHeroButton(label, pickSide(i), { frameK: Math.min(3, Math.max(2, k)), w: 56 })); sides.append(c); });
  } else if (revealed) {
    SIDES.forEach((label, i) => {
      const won = last.winning === i, c = el('div', 'gcside'), f = el('div', 'gcface ' + (won ? 'win' : 'lose') + (last.pick === i ? ' picked' : '') + (arg.anim && last.pick === i ? ' flip' : ''));
      f.append(t(label, { role: 'title' })); c.append(f, t(won ? 'Win' : 'Lose', { role: 'body', fill: won ? '#9dffb0' : '#ff9aa8' })); sides.append(c);
    });
  }
  if (sides.children.length) panel.append(sides);

  const row = el('div', 'gcrow');
  let note = null;
  if (g.phase === 'stake') {
    const presets = core.gameCornerStakes(run);
    note = presets.length ? 'Choose your stake' : 'You have no gold to stake';
    for (const { pct, gold } of presets) {
      const b = el('button', '', `${STAKE_LABEL[pct]} ${gold}`);
      b.onclick = once(async () => {
        if (pct === 100 && !await dsConfirm('STAKE ALL YOUR GOLD?')) return false;
        try { core.gameCornerStart(run, gold); S.gcReady = null; gamecorner(S); } catch (e) { msg.replaceChildren(t(String(e.message ?? e), { role: 'body', fill: '#ff9aa8' })); }
      });
      row.append(b);
    }
    row.append(walk);
  } else if (g.phase === 'play') {
    if (between || finalWin) {
      note = last.pick === last.winning ? `Won! The pot doubled to ${g.pot}` : '';
      const cash = el('button', '', 'Cash out'); cash.onclick = once(() => { core.gameCornerCashOut(run); window.__gcSound?.('win'); gamecorner(S); });
      row.append(cash);
      if (!finalWin) { const again = el('button', '', 'Play again'); again.onclick = () => { S.gcReady = g.round + ':' + run.stage + ':' + run.node; gamecorner(S); }; row.append(again); }
    } else { note = 'Pick a button'; row.append(walk); }
  } else if (g.phase === 'lost') {
    note = `Wrong button! ${g.stake} gold lost`; row.append(walk);
  } else {
    const net = core.gameCornerNet(g);
    note = g.stake === 0 ? '' : `Cashed out ${g.paid}: ${net >= 0 ? 'won ' + net : 'lost ' + -net} gold`; row.append(walk);
  }
  if (note) panel.append(t(note, { role: 'body', fill: '#ffffff' }));
  show(header('Game Corner'), panel, row, msg);
}
