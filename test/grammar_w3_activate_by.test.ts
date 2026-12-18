// Task 007: what activating a card does besides paying, said as how it is activated: "Activate this card by declaring
// ...", "by choosing ...", "by placing N counters on it" (a DECLARE or ADD_COUNTER the activation makes, ON_ACTIVATION, as
// Konami's FAQ has it), and what the card's other sentences say of the declared value ("that Type", "that Attribute",
// "that zone", "depending on the choice").
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceCounters, TextStop } from "../src/builders/EnglishReader/parts.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { CardSchema, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
/** A phrase as a card's text would have it after the names stage, as the card of this code. */
const read = <T>(kind: string, text: string, code = 0): T | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<T>(kind, replaceCounters(library, code, text));
    return "value" in r ? untagged(r.value) : undefined;
  });
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];
/** Where reading the card stops: the stage, and the words it stopped at. */
function stop(code: number): { stage: string; reason: string; at: string } {
  try {
    konamiReader(library, code, "test");
  } catch (error) {
    if (!(error instanceof TextStop)) throw error;
    const part = error.parts[error.part];
    return { stage: error.stage, reason: error.reason, at: (part.replaced ?? part.text).slice(error.at) };
  }
  assert.fail(`card ${code} reads`);
}

test("what is declared or chosen as a card is activated: a DECLARE its activation makes", () => {
  const declare = (words: string) => read<{ declare: unknown }>("activationMove", words);
  assert.deepEqual(declare("declaring 1 Monster Type"), { move: "DECLARE", declare: ["RACE"] });
  assert.deepEqual(declare("declaring 1 Attribute"), { move: "DECLARE", declare: ["ATTRIBUTE"] });
  assert.deepEqual(declare("declaring 1 card name"), { move: "DECLARE", declare: ["CODE"] });
  // Quantum Cat and Swamp Mirrorer: their Special Summon as a Trap Monster is Task 006's
  assert.deepEqual(declare("declaring 1 Monster Type and 1 Attribute"), {
    move: "DECLARE",
    declare: ["RACE", "ATTRIBUTE"],
  });
  assert.deepEqual(declare("choosing 1 unused Monster Zone"), { move: "DECLARE", declare: ["UNUSED_MZONE"] });
  assert.deepEqual(declare("choosing ATK or DEF"), {
    move: "DECLARE",
    declare: [{ oneOf: ["ATTACK", "DEFENSE"] }],
  });
  // The sentence alone is the card's activation, and makes it on activation: nothing it costs
  assert.deepEqual(read("effect", "Activate this card by declaring 1 card name ."), {
    kind: "ACTIVATE",
    onActivation: [{ move: "DECLARE", declare: ["CODE"] }],
  });
});

test("counters placed as the card is activated, which its FAQ says is no effect: ON_ACTIVATION, not a cost or what it does", () => {
  const radiation = library.named("Ursarctic Radiation").cards[0];
  assert.deepEqual(read("effect", "Activate this card by placing 7 counters on it .", radiation), {
    kind: "ACTIVATE",
    onActivation: [{ move: "ADD_COUNTER", cards: { who: "THIS_CARD" }, amount: 7, counter: "0x60" }],
  });
  // Pitch-Black Power Stone (34029630)
  assert.deepEqual(read("effect", "Activate this card by placing 3 Spell Counters on it ."), {
    kind: "ACTIVATE",
    onActivation: [{ move: "ADD_COUNTER", cards: { who: "THIS_CARD" }, amount: 3, counter: "0x1" }],
  });
  // Summer Schoolwork Successful! (77751766) stops at the sentences stage ("Schoolwork" is no archetype), so only its sentence
  assert.deepEqual(read("effect", "Activate this card by placing 5 Schoolwork Counters on it ."), {
    kind: "ACTIVATE",
    onActivation: [{ move: "ADD_COUNTER", cards: { who: "THIS_CARD" }, amount: 5, counter: "0x6d" }],
  });
  assert.equal(stop(77751766).stage, "sentences");
});

test("DNA Surgery: a Type declared as it is activated, which every face-up monster becomes", () => {
  const [activation, rule] = effects(74701381);
  assert.equal(activation.kind, "ACTIVATE");
  assert.deepEqual(activation.onActivation, [{ move: "DECLARE", reasons: ["EFFECT"], declare: ["RACE"] }]);
  assert.equal(activation.does, undefined);
  assert.equal(rule.kind, "CONTINUOUS");
  assert.deepEqual(rule.from, ["SZONE"]);
  assert.deepEqual(rule.applies, [
    {
      effect: "CHANGE_RACE",
      to: { places: { own: ["MZONE"], opponent: ["MZONE"] } },
      cards: { states: ["FACEUP"] },
      value: { value: { declared: "RACE" } },
    },
  ]);
});

test("The Regulation of Tribe: monsters of the declared Type cannot declare attacks; its maintenance cost isn't read", () => {
  assert.deepEqual(read("rule", "Monsters of that Type cannot declare attacks"), [
    {
      effect: "CANNOT_ATTACK_ANNOUNCE",
      to: { places: { own: ["MZONE"], opponent: ["MZONE"] } },
      cards: { races: ["DECLARED"], states: ["FACEUP"] },
    },
  ]);
  // "Once per turn, during your Standby Phase, Tribute 1 monster or destroy this card.": a cost to keep it, which the FAQ
  // says is no effect
  assert.match(stop(296499).at, /^Tribute 1 monster or destroy this card/);
});

test("7 Completed: ATK or DEF chosen as the Equip Spell is activated, by the activation the rules give it", () => {
  const seven = card(86198326);
  const [activation, limit, gains] = seven.effects!;
  assert.equal(activation.kind, "ACTIVATE");
  assert.ok(activation.targets);
  assert.deepEqual(activation.onActivation, [{ move: "DECLARE", reasons: ["EFFECT"], declare: [{ oneOf: ["ATTACK", "DEFENSE"] }] }]);
  // Without the ruling that gives an Equip Spell its activation, what its words say of the activation is left
  assert.deepEqual(seven.ruled, [
    {
      path: "effects/0",
      rulings: ["equip-spells-are-activated-on-a-monster"],
      without: { onActivation: [{ move: "DECLARE", reasons: ["EFFECT"], declare: [{ oneOf: ["ATTACK", "DEFENSE"] }] }] },
    },
  ]);
  assert.deepEqual(limit.applies, [{ effect: "EQUIP_LIMIT", to: "THIS_CARD", value: { races: ["MACHINE"] } }]);
  assert.equal(gains.kind, "CONTINUOUS");
  assert.deepEqual(gains.applies, [
    { effect: "UPDATE_ATTACK", to: "EQUIPPED_MONSTER", value: 700, requires: [{ declared: "ATTACK" }] },
    { effect: "UPDATE_DEFENSE", to: "EQUIPPED_MONSTER", value: 700, requires: [{ declared: "DEFENSE" }] },
  ]);
  // One activation, not a second one for its words
  assert.equal(seven.effects!.filter((e) => e.kind === "ACTIVATE").length, 1);
});

test("Nephe Shaddoll Fusion: an Attribute declared, which the equipped monster becomes; its Fusion includes that monster", () => {
  const nephe = card(60226558);
  const [activation, , becomes, fusion] = nephe.effects!;
  // Its FAQ: not the target's own Attribute, which its text doesn't say (a card ruling)
  assert.deepEqual(activation.onActivation, [
    {
      move: "DECLARE",
      reasons: ["EFFECT"],
      declare: ["ATTRIBUTE"],
      requires: [{ not: { is: { cards: { ref: "TARGET" }, filter: { attributes: ["DECLARED"] } } } }],
    },
  ]);
  assert.deepEqual(
    nephe.ruled!.find((r) => r.path === "effects/0/onActivation/0/requires")!.rulings,
    ["a-type-or-attribute-declared-to-change-one-monster-isnt-its-own"],
  );
  assert.deepEqual(becomes.applies, [
    { effect: "CHANGE_ATTRIBUTE", to: "EQUIPPED_MONSTER", value: { value: { declared: "ATTRIBUTE" } } },
  ]);
  assert.equal(fusion.kind, "IGNITION");
  const summon = fusion.does![0].moves![0];
  assert.equal(summon.move, "FUSION_SUMMON");
  assert.deepEqual(summon.requires, [
    { contains: { group: { who: "SUMMON_MATERIALS", of: { ref: "CHOSEN1" } }, card: { who: "EQUIPPED_MONSTER" } } },
  ]);
});

test("Boompoline!!: an unused Monster Zone chosen; an Effect Monster Special Summoned there returns, with this card", () => {
  const [activation, trigger] = effects(14839621);
  assert.deepEqual(activation.onActivation, [{ move: "DECLARE", reasons: ["EFFECT"], declare: ["UNUSED_MZONE"] }]);
  // Its FAQ: a mandatory trigger from the Spell & Trap Zone, which doesn't target
  assert.equal(trigger.kind, "TRIGGER");
  assert.ok(trigger.mandatory);
  assert.equal(trigger.event, "SPSUMMON_SUCCESS");
  assert.equal(trigger.targets, false);
  assert.deepEqual(trigger.requires, [
    { eventCards: { count: 1, card: { types: ["EFFECT"], states: ["IN_DECLARED_ZONE"] } } },
  ]);
  // Neither returns unless that monster is still in that zone (its FAQ)
  const inZone = {
    all: { from: { own: ["MZONE"], opponent: ["MZONE"] }, card: { states: ["IN_DECLARED_ZONE"] } },
  };
  assert.deepEqual(trigger.does![0].moves, [
    { move: "TO_HAND", reasons: ["EFFECT"], cards: { cards: [inZone, { who: "THIS_CARD" }] }, requires: [{ exists: inZone }] },
  ]);
});

test("cards whose other sentences aren't read yet: their activation reads, and they stop after it", () => {
  // Dirge of the Lost Dragon: "Each time the declared card, or its effect, is activated, ..."
  assert.match(stop(40971261).at, /^declared card, or its effect/);
  // Ursarctic Radiation (32692693) and Pitch-Black Power Stone (34029630, since Task 045's "that you can place a Spell
  // Counter on") now read completely
  assert.ok((untagged(konamiReader(library, 32692693, "test")).effects?.length ?? 0) > 0);
  assert.ok((untagged(konamiReader(library, 34029630, "test")).effects?.length ?? 0) > 0);
});

test("Quantum Cat, Swamp Mirrorer: Special Summoned as a monster of the Type and Attribute their activation declared", () => {
  for (const code of [87772572, 50277973]) {
    const warnings: { reason: string }[] = [];
    const [activation, ...rest] = untagged(konamiReader(library, code, "test", warnings)).effects!;
    assert.equal(rest.length, 0);
    assert.equal(activation.kind, "ACTIVATE");
    assert.deepEqual(activation.onActivation, [{ move: "DECLARE", reasons: ["EFFECT"], declare: ["RACE", "ATTRIBUTE"] }]);
    assert.deepEqual(activation.does![0].moves, [
      {
        move: "SPECIAL_SUMMON",
        reasons: ["EFFECT"],
        cards: { who: "THIS_CARD" },
        pick: "THIS_CARD",
        monster: { types: ["MONSTER", "NORMAL", "TRAP"], races: ["DECLARED"], attributes: ["DECLARED"] },
        summonType: ["SELF"],
      },
    ]);
    // Their database rows have no Type or Attribute (0): the declared ones are no difference from the printed stats
    assert.deepEqual(warnings, []);
  }
});

test("Shattered Axe: Standby Phase -500 ATK lasts while targeted, and does not start a Chain (ruling)", () => {
  const card = konamiReader(library, 12117532, "test");
  assert.equal(card.effects!.length, 3);
  const standby = card.effects![1];
  assert.equal(standby.kind, "AUTO");
  assert.equal(standby.mandatory, false);
  assert.equal(standby.speed, undefined);
  assert.deepEqual(effectCategories(card, standby), []);
  assert.equal(standby.event, "PHASE_STANDBY");
  assert.deepEqual(standby.from, ["SZONE"]);
  assert.deepEqual(standby.requires, [{ turn: "OWN" }]);
  assert.deepEqual(standby.does![0].moves, [
    {
      move: "GIVE_EFFECT",
      reasons: ["EFFECT"],
      cards: { who: "CARD_IT_TARGETS" },
      until: ["WHILE_TARGETING"],
      effect: {
        kind: "CONTINUOUS",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        targets: false,
        offered: { own: [], opponent: [] },
        applies: [{ effect: "UPDATE_ATTACK", to: "THIS_CARD", value: -500 }],
      },
    },
  ]);
  const byPath = new Map((card.ruled ?? []).map((entry) => [entry.path, entry.rulings]));
  assert.deepEqual(byPath.get("effects/1/kind"), ["shattered-axe-loses-atk-without-a-chain"]);
  assert.deepEqual(byPath.get("effects/1/speed"), [
    "a-traps-trigger-effects-are-spell-speed-2",
    "shattered-axe-loses-atk-without-a-chain",
  ]);
});

test("what this task leaves stopped stays stopped", () => {
  // notes/implied-kept-targets.md
  for (const code of [26956670, 31550470, 80551130])
    assert.equal(stop(code).reason, "words about the card this card targets, on a card whose activation keeps no target");
  // Cyber Revsystem: "it" after a sentence that gives it nothing to mean
  assert.equal(stop(33041277).stage, "sentences");
  // A headerless effect that opens with a pronoun is no effect
  assert.equal(read("effect", "It gains 500 ATK ."), undefined);
});
