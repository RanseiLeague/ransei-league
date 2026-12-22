// 3D half of the attack-direction arrowheads (dirarrows.js): one quad per direction in the scene, drawn like a unit sprite (alpha-tested, depth-writing, flat depth at its
// anchor = the real cell position, fx/spritedepth.js), so Pokemon nearer the camera cover an arrow and the arrow covers those behind it.
import * as THREE from 'three';
import { patchFlatDepth } from '../../fx/spritedepth.js';

export class ArrowQuads {
  constructor(parent) {
    this.cache = new Map(); this.group = new THREE.Group(); parent.add(this.group);
    this.q = [0, 1, 2, 3].map(() => {
      const mat = patchFlatDepth(new THREE.MeshBasicMaterial({ alphaTest: 0.5, transparent: true, blending: THREE.NoBlending, side: THREE.DoubleSide, fog: false }), 1);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat), pivot = new THREE.Group();
      mesh.userData.noAO = true; mesh.renderOrder = 3; mesh.frustumCulled = false; pivot.add(mesh); pivot.visible = false; this.group.add(pivot);
      return { pivot, mesh, mat };
    });
  }
  texture(cell, atlas) {
    let t = this.cache.get(cell); if (t) return t;
    const r = atlas.cells[cell], c = document.createElement('canvas'); c.width = r[2]; c.height = r[3];
    c.getContext('2d').drawImage(atlas.img, r[0], r[1], r[2], r[3], 0, 0, r[2], r[3]);
    t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace; this.cache.set(cell, t); return t;
  }
  hide() { for (const a of this.q) a.pivot.visible = false; }
  /** Place arrow i: anchor `pos` (world), screen-parallel to `camQuat`, turned by `rot` (canvas angle, clockwise), cell `r` = [x, y, w, h, ox, oy] of the atlas, `wpx` world units per DS px. */
  set(i, pos, camQuat, rot, cell, atlas, wpx) {
    const a = this.q[i], r = atlas.cells[cell];
    a.pivot.visible = true; a.pivot.position.copy(pos); a.pivot.quaternion.copy(camQuat); a.pivot.rotateZ(-rot);
    a.mat.map = this.texture(cell, atlas);
    a.mesh.scale.set(r[2] * wpx, r[3] * wpx, 1);
    a.mesh.position.set((r[4] + r[2] / 2 - 12) * wpx, -(r[5] + r[3] / 2 - 12) * wpx, 0);   // image centre relative to the rect centre (12, 12), y up
  }
}
