// WARRIOR FORM ALERT (levels rules, / Q5): after the level-up screens, each run.wardrobe entry { warrior, rank, holder } (core upgradeWarriorRanks: the holder reached level 40 / 60)
// shows the warrior's new form (portrait of the next-rank record, art only: the skill and passive do not change). Continue dismisses them (core clearWardrobe).
import { el, t, show, once, unitName } from './main.js';
import { next, header, preload } from './flow.js';
import { portraitOf, formOf, warriorSkillLine } from './moninfo.js';
export default async function wardrobe(S) {
  const { core, D, run } = S, k = S.k, list = run.wardrobe ?? [];
  if (!list.length) return next();
  await preload(list.map(x => run.army.find(u => u.uid === x.holder)?.species).filter(s => s !== undefined));
  const cards = list.map(x => {
    const id = formOf(x.warrior, x.rank), u = run.army.find(y => y.uid === x.holder), c = el('div', 'win card ds-static'); c.style.width = '260px';
    const art = S.book?.portraitUrl(id);   // the pack has no art for this form: say so instead of showing an empty box
    c.append(t(`${S.book?.label(id) ?? D.warlords[id].name}!`, { role: 'title', fill: '#ffd24a' }), portraitOf(x.warrior, 176, 168, x.rank), ...(art ? [] : [t('(no portrait for this form in your data pack)', { role: 'body', fill: '#9ab' })]),
      t(`${u ? unitName(u) : 'The holder'} reached level ${core.WARRIOR_RANK_LEVELS[x.rank - 2]}: its warrior upgraded the wardrobe.`, { role: 'body', maxLines: 3, overflow: 'wrap', maxWidth: 240, align: 'left', nowrap: false }), warriorSkillLine(x.warrior, k, x.rank));
    return c;
  });
  const go = el('button', 'go', 'Continue  >'); go.onclick = once(() => { core.clearWardrobe(run); next(); });
  show(header('Wardrobe', { army: false }), el('div', 'row', ...cards), go);
}
