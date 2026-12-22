// Battle lower-dock layout (design choice, not ROM): where each DS button of the dock sits, which groups they form, and which are shown.
// Pure data + helpers (no DOM; tested in docklayout.test.mjs). The real dock (lowerdock.js) reads data/design/dock_layout.json through loadLayout(); the Dock Layout Lab (labs/dockslab/) edits and saves that file.
// File = ids and DS-pixel positions only (no ROM text). Positions are in the L-dock's DS space (256 x 152 box, the row at y 165; see lowerdock.js header). A missing / broken file falls back to DEFAULT_LAYOUT.
// The ROM positions are the lab's old defaults for Menu / Warrior / End Turn / Back; the camera cluster is the new grouping.
export const IDS = ['ymag', 'yswap', 'orbit', 'menu', 'end', 'warrior', 'back'];
/** Which ids are camera buttons (they stay available while Auto battle plays the player's side). */
export const CAMERA_IDS = ['ymag', 'yswap', 'orbit'];
export const SIZES = { ymag: [28, 26], yswap: [28, 26], orbit: [44, 24], menu: [59, 27], end: [60, 24], warrior: [60, 24], back: [60, 26] };   // DS px (hit rect; the art may be larger by its shadow)
export const DEFAULT_LAYOUT = {
  version: 1,
  note: 'Dock layout: DS px in the lower dock space. Camera cluster (Zoom, Rotate, Orbit) at the left, Menu next to End Turn, Warrior / Back at the ROM places. strip = offset of the Auto / Speed column from its default place above End Turn.',
  buttons: {
    ymag: { x: 3, y: 165 }, yswap: { x: 34, y: 165 }, orbit: { x: 65, y: 165 },
    menu: { x: 117, y: 165 }, end: { x: 179, y: 165 }, warrior: { x: 126, y: 158 }, back: { x: 194, y: 165 },
  },
  hidden: [],
  strip: { dx: 0, dy: 0 },
  groups: [{ name: 'Camera', ids: ['ymag', 'yswap', 'orbit'] }, { name: 'Battle', ids: ['menu', 'end'] }, { name: 'Unit', ids: ['warrior', 'back'] }],
};
const num = (v, d, lo = -400, hi = 800) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
/** Normalise any parsed JSON (or null) into a complete layout: unknown ids dropped, missing ones from the default, numbers clamped to whole DS px. Never throws. */
export function normalizeLayout(j) {
  const d = DEFAULT_LAYOUT, o = j && typeof j === 'object' ? j : {}, b = o.buttons && typeof o.buttons === 'object' ? o.buttons : {}, buttons = {};
  for (const id of IDS) buttons[id] = { x: num(b[id]?.x, d.buttons[id].x), y: num(b[id]?.y, d.buttons[id].y) };
  const hidden = Array.isArray(o.hidden) ? o.hidden.filter((x, i, a) => IDS.includes(x) && a.indexOf(x) === i) : [];
  const strip = { dx: num(o.strip?.dx, 0), dy: num(o.strip?.dy, 0) };
  let groups = Array.isArray(o.groups) ? o.groups.map(g => ({ name: String(g?.name ?? '').slice(0, 24), ids: Array.isArray(g?.ids) ? g.ids.filter(x => IDS.includes(x)) : [] })).filter(g => g.ids.length) : null;
  if (!groups) groups = d.groups.map(g => ({ ...g, ids: [...g.ids] }));
  return { version: 1, note: typeof o.note === 'string' ? o.note : d.note, buttons, hidden, strip, groups };
}
/** Fetch the layout file; any failure (missing, bad JSON, offline) gives the default. */
export async function loadLayout(url) {
  try { const r = await fetch(url, { cache: 'no-store' }); return r.ok ? normalizeLayout(await r.json()) : normalizeLayout(null); } catch { return normalizeLayout(null); }
}
/** Which dock buttons show. mode: null (hidden) | 'free' | 'sel' | 'cmd' | 'cam' (Auto battle plays: camera buttons only). Pure version of LowerDock.wanted(). */
export function wantedIds({ mode, levels = false, warrior = false, layout = DEFAULT_LAYOUT } = {}) {
  const on = new Set();
  if (mode === 'free') ['menu', 'end', 'ymag', 'yswap', 'orbit'].forEach(x => on.add(x));
  else if (mode === 'cam') CAMERA_IDS.forEach(x => on.add(x));
  else if (mode && levels) CAMERA_IDS.forEach(x => on.add(x));   // LEVELS: Back and Warrior live in the info panel
  else if (mode) { on.add('back'); CAMERA_IDS.forEach(x => on.add(x)); if (mode === 'sel' && warrior) on.add('warrior'); }
  for (const h of layout.hidden || []) on.delete(h);
  return on;
}
/** Rect of a button in dock DS px. */
export const rectOf = (layout, id) => ({ x: layout.buttons[id].x, y: layout.buttons[id].y, w: SIZES[id][0], h: SIZES[id][1] });
/** Pairs of ids whose rects overlap (lab warning). Only buttons that can be on screen together are compared: free = menu end camera; unit = back warrior camera. */
export function overlaps(layout) {
  const sets = [['menu', 'end', ...CAMERA_IDS], ['back', 'warrior', ...CAMERA_IDS]], seen = new Set(), out = [];
  for (const s of sets) for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
    const a = rectOf(layout, s[i]), b = rectOf(layout, s[j]), key = [s[i], s[j]].sort().join();
    if (!seen.has(key) && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) { seen.add(key); out.push([s[i], s[j]]); }
  }
  return out;
}
/** Re-space a group: ids in the given order, left to right from `x0`, `gap` DS px between buttons, each keeps its own y. Returns a new layout. */
export function spaceGroup(layout, ids, gap, x0 = layout.buttons[ids[0]].x) {
  const L = normalizeLayout(layout); let x = x0;
  for (const id of ids) { L.buttons[id] = { x, y: L.buttons[id].y }; x += SIZES[id][0] + gap; }   // each button keeps its own y
  return L;
}
/** MOBILE PROFILE (labs/shared/uiprofile.js): the same dock with 8 DS px (about 8 screen px at the phone scale) between neighbouring buttons, so a thumb can hit one without the next; the Auto / Speed chips keep their right edge and sit 43 DS px higher (above the command buttons' upper row, lowerdock.js CMD_IDS). Whole row stays inside the 256 DS px dock. Pure. */
export function mobileLayout(layout, gap = 8) {
  const L = normalizeLayout(layout), chain = ['ymag', 'yswap', 'orbit', 'menu', 'end'];
  const endX = L.buttons.end.x;
  let x = L.buttons.ymag.x; for (const id of chain) { L.buttons[id] = { x, y: L.buttons[id].y }; x += SIZES[id][0] + gap; }
  L.strip = { dx: L.strip.dx + endX - L.buttons.end.x, dy: Math.min(L.strip.dy, 0) - gap - (27 + gap) };   // the chips keep their right edge and sit above the mobile command buttons' upper row (27 + 8 DS px higher)
  return L;
}
