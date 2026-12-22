// RUN OVER: won (Champion beaten) or lost, with the army and a new-run button.
import { el, t, go, show, once, unitName } from './main.js';
import { meetingLines } from './rival.js';
import { debugOn } from '../shared/debugmode.js';
import { stageName, warriorName } from './flow.js';
export default async function end(S) {
  const { run, k } = S, won = run.status === 'won', w = el('div', 'win');
  w.append(t(won ? 'League cleared' : 'Run over', { role: 'title', fill: won ? '#ffd24a' : '#ffb0a0' }),
    el('div', '', t(won ? 'Run complete' : 'Lost at ' + stageName(run.stage) + ' (battle ' + run.battles + ').', { role: 'body' })),
    el('div', '', t('Gold ' + run.money + (debugOn() ? '   Seed ' + run.seed : ''), { role: 'body' })));
  if (run.rival) w.append(el('div', '', t(run.rival.name + ' (' + S.D.species[run.rival.starter].name + ' line)', { role: 'body', fill: '#ffb070' })), ...meetingLines(S).map(l => el('div', '', t(l, { role: 'body' }))));
  let retry = null;   // RETRY (design choice, not ROM; retry.js): the lost battle again from its start, only while this session holds its snapshot
  if (!won) { const b = await import('./battle.js').catch(() => null); if (b?.canRetry()) { retry = el('button', 'go', 'Try again'); retry.onclick = () => { retry.disabled = true; b.retryBattle().catch(e => { retry.disabled = false; console.warn('[retry]', e); }); }; } }
  for (const u of run.army) w.append(el('div', '', t(run.levels ? `${unitName(u)}  Level ${u.level}  ${warriorName(u.warlord)}` : `${unitName(u)}  Link ${u.link}  ${warriorName(u.warlord)}`, { role: 'body' })));
  const again = el('button', run.levels && retry ? '' : 'go', 'New run'); again.onclick = once(async () => { (await import('./save.js')).finish(run); go('title'); });   // the lost run's Retry save (save.js saveNow) ends here
  show(w, ...(retry ? [retry] : []), again);
}
