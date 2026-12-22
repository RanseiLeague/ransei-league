// Pre-battle splash of a run battle: what it shows (pure, no DOM; tested in splashplan.test.mjs). DESIGN CHOICE, NOT ROM.
// Shown: the enemy's Pokémon (species only), the side's role, the leader's portrait (gym / elite / champion / rival) and the player's own team. Never: moves, stats, levels, counts, types, theme or map names.
import { encounterOf } from '../prebattle/splash.js';

/** Trainer, gym, elite, champion and rival battles get the splash. A wild encounter is not a battle node in the run (flow.js isBattle) and never reaches here; a request of kind 'wild' is refused anyway. */
export const splashApplies = request => !!request && request.kind !== 'wild' && Array.isArray(request.enemy) && request.enemy.length > 0;
/** -> { kind, leader (warlord id for the portrait | null), enc } ; rival fights name the rival's warlord, gym / elite / champion their leader, a plain trainer shows its first unit's warrior (portrait only). */
export function sideOf(request, run, nameOf = id => '') {
  const rival = request.rival !== undefined, kind = rival ? 'rival' : request.kind === 'trainer' || ['gym', 'elite', 'champion'].includes(request.kind) ? request.kind : 'trainer';
  const leader = rival ? (run?.rival?.warlord ?? null) : kind === 'trainer' ? null : request.leader ?? null, ok = leader != null && leader >= 0;
  // A plain trainer has no leader: the portrait is the warrior of the FIRST enemy unit (user decision 2026-12-21); the plate stays 'Trainer' (the warrior is not named).
  const lead = request.enemy?.[0]?.warlord, face = ok ? leader : kind === 'trainer' && lead != null && lead >= 0 ? lead : null;
  return { kind, leader: face, enc: encounterOf(kind, ok ? nameOf(leader) : '') };
}
/** The Pokémon of each side as species ids (unit specs -> species). */
export const speciesOf = units => (units ?? []).map(u => u.species).filter(s => s !== undefined);
/** The run's own team on the splash: the whole army (levels) or the request's player list, at most 6. */
export const mineOf = (request, run) => speciesOf(run?.levels && run.army?.length ? run.army : request.player).slice(0, 6);
