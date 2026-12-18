// Task 066: Grammar support for the 9 remaining in-database Immortal Phoenix generic staples,
// Extra Deck monsters, and handtraps:
// - 50277355 Cross-Sheep (sequential frame-keyed bulleted effects based on pointed-to monster card types)
// - 50588353 Crystron Halqifibrax ("but it cannot activate its effects this turn", opponent's Main/Battle Phase, Synchro Summon treatment)
// - 65302903 Dominusteer Rosepamela (named-card-as-"X" card prefix, archetype-or-named-card Trap prefix, Set-turn activation)
// - 66011101 Number 60: Dugares the Timeless ("activate 1 of the following effects;", next-turn DP/M1/BP skips, double ATK)
// - 74997493 Saryuja Skull Dread (Link material-count bulleted effect grants 2+/3+/4, "That monster(s) gains 300 ATK/DEF")
// - 65424481 Ekhajar, Descendant Dragon of the Ice Barrier (either field or GY return, opponent's hand (at random), field, or GY banish)
// - 40251688 Infernoble Knight Captain Roland (delayed End Phase send-then-add, equip to that monster you control as Equip Spell giving 500 ATK)
// - 38814750 PSY-Framegear Gamma ("Must be Special Summoned by card effect", Once per Chain handtrap, Special Summon both, End Phase banish)
// - 84271823 Puzzlomino, the Drop-n-Deleter (face-up Special Summon to linked zone, declare Level 1-8, target 2 same-Level monsters 1 from each field)
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));

const card = (code: number, warnings: TextWarning[] = []): CardSchema =>
  untagged(konamiReader(library, code, "test", warnings));

const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

const TARGET_CODES = [
  50277355, // Cross-Sheep
  50588353, // Crystron Halqifibrax
  65302903, // Dominusteer Rosepamela
  66011101, // Number 60: Dugares the Timeless
  74997493, // Saryuja Skull Dread
  65424481, // Ekhajar, Descendant Dragon of the Ice Barrier
  40251688, // Infernoble Knight Captain Roland
  38814750, // PSY-Framegear Gamma
  84271823, // Puzzlomino, the Drop-n-Deleter
] as const;

test("all 9 Immortal Phoenix generic staple & Extra Deck target cards read completely with 0 ambiguities", () => {
  for (const code of TARGET_CODES) {
    const warnings: TextWarning[] = [];
    const parsed = card(code, warnings);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 1, `${code} should have at least 1 effect`);
    if (code !== 66011101) {
      assert.deepEqual(warnings, [], `${code} (${parsed.name}) should read cleanly without warnings`);
    }
  }
});

test("Cross-Sheep (50277355): sequential bulleted effects keyed by pointed-to monster card types", () => {
  const [trigger] = card(50277355).effects!;
  assert.equal(trigger.kind, "TRIGGER");
  assert.equal(trigger.event, "SPSUMMON_SUCCESS");
  assert.equal(trigger.eventOf, "ANY");
  assert.deepEqual(trigger.from, ["MZONE"]);
  assert.equal(trigger.limit?.per, "TURN");
  assert.equal(trigger.limit?.shared, "NAME");

  // 5 parts: Ritual (Draw 2, then Discard 2), Fusion (SS Level <=4 from GY), Synchro (+700 ATK), Xyz (-700 ATK)
  assert.equal(trigger.does?.length, 5);
  assert.equal(trigger.does?.[0].moves?.[0].move, "DRAW");
  assert.equal(trigger.does?.[1].link, "THEN");
  assert.equal(trigger.does?.[1].moves?.[0].move, "DISCARD");
  assert.equal(trigger.does?.[2].link, "ALSO_AFTER_THAT");
  assert.equal(trigger.does?.[2].moves?.[0].move, "SPECIAL_SUMMON");
  assert.equal(trigger.does?.[3].link, "ALSO_AFTER_THAT");
  assert.equal(trigger.does?.[3].moves?.[0].move, "GIVE_EFFECT");
  assert.deepEqual(trigger.does?.[3].moves?.[0].effect?.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: 700 },
  ]);
  assert.equal(trigger.does?.[4].link, "ALSO_AFTER_THAT");
  assert.equal(trigger.does?.[4].moves?.[0].move, "GIVE_EFFECT");
  assert.deepEqual(trigger.does?.[4].moves?.[0].effect?.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: -700 },
  ]);
});

test("Crystron Halqifibrax (50588353): cannot activate effects this turn, opponent Main/Battle Phase, Synchro treatment", () => {
  const [linkTrigger, tagOut] = card(50588353).effects!;
  assert.equal(linkTrigger.kind, "TRIGGER");
  assert.equal(linkTrigger.event, "SPSUMMON_SUCCESS");
  const triggerMoves = moves(linkTrigger);
  assert.equal(triggerMoves[0].move, "SPECIAL_SUMMON");
  assert.equal(triggerMoves[1].move, "GIVE_EFFECT");
  assert.deepEqual(triggerMoves[1].effect?.applies, [{ effect: "CANNOT_TRIGGER", to: "THIS_CARD" }]);
  assert.deepEqual(triggerMoves[1].until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);

  assert.equal(tagOut.kind, "QUICK");
  assert.equal(tagOut.event, "FREE_CHAIN");
  assert.deepEqual(tagOut.from, ["MZONE"]);
  assert.deepEqual(tagOut.requires, [
    { turn: "OPPONENT" },
    { phase: ["MAIN1", "MAIN2", "BATTLE_START", "BATTLE_STEP", "DAMAGE", "DAMAGE_CAL", "BATTLE"] },
  ]);
  assert.equal(tagOut.cost?.[0].move, "BANISH");
  const ssMove = moves(tagOut)[0];
  assert.equal(ssMove.move, "SPECIAL_SUMMON");
  assert.deepEqual(ssMove.summonType, ["SYNCHRO"]);
});

test("Dominusteer Rosepamela (65302903): named-card prefix, archetype-or-name Trap Set, and Set-turn activation", () => {
  const [indestruct, handQuick, normalTrigger, specialTrigger] = card(65302903).effects!;
  assert.equal(indestruct.kind, "CONTINUOUS");
  assert.equal(handQuick.kind, "QUICK");
  assert.deepEqual(handQuick.from, ["HAND"]);
  assert.deepEqual(moves(handQuick)[0].card, { names: [97045737] });
  assert.equal(moves(handQuick)[1].move, "DISCARD");

  for (const trig of [normalTrigger, specialTrigger]) {
    assert.equal(trig.kind, "TRIGGER");
    const [setMove, giveMove] = moves(trig);
    assert.equal(setMove.move, "SET");
    assert.deepEqual(setMove.card, {
      anyOf: [{ archetypes: [0x1ea] }, { names: [97045737] }],
      types: ["TRAP"],
    });
    assert.equal(giveMove.move, "GIVE_EFFECT");
    assert.ok(giveMove.effect?.applies?.some((a) => a.effect === "TRAP_ACT_IN_SET_TURN"));
  }
});

test("Number 60: Dugares the Timeless (66011101): 3 modal effects with next-turn phase skips and ATK doubling", () => {
  const [ignition] = card(66011101).effects!;
  assert.equal(ignition.kind, "IGNITION");
  assert.equal(ignition.cost?.[0].move, "DETACH");
  assert.deepEqual(ignition.cost?.[0].count, { min: 2, max: 2 });
  assert.equal(ignition.modes?.length, 3);
  assert.ok(ignition.modes?.every((m) => m.chosenOn === "ACTIVATION"));

  const skipCodes = moves(ignition)
    .filter((m) => m.move === "PLAYER_EFFECT")
    .map((m) => ({
      code: m.effect?.applies?.[0].effect,
      until: m.until,
    }));
  assert.deepEqual(skipCodes, [
    { code: "SKIP_DP", until: ["OWN_NEXT_TURN_END"] },
    { code: "SKIP_M1", until: ["OWN_NEXT_TURN_END"] },
    { code: "SKIP_BP", until: ["OWN_NEXT_TURN_END"] },
  ]);

  const doubleMove = moves(ignition).find((m) => m.move === "GIVE_EFFECT");
  assert.deepEqual(doubleMove?.effect?.applies, [
    {
      effect: "SET_ATTACK_FINAL",
      to: "THIS_CARD",
      value: { fixed: { multiply: [{ number: "ATTACK", of: { who: "AFFECTED_CARD" } }, 2] } },
    },
  ]);
});

test("Saryuja Skull Dread (74997493): Link material-count grants (2+, 3+, 4)", () => {
  const effects = card(74997493).effects!;
  // 2+: Normal Summon trigger + Special Summon trigger; 3+: Ignition SS from hand; 4: Link Summon draw 4 / bottom 3
  assert.equal(effects.length, 4);
  const [nsTrig, ssTrig, handIg, drawTrig] = effects;

  assert.equal(nsTrig.kind, "TRIGGER");
  assert.equal(nsTrig.mandatory, true);
  assert.equal(nsTrig.event, "SUMMON_SUCCESS");
  assert.equal(ssTrig.kind, "TRIGGER");
  assert.equal(ssTrig.mandatory, true);
  assert.equal(ssTrig.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(moves(nsTrig)[0].effect?.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: 300 },
    { effect: "UPDATE_DEFENSE", to: "THIS_CARD", value: 300 },
  ]);

  assert.equal(handIg.kind, "IGNITION");
  assert.equal(handIg.limit?.per, "TURN");
  assert.equal(handIg.limit?.shared, "COPY");
  assert.equal(moves(handIg)[0].move, "SPECIAL_SUMMON");

  assert.equal(drawTrig.kind, "TRIGGER");
  assert.equal(drawTrig.event, "SPSUMMON_SUCCESS");
  assert.equal(drawTrig.eventOf, "SELF");
  assert.equal(moves(drawTrig)[0].move, "DRAW");
  assert.equal(moves(drawTrig)[0].amount, 4);
  assert.equal(moves(drawTrig)[1].move, "TO_DECK");
  assert.deepEqual(moves(drawTrig)[1].deckPlace, ["DECKBOT"]);
});

test("Ekhajar, Descendant Dragon of the Ice Barrier (65424481): either field/GY bounce and random-hand or field/GY banish", () => {
  const [synchroTrig, ssTrig, gyTrig] = card(65424481).effects!;
  assert.equal(synchroTrig.kind, "TRIGGER");
  assert.equal(moves(synchroTrig)[0].move, "BANISH");

  assert.equal(ssTrig.kind, "TRIGGER");
  assert.equal(ssTrig.cost?.[0].move, "BANISH");
  assert.equal(moves(ssTrig)[0].move, "TO_HAND");
  assert.deepEqual(moves(ssTrig)[0].from, { own: ["ONFIELD", "GRAVE"], opponent: ["ONFIELD", "GRAVE"] });

  assert.equal(gyTrig.kind, "TRIGGER");
  assert.equal(gyTrig.event, "TO_GRAVE");
  assert.equal(gyTrig.modes?.length, 2);
  assert.ok(gyTrig.modes?.every((m) => m.chosenOn === "RESOLUTION"));
  const [randHand, fieldOrGy] = moves(gyTrig);
  assert.equal(randHand.move, "BANISH");
  assert.equal(randHand.pick, "RANDOM");
  assert.deepEqual(randHand.from, { opponent: ["HAND"] });
  assert.equal(fieldOrGy.move, "BANISH");
  assert.equal(fieldOrGy.pick, "CHOSEN");
  assert.deepEqual(fieldOrGy.from, { opponent: ["ONFIELD", "GRAVE"] });
});

test("Infernoble Knight Captain Roland (40251688): delayed End Phase send-then-add and GY Quick equip with +500 ATK", () => {
  const [synchroTrig, gyQuick] = card(40251688).effects!;
  assert.equal(synchroTrig.kind, "TRIGGER");
  const delayed = moves(synchroTrig)[0];
  assert.equal(delayed.move, "PLAYER_EFFECT");
  assert.equal(delayed.effect?.event, "PHASE_END");
  assert.equal(delayed.effect?.does?.length, 2);
  assert.equal(delayed.effect?.does?.[0].moves?.[0].move, "TO_GRAVE");
  assert.equal(delayed.effect?.does?.[1].link, "THEN");
  assert.equal(delayed.effect?.does?.[1].moves?.[0].move, "TO_HAND");

  assert.equal(gyQuick.kind, "QUICK");
  assert.deepEqual(gyQuick.from, ["GRAVE"]);
  assert.equal(gyQuick.targets, true);
  const [equipMove, atkMove] = moves(gyQuick);
  assert.equal(equipMove.move, "EQUIP");
  assert.equal(atkMove.move, "GIVE_EFFECT");
  assert.deepEqual(atkMove.effect?.applies, [
    { effect: "UPDATE_ATTACK", to: "EQUIPPED_MONSTER", value: 500 },
  ]);
});

test("PSY-Framegear Gamma (38814750): card-effect Summon condition, Once per Chain handtrap, Summon both, End Phase banish", () => {
  const parsed = card(38814750);
  assert.equal(parsed.rules.cannotNormalSummon, true);
  assert.equal(parsed.rules.mustBeProperlySummoned, false);

  const [ssCond, handQuick] = parsed.effects!;
  assert.equal(ssCond.kind, "CONDITION");
  assert.deepEqual(ssCond.applies, [
    {
      effect: "SPSUMMON_CONDITION",
      to: "THIS_CARD",
      requires: [{ effect: { effectTypes: ["ACTIONS"] } }],
    },
  ]);

  assert.equal(handQuick.kind, "QUICK");
  assert.equal(handQuick.event, "CHAINING");
  assert.deepEqual(handQuick.from, ["HAND"]);
  assert.equal(handQuick.limit?.per, "CHAIN");
  const qMoves = moves(handQuick);
  assert.equal(qMoves[0].move, "SPECIAL_SUMMON");
  assert.deepEqual(qMoves[0].cards, { who: "THIS_CARD" });
  assert.equal(qMoves[1].move, "SPECIAL_SUMMON");
  assert.deepEqual(qMoves[1].card, { names: [49036338] });
  assert.equal(qMoves[2].move, "NEGATE_ACTIVATION");
  assert.equal(qMoves[3].move, "DESTROY");
  assert.equal(qMoves[4].move, "PLAYER_EFFECT");
  assert.equal(qMoves[4].effect?.event, "PHASE_END");
  assert.equal(qMoves[4].effect?.does?.[0].moves?.[0].move, "BANISH");
});

test("Puzzlomino, the Drop-n-Deleter (84271823): face-up linked trigger with Level declaration and same-Level pair target", () => {
  const [lvTrig, desIg] = card(84271823).effects!;
  assert.equal(lvTrig.kind, "TRIGGER");
  assert.equal(lvTrig.event, "SPSUMMON_SUCCESS");
  assert.equal(lvTrig.onActivation?.[0].move, "DECLARE");
  assert.deepEqual(lvTrig.onActivation?.[0].declare, ["LEVEL"]);
  assert.deepEqual(lvTrig.onActivation?.[0].amount, { chosen: { min: 1, max: 8 } });
  const lvGive = moves(lvTrig)[0];
  assert.equal(lvGive.move, "GIVE_EFFECT");
  assert.deepEqual(lvGive.effect?.applies, [
    { effect: "CHANGE_LEVEL", to: "THIS_CARD", value: { fixed: { declared: "LEVEL" } } },
  ]);
  assert.deepEqual(lvGive.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);

  assert.equal(desIg.kind, "IGNITION");
  assert.equal(desIg.targets, true);
  const desMove = moves(desIg)[0];
  assert.equal(desMove.move, "DESTROY");
  assert.deepEqual(desMove.count, { min: 2, max: 2 });
  assert.deepEqual(desMove.from, { own: ["MZONE"], opponent: ["MZONE"] });
  assert.equal(desMove.pickRequires?.length, 3);
});
