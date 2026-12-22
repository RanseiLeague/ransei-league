// WORLD ROADS, BUNDLE LAYOUT (design choice, not ROM; user decisions 2026-12-17: "render the paths next to each other" and "things get messy around crossovers, think harder").
// PURE (no DOM). Legs of a run follow the same painted trunks, so they are laid out like the lines of a metro map: each stretch where two or more legs run together is a BUNDLE, the legs of a bundle run in parallel LANES.
//  1. FIND the bundles from the geometry (nothing hand-listed): per pair of legs, the samples within TOL px that run parallel; flicker closed (GAP), grazes dropped (MIN_RUN). A run of samples with one set of legs = one bundle stretch.
//  2. ORDER the lanes of a bundle by where its legs GO: each leg's lateral side at probe points beyond both ends of the bundle (along its own path). The one that turns left at the split is the left lane, a leg that goes straight on is in the middle,
//     a leg that ends there too. So a leg that goes straight through a junction keeps its lane on both sides, and where two orders cannot both be met the lanes cross ONCE, at the junction, inside the RAMP.
//  3. PLACE the lanes: centre = the mean of the legs' own traces (two traces 3 px apart become one centre), lane = centre + (rank - (n-1)/2) * LANE_PITCH along the bundle's normal.
//  4. RAMP: the lane displacement changes over RAMP px where the lane count changes, always on the side with FEWER legs (room there), so lanes inside a bundle never move closer than the pitch. A leg that leaves fades to its own trace beyond the split.
//  5. TOWNS: a leg's two end points are exact (the town); the displacement fades to 0 over END_R px before them, so every lane has its own exit (the town icon covers the rest).
//  6. TANGLES (user decision 2026-12-17 'yes, add the junction marker'): where the laid-out lanes still braid (two or more lane crossings of different legs close together, away from towns) the legs meet in a JUNCTION MARKER: the legs are cut at the marker and the pieces
//     fan in and out of it exactly like roads at a town (steps 1-5 on the pieces), so there is one shared centre point and no weaving. Found by geometry on the layout output; nothing hand-listed.
// Legs that share nothing come back unchanged. Deterministic: no random, no time, no hash order.
/** Lane pitch in picture px: world cell = 2 px (WORLD_CELL), so 6 px = 3 cells = a line with a dark outline cell on each side: neighbouring lines never touch. */
export const LANE_PITCH = 6;
export const LANE_STEP = 3;       // resampling step along a leg, picture px
export const LANE_TOL = 9;        // two legs share a stretch where their samples are this close (1.5 lane pitches: a trace that close would collide with a lane) ...
export const LANE_PARALLEL = 0.8; // ... and their directions agree (|cos| >= this; a plain crossing is not a shared stretch)
export const LANE_MIN_RUN = 12;   // a shared stretch shorter than this (picture px) is a graze or a crossing, not a bundle
export const LANE_GAP = 6;        // a gap in a shared stretch shorter than this is closed
export const LANE_CORNER = 21;    // a gap up to this long (picture px) where two legs stay close but are not parallel (both turn at the same corner) does not end the shared stretch
export const LANE_RAMP = 15;      // length over which the lane displacement changes where the lane count changes, picture px
export const LANE_ROUND = 3;      // the centre line is rounded over +-(half bundle width + 3 px) * this at bends (an inner lane needs a turning radius of at least its offset)
export const LANE_ROUND_MAX = 8;  // largest half window (samples) of that rounding
export const LANE_END = 12;       // the displacement fades to 0 over this length before a leg's end (its town), picture px
export const LANE_LOOK = 150;     // how far beyond a bundle's ends two legs are followed to see on which side they part, picture px
export const TANGLE_R = 36;       // crossings of lanes of different legs closer than this belong to one tangle (picture px)
export const TANGLE_MIN = 2;      // a tangle has at least this many crossings (ONE crossing is the ordinary lane swap at a junction and is allowed)
export const TANGLE_TOWN = 24;    // crossings this close to a town are the town's fan-in, not a tangle
export const MARKER_SKIP = 2;     // samples of a leg's own trace dropped on each side of a cut (the stub to the marker replaces them)
export const MATE_ARC = 18;       // see laneCrossings: how far from a crossing the two legs are looked at
export const MARKER_FAN = 14;     // crossings this close to a marker are its own fan-in
export const MARKER_MERGE = 40;   // a tangle found this close to an existing marker moves that marker instead of adding another
export const MARKER_REACH = 9;    // a leg whose lane passes this close to a marker's centre is one of its legs (it would run under the dot)
export const MARKER_PASSES = 4;   // markers are added in at most this many rounds (a round: lay out, find tangles, cut at the new markers)
export const LANE_SEP = 14;       // two legs have parted when they are this far apart, picture px

/** pts resampled every `step` px along the polyline (first and last point kept exactly). */
export function resample(pts, step = LANE_STEP) {
  const out = [[...pts[0]]]; let carry = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], len = Math.hypot(bx - ax, by - ay); if (!len) continue;
    let d = step - carry; for (; d < len; d += step) out.push([ax + (bx - ax) * d / len, ay + (by - ay) * d / len]); carry = len - (d - step);
  }
  const l = pts[pts.length - 1], e = out[out.length - 1]; if (Math.hypot(l[0] - e[0], l[1] - e[1]) > 0.01) out.push([...l]); else out[out.length - 1] = [...l];
  return out;
}
const tangents = d => d.map((_, k) => { const a = d[Math.max(0, k - 2)], b = d[Math.min(d.length - 1, k + 2)], x = b[0] - a[0], y = b[1] - a[1], n = Math.hypot(x, y) || 1; return [x / n, y / n]; });
const smooth01 = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const nearestIdx = (d, p) => { let best = 0, bd = Infinity; for (let m = 0; m < d.length; m++) { const q = (d[m][0] - p[0]) ** 2 + (d[m][1] - p[1]) ** 2; if (q < bd) { bd = q; best = m; } } return [best, Math.sqrt(bd)]; };
/** The point `dist` px along d from sample idx in direction sgn (+1 / -1), clamped to the end of the leg. */
function walk(d, idx, sgn, dist) {
  let acc = 0, k = idx;
  while (k + sgn >= 0 && k + sgn < d.length) { const s = Math.hypot(d[k + sgn][0] - d[k][0], d[k + sgn][1] - d[k][1]); if (acc + s >= dist) { const f = (dist - acc) / (s || 1); return [d[k][0] + (d[k + sgn][0] - d[k][0]) * f, d[k][1] + (d[k + sgn][1] - d[k][1]) * f]; } acc += s; k += sgn; }
  return d[k];
}

/** Boolean per sample of leg i: "a sample of leg j is within tol and runs parallel", cleaned (gaps < gap closed, runs < minRun dropped). Lengths in samples. */
function sharedWith(di, ti, dj, tj, tol, gapN, minN, cornerN) {
  const near = [], b = di.map((p, k) => { const [m, dist] = nearestIdx(dj, p); near.push(dist <= tol * 1.3); return dist <= tol && Math.abs(tj[m][0] * ti[k][0] + tj[m][1] * ti[k][1]) >= LANE_PARALLEL; });
  const runs = []; for (let k = 0; k < b.length;) { let e = k; while (e < b.length && b[e] === b[k]) e++; runs.push([k, e, b[k]]); k = e; }
  // a gap between two shared runs is closed when it is short, or longer (a CORNER, both legs turn at the same place, where the parallel test fails over the turn) when the legs stay close all through it
  runs.forEach((r, ri) => { if (!r[2] && ri > 0 && ri < runs.length - 1) { const n = r[1] - r[0]; let all = true; for (let k = r[0]; k < r[1]; k++) if (!near[k]) all = false; if (n < gapN || (n <= cornerN && all)) r[2] = true; } });
  const out = new Array(b.length).fill(false); let ri = 0;
  while (ri < runs.length) { let e = ri; while (e < runs.length && runs[e][2] === runs[ri][2]) e++; if (runs[ri][2] && runs[e - 1][1] - runs[ri][0] >= minN) for (let k = runs[ri][0]; k < runs[e - 1][1]; k++) out[k] = true; ri = e; }
  return out;
}

/** The bundle layout WITHOUT junction markers (see layoutLegs below for the public one).
 *  legs = [{ id, pts }] (id: stable, unique, e.g. the leg's index in the route); towns = [[x, y]] (kept for the call signature: a leg's own end points are its towns).
 *  Returns { pts: [pts per leg, same order], lanes: [per leg: the largest lane count it meets], stretches: n legs with a shared stretch, bundles: [{ legs: [ids in lane order, right to left], from: [x, y], to: [x, y] }] }. */
export function layoutBundles(legs, towns, o = {}) {
  const pitch = o.pitch ?? LANE_PITCH, tol = o.tol ?? LANE_TOL, step = o.step ?? LANE_STEP, ramp = o.ramp ?? LANE_RAMP, endR = o.end ?? LANE_END, N = legs.length;
  const dense = legs.map(l => resample(l.pts, step)), tan = dense.map(tangents), id = legs.map(l => l.id);
  const arc = dense.map(d => { const a = [0]; for (let k = 1; k < d.length; k++) a.push(a[k - 1] + Math.hypot(d[k][0] - d[k - 1][0], d[k][1] - d[k - 1][1])); return a; });
  // 1. per-sample group (set of leg indices, ascending), from the cleaned pairwise stretches
  const gapN = Math.round(LANE_GAP / step), minN = Math.round(LANE_MIN_RUN / step), sh = legs.map(() => legs.map(() => null));
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) sh[i][j] = sharedWith(dense[i], tan[i], dense[j], tan[j], tol, gapN, minN, Math.round(LANE_CORNER / step));
  // the group at a sample = the legs connected to it through "near and parallel" links (a trace 8 px away from one leg and 8 px from another is one bundle), found by a search over (leg, sample) pairs
  const reps = dense.map(d => d.map(() => null));   // reps[i][k] = Map(leg -> sample index of that leg in i's group at k)
  const grp = dense.map((d, i) => d.map((_, k) => {
    const seen = new Map([[i, k]]), queue = [[i, k]];
    while (queue.length) { const [a, idx] = queue.shift(); for (let b = 0; b < N; b++) if (!seen.has(b) && sh[a][b][idx]) { const m = nearestIdx(dense[b], dense[a][idx])[0]; seen.set(b, m); queue.push([b, m]); } }
    reps[i][k] = seen; return [...seen.keys()].sort((x, y) => x - y);
  }));
  // runs of constant group per leg
  const runs = grp.map(g => { const r = []; for (let k = 0; k < g.length;) { let e = k; const key = g[k].join(); while (e < g.length && g[e].join() === key) e++; r.push({ a: k, b: e - 1, set: g[k] }); k = e; } return r; });
  // 2. lane order of every bundle, computed once from its lowest leg's run, and 3. base centre line + rank per sample
  const orders = new Map(), legsIdx = new Map(dense.map((d, i) => [d, i]));   // `${ref leg}:${run index}` -> { rank: Map(leg -> rank), n }
  const bundles = [];
  const orderOf = (r, ri) => {
    const key = r + ':' + ri; if (orders.has(key)) return orders.get(key);
    const run = runs[r][ri], set = run.set, d = dense[r], P0 = d[run.a], P1 = d[run.b];
    let dx = P1[0] - P0[0], dy = P1[1] - P0[1], dl = Math.hypot(dx, dy); if (dl < 1) { const t = tan[r][(run.a + run.b) >> 1]; dx = t[0]; dy = t[1]; dl = 1; }
    const dir = [dx / dl, dy / dl], nrm = [-dir[1], dir[0]], ia = new Map(), ib = new Map(), fw = new Map();
    for (const m of set) {
      const dm = dense[m]; let x, y; if (m === r) { x = run.a; y = run.b; } else { x = nearestIdx(dm, P0)[0]; y = nearestIdx(dm, P1)[0]; }
      ia.set(m, x); ib.set(m, y); fw.set(m, y > x || (y === x && tan[m][x][0] * dir[0] + tan[m][x][1] * dir[1] >= 0) ? 1 : -1);
    }
    // pairwise: beyond each end of the bundle follow both legs until they are SEP apart; the one on the left of the heading there is the left lane. +1 = m before n (m on the lower side)
    const reach = (dm, idx, sg) => sg > 0 ? arc[legsIdx.get(dm)][dm.length - 1] - arc[legsIdx.get(dm)][idx] : arc[legsIdx.get(dm)][idx];
    const diverge = (m, n, down) => {
      const dm = dense[m], dn = dense[n], sm = down ? fw.get(m) : -fw.get(m), sn = down ? fw.get(n) : -fw.get(n), im = down ? ib.get(m) : ia.get(m), inn = down ? ib.get(n) : ia.get(n), rm = reach(dm, im, sm), rn = reach(dn, inn, sn);
      for (let sd = step; sd <= LANE_LOOK; sd += step) {
        if (sd > rm || sd > rn) return [0, Infinity];
        const pm = walk(dm, im, sm, sd), pn = walk(dn, inn, sn, sd); if (Math.hypot(pm[0] - pn[0], pm[1] - pn[1]) <= LANE_SEP) continue;
        // headings of both legs where they have parted, and the common heading just before (the bundle's own direction when they part right away); the leg that turns more to the +nrm side is the later lane; legs that part
        // by position only (equal headings) are told apart by which side of the common heading the other lies on
        const head = (d, idx, sg, at, back) => { const a = walk(d, idx, sg, Math.max(0, at - 6)), b = walk(d, idx, sg, at); let x = b[0] - a[0], y = b[1] - a[1]; const l = Math.hypot(x, y) || 1; return back ? [-x / l, -y / l] : [x / l, y / l]; };
        const hm = head(dm, im, sm, sd, !down), hn = head(dn, inn, sn, sd, !down), hc = sd > 18 ? head(dm, im, sm, sd - 14, !down) : dir, cr = (u, v) => u[0] * v[1] - u[1] * v[0];
        const turn = cr(hc, hn) - cr(hc, hm), pos = cr(hc, [pn[0] - pm[0], pn[1] - pm[1]]);
        return [Math.abs(turn) > 0.25 ? (turn > 0 ? 1 : -1) : (pos > 0 ? 1 : -1), sd];
      }
      return [0, Infinity];
    };
    const before = (m, n) => { const [d1, s1] = diverge(m, n, true), [d2, s2] = diverge(m, n, false); return d1 && d2 ? (s1 <= s2 ? d1 : d2) : d1 || d2; };
    const score = new Map(set.map(m => [m, set.reduce((t, n) => t + (n === m ? 0 : before(m, n)), 0)]));
    // legs whose ways do not part (or that end here) keep the order their own traces have beside each other, then the leg id
    const mid = [(P0[0] + P1[0]) / 2, (P0[1] + P1[1]) / 2], lat = new Map(set.map(m => { const q = dense[m][nearestIdx(dense[m], mid)[0]]; return [m, Math.round((nrm[0] * (q[0] - mid[0]) + nrm[1] * (q[1] - mid[1])) / 2)]; }));
    const sorted = [...set].sort((x, y) => score.get(y) - score.get(x) || lat.get(x) - lat.get(y) || id[x] - id[y] || x - y), rank = new Map(sorted.map((m, i) => [m, i]));
    const res = { rank, n: set.length, nrm, dir }; orders.set(key, res);
    bundles.push({ legs: sorted.map(m => id[m]), from: [...P0], to: [...P1], ref: r });
    return res;
  };
  const maxLanes = legs.map(() => 1);
  const pts = legs.map((l, i) => {
    const d = dense[i], n = d.length, size = grp[i].map(g => g.length);
    if (size.every(s => s < 2)) return l.pts.map(p => [...p]);
    // target displacement per grouped sample
    const D = d.map(() => [0, 0]), own = d.map(() => [0, 0]), base = new Array(n).fill(null), offs = new Array(n).fill(0), half = new Array(n).fill(0);
    runs[i].forEach((run, ri) => {
      if (run.set.length < 2) return; const ref = run.set[0];
      for (let k = run.a; k <= run.b; k++) {
        // the ref's run (containing the sample of the ref nearest to this one) holds the order for the whole bundle
        let rri; if (ref === i) rri = ri; else { const q = nearestIdx(dense[ref], d[k])[0], cand = runs[ref].map((r, x) => [r, x]).filter(([r]) => r.set.join() === run.set.join()); if (!cand.length) return; rri = cand.reduce((bst, c) => (q >= c[0].a && q <= c[0].b ? c : (bst && q >= bst[0].a && q <= bst[0].b ? bst : (!bst || Math.min(Math.abs(q - c[0].a), Math.abs(q - c[0].b)) < Math.min(Math.abs(q - bst[0].a), Math.abs(q - bst[0].b)) ? c : bst))), null)[1]; }
        const ord = orderOf(ref, rri); maxLanes[i] = Math.max(maxLanes[i], ord.n);
        // centre: mean of the nearest samples of the bundle's legs (a trace of its own counts for itself); sign: does this leg run along the bundle's reference direction
        let cx = 0, cy = 0; for (const m of run.set) { const p = m === i ? d[k] : dense[m][reps[i][k].get(m)]; cx += p[0]; cy += p[1]; } cx /= run.set.length; cy /= run.set.length;
        const rq = ref === i ? k : nearestIdx(dense[ref], d[k])[0];
        base[k] = [cx, cy]; offs[k] = (ord.rank.get(i) - (ord.n - 1) / 2) * pitch * (tan[i][k][0] * tan[ref][rq][0] + tan[i][k][1] * tan[ref][rq][1] >= 0 ? 1 : -1); half[k] = (ord.n - 1) / 2 * pitch;
      }
    });
    // ROUND the centre line where a bundle bends (window grows with the bundle's half width), then take normals from the rounded line: an inner lane never turns back on itself (no miter spur / loop)
    // (the window tapers off over the samples next to a bundle, so the rounded line has no step where the bundle ends and its tangent is smooth there too)
    const C = d.map((p, k) => base[k] ?? p), Wg = d.map((_, k) => base[k] ? Math.min(LANE_ROUND_MAX, Math.round((half[k] + 3) * LANE_ROUND / step)) : 0), W = Wg.map((_, k) => { let w = 0; for (let m = Math.max(0, k - LANE_ROUND_MAX); m <= Math.min(n - 1, k + LANE_ROUND_MAX); m++) w = Math.max(w, Wg[m] - Math.abs(m - k)); return w; });
    const Cs = C.map((p, k) => {
      const w = W[k]; if (!w) return p; let sx = 0, sy = 0, c = 0;
      for (let m = k - w; m <= k + w; m++) { const q = C[Math.max(0, Math.min(n - 1, m))], f = 1 - Math.abs(m - k) / (w + 1); sx += q[0] * f; sy += q[1] * f; c += f; } return [sx / c, sy / c];
    });
    for (let k = 0; k < n; k++) if (base[k]) {
      const a = Cs[Math.max(0, k - 1)], b = Cs[Math.min(n - 1, k + 1)]; let tx = b[0] - a[0], ty = b[1] - a[1]; const tl = Math.hypot(tx, ty); if (tl < 1e-6) { tx = tan[i][k][0]; ty = tan[i][k][1]; } else { tx /= tl; ty /= tl; }
      // the rounded line runs in this leg's own direction, so its left normal is the leg's own left; offs already carries the sign relative to the bundle's reference direction
      const sg = 1;
      own[k] = [Cs[k][0] + sg * (-ty) * offs[k] - d[k][0], Cs[k][1] + sg * tx * offs[k] - d[k][1]];
    }
    // 4. ramps: process sample classes from the biggest group down; a sample with a bigger group nearby (within ramp px along the leg) blends toward that sample's final displacement
    // classes = group sets; processed biggest first, equal sizes in key order; a sample blends toward the nearest sample of an EARLIER class (so every change of group is continuous, the ramp lies on the side with fewer legs)
    const keyOf = grp[i].map(g => g.join()), classes = [...new Set(keyOf)].sort((x, y) => y.split(',').length - x.split(',').length || (x < y ? -1 : 1)), rankOf = new Map(classes.map((c, x) => [c, x]));
    for (const c of classes) for (let k = 0; k < n; k++) if (keyOf[k] === c) {
      const own_k = size[k] >= 2 ? own[k] : [0, 0]; let bl = -1, br = -1, dl = Infinity, dr = Infinity;
      for (let m = 0; m < n; m++) if (rankOf.get(keyOf[m]) < rankOf.get(c)) { const q = Math.abs(arc[i][m] - arc[i][k]); if (m < k && q < dl) { dl = q; bl = m; } if (m > k && q < dr) { dr = q; br = m; } }
      const near = Math.min(dl, dr); if (near >= ramp) { D[k] = own_k; continue; }
      // toward the earlier-class samples on both sides (a short gap between two bundles is bridged between their two displacements), fading to this sample's own displacement over `ramp`
      let ex, ey; if (bl >= 0 && br >= 0) { const wl = dr / (dl + dr), wr = dl / (dl + dr); ex = D[bl][0] * wl + D[br][0] * wr; ey = D[bl][1] * wl + D[br][1] * wr; } else { const e = D[bl >= 0 ? bl : br]; ex = e[0]; ey = e[1]; }
      const a = smooth01(near / ramp); D[k] = [own_k[0] * a + ex * (1 - a), own_k[1] * a + ey * (1 - a)];
    }
    // 5. towns: fade to 0 toward both ends
    const total = arc[i][n - 1];
    return d.map((p, k) => { const e = Math.min(1, Math.min(arc[i][k], total - arc[i][k]) / endR); return k === 0 || k === n - 1 ? [...l.pts[k === 0 ? 0 : l.pts.length - 1]] : [Math.round((p[0] + D[k][0] * e) * 100) / 100, Math.round((p[1] + D[k][1] * e) * 100) / 100]; });
  });
  return { pts, lanes: maxLanes, stretches: maxLanes.filter(m => m > 1).length, bundles };
}
/** Crossings of the lanes of DIFFERENT legs that are bundle mates there (lanes swapping places; an X of two bundles crossing is not one) (pairs of laid-out polylines, resampled every 2 px), away from towns `pins` and from the fan-in of `markers`: [{ i, j, x: [x, y] }], in leg order. */
export function laneCrossings(pts, pins = [], markers = []) {
  const d = pts.map(p => resample(p, 2)), out = [];
  const cross = (a, b, c, e) => { const rx = b[0] - a[0], ry = b[1] - a[1], sx = e[0] - c[0], sy = e[1] - c[1], den = rx * sy - ry * sx; if (Math.abs(den) < 1e-9) return null; const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den; return t < 0 || t >= 1 || u < 0 || u >= 1 ? null : [a[0] + t * rx, a[1] + t * ry]; };
  // lanes swapping places are bundle MATES: some way along either leg from the crossing (MATE_ARC px, both directions) the other leg is still close (within LANE_SEP)
  const mates = (p, a, q, b) => { const near = (r, k, sg) => { let acc = 0, m = k + (sg > 0 ? 1 : 0); for (; m + sg >= 0 && m + sg < r.length && acc < MATE_ARC; m += sg) acc += 2; return r[Math.max(0, Math.min(r.length - 1, m))]; }, far = (pt, r) => r.some(c => Math.hypot(c[0] - pt[0], c[1] - pt[1]) <= LANE_SEP);
    return [-1, 1].some(sg => far(near(p, a, sg), q)) || [-1, 1].some(sg => far(near(q, b, sg), p)); };
  for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) for (let a = 0; a + 1 < d[i].length; a++) for (let b = 0; b + 1 < d[j].length; b++) {
    const x = cross(d[i][a], d[i][a + 1], d[j][b], d[j][b + 1]); if (!x) continue;
    if (!mates(d[i], a, d[j], b)) continue;   // two roads crossing (an X of two bundles) are not lanes swapping
    if (pins.some(t => Math.hypot(t[0] - x[0], t[1] - x[1]) < TANGLE_TOWN) || markers.some(m => Math.hypot(m[0] - x[0], m[1] - x[1]) < MARKER_FAN)) continue;
    out.push({ i, j, x });
  }
  return out;
}
/** TANGLES of a layout: crossings (laneCrossings) grouped by distance (single linkage, TANGLE_R); a group of TANGLE_MIN or more crossings is a tangle: { at: the centroid snapped to the centre of a world cell, legs: the legs that cross there plus the legs whose lane passes through the centre, crossings }. */
export function findTangles(pts, pins = [], markers = [], cell = 2) {
  const X = laneCrossings(pts, pins, markers), g = X.map((_, k) => k), find = k => { while (g[k] !== k) k = g[k] = g[g[k]]; return k; };
  for (let a = 0; a < X.length; a++) for (let b = a + 1; b < X.length; b++) if (Math.hypot(X[a].x[0] - X[b].x[0], X[a].x[1] - X[b].x[1]) <= TANGLE_R) g[find(b)] = find(a);
  const groups = new Map(); X.forEach((c, k) => { const r = find(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(c); });
  const out = [];
  for (const cs of groups.values()) {
    if (cs.length < TANGLE_MIN) continue;
    const cx = cs.reduce((t, c) => t + c.x[0], 0) / cs.length, cy = cs.reduce((t, c) => t + c.x[1], 0) / cs.length, at = [(Math.floor(cx / cell) + 0.5) * cell, (Math.floor(cy / cell) + 0.5) * cell], legs = new Set(cs.flatMap(c => [c.i, c.j]));
    pts.forEach((p, i) => { if (!legs.has(i) && resample(p, 2).some(q => Math.hypot(q[0] - at[0], q[1] - at[1]) <= MARKER_REACH)) legs.add(i); });
    out.push({ at, legs: [...legs].sort((a, b) => a - b), crossings: cs.length });
  }
  return out.sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]);
}
/** The public layout: layoutBundles, then JUNCTION MARKERS where the lanes still braid (see 6. above). Returns what layoutBundles returns plus `markers: [[x, y]]` (picture px, cell centres, top to bottom; [] when every bundle is clean, and then the result is exactly layoutBundles's).
 *  A leg through a marker comes back as ONE polyline (its two pieces joined at the marker), so the walking figure follows its own leg through the dot. */
export function layoutLegs(legs, towns, o = {}) {
  const base = layoutBundles(legs, towns, o), step = o.step ?? LANE_STEP; let cur = base; const markers = [];
  for (let pass = 0; pass < MARKER_PASSES; pass++) {
    const found = findTangles(cur.pts, towns, markers); let changed = false;
    // a tangle the cut of an earlier marker left right next to it belongs to that marker: ONE dot between the two (never two dots side by side)
    for (const t of found) {
      const m = markers.find(q => Math.hypot(q[0] - t.at[0], q[1] - t.at[1]) < MARKER_MERGE);
      if (!m) { markers.push(t.at); changed = true; continue; }
      const nx = (Math.floor((m[0] + t.at[0]) / 4) + 0.5) * 2, ny = (Math.floor((m[1] + t.at[1]) / 4) + 0.5) * 2; if (nx !== m[0] || ny !== m[1]) { m[0] = nx; m[1] = ny; changed = true; }
    }
    if (!changed) break;
    markers.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    // cut every leg that passes a marker at the point of its own trace nearest to it; each piece ends AT the marker (exact end, fanned like a town)
    const own = legs.map(l => resample(l.pts, step)), pieces = [], owner = [];
    legs.forEach((l, i) => {
      const d = own[i], cuts = [];
      for (const m of markers) { const [k, dist] = nearestIdx(d, m); if (dist <= TANGLE_R && k >= 4 && k <= d.length - 5 && !cuts.some(c => Math.abs(c.k - k) < 4)) cuts.push({ k, m }); }
      if (!cuts.length) { pieces.push({ id: l.id, pts: l.pts }); owner.push(i); return; }
      cuts.sort((a, b) => a.k - b.k); let from = 0, start = null;
      for (const c of cuts) { pieces.push({ id: l.id, pts: resample([...(start ? [start] : []), ...d.slice(start ? from + 1 + MARKER_SKIP : from, c.k - MARKER_SKIP), c.m], step) }); owner.push(i); start = c.m; from = c.k; }
      pieces.push({ id: l.id, pts: resample([start, ...d.slice(from + 1 + MARKER_SKIP)], step) }); owner.push(i);   // (resampled: a piece that shares nothing is returned as given, so its stub to the marker needs its samples)
    });
    const lay = layoutBundles(pieces, towns, o), joined = legs.map(() => []), lanes = legs.map(() => 1);
    lay.pts.forEach((p, q) => { const i = owner[q]; joined[i].push(...(joined[i].length ? p.slice(1) : p)); lanes[i] = Math.max(lanes[i], lay.lanes[q]); });
    const bundles = lay.bundles.map(b => ({ ...b, legs: b.legs.filter((x, k) => b.legs.indexOf(x) === k) }));   // a leg's two pieces can meet in one bundle
    cur = { pts: joined, lanes, stretches: lanes.filter(m => m > 1).length, bundles };
  }
  return { ...cur, markers };
}
/** Compatibility name (world.js, tests, tools). */
export const laneLegs = layoutLegs;
