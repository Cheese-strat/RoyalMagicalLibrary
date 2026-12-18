// Survey slice 018: Despia, Branded, Fallen of Albaz, Bystial and Dogmatika. Fusion Summons that banish or shuffle their
// materials (materialMove), "This is a Quick Effect if ..." (quickIf twins), End Phase "if a Fusion Monster(s) was sent to
// your GY this turn", a choice of moves after a link, and the cards' other clauses.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { type Context, finishEffect, prune } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { Draft } from "../src/builders/EnglishReader/phrases.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);
const FUSION_MONSTER: Context = { kind: "MONSTER", pendulum: false };

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, val) => (key === "$ruled" ? undefined : val)));

const card = (code: number) => untagged(konamiReader(library, code, "test"));
const effect = (text: string, context: Context): EffectSchema =>
  readingWith(library.rulings, () => {
    const reading = reader.read<Draft>("effect", text);
    assert.ok("value" in reading, `${text}: ${"reason" in reading ? reading.reason : ""}`);
    return untagged(prune(finishEffect(reading.value, context)));
  });
const movesOf = (schema: EffectSchema): Move[] => schema.does!.flatMap((part) => part.moves ?? []);
const find = (code: number, move: string) => {
  const effects = card(code).effects!;
  const found = effects.find((e: EffectSchema) => movesOf(e).some((m) => m.move === move));
  assert.ok(found, `${code} has no ${move}`);
  return { effect: found, move: movesOf(found).find((m) => m.move === move)! };
};

test("the slice's cards that read now read whole", () => {
  for (const code of [
    87746184, // Albion the Branded Dragon
    95515789, // Blazing Cartesia, the Virtuous
    36637374, // Branded Opening
    72656408, // Bystial Baldrake
    6637331, // Bystial Druiswurm
    33854624, // Bystial Magnamhut
    60242223, // Bystial Saronir
    60303688, // Dogmatika Ecclesia, the Virtuous
    78397661, // Ecclesia and the Dark Dragon
    24915933, // Granguignol the Dusk Dragon
    45883110, // Guiding Quem, the Virtuous
    55273560, // Incredible Ecclesia, the Virtuous
    70534340, // Lubellion the Searing Dragon
    19096726, // Tri-Brigade Mercourier
  ])
    assert.doesNotThrow(() => card(code), String(code));
});

test("Albion the Branded Dragon (87746184) banishes its Fusion Materials from the hand, field and GY", () => {
  const { effect: fusion, move } = find(87746184, "FUSION_SUMMON");
  assert.equal(move.materialMove, "BANISH");
  assert.deepEqual(move.to, { all: { from: { own: ["HAND", "MZONE", "GRAVE"] }, card: { types: ["MONSTER"] } } });
  assert.deepEqual(move.card, { numbers: { LEVEL: { max: 8 } }, types: ["FUSION"], none: [{ names: [87746184] }] });
  // Banished materials are removed, and from the GY they are Ghost Belle's GRAVE_ACTION
  assert.deepEqual(new Set(effectCategories(card(87746184), fusion)), new Set(["SPECIAL_SUMMON", "FUSION_SUMMON", "REMOVE", "GRAVE_ACTION"]));
  // "add to your hand or Set 1 "Branded" Spell/Trap": one pick, two modes
  const search = card(87746184).effects!.find((e: EffectSchema) => e.event === "PHASE_END")!;
  assert.deepEqual(search.does!.map((part) => [part.mode, part.moves![0].move]), [
    [1, "TO_HAND"],
    [2, "SET"],
  ]);
});

test("Lubellion the Searing Dragon (70534340) shuffles its materials into the Deck, then locks as the same part", () => {
  const { effect: fusion, move } = find(70534340, "FUSION_SUMMON");
  assert.equal(move.materialMove, "TO_DECK");
  assert.deepEqual(move.to, {
    all: {
      from: { own: ["MZONE", "GRAVE", "REMOVED"] },
      // Banished ones face-up, as the text says; the player's own on the field can be face-down (revealed as used)
      card: { types: ["MONSTER"], anyOf: [{ places: ["MZONE"] }, { states: ["FACEUP"] }] },
    },
  });
  // The rider sentence "For the rest of this turn, this card cannot attack, also you cannot Special Summon from the
  // Extra Deck, except Fusion Monsters." joins the Fusion Summon's part, as the script applies both as it resolves
  assert.deepEqual(
    fusion.does!.map((part) => part.moves!.map((m) => m.move)),
    [["FUSION_SUMMON", "GIVE_EFFECT", "PLAYER_EFFECT"]],
  );
  assert.ok(effectCategories(card(70534340), fusion).includes("TODECK"));
});

test("Psychic monsters banished from the field as material are the player's own face-down ones too", () => {
  const read = effect(
    "During the Main Phase: Fusion Summon 1 Psychic Fusion Monster from your Extra Deck, by banishing Psychic monsters from your field or GY as material.",
    { kind: "SPELL", subType: "NORMAL", pendulum: false },
  );
  const [move] = movesOf(read);
  assert.deepEqual(move.to, {
    all: {
      from: { own: ["MZONE", "GRAVE"] },
      card: {
        races: ["PSYCHO"],
        types: ["MONSTER"],
        anyOf: [{ places: ["MZONE"], controller: "OWN" }, { states: ["FACEUP"] }],
      },
    },
  });
});

test('Bystial Druiswurm (6637331): "This is a Quick Effect if your opponent controls a monster." makes twins sharing a count', () => {
  const [ignition, quick] = card(6637331).effects!;
  const opponentControls = {
    atLeast: 1,
    of: { matching: { count: 1, from: { opponent: ["MZONE"] }, card: {}, targetable: false } },
  };
  assert.equal(ignition.kind, "IGNITION");
  assert.deepEqual(ignition.requires, [{ not: opponentControls }]);
  assert.equal(quick.kind, "QUICK");
  assert.equal(quick.event, "FREE_CHAIN");
  assert.deepEqual(quick.requires, [opponentControls]);
  assert.deepEqual(ignition.limit, quick.limit);
  assert.deepEqual(ignition.does, quick.does);
});

test('Incredible Ecclesia (55273560): "During the End Phase, if a Fusion Monster(s) was sent to your GY this turn"', () => {
  const trigger = card(55273560).effects!.find((e: EffectSchema) => e.event === "PHASE_END")!;
  assert.deepEqual([trigger.kind, trigger.from], ["TRIGGER", ["GRAVE"]]);
  assert.deepEqual(trigger.requires, [
    { atLeast: 1, of: { cards: { happened: { events: ["TO_GRAVE"], card: { types: ["FUSION"], controller: "OWN" } } } } },
  ]);
  assert.deepEqual(movesOf(trigger), [{ move: "TO_HAND", reasons: ["EFFECT"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }]);
});

test('Blazing Cartesia (95515789): "If you have "Fallen of Albaz" in your field or GY", face-up on the field', () => {
  const [summon] = card(95515789).effects!;
  assert.deepEqual(summon.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["ONFIELD", "GRAVE"] },
          card: { names: [68468459], states: ["FACEUP"] },
          targetable: false,
        },
      },
    },
  ]);
});

test("Branded Opening (36637374): a choice of moves after a link is a mode of each way, after the discard", () => {
  const [activation] = card(36637374).effects!;
  assert.deepEqual(activation.modes, [
    { mode: 1, chosenOn: "RESOLUTION" },
    { mode: 2, chosenOn: "RESOLUTION" },
  ]);
  assert.deepEqual(
    activation.does!.map((part) => [part.link, part.mode, part.moves![0].move]),
    [
      [undefined, undefined, "DISCARD"],
      ["THEN", 1, "TO_HAND"],
      ["THEN", 2, "SPECIAL_SUMMON"],
      ["AND", undefined, "PLAYER_EFFECT"],
    ],
  );
  // One pick, taken whichever way
  assert.equal(activation.does![1].moves![0].cards!.toString(), activation.does![2].moves![0].cards!.toString());
});

test("Dogmatika Ecclesia (60303688): indestructible by battle only with monsters Special Summoned from the Extra Deck", () => {
  const [rule] = card(60303688).effects!;
  assert.deepEqual(rule.applies, [
    { effect: "INDESTRUCTABLE_BATTLE", to: "THIS_CARD", value: { types: ["MONSTER"], summonedFrom: ["EXTRA"] } },
  ]);
});

test('Guiding Quem (45883110): "If a card(s) leaves the Extra Deck", and "1 X, or 1 monster that mentions it, in your GY"', () => {
  const trigger = card(45883110).effects!.find((e: EffectSchema) => e.event === "LEAVE_DECK")!;
  assert.deepEqual(trigger.requires?.[0], { eventCards: { count: 1, card: { wasIn: ["EXTRA"] } } });
  const [summon] = movesOf(trigger);
  assert.deepEqual(summon.from, { own: ["GRAVE"] });
  assert.deepEqual(summon.card, {
    anyOf: [{ names: [68468459] }, { types: ["MONSTER"], mentions: [68468459] }],
    none: [{ names: [45883110] }],
  });
});

test("Granguignol (24915933): Summoned by the opponent's activated monster effect; 1 X from the Deck or 1 Y from the Extra Deck", () => {
  // Its other SPSUMMON_SUCCESS trigger is its own Fusion Summon's; this one banishes it as its cost
  const trigger = card(24915933).effects!.find((e: EffectSchema) => e.cost?.some((m) => m.move === "BANISH"))!;
  assert.deepEqual(trigger.requires?.slice(1, 3), [
    { chainLink: { types: ["MONSTER"], activated: true } },
    { player: { which: "REASON", is: "OPPONENT" } },
  ]);
  const [summon] = movesOf(trigger);
  assert.deepEqual(summon.from, { own: ["DECK", "EXTRA"] });
  assert.deepEqual(summon.card, {
    anyOf: [
      { archetypes: [325], types: ["MONSTER"], places: ["DECK"] },
      { archetypes: [356], places: ["EXTRA"] },
    ],
  });
});

test("Ecclesia and the Dark Dragon (78397661): both of those cards and this card, shuffled into the Deck together", () => {
  const gy = card(78397661).effects!.find((e: EffectSchema) => e.from?.includes("GRAVE"))!;
  assert.deepEqual(movesOf(gy), [
    { move: "TO_DECK", reasons: ["EFFECT"], cards: { cards: [{ ref: "TARGET" }, { who: "THIS_CARD" }] }, deckPlace: ["DECKSHUFFLE"] },
  ]);
});

test("Bystial Baldrake (72656408): target 1 of those Special Summoned monsters, among the event's cards", () => {
  const trigger = card(72656408).effects!.find((e: EffectSchema) => e.event === "SPSUMMON_SUCCESS")!;
  const [banish] = movesOf(trigger);
  assert.deepEqual(banish.card, { types: ["MONSTER"], among: [{ who: "EVENT_CARDS" }] });
  assert.equal(banish.pick, "TARGETED");
});

test('Tri-Brigade Mercourier (19096726): "add from your Deck to your hand, 1 X, or 1 monster that mentions it, except Y"', () => {
  const { move } = find(19096726, "TO_HAND");
  assert.deepEqual(move.from, { own: ["DECK"] });
  assert.deepEqual(move.card, {
    anyOf: [{ names: [68468459] }, { types: ["MONSTER"], mentions: [68468459] }],
    none: [{ names: [19096726] }],
  });
});

test("Mirrorjade's and Despian Quaeritis's leave-field triggers: in its owner's control, by an opponent's card (effect)", () => {
  const mirrorjade = effect(
    "If this Fusion Summoned card in its owner's control leaves the field by an opponent's card: You can draw 1 card.",
    FUSION_MONSTER,
  );
  assert.equal(mirrorjade.event, "LEAVE_FIELD");
  assert.deepEqual(mirrorjade.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { summonedBy: ["FUSION"], wasController: "OWN", reasonPlayer: "OPPONENT" } } },
  ]);
  const quaeritis = effect(
    "If this face-up card in its owner's control leaves the field because of an opponent's card effect: You can draw 1 card.",
    FUSION_MONSTER,
  );
  assert.deepEqual(quaeritis.requires, [
    {
      is: {
        cards: { who: "THIS_CARD" },
        filter: { wasPositions: ["FACEUP"], wasController: "OWN", reasons: ["EFFECT"], reasonPlayer: "OPPONENT" },
      },
    },
  ]);
});

test("the riders read one way: never as the start of an effect", () => {
  for (const sentence of [
    "For the rest of this turn, this card cannot attack, also you cannot Special Summon from the Extra Deck, except Fusion Monsters.",
    "This is a Quick Effect if your opponent controls a monster.",
  ]) {
    const reading = readingWith(library.rulings, () => reader.read<unknown[]>("text", sentence));
    assert.ok("value" in reading, `${sentence}: ${"reason" in reading ? reading.reason : ""}`);
    assert.ok("rider" in (reading.value[0] as object), sentence);
  }
});
