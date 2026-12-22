// 3D half of the board warlord figure (warlordfig.js): the figure's still is one quad in the scene, drawn like a unit sprite (alpha-tested, depth-writing, flat depth at its
// anchor, fx/spritedepth.js; same system as the attack arrows, dirarrows3d.js), so a Pokemon / prop nearer the camera covers it and it covers those behind it.
// Placement rule ("scene mode"): the figure's anchor is the attacker's own sprite anchor moved sideways along the camera's horizontal right axis, so
// it keeps the attacker's depth (it stands beside it, not in front); the screen look is the 2D still's (centre on the unit's body height, 56x72 DS px at the HUD scale).
import * as THREE from 'three';
import { patchFlatDepth } from '../../fx/spritedepth.js';
import { TIER } from '../../fx/spriteorder.js';

export class FigureQuad {
  constructor(parent) {
    this.tex = new Map();
    const mat = patchFlatDepth(new THREE.MeshBasicMaterial({ alphaTest: 0.5, transparent: true, blending: THREE.NoBlending, side: THREE.DoubleSide, fog: false }), 1);
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat); this.mat = mat; this.pivot = new THREE.Group();
    this.mesh.userData.noAO = true; this.mesh.renderOrder = TIER.figure; this.mesh.frustumCulled = false; this.pivot.add(this.mesh); this.pivot.visible = false; parent.add(this.pivot);
  }
  texture(cv) {
    let t = this.tex.get(cv); if (t) return t;
    t = new THREE.CanvasTexture(cv); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace; this.tex.set(cv, t); return t;
  }
  hide() { this.pivot.visible = false; }
  /** anchor: world position (depth anchor); camQuat: camera orientation; (lx, ly): the image centre relative to the anchor along the camera's right / up (world); w, h: world size; cv: the frame canvas. */
  set(anchor, camQuat, lx, ly, w, h, cv) {
    this.pivot.visible = true; this.pivot.position.copy(anchor); this.pivot.quaternion.copy(camQuat);
    this.mat.map = this.texture(cv); this.mesh.scale.set(w, h, 1); this.mesh.position.set(lx, ly, 0);
  }
}
