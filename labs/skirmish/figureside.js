// Side choice of the 3D warlord figure (warlordfig.js geom): keep the current side while it is valid (no flicker), else the preferred side, else the other; when neither is valid the preferred one.
export function chooseSide(current, pref, ok) {
  if (current != null && ok(current)) return current;
  return ok(pref) ? pref : ok(-pref) ? -pref : pref;
}
