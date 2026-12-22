// Pure (no three) so node tests can import it.
/** Prop draw shift in cells (half-cell steps), as the original does: the instance creator sets actor bit 5 / 6 / 7 for prop objA 75 (gimmick 89) / 70 (gimmick) /
 *  78 (gimmick 112); the draw then adds to the cell-centre position (x = cell.x<<14 + .., z = cell.y<<14 + ..): bit 5 x + 0x2000, bit 6 z - 0x2000,
 *  bit 7 x + 0x2000 and z + 0x2000 (0x4000 = one cell). A 2x2 wheel (200 x 200 mesh around its origin) therefore sits on the middle of its footprint, not on the record cell. */
export const PROP_SHIFT = { 75: [0.5, 0], 70: [0, -0.5], 78: [0.5, 0.5] };
export function propShift(nnn) { return PROP_SHIFT[nnn] || [0, 0]; }
