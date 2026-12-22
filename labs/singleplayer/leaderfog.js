// LEADER FOG (user decision Q9, 2026-11-29). PURE. The NEXT stop's Gym leader type is shown (planning: the player can prepare a team), later stops show `n. ???` and no type,
// a cleared stop keeps its type. Leader types are drawn per run and are independent of the stop's place (Q1), so a place never hints at a type through this rule.
// `stop` = 0-based Gym index (stage 0..7), `cleared` = Gyms cleared so far (the next stop's index).
export const stopRevealed = (stop, cleared) => stop <= cleared;
/** The leader type to show for a Gym stop, or null while hidden. `gymTypes` = drawLeaderTypes(seed).gym. */
export const typeShown = (gymTypes, stop, cleared) => (stopRevealed(stop, cleared) ? gymTypes[stop] ?? null : null);
/** Stop label on the world map: "3. Name" once revealed, else "3. ???" (n = 1-based stop number). */
export const stopLabel = (n, revealed, name) => (revealed ? `${n}. ${name}` : `${n}. ???`);
