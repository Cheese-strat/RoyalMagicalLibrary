/** Task 6 of GRAMMAR_TASK.md: unnegatable riders, the Gemini reminder, "If it would be destroyed" after an equip, and Fusion substitutes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
import type { Sentence } from "../src/builders/EnglishReader/phrases.js";
import { GEMINI_STATUS, type TextSentence } from "../src/builders/EnglishReader/grammar/text.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith, textAlone } from "../src/lib/ruled.js";
import { loadRulings, Rulings } from "../src/lib/rulings.js";

const library = await openLibrary();
const grammar = new Reader(GRAMMAR);
const read = (code: number, rulings = library.rulings) => konamiReader(library, code, "test", [], rulings);
/** A text's sentences, read alone (names written as the names stage writes them: {#code}, {a#0xsetcode}). */
const sentences = (text: string): TextSentence[] => {
  const reading = readingWith(library.rulings, () => grammar.read<Sentence[]>("text", text));
  assert.ok("value" in reading, `doesn't read: ${JSON.stringify(reading)}`);
  return reading.value;
};
const EQUIPPED = { among: [{ who: "EQUIPPED_MONSTER" }] };

// ---- "This effect cannot be negated." ----

test('"This effect cannot be negated." after a Pendulum lock: the lock applies even while negated (CANNOT_DISABLE)', () => {
  // Qliphort Scout: "You cannot Special Summon monsters, except "Qli" monsters. This effect cannot be negated."
  const [lock, search] = read(65518099).effects!;
  assert.equal(lock.kind, "CONTINUOUS");
  assert.deepEqual(lock.from, ["PZONE"]);
  assert.deepEqual(lock.flags, ["CANNOT_DISABLE"]);
  // Only the effect before it
  assert.equal(search.flags, undefined);
  // Shaddoll Zefracore's Pendulum Summon lock
  assert.deepEqual(read(95401059).effects![0].flags, ["CANNOT_DISABLE"]);
});

test('"(this effect cannot be negated)" inside a continuous effect\'s sentence is that effect\'s own', () => {
  // Couplet the Melodious Songstress, Shade the Obscure, Tensei Ryu-Ge Anva
  const [lock] = sentences("You cannot Pendulum Summon , except LIGHT monsters ( this effect cannot be negated ) .");
  assert.equal(lock.cannotBeNegated, true);
  assert.equal(lock.effects![0].kind, "CONTINUOUS");
  // Alone, it is about the effect before it: a sentence of its own, with no effect
  const [, rider] = sentences(
    "You cannot Pendulum Summon , except LIGHT monsters . This effect cannot be negated .",
  );
  assert.deepEqual(rider, { cannotBeNegated: true });
});

// ---- the Gemini reminder ----

const GIGAPLANT_GAINED =
  "● Once per turn : You can Special Summon 1 Insect or Plant monster from your hand or GY .";

test("a Gemini reminder: the effects after it, each bullet's sentences, need the card to be an Effect Monster by its Normal Summon", () => {
  const [treated, reminder, gained] = sentences(
    `This card is treated as a Normal Monster while in the hand or GY . While this card is a Normal Monster on the field , you can Normal Summon it to have it become an Effect Monster with this effect . ${GIGAPLANT_GAINED}`,
  );
  assert.equal(treated.effects!.length, 1);
  assert.deepEqual(reminder, { geminiReminder: true });
  assert.deepEqual(gained.effects![0].requires, [GEMINI_STATUS]);
  // "these effects", and the older "While this card is face-up on the field": a bullet of more than one sentence, its
  // limitation kept as it is
  const read = sentences(
    "This card is treated as a Normal Monster while in the hand or GY . While this card is face-up on the field , you can Normal Summon it to have it become an Effect Monster with these effects . ● You can draw 1 card . You can only use this effect of {#53257892} once per turn . ● You can draw 1 card .",
  );
  assert.equal(read.length, 5);
  assert.deepEqual(read[2].effects![0].requires, [GEMINI_STATUS]);
  assert.equal(read[3].limitation?.of, "PREVIOUS");
  assert.deepEqual(read[4].effects![0].requires, [GEMINI_STATUS]);
});

test("a Gemini monster stops being treated as a Normal Monster once it is an Effect Monster (DualNormalCondition)", (t) => {
  // Gigaplant: its first sentence reads with "face-up on the field or in the GY" (Task 7's selfPlaces)
  let card;
  try {
    card = read(53257892);
  } catch (error) {
    if (!(error instanceof TextStop)) throw error;
    t.skip("its first sentence doesn't read yet");
    return;
  }
  const [treated, gained] = card.effects!;
  assert.deepEqual(treated.requires?.at(-1), { not: GEMINI_STATUS });
  assert.deepEqual(gained.requires?.[0], GEMINI_STATUS);
});

// ---- "If it would be destroyed" after an equip ----

test('"If it would be destroyed, destroy this card instead." after a sentence about the equipped monster replaces its destruction', () => {
  // Legendary Ebon Steed: "Equip only to a "Noble Knight" monster. It gains 200 ATK and DEF. If it would be destroyed, ..."
  const steed = read(12324546).effects!.at(-1)!;
  assert.deepEqual(
    { kind: steed.kind, event: steed.event, eventOf: steed.eventOf, from: steed.from, replaces: steed.replaces },
    { kind: "AUTO", event: "DESTROY_REPLACE", eventOf: "ANY", from: ["SZONE"], replaces: { card: EQUIPPED, count: "ALL" } },
  );
  // Without "you can" it always replaces (Legendary Ebon Steed's FAQ; its script's EFFECT_DESTROY_SUBSTITUTE)
  assert.equal(steed.does![0].optional, false);
  // Fighting Spirit: after "The equipped monster gains 300 ATK ...", by battle, and a choice
  const spirit = read(6178850).effects!.at(-1)!;
  assert.deepEqual(spirit.replaces, { card: { ...EQUIPPED, reasons: ["BATTLE"] }, count: "ALL" });
  assert.equal(spirit.does![0].optional, true);
});

test('"It" after a sentence about "it" is still the equipped monster', () => {
  // Danger! Feets of Strength!: "Equip only to ... It gains 800 ATK/DEF. It cannot be destroyed by card effects. It can ..."
  const effects = read(83928661).effects!;
  for (const effect of effects.slice(2))
    for (const applied of effect.applies!) assert.equal(applied.to, "EQUIPPED_MONSTER");
  assert.equal(effects.length, 5);
});

test('"If it would be destroyed" reads as its cause alone: its card is known once the sentences are put together', () => {
  // konamiReader stops it after a sentence that isn't about a monster this card equips or targets (itAfter)
  const [, replaced] = sentences("Draw 1 card . If it would be destroyed , destroy this card instead .");
  assert.deepEqual(replaced.itReplaced!.replaces, { card: {}, count: "ALL" });
});

// ---- Fusion substitutes ----

test("named Fusion materials allow a Fusion Substitute (named-fusion-materials-allow-substitutes), tagged as the ruling's", () => {
  // Fusionist: "Petit Angel" + "Mystical Sheep #2"
  const fusionist = read(1641882);
  assert.equal(fusionist.summons![0].substitutes, true);
  assert.deepEqual(
    fusionist.ruled?.find((tag) => tag.path === "summons/0/substitutes")?.rulings,
    ["named-fusion-materials-allow-substitutes"],
  );
  assert.equal(textAlone(fusionist).summons![0].substitutes, undefined);
  // A name and a filter (Invoked Magellanica: "Aleister the Invoker" + 1 EARTH monster)
  assert.equal(read(48791583).summons![0].substitutes, true);
  // No name: nothing to substitute (Elemental HERO Nova Master: 1 "HERO" monster + 1 FIRE monster)
  assert.equal(read(1945387).summons![0].substitutes, undefined);
  // The text says no (Cyber End Dragon: "A Fusion Summon of this card can only be done with the above Fusion Materials.")
  assert.equal(read(1546123).summons![0].substitutes, false);
  // Without the ruling, nothing
  const waiting = new Rulings(
    loadRulings().map((r) =>
      r.id === "named-fusion-materials-allow-substitutes" ? { ...r, status: "WAITING" as const } : r,
    ),
    "TCG",
  );
  assert.equal(read(1641882, waiting).summons![0].substitutes, undefined);
});

test('"Must first be Fusion Summoned with the above Fusion Materials" allows no substitute (Q&A 14263)', () => {
  // Gem-Knight Topaz; its script's AddFusionProcCodeFun has sub=false
  const topaz = read(49597193);
  assert.equal(topaz.summons![0].substitutes, false);
  assert.equal(topaz.rules.mustBeProperlySummoned, true);
  // "Must be Fusion Summoned with ...": only by Fusion Summon, as "Must be Fusion Summoned." alone
  const [must] = sentences("Must be Fusion Summoned with the above Fusion Materials .");
  assert.equal(must.substitutes, false);
  assert.equal(must.effects!.length, 1);
});
