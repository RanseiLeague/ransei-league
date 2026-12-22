// Pure rule of the liquid sink (design choice, not ROM; see fx/liquidsink.js and docs/formats/liquid_cells.md).
export const LIQUID_KIND = { 2: 'water', 1: 'lava', 7: 'poison', 20: 'swamp' };   // cell terrain ids (docs/formats/liquid_cells.md; movement.ts TERRAIN)
export const SINK_FRAC = { water: 0.30, lava: 0.25, poison: 0.35, swamp: 0.30 };  // fraction of the sprite quad height [G, tuned in the Cell Effects Lab]

export const liquidKind = terrain => LIQUID_KIND[terrain] || null;
/** Pure rule. `kind`: liquidKind(terrain) or null; `unit`: { hover } (Flying type / Levitate-like ability = core flies(), unless a gravity field grounds it);
 *  `mode`: 'sink' (default) | 'surface' (ROM). Returns the fraction of the sprite height the unit is lowered (0 = stands on the surface). */
export function sinkFraction(kind, unit = {}, mode = 'sink') {
  if (mode !== 'sink' || !kind || unit.hover) return 0;
  return SINK_FRAC[kind] || 0;
}
