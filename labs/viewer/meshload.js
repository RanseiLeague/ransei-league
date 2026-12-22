// Shared battlefield helpers: OBJ/MTL mesh loading, material variants, texture filtering,
// disposal and the isometric camera framing. Used by the viewer and the skirmish lab.
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { attachMapAnim, attachMapJoint } from './mapanim.js';
import { dsMaterialOptions, dsAttrOf } from '../../fx/dsmaterial.js';

/** Load a map mesh. `dataRoot` ends with '/', `entry.mesh` is relative to it. When the entry has an `anim`, the map
 *  animation is bound to the result (`obj.userData.mapAnim`, see mapanim.js); call tickMapAnim() each frame.
 *  The ROM polygon attributes of its materials (<stem>.ds.json next to the OBJ, fx/dsmaterial.js) go to `obj.userData.ds` when present. */
export async function loadMesh(dataRoot, entry) {
  const url = dataRoot + entry.mesh, dir = url.slice(0, url.lastIndexOf('/') + 1);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const text = await res.text();
  const mtlName = (text.match(/^\s*mtllib\s+(.+?)\s*$/m) || [])[1];
  const objLoader = new OBJLoader();
  if (mtlName) {
    const mtlLoader = new MTLLoader().setPath(dir).setResourcePath(dir);
    try { objLoader.setMaterials(await mtlLoader.loadAsync(mtlName)); }
    catch (e) { console.warn('MTL failed, using plain material', e); }
  }
  const obj = objLoader.parse(text);
  try { const r = await fetch(url.replace(/\.obj$/, '.ds.json')); if (r.ok) obj.userData.ds = await r.json(); } catch { /* older export: defaults */ }
  await attachMapAnim(dataRoot, entry, obj);
  await attachMapJoint(dataRoot, entry, obj);                       // MAP34_02's BCA0 (moving shape)
  return obj;
}

/** Build unlit/lit material variants for every mesh (stored in userData.variants). */
export function prepareMaterials(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const make = (src, Ctor) => {
      const m = new Ctor({ map: src.map || null, color: src.color ? src.color.clone() : 0xffffff,
        ...dsMaterialOptions(dsAttrOf(root, src)), vertexColors: !!o.geometry.attributes.color });
      if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
      return m;
    };
    const basics = mats.map(m => make(m, THREE.MeshBasicMaterial));
    const lits = mats.map((m, i) => { const l = make(m, THREE.MeshLambertMaterial); l.map = basics[i].map; return l; });
    const pick = a => Array.isArray(o.material) ? a : a[0];
    o.userData.variants = { basic: pick(basics), lit: pick(lits) };
  });
}

/** Apply smooth/lit toggles to a prepared mesh tree. */
export function applyTextureFilter(root, smooth, lit) {
  if (!root) return;
  root.traverse(o => {
    if (!o.isMesh) return;
    const v = o.userData.variants;
    o.material = lit ? v.lit : v.basic;
    for (const m of [v.basic, v.lit].flat()) {
      const t = m.map; if (!t) continue;
      t.magFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
      t.minFilter = smooth ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
      t.generateMipmaps = smooth; t.anisotropy = smooth ? 4 : 1; t.needsUpdate = true;
      m.needsUpdate = true;
    }
  });
}

export function disposeGroup(g) {
  g.traverse(o => { o.geometry?.dispose(); const v = o.userData?.variants;
    if (v) for (const m of [v.basic, v.lit].flat()) { m.map?.dispose(); m.dispose(); } });
  g.clear();
}

/** Isometric-ish framing: 45 degrees around, ~50 degrees elevation. Returns {center, dist}. */
/** The battlefield's box: the grid bounds plus the mesh vertices standing over the grid footprint (+0.35 cell). Backdrops (Arena stands,
 *  sky / sea panels far outside the grid) are left out, so they do not shrink the stage on screen (same rule as labs/draft/stagepreview.js). */
export function battlefieldBox(root, model) {
  const bb = model.bounds(), box = bb.clone(), m = model.S * 0.35, v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh) return;
    const a = o.geometry.attributes.position, st = Math.max(1, Math.floor(a.count / 6000));
    for (let i = 0; i < a.count; i += st) {
      v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld);
      if (v.x >= bb.min.x - m && v.x <= bb.max.x + m && v.z >= bb.min.z - m && v.z <= bb.max.z + m) box.expandByPoint(v);
    }
  });
  return box;
}

export function frameCamera(camera, controls, root, model) {
  const box = model ? battlefieldBox(root, model) : new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1);
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const dist = (radius / Math.sin(Math.min(fov, camera.aspect * fov) / 2)) * 1.25;
  controls.target.copy(center);
  const az = Math.PI / 4, el = THREE.MathUtils.degToRad(50);
  camera.position.copy(center).add(new THREE.Vector3(
    Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist));
  camera.near = dist / 100; camera.far = dist * 10; camera.updateProjectionMatrix();
  controls.minDistance = dist * 0.1; controls.maxDistance = dist * 4;
  controls.update();
  return { center, dist };
}
