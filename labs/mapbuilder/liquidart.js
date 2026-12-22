// Map Builder: lava / poison / water ART on tiles whose terrain id says plain ground (found 2026-12-07: a unit stood on a red "lava" cell of a generated volcano board, walkable and not sinking).
// ROM fact: 01_01 is the debug twin of 01_00 with the same mesh and materials but NO liquid terrain data, so every cell is terrain 27 (plain ground) while the animated
// lava layer (map01_00_00a_m1 / _m2) is still in the mesh. Taken as ground donors (the ground ban reads the terrain id, feature.js) those tiles put drawn lava on walkable cells.
// DESIGN CHOICE, NOT ROM: where an arena has no liquid cell at all but its mesh carries a liquid layer, the tile gets the liquid's terrain id, derived from the arena's own materials: a material that
// sits on liquid cells (terrain 1 / 2 / 7) in a data-bearing arena (>= 70 % of the playable tiles that use it, >= 3 tiles) is a liquid layer; the same material on tiles of an arena with no liquid cell marks them
// as that liquid. ROM arenas with liquid data are never changed (01_00 keeps its own 27-cells under the layer). The ground ban (feature.js) then keeps such tiles out of ordinary ground and out of stamps,
// and a tile that is placed on purpose is true lava (pass class 3) in the rules. Pure (node + browser); idempotent.
export const LIQUID_IDS = [1, 2, 7], SHARE_MIN = 0.7, TILES_MIN = 3;
const playable = t => t && !t.margin?.[0] && t.terrain[0] !== 26 && t.cls !== 'empty';
/** The donor (data-bearing) map that has the same tile hashes as `tm` at one constant offset for EVERY playable tile -> { by: Map('cx,cy' -> donor tile), dx, dy }, or null. */
export function twinOffset(tm, donors) {
  const mine = tm.meta.tiles.filter(playable);
  for (const dn of donors) {
    const by = new Map(dn.meta.tiles.map(t => [`${t.cx},${t.cy}`, t]));
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (mine.length >= 9 && mine.every(t => by.get(`${t.cx + dx},${t.cy + dy}`)?.hash === t.hash)) return { by, dx, dy };
  }
  return null;
}
/** tmaps: {mapId: {meta: {tiles}}} (family.buildCtx input). Returns the number of tiles retagged; sets t.liquidArt = terrain id and t.terrain[] on them. */
export function flagLiquidArt(tmaps) {
  const data = new Set(), use = new Map();   // use: mtl -> { n, liq: Map(id -> n) }
  for (const [m, tm] of Object.entries(tmaps)) if (tm.meta.tiles.some(t => LIQUID_IDS.includes(t.terrain[0]))) data.add(m);
  for (const m of data) for (const t of tmaps[m].meta.tiles) { if (!playable(t)) continue; for (const mt of new Set((t.mesh?.groups || []).map(g => g.mtl))) { const u = use.get(mt) || use.set(mt, { n: 0, liq: new Map() }).get(mt); u.n++; if (LIQUID_IDS.includes(t.terrain[0])) u.liq.set(t.terrain[0], (u.liq.get(t.terrain[0]) || 0) + 1); } }
  const art = new Map();   // mtl -> liquid terrain id
  for (const [mt, u] of use) { let best = 0, id = 0; for (const [k, n] of u.liq) if (n > best) { best = n; id = k; } if (id && best >= TILES_MIN && best / u.n >= SHARE_MIN) art.set(mt, id); }
  let n = 0; const twinned = new Set();
  // TWIN MAP (ROM fact, found 2026-12-12): 01_01 is 01_00's mesh shifted by one tile (origin -600 vs -700; all 144 tile hashes equal at offset (+1,+1)), so the donor's terrain at the shifted cell IS the terrain
  // that tile has in the ROM arena: 48 of its 144 tiles are lava there (terrain 27 here). The material heuristic below only found 31 of them (the lava floor is drawn by map01_00_05 / 05a / 01a_m2, shared with ground).
  for (const [m, tm] of Object.entries(tmaps)) {
    if (data.has(m)) continue;
    const off = twinOffset(tm, [...data].map(d => tmaps[d]));
    if (!off) continue;
    twinned.add(m);   // exact match: the material heuristic below is skipped for it (it would also retag the ground tiles that carry a lava strip, which are ground in the ROM too)
    for (const t of tm.meta.tiles) {
      if (!playable(t) || LIQUID_IDS.includes(t.terrain[0])) continue;
      const u = off.by.get(`${t.cx + off.dx},${t.cy + off.dy}`); if (!u || !LIQUID_IDS.includes(u.terrain[0])) continue;
      t.liquidArt = u.terrain[0]; t.terrain = t.terrain.map(v => (v === 26 ? v : u.terrain[0])); n++;
    }
  }
  for (const [m, tm] of Object.entries(tmaps)) {
    if (data.has(m) || twinned.has(m)) continue;
    for (const t of tm.meta.tiles) {
      if (!playable(t) || LIQUID_IDS.includes(t.terrain[0])) continue;
      const hit = (t.mesh?.groups || []).map(g => art.get(g.mtl)).find(Boolean); if (!hit) continue;
      t.liquidArt = hit; t.terrain = t.terrain.map(v => (v === 26 ? v : hit)); n++;
    }
  }
  return n;
}
