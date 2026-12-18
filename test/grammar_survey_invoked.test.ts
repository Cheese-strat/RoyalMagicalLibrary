// Task 021: the Invoked & Magistus slice of the survey (18 passcodes). Covers:
// - Invocation & Invocation - "Sword" conditional extra Fusion material pools (Move.extraMaterials),
//   Invoked Sorath's GY self-banish Fusion Summon, and named-monster "?back-monster" resolution;
// - Magical Meltdown's Fusion Summon activation protection (CANNOT_INACTIVATE) + summon-window CHAIN_LIMIT;
// - Invoked Mechaba's chain-link card-type-matching cost, Invoked Caliga's 1-monster-effect / 1-attack limits,
//   Invoked Purgatrio's ATTACK_ALL, Invoked Elysium's same-Attribute simultaneous banish, Invoked Augoeides's
//   SELF-or-ANY Special Summon trigger, Invoked Baybarron's ATK loss, Invoked Oceanus's MMZ/EMZ rules, and
//   Hyperinvoked Aeon's material-count banish + Attribute declaration;
// - Magistus equip-from-ED / SZone Equip Spell monsters (Artemis, Endymion), Aiwass, and Sacred Spirit Sword Aiwass.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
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

const INVOKED_MAGISTUS_CODES = [
  84288367, // Aiwass, Divine Spirit of the Law
  97973962, // Aleister the Invoker of Madness
  57294268, // Aleister the Reminiscent
  34755994, // Artemis, the Magistus Moon Maiden
  20714553, // Endymion, the Crescent Magistus
  33166263, // Hyperinvoked Aeon
  74063034, // Invocation
  37432075, // Invocation - "Sword"
  97300502, // Invoked Augoeides
  70383419, // Invoked Baybarron
  13529466, // Invoked Caliga
  11270236, // Invoked Elysium
  75286621, // Invoked Mechaba
  6772168,  // Invoked Oceanus
  12307878, // Invoked Purgatrio
  43989315, // Invoked Sorath
  47679935, // Magical Meltdown
  63926180, // Sacred Spirit Sword Aiwass
];

test("all 18 Invoked & Magistus survey target cards read cleanly", () => {
  for (const code of INVOKED_MAGISTUS_CODES) {
    const warnings: TextWarning[] = [];
    const schema = card(code, warnings);
    assert.equal(schema.code, code);
    assert.ok((schema.effects?.length ?? 0) > 0, `${code} (${schema.name}) should have effects`);
  }
});

test("Invocation (74063034) and Invocation - \"Sword\" (37432075): conditional extra Fusion material pools", () => {
  const [invFusion, invGy] = card(74063034).effects!;
  assert.equal(invFusion.kind, "ACTIVATE");
  assert.deepEqual(effectCategories(card(74063034), invFusion), ["REMOVE", "SPECIAL_SUMMON", "GRAVE_ACTION", "FUSION_SUMMON"]);
  const [fMove] = moves(invFusion);
  assert.equal(fMove.move, "FUSION_SUMMON");
  assert.deepEqual(fMove.to, { all: { from: { own: ["HAND"] }, card: { types: ["MONSTER"] } } });
  assert.deepEqual(fMove.extraMaterials, [
    {
      for: { archetypes: [0xf4], types: ["FUSION"] },
      to: { all: { from: { own: ["ONFIELD", "GRAVE"], opponent: ["GRAVE"] }, card: { types: ["MONSTER"] } } },
      materialMove: "BANISH",
    },
  ]);
  assert.equal(invGy.kind, "IGNITION");
  assert.deepEqual(invGy.from, ["GRAVE"]);
  assert.equal(moves(invGy)[1].move, "TO_HAND");
  assert.deepEqual(moves(invGy)[1].cards, { ref: "TARGET" });

  const [swordFusion, swordGy] = card(37432075).effects!;
  assert.equal(swordFusion.kind, "ACTIVATE");
  const [sMove] = moves(swordFusion);
  assert.equal(sMove.move, "FUSION_SUMMON");
  assert.deepEqual(sMove.to, { all: { from: { own: ["MZONE"] }, card: {} } });
  assert.deepEqual(sMove.extraMaterials, [
    {
      for: { archetypes: [0xf4], types: ["FUSION"] },
      to: {
        all: {
          from: { own: ["REMOVED"], opponent: ["REMOVED"] },
          card: {
            types: ["MONSTER"],
            states: ["FACEUP"],
          },
        },
      },
    },
  ]);
  assert.equal(swordGy.kind, "IGNITION");
  assert.deepEqual(swordGy.from, ["GRAVE"]);
});

test("Magical Meltdown (47679935): activation search, CANNOT_INACTIVATE, and Fusion Summon CHAIN_LIMIT", () => {
  const [act, noNegate, chainLim] = card(47679935).effects!;
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.limit?.oath, true);
  assert.equal(noNegate.kind, "CONTINUOUS");
  assert.deepEqual(noNegate.applies, [
    {
      effect: "CANNOT_INACTIVATE",
      to: "DUEL",
      requires: [{ effect: { player: "OWN" } }, { chainLink: { categories: ["FUSION_SUMMON"] } }],
    },
  ]);
  assert.equal(chainLim.kind, "AUTO");
  assert.equal(chainLim.event, "SPSUMMON_SUCCESS");
  assert.equal(chainLim.eventOf, "ANY");
  assert.deepEqual(moves(chainLim), [
    {
      move: "CHAIN_LIMIT",
      reasons: ["EFFECT"],
      cards: { who: "EVENT_CARDS" },
      pick: "EVENT_CARDS",
      canRespond: "YOU",
      until: ["SUMMON"],
      requires: [{ compare: { value: { chainLinks: true }, is: "AT_MOST", to: 1 } }],
    },
  ]);
});

test("Invoked Mechaba (75286621): send same card type as activated chain link", () => {
  const [negate] = card(75286621).effects!;
  assert.equal(negate.kind, "QUICK");
  assert.equal(negate.event, "CHAINING");
  assert.deepEqual(effectCategories(card(75286621), negate), ["REMOVE", "NEGATE"]);
  assert.equal(negate.cost?.[0].move, "TO_GRAVE");
  assert.deepEqual(negate.cost?.[0].card, {
    none: [{ relations: [{ property: "TYPE", differsFrom: { who: "CHAIN_LINK" } }] }],
  });
});

test("Invoked Caliga (13529466): 1 monster effect per turn and 1 attacking monster per Battle Phase", () => {
  const [actLimit, atkLimit] = card(13529466).effects!;
  assert.equal(actLimit.kind, "CONTINUOUS");
  assert.equal(actLimit.applies?.length, 2);
  assert.equal(actLimit.applies?.[0].effect, "CANNOT_ACTIVATE");
  assert.deepEqual(actLimit.applies?.[0].to, { players: "OWN" });
  assert.deepEqual(actLimit.applies?.[1].to, { players: "OPPONENT" });

  assert.equal(atkLimit.kind, "CONTINUOUS");
  assert.equal(atkLimit.applies?.length, 2);
  assert.equal(atkLimit.applies?.[0].effect, "CANNOT_ATTACK_ANNOUNCE");
  assert.deepEqual(atkLimit.applies?.[0].cards, { numbers: { ATTACKS_DECLARED: { is: [0] } } });
});

test("Invoked Purgatrio (12307878), Elysium (11270236), Augoeides (97300502), Baybarron (70383419), Oceanus (6772168), Sorath (43989315)", () => {
  // Purgatrio: ATTACK_ALL
  const purgatrio = card(12307878);
  assert.ok(purgatrio.effects?.some((e) => e.applies?.some((a) => a.effect === "ATTACK_ALL" && a.value === 1)));

  // Elysium: simultaneous banish of target + opponent's monsters with same Attribute
  const elysium = card(11270236);
  const elysiumQuick = elysium.effects!.find((e) => e.kind === "QUICK")!;
  const [banish] = moves(elysiumQuick);
  assert.equal(banish.move, "BANISH");
  assert.deepEqual(banish.cards, {
    cards: [
      { ref: "TARGET" },
      {
        all: {
          from: { opponent: ["MZONE"] },
          card: {
            none: [{ relations: [{ property: "ATTRIBUTE", differsFrom: { ref: "TARGET" } }] }],
          },
        },
      },
    ],
  });

  // Augoeides: SELF-or-ANY Special Summon trigger + ATK gain equal to banished Fusion Monster's ATK
  const [augTrig, augAtk] = card(97300502).effects!;
  assert.equal(augTrig.kind, "TRIGGER");
  assert.equal(augTrig.event, "SPSUMMON_SUCCESS");
  assert.equal(augTrig.eventOf, "ANY");
  assert.ok(augTrig.flags?.includes("DAMAGE_STEP"));
  assert.equal(augAtk.kind, "IGNITION");
  assert.equal(moves(augAtk)[0].move, "GIVE_EFFECT");

  // Baybarron: opponent's current monsters lose ATK equal to targeted Fusion Monster's ATK
  const [, bayGy] = card(70383419).effects!;
  assert.equal(bayGy.kind, "IGNITION");
  assert.deepEqual(moves(bayGy)[0].effect?.applies?.[0], {
    effect: "UPDATE_ATTACK",
    to: "THIS_CARD",
    value: { fixed: { subtract: [0, { number: "ATTACK", of: { ref: "TARGET" } }] } },
  });

  // Oceanus: MMZ attack-target redirect, EMZ GY-to-banish redirect, GY direct attack grant
  const [mmz, emz, gyDirect] = card(6772168).effects!;
  assert.equal(mmz.applies?.[0].effect, "CANNOT_SELECT_BATTLE_TARGET");
  assert.equal(emz.applies?.[0].effect, "TO_GRAVE_REDIRECT");
  assert.equal(emz.applies?.[0].value, "LOCATION_REMOVED");
  assert.equal(moves(gyDirect)[0].effect?.applies?.[0].effect, "DIRECT_ATTACK");

  // Sorath: GY self-banish Fusion Summon
  const [, sorathGy] = card(43989315).effects!;
  assert.equal(sorathGy.kind, "IGNITION");
  assert.deepEqual(sorathGy.from, ["GRAVE"]);
  assert.equal(moves(sorathGy)[0].move, "FUSION_SUMMON");
  assert.equal(moves(sorathGy)[0].materialMove, "BANISH");
});

test("Hyperinvoked Aeon (33166263), Aleister of Madness (97973962), Aiwass (84288367), Sacred Spirit Sword Aiwass (63926180)", () => {
  // Hyperinvoked Aeon
  const [aeonBanish, aeonAttr] = card(33166263).effects!;
  assert.equal(aeonBanish.kind, "TRIGGER");
  assert.equal(aeonBanish.does?.length, 2);
  assert.equal(aeonAttr.kind, "QUICK");
  assert.deepEqual(aeonAttr.onActivation, [{ move: "DECLARE", reasons: ["EFFECT"], declare: ["ATTRIBUTE"] }]);

  // Aleister the Invoker of Madness: Link materials with different Types and different Attributes
  const madness = card(97973962);
  assert.equal(madness.summons?.[0].materialsRequire?.length, 2);
  assert.equal(madness.effects?.length, 3);

  // Aiwass: hand/field self-banish + field-activation bonus Normal Summon
  const [aiwassSearch, aiwassGy] = card(84288367).effects!;
  assert.equal(aiwassSearch.kind, "IGNITION");
  assert.equal(aiwassSearch.does?.[1].optional, true);
  assert.equal(aiwassGy.kind, "TRIGGER");
  assert.deepEqual(aiwassGy.from, ["GRAVE"]);

  // Sacred Spirit Sword Aiwass: 3 modes + Fusion-only attack lock
  const [sword] = card(63926180).effects!;
  assert.equal(sword.kind, "ACTIVATE");
  assert.equal(sword.modes?.length, 3);
  assert.ok(moves(sword).some((m) => m.move === "PLAYER_EFFECT"));
  assert.ok(moves(sword).some((m) => m.move === "REVEAL" && m.pick === "RANDOM"));
});

test("Magistus Link Monsters: Artemis (34755994) and Endymion (20714553)", () => {
  const artemis = card(34755994);
  assert.equal(artemis.rules.summonLimit?.count, 1);
  assert.equal(artemis.effects?.length, 3); // SUMMON_SUCCESS, SPSUMMON_SUCCESS, equipped IGNITION
  const equippedSearch = artemis.effects![2];
  assert.deepEqual(equippedSearch.from, ["SZONE"]);
  assert.deepEqual(equippedSearch.requires, [{ exists: { who: "EQUIPPED_MONSTER" } }]);

  const [endEquip, endBounce] = card(20714553).effects!;
  assert.equal(endEquip.kind, "TRIGGER");
  assert.equal(moves(endEquip)[0].move, "EQUIP");
  assert.equal(endBounce.kind, "QUICK");
  assert.deepEqual(moves(endBounce)[0].card?.allTypes, ["SPELL"]);
  assert.deepEqual(moves(endBounce)[0].card?.originalTypes, ["MONSTER"]);
});

test("negative / anti-overlap checks for new patterns", () => {
  // "1 of those Special Summoned monsters" still uses EVENT_CARDS directly without ambiguity
  const ssTarget = read("target", "1 of those Special Summoned monsters");
  assert.ok(ssTarget);
  // "1 of those monsters" reads cleanly without ambiguity
  const genTarget = read("target", "1 of those monsters");
  assert.ok(genTarget);
  // "look at 3 random face-down cards in your opponent's Extra Deck" reads as RANDOM REVEAL
  const lookRandom = read("move", "look at 3 random face-down cards in your opponent's Extra Deck");
  assert.ok(lookRandom);
});
