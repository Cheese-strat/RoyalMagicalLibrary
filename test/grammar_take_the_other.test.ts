// Task 044: "take/choose ..., <move N of them>, and [if you do,] <move the other>" (Spirit Charmers,
// Galaxy Defense Robot Orbital 7, S-Force Origin, Kewl Tune Remix), "with different names from each other,
// that are X, Y, and/or Z", two-group picks ("1 X and 1 Y from your Deck"), and "Tribute this card from your ...".
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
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
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

test("91530236 Spirit Charmers: take 2 cards with different names that are X, Y, and/or Z, add 1, and Set the other", () => {
  const spiritCharmers = card(91530236);
  assert.equal(spiritCharmers.name, "Spirit Charmers");
  const [activation] = spiritCharmers.effects ?? [];
  assert.equal(activation.kind, "ACTIVATE");
  assert.equal(activation.speed, 2);
  assert.deepEqual(activation.limit, { count: 1, per: "TURN", shared: "NAME", oath: true, counter: 0 });
  assert.deepEqual(effectCategories(spiritCharmers, activation), ["TOHAND", "SEARCH", "MSET"]);
  assert.equal(activation.cost?.length, 1);
  assert.equal(activation.cost![0].move, "DISCARD");

  assert.equal(activation.does?.length, 1);
  const [choose, toHand, setOther] = moves(activation);
  assert.deepEqual(choose, {
    move: "CHOOSE",
    reasons: ["EFFECT"],
    cards: { ref: "CHOSEN2" },
    pick: "CHOSEN",
    count: { min: 2, max: 2 },
    card: {
      anyOf: [
        { archetypes: [0xbf], types: ["MONSTER"] },
        { archetypes: [0x10c0], types: ["MONSTER"] },
        { archetypes: [0xc0], types: ["SPELL", "TRAP"] },
      ],
    },
    from: { own: ["DECK"] },
    pickRequires: [
      {
        compare: {
          value: { countOf: { different: { cards: { ref: "CHOSEN2" }, by: "NAME" } } },
          is: "EQUAL",
          to: { countOf: { cards: { ref: "CHOSEN2" } } },
        },
      },
    ],
  });
  assert.deepEqual(toHand, {
    move: "TO_HAND",
    reasons: ["EFFECT"],
    cards: { ref: "CHOSEN3" },
    pick: "CHOSEN",
    count: { min: 1, max: 1 },
    card: { among: [{ ref: "CHOSEN2" }] },
    from: { own: ["DECK"] },
  });
  assert.deepEqual(setOther, {
    move: "SET",
    reasons: ["EFFECT"],
    cards: { ref: "ALL1" },
    pick: "ALL",
    count: "ALL",
    card: { among: [{ ref: "CHOSEN2" }] },
    from: { own: ["DECK"] },
  });
});

test("91714772 Galaxy Defense Robot Orbital 7: Tribute from hand/field; take 1 Photon and 1 Galaxy, add 1, send the other, also lock", () => {
  const orbital = card(91714772);
  assert.equal(orbital.name, "Galaxy Defense Robot Orbital 7");
  const [search, revive] = orbital.effects ?? [];

  assert.equal(search.kind, "IGNITION");
  assert.deepEqual(search.from, ["HAND", "MZONE"]);
  assert.deepEqual(effectCategories(orbital, search), ["TOHAND", "TOGRAVE", "DECKDES", "SEARCH"]);
  assert.deepEqual(search.cost, [
    { move: "TRIBUTE", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", reasons: ["COST", "RELEASE"] },
  ]);

  assert.equal(search.does?.length, 2);
  const [choose, toHand, toGrave] = search.does![0].moves!;
  assert.deepEqual(choose, {
    move: "CHOOSE",
    reasons: ["EFFECT"],
    cards: { ref: "CHOSEN1" },
    pick: "CHOSEN",
    count: { min: 2, max: 2 },
    card: {
      anyOf: [
        { archetypes: [0x55], types: ["MONSTER"] },
        { archetypes: [0x7b], types: ["MONSTER"] },
      ],
    },
    from: { own: ["DECK"] },
    pickRequires: [
      { atLeast: 1, of: { among: { cards: { ref: "CHOSEN1" }, card: { archetypes: [0x55], types: ["MONSTER"] } } } },
      { atLeast: 1, of: { among: { cards: { ref: "CHOSEN1" }, card: { archetypes: [0x7b], types: ["MONSTER"] } } } },
    ],
  });
  assert.deepEqual(toHand, {
    move: "TO_HAND",
    reasons: ["EFFECT"],
    cards: { ref: "CHOSEN2" },
    pick: "CHOSEN",
    count: { min: 1, max: 1 },
    card: { among: [{ ref: "CHOSEN1" }] },
    from: { own: ["DECK"] },
  });
  assert.deepEqual(toGrave, {
    move: "TO_GRAVE",
    reasons: ["EFFECT"],
    cards: { ref: "ALL1" },
    pick: "ALL",
    count: "ALL",
    card: { among: [{ ref: "CHOSEN1" }] },
    from: { own: ["DECK"] },
  });

  const lock = search.does![1];
  assert.equal(lock.link, "AND");
  assert.deepEqual(lock.moves![0].effect?.applies, [
    { effect: "CANNOT_SPECIAL_SUMMON", to: { players: "OWN" }, cards: { none: [{ attributes: ["LIGHT"] }] } },
  ]);

  assert.equal(revive.kind, "TRIGGER");
  assert.equal(revive.event, "SPSUMMON_SUCCESS");
  assert.deepEqual(revive.from, ["GRAVE"]);
  assert.deepEqual(
    moves(revive).map((m) => m.move),
    ["SPECIAL_SUMMON", "GIVE_EFFECT"],
  );
});

test("99199231 S-Force Origin: take 2 cards except self, banish 1 of them, and send the other to the GY", () => {
  const [, gyEffect] = effects(99199231);
  assert.equal(gyEffect.kind, "TRIGGER");
  assert.deepEqual(effectCategories(card(99199231), gyEffect), ["REMOVE", "TOGRAVE", "DECKDES"]);
  const [choose, banish, toGrave] = moves(gyEffect);
  assert.equal(choose.move, "CHOOSE");
  assert.deepEqual(choose.count, { min: 2, max: 2 });
  assert.deepEqual(choose.card, { archetypes: [0x156], none: [{ names: [99199231] }] });
  assert.deepEqual(banish.move, "BANISH");
  assert.deepEqual(banish.card, { among: [{ ref: "CHOSEN1" }] });
  assert.deepEqual(toGrave.move, "TO_GRAVE");
  assert.deepEqual(toGrave.pick, "ALL");
  assert.deepEqual(toGrave.card, { among: [{ ref: "CHOSEN1" }] });
});

test("cardPhraseOrList requires 2+ card phrases and composes with 'or' and 'and/or'", () => {
  assert.equal(read("cardPhraseOrList", "FIRE monsters"), undefined);
  assert.deepEqual(read("cardPhraseOrList", "FIRE monsters or WATER monsters"), {
    anyOf: [
      { attributes: ["FIRE"], types: ["MONSTER"] },
      { attributes: ["WATER"], types: ["MONSTER"] },
    ],
  });
  assert.deepEqual(read("cardPhraseOrList", "FIRE monsters, WATER monsters, and/or Spell/Trap"), {
    anyOf: [
      { attributes: ["FIRE"], types: ["MONSTER"] },
      { attributes: ["WATER"], types: ["MONSTER"] },
      { types: ["SPELL", "TRAP"] },
    ],
  });
});
