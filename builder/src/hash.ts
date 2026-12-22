// WebCrypto digests (browser and Node 20+ both expose globalThis.crypto.subtle).

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto (crypto.subtle) is not available. This page must be opened over https:// (or http://localhost). Open the site over https and try again.');
  return s;
}

export function toHex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}

async function digest(alg: string, data: Uint8Array): Promise<string> {
  // A fresh ArrayBuffer-backed view keeps the typings and every runtime happy.
  const view = data as Uint8Array<ArrayBuffer>;
  return toHex(new Uint8Array(await subtle().digest(alg, view)));
}

export const sha1Hex = (d: Uint8Array): Promise<string> => digest('SHA-1', d);
export const sha256Hex = (d: Uint8Array): Promise<string> => digest('SHA-256', d);
