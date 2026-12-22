// NitroFS (FNT/FAT), LINK archives and LZ10/LZ11. 
import { u16, u32, slice } from './bytes.ts';

export interface RomFile { id: number; offset: number; size: number }

/** Walk the NitroFS tree. Keys are full paths such as 'data/map/map00_00.bin'. */
export function listFiles(rom: Uint8Array, size: number = rom.length): Map<string, RomFile> {   // `size` = file size when `rom` holds only its low part (lazyrom.ts)
  const fntOff = u32(rom, 0x40);
  const fatOff = u32(rom, 0x48);
  const fatSize = u32(rom, 0x4c);
  const nFat = Math.floor(fatSize / 8);
  const out = new Map<string, RomFile>();
  let budget = 100000; // hostile-ROM guard against directory loops
  const walk = (dirId: number, path: string, depth: number): void => {
    if (depth > 32) throw new Error('NitroFS: directory nesting too deep');
    const e = fntOff + (dirId & 0xfff) * 8;
    let sub = fntOff + u32(rom, e);
    let fid = u16(rom, e + 4);
    for (;;) {
      if (--budget < 0) throw new Error('NitroFS: file table loops');
      const t = rom[sub++];
      if (t === undefined || t === 0) break;
      const n = t & 0x7f;
      let name = '';
      for (let i = 0; i < n; i++) name += String.fromCharCode(rom[sub + i]);
      sub += n;
      if (t & 0x80) {
        const d = u16(rom, sub);
        sub += 2;
        walk(d, path + name + '/', depth + 1);
      } else {
        if (fid >= nFat) throw new Error('NitroFS: file id out of range');
        const s = u32(rom, fatOff + fid * 8);
        const e2 = u32(rom, fatOff + fid * 8 + 4);
        if (e2 < s || e2 > size) throw new Error('NitroFS: file ' + path + name + ' lies outside the ROM');
        out.set(path + name, { id: fid, offset: s, size: e2 - s });
        fid++;
      }
    }
  };
  walk(0xf000, '', 0);
  return out;
}

/** A view (no copy) of one file's bytes. */
export function fileBytes(rom: Uint8Array, f: RomFile): Uint8Array {
  return rom.subarray(f.offset, f.offset + f.size);
}

/** Split a LINK archive: 'LINK', u32 n, the header pair (0x200, 0) kept as the empty slot 0, then n real (u32 sector, u32 size) entries
 * (real entry k = slot k + 1; all n are returned). sector = 0x200 bytes. */
export function link(b: Uint8Array): Uint8Array[] {
  const n = u32(b, 4);
  if (n > 100000) throw new Error('LINK: implausible entry count');
  const out: Uint8Array[] = [];
  for (let i = 0; i <= n; i++) {
    const sec = u32(b, 8 + i * 8);
    const size = u32(b, 12 + i * 8);
    out.push(slice(b, sec * 0x200, size));
  }
  return out;
}

/** LZ10 (0x10) and LZ11 (0x11) decompression. */
export function lz(b: Uint8Array): Uint8Array {
  const typ = b[0];
  if (typ !== 0x10 && typ !== 0x11) throw new Error('not an LZ10/LZ11 stream');
  const size = u32(b, 0) >>> 8;
  const o = new Uint8Array(size);
  let n = 0;
  let i = 4;
  while (n < size) {
    const flags = b[i++];
    for (let bit = 0; bit < 8; bit++) {
      if (n >= size) break;
      if (!(flags & (0x80 >> bit))) {
        o[n++] = b[i++];
        continue;
      }
      let len: number;
      let d: number;
      if (typ === 0x10) {
        len = (b[i] >> 4) + 3;
        d = (((b[i] & 15) << 8) | b[i + 1]) + 1;
        i += 2;
      } else {
        const ind = b[i] >> 4;
        if (ind === 0) {
          len = (((b[i] & 15) << 4) | (b[i + 1] >> 4)) + 0x11;
          d = (((b[i + 1] & 15) << 8) | b[i + 2]) + 1;
          i += 3;
        } else if (ind === 1) {
          len = (((b[i] & 15) << 12) | (b[i + 1] << 4) | (b[i + 2] >> 4)) + 0x111;
          d = (((b[i + 2] & 15) << 8) | b[i + 3]) + 1;
          i += 4;
        } else {
          len = ind + 1;
          d = (((b[i] & 15) << 8) | b[i + 1]) + 1;
          i += 2;
        }
      }
      if (d > n) throw new Error('LZ: bad back-reference');
      for (let k = 0; k < len && n < size; k++, n++) o[n] = o[n - d];
    }
    if (i > b.length + 8) throw new Error('LZ: truncated stream');
  }
  return o;
}
