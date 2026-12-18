// Task 004: every "Kewl Tune" card reads, with APPLY_EFFECT, CHOOSE, "apply these effects in sequence", the opponent's
// Extra Deck looked at and banished from, random picks, and one lock mechanism that a duration can split from its
// exception (Kewl Tune Synchro's "You cannot Special Summon for the rest of this turn after this card resolves, except
// Tuners"), whatever the lock is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceNames } from "../src/builders/EnglishReader/parts.js";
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

const KEWL_TUNES: [number, string][] = [
  [14442329, 'JJ "Kewl Tune"'],
  [15665977, "Kewl Tune RS"],
  [16387555, "Kewl Tune Cue"],
  [16509007, "Kewl Tune Mix"],
  [17209452, "Kewl Tune Rotary"],
  [39576656, "Kewl Tune Crackle"],
  [40847034, "Kewl Tune Playlist"],
  [41069676, "Kewl Tune Loudness War"],
  [42781164, "Kewl Tune Track Maker"],
  [43904702, "Kewl Tune Clip"],
  [65961304, "Kewl Tune B2B"],
  [78058681, "Kewl Tune Synchro"],
  [88170262, "Kewl Tune Remix"],
  [89392810, "Kewl Tune Reco"],
];

test("every Kewl Tune card reads", () => {
  for (const [code, name] of KEWL_TUNES) assert.equal(card(code).name, name);
});

test("the hand Synchro Material sentence is no effect: CONDITION, which nothing negates or copies", () => {
  // Every Kewl Tune that says it (ruling: hand-synchro-material-is-not-an-effect)
  for (const code of [16387555, 16509007, 17209452, 42781164, 43904702, 89392810]) {
    const [handSynchro, ...rest] = effects(code).filter((effect) =>
      effect.applies?.some((applied) => applied.effect === "HAND_SYNCHRO"),
    );
    assert.equal(rest.length, 0, `${code}`);
    assert.equal(handSynchro.kind, "CONDITION", `${code}`);
    assert.deepEqual(handSynchro.flags, ["CANNOT_DISABLE", "UNCOPYABLE"], `${code}`);
  }
});

test("Kewl Tune Synchro: a Special Summon lock split by its duration, after the card resolves", () => {
  const [activation] = effects(78058681);
  assert.equal(activation.kind, "ACTIVATE");
  assert.deepEqual(effectCategories(card(78058681), activation), ["TOHAND", "SPECIAL_SUMMON", "SEARCH"]);
  const lock = activation.does!.at(-1)!;
  assert.deepEqual(lock.moves, [
    {
      move: "PLAYER_EFFECT",
      reasons: ["EFFECT"],
      player: "OWN",
      until: ["END_PHASE"],
      effect: {
        kind: "CONTINUOUS",
        fromProcedure: false,
        inSummons: false,
        mandatory: false,
        targets: false,
        offered: { own: [], opponent: [] },
        applies: [{ effect: "CANNOT_SPECIAL_SUMMON", to: { players: "OWN" }, cards: { none: [{ types: ["TUNER"] }] } }],
      },
    },
  ]);
});

test("Kewl Tune Playlist: its bullets applied in sequence, APPLY_EFFECT, then the lock", () => {
  const [activation] = effects(40847034);
  assert.equal(activation.modes, undefined);
  assert.deepEqual(effectCategories(card(40847034), activation), ["TOHAND"]);
  assert.deepEqual(
    activation.does!.map((part) => [part.link, part.moves!.map((move) => move.move)]),
    [
      [undefined, ["APPLY_EFFECT"]],
      ["ALSO_AFTER_THAT", ["TO_HAND"]],
      ["AND", ["PLAYER_EFFECT"]],
    ],
  );
  const [apply, toHand] = moves(activation);
  assert.deepEqual(apply.cards, { ref: "TARGET" });
  assert.deepEqual(apply.appliedEffect, { event: "BE_MATERIAL", card: { places: ["GRAVE"], reasons: ["SYNCHRO"] } });
  assert.deepEqual(apply.from, { own: ["MZONE", "GRAVE"] });
  assert.deepEqual(toHand.cards, { ref: "TARGET" });
});

test("Kewl Tune Loudness War: rules on the same cards after ', also', and the banished monster's effect applied", () => {
  const [rules, copy] = effects(41069676);
  assert.deepEqual(
    rules.applies!.map((applied) => [applied.effect, applied.cards]),
    [
      ["INDESTRUCTABLE_EFFECT", { states: ["NOT_SELF", "FACEUP"], types: ["TUNER"] }],
      ["CANNOT_BE_EFFECT_TARGET", { states: ["NOT_SELF", "FACEUP"], types: ["TUNER"] }],
    ],
  );
  assert.deepEqual(rules.applies![1].requires, [{ effect: { player: "OPPONENT" } }]);
  assert.equal(copy.kind, "QUICK");
  assert.equal(copy.event, "CHAINING");
  assert.deepEqual(effectCategories(card(41069676), copy), []);
  assert.deepEqual(copy.cost![0].cards, { ref: "CHOSEN1" });
  assert.deepEqual(moves(copy), [
    {
      move: "APPLY_EFFECT",
      reasons: ["EFFECT"],
      cards: { ref: "CHOSEN1" },
      appliedEffect: { event: "BE_MATERIAL", card: { places: ["GRAVE"], reasons: ["SYNCHRO"] } },
    },
  ]);
});

test("Kewl Tune Crackle: the opponent's Extra Deck looked at, banished from until the End Phase, and that monster's ATK", () => {
  const [onSummon, onGrave] = effects(39576656);
  assert.deepEqual(effectCategories(card(39576656), onSummon), ["REMOVE", "ATKCHANGE"]);
  const [look, banish, gain] = moves(onSummon);
  assert.deepEqual(look, {
    move: "REVEAL",
    reasons: ["EFFECT"],
    cards: { ref: "ALL1" },
    pick: "ALL",
    count: "ALL",
    card: {},
    from: { opponent: ["EXTRA"] },
    player: "OWN",
  });
  assert.equal(onSummon.does![1].link, "AND_IF_YOU_DO");
  assert.deepEqual(banish, {
    move: "BANISH",
    reasons: ["EFFECT", "TEMPORARY"],
    cards: { ref: "CHOSEN1" },
    pick: "CHOSEN",
    count: { min: 1, max: 1 },
    card: { among: [{ ref: "ALL1" }] },
    // Among the cards looked at, so from where they were (finish.ts fromAmong)
    from: { opponent: ["EXTRA"] },
    position: ["FACEUP"],
    until: ["END_PHASE"],
  });
  assert.equal(onSummon.does![2].link, "THEN");
  assert.equal(onSummon.does![2].optional, true);
  assert.equal(gain.move, "GIVE_EFFECT");
  assert.deepEqual(gain.cards, { who: "THIS_CARD" });
  // What its effect gives itself is lost when it is negated, as its script resets it (RESET_DISABLE)
  assert.deepEqual(gain.until, ["LEAVES_FIELD_OR_FLIPS", "RESET_DISABLE"]);
  assert.deepEqual(gain.effect!.applies, [
    { effect: "UPDATE_ATTACK", to: "THIS_CARD", value: { fixed: { number: "ATTACK", of: { ref: "CHOSEN1" } } } },
  ]);
  // "then you can apply this effect. ● ...": the bullet is one optional part after the Special Summon
  assert.deepEqual(effectCategories(card(39576656), onGrave), ["REMOVE", "SPECIAL_SUMMON", "GRAVE_SPSUMMON"]);
  assert.deepEqual(
    onGrave.does!.map((part) => [part.link, part.optional, part.moves!.map((move) => move.move)]),
    [
      [undefined, false, ["SPECIAL_SUMMON"]],
      ["THEN", true, ["REVEAL", "BANISH"]],
    ],
  );
  assert.deepEqual(moves(onGrave)[2].count, { min: 2, max: 2 });
});

test("Kewl Tune Clip: 1 random face-down card of the opponent's Extra Deck, banished face-up", () => {
  const [, , onMaterial] = effects(43904702);
  assert.deepEqual(effectCategories(card(43904702), onMaterial), ["REMOVE"]);
  assert.deepEqual(moves(onMaterial), [
    {
      move: "BANISH",
      reasons: ["EFFECT"],
      cards: { ref: "RANDOM1" },
      pick: "RANDOM",
      count: { min: 1, max: 1 },
      card: { states: ["FACEDOWN"] },
      from: { opponent: ["EXTRA"] },
      position: ["FACEUP"],
    },
  ]);
});

test("Kewl Tune B2B: 'add it to your hand or Special Summon it', modes chosen as it resolves", () => {
  const quick = effects(65961304)[2];
  assert.deepEqual(quick.modes, [
    { mode: 1, chosenOn: "RESOLUTION" },
    { mode: 2, chosenOn: "RESOLUTION" },
  ]);
  assert.deepEqual(
    quick.does!.map((part) => [part.mode, part.link, part.moves!.map((move) => [move.move, move.cards])]),
    [
      [1, undefined, [["TO_HAND", { ref: "TARGET" }]]],
      [2, undefined, [["SPECIAL_SUMMON", { ref: "TARGET" }]]],
      [undefined, "THEN", [["SYNCHRO_SUMMON", { ref: "CHOSEN1" }]]],
    ],
  );
});

test("Kewl Tune Remix: 2 chosen, 1 of them added to the hand, and the other Special Summoned", () => {
  const quick = effects(88170262)[1];
  assert.deepEqual(effectCategories(card(88170262), quick), ["TOHAND", "SPECIAL_SUMMON", "GRAVE_ACTION", "GRAVE_SPSUMMON"]);
  const [choose, toHand, summon] = moves(quick);
  assert.deepEqual(choose, {
    move: "CHOOSE",
    reasons: ["EFFECT"],
    cards: { ref: "CHOSEN1" },
    pick: "CHOSEN",
    count: { min: 2, max: 2 },
    card: { none: [{ types: ["SYNCHRO"] }], types: ["TUNER"] },
    from: { own: ["GRAVE"] },
  });
  assert.deepEqual(toHand.card, { among: [{ ref: "CHOSEN1" }] });
  assert.deepEqual(toHand.count, { min: 1, max: 1 });
  // The other: the chosen cards still in the GY once one has left it
  assert.equal(quick.does![1].link, "AND_IF_YOU_DO");
  assert.deepEqual(summon, {
    move: "SPECIAL_SUMMON",
    reasons: ["EFFECT"],
    cards: { ref: "ALL1" },
    pick: "ALL",
    count: "ALL",
    card: { among: [{ ref: "CHOSEN1" }] },
    from: { own: ["GRAVE"] },
  });
});

test("a lock reads with its exception wherever the text puts a duration: Special Summons, activations, attacks", () => {
  const monsterEffects = (card: object) => [
    { effect: "CANNOT_ACTIVATE", to: { players: "OWN" }, requires: [{ effect: { types: ["MONSTER"], card } }] },
  ];
  const lasting = (applies: object[], until = ["END_PHASE"]) => [
    { move: "PLAYER_EFFECT", player: "OWN", effect: { kind: "CONTINUOUS", applies }, until },
  ];
  const cyberse = monsterEffects({ none: [{ races: ["CYBERSE"] }] });
  // A.I. Meet You's form, and the duration first
  assert.deepEqual(
    read(
      "afterCardResolves",
      "You cannot activate monster effects for the rest of this turn after this card resolves, except Cyberse monsters",
    ),
    lasting(cyberse),
  );
  assert.deepEqual(
    read(
      "afterCardResolves",
      "for the rest of this turn after this card resolves, you cannot activate monster effects, except Cyberse monsters",
    ),
    lasting(cyberse),
  );
  assert.deepEqual(
    read("rule", "you cannot activate monster effects, except LIGHT monsters"),
    monsterEffects({ none: [{ attributes: ["LIGHT"] }] }),
  );
  // Dominus Impulse's lock, which never ends
  assert.deepEqual(
    read(
      "lingeringPlayerMove",
      "you cannot activate the effects of LIGHT, EARTH, and WIND monsters for the rest of this Duel",
    ),
    lasting(monsterEffects({ attributes: ["LIGHT", "EARTH", "WIND"] }), []),
  );
  assert.deepEqual(
    read("lingeringPlayerMove", "you cannot activate cards or effects for the rest of this turn, except Spellcaster monsters"),
    lasting([{ effect: "CANNOT_ACTIVATE", to: { players: "OWN" }, requires: [{ effect: { card: { none: [{ races: ["SPELLCASTER"] }] } } }] }]),
  );
  assert.deepEqual(
    read("lingeringPlayerMove", "you cannot declare attacks for the rest of this turn, except with Zombie monsters"),
    lasting([{ effect: "CANNOT_ATTACK_ANNOUNCE", to: { players: "OWN" }, cards: { none: [{ races: ["ZOMBIE"] }] } }]),
  );
  // "except with" is an attack lock's, and a rule that isn't a lock has no exception
  assert.equal(read("rule", "you cannot Special Summon, except with Tuners"), undefined);
  assert.equal(read("rule", "you cannot declare attacks, except Warrior monsters"), undefined);
  assert.equal(read("rule", "monsters you control gain 500 ATK, except Tuners"), undefined);
});

test("face-down cards: the words decide, and only the choice that needs it is made face-up", () => {
  // Ghostrick Shot's "1 face-down "Ghostrick" monster you control": its player can look at it
  const ghostrick = effects(69809989)[0].does![1].moves![0];
  assert.deepEqual(ghostrick.card!.states, ["FACEDOWN"]);
  // Sentinel of the Tistina's "1 "Tistina" monster or 1 face-down card you control"
  const sentinel = effects(86111442)[1].does![0].moves![0];
  assert.deepEqual(sentinel.card, {
    anyOf: [{ archetypes: [420], types: ["MONSTER"], states: ["FACEUP"] }, { states: ["FACEDOWN"] }],
  });
  // "face-down" before a battle position is that position's own word, not a second reading
  assert.deepEqual(read("cardPhrase", "face-down Defense Position monster"), {
    card: { positions: ["FACEDOWN_DEFENSE"], types: ["MONSTER"] },
    monster: true,
  });
});

test("lock exception before duration (Orcust Knightmare) and 'except \"X\" cards or effects' (Trirealm Rift)", () => {
  const orcust = read<{ effect: { applies: unknown[] }; until: string[] }[]>(
    "lingeringPlayerMove",
    "you cannot Special Summon, except DARK monsters, for the rest of this turn",
  );
  assert.ok(orcust && orcust.length === 1);
  assert.deepEqual(orcust[0].until, ["END_PHASE"]);
  assert.deepEqual(orcust[0].effect.applies, [
    {
      effect: "CANNOT_SPECIAL_SUMMON",
      to: { players: "OWN" },
      cards: { none: [{ attributes: ["DARK"] }] },
    },
  ]);

  const named = replaceNames(library, 'except "Kewl Tune" cards or effects');
  assert.ok("text" in named);
  const exceptArchetype = read<{ card: object }>("lockExcept", named.text);
  assert.ok(exceptArchetype && "archetypes" in exceptArchetype.card);
});
