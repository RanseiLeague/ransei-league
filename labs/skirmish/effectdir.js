// Direction of oriented move effects versus the camera orbit. Pure math, no three.js (tested in tools/test_effectdir.mjs).
//
// ROM facts [C code read]: the effect manager draws in DS SCREEN space (particles are 2D quads around a screen position, section 4). A directional key (key2) is spawned
// with a handle ANGLE (20.12 degrees, y-down screen) from a 4-entry table indexed by the CAMERA-RELATIVE facing c = = (facing + view) mod 4
// ((view + facing) mod 4; ROM view v = camera yaw 22.5 + 90 v): table {45, 100, -135, -80} or {140, 80, 320, 270} (spawn style 8).
// The ROM camera only has 4 yaws (22.5 + 90 v degrees, pitch 45). Reading the table against the projection of the four ground axes at those yaws shows the convention:
// angle = screen direction of travel + 90 degrees (effects are authored pointing up: Dragon Rage 138 has radial angle -90) plus a small per-facing residual.
// Generalisation to ANY orbit: theta = (screen angle of the world direction under the actual camera) + 90 + residual(c), residual interpolated between the four ROM
// facings by the world direction's continuous camera-relative index. Identical to the table at the 4 ROM views, follows the world direction in between.
export const TABLE_KEY2 = [45, 100, -135, -80], TABLE_STYLE8 = [140, 80, 320, 270];
const R = Math.PI / 180, wrap = a => ((a % 360) + 540) % 360 - 180;
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
/** Camera-relative ground azimuth (degrees, 0 = screen right, 90 = toward the viewer) of a world direction; cam = {right, forward} unit vectors (forward = view direction). */
export function groundAzimuth(d, cam) {
  const r = norm2(cam.right.x, cam.right.z), t = norm2(-cam.forward.x, -cam.forward.z);
  return Math.atan2(d.x * t[0] + d.z * t[1], d.x * r[0] + d.z * r[1]) / R;
}
const norm2 = (x, z) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
/** Screen angle (y down, degrees) of a ground azimuth seen at camera pitch `pitch` degrees (the ground is foreshortened by sin(pitch)). */
export const phiOf = (alpha, pitch = 45) => Math.atan2(Math.sin(pitch * R) * Math.sin(alpha * R), Math.cos(alpha * R)) / R;
/** Screen angle (y down, degrees) of a world direction under the camera {right, up}. */
export const screenAngle = (d, cam) => Math.atan2(-dot(d, cam.up), dot(d, cam.right)) / R;
/** Azimuth of ROM facing c (0 = -z / north, 1 = +x, 2 = +z, 3 = -x) at ROM view 0 (yaw 22.5 degrees): 292.5 + 90 c. */
export const romAzimuth = c => 292.5 + 90 * c;
/** ROM view index (0..3) of a camera yaw in degrees (view i while yaw < 22.5 + 90 i + 45). */
export function romView(yawDeg) { const y = ((yawDeg % 360) + 360) % 360; for (let i = 0; i < 4; i++) if (y < 67.5 + 90 * i) return i; return 0; }
/** Residual of table entry c: what the ROM table adds to "travel direction + 90" at its own view (pitch 45). */
export const residual = (table, c) => wrap(table[c] - 90 - phiOf(romAzimuth(c), 45));
/** Continuous camera-relative facing index (0..4) of a ground azimuth. */
export const facingIndex = alpha => (((alpha - 292.5) / 90) % 4 + 4) % 4;
/** Handle angle (degrees) for a directional key whose travel direction is the world vector `d`, under camera `cam` = {right, up, forward}.
 *  At a ROM view and a grid direction it returns table[c] exactly (mod 360). */
export function effectAngle(table, d, cam) {
  const alpha = groundAzimuth(d, cam), cf = facingIndex(alpha), i = Math.floor(cf) % 4, f = cf - Math.floor(cf), a = residual(table, i), b = residual(table, (i + 1) % 4);
  return screenAngle(d, cam) + 90 + a + f * wrap(b - a);
}
/** ROM camera at yaw (degrees), pitch 45: unit vectors {right, up, forward} (pos = target + (cos p sin yaw, sin p, cos p cos yaw)). */
export function romCamera(yawDeg, pitchDeg = 45) {
  const y = yawDeg * R, p = pitchDeg * R, pos = { x: Math.cos(p) * Math.sin(y), y: Math.sin(p), z: Math.cos(p) * Math.cos(y) };
  const forward = { x: -pos.x, y: -pos.y, z: -pos.z }, right = { x: Math.cos(y), y: 0, z: -Math.sin(y) };
  const up = { x: -Math.sin(p) * Math.sin(y), y: Math.cos(p), z: -Math.sin(p) * Math.cos(y) };
  return { right, up, forward };
}
