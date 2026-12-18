import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
import type { MoveDraft } from "../src/builders/EnglishReader/phrases.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

/** A card's effects as read. */
const effects = (code: number): EffectSchema[] =>
  konamiReader(library, code, "test").effects!;
/** The categories the writers declare for a card's effect (ocgcore's: a bridge encoding, so not in RML). */
const categories = (code: number, effect: EffectSchema): string[] =>
  effectCategories(konamiReader(library, code, "test"), effect);
/** The moves of an effect's resolution, part by part. */
const moves = (effect: EffectSchema): Move[][] =>
  effect.does!.map((part) => part.moves!);
/** What some words of a resolution do, read alone with the rulings that hold, before finish.ts resolves their pronouns. */
function read(words: string): MoveDraft[] {
  const reading = readingWith(library.rulings, () =>
    reader.read<MoveDraft[]>("moves", words),
  );
  assert.ok("value" in reading, `${words}: ${"reason" in reading ? reading.reason : ""}`);
  return reading.value;
}
/** Whether some words of a resolution read at all. */
const reads = (words: string) =>
  "value" in readingWith(library.rulings, () => reader.read<MoveDraft[]>("moves", words));
/** The stop of a card that doesn't read. */
function stopOf(code: number): TextStop {
  try {
    konamiReader(library, code, "test");
  } catch (error) {
    if (error instanceof TextStop) return error;
    throw error;
  }
  assert.fail(`${code} reads`);
}

const HALF_LP = { divide: [{ lifePoints: "OWN" }, 2], round: "DOWN" };

test('"pay half your LP" pays half its player\'s LP rounded down, as the half kept is rounded up (ruling: fractions-round-up)', () => {
  assert.deepEqual(read("pay half your LP"), [{ move: "PAY_LP", amount: HALF_LP, player: "OWN" }]);
  // A Hero Lives: "If you control no face-up monsters: Pay half your LP; Special Summon 1 Level 4 or lower "Elemental
  // HERO" monster from your Deck."
  const [effect] = effects(8949584);
  assert.deepEqual(effect.cost, [{ move: "PAY_LP", reasons: ["COST"], amount: HALF_LP, player: "OWN" }]);
  assert.deepEqual(categories(8949584, effect), ["DECKDES", "SPECIAL_SUMMON"]);
});

test('Kewl Tune Cue excavates 2 of the opponent\'s cards, banishes 1 of them, and places the other on the top or bottom of the Deck', () => {
  const effect = effects(16387555)[2];
  assert.equal(effect.event, "BE_MATERIAL");
  assert.deepEqual(moves(effect), [
    [
      {
        move: "REVEAL",
        reasons: ["EFFECT"],
        cards: { ref: "DECK_TOP1" },
        pick: "DECK_TOP",
        count: { min: 2, max: 2 },
        card: {},
        from: { opponent: ["DECK"] },
        player: "BOTH",
      },
      {
        move: "BANISH",
        reasons: ["EFFECT"],
        cards: { ref: "CHOSEN1" },
        pick: "CHOSEN",
        count: { min: 1, max: 1 },
        card: { among: [{ ref: "DECK_TOP1" }] },
        // Among the excavated cards, so from where they were (finish.ts fromAmong)
        from: { opponent: ["DECK"] },
      },
      {
        move: "TO_DECK",
        reasons: ["EFFECT"],
        cards: { ref: "ALL1" },
        pick: "ALL",
        count: "ALL",
        card: { among: [{ ref: "DECK_TOP1" }] },
        from: { own: ["DECK"], opponent: ["DECK"] },
        // Its player chooses which as it resolves
        deckPlace: ["DECKTOP", "DECKBOT"],
      },
    ],
  ]);
  // Cards already in the Deck are only put in another order: no TODECK, as its script has only REMOVE
  assert.deepEqual(categories(16387555, effect), ["REMOVE"]);
});

test('"on (either) the top or bottom of the Deck" is a choice of DECKTOP or DECKBOT, for "place" and "return" alike', () => {
  // Jar of Generosity: "Place 1 card from your hand on either the top or bottom of the Deck."
  const [effect] = effects(22454453);
  assert.deepEqual(moves(effect)[0][0].deckPlace, ["DECKTOP", "DECKBOT"]);
  assert.deepEqual(categories(22454453, effect), ["TODECK"]);
  assert.deepEqual(read("return it to either the top or bottom of the Deck"), [
    { move: "TO_DECK", cards: { ref: "?back-one" }, deckPlace: ["DECKTOP", "DECKBOT"] },
  ]);
});

test('Dinomist Stegosaur\'s "destroy those monsters" destroys both battling monsters, as "them" in a moment of a battle', () => {
  assert.deepEqual(read("destroy those monsters"), [{ move: "DESTROY", cards: { ref: "?back" } }]);
  // Its first effect is a replacement ("destroy this card instead"); the second is the battle's trigger
  const battled = effects(1580833).find((effect) => effect.event === "BATTLED")!;
  assert.deepEqual(moves(battled)[0][0], {
    ...moves(battled)[0][0],
    move: "DESTROY",
    cards: { cards: [{ who: "ATTACKER" }, { who: "ATTACK_TARGET" }] },
  });
});

test('"If you do, the first time that face-up monster ... would be destroyed ..., it is not destroyed" gives it INDESTRUCTABLE_COUNT, never given back', () => {
  // Tyrant Dino Fusion: "Fusion Summon 1 "Dinowrestler" monster ... . If you do, the first time ..."
  const [summon, protect] = effects(15543940)[0].does!;
  assert.equal(summon.moves![0].move, "FUSION_SUMMON");
  assert.equal(protect.link, "AND_IF_YOU_DO");
  const [move] = protect.moves!;
  assert.deepEqual([move.move, move.cards, move.until], [
    "GIVE_EFFECT",
    { ref: "CHOSEN1" },
    ["LEAVES_FIELD_OR_FLIPS"],
  ]);
  assert.deepEqual(move.effect?.applies, [
    {
      effect: "INDESTRUCTABLE_COUNT",
      to: "THIS_CARD",
      value: 1,
      requires: [{ reasons: ["BATTLE", "EFFECT"] }],
      noTurnReset: true,
    },
  ]);
});

test('"the first time that target would be destroyed ... this turn" lasts this turn, so needs no NO_TURN_RESET', () => {
  const [move] = read(
    "the first time that target would be destroyed by battle or card effect this turn, it is not destroyed",
  );
  assert.deepEqual([move.cards, move.until], [
    { ref: "?back-target" },
    ["LEAVES_FIELD_OR_FLIPS", "END_PHASE"],
  ]);
  assert.equal(move.effect?.applies?.[0].noTurnReset, undefined);
});

test('"activate 1 X directly from your Deck" is ACTIVATE_CARD, not a PLACE', () => {
  // Vampire Takeover's "Activate 1 "Vampire Kingdom" directly from your Deck", from the Deck or GY (Springans Booty)
  const [move] = read("activate 1 {#62188962} directly from your Deck or GY");
  assert.deepEqual([move.move, move.picked?.from, move.picked?.card], [
    "ACTIVATE_CARD",
    { own: ["DECK", "GRAVE"] },
    { names: [62188962] },
  ]);
  assert.deepEqual(read("activate 1 {#62188962} from your hand or Deck")[0].move, "ACTIVATE_CARD");
});

test('"during the End Phase of this turn" makes its moves once at that End Phase, as an effect on its player', () => {
  // Majespecter Cat - Nekomata: "You can add 1 "Majespecter" card from your Deck to your hand during the End Phase of
  // this turn."
  const effect = effects(5506791)[0];
  const [later] = moves(effect)[0];
  assert.deepEqual([later.move, later.player, later.until], ["PLAYER_EFFECT", "OWN", ["END_PHASE"]]);
  assert.deepEqual(
    [later.effect?.kind, later.effect?.event, later.effect?.limit?.count],
    ["AUTO", "PHASE_END", 1],
  );
  assert.equal(later.effect?.does?.[0].moves?.[0].move, "TO_HAND");
  // What it adds is a search of this effect's
  assert.deepEqual(categories(5506791, effect), ["TOHAND", "SEARCH"]);
  // Pronouns inside delayed End Phase clauses read cleanly and resolve against the outer effect in finish.ts
  const endPhaseClause = readingWith(library.rulings, () =>
    reader.read<{ moves?: MoveDraft[] }>("clause", "destroy it during the End Phase of this turn"),
  );
  assert.ok("value" in endPhaseClause);
  const expectedDelayed: MoveDraft = {
    move: "PLAYER_EFFECT",
    player: "OWN",
    effect: {
      kind: "AUTO",
      events: ["PHASE_END"],
      eventOf: "ANY",
      limit: { count: 1, per: "TURN", shared: "COPY", counter: 0, oath: false },
      does: [{ moves: [{ move: "DESTROY", cards: { ref: "?back-one" } }], optional: false }],
    },
    until: ["END_PHASE"],
  };
  assert.deepEqual(endPhaseClause.value.moves, [expectedDelayed]);
  assert.deepEqual(read("Special Summon it, but destroy it during the End Phase of this turn")[1], expectedDelayed);
});

test('"target X, then activate 1 of these effects" targets first, then chooses a mode ("Increase that target\'s Level by 1")', () => {
  // Star Changer
  const [effect] = effects(63485233);
  assert.deepEqual(effect.flags, ["CARD_TARGET"]);
  const [up, down] = moves(effect);
  assert.deepEqual(
    [up[0].cards, up[0].until, up[0].effect?.applies, down[0].effect?.applies],
    [
      { ref: "TARGET" },
      ["LEAVES_FIELD_OR_FLIPS"],
      [{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value: 1 }],
      [{ effect: "UPDATE_LEVEL", to: "THIS_CARD", value: -1 }],
    ],
  );
  assert.deepEqual(effect.modes, [
    { mode: 1, chosenOn: "ACTIVATION" },
    { mode: 2, chosenOn: "ACTIVATION" },
  ]);
});

test('"its" after a resolution\'s move of this card is this card, not a card its cost moved', () => {
  // Red-Eyes Black Meteor Dragon: "You can send 1 Level 5 or higher Normal Monster ... to the GY; Special Summon this card
  // from your hand, then increase its Level by 1"
  const level = effects(27657173)
    .flatMap(moves)
    .flat()
    .find((move) => move.move === "GIVE_EFFECT");
  assert.deepEqual(level?.cards, { who: "THIS_CARD" });
});
