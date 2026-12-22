// Status condition names and log texts for the Skirmish lab. Names 1..7 follow the move / ability descriptions of the same effect
// ids, 8 = the gimmick "untargetable" state, 9 is unnamed [L]. The ROM's message texts are not extracted: these labels are the lab's own [G].
export const STATUS_NAMES = ['None', 'Paralysis', 'Sleep', 'Poison', 'Bad poison', 'Burn', 'Confusion', 'Freeze', 'Untargetable', 'Status 9'];
export const STATUS_VERB = ['', 'paralyzed', 'put to sleep', 'poisoned', 'badly poisoned', 'burned', 'confused', 'frozen', 'made untargetable', 'afflicted'];
/** The effect animation the game plays on a status change: 0xAA cure, 0xAB..0xB1 = status 1..7 ([L]). */
export const statusEffectId = status => 0xAA + status;
export const CURE_EFFECT = 0xAA;
export const SKIP_TEXT = { paralysis: 'is paralyzed and cannot move', sleep: 'is fast asleep', freeze: 'is frozen solid', flinch: 'flinched and cannot move', trapped: 'is held by a trap', recharge: 'must recharge', attract: 'is infatuated and cannot attack', confusion: 'is confused and hurts itself' };
export const BLOCK_TEXT = { type: 'its type', item: 'its item', ability: 'its ability', charm: 'a charm' };
export const CURE_TEXT = { timer: '', thaw: ' (thawed)', fire: ' (melted by fire)', wakeUp: ' (woken up)', immune: ' (immune)', item: ' (item)', skill: ' (Warrior Skill)', flameWheel: ' (Flame Wheel)' };
export const CHANNEL_NAME = { atk: 'Attack', def: 'Defense', spd: 'Speed', acc: 'Accuracy', move: 'Move', crit: 'Crit' };
/** Counter explanation for the unit card. */
export function statusDetail(u) {
  const c = u.statusCount || 0;
  switch (u.status) {
    case 2: case 6: case 8: return `counter ${c}`;
    case 4: return `poison x${Math.min(15, c)}/16`;
    case 7: return c ? `frozen ${c}` : '';
    default: return '';
  }
}
