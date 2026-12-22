// Type icons (two styles): the game's own type badges (NORMAL, FIRE, ... STEEL), built from the player's own data pack into
// _out/viewer/hud/types/NN.png (NN = type id 0..16 of Pokemon.type1/2 and Waza.type). The badges are
// 38x24 pixel art drawn at an integer scale with pixelated rendering. Shared by the labs: call loadTypeIcons(root) once
// (root = the data root, e.g. '../../_out/viewer/'), then typeIcon(root, typeId) returns an <img> HTML string, or '' when the art
// is not extracted / the id has no badge (callers keep their own text fallback).
// Styles: 'compact' (default) = common/usual_up cells 0..16, 35x11 (hud/types2/NN.png, hud.json typeicons2): the small label the original draws beside move
// names, on the unit plate and on the Info screen, no empty space; 'big' = info/06_06_parts_typesearch_lo cell 6 + 6 * type, 38x24 (hud/types/NN.png): the
// type-search screen button (large, text in the middle). When the compact set is not extracted (older pack) 'compact' falls back to 'big'.
const state = new Map();   // root -> { big: [..], compact: [..] | null } while loaded

/** Load the manifest (hud.json `typeicons` / `typeicons2`) and decode every badge; resolves true when the icons are usable. */
export async function loadTypeIcons(root) {
  if (state.has(root) && state.get(root)) return true;
  try {
    const doc = await (await fetch(root + 'hud/hud.json')).json();
    const big = doc.typeicons?.types, compact = doc.typeicons2?.types;
    const man = compact?.length ? compact : big;
    if (!man?.length) return false;
    await Promise.all([...(big || []), ...(compact || [])].map(t => new Promise(res => { const i = new Image(); i.onload = i.onerror = res; i.src = root + 'hud/' + t.file; })));
    state.set(root, { big: big?.length ? big : null, compact: compact?.length ? compact : null });
    return true;
  } catch { return false; }
}

export const hasTypeIcons = root => !!state.get(root);

/** The manifest entry {file, w, h} of `typeId` in `style` ('compact' default, falls back to 'big'); null when unavailable. */
export function typeIconInfo(root, typeId, style = 'compact') {
  const s = state.get(root); if (!s) return null;
  return (style === 'big' ? s.big : (s.compact || s.big))?.[typeId] ?? null;
}

/** HTML for the badge of `typeId` at integer `scale` (1 = the DS pixels); '' when unavailable. `opts.style` = 'compact' (default) | 'big'. */
export function typeIcon(root, typeId, scale = 1, title = '', opts = {}) {
  const t = typeIconInfo(root, typeId, opts.style);
  if (!t) return '';
  const k = Math.max(1, Math.round(scale));
  return `<img class="typeicon" src="${root}hud/${t.file}" width="${t.w * k}" height="${t.h * k}" alt="${title}" style="image-rendering:pixelated;vertical-align:middle">`;
}
