// WARRIOR PASSIVES (design choice, NOT ROM): every warrior carries ONE small flat passive that works while the warrior is held by a Pokemon (levels runs only).
// Authored per warrior in data/design/warrior_passives.json (keyed by BaseBushou group, so rank II keeps it), turned into `GameData.passives` / `RunData.passives` (warrior record id -> passive id) by parseWarriorPassives.
// Every value is a constant of PASSIVE_VALUES (tuning knobs); no passive stacks with itself. Battle hooks live where the rule is read (battle.ts, damage.ts, status.ts, movement.ts); run hooks in run.ts / xp.
// Battle passives apply only when Rules.levels is on, so the ROM-rules path and its goldens are untouched.
import type { BattleState, GameData, Unit } from './types.ts';

export const PASSIVE_IDS = ['vigor', 'edge', 'hide', 'sharp_eye', 'swift_start', 'scavenger', 'steady', 'climber', 'anchor'] as const;
export type PassiveId = typeof PASSIVE_IDS[number];

/** Tuning knobs (design values table). */
export const PASSIVE_VALUES = {
  vigorPct: 5,         // +5% max HP (at least +1)
  edgePct: 5,          // +5% damage dealt
  hidePct: 5,          // -5% damage taken
  sharpEyeAcc: 10,     // first attack of each battle: +10 accuracy (percentage points on the final hit chance)
  swiftStartStages: 1, // the battle starts with Speed +1
  scavengerDiv: 8,     // KO of an enemy: heal 1/8 max HP
  climberHeight: 1,    // +1.0 climb height (HEIGHT_UNIT = 100)
} as const;

export interface PassiveInfo { id: PassiveId; name: string; text: string; /** where it acts (all battle-only since the user dropped Quick Study / Wealth, 2026-11-21) */ scope: 'battle' }
export const PASSIVES: Readonly<Record<PassiveId, PassiveInfo>> = {
  vigor: { id: 'vigor', name: 'Vigor', scope: 'battle', text: `Max HP +${PASSIVE_VALUES.vigorPct}%.` },
  edge: { id: 'edge', name: 'Edge', scope: 'battle', text: `Deals ${PASSIVE_VALUES.edgePct}% more damage.` },
  hide: { id: 'hide', name: 'Hide', scope: 'battle', text: `Takes ${PASSIVE_VALUES.hidePct}% less damage.` },
  sharp_eye: { id: 'sharp_eye', name: 'Sharp Eye', scope: 'battle', text: `The first attack of each battle has +${PASSIVE_VALUES.sharpEyeAcc} accuracy.` },
  swift_start: { id: 'swift_start', name: 'Swift Start', scope: 'battle', text: 'Starts each battle with Speed +1.' },
  scavenger: { id: 'scavenger', name: 'Scavenger', scope: 'battle', text: `Heals 1/${PASSIVE_VALUES.scavengerDiv} of its max HP when it defeats a Pokemon.` },
  steady: { id: 'steady', name: 'Steady', scope: 'battle', text: 'The first status ailment of each battle is blocked.' },
  climber: { id: 'climber', name: 'Climber', scope: 'battle', text: `Climbs ${PASSIVE_VALUES.climberHeight} height more.` },
  anchor: { id: 'anchor', name: 'Anchor', scope: 'battle', text: 'Cannot be knocked back.' },
};
export const isPassiveId = (x: unknown): x is PassiveId => typeof x === 'string' && (PASSIVE_IDS as readonly string[]).includes(x);
/** Display name / text of a passive id ('' for an unknown or absent one). */
export const passiveName = (id: string | null | undefined): string => (id && isPassiveId(id) ? PASSIVES[id].name : '');
export const passiveText = (id: string | null | undefined): string => (id && isPassiveId(id) ? PASSIVES[id].text : '');

/** The passive of a warrior record in a passives table (RunData.passives / GameData.passives), null when none. */
export function passiveOfWarrior(passives: Record<number, string> | undefined, warlord: number): PassiveId | null {
  const p = warlord >= 0 ? passives?.[warlord] : undefined;
  return isPassiveId(p) ? p : null;
}
/** The unit's passive in a battle: only under Rules.levels, only while it holds a warrior (Unit.warlord >= 0). */
export function passiveOf(s: Pick<BattleState, 'rules' | 'data'>, u: Pick<Unit, 'warlord'>): PassiveId | null {
  return s.rules.levels ? passiveOfWarrior(s.data.passives, u.warlord) : null;
}
export const hasPassive = (s: Pick<BattleState, 'rules' | 'data'>, u: Pick<Unit, 'warlord'>, id: PassiveId): boolean => passiveOf(s, u) === id;

/** Vigor: the max HP with the +5% (at least +1). */
export const vigorHp = (maxHp: number): number => maxHp + Math.max(1, Math.floor((maxHp * PASSIVE_VALUES.vigorPct) / 100));
/** Scavenger: the HP healed by a KO. */
export const scavengerHeal = (maxHp: number): number => Math.max(1, Math.floor(maxHp / PASSIVE_VALUES.scavengerDiv));

/** data/design/warrior_passives.json -> warrior record id -> passive id. Rows `{ group, passive }` (BaseBushou group: every record of the group gets it, so rank II keeps it) or `{ id, passive }` (one record). `warlords` = the id / group of every warrior record (RunData.warlords or GameData rows). Unknown passive ids throw. */
export function parseWarriorPassives(json: unknown, warlords: ReadonlyArray<{ id: number; group?: number }>): Record<number, PassiveId> {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  const out: Record<number, PassiveId> = {};
  for (const r of (rows ?? []) as { group?: number; id?: number; passive?: string }[]) {
    if (!r || r.passive === undefined) continue;
    if (!isPassiveId(r.passive)) throw new Error('warrior_passives: unknown passive ' + String(r.passive));
    if (r.group !== undefined) for (const w of warlords) if (w.group === r.group) out[w.id] = r.passive;
    if (r.id !== undefined) out[r.id] = r.passive;
  }
  return out;
}
export const passivesFromData = (d: Pick<GameData, 'passives'>): Record<number, string> => d.passives ?? {};
