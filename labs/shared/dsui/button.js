// DS UI kit: the cell buttons of the lower screen (builds one, binds keys).
// A button is 5 consecutive cells of an atlas: +0 normal, +1 selected (yellow frame), +2 disabled, +3 [open], +4 disabled + selected
// (hud.py `cmd`: same indices). Some buttons are single cells (Y / Back: 236, 241, 256 with +1 pressed).
// Key masks are the DS REG_KEYINPUT bits the code passes to; KEYS maps them to the lab's keyboard.
export const DS = { A: 0x1, B: 0x2, SELECT: 0x4, START: 0x8, RIGHT: 0x10, LEFT: 0x20, UP: 0x40, DOWN: 0x80, R: 0x100, L: 0x200, X: 0x400, Y: 0x800 };
export const KEYS = {
  Enter: DS.A, z: DS.A, Z: DS.A, Escape: DS.B, Backspace: DS.B, x: DS.X, X: DS.X, y: DS.Y, Y: DS.Y, m: DS.START, M: DS.START, Tab: DS.START,
  ArrowRight: DS.RIGHT, ArrowLeft: DS.LEFT, ArrowUp: DS.UP, ArrowDown: DS.DOWN,
};
export const STATE = { normal: 0, selected: 1, disabled: 2, disabledSelected: 4 };
export class DsButton {
  /** code: the argument the game passes (returned on press); cell: first cell; x, y: DS origin of the cell; w, h: hit rect; mask: DS key bits. */
  constructor(atlas, { code, cell, x, y, w, h, mask = 0, mask2 = 0, enabled = true }) { Object.assign(this, { atlas, code, cell, x, y, w, h, mask, mask2, enabled, selected: false, pressed: 0 }); }
  state() { return this.enabled ? (this.selected ? STATE.selected : STATE.normal) : (this.selected ? STATE.disabledSelected : STATE.disabled); }
  draw(ctx, k) { const a = this.atlas; a.draw(ctx, a.has(this.cell + this.state()) ? this.cell + this.state() : this.cell, this.x, this.y, k); }
  contains(x, y) { return x >= this.x && y >= this.y && x < this.x + this.w && y < this.y + this.h; }
  /** keys: DS mask of the keys newly pressed this frame. */
  keyHit(keys) { return this.enabled && !!(keys & this.mask); }   // mask2 (arg 4: Up / Down, Left / Right) is stored but its meaning is [open]; it does not fire the button alone
}
