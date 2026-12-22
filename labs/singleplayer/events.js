// EVENT TABLE: id + ROM stage-object art (stl_stageobje stills) for an event node, and the choice kinds the ENGINE can offer. All wording (title, text, choice labels) is in lines.json as event.<id>.title / .text / .choice.<kind> (user-edited). The effects are never defined here: the engine's event node (core openNode 'event' -> rewardOptions) offers the
// choices (item / Link boost / gold / Pokemon; a Pokemon joins at once without a warrior; warriors come from Warrior camp event Routes (warriorcamp.js)) and pickReward applies the one chosen. The event shown is picked by the node seed (UI side).
// art = stl_stageobje record number: 50 chest, 11 Hot Spring, 62 grass, 24 Oasis, 30 Pokeball, 21 gimmick 65.
// Not in the engine (listed in the SP-3 report): heals (full heal after battles is implicit), risky / gamble events, trades, items with costs.
export const EVENTS = [
  { id: 'chest', art: 50, choices: ['item', 'money', 'link', 'pokemon'] },
  { id: 'spring', art: 11, choices: ['link', 'item', 'money', 'pokemon'] },
  { id: 'grass', art: 62, choices: ['pokemon', 'item', 'link', 'money'] },
  { id: 'oasis', art: 24, choices: ['item', 'link', 'money', 'pokemon'] },
  { id: 'ball', art: 30, choices: ['pokemon', 'item', 'money', 'link'] },
  { id: 'bucket', art: 21, choices: ['money', 'link', 'item', 'pokemon'] },
];
export const eventFor = node => EVENTS[(node.seed >>> 0) % EVENTS.length];
