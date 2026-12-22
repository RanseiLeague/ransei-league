// Look: one object that owns the whole "modern look" for a battlefield scene and exposes applyLook(settings).
//
//   const look = new Look(renderer, scene, camera, { waterIds: [2], lavaIds: [1] });
//   look.setMap(meshRoot, model);                // after adding the OBJ mesh to the scene
//   const rec = look.makeUnit(sheetTexture, entry, S);  scene.add(rec.sprite); rec.ground = <Vector3>; look.addUnit(rec);
//   look.applyLook(settings);                    // any time; settings shape: fx/presets.js DEFAULTS
//   (unit sprites are tilted quads, oriented each frame by Look.render: fx/projection.js)
//   look.resize(w, h);  look.render(timeSeconds, dtSeconds);   // in place of renderer.render
//
// Pixel-art rules: textures are never resampled or recoloured. Nearest / sharp-bilinear / smooth are shader
// modes on the original texels; terrain light is multiply-style on the baked DS shading; sprites are never tinted,
// shaded or fogged, so in-focus sprite pixels equal the source pixels. Depth of field comes from the real depth buffer.
import * as THREE from 'three';
const LOW_PITCH = Math.sin(30 * Math.PI / 180);   // camera elevation below 30 degrees [G: modern option, the DS pitch is steeper]
import { dsMaterialOptions, dsAttrOf } from './dsmaterial.js';
import { pixelUniforms, patchTerrain, patchSprite, buildClassTexture, setGridUniforms, prepareTexture } from './pixelfilter.js';
import { Lighting } from './lighting.js';
import { QUAD_SCALE, spriteQuad } from './ground.js';
import { makeQuad, orientUnits, PROJECTION } from './projection.js';
import { cameraBasis } from './spriteanim.js';
import { patchFlatDepth, addSilhouette, removeSilhouette } from './spritedepth.js';
import { TIER, unitPush } from './spriteorder.js';
import { Atmosphere } from './atmosphere.js';
import { PostStack } from './post.js';
import { cocForPoint } from './dof.js';
import { DEFAULTS, merge } from './presets.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** Layer for overlay objects (rings, arrows, HP bars, cell marks, grid, labels, floating text). They are NOT part of the
 *  lit / post-processed scene: Look draws them after the post stack, straight to the screen, depth-tested against the
 *  scene depth, so they are never lit, sharpened or smoothed by SMAA/CAS. (Not layer 1/2: THREE.StereoCamera owns those.) */
export const OVERLAY_LAYER = 5;
/** Ground marks (tile highlights, rings, facing arrows, grid lines: every non-Sprite overlay) are NOT drawn on top: they stay in
 *  the scene pass, before silhouettes (1) and units (3), so the Pokemon always cover them, faded by uGroundAlpha (0 = hidden).
 *  Sprites (HP bars, numbers, labels, effects) keep the overlay layer and draw on top. */
export const groundUniforms = { uGroundAlpha: { value: 0.5 } };
function patchGround(m) {
  if (m.userData.ground) return;
  m.userData.ground = true; m.transparent = true; m.depthWrite = false; m.fog = false;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey?.bind(m);
  m.onBeforeCompile = (shader, r) => {
    prev?.call(m, shader, r);
    shader.uniforms.uGroundAlpha = groundUniforms.uGroundAlpha;
    shader.fragmentShader = 'uniform float uGroundAlpha;\n' +
      shader.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  gl_FragColor.a *= uGroundAlpha;');
  };
  m.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|gnd1';
  m.needsUpdate = true;
}
export function markOverlay(obj) {
  obj.traverse(o => {
    if (o.isSprite || !o.material) { o.layers.set(OVERLAY_LAYER); return; }
    o.layers.set(0);
    o.renderOrder = 0.5 + Math.min(Math.max(o.renderOrder, 0), 40) / 100;   // keeps their relative order, all below 1
    for (const m of [].concat(o.material)) patchGround(m);
  });
  return obj;
}

// writes the scene depth buffer into the screen's depth buffer (no colour), so overlays are occluded by terrain and sprites
const DEPTH_BLIT = new THREE.ShaderMaterial({
  uniforms: { tDepth: { value: null } },
  vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: 'uniform sampler2D tDepth; void main(){ gl_FragDepth = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r; gl_FragColor = vec4(0.0); }',
  colorWrite: false, depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth,
});

const MODES = { nearest: 0, sharp: 1, smooth: 2 };

export class Look {
  constructor(renderer, scene, camera, opts = {}) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    this.waterIds = opts.waterIds || [2]; this.lavaIds = opts.lavaIds || [1];
    this.s = merge(DEFAULTS, {});
    this.target = new THREE.Vector3();        // orbit target, for fog distance
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
    this.lighting = new Lighting(scene);
    this.atmo = new Atmosphere(scene);
    this.post = new PostStack(renderer, scene, camera);
    this.meshes = []; this.textures = []; this.units = [];
    this.focusPoint = null; this._fp = new THREE.Vector3(); this._fpInit = false; this.shadowSig = '';
    this.radius = 500; this.cls = null;
    this.projection = PROJECTION;             // sprite projection settings (fx/projection.js): Blend (default) or Flat
    this.split = null;                        // null = no A/B, else 0..1 x position of the divider
    this.line = true;
    this.w = 2; this.h = 2;
    this.dsTarget = null;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.stats = { water: 0, lava: 0, kind: 'dust' };
    this.post.build(); this.post.setSize(this.w, this.h, 1);
  }

  // ---------- map ----------
  setMap(meshRoot, model) {
    this.clearMap();
    this.model = model; this.meshRoot = meshRoot;
    const aniso = Math.min(this.s.pixel.aniso, this.maxAniso);
    meshRoot.traverse(o => {
      if (!o.isMesh) return;
      const src = Array.isArray(o.material) ? o.material : [o.material];
      const vc = !!o.geometry.attributes.color;
      const fx = { ds: [], modBasic: [], modLit: [] };
      for (const m of src) {
        if (m.map && !this.textures.includes(m.map)) { prepareTexture(m.map, { mips: true, aniso }); this.textures.push(m.map); }
        const opt = { name: m.name, map: m.map || null, color: m.color ? m.color.clone() : 0xffffff, ...dsMaterialOptions(dsAttrOf(meshRoot, m)), vertexColors: vc };
        fx.ds.push(patchTerrain(new THREE.MeshBasicMaterial(opt), pixelUniforms.ds, { lit: false }));
        fx.modBasic.push(patchTerrain(new THREE.MeshBasicMaterial(opt), pixelUniforms.mod, { lit: false }));
        const lit = patchTerrain(new THREE.MeshLambertMaterial(opt), pixelUniforms.mod, { lit: true });
        // the sun shadow is of the SOLID object: the ROM's polygons are one sided (open bottoms, block tops), and three draws a FrontSide caster's
        // shadow from its back faces only, so most of a bench's shadow was missing until the improved-camera toggle (_lowAngleBackFaces) turned the
        // materials double sided below 30 degrees (the shadow "came back" when the camera tilted). Always cast both faces: one shadow at every angle.
        lit.shadowSide = THREE.DoubleSide;
        fx.modLit.push(lit);
        m.dispose?.();
      }
      const arr = Array.isArray(o.material);
      o.userData.fx = { ds: arr ? fx.ds : fx.ds[0], modBasic: arr ? fx.modBasic : fx.modBasic[0], modLit: arr ? fx.modLit : fx.modLit[0] };
      o.receiveShadow = true;
      o.castShadow = !src.every(m => dsAttrOf(meshRoot, m)?.xl);     // translucent haze / steam planes cast no (alpha-tested, solid) shadow
      this.meshes.push(o);
    });
    const cls = buildClassTexture(model, this.waterIds, this.lavaIds);
    this.cls?.tex.dispose(); this.cls = cls;
    for (const u of [pixelUniforms.ds, pixelUniforms.mod]) { u.uClsTex.value = cls.tex; setGridUniforms(u, model); }
    const lavaCells = model.cells.filter(c => this.lavaIds.includes(c.terrain));
    this.lighting.setMap(model, lavaCells);
    this.atmo.setMap(model, cls.lava);
    this.radius = model.bounds().getSize(new THREE.Vector3()).length() * 0.5;
    this.stats = { water: cls.water, lava: cls.lava, kind: this.atmo.kind };
    this.applyLook(this.s);
  }
  /** The arena's own ROM sky (labs/shared/battlesky.js romSky) or null for the Clarity sky; applied with the next applyLook (setMap does it). */
  setRomSky(sky) { this.atmo.setRomSky(sky); }
  /** Polygon alpha of the map material `name` (0..1 = DS alpha / 31), as the game's NNS_G3dMdlSetMdlAlpha: 0 = not drawn (the material
   *  is skipped), below 1 translucent without depth writes (the material's own xlDepth bit is 0 for these), 1 = the material as loaded. */
  setMaterialAlpha(name, a) {
    for (const o of this.meshes) for (const set of Object.values(o.userData.fx || {})) for (const m of (Array.isArray(set) ? set : [set])) {
      if (m.name !== name) continue;
      const base = m.userData.alphaBase ??= { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite };
      m.visible = a > 0;
      m.transparent = a < 1 || base.transparent; m.opacity = a < 1 ? base.opacity * a : base.opacity; m.depthWrite = a < 1 ? false : base.depthWrite;
      m.needsUpdate = true;
    }
  }
  /** A floor decal of an object (labs/shared/props.js) shaded like the terrain under it: same light gain and sun shadows in the lit look
   *  (an unlit decal stayed full bright inside a wall's shadow), without the water / lava texel effects. */
  addDecal(o) {
    const m = o.material;
    prepareTexture(m.map, { mips: false, aniso: 1 });
    const opt = { map: m.map, alphaTest: m.alphaTest, side: m.side, polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits };
    o.userData.fx = { ds: patchTerrain(new THREE.MeshBasicMaterial(opt), pixelUniforms.ds, { lit: false, cls: false }),
      modBasic: patchTerrain(new THREE.MeshBasicMaterial(opt), pixelUniforms.mod, { lit: false, cls: false }),
      modLit: patchTerrain(new THREE.MeshLambertMaterial(opt), pixelUniforms.mod, { lit: true, cls: false }) };
    m.dispose();
    o.material = o.userData.fx.modBasic; o.receiveShadow = true; o.userData.decal = true;
    this.meshes.push(o);
  }
  removeDecal(o) {
    const i = this.meshes.indexOf(o); if (i < 0) return;
    this.meshes.splice(i, 1);
    for (const k of ['ds', 'modBasic', 'modLit']) o.userData.fx[k].dispose();
  }
  clearMap() {
    for (const o of this.meshes) {
      for (const k of ['ds', 'modBasic', 'modLit']) [o.userData.fx[k]].flat().forEach(m => m.dispose());
      if (!o.userData.decal) o.geometry.dispose();   // decals belong to the props (props.js disposes them)
    }
    for (const t of this.textures) t.dispose();
    this.meshes = []; this.textures = []; this.removeUnits();
  }

  // ---------- units ----------
  /** Create a unit sprite with pixel-filtered materials. `tex` is the unit's own clone of its sheet. `rec.sprite` is a quad Mesh
   *  with a Sprite-like `center` anchor; render() orients it every frame (fx/projection.js: Blend, or Flat =
   *  screen-parallel, exactly what THREE.Sprite drew). */
  makeUnit(tex, entry, S) {
    prepareTexture(tex, { mips: false, aniso: 1 });
    const flatMul = { value: unitPush(spriteQuad(entry).depth) / 38 };   // the species' decoded push (38, or 44 for the six large quads)
    const mk = u => patchFlatDepth(patchSprite(new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, transparent: true, blending: THREE.NoBlending, fog: false, side: THREE.DoubleSide }), u), flatMul);   // flat depth: fx/spritedepth.js
    const ds = mk(pixelUniforms.ds), mod = mk(pixelUniforms.mod);
    const sprite = makeQuad(mod);
    sprite.scale.set(S * entry.frame_w / entry.frame_h * QUAD_SCALE, S * QUAD_SCALE, 1);
    sprite.userData.noAO = true;
    // Draw order: opaque scene, then every unit's silhouette (renderOrder 1, tested against scenery only), then the units (3). Units are
    // in the transparent list only for that ordering (NoBlending, alpha-tested, depth-writing: pixels unchanged), so a Pokemon in
    // front of another simply covers its silhouette; only walls and terrain reveal one.
    sprite.renderOrder = TIER.unit;   // fx/spriteorder.js: items 2.5 < units 3 < figure 4
    const silhouette = addSilhouette(sprite);   // shows the unit where walls hide it
    return { sprite, silhouette, ds, mod, tex, S, texelH: S * QUAD_SCALE / entry.frame_h, phase: Math.random() * 6.28, baseY: 0, ground: null, blob: null };
  }
  /** `rec.managed = true` means the lab positions the sprite itself (parent groups, tweens): Look then only reads its
   *  world position (casters) and never writes it. `apply = false` skips re-applying the look (batch adds). */
  addUnit(rec, apply = true) {
    rec.baseY = rec.sprite.position.y;
    rec.blob = this.lighting.addBlob(rec.sprite, rec.S); rec.blob.ground = rec.ground;
    rec.caster = this.lighting.addCaster(rec.sprite, rec.tex, rec.shadowView || null);
    this.units.push(rec); if (apply) this.applyLook(this.s);
  }
  removeUnit(rec) {
    const i = this.units.indexOf(rec); if (i < 0) return;
    this.units.splice(i, 1);
    rec.sprite.parent?.remove(rec.sprite); removeSilhouette(rec.silhouette); rec.sprite.geometry.dispose(); rec.ds.dispose(); rec.mod.dispose(); rec.tex.dispose();
    this.lighting.removeBlob(rec.blob); this.lighting.removeCaster(rec.caster); this.lighting.shadowDirty = true;
  }
  removeUnits() {
    for (const u of this.units) { u.sprite.parent?.remove(u.sprite); u.sprite.geometry.dispose(); u.ds.dispose(); u.mod.dispose(); u.tex.dispose(); }
    this.units = []; this.lighting.clearBlobs(); this.lighting.clearCasters();
  }

  // ---------- settings ----------
  applyLook(settings) {
    const s = this.s = settings;
    const pm = pixelUniforms.mod;
    pm.uPxMode.value = MODES[s.pixel.mode] ?? 1;
    pm.uShimmer.value = s.water.shimmer ? s.water.amount : 0;
    const aniso = Math.min(s.pixel.aniso, this.maxAniso);
    if (this.textures.length && this.textures[0].anisotropy !== aniso) for (const t of this.textures) { t.anisotropy = aniso; if (t.image) t.needsUpdate = true; }
    this.lighting.apply(s.light, pm, s.light.enabled);
    this.atmo.apply(s.atmo, s.light, true);
    // sprite polish
    pm.uOutline.value = s.sprite.outline ? s.sprite.outlineStrength : 0;
    pm.uRim.value = s.sprite.rim ? s.sprite.rimStrength : 0;
    pm.uRimCol.value.set(s.light.sunColor);
    this._pr = Math.min(window.devicePixelRatio || 1, 3) * s.pixel.renderScale;
    this._sizeAll();
    this.post.apply(s);
  }

  resize(w, h) { this.w = w; this.h = h; this._sizeAll(); }
  _sizeAll() {
    const pr = this._pr || 1;
    this.renderer.setPixelRatio(pr); this.renderer.setSize(this.w, this.h, false);
    this.post.setSize(this.w, this.h, pr);
    const W = Math.round(this.w * pr), H = Math.round(this.h * pr);
    if (!this.dsTarget || this.dsTarget.width !== W || this.dsTarget.height !== H) {
      this.dsTarget?.dispose();
      this.dsTarget = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    }
  }

  // ---------- rendering ----------
  _setPass(pass) {
    const ds = pass === 'ds', lit = this.s.light.enabled;
    this.lighting.group.visible = !ds && lit;
    this.lighting.blobGroup.visible = !ds && lit && this.s.light.blobShadows;
    for (const o of this.meshes) { const f = o.userData.fx; o.material = ds ? f.ds : lit ? f.modLit : f.modBasic; }
    for (const u of this.units) u.sprite.material = ds ? u.ds : u.mod;
    this.atmo.bind(pass, this.camera.position.distanceTo(this.target), this.radius);
  }

  _animateUnits(time) {
    const s = this.s, L = this.lighting;
    for (const u of this.units) {
      let bob = 0;
      if (s.sprite.bob) bob = Math.round((0.5 + 0.5 * Math.sin(time * 2.4 + u.phase)) * s.sprite.bobAmount * 2) * u.texelH * 0.5;   // texel-snapped
      if (!u.managed) u.sprite.position.y = u.baseY + bob;
      if (u.blob) { u.blob.lift = bob; u.blob.ground = u.ground; }
    }
    L.layoutBlobs();
    this._casterSig = s.light.enabled && s.light.spriteShadows ? L.layoutCasters(this.camera, time * 1000) : '';
    // sun direction in screen space for the rim light, rounded to whole texels
    if (s.sprite.rim && L.sunDir) {
      const e = this.camera.matrixWorld.elements, right = new THREE.Vector3(e[0], e[1], e[2]), up = new THREE.Vector3(e[4], e[5], e[6]);
      const x = L.sunDir.dot(right), y = L.sunDir.dot(up), m = Math.max(Math.abs(x), Math.abs(y), 1e-4);
      pixelUniforms.mod.uRimDir.value.set(Math.round(x / m), Math.round(y / m));
    }
  }

  // ---------- focus / depth of field ----------
  /** Focus on a world point (clicked unit or cell). Switches focusMode to 'point'. */
  setFocusPoint(p) { this.focusPoint = p.clone(); this.s.dof.focusMode = 'point'; this._fpInit = false; }
  clearFocusPoint() { this.focusPoint = null; this.s.dof.focusMode = 'target'; }

  /** Push the DOF settings (in world units) into the pass uniforms; smooths the focus point. */
  _dofParams(dt, instant) {
    const d = this.s.dof, U = this.post.scenePass.U, cam = this.camera;
    const want = d.focusMode === 'point' && this.focusPoint ? this.focusPoint : this.target;
    if (!this._fpInit || instant) { this._fp.copy(want); this._fpInit = true; }
    else this._fp.lerp(want, 1 - Math.exp(-dt / 0.14));
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const diag = this.model ? this.model.bounds().getSize(new THREE.Vector3()).length() : this.radius * 2;
    U.uFocusPoint.value.copy(this._fp);
    U.uFocusDist.value = Math.max(1e-3, this._fp.clone().sub(cam.position).dot(fwd));
    U.uBandHalf.value = d.bandFrac * diag * 0.5;
    U.uTilt.value = d.mode === 'plane' ? 1 : 0;
    U.uPlaneN.value.copy(fwd).lerp(new THREE.Vector3(0, 1, 0), d.tilt).normalize();
    U.uAperture.value = d.enabled ? d.aperture : 0;
    U.uNearScale.value = d.nearScale; U.uFarScale.value = d.farScale; U.uMaxNear.value = d.maxNear; U.uMaxFar.value = d.maxFar;
    const px = (this.renderer.domElement.height || 800) / 900; U.uPxScale.value = px;
    U.uMaxFarH.value = d.maxFar * px * 0.5; U.uMaxNearH.value = d.maxNear * px * 0.5;
  }

  /** Circle of confusion (px, + far / - near) at a world point with the current focus; used by tests and readouts. */
  cocAt(p) { return cocForPoint(p, this.camera, this.post.scenePass.U); }

  /** Keep depth precision tight around the playfield. */
  _fitClip() {
    const d = this.camera.position.distanceTo(this.target), r = this.radius;
    const near = Math.max(d * 0.02, d - r * 2), far = d + r * 6;
    if (Math.abs(near - this.camera.near) > this.camera.near * 0.02 || Math.abs(far - this.camera.far) > this.camera.far * 0.02) {
      this.camera.near = near; this.camera.far = far; this.camera.updateProjectionMatrix();
    }
  }

  /** Improved-camera option [G]: the ROM's one-sided (front only) map polygons leave open backs (block tops, haze planes, tubes), invisible from
   *  behind at low pitch. Below LOW_PITCH (camera elevation above the horizon, well under the DS camera's fixed pitch) front-only materials are drawn
   *  double sided; at the original angles nothing changes (the DS never shows back faces, and back faces seen through open shapes would). */
  _lowAngleBackFaces() {
    const d = this.camera.getWorldDirection(new THREE.Vector3());
    const low = -d.y < LOW_PITCH;
    if (low === this._lowBack) return;
    this._lowBack = low;
    for (const o of this.meshes) {
      const fx = o.userData.fx; if (!fx) continue;
      for (const set of Object.values(fx)) for (const m of (Array.isArray(set) ? set : [set])) {
        if (m.userData.side0 === undefined) m.userData.side0 = m.side;
        m.side = low && m.userData.side0 === THREE.FrontSide ? THREE.DoubleSide : m.userData.side0;
        m.needsUpdate = true;
      }
    }
  }
  render(time, dt, opts = {}) {
    const r = this.renderer, s = this.s;
    pixelUniforms.mod.uTime.value = pixelUniforms.ds.uTime.value = time;
    this.camera.updateMatrixWorld();
    this._lowAngleBackFaces();
    this._fitClip(); this.camera.updateMatrixWorld();
    this.lighting.update(time); this.atmo.update(dt);
    orientUnits(this.units, this.camera, cameraBasis(this.camera), this.projection);
    this._animateUnits(time);
    this._dofParams(dt, !!opts.instant);
    this.post.sync?.();
    if (this._casterSig !== this.shadowSig) { this.shadowSig = this._casterSig; this.lighting.shadowDirty = true; }
    const abOn = this.split !== null;
    this.post.splitU.split.value = abOn ? this.split : -1;
    this.post.splitU.line.value = this.line ? 1 : 0;
    if (abOn) {
      this._setPass('ds');
      r.setRenderTarget(this.dsTarget); r.render(this.scene, this.camera); r.setRenderTarget(null);
      this.post.splitU.tDS.value = this.dsTarget.texture;
    }
    this._setPass('mod');
    groundUniforms.uGroundAlpha.value = this.showOverlay === false ? 0 : (this.groundAlpha ?? 0.5);   // ground marks (markOverlay)
    if (this.lighting.shadowDirty) { r.shadowMap.needsUpdate = true; this.lighting.shadowDirty = false; }
    const cam = this.camera, keep = cam.layers.mask;
    if (opts.draw) {
      // plain draw (stereo): the caller renders the scene itself with Look's materials; overlays go in the same pass
      if (this.showOverlay !== false) cam.layers.enable(OVERLAY_LAYER);
      opts.draw(r, this.scene, cam); cam.layers.mask = keep;
      return;
    }
    cam.layers.disable(OVERLAY_LAYER);
    this.post.composer.render(dt);
    if (this.showOverlay !== false) this._drawOverlay();   // false = board UI hidden (fx/uitoggle.js)
  }

  /** Overlay layer straight onto the screen after the post stack, depth-tested against the scene depth. */
  _drawOverlay() {
    const r = this.renderer, cam = this.camera, keep = cam.layers.mask;
    const depth = this.post.scenePass.sceneRT?.depthTexture;
    this._blit ||= new FullScreenQuad(DEPTH_BLIT);
    const ac = r.autoClear; r.autoClear = false; r.setRenderTarget(null); r.clearDepth();
    if (depth) { DEPTH_BLIT.uniforms.tDepth.value = depth; this._blit.render(r); }
    cam.layers.set(OVERLAY_LAYER);
    const bg = this.scene.background, fog = this.scene.fog; this.scene.background = null; this.scene.fog = null;
    r.render(this.scene, cam);
    this.scene.background = bg; this.scene.fog = fog;
    cam.layers.mask = keep; r.autoClear = ac;
  }

  /** PNG data URL of the current frame without the divider line. */
  screenshot() {
    const keep = this.line; this.line = false; this.render(performance.now() / 1000, 0); this.line = keep;
    return this.renderer.domElement.toDataURL('image/png');
  }

  setSplit(frac) { this.split = frac; }
}
