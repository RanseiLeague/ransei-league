// ROM identification and validation: header checks first (fast, friendly errors), SHA-1 last.
//
// Hashes of the expected dump are allowed in the repo. Three byte-identical-in-content
// variants of the same dump are accepted: the full 256 MB image, the DSi-trimmed image and the
// NDS-trimmed image (everything after the trim point is 0xFF padding in the full image).
import { ascii, u16, u32 } from './bytes.ts';
import { sha1Hex } from './hash.ts';

export const EXPECTED_GAME_CODE = 'VPYT';
export const EXPECTED_REVISION = 1;
export const EXPECTED_TITLE = 'PSL_E';

/** SHA-1 of the first `length` bytes of the expected dump (Pokemon Conquest (USA, Australia) (Rev 1)). */
export const KNOWN_DUMPS: readonly { length: number; sha1: string; kind: 'full' | 'dsi-trimmed' | 'nds-trimmed' }[] = [
  { length: 268435456, sha1: '308e1609929dd78dbbff4f531a2cd17f873a3778', kind: 'full' },
  { length: 153946112, sha1: '80e69ff759263dc01795a08624374f99942a1e9b', kind: 'dsi-trimmed' },
  { length: 153325056, sha1: '9bc65aa63e69726be2621f5bb7b7a32df206ccf2', kind: 'nds-trimmed' },
];
/** The pack records this one (the full-dump hash) so trimmed and full dumps give identical packs. */
export const CANONICAL_ROM_SHA1 = KNOWN_DUMPS[0].sha1;

export type RomErrorCode =
  | 'too-small' | 'not-ds' | 'wrong-game' | 'wrong-region' | 'wrong-revision' | 'truncated' | 'bad-dump';

export class RomError extends Error {
  code: RomErrorCode;
  constructor(code: RomErrorCode, message: string) {
    super(message);
    this.name = 'RomError';
    this.code = code;
  }
}

export interface RomInfo {
  title: string;
  gameCode: string;
  maker: string;
  revision: number;
  unitCode: number;
  usedSize: number;
  size: number;
  /** SHA-1 of the bytes that matched a known dump (hex). */
  matchedSha1: string;
  dumpKind: 'full' | 'dsi-trimmed' | 'nds-trimmed';
}

/** CRC-16/MODBUS as used by the NDS header checksum. */
function crc16(b: Uint8Array, end: number): number {
  let c = 0xffff;
  for (let i = 0; i < end; i++) {
    c ^= b[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1;
  }
  return c;
}

export interface HeaderInfo {
  title: string; gameCode: string; maker: string; revision: number; unitCode: number;
  usedSize: number; dsiSize: number; headerCrcOk: boolean;
}

/** Parse the header, throwing RomError for anything that is clearly not a DS ROM. */
export function readHeader(rom: Uint8Array): HeaderInfo {
  if (rom.length < 0x200) {
    throw new RomError('too-small', 'This file is too small to be a Nintendo DS ROM (' + rom.length + ' bytes). Pick your .nds file.');
  }
  // Nintendo logo checksum: constant 0xCF56 in every valid DS header.
  if (u16(rom, 0x15c) !== 0xcf56) {
    throw new RomError('not-ds', 'This does not look like a Nintendo DS ROM (header check failed). Pick the .nds file of your own cartridge dump.');
  }
  return {
    title: ascii(rom, 0, 12).replace(/\0+$/, ''),
    gameCode: ascii(rom, 12, 4),
    maker: ascii(rom, 16, 2),
    unitCode: rom[0x12],
    revision: rom[0x1e],
    usedSize: u32(rom, 0x80),
    dsiSize: rom[0x12] & 2 ? u32(rom, 0x210) : 0,
    headerCrcOk: crc16(rom, 0x15e) === u16(rom, 0x15e),
  };
}

/** Header-only check (no hashing). Throws RomError with a player-friendly message. */
export function checkHeader(rom: Uint8Array, size: number = rom.length): HeaderInfo {
  // `size` is the real file size when `rom` is only the first bytes of it (lazy reading, builder/src/lazyrom.ts).
  const h = readHeader(rom);
  if (h.gameCode !== EXPECTED_GAME_CODE) {
    if (h.gameCode.startsWith('VPY')) {
      throw new RomError('wrong-region',
        `This is Pokemon Conquest, but a different release (game code ${h.gameCode}). This port needs the USA/Australia release, ` +
        `game code ${EXPECTED_GAME_CODE}, revision ${EXPECTED_REVISION}.`);
    }
    throw new RomError('wrong-game',
      `This ROM is "${h.title || 'unknown'}" (game code ${h.gameCode}), not Pokemon Conquest. This port needs Pokemon Conquest ` +
      `(USA/Australia), game code ${EXPECTED_GAME_CODE}.`);
  }
  if (h.revision !== EXPECTED_REVISION) {
    throw new RomError('wrong-revision',
      `This is revision ${h.revision} of Pokemon Conquest. This port needs revision ${EXPECTED_REVISION} ` +
      '("Rev 1" in the file name).');
  }
  if (size < h.usedSize) {
    throw new RomError('truncated',
      `This ROM file is incomplete: it is ${size} bytes but the header says the game needs at least ${h.usedSize}. ` +
      'Re-dump the cartridge or re-download the file.');
  }
  return h;
}

/** Full identification: header checks, then SHA-1 against the known dumps. */
export async function identifyRom(rom: Uint8Array): Promise<RomInfo> {
  return identifyWith(rom, rom.length, async (len) => sha1Hex(rom.subarray(0, len)));
}

/** identifyRom for a ROM that is not in memory: `head` = its first bytes (at least 0x400), `size` = the file size,
 *  `hashPrefix(len)` = SHA-1 (hex) of the first `len` bytes (streamed by the caller). */
export async function identifyWith(head: Uint8Array, size: number, hashPrefix: (len: number) => Promise<string>): Promise<RomInfo> {
  const rom = { length: size } as { length: number };
  const h = checkHeader(head, size);
  const tried = new Set<number>();
  let lastLen = 0;
  let lastHash = '';
  for (const k of KNOWN_DUMPS) {
    if (k.length > rom.length || tried.has(k.length)) continue;
    tried.add(k.length);
    lastLen = k.length;
    lastHash = await hashPrefix(k.length);
    if (lastHash === k.sha1) {
      return {
        title: h.title, gameCode: h.gameCode, maker: h.maker, revision: h.revision, unitCode: h.unitCode,
        usedSize: h.usedSize, size: rom.length, matchedSha1: k.sha1, dumpKind: k.kind,
      };
    }
  }
  if (rom.length < KNOWN_DUMPS[2].length) {
    throw new RomError('truncated', 'This ROM file is cut short (' + rom.length + ' bytes). Use the complete dump.');
  }
  throw new RomError('bad-dump',
    `This looks like the right game and revision, but the checksum does not match a known good dump ` +
    `(SHA-1 of the first ${lastLen} bytes is ${lastHash}). The file may be corrupted, patched, trimmed in an unusual way or ` +
    'a bad dump. Try another copy of your dump.');
}
