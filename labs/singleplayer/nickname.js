// NICKNAME PROMPT (design choice, not ROM). Shown whenever a Pokemon JOINS the team (core run.namePending, one entry per join): 'Give a nickname to <species>?' Yes / No (No is the default),
// then a ROM-font text field (up to NICK_MAX characters of the ROM font charset) with the on-screen keyboard (shared/dsui/dsKeyboard.js, touch) and the physical keyboard (typing filtered as typed, Enter = OK).
// Esc / Backspace-on-empty-prompt = no nickname. There is NO later renaming (core setNickname only answers a pending prompt). The router (flow.js next) comes here while run.namePending has entries.
import { el, t, tr, go, show, once, genderMark, genderOf } from './main.js';
import { next, header, bigImg, preload } from './flow.js';
import { dsInput } from '../shared/dsui/dsField.js';
import { dsKeyboard } from '../shared/dsui/dsKeyboard.js';
export default async function nickname(S, arg = {}) {
  const { core, D, run } = S, k = S.k, uid = run.namePending?.[0], u = run.army.find(x => x.uid === uid);
  const done = () => (arg.after ? go(arg.after) : next());
  if (!u) { if (run.namePending) { delete run.namePending; } return done(); }
  const sp = D.species[u.species].name; await preload([u.species]);
  const off = () => document.removeEventListener('keydown', onKey, true);
  const answer = text => { try { core.setNickname(run, uid, text); } catch (e) { return false; } off(); nickname(S, arg); return true; };   // the next pending unit (if any) asks in turn; then `done` via the router
  let stage = 'ask', field = null;
  const onKey = e => { if (S.screen !== 'nickname') return off(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); once(() => answer(null))(); } };
  document.addEventListener('keydown', onKey, true);
  const who = el('div', 'line', t(sp, { role: 'title' }), genderMark(genderOf(u)), t(`  Level ${u.level ?? ''}`, { role: 'body', fill: '#9ab' }));
  const art = await bigImg(u.species, 64 * k);
  const ask = () => {
    const yes = el('button', 'go', 'Yes'), no = el('button', '', 'No');
    yes.onclick = () => { stage = 'type'; type(); }; no.onclick = once(() => answer(null)); queueMicrotask(() => no.focus?.());   // default = No
    const q = el('div', 'win mpq', tr(`Give a nickname to ${sp}?`, 'title', { maxLines: 2 }), who);
    show(header('New Pokemon', { army: false }), q, el('div', 'row', art), el('div', 'line', yes, no));
  };
  const type = () => {
    const font = S.font, kk = Math.max(1, Math.min(k, Math.floor((innerWidth - 24) / 580)));
    const box = dsInput({ font, k: Math.max(1, Math.min(k, kk + 1)), value: '', w: 112, rows: 1, label: 'Nickname (up to ' + core.NICK_MAX + ' characters)', placeholder: sp });
    const nat = box.native; nat.inputMode = 'none'; nat.maxLength = core.NICK_MAX * 2;   // no system keyboard (the ROM-font one is below); a physical keyboard still types into it
    const clean = () => { const o = [...nat.value].filter(core.nickCharOk).slice(0, core.NICK_MAX).join('').replace(/^ +/, ''); if (o !== nat.value) { const p = nat.selectionStart; nat.value = o; try { nat.setSelectionRange(Math.min(p ?? o.length, o.length), Math.min(p ?? o.length, o.length)); } catch { /* */ } } box.redraw(); count(); };
    nat.addEventListener('input', clean);
    const cnt = el('span', '', ''), count = () => { cnt.replaceChildren(t(`${[...nat.value].length} / ${core.NICK_MAX}`, { role: 'body', fill: '#9ab' })); };
    const add = ch => { if ([...nat.value].length >= core.NICK_MAX || !core.nickCharOk(ch) || (ch === ' ' && !nat.value)) return; const a = nat.selectionStart ?? nat.value.length, b = nat.selectionEnd ?? a; nat.value = nat.value.slice(0, a) + ch + nat.value.slice(b); const p = a + ch.length; nat.setSelectionRange(p, p); clean(); };
    const del = () => { const a = nat.selectionStart ?? nat.value.length, b = nat.selectionEnd ?? a; if (b > a) nat.value = nat.value.slice(0, a) + nat.value.slice(b); else if (a > 0) { nat.value = nat.value.slice(0, a - 1) + nat.value.slice(a); nat.setSelectionRange(a - 1, a - 1); } clean(); };
    const ok = once(() => answer(nat.value.trim() === '' ? null : nat.value.trim()));
    const keys = dsKeyboard({ k: kk, accents: core.NICK_ACCENTED, symbols: core.NICK_MARKS, onChar: add, onDelete: del, onOk: ok });
    nat.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    const skip = el('button', '', 'No nickname'); skip.onclick = once(() => answer(null));
    const short = innerHeight < 500;   // phone landscape: no art / hint, the field sits right above the keys so the keyboard stays on screen
    const q = el('div', 'win mpq', tr(`Nickname for ${sp}`, 'title', { maxLines: 2 }), ...(short ? [] : [who]), el('div', 'line', box, cnt), ...(short ? [] : [tr('Up to ' + core.NICK_MAX + ' characters. Leave it empty to keep the species name.', 'body', { maxLines: 2 })]));
    show(...(short ? [] : [header('Nickname', { army: false })]), q, ...(short ? [] : [el('div', 'row', art)]), keys, el('div', 'line', skip));
    count(); if (matchMedia('(pointer: fine)').matches) queueMicrotask(() => box.focus());
  };
  ask();
}
