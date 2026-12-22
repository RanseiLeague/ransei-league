// DS polygon attributes of a ROM material -> three.js material options. The attributes come from the NSBMD material's POLYGON_ATTR word,
// exported per mesh as <stem>.ds.json by tools/models.py material_attrs (docs/formats/models.md "Polygon attributes"):
//  * cull: bit 6 render back, bit 7 render front -> 3 DoubleSide, 2 FrontSide, 1 BackSide, 0 not drawn (exported winding = DS winding, CCW front).
//  * xl (translucent polygon: alpha < 31, or a modulate-mode A3I5 / A5I3 texture): the GX draws it after every opaque polygon and blends it;
//    its pixels write depth only with xlDepth (bit 11). Texels of alpha 0 are never drawn.
//  * opaque: 1-bit texel alpha (palette colour 0 transparent), so the usual 0.5 alpha test is exact.
//  * depth test: the GX passes a pixel only when it is strictly nearer (depthEq bit 14 clear, all battle materials), three.js defaults to less-or-equal.
//    It matters where a translucent map overlay lies exactly on an opaque prop drawn before it (Hot Spring water and map01_00_05a at +5, Oasis and
//    map08_00_10a at 0): the DS rejects the overlay's equal-depth pixels, so the prop shows.
// Not modelled (no prop or map needs it for a visible difference yet): decal mode's texture-over-vertex-colour blend, the per-polygon-ID rule that stops
// a translucent pixel blending over one of the same ID, the GX order of translucent polygons (the battle uses manual sort = submission order, SWAP_BUFFERS = 1; three sorts them by distance), depth test 'equal' (unused).
import * as THREE from 'three';

const SIDES = [THREE.FrontSide, THREE.BackSide, THREE.FrontSide, THREE.DoubleSide];

/** Options for one material (`a` = its ds.json entry). Without attributes: the old default (double sided, alpha tested). */
export function dsMaterialOptions(a) {
  if (!a) return { side: THREE.DoubleSide, alphaTest: 0.5 };
  const o = { side: SIDES[a.cull], alphaTest: 0.5, depthFunc: THREE.LessDepth };
  if (a.cull === 0) o.visible = false;
  if (a.xl) Object.assign(o, { transparent: true, depthWrite: !!a.xlDepth, alphaTest: 0.01, opacity: a.alpha > 0 && a.alpha < 31 ? (a.alpha + 1) / 32 : 1 });
  return o;
}

/** The ds.json entry of a source material (by its MTL name) under a loaded mesh root (`root.userData.ds`, set by loadMesh). */
export function dsAttrOf(root, mat) { return root?.userData?.ds?.[mat?.name]; }
