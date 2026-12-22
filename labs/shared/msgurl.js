// URL of a decoded MSG text block: msgUrl('../../_out/text/', 3) -> '../../_out/text/msg_03.txt'. `block` must be a number.
export function msgUrl(dir, block) {
  if (!Number.isInteger(block)) throw new TypeError(`msgUrl: block must be an integer, got ${typeof block}`);
  return `${dir}msg_${String(block).padStart(2, '0')}.txt`;
}
