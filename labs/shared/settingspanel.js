import { roleSpec } from './typescale.js';
import { txt, txtChoice, txtButton } from './text.js';
// The player Settings for the single-player pages (title, map menu): the SAME tabs, rows, descriptions and defaults as the in-battle screen (labs/skirmish/settings.js), built from the
// registry labs/shared/settingsdef.js with DS buttons and the ROM font. It talks to storage only (the sound engine for the Sound tab); a battle iframe on the same origin follows through
// `storage` events (SettingsScreen.fromStorage, CameraControls, Speed), so a change here shows in the next / running battle. Debug tab: only while debug mode is on.
//   settingsPanel({ ink, dsButton, buttonWidth, el, k }) -> element
import { SETTINGS, TABS, PLAYER_SETTINGS, DEBUG_SETTINGS, KEY_HELP, isAdvanced, readSetting, writeSetting, labelOf } from './settingsdef.js';
import { debugOn, onDebugChange, dsConfirm } from './debugmode.js';
import { telemetry } from './telemetry/control.js';
import { SETTING_ID } from './telemetry/config.js';

const SND = { master: 'master', sfx: 'sfx', bgm: 'bgm' };
let lastTab = 'sound';
let advOpen = false;   // the 'Advanced' fold (session only, closed by default): rows with adv: true (settingsdef.js)
export function settingsPanel({ ink, dsButton, buttonWidth, el, k: kWin, only = null, debugExtra = null, viewReport = null }) {
  const k = Math.min(kWin, roleSpec('body').k);   // text and DS buttons share one scale; never above the type scale's body scale (shared/typescale.js)   // only: 'sound' = just that tab, no tab bar (the title's Sound button)
  const sfx = window.sfx, root = el('div', 'stack setroot');
  root.style.cssText = 'width:min(720px,calc(100vw - 72px));max-width:100%;box-sizing:border-box';   // a definite width: descriptions (dsText) WRAP inside it instead of running off the window (Display tab at 1024 x 600)
  const note = (str, o) => txt(str, 'body', { align: 'left', ...o });   // wrapping ROM-font text, role body
  queueMicrotask(() => { const ov = root.closest('.overlay'); if (!ov) return; ov.classList.add('anchor-top'); for (let n = root.parentElement; n && n !== ov && !n.classList.contains('win'); n = n.parentElement) n.classList.add('setwrap'); });   // wrappers between the window and the panel (map / world / mapui add Abandon run below it) get .setwrap so they shrink and only .setbody scrolls; without it the wrapper grew to its content and the window clipped the lower rows (Controls)   // top-anchored panel: header buttons keep their place on every tab (index.html .anchor-top)
  const get = s => {
    const f = s.store?.json && sfx ? s.store.field : null;
    if (f) return SND[f] ? sfx.getVolume(f) : f === 'mute' ? !!sfx.muted : !!sfx.dynamic;
    return readSetting(s);
  };
  const put = s => v => {
    const f = s.store?.json && sfx ? s.store.field : null;
    if (s.id === SETTING_ID) { telemetry().setEnabled(!!v); telemetry().markAsked(); render(); return; }   // opt-in run reports: Off also deletes the pending report (labs/shared/telemetry/control.js)
    if (f) { if (SND[f]) sfx.setVolume(f, v); else if (f === 'mute') sfx.setMute(!!v); else sfx.setDynamic(!!v); sfx.ui?.('cursor'); } else writeSetting(s, v);
    render();
  };
  const widgets = s => {
    const v = get(s), set = put(s);
    if (s.kind === 'bool') return txtChoice([[true, 'Yes'], [false, 'No']], v, set, { frameK: k });
    if (s.kind === 'range') return [...txtChoice([['-', '-']], null, () => set(Math.max(s.min, v - s.step)), { frameK: k, minW: 20 }), ink(labelOf(s, v), { role: 'body' }), ...txtChoice([['+', '+']], null, () => set(Math.min(s.max, v + s.step)), { frameK: k, minW: 20 })];
    return txtChoice(s.options, v, set, { frameK: k });   // plates sized from the longest label (text.js)
  };
  const tabs = () => TABS.filter(t => t.id !== 'debug' || debugOn());
  let shownTab = null;
  function render() {
    const list = tabs(); if (only) lastTab = only; else if (!list.some(t => t.id === lastTab)) lastTab = 'sound';
    const bar = only ? null : el('div', 'line tabbar', ...txtChoice(list.map(t => [t.id, t.label]), lastTab, id => { lastTab = id; render(); }, { frameK: k }));
    const full = e => { e.style.width = '100%'; e.style.minWidth = '0'; return e; };   // each row takes the panel width so its description wraps there
    const rowOf = s => full(el('div', 'stack', el('div', 'line', ink(s.label + '  ', { role: 'body' }), ...widgets(s), ...(s.id === SETTING_ID && viewReport ? [txtButton('View what will be sent', () => viewReport(), { frameK: k })] : [])), note(s.desc + (s.noEffect ? ' (no effect yet)' : ''), { fill: '#9ab' })));
    const tabRows = SETTINGS.filter(s => s.tab === lastTab && !s.session), advRows = tabRows.filter(isAdvanced);
    const rows = tabRows.filter(s => !isAdvanced(s)).map(rowOf);
    if (advRows.length) rows.push(full(el('div', 'line', ...txtChoice([['adv', 'Advanced']], advOpen ? 'adv' : null, () => { advOpen = !advOpen; render(); }, { frameK: k }), note(advOpen ? 'Less common options.' : 'Less common options (closed).', { fill: '#9ab' }))), ...(advOpen ? advRows.map(rowOf) : []));
    if (lastTab === 'controls') rows.unshift(...KEY_HELP.filter(r => r[2] !== 'dev' || debugOn()).map(([a, b]) => el('div', 'line', ink(a + '   ', { role: 'body' }), note(b, { fill: '#9ab' }))));
    const reset = txtButton('Reset to defaults', async () => { if (!await dsConfirm(lastTab === 'debug' ? 'Reset the debug options to their defaults?' : 'Reset all settings to their defaults?')) return; for (const s of lastTab === 'debug' ? DEBUG_SETTINGS : PLAYER_SETTINGS) put(s)(s.def); }, { frameK: k });
    if (lastTab === 'debug' && debugExtra) rows.unshift(full(el('div', 'stack', el('div', 'line', ink('Debug run setup  ', { role: 'body' }), debugExtra()), note('Jump to any Gym, Elite, the Champion or a Route kind with a leveled team, bag and gold. Marks the run debug-modified.', { fill: '#9ab' }))));   // single-player pages only (the in-battle Settings pass no debugExtra)
    const old = root.querySelector('.setbody'), keep = old && shownTab === lastTab ? old.scrollTop : 0; shownTab = lastTab;   // a setting change keeps the scroll offset; a tab switch starts at the top (QA F7)
    const body = el('div', 'stack setbody', ...rows, ...(only ? [] : [reset]));
    root.replaceChildren(...(bar ? [bar] : []), body); body.scrollTop = keep;
  }
  render();
  onDebugChange(() => { if (root.isConnected) render(); });
  return root;
}
