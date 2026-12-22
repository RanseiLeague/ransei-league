// Regression: map materials must cast the sun shadow from BOTH faces at every camera angle (fx/look.js). Three draws a FrontSide caster's shadow from
// back faces only, so the ROM's one-sided meshes (bench on 38_02) lost most of their shadow until _lowAngleBackFaces made them double sided below 30 deg.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const src = readFileSync(new URL('./look.js', import.meta.url), 'utf8');
assert(/lit\.shadowSide = THREE\.DoubleSide/.test(src), 'lit map materials must set shadowSide = DoubleSide');
assert(!/shadowSide\s*=[^;]*low/.test(src), 'shadowSide must not depend on the camera pitch');
console.log('shadowside test ok');
