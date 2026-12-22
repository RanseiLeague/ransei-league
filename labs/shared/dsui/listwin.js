// DS UI kit: the game's list window (grid class). Used by the Warrior
// window, the item pick and the Menu. Entries are the game's 0x60-byte records [C]: +0x20 s16 choice id (-1 = empty
// slot, skipped by the cursor), +0x26 bar cell (five-state like buttons), +0x2A bit 0 = enabled (cleared = greyed). The cursor logic below
// is (arrows, wrap on a fresh press only) with the page flip (SE 4, two arrow objects at +0x40 / +0x44 [open: art]).
// Result codes follow [C]: a button press returns its index in the button array; a list pick returns buttonCount + entry index.
import { DS, DsButton } from './button.js';
import { drawRole, fontRole } from '../text.js';

export const ENTRY_H = 24, ENTRY_PITCH = 25;   // 0x18 entry height [C, descriptor]; 25 px apart [OBS]
export const SE = { pick: 0x0A, move: 4 };      // SE ids; the kit never plays sound, hosts may hook `se` [C ids]
export class ListWindow {
  /** opts: x, y (DS px of the first entry's origin; item pick x 21, y 110), cols, rows, entries [{id, cell, label, enabled}], buttons [DsButton], atlas (bar cells), font, se(id). */
  constructor(o) {
    Object.assign(this, { x: 21, y: 110, w: 127, cols: 1, rows: 2, entries: [], buttons: [], se: () => {} }, o);
    this.cursor = o.cursor ?? 0; this.page = 0; this.t = 0;
    if (!this.entries[this.cursor]) this.cursor = 0;
  }
  // ---- cursor ----
  valid(i) { return i >= 0 && i < this.entries.length && this.entries[i].id !== -1; }
  move(mask, fresh) {
    const c = this.cols, n = this.entries.length, row = Math.floor(this.cursor / c), col = this.cursor % c, lastRow = this.rows - 1;
    let to = this.cursor;
    if (mask & DS.DOWN) { if (row < lastRow) { if (this.valid(this.cursor + c)) to = this.cursor + c; } else if (fresh) to = col; }
    else if (mask & DS.UP) {
      if (row > 0) { if (this.valid(this.cursor - c)) to = this.cursor - c; }
      else if (fresh) { let r = lastRow; while (r >= 0 && !this.valid(r * c + col)) r--; if (r >= 0) to = r * c + col; }     // wrap to the lowest filled row of the column
    } else if (mask & DS.RIGHT) { if (col < c - 1) { if (this.valid(this.cursor + 1)) to = this.cursor + 1; } else if (fresh) to = row * c; }
    else if (mask & DS.LEFT) { if (col > 0) { if (this.valid(this.cursor - 1)) to = this.cursor - 1; } else if (fresh) to = Math.min(row * c + c - 1, n - 1); }
    if (to !== this.cursor && this.valid(to)) { this.cursor = to; this.se(SE.move); }
  }
  /** keys: DS mask of keys pressed this frame (`fresh`: a new press, not a repeat). Returns null, or {type:'pick'|'button'|'cancel', index, entry, code}. */
  press(keys, fresh = true) {
    for (let i = 0; i < this.buttons.length; i++) if (this.buttons[i].keyHit(keys)) return { type: 'button', index: i, code: this.buttons[i].code };
    if (keys & DS.B) return { type: 'cancel' };
    if (keys & (DS.UP | DS.DOWN | DS.LEFT | DS.RIGHT)) this.move(keys, fresh);
    if (keys & DS.A) { const e = this.entries[this.cursor]; if (e && e.enabled !== false) { this.se(SE.pick); return { type: 'pick', index: this.buttons.length + this.cursor, entry: this.cursor, id: e.id }; } }   // pick on a greyed entry: ignored [G]
    return null;
  }
  /** Pointer (DS px). Hover moves the cursor; click returns like press(). */
  point(x, y, click) {
    for (let i = 0; i < this.buttons.length; i++) if (this.buttons[i].contains(x, y)) return click ? { type: 'button', index: i, code: this.buttons[i].code } : null;
    for (let i = 0; i < this.entries.length; i++) { const r = this.rect(i); if (x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h && this.valid(i)) { this.cursor = i; return click ? this.press(DS.A) : null; } }
    return null;
  }
  rect(i) { const c = this.cols; return { x: this.x + (i % c) * (this.w + 1), y: this.y + Math.floor(i / c) * ENTRY_PITCH, w: this.w, h: ENTRY_H }; }
  // ---- drawing ----
  draw(ctx, k) {
    this.entries.forEach((e, i) => {
      if (e.id === -1) return;
      const r = this.rect(i), st = e.enabled === false ? (i === this.cursor ? 4 : 2) : (i === this.cursor ? 1 : 0);
      this.atlas.draw(ctx, e.cell + st, r.x, r.y, k);
      if (e.label && this.font) drawRole(ctx, this.font, fontRole(this.font), e.label, r.x + (e.labelX ?? 26), r.y + 4, k, { box: [r.x + (e.labelX ?? 26), r.x + r.w - 4, r.y + 1, r.y + 20] });   // [G] origin: the bar cells are 127 x 24 = a 21 px face (rows 0..20) + a 3 px shadow; the big font's cap ink is rows 3..11 below its origin, so origin y + 4 centres the cap on the face (descenders stay inside); x 26 clears the 24 px icon (the 24 px-high bars differ from the 18 px menu-button faces, which use y + 2 in docks)
    });
    for (const b of this.buttons) b.draw(ctx, k);
  }
}
/** The Warrior window: entry 0xA Warrior Skill (bar `lo` 342), 0xB Item (bar 347), Y info (236 at 65,165), Y swap (241 at 96,165), Back (256 at 194,165). */
export function warriorWindow(lo, font, { skillLabel = 'Warrior Skill', itemLabel = 'Item', canSkill = true, canItem = false, se } = {}) {
  const b = (code, cell, x, y, w, h, mask, mask2 = 0) => new DsButton(lo, { code, cell, x, y, w, h, mask, mask2 });
  return new ListWindow({
    atlas: lo, font, se, x: 21, y: 110, w: 127, cols: 1, rows: 2,
    entries: [{ id: 0xA, cell: 342, label: skillLabel, enabled: canSkill }, { id: 0xB, cell: 347, label: itemLabel, enabled: canItem }],
    buttons: [b(4, 236, 65, 165, 28, 26, DS.Y, DS.UP | DS.DOWN), b(5, 241, 96, 165, 28, 26, DS.Y, DS.LEFT | DS.RIGHT), b(2, 256, 194, 165, 59, 26, DS.B)],
  });
}
