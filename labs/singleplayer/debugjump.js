// DEBUG RUN SETUP panel (Settings > Debug, and the map / world menu while debug mode is on). Builds a core DebugJumpSpec from the form (debugjump_spec.js) and replaces the run
// with core.debugJump (same seed, map, leaders and home; a leveled team, bag and money; a stop of the chosen stage). Never shown to normal players. Neutral labels, no dialogue.
import { el, t, go, S } from './main.js';
import { enterArea } from './flow.js';
import { saveNow } from './save.js';
import { dsSelect, dsInput } from '../shared/dsui/dsField.js';
import { dsButton, buttonWidth } from '../shared/dsui/domButton.js';
import { dsConfirm } from '../shared/debugmode.js';
import { STAGE_OPTIONS, stopsFor, specFromForm, stageLabel } from './debugjump_spec.js';

const form = { stage: null, stop: 'boss', team: 'auto', size: '', level: '', warriors: '', bench: '', bag: 'standard', money: '', units: [{ species: '', level: '', moves: '' }] };
const TOUCH = 'min-height:44px';   // targets stay 44 px+ on the mobile profile
/** The panel body: ctx.k = the DS scale. Re-renders itself on every choice. */
export function debugJumpPanel(ctx) {
  const { core, D } = S, k = ctx.k ?? S.k, font = S.small, root = el('div', 'stack'), msg = el('div');
  root.style.cssText = 'width:min(720px,calc(100vw - 72px));max-width:100%;box-sizing:border-box';
  if (form.stage === null) form.stage = Math.min(12, S.run?.stage ?? 0);
  const row = (label, ...w) => { const r = el('div', 'line', t(label + '  ', { role: 'body', k }), ...w); r.style.cssText = `${TOUCH};flex-wrap:wrap;align-items:center;gap:6px`; return r; };
  const sel = (opts, key, wd) => { const s = dsSelect(opts, form[key], { font, k, w: wd, onChange: v => { form[key] = v; if (key === 'stage' && !stopsFor(v).some(o => o.value === form.stop)) form.stop = 'boss'; render(); } }); return s; };
  const choice = (key, pairs) => pairs.map(([v, l]) => dsButton(l, () => { form[key] = v; render(); }, { k, w: buttonWidth(l), on: form[key] === v }));
  const field = (key, w, label, placeholder = '') => { const i = dsInput({ font, k, value: form[key], w, numeric: true, label, placeholder }); i.native.addEventListener('input', () => { form[key] = i.native.value; }); return i; };
  const names = () => { const dl = document.getElementById('dbg-species') ?? Object.assign(document.createElement('datalist'), { id: 'dbg-species' }); if (!dl.childElementCount) dl.append(...D.species.filter(s => s.valid).map(s => Object.assign(document.createElement('option'), { value: s.name }))); if (!dl.isConnected) document.body.append(dl); };
  const moveKey = txt => { const q = txt.toLowerCase(), m = Object.values(S.designMoves ?? {}).find(x => String(x.name).toLowerCase() === q || String(x.id).toLowerCase() === q); return m?.id; };
  const unitRow = (u, i) => {
    const sp = dsInput({ font, k, value: u.species, w: 90, label: 'Pokemon ' + (i + 1) }); sp.native.setAttribute('list', 'dbg-species'); sp.native.addEventListener('input', () => { u.species = sp.native.value; });
    const lv = dsInput({ font, k, value: u.level, w: 26, numeric: true, label: 'Level' }); lv.native.addEventListener('input', () => { u.level = lv.native.value; });
    const mv = dsInput({ font, k, value: u.moves, w: 120, label: 'Moves' }); mv.native.addEventListener('input', () => { u.moves = mv.native.value; });
    return row((i + 1) + '.', sp, t('Lv', { role: 'body', k }), lv, t('Moves', { role: 'body', k }), mv);
  };
  const jump = async () => {
    const r = specFromForm(form, { species: D.species, moveKey }); if (r.error) return msg.replaceChildren(t(r.error, { role: 'body', fill: '#ff8070' }));
    if (!await dsConfirm(`Jump to ${form.stage === 'home' ? 'Home' : stageLabel(+form.stage)}? The team, bag and gold are replaced; the run is marked debug-modified.`)) return;
    let run; try { run = core.debugJump(S.run, D, r.spec); } catch (e) { return msg.replaceChildren(t(String(e.message ?? e), { role: 'body', fill: '#ff8070' })); }
    document.querySelector('.overlay')?.remove(); S.run = run; S.evoSeen = null; S.rivalFight = null; S.routePick = null; S.stageSeen = undefined; S.before = null;
    if (r.spec.where !== 'entry') enterArea(run);   // an entry stop shows the world screen first (worldgate), any other stop opens the area
    saveNow(); go('map');
  };
  function render() {
    const stops = stopsFor(form.stage), kids = [];
    kids.push(row('Stage', sel(STAGE_OPTIONS, 'stage', 90), sel(stops, 'stop', 110)));
    kids.push(row('Team', ...choice('team', [['auto', 'Auto'], ['custom', 'Custom']])));
    if (form.team === 'auto') kids.push(row('Size', sel([{ value: '', label: 'Auto' }, ...[1, 2, 3, 4, 5, 6].map(n => ({ value: n, label: String(n) }))], 'size', 50), t('Level', { role: 'body', k }), field('level', 30, 'Mean level (empty = auto)', 'auto')));
    else { names(); form.units.forEach((u, i) => kids.push(unitRow(u, i)));
      kids.push(row('', dsButton('Add', () => { if (form.units.length < 6) form.units.push({ species: '', level: '', moves: '' }); render(); }, { k, w: buttonWidth('Add') }), dsButton('Remove', () => { if (form.units.length > 1) form.units.pop(); render(); }, { k, w: buttonWidth('Remove') }))); }
    kids.push(row('Warriors', sel([{ value: '', label: 'Auto' }, ...[0, 1, 2, 3, 4, 5, 6].map(n => ({ value: n, label: String(n) }))], 'warriors', 50), t('Bench', { role: 'body', k }), sel([{ value: '', label: 'Auto' }, 0, 1, 2], 'bench', 50)));
    kids.push(row('Bag', ...choice('bag', [['standard', 'Standard'], ['none', 'None']]), t('Gold', { role: 'body', k }), field('money', 40, 'Gold (empty = auto)', 'auto')));
    kids.push(row('', dsButton('Jump', jump, { k, w: Math.max(70, buttonWidth('Jump')) })), msg);
    root.replaceChildren(...kids);
  }
  render(); return root;
}
