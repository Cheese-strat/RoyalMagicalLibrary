// Task 005: named counters. strings.conf's !counter lines name them, the names stage replaces each name with its code
// ({counter#0x1}), and the reader places and removes them (ADD_COUNTER, REMOVE_COUNTER), counts them for ATK and damage,
// and gives the card its counters: those it can hold, the most it can hold ("(max. 3)"), and those it places and names.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceCounters } from "../src/builders/EnglishReader/parts.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { DEFAULT_PATHS, openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
/** A phrase as a card's text would have it after the names stage: its counters' names replaced, as this card's. */
const read = <T>(kind: string, text: string, code = 0): T | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<T>(kind, replaceCounters(library, code, text));
    return "value" in r ? untagged(r.value) : undefined;
  });
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);
const SPELL_COUNTER = 0x1;
const EC_COUNTER = 0x71;

test("strings.conf's counters: by code, by name singular or plural, and none for a name two counters have", () => {
  assert.equal(library.counters().get(SPELL_COUNTER), "Spell Counter");
  assert.equal(library.counterCode("Spell Counter"), SPELL_COUNTER);
  assert.equal(library.counterCode("Spell Counters"), SPELL_COUNTER);
  assert.equal(library.counterCode("E.C. Counters"), EC_COUNTER);
  // strings.conf prints this one plural
  assert.equal(library.counterCode("Otoshidamashii Counter"), 0x59);
  // D Counter is 0x8 and 0x1c
  assert.equal(library.counterCode("D Counter"), null);
  assert.equal(library.counterCode("Counter Trap"), null);
});

test("the names stage replaces counter names, not Counter Traps or other words, and a card's own unnamed counters", () => {
  assert.equal(
    replaceCounters(library, 0, "place 1 Spell Counter on this card. Remove 2 Spell Counters, or 1 E.C. Counter(s)."),
    "place 1 {counter#0x1} on this card. Remove 2 {counter#0x1}, or 1 {counter#0x71}.",
  );
  // The longest name first; a Counter Trap is no counter; a name two counters have stays words
  assert.equal(replaceCounters(library, 0, "1 Hyper-Venom Counter"), "1 {counter#0x11}");
  assert.equal(replaceCounters(library, 0, "a Counter Trap Card"), "a Counter Trap Card");
  assert.equal(replaceCounters(library, 0, "1 D Counter"), "1 D Counter");
  // Ursarctic Radiation's are strings.conf's "Counter(Ursarctic Radiation)": "counter(s)" on that card only
  const radiation = library.named("Ursarctic Radiation").cards[0];
  assert.equal(replaceCounters(library, radiation, "place 1 counter on this card"), "place 1 {counter#0x60} on this card");
  assert.equal(replaceCounters(library, 0, "place 1 counter on this card"), "place 1 counter on this card");
});

test("Royal Magical Library: Spell Counters placed as each Spell resolves, at most 3, and 3 removed to draw", () => {
  const library_ = card(70791313);
  assert.deepEqual(library_.rules.counters, [SPELL_COUNTER]);
  assert.deepEqual(library_.rules.counterLimits, [{ counter: SPELL_COUNTER, max: 3 }]);
  assert.deepEqual(library_.rules.listed, { countersPlaced: [SPELL_COUNTER], countersMentioned: [SPELL_COUNTER] });
  const [placing, drawing] = library_.effects!;
  // One declarative effect: no chain link, on the resolution of a Spell activated while this card was on the field
  // (aux.chainreg's flag: activatedWhileOnField)
  assert.equal(placing.kind, "AUTO");
  assert.equal(placing.event, "CHAIN_SOLVED");
  assert.equal(placing.eventOf, "ANY");
  assert.deepEqual(placing.requires, [
    { chainLink: { effectTypes: ["ACTIVATE"], types: ["SPELL"], activatedWhileOnField: true } },
  ]);
  assert.deepEqual(moves(placing), [
    { move: "ADD_COUNTER", reasons: ["EFFECT"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD", amount: 1, counter: "0x1" },
  ]);
  assert.deepEqual(effectCategories(library_, placing), []);
  // The limit is the card's, not the move's
  assert.ok(!JSON.stringify(library_).includes("counterMax"));
  assert.equal(drawing.kind, "IGNITION");
  assert.deepEqual(drawing.cost, [
    { move: "REMOVE_COUNTER", reasons: ["COST"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD", amount: 3, counter: "0x1" },
  ]);
  assert.deepEqual(effectCategories(library_, drawing), ["DRAW"]);
});

test("Power of the Guardians: placing is a COUNTER effect, ATK/DEF for each counter on this card, removed from your field instead", () => {
  const all = effects(1118137);
  const placing = all.find((effect) => effect.event === "ATTACK_ANNOUNCE")!;
  const gains = all.find((effect) => effect.applies?.some((applied) => applied.effect === "UPDATE_ATTACK"))!;
  const replacing = all.find((effect) => effect.event === "DESTROY_REPLACE")!;
  assert.equal(placing.kind, "TRIGGER");
  assert.deepEqual(effectCategories(card(1118137), placing), ["COUNTER"]);
  const per = { computed: { times: 500, per: { counters: SPELL_COUNTER, on: { who: "THIS_CARD" } } } };
  assert.deepEqual(gains.applies, [
    { effect: "UPDATE_ATTACK", to: "EQUIPPED_MONSTER", value: per },
    { effect: "UPDATE_DEFENSE", to: "EQUIPPED_MONSTER", value: per },
  ]);
  assert.deepEqual(moves(replacing), [{ move: "REMOVE_COUNTER", reasons: ["EFFECT", "REPLACE"], from: { own: ["ONFIELD"] }, amount: 1, counter: "0x1" }]);
  assert.deepEqual(card(1118137).rules.counters, [SPELL_COUNTER]);
});

test("a counter any card can hold needs no permit: Fog Control's Fog Counters on its target", () => {
  const fogControl = card(63741331);
  assert.equal(fogControl.rules.counters, undefined);
  assert.deepEqual(fogControl.rules.listed, {
    countersPlaced: [0x1019],
    countersMentioned: [0x1019],
    mentionsArchetypes: [0x18],
  });
  assert.deepEqual(effectCategories(fogControl, fogControl.effects![0]), ["COUNTER"]);
});

test("a card that only removes counters names them: Mega Ton Magical Cannon", () => {
  assert.deepEqual(card(32062913).rules.listed, { countersMentioned: [SPELL_COUNTER] });
  assert.equal(card(32062913).rules.counters, undefined);
});

test("Mythical Beast Cerberus's counter sentences: placed as a Spell resolves, 500 ATK for each, all removed", () => {
  const placing = read<{ kind: string; events: string[] }>(
    "effect",
    "Each time a Spell Card is activated, place 1 Spell Counter on this card when that Spell resolves.",
  );
  assert.equal(placing?.kind, "AUTO");
  assert.deepEqual(placing?.events, ["CHAIN_SOLVED"]);
  assert.deepEqual(
    read("predicate", "gains 500 ATK for each Spell Counter on it"),
    [{ effect: "UPDATE_ATTACK", value: { computed: { times: 500, per: { counters: SPELL_COUNTER, on: { who: "AFFECTED_CARD" } } } } }],
  );
  assert.deepEqual(read("move", "remove all Spell Counters on this card"), [
    {
      move: "REMOVE_COUNTER",
      cards: { who: "THIS_CARD" },
      amount: { counters: SPELL_COUNTER, on: { who: "THIS_CARD" } },
      counter: "0x1",
    },
  ]);
});

test("Enneacraft: an E.C. Counter each time a monster(s) is flipped face-up, with no chain link", () => {
  const placing = read<{ kind: string; events: string[]; eventOf: string; does: { moves: Move[] }[] }>(
    "effect",
    "Each time a monster(s) is flipped face-up, place 1 E.C. Counter on this card.",
  );
  assert.equal(placing?.kind, "AUTO");
  assert.deepEqual(placing?.events, ["FLIP"]);
  assert.equal(placing?.eventOf, "ANY");
  assert.deepEqual(placing?.does[0].moves, [
    { move: "ADD_COUNTER", cards: { who: "THIS_CARD" }, amount: 1, counter: "0x71" },
  ]);
});

test("Enneapolis: all E.C. Counters removed from your field, then 900 damage for each counter removed", () => {
  assert.deepEqual(
    read("resolution", "Remove all E.C. Counters from your field, and if you do, your opponent takes 900 damage for each"),
    [
      {
        moves: [
          {
            move: "REMOVE_COUNTER",
            from: { own: ["ONFIELD"] },
            amount: { counters: EC_COUNTER, on: { all: { from: { own: ["ONFIELD"] }, card: {} } } },
            counter: "0x71",
          },
        ],
        optional: false,
      },
      {
        link: "AND_IF_YOU_DO",
        moves: [
          { move: "DAMAGE", amount: { multiply: [900, { countOf: { moved: "REMOVE_COUNTER" } }] }, player: "OPPONENT" },
        ],
        optional: false,
      },
    ],
  );
  // "for each" alone is each counter removed: after a move that removes none, it doesn't read
  assert.equal(read("resolution", "Draw 1 card, and if you do, your opponent takes 900 damage for each"), undefined);
});

test("the most counters a card can hold is its own: (max. N) on this card, and only there", () => {
  // Hannibal Necromancer: "it" is this card, Summoned
  assert.deepEqual(card(5640330).rules.counterLimits, [{ counter: SPELL_COUNTER, max: 1 }]);
  assert.deepEqual(read("move", "place 1 Spell Counter on this card (max. 1)"), [
    { move: "ADD_COUNTER", cards: { who: "THIS_CARD" }, amount: 1, counter: "0x1", counterMax: 1 },
  ]);
  // Counters removed, counted ("for each Black Feather Counter removed")
  assert.deepEqual(read("counted", "Black Feather Counters removed"), { countOf: { moved: "REMOVE_COUNTER" } });
});

test("a monster flipped face-up was in the position its words give: Worm Gulse", () => {
  const [placing] = effects(85754829);
  assert.equal(placing.event, "FLIP");
  assert.deepEqual(placing.requires, [
    { eventCards: { count: 1, card: { types: ["MONSTER"], wasPositions: ["FACEDOWN_DEFENSE"] } } },
  ]);
});

test("Mythical Beast Cerberus reads: its Spell Counters all removed at the end of the Battle Phase if it battled", () => {
  const removing = effects(55424270).find((effect) => effect.event === "PHASE_BATTLE")!;
  assert.equal(removing.kind, "AUTO");
  // Battled: it reached damage calculation this turn, a direct attack included (EVENT_BATTLED)
  assert.deepEqual(removing.requires, [
    { contains: { group: { happened: { events: ["BATTLED"] } }, card: { who: "THIS_CARD" } } },
  ]);
  assert.deepEqual(moves(removing), [
    {
      move: "REMOVE_COUNTER",
      reasons: ["EFFECT"],
      cards: { who: "THIS_CARD" },
      pick: "THIS_CARD",
      amount: { counters: SPELL_COUNTER, on: { who: "THIS_CARD" } },
      counter: "0x1",
    },
  ]);
});

test("Defender, the Magical Knight (2525268) reads in full; Pitch-Black Power Stone (34029630) self-destroy sentence reads", () => {
  const defender = card(2525268);
  assert.deepEqual(defender.rules.counterLimits, [{ counter: 0x1, max: 1 }]);
  assert.equal(defender.effects!.length, 2);
  const replace = defender.effects![1];
  assert.equal(replace.kind, "AUTO");
  assert.equal(replace.event, "DESTROY_REPLACE");
  assert.deepEqual(replace.does![0].moves, [
    {
      move: "REMOVE_COUNTER",
      reasons: ["EFFECT", "REPLACE"],
      from: { own: ["ONFIELD"] },
      amount: { countOf: { cards: { who: "REPLACED_CARDS" } } },
      counter: "0x1",
    },
  ]);

  const selfDestroy = read<{ applies: unknown[] }>(
    "effect",
    "When the last Spell Counter(s) is removed from this card, destroy it.",
    34029630,
  );
  assert.deepEqual(selfDestroy?.applies, [
    {
      effect: "SELF_DESTROY",
      to: "THIS_CARD",
      requires: [{ compare: { value: { counters: 0x1, on: { who: "THIS_CARD" } }, is: "EQUAL", to: 0 } }],
    },
  ]);
});

// Task 045: counters.conf's names, the counter phrases Spell Power Attainment and Pitch-Black Power Stone stopped at, and
// aux.chainreg as a schema field

test("counters.conf: names card text prints that strings.conf doesn't, for every card or for some", () => {
  // Bunny Ear Enthusiast (39643167) prints "Bunny Ear Counter"; strings.conf has "Bunny Ears Counter"
  assert.equal(library.counterCode("Bunny Ear Counter"), 0x1065);
  assert.equal(library.counterCode("Bunny Ears Counter"), 0x1065);
  assert.match(
    replaceCounters(library, 39643167, library.cardText(39643167)),
    /You can place 1 \{counter#0x1065\} on it[^]*with a \{counter#0x1065\}; banish/,
  );
  // Morph Counter is 0x8, which strings.conf calls D Counter, as it does 0x1c: "D Counter" stays words
  assert.equal(library.counterCode("Morph Counters"), 0x8);
  assert.equal(replaceCounters(library, 56074358, "for each Morph Counter on this card"), "for each {counter#0x8} on this card");
  assert.equal(library.counterCode("D Counter"), null);
  // Crystal Tree's are strings.conf's Gem Counters
  assert.equal(replaceCounters(library, 47408488, "place 1 Crystal Counter on this card"), "place 1 {counter#0x6} on this card");
  // "C Counter" is Apocavities' (Caries Counter, 0x6f), and no other card's
  assert.equal(library.counterCode("C Counter", 28531163), 0x6f);
  assert.equal(library.counterCode("C Counter"), null);
  assert.equal(replaceCounters(library, 28531163, "remove up to 4 C Counters"), "remove up to 4 {counter#0x6f}");
  assert.equal(replaceCounters(library, 0, "remove up to 4 C Counters"), "remove up to 4 C Counters");
  // Each line is a name that differs from strings.conf's for its code, which it keeps for a person to check
  const corrections = library.counterCorrections();
  assert.ok(corrections.length > 0);
  for (const { name, strings } of corrections) assert.notEqual(name, strings);
  assert.deepEqual(
    corrections.find(({ name }) => name === "Bunny Ear Counter"),
    { code: 0x1065, name: "Bunny Ear Counter", cards: [], archetypes: [], strings: "Bunny Ears Counter" },
  );
});

test("counters.conf: a counter strings.conf has no line for, and a name limited to an archetype, before strings.conf's", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rml-counters-"));
  const conf = join(dir, "counters.conf");
  writeFileSync(
    conf,
    readFileSync(DEFAULT_PATHS.counters!, "utf8") + "!counter 0x7fff Test Counters\n!counter 0x1c D Counter @ a#0x26\n",
  );
  const other = await openLibrary({ ...DEFAULT_PATHS, counters: conf });
  // Defined only here, singular as strings.conf's are
  assert.equal(other.counters().get(0x7fff), "Test Counter");
  assert.equal(other.counterCode("Test Counters"), 0x7fff);
  assert.equal(other.counterCorrections().find(({ code }) => code === 0x7fff)?.strings, null);
  // On a "Morphtronic" card (Morphtronic Map), "D Counter" is the line's, though strings.conf gives it two codes
  assert.equal(other.counterCode("D Counter", 56074358), 0x1c);
  assert.equal(other.counterCode("D Counter", 70791313), null);
  // A scope that is neither a card's code nor an archetype's stops the library opening
  writeFileSync(conf, "!counter 0x8 Bad @ Morphtronic\n");
  await assert.rejects(openLibrary({ ...DEFAULT_PATHS, counters: conf }), /a scope is a card code or a#<archetype code>/);
});

test("Spell Power Attainment reads: a card that mentions a counter, any number of counters removed, that many negated", () => {
  assert.deepEqual(
    read("move", 'add 1 card from your Deck or GY to your hand that mentions "Spell Counter" in its text , except {#39123673}'),
    [
      {
        move: "TO_HAND",
        cards: { ref: "?" },
        picked: {
          pick: "CHOSEN",
          count: { min: 1, max: 1 },
          from: { own: ["DECK", "GRAVE"] },
          card: { mentionsCounters: [SPELL_COUNTER], none: [{ names: [39123673] }] },
        },
      },
    ],
  );
  const attainment = card(39123673);
  assert.deepEqual(attainment.rules.listed, { countersMentioned: [SPELL_COUNTER], mentionsArchetypes: [0x12a] });
  const [adding, removing, negating, destroying] = attainment.effects![0].does!;
  assert.deepEqual(adding.moves![0].card, { mentionsCounters: [SPELL_COUNTER], none: [{ names: [39123673] }] });
  // As many as its player chooses (Duel.AnnounceNumber), from their field
  assert.equal(removing.optional, true);
  assert.deepEqual(removing.moves, [
    { move: "REMOVE_COUNTER", from: { own: ["ONFIELD"] }, amount: { chosen: { min: 1 } }, counter: "0x1", reasons: ["EFFECT"] },
  ]);
  // "that many": the counters removed, not the cards mentioned last
  const removed = { countOf: { moved: "REMOVE_COUNTER" } };
  assert.equal(negating.link, "AND_IF_YOU_DO");
  assert.equal(negating.moves![0].move, "GIVE_EFFECT");
  assert.deepEqual(negating.moves![0].count, { min: removed, max: removed });
  assert.deepEqual(negating.moves![0].from, { opponent: ["ONFIELD"] });
  assert.deepEqual(destroying.moves![0].cards, negating.moves![0].cards);
  // After cards, "that many" is as many as those cards
  assert.deepEqual(
    read<{ moves: { picked?: unknown }[] }[]>(
      "resolution",
      "Discard 2 cards, and if you do, negate the effects of that many face-up cards your opponent controls",
    )?.[1].moves[0].picked,
    {
      pick: "CHOSEN",
      count: { min: { countOf: { cards: { ref: "?back" } } }, max: { countOf: { cards: { ref: "?back" } } } },
      from: { opponent: ["ONFIELD"] },
      card: { states: ["FACEUP"] },
    },
  );
});

test("Pitch-Black Power Stone reads: 3 Spell Counters on activation, one moved to a card that can hold one", () => {
  const stone = card(34029630);
  assert.deepEqual(stone.rules.counters, [SPELL_COUNTER]);
  const [activation, moving, destroying] = stone.effects!;
  assert.equal(activation.kind, "ACTIVATE");
  assert.deepEqual(activation.onActivation, [
    { move: "ADD_COUNTER", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", amount: 3, counter: "0x1", reasons: ["EFFECT"] },
  ]);
  const [placed] = moves(moving).filter((move) => move.move === "ADD_COUNTER");
  assert.deepEqual((placed as { card?: unknown }).card, {
    states: ["NOT_SELF", "FACEUP"],
    canPlaceCounters: [{ counter: SPELL_COUNTER, count: 1 }],
  });
  assert.equal(destroying.applies?.[0].effect, "SELF_DESTROY");
  assert.equal(stone.effects!.length, 3);
});

test("a chain link this card saw activated: every 'when that Spell/effect resolves' placement, and Angelechy Destrier's", () => {
  // The chain link's checks hold it, as Royal Magical Library's; a sentence with none gets a chainLink of its own
  assert.deepEqual(
    read<{ requires: unknown }>(
      "effect",
      "Each time a Spell Card is activated, place 1 Spell Counter on this card when that Spell resolves.",
    )?.requires,
    [{ chainLink: { effectTypes: ["ACTIVATE"], types: ["SPELL"], activatedWhileOnField: true } }],
  );
  const destrier = effects(55393975).find((effect) => effect.event === "CHAIN_SOLVED")!;
  assert.deepEqual(destrier.requires?.at(-1), { chainLink: { activatedWhileOnField: true } });
});

test('"you control a Monster Card" is anywhere on the field, as printed; "you control a monster" is a Monster Zone', () => {
  const matching = (words: string) =>
    (read<{ requires: { of: { matching: { from: unknown; card: unknown } } }[] }>("conditionClause", words)?.requires[0].of
      .matching);
  // Spell Power Attainment: a Level 7 or higher "Endymion" Monster Card, which can be in the Spell & Trap Zone (s.cfilter
  // checks LOCATION_ONFIELD); "Level 7 or higher" doesn't make it a monster
  assert.deepEqual(matching("you control a Level 7 or higher {a#0x12a} Monster Card"), {
    count: 1,
    from: { own: ["ONFIELD"] },
    card: { numbers: { LEVEL: { min: 7 } }, archetypes: [0x12a], originalTypes: ["MONSTER"], states: ["FACEUP"] },
    targetable: false,
  });
  assert.deepEqual((matching("you control a {a#0x12a} Monster Card") as { from: unknown }).from, { own: ["ONFIELD"] });
  assert.deepEqual((matching("you control a Level 7 or higher {a#0x12a} monster") as { from: unknown }).from, { own: ["MZONE"] });
  const [, removing] = card(39123673).effects![0].does!;
  assert.deepEqual(
    (removing.requires![0] as { of: { matching: { from: unknown } } }).of.matching.from,
    { own: ["ONFIELD"] },
  );
});
