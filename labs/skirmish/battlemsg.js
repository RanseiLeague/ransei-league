// Battle message window: one MSG line by global id (block table;
// ids 0..248 = block 0 = _out/text/msg_00.txt, line = id), with the variables the caller set on the reader before the call:
//   {02}F.. kind 2 = unit (Pokemon name), {02}P.. kind 3 = its warlord, {02}x.. kind 7 = gimmick type (Gimmick.dat name),
//   {02}d / e kind 6 = item slot 0 / 1, {02}2 kind 0 = number slot 0 (letter -> kind / slot:).
// {01}" opens a literal run, {0A} breaks the line, {05} ends, {ESC}cN sets the colour (c0 enemy, c1 ally, c2 key word, c3 plain).
// The window is the dialogue window with no speaker (0xD2); it is drawn by the upper dock's message window (shared/dsui/msgwin.js,
// art 11_00; what is [G] there is listed in that file). Blocking: show() resolves when the window closes.
// [G] colours: plain = the banner's '!' grey, unit names = the banner's Pokemon blue, gimmick / item / key words = the banner's move brown, c0 / c1 red / blue
const COL = { plain: ['#3c3c3c', '#dfd7d7'], unit: ['#345df7', '#c7d7e7'], word: ['#865d14', '#e7df8e'], c0: ['#d03030', '#efd7d7'], c1: ['#345df7', '#c7d7e7'] };

async function tryText(url) { try { const r = await fetch(url, { cache: 'no-store' }); return r.ok ? await r.text() : null; } catch { return null; } }

/** Parse one MSG line into lines of {text, col} runs. vars: {unit, warlord, objType, item, item2, army, number} as display strings ({02}Z = army, [G colour]). */
export function formatMsg(raw, vars = {}) {
  const lines = [[]];
  let colour = null;
  const push = (text, col) => { if (text) lines[lines.length - 1].push({ text, col: col || colour || COL.plain }); };
  const s = raw.replace(/\{ESC\}k.\{ESC\}H/g, 'é').replace(/\bArmy\b/g, 'Team').replace(/\barmy\b/g, 'team').replace(/\barmies\b/g, 'teams');   // user decision 2026-11-15: 'Army' is shown as 'Team' everywhere (the ROM message text says army)
  const re = /\{([^}]*)\}([^{]*)/g;
  let m, head = s.slice(0, s.indexOf('{') < 0 ? s.length : s.indexOf('{'));
  push(head);
  while ((m = re.exec(s))) {
    const [, code, tail] = m;
    if (code === '01') push(tail.replace(/^"/, ''));
    else if (code === '0A') { lines.push([]); push(tail.replace(/^\{01\}"?/, '').replace(/^"/, '')); }
    else if (code === '02') {
      const k = tail.charCodeAt(0);
      const v = k === 0x46 ? [vars.unit, COL.unit] : k === 0x47 ? [vars.unit2, COL.unit] : k === 0x50 ? [vars.warlord, COL.unit] : k === 0x78 ? [vars.objType, COL.word]
        : k === 0x64 ? [vars.item, COL.word] : k === 0x65 ? [vars.item2, COL.word] : k === 0x32 ? [vars.number, null] : k === 0x5A ? [vars.army, COL.unit] : ['?', null];
      push(String(v[0] ?? '?'), v[1]);
    } else if (code === 'ESC' && tail[0] === 'c') { const n = +tail[1]; colour = n === 0 ? COL.c0 : n === 1 ? COL.c1 : n === 2 ? COL.word : null; push(tail.slice(2)); }
    else if (code === '05') break;
  }
  return lines.filter((l, i) => l.length || i === 0);
}

export class BattleMessage {
  constructor(stage, textUrl = '../../_out/text/msg_00.txt') {
    this.stage = stage; this.text = new Map(); this.sink = null;     // sink = UpperDocks (say / closeMsg), set by main.js
    this.ready = tryText(textUrl).then(t => {
      for (const line of (t || '').split('\n')) { const m = /^(\d{4}): (.*)$/.exec(line); if (m) this.text.set(+m[1], m[2]); }
    });
  }
  /** The plain text of message `id` (for the log), or null when the data has no MSG text. */
  plain(id, vars) { const raw = this.text.get(id); return raw == null ? null : formatMsg(raw, vars).map(l => l.map(r => r.text).join('')).join(' '); }
  /** The formatted lines of message `id` (null without text). */
  lines(id, vars) { const raw = this.text.get(id); return raw == null ? null : formatMsg(raw, vars); }
  /** Show message `id` in the message window and wait until it closes. Resolves at once when the text or the window is missing. */
  async show(id, vars, opts) {
    await this.ready;
    const lines = this.lines(id, vars);
    if (lines && this.sink) await this.sink.say(lines, opts);
  }
}
