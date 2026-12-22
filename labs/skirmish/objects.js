// Live gimmick objects of a battle -> the prop list the shared Props renderer draws (labs/shared/props.js).
//
//  * the prop of an object is its type's objA, or objB once the instance state selects the alternate: state >= 1 with a second prop (the burnt fire pillar
//    = OBJ043; for the gates / bells / switches the same rule is [G], the game's per-state prop choice is not decoded)
//  * the lift height is the core's liftHeight (1/100 height units; only the 10 lift props, only while the lift flag is set)
//  * destroyed instances (alive = false) and instances whose active flag (core `lift`, bit 20) is clear are not drawn

const NEVER_DRAWN = new Set([0, 1]);   // 1 = Banner (removed), 0 = the dummy 'gimmick0' sprite (OBJ000) listed by gimmick-less maps like 32_03 (see shared/props.js)

/** Prop-list item of live object `i` of battle state `S`, or null when nothing is drawn. `over` replaces fields (an event's state / lift) and carries the event's `reason`. */
export function objectItem(core, S, i, over = {}) {
  const o = S.objects?.[i], t = o && S.data.gimmicks?.types[o.type];
  if (o && NEVER_DRAWN.has(o.type)) return null;   // the banner gimmick (type 1, king-of-the-hill) was removed from the game: never drawn, even if an old core still lists it
  if (!o || !t || (!o.alive && !over.opened)) return null;   // an opened gimmick 91 is still drawn until its objectDestroyed (the final state already lost it)
  const state = over.state ?? o.state, lift = over.lift ?? o.lift;
  if (!lift) return null;
  return { key: i, type: o.type, x: o.x, y: o.y, facing: Math.max(0, o.facing), params: o.params,
    lift: core.liftHeight(S.data, { ...o, lift }) / 100, alt: state >= 1 && t.objB < 100, state,   // state: the resting joint pose of the gate / gimmick 91 (props.js)
    // an event just pressed / toggled the object: its 'once' prop (switch, fence ...; gimmicks.json props[].animMode) plays its sequence once (props.js);
    // 'opened': the gimmick 92 plays joint animation 0 of each door on its points, the door's state stays 0
    // 'extended' / 'retracted': the vine / bridge tick plays joint animation 0 / 1 on the head and its two segments 
    play: ['pressed', 'toggled', 'opened', 'extended', 'retracted'].includes(over.reason),
    anim: over.reason === 'opened' || over.reason === 'extended' ? 0 : over.reason === 'retracted' ? 1 : undefined };
}

/** Every drawable object of the battle. */
export function objectItems(core, S) {
  return (S.objects || []).map((_, i) => objectItem(core, S, i)).filter(Boolean);
}
