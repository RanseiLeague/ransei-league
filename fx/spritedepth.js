// Sprite depth fixes for a free camera (the DS camera was fixed, so its flat unit cards never visibly cut into walls).
//
// 1. Flat depth: every pixel of a unit sprite gets the depth of ONE point, its anchor (the stand point after placement), pulled
//    `bias` units toward the camera. The card then behaves like a paper cut-out standing at that point: walls and slopes beside
//    or behind the unit can no longer slice through it, while geometry that is really between the camera and the unit still
//    hides it. Works for THREE.Sprite and for mesh quads (the anchor is the object's origin either way). Pixels are untouched.
// 2. Hidden silhouette: a copy of the sprite drawn only where SCENERY is nearer than the sprite (depthFunc Greater; it is drawn
//    before any unit, so another Pokemon in front covers it instead of revealing it),
//    as a dark grey screen-door mesh (or its side colour), so a unit behind a wall stays visible as a silhouette. It is drawn in the scene pass
//    (after the opaque scene, against its real depth); the overlay pass's copied depth did not compare reliably for 'greater'.
//
// Usage: Look.makeUnit does both for every unit (rec.silhouette); labs may recolour it with setSilhouetteColor;
// spriteDepth.flat / .bias / .silhouette / .silhouetteOpacity are live settings (call applySpriteDepth() after changing them).
import * as THREE from 'three';

export const spriteDepth = { flat: true, bias: 38,   // 38 = the original quad's push toward the camera (model units, cell = 100); per species x patchFlatDepth mul
  silhouette: true, silhouetteOpacity: 0.7,
  // silhouette look: dark grey diamond mesh (screen-door dither) by default; team = the unit's side colour instead of grey
  silhouetteDither: true, silhouetteGrey: 0.22, silhouetteTeam: false, silhouetteScale: 6, silhouetteWidth: 0.3 };
export const depthUniforms = { uFlatDepth: { value: 1 }, uFlatBias: { value: 38 } };
const silUniforms = { uSilGrey: { value: 0.22 }, uSilTeam: { value: 0 }, uSilDither: { value: 1 }, uSilScale: { value: 6 }, uSilWidth: { value: 0.3 } };
const silhouettes = new Set();

const FLAT_VERT = /* glsl */`
  {
    vec3 fdO = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;          // the anchor: sprite position / quad pivot
    vec4 fdA = projectionMatrix * viewMatrix * vec4(fdO + uFlatBias * uFlatMul * normalize(cameraPosition - fdO), 1.0);
    gl_Position.z = mix(gl_Position.z, fdA.z / fdA.w * gl_Position.w, uFlatDepth);
  }
  #include <logdepthbuf_vertex>`;

/** Give a sprite material the flat (single-point) depth. Chains any existing onBeforeCompile (pixel filter patch).
 *  `mul` scales the bias for this material: the species' own decoded push / 38 (44 / 38 for the six large-quad species,
 *  fx/ground.js spriteQuad). A uniform object may be passed to share it (the silhouette reuses its unit's). */
export function patchFlatDepth(material, mul = 1) {
  if (material.userData.flatDepth) return material;
  const flatMul = typeof mul === 'object' ? mul : { value: mul };
  material.userData.flatMul = flatMul;
  const prev = material.onBeforeCompile, prevKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev.call(material, shader, renderer);
    Object.assign(shader.uniforms, depthUniforms); shader.uniforms.uFlatMul = flatMul;
    shader.vertexShader = 'uniform float uFlatDepth;\nuniform float uFlatBias;\nuniform float uFlatMul;\n' +
      shader.vertexShader.replace('#include <logdepthbuf_vertex>', FLAT_VERT);
  };
  material.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|fd2';
  material.userData.flatDepth = true;
  return material;
}

/** Silhouette of a unit quad (fx/projection.js makeQuad): a child mesh sharing the quad's geometry and texture, so it follows
 *  position, anchor, tilt, bob and frame; drawn only where scenery is nearer than the sprite. Flat dark grey (or the team colour,
 *  material.color) as a diagonal diamond mesh in screen pixels, like the screen-door silhouettes of later Nintendo games. */
const SIL_FRAG = /* glsl */`
  #include <map_fragment>
  if (sampledDiffuseColor.a < 0.5) discard;                      // the sprite's own shape (alpha test on the texel, not on opacity)
  diffuseColor = vec4(mix(vec3(uSilGrey), diffuse, uSilTeam), opacity);
  if (uSilDither > 0.5) {                                        // keep only thin diagonal lines: a diamond lattice, uSilScale px apart
    vec2 sp = gl_FragCoord.xy / uSilScale;
    float a = fract((sp.x + sp.y) * 0.5), b = fract((sp.x - sp.y) * 0.5);
    if (min(min(a, 1.0 - a), min(b, 1.0 - b)) > uSilWidth * 0.5) discard;
  }`;
export function addSilhouette(quad, color = 0x7fd8ff) {
  const mat = patchFlatDepth(new THREE.MeshBasicMaterial({ map: quad.material.map, color, transparent: true, side: THREE.DoubleSide,
    opacity: spriteDepth.silhouetteOpacity, depthWrite: false, depthTest: true, depthFunc: THREE.GreaterDepth, fog: false }), quad.material.userData.flatMul || 1);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    prev(shader, r);
    Object.assign(shader.uniforms, silUniforms);
    shader.fragmentShader = 'uniform float uSilGrey, uSilTeam, uSilDither, uSilScale, uSilWidth;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', SIL_FRAG);
  };
  mat.customProgramCacheKey = () => 'silh3';
  const s = new THREE.Mesh(quad.geometry, mat);
  s.renderOrder = 1;                               // before every unit (renderOrder 3, fx/look.js makeUnit)
  s.frustumCulled = false; s.visible = spriteDepth.silhouette;
  s.raycast = () => {};                            // never picked
  s.userData.noAO = true; s.castShadow = s.receiveShadow = false;
  quad.add(s);
  silhouettes.add(s);
  return s;
}
export function removeSilhouette(s) { if (!s) return; s.parent?.remove(s); s.material.dispose(); silhouettes.delete(s); }
/** Silhouette colour of a unit (e.g. its side colour). */
export function setSilhouetteColor(s, color) { if (s) s.material.color.set(color); }

/** Push the live settings to the shaders and silhouettes. */
export function applySpriteDepth() {
  depthUniforms.uFlatDepth.value = spriteDepth.flat ? 1 : 0;
  depthUniforms.uFlatBias.value = spriteDepth.bias;
  const U = silUniforms, d = spriteDepth;
  U.uSilGrey.value = d.silhouetteGrey; U.uSilTeam.value = d.silhouetteTeam ? 1 : 0; U.uSilDither.value = d.silhouetteDither ? 1 : 0;
  U.uSilScale.value = d.silhouetteScale; U.uSilWidth.value = d.silhouetteWidth;
  for (const s of silhouettes) { s.visible = d.silhouette; s.material.opacity = d.silhouetteOpacity; }
}
