// ROM identification and validation: header checks first (fast, friendly errors), SHA-1 last.
//
// Hashes of the expected dumps are allowed in the repo. Two revisions are accepted (header byte 0x1E), each as the full 256 MB image,
// the DSi-trimmed image or the NDS-trimmed image (everything after the trim point is 0xFF padding in the full image).
// Both revisions have the same ARM9 / overlay code and file layout, so no address differs (docs/ROM_REVISIONS.md).
import { ascii, u16, u32 } from './bytes.ts';
import { sha1Hex } from './hash.ts';

export const EXPECTED_GAME_CODE = 'VPYT';
export const ACCEPTED_REVISIONS: readonly number[] = [0, 1];
export const EXPECTED_TITLE = 'PSL_E';
/** File names of the accepted ROMs, as shown to players (owner-approved, 2026-12-23). Only for messages and pages: the file name is never checked. */
export const ROM_FILE_NAMES: readonly string[] = [
  'Pokémon Conquest (NTR-VPYT) (Rev. 0).nds',
  'Pokemon Conquest (USA, Australia) (Rev 1) (NDSi Enhanced).nds',
];
/** Appended to the wrong-ROM errors; each name stays on a line of its own (the pages show those lines unwrapped). */
const acceptedRoms = (): string => '\nAccepted ROMs:\n' + ROM_FILE_NAMES.join('\n');

export type DumpKind = 'full' | 'dsi-trimmed' | 'nds-trimmed';

/** SHA-1 of the first `length` bytes of each accepted dump. A revision can have several dump forms that agree in everything the builder reads
 *  (secure area encrypted or not, DSi-only region). The first `full` entry of a revision is its canonical hash, so keep the order. */
export const KNOWN_DUMPS: readonly { revision: number; length: number; sha1: string; kind: DumpKind }[] = [
  { revision: 1, length: 268435456, sha1: '308e1609929dd78dbbff4f531a2cd17f873a3778', kind: 'full' },
  { revision: 1, length: 153946112, sha1: '80e69ff759263dc01795a08624374f99942a1e9b', kind: 'dsi-trimmed' },
  { revision: 1, length: 153325056, sha1: '9bc65aa63e69726be2621f5bb7b7a32df206ccf2', kind: 'nds-trimmed' },
  { revision: 0, length: 268435456, sha1: 'a3ba5055e4e788a8a38d246d14ce04ea0404bce5', kind: 'full' },
  { revision: 0, length: 153946112, sha1: '1fbae6e80ae24f41504adb37c1687e8872b40948', kind: 'dsi-trimmed' },
  { revision: 0, length: 153325056, sha1: '8d89fee7797e5b3317b6e8d849a074bf65ca3c43', kind: 'nds-trimmed' },
  // Rev 0, second form: secure area decrypted, DSi-only region (0x9280000..) different.
  { revision: 0, length: 268435456, sha1: 'abebe612e7eab36dfee00e97c3c132fb2a5052d8', kind: 'full' },
  { revision: 0, length: 153946112, sha1: '826ea3cb88f070748bc64d541793389c0c72253c', kind: 'dsi-trimmed' },
  { revision: 0, length: 153325056, sha1: '8ee3b173a1926eb7b5f2c164b6d14ac97117399a', kind: 'nds-trimmed' },
];
/** The pack records the full-dump hash of its revision, so trimmed and full dumps of one revision give identical packs. */
export const canonicalSha1 = (revision: number): string => {
  const k = KNOWN_DUMPS.find((d) => d.revision === revision && d.kind === 'full');
  if (!k) throw new Error('no known dump for revision ' + revision);
  return k.sha1;
};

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
  dumpKind: DumpKind;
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
        `game code ${EXPECTED_GAME_CODE}, revision ${ACCEPTED_REVISIONS.join(' or ')}.` + acceptedRoms());
    }
    throw new RomError('wrong-game',
      `This ROM is "${h.title || 'unknown'}" (game code ${h.gameCode}), not Pokemon Conquest. This port needs Pokemon Conquest ` +
      `(USA/Australia), game code ${EXPECTED_GAME_CODE}.` + acceptedRoms());
  }
  if (!ACCEPTED_REVISIONS.includes(h.revision)) {
    throw new RomError('wrong-revision',
      `This is revision ${h.revision} of Pokemon Conquest. This port needs revision ${ACCEPTED_REVISIONS.join(' or ')}.` + acceptedRoms());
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
  let lastLen = 0;
  let lastHash = '';
  const dumps = KNOWN_DUMPS.filter((d) => d.revision === h.revision);
  for (const len of new Set(dumps.map((d) => d.length))) {
    if (len > rom.length) continue;
    lastLen = len;
    lastHash = await hashPrefix(len);
    const k = dumps.find((d) => d.length === len && d.sha1 === lastHash);
    if (k) {
      return {
        title: h.title, gameCode: h.gameCode, maker: h.maker, revision: h.revision, unitCode: h.unitCode,
        usedSize: h.usedSize, size: rom.length, matchedSha1: k.sha1, dumpKind: k.kind,
      };
    }
  }
  if (rom.length < Math.min(...dumps.map((d) => d.length))) {
    throw new RomError('truncated', 'This ROM file is cut short (' + rom.length + ' bytes). Use the complete dump.');
  }
  throw new RomError('bad-dump',
    `This looks like the right game and revision, but the checksum does not match a known good dump ` +
    `(SHA-1 of the first ${lastLen} bytes is ${lastHash}). The file may be corrupted, patched, trimmed in an unusual way or ` +
    'a bad dump. Try another copy of your dump.');
}
