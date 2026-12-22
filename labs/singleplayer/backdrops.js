// World backdrops: the ROM 'event backdrops' (StlEventBg, 83 GBCS records, exported by tools/stills.py to _out/stills/stills/stl_event_bg/NNN.png).
// Title = record 23 (the 528 x 208 two-screen panorama). Stages use records 0..22.
// STATUS: the stage mapping below is PROPOSED (chosen by eye + the type order, NOT read from the ROM). Edit one row, reload, see it.
// Records 0..16 follow the 17 type kingdoms in the same order as the battle maps (MAP00..MAP16 = Normal, Fire, Water, Electric, Grass, Ice, Fighting, Poison, Ground, Flying, Psychic, Bug, Rock, Ghost, Dragon, Dark, Steel)
// and their art matches (ice cave = 5, purple haze = 7, crystal = 10, teal machinery = 16); that is why a stage takes the record of its leader's first type.
// No ROM address links a backdrop id to a scene or stage that we found (searched docs/formats and the event scripts); so the table is `chosen`.
export const TITLE_BACKDROP = 23;
/** stage (0..7 Gym 1..8, 8..11 Elite 1..4, 12 Champion) -> record. status: 'proposed' until the user signs off the doc. */
export const STAGE_BACKDROPS = { status: 'proposed', source: 'chosen', rows: [
  { stage: 0,  theme: 'Bug / Steel',          id: 11 },
  { stage: 1,  theme: 'Electric',              id: 3 },
  { stage: 2,  theme: 'Water',                id: 2 },
  { stage: 3,  theme: 'Grass',                 id: 4 },
  { stage: 4,  theme: 'Fire / Flying',         id: 1 },
  { stage: 5,  theme: 'Rock',                   id: 12 },
  { stage: 6,  theme: 'Ice / Flying',         id: 5 },
  { stage: 7,  theme: 'Fighting',             id: 6 },
  { stage: 8,  theme: 'Ghost / Dragon',              id: 13 },
  { stage: 9,  theme: 'Psychic / Fighting',     id: 10 },
  { stage: 10, theme: 'Ground / Rock',          id: 8 },
  { stage: 11, theme: 'Steel / Rock',            id: 16 },
  { stage: 12, theme: 'Dragon / Electric',     id: 22 },
] };
export const backdropFor = stage => STAGE_BACKDROPS.rows.find(r => r.stage === stage)?.id ?? null;
/** The backdrop of a run's stage. With type leaders (core RunData.leaders) the leader of a stage is drawn per seed, so the record is the DRAWN type's (record i = type i, see above); the Champion keeps 22.
 *  The stage table above is the fallback (no roster). It is shown from the arrival at the area on, the same moment the area name is (the rail never shows it for areas not reached). */
export function backdropForRun(core, D, run, stage = run.stage) {
  const l = D?.leaders && core?.stageLeader ? core.stageLeader(D, run.seed, stage) : null;
  return l ? (l.champion ? 22 : l.type) : backdropFor(stage);
}
/** Screens drawn over a stage backdrop (title uses 23, everything else keeps the tiled ROM menu background). */
export const WORLD_SCREENS = new Set(['map', 'shop', 'event', 'wild', 'reward', 'evolution', 'evoreveal', 'army', 'recruit', 'gamecorner', 'gift', 'legend']);
const URL = id => `../../_out/stills/stills/stl_event_bg/${String(id).padStart(3, '0')}.png`;
const SIZE = { 23: [528, 208] };
let layer = null, cur = null;
/** Paint record `id` (or nothing) on the fixed layer behind #app: whole-number scale (never smoothed), centred, covering the window. */
export function applyBackdrop(id) {
  layer ||= document.getElementById('bg'); if (!layer) return;
  if (id == null) { layer.style.backgroundImage = 'none'; cur = null; return; }
  const [w, h] = SIZE[id] ?? [272, 208], k = Math.max(1, Math.ceil(Math.max(innerWidth / w, innerHeight / h)));
  layer.style.backgroundImage = `url(${URL(id)})`; layer.style.backgroundSize = `${w * k}px ${h * k}px`; cur = id;
}
addEventListener('resize', () => { if (cur != null) applyBackdrop(cur); });
