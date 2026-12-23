// THE settings registry. One list of every option the port keeps: its tab, label, one-line description, default, and where it is stored.
// Pure data + a storage layer with an injectable Storage (node tests), no DOM, no imports. Everything here is a DESIGN CHOICE, not ROM, except the rows marked rom:true (the ROM's own
// option word `skirmish.romopts`). Player tabs (sound / display / gameplay / controls) are always shown; the 'debug' tab only while debug mode is on (debugmode.js).
//   store: { raw: key }                         one localStorage string ('1' / '0' for bool, the option value for choice / range)
//          { json: key, field }                 one field of a JSON object (the sound engine's 'conquest.sound')
//          { bits: key, shift, mask, dflt }     a bit field of the ROM option word
//   el: id of the (hidden) form control in labs/skirmish/index.html or created by settings.js that applies the change live; null = applied by `apply` in settings.js.
export const TABS = [
  { id: 'sound', label: 'Sound' }, { id: 'display', label: 'Display' }, { id: 'gameplay', label: 'Gameplay' }, { id: 'controls', label: 'Controls' }, { id: 'debug', label: 'Debug' },
];
export const PLAYER_TABS = TABS.filter(t => t.id !== 'debug').map(t => t.id);

/** Camera / control rows, [label, key, kind, options|default, default] (stored as 'skirmish.ctl.<key>'). Only these two are player options; the other camera controls are FIXED (controls.js FIXED, user decision 2026-11-23). */
export const CTL_ROWS = [
  ['Drag pan direction', 'dragPan', 'choice', ['Grab', 'Cam follows'], 0],
  ['Invert orbit', 'invOrbit', 'bool', 0],
];
const CTL_DESC = {
  dragPan: 'Which way the board moves when you drag it to pan.', midPan: 'Hold the middle mouse button and drag to pan the camera.', shiftPan: 'Hold Shift and drag with the left button to pan the camera.',
  rightPan: 'Drag with the right button to pan the camera (a plain right click still goes Back).', edgePan: 'The camera slides when the pointer touches the edge of the board.',
  camSmooth: 'How softly the camera speeds up and slows down on the WASD / arrow keys.', wheelZoom: 'Zoom the camera with the mouse wheel.', zoomCursor: 'The wheel zooms toward the pointer instead of the centre.',
  invOrbit: 'Reverse the direction the camera turns when you drag to orbit.', touchOne: 'What one finger dragging does on a touch screen.', touchTwo: 'What two fingers do on a touch screen.', touch: 'Pinch, drag and rotate gestures on a touch screen.',
};

// Key list of the Controls tab (brief 8: the DS letters are gone from the art, this lists the real keys). [G] layout.
export const KEY_HELP = [
  ['Click / Enter / Z / Space', 'Confirm, pick'], ['Right click / Esc / Backspace', 'Back, cancel'],
  ['X', 'End turn (or Warrior Skill)'], ['N', 'Select next unit that can act'],
  ['M / Tab', 'Menu'], ['Y', 'Zoom camera (also resets the angle)'],
  ['Y + arrows', 'Turn camera'], ['Arrows', 'Move the cursor / pan'],
  ['Drag', 'Pan camera (Orbit button on: orbit)'], ['Orbit button', 'Drag orbits while it is on'], ['Right drag / Shift+drag', 'Orbit camera'], ['Middle drag', 'Pan camera'],
  ['Mouse wheel', 'Zoom camera'], ['WASD', 'Pan camera (Shift = faster)'],
  ['Touch: one finger drag', 'Pan; tap = click'], ['Touch: two fingers', 'Pinch zoom + pan (Orbit on: turn / tilt)'],
  ['H', 'Hide / show board UI', 'dev'], ['L', 'Battle log'],
  ['U', 'Auto battle on / off'], ['Esc (while Auto)', 'Stop Auto battle'], ['F / + / -', 'Battle speed'],
];


const B = (id, o) => ({ kind: 'bool', def: false, ...o, id });   // bool helper
const onoff = [[false, 'Off'], [true, 'On']];

/** Every option. `def` is the default value (bool: true / false, choice: the value, range: number). `since`: where it came from. */
export const SETTINGS = [
  // ---------------------------------------------------------------- SOUND (labs/shared/sound/engine.js 'conquest.sound')
  { id: 'snd-master', tab: 'sound', label: 'Master volume', desc: 'Overall loudness of the game.', kind: 'range', min: 0, max: 1, step: 0.1, def: 0.6, store: { json: 'conquest.sound', field: 'master' }, el: 'snd-master' },
  { id: 'snd-sfx', tab: 'sound', label: 'Sound effects', desc: 'Volume of attacks, menus and the other effects.', kind: 'range', min: 0, max: 1, step: 0.1, def: 0.8, store: { json: 'conquest.sound', field: 'sfx' }, el: 'snd-sfx' },
  { id: 'snd-bgm', tab: 'sound', label: 'Music', desc: 'Volume of the background music.', kind: 'range', min: 0, max: 1, step: 0.1, def: 0.7, store: { json: 'conquest.sound', field: 'bgm' }, el: 'snd-bgm' },
  { id: 'snd-mute', tab: 'sound', label: 'Mute', desc: 'Turn all sound off without losing your volume levels.', kind: 'bool', def: false, store: { json: 'conquest.sound', field: 'mute' }, el: 'snd-mute' },
  { id: 'snd-dyn', adv: true, tab: 'sound', label: 'Dynamic music', desc: 'On: the music adds layers as the battle heats up. Off: the original full arrangement.', kind: 'bool', def: true, store: { json: 'conquest.sound', field: 'dynamic' }, el: 'snd-dyn' },
  // ---------------------------------------------------------------- DISPLAY
  { id: 'opt-attackcam', tab: 'display', label: 'Attack camera', desc: 'How the camera swings in on an attack. Gentle is a soft close-up, Faithful is the original swing, Off keeps the camera still.', kind: 'choice', options: [['gentle', 'Gentle'], ['original', 'Faithful'], ['off', 'Off']], def: 'gentle', store: { raw: 'skirmish.opt-attackcam' }, el: 'opt-attackcam' },
  { id: 'opt-reducemotion', tab: 'display', label: 'Reduce screen motion', desc: 'Auto follows your device setting. On: no camera shakes, pans, zooms or banner pops.', kind: 'choice', options: [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']], def: 'auto', store: { raw: 'skirmish.opt-reducemotion' }, el: 'opt-reducemotion' },
  { id: 'opt-flashfx', tab: 'display', label: 'Battle cut-ins', desc: 'Full: move bubble, super-effective cut-in, warlord figure and skill cut-in. Bubble only: just the move bubble. Off: none of them, attacks start at once.', kind: 'choice', options: [['full', 'Full'], ['bubble', 'Bubble only'], ['off', 'Off']], def: 'full', store: { raw: 'skirmish.opt-flashfx' }, el: null },   // design choice, not ROM: the ROM has no such option
  { id: 'opt-liquid', adv: true, tab: 'display', label: 'Liquid cells', desc: 'Units on water, lava or poison cells sink in (Sink) or stand on top as in the original (Surface).', kind: 'choice', options: [['sink', 'Sink'], ['surface', 'Surface']], def: 'sink', store: { raw: 'skirmish.opt-liquid' }, el: 'opt-liquid' },
  { id: 'opt-quality', tab: 'display', label: 'Quality', desc: 'Lower this if battles are choppy. Auto starts at High and steps down by itself if the game runs slowly. High draws the battle weather every frame; Medium and Low animate it at 15 frames a second at half resolution. Only the picture changes, never the rules.', kind: 'choice', options: [['auto', 'Auto'], ['high', 'High'], ['medium', 'Med'], ['low', 'Low']], def: 'high', store: { raw: 'skirmish.opt-quality' }, el: null },
  { id: 'hudscale', tab: 'display', label: 'UI size', desc: 'Size of the on-board numbers, bars and menu.', kind: 'range', min: 1, max: 3, step: 0.25, def: 1.5, store: { raw: 'skirmish.hudscale' }, el: 'hudscale' },
  { id: 'textspeed', tab: 'display', label: 'Text speed', desc: 'How fast battle messages type out (the original Message speed).', kind: 'choice', options: [[0, 'Slow'], [1, 'Normal'], [2, 'Fast']], def: 1, rom: true, store: { bits: 'skirmish.romopts', shift: 0, mask: 3, dflt: 1 }, el: null },
  { id: 'opt-automsg', tab: 'display', label: 'Battle messages', desc: 'Manual waits for a click after every message. Fast, Normal and Slow close them by themselves; a click skips ahead. Questions always wait.', kind: 'choice', options: [['manual', 'Manual'], ['fast', 'Fast'], ['normal', 'Normal'], ['slow', 'Slow']], def: 'manual', store: { raw: 'skirmish.opt-automsg' }, el: null },   // modern option, not ROM: the ROM waits for A (shared/automsg.js)
  { id: 'opt-cbpatterns', adv: true, tab: 'display', label: 'Colour-blind patterns', desc: 'Cell effects (hazards, weather, pools) get strong pattern fills as well as colour, so they can be told apart without colour. The army colour tint stays.', kind: 'bool', def: false, store: { raw: 'cellfx.cb' } },
  { id: 'opt-grid', adv: true, tab: 'display', label: 'Square display', desc: 'Draw a faint outline around every cell (the original Square display).', kind: 'bool', def: false, rom: true, store: { raw: 'skirmish.opt-grid' }, el: 'opt-grid' },
  // ---------------------------------------------------------------- GAMEPLAY
  { id: 'opt-autoalways', adv: true, tab: 'gameplay', label: 'Always auto in battles', desc: 'Every battle starts in Auto battle (U or Esc takes control). Off: you play yourself.', kind: 'bool', def: false, store: { raw: 'skirmish.autoalways' }, el: 'opt-autoalways' },
  { id: 'speed', tab: 'gameplay', label: 'Battle speed', desc: 'Pace of the battle animations (F / + / - in battle). The rules are not affected.', kind: 'choice', options: [['1', 'x1'], ['2', 'x2'], ['4', 'x4']], def: '1', store: { raw: 'skirmish.battlespeed' }, el: null },
  { id: 'opt-telemetry', adv: true, tab: 'gameplay', spOnly: true, label: 'Send anonymous run reports', desc: 'After each run, send one small report: difficulty, how each battle went, which Pokémon you used (as numbers), their levels and types, and the moves used. No names, no save, no ID tied to you. Off by default. View what will be sent below.', kind: 'bool', def: false, store: { raw: 'conquest.telemetry.optin' }, el: null },   // design choice, not ROM; single-player pages only (the battle Settings screen does not list it)
  // ---------------------------------------------------------------- CONTROLS (camera; the key list is drawn by settings.js from KEY_HELP)
  ...CTL_ROWS.map(([label, k, kind, o, d]) => ({ id: 'ctl-' + k, tab: 'controls', adv: true, label, desc: CTL_DESC[k], kind, options: kind === 'choice' ? o.map((t, i) => [i, t]) : undefined, def: kind === 'bool' ? !!o : d, store: { raw: 'skirmish.ctl.' + k, num: true }, el: null, ctl: k })),
  // ---------------------------------------------------------------- DEBUG (developer / lab options: only while debug mode is on; keys and behaviour unchanged)
  { id: 'look', tab: 'debug', label: 'Look preset', desc: 'Clarity (default) or DS Original rendering.', kind: 'choice', options: [['Clarity', 'Clarity'], ['DS Original', 'DS Original']], def: 'Clarity', store: { raw: 'conquest.look.v1' }, el: 'look' },
  { id: 'proj', tab: 'debug', label: 'Sprite projection', desc: 'Blend tilts sprites with the camera; Flat is screen-parallel.', kind: 'choice', options: [['blend', 'Blend'], ['off', 'Flat']], def: 'blend', store: { raw: 'conquest.projection.v2' }, el: 'proj' },
  { id: 'hudmode', tab: 'debug', label: 'Board HUD', desc: 'DS: ROM HUD art. Modern: rings and HP bars.', kind: 'choice', options: [['ds', 'DS'], ['modern', 'Modern']], def: 'ds', store: { raw: 'skirmish.hud' }, el: 'hudmode' },
  { id: 'manim', tab: 'debug', label: 'Map animations', desc: 'Animated map props (not remembered).', kind: 'bool', def: true, session: true, el: 'manim' },
  { id: 'opt-hideui', tab: 'debug', label: 'Hide board UI (H)', desc: 'Hide rings, HP bars and labels (H key; not remembered).', kind: 'bool', def: false, session: true, el: 'opt-hideui' },
  B('opt-fps', { tab: 'debug', label: 'FPS counter', desc: 'Frames a second, frame time p95 and the quality tier in force, in the corner of the battle.', store: { raw: 'skirmish.opt-fps' }, el: null }),
  B('opt-needwl', { tab: 'debug', label: 'No bubble without a warlord', desc: 'Original: no bubble for a Pokemon without a warlord.', store: { raw: 'skirmish.opt-needwl' }, el: 'opt-needwl' }),
  B('opt-log', { tab: 'debug', label: 'Battle log', desc: 'Battle log side panel.', store: { raw: 'skirmish.opt-log' }, el: 'opt-log' }),
  B('opt-logbtn', { tab: 'debug', label: 'Show battle log button', desc: 'Web-style Log button on the board.', store: { raw: 'skirmish.opt-logbtn' }, el: 'opt-logbtn' }),
  B('opt-roster', { tab: 'debug', label: 'Team roster', desc: 'Team roster tiles.', store: { raw: 'skirmish.opt-roster' }, el: 'opt-roster' }),
  B('opt-statusbar', { tab: 'debug', label: 'Status bar', desc: 'Map, seed, state hash, action count.', store: { raw: 'skirmish.opt-statusbar' }, el: 'opt-statusbar' }),
  B('opt-sumstats', { tab: 'debug', label: 'Result stats table', desc: 'Per-unit damage / KOs table on the result screen.', store: { raw: 'skirmish.opt-sumstats' }, el: 'opt-sumstats' }),
  B('opt-debugstages', { tab: 'debug', label: 'Show debug stages', desc: 'List the debug / placeholder maps in the stage picker (reloads).', store: { raw: 'skirmish.opt-debugstages' }, el: 'opt-debugstages' }),
  B('opt-rings', { tab: 'debug', label: 'Unit rings + arrows', desc: 'Side-coloured ring and facing arrow under every unit.', store: { raw: 'skirmish.opt-rings' }, el: 'opt-rings' }),
  B('opt-hlfill', { tab: 'debug', label: 'Highlight fill', desc: 'White fill on the hovered cell instead of the corner brackets.', store: { raw: 'skirmish.opt-hlfill' }, el: 'opt-hlfill' }),
  B('opt-pop', { tab: 'debug', label: 'Banner pop', desc: 'The move banner punches in with a shake (off when Reduce screen motion is on).', store: { raw: 'skirmish.opt-pop' }, el: 'opt-pop' }),
  B('opt-atktint', { tab: 'debug', label: 'All attack cells', desc: 'Tint every cell any attack option covers.', store: { raw: 'skirmish.opt-atktint' }, el: 'opt-atktint' }),
  B('opt-dimacted', { tab: 'debug', label: 'Dim acted units', desc: 'Darken units that already acted.', store: { raw: 'skirmish.opt-dimacted' }, el: 'opt-dimacted' }),
  B('opt-routline', { tab: 'debug', label: 'Range outline', desc: 'Bright border around the move range.', store: { raw: 'skirmish.opt-routline' }, el: 'opt-routline' }),
  B('opt-rfade', { tab: 'debug', label: 'Range fade', desc: 'The move range fades out on confirm.', store: { raw: 'skirmish.opt-rfade' }, el: 'opt-rfade' }),
  B('opt-armyicon', { tab: 'debug', label: 'Team icons', desc: 'A shape per team beside each HP number.', store: { raw: 'skirmish.armyicons' }, el: 'opt-armyicon' }),
];
export const byId = id => SETTINGS.find(s => s.id === id);
export const tabRows = tab => SETTINGS.filter(s => s.tab === tab);

// ------------------------------------------------------------------ storage layer (all try / catch, injectable storage)
const defStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const get = (st, k) => { try { return st ? st.getItem(k) : null; } catch { return null; } };
const set = (st, k, v) => { try { st?.setItem(k, v); } catch { /* private mode */ } };
const keyOf = s => s.store?.raw ?? s.store?.json ?? s.store?.bits ?? null;
/** The storage key a setting lives in (null = not remembered). */
export const storageKey = keyOf;

/** Current value from storage, or the default. bool -> true / false; choice -> one of its option values; range -> a clamped number. */
export function readSetting(s, st = defStorage()) {
  const sto = s.store; if (!sto) return s.def;
  if (sto.json) { try { const o = JSON.parse(get(st, sto.json) ?? 'null'); const v = o?.[sto.field]; return typeof v === typeof s.def ? (s.kind === 'range' ? clamp(s, v) : v) : s.def; } catch { return s.def; } }
  if (sto.bits) { const raw = get(st, sto.bits); if (raw === null) return s.def; const w = +raw || 0; const v = (w >> sto.shift) & sto.mask; return optionOf(s, v) ? v : s.def; }
  const raw = get(st, sto.raw); if (raw === null) return s.def;
  if (s.kind === 'bool') return sto.off !== undefined ? raw !== sto.off : raw === '1';
  if (s.kind === 'range') { const n = +raw; return Number.isFinite(n) ? clamp(s, n) : s.def; }
  if (sto.num) { const n = +raw; return optionOf(s, n) ? n : s.def; }
  return optionOf(s, raw) ? (typeof s.def === 'number' ? +raw : raw) : s.def;
}
/** Store a value (normalised); returns what was stored. */
export function writeSetting(s, v, st = defStorage()) {
  const sto = s.store; v = normalise(s, v); if (!sto) return v;
  if (sto.json) { let o = {}; try { o = JSON.parse(get(st, sto.json) ?? '{}') || {}; } catch { o = {}; } o[sto.field] = v; set(st, sto.json, JSON.stringify(o)); return v; }
  if (sto.bits) { const raw = get(st, sto.bits); let w = raw === null ? romDefaultWord() : (+raw || 0); w = (w & ~(sto.mask << sto.shift)) | ((v & sto.mask) << sto.shift); set(st, sto.bits, String(w)); return v; }
  set(st, sto.raw, s.kind === 'bool' ? (v ? '1' : '0') : String(v)); return v;
}
/** Remove a setting's stored value (back to the default). */
export function resetSetting(s, st = defStorage()) { writeSetting(s, s.def, st); return s.def; }
const romDefaultWord = () => SETTINGS.filter(s => s.store?.bits).reduce((w, s) => w | ((s.def & s.store.mask) << s.store.shift), 0);   // the defaults, packed
const optionOf = (s, v) => s.options?.some(([o]) => String(o) === String(v));
const clamp = (s, v) => Math.min(s.max, Math.max(s.min, +(Math.round(v / s.step) * s.step).toFixed(4)));
function normalise(s, v) {
  if (s.kind === 'bool') return !!v;
  if (s.kind === 'range') return clamp(s, +v || 0);
  const o = s.options.find(([x]) => String(x) === String(v)); return o ? o[0] : s.def;
}
/** Is the stored value different from the default? (used by Reset to defaults and the audit) */
export const isDefault = (s, st) => readSetting(s, st) === s.def;

/** Settings the user can see in the player tabs. */
/** Advanced fold (settings review 2026-12-21): rows with `adv: true` sit under an 'Advanced' fold at the end of their tab (settingspanel.js, skirmish/settings.js), closed by default. */
export const isAdvanced = s => !!s.adv;
export const PLAYER_SETTINGS = SETTINGS.filter(s => PLAYER_TABS.includes(s.tab));
export const DEBUG_SETTINGS = SETTINGS.filter(s => s.tab === 'debug');
/** Value -> the label shown on its button. */
export const labelOf = (s, v) => s.kind === 'bool' ? (v ? 'On' : 'Off') : s.kind === 'range' ? (s.id.startsWith('snd-') ? Math.round(v * 100) + '%' : (+v).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')) : (s.options.find(([o]) => String(o) === String(v)) ?? [0, String(v)])[1];

/** HP number style (design choice, not ROM): always 'dark' (game font, dark outline); the ROM digit cells with gold trim ('rom') are no longer offered. Read by labs/skirmish/docks.js (plate) and infoscreen.js at each draw. */
export const hpNumStyle = () => 'dark';   // FIXED since 2026-12-21 (settings review: the Display toggle was removed; 'rom' stays supported in hpdigits.js drawDigit); a stored 'skirmish.opt-hpnum' is ignored

/** Battle cut-ins (design choice, not ROM): 'full' | 'bubble' | 'off'. Read by labs/skirmish/game.js (moveBeat, skill cut-in) at each use. */
export const flashFx = (st = defStorage()) => readSetting(byId('opt-flashfx'), st);

/** Reduce screen motion: the stored choice, 'auto' = the device's prefers-reduced-motion. Read by stage.js (shake / pans / zoom), attackcam.js and banner.js. */
export function reduceMotion(st = defStorage(), mm = (typeof matchMedia === 'function' ? matchMedia : null)) {
  const v = readSetting(byId('opt-reducemotion'), st); if (v === 'on') return true; if (v === 'off') return false;
  try { return !!mm?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}
