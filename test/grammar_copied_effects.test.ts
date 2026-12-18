// Copied effects (Applied COPY_EFFECTS, ruling copied-effects-are-the-printed-ones): a card's name and its effects copied
// from another card's, in place of the effect that copies ("replace this effect with that monster's original effects":
// Phantom of Chaos and its kin), or as well as its own ("this card gains that monster's effects": Raidraptor - Rising
// Rebellion Falcon, Emperor Charles the Great). Majestic Star Dragon's "activate 1 of its effects as this card's effect"
// is pre-Series-10 text and stays stopped (grammar_survey_synchron.test.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { MoveDraft } from "../src/builders/EnglishReader/phrases.js";
import type { Applied, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value, (key, val) => (key === "$ruled" ? undefined : val)));
const card = (code: number) => untagged(konamiReader(library, code, "test"));
/** The GIVE_EFFECT moves of a card's effects that copy a name or effects, with the effect each is in. */
const copies = (code: number): { effect: EffectSchema; move: Move }[] =>
  card(code).effects!.flatMap((effect: EffectSchema) =>
    (effect.does ?? [])
      .flatMap((part) => part.moves ?? [])
      .filter((move) => move.move === "GIVE_EFFECT" && move.effect?.applies?.some(({ effect }) => effect === "COPY_EFFECTS"))
      .map((move) => ({ effect, move })),
  );
/** What some words of a resolution do, read alone with the rulings that hold, before finish.ts resolves their pronouns. */
function read(words: string): MoveDraft[] | undefined {
  const reading = readingWith(library.rulings, () => reader.read<MoveDraft[]>("moves", words));
  return "value" in reading ? reading.value : undefined;
}

const copied = (ref: string, replacing: boolean): Applied => ({
  effect: "COPY_EFFECTS",
  to: "THIS_CARD",
  value: { fixed: { code: { ref }, original: true } },
  ...(replacing ? { replacing: true } : {}),
});
const namedAs = (ref: string, original: boolean): Applied => ({
  effect: "CHANGE_CODE",
  to: "THIS_CARD",
  value: { fixed: { code: { ref }, ...(original ? { original: true } : {}) } },
});

test("the PSCT cards that only stopped at their copy read", () => {
  for (const code of [
    30312361, // Phantom of Chaos
    39512984, // Gem-Knight Master Diamond
    43237273, // Neo-Spacian Dark Panther
    58446973, // Infernoid Decatron
    84565800, // Legendary Knight Hermos
    95453143, // Hundred Eyes Dragon
  ])
    assert.doesNotThrow(() => card(code), String(code));
});

test("Phantom of Chaos (30312361): its name, original ATK and effects become the banished target's until the End Phase, in place of this effect", () => {
  const [{ move }] = copies(30312361);
  assert.deepEqual(move.cards, { who: "THIS_CARD" });
  assert.deepEqual(move.until, ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"]);
  assert.deepEqual(move.effect!.applies, [
    namedAs("TARGET", false),
    { effect: "SET_BASE_ATTACK", to: "THIS_CARD", value: { fixed: { number: "BASE_ATTACK", of: { ref: "TARGET" } } } },
    copied("TARGET", true),
  ]);
});

test("Gem-Knight Master Diamond (39512984) and Hundred Eyes Dragon (95453143): the monster banished as the cost is the one copied", () => {
  for (const code of [39512984, 95453143]) {
    const [{ effect, move }] = copies(code);
    assert.equal(effect.cost![0].move, "BANISH", String(code));
    assert.deepEqual(move.effect!.applies, [namedAs("CHOSEN1", true), copied("CHOSEN1", true)], String(code));
  }
});

test('Neo-Spacian Dark Panther (43237273): "(if any)" says no more than the copy', () => {
  const [{ move }] = copies(43237273);
  assert.deepEqual(move.effect!.applies, [namedAs("TARGET", true), copied("TARGET", true)]);
});

test("Infernoid Decatron (58446973): with no duration the copy lasts while it stays face-up, in each twin, after its Level increase", () => {
  const found = copies(58446973);
  assert.deepEqual(
    found.map(({ effect }) => effect.event),
    ["SUMMON_SUCCESS", "SPSUMMON_SUCCESS"],
  );
  for (const { effect, move } of found) {
    assert.equal(effect.does![1].moves![0].move, "GIVE_EFFECT");
    assert.deepEqual(move.until, ["LEAVES_FIELD_OR_FLIPS"]);
    assert.deepEqual(move.effect!.applies, [namedAs("CHOSEN1", true), copied("CHOSEN1", true)]);
  }
});

test('Legendary Knight Hermos (84565800): "until the End Phase of your next turn" is OWN_NEXT_TURN_END', () => {
  const [{ move }] = copies(84565800);
  assert.deepEqual(move.until, ["LEAVES_FIELD_OR_FLIPS", "OWN_NEXT_TURN_END"]);
});

test("the gain shape: another card's effects as well as its own, its printed ones whether the words say original or not", () => {
  // Raidraptor - Rising Rebellion Falcon
  assert.deepEqual(read("this card gains that monster's effects until the End Phase"), [
    {
      move: "GIVE_EFFECT",
      cards: { who: "THIS_CARD" },
      effect: { kind: "CONTINUOUS", applies: [copied("?back-monster", false)] },
      until: ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"],
    },
  ]);
  // Emperor Charles the Great
  assert.deepEqual(
    read("this card's name becomes that target's original name , and it gains that target's original effects"),
    [
      {
        move: "GIVE_EFFECT",
        cards: { who: "THIS_CARD" },
        effect: { kind: "CONTINUOUS", applies: [namedAs("?back-target", true), copied("?back-target", false)] },
        until: ["LEAVES_FIELD_OR_FLIPS"],
      },
    ],
  );
});

test('only an effect of this card replaces "this effect"', () => {
  assert.equal(
    read("until the End Phase , its name becomes that monster's original name , and replace this effect with that monster's original effects"),
    undefined,
  );
});
