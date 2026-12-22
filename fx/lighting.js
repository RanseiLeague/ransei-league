// Dynamic lighting for the battlefield: sun + hemisphere fill, PCF shadow maps, blob shadows under sprites,
// sprite tint, and warm point lights at lava. The terrain textures already carry baked DS shading, so the
// terrain material blends dynamic light with the baked look via `light.blend` (0 = DS shading only).
import * as THREE from 'three';
import { idleFrame, setFrameUV } from './spriteanim.js';
import { TIER } from './spriteorder.js';

/** Time-of-day looks. Colours are sRGB hex. Intensities: 1.0 on a flat top == the texture's own brightness. */
export const LIGHT_PRESETS = {
  day:    { sunAz: 215, sunEl: 52, sunColor: '#fff4e0', sunI: 0.80, skyColor: '#cfe4ff', groundColor: '#9a8f7a', hemiI: 0.72,
            skyTop: '#6fa9e8', skyHorizon: '#cfe6f7', fogColor: '#cfe6f7' },
  golden: { sunAz: 250, sunEl: 20, sunColor: '#ffb765', sunI: 0.95, skyColor: '#ffd2a0', groundColor: '#7a5a48', hemiI: 0.50,
            skyTop: '#5b86c4', skyHorizon: '#ffc58a', fogColor: '#f3c391' },
  dusk:   { sunAz: 280, sunEl: 8,  sunColor: '#ff7a5a', sunI: 0.75, skyColor: '#8a7fc0', groundColor: '#4a3f5c', hemiI: 0.48,
            skyTop: '#2b2f6b', skyHorizon: '#e0806a', fogColor: '#9a7090' },
  night:  { sunAz: 140, sunEl: 40, sunColor: '#8ea8ff', sunI: 0.32, skyColor: '#5a70b8', groundColor: '#20243a', hemiI: 0.36,
            skyTop: '#070b1c', skyHorizon: '#1a2447', fogColor: '#141c3a' },
};

function radialTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.9)'); grd.addColorStop(0.45, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Lighting {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group(); this.group.name = 'fx-lights'; scene.add(this.group);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 2;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x808080, 1);
    this.group.add(this.sun, this.sun.target, this.hemi);
    this.points = [];            // lava point lights
    this.blobs = [];             // { mesh, sprite }
    this.blobTex = radialTexture();
    this.blobGroup = new THREE.Group(); this.blobGroup.name = 'fx-blobs'; this.blobGroup.userData.noAO = true;
    scene.add(this.blobGroup);
    this.bounds = new THREE.Box3(new THREE.Vector3(-500, 0, -500), new THREE.Vector3(500, 100, 500));
    this.S = 100;
    this.casters = [];           // sprite shadow-caster quads (alpha tested in the shadow pass only)
    this.casterGroup = new THREE.Group(); this.casterGroup.name = 'fx-casters'; this.casterGroup.userData.noAO = true; scene.add(this.casterGroup);
    this._wp = new THREE.Vector3();
    this.ref = new THREE.Color(1, 1, 1);
    this.shadowDirty = true;
    this.cfg = null;
  }

  setMap(model, lavaCells) {
    this.S = model.S; this.bounds = model.bounds();
    for (const p of this.points) this.group.remove(p);
    this.points = [];
    // up to 6 warm lights spread over the lava cells
    if (lavaCells.length) {
      const step = Math.max(1, Math.ceil(lavaCells.length / 6));
      for (let i = 0; i < lavaCells.length && this.points.length < 6; i += step) {
        const c = lavaCells[i], pos = model.center(c.x, c.y, model.S * 0.55);
        const pl = new THREE.PointLight(0xff6a2a, 0, model.S * 3.2, 1.6); pl.position.copy(pos);
        pl.userData.phase = Math.random() * 6.28; this.group.add(pl); this.points.push(pl);
      }
    }
    this.fitShadow(); this.shadowDirty = true;
  }

  fitShadow() {
    const b = this.bounds, c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() * 0.5;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -r; cam.right = cam.top = r; cam.near = 0.1; cam.far = r * 4;
    this.sun.target.position.copy(c);
    this._center = c; this._radius = r;
    this._placeSun();
    cam.updateProjectionMatrix();
  }
  _placeSun() {
    if (!this._center) return;
    const az = THREE.MathUtils.degToRad(this.cfg?.sunAz ?? 215), el = THREE.MathUtils.degToRad(this.cfg?.sunEl ?? 50);
    this.sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));   // toward the sun
    this.sun.position.copy(this._center).addScaledVector(this.sunDir, this._radius * 2);
    this.sun.shadow.camera.far = this._radius * 4.5;
  }

  /** cfg = settings.light */
  apply(cfg, uniforms, enabled) {
    this.cfg = cfg;
    this.group.visible = enabled;
    const P = Math.PI;
    this.sun.color.set(cfg.sunColor); this.sun.intensity = cfg.sunI * P;
    this.hemi.color.set(cfg.skyColor); this.hemi.groundColor.set(cfg.groundColor); this.hemi.intensity = cfg.hemiI * P;
    this.sun.castShadow = enabled && cfg.shadows;
    this.sun.shadow.radius = cfg.shadowSoft;
    const ms = cfg.shadowRes | 0;
    if (this.sun.shadow.mapSize.x !== ms) { this.sun.shadow.mapSize.set(ms, ms); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = this.S * 0.012;
    this._placeSun(); this.shadowDirty = true;
    // terrain gain reference: light on a flat surface under full sun. Terrain texel * (light / ref): lit flat ground == baked texel.
    const sinEl = Math.max(0.05, Math.sin(THREE.MathUtils.degToRad(cfg.sunEl)));
    const amb = new THREE.Color(cfg.skyColor).multiplyScalar(cfg.hemiI), sun = new THREE.Color(cfg.sunColor).multiplyScalar(cfg.sunI * sinEl);
    const ref = amb.clone().add(sun), lum = ref.r * 0.2126 + ref.g * 0.7152 + ref.b * 0.0722, t = cfg.terrainTint ?? 0;
    this.ref.setRGB(ref.r + (lum - ref.r) * t, ref.g + (lum - ref.g) * t, ref.b + (lum - ref.b) * t).multiplyScalar(cfg.level ?? 1);
    uniforms.uRef.value.copy(this.ref); uniforms.uMinGain.value = 0; uniforms.uMaxGain.value = 1 + (cfg.keyGain ?? 0.12);
    uniforms.uLightAmt.value = enabled ? (cfg.strength ?? 1) : 0;
    this.casterGroup.visible = enabled && !!cfg.spriteShadows;
    for (const c of this.casters) c.castShadow = enabled && !!cfg.spriteShadows;
    // blob shadow strength follows how strong the sun is, with a floor from ambient occlusion
    this.blobBase = cfg.blobShadows ? THREE.MathUtils.clamp(0.28 + cfg.sunI * 0.35, 0.2, 0.62) * cfg.blobOpacity : 0;
    this.blobGroup.visible = enabled && cfg.blobShadows;
    for (const p of this.points) p.visible = enabled && cfg.pointLights;
    this.layoutBlobs();
  }

  addBlob(sprite, S) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.blobTex, transparent: true, depthWrite: false, opacity: 0.5,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false }));
    m.renderOrder = TIER.shadow; m.userData.noAO = true;
    this.blobGroup.add(m);
    const b = { mesh: m, sprite, S }; this.blobs.push(b); this.layoutBlobs(); return b;
  }
  removeBlob(b) { if (!b) return; this.blobGroup.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh.material.dispose(); this.blobs = this.blobs.filter(x => x !== b); }
  clearBlobs() { for (const b of this.blobs) { this.blobGroup.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh.material.dispose(); } this.blobs = []; }

  /** Position blobs under their sprites, pushed away from the sun; `lift` is the sprite's idle bob height. */
  layoutBlobs() {
    if (!this.sunDir) return;
    const away = new THREE.Vector3(-this.sunDir.x, 0, -this.sunDir.z);
    const len = away.length(); if (len > 1e-4) away.divideScalar(len); else away.set(0, 0, 0);
    const el = THREE.MathUtils.degToRad(this.cfg?.sunEl ?? 50);
    const cot = Math.min(1.6, 1 / Math.tan(Math.max(el, 0.15)));
    for (const b of this.blobs) {
      const S = b.S, g = b.ground;
      if (!g) { b.mesh.visible = false; continue; }
      b.mesh.visible = true;
      b.mesh.position.set(g.x + away.x * S * 0.16 * cot, g.y + S * 0.02, g.z + away.z * S * 0.16 * cot);
      b.mesh.rotation.y = Math.atan2(away.x, away.z);
      b.mesh.scale.set(S * 0.62, 1, S * 0.62 * (1 + Math.min(0.9, cot * 0.5)));   // long axis (local z) along the shadow
      b.mesh.material.opacity = this.blobBase * (b.fade ?? 1) / (1 + (b.lift || 0) / S * 2);
    }
  }

  update(time) {
    for (const p of this.points) {
      const f = 0.85 + 0.15 * Math.sin(time * 5 + p.userData.phase) + 0.08 * Math.sin(time * 13 + p.userData.phase * 2);
      p.intensity = this.cfg ? this.cfg.pointI * 1.2 * Math.PI * Math.pow(this.S, 1.6) * f : 0;
    }
  }

  /**
   * Shadow-caster quad for a sprite: faces the sun, uses texture alpha in the shadow pass only.
   * With `view` = {anim, entry, st, getFacing(), size?}, the shadow behaves like a real object: its frame is the view the
   * *sun* would see of the unit's facing (not the camera's), on its own texture, at a fixed upright size, so camera orbit
   * and the sprite projection tilt never change it. Without `view`, the caster mirrors the sprite's current frame.
   */
  addCaster(sprite, tex, view = null) {
    // (three copies map/alphaTest from the caster's own material into the shadow depth material)
    if (view) { tex = tex.clone(); tex.needsUpdate = true; view.st = view.st || {}; }
    const g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, colorWrite: false, depthWrite: false, side: THREE.DoubleSide }));
    m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
    m.castShadow = true; m.frustumCulled = false; m.renderOrder = -1; m.userData.noAO = true;
    this.casterGroup.add(m); const c = { mesh: m, sprite, view, tex }; this.casters.push(m); m.userData.rec = c; return c;
  }
  removeCaster(c) { if (!c) return; const m = c.mesh; this.casterGroup.remove(m); m.geometry.dispose(); m.material.dispose(); m.customDepthMaterial.dispose(); this.casters = this.casters.filter(x => x !== m); }
  clearCasters() { for (const m of this.casters) { this.casterGroup.remove(m); m.geometry.dispose(); m.material.dispose(); m.customDepthMaterial.dispose(); } this.casters = []; }
  /** Place casters at their sprites, facing the sun; mirror so the texture reads like the camera sees it. Returns a change signature. */
  layoutCasters(camera, nowMs = 0) {
    if (!this.sunDir) return '';
    const ry = Math.atan2(this.sunDir.x, this.sunDir.z), pr = new THREE.Vector3(Math.cos(ry), 0, -Math.sin(ry));
    const e = camera.matrixWorld.elements, flip = (pr.x * e[0] + pr.z * e[2]) < 0 ? -1 : 1;
    // the sun as a camera: looking along -sunDir; its right vector is the caster plane's +x (pr)
    const sunBasis = { fwd: new THREE.Vector3(-this.sunDir.x, 0, -this.sunDir.z).normalize(), right: pr };
    let sig = ry.toFixed(3) + flip;
    for (const m of this.casters) {
      const c = m.userData.rec, sp = c.sprite, cy = sp.center ? sp.center.y : 0;
      sp.updateWorldMatrix(true, false); this._wp.setFromMatrixPosition(sp.matrixWorld);   // sprites may sit inside a moving group
      const shift = (c.view && c.view.shift) || sp.userData.shift; if (shift) this._wp.sub(shift);   // the original's push toward the camera is not part of the object
      m.position.copy(this._wp); m.rotation.set(0, ry, 0);
      let t;
      if (c.view) {
        const v = c.view, r = idleFrame(v.anim, v.st, v.getFacing(), sunBasis, v.time ? v.time() : nowMs);
        if (r) setFrameUV(c.tex, v.entry, r.frame, r.mirror);
        const w = v.size ? v.size.w : Math.abs(sp.scale.x), h = v.size ? v.size.h : sp.scale.y;
        m.position.y -= cy * h; m.scale.set(w, h, 1); t = c.tex;
      } else {
        m.position.y -= cy * sp.scale.y; m.scale.set(sp.scale.x * flip, sp.scale.y, 1); t = sp.material.map;
      }
      sig += t.offset.x.toFixed(4) + t.offset.y.toFixed(4) + t.repeat.x.toFixed(4) + this._wp.x.toFixed(1) + this._wp.y.toFixed(2) + this._wp.z.toFixed(1) + cy.toFixed(3) + (m.visible ? 1 : 0);
    }
    return sig;
  }
}
