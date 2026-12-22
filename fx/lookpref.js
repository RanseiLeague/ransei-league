// The "Look" choice shared by the Skirmish lab and the Battlefield Viewer: Clarity (default) or DS Original.
// Remembered in localStorage (wrapped: private windows / blocked storage just fall back to Clarity).
import { presetSettings } from './presets.js';

export const LOOK_CHOICES = ['Clarity', 'DS Original'];
const KEY = 'conquest.look.v1';

export function loadLookChoice() {
  try { const v = localStorage.getItem(KEY); if (LOOK_CHOICES.includes(v)) return v; } catch { /* storage unavailable */ }
  return 'Clarity';
}
export function saveLookChoice(name) { try { localStorage.setItem(KEY, name); } catch { /* storage unavailable */ } }
export const lookSettings = name => presetSettings(LOOK_CHOICES.includes(name) ? name : 'Clarity');

/** Fill a <select> with the choices, select the saved one, call onChange(name) on change (and persist). Returns the current name. */
export function bindLookSelect(sel, onChange) {
  sel.innerHTML = '';
  for (const n of LOOK_CHOICES) sel.add(new Option(n, n));
  const cur = loadLookChoice(); sel.value = cur;
  sel.onchange = () => { saveLookChoice(sel.value); onChange(sel.value); };
  return cur;
}
