// Generated-map OBJECTS, step 2: mechanic objects (design choice for WHERE; the behaviour is ROM: K; user plan 2026-12-05).
// Placed after the tile solve and BEFORE the decor props (their cells go into the props' `reserved` set). Deterministic from the seed.
//   placeMechanics({ W, H, cells, zones, reserved, seed, themes }, rules) -> { objects: [GimmickPlacement + kind], cells: Set of cell indices used, report }
// Shared invariants (same measure as objects.js): never within ZONE_GAP of a start zone, never on a reserved / feature / prop cell, flat walkable ground only,
// mirror balance of the (distance A - distance B) sum <= BALANCE, objects keep MECH_GAP cells apart. A non-blocking object must still not sit on a choke:
// the cell is tested as if blocked and the zones' connection / dead cells / reach ratio / path may not worsen (objects.js stats).
import { mulberry } from './gen.js';
import { BLOCK, WATER } from './measure.js';
import { walkGraph, stats, REACH_SLACK, PATH_SLACK, BALANCE, ZONE_GAP, BAD_GROUND } from './objects.js';
export const MECH_GAP = 3;
/** Hot Spring (type 28, prop OBJ091): a walkable floor decal that heals 30 % and cures once, then is dry 2+rand(4) turns (ROM). Count per board: 1 on <= 9x9, 2 on 10..12, 3 on >= 13 (user plan). */
export const HOT_SPRING = { type: 28, kind: 'hot-spring', themes: ['gym-volcano', '37', '33', '32', '38', '35'], count: (W, H) => { const s = Math.min(W, H); return s <= 9 ? 1 : s <= 12 ? 2 : 3; } };
/** Fire pillar, gimmick 25 (types 25 = flame A; 26 = burnt B is what a burnt A becomes): pass class 2, a super-effective hit burns it away. Placed as groups of 3 in a straight line (design choice, original Volcano 01_00 has 11 A + 6 B in clusters); 1 group on boards <= 12, 2 on >= 13 (2..6 pillars). All start as flame A: the whole group is tested as a BLOCKED set (strictest case; burnt pillars only free cells). */
export const PILLAR = { type: 25, kind: 'gimmick-25', themes: ['gym-volcano', '33', 'gym-dark'], size: 3, groups: (W, H) => Math.min(W, H) <= 12 ? 1 : 2 };
/** Cracking ice, gimmick 51 (type 51, OBJ floor decal): walkable, cracks when stepped on and breaks to WATER for 2+rand(5) turns, then re-forms (ROM). Frostland only (original: 05_00 / 05_01). Clusters of 2..4 touching cells, 1 cluster on boards <= 9, 2 on 10..12, 3 on >= 13 (design choice). Each cluster is tested as a BLOCKED set (broken ice = water), so a ground route around always exists. */
export const GIMMICK_51 = { type: 51, kind: 'gimmick-51', themes: ['37'], clusters: (W, H) => { const s = Math.min(W, H); return s <= 9 ? 1 : s <= 12 ? 2 : 3; } };
/** Ice ferry, gimmick 54 (type 54, mode 2): a ferry floe that drifts along its record-point path of 5..7 WATER cells (ROM: 05_00 has 5 and 6 points, 37_01 has 7) between two ground banks. The lane is a simple path of water cells with a walkable ground cell beyond each end; the placement carries `cells` = the lane (the first cell is the floe's start). 1 per Frostland board >= 11 that has a lane (design choice). It does not change the walk graph (water stays blocked, the floe only adds a crossing). */
export const DRIFT_ICE = { type: 54, kind: 'gimmick-54', themes: ['37', '32'], minSize: 11, len: [5, 7] };
/** Warp pairs (types 79 Blue / 80 Orange, prop OBJ047 variant = param[0] 0 / 1; Green 81 stays skipped; design choice, user 2026-12-05; ROM: a warp's destination is the first OTHER instance of the SAME type, arrival on a free neighbour cell of the destination within height +-3).
 *  A pair = two warps of one type = one colour; only two types are in the pool, so a board gets 1 pair (<= 9x9) or 1..2 (seeded, both colours), never two pairs of one type (the ROM would chain them). Ends: reachable flat ground, >= 2 enterable neighbours each, Chebyshev >= 4 apart, walking distance >= 5 apart, MECH_GAP from other mechanics, outside the zone gap, pair mirror-balanced.
 *  Connectivity rule (chosen): the route / reach scoring (measure.js) counts WARP-FREE walking only (a warp is a bonus shortcut, never needed); at placement the warp-aware graph (end -> every enterable neighbour of the other end, cost 1, both ways) must also keep the same invariants: no dead cells, reach ratio within REACH_SLACK, zone-to-zone path not shorter than 60 % of the warp-free path (a mirror-balanced shortcut is fair for both sides, but must not make the route trivial). */
export const WARP = { types: [{ type: 79, param: 0, label: 'blue warp' }, { type: 80, param: 1, label: 'orange warp' }], kind: 'warp', pairs: (W, H, rnd) => Math.min(W, H) <= 9 ? 1 : 1 + (rnd() < 0.5 ? 1 : 0), minCheb: 4, minWalk: 5, minPathFrac: 0.6 };
const shuffle = (a, rnd) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const flat = c => c.h9.every(v => Math.abs(v - c.h9[0]) <= 1.01);

export function placeMechanics({ W, H, cells, zones, reserved = new Set(), seed = 1, themes = [] }) {
  const N = W * H, rnd = mulberry(seed * 4409 + 17), g = walkGraph(W, H, cells), report = { placed: {}, rejected: { ground: 0, invariant: 0, balance: 0, spacing: 0 } };
  const objects = [], used = new Set(), taken = [], gset = new Set();
  const near = new Set(); for (const z of zones) for (const i of z) { const x = i % W, y = (i - x) / W; for (let dy = -ZONE_GAP; dy <= ZONE_GAP; dy++) for (let dx = -ZONE_GAP; dx <= ZONE_GAP; dx++) near.add((y + dy) * W + x + dx); }
  const dz = [0, 1].map(k => { const d = new Int32Array(N).fill(1e6), q = [...zones[k]]; for (const i of q) d[i] = 0; for (let a = 0; a < q.length; a++) { const x = q[a] % W, y = (q[a] - x) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (d[j] > d[q[a]] + 1) { d[j] = d[q[a]] + 1; q.push(j); } } } return d; });
  const base = stats(g, N, zones, new Set()); let bal = 0;
  const ground = i => { const c = cells[i], x = i % W, y = (i - x) / W; return c.play && !c.prop && !BLOCK.has(c.t) && !BAD_GROUND.has(c.t) && flat(c) && !reserved.has(i) && !near.has(i) && x >= 1 && y >= 1 && x <= W - 2 && y <= H - 2; };
  const cand = Array.from({ length: N }, (_, i) => i).filter(ground);
  const spaced = i => taken.every(j => Math.max(Math.abs(j % W - i % W), Math.abs(Math.floor(j / W) - Math.floor(i / W))) >= MECH_GAP);
  const asBlocked = i => { const s = stats(g, N, zones, new Set([i])); return s.connected && s.dead <= base.dead && s.ratio >= Math.min(base.ratio, 1) - REACH_SLACK && s.path <= base.path + PATH_SLACK; };

  // ---- Fire pillars, gimmick 25 (groups of 3 in a line; the large objects first, the small Hot Springs fill what is left) ----
  if (themes.some(t => PILLAR.themes.includes(t))) {
    const want = PILLAR.groups(W, H); let got = 0, tries = 0;
    for (const i of shuffle(cand, rnd)) { if (got >= want || tries > 400) break; tries++;
      const h0 = rnd() < 0.5, grp = [h0, !h0].map(horiz => [0, 1, 2].map(k => horiz ? i + k : i + k * W).filter((c, k) => (horiz ? i % W + k <= W - 2 : Math.floor(i / W) + k <= H - 2) && ground(c))).find(a => a.length === 3);
      if (!grp) continue;
      if (grp.some(c => taken.some(j => Math.max(Math.abs(j % W - c % W), Math.abs(Math.floor(j / W) - Math.floor(c / W))) < MECH_GAP))) { report.rejected.spacing++; continue; }
      const d = grp.reduce((a, c) => a + dz[0][c] - dz[1][c], 0); if (Math.abs(bal + d) > BALANCE) { report.rejected.balance++; continue; }
      const all = new Set([...gset, ...grp]), s2 = stats(g, N, zones, all);
      if (!s2.connected || s2.dead > base.dead || s2.ratio < Math.min(base.ratio, 1) - REACH_SLACK || s2.path > base.path + PATH_SLACK) { report.rejected.invariant++; continue; }
      for (const c of grp) { gset.add(c); taken.push(c); used.add(c); objects.push({ type: PILLAR.type, x: c % W, y: Math.floor(c / W), facing: -1, mode: 0, cells: [], params: [], kind: PILLAR.kind }); }
      bal += d; got++; }
    report.placed[PILLAR.kind] = got * PILLAR.size; }
  // ---- Ice ferry, gimmick 54 (a ferry on a 5..7 water lane between two banks) ----
  if (themes.some(t => DRIFT_ICE.themes.includes(t)) && Math.min(W, H) >= DRIFT_ICE.minSize) {
    const wat = i => cells[i].play && cells[i].t === WATER && !reserved.has(i) && !near.has(i) && !cells[i].prop, bank = (i, lane) => !lane.includes(i) && ground(i), nb = c => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [c % W + dx, Math.floor(c / W) + dy]).filter(([x, y]) => x >= 0 && y >= 0 && x < W && y < H).map(([x, y]) => y * W + x);
    const starts = shuffle(Array.from({ length: N }, (_, i) => i).filter(wat), rnd); let lane = null, bad = 0;
    for (const s0 of starts) { if (lane || bad > 600) break; bad++;
      const len = DRIFT_ICE.len[0] + Math.floor(rnd() * (DRIFT_ICE.len[1] - DRIFT_ICE.len[0] + 1)), path = [s0];
      while (path.length < len) { const last = path[path.length - 1], prev = path[path.length - 2], dir = prev === undefined ? null : last - prev, opts = nb(last).filter(n => wat(n) && !path.includes(n)), straight = opts.filter(n => n - last === dir); const pick = straight.length && rnd() < 0.8 ? straight : opts; if (!pick.length) break; path.push(pick[Math.floor(rnd() * pick.length)]); }
      if (path.length < DRIFT_ICE.len[0]) continue;
      if (!nb(path[0]).some(n => bank(n, path)) || !nb(path[path.length - 1]).some(n => bank(n, path))) { report.rejected.ground++; continue; }
      if (path.some(c => taken.some(j => Math.max(Math.abs(j % W - c % W), Math.abs(Math.floor(j / W) - Math.floor(c / W))) < MECH_GAP - 1))) { report.rejected.spacing++; continue; }
      const mid = path[path.length >> 1], d = dz[0][mid] - dz[1][mid]; if (Math.abs(bal + d) > BALANCE) { report.rejected.balance++; continue; }
      lane = path; bal += d; }
    if (lane) { for (const c of lane) { taken.push(c); used.add(c); } objects.push({ type: DRIFT_ICE.type, x: lane[0] % W, y: Math.floor(lane[0] / W), facing: -1, mode: 2, cells: lane.map(c => ({ x: c % W, y: Math.floor(c / W) })), params: [], kind: DRIFT_ICE.kind }); }
    report.placed[DRIFT_ICE.kind] = lane ? 1 : 0; }
  // ---- Cracking ice, gimmick 51 (clusters of 2..4, blocked-set check: broken ice is water) ----
  if (themes.some(t => GIMMICK_51.themes.includes(t))) {
    const want = GIMMICK_51.clusters(W, H); let got = 0, tries = 0, cells2 = 0;
    for (const i of shuffle(cand, rnd)) { if (got >= want || tries > 400) break; tries++;
      const size = 2 + Math.floor(rnd() * 3), grp = [i];
      while (grp.length < size) { const opts = shuffle(grp.flatMap(c => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => c + dx + dy * W).filter(n => n >= 0 && n < N && Math.abs(n % W - c % W) <= 1 && !grp.includes(n) && ground(n))), rnd); if (!opts.length) break; grp.push(opts[0]); }
      if (grp.length < 2) continue;
      if (grp.some(c => taken.some(j => Math.max(Math.abs(j % W - c % W), Math.abs(Math.floor(j / W) - Math.floor(c / W))) < MECH_GAP))) { report.rejected.spacing++; continue; }
      const d = grp.reduce((a, c) => a + dz[0][c] - dz[1][c], 0); if (Math.abs(bal + d) > BALANCE) { report.rejected.balance++; continue; }
      const s2 = stats(g, N, zones, new Set([...gset, ...grp]));
      if (!s2.connected || s2.dead > base.dead || s2.ratio < Math.min(base.ratio, 1) - REACH_SLACK || s2.path > base.path + PATH_SLACK) { report.rejected.invariant++; continue; }
      for (const c of grp) { gset.add(c); taken.push(c); used.add(c); cells2++; objects.push({ type: GIMMICK_51.type, x: c % W, y: Math.floor(c / W), facing: -1, mode: 0, cells: [], params: [], kind: GIMMICK_51.kind }); }
      bal += d; got++; }
    report.placed[GIMMICK_51.kind] = cells2; }
  // ---- Hot Spring ----
  if (themes.some(t => HOT_SPRING.themes.includes(t))) {
    const n = HOT_SPRING.count(W, H); let got = 0;
    for (const i of shuffle(cand, rnd)) { if (got >= n) break;
      if (!spaced(i)) { report.rejected.spacing++; continue; }
      const d = dz[0][i] - dz[1][i]; if (Math.abs(bal + d) > BALANCE) { report.rejected.balance++; continue; }
      if (!asBlocked(i)) { report.rejected.invariant++; continue; }
      bal += d; taken.push(i); used.add(i); got++; objects.push({ type: HOT_SPRING.type, x: i % W, y: Math.floor(i / W), facing: -1, mode: 0, cells: [], params: [], kind: HOT_SPRING.kind }); }
    report.placed[HOT_SPRING.kind] = got; }
  // ---- Warp pairs (last: they fit around everything else) ----
  { const nbrs = i => { const x = i % W, y = (i - x) / W, r = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx, c = cells[j]; if (c.play && !c.prop && !BLOCK.has(c.t) && !BAD_GROUND.has(c.t) && !reserved.has(j) && !gset.has(j) && Math.abs(c.h9[4] - cells[i].h9[4]) <= 3) r.push(j); } return r; };
    const dA0 = (() => { const d = new Int32Array(N).fill(-1), q = [...zones[0], ...zones[1]]; for (const i of q) d[i] = 0; for (let k = 0; k < q.length; k++) for (const n of g.adj[q[k]]) if (d[n] < 0) { d[n] = d[q[k]] + 1; q.push(n); } return d; })();
    const walkFrom = a => { const d = new Int32Array(N).fill(-1), q = [a]; d[a] = 0; for (let k = 0; k < q.length; k++) for (const n of g.adj[q[k]]) if (d[n] < 0) { d[n] = d[q[k]] + 1; q.push(n); } return d; };
    const pc = WARP.pairs(W, H, rnd), first = rnd() < 0.5 ? 0 : 1, wcand = cand.filter(i => dA0[i] >= 0 && !gset.has(i) && spaced(i) && nbrs(i).length >= 2);
    const wadj = extra => ({ walk: g.walk, adj: g.adj.map((a, i) => extra.has(i) ? a.concat(extra.get(i)) : a) });
    let placed = 0; const extra = new Map(), ends = [];
    for (let k = 0; k < pc; k++) { const T = WARP.types[(first + k) % 2]; let done = false, tries = 0;
      for (const a of shuffle(wcand, rnd)) { if (done || tries > 300) break; tries++;
        if (ends.some(e => Math.max(Math.abs(e % W - a % W), Math.abs(Math.floor(e / W) - Math.floor(a / W))) < MECH_GAP)) { report.rejected.spacing++; continue; }
        const da = walkFrom(a);
        for (const b of shuffle(wcand, rnd).slice(0, 80)) { if (b === a) continue;
          if (Math.max(Math.abs(a % W - b % W), Math.abs(Math.floor(a / W) - Math.floor(b / W))) < WARP.minCheb || (da[b] >= 0 && da[b] < WARP.minWalk)) continue;
          if (ends.some(e => Math.max(Math.abs(e % W - b % W), Math.abs(Math.floor(e / W) - Math.floor(b / W))) < MECH_GAP)) continue;
          const d = dz[0][a] - dz[1][a] + dz[0][b] - dz[1][b]; if (Math.abs(bal + d) > BALANCE) { report.rejected.balance++; continue; }
          const ex = new Map(extra); ex.set(a, (ex.get(a) || []).concat(nbrs(b))); ex.set(b, (ex.get(b) || []).concat(nbrs(a)));
          const s2 = stats(wadj(ex), N, zones, gset);
          if (!s2.connected || s2.dead > base.dead || s2.ratio < Math.min(base.ratio, 1) - REACH_SLACK || s2.path < Math.ceil(base.path * WARP.minPathFrac)) { report.rejected.invariant++; continue; }
          for (const c of [a, b]) { taken.push(c); ends.push(c); used.add(c); for (const n of nbrs(c)) used.add(n); objects.push({ type: T.type, x: c % W, y: Math.floor(c / W), facing: -1, mode: 0, cells: [], params: [T.param], kind: WARP.kind }); }
          extra.clear(); for (const [kk, v] of ex) extra.set(kk, v); bal += d; placed++; done = true; break; } } }
    report.placed[WARP.kind] = placed; }
  objects.sort((a, b) => a.y - b.y || a.x - b.x);
  return { objects, cells: used, report };
}
