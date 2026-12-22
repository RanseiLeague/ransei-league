// BOARD SIZE BY ARMY SIZE (DESIGN CHOICE, NOT ROM; user decision 2026-12-04: "bigger boards only when more units are present, small fights stay small").
// Facts from the ROM it rests on: core/src/arenas.ts maxArmy = >= 14 playable cells per army member, army max 6 per side; family arenas are 9..11, other maps go to 16x16.
// Rule: target playable cells = DENSITY x units per side (24, about 1.7 x the ROM's 14, room to manoeuvre); the generator fills ~87 % of the inner area (measured, tools/size_stats.mjs),
// so side = round(sqrt(DENSITY n / FILL)) + 2 (the 1-cell void rim), clamped to MIN..MAX. Elongated boards keep the area at an aspect up to 1.5.
export const SIZING = { density: 24, fill: 0.87, min: 9, max: 24, aspect: 1.5 };
export function sizeFor(n, { shape = 'square', ...o } = {}) {
  const S = { ...SIZING, ...o }, units = Math.max(1, Math.round(n)), inner = Math.sqrt(S.density * units / S.fill), clamp = v => Math.max(S.min, Math.min(S.max, v));
  if (shape === 'square') { const s = clamp(Math.round(inner) + 2); return [s, s]; }
  const a = Math.min(S.aspect, 1.5), w = clamp(Math.round(inner / Math.sqrt(a)) + 2), h = clamp(Math.round(inner * Math.sqrt(a)) + 2); return shape === 'tall' ? [w, h] : [h, w];   // 'wide': long side horizontal
}
/** Largest allowed start distance (Manhattan, between the two zones' nearest cells): about 60 % of the long side, never below the generator's old max(8, side - 3). */
export function distFor(W, H) { return Math.max(8, Math.max(W, H) - 3, Math.round(0.6 * Math.max(W, H) + 0.4 * Math.min(W, H))); }
