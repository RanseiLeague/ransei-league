// Grid overlay, start markers, gimmick labels, and cell picking geometry.
import * as THREE from 'three';

const AXES = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] };
// Army colours. The game has four unit classes: blue = the player's kingdom, red = any other
// kingdom, green = the player's kingdom with the +0xA2C team flag, orange/brown = another kingdom with the flag. The skirmish HUD overwrites
// these in place with the bar-fill colours sampled from the ROM's HUD atlas (labs/skirmish/hud.js sampleArmyColours); the numbers below are
// only a [G] placeholder with the same hues, used until that atlas has loaded (and by the stand-alone viewer).
export const SIDE_COLORS = [0x00c5ff, 0xff4100, 0xffd800, 0xb45cff];
export const SIDE_NAMES = ['Side 0 (blue)', 'Side 1 (red)', 'Side 2 (yellow)', 'Side 3 (purple)'];

/** Stable hashed palette: terrain id -> THREE.Color. */
export function terrainColor(id) {
  const h = ((id * 2654435761) >>> 0) % 360;       // Knuth multiplicative hash
  return new THREE.Color().setHSL(h / 360, 0.75, 0.55);
}

export class GridModel {
  constructor(data) {
    this.data = data;
    const t = data.transform;
    this.S = t.cell_size;
    this.origin = new THREE.Vector3(...t.origin);
    this.k = t.height_scale;
    const xa = AXES[t.x_axis], ya = AXES[t.y_axis];
    if (!xa || !ya) throw new Error(`Unsupported axis "${t.x_axis}"/"${t.y_axis}"`);
    this.xv = new THREE.Vector3(xa[0], 0, xa[1]);
    this.yv = new THREE.Vector3(ya[0], 0, ya[1]);
    this.w = data.w; this.h = data.h;
    this.cells = data.cells;
    this.cellLift = new Map();    // 'x,y' -> world height a lift-type gimmick object adds to the cell (set by the Skirmish stage)
    this.byXY = new Map(this.cells.map((c, i) => [c.x + ',' + c.y, i]));
  }
  cell(x, y) { const i = this.byXY.get(x + ',' + y); return i === undefined ? null : this.cells[i]; }
  height(top) { return this.origin.y + top * this.k; }
  /**
   * Measure where units actually stand: cast a ray straight down at each cell centre onto the rendered mesh and
   * keep the hit nearest the grid's own centre height (so overhanging props or walls don't win). Cells with no
   * hit keep the grid's centre vertex. Call once after the mesh is loaded.
   */
  sampleSurface(meshRoot) {
    this.surface = new Map();
    meshRoot.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
    for (const c of this.cells) {
      const guess = this._centreHeight(c);
      const p = this.center(c.x, c.y).setY(guess + this.S * 4);
      ray.set(p, down);
      let best = null;
      for (const hit of ray.intersectObject(meshRoot, true)) {
        if (best === null || Math.abs(hit.point.y - guess) < Math.abs(best - guess)) best = hit.point.y;
      }
      this.surface.set(c.x + ',' + c.y, best !== null && Math.abs(best - guess) < this.S * 0.6 ? best : guess);
    }
  }
  /** Grid height at the cell centre: the middle of the 3x3 vertex grid (h[4]), not the cell's highest corner. */
  _centreHeight(c) { return this.height(c.h && c.h.length === 9 ? c.h[4] : c.top); }
  /** Where a unit's feet go on cell (x, y): the sampled mesh surface, else the grid's centre height. */
  stand(x, y, lift = 0) {
    const c = this.cell(x, y), key = x + ',' + y;
    const y0 = this.surface && this.surface.has(key) ? this.surface.get(key) : c ? this._centreHeight(c) : this.origin.y;
    return this.center(x, y).setY(y0 + lift);
  }
  /** World height a live lift object adds to cell (x, y) (0 without one). */
  liftOf(x, y) { return this.cellLift.get(x + ',' + y) || 0; }
  /** Where a UNIT stands on (x, y): stand() plus the cell's lift object (the game's sprite Y = centre height incl. lift).
   *  stand() itself stays lift-free because the props renderer adds the object's own lift to it. */
  standUnit(x, y, lift = 0) { return this.stand(x, y, lift + this.liftOf(x, y)); }
  /** World position of the centre of cell (x, y) at its top height (+ the cell's lift object). */
  center(x, y, lift = 0) {
    const c = this.cell(x, y);
    const top = c ? c.top : 0;
    return new THREE.Vector3()
      .copy(this.origin)
      .addScaledVector(this.xv, (x + 0.5) * this.S)
      .addScaledVector(this.yv, (y + 0.5) * this.S)
      .setY(this.height(top) + lift + this.liftOf(x, y));
  }
  /** Four corners (world) of cell i, ordered around the cell, at top + lift. */
  corners(c, lift) {
    const ctr = this.center(c.x, c.y, lift), hs = this.S / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
      ctr.clone().addScaledVector(this.xv, a * hs).addScaledVector(this.yv, b * hs));
  }
  bounds() {
    const box = new THREE.Box3();
    for (const c of this.cells) for (const p of this.corners(c, 0)) box.expandByPoint(p);
    box.min.y = Math.min(box.min.y, this.origin.y); box.max.y += this.S;
    return box;
  }
}

function labelSprite(text, S) {
  const cv = document.createElement('canvas'); const ctx = cv.getContext('2d');
  ctx.font = 'bold 28px system-ui, sans-serif';
  const w = Math.ceil(ctx.measureText(text).width) + 20; cv.width = w; cv.height = 40;
  ctx.font = 'bold 28px system-ui, sans-serif'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(15,17,22,0.85)'; ctx.fillRect(0, 0, w, 40);
  ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, w - 2, 38);
  ctx.fillStyle = '#ffe9c4'; ctx.fillText(text, 10, 21);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const hgt = S * 0.32; sp.scale.set(hgt * w / 40, hgt, 1); sp.renderOrder = 20;
  return sp;
}

/** Builds all overlay objects for a map. */
export class GridOverlay {
  constructor(model) {
    this.model = model;
    const S = model.S, lift = S * 0.02;
    this.group = new THREE.Group();
    this.fillGroup = new THREE.Group();   // fills + outlines (toggled by the grid checkbox)
    this.markers = new THREE.Group();
    this.labels = new THREE.Group();
    this.group.add(this.fillGroup, this.markers, this.labels);

    // Fill mesh: 4 verts / 2 tris per cell, vertex colours by terrain.
    const n = model.cells.length;
    const pos = new Float32Array(n * 12), col = new Float32Array(n * 12), idx = [];
    const lines = new Float32Array(n * 24);
    const terrains = new Set();
    model.cells.forEach((c, i) => {
      const cs = model.corners(c, lift), color = terrainColor(c.terrain);
      terrains.add(c.terrain);
      cs.forEach((p, j) => {
        pos.set([p.x, p.y, p.z], i * 12 + j * 3);
        col.set([color.r, color.g, color.b], i * 12 + j * 3);
        const q = cs[(j + 1) % 4];
        lines.set([p.x, p.y + lift * 0.5, p.z, q.x, q.y + lift * 0.5, q.z], i * 24 + j * 6);
      });
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    this.fill = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.38, side: THREE.DoubleSide,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.fill.renderOrder = 2;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(lines, 3));
    this.outline = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }));
    this.outline.renderOrder = 3;
    this.fillGroup.add(this.fill, this.outline);
    this.terrains = [...terrains].sort((a, b) => a - b);
    this._cellIndex = new Map(model.cells.map((c, i) => [c, i]));

    // Highlight outlines (hover = white, selected = yellow)
    this.hover = this._highlight(0xffffff);
    this.selected = this._highlight(0xffd34a);
    this.group.add(this.hover, this.selected);

    // Start markers
    for (const s of model.data.starts || []) {
      if (!model.cell(s.x, s.y)) continue;
      const colr = SIDE_COLORS[s.side % 4], p = model.center(s.x, s.y, lift * 2);
      const ring = new THREE.Mesh(new THREE.RingGeometry(S * 0.28, S * 0.4, 24).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: colr, side: THREE.DoubleSide, depthWrite: false,
          polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      ring.position.copy(p);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(S * 0.12, S * 0.3, 8).rotateX(Math.PI),
        new THREE.MeshBasicMaterial({ color: colr }));
      cone.position.copy(p).y += S * 1.35;
      this.markers.add(ring, cone);
    }

    // Gimmick labels
    for (const o of model.data.objects || []) {
      if (!model.cell(o.x, o.y)) continue;
      const base = model.center(o.x, o.y, lift * 2);
      const post = new THREE.Mesh(new THREE.BoxGeometry(S * 0.1, S * 0.5, S * 0.1),
        new THREE.MeshBasicMaterial({ color: 0xffb347 }));
      post.position.copy(base).y += S * 0.25;
      const sp = labelSprite(o.name || ('#' + o.gimmick), S);
      sp.position.copy(base).y += S * 0.8;
      this.labels.add(post, sp);
    }
  }

  _highlight(color) {
    const g = new THREE.Group(); g.visible = false;
    const pos = new THREE.BufferAttribute(new Float32Array(12), 3);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', pos);
    const line = new THREE.LineLoop(lg, new THREE.LineBasicMaterial({ color, depthTest: false }));
    const fg = new THREE.BufferGeometry(); fg.setAttribute('position', pos); fg.setIndex([0, 1, 2, 0, 2, 3]);
    const fill = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.6, depthTest: false, side: THREE.DoubleSide }));
    for (const o of [line, fill]) { o.frustumCulled = false; o.renderOrder = 10; }
    g.add(fill, line); g.userData.pos = pos;
    return g;
  }
  setHighlight(which, cell) {
    const l = which === 'hover' ? this.hover : this.selected;
    if (!cell) { l.visible = false; return; }
    const cs = this.model.corners(cell, this.model.S * (which === 'hover' ? 0.05 : 0.06));
    cs.forEach((p, i) => l.userData.pos.setXYZ(i, p.x, p.y, p.z));
    l.userData.pos.needsUpdate = true; l.visible = true;
  }
  /** Map a raycast face index on the fill mesh to a cell. */
  /** Recolour one cell after its terrain changed (Skirmish: terrainChanged events). */
  recolor(cell) {
    const i = this._cellIndex.get(cell); if (i === undefined) return;
    const color = terrainColor(cell.terrain), col = this.fill.geometry.attributes.color;
    for (let j = 0; j < 4; j++) col.setXYZ(i * 4 + j, color.r, color.g, color.b);
    col.needsUpdate = true;
  }
  cellFromFace(faceIndex) { return this.model.cells[faceIndex >> 1]; }
  setGridVisible(v) { this.fill.visible = v; this.outline.visible = v; }
  dispose() {
    this.group.traverse(o => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } });
  }
}
