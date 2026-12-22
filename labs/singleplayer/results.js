// RESULTS / XP screen after a won battle under the levels rules (beta; design choice, not ROM). Reads run.pendingLevelUps (core awardBattleXp) and the XP snapshot taken before the result (S.before, battle.js).
// Per unit: XP gained, level before > after, 'Level up!', the stat gains, moves learned at once. Continue dismisses the summaries (core clearLevelUps); move prompts and evolutions follow (flow.js next).
// Text is the ROM small font at the level-up scale rk() (1.5x the run's DS scale, user decision 2026-11-15). One full-width row per unit; units that did not level are one line. The list scrolls inside the window when it is taller.
import { el, t, show, once, nameTag, genderOf, unitName } from './main.js';
import { next, header, bigImg, preload } from './flow.js';
import { levelStatGrid, levelChip, xpChip, moveInfo, moveChip, rk, bigChips } from './levels.js';
import { tagged } from './moninfo.js';
export default async function results(S) {
  const { core, D, run } = S, k = S.k, K = rk(), ups = new Map((run.pendingLevelUps ?? []).map(x => [x.uid, x]));
  if (!ups.size && !S.before) { core.clearLevelUps(run); return next(); }
  if (ups.size) { window.sfx?.ui('levelUp'); const first = [...ups.keys()][0], u0 = run.army.find(x => x.uid === first); if (u0) setTimeout(() => window.sfx?.cry(D.species[u0.species]), 450); }   // sound: level-up fanfare (design choice, cue 27) and the first leveller's cry (design choice)
  await preload(run.army.map(u => u.species));
  const sumOf = up => { const sum = {}; for (const key of ['hp', 'atk', 'def', 'spa', 'sdf', 'spe']) sum[key] = up.events.reduce((a, e) => a + (e.deltas[key] || 0), 0); return sum; };
  const bs = (s, o = {}) => t(s, { role: 'body', ...o });
  // one compact row per unit (art, name + 'Level a > b' + XP on one line, stat gains in 3 columns, learned moves); a unit that did not level is a single line
  const rows = await Promise.all(run.army.map(async u => {
    const up = ups.get(u.uid), b = S.before?.[u.uid], gained = b ? u.xp - b.xp : null, c = el('div', 'win ds-static rrow'), nm = nameTag(unitName(u), genderOf(u), { role: 'body' });
    const xp = tagged(bs(gained === null ? 'XP' : 'XP +' + gained, { fill: '#4ad0ff' }), xpChip());
    if (!up) { c.append(await bigImg(u.species, 40), nm, bs('Level ' + u.level), xp); c.classList.add('flat'); return c; }
    const info = el('div', 'stack'), learned = up.events.flatMap(e => e.learned), asks = (u.pendingMoves ?? []).length;
    const l2 = el('div', 'line'); l2.style.cssText = 'justify-content:flex-start;gap:4px 14px'; l2.append(xp);
    for (const m of learned) l2.append(tagged(bs('Learned ' + (moveInfo(m)?.name ?? m) + '!', { fill: '#9fe89f' }), moveChip(m)));
    if (asks) l2.append(bs(asks + ' new move' + (asks > 1 ? 's' : '') + ' to learn', { fill: '#ffd24a' }));
    info.append(el('div', 'line', nm, tagged(bs(`Level ${up.from} > ${up.to}`, { fill: '#ffd24a' }), levelChip())), l2);
    c.append(await bigImg(u.species, 56), info, levelStatGrid(u, K, { deltas: sumOf(up), cols: 3, gap: '2px 16px' })); return c;
  }));
  const go = el('button', 'go', 'Continue  >'); go.onclick = once(() => { core.clearLevelUps(run); S.before = null; next(); });
  const list = el('div', 'rlist', ...rows); list.style.maxHeight = `calc(100vh - ${Math.round(100 + k * 12)}px)`;
  show(header('Results', { army: false }), bigChips(list, K), go);
}
