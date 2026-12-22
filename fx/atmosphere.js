// Atmosphere: gradient sky background, distance haze, and procedural ambient particles
// (snow on cold maps, embers over lava, dust motes otherwise). Everything is generated in code.
import * as THREE from 'three';

import { skyStops } from '../labs/shared/battlesky.js';

function skyTexture(top, horizon, rom = null) {
  const cv = document.createElement('canvas'); cv.width = 4; cv.height = 256;
  const g = cv.getContext('2d'), grd = g.createLinearGradient(0, 0, 0, 256);
  const st = skyStops(rom);   // the game's own battle sky (Map.dat): three stops; else the Clarity two-colour sky
  if (st) for (const q of st) grd.addColorStop(q.at, q.color); else { grd.addColorStop(0, top); grd.addColorStop(0.55, horizon); grd.addColorStop(1, horizon); }
  g.fillStyle = grd; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t;
}
function dotTexture(soft) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 32;
  const g = cv.getContext('2d'), grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(soft ? 0.3 : 0.7, 'rgba(255,255,255,0.8)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Atmosphere {
  constructor(scene) {
    this.scene = scene; this.cfg = null; this.kind = 'dust';
    this.dsBackground = new THREE.Color(0x14171f);
    this.sky = null;
    this.points = null; this.vel = null; this.n = 0; this.box = new THREE.Box3(); this.S = 100;
    this.dot = dotTexture(true);
    this.fog = new THREE.Fog(0xffffff, 1, 10000);
  }

  /** Choose the particle kind from the terrain ids on the map. */
  setMap(model, lavaCount) {
    this.S = model.S; this.box = model.bounds();
    const ids = new Set(model.cells.map(c => c.terrain));
    this.kind = lavaCount > 0 ? 'embers' : (ids.has(19) || ids.has(5)) ? 'snow' : 'dust';
    this._build();
  }

  _build() {
    if (this.points) { this.scene.remove(this.points); this.points.geometry.dispose(); this.points.material.dispose(); this.points = null; }
    const count = this.cfg?.particleCount ?? 300, k = this.kind, S = this.S, b = this.box;
    this.n = count;
    const pos = new Float32Array(count * 3), vel = new Float32Array(count * 4);
    const sz = b.getSize(new THREE.Vector3());
    this.top = S * 2.6;
    for (let i = 0; i < count; i++) {
      pos[i * 3] = b.min.x + Math.random() * sz.x; pos[i * 3 + 1] = Math.random() * this.top; pos[i * 3 + 2] = b.min.z + Math.random() * sz.z;
      vel[i * 4 + 3] = Math.random() * 6.28;
    }
    this.vel = vel;
    const additive = k === 'embers';
    const mat = new THREE.PointsMaterial({
      map: this.dot, size: S * (k === 'snow' ? 0.17 : k === 'embers' ? 0.13 : 0.1), sizeAttenuation: true, transparent: true, depthWrite: false,
      opacity: k === 'dust' ? 0.35 : 0.9, color: k === 'embers' ? 0xff8a3a : k === 'snow' ? 0xffffff : 0xfff0d0,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: false });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.points = new THREE.Points(g, mat); this.points.frustumCulled = false; this.points.userData.noAO = true;
    this.points.renderOrder = 5;
    this.points.visible = !!(this.cfg && this.cfg.particles);
    this.scene.add(this.points);
  }

  /** The arena's ROM sky {top, mid, bottom} (labs/shared/battlesky.js) or null = Clarity sky. Takes effect with the next apply(). */
  setRomSky(sky) { this.romSky = sky || null; }

  /** cfg = settings.atmo, light = LIGHT preset values for sky colours (settings.light) */
  apply(cfg, light, enabled) {
    const rebuild = !this.cfg || this.cfg.particleCount !== cfg.particleCount;
    this.cfg = cfg;
    this.enabled = enabled;
    if (cfg.sky) {
      this.sky?.dispose();
      this.sky = skyTexture(light.skyTop, light.skyHorizon, this.romSky);
    }
    this.fogColor = new THREE.Color(light.fogColor);
    if (rebuild && this.points) this._build();
    if (this.points) {
      this.points.visible = cfg.particles;
      this.points.material.opacity = (this.kind === 'dust' ? 0.35 : 0.9) * (cfg.particleAmount ?? 1);
      if (this.kind === 'snow' && light.sunEl < 15) this.points.material.color.set(0xdde6ff);
    }
  }

  /** Switch scene state for a render pass. */
  bind(pass, camDist, radius) {
    const sc = this.scene, c = this.cfg;
    if (pass === 'ds' || !this.enabled || !c) {
      sc.background = this.dsBackground; sc.fog = null;
      if (this.points) this.points.visible = false;
      return;
    }
    sc.background = c.sky && this.sky ? this.sky : this.dsBackground;
    if (c.fog > 0) {
      this.fog.color.copy(this.fogColor);
      // far background only: starts beyond the playfield, never over the battle area
      this.fog.near = camDist + radius * 1.1;
      this.fog.far = this.fog.near + radius * (7 - 5.5 * Math.min(1, c.fog));
      sc.fog = this.fog;
    } else sc.fog = null;
    if (this.points) this.points.visible = c.particles;
  }

  update(dt) {
    if (!this.points || !this.cfg?.particles) return;
    const p = this.points.geometry.attributes.position, a = p.array, v = this.vel, b = this.box, S = this.S;
    const k = this.kind, top = this.top, t = performance.now() / 1000;
    for (let i = 0; i < this.n; i++) {
      const ph = v[i * 4 + 3];
      let x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
      if (k === 'snow') { y -= S * 0.22 * dt; x += Math.sin(t * 0.7 + ph) * S * 0.06 * dt + S * 0.04 * dt; z += Math.cos(t * 0.6 + ph) * S * 0.05 * dt; }
      else if (k === 'embers') { y += S * (0.25 + 0.2 * Math.sin(ph * 3)) * dt; x += Math.sin(t * 1.3 + ph) * S * 0.12 * dt; z += Math.cos(t * 1.1 + ph) * S * 0.1 * dt; }
      else { y += Math.sin(t * 0.4 + ph) * S * 0.03 * dt; x += Math.sin(t * 0.3 + ph * 2) * S * 0.05 * dt; z += Math.cos(t * 0.25 + ph) * S * 0.05 * dt; }
      if (y < 0) y += top; else if (y > top) y -= top;
      if (x < b.min.x) x = b.max.x; else if (x > b.max.x) x = b.min.x;
      if (z < b.min.z) z = b.max.z; else if (z > b.max.z) z = b.min.z;
      a[i * 3] = x; a[i * 3 + 1] = y; a[i * 3 + 2] = z;
    }
    p.needsUpdate = true;
  }
}
