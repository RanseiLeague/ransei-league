// Pointer-capture tolerance for canvases driven by three's OrbitControls (vendor/three is third-party; we never edit it).
// Firefox throws NotFoundError from Element.releasePointerCapture / setPointerCapture when the pointer id is unknown or its capture is
// already gone (a synthesised or forwarded pointerup / pointercancel, a lost capture, a cancel before the up). OrbitControls calls both
// unguarded, so the throw aborted its onPointerUp before it could end the orbit. The wrappers below are own properties of OUR element:
// the native method runs inside try / catch and only NotFoundError is swallowed (anything else is a real bug and still throws).
const isNotFound = e => e && (e.name === 'NotFoundError' || e.code === 8);

export function tolerantCapture(el) {
  if (!el || el.__tolerantCapture) return el;
  el.__tolerantCapture = true;
  for (const name of ['setPointerCapture', 'releasePointerCapture']) {
    const native = el[name];
    if (typeof native !== 'function') continue;
    el[name] = function (id) {
      try { return native.call(el, id); } catch (e) { if (!isNotFound(e)) throw e; }
    };
  }
  return el;
}

/** setPointerCapture that never throws NotFoundError (for our own handlers on other elements). */
export function safeSetCapture(el, id) { try { el.setPointerCapture?.(id); } catch (e) { if (!isNotFound(e)) throw e; } }

/** Release only when the element really holds the capture. */
export function safeReleaseCapture(el, id) {
  try { if (!el.hasPointerCapture || el.hasPointerCapture(id)) el.releasePointerCapture?.(id); } catch (e) { if (!isNotFound(e)) throw e; }
}
