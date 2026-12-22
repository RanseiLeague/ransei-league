// Pure motion maths for rolling Boulders and Logs in the battle scene (no three.js, no DOM).
//
// DESIGN CHOICES, NOT ROM (owner, 2026-12-22): edge fall, cliff fall, sinking, breaking at an item box. Each replaces: a rolling Log
// stops at the board edge and stops before any registered object. The roll itself is the ROM's own motion (a linear lerp between cell points,
// 6 frames per cell for a Boulder, 4 for a Log); the fall speed is the ROM's Ball-drop speed (0.375 cells per frame, linear, no gravity).
// Numbers marked [G] are guesses made for the lab preview; the owner approved the presets.
//
// This file is a verbatim extract of labs/boulderlab/motion.js (the lab keeps its own copy); labs/boulderlab/rollphysics.parity.test.mjs fails if the two drift apart.
// Units: world units of the grid (cell size S = 100 in the ROM export, one height level = 25 = 0.25 cell), time in 60 Hz frames.
export const HZ = 60;
export const ROM = Object.freeze({ boulderFramesPerCell: 6, logFramesPerCell: 4, boulderJointFrames: 57 });
/** (a (n - t) + b t) / n */
export const romLerp = (a, b, t, n) => (a * (n - t) + b * t) / n;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp3 = (a, b, t, n) => [romLerp(a[0], b[0], t, n), romLerp(a[1], b[1], t, n), romLerp(a[2], b[2], t, n)];

export const HALF = Object.freeze({ boulder: 0.49, log: 0.47, logTarget: 0.24, box: 0.46, unit: 0.20 });   // log: the rolling Log (yawed, its length along the push); logTarget: a parked Log (facing 0, its length across the push)
export function originalPlan(kind, pts, cellLen = 0) {
  const n = pts.length - 1, segs = [];
  if (n < 1) return { frames: 0, at: () => ({ pos: pts[0], joint: null, seg: 0 }) };
  const cells = i => { if (!cellLen) return 1; const a = pts[i], b = pts[i + 1], h = Math.hypot(b[0] - a[0], b[2] - a[2]); return h / cellLen; };   // a short last step (stopping before a target) takes proportionally fewer frames
  if (kind === 'boulder') for (let i = 0; i < n; i++) segs.push({ a: pts[i], b: pts[i + 1], frames: Math.max(1, Math.round(ROM.boulderFramesPerCell * cells(i))) });
  else segs.push({ a: pts[0], b: pts[n], frames: Math.max(1, Math.round(ROM.logFramesPerCell * Array.from({ length: n }, (_, i) => cells(i)).reduce((x, y) => x + y, 0))) });   // Log: one command over the whole path
  const frames = segs.reduce((s, x) => s + x.frames, 0);
  return {
    frames,
    at(f) {
      f = clamp(f, 0, frames); let rest = f;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (rest <= s.frames || i === segs.length - 1) {
          const t = clamp(rest, 0, s.frames);
          const joint = kind === 'boulder' ? Math.min(ROM.boulderJointFrames - 1, Math.floor(ROM.boulderJointFrames * t / s.frames)) : null;
          return { pos: lerp3(s.a, s.b, t, s.frames), joint, seg: i };
        }
        rest -= s.frames;
      }
    },
  };
}

// ---------------------------------------------------------------- proposals: the fall
export function simulateFall({ kind, preset, S = 100, drop }) { return simulatePlain(kind, preset, S, drop); }

/** Nothing added to the ROM's own motion. Edge at the ROM speed (Boulder 6 / Log 4 frames per cell, the Boulder keeps its roll rate), then a straight descent
 *  at that same speed to the centre of the lower cell (a linear lerp like the commands 6 and 0x12 phase 0): no gravity, no bounce, no tumble, no roll-out. */
function simulatePlain(kind, preset, S, drop) {
  const fr = [], ev = [], boulder = kind === 'boulder', v = S / (boulder ? ROM.boulderFramesPerCell : ROM.logFramesPerCell), w = boulder ? 2 * Math.PI / ROM.boulderFramesPerCell : 0;
  drop = Math.max(drop, 1e-6);
  const push = (d, y, rot, vis = true) => fr.push({ d, y, rot, vis });
  let d = 0, rot = 0; push(0, 0, 0);
  if (kind === 'log' && preset === 'slide') {                      // the ROM Log slide: one cell in 4 frames along the straight line to the lower cell
    const n = ROM.logFramesPerCell; for (let i = 1; i <= n; i++) push(S * i / n, -drop * i / n, 0);
    ev.push({ f: 0, type: 'edge', d: 0, y: 0 }, { f: n, type: 'land', d: S, y: -drop });
  } else {
    while (d < S / 2 - 1e-9) { const nd = Math.min(S / 2, d + v); rot += w * (nd - d) / v; d = nd; push(d, 0, rot); }
    ev.push({ f: fr.length - 1, type: 'edge', d, y: 0 });
    const len = Math.hypot(S / 2, drop), T = Math.max(2, Math.round(len / v));
    for (let i = 1; i <= T; i++) { rot += w * (len / T) / v; push(S / 2 + (S / 2) * i / T, -drop * i / T, rot); }
    ev.push({ f: fr.length - 1, type: 'land', d: S, y: -drop });
    return plainEnd(fr, ev, preset, S, drop, T);
  }
  return plainEnd(fr, ev, preset, S, drop, ROM.logFramesPerCell);
}
function plainEnd(fr, ev, preset, S, drop, air) {
  const last = fr[fr.length - 1];
  if (preset === 'shatter' || preset === 'crush' || preset === 'topple-break') { ev.push({ f: fr.length - 1, type: 'break', d: last.d, y: last.y }); fr.push({ ...last, vis: false }); return finish(fr, ev, air); }
  for (let i = 0; i < 6; i++) fr.push({ ...last });
  ev.push({ f: fr.length - 1, type: 'rest', d: last.d, y: last.y });
  return finish(fr, ev, air);
}

function finish(fr, ev, airFrames) { return { frames: fr, events: ev, len: fr.length - 1, airFrames }; }
/** Sample a simulated fall at a (fractional) frame. */
export function sampleFall(sim, f) {
  const n = sim.len; f = clamp(f, 0, n); const i = Math.min(n - 1, Math.floor(f)), t = f - i, a = sim.frames[i], b = sim.frames[Math.min(n, i + 1)];
  return { d: a.d + (b.d - a.d) * t, y: a.y + (b.y - a.y) * t, rot: a.rot + (b.rot - a.rot) * t, vis: a.vis && (b.vis || t < 1) };
}

export const ABYSS = Object.freeze({ fallPerFrame: 0.375, depth: 40, bridgeDepth: 30, overhang: 0.35, arcReach: 0.5, arcFrames: 8, tipFrames: 10 });   // arcReach / arcFrames / tipFrames / overhang: [G]
/** Dissolve of a falling roller: alpha 1 until the fall is `from` of the way down, then a smooth ease to exactly 0 at the end of the fall (progress 1), when the roller is removed. Design choice, not ROM. */
export const FADE = Object.freeze({ from: 0.25 });
export function fadeAlpha(progress) { if (!(progress > FADE.from)) return 1; if (progress >= 1) return 0; const u = (progress - FADE.from) / (1 - FADE.from); return 1 - u * u * (3 - 2 * u); }
/** Fall progress (0..1) of an abyss frame: depth below the edge over the full fall depth. */
export const abyssProgress = (fr, S) => fr.y < 0 ? Math.min(1, -fr.y / (ABYSS.depth * S)) : 0;

/**
 * A roller pushed along a row of `n` cells, off the far edge, into the abyss. d = distance along the row from the first cell centre (world units), y = height (negative = down).
 * ROM parts: the roll speed (Boulder 6 / Log 4 frames per cell), the linear fall speed (command 0x12, 0.375 cells per frame, no gravity in the ROM). Guessed [G]: the 0.35 cell overhang
 * before it drops, the forward ease of `arc`, the slow-down and the Log's pitch of `tip`.
 */
export function simulateAbyss({ kind, preset, S = 100, n = 4, releaseD = null }) {
  const fr = [], ev = [], boulder = kind === 'boulder', v = S / (boulder ? ROM.boulderFramesPerCell : ROM.logFramesPerCell), w = boulder ? 2 * Math.PI / ROM.boulderFramesPerCell : 0;
  const edge = (n - 1) * S + S / 2, off = releaseD != null ? Math.max(edge, releaseD) : edge + ABYSS.overhang * S, vf = ABYSS.fallPerFrame * S, bottom = ABYSS.depth * S;
  let d = 0, y = 0, rot = 0; const push = (vis = true) => fr.push({ d, y, rot, vis });
  push();
  if (preset === 'tip') {                                          // slow over the last cell: speed falls linearly to 15 % of the roll speed
    const slowFrom = edge - S;
    while (d < slowFrom - 1e-9) { const nd = Math.min(slowFrom, d + v); rot += w * (nd - d) / v; d = nd; push(); }
    let sp = v; while (d < off - 1e-9) { sp = Math.max(0.15 * v, sp - v * 0.06); const nd = Math.min(off, d + sp); rot += w * (nd - d) / v; d = nd; push(); }
    ev.push({ f: fr.length - 1, type: 'edge' });
    for (let i = 1; i <= ABYSS.tipFrames; i++) { const u = i / ABYSS.tipFrames; rot += boulder ? w * 0.2 : 0; push(); if (!boulder) fr[fr.length - 1].rot = (Math.PI / 2) * u * u; }
  } else {
    while (d < off - 1e-9) { const nd = Math.min(off, d + v); rot += w * (nd - d) / v; d = nd; push(); }
    ev.push({ f: fr.length - 1, type: 'edge' });
  }
  if (preset === 'pivot') {                                        // [G] motion only: the body tips over the rim (nose down, easing to 50 deg), then gravity-like acceleration (fall speed 1x -> 3x the ROM Ball-drop speed) while the spin rate builds up; the Boulder just rolls faster
    const tipN = 12, d1 = d; let vy = vf, vx = v * 0.5, om = 0.04, i = 0;
    for (let k = 1; k <= tipN; k++) { const u = k / tipN, e = u * u * (3 - 2 * u); d = d1 + 0.35 * S * e; if (boulder) rot += w; else rot = (Math.PI * 0.28) * e; push(); }
    const rt = fr[fr.length - 1].rot;
    while (-y < bottom) { i++; vy = Math.min(3 * vf, vy + vf * 0.06); vx *= 0.985; y -= vy; d += vx; if (boulder) rot += w * (1 + i * 0.02); else { om = Math.min(0.32, om + 0.012); rot += om; } push(); }
    fr[fr.length - 1].vis = false; ev.push({ f: fr.length - 1, type: 'gone' });
    return { frames: fr, events: ev, len: fr.length - 1, airFrames: i };
  }
  if (preset === 'plunge') {                                       // [G] motion only: forward momentum fades slowly, the drop speeds up from the ROM fall speed to 3x it, the Log tumbles end over end
    let vy = vf, vx = v * 0.8, tum = 0, i = 0;
    while (-y < bottom) { i++; vy = Math.min(3 * vf, vy + vf * 0.03); vx *= 0.97; y -= vy; d += vx; if (boulder) rot += w * (1 + i * 0.01); else { tum = Math.min(0.3, tum + 0.012); rot += tum; } push(); }
    fr[fr.length - 1].vis = false; ev.push({ f: fr.length - 1, type: 'gone' });
    return { frames: fr, events: ev, len: fr.length - 1, airFrames: i };
  }
  const d0 = d, T = Math.ceil(bottom / vf), rot0 = fr[fr.length - 1].rot;
  for (let i = 1; i <= T; i++) {
    y = -vf * i; if (preset === 'arc') { const u = Math.min(1, i / ABYSS.arcFrames); d = d0 + ABYSS.arcReach * S * (1 - (1 - u) * (1 - u)); }
    if (boulder) rot += w; else rot = rot0;
    push(i < T);
  }
  ev.push({ f: fr.length - 1, type: 'gone' });
  return { frames: fr, events: ev, len: fr.length - 1, airFrames: T };
}
export const PUSH_PRESETS = ['water', 'sink', 'unit', 'log'];
/**
 * A roll along a row of cells (ROM motion, originalPlan) plus its end:
 *  water  (ROM)      rolls over the water cells (pass classes 2 and 3 do not stop a roller) and ends on the last cell, where it breaks (break effect of the type);
 *  sink   (proposal) same roll, then it sinks into the water and dissolves instead of breaking [G];
 *  unit   (ROM)      the Log branch includes the unit's cell (index 3) in the path and the roller breaks there;
 *  log    (ROM)      the Log branch does not stop before another Log: it rolls through that cell to the end of the row and breaks.
 * @param {{kind:'boulder'|'log', preset:string, S:number, pts:number[][]}} o  pts = cell points of the whole row
 */
export function pushTimeline({ kind, preset, S = 100, pts }) {
  const target = preset === 'unit' ? { idx: 3, half: HALF.unit } : preset === 'log' ? { idx: 3, half: HALF.logTarget } : null;
  let route = pts, at = null;
  if (target && target.idx < pts.length) {                         // stop before the target: the roller's front ends at the target's near face, the break effect plays at that contact point
    const a = pts[target.idx - 1], b = pts[target.idx], h = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, u = [(b[0] - a[0]) / h, (b[1] - a[1]) / h, (b[2] - a[2]) / h];
    const stop = Math.max(0, h - (HALF[kind] + target.half) * S), f = stop / h;
    route = [...pts.slice(0, target.idx), [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]];
    at = [b[0] - u[0] * target.half * S, b[1] - u[1] * target.half * S + (kind === 'boulder' ? 0 : 0), b[2] - u[2] * target.half * S];
  }
  const endIdx = route.length - 1, plan = originalPlan(kind, route, S), roll = plan.frames, sink = preset === 'sink', SINK = 40;
  const events = sink ? [{ f: roll, type: 'sink', idx: endIdx }] : [{ f: roll, type: 'break', idx: endIdx, at }];
  const frames = roll + (sink ? SINK : 45);
  return {
    plan, events, roll, frames, endIdx, route,
    at(f) {
      const r = plan.at(Math.min(f, roll)); let drop = 0, alpha = 1, vis = true;
      if (sink && f > roll) { const u = Math.min(1, (f - roll) / SINK); drop = 0.55 * S * u * u * (3 - 2 * u); alpha = fadeAlpha(0.25 + 0.75 * u); vis = u < 1; }
      if (!sink && f >= roll + 0.5) vis = false;                                   // the break: the roller is removed at the end of its roll (the break effect plays there)
      return { pos: r.pos, joint: r.joint, drop, alpha, vis };
    },
  };
}
