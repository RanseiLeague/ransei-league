// The MoveDef table of a Levels game: the ROM moves, then the added design moves (with their authored shapes), then Struggle. A move's NUMBER is its index here.
// The single-player page (labs/singleplayer/levels.js) and the battle (labs/skirmish/levelsbattle.js) must number moves alike: run reports carry both
// (moves known at run end, moves used in battle; docs/TELEMETRY_SCHEMA_V2.md). Both build the table with this function. Design choice, not ROM.

/** `base` = the pack's GameData, `movesJson` = the built design moves.json, `shapesJson` = data/design/shapes.json (without it, moves with an authored shape drop out and later numbers shift). */
export const levelsMoveData = (core, base, movesJson, shapesJson) =>
  core.withDesignMoves({ ...base, moveKeys: core.moveKeysFromDesign(movesJson, base.moves) }, movesJson, shapesJson);
