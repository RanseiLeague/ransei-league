// MSG.DAT: 33 blocks of (u32 offset, u32 size), each XORed with a repeating key. 
import { u32 } from './bytes.ts';

const MSG_KEY = 'MsgLinker Ver1.00';
export const MSG_BLOCKS = 33;

// cp1252 0x80..0x9F -> Unicode (undefined bytes decode to U+FFFD, like Python errors='replace').
const CP1252_HI = [
  0x20ac, 0xfffd, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0xfffd, 0x017d, 0xfffd,
  0xfffd, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0xfffd, 0x017e, 0x0178,
];

/** Raw string bytes per block (decrypted, split by the offset table, trailing NULs stripped). */
export function decryptMsg(data: Uint8Array): Uint8Array[][] {
  const blocks: Uint8Array[][] = [];
  for (let i = 0; i < MSG_BLOCKS; i++) {
    const off = u32(data, i * 8);
    const size = u32(data, i * 8 + 4);
    const raw = data.slice(off, off + size); // copy: we decrypt in place
    for (let j = 0; j < raw.length; j++) raw[j] ^= MSG_KEY.charCodeAt(j % MSG_KEY.length);
    if (raw.length < 4) {
      blocks.push([]);
      continue;
    }
    const count = u32(raw, 0);
    if (count > (raw.length - 4) / 4) throw new Error('MSG.DAT: block ' + i + ' has an implausible string count');
    const offs: number[] = [];
    for (let k = 0; k < count; k++) offs.push(u32(raw, 4 + k * 4));
    offs.push(raw.length);
    const strs: Uint8Array[] = [];
    for (let k = 0; k < count; k++) {
      const a = offs[k];
      let b = offs[k + 1];
      if (b < a) b = raw.length;
      let s = raw.subarray(Math.min(a, raw.length), Math.min(b, raw.length));
      let e = s.length;
      while (e > 0 && s[e - 1] === 0) e--;
      s = s.subarray(0, e);
      strs.push(s);
    }
    blocks.push(strs);
  }
  return blocks;
}

/** Printable form: ESC (0x1B) -> {ESC}, other control bytes -> {XX}, the rest as cp1252. */
export function escText(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i++) {
    const ch = b[i];
    if (ch === 0x1b) out += '{ESC}';
    else if (ch < 0x20 || ch === 0x7f) out += '{' + (ch < 16 ? '0' : '') + ch.toString(16).toUpperCase() + '}';
    else if (ch >= 0x80 && ch < 0xa0) out += String.fromCharCode(CP1252_HI[ch - 0x80]);
    else out += String.fromCharCode(ch);
  }
  return out;
}

/** blocks -> array of 33 arrays of printable strings (same shape as _out/text/msg_all.json). */
export function messagesFromMsgDat(data: Uint8Array): string[][] {
  return decryptMsg(data).map((blk) => blk.map(escText));
}
