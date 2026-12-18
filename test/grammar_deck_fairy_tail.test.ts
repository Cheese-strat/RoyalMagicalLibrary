// Task 057: Grammar support for the 8 Fairy Tail & Genia of the Ring cards.
// Covers:
// - Opponent negate-or-else choice ("your opponent can send 1 card with that monster's name from their Deck or Extra
//   Deck to the GY to negate this effect, otherwise return both this card and that monster to the hand")
// - Name changing & named-monster transformations ("the name of 1 Effect Monster your opponent controls becomes
//   "Prince of Fairies"", "its name becomes "Prince of Fairies"", "All "Prince of Fairies" on the field become
//   Spellcaster monsters", "using monsters from your hand, field, and/or "Prince of Fairies" your opponent controls
//   as material", "If this card is Fusion Summoned using "Prince of Fairies" as material:")
// - Original Attribute filters ("whose original Attribute is LIGHT"), Type changes ("becomes a Spellcaster monster"),
//   next-time destruction protection continuation sentence + lingering lock, cost-trigger on Tribute/banish ("If this
//   card is Tributed, or banished, to activate a Spellcaster monster's effect:"), "equal to the number detached",
//   "for each card destroyed", non-targeting equip ("equip this card to 1 "Fairy Tail" monster on the field"), and
//   "while this card is in your Monster Zone".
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

const PRINCE_OF_FAIRIES = 19144623;
const FAIRY_TAIL_ARCHETYPE = 0x1db;

const FAIRY_TAIL_TARGET_CODES = [
  86937530, // Fairy Tail - Luna
  19144622, // Fairy Tail - Matchgiru
  40041559, // Genia of the Ring
  82119326, // Tails of the Fairy Tails
  56725612, // Fairy Tail Ball
  78021082, // Weaver of Fairy Tails
  4026187, // Teller of Fairy Tails
  27632520, // Fairy Tail - Wiccat
] as const;

test("all 8 Fairy Tail & Genia of the Ring target cards read completely with 0 warnings/ambiguities", () => {
  for (const code of FAIRY_TAIL_TARGET_CODES) {
    const warnings: TextWarning[] = [];
    const parsed = card(code, warnings);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 2, `${code} should have at least 2 effects`);
    assert.deepEqual(warnings, [], `${code} (${parsed.name}) should read cleanly without warnings`);
  }
});

test("Fairy Tail - Luna (86937530): opponent negate-or-else choice & return both this card and that monster", () => {
  const [search, bounce] = card(86937530).effects!;
  assert.equal(search.kind, "TRIGGER");
  assert.equal(search.event, "SUMMON_SUCCESS");

  assert.equal(bounce.kind, "QUICK");
  assert.equal(bounce.targets, true);
  assert.equal(bounce.does!.length, 2);

  const [oppNegate, otherwiseReturn] = bounce.does!;
  assert.equal(oppNegate.optional, true);
  assert.equal(oppNegate.decides, "OPPONENT");
  assert.equal(oppNegate.moves!.length, 2);
  assert.equal(oppNegate.moves![0].move, "TO_GRAVE");
  assert.deepEqual(oppNegate.moves![0].from, { opponent: ["DECK", "EXTRA"] });
  assert.deepEqual(oppNegate.moves![0].card, { names: [{ code: { ref: "TARGET" } }] });
  assert.equal(oppNegate.moves![0].by, "OPPONENT");
  assert.equal(oppNegate.moves![0].doneBy, "OPPONENT");
  assert.equal(oppNegate.moves![1].move, "NEGATE_EFFECT");
  assert.deepEqual(oppNegate.moves![1].cards, { who: "THIS_CARD" });

  assert.equal(otherwiseReturn.link, "OTHERWISE");
  assert.equal(otherwiseReturn.optional, false);
  assert.equal(otherwiseReturn.moves![0].move, "TO_HAND");
  assert.deepEqual(otherwiseReturn.moves![0].cards, {
    cards: [{ who: "THIS_CARD" }, { ref: "TARGET" }],
  });
});

test("Fairy Tail - Matchgiru (19144622): non-targeting name change to Prince of Fairies", () => {
  const effects = card(19144622).effects!;
  const rename = effects[effects.length - 1];
  assert.equal(rename.kind, "IGNITION");
  assert.equal(rename.cost?.[0].move, "PAY_LP");
  assert.equal(rename.cost?.[0].amount, 500);
  const [give] = moves(rename);
  assert.equal(give.move, "GIVE_EFFECT");
  assert.equal(give.pick, "CHOSEN");
  assert.deepEqual(give.from, { opponent: ["MZONE"] });
  assert.deepEqual(give.card, { types: ["EFFECT"], states: ["FACEUP"] });
  assert.deepEqual(give.until, ["LEAVES_FIELD_OR_FLIPS"]);
  assert.deepEqual(give.effect?.applies, [
    { effect: "CHANGE_CODE", to: "THIS_CARD", value: PRINCE_OF_FAIRIES },
  ]);
});

test("Genia of the Ring (40041559): Spellcaster race change, next-time protection + ED lock, and Tribute/banish cost trigger", () => {
  const [summon, tributed, banished] = card(40041559).effects!;
  assert.equal(summon.kind, "IGNITION");
  assert.deepEqual(summon.from, ["HAND"]);
  assert.equal(summon.targets, true);
  assert.equal(summon.does!.length, 4);

  assert.equal(summon.does![0].moves![0].move, "SPECIAL_SUMMON");
  const raceChange = summon.does![1].moves![0];
  assert.equal(raceChange.move, "GIVE_EFFECT");
  assert.deepEqual(raceChange.cards, { ref: "TARGET" });
  assert.deepEqual(raceChange.until, ["LEAVES_FIELD_OR_FLIPS"]);
  assert.deepEqual(raceChange.effect?.applies, [
    { effect: "CHANGE_RACE", to: "THIS_CARD", value: "SPELLCASTER" },
  ]);

  const protect = summon.does![2].moves![0];
  assert.equal(protect.move, "GIVE_EFFECT");
  assert.deepEqual(protect.cards, { ref: "TARGET" });
  assert.deepEqual(protect.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(protect.effect?.applies, [
    {
      effect: "INDESTRUCTABLE_COUNT",
      to: "THIS_CARD",
      value: 1,
      requires: [{ reasons: ["EFFECT"] }],
    },
  ]);

  const edLock = summon.does![3].moves![0];
  assert.equal(edLock.move, "PLAYER_EFFECT");
  assert.deepEqual(edLock.until, ["END_PHASE"]);
  assert.deepEqual(edLock.effect?.applies, [
    {
      effect: "CANNOT_SPECIAL_SUMMON",
      to: { players: "OWN" },
      cards: { places: ["EXTRA"], none: [{ races: ["SPELLCASTER"] }] },
    },
  ]);

  // "If this card is Tributed, or banished, to activate a Spellcaster monster's effect"
  assert.equal(tributed.kind, "TRIGGER");
  assert.equal(tributed.event, "RELEASE");
  assert.equal(banished.kind, "TRIGGER");
  assert.equal(banished.event, "REMOVE");
  for (const trig of [tributed, banished]) {
    assert.equal(trig.eventOf, "SELF");
    assert.deepEqual(trig.requires, [
      { is: { cards: { who: "THIS_CARD" }, filter: { reasons: ["COST"] } } },
      { chainLink: { types: ["MONSTER"], card: { races: ["SPELLCASTER"] }, activated: true } },
    ]);
    assert.equal(moves(trig)[0].move, "TO_HAND");
  }
});

test("Tails of the Fairy Tails (82119326): Fusion using opponent's Prince of Fairies & GY equip + immediate Normal Summon", () => {
  const effects = card(82119326).effects!;
  const fusion = effects.find((e) => moves(e).some((m) => m.move === "FUSION_SUMMON"))!;
  assert.ok(fusion);
  assert.equal(fusion.kind, "IGNITION");
  const [fMove] = moves(fusion);
  assert.equal(fMove.move, "FUSION_SUMMON");
  assert.deepEqual(fMove.card, { races: ["SPELLCASTER"], types: ["FUSION"] });
  assert.deepEqual(fMove.to, {
    cards: [
      { all: { from: { own: ["HAND", "MZONE"] }, card: { types: ["MONSTER"] } } },
      {
        all: {
          from: { opponent: ["MZONE"] },
          card: {
            names: [PRINCE_OF_FAIRIES],
            anyOf: [{ places: ["MZONE"], controller: "OWN" }, { states: ["FACEUP"] }],
          },
        },
      },
    ],
  });

  const gyEquip = effects.find((e) => e.from?.includes("GRAVE"))!;
  assert.ok(gyEquip);
  assert.equal(gyEquip.does!.length, 2);
  const [chooseMove, equipMove] = gyEquip.does![0].moves!;
  assert.equal(chooseMove.move, "CHOOSE");
  assert.deepEqual(chooseMove.from, { own: ["MZONE"], opponent: ["MZONE"] });
  assert.deepEqual(chooseMove.card, { archetypes: [FAIRY_TAIL_ARCHETYPE], states: ["FACEUP"] });
  assert.equal(equipMove.move, "EQUIP");
  assert.deepEqual(equipMove.cards, { who: "THIS_CARD" });
  assert.deepEqual(equipMove.to, { ref: "CHOSEN1" });

  const nsPart = gyEquip.does![1];
  assert.equal(nsPart.link, "THEN");
  assert.equal(nsPart.optional, true);
  assert.equal(nsPart.moves![0].move, "NORMAL_SUMMON");
  assert.deepEqual(nsPart.moves![0].card, {
    races: ["SPELLCASTER"],
    types: ["MONSTER"],
    numbers: { ATTACK: { is: [1850] } },
  });
});

test("Fairy Tail Ball (56725612): opponent Special Summon trigger + negate & rename to Prince of Fairies", () => {
  const effects = card(56725612).effects!;
  const trigger = effects.find((e) => e.kind === "TRIGGER")!;
  assert.ok(trigger);
  assert.equal(trigger.event, "SPSUMMON_SUCCESS");
  assert.equal(trigger.eventOf, "ANY");
  assert.equal(trigger.targets, true);
  const [negate, rename] = moves(trigger);
  assert.equal(negate.move, "GIVE_EFFECT");
  assert.deepEqual(negate.effect?.applies, [
    { effect: "DISABLE", to: "THIS_CARD" },
    { effect: "DISABLE_EFFECT", to: "THIS_CARD" },
  ]);
  assert.equal(rename.move, "GIVE_EFFECT");
  assert.deepEqual(rename.cards, { ref: "TARGET" });
  assert.deepEqual(rename.effect?.applies, [
    { effect: "CHANGE_CODE", to: "THIS_CARD", value: PRINCE_OF_FAIRIES },
  ]);
});

test("Weaver of Fairy Tails (78021082): continuous Prince of Fairies -> Spellcaster & non-EARTH Fairy Tail summon trigger", () => {
  const [raceCont, spSummon, onNormal, onSpecial] = card(78021082).effects!;
  assert.equal(raceCont.kind, "CONTINUOUS");
  assert.deepEqual(raceCont.applies, [
    {
      effect: "CHANGE_RACE",
      to: { places: { own: ["ONFIELD"], opponent: ["ONFIELD"] } },
      cards: { names: [PRINCE_OF_FAIRIES], states: ["FACEUP"] },
      value: "SPELLCASTER",
    },
  ]);

  assert.equal(spSummon.kind, "IGNITION");
  assert.equal(onNormal.kind, "TRIGGER");
  assert.equal(onNormal.event, "SUMMON_SUCCESS");
  assert.equal(onSpecial.kind, "TRIGGER");
  assert.equal(onSpecial.event, "SPSUMMON_SUCCESS");
  for (const trig of [onNormal, onSpecial]) {
    assert.deepEqual(trig.from, ["MZONE"]);
    assert.deepEqual(trig.requires?.[0], {
      eventCards: {
        count: 1,
        card: {
          none: [{ attributes: ["EARTH"] }],
          archetypes: [FAIRY_TAIL_ARCHETYPE],
          summonedByPlayer: "OWN",
        },
      },
    });
    const [, rename] = moves(trig);
    assert.deepEqual(rename.effect?.applies, [
      { effect: "CHANGE_CODE", to: "THIS_CARD", value: PRINCE_OF_FAIRIES },
    ]);
  }
});

test("Teller of Fairy Tails (4026187): Fusion Summoned using Prince of Fairies trigger & burn per card destroyed", () => {
  const [battleProof, onFusion, negateAct] = card(4026187).effects!;
  assert.equal(battleProof.kind, "CONTINUOUS");
  assert.equal(onFusion.kind, "TRIGGER");
  assert.equal(onFusion.event, "SPSUMMON_SUCCESS");
  assert.equal(onFusion.eventOf, "SELF");
  assert.deepEqual(onFusion.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["FUSION"] } } },
    {
      atLeast: 1,
      of: {
        among: {
          cards: { who: "SUMMON_MATERIALS", of: { who: "THIS_CARD" } },
          card: { names: [PRINCE_OF_FAIRIES] },
        },
      },
    },
  ]);
  const [des, burn] = moves(onFusion);
  assert.equal(des.move, "DESTROY");
  assert.equal(des.pick, "ALL");
  assert.equal(burn.move, "DAMAGE");
  assert.deepEqual(burn.amount, { multiply: [500, { countOf: { moved: "DESTROY" } }] });
  assert.equal(negateAct.kind, "QUICK");
  assert.equal(negateAct.event, "CHAINING");
});

test("Fairy Tail - Wiccat (27632520): original Attribute LIGHT immunity/target & send equal to number detached", () => {
  const [immune, detachMill, gyRevive] = card(27632520).effects!;
  assert.equal(immune.kind, "CONTINUOUS");
  assert.deepEqual(immune.applies, [
    {
      effect: "IMMUNE_EFFECT",
      to: { places: { own: ["MZONE"] } },
      cards: {
        archetypes: [FAIRY_TAIL_ARCHETYPE],
        originalAttributes: ["LIGHT"],
        states: ["FACEUP"],
      },
      requires: [{ effect: { player: "OPPONENT", activated: true } }],
    },
  ]);

  assert.equal(detachMill.kind, "IGNITION");
  assert.equal(detachMill.cost?.[0].move, "DETACH");
  assert.deepEqual(detachMill.cost?.[0].count, { min: 1, max: 2 });
  const [mill] = moves(detachMill);
  assert.equal(mill.move, "TO_GRAVE");
  assert.deepEqual(mill.count, {
    min: { countOf: { moved: "DETACH" } },
    max: { countOf: { moved: "DETACH" } },
  });
  assert.deepEqual(mill.card, { archetypes: [FAIRY_TAIL_ARCHETYPE] });
  assert.deepEqual(mill.from, { own: ["DECK"] });

  assert.equal(gyRevive.kind, "QUICK");
  assert.deepEqual(gyRevive.from, ["GRAVE"]);
  assert.equal(gyRevive.targets, true);
  const [ss, sendTarget] = moves(gyRevive);
  assert.equal(ss.move, "SPECIAL_SUMMON");
  assert.equal(sendTarget.move, "TO_GRAVE");
  assert.deepEqual(sendTarget.card, {
    archetypes: [FAIRY_TAIL_ARCHETYPE],
    originalAttributes: ["LIGHT"],
    states: ["FACEUP"],
  });
});
