import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { type Draft, SOFT } from "../src/builders/EnglishReader/phrases.js";
import type { Applied } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

/** A phrase of a kind read with the rulings that hold, without the tags of what they gave (test/rulings.test.ts's). */
function read<T>(kind: string, text: string): T | undefined {
  const reading = readingWith(library.rulings, () => reader.read<T>(kind, text));
  if (!("value" in reading)) return undefined;
  return JSON.parse(JSON.stringify(reading.value), (key, value) => (key === "$ruled" ? undefined : value));
}
/** What a sentence read as a continuous effect applies. Names are written as the names stage replaces them. */
function applies(sentence: string): Applied[] {
  const effect = read<Draft>("effect", sentence);
  assert.ok(effect, `${sentence} doesn't read`);
  assert.equal(effect.kind, "CONTINUOUS");
  return effect.applies!;
}
/** A card's effects that apply one of these EFFECT_s, with their kind and where they work. */
function ruled(code: number, ...effects: string[]) {
  return konamiReader(library, code, "test")
    .effects!.filter((effect) => effect.applies?.some((a) => effects.includes(a.effect)))
    .map(({ kind, from, applies }) => ({ kind, from, applies }));
}

// ---- "Once per turn" and the first time ----

test('"Once per turn, this card cannot be destroyed by battle" is Dark Resonator\'s first time each turn (Fortress Warrior)', () => {
  assert.deepEqual(
    applies("Once per turn, this card cannot be destroyed by battle."),
    applies("The first time this card would be destroyed by battle each turn, it is not destroyed."),
  );
  assert.deepEqual(ruled(66288028, "INDESTRUCTABLE_COUNT"), [
    {
      kind: "CONTINUOUS",
      from: ["MZONE"],
      applies: [{ effect: "INDESTRUCTABLE_COUNT", to: "THIS_CARD", value: 1, requires: [{ reasons: ["BATTLE"] }] }],
    },
  ]);
});

test('"Once per turn, ... cannot be destroyed" counts the causes a destruction has: battle, card effects, whose', () => {
  const requires = (sentence: string) => applies(sentence)[0].requires;
  assert.deepEqual(requires("Once per turn, this card cannot be destroyed by card effects."), [{ reasons: ["EFFECT"] }]);
  assert.deepEqual(requires("Once per turn, this face-up card cannot be destroyed by your opponent's card effects."), [
    { reasons: ["EFFECT"] },
    { player: { which: "REASON", is: "OPPONENT" } },
  ]);
  // As Witchcrafter Bystreet's "by battle or card effect"
  assert.deepEqual(
    applies("Once per turn, the equipped monster cannot be destroyed by battle or by card effects."),
    [{ effect: "INDESTRUCTABLE_COUNT", to: "EQUIPPED_MONSTER", value: 1, requires: [{ reasons: ["BATTLE", "EFFECT"] }] }],
  );
  assert.deepEqual(requires("Once per turn, this card cannot be destroyed by battle or your opponent's card effects."), [
    {
      any: [{ reasons: ["BATTLE"] }, { all: [{ reasons: ["EFFECT"] }, { player: { which: "REASON", is: "OPPONENT" } }] }],
    },
  ]);
  // The kind of effect isn't a reason a destruction has
  assert.equal(read("effect", "Once per turn, this card cannot be destroyed by Spell effects."), undefined);
});

test('the first time one of the cards in places would be destroyed, under a limit, is one count of 1 each turn (Gem-Knight Lady Rose Diamond)', () => {
  // The count each card has, as Witchcrafter Bystreet's; "Once per opponent's turn," shares it (EffectSchema.limit)
  assert.deepEqual(
    read(
      "sharedFirstTimeRule",
      "the first time a {a#0x1047} monster(s) you control would be destroyed by card effect, it is not destroyed",
    ),
    [
      {
        effect: "INDESTRUCTABLE_COUNT",
        to: { places: { own: ["MZONE"] } },
        cards: { archetypes: [0x1047], states: ["FACEUP"] },
        value: 1,
        requires: [{ reasons: ["EFFECT"] }],
      },
    ],
  );
  assert.deepEqual(
    read("sharedFirstTimeRule", "the first time a monster you control would be destroyed by battle, it is not destroyed"),
    [{ effect: "INDESTRUCTABLE_COUNT", to: { places: { own: ["MZONE"] } }, value: 1, requires: [{ reasons: ["BATTLE"] }] }],
  );
  // As a sentence, the opening's limit is the one count all those cards share
  const shared = read<Draft>(
    "effect",
    "Once per opponent's turn, the first time a monster you control would be destroyed by battle, it is not destroyed.",
  );
  assert.equal(shared?.kind, "CONTINUOUS");
  assert.deepEqual(shared?.limit, SOFT);
  assert.deepEqual(shared?.requires, [{ turn: "OPPONENT" }]);
  assert.deepEqual(
    read<Draft>("effect", "Once per turn, the first time a monster you control would be destroyed by battle, it is not destroyed.")
      ?.limit,
    SOFT,
  );
});

// ---- what this card is also, while face-up on the field ----

test('"While face-up on the field, this card is also WIND-Attribute" adds an Attribute (Dark Simorgh)', () => {
  assert.deepEqual(applies("While face-up on the field, this card is also WIND-Attribute."), [
    { effect: "ADD_ATTRIBUTE", to: "THIS_CARD", value: "ATTRIBUTE_WIND" },
  ]);
  // Several, one ADD_ATTRIBUTE each, as the list's "and" says
  assert.deepEqual(
    applies("While face-up on the field, this card is also WIND, WATER, FIRE, and EARTH-Attribute.").map((a) => a.value),
    ["ATTRIBUTE_WIND", "ATTRIBUTE_WATER", "ATTRIBUTE_FIRE", "ATTRIBUTE_EARTH"],
  );
  assert.equal(read("effect", "While face-up on the field, this card is also WIND, EARTH-Attribute."), undefined);
});

// ---- rules on the monster this card equips ----

test('"While this card is an Equip Card" or "is equipped to a monster": a rule on the monster it equips (Infernoble Knight Ogier)', () => {
  assert.deepEqual(
    applies("While this card is an Equip Card, the equipped monster cannot be destroyed by card effects."),
    [{ effect: "INDESTRUCTABLE_EFFECT", to: "EQUIPPED_MONSTER", value: 1 }],
  );
  assert.deepEqual(
    applies("While this card is an Equip Card, your opponent cannot target the equipped monster with card effects."),
    [{ effect: "CANNOT_BE_EFFECT_TARGET", to: "EQUIPPED_MONSTER", value: 1, requires: [{ effect: { player: "OPPONENT" } }] }],
  );
  // Dragunity Brandistock's "that monster": it works from wherever this card equips it, as its script's EFFECT_TYPE_EQUIP
  assert.deepEqual(ruled(54455664, "EXTRA_ATTACK"), [
    { kind: "CONTINUOUS", from: undefined, applies: [{ effect: "EXTRA_ATTACK", to: "EQUIPPED_MONSTER", value: 1 }] },
  ]);
  // A rule on this card needs the condition, which this doesn't keep
  assert.equal(read("effect", "While this card is equipped to a monster, this card cannot be destroyed by card effects."), undefined);
});

// ---- activating cards from the hand ----

test('"you can activate X Spell/Trap Cards from your hand": Traps, and Quick-Play Spells in the opponent\'s turn (Magical Musket)', () => {
  const hand = { to: { places: { own: ["HAND"] } }, cards: { archetypes: [0x108] } };
  const spellsAndTraps = [
    { effect: "QP_ACT_IN_NTPHAND", ...hand },
    { effect: "TRAP_ACT_IN_HAND", ...hand },
  ];
  assert.deepEqual(
    applies("During either player's turn, you can activate {a#0x108} Spell/Trap Cards from your hand."),
    spellsAndTraps,
  );
  assert.deepEqual(applies("You can activate {a#0x108} Spell/Trap Cards from your hand."), spellsAndTraps);
  // Runick Fountain: a Quick-Play Spell needs no more than the opponent's turn
  assert.deepEqual(
    applies("You can activate {a#0x17f} Quick-Play Spell Cards from your hand during your opponent's turn."),
    [{ effect: "QP_ACT_IN_NTPHAND", to: { places: { own: ["HAND"] } }, cards: { archetypes: [0x17f] } }],
  );
  // A Trap's would be a condition on the effect, which a rule doesn't have
  assert.equal(
    read("effect", "You can activate {a#0xd4} Trap Cards from your hand during your opponent's turn."),
    undefined,
  );
  assert.deepEqual(applies("You can activate {a#0x89} Normal Trap Cards from your hand."), [
    {
      effect: "TRAP_ACT_IN_HAND",
      to: { places: { own: ["HAND"] } },
      cards: { archetypes: [0x89], exactTypes: ["TRAP"] },
    },
  ]);
});
