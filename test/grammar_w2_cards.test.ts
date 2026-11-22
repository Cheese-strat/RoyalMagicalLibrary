import assert from "node:assert/strict";
import { test } from "node:test";
import type { CardFilter, Move } from "../src/lib/cardSchema.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import type { PickDraft } from "../src/builders/EnglishReader/phrases.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);
/** A phrase of one kind, which must read exactly one way, with the rulings a card is read with. */
const read = <T>(kind: string, text: string): T => {
  const reading = readingWith(library.rulings, () => reader.read<T>(kind, text));
  if (!("value" in reading)) assert.fail(`${kind} "${text}": ${reading.reason}`);
  return reading.value;
};
/** The first move of an effect's part. */
const move = (code: number, effect: number, part = 0): Move =>
  konamiReader(library, code, "test").effects![effect].does![part].moves![0];

test('"they control" and "in their X" are the opponent\'s places', () => {
  // Thunder Short: "Inflict 400 damage to your opponent for each monster they control."
  assert.deepEqual(move(20264508, 0).amount, {
    multiply: [400, { countOf: { matching: { count: 1, from: { opponent: ["MZONE"] }, card: {}, targetable: false } } }],
  });
  // Des Koala: "Inflict 400 damage to your opponent for each card in their hand."
  assert.deepEqual(move(69579761, 0).amount, {
    multiply: [400, { countOf: { matching: { count: 1, from: { opponent: ["HAND"] }, card: {}, targetable: false } } }],
  });
});

test('a side\'s field and its other places: "you control or in your GY", "your opponent controls or in their GY"', () => {
  // Adamancipator Crystal - Dragite: "target 1 WATER Synchro Monster you control or in your GY"
  const dragite = move(10286023, 1);
  assert.deepEqual(dragite.from, { own: ["MZONE", "GRAVE"] });
  assert.ok(dragite.card!.states?.includes("FACEUP"));
  // Kozmojo: "banish 1 card your opponent controls or in their GY"
  assert.deepEqual(move(90452877, 0, 1).from, { opponent: ["ONFIELD", "GRAVE"] });
  // Crystron Quariongandrax's "monsters your opponent controls and/or in their GY"
  assert.deepEqual(read<PickDraft>("pick", "1 monster your opponent controls and / or in their GY").from, {
    opponent: ["MZONE", "GRAVE"],
  });
});

test('"in either GY", and "on the field and in the GYs", are both players\' places', () => {
  // Monster Reborn: "Target 1 monster in either GY; Special Summon it."
  assert.deepEqual(move(83764718, 0).from, { own: ["GRAVE"], opponent: ["GRAVE"] });
  // Pharaonic Advent: "Gains 300 ATK for each Continuous Trap on the field and in the GYs."
  const advent = konamiReader(library, 23099524, "test").effects![0].applies![0].value as {
    computed: { per: { matching: { from: object; card: CardFilter } } };
  };
  assert.deepEqual(advent.computed.per.matching.from, { own: ["ONFIELD", "GRAVE"], opponent: ["ONFIELD", "GRAVE"] });
});

test("Spell & Trap Zones as places: both players', their, and face-up", () => {
  // D/D/D Dragonbane King Beowulf: "destroy all cards in the Spell & Trap Zones"
  assert.deepEqual(move(8463720, 1).from, { own: ["SZONE"], opponent: ["SZONE"] });
  // Baku the Beast Ninja: "1 "Ninja" or "Ninjitsu Art" card from your GY or face-up Spell & Trap Zone"
  const baku = move(94670654, 1);
  assert.deepEqual(baku.from, { own: ["GRAVE", "SZONE"] });
  assert.ok(baku.card!.states?.includes("FACEUP"));
  for (const words of ["either player's Spell & Trap Zone", "any Spell & Trap Zone"])
    assert.deepEqual(read<PickDraft>("pick", `1 face-up Monster Card in ${words}`).from, {
      own: ["SZONE"],
      opponent: ["SZONE"],
    });
  assert.deepEqual(read<PickDraft>("pick", "1 card in their Spell & Trap Zones").from, { opponent: ["SZONE"] });
});

test('ATK compared with a number worked out as the effect resolves: "with ATK less than or equal to that monster"', () => {
  // Officiator of Doom Samuel: "Special Summon it, then you can negate the effects of 1 monster your opponent controls
  // with ATK less than or equal to that monster": the monster it Special Summoned, its target
  assert.deepEqual(move(76213610, 0, 1).card!.numbers, { ATTACK: { max: { number: "ATTACK", of: { ref: "TARGET" } } } });
  // Evil HERO Malicious Bane's "... with ATK less than or equal to this card's"
  assert.deepEqual(read<{ card: CardFilter }>("cardPhrase", "monsters with ATK less than or equal to this card's").card.numbers, {
    ATTACK: { max: { number: "ATTACK", of: { who: "THIS_CARD" } } },
  });
  // Said in full, after "with" or "whose ... is"
  for (const words of ["with ATK less than or equal to", "whose ATK is less than or equal to"])
    assert.deepEqual(read<{ card: CardFilter }>("cardPhrase", `monster ${words} this card's original ATK`).card.numbers, {
      ATTACK: { max: { number: "BASE_ATTACK", of: { who: "THIS_CARD" } } },
    });
  // The printed numbers read as before
  assert.deepEqual(read<{ card: CardFilter }>("cardPhrase", "monster with 1500 or less original DEF").card.numbers, {
    BASE_DEFENSE: { max: 1500 },
  });
});

test('where a placed card goes in a Spell & Trap Zone, and what it is there: "as a Continuous Spell"', () => {
  const place = (words: string) => read<object>("szoneAsCardMod", words);
  const continuous = (card: "SPELL" | "TRAP") => ({
    position: ["FACEUP"],
    zones: ["SZONE"],
    becomes: `TYPE_${card}+TYPE_CONTINUOUS`,
  });
  // The Weather Painters', Blackwing - Shamal the Sandstorm's
  assert.deepEqual(place("face-up in your Spell & Trap Zone"), { position: ["FACEUP"], zones: ["SZONE"] });
  // The Crystal Beasts', Snake-Eyes Poplar's, Poplar of the White Forest's
  assert.deepEqual(place("face-up in your Spell & Trap Zone as a Continuous Spell"), continuous("SPELL"));
  assert.deepEqual(place("face-up in its owner's Spell & Trap Zone as a Continuous Spell"), continuous("SPELL"));
  assert.deepEqual(place("face-up in their owners' Spell & Trap Zones as Continuous Spells"), continuous("SPELL"));
  // The Centur-Ions', Angelechy Problem's
  assert.deepEqual(place("in your Spell & Trap Zone as a face-up Continuous Trap"), continuous("TRAP"));
  assert.deepEqual(place("to your Spell & Trap Zone as a face-up Continuous Spell"), continuous("SPELL"));
  // Without "face-up" it is no placement: the Artifacts' "Set this card from your hand to your Spell & Trap Zone as a Spell"
  for (const words of ["to your Spell & Trap Zone as a Spell", "in your Spell & Trap Zone"])
    assert.ok(!("value" in reader.read("szoneAsCardMod", words)), words);
  // As a move: placed there, then that type while it stays (Centur-Ion Emeth VI's "place it in your Spell & Trap Zone
  // as a face-up Continuous Trap")
  const [placed, becomes] = konamiReader(library, 78888899, "test").effects![0].does![0].moves!;
  assert.deepEqual([placed.move, placed.position, placed.zones], ["PLACE", ["FACEUP"], ["SZONE"]]);
  assert.deepEqual([becomes.move, becomes.until, becomes.effect?.applies], [
    "GIVE_EFFECT",
    ["LEAVES_FIELD"],
    [{ effect: "CHANGE_TYPE", to: "THIS_CARD", value: "TYPE_TRAP+TYPE_CONTINUOUS" }],
  ]);
});
