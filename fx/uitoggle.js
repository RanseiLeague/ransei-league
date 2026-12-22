// Show / hide the board UI: everything drawn ON the battlefield that isn't the game world itself (rings, facing arrows, HP bars,
// floating numbers, cell marks, grid, labels: Look's overlay layer) plus optional DOM labels pinned over the board.
// The lab panels stay. A small corner button, or the H key. Usage: attachUiToggle(look, [domLabelElement, ...]) once per lab.

export function attachUiToggle(look, domLabels = [], { button = true, onChange } = {}) {
  const btn = document.createElement('button');
  btn.title = 'Show / hide the rings, HP bars, markers and labels on the board (H)';
  btn.style.cssText = 'position:fixed;right:10px;bottom:30px;z-index:10000;font:600 11px system-ui,sans-serif;padding:5px 9px;' +
    'border-radius:6px;border:1px solid rgba(255,255,255,.18);background:rgba(20,23,31,.72);color:#dfe6f3;cursor:pointer;opacity:.75';
  if (button) document.body.appendChild(btn);
  let hidden = false;
  function set(h) {
    hidden = h; btn.textContent = h ? 'Show board UI' : 'Hide board UI';
    look.showOverlay = !h; onChange?.(h);
    for (const el of domLabels) if (el) el.style.visibility = h ? 'hidden' : '';
  }
  set(false);
  btn.onclick = () => set(!hidden);
  addEventListener('keydown', e => {
    if (e.code !== 'KeyH' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    set(!hidden);
  });
  return { set, get hidden() { return hidden; } };
}
