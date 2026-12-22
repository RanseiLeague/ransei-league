// iOS Safari 'hover then click': a tap first fires emulated mouseover/mouseenter/mousemove; when those handlers change the page, Safari treats the tap as a hover only and sends no click.
// Battle menus (skirmish/hud.js, ui.js) draw their highlight in onmouseenter. This capture guard drops mouse hover events that follow a touch/pen pointer (<1 s), so only a real mouse reaches them.
let last = 0;
const stamp = e => { if (e.pointerType !== 'mouse') last = performance.now(); };
addEventListener('pointerdown', stamp, true); addEventListener('touchstart', () => { last = performance.now(); }, { capture: true, passive: true });
for (const t of ['mouseover', 'mouseenter', 'mousemove']) addEventListener(t, e => { if (performance.now() - last < 1000) e.stopImmediatePropagation(); }, true);

// Lost-click fallback (touch / pen only). On some iOS Safari versions a tap shows the pressed state (pointerdown) but the browser never sends the click (see the hover heuristic above; it can also be
// lost when the page restyles the target during pointerdown). When a tap (pointerdown + pointerup on the same spot, no scroll / cancel) is not followed by a real click within 400 ms, the click is
// replayed on the element the finger lifted from. A real click that does arrive (the normal case) cancels the replay, so nothing fires twice. Mouse and keyboard clicks are untouched.
{
  let down = null, lastClick = 0;
  const skip = t => !t.isConnected || t.closest('input,textarea,select,iframe,video,audio,[contenteditable],[data-no-tap-fallback]');
  addEventListener('click', () => { lastClick = performance.now(); }, true);
  addEventListener('pointerdown', e => { down = e.pointerType === 'mouse' || !e.isPrimary ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() }; }, true);
  addEventListener('pointermove', e => { if (down && e.pointerId === down.id && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) down = null; }, true);
  addEventListener('pointercancel', () => { down = null; }, true);
  addEventListener('pointerup', e => {
    const d = down; down = null;
    if (!d || e.pointerId !== d.id || performance.now() - d.t > 700 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
    const tgt = e.target, t0 = performance.now();
    setTimeout(() => { if (lastClick < t0 && !skip(tgt)) tgt.click(); }, 400);
  }, true);
}
