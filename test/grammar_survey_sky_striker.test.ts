// Task 016: the Sky Striker and Radiant Typhoon slice of the survey. Their texts are read from general parts: "If you
// control no monsters in your Main Monster Zone" (a side's zone on the field), "then, if you have 3 or more Spells in
// your GY, you can ..." (a THEN part with a condition), "X, or, if C, you can Y instead" (two ways chosen as it
// resolves, the second while C holds, as Task 017's "or if" is), "take control of", "negate that face-up monster's
// effects", "a Set card", conditions joined by ", or", "destroyed by the effect of "Mystical Space Typhoon"", "the
// equipped monster" as an event's subject, "While this card is in your GY, if ...", "..., except X" after a Summon, and
// a monster that was in an Extra Monster Zone (PREVIOUS_SEQUENCE).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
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
const stop = (code: number): TextStop => {
  try {
    konamiReader(library, code, "test");
  } catch (error) {
    if (error instanceof TextStop) return error;
    throw error;
  }
  assert.fail(`${code} reads`);
};
/** The words before where a card's reading stopped. */
const stoppedAfter = (code: number): string => {
  const s = stop(code);
  const part = s.parts[s.part];
  return (part.replaced ?? part.text).slice(0, s.at).trimEnd();
};

const NO_MAIN_MONSTER_ZONE_MONSTERS = {
  not: {
    atLeast: 1,
    of: {
      matching: {
        count: 1,
        from: { own: ["MZONE"] },
        card: { places: ["MZONE"], numbers: { SEQUENCE: { max: 4 } } },
        targetable: false,
      },
    },
  },
};
const THREE_SPELLS_IN_GY = {
  atLeast: 3,
  of: { matching: { count: 3, from: { own: ["GRAVE"] }, card: { types: ["SPELL"] }, targetable: false } },
};
const MST = 5318639;

test("a side's zone on the field: \"you control no monsters in your Main Monster Zone\", not the whole field", () => {
  assert.deepEqual(read("condition", "you control no monsters in your Main Monster Zone"), {
    requires: [NO_MAIN_MONSTER_ZONE_MONSTERS],
  });
  assert.deepEqual(read("condition", "you control no cards in your Spell & Trap Zone"), {
    requires: [
      { not: { atLeast: 1, of: { matching: { count: 1, from: { own: ["SZONE"] }, card: {}, targetable: false } } } },
    ],
  });
  // A place off the field isn't something its player controls
  assert.equal(read("condition", "you control no monsters in your GY"), undefined);
});

test("Afterburners! and Engage!: \"then, if you have 3 or more Spells in your GY, you can ...\" is an optional THEN part", () => {
  const [afterburners] = card(99550630).effects!;
  assert.equal(afterburners.kind, "ACTIVATE");
  assert.deepEqual(afterburners.requires, [NO_MAIN_MONSTER_ZONE_MONSTERS]);
  const [destroy, bonus] = afterburners.does!;
  assert.equal(destroy.optional, false);
  assert.deepEqual(moves({ does: [destroy] } as EffectSchema).map((m) => [m.move, m.cards]), [["DESTROY", { ref: "TARGET" }]]);
  assert.equal(bonus.link, "THEN");
  assert.equal(bonus.optional, true);
  assert.deepEqual(bonus.requires, [THREE_SPELLS_IN_GY]);
  assert.equal(bonus.moves![0].move, "DESTROY");

  const [engage] = card(63166095).effects!;
  assert.deepEqual(effectCategories(card(63166095), engage), ["TOHAND", "DRAW", "SEARCH"]);
  assert.deepEqual(engage.does![1].moves, [{ move: "DRAW", reasons: ["EFFECT"], amount: 1, player: "OWN" }]);
  assert.deepEqual(engage.does![1].requires, [THREE_SPELLS_IN_GY]);
});

test("Jamming Waves!: a Set card is a face-down one", () => {
  const [jamming] = card(25955749).effects!;
  assert.deepEqual(moves(jamming)[0].card, { states: ["FACEDOWN", "NOT_SELF"], types: ["SPELL", "TRAP"] });
});

test("Widow Anchor: \"negate that face-up monster's effects\" while it still is, then take control of it until the End Phase", () => {
  const [anchor] = card(98338152).effects!;
  assert.deepEqual(effectCategories(card(98338152), anchor), ["CONTROL", "DISABLE"]);
  const [negate, control] = moves(anchor);
  assert.equal(negate.move, "GIVE_EFFECT");
  assert.deepEqual(negate.requires, [{ is: { cards: { ref: "TARGET" }, filter: { states: ["FACEUP"] } } }]);
  assert.deepEqual(negate.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(control, { move: "TAKE_CONTROL", reasons: ["EFFECT"], cards: { ref: "TARGET" }, until: ["END_PHASE"] });
  assert.deepEqual(anchor.does![1].requires, [THREE_SPELLS_IN_GY]);
});

test("take control of: for good, or until the End Phase (Change of Heart)", () => {
  assert.deepEqual(read("move", "take control of it"), [{ move: "TAKE_CONTROL", cards: { ref: "?back-one" } }]);
  const [heart] = card(4031928).effects!;
  assert.deepEqual(effectCategories(card(4031928), heart), ["CONTROL"]);
  assert.deepEqual(moves(heart), [
    {
      move: "TAKE_CONTROL",
      reasons: ["EFFECT"],
      cards: { ref: "TARGET" },
      pick: "TARGETED",
      count: { min: 1, max: 1 },
      card: {},
      from: { opponent: ["MZONE"] },
      until: ["END_PHASE"],
    },
  ]);
});

test("Shark Cannon: \"X, or, if C, you can Y instead\" is two ways chosen as it resolves, the second only while C holds", () => {
  const warnings: TextWarning[] = [];
  const [cannon] = card(51227866, warnings).effects!;
  assert.deepEqual(cannon.modes, [
    { mode: 1, chosenOn: "RESOLUTION" },
    { mode: 2, chosenOn: "RESOLUTION" },
  ]);
  const [banish, summon] = cannon.does!;
  assert.equal(banish.mode, 1);
  assert.deepEqual(moves({ does: [banish] } as EffectSchema).map((m) => [m.move, m.cards]), [["BANISH", { ref: "TARGET" }]]);
  assert.equal(summon.mode, 2);
  assert.deepEqual(summon.requires, [THREE_SPELLS_IN_GY]);
  assert.deepEqual(
    summon.moves!.map((m) => m.move),
    ["SPECIAL_SUMMON", "GIVE_EFFECT"],
  );
  assert.equal(summon.moves![0].player, "OWN");
  // "but it cannot attack": while it stays face-up on the field (RESET_EVENT+RESETS_STANDARD)
  assert.deepEqual(summon.moves![1].until, ["LEAVES_FIELD_OR_FLIPS"]);
  assert.deepEqual(summon.moves![1].effect!.applies, [{ effect: "CANNOT_ATTACK", to: "THIS_CARD" }]);
});

test("Radiant Typhoon Eldam and Swen: conditions joined by \", or\" are either one", () => {
  for (const code of [54143349, 80538047]) {
    const procedure = card(code).summons!.find((s) => s.method === "PROCEDURE")!;
    assert.equal(procedure.kind, "UNCLASSIFIED");
    assert.deepEqual(procedure.requires, [
      {
        any: [
          { atLeast: 1, of: { matching: { count: 1, from: { own: ["GRAVE"] }, card: { names: [MST] }, targetable: false } } },
          {
            not: {
              atLeast: 1,
              of: { matching: { count: 1, from: { opponent: ["ONFIELD"] }, card: { types: ["SPELL", "TRAP"] }, targetable: false } },
            },
          },
        ],
      },
    ]);
  }
  // "(except X)" right after a noun
  const search = card(54143349).effects![0];
  assert.deepEqual(moves(search)[0].card, {
    anyOf: [{ archetypes: [465], types: ["MONSTER"], none: [{ names: [54143349] }] }, { names: [MST] }],
  });
});

test("Radiant Typhoon Chant: \"destroyed by the effect of X\" is the event's reason effect, of a card of that name", () => {
  const [set, activation] = card(67115133).effects!;
  assert.equal(set.event, "DESTROYED");
  assert.deepEqual(set.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { reasons: ["EFFECT"] } } },
    { chainLink: { card: { names: [MST] } } },
  ]);
  assert.equal(activation.kind, "ACTIVATE");
  assert.equal(activation.modes!.length, 2);
});

test("Hercules Base: \"Activate this card only if\" on an Equip Spell's activation, and the equipped monster as an event's subject", () => {
  const effects = card(97616504).effects!;
  const [activation] = effects;
  assert.deepEqual(activation.requires, [NO_MAIN_MONSTER_ZONE_MONSTERS]);
  assert.deepEqual(moves(activation), [{ move: "EQUIP", reasons: ["EFFECT"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD", to: { ref: "TARGET" } }]);
  assert.ok(effects.some((e) => e.applies?.some((a) => a.effect === "EXTRA_ATTACK_MONSTER" && a.value === 1)));
  const draw = effects.find((e) => e.event === "BATTLE_DESTROYING")!;
  assert.equal(draw.mandatory, true);
  assert.deepEqual(draw.from, ["SZONE"]);
  assert.deepEqual(draw.requires, [
    { contains: { group: { who: "EVENT_CARDS" }, card: { who: "EQUIPPED_MONSTER" } } },
    { same: [{ who: "ATTACKER" }, { who: "EQUIPPED_MONSTER" }] },
    THREE_SPELLS_IN_GY,
  ]);
  const shuffle = effects.find((e) => e.event === "TO_GRAVE")!;
  assert.deepEqual(shuffle.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { wasIn: ["ONFIELD"], reasons: ["EFFECT"] } } },
  ]);
});

test("Sky Striker Ace - Raye: \"While this card is in your GY, if ... is destroyed by battle, or leaves the field by ...\"", () => {
  const [, battle, left] = card(26077387).effects!;
  for (const e of [battle, left]) {
    assert.deepEqual(e.from, ["GRAVE"]);
    assert.deepEqual(e.limit, battle.limit);
  }
  assert.equal(battle.event, "BATTLE_DESTROYED");
  assert.equal(left.event, "LEAVE_FIELD");
  assert.deepEqual(left.requires, [
    {
      eventCards: {
        count: 1,
        card: {
          archetypes: [4373],
          types: ["LINK"],
          wasController: "OWN",
          wasIn: ["MZONE"],
          reasons: ["EFFECT"],
          reasonPlayer: "OPPONENT",
        },
      },
    },
  ]);
});

test("Sky Striker Ace - Roze: \"..., except X\" after a Summon, and a monster that was in an Extra Monster Zone", () => {
  const effects = card(37351133).effects!;
  assert.deepEqual(effects[0].requires![0], {
    eventCards: { count: 1, card: { archetypes: [4373], none: [{ names: [37351133] }] } },
  });
  const left = effects.find((e) => e.event === "LEAVE_FIELD")!;
  assert.deepEqual(left.requires, [
    {
      eventCards: {
        count: 1,
        card: {
          types: ["MONSTER"],
          wasController: "OPPONENT",
          wasIn: ["MZONE"],
          numbers: { PREVIOUS_SEQUENCE: { min: 5 } },
          reasons: ["EFFECT"],
          reasonPlayer: "OWN",
        },
      },
    },
  ]);
  assert.equal(left.does![1].link, "THEN");
  assert.equal(left.does![1].optional, true);
});

test("Area Zero: \"if you excavated a X card\" is among the excavated cards, and \"the targeted card\" is its target", () => {
  const ignition = card(50005218).effects!.find((e) => e.kind === "IGNITION")!;
  const last = ignition.does!.at(-1)!;
  assert.equal(last.link, "THEN");
  assert.deepEqual(last.requires, [{ atLeast: 1, of: { among: { cards: { ref: "DECK_TOP1" }, card: { archetypes: [277] } } } }]);
  assert.equal(last.moves![0].move, "TO_GRAVE");
  assert.deepEqual(last.moves![0].cards, { ref: "TARGET" });
});

test("the rest of the slice now reads completely (task 051)", () => {
  for (const code of [20508881, 52340444, 24010609, 9726840, 34433770]) {
    assert.equal(card(code).code, code);
  }
});
