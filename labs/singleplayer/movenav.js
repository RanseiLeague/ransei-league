// MOVE-PROMPT <-> TEAM navigation (UI only; design choice, not ROM). The learn-move screen has 3 steps ({} learn?, {pick:true} which move, {confirm:slot} forget confirm).
// 'Team' opens the existing army screen with back = 'moveprompt' and remembers the step; Back there returns to the SAME step. The decision itself is never touched.
export const MP_BACK = 'moveprompt';
/** The state remembered when the Team button is pressed: a copy of the step's arg (confirm slot / pick flag). */
export const rememberStep = (S, arg = {}) => { S.mpStep = { ...(arg.pick ? { pick: true } : {}), ...(arg.confirm !== undefined ? { confirm: arg.confirm } : {}) }; return S.mpStep; };
/** What the army screen's Back does: [screenName, arg] to go to, or null to use its normal next(). Consumes the remembered step. */
export function armyBackTarget(S, back) {
  if (back === 'map' || back === 'world') return [back, undefined];
  if (back !== MP_BACK) return null;
  const step = S.mpStep ?? {}; S.mpStep = null;
  return [MP_BACK, step];
}
