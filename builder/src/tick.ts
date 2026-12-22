// Cooperative yielding so a long build on the browser main thread keeps the page (progress bar) alive.
let last = 0;
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export async function maybeYield(everyMs = 40): Promise<void> {
  const t = now();
  if (t - last < everyMs) return;
  await new Promise<void>((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => { ch.port1.close(); resolve(); };
      ch.port2.postMessage(0);
    } else setTimeout(resolve, 0);
  });
  last = now();
}
