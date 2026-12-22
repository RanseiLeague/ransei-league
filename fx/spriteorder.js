// Fixed draw / depth order for every billboard that can share a cell with a Pokemon (item boxes, gifts, other billboard props, units,
// the warlord figure). Before this, a unit and a prop sprite on the same cell had the SAME flat-depth anchor and the same renderOrder (3),
// so the winner came from the camera-distance sort of the transparent list and flipped with the camera (flicker).
//
// Two independent guarantees, either one is enough on its own:
//  1. renderOrder tiers (below): the item is drawn before the unit, the unit before the figure; the order never depends on camera distance.
//  2. depth push: sprites are flat-depth at their anchor pulled `push` model units toward the camera (fx/spritedepth.js). Item push is
//     capped at ITEM_PUSH_MAX, a unit's is its species push + UNIT_LEAD, so on one cell (same anchor) the unit is always nearer and
//     wins the depth test even if it were drawn first. Other cells keep the real depth difference (cell = 100 units), so scenery in front
//     still hides both.
export const TIER = {
  ground: 0.5,       // ground marks / decals / holes (fx/look.js markOverlay: 0.5..0.9), under everything below
  silhouette: 1,     // see-through copy of a unit, tested against scenery only
  shadow: 2,         // blob shadows on the floor (fx/lighting.js)
  item: 2.5,         // item / treasure boxes, gifts, billboard props (labs/shared/props.js)
  unit: 3,           // Pokemon
  figure: 4,         // warlord figure billboard
  effect: 30,        // HP bars, numbers, labels, move effects, particles (overlay sprites, not depth tested, 30..40)
};
export const ITEM_PUSH_MIN = 38;   // the foot must clear the map's bumps (labs/shared/props.js GROUND_SPRITE)
export const ITEM_PUSH_MAX = 44;
export const UNIT_LEAD = 8;        // > ITEM_PUSH_MAX - 38, so unitPush(any species) > itemPush(any quad)

export const itemPush = z0 => Math.min(Math.max(z0, ITEM_PUSH_MIN), ITEM_PUSH_MAX);
export const unitPush = speciesPush => speciesPush + UNIT_LEAD;
/** What a stage sorts by for two sprites on ONE cell: true when `a` is drawn over `b` for every camera. */
export function drawsOver(a, b) { return a.tier > b.tier && a.push > b.push; }
