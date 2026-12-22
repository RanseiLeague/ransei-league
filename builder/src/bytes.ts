// Little-endian readers on plain Uint8Array views. Out-of-range reads throw (corrupt or hostile ROM).

export function u8(b: Uint8Array, o: number): number {
  if (o < 0 || o >= b.length) throw new RangeError('read past end @' + o);
  return b[o];
}
export function u16(b: Uint8Array, o: number): number {
  if (o < 0 || o + 2 > b.length) throw new RangeError('read past end @' + o);
  return b[o] | (b[o + 1] << 8);
}
export function s16(b: Uint8Array, o: number): number {
  return (u16(b, o) << 16) >> 16;
}
export function u32(b: Uint8Array, o: number): number {
  if (o < 0 || o + 4 > b.length) throw new RangeError('read past end @' + o);
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}
export function s32(b: Uint8Array, o: number): number {
  return u32(b, o) | 0;
}
/** Sign-extend the low `bits` bits of v. */
export function sext(v: number, bits: number): number {
  return v & (1 << (bits - 1)) ? v - (1 << bits) : v;
}
/** Bytes [o, o+n) clamped to the buffer, as a view (no copy). */
export function slice(b: Uint8Array, o: number, n: number): Uint8Array {
  const a = Math.min(Math.max(o, 0), b.length);
  return b.subarray(a, Math.min(a + Math.max(n, 0), b.length));
}
export function ascii(b: Uint8Array, o: number, n: number): string {
  let s = '';
  for (let i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]);
  return s;
}
export function magic(b: Uint8Array, o: number): string {
  return ascii(b, o, 4);
}
