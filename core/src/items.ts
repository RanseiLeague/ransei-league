// Using items in battle. Rule code only; the item numbers come from GameData.items (Item.dat).
// Confidence labels: [C] confirmed, [E] observed, [L] read / meaning inferred, [G] guess.
import type { BattleEvent, BattleState, MoveDef, Unit } from './types.ts';
import { itemOf, moveHas, ST } from './abilities.ts';
import { itemLocked } from './locks.ts';
import { useCureItem, CURE_ITEM_STATUS } from './status.ts';

type Emit = (e: BattleEvent) => void;

/** The ROM's "no item" id (0x86); a consumed warlord item is rewritten to it [C]. */
export const NO_ITEM = 0x86;
/** Item.dat ids with their own branch in the use routine. */
export const ITEM_FULL_RESTORE = 4, ITEM_32 = 0x20;
/** ItemEffectId (cat_c) values the use code distinguishes. */
export const IE = { MOVE: 8, HEAL: 10, CURE: 11, ENERGY: 13, BLOCK: 18, GRACE: 19 } as const;
/** Move effects 47 (destroy the target's item) and 51 (use it). */
export const EFX_ITEM = { DESTROY: 47, STEAL_USE: 51 } as const;

/**
 * Whether `u` (an own unit) may use item `id` (0x86 = its held item). Only Category 0 (consumable) items; Full Restore needs
 * HP < max or a status; heal items need HP < max; cure items need the matching status (kind 28 = any); item 32 has two unit-state gates (,
 * Not decoded) [L] and item 23 / Energy needs the roster energy (not modelled): both false here [G].
 */
export function itemUsable(s: BattleState, u: Unit, id: number): boolean {
  const d = s.data.items?.[id];
  if (!d || !d.valid || d.effect === undefined || u.hp <= 0 || d.category !== 0) return false;
  if (id === ITEM_32) return false;
  if (id === ITEM_FULL_RESTORE) return u.hp !== u.maxHp || u.status !== ST.NONE;
  if (d.effect === IE.HEAL) return u.hp !== u.maxHp;
  if (d.effect === IE.CURE) return d.kind === 28 ? u.status !== ST.NONE : (CURE_ITEM_STATUS[d.kind ?? 0] ?? []).includes(u.status);
  if (d.effect === IE.ENERGY) return false;
  return true;
}

/** Items the core applies end to end: heal (10 and Full Restore), cure (11), Block (18), Grace (19). The other consumables (item 31 8, Link 15, the 16 class) are usable per the ROM but their effects are not wired [L]. */
export function itemModelled(s: BattleState, id: number): boolean {
  const e = s.data.items?.[id]?.effect;
  return id === ITEM_FULL_RESTORE || e === IE.HEAL || e === IE.CURE || e === IE.BLOCK || e === IE.GRACE;
}

/** The effect of (no consumption, no usability test). Returns false when the item is not modelled. */
export function applyItem(s: BattleState, u: Unit, id: number, emit: Emit, by?: number): boolean {
  const d = s.data.items?.[id];
  if (!d || !itemModelled(s, id)) return false;
  const stolen = by !== undefined && by !== u.id ? { by, stolen: true } : {};
  if (id === ITEM_FULL_RESTORE) {
    const a = u.maxHp - u.hp; u.hp = u.maxHp;
    emit({ type: 'itemUsed', unit: u.id, item: id, effect: 'full', amount: a, ...stolen });
    useCureItem(u, 28, emit);
  } else if (d.effect === IE.HEAL) {
    const a = Math.min(u.maxHp - u.hp, d.value ? d.value : u.maxHp);      // value 0 = Max Potion (..)
    u.hp += a;
    emit({ type: 'itemUsed', unit: u.id, item: id, effect: 'heal', amount: a, ...stolen });
  } else if (d.effect === IE.CURE) {
    emit({ type: 'itemUsed', unit: u.id, item: id, effect: 'cure', ...stolen });
    useCureItem(u, d.kind ?? 28, emit);
  } else {                                                                 // generic timed branch: slot + timer = duration (Item +0x16 bits 10..14)
    u.activeItem = id; u.blockTimer = d.duration ?? 3; u.blockKind = d.effect === IE.BLOCK ? (d.kind ?? 28) : 0;
    emit({ type: 'itemUsed', unit: u.id, item: id, effect: 'timed', ...stolen });
  }
  return true;
}

/**
 * The unit uses its HELD item (self only: the callers are the command 0x10 handlers and the AI's Grace test) and the warlord's item is consumed
 * . Returns false (nothing consumed) when the item cannot be used or is not modelled. Using an item does not end the unit's action: the
 * Menu handler returns to the command menu while the unit can still act (mode 2) [L].
 */
export function useItem(s: BattleState, u: Unit, emit: Emit): boolean {
  const id = itemOf(s, u);
  if (id < 0 || id === NO_ITEM || !itemUsable(s, u, id) || !itemModelled(s, id)) return false;
  applyItem(s, u, id, emit);
  u.item = NO_ITEM;
  return true;
}

/** Move effect 47 (destroy the target's item) and 51 (the attacker uses the target's usable cat_c 10 / 11 / 13 / 19 consumable, the target loses it). */
export function onItemMoveEffects(s: BattleState, att: Unit, def: Unit, move: MoveDef, emit: Emit): void {
  if (def.hp <= 0) return;
  const id = itemOf(s, def);
  if (id < 0 || id === NO_ITEM) return;
  if (moveHas(att, move, EFX_ITEM.DESTROY)) {
    def.item = NO_ITEM; emit({ type: 'itemDestroyed', unit: def.id, item: id, by: att.id });
  } else if (moveHas(att, move, EFX_ITEM.STEAL_USE)) {
    const d = s.data.items?.[id];
    if (!d || d.category !== 0 || [IE.HEAL, IE.CURE, IE.ENERGY, IE.GRACE].indexOf(d.effect ?? -1) < 0) return;
    if (!itemUsable(s, att, id) || !applyItem(s, att, id, emit, att.id)) return;
    def.item = NO_ITEM; emit({ type: 'itemDestroyed', unit: def.id, item: id, by: att.id });
  }
}

/** The Item command is available: the unit holds a usable, modelled item (the Warrior window greys it otherwise). */
export function canUseItem(s: BattleState, u: Unit): boolean {
  const id = itemOf(s, u);
  return id >= 0 && id !== NO_ITEM && !itemLocked(u) && itemUsable(s, u, id) && itemModelled(s, id);   // DESIGN Embargo (locks.ts)
}
