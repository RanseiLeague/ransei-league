// Deterministic JSON bytes.
const enc = new TextEncoder();
export const jsonBytes = (v: unknown, indent?: number): Uint8Array => enc.encode(JSON.stringify(v, null, indent));
export const strBytes = (s: string): Uint8Array => enc.encode(s);
