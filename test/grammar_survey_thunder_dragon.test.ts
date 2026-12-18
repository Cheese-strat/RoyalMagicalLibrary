// Task 024: the Thunder Dragon & Chaos support slice of the survey (13 passcodes). Covers:
// - Thunder Dragon Colossus & Titan alternate Extra Deck Fusion procedures (hand-activation condition,
//   unplaced Tribute of Effect non-Fusion Monster, multi-group banish cost), Colossus's opponent search lock,
//   Titan's hand-activation Quick Effect, and GY banish destruction replacements;
// - Thunder Dragon Fusion, Dragonduo (Chaos 1 LIGHT and 1 DARK pick, hand-activation trigger, End Phase top/bottom),
//   Dragonhawk & Dragonroar (banished-or-GY with ", except", inverted "add to your hand, ..."), and
//   Dragonmatrix (unstated-duration "it gains 500 ATK" -> LEAVES_FIELD_OR_FLIPS while Shattered Axe keeps WHILE_TARGETING);
// - Allure of Darkness ("or, if you do not have any in your hand, send your entire hand to the GY"),
//   Aloof Lupine (same Type as that monster, dual SELF battle/owner's-possession trigger),
//   Batteryman Solar ("while this monster is on the field", "this card's name becomes that monster's until the End Phase"),
//   Gold Sarcophagus (face-up banish + 2nd Standby Phase delayed return with times: 2),
//   Black Luster Soldier - Soldier of Chaos (Level 7+ Link material protection, +1500 ATK, next-turn extra attack),
//   and Some Summer Summoner.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const read = <T>(kind: string, text: string): T | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<T>(kind, text);
    return "value" in r ? untagged(r.value) : undefined;
  });
const card = (code: number, warnings: TextWarning[] = []): CardSchema =>
  untagged(konamiReader(library, code, "test", warnings));
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

const THUNDER_DRAGON_CHAOS_CODES = [
  1475311,  // Allure of Darkness
  92998610, // Aloof Lupine
  44586426, // Batteryman Solar
  49202162, // Black Luster Soldier - Soldier of Chaos
  75500286, // Gold Sarcophagus
  38406364, // Some Summer Summoner
  15291624, // Thunder Dragon Colossus
  95238394, // Thunder Dragon Fusion
  41685633, // Thunder Dragon Titan
  55591586, // Thunder Dragonduo
  83107873, // Thunder Dragonhawk
  20318029, // Thunder Dragonmatrix
  29596581, // Thunder Dragonroar
];

test("all 13 Thunder Dragon & Chaos survey target cards read cleanly", () => {
  for (const code of THUNDER_DRAGON_CHAOS_CODES) {
    const warnings: TextWarning[] = [];
    const schema = card(code, warnings);
    assert.equal(schema.code, code);
    assert.ok((schema.effects?.length ?? 0) > 0, `${code} (${schema.name}) should have effects`);
  }
});

test("Thunder Dragon Colossus (15291624): alternate Fusion procedure, opponent search lock, and GY banish replacement", () => {
  const colossus = card(15291624);
  assert.equal(colossus.summons?.length, 2);
  const proc = colossus.summons![1];
  assert.equal(proc.method, "PROCEDURE");
  assert.equal(proc.kind, "CONDITION");
  assert.deepEqual(proc.from, ["EXTRA"]);
  assert.equal(proc.cost?.[0].move, "TRIBUTE");
  assert.deepEqual(proc.cost?.[0].from, { own: ["MZONE"] });
  assert.deepEqual(proc.cost?.[0].card?.races, ["THUNDER"]);
  assert.deepEqual(proc.cost?.[0].card?.types, ["EFFECT"]);
  assert.deepEqual(proc.cost?.[0].card?.none, [{ types: ["FUSION"] }]);
  assert.deepEqual(proc.requires, [
    {
      compare: {
        value: { activations: { player: "BOTH", types: ["MONSTER"], from: ["HAND"], card: { races: ["THUNDER"] } } },
        is: "AT_LEAST",
        to: 1,
      },
    },
  ]);

  const [cond, lock, rep] = colossus.effects!;
  assert.equal(cond.kind, "CONDITION");
  assert.equal(lock.kind, "CONTINUOUS");
  assert.deepEqual(lock.applies, [
    { effect: "CANNOT_TO_HAND", to: { players: "OPPONENT" }, cards: { places: ["DECK"] } },
  ]);
  assert.equal(rep.kind, "AUTO");
  assert.equal(rep.event, "DESTROY_REPLACE");
  assert.equal(moves(rep)[0].move, "BANISH");
});

test("Thunder Dragon Titan (41685633): multi-group banish procedure, hand-activation Quick Effect, and GY banish replacement", () => {
  const titan = card(41685633);
  assert.equal(titan.summons?.length, 2);
  const proc = titan.summons![1];
  assert.equal(proc.method, "PROCEDURE");
  assert.equal(proc.kind, "CONDITION");
  assert.deepEqual(proc.from, ["EXTRA"]);
  assert.equal(proc.cost?.[0].move, "BANISH");
  assert.equal(proc.cost?.[0].pick, "CHOSEN");
  assert.deepEqual(proc.cost?.[0].count, { min: 2, max: 2 });
  assert.deepEqual(proc.cost?.[0].from, { own: ["HAND", "MZONE"] });
  assert.equal(proc.cost?.[0].pickRequires?.length, 2);

  const [, quick, rep] = titan.effects!;
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.event, "CHAINING");
  assert.ok(quick.flags?.includes("DAMAGE_STEP"));
  assert.deepEqual(quick.requires, [{ chainLink: { types: ["MONSTER"], card: { races: ["THUNDER"] }, from: ["HAND"] } }]);
  assert.equal(rep.kind, "AUTO");
  assert.equal(rep.event, "DESTROY_REPLACE");
  assert.deepEqual(moves(rep)[0].count, { min: 2, max: 2 });
});

test("Thunder Dragonduo (55591586): LIGHT+DARK banish procedure, hand-activation trigger, and End Phase recycle", () => {
  const duo = card(55591586);
  assert.equal(duo.summons?.length, 1);
  const proc = duo.summons![0];
  assert.equal(proc.method, "PROCEDURE");
  assert.deepEqual(proc.from, ["HAND"]);
  assert.deepEqual(proc.cost?.[0].card, { types: ["MONSTER"], attributes: ["LIGHT", "DARK"] });
  assert.deepEqual(proc.cost?.[0].pickRequires, [
    { oneOfEach: { in: { ref: "CHOSEN1" }, attributes: ["LIGHT", "DARK"] } },
  ]);

  const [atkUp, battleSearch, epRecycle] = duo.effects!;
  assert.equal(atkUp.kind, "TRIGGER");
  assert.equal(atkUp.mandatory, true);
  assert.equal(atkUp.event, "CHAINING");
  assert.deepEqual(atkUp.requires, [{ chainLink: { types: ["MONSTER"], from: ["HAND"] } }]);
  assert.equal(battleSearch.event, "BATTLE_DESTROYING");
  assert.equal(epRecycle.event, "PHASE_END");
  assert.deepEqual(moves(epRecycle)[0].deckPlace, ["DECKTOP", "DECKBOT"]);
});

test("Thunder Dragonmatrix (20318029), Dragonhawk (83107873), Dragonroar (29596581), Fusion (95238394)", () => {
  // Dragonmatrix: unstated-duration ATK gain on normal target -> LEAVES_FIELD_OR_FLIPS (not WHILE_TARGETING)
  const matrix = card(20318029);
  const [matrixQuick] = matrix.effects!;
  assert.equal(matrixQuick.kind, "QUICK");
  assert.deepEqual(moves(matrixQuick)[0].until, ["LEAVES_FIELD_OR_FLIPS"]);

  // Shattered Axe (12117532) still keeps WHILE_TARGETING on CARD_IT_TARGETS
  const axe = card(12117532);
  assert.deepEqual(moves(axe.effects![1])[0].until, ["WHILE_TARGETING"]);

  // Dragonhawk & Dragonroar: banished-or-GY with ", except <self>"
  const hawk = card(83107873);
  assert.deepEqual(moves(hawk.effects![0])[0].from, { own: ["REMOVED", "GRAVE"] });
  assert.deepEqual(moves(hawk.effects![0])[0].card?.none, [{ names: [83107873] }]);

  const roar = card(29596581);
  assert.equal(moves(roar.effects![0])[0].move, "TO_HAND");
  assert.deepEqual(moves(roar.effects![0])[0].from, { own: ["REMOVED", "GRAVE"] });
  assert.deepEqual(moves(roar.effects![0])[0].card?.none, [{ names: [29596581] }]);

  // Thunder Dragon Fusion
  const fusion = card(95238394);
  assert.equal(fusion.effects?.[0].kind, "ACTIVATE");
  assert.equal(moves(fusion.effects![0])[0].move, "FUSION_SUMMON");
  assert.equal(moves(fusion.effects![0])[0].materialMove, "TO_DECK");
});

test("Allure of Darkness (1475311) and Gold Sarcophagus (75500286)", () => {
  // Allure: draw 2, then banish 1 DARK from hand OR otherwise send entire hand to GY
  const [allure] = card(1475311).effects!;
  assert.equal(allure.kind, "ACTIVATE");
  assert.equal(allure.does?.length, 3);
  assert.equal(allure.does![0].moves?.[0].move, "DRAW");
  assert.equal(allure.does![1].link, "THEN");
  assert.equal(allure.does![1].moves?.[0].move, "BANISH");
  assert.equal(allure.does![2].link, "OTHERWISE");
  assert.equal(allure.does![2].moves?.[0].move, "TO_GRAVE");
  assert.equal(allure.does![2].moves?.[0].count, "ALL");

  // Gold Sarcophagus: face-up banish from Deck + 2nd Standby Phase delayed TO_HAND
  const [sarc] = card(75500286).effects!;
  assert.equal(sarc.kind, "ACTIVATE");
  assert.equal(sarc.does?.length, 2);
  const banish = sarc.does![0].moves![0];
  assert.equal(banish.move, "BANISH");
  assert.deepEqual(banish.position, ["FACEUP"]);
  const delayed = sarc.does![1].moves![0];
  assert.equal(delayed.move, "PLAYER_EFFECT");
  // Only its player's Standby Phases count, and it applies on the 2nd of them
  assert.deepEqual(delayed.until, ["STANDBY_PHASE", "RESET_SELF_TURN"]);
  assert.equal(delayed.times, 2);
  assert.equal(delayed.occurrence, 2);
  assert.equal(delayed.effect?.event, "PHASE_STANDBY");
  assert.deepEqual(delayed.effect?.requires, [{ turn: "OWN" }]);
  assert.equal(delayed.effect?.does?.[0].moves?.[0].move, "TO_HAND");
  assert.deepEqual(delayed.effect?.does?.[0].moves?.[0].cards, { ref: "CHOSEN1" });
});

test("Aloof Lupine (92998610), Batteryman Solar (44586426), BLS - Soldier of Chaos (49202162), Some Summer Summoner (38406364)", () => {
  // Aloof Lupine: same Type relation + dual SELF battle / owner's-possession effect destruction trigger
  const lupine = card(92998610);
  assert.equal(lupine.effects?.length, 3);
  assert.deepEqual(moves(lupine.effects![0])[0].card?.none, [
    { relations: [{ property: "RACE", differsFrom: { ref: "CHOSEN1" } }] },
  ]);
  assert.equal(lupine.effects![1].event, "BATTLE_DESTROYED");
  assert.equal(lupine.effects![2].event, "DESTROYED");
  assert.equal(lupine.effects![1].limit?.counter, lupine.effects![2].limit?.counter);

  // Batteryman Solar: Token trigger ("while this monster is on the field") + CHANGE_CODE until End Phase
  const solar = card(44586426);
  const nameCopy = solar.effects![solar.effects!.length - 1];
  assert.equal(nameCopy.kind, "IGNITION");
  assert.deepEqual(moves(nameCopy)[0].effect?.applies, [
    { effect: "CHANGE_CODE", to: "THIS_CARD", value: { fixed: { code: { ref: "TARGET" } } } },
  ]);
  assert.deepEqual(moves(nameCopy)[0].until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);

  // Black Luster Soldier - Soldier of Chaos: Level 7+ Link material protection + 3 battle-destruction modes
  const bls = card(49202162);
  assert.equal(bls.effects?.length, 2);
  const [prot, battleTrig] = bls.effects!;
  assert.equal(prot.kind, "CONTINUOUS");
  assert.equal(prot.applies?.length, 2);
  assert.deepEqual(prot.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["LINK"] } } },
    {
      atLeast: 1,
      of: { among: { cards: { who: "SUMMON_MATERIALS", of: { who: "THIS_CARD" } }, card: { numbers: { LEVEL: { min: 7 } } } } },
    },
  ]);
  assert.equal(battleTrig.modes?.length, 3);
  assert.deepEqual(battleTrig.does![0].moves![0].effect?.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: 1500 },
  ]);
  assert.deepEqual(battleTrig.does![1].moves![0].effect?.applies, [
    { effect: "EXTRA_ATTACK", to: "THIS_CARD", value: 1 },
  ]);
  assert.deepEqual(battleTrig.does![1].moves![0].until, [
    "LEAVES_FIELD_OR_FLIPS",
    "OWN_NEXT_TURN_END",
  ]);
  assert.equal(battleTrig.does![2].moves![0].move, "BANISH");

  // Some Summer Summoner
  const summoner = card(38406364);
  assert.equal(summoner.effects?.[0].kind, "QUICK");
});

test("negative / anti-overlap checks for new patterns", () => {
  // "1 LIGHT and 1 LIGHT monster from your GY" is rejected (same attribute)
  assert.equal(read("pick", "1 LIGHT and 1 LIGHT monster from your GY"), undefined);
  // "this card gains ATK equal to..." does not overlap with "this card gains <N> <stats>"
  assert.ok(read("move", "this card gains 1500 ATK"));
  assert.ok(read("move", "this card gains ATK equal to that monster's ATK"));
});
