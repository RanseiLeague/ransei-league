// ROM-font ON-SCREEN KEYBOARD (design choice, not ROM: nicknames). Every key is a dsButton (DS cell button, ROM font), so it works with touch, mouse and Tab / Enter.
//  dsKeyboard({ k, accents, symbols, onChar(ch), onDelete(), onOk() }) -> <div> with `.setCase(upper)`. Pages: letters + digits (Shift toggles case), symbols (ASCII punctuation), accented letters (Shift toggles case).
//  Physical-keyboard typing is NOT handled here (the caller's text field takes it); this is the on-screen twin for touch.
import { dsButton } from './domButton.js';
const ROWS = { abc: ['1234567890', 'qwertyuiop', 'asdfghjkl-', "zxcvbnm'.!"], sym: ['!"#$%&\'()*', '+,-./:;<=>', '?@[\\]^_`{|', '}~'] };
export function dsKeyboard({ k = 1, accents = '', symbols = '', onChar = () => {}, onDelete = () => {}, onOk = () => {}, onCancel = null } = {}) {
  const root = document.createElement('div'); root.className = 'dskeys'; root.setAttribute('role', 'group'); root.setAttribute('aria-label', 'On-screen keyboard');
  root.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:' + 2 * k + 'px;max-width:100%';
  let page = 'abc', upper = true;
  const W = 55, key = (label, fn, o = {}) => dsButton(label, fn, { k, w: o.w ?? W, on: !!o.on, ink: label.length === 1 });
  const row = (...kids) => { const r = document.createElement('div'); r.style.cssText = `display:flex;justify-content:center;gap:${2 * k}px;max-width:100%`; r.append(...kids); return r; };
  const accRows = () => { const list = [...accents].filter(c => upper ? c !== c.toLowerCase() : c === c.toLowerCase()); const rows = []; for (let i = 0; i < list.length; i += 10) rows.push(list.slice(i, i + 10).join('')); return rows; };
  const marks = () => { const list = [...symbols]; return [list.slice(0, 10).join(''), list.slice(10, 20).join('')].filter(Boolean); };
  function build() {
    root.replaceChildren();
    let rows;
    if (page === 'abc') rows = ROWS.abc.map((r, i) => i === 0 ? r : upper ? r.toUpperCase() : r);
    else if (page === 'sym') rows = [...ROWS.sym, ...marks()];
    else rows = accRows();
    for (const r of rows) root.append(row(...[...r].map(ch => key(ch, () => onChar(ch)))));
    const pg = (id, label) => key(label, () => { page = id; build(); }, { on: page === id, w: label.length > 4 ? 72 : 55 });   // (an accented label would clip 1 px at the top of the button: plain word instead)
    root.append(row(key('Shift', () => { upper = !upper; build(); }, { on: upper, w: 55 }), pg('abc', 'abc'), pg('sym', '#!?'), pg('acc', 'Accents'), key('Space', () => onChar(' '), { w: 55 * 2 + 2 * k }), key('Del', () => onDelete(), { w: 55 }), key('OK', () => onOk(), { w: 55 })));
  }
  build();
  root.setCase = u => { upper = !!u; build(); };
  return root;
}
