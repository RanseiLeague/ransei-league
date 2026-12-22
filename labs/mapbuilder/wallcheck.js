/** Lab check (browser): see-through gaps in a generated arena as the viewer draws it.
 *  Usage in the arena page console: `(await import('./wallcheck.js')).wallCheck(window.__arena())`.
 *  1) holes: a vertical ray from above through 5x5 points of every playable cell must hit something.
 *  2) sides: for every playable cell side that faces nothing playable, horizontal rays from outside at 5 points along the edge,
 *     from the arena floor up to the cell's top, must hit a front face (the wall) before the cell: a miss is a gap.
 *  Rays use the real materials (front faces only), so this is what the camera sees from outside. Design choice, not ROM. */
const STEP_REACH = 60;   // was 16: slanted cliff faces (tile 10_00) were reported as gaps although every ray hits them (measured 13..38 units)
const HOLE_PTS = [1, 3, 6, 12, 25, 40, 50, 60, 75, 88, 94, 97, 99];   // dense near the borders: thin slits sit there
export function wallCheck({ cur, authored: am, THREE_: THREE, play }) {
  const rc = new THREE.Raycaster(), root = cur.root; root.updateMatrixWorld(true);
  const hit = (o, d, far) => { rc.set(new THREE.Vector3(...o), new THREE.Vector3(...d)); rc.far = far; const h = rc.intersectObject(root, true); return h.length ? h[0] : null; };
  const X0 = -am.w * 50, Z0 = -am.h * 50, FLOOR = -80;
  // playable: the same rule as arena.js (margin / wall terrain / empty cells are not)
  const isPlay = (x, y) => x >= 0 && y >= 0 && x < am.w && y < am.h && play[y][x];
  const res = { holes: [], gaps: [], slivers: [], sides: 0, cells: 0 };
  for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) {
    if (!isPlay(x, y)) continue; res.cells++;
    const cx0 = X0 + x * 100, cz0 = Z0 + y * 100;
    for (const a of HOLE_PTS) for (const b of HOLE_PTS) if (!hit([cx0 + a, 3000, cz0 + b], [0, -1, 0], 6000)) res.holes.push(`${x},${y}@${a},${b}`);
    for (const [side, dx, dy] of [['N', 0, -1], ['S', 0, 1], ['W', -1, 0], ['E', 1, 0]]) {
      if (isPlay(x + dx, y + dy)) continue; res.sides++;
      let miss = 0, n = 0, sliver = 0;
      for (const t of [10, 30, 50, 70, 90]) {
        // point just inside the edge, then the cell's top there
        const px = side === 'W' ? cx0 + 6 : side === 'E' ? cx0 + 94 : cx0 + t, pz = side === 'N' ? cz0 + 6 : side === 'S' ? cz0 + 94 : cz0 + t;
        const top = hit([px, 3000, pz], [0, -1, 0], 6000); if (!top) continue; const topY = top.point.y;
        for (let yy = FLOOR + 3; yy < topY - 3; yy += 8) {
          // origin 30 outside the edge, looking in
          const ox = side === 'W' ? cx0 - 30 : side === 'E' ? cx0 + 130 : px, oz = side === 'N' ? cz0 - 30 : side === 'S' ? cz0 + 130 : pz;
          const d = side === 'W' ? [1, 0, 0] : side === 'E' ? [-1, 0, 0] : side === 'N' ? [0, 0, 1] : [0, 0, -1];
          n++; if (!hit([ox, yy, oz], d, 30 + 3)) { if (yy >= topY - 8) sliver++; else miss++; }   /* within 8 units of the cell top: a sliver where the wall top sits a few units under the ground rim, not a see-through gap */
   // must be hit before the edge itself (3 units of slack)
        }
      }
      if (miss) res.gaps.push(`${x},${y}${side} ${miss}/${n}`); if (sliver) res.slivers.push(`${x},${y}${side} ${sliver}`);
    }
  }
  // 3) interior steps: between two playable cells whose ground differs in height, a horizontal ray from the lower side at every height up to the higher ground must hit a face within 16 units; sampled 1.5 units either side of the border so slopes are not counted as cliffs (nothing may be seen through a cliff)
  res.stepGaps = []; res.steps = 0;
  for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) {
    if (!isPlay(x, y)) continue;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      if (!isPlay(x + dx, y + dy)) continue; let miss = 0, n = 0;
      for (const t of [10, 30, 50, 70, 90]) {
        const bx = X0 + (x + dx) * 100, bz = Z0 + (y + dy) * 100, px = dx ? bx : X0 + x * 100 + t, pz = dx ? Z0 + y * 100 + t : bz;   // border point
        const a = hit([px - dx * 1.5, 3000, pz - dy * 1.5], [0, -1, 0], 6000), b = hit([px + dx * 1.5, 3000, pz + dy * 1.5], [0, -1, 0], 6000); if (!a || !b) continue;
        const lo = Math.max(-78, Math.min(a.point.y, b.point.y)), hi = Math.max(a.point.y, b.point.y); if (hi - lo < 4) continue; const s = a.point.y < b.point.y ? 1 : -1;   // walk from the low side toward the high one
        for (let yy = lo + 2; yy < hi - 3; yy += 8) { n++; if (!hit([px - s * dx * 6, yy, pz - s * dy * 6], [s * dx, 0, s * dy], STEP_REACH)) miss++; }   // a sheared / curved cliff face can sit 40 units from the border: any face within STEP_REACH counts, nothing to see through
      }
      if (n) { res.steps++; if (miss) res.stepGaps.push(`${x},${y}${dx ? 'E' : 'S'} ${miss}/${n}`); }
    }
  }
  return res;
}

/** Probe of the built ground (the same rays the checks use): { steps, holeCells }.
 *  steps: borders between playable cells whose ground differs by 4+ units at 1.5 units either side: {cx, cy, side, ddx, ddy, hiY} = the HIGHER cell, the side facing the lower one, the direction out of it, the highest rim there.
 *  small: steps of minSmall..minStep units as 20-unit border segments {x0,z0,x1,z1,hi,lo,nx,nz} (nx,nz point toward the lower side): closed by a flat strip, not a wall (no little fences).
 *  holeCells: [cx, cy, lowestGroundY] of playable cells with a point where a ray from above hits nothing. Lab preview only. */
/** art of the ground hit (its material and the uv under the ray): a closing strip takes the colour of the higher ground instead of dark wall stone (design choice) */
const artOf = (hit, seg) => { const ud = hit?.object?.userData; if (ud?.mtl && hit.uv) { seg.mtl = ud.mtl; seg.shape = ud.shape; seg.u = hit.uv.x; seg.v = hit.uv.y; } return seg; };
export function probeBorders({ root, am, play, THREE_: THREE, minStep = 4, minSmall = 4 }) {
  const rc = new THREE.Raycaster(); root.updateMatrixWorld(true);
  const topHit = (x, z) => { rc.set(new THREE.Vector3(x, 3000, z), new THREE.Vector3(0, -1, 0)); rc.far = 6000; const h = rc.intersectObject(root, true); return h.length ? h[0] : null; }, top = (x, z) => { const h = topHit(x, z); return h ? h.point.y : null; };
  const X0 = -am.w * 50, Z0 = -am.h * 50, isPlay = (x, y) => x >= 0 && y >= 0 && x < am.w && y < am.h && play[y][x], out = { steps: [], holeCells: [], small: [] }, SIDE = { '1,0': 'E', '-1,0': 'W', '0,1': 'S', '0,-1': 'N' };
  for (let y = 0; y < am.h; y++) for (let x = 0; x < am.w; x++) {
    if (!isPlay(x, y)) continue; let hole = false, low = 1e9;
    for (const a of HOLE_PTS) for (const b of HOLE_PTS) { const h = top(X0 + x * 100 + a, Z0 + y * 100 + b); if (h === null) hole = true; else low = Math.min(low, h); }
    if (hole) out.holeCells.push([x, y, low > 1e8 ? -79 : low]);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      if (!isPlay(x + dx, y + dy)) continue; let hiA = -1e9, hiB = -1e9, n = 0;
      for (const t of [10, 30, 50, 70, 90]) { const bx = X0 + (x + dx) * 100, bz = Z0 + (y + dy) * 100, px = dx ? bx : X0 + x * 100 + t, pz = dx ? Z0 + y * 100 + t : bz, hA = topHit(px - dx * 1.5, pz - dy * 1.5), hB = topHit(px + dx * 1.5, pz + dy * 1.5), A = hA ? hA.point.y : null, B = hB ? hB.point.y : null; if (A === null && B === null) continue; if (A !== null && B !== null && Math.abs(A - B) < minStep) { if (Math.abs(A - B) >= minSmall) { const lowA = A < B; out.small.push(artOf(lowA ? hB : hA, dx ? { x0: bx, z0: pz - 10, x1: bx, z1: pz + 10, hi: Math.max(A, B), lo: Math.min(A, B), nx: lowA ? -1 : 1, nz: 0 } : { x0: px - 10, z0: bz, x1: px + 10, z1: bz, hi: Math.max(A, B), lo: Math.min(A, B), nx: 0, nz: lowA ? -1 : 1 })); } continue; } n++; if (B === null || (A !== null && A > B)) hiA = Math.max(hiA, A); else hiB = Math.max(hiB, B); }   // a surface next to nothing counts as the higher side
      if (hiA > -1e8) out.steps.push({ cx: x, cy: y, side: SIDE[`${dx},${dy}`], ddx: dx, ddy: dy, hiY: hiA });
      if (hiB > -1e8) out.steps.push({ cx: x + dx, cy: y + dy, side: SIDE[`${-dx},${-dy}`], ddx: -dx, ddy: -dy, hiY: hiB });
    }
  }
  return out;
}

/** Floor check (browser, lab preview): the map has a floor level (arena floor y = FLOOR) and NOTHING may lie below it, and no piece of geometry may float apart from the board.
 *  below: triangles with a vertex lower than FLOOR - 0.5 ({ part, all, lowest, mats }); comps: connected components of the whole mesh (vertices closer than 1 unit are one vertex);
 *  every component except the largest is floating: { tris, minY, maxY, bbox, mat }. Design choice, not ROM. */
export function floorCheck({ cur, THREE_: THREE, floor = -80 }) {
  const root = cur.root; root.updateMatrixWorld(true); const v = new THREE.Vector3(), key = (x, y, z) => `${Math.round(x)},${Math.round(y)},${Math.round(z)}`;
  const uf = new Map(), find = k => { let r = k; while (uf.get(r) !== r) r = uf.get(r); while (uf.get(k) !== r) { const n = uf.get(k); uf.set(k, r); k = n; } return r; }, uni = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) uf.set(ra, rb); };
  const tris = [], out = { below: { part: 0, all: 0, lowest: 0, mats: {} }, tris: 0 };
  root.traverse(o => { if (!o.isMesh || !o.geometry?.attributes?.position) return; const pos = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : pos.count, mat = (Array.isArray(o.material) ? o.material[0] : o.material)?.name || o.name || '?';
    for (let i = 0; i < n; i += 3) { const P = [0, 1, 2].map(q => { const j = ix ? ix.getX(i + q) : i + q; v.fromBufferAttribute(pos, j).applyMatrix4(o.matrixWorld); return [v.x, v.y, v.z]; }); tris.push({ P, mat }); } });
  out.tris = tris.length; for (const t of tris) { const ks = t.P.map(p => key(...p)); for (const k of ks) if (!uf.has(k)) uf.set(k, k); uni(ks[0], ks[1]); uni(ks[0], ks[2]); t.k = ks[0];
    const lo = Math.min(...t.P.map(p => p[1])), hi = Math.max(...t.P.map(p => p[1])); if (lo < floor - 0.5) { out.below.part++; out.below.lowest = Math.min(out.below.lowest, lo); out.below.mats[t.mat] = (out.below.mats[t.mat] || 0) + 1; if (hi < floor - 0.5) out.below.all++; } }
  // vertices within 1 unit of each other (rounding splits them): join the neighbours of every key
  for (const k of [...uf.keys()]) { const [x, y, z] = k.split(',').map(Number); for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1], [1, 1, 1], [1, -1, 0], [1, 0, -1], [0, 1, -1], [1, -1, -1], [1, 1, -1], [1, -1, 1], [-1, 1, 1]]) { const n = `${x + dx},${y + dy},${z + dz}`; if (uf.has(n)) uni(k, n); } }
  const comps = new Map(); for (const t of tris) { const r = find(t.k); let c = comps.get(r); if (!c) comps.set(r, c = { tris: 0, minY: 1e9, maxY: -1e9, bb: [1e9, 1e9, -1e9, -1e9], mat: t.mat }); c.tris++; for (const p of t.P) { c.minY = Math.min(c.minY, p[1]); c.maxY = Math.max(c.maxY, p[1]); c.bb = [Math.min(c.bb[0], p[0]), Math.min(c.bb[1], p[2]), Math.max(c.bb[2], p[0]), Math.max(c.bb[3], p[2])]; } }
  const all = [...comps.values()].sort((a, b) => b.tris - a.tris); out.comps = all.length; out.floating = all.slice(1).map(c => ({ tris: c.tris, minY: Math.round(c.minY), maxY: Math.round(c.maxY), bb: c.bb.map(Math.round), mat: c.mat })); out.mainTris = all[0]?.tris || 0;
  out.stray = out.floating.filter(c => c.minY > floor + 3 && c.tris < 40);   // small loose pieces that neither reach the floor (walls do) nor are a ground top: the 'junk hanging in the sky' kind (heuristic; ground tiles seen from above are separate components too, so this is an upper bound)
  return out;
}

/** One-line regression summary for a map in the arena page: `await (await import('./wallcheck.js')).quickCheck(window.__arena())`.
 *  below = vertices lower than the wall bottom (FLOOR, -80): pieces hanging under the stage (user bug 2026-12-04, 37_300), must be 0; plus holes / exterior gaps / step gaps (see wallCheck). */
export function quickCheck(A, floor = -80) {
  const root = A.cur.root, THREE = A.THREE_, v = new THREE.Vector3(); root.updateMatrixWorld(true); let low = 1e9, below = 0;
  root.traverse(o => { if (!o.isMesh) return; const p = o.geometry.attributes.position, idx = o.geometry.index, c = idx ? idx.count : p.count; for (let i = 0; i < c; i++) { v.fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(o.matrixWorld); low = Math.min(low, v.y); if (v.y < floor - 0.5) below++; } });
  const w = wallCheck({ cur: A.cur, authored: A.authored, THREE_: THREE, play: A.play });
  return { low: Math.round(low), below, holes: w.holes.length, gaps: w.gaps.length, slivers: w.slivers.length, stepGaps: w.stepGaps.length };
}


/** Wall corners that need a 2-unit sliver (arena.js): every pair of walls of ONE cell on perpendicular sides (the cell's outside corner). `picks` = Map of `${x},${y}${side}` -> { off, ... } for the perimeter walls and the step walls.
 *  Returns [{ p, x, y, a1, b1, key }]: wall `p` (side a1) must be extended 2 units toward side b1 so it reaches the corner point of the other wall. Pure (no THREE): tested in core/test/mapbuilder_wallcorner.test.ts. */
export function wallCornerPairs(picks) {
  const out = [];
  for (const [key, p] of picks) { const x = +key.split(',')[0], y = parseInt(key.split(',')[1]), a1 = key.slice(-1);
    for (const b1 of (a1 === 'N' || a1 === 'S' ? ['W', 'E'] : ['N', 'S'])) if (picks.get(`${x},${y}${b1}`)) out.push({ p, x, y, a1, b1, key }); }
  return out;
}
/** Fraction of the bounding box (x0..x1, y0..y1) that the projected triangles really cover, sampled on a 48 x 48 grid (the summed triangle AREA alone misses a notch where triangles overlap elsewhere): a wall piece must be a full rectangular face, else the clear colour shows through its holes (user bug 2026-12-05: slanted / notched pieces of the enlarged catalogue). */
export const COVER_MIN = 0.995;
export function rectCoverage(tm, tris, ax, x0, x1, y0, y1, n = 48) {
  const T = tris.map(({ i }) => [0, 1, 2].map(q => [tm.pos[(i + q) * 3 + ax], tm.pos[(i + q) * 3 + 1]])); let hit = 0;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const px = x0 + (a + 0.5) / n * (x1 - x0), py = y0 + (b + 0.5) / n * (y1 - y0); if (T.some(([p, q, r]) => { const d = (u, v, w) => (u[0] - w[0]) * (v[1] - w[1]) - (v[0] - w[0]) * (u[1] - w[1]), pt = [px, py], d1 = d(pt, p, q), d2 = d(pt, q, r), d3 = d(pt, r, p); return !((d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6) && (d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6)); })) hit++; }
  return hit / (n * n);
}

/** Floating-piece check (lab preview, design choice; user report 2026-12-21, the pale-yellow rail of the electric floor): every connected piece of the built mesh except the main body (floorCheck's components) whose lowest point is more than `lift` (20) units
 *  above the ground of its own cell, i.e. a mesh hanging in the air that touches no wall and no ground. Reports { tile, cell, mat, tris, minY, maxY, bb, floorY } per piece, `tile` = the board's tile id there (am.tiles[y][x]).
 *  groundAt(cx, cy) -> y of the cell's ground (browser: a ray down the cell centre; node harness: the tile's top height). Pure apart from floorCheck's THREE_ use. */
export function floatCheck({ cur, THREE_: THREE, am, groundAt, lift = 20, floor = -80 }) {
  const fc = floorCheck({ cur, THREE_: THREE, floor }), X0 = -am.w * 50, Z0 = -am.h * 50, out = [];
  for (const c of fc.floating) {   // a piece can span several cells (a rail chain along a row): it is judged against the LOWEST ground under its footprint (it would be resting on the higher ground, if it did, and then it is connected, not a separate piece)
    let low = null;
    for (let cy = Math.floor((c.bb[1] + 1 - Z0) / 100); cy <= Math.floor((c.bb[3] - 1 - Z0) / 100); cy++) for (let cx = Math.floor((c.bb[0] + 1 - X0) / 100); cx <= Math.floor((c.bb[2] - 1 - X0) / 100); cx++) { if (cx < 0 || cy < 0 || cx >= am.w || cy >= am.h) continue; const y = groundAt(cx, cy); if (y !== null && y !== undefined && (!low || y < low.y)) low = { y, cx, cy }; }
    if (low && c.minY > low.y + lift) out.push({ tile: am.tiles?.[low.cy]?.[low.cx], cell: [low.cx, low.cy], mat: c.mat, tris: c.tris, minY: c.minY, maxY: c.maxY, bb: c.bb, floorY: Math.round(low.y) });
  }
  return out;
}
