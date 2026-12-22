// Settings schema defaults and look presets. One flat-ish JSON object drives everything (see Look.applyLook).
import { LIGHT_PRESETS } from './lighting.js';

export const DEFAULTS = {
  version: 2,
  pixel: { mode: 'sharp', aniso: 16, renderScale: 1, aa: 'smaa' },       // mode: nearest | sharp | smooth; aa: none | smaa
  camera: { mode: 'default' },             // 'diorama' = lower, closer framing so the depth of field reads (HD-2D presets)
  light: {
    enabled: true, preset: 'day', ...LIGHT_PRESETS.day,
    strength: 1,                             // 0 = baked DS shading only, 1 = full multiply-style sun/fill
    keyGain: 0.12,                           // how far surfaces facing the sun may rise above the baked texel colour
    terrainTint: 0,                          // 0 = lit ground keeps the exact texel colour, 1 = sun colour cast on terrain
    level: 1,                                // <1 brightens, >1 darkens the lit reference (night)
    shadows: true, shadowSoft: 1.5, shadowRes: 4096,
    spriteShadows: true,                     // real shadows from sprite alpha (sun-facing caster quads)
    blobShadows: false, blobOpacity: 1,
    pointLights: false, pointI: 1,
  },
  dof: {
    enabled: false, mode: 'depth',           // depth: CoC from view distance; plane: CoC from distance to a tilted focal plane
    focusMode: 'target',                     // target: orbit target (smoothed) | point: clicked unit / cell
    aperture: 40, nearScale: 0.35, farScale: 1, maxFar: 26, maxNear: 8,
    bandFrac: 0.9,                           // focus band width as a fraction of the map diagonal (sharp slab around the focus)
    tilt: 0.6,                               // plane mode: 0 = plain depth, 1 = focal plane lies on the ground
    bokeh: 1, debug: false,
  },
  post: {
    bloom: false, bloomStrength: 0.25, bloomRadius: 0.5, bloomThreshold: 1.1,   // threshold is linear HDR: only true highlights
    cas: false, casStrength: 0.5,
    vignette: false, vigStrength: 0.15, vigSoft: 0.6,
  },
  tone: { exposure: 1 },
  atmo: { sky: true, fog: 0, particles: false, particleAmount: 1, particleCount: 300 },   // fog: far background only
  water: { shimmer: true, amount: 0.6 },
  sprite: { outline: false, outlineStrength: 0.85, rim: false, rimStrength: 0.6, bob: false, bobAmount: 1 },
};

export function clone(o) { return JSON.parse(JSON.stringify(o)); }
export function merge(base, patch) {
  const out = clone(base);
  const walk = (a, b) => { for (const k of Object.keys(b || {})) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') walk(a[k], b[k]); else a[k] = b[k]; } };
  walk(out, patch); return out;
}

const OFF = {
  pixel: { mode: 'nearest', aa: 'none', renderScale: 1 },
  light: { enabled: false, shadows: false, spriteShadows: false, blobShadows: false, pointLights: false },
  dof: { enabled: false, debug: false },
  post: { bloom: false, cas: false, vignette: false },
  tone: { exposure: 1 },
  atmo: { sky: false, fog: 0, particles: false },
  water: { shimmer: false },
  sprite: { outline: false, rim: false, bob: false },
};

const CLARITY = {
  pixel: { mode: 'sharp', aa: 'smaa' },
  light: { enabled: true, preset: 'day', ...LIGHT_PRESETS.day, strength: 1, shadows: true, spriteShadows: true, blobShadows: false },
  post: { cas: true, casStrength: 0.5 },
  atmo: { sky: true, fog: 0 },
  water: { shimmer: true, amount: 0.5 },
};

export const PRESETS = {
  'DS Original': { label: 'DS Original', patch: OFF },
  'Clarity': { label: 'Clarity', patch: CLARITY },
  'HD-2D Focus': { label: 'HD-2D Focus', patch: merge(CLARITY, {
    dof: { enabled: true, mode: 'depth', aperture: 70, nearScale: 0.6, farScale: 1, bandFrac: 0.3 },
    camera: { mode: 'diorama' },
    post: { bloom: true, bloomStrength: 0.2 },
    atmo: { fog: 0.15 },
  }) },
  'HD-2D Golden': { label: 'HD-2D Golden', patch: merge(CLARITY, {
    light: { preset: 'golden', ...LIGHT_PRESETS.golden, terrainTint: 0.6, keyGain: 0.2, shadowSoft: 1.5 },
    dof: { enabled: true, mode: 'depth', aperture: 70, nearScale: 0.6, farScale: 1, bandFrac: 0.3 },
    camera: { mode: 'diorama' },
    post: { bloom: true, bloomStrength: 0.3, bloomThreshold: 1.1 },
    atmo: { fog: 0.15, particles: false },
  }) },
  'Night': { label: 'Night', patch: merge(CLARITY, {
    light: { preset: 'night', ...LIGHT_PRESETS.night, level: 2.2, terrainTint: 0.5, keyGain: 0.3, pointLights: true, pointI: 1 },
    dof: { enabled: true, mode: 'depth', aperture: 50, nearScale: 0.5, farScale: 1, bandFrac: 0.4 },
    camera: { mode: 'diorama' },
    post: { bloom: true, bloomStrength: 0.3, bloomThreshold: 1.1 },
    atmo: { fog: 0.1, particles: false },
  }) },
};

/** Complete settings for a named preset (DS Original keeps the other values at their defaults, features off). */
export function presetSettings(name) { return merge(DEFAULTS, PRESETS[name].patch); }
