// Map Builder layout measurements (pure, no DOM / fs): the numbers of for ONE map, used by tools/arena_layout_stats.mjs (originals + generated), the generator's
// validation and, later, the rule scorer. Heights are grid units (25 = one game unit, core HEIGHT_UNIT); walking limits = core movement.ts heightOk, mode 1.
//   measure(L) with L = { w, h, cells: [{ play, t (terrain id), h9 (9 heights), surf, tone, sig, prop, obj?, pcls? }] row-major, zones: [[cellIdx...] army 0, [..] army 1], objects: [{name, x, y, onPlay}] }
import { seamMetrics } from './seams.js';
/** Gimmick TYPE ids of the plain scenery objects (trees, rocks, banners, ...: the ROM's names for them are not kept in shipped code; ids from the player's own gimmick table, checked by core/test/mapbuilder_kinds.test.ts). */
export const SCENERY_TYPES = new Set([1, 3, 4, 5, 6, 7, 8, 15, 16, 19, 20, 30, 43, 72, 85]);
const tOf0 = o => o.g ?? o.type;
export const WATER = 2, BLOCK = new Set([2, 3, 23, 24, 26]), U = 25, UPL = 3 * U, DNL = 4 * U;   // UPL / DNL: up 3.0 / down 4.0 game units in grid units (75 / 100)
export const N4 = [[0, -1, 1, 7], [1, 0, 5, 3], [0, 1, 7, 1], [-1, 0, 3, 5]];                      // dx, dy, own edge-midpoint index, neighbour's
export const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0, r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
export const q = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 1e-9))]; };
// ---------------------------------------------------------------- generic grid helpers
function components(w, h, lab) {   // lab(i) -> key or null; 4-connected comps of equal key. returns [{key, cells:[i]}]
  const seen = new Uint8Array(w * h), out = [];
  for (let i = 0; i < w * h; i++) { const k = lab(i); if (k == null || seen[i]) continue; const cells = [], st = [i]; seen[i] = 1;
    while (st.length) { const a = st.pop(); cells.push(a); const x = a % w, y = (a - x) / w; for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const b = ny * w + nx; if (!seen[b] && lab(b) === k) { seen[b] = 1; st.push(b); } } }
    out.push({ key: k, cells }); }
  return out;
}
function patchStats(w, h, comps, lab) {   // size, bbox fill, compactness (perimeter / (4 sqrt(area)), 1 = square), thickness
  return comps.map(c => { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, per = 0; const inn = new Set(c.cells);
    for (const a of c.cells) { const x = a % w, y = (a - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; const b = ny * w + nx; if (nx < 0 || ny < 0 || nx >= w || ny >= h || !inn.has(b)) per++; } }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, area = c.cells.length; return { key: c.key, area, bbox: [bw, bh], fill: area / (bw * bh), rect: area === bw * bh, compact: per / (4 * Math.sqrt(area)), thick: area / Math.max(bw, bh) }; });
}

// ---------------------------------------------------------------- one layout -> metrics
export function measure(L) {
  const { w, h, cells, zones } = L, N = w * h, M = {}, idx = (x, y) => y * w + x;
  const play = i => cells[i].play, walk = i => cells[i].play && !BLOCK.has(cells[i].t);
  const P = []; for (let i = 0; i < N; i++) if (play(i)) P.push(i);
  // --- board size and shape
  const xs = P.map(i => i % w), ys = P.map(i => Math.floor(i / w)), bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys), bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
  M.size = `${w}x${h}`; M.w = w; M.h = h; M.cells = N; M.playable = P.length; M.playFrac = r3(P.length / N); M.playBbox = [bw, bh]; M.bboxFill = r3(P.length / (bw * bh));
  M.rim = { top: by0, bottom: h - 1 - by1, left: bx0, right: w - 1 - bx1 }; M.rimMin = Math.min(M.rim.top, M.rim.bottom, M.rim.left, M.rim.right); M.aspect = r2(Math.max(bw, bh) / Math.min(bw, bh));
  { let per = 0; for (const i of P) { const x = i % w, y = (i - x) / w; for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h || !play(idx(nx, ny))) per++; } } M.outline = r2(per / (4 * Math.sqrt(P.length))); }
  // --- height
  const lvlC = new Float64Array(N).fill(NaN), flatC = new Int8Array(N).fill(-1), lvl = i => lvlC[i] === lvlC[i] ? lvlC[i] : (lvlC[i] = Math.round(cells[i].h9[4] / U * 2) / 2), flat = i => flatC[i] < 0 ? (flatC[i] = cells[i].h9.every(v => v === cells[i].h9[0]) ? 1 : 0) === 1 : flatC[i] === 1;   // memoised per cell (cells are not changed during one measure)
  const lv = P.map(lvl); M.hMin = Math.min(...lv); M.hMax = Math.max(...lv); M.hRange = M.hMax - M.hMin; M.hLevels = new Set(lv).size; { const mu = mean(lv); M.hStd = r2(Math.sqrt(mean(lv.map(v => (v - mu) ** 2)))); }
  M.flatFrac = r3(P.filter(flat).length / P.length); M.slopeFrac = r3(1 - M.flatFrac);
  const mode = (() => { const c = new Map(); for (const v of lv) c.set(v, (c.get(v) || 0) + 1); return Math.max(...c.values()) / lv.length; })(); M.dominantLevelFrac = r3(mode);
    // RIM RIDGE (user bug 2026-12-06, seed 217438): a raised flat strip one cell wide that runs along the board's outer edge (every cell touches the void or the border, no 2x2 block): in 3D a tall wall to nowhere. M.rimRidge = its size (0 = none).
  { const base = (() => { const c = new Map(); for (const v of lv) c.set(v, (c.get(v) || 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]; })(), hi = new Set(P.filter(i => flat(i) && lvl(i) >= base + 1)), seenR = new Set(); M.rimRidge = 0;
    const edgeCell = i => { const x = i % w, y = (i - x) / w; return N4.some(([dx, dy]) => { const nx = x + dx, ny = y + dy; return nx < 0 || ny < 0 || nx >= w || ny >= h || !play(idx(nx, ny)); }); };
    for (const s0 of hi) { if (seenR.has(s0)) continue; const comp = [s0], st = [s0]; seenR.add(s0); while (st.length) { const a0 = st.pop(), x = a0 % w, y = (a0 - x) / w; for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const b = idx(nx, ny); if (hi.has(b) && !seenR.has(b)) { seenR.add(b); comp.push(b); st.push(b); } } }
      const cs = new Set(comp); let block = false; for (const c of comp) { const x = c % w; if (x + 1 < w && cs.has(c + 1) && cs.has(c + w) && cs.has(c + w + 1)) { block = true; break; } }
      if (comp.length >= 5 && !block && comp.every(edgeCell)) M.rimRidge = Math.max(M.rimRidge, comp.length); } }
  const LC = L.localChange ? [] : null;
  const steps = { flat: 0, gentle: 0, mid: 0, steep: 0, cliff: 0 }; let changeRamp = 0, changeStep = 0, adjPairs = 0, surfDiff = 0, terrDiff = 0, sameSurfPairs = 0; const stepVals = [];
  for (const i of P) { const x = i % w, y = (i - x) / w; for (const [dx, dy, ia, ib] of N4.slice(1, 3)) { const nx = x + dx, ny = y + dy; if (nx >= w || ny >= h) continue; const j = idx(nx, ny); if (!play(j)) continue; adjPairs++;
      const dh = Math.abs(cells[j].h9[ib] - cells[i].h9[ia]) / U, b = dh === 0 ? 'flat' : dh <= 1 ? 'gentle' : dh <= 2 ? 'mid' : dh <= 3 ? 'steep' : 'cliff'; steps[b]++; stepVals.push(dh); if (dh > 0) { if (flat(i) && flat(j)) changeStep++; else changeRamp++; }
      if (LC && dh > 0) LC.push(x, y, dx, dy); else if (LC) LC.push(-1 - x, y, dx, dy);   // LOCAL CHANGE (design choice, not ROM): every pair, changed or not
      if (cells[i].surf !== cells[j].surf) surfDiff++; if (cells[i].t !== cells[j].t) terrDiff++; } }
  M.edgeSteps = Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, r3(v / adjPairs)])); M.adjPairs = adjPairs; M.changeFrac = r3((changeRamp + changeStep) / adjPairs); M.changeViaRampFrac = (changeRamp + changeStep) ? r3(changeRamp / (changeRamp + changeStep)) : null; { const ch = stepVals.filter(v => v > 0); M.changeMeanSize = ch.length ? r2(mean(ch)) : null; M.changeMaxSize = ch.length ? Math.max(...ch) : 0; } if (LC) {   // LOCAL CHANGE (design choice, not ROM): the height-change share is measured in overlapping 5 x 5 windows (step 2) and the MEDIAN window counts, so one hilly or one flat corner does not fail a board that is varied elsewhere; navigability is checked by connected / lanes
    const loc = []; for (let wy = 0; wy + 5 <= h; wy += 2) for (let wx = 0; wx + 5 <= w; wx += 2) { let n = 0, c = 0; for (let k = 0; k < LC.length; k += 4) { const px = LC[k] < 0 ? -1 - LC[k] : LC[k], py = LC[k + 1], qx = px + LC[k + 2], qy = py + LC[k + 3]; if (px >= wx && qx < wx + 5 && py >= wy && qy < wy + 5) { n++; if (LC[k] >= 0) c++; } } if (n >= 12) loc.push(c / n); }
    loc.sort((p, q) => p - q); M.changeLocal = loc.length ? r3(loc.length % 2 ? loc[(loc.length - 1) / 2] : (loc[loc.length / 2 - 1] + loc[loc.length / 2]) / 2) : null; M.changeLocalWindows = loc.length; }
  M.cliffFrac = M.edgeSteps.cliff; M.surfBoundaryFrac = r3(surfDiff / adjPairs); M.terrBoundaryFrac = r3(terrDiff / adjPairs);
  const hc = components(w, h, i => play(i) && flat(i) ? lvl(i) : null); const hp = hc.map(c => c.cells.length); M.plateaus = hc.length; M.plateauMean = r2(mean(hp)); M.plateauMax = Math.max(0, ...hp); M.plateauMaxFrac = r3(Math.max(0, ...hp) / P.length);
  // height regions: connected by walkable steps, labelled by level -> how many distinct "height zones" (levels) are reachable on foot
  // --- terrain mix (logic terrain id) and visual surface (dominant texture of the tile)
  const tc = {}; for (const i of P) tc[cells[i].t] = (tc[cells[i].t] || 0) + 1; M.terrain = Object.fromEntries(Object.entries(tc).map(([k, v]) => [k, r3(v / P.length)])); M.terrainKinds = Object.keys(tc).length;
  M.waterFrac = r3((tc[WATER] || 0) / P.length);
  const sc = new Map(); for (const i of P) sc.set(cells[i].surf, (sc.get(cells[i].surf) || 0) + 1); const sv = [...sc.values()].sort((a, b) => b - a); M.surfaces = sc.size; M.surfTop = r3(sv[0] / P.length); M.surfTop2 = r3(((sv[0] || 0) + (sv[1] || 0)) / P.length);
  const surfComps = patchStats(w, h, components(w, h, i => play(i) ? cells[i].surf : null), null); M.surfPatches = surfComps.length; M.surfPatchMean = r2(mean(surfComps.map(c => c.area))); M.surfPatchMedian = q(surfComps.map(c => c.area), .5);
  M.surfSingletonFrac = r3(surfComps.filter(c => c.area === 1).length / surfComps.length); M.surfPatchesPer100 = r2(100 * surfComps.length / P.length);   // single-cell patches = "dots"
  const big = surfComps.filter(c => c.area >= 4); M.surfBigCompact = r2(mean(big.map(c => c.compact))); M.surfBigRectFrac = r3(big.length ? big.filter(c => c.rect || c.fill >= .95).length / big.length : 0);
  { let busy = 0, win = 0; for (let y = 0; y + 1 < h; y++) for (let x = 0; x + 1 < w; x++) { const a = [idx(x, y), idx(x + 1, y), idx(x, y + 1), idx(x + 1, y + 1)]; if (!a.every(play)) continue; win++; if (new Set(a.map(i => cells[i].surf)).size >= 3) busy++; } M.surfBusy2x2 = r3(win ? busy / win : 0); }
  // tone groups: the same measures on the coarse ground look (grass / sand / stone / ...) instead of the raw texture hash
  { const tn = new Map(); for (const i of P) tn.set(cells[i].tone, (tn.get(cells[i].tone) || 0) + 1); const tv = [...tn.values()].sort((a, b) => b - a); M.tones = tn.size; M.toneTop = r3(tv[0] / P.length); M.toneMix = Object.fromEntries([...tn].map(([k, v]) => [k, r3(v / P.length)]));
    const tcmp = patchStats(w, h, components(w, h, i => play(i) ? cells[i].tone : null)); M.tonePatches = tcmp.length; M.tonePatchMean = r2(mean(tcmp.map(c => c.area))); M.tonePatchesPer100 = r2(100 * tcmp.length / P.length); M.toneSingletonFrac = r3(tcmp.filter(c => c.area === 1).length / tcmp.length);
    const tb = tcmp.filter(c => c.area >= 4); M.toneBigCompact = r2(mean(tb.map(c => c.compact))); M.toneBigRectFrac = r3(tb.length ? tb.filter(c => c.fill >= .95).length / tb.length : 0); M.toneLargestFrac = r3(Math.max(...tcmp.map(c => c.area)) / P.length);
    let td = 0; for (const i of P) { const x = i % w, y = (i - x) / w; for (const [dx, dy] of [[1, 0], [0, 1]]) { const nx = x + dx, ny = y + dy; if (nx < w && ny < h && play(idx(nx, ny)) && cells[idx(nx, ny)].tone !== cells[i].tone) td++; } } M.toneBoundaryFrac = r3(td / adjPairs);
    let busy = 0, win = 0; for (let y = 0; y + 1 < h; y++) for (let x = 0; x + 1 < w; x++) { const a = [idx(x, y), idx(x + 1, y), idx(x, y + 1), idx(x + 1, y + 1)]; if (!a.every(play)) continue; win++; if (new Set(a.map(i => cells[i].tone)).size >= 3) busy++; } M.toneBusy2x2 = r3(win ? busy / win : 0); }
  // --- water / liquid shape
  const wc = patchStats(w, h, components(w, h, i => play(i) && cells[i].t === WATER ? 1 : null)); M.waterBodies = wc.length; M.waterArea = wc.reduce((a, c) => a + c.area, 0);
  if (wc.length) { M.waterMeanArea = r2(mean(wc.map(c => c.area))); M.waterMaxArea = Math.max(...wc.map(c => c.area)); M.waterCompact = r2(mean(wc.map(c => c.compact))); M.waterRectFrac = r3(wc.filter(c => c.fill >= .95 && c.area >= 4).length / Math.max(1, wc.filter(c => c.area >= 4).length)); M.waterThick = r2(mean(wc.map(c => c.thick))); M.waterRiverLike = wc.filter(c => c.area >= 4 && c.thick <= 2.2 && Math.max(...c.bbox) >= 4).length; }
  // --- props: prop-tiles (tall / multilevel classes) and gimmick objects
  const spread = (cs, name) => {   // nearest-neighbour ratio against random placement of the same count on playable cells, edge share, rim share
    if (cs.length < 3) return null; const nn = a => mean(a.map(i => Math.min(...a.filter(j => j !== i).map(j => Math.abs((i % w) - (j % w)) + Math.abs(Math.floor(i / w) - Math.floor(j / w)))))), obs = nn(cs); let rs = 0; const T = 60, rnd = (() => { let s = 12345; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; })();
    for (let t = 0; t < T; t++) { const pick = new Set(); while (pick.size < cs.length) pick.add(P[Math.floor(rnd() * P.length)]); rs += nn([...pick]); }
    const edgeD = i => Math.min(i % w - bx0, bx1 - i % w, Math.floor(i / w) - by0, by1 - Math.floor(i / w)), edgeShare = cs.filter(i => edgeD(i) <= 1).length / cs.length, baseShare = P.filter(i => edgeD(i) <= 1).length / P.length;
    return { n: cs.length, nnObs: r2(obs), nnRandom: r2(rs / T), nnRatio: r2(obs / (rs / T)), edgeShare: r3(edgeShare), edgeBase: r3(baseShare), edgeRatio: r2(edgeShare / baseShare) }; };
  M.propTiles = P.filter(i => cells[i].prop).length; M.propTileFrac = r3(M.propTiles / P.length); M.propTileSpread = spread(P.filter(i => cells[i].prop), 'prop');
  // --- start zones
  const zA = zones[0], zB = zones[1]; M.zoneSlots = [zA.length, zB.length]; const zc = z => [mean(z.map(i => i % w)), mean(z.map(i => Math.floor(i / w)))];
  if (zA.length && zB.length) {
    const cx = bx0 + bx1, cy = by0 + by1, T = { mirrorX: (x, y) => [cx - x, y], mirrorY: (x, y) => [x, cy - y], rot180: (x, y) => [cx - x, cy - y], transpose: (x, y) => [y - by0 + bx0, x - bx0 + by0], anti: (x, y) => [bx1 - (by1 - y), by1 - (bx1 - x)] };   // about the PLAYABLE bbox
    const setB = new Set(zB), zsym = {}; for (const [k, f] of Object.entries(T)) { let hit = 0; for (const i of zA) { const [x, y] = f(i % w, Math.floor(i / w)); if (x >= 0 && y >= 0 && x < w && y < h && setB.has(idx(x, y))) hit++; } zsym[k] = r2(hit / zA.length); }
    { const D = [(x, y) => [x, y], (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [-x, -y], (x, y) => [y, x], (x, y) => [-y, x], (x, y) => [y, -x], (x, y) => [-y, -x]], nm = ['translate', 'mirrorX', 'mirrorY', 'rot180', 'transpose', 'rot90', 'rot270', 'anti'], pts = z => z.map(i => [i % w, Math.floor(i / w)]); let best = ['none', 0];
      const b = pts(zB), set = new Set(b.map(([x, y]) => y * 4096 + x)), pa = pts(zA);   // same result as trying every (a, b) offset with a fresh set each time: the set is built once, and an offset already tried for this transform has the same hit count (best only moves on a strict gain)
      for (let k = 0; k < 8; k++) { const a = pa.map(([x, y]) => D[k](x, y)), tried = new Set(); for (const [bxp, byp] of b) for (const [axp, ayp] of a) { const dx = bxp - axp, dy = byp - ayp, key = dy * 8192 + dx; if (tried.has(key)) continue; tried.add(key); let n = 0; for (const [x, y] of a) if (set.has((y + dy) * 4096 + x + dx)) n++; const hit = n / Math.max(a.length, b.length); if (hit > best[1]) best = [nm[k], r2(hit)]; } }
      M.zoneShapeMatch = best; M.zoneShapeMatchFrac = best[1]; }
    M.zoneSymmetry = zsym; M.zoneSymBest = Object.entries(zsym).sort((a, b) => b[1] - a[1])[0];
    const mapSym = {}; for (const [k, f] of Object.entries(T)) { if ((k === 'transpose' || k === 'anti') && bw !== bh) { mapSym[k] = null; continue; } let n = 0, same = 0, sameSurf = 0, sameH = 0; for (const i of P) { const [x, y] = f(i % w, Math.floor(i / w)); if (x < 0 || y < 0 || x >= w || y >= h) continue; const j = idx(x, y); n++; if (play(j) && cells[j].t === cells[i].t && lvl(j) === lvl(i)) same++; if (play(j) && cells[j].surf === cells[i].surf) sameSurf++; if (play(j) && lvl(j) === lvl(i)) sameH++; } mapSym[k] = r2(same / n); mapSym[k + 'Surf'] = r2(sameSurf / n); mapSym[k + 'Height'] = r2(sameH / n); }
    M.mapSymmetry = mapSym; M.mapSymBest = Math.max(...Object.entries(mapSym).filter(([k, v]) => v != null && !/Surf|Height/.test(k)).map(([, v]) => v)); M.mapSymBestSurf = Math.max(...Object.entries(mapSym).filter(([k, v]) => v != null && /Surf$/.test(k)).map(([, v]) => v)); M.mapSymBestHeight = Math.max(...Object.entries(mapSym).filter(([k, v]) => v != null && /Height$/.test(k)).map(([, v]) => v));
    const [ax, ay] = zc(zA), [bx, by] = zc(zB), diag = Math.hypot(bw, bh); M.zoneCentroidDist = r2(Math.hypot(ax - bx, ay - by)); M.zoneDistFrac = r3(M.zoneCentroidDist / diag);
    M.zoneMinManhattan = Math.min(...zA.flatMap(a => zB.map(b => Math.abs(a % w - b % w) + Math.abs(Math.floor(a / w) - Math.floor(b / w))))); M.zoneBbox = [zA, zB].map(z => { const a = z.map(i => i % w), b = z.map(i => Math.floor(i / w)); return [Math.max(...a) - Math.min(...a) + 1, Math.max(...b) - Math.min(...b) + 1]; });
    M.zoneFill = [zA, zB].map((z, k) => r2(z.length / (M.zoneBbox[k][0] * M.zoneBbox[k][1]))); M.zoneDH = r2(Math.abs(mean(zA.map(i => cells[i].h9[4])) - mean(zB.map(i => cells[i].h9[4]))) / U);
    const rimD = z => Math.min(...z.map(i => Math.min(i % w - bx0, bx1 - i % w, Math.floor(i / w) - by0, by1 - Math.floor(i / w)))); M.zoneRimDist = [rimD(zA), rimD(zB)];
    M.zoneOnWalkable = [zA.filter(walk).length / zA.length, zB.filter(walk).length / zB.length].map(r2); M.zoneSurfaces = [new Set(zA.map(i => cells[i].surf)).size, new Set(zB.map(i => cells[i].surf)).size]; M.zoneFlat = [zA, zB].map(z => r2(z.filter(flat).length / z.length));
  }
  // --- macro structure: holes (enclosed non-walkable regions inside the playable bounding box: lakes, pits, rooms' walls) and width-1 passages
  { const inBox = (x, y) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1, hole = components(w, h, i => inBox(i % w, Math.floor(i / w)) && !walk(i) ? 1 : null); let inner = 0, innerCells = 0; for (const c of hole) { const touches = c.cells.some(i => { const x = i % w, y = Math.floor(i / w); return x === bx0 || x === bx1 || y === by0 || y === by1; }); if (!touches) { inner++; innerCells += c.cells.length; } } M.holes = inner; M.holeCells = innerCells; M.boundaryNotches = hole.length - inner;
    let n1 = 0, nw = 0; for (const i of P) { if (!walk(i)) continue; nw++; const x = i % w, y = Math.floor(i / w), wk = (a, b) => a >= 0 && b >= 0 && a < w && b < h && walk(idx(a, b)); if ((!wk(x - 1, y) && !wk(x + 1, y)) || (!wk(x, y - 1) && !wk(x, y + 1))) n1++; } M.width1Frac = r3(nw ? n1 / nw : 0); }
  // --- walking graph (strict core rule: up 3.0 / down 4.0 raw units per step)
  const adj = Array.from({ length: N }, () => []);
  for (const i of P) { if (!walk(i)) continue; const x = i % w, y = (i - x) / w; for (const [dx, dy, ia, ib] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const j = idx(nx, ny); if (!walk(j)) continue; const dh = cells[j].h9[ib] - cells[i].h9[ia]; if (dh <= UPL && -dh <= DNL) adj[i].push(j); } }
  const W2 = P.filter(walk); M.walkable = W2.length; M.walkFrac = r3(W2.length / P.length); M.blockedFrac = r3(1 - W2.length / P.length); M.openInBbox = r3(W2.length / (bw * bh));
  M.blockedObj = r3(P.filter(i => cells[i].obj != null || cells[i].pcls >= 1).length / P.length);   // the original's own object / pass-class cells (info)
  const bfs = (src, skip = -1) => { const d = new Int32Array(N).fill(-1), qu = [...src.filter(s => s !== skip)]; for (const s of qu) d[s] = 0; for (let k = 0; k < qu.length; k++) for (const n of adj[qu[k]]) if (d[n] < 0 && n !== skip) { d[n] = d[qu[k]] + 1; qu.push(n); } return d; };
  if (zA.length && zB.length) {
    const dA = bfs(zA), dB = bfs(zB), conn = zB.some(b => dA[b] >= 0), comps = components(w, h, i => walk(i) ? 1 : null); M.walkComponents = comps.length;
    M.connected = conn; M.deadCells = W2.filter(i => dA[i] < 0 && dB[i] < 0).length; M.unreachFromBoth = M.deadCells;
    // DIRECTED walkability (user bug 2026-12-07: a cliff units can jump DOWN but not climb UP): the graph above is directed (up 3.0, down 4.0), so "reachable from a zone" is not "can get back". back = cells with a walking path TO a zone (BFS over the reversed graph).
    { const radj = Array.from({ length: N }, () => []); for (const i of W2) for (const j of adj[i]) radj[j].push(i); const rb = (src) => { const d = new Uint8Array(N), qu = src.filter(s => walk(s)); for (const s of qu) d[s] = 1; for (let k = 0; k < qu.length; k++) for (const n of radj[qu[k]]) if (!d[n]) { d[n] = 1; qu.push(n); } return d; }, toA = rb(zA), toB = rb(zB);
      M.connectedBack = zB.some(b => walk(b) && toA[b]);   // B can reach A (conn = A can reach B)
      M.trapCells = W2.filter(i => (dA[i] >= 0 || dB[i] >= 0) && !toA[i] && !toB[i]).length;   // enterable from a zone, but no way back to either zone
      M.oneWayCells = W2.filter(i => (dA[i] >= 0 || dB[i] >= 0) && (!toA[i] || !toB[i]) && !(!toA[i] && !toB[i])).length;   // info: can get back to only one side
      M.directedOk = !!(conn && M.connectedBack && M.deadCells === 0 && M.trapCells === 0); }
    if (conn) {
      const path = Math.min(...zB.map(b => dA[b]).filter(v => v >= 0)); M.pathLen = path; M.pathDetour = r2(path / M.zoneMinManhattan); M.turnsToCross = r2(path / 4);
      const onSP = W2.filter(i => dA[i] >= 0 && dB[i] >= 0 && dA[i] + dB[i] <= path + 2);   // within 2 steps of a shortest A-B path M.corridorCells = onSP.length; M.corridorSet = new Set(onSP); M.corridorFrac = r3(onSP.length / W2.length);
      const front = new Array(path + 1).fill(0); for (const i of W2) if (dA[i] >= 0 && dA[i] <= path) front[dA[i]]++; const mid = front.slice(Math.ceil(path / 3), Math.max(Math.ceil(path / 3) + 1, Math.floor(2 * path / 3) + 1)); M.frontMid = Math.min(...mid); M.frontMean = r2(mean(front.slice(1)));
      // lanes: vertex-disjoint paths (max 6) by node splitting; choke cells: cells whose removal disconnects the zones
      const capm = new Map(), g = Array.from({ length: 2 * N + 2 }, () => []), S = 2 * N, Tt = 2 * N + 1, add = (u, v, c) => { g[u].push(v); g[v].push(u); capm.set(u * 1e6 + v, (capm.get(u * 1e6 + v) || 0) + c); if (!capm.has(v * 1e6 + u)) capm.set(v * 1e6 + u, 0); };
      for (const v of W2) { add(2 * v, 2 * v + 1, 1); for (const n of adj[v]) add(2 * v + 1, 2 * n, 1); } for (const a of zA) if (walk(a)) add(S, 2 * a, 1); for (const b of zB) if (walk(b)) add(2 * b + 1, Tt, 1);
      let flow = 0; for (let it = 0; it < 8; it++) { const prev = new Int32Array(2 * N + 2).fill(-1); prev[S] = S; const qu = [S]; for (let k = 0; k < qu.length && prev[Tt] < 0; k++) for (const v of g[qu[k]]) if (prev[v] < 0 && capm.get(qu[k] * 1e6 + v) > 0) { prev[v] = qu[k]; qu.push(v); } if (prev[Tt] < 0) break; for (let v = Tt; v !== S; v = prev[v]) { capm.set(prev[v] * 1e6 + v, capm.get(prev[v] * 1e6 + v) - 1); capm.set(v * 1e6 + prev[v], capm.get(v * 1e6 + prev[v]) + 1); } flow++; }
      M.lanes = flow; const zset = new Set([...zA, ...zB]); let chokes = 0; for (const v of onSP) { if (zset.has(v)) continue; const d2 = bfs(zA, v); if (!zB.some(b => d2[b] >= 0)) chokes++; } M.chokeCells = chokes;
      const reach = (d, k) => W2.filter(i => d[i] >= 0 && d[i] <= k).length; M.reach4 = [reach(dA, 4), reach(dB, 4)]; M.reachRatio = r2(Math.min(...M.reach4) / Math.max(...M.reach4)); M.reach4Frac = r2(mean(M.reach4) / W2.length);
      // dead-end ratio: walkable cells with exactly one walkable neighbour
      M.deadEnds = W2.filter(i => adj[i].length <= 1).length;
    }
  }
  // --- gimmick objects (originals): distance to zones, lane position, symmetry, spacing
  const objs = (L.objects || []).filter(o => o.onPlay); M.objects = {}; M.objTypes = {}; for (const o of objs) { M.objects[o.name] = (M.objects[o.name] || 0) + 1; if (tOf0(o) !== undefined) M.objTypes[o.name] = tOf0(o); }
  const DEC = SCENERY_TYPES, tOf = o => o.g ?? o.type, fn = objs.filter(o => !DEC.has(tOf(o))); M.objDecor = objs.length - fn.length; M.objFunctional = fn.length; M.objPerPlayable = r3(objs.length / P.length);
  if (zA.length && zB.length && objs.length) {
    const man = (o, z) => Math.min(...z.map(i => Math.abs(i % w - o.x) + Math.abs(Math.floor(i / w) - o.y)));
    if (fn.length) { const bal = fn.map(o => { const a = man(o, zA), b = man(o, zB); return Math.abs(a - b) / Math.max(1, a + b); }); M.fnBalance = r2(mean(bal)); M.fnMinZoneDist = Math.min(...fn.map(o => Math.min(man(o, zA), man(o, zB)))); M.fnMeanZoneDist = r2(mean(fn.map(o => Math.min(man(o, zA), man(o, zB)))));
      const rimOf = o => Math.min(o.x - bx0, bx1 - o.x, o.y - by0, by1 - o.y); M.fnRimDist = r2(mean(fn.map(rimOf))); if (M.corridorSet) M.fnOnCorridor = r2(fn.filter(o => M.corridorSet.has(idx(o.x, o.y))).length / fn.length); M.fnEdgeFrac = r2(fn.filter(o => rimOf(o) <= 1).length / fn.length); }
    const T2 = [(x, y) => [w - 1 - x, y], (x, y) => [x, h - 1 - y], (x, y) => [w - 1 - x, h - 1 - y], (x, y) => [y, x], (x, y) => [h - 1 - y, w - 1 - x]]; let best = 0;
    for (const f of T2) { const set = new Set(fn.map(o => `${o.name}@${o.x},${o.y}`)); const hit = fn.filter(o => { const [x, y] = f(o.x, o.y); return set.has(`${o.name}@${x},${y}`); }).length; best = Math.max(best, fn.length ? hit / fn.length : 0); } M.fnSymBest = r2(best);
    const dcs = objs.filter(o => DEC.has(tOf(o))).map(o => idx(o.x, o.y)); M.decorSpread = spread(dcs.filter(i => play(i)), 'decor');
  }
  // --- repetition
  const sigs = P.map(i => cells[i].sig), sc2 = new Map(); for (const s of sigs) sc2.set(s, (sc2.get(s) || 0) + 1); M.uniqueTileFrac = r3(sc2.size / P.length); M.topTileShare = r3(Math.max(...sc2.values()) / P.length);
  { const blocks = new Map(); let nb = 0; for (let y = 0; y + 1 < h; y++) for (let x = 0; x + 1 < w; x++) { const a = [idx(x, y), idx(x + 1, y), idx(x, y + 1), idx(x + 1, y + 1)]; if (!a.every(play)) continue; nb++; const k = a.map(i => cells[i].sig).join('|'); blocks.set(k, (blocks.get(k) || 0) + 1); } M.unique2x2Frac = r3(nb ? blocks.size / nb : 1); }
  M.sigs = [...sc2.keys()]; delete M.corridorSet;
  if (L.seam) { const ids = L.seam.ids, board = Array.from({ length: h }, (_, y) => ids.slice(y * w, y * w + w)), sm = seamMetrics(L.seam.sigOf, board, w, h, (x, y) => cells[y * w + x].play); M.hardFrac = sm.hardFrac; M.hardRunMax = sm.runMax; M.hardIslands = sm.islands; }   // hard ground seams (seams.js; needs the tile border colours)
  return M;
}

