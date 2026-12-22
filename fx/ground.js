// Sprite grounding and placement: the original placement (placeSprite, decoded quad + bob) plus the optional contact mode: per-frame lowest-opaque-row tables measured from the sheet image at runtime (nothing hardcoded),
// the four grounding modes, a critically damped smoother, and flyer / swimmer classification.
//
// Offsets are in sprite texels measured UP from the frame's bottom edge: that is the THREE.Sprite anchor
// (center.y = offset / frame_h). offset 0 = frame edge; offset = frame_h-1-lowestRow = lowest opaque row rests on the floor.

export const MODES = [
  { id: 'edge',   label: 'Frame edge (DS)',    short: 'Edge',   hint: 'anchor at the frame bottom edge' },
  { id: 'static', label: 'Static lowest',      short: 'Static', hint: 'anchor at the lowest opaque row over all frames (current labs)' },
  { id: 'frame',  label: 'Per-frame contact',  short: 'Contact', hint: "anchor at this frame's lowest opaque row" },
  { id: 'smooth', label: 'Per-frame, smoothed', short: 'Smooth', hint: 'per-frame, eased with a critically damped spring' },
];

const tables = new WeakMap();
/** Lowest opaque row per frame (-1 for an empty frame). Alpha > 127 matches the sprite shader's alphaTest 0.5. */
export function lowestRows(image, entry) {
  if (tables.has(image)) return tables.get(image);
  const fw = entry.frame_w || 32, fh = entry.frame_h || 32, cols = entry.cols || 8, n = entry.frames || 1;
  const rows = new Array(n).fill(-1);
  try {
    const cv = document.createElement('canvas'); cv.width = image.width; cv.height = image.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(image, 0, 0);
    const px = ctx.getImageData(0, 0, image.width, image.height).data;
    for (let f = 0; f < n; f++) {
      const x0 = (f % cols) * fw, y0 = Math.floor(f / cols) * fh;
      scan: for (let y = fh - 1; y >= 0; y--)
        for (let x = 0; x < fw; x++) if (px[((y0 + y) * image.width + x0 + x) * 4 + 3] > 127) { rows[f] = y; break scan; }
    }
  } catch (e) { console.warn('lowestRows failed', e); }
  const t = { rows, fh, lowestAll: Math.max(...rows) };
  tables.set(image, t);
  return t;
}

/** Offset (texels above the frame bottom) that puts frame f's lowest opaque row on the floor. */
export function contactOffset(tbl, f) {
  const r = tbl.rows[Math.min(f, tbl.rows.length - 1)];
  return r < 0 ? 0 : tbl.fh - 1 - r;
}
export function staticOffset(tbl) { return tbl.lowestAll < 0 ? 0 : tbl.fh - 1 - tbl.lowestAll; }

/** Frames used by the idle sequences (front/back, plus right variants). */
export function idleFrames(anim) {
  const set = new Set();
  if (!anim) return [];
  for (const k of ['idleFront', 'idleBack', 'idleFrontRight', 'idleBackRight']) {
    const q = anim.sequences?.[anim[k]];
    if (q) for (const fr of q.frames) set.add(fr.tex);
  }
  return [...set].sort((a, b) => a - b);
}
/** How much the lowest row moves across the idle frames (texels), per idle sequence and overall. */
export function floatRange(tbl, anim) {
  const frames = idleFrames(anim).filter(f => tbl.rows[f] >= 0);
  if (!frames.length) return { range: 0, min: 0, max: 0, frames: 0 };
  let lo = 1e9, hi = -1e9;
  for (const f of frames) { lo = Math.min(lo, tbl.rows[f]); hi = Math.max(hi, tbl.rows[f]); }
  return { range: hi - lo, min: lo, max: hi, frames: frames.length };
}

/** Heuristic only: the real hover / swim rules are not decoded yet. Flying wins over Water (Gyarados). */
export function classify(pokeRow) {
  const t = pokeRow?.types || [];
  if (t.includes('Flying') || (pokeRow?.type_ids || []).includes(9)) return 'flyer';
  if (t.includes('Water') || (pokeRow?.type_ids || []).includes(2)) return 'swimmer';
  return 'grounded';
}

/** Critically damped spring on a scalar (texels). tau = settling time in seconds; 0 = no smoothing. */
export class Spring {
  constructor() { this.x = 0; this.v = 0; this.init = false; }
  reset(x) { this.x = x; this.v = 0; this.init = true; }
  step(target, dt, tau) {
    if (!this.init || tau <= 1e-4) { this.reset(target); return this.x; }
    const w = 6 / tau;                         // ~99% settled after tau
    const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n;
    for (let i = 0; i < n; i++) {              // semi-implicit Euler, small steps: stable for w*h << 1
      const a = w * w * (target - this.x) - 2 * w * this.v;
      this.v += a * h; this.x += this.v * h;
    }
    return this.x;
  }
}

// ---------- shared by the labs that place units ----------
// Real data (docs/rules/movement.md), all read at runtime from the player's own decoded tables:
//   Pokemon.json   per species: hover / bob_state / can_swim ... (tools/tables.py post_movement)
//   SpriteBob.json the idle bob table, SpriteAnchor.json the model quad per species (BMD0 vertices)
const DECODED = new URL('../_out/data/decoded/', import.meta.url).href;   // relative to fx/, not the page
let motionRows = new Map();           // Pokemon name -> decoded Pokemon.json row
let bobStates = [];                   // SpriteBob.json states[]
let quads = new Map();                // PAC index -> { bottom, depth } in model units (quad is 100 high)
const getJson = async name => { try { const r = await fetch(DECODED + name); return r.ok ? await r.json() : null; } catch { return null; } };
export async function loadMotionData() {
  const [rows, bob, anchor] = await Promise.all([getJson('Pokemon.json'), getJson('SpriteBob.json'), getJson('SpriteAnchor.json')]);
  motionRows = new Map((rows || []).map(p => [p.name, p]));
  bobStates = bob?.states || [];
  quads = new Map((anchor || []).map(a => [a.pac_index, { bottom: -a.y[0], depth: a.z[0] }]));
  return motionRows.size;
}
/** 'ground' | 'flyer' | 'swimmer', from the decoded flags: hover (Flying type, or Levitate in slot 1) -> flyer, Water type ->
 *  swimmer. Falls back to the type heuristic when Pokemon.json predates the flags. */
export function unitMotionClass(entry) {
  const row = motionRows.get(entry.name);
  if (row && 'hover' in row) return row.hover ? 'flyer' : row.can_swim ? 'swimmer' : 'ground';
  const c = classify(row);
  return c === 'grounded' ? 'ground' : c;
}
/** Terrain 2 is deep water (the hazard Water types may enter). `cell` is a GridModel cell or null. */
export const WATER_TERRAIN = 2, LAVA_TERRAIN = 1;
export function isWaterCell(cell) { return !!cell && cell.terrain === WATER_TERRAIN; }

// ---------- the original sprite placement (docs/rules/movement.md section 6) ----------
/** Quad size relative to a cell: the 100-unit model quad drawn at scale 163/4096 = 99.5 mesh units, a cell is 100. */
export const QUAD_SCALE = 163 / 4096 * 100 / 4;   // 3.98 engine units of a 4.0-unit cell = 0.995
/** The model quad of a species: its bottom edge sits `bottom` units below the stand point and the quad plane is `depth` units in
 *  front of it (out of a 100-unit quad / cell). Two variants exist: 7 / 38 for most, 22 / 44 for six large sprites. */
export function spriteQuad(entry) { return quads.get(entry.index) || { bottom: 7, depth: 38 }; }
const SIN72 = Array.from({ length: 72 }, (_, i) => Math.round(Math.sin(2 * Math.PI * i / 72) * 10000));   // the game's 72-step sine
/** Game frames per second for the bob clock (the counter advances once per update; 60 Hz assumed). */
export const BOB_HZ = 60;
/** Idle hover + bob height in CELLS (multiply by the cell size) at time tMs; `phase` (frames) desynchronises units like the
 *  game's random start value. 0 for the 169 species without a bob. Formula. */
export function spriteBob(entry, tMs, phase = 0) {
  const row = motionRows.get(entry.name), st = bobStates[row ? row.bob_state : 3];
  if (!st || !st.period) return 0;
  const t = Math.floor(tMs * BOB_HZ / 1000 + phase) % st.period;
  let v = st.amp * SIN72[Math.floor(t * 72 / st.period)] / 10000;
  if (row.bob_state === 2) v = Math.max(v, 0);
  return (v + st.base) * st.scale / 4096 / 4;          // 20.12 engine units; a cell is 4.0 engine units
}
/** Deterministic per-unit bob phase in frames (any string / number key). */
export function bobPhase(key) {
  let h = 2166136261; for (const ch of String(key)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h % 360;
}
/** Place a unit sprite the original way inside its parent (whose origin is the stand point: cell centre at the centre height).
 *  Sets sprite.center.y (feet `bottom` units below the stand point), lifts it by the bob, and pushes it `depth` units toward the
 *  camera (the original draws the quad in front of the cell; we billboard, so "in front" follows the camera). Returns the world
 *  offset of that push in `out` so shadows can ignore it. `toCam` = horizontal unit vector from the target toward the camera. */
export function placeSprite(sprite, entry, S, { frame = 0, tbl = null, cell = null, tMs = 0, phase = 0, toCam = null, lift = 0, out = null, camPos = null } = {}) {
  const q = spriteQuad(entry), fh = entry.frame_h || 32;
  const off = anchorConfig.mode === 'contact' && tbl ? groundOffset(tbl, frame, unitMotionClass(entry), cell) : q.bottom / 100 * fh;
  sprite.center.y = off / fh;
  const seat = anchorConfig.mode === 'original' && anchorConfig.seat && camPos ? seatLift(sprite, q, fh, tbl, camPos) * S / 100 : 0;
  sprite.position.y = lift + seat + spriteBob(entry, tMs, phase) * S;
  // The DS camera is orthographic, so its +38 push along the line of sight only biases depth, it never moves the sprite on screen
  // (docs/rules/movement.md 7). With flat sprite depth (fx/spritedepth.js, bias 38) that is reproduced exactly, so the push is
  // depth-only by default; anchorConfig.push = 'move' moves the quad toward the camera instead (the earlier approximation).
  const d = anchorConfig.mode === 'contact' || anchorConfig.push !== 'move' || !toCam ? 0 : q.depth / 100 * S;
  sprite.position.x = toCam ? toCam.x * d : 0; sprite.position.z = toCam ? toCam.z * d : 0;
  if (out) out.set(sprite.position.x, 0, sprite.position.z);
  return off;
}
/** Seating below the DS's 45 degrees [port adaptation, anchorConfig.seat]: the original quad's feet hang `bottom` units below the
 *  stand point (22 for the six large quads), which the fixed 45-degree orthographic camera only ever shows as "lower on screen".
 *  With flat sprite depth (fx/spritedepth.js: one depth, `depth` units toward the camera) flat ground hides a pixel d units below
 *  the floor when d cos^2(e) > depth sin(e), e = camera elevation over the stand point. So at low free-camera angles the feet
 *  vanish into the floor. Lift the sprite just enough that its lowest opaque row (over all frames: the sheet's static anchor,
 *  else the quad bottom) stays visible. 0 whenever the original geometry already shows the feet (always at 45 degrees and up for
 *  every species), so the ROM look is unchanged there. Returns model units (cell = 100). */
function seatLift(sprite, q, fh, tbl, camPos) {
  const dip = q.bottom - (tbl ? staticOffset(tbl) : 0) * 100 / fh;     // how far the lowest opaque texel hangs below the floor
  if (dip <= 0 || !sprite.parent) return 0;
  const m = sprite.parent.matrixWorld.elements;                            // the stand point
  const dx = camPos.x - m[12], dy = camPos.y - m[13], dz = camPos.z - m[14];
  const e = Math.atan2(dy, Math.hypot(dx, dz));
  if (e >= Math.PI / 4) return 0;
  const shown = e <= 0 ? 0 : q.depth * Math.sin(e) / (Math.cos(e) ** 2);  // depth below the floor that flat ground cannot hide
  return Math.max(0, dip - shown);
}
/** Horizontal unit vector from the orbit target toward the camera. */
export function towardCamera(camera, target, out) {
  out.set(camera.position.x - target.x, 0, camera.position.z - target.z);
  return out.lengthSq() < 1e-9 ? out.set(0, 0, 1) : out.normalize();
}

/** Contact offset in texels above the frame bottom for the frame shown, honouring the exemptions:
 *  flyers always, swimmers while on a water cell, use the static (lowest over all frames) anchor; everyone else rests the
 *  current frame's lowest opaque row on the floor. Whole texels, no smoothing. */
export function groundOffset(tbl, frame, motion, cell) {
  const fixed = motion === 'flyer' || (motion === 'swimmer' && isWaterCell(cell));
  return fixed ? staticOffset(tbl) : contactOffset(tbl, frame);
}

// ---------- sprite anchoring: THE hook ----------
/** Default 'original' = the DS way (decoded quad: feet 7 units below the cell-centre height, quad in front of the cell, idle
 *  bob from the table). 'contact' = per-frame contact with the flyer / swimmer exemptions above, no push (an option only). */
export const anchorConfig = { mode: 'original', push: 'depth', seat: true };   // seat: seatLift above (port adaptation, off = ROM placement at every angle)

/** Anchor offset in sprite texels measured UP from the frame's bottom edge (sprite.center.y = offset / frame_h).
 *  ctx = { tbl: lowestRows table of the sheet, cell: GridModel cell under the unit (or null), motion: unitMotionClass(entry) }. */
export function spriteAnchor(entry, frame, ctx) {
  if (anchorConfig.mode === 'contact') return groundOffset(ctx.tbl, frame, ctx.motion, ctx.cell);
  return spriteQuad(entry).bottom / 100 * (entry.frame_h || 32);
}
