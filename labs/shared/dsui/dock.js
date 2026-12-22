// DS UI kit: a dock is a rectangle of one DS screen (`src`, in that screen's own coordinates) anchored to a window edge.
// Everything inside is drawn and hit-tested in DS coordinates, so positions are the original's (from the layout code), and the dock only
// supplies the window origin. Margin m = 4 DS px.
export const MARGIN = 4;
export class Dock {
  /** anchor: 'tl' 'tr' 'tc' 'bl' 'br' 'bc' (x, y of the corner / edge centre); dx, dy: extra DS px offset (stacking under another dock). */
  constructor(name, src, anchor, dx = 0, dy = 0) { this.name = name; this.src = src; this.anchor = anchor; this.dx = dx; this.dy = dy; }
  /** Window origin in device pixels of DS point (0, 0) of the screen, for window size (wDev, hDev) and scale k. */
  origin(wDev, hDev, k) {
    const s = this.src, a = this.anchor, m = MARGIN * k; let x, y;
    x = a[1] === 'l' ? m : a[1] === 'r' ? wDev - m - s.w * k : Math.round((wDev - s.w * k) / 2);
    y = a[0] === 't' ? m : hDev - m - s.h * k;
    return [x + this.dx * k - s.x * k, y + this.dy * k - s.y * k];
  }
  /** Run draw(ctx, k) with the screen's DS (0, 0) translated to the dock origin, clipped to the dock rect. */
  draw(ctx, wDev, hDev, k, draw) {
    const [ox, oy] = this.origin(wDev, hDev, k), s = this.src;
    ctx.save(); ctx.translate(ox, oy); ctx.beginPath(); ctx.rect(s.x * k, s.y * k, s.w * k, s.h * k); ctx.clip(); draw(ctx, k); ctx.restore();
  }
  /** Device pixel -> DS coordinates of the screen. */
  toDS(wDev, hDev, k, px, py) { const [ox, oy] = this.origin(wDev, hDev, k); return [(px - ox) / k, (py - oy) / k]; }
}
