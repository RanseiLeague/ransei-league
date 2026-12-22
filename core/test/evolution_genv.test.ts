// GEN V EVOLUTION AUDIT (user 2026-11-15 / DATA_PROVENANCE): every evolution of the 200 species against the Gen V rule, table driven.
// GENV is written out from Gen V (Black / White 2) facts and the decided 6.2 substitutes; it is checked against data/design/evolutions_draft.json (the source of
// builder/src/design.ts designEvolutions) and each row is run through the engine's real triggers (evolutionsAtBattleEnd / itemEvolutionsFor).
// Spec: Ln = level n; H = happiness (Gen V friendship); C = trade -> Link Cable item; S:x = stone x; I:x = item x alone (Gen V held item or trade holding x: no Link Cable, design choice 2026-11-22; Razor Claw: no time of day);
// G(M|F):x = stone x + gender; @g = rows of one random reroll group. Exceptions to Gen V (user decisions): Glaceon (Ice Stone instead of Icy Rock), Leafeon (Leaf Stone instead of Mossy Rock),
// Espeon / Umbreon (happiness with a 50 / 50 reroll instead of friendship by day / night), Weavile (no night), every trade row (Link Cable).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evolutionsAtBattleEnd, itemEvolutionsFor, parseEvolutionRules } from '../src/index.ts';
import type { LevelEvoRule } from '../src/index.ts';

const GENV: [number, number, string][] = [
  [4, 5, 'L16'],  // Charmander -> Charmeleon
  [5, 6, 'L36'],  // Charmeleon -> Charizard
  [23, 24, 'L22'],  // Ekans -> Arbok
  [25, 26, 'S:Thunder Stone'],  // Pikachu -> Raichu
  [39, 40, 'S:Moon Stone'],  // Jigglypuff -> Wigglytuff
  [41, 42, 'L22'],  // Zubat -> Golbat
  [42, 169, 'H'],  // Golbat -> Crobat
  [52, 53, 'L28'],  // Meowth -> Persian
  [63, 64, 'L16'],  // Abra -> Kadabra
  [64, 65, 'C'],  // Kadabra -> Alakazam
  [66, 67, 'L28'],  // Machop -> Machoke
  [67, 68, 'C'],  // Machoke -> Machamp
  [92, 93, 'L25'],  // Gastly -> Haunter
  [93, 94, 'C'],  // Haunter -> Gengar
  [95, 208, 'I:Metal Coat'],  // Onix -> Steelix
  [111, 112, 'L42'],  // Rhyhorn -> Rhydon
  [112, 464, 'I:Protector'],  // Rhydon -> Rhyperior
  [123, 212, 'I:Metal Coat'],  // Scyther -> Scizor
  [129, 130, 'L20'],  // Magikarp -> Gyarados
  [133, 134, 'S:Water Stone'],  // Eevee -> Vaporeon
  [133, 135, 'S:Thunder Stone'],  // Eevee -> Jolteon
  [133, 136, 'S:Fire Stone'],  // Eevee -> Flareon
  [133, 196, 'H@eevee-psy-dark'],  // Eevee -> Espeon
  [133, 197, 'H@eevee-psy-dark'],  // Eevee -> Umbreon
  [133, 470, 'S:Leaf Stone'],  // Eevee -> Leafeon
  [133, 471, 'S:Ice Stone'],  // Eevee -> Glaceon
  [147, 148, 'L30'],  // Dratini -> Dragonair
  [148, 149, 'L55'],  // Dragonair -> Dragonite
  [172, 25, 'H'],  // Pichu -> Pikachu
  [174, 39, 'H'],  // Igglybuff -> Jigglypuff
  [179, 180, 'L15'],  // Mareep -> Flaaffy
  [180, 181, 'L30'],  // Flaaffy -> Ampharos
  [194, 195, 'L20'],  // Wooper -> Quagsire
  [200, 429, 'S:Dusk Stone'],  // Misdreavus -> Mismagius
  [204, 205, 'L31'],  // Pineco -> Forretress
  [215, 461, 'I:Razor Claw'],  // Sneasel -> Weavile
  [246, 247, 'L30'],  // Larvitar -> Pupitar
  [247, 248, 'L55'],  // Pupitar -> Tyranitar
  [252, 253, 'L16'],  // Treecko -> Grovyle
  [253, 254, 'L36'],  // Grovyle -> Sceptile
  [280, 281, 'L20'],  // Ralts -> Kirlia
  [281, 282, 'L30'],  // Kirlia -> Gardevoir
  [281, 475, 'GM:Dawn Stone'],  // Kirlia -> Gallade
  [304, 305, 'L32'],  // Aron -> Lairon
  [305, 306, 'L42'],  // Lairon -> Aggron
  [347, 348, 'L40'],  // Anorith -> Armaldo
  [355, 356, 'L37'],  // Duskull -> Dusclops
  [356, 477, 'I:Reaper Cloth'],  // Dusclops -> Dusknoir
  [361, 362, 'L42'],  // Snorunt -> Glalie
  [361, 478, 'GF:Dawn Stone'],  // Snorunt -> Froslass
  [363, 364, 'L32'],  // Spheal -> Sealeo
  [364, 365, 'L44'],  // Sealeo -> Walrein
  [374, 375, 'L20'],  // Beldum -> Metang
  [375, 376, 'L45'],  // Metang -> Metagross
  [390, 391, 'L14'],  // Chimchar -> Monferno
  [391, 392, 'L36'],  // Monferno -> Infernape
  [393, 394, 'L16'],  // Piplup -> Prinplup
  [394, 395, 'L36'],  // Prinplup -> Empoleon
  [396, 397, 'L14'],  // Starly -> Staravia
  [397, 398, 'L34'],  // Staravia -> Staraptor
  [399, 400, 'L15'],  // Bidoof -> Bibarel
  [403, 404, 'L15'],  // Shinx -> Luxio
  [404, 405, 'L30'],  // Luxio -> Luxray
  [410, 411, 'L30'],  // Shieldon -> Bastiodon
  [425, 426, 'L28'],  // Drifloon -> Drifblim
  [433, 358, 'H'],  // Chingling -> Chimecho
  [443, 444, 'L24'],  // Gible -> Gabite
  [444, 445, 'L48'],  // Gabite -> Garchomp
  [446, 143, 'H'],  // Munchlax -> Snorlax
  [447, 448, 'H'],  // Riolu -> Lucario
  [451, 452, 'L40'],  // Skorupi -> Drapion
  [453, 454, 'L37'],  // Croagunk -> Toxicroak
  [495, 496, 'L17'],  // Snivy -> Servine
  [496, 497, 'L36'],  // Servine -> Serperior
  [498, 499, 'L17'],  // Tepig -> Pignite
  [499, 500, 'L36'],  // Pignite -> Emboar
  [501, 502, 'L17'],  // Oshawott -> Dewott
  [502, 503, 'L36'],  // Dewott -> Samurott
  [511, 512, 'S:Leaf Stone'],  // Pansage -> Simisage
  [513, 514, 'S:Fire Stone'],  // Pansear -> Simisear
  [515, 516, 'S:Water Stone'],  // Panpour -> Simipour
  [517, 518, 'S:Moon Stone'],  // Munna -> Musharna
  [522, 523, 'L27'],  // Blitzle -> Zebstrika
  [524, 525, 'L25'],  // Roggenrola -> Boldore
  [525, 526, 'C'],  // Boldore -> Gigalith
  [529, 530, 'L31'],  // Drilbur -> Excadrill
  [532, 533, 'L25'],  // Timburr -> Gurdurr
  [533, 534, 'C'],  // Gurdurr -> Conkeldurr
  [540, 541, 'L20'],  // Sewaddle -> Swadloon
  [541, 542, 'H'],  // Swadloon -> Leavanny
  [543, 544, 'L22'],  // Venipede -> Whirlipede
  [544, 545, 'L30'],  // Whirlipede -> Scolipede
  [546, 547, 'S:Sun Stone'],  // Cottonee -> Whimsicott
  [548, 549, 'S:Sun Stone'],  // Petilil -> Lilligant
  [551, 552, 'L29'],  // Sandile -> Krokorok
  [552, 553, 'L40'],  // Krokorok -> Krookodile
  [554, 555, 'L35'],  // Darumaka -> Darmanitan
  [559, 560, 'L39'],  // Scraggy -> Scrafty
  [570, 571, 'L30'],  // Zorua -> Zoroark
  [572, 573, 'S:Shiny Stone'],  // Minccino -> Cinccino
  [574, 575, 'L32'],  // Gothita -> Gothorita
  [575, 576, 'L41'],  // Gothorita -> Gothitelle
  [595, 596, 'L36'],  // Joltik -> Galvantula
  [607, 608, 'L41'],  // Litwick -> Lampent
  [608, 609, 'S:Dusk Stone'],  // Lampent -> Chandelure
  [610, 611, 'L38'],  // Axew -> Fraxure
  [611, 612, 'L48'],  // Fraxure -> Haxorus
  [613, 614, 'L37'],  // Cubchoo -> Beartic
  [624, 625, 'L52'],  // Pawniard -> Bisharp
  [627, 628, 'L54'],  // Rufflet -> Braviary
  [633, 634, 'L50'],  // Deino -> Zweilous
  [634, 635, 'L64'],  // Zweilous -> Hydreigon
  [636, 637, 'L59'],  // Larvesta -> Volcarona
];
const draft = JSON.parse(readFileSync(new URL('../../data/design/evolutions_draft.json', import.meta.url), 'utf8')).data as Record<string, any>[];
const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const specOf = (r: Record<string, any>): string => {
  const s = { level: 'L' + r.level, happiness: 'H', cable: 'C', stone: 'S:' + r.rom_item, item: 'I:' + r.rom_item, gender_stone: 'G' + String(r.gender ?? 'x')[0].toUpperCase() + ':' + r.rom_item }[r.kind as string];
  return s + (r.group ? '@' + r.group : '');
};

test('Gen V audit: the draft equals the Gen V table (same rows, kinds, levels, items)', () => {
  assert.equal(GENV.length, draft.length);
  assert.deepEqual(draft.map((r) => [r.from, r.to, specOf(r)]), GENV.map(([a, b, c]) => [a, b, c]));
});

test('Gen V audit: every row fires through the engine exactly at its Gen V trigger (level n, not n - 1; happiness only after a level-up at >= 150; items only with the item)', () => {
  const rules = parseEvolutionRules(draft.map((r) => ({ ...r, ...(r.rom_item ? { item: slug(r.rom_item) } : {}) })));
  const rng = (x: number) => ({ u32: () => Math.floor(x * 4294967296) }) as any;
  // a group is one reroll: try both ends of the roll so every member is reachable
  const rolled = (from: number, lv: number, hap: number, up: boolean) => [0, 0.99].map((x) => evolutionsAtBattleEnd({ species: 0, level: lv, happiness: hap } as any, from, rules, { levelledUp: up, rng: rng(x), happinessAt: 150 })?.to);
  for (const [from, to, spec] of GENV) {
    const [kind, arg] = spec.replace(/@.*/, '').split(':');
    if (kind[0] === 'L') {
      const n = Number(kind.slice(1));
      assert.ok(rolled(from, n, 70, false).includes(to), `${from} -> ${to} at level ${n}`);
      assert.ok(!rolled(from, n - 1, 70, true).includes(to), `${from} -> ${to} must not fire at level ${n - 1}`);
    } else if (kind === 'H') {
      assert.ok(rolled(from, 10, 150, true).includes(to), `${from} -> ${to} at happiness 150 after a level-up`);
      assert.ok(!rolled(from, 99, 149, true).includes(to), `${from} -> ${to} not below happiness 150`);
      assert.ok(!rolled(from, 99, 255, false).includes(to), `${from} -> ${to} not without a level-up in the battle`);
    } else {
      assert.ok(!rolled(from, 100, 255, true).includes(to), `${from} -> ${to} is an item evolution: never by itself`);
      const need: string[] = kind === 'C' ? ['link-cable'] : kind === 'IC' ? [slug(arg), 'link-cable'] : [slug(arg)];
      const gender = kind[0] === 'G' ? (kind[1] === 'M' ? 'male' : 'female') : undefined;
      const hit = (has: string[], g?: 'male' | 'female') => itemEvolutionsFor(from, rules, has, g).some((e) => e.to === to);
      assert.ok(hit(need, gender), `${from} -> ${to} with ${need}`);
      for (let k = 0; k < need.length && need.length > 1; k++) assert.ok(!hit(need.filter((_, i) => i !== k), gender), `${from} -> ${to} needs every item of ${need}`);
      if (gender) assert.ok(!hit(need, gender === 'male' ? 'female' : 'male'), `${from} -> ${to} is ${gender} only`);
    }
  }
});

test('Gen V audit: Tepig / Pignite follow Gen V (Pignite at 17, Emboar at 36); a level 40 Tepig evolves one stage per battle end', () => {
  const rules: LevelEvoRule[] = parseEvolutionRules(draft);
  const at = (dex: number, level: number) => evolutionsAtBattleEnd({ species: 0, level, happiness: 70 } as any, dex, rules, { levelledUp: true })?.to;
  assert.deepEqual([at(498, 16), at(498, 17), at(499, 35), at(499, 36), at(498, 40)], [undefined, 499, undefined, 500, 499]);
});
