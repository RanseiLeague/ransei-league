// The generation FALLBACK LADDER of one recipe (user bug 2026-12-05): full recipe -> without the overlay stamps -> primary theme only (same layout) -> primary theme only with the crossing layout -> an ALLOWED source arena (tilesolve.js generateLadder).
// Shared by routelab.js and the headless probe tools/ladder_probe.mjs. Design choice, not ROM.
export function ladderSteps(recipe, gs, { prim, chain, ctxOf, wide, ovId = null, ovOpts = {}, wp = false, structureThemes = null }) {
  const o = { layout: recipe.layout, seed: recipe.seed, size: [recipe.w, recipe.h], units: recipe.units, ...(wp ? { waterPatch: true } : {}), ...gs.opts, ...ovOpts, ...(structureThemes ? { structureThemes } : {}) }, noOv = { ...o }; delete noOv.overlayMaps; delete noOv.features; delete noOv.structureThemes;
  const steps = [{ label: 'full recipe', ctx: prim, opts: o, chain }];
  if (ovId || recipe.secondary) { if (ovId) steps.push({ label: 'without the stamps', ctx: prim, opts: noOv, chain: [ctxOf(gs.donors), wide] }); steps.push({ label: 'primary theme only, same layout', ctx: prim, opts: noOv, chain: [null, wide] }); }
  if (recipe.layout !== 'crossing') steps.push({ label: 'primary theme only, crossing layout', ctx: prim, opts: { ...noOv, layout: 'crossing' }, chain: [null, wide] });
  return steps;
}
