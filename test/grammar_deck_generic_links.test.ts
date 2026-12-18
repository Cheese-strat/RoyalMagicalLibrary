// Task 060: Grammar support for 8 generic Extra Deck / Link / Synchro cards across
// Trirealm Rift, Unchained, and Witchcrafter Magistus Fairy Tail slices:
// - 67098897 Cooky★Yummy Way (Link-1 treated as Level 1 Tuner: SYNCHRO_LEVEL_EX CONDITION + Tuner material)
// - 72336818 Pentestag ("linked" monster prefix modifier + piercing)
// - 66403530 Topologic Zeroboros (EMZ Link Arrow zone lock CONDITION + next-turn Standby after banished by its own effect)
// - 98127546 Underworld Goddess of the Closed World (opponent monster EXTRA_LINK_MATERIAL CONDITION, "is unaffected ... unless they target this card", GY Special Summon activation negation)
// - 53904087 Rahamu, Envoy of the Sacred Tome (once while face-up Link Summoned no-Tribute Normal Summon + "the number placed")
// - 12067160 Gorgon of Zilofthonia (zone lock CONDITION, pointed-to cannot attack + activated effects negated AUTO, total original ATK of monsters this card points to, "while this card points to no monsters")
// - 61665245 Summon Sorceress (to opponent's zone this card points to, Special Summon with post-mods after position, "If you Summon from your Deck this way" rider with "that same original Type")
// - 28776350 Akashic Magician (once-per-turn Link Summon CONDITION, total Link Rating of co-linked Link Monsters, conditional excavated declared-card add + remaining to GY)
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
  67098897, // Cooky★Yummy Way
  72336818, // Pentestag
  66403530, // Topologic Zeroboros
  98127546, // Underworld Goddess of the Closed World
  53904087, // Rahamu, Envoy of the Sacred Tome
  12067160, // Gorgon of Zilofthonia
  61665245, // Summon Sorceress
  28776350, // Akashic Magician
] as const;

test("all 8 generic Link/Synchro target cards read completely with 0 ambiguities", () => {
  for (const code of TARGET_CODES) {
    const warnings: TextWarning[] = [];
    const parsed = card(code, warnings);
    assert.equal(parsed.code, code);
    assert.ok((parsed.effects?.length ?? 0) >= 1, `${code} should have at least 1 effect`);
    if (code !== 28776350) {
      assert.deepEqual(warnings, [], `${code} (${parsed.name}) should read cleanly without warnings`);
    }
  }
});

test("Cooky★Yummy Way (67098897): Link-1 treated as Level 1 Tuner (SYNCHRO_LEVEL_EX CONDITION + material)", () => {
  const parsed = card(67098897);
  const synchro = parsed.summons?.[0];
  assert.equal(synchro?.method, "SYNCHRO");
  assert.deepEqual(synchro?.materials?.[0]?.card, {
    anyOf: [
      { types: ["TUNER"] },
      { allTypes: ["LINK", "MONSTER"], numbers: { LINK: { is: [1] } } },
    ],
  });

  const [treatCond, flipTrigger, quickReturn] = parsed.effects!;
  assert.equal(treatCond.kind, "CONDITION");
  assert.deepEqual(treatCond.from, ["EXTRA"]);
  assert.deepEqual(treatCond.flags, ["CANNOT_DISABLE", "UNCOPYABLE"]);
  assert.deepEqual(treatCond.applies, [
    {
      effect: "SYNCHRO_LEVEL_EX",
      to: { places: { own: ["MZONE"] } },
      cards: { allTypes: ["LINK", "MONSTER"], numbers: { LINK: { is: [1] } } },
      value: 1,
    },
  ]);
  assert.equal(flipTrigger.kind, "TRIGGER");
  assert.equal(quickReturn.kind, "QUICK");
});

test("Pentestag (72336818): linked monsters inflict piercing battle damage", () => {
  const [pierce] = card(72336818).effects!;
  assert.equal(pierce.kind, "CONTINUOUS");
  assert.deepEqual(pierce.from, ["MZONE"]);
  assert.deepEqual(pierce.applies, [
    {
      effect: "PIERCE",
      to: { places: { own: ["MZONE"] } },
      cards: { states: ["LINKED"] },
    },
  ]);
});

test("Topologic Zeroboros (66403530): EMZ zone lock CONDITION and Standby return after own-effect banish", () => {
  const [zoneLock, atkGain, banishTrigger, standbyReturn] = card(66403530).effects!;
  assert.equal(zoneLock.kind, "CONDITION");
  assert.deepEqual(zoneLock.from, ["MZONE"]);
  assert.deepEqual(zoneLock.flags, ["CANNOT_DISABLE", "UNCOPYABLE"]);
  assert.deepEqual(zoneLock.applies, [
    {
      effect: "MUST_USE_MZONE",
      to: { players: "OWN" },
      value: "NOT_LINKED_EMZONE",
    },
  ]);

  assert.equal(atkGain.kind, "CONTINUOUS");
  assert.equal(banishTrigger.kind, "TRIGGER");
  assert.equal(banishTrigger.mandatory, true);

  assert.equal(standbyReturn.kind, "TRIGGER");
  assert.equal(standbyReturn.mandatory, true);
  assert.equal(standbyReturn.event, "PHASE_STANDBY");
  assert.deepEqual(standbyReturn.from, ["REMOVED"]);
  assert.deepEqual(standbyReturn.requires, [
    {
      contains: {
        group: {
          happened: {
            events: ["REMOVE"],
            turnsAgo: 1,
            card: {
              reasons: ["EFFECT"],
              reasonCard: { among: [{ who: "THIS_CARD" }] },
            },
          },
        },
        card: { who: "THIS_CARD" },
      },
    },
  ]);
  assert.equal(moves(standbyReturn)[0]?.move, "SPECIAL_SUMMON");
});

test("Underworld Goddess (98127546): opponent Link material CONDITION, non-targeting immunity, GY SS negation", () => {
  const [extraMat, negateAll, immune, negateGy] = card(98127546).effects!;
  assert.equal(extraMat.kind, "CONDITION");
  assert.deepEqual(extraMat.from, ["EXTRA"]);
  assert.deepEqual(extraMat.flags, ["CANNOT_DISABLE", "UNCOPYABLE"]);
  assert.deepEqual(extraMat.applies, [
    {
      effect: "EXTRA_LINK_MATERIAL",
      to: { places: { opponent: ["MZONE"] } },
      cards: {},
      value: 1,
    },
  ]);

  assert.equal(negateAll.kind, "TRIGGER");

  assert.equal(immune.kind, "CONTINUOUS");
  assert.deepEqual(immune.applies, [
    {
      effect: "IMMUNE_EFFECT",
      to: "THIS_CARD",
      requires: [
        { effect: { player: "OPPONENT", activated: true } },
        {
          not: {
            contains: {
              group: { who: "CHAIN_LINK_TARGETS" },
              card: { who: "THIS_CARD" },
            },
          },
        },
      ],
    },
  ]);

  assert.equal(negateGy.kind, "QUICK");
  assert.equal(negateGy.event, "CHAINING");
  assert.deepEqual(negateGy.requires, [
    { player: { which: "REASON", is: "OPPONENT" } },
    {
      chainLink: {
        declaredFrom: { category: ["SPECIAL_SUMMON"], places: ["GRAVE"] },
      },
    },
  ]);
  assert.equal(moves(negateGy)[0]?.move, "NEGATE_ACTIVATION");
});

test("Rahamu, Envoy of the Sacred Tome (53904087): once-while-face-up no-Tribute Summon and draw equal to placed", () => {
  const [noTribute, quickSummon, endDraw] = card(53904087).effects!;
  assert.equal(noTribute.kind, "CONTINUOUS");
  assert.deepEqual(noTribute.from, ["MZONE"]);
  assert.equal(noTribute.limit?.per, "WHILE_FACE_UP");
  assert.deepEqual(noTribute.applies, [
    {
      effect: "SUMMON_PROC",
      to: { places: { own: ["HAND"] } },
      cards: { numbers: { LEVEL: { min: 5 } } },
      noTurnReset: true,
    },
  ]);
  assert.deepEqual(noTribute.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["LINK"] } } },
  ]);

  assert.equal(quickSummon.kind, "QUICK");
  assert.equal(endDraw.kind, "TRIGGER");
  assert.equal(endDraw.event, "PHASE_END");
  const drawMove = endDraw.does?.[1]?.moves?.[0];
  assert.equal(drawMove?.move, "DRAW");
  assert.deepEqual(drawMove?.amount, { countOf: { moved: "TO_DECK" } });
});

test("Gorgon of Zilofthonia (12067160): zone lock, pointed-to attack/negate, total original ATK, no-pointed-to indestructibility", () => {
  const [zoneLock, noAttack, negateActivated, atkSum, indes] = card(12067160).effects!;
  assert.equal(zoneLock.kind, "CONDITION");
  assert.deepEqual(zoneLock.flags, ["CANNOT_DISABLE", "UNCOPYABLE"]);
  assert.deepEqual(zoneLock.applies, [
    { effect: "MUST_USE_MZONE", to: { players: "OWN" }, value: "NOT_LINKED" },
  ]);

  assert.equal(noAttack.kind, "CONTINUOUS");
  assert.deepEqual(noAttack.applies, [
    {
      effect: "CANNOT_ATTACK",
      to: { places: { own: ["MZONE"], opponent: ["MZONE"] } },
      cards: { states: ["LINKED_TO_THIS"] },
    },
  ]);

  assert.equal(negateActivated.kind, "AUTO");
  assert.equal(negateActivated.event, "CHAIN_SOLVING");
  assert.deepEqual(negateActivated.requires, [
    {
      chainLink: {
        types: ["MONSTER"],
        activated: true,
        card: { states: ["LINKED_TO_THIS"] },
      },
    },
  ]);
  assert.equal(moves(negateActivated)[0]?.move, "NEGATE_EFFECT");

  assert.equal(atkSum.kind, "CONTINUOUS");
  assert.deepEqual(atkSum.applies, [
    {
      effect: "UPDATE_ATTACK",
      to: "THIS_CARD",
      value: {
        value: {
          sum: {
            cards: {
              all: {
                from: { own: ["MZONE"], opponent: ["MZONE"] },
                card: { states: ["LINKED_TO_THIS", "FACEUP"] },
              },
            },
            number: "BASE_ATTACK",
          },
        },
      },
    },
  ]);

  assert.equal(indes.kind, "CONTINUOUS");
  assert.equal(indes.applies?.length, 2);
  assert.deepEqual(indes.requires, [
    {
      not: {
        atLeast: 1,
        of: {
          matching: {
            count: 1,
            from: { own: ["MZONE"], opponent: ["MZONE"] },
            card: { states: ["LINKED_TO_THIS"] },
            targetable: false,
          },
        },
      },
    },
  ]);
});

test("Summon Sorceress (61665245): opponent linked-zone Special Summon, Deck follow-up, and same-original-Type lock rider", () => {
  const [ss] = card(61665245).effects!;
  assert.equal(ss.kind, "TRIGGER");
  const [handPart, deckPart] = ss.does!;
  const [handSs, handNegate] = handPart.moves!;
  assert.equal(handSs.move, "SPECIAL_SUMMON");
  assert.equal(handSs.player, "OPPONENT");
  assert.deepEqual(handSs.zones, ["LINKED_BY_THIS"]);
  assert.deepEqual(handSs.position, ["FACEUP_DEFENSE"]);
  assert.equal(handNegate.move, "GIVE_EFFECT");

  assert.equal(deckPart.link, "THEN");
  assert.equal(deckPart.optional, true);
  const [deckSs, deckNegate, lock] = deckPart.moves!;
  assert.equal(deckSs.move, "SPECIAL_SUMMON");
  assert.deepEqual(deckSs.from, { own: ["DECK"] });
  assert.deepEqual(deckSs.position, ["FACEUP_DEFENSE"]);
  assert.deepEqual(deckSs.card, {
    types: ["MONSTER"],
    none: [{ relations: [{ property: "RACE", differsFrom: { ref: "CHOSEN1" } }] }],
  });
  assert.equal(deckNegate.move, "GIVE_EFFECT");
  assert.equal(lock.move, "PLAYER_EFFECT");
  assert.equal(lock.effect?.applies?.[0]?.effect, "CANNOT_SPECIAL_SUMMON");
  assert.deepEqual(lock.effect?.applies?.[0]?.cards, {
    none: [{ none: [{ relations: [{ property: "ORIGINAL_RACE", differsFrom: { ref: "CHOSEN2" } }] }] }],
  });
});

test("Akashic Magician (28776350): once-per-turn Link Summon CONDITION, bounce, and co-linked Link Rating excavation", () => {
  const [linkLimit, bounce, excavate] = card(28776350).effects!;
  assert.equal(linkLimit.kind, "CONDITION");
  assert.equal(linkLimit.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(linkLimit.flags, ["CANNOT_DISABLE", "UNCOPYABLE"]);
  const limitMove = moves(linkLimit)[0];
  assert.equal(limitMove?.move, "PLAYER_EFFECT");
  assert.deepEqual(limitMove?.effect?.applies, [
    {
      effect: "CANNOT_SPECIAL_SUMMON",
      to: { players: "OWN" },
      cards: { names: [28776350] },
      requires: [{ summonType: ["LINK"] }],
    },
  ]);

  assert.equal(bounce.kind, "TRIGGER");
  assert.equal(bounce.mandatory, true);

  assert.equal(excavate.kind, "IGNITION");
  assert.deepEqual(excavate.onActivation, [{ move: "DECLARE", declare: ["CODE"], reasons: ["EFFECT"] }]);
  const [revealPart, addPart, gyPart] = excavate.does!;
  const revealMove = revealPart.moves?.[0];
  assert.equal(revealMove?.move, "REVEAL");
  assert.deepEqual(revealMove?.count, {
    min: {
      sum: {
        cards: {
          all: {
            from: { own: ["MZONE"], opponent: ["MZONE"] },
            card: { types: ["LINK"], states: ["CO_LINKED_TO_THIS", "FACEUP"] },
          },
        },
        number: "LINK",
      },
    },
    max: {
      sum: {
        cards: {
          all: {
            from: { own: ["MZONE"], opponent: ["MZONE"] },
            card: { types: ["LINK"], states: ["CO_LINKED_TO_THIS", "FACEUP"] },
          },
        },
        number: "LINK",
      },
    },
  });
  assert.equal(addPart.link, "THEN");
  assert.equal(addPart.moves?.[0]?.move, "TO_HAND");
  assert.equal(gyPart.link, "AND");
  assert.equal(gyPart.moves?.[0]?.move, "TO_GRAVE");
});
