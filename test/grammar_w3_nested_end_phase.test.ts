// Wave 3 Task 001: Nested References pronoun inheritance, delayed End Phase moves, and ACTIVATE_CARD in LEAVES_GRAVE.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { type Context, finishEffect, prune, Unresolved } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceNames } from "../src/builders/EnglishReader/parts.js";
import type { Draft } from "../src/builders/EnglishReader/phrases.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);
const MONSTER: Context = { kind: "MONSTER", pendulum: false };
const SPELL: Context = { kind: "SPELL", subType: "CONTINUOUS", pendulum: false };
/** Printed cards of those kinds, for the categories the writers declare (ocgcore's: a bridge encoding, so not in RML). */
const PRINTED_MONSTER = { printed: { kind: "MONSTER", frame: "EFFECT", attribute: "LIGHT", race: "WARRIOR" } } as const;
const PRINTED_SPELL = { printed: { kind: "SPELL", subType: "CONTINUOUS" } } as const;

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));

const effect = (text: string, context: Context = MONSTER): EffectSchema =>
  readingWith(library.rulings, () => {
    const reading = reader.read<Draft>("effect", text);
    assert.ok("value" in reading, `${text}: ${"reason" in reading ? reading.reason : ""}`);
    return untagged(prune(finishEffect(reading.value, context)));
  });

const card = (code: number) => konamiReader(library, code, "test");
const moves = (schema: EffectSchema): Move[][] => schema.does!.map((part) => part.moves!);

test('Alien Ammonite (652362) resolves "destroy it during the End Phase" to { ref: "TARGET" } without re-describing it', () => {
  const ammonite = card(652362);
  const [eff] = ammonite.effects!;
  assert.deepEqual(effectCategories(ammonite, eff), ["DESTROY", "SPECIAL_SUMMON", "GRAVE_SPSUMMON"]);
  const [summon, delayed] = moves(eff)[0];
  assert.deepEqual([summon.move, summon.cards, summon.pick, summon.from], [
    "SPECIAL_SUMMON",
    { ref: "TARGET" },
    "TARGETED",
    { own: ["GRAVE"] },
  ]);
  assert.equal(delayed.move, "PLAYER_EFFECT");
  assert.equal("cards" in delayed, false);
  assert.deepEqual(delayed.until, ["END_PHASE"]);
  assert.deepEqual(
    [delayed.effect?.kind, delayed.effect?.event, delayed.effect?.eventOf, delayed.effect?.limit?.count],
    ["AUTO", "PHASE_END", "ANY", 1],
  );
  // Inner DESTROY keeps only the reference, with no pick/count/card/from re-emission
  assert.deepEqual(delayed.effect?.does?.[0].moves, [
    { move: "DESTROY", reasons: ["EFFECT", "DESTROY"], cards: { ref: "TARGET" } },
  ]);
});

test('M-X-Saber Invoker (4423206) reads ", in Defense Position" and targets CHOSEN2 (after CHOSEN1 cost) at the End Phase', () => {
  const invoker = card(4423206);
  const [eff] = invoker.effects!;
  assert.deepEqual(eff.cost?.map((m) => [m.move, m.cards]), [["DETACH", { ref: "CHOSEN1" }]]);
  const [summon, delayed] = moves(eff)[0];
  assert.deepEqual([summon.move, summon.cards, summon.position], [
    "SPECIAL_SUMMON",
    { ref: "CHOSEN2" },
    ["FACEUP_DEFENSE"],
  ]);
  assert.equal(delayed.move, "PLAYER_EFFECT");
  assert.equal("cards" in delayed, false);
  assert.deepEqual(delayed.effect?.does?.[0].moves, [
    { move: "DESTROY", reasons: ["EFFECT", "DESTROY"], cards: { ref: "CHOSEN2" } },
  ]);
  // The writers declare what the nested End Phase effect does too (DESTROY), and DECKDES for the Special Summon from the
  // Deck (categories.ts)
  assert.deepEqual(effectCategories(invoker, eff), ["DESTROY", "DECKDES", "SPECIAL_SUMMON"]);

  // Optional leading comma on battle position modifiers also unblocks Attack/Defense Position searchers
  assert.deepEqual(card(5438492).effects![0].does![0].moves![0].position, ["FACEUP_ATTACK"]);
  assert.deepEqual(card(11908584).effects![1].does![0].moves![0].position, ["FACEUP_DEFENSE"]);
});

test('X-Saber Pellina (9978697) resolves "but destroy them during the End Phase" to CHOSEN1 without re-describing it', () => {
  const replaced = replaceNames(library, library.cardText(9978697));
  assert.ok("text" in replaced);
  const firstSentence = replaced.text.split(/(?<=\.)\s+/)[0];
  const eff = effect(firstSentence, MONSTER);
  const [summon, delayed] = moves(eff)[0];
  assert.deepEqual([summon.move, summon.cards, summon.count], [
    "SPECIAL_SUMMON",
    { ref: "CHOSEN1" },
    { min: 2, max: 2 },
  ]);
  assert.deepEqual(delayed.effect?.does?.[0].moves, [
    { move: "DESTROY", cards: { ref: "CHOSEN1" } },
  ]);
  assert.deepEqual(effectCategories(PRINTED_MONSTER, eff), ["DESTROY", "DECKDES", "SPECIAL_SUMMON"]);
});

test("delayed End Phase moves across banish, send to GY, return to hand, and shuffle into Deck read with inherited References", () => {
  // Emergency Teleport: "banish it during the End Phase of this turn"
  const [teleport] = card(67723438).effects!;
  assert.deepEqual(effectCategories(card(67723438), teleport), ["REMOVE", "DECKDES", "SPECIAL_SUMMON"]);
  assert.deepEqual(moves(teleport)[0][1].effect?.does?.[0].moves, [
    { move: "BANISH", reasons: ["EFFECT"], cards: { ref: "CHOSEN1" } },
  ]);

  // Gamma Summon: cost banishes CHOSEN1, resolution Special Summons CHOSEN2 and banishes CHOSEN2 during the End Phase
  const [gamma] = card(86319972).effects!;
  assert.deepEqual(gamma.cost![0].cards, { ref: "CHOSEN1" });
  assert.deepEqual(moves(gamma)[0][1].effect?.does?.[0].moves, [
    { move: "BANISH", reasons: ["EFFECT"], cards: { ref: "CHOSEN2" } },
  ]);

  // Dragonmaid Tidying (GY effect): ", but return it to the hand during the End Phase"
  const [, tidying] = card(57416183).effects!;
  assert.deepEqual(moves(tidying)[0][1].effect?.does?.[0].moves, [
    { move: "TO_HAND", reasons: ["EFFECT"], cards: { ref: "CHOSEN1" } },
  ]);

  // Madolchepalooza: ", but shuffle them into the Deck during the End Phase"
  const [palooza] = card(23681456).effects!;
  assert.deepEqual(moves(palooza)[0][1].effect?.does?.[0].moves, [
    { move: "TO_DECK", reasons: ["EFFECT"], cards: { ref: "CHOSEN1" }, deckPlace: ["DECKSHUFFLE"] },
  ]);

  // Fire Ant Ascator: ", also send it to the GY during the End Phase of this turn"
  const [ascator] = card(78275321).effects!;
  assert.deepEqual(moves(ascator)[1][0].effect?.does?.[0].moves, [
    { move: "TO_GRAVE", reasons: ["EFFECT"], cards: { ref: "TARGET" } },
  ]);

  // Swing of Memories: ", but destroy it during the End Phase of this turn"
  const [swing] = card(96765646).effects!;
  assert.deepEqual(moves(swing)[0][1].effect?.does?.[0].moves, [
    { move: "DESTROY", reasons: ["EFFECT", "DESTROY"], cards: { ref: "TARGET" } },
  ]);
});

test('nested References preserves outer picks, resolves THIS_CARD, avoids pick ID collisions, and supports ", but if you do ,"', () => {
  // Non-picked Special Summon ("this card") propagates THIS_CARD cleanly without setting cards on PLAYER_EFFECT
  const selfEndPhase = effect(
    "You can Special Summon this card from your hand, but destroy it during the End Phase of this turn.",
  );
  const [summonSelf, destroySelf] = moves(selfEndPhase)[0];
  assert.deepEqual(summonSelf.cards, { who: "THIS_CARD" });
  assert.equal("cards" in destroySelf, false);
  assert.deepEqual(destroySelf.effect?.does?.[0].moves, [
    { move: "DESTROY", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" },
  ]);

  // ", but if you do ," parses as AND_IF_YOU_DO and resolves outer pick in nested End Phase
  const butIfYouDo = effect(
    "You can Special Summon 1 Warrior monster from your Deck, but if you do, destroy it during the End Phase of this turn.",
  );
  assert.equal(butIfYouDo.does![1].link, "AND_IF_YOU_DO");
  assert.deepEqual(moves(butIfYouDo)[1][0].effect?.does?.[0].moves, [
    { move: "DESTROY", cards: { ref: "CHOSEN1" } },
  ]);

  // A nested End Phase effect that creates its own pick avoids colliding with outer CHOSEN1 and does not leak inner picks out
  const nestedNewPick = effect(
    "You can Special Summon 1 Warrior monster from your GY, then during the End Phase of this turn, add 1 Warrior monster from your Deck to your hand, also draw 1 card.",
  );
  assert.deepEqual(moves(nestedNewPick)[0][0].cards, { ref: "CHOSEN1" });
  assert.deepEqual(moves(nestedNewPick)[1][0].effect?.does?.[0].moves?.[0].cards, { ref: "CHOSEN2" });

  // Unresolved pronoun inside a delayed End Phase clause still throws Unresolved
  assert.throws(
    () => effect("You can draw 1 card, then destroy it during the End Phase of this turn."),
    Unresolved,
  );
});

test("ACTIVATE_CARD from GY declares the LEAVE_GRAVE category for Necrovalley parity", () => {
  // Matches Springans Booty's "activate 1 'Great Sand Sea - Gold Golgonda' directly from your Deck or GY"
  const fromDeckOrGy = effect("You can activate 1 {#60884672} directly from your Deck or GY.", SPELL);
  assert.deepEqual(effectCategories(PRINTED_SPELL, fromDeckOrGy), ["LEAVE_GRAVE"]);

  const fromGyOnly = effect("You can activate 1 {#60884672} from your GY.", SPELL);
  assert.deepEqual(effectCategories(PRINTED_SPELL, fromGyOnly), ["LEAVE_GRAVE"]);

  const fromDeckOnly = effect("You can activate 1 {#60884672} directly from your Deck.", SPELL);
  assert.deepEqual(effectCategories(PRINTED_SPELL, fromDeckOnly), []);
});

test("regressions: Nibiru, Mulcharmy Fuwalos, and Majespecter Cat - Nekomata remain unchanged", () => {
  const stripSource = (schema: object) => ({
    ...schema,
    source: undefined,
    ruled: undefined,
  });
  for (const code of [27204311, 42141493]) {
    const want = JSON.parse(readFileSync(new URL(`./expected/${code}.json`, import.meta.url), "utf8"));
    assert.deepEqual(stripSource(card(code)), stripSource(want));
  }

  const [nekomata] = card(5506791).effects!;
  assert.deepEqual(effectCategories(card(5506791), nekomata), ["TOHAND", "SEARCH"]);
  assert.deepEqual(moves(nekomata)[0][0].effect?.does?.[0].moves?.[0].cards, { ref: "CHOSEN1" });
});
