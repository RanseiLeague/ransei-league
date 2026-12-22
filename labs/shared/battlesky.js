// The game's own battle sky (ROM: Map.dat skyTop / skyMid / skyBottom, drawn). Pure logic, no DOM, no three.js.
// Used by the Skirmish stage (fx/atmosphere.js) and the Skybox lab. Tests: labs/shared/battlesky.test.mjs.

/** BGR555 -> '#rrggbb' by the DS 3D rule: a 5-bit channel c becomes 6-bit 2c+1, shown as round(v6 * 255 / 63). */
export const bgr555Hex = v => '#' + [v & 31, (v >> 5) & 31, (v >> 10) & 31].map(c => Math.round((2 * c + 1) * 255 / 63).toString(16).padStart(2, '0')).join('');

/** The ROM sky of an arena: records = Map.json (skyTop / skyMid / skyBottom as BGR555 per Map.dat record), id = 'NN_VV'.
 *  Record = the one whose map and variant match, else the same map's variant 0 (variants Map.dat lacks use their map number's record).
 *  All-zero records are unused ones: null (no ROM sky: callers keep the Clarity sky). Returns {top, mid, bottom} as '#rrggbb' or null. */
export function romSky(records, id) {
  const [m, v] = String(id).split('_').map(x => parseInt(x, 10)); if (!Array.isArray(records) || !Number.isFinite(m)) return null;
  const r = records.find(q => q.map === m && q.variant === (v || 0)) ?? records.find(q => q.map === m && q.variant === 0);
  if (!r || !(r.skyTop || r.skyMid || r.skyBottom)) return null;
  return { top: bgr555Hex(r.skyTop), mid: bgr555Hex(r.skyMid), bottom: bgr555Hex(r.skyBottom) };
}

/** Gradient stops of a ROM sky for a vertical canvas / CSS gradient: top -> mid over the upper half, mid -> bottom over the lower half, linear (the DS draws two
 *  vertex-coloured quads). Returns [{at, color}] or null without a sky (the Clarity sky stays). */
export const skyStops = sky => sky ? [{ at: 0, color: sky.top }, { at: 0.5, color: sky.mid }, { at: 1, color: sky.bottom }] : null;
