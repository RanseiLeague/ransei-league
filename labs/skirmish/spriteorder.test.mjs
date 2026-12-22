// node labs/skirmish/spriteorder.test.mjs : unit vs item / figure draw order is camera independent (fx/spriteorder.js)
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { TIER, itemPush, unitPush, drawsOver, ITEM_PUSH_MAX } from '../../fx/spriteorder.js';
// three has no node resolution in this repo (browser import map): use a local copy when present
const cands = ['_site/conquest/vendor/three/build/three.module.js', '_site/_cache/three-0.160.0/package/build/three.module.js'].map(p => resolve(p)).filter(existsSync);
if (!cands.length) { console.log('spriteorder: three not found locally, camera sweep skipped'); process.exit(0); }
const THREE = await import(pathToFileURL(cands[0]).href);
let n = 0; const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } n++; };
ok(TIER.ground < TIER.silhouette && TIER.silhouette < TIER.shadow && TIER.shadow < TIER.item && TIER.item < TIER.unit && TIER.unit < TIER.figure && TIER.figure < TIER.effect, 'tier order');
for (const sp of [38, 44, 50]) for (let z = 0; z <= 80; z += 2) ok(unitPush(sp) > itemPush(z), `push ${sp} vs ${z}`);
ok(itemPush(0) === 38 && itemPush(99) === ITEM_PUSH_MAX, 'item push clamp');
ok(drawsOver({ tier: TIER.unit, push: unitPush(38) }, { tier: TIER.item, push: itemPush(20) }), 'drawsOver');
// flat depth as the shader computes it (fx/spritedepth.js FLAT_VERT): anchor pulled `push` toward the camera, NDC z
const flatZ = (cam, anchor, push) => { const dir = cam.position.clone().sub(anchor).normalize(); return anchor.clone().addScaledVector(dir, push).project(cam).z; };
let checks = 0;
for (const zoom of [0.5, 1, 2, 4]) for (let a = 0; a < 360; a += 15) for (const pitch of [25, 45, 70]) for (const h of [0, 20, 55]) {   // h: raised cell
  const t = new THREE.Vector3(250, h, 250), r = 600 / zoom, p = pitch * Math.PI / 180, y = a * Math.PI / 180;
  const cam = new THREE.PerspectiveCamera(30, 1.6, 10, 5000);
  cam.position.set(t.x + r * Math.cos(p) * Math.sin(y), t.y + r * Math.sin(p), t.z + r * Math.cos(p) * Math.cos(y)); cam.lookAt(t); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  for (const z0 of [0, 20, 38, 44, 60]) for (const sp of [38, 44]) {
    const zi = flatZ(cam, t, itemPush(z0)), zu = flatZ(cam, t, unitPush(sp));
    ok(zu < zi, `unit not nearer: angle ${a} zoom ${zoom} pitch ${pitch} h ${h} z0 ${z0}`);   // same cell: the unit wins the depth test even if drawn first
    const dirV = t.clone().sub(cam.position).setY(0).normalize();
    const behind = t.clone().addScaledVector(dirV, 100), front = t.clone().addScaledVector(dirV, -100);
    ok(zu < flatZ(cam, behind, itemPush(z0)), 'item one cell behind stays behind the unit');
    ok(flatZ(cam, front, itemPush(z0)) < zu, 'item one cell in front still covers the unit'); checks++;
  }
}
console.log('spriteorder ok', n, 'asserts,', checks, 'camera cases');
