// LEVEL-UP MOVE PROMPT (levels rules; design choice, not ROM): for each unit.pendingMoves entry (core run_levels resolveMovePrompt: replace slot 0..3 or skip).
// Screens: (1) '<mon> wants to learn <move>. Learn it?' [Learn / Skip, default Skip]; with 4 moves known, Learn opens (2) the list of the 4 known moves (the shared move table, rows are buttons) and then
// (3) the mainline-style confirm '<mon> wants to forget <old move> to learn <new move>. Proceed?' with the OLD and the NEW move side by side, each with its 'i' chip, so they can be compared before the button.
import { el, t, tr, show, once, genderMark, genderOf, unitName, go as _go } from './main.js';
import { next, header, bigImg, preload } from './flow.js';
import { moveExtras, moveInfo, lk, bt, bigChips } from './levels.js';
import { moveTable, tagged, monCard, cardWidth } from './moninfo.js';
import { MP_BACK, rememberStep } from './movenav.js';
import { dsConfirm } from '../shared/debugmode.js';
export default async function movePrompt(S, arg = {}) {
  const { core, D, run } = S, k = S.k, K = lk(), u = run.army.find(x => x.pendingMoves?.length);
  if (!u) return next();
  const pm = u.pendingMoves[0], mi = moveInfo(pm.move), name = unitName(u), mname = mi?.name ?? String(pm.move);
  await preload([u.species]);
  const fin = () => { movePrompt(S); }, lab = s => t(s, { role: 'heading', fill: '#9ab' });   // title / heading / body = TYPE SCALE roles (shared/typescale.js)
  const resolve = slot => once(() => { core.resolveMovePrompt(u, pm.move, slot); fin(); });
  const skip = once(async () => { if (!await dsConfirm(`Give up on learning ${mname}?`)) return false; core.resolveMovePrompt(u, pm.move, null); fin(); });
  const waiting = run.army.reduce((n, x) => n + (x.pendingMoves?.length ?? 0), 0) - 1;   // every unit's queue counts: prompts keep coming until all are answered (core queues level-up and evolution catch-up moves)
  const team = () => { const b = el('button', '', 'Team'); b.onclick = () => { rememberStep(S, arg); _go('army', { back: MP_BACK }); }; return b; };   // existing team (army) screen; its Back returns to this same step
  const stats = () => monCard(u, { art: 0, width: cardWidth() });   // the shared mon-info card: stats, moves, ability (no new panel)
  const who = el('div', 'line', tagged(bt(name, { fill: '#9ab' }), genderMark(genderOf(u)), bt(`  Level ${u.level}` + (waiting ? `  (${waiting} more waiting)` : ''), { fill: '#9ab' })));
  // ONE tile for the new move (all three steps): the table row (name, type, category, power, accuracy, 'i' = ROM Tip with the range grid) + what the row lacks (effect lines, range grid of a new move); no repeated facts
  const tile = async title => { const ex = await moveExtras(pm.move, u.species); return el('div', 'win stack ds-static mptile', lab(title), moveTable([pm.move], { avail: 900, species: u.species }), ...(ex.childNodes.length ? [ex] : [])); };
  if (arg.confirm !== undefined) {   // (3) forget confirm: old and new move side by side with chips
    const slot = arg.confirm, old = u.moves[slot], oldName = moveInfo(old)?.name ?? 'a move';
    const q = el('div', 'win mpq', tr(`${name} wants to forget ${oldName} to learn ${mname}. Proceed?`, 'title', { maxLines: 3 }), who);
    const cmp = el('div', 'row', el('div', 'win stack ds-static mptile', lab('Forget'), moveTable([old], { avail: 900, species: u.species })), await tile('Learn'));
    const yes = el('button', 'go', 'Proceed'), no = el('button', '', 'Back'); yes.onclick = resolve(slot); no.onclick = () => movePrompt(S, { pick: true }); queueMicrotask(() => no.focus?.());   // default = No
    return show(header('New move', { army: false }), q, bigChips(el('div', 'row', cmp, await stats())), bigChips(el('div', 'line', yes, no, team())));
  }
  const newMove = await tile('New move');
  if (arg.pick) {   // (2) which move is forgotten: the 4 known moves (rows are buttons) next to the new move
    const idx = [0, 1, 2, 3].filter(i => u.moves[i] != null), slots = moveTable(u.moves, { avail: 900, species: u.species, onRow: (key, r) => movePrompt(S, { confirm: idx[r] }), label: (key, r) => 'Forget ' + (moveInfo(key)?.name ?? 'move ' + (idx[r] + 1)) });
    const back = el('button', '', 'Cancel'); back.onclick = () => movePrompt(S);
    const q = el('div', 'win mpq', tr(`Forget which move to learn ${mname}?`, 'title', { maxLines: 2 }), who);
    return show(header('New move', { army: false }), q, bigChips(el('div', 'row', el('div', 'stack', lab('Known moves'), slots), newMove, await stats())), bigChips(el('div', 'line', back, team())));
  }
  // (1) learn it?
  const empty = u.moves.indexOf(null), yes = el('button', 'go', 'Learn'), no = el('button', '', 'Skip');
  yes.onclick = empty >= 0 ? resolve(empty) : () => movePrompt(S, { pick: true }); no.onclick = skip; queueMicrotask(() => no.focus?.());   // default = No
  const q = el('div', 'win mpq', tr(`${name} wants to learn ${mname}. Learn it?`, 'title', { maxLines: 2 }), who);
  show(header('New move', { army: false }), q, bigChips(el('div', 'row', el('div', '', await bigImg(u.species, 48 * k)), newMove, await stats())), bigChips(el('div', 'line', yes, no, team())));
}
