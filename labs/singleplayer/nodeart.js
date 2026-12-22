// NODE ART: ONE place that maps each run-map node type to ROM art. EDIT THE TABLE below to change a node's sprite (first pass, improve later).
//   still   = stl_stageobje record (32x32 stage-object still: 062..065 grass, 050/051 chest, 011 Hot Spring, 030 Poke Ball, 021 gimmick 65, 024 Oasis)
//   NO warrior art on map nodes (user decision 2026-12-06): every node is a ROM facility icon. `warlord` entries are still honoured by the code below but none is configured.
// Integer scale only, pixelated, art loaded locally from the player's ROM output (S.DATA).
import { el, S } from './main.js';
export const NODE_ART = {
  // facility = the strategy map's city icon (graphics/strategy/icon_inst, tools/strategyart.py; icon number = Building.dat w20_b / c / d, level 1): Woodlands 45, Shop 21, Hermitage 33, springs 24. `still` = fallback.
  wild:     { facility: [[45, 46, 47], [61, 62, 63], [64, 65, 66], [73, 74, 75], [67, 68, 69]], still: 63 },    // Woodlands (grassy bush still as fallback)
  shop:     { facility: [[21, 22, 23], [54], [3, 4, 5]], still: 50 },    // Shop (treasure box)
  event:    { facility: [[33, 34, 35], [81], [82], [24, 27]], still: 51 },    // Hermitage
  tutor:    { facility: [[36, 37, 38], [39, 40, 41]], still: 51 },    // Arena (the training hall; first pass, facility numbers: Building.dat w20_b)
  relearner:{ facility: [[76], [80], [77]], still: 51 },    // building 6 (first pass)
  gamecorner:{ facility: [[58, 59, 60]], still: 30 },   // Game Corner (event Route marked RunNode.gc): Park (design choice, not ROM)
  starter:  { facility: [[55, 56, 57], [42, 43, 44], [51, 52, 53]], still: 30 },    // the starter pick at home (UI-only node type, homegraph.js): Farm, where Pokemon are raised (design choice, not ROM)
  reward:   { facility: [[30, 31, 32], [67, 68, 69], [83]], still: 30 },    // gift: a shop building (design choice, not ROM)
  trainer:  { facility: [[0, 1, 2], [3, 4, 5], [9, 10, 11], [12, 13, 14], [15, 16, 17], [18, 19, 20]], still: 51 },     // Blacksmith (design choice, not ROM: the ROM has no trainer building)
  gym:      { facility: 39, still: 51 },    // building 101 level 1 / 2 / 3 = Gym / Elite / Champion (the ring-shaped battle hall, escalating look; design choice, not ROM)
  elite:    { facility: 40, still: 51 },
  champion: { facility: 41, still: 51 },
  rival:    { facility: 79, still: 51 },    // building 118 (design choice, not ROM)
};
let SA = null;   // strategyart.json (atlas manifests), loaded once
export const saLoad = () => (SA ||= fetch(`${S.DATA}strategyart/strategyart.json`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null));
/** Facility icon n (cell 0 = the plain look, about 26 x 33; the larger cells carry the yellow selection outline) cut from its atlas by CSS at a whole factor that fits `px`; false when the atlas is missing. */
async function facilityIcon(box, n, px) {
  const m = (await saLoad())?.atlases?.[`icon_inst_03_05_parts_shisetsuicon_${String(n).padStart(2, '0')}_lo`], c = m && m.cells[0]; if (!c) return false;
  const sc = Math.max(1, Math.floor(px / Math.max(c[2], c[3]))),   // fit BOTH dimensions in the box (a 37 x 32 icon in a 256 box: 6x, not 8x that overflowed and was cut on the right)
    d = el('div'); box.style.display = 'flex'; box.style.alignItems = 'center'; box.style.justifyContent = 'center';
  d.style.cssText = `width:${c[2] * sc}px;height:${c[3] * sc}px;background:url(${S.DATA}${m.image}) -${c[0] * sc}px -${c[1] * sc}px / ${m.w * sc}px ${m.h * sc}px no-repeat;image-rendering:pixelated`; box.append(d); return true;
}
/** Facility icon number (Building.dat w20_b) a node type is drawn with, or undefined (warlord / still nodes). The region's decoration (castletown.js) leaves out the buildings of the icons in use. */
/** Icon number for a node. `facility` is a number, or a list of building FAMILIES (a number, or [level 1, 2, 3] icon numbers); the node seed picks the family, run progress the level: areas 0-2 = level 1, 3-5 = 2, 6-8 = 3 (design choice, not ROM; the ROM shows a town's built level, a run has none). */
const pick = (f, node) => { if (!Array.isArray(f)) return f; const fam = f[(node.seed >>> 0) % f.length]; if (!Array.isArray(fam)) return fam; const lv = Math.min(2, Math.floor(Math.min(S.run?.stage ?? 0, 8) / 3)); return fam[Math.min(lv, fam.length - 1)]; };
export const facilityOf = node => pick(NODE_ART[node.rival !== undefined ? 'rival' : node.gc ? 'gamecorner' : node.type]?.facility, node);
/** Atlas manifest + cell [x, y, w, h, ox, oy] of facility icon n, look `cell` (0 = normal, 2 = grey 'unavailable'); null when the pack lacks it. */
export async function facilityCell(n, cell = 0) { const m = (await saLoad())?.atlases?.[`icon_inst_03_05_parts_shisetsuicon_${String(n).padStart(2, '0')}_lo`], c = m?.cells?.[cell]; return c ? { image: m.image, w: m.w, h: m.h, c } : null; }
const stillUrl = n => `${S.DATA}stills/stl_stageobje/${String(n).padStart(3, '0')}.png`;
/** Warlord id for a node: rival = run.rival.warlord; boss = `leader` (battle request) when known; trainer = seeded pick among the listed warlords. */
export function warlordFor(node, leader = -1) {
  const book = S.book; if (!book) return -1;
  const how = NODE_ART[node.rival !== undefined ? 'rival' : node.gc ? 'gamecorner' : node.type]?.warlord;
  if (how === 'rival') return S.run.rival?.warlord ?? -1;
  if (how === 'leader') return leader;
  if (how === 'random') { const rows = book.rows.filter(w => w.index >= 6), w = rows[(node.seed >>> 0) % rows.length]; return w ? w.index : -1; }
  return -1;
}
/** Element of `px` x `px` for a node (px = 32 or a multiple of 32; larger sizes show the full portrait). */
export function nodeArt(node, { px = 32, h = px, leader = -1, frac = false } = {}) {   // h: box height when it differs from the width (a portrait is 176 x 168 per step)
  const cfg = NODE_ART[node.rival !== undefined ? 'rival' : node.gc ? 'gamecorner' : node.type], box = el('div', 'nodeart'); box.style.cssText = `width:${px}px;height:${h}px;flex:none`;
  const wid = cfg?.warlord ? warlordFor(node, leader) : -1;
  if (wid >= 0) { box.innerHTML = px > 32 ? S.book.portrait(wid, px, h, frac ? 'frac' : '') : S.book.badge(wid, px); return box; }
  const fallback = () => { const still = cfg?.still ?? NODE_ART.reward.still, img = el('img'); img.src = stillUrl(still); img.alt = node.type; img.width = img.height = px; img.style.imageRendering = 'pixelated'; img.onerror = () => { img.remove(); box.dataset.missing = still; console.warn('node art missing', img.src); }; box.append(img); };
  if (cfg?.facility != null) { box.setAttribute('role', 'img'); box.setAttribute('aria-label', node.type); facilityIcon(box, pick(cfg.facility, node), px).then(ok => { if (!ok) fallback(); }); return box; }
  const still = cfg?.still ?? NODE_ART.reward.still, img = el('img'); img.src = stillUrl(still); img.alt = node.type; img.width = img.height = px; img.style.imageRendering = 'pixelated';
  img.onerror = () => { img.remove(); box.dataset.missing = still; console.warn('node art missing', img.src); };
  box.append(img); return box;
}
