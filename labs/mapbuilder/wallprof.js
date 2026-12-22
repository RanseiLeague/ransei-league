// Pure helpers of the wall builder (boardbuild.js), node-testable. clipSpikes: the ground profile of one cell border is 17 ray samples; a single sample far above BOTH neighbours is the geometry of the
// neighbouring cell (the end samples lie exactly on the cell corner) or a thin prop, and would pull one wall vertex up as a needle and set the wall's whole height (user bug 2026-12-06). It is clipped to the higher neighbour.
export const SPIKE_UNITS = 12;
export function clipSpikes(r, units = SPIKE_UNITS) { const o = r.slice(); for (let k = 0; k < r.length; k++) { const m = Math.max(r[k - 1] ?? -1e9, r[k + 1] ?? -1e9); if (r[k] > m + units) o[k] = m; } return o; }
