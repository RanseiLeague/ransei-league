// LONG-PRESS (MB3; touch / pen only: a mouse has hover and right-click). Calls fn(e) when a finger stays down on `el` for `ms` without moving more than `slop` px.
// Returns { fired() } : true when the last press ended in a long-press, so the click that follows can be ignored. Desktop behaviour is unchanged (mouse pointers are never tracked).
export function longPress(el, fn, { ms = 450, slop = 10 } = {}) {
  let t = 0, x0 = 0, y0 = 0, did = false;
  const stop = () => { clearTimeout(t); t = 0; };
  el.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' || !e.isPrimary) return; did = false; x0 = e.clientX; y0 = e.clientY; stop(); t = setTimeout(() => { t = 0; did = true; fn(e); }, ms); });
  el.addEventListener('pointermove', e => { if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > slop) stop(); });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(n, stop);
  el.addEventListener('contextmenu', e => { if (did) e.preventDefault(); });   // the OS long-press menu (Android) must not open over the Tip
  return { fired: () => did, reset: () => { did = false; } };
}
