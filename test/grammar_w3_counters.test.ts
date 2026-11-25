// Task 005: named counters. strings.conf's !counter lines name them, the names stage replaces each name with its code
// ({counter#0x1}), and the reader places and removes them (ADD_COUNTER, REMOVE_COUNTER), counts them for ATK and damage,
// and gives the card its counters: those it can hold, the most it can hold ("(max. 3)"), and those it places and names.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceCounters } from "../src/builders/EnglishReader/parts.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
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
  // One declarative effect: no chain link, on the Spell's resolution (no aux.chainreg helper)
  assert.equal(placing.kind, "AUTO");
  assert.equal(placing.event, "CHAIN_SOLVED");
  assert.equal(placing.eventOf, "ANY");
  assert.deepEqual(placing.requires, [{ chainLink: { effectTypes: ["ACTIVATE"], types: ["SPELL"] } }]);
  assert.deepEqual(moves(placing), [
    { move: "ADD_COUNTER", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", amount: 1, counter: "0x1" },
  ]);
  assert.equal(placing.categories, undefined);
  // The limit is the card's, not the move's
  assert.ok(!JSON.stringify(library_).includes("counterMax"));
  assert.equal(drawing.kind, "IGNITION");
  assert.deepEqual(drawing.cost, [
    { move: "REMOVE_COUNTER", cards: { who: "THIS_CARD" }, pick: "THIS_CARD", amount: 3, counter: "0x1" },
  ]);
  assert.deepEqual(drawing.categories, ["DRAW"]);
});

test("Power of the Guardians: placing is a COUNTER effect, ATK/DEF for each counter on this card, removed from your field instead", () => {
  const all = effects(1118137);
  const placing = all.find((effect) => effect.event === "ATTACK_ANNOUNCE")!;
  const gains = all.find((effect) => effect.applies?.some((applied) => applied.effect === "UPDATE_ATTACK"))!;
  const replacing = all.find((effect) => effect.event === "DESTROY_REPLACE")!;
  assert.equal(placing.kind, "TRIGGER");
  assert.deepEqual(placing.categories, ["COUNTER"]);
  const per = { computed: { times: 500, per: { counters: SPELL_COUNTER, on: { who: "THIS_CARD" } } } };
  assert.deepEqual(gains.applies, [
    { effect: "UPDATE_ATTACK", to: "EQUIPPED_MONSTER", value: per },
    { effect: "UPDATE_DEFENSE", to: "EQUIPPED_MONSTER", value: per },
  ]);
  assert.deepEqual(moves(replacing), [{ move: "REMOVE_COUNTER", from: { own: ["ONFIELD"] }, amount: 1, counter: "0x1" }]);
  assert.deepEqual(card(1118137).rules.counters, [SPELL_COUNTER]);
});

test("a counter any card can hold needs no permit: Fog Control's Fog Counters on its target", () => {
  const fogControl = card(63741331);
  assert.equal(fogControl.rules.counters, undefined);
  assert.deepEqual(fogControl.rules.listed, { countersPlaced: [0x1019], countersMentioned: [0x1019] });
  assert.deepEqual(fogControl.effects![0].categories, ["COUNTER"]);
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
      cards: { who: "THIS_CARD" },
      pick: "THIS_CARD",
      amount: { counters: SPELL_COUNTER, on: { who: "THIS_CARD" } },
      counter: "0x1",
    },
  ]);
});
