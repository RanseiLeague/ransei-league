// Sound pack: reads the player's own snd/PSL.sdat and keeps what the SFX engine needs:
// the SSAR archives and banks the 179-entry PlaySE cue table uses, and the wave archives those banks reference.
// The raw inner files are copied unchanged (nothing is decoded here); the browser decodes and synthesizes them (labs/shared/sound).
// golden-tested against its _out/sound output (builder/test/sound.test.ts).
import { u16, u32 } from './bytes.ts';
import { jsonBytes } from './json.ts';
import type { Arm } from './rules.ts';
import type { PackFile } from './types.ts';

export const SE_TABLE = 0x020af48c;   // u16 triples (SSAR id, bank id, index in the SSAR), indexed by the cue id
export const SE_COUNT = 179;          // PlaySE checks cue < 0xB3 at
export const SOUND_ENGINE_VERSION = 1;
export const BGM_TABLE = 0x020af02c;   // u16 per BGM id: SDAT file number (ids 0..4 = STRM, ids 5..43 = SSEQ index); PlayBGM checks id < 0x2C; table read by
export const BGM_COUNT = 44;
export const BGM_FIRST_SEQ = 5;        // ids below 5 start a stream, the rest a sequence
export const BGM_VERSION = 2;
export const VOICE_TABLE = 0x020af16c;   // u32 per species record (Pokemon.dat index, 200): voice ordinal; PlayVoice starts SSAR 0x3D + table[species], entry 0, volume <= 0x7F
export const VOICE_COUNT = 200;
export const VOICE_FIRST_SSAR = 61;
export const VOICE_VERSION = 1;
export const NO_BGM = 41;             // Map.dat BGM field value meaning 'use the kingdom's theme'
export const BATTLE_THEME_BASE = 12;  // BGM id of the first battle theme (BGM_BATTLE_NORMAL); battle theme = 12 + kingdom index (17 = SPECIAL, 18 = BOSS)
const KINDS = ['seq', 'seqarc', 'bank', 'wavearc', 'player', 'group', 'strmplayer', 'strm'] as const;
type Kind = (typeof KINDS)[number];
export const EXT: Record<string, string> = { seqarc: 'ssar', bank: 'sbnk', wavearc: 'swar' };
const NONE = 0xffff;

export interface SdatInfo {
  fat: [number, number][];
  /** inner file id per record index (-1 = no record) */
  files: Record<'seq' | 'seqarc' | 'bank' | 'wavearc' | 'strm', number[]>;
  /** the 4 wave archive ids of each bank (-1 = no bank) */
  bankWaves: (number[] | null)[];
  /** INFO SEQ records: the bank and volume of each sequence (null = no record) */
  seqs: ({ bank: number; vol: number } | null)[];
}

/** INFO + FAT of the SDAT (only what the sound pack needs; names (SYMB) are not read). */
export function parseSdat(b: Uint8Array): SdatInfo {
  if (b[0] !== 0x53 || b[1] !== 0x44 || b[2] !== 0x41 || b[3] !== 0x54) throw new Error('snd/PSL.sdat is not an SDAT');
  const infoO = u32(b, 0x18), fatO = u32(b, 0x20);
  const fat: [number, number][] = [];
  const nFat = u32(b, fatO + 8);
  for (let i = 0; i < nFat; i++) fat.push([u32(b, fatO + 12 + i * 16), u32(b, fatO + 16 + i * 16)]);
  const recs = (k: Kind): (number | null)[] => {
    const ro = infoO + u32(b, infoO + 8 + KINDS.indexOf(k) * 4), n = u32(b, ro);
    const out: (number | null)[] = [];
    for (let j = 0; j < n; j++) { const o = u32(b, ro + 4 + j * 4); out.push(o === 0 ? null : infoO + o); }
    return out;
  };
  const fileOf = (k: Kind): number[] => recs(k).map((o) => (o === null ? -1 : u16(b, o)));
  const bankWaves = recs('bank').map((o) => (o === null ? null : [0, 1, 2, 3].map((q) => u16(b, o + 4 + 2 * q))));
  const seqs = recs('seq').map((o) => (o === null ? null : { bank: u16(b, o + 4), vol: b[o + 6] }));
  return { seqs, fat, files: { seq: fileOf('seq'), seqarc: fileOf('seqarc'), bank: fileOf('bank'), wavearc: fileOf('wavearc'), strm: fileOf('strm') }, bankWaves };
}

/** End of the last non-stream file in the SDAT: the streams (intro / ending / staff roll, 33.9 MB) sit after it and are not kept by the compact ROM image (lazyrom.ts). */
export function sdatKeepLength(head: Uint8Array, total: number): number {
  const info = parseSdat(head);
  let end = 0;
  for (const k of ['seq', 'seqarc', 'bank', 'wavearc'] as const) for (const f of info.files[k]) if (f >= 0 && f < info.fat.length) end = Math.max(end, info.fat[f][0] + info.fat[f][1]);
  return Math.min(total, end);
}

export interface SoundEngineDoc {
  v: number;
  /** [ssar, bank, index in the SSAR] per cue id */
  cues: [number, number, number][];
  /** bank id -> its 4 wave archive ids (65535 = none) */
  banks: Record<string, number[]>;
  ssar: number[]; bank: number[]; wavearc: number[];
}

/** The pack files: sound/engine.json + sound/raw/{seqarc,bank,wavearc}/NNNN.{ssar,sbnk,swar}. */
export function buildSound(sdat: Uint8Array, arm: Arm): { files: PackFile[]; doc: SoundEngineDoc; bytes: number } {
  const info = parseSdat(sdat);
  const cues: [number, number, number][] = [];
  const t0 = SE_TABLE - arm.base;
  for (let i = 0; i < SE_COUNT; i++) cues.push([u16(arm.arm9, t0 + i * 6), u16(arm.arm9, t0 + i * 6 + 2), u16(arm.arm9, t0 + i * 6 + 4)]);
  const inner = (k: 'seqarc' | 'bank' | 'wavearc', id: number): Uint8Array => {
    const f = info.files[k][id];
    if (f === undefined || f < 0) throw new Error(`sound: no ${k} ${id}`);
    const [o, n] = info.fat[f];
    if (o + n > sdat.length) throw new Error(`sound: ${k} ${id} lies outside the SDAT`);
    return sdat.subarray(o, o + n);
  };
  const ssars = [...new Set(cues.map((c) => c[0]))].sort((a, b) => a - b);
  const banks = new Set<number>(cues.map((c) => c[1]));
  for (const s of ssars) {   // the bank each entry declares (equal to the table's for all 179 cues, but a cue may be added later)
    const d = inner('seqarc', s), n = u32(d, 0x1c);
    for (let k = 0; k < n; k++) banks.add(u16(d, 0x20 + k * 12 + 4));
  }
  const bankIds = [...banks].sort((a, b) => a - b);
  const bankDoc: Record<string, number[]> = {};
  const waves = new Set<number>();
  for (const b of bankIds) {
    const w = info.bankWaves[b];
    if (!w) throw new Error('sound: no bank ' + b);
    bankDoc[String(b)] = w;
    for (const a of w) if (a !== NONE && info.files.wavearc[a] !== undefined && info.files.wavearc[a] >= 0) waves.add(a);
  }
  const waveIds = [...waves].sort((a, b) => a - b);
  const doc: SoundEngineDoc = { v: SOUND_ENGINE_VERSION, cues, banks: bankDoc, ssar: ssars, bank: bankIds, wavearc: waveIds };
  const pad = (n: number): string => String(n).padStart(4, '0');
  const files: PackFile[] = [{ path: 'sound/engine.json', bytes: jsonBytes(doc) }];
  let bytes = 0;
  for (const [k, ids] of [['seqarc', ssars], ['bank', bankIds], ['wavearc', waveIds]] as const) {
    for (const id of ids) { const d = inner(k, id); bytes += d.length; files.push({ path: `sound/raw/${k}/${pad(id)}.${EXT[k]}`, bytes: d }); }
  }
  return { files, doc, bytes };
}

export interface BgmDoc {
  v: number;
  /** BGM id (0..43) -> sequence index (SSEQ number in the SDAT), -1 = stream slot (ids 0..4, not packed yet) */
  ids: number[];
  /** sequence index (as a string) -> { bank, volume } of every sequence the table names */
  seqs: Record<string, { bank: number; vol: number }>;
  /** bank id -> its 4 wave archive ids (65535 = none) for the banks of these sequences */
  banks: Record<string, number[]>;
  /** wave archive ids kept for them */
  wavearc: number[];
  /** BGM id per Map.dat record (battle config): the record's own override (word at +8 bits 18..23) when it is not 41, else the kingdom's battle theme 12 + kingdom index;
   *  records no kingdom owns (18, 19, 21, 22) get BOSS (30) [G: the ROM takes the theme from the live battle struct]. */
  battle: number[];
}

/** BGM pack (sound step 2): the BGM id table, the SSEQ files it names and their banks / wave archives (raw files `sound/raw/{seq,bank,wavearc}/NNNN.*`). */
export function buildBgm(sdat: Uint8Array, arm: Arm, mapDat: Uint8Array, kuniDat: Uint8Array): { files: PackFile[]; doc: BgmDoc; bytes: number } {
  const info = parseSdat(sdat);
  const t0 = BGM_TABLE - arm.base, ids: number[] = [], seqs: Record<string, { bank: number; vol: number }> = {};
  for (let i = 0; i < BGM_COUNT; i++) {
    const v = u16(arm.arm9, t0 + i * 2);
    if (i < BGM_FIRST_SEQ) { ids.push(-1); continue; }
    if (!info.seqs[v]) throw new Error(`sound: BGM id ${i} names missing sequence ${v}`);
    ids.push(v); seqs[String(v)] = info.seqs[v]!;
  }
  const seqIds = Object.keys(seqs).map(Number).sort((a, b) => a - b);
  const bankIds = [...new Set(seqIds.map((q) => seqs[String(q)].bank))].sort((a, b) => a - b);
  const banks: Record<string, number[]> = {}, waves = new Set<number>();
  for (const b of bankIds) {
    const w = info.bankWaves[b];
    if (!w) throw new Error('sound: no bank ' + b);
    banks[String(b)] = w;
    for (const a of w) if (a !== NONE && info.files.wavearc[a] !== undefined && info.files.wavearc[a] >= 0) waves.add(a);
  }
  const waveIds = [...waves].sort((a, b) => a - b);
  const battle: number[] = [], nMap = Math.floor(mapDat.length / 24);
  for (let i = 0; i < nMap; i++) battle.push((u32(mapDat, i * 24 + 8) >>> 18) & 63);
  for (let k = 0; k < Math.floor(kuniDat.length / 24); k++) {
    const rec = (u32(kuniDat, k * 24 + 0x14) >>> 15) & 127;   // the kingdom's own battle config
    if (rec < nMap && battle[rec] === NO_BGM) battle[rec] = BATTLE_THEME_BASE + k;
  }
  for (let i = 0; i < nMap; i++) if (battle[i] === NO_BGM) battle[i] = BATTLE_THEME_BASE + 18;
  const doc: BgmDoc = { v: BGM_VERSION, ids, seqs, banks, wavearc: waveIds, battle };
  const pad = (n: number): string => String(n).padStart(4, '0');
  const files: PackFile[] = [{ path: 'sound/bgm.json', bytes: jsonBytes(doc) }];
  let bytes = 0;
  const add = (kind: 'seq' | 'bank' | 'wavearc', id: number, ext: string): void => {
    const f = info.files[kind][id];
    if (f === undefined || f < 0) throw new Error(`sound: no ${kind} ${id}`);
    const [o, n] = info.fat[f];
    if (o + n > sdat.length) throw new Error(`sound: ${kind} ${id} lies outside the SDAT`);
    bytes += n; files.push({ path: `sound/raw/${kind}/${pad(id)}.${ext}`, bytes: sdat.subarray(o, o + n) });
  };
  for (const q of seqIds) add('seq', q, 'sseq');
  for (const b of bankIds) add('bank', b, 'sbnk');
  for (const w of waveIds) add('wavearc', w, 'swar');
  return { files, doc, bytes };
}

export interface VoicesDoc {
  v: number;
  /** species record (Pokemon.dat index) -> voice ordinal; the voice SSAR of a species is first + table[record] (entry 0) */
  table: number[];
  first: number;
  ssar: number[]; bank: number[];
  banks: Record<string, number[]>;
  wavearc: number[];
}

/** Pokemon voices: the species table, the 200 voice SSARs, their banks and wave archives (raw files in the same `sound/raw/{seqarc,bank,wavearc}` tree). */
export function buildVoices(sdat: Uint8Array, arm: Arm): { files: PackFile[]; doc: VoicesDoc; bytes: number } {
  const info = parseSdat(sdat);
  const t0 = VOICE_TABLE - arm.base, table: number[] = [];
  for (let i = 0; i < VOICE_COUNT; i++) { const v = u32(arm.arm9, t0 + i * 4); if (v >= VOICE_COUNT) throw new Error(`sound: voice table entry ${i} = ${v}`); table.push(v); }
  const ssars = Array.from({ length: VOICE_COUNT }, (_, i) => VOICE_FIRST_SSAR + i);
  const inner = (k: 'seqarc' | 'bank' | 'wavearc', id: number): Uint8Array => {
    const f = info.files[k][id];
    if (f === undefined || f < 0) throw new Error(`sound: no ${k} ${id}`);
    const [o, n] = info.fat[f];
    if (o + n > sdat.length) throw new Error(`sound: ${k} ${id} lies outside the SDAT`);
    return sdat.subarray(o, o + n);
  };
  const bankSet = new Set<number>();
  for (const s of ssars) { const d = inner('seqarc', s), n = u32(d, 0x1c); for (let k = 0; k < n; k++) bankSet.add(u16(d, 0x20 + k * 12 + 4)); }
  const bank = [...bankSet].sort((a, b) => a - b), banks: Record<string, number[]> = {}, waves = new Set<number>();
  for (const b of bank) {
    const w = info.bankWaves[b]; if (!w) throw new Error('sound: no bank ' + b);
    banks[String(b)] = w;
    for (const a of w) if (a !== NONE && info.files.wavearc[a] !== undefined && info.files.wavearc[a] >= 0) waves.add(a);
  }
  const wavearc = [...waves].sort((a, b) => a - b);
  const doc: VoicesDoc = { v: VOICE_VERSION, table, first: VOICE_FIRST_SSAR, ssar: ssars, bank, banks, wavearc };
  const pad = (n: number): string => String(n).padStart(4, '0');
  const files: PackFile[] = [{ path: 'sound/voices.json', bytes: jsonBytes(doc) }];
  let bytes = 0;
  for (const [k, ids] of [['seqarc', ssars], ['bank', bank], ['wavearc', wavearc]] as const) for (const id of ids) { const d = inner(k, id); bytes += d.length; files.push({ path: `sound/raw/${k}/${pad(id)}.${EXT[k]}`, bytes: d }); }
  return { files, doc, bytes };
}
