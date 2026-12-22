// MON-INFO CARD LAYOUT TEST (browser; debug tool). In the page: `(await import('./cardtest.js')).cardSweep()` after the lab booted; set the viewport first (pane resize / window), run it once per size.
// Builds real cards (moninfo.js monCard, real ROM data) three side by side: a unit with 4 moves, a genderless species, a unit with a warrior and the longest names; audits with __cardAudit + __dsAudit.
import { S, show, el, t } from './main.js';
import { monCard, cardWidth } from './moninfo.js';
import { moveInfo } from './levels.js';
import * as L from './levels.js';
const nameLen = k => moveInfo(k)?.name?.length ?? 0;
export async function cardSweep() {
  await L.loadLevelsData(); S.run ??= L.newLevelsRun(7);
  const sp = S.D.species, longest = sp.map((p, i) => [i, p.name.length]).sort((a, b) => b[1] - a[1])[0][0];
  const genderless = sp.findIndex(p => ['Magnemite', 'Voltorb', 'Porygon', 'Staryu', 'Beldum'].includes(p.name));
  const moveKeys = Object.keys(S.D.moves ?? S.core.MOVES ?? {}).sort((a, b) => nameLen(b) - nameLen(a)).slice(0, 4);
  const warlord = S.D.warlords.findIndex(w => (w.name ?? '').length >= 10);
  const mk = (species, extra = {}) => ({ ...L.previewUnit(species, 5), ...extra });
  const base = mk(sp.findIndex(p => p.name === 'Pidgey') >= 0 ? sp.findIndex(p => p.name === 'Pidgey') : 15);
  const units = [{ ...base, moves: base.moves.slice(0, 4) }, mk(genderless), { ...mk(longest), warlord, ...(moveKeys.length === 4 ? { moves: moveKeys } : {}) }];
  const w = cardWidth(3), cards = [];
  for (const u of units) cards.push(await monCard(u, { art: 96, width: w }));
  show(el('div', 'win', t('Card sweep', { role: 'title' })), el('div', 'row', ...cards));
  await new Promise(r => setTimeout(r, 600));
  return { vw: innerWidth, vh: innerHeight, cardW: w, scale: cards.map(c => c.dataset.moncard), card: window.__cardAudit(), ds: window.__dsAudit(), scrollW: document.documentElement.scrollWidth };
}
