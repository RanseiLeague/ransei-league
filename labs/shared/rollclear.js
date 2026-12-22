// Real-surface clearance for the rolling preview. Pure maths on a triangle soup (no three.js, no DOM): the lab feeds it the board mesh,
// the node test feeds it mesh.obj. Presentation only: it keeps the roller's body on the board mesh and releases the fall once the body is clear of the rim.
// The ROM glides between cell POINTS; the mesh between two points is not that straight line,
// and the board edge can stick out past the last cell centre, so the straight line alone cuts into the rim.

/** Parse the triangles (flat xyz array, 9 floats a triangle) of a Wavefront OBJ text (vertex positions already in world units). */
export function trisFromObj(text) {
  const v = [], out = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('v ')) { const p = line.trim().split(/\s+/); v.push([+p[1], +p[2], +p[3]]); }
    else if (line.startsWith('f ')) { const ix = line.trim().split(/\s+/).slice(1).map(t => { const i = parseInt(t, 10); return i < 0 ? v.length + i : i - 1; });
      for (let k = 1; k + 1 < ix.length; k++) for (const i of [ix[0], ix[k], ix[k + 1]]) out.push(...v[i]); }
  }
  return new Float32Array(out);
}

export class TriSoup {
  constructor(tris, bin = 50) {
    this.t = tris; this.bin = bin; this.n = tris.length / 9; this.bins = new Map();
    for (let i = 0; i < this.n; i++) {
      const o = i * 9, xs = [tris[o], tris[o + 3], tris[o + 6]], zs = [tris[o + 2], tris[o + 5], tris[o + 8]];
      for (let bx = Math.floor(Math.min(...xs) / bin); bx <= Math.floor(Math.max(...xs) / bin); bx++) for (let bz = Math.floor(Math.min(...zs) / bin); bz <= Math.floor(Math.max(...zs) / bin); bz++) {
        const k = bx + ',' + bz; (this.bins.get(k) || this.bins.set(k, []).get(k)).push(i);
      }
    }
  }
  /** Highest surface under (x, z), or null off the mesh. */
  topAt(x, z) {
    const t = this.t, list = this.bins.get(Math.floor(x / this.bin) + ',' + Math.floor(z / this.bin)); if (!list) return null; let best = null;
    for (const i of list) {
      const o = i * 9, ax = t[o], az = t[o + 2], bx = t[o + 3], bz = t[o + 5], cx = t[o + 6], cz = t[o + 8], d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(d) < 1e-9) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2, e = -1e-6;
      if (l1 < e || l2 < e || l3 < e) continue; const y = l1 * t[o + 1] + l2 * t[o + 4] + l3 * t[o + 7]; if (best == null || y > best) best = y;
    }
    return best;
  }
  /** Smallest distance from (cx, cy, cz) to the mesh, looking only at triangles within `r` (Infinity beyond). */
  distance(cx, cy, cz, r) {
    const t = this.t, b = this.bin, seen = new Set(); let best = Infinity;
    for (let bx = Math.floor((cx - r) / b); bx <= Math.floor((cx + r) / b); bx++) for (let bz = Math.floor((cz - r) / b); bz <= Math.floor((cz + r) / b); bz++) {
      const list = this.bins.get(bx + ',' + bz); if (!list) continue;
      for (const i of list) { if (seen.has(i)) continue; seen.add(i); const o = i * 9; const q = closest(cx, cy, cz, t, o); if (q < best) best = q; }
    }
    return best;
  }
}
function closest(px, py, pz, t, o) {            // distance point-triangle (Ericson, Real-Time Collision Detection 5.1.5)
  const ax = t[o], ay = t[o + 1], az = t[o + 2], bx = t[o + 3], by = t[o + 4], bz = t[o + 5], cx = t[o + 6], cy = t[o + 7], cz = t[o + 8];
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz; let u, v, w;
  const fin = (qx, qy, qz) => Math.hypot(px - qx, py - qy, pz - qz);
  if (d1 <= 0 && d2 <= 0) return fin(ax, ay, az);
  const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return fin(bx, by, bz);
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3); return fin(ax + v * abx, ay + v * aby, az + v * abz); }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return fin(cx, cy, cz);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { w = d2 / (d2 - d6); return fin(ax + w * acx, ay + w * acy, az + w * acz); }
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return fin(bx + w * (cx - bx), by + w * (cy - by), bz + w * (cz - bz)); }
  const dn = 1 / (va + vb + vc); v = vb * dn; w = vc * dn; return fin(ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w);
}

/** Does a sphere of radius r at the centre collide with the mesh (penetrating by more than 3 % of r)? */
export const sphereHits = (soup, c, r) => soup.distance(c[0], c[1], c[2], r) < r * 0.97;

/**
 * Plan the roller's body centre along a push row.
 * @param {TriSoup} soup  @param {{x:number,z:number,dx:number,dz:number,S:number,n:number,r:number,rFall?:number,depth?:number}} o
 *  (x, z) = centre of the first cell, (dx, dz) = unit push direction, n cells, r = body radius resting on the surface, rFall = radius used for the fall clearance (default r).
 * @returns {{edgeD:number, releaseD:number, open:boolean, yAt:(d:number)=>number, samples:number[][]}} edgeD: distance where the body centre leaves the mesh top; releaseD: distance where the straight fall is clear of the rim; yAt: body-centre height while supported (held after the edge).
 */
export function planRoll(soup, { x, z, dx, dz, S, n, r, rFall = r, depth = 8 }) {
  const step = S / 100, pts = []; let edgeD = null, yHold = null;
  const support = d => {                                              // body-centre height resting on the surface under the footprint, or null when no surface under the centre
    const px = x + dx * d, pz = z + dz * d; if (soup.topAt(px, pz) == null) return null;
    let y = -Infinity; for (let k = 0; k < 61; k++) { const a = k * 2.399, rr = k ? r * 0.99 * Math.sqrt(k / 60) : 0, g = soup.topAt(px + Math.cos(a) * rr, pz + Math.sin(a) * rr); if (g != null) y = Math.max(y, g + Math.sqrt(Math.max(0, r * r - rr * rr))); }
    for (let i = 0; i < 80 && soup.distance(px, y, pz, r) < r * 0.99; i++) y += r * 0.03;           // a wall or ledge the footprint test cannot see: lift until clear
    return y;
  };
  const dEdgeCells = (n - 1) * S + S / 2;
  for (let d = 0; d <= dEdgeCells + 3 * S; d += step) { const y = support(d); if (y == null) { edgeD = d; break; } pts.push([d, y]); yHold = y; }
  if (edgeD == null) edgeD = dEdgeCells + 3 * S;
  let releaseD = edgeD; if (yHold == null) yHold = 0;
  const clear = d => { const px = x + dx * d, pz = z + dz * d; for (let y = yHold; y > yHold - depth * S; y -= rFall * 0.1) if (soup.distance(px, y, pz, rFall) < rFall * 0.99) return false; return true; };
  while (releaseD < edgeD + 2 * S && !clear(releaseD)) releaseD += step;
  const open = pts.length > 0 && edgeD >= dEdgeCells - 0.75 * S && edgeD <= dEdgeCells + S && clear(releaseD);          // false: the board border is not a void edge (the mesh goes on past it, e.g. an outer slope, or a wall blocks the drop)
  const yAt = d => { if (!pts.length) return yHold; if (d <= pts[0][0]) return pts[0][1]; if (d >= pts[pts.length - 1][0]) return yHold;
    const i = Math.min(pts.length - 2, Math.floor(d / step)); const [d0, y0] = pts[i], [d1, y1] = pts[i + 1]; return y0 + (y1 - y0) * Math.max(0, Math.min(1, (d - d0) / (d1 - d0))); };
  return { edgeD, releaseD, open, yAt, samples: pts };
}

/** World body-centre of the roller at one simulated frame (the same composition the lab draws): the row position + the planned support height + the simulated drop. */
export function centreAt(plan, o, fr) { return [o.x + o.dx * fr.d, plan.yAt(Math.min(fr.d, plan.releaseD)) + fr.y, o.z + o.dz * fr.d]; }
