// Task 017: the Enneacraft deck (the 13 cards of survey.json's slice, and Enneacraft - Archa.TAIL). Its monsters' shared
// parts read from general patterns: a reveal the opponent picks from at random, the opponent's activations by what they
// are and include ("activationMod"), a cost that flips this face-down card, and a Special Summon lock from the turn an
// effect is activated ("You cannot Special Summon the turn you activate this effect, except in face-down Defense
// Position."), checked against what its player has already Summoned that turn.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { CardSchema, Condition, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined ? value : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const read = <T>(kind: string, text: string): T | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<T>(kind, text);
    return "value" in r ? untagged(r.value) : undefined;
  });
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);
const ENNEACRAFT = 0x1d4;

const IA = {
  deftero: 92171126,
  ekto: 29570824,
  enato: 55965529,
  proto: 56187077,
  trito: 44716748,
};
const READ = [...Object.values(IA), 54842941, 54020393, 19504025, 80015408, 17621695, 82359538, 28454232, 71801447];
/** Archa.TAIL's monster effects don't read yet. */
const STOPPED = [81237046];

test("13 of the slice's cards read; Archa.TAIL stops in its monster effects", () => {
  for (const code of READ) assert.doesNotThrow(() => card(code), `${code} ${library.cardName(code)}`);
  for (const code of STOPPED)
    assert.throws(
      () => card(code),
      (error) => error instanceof TextStop && error.stage === "sentences",
      `${code} ${library.cardName(code)}`,
    );
});

test("the IA monsters' Pendulum search: 3 revealed from the Deck, 1 added at random by the opponent's pick, a search", () => {
  const search = effects(IA.proto)[1];
  assert.equal(search.kind, "IGNITION");
  assert.deepEqual(search.from, ["PZONE"]);
  assert.deepEqual(search.cost, [{ move: "PAY_LP", reasons: ["COST"], amount: 900, player: "OWN" }]);
  const [reveal, add, shuffle] = moves(search);
  assert.deepEqual(reveal, {
    move: "REVEAL",
    reasons: ["EFFECT"],
    cards: { ref: "CHOSEN1" },
    pick: "CHOSEN",
    count: { min: 3, max: 3 },
    card: { archetypes: [ENNEACRAFT] },
    from: { own: ["DECK"] },
    player: "OPPONENT",
  });
  // Among the revealed cards, so from where they were revealed: the Deck, which makes it a search (Ash Blossom can negate it)
  assert.deepEqual(add, {
    move: "TO_HAND",
    reasons: ["EFFECT"],
    cards: { ref: "RANDOM1" },
    pick: "RANDOM",
    count: { min: 1, max: 1 },
    card: { among: [{ ref: "CHOSEN1" }] },
    from: { own: ["DECK"] },
    by: "OPPONENT",
  });
  assert.equal(shuffle.move, "TO_DECK");
  assert.deepEqual(effectCategories(card(IA.proto), search), ["TOHAND", "SEARCH"]);
  assert.deepEqual(search.limit, { count: 1, per: "TURN", shared: "NAME", oath: false, counter: 0 });
});

test("the IA monsters' Quick Effects: what the opponent activates, and a cost that flips this face-down card", () => {
  const quick = (code: number) => effects(code).find((e) => e.kind === "QUICK")!;
  const OPPONENT: Condition = { player: { which: "REASON", is: "OPPONENT" } };
  // A monster effect in the hand: what it is and where, one chain link
  assert.deepEqual(quick(IA.proto).requires, [OPPONENT, { chainLink: { types: ["MONSTER"], from: ["HAND"] } }]);
  // What its effect includes, as Ash Blossom's list says it (drawing adds from the Deck too)
  assert.deepEqual(quick(IA.deftero).requires, [
    OPPONENT,
    {
      any: [
        { chainLink: { declaredFrom: { category: ["TOHAND"], places: ["DECK"] } } },
        { chainLink: { declares: ["DRAW"] } },
      ],
    },
  ]);
  assert.deepEqual(quick(IA.ekto).requires, [OPPONENT, { chainLink: { declares: ["SPECIAL_SUMMON"] } }]);
  assert.deepEqual(quick(IA.trito).requires, [OPPONENT, { chainLink: { declares: ["MSET", "SSET"] } }]);
  assert.deepEqual(quick(IA.enato).requires, [OPPONENT, { chainLink: { from: ["GRAVE", "REMOVED"] } }]);
  for (const code of Object.values(IA)) {
    const effect = quick(code);
    assert.deepEqual(effect.from, ["MZONE"]);
    assert.deepEqual(effect.cost, [
      {
        move: "CHANGE_POSITION",
        reasons: ["COST"],
        cards: { who: "THIS_CARD" },
        pick: "THIS_CARD",
        position: ["FACEUP_DEFENSE"],
        requires: [{ is: { cards: { who: "THIS_CARD" }, filter: { states: ["FACEDOWN"] } } }],
      },
    ]);
  }
});

test("a Special Summon lock from the turn its effect is activated: given on activation, and needing none Summoned before", () => {
  const fromHand = effects(IA.proto).find((e) => e.from?.includes("HAND"))!;
  assert.deepEqual(fromHand.cost, [{ move: "REVEAL", reasons: ["COST"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD", player: "OPPONENT" }]);
  assert.deepEqual(fromHand.onActivation?.[0].effect?.applies, [
    { effect: "CANNOT_SPECIAL_SUMMON", to: { players: "OWN" }, requires: [{ not: { summonPosition: ["FACEDOWN_DEFENSE"] } }] },
  ]);
  assert.deepEqual(fromHand.onActivation?.[0].until, ["END_PHASE"]);
  // Lifted if the activation is negated (ruling: activation-turn-locks-are-oaths; Konami's FAQ)
  assert.equal(fromHand.onActivation?.[0].oath, true);
  assert.deepEqual(fromHand.requires, [
    {
      not: {
        exists: {
          happened: {
            events: ["SPSUMMON_SUCCESS"],
            card: { summonedByPlayer: "OWN", none: [{ positions: ["FACEDOWN_DEFENSE"] }] },
          },
        },
      },
    },
  ]);
  // The same rider with a card exception, after or before the turn, and a lock of places as where they were Summoned from
  const extraDeck = read<{ requires: Condition[] }>(
    "rider",
    "You cannot Special Summon monsters from the Extra Deck the turn you activate this effect , except Synchro Monsters .",
  );
  assert.deepEqual(extraDeck?.requires, [
    {
      not: {
        exists: {
          happened: {
            events: ["SPSUMMON_SUCCESS"],
            card: { summonedByPlayer: "OWN", summonedFrom: ["EXTRA"], none: [{ types: ["SYNCHRO"] }] },
          },
        },
      },
    },
  ]);
  assert.ok(read("rider", "You cannot Special Summon monsters , except Fairy monsters , the turn you activate this effect ."));
  // A lock not on Special Summons isn't checked against the turn yet
  assert.equal(read("rider", "You cannot conduct your Battle Phase the turn you activate this card ."), undefined);
});

test("the Pendulum monsters' Pendulum Effect: an Enneacraft card in the other Pendulum Zone, and less ATK than this card", () => {
  const [, destroy] = effects(54842941);
  assert.deepEqual(destroy.requires, [
    {
      atLeast: 1,
      of: {
        matching: {
          count: 1,
          from: { own: ["PZONE"] },
          card: { archetypes: [ENNEACRAFT], states: ["NOT_SELF"] },
          targetable: false,
        },
      },
    },
  ]);
  // Less, strictly: ATK is a whole number (the script's IsAttackBelow(atk-1))
  assert.deepEqual(moves(destroy)[0].card?.numbers, {
    ATTACK: { max: { subtract: [{ number: "ATTACK", of: { who: "THIS_CARD" } }, 1] } },
  });
});

test("Atori.MAR: its FLIP locks the battle positions of the monsters it did change, and its Quick Effect is on its turn", () => {
  const [, , flip, quick] = effects(54842941);
  assert.equal(flip.kind, "FLIP");
  const [change, lock] = moves(flip);
  assert.equal(change.move, "CHANGE_POSITION");
  assert.deepEqual(change.from, { opponent: ["MZONE"] });
  // Those it changed (the operated group), not every monster it picked: one already face-down wasn't
  assert.deepEqual(lock.cards, { moved: "CHANGE_POSITION" });
  assert.deepEqual(lock.effect?.applies, [{ effect: "CANNOT_CHANGE_POSITION", to: "THIS_CARD" }]);
  assert.deepEqual(quick.requires, [
    { turn: "OWN" },
    { player: { which: "REASON", is: "OPPONENT" } },
    { chainLink: { from: ["ONFIELD"] } },
  ]);
  assert.deepEqual(moves(quick).map((m) => m.move), ["NEGATE_ACTIVATION", "DESTROY"]);
});

test("Enneacraft Release: its GY effect's 'it' is this card, which its condition names", () => {
  const [, gy] = effects(54020393);
  assert.deepEqual(gy.from, ["GRAVE"]);
  assert.deepEqual(gy.cost, [{ move: "BANISH", reasons: ["COST"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }]);
  assert.deepEqual(moves(gy)[0].card, { archetypes: [ENNEACRAFT], states: ["FACEUP"] });
});

test("Enneacraft Reverth: shuffled into the Deck/Extra Deck, drawing as many as went; a cost and a choice of modes", () => {
  const [activate, gy] = effects(80015408);
  const [shuffle, draw] = moves(activate);
  assert.deepEqual(shuffle.card?.originalTypes, ["MONSTER"]);
  assert.deepEqual(draw.amount, { countOf: { moved: "TO_DECK" } });
  assert.deepEqual(gy.cost, [{ move: "BANISH", reasons: ["COST"], cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }]);
  assert.equal(gy.modes?.length, 2);
  // A face-down position the words say decides it: no face-up check on its own face-down monster
  assert.deepEqual(moves(gy)[1].card, { positions: ["FACEDOWN_DEFENSE"], archetypes: [ENNEACRAFT] });
});

test("Enneacraft Reset: placed in the Field Zone, or, if you control Enneapolis, negations instead; up to the Pendulum Zones' count", () => {
  const [activate, gy] = effects(19504025);
  assert.deepEqual(activate.modes, [
    { mode: 1, chosenOn: "RESOLUTION" },
    { mode: 2, chosenOn: "RESOLUTION" },
  ]);
  const [place, negate] = activate.does!;
  assert.deepEqual(place.moves![0].zones, ["FZONE"]);
  assert.deepEqual(negate.requires, [
    {
      atLeast: 1,
      of: {
        matching: { count: 1, from: { own: ["ONFIELD"] }, card: { names: [17621695], states: ["FACEUP"] }, targetable: false },
      },
    },
  ]);
  const inPendulumZones = { countOf: { matching: { count: 1, from: { own: ["PZONE"] }, card: {}, targetable: false } } };
  assert.deepEqual(negate.moves![0].count, { min: 1, max: inPendulumZones });
  assert.deepEqual(moves(gy)[0].count, { min: 1, max: inPendulumZones });
  assert.deepEqual(moves(gy)[0].position, ["FACEDOWN_DEFENSE"]);
});

test("Enneapolis: Pendulum Monster Cards as printed; flipped face-up during the Main Phase; 1 of them returned or placed", () => {
  const [, , toHand, flipped] = effects(17621695);
  assert.deepEqual(moves(toHand)[0].card, { archetypes: [ENNEACRAFT], originalTypes: ["PENDULUM"], states: ["FACEUP"] });
  assert.deepEqual(flipped.requires?.at(-1), { phase: ["MAIN1", "MAIN2"] });
  assert.deepEqual(
    flipped.does?.map((part) => [part.mode, part.moves![0].move, part.moves![0].card]),
    [
      [1, "TO_HAND", { among: [{ who: "EVENT_CARDS" }] }],
      [2, "PLACE", { among: [{ who: "EVENT_CARDS" }] }],
    ],
  );
});

test("previously read cards the shared changes correct: a pick among others is from their places; a face-down position", () => {
  // Crystal Seer: "add 1 of them to your hand" after excavating its Deck is a search (its script: CATEGORY_SEARCH)
  assert.deepEqual(effectCategories(card(82099401), effects(82099401)[0]), ["TOHAND", "SEARCH"]);
  // Sinister Shadow Games: "face-down Defense Position "Shaddoll" monsters you control" were also checked face-up
  assert.ok(!JSON.stringify(moves(effects(77505534)[0])).includes("FACEUP\""));
});
