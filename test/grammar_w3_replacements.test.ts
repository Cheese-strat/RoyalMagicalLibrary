// Task 008: remaining non-destruction replacements — SEND_REPLACE (Madolche Chateau, Neos Fusion),
// DAMAGE_REPLACE & REVERSE_DAMAGE (Black-Winged Dragon, Muscle Medic, Rainbow Life),
// and Draw Phase normal draw replacements on PREDRAW (Gearbreed, Freed, Astral Force, Sylvan Waterslide).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { finishEffect } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceCounters, replaceNames } from "../src/builders/EnglishReader/parts.js";
import type { Draft, Sentence } from "../src/builders/EnglishReader/phrases.js";
import type { CardSchema, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));

const read = <T>(kind: string, text: string, code = 0): T | undefined =>
  readingWith(library.rulings, () => {
    const named = replaceNames(library, text);
    if (!("text" in named)) return undefined;
    const r = reader.read<T>(kind, replaceCounters(library, code, named.text));
    return "value" in r ? untagged(r.value) : undefined;
  });

const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];

test("Madolche Chateau (14001430): SEND_REPLACE with choice on REPLACED_CARDS", () => {
  const [, , sendReplace] = effects(14001430);
  assert.equal(sendReplace.kind, "AUTO");
  assert.equal(sendReplace.event, "SEND_REPLACE");
  assert.equal(sendReplace.eventOf, "ANY");
  assert.deepEqual(sendReplace.from, ["FZONE"]);
  assert.deepEqual(sendReplace.replaces, {
    card: { controller: "OWN", places: ["GRAVE"], types: ["MONSTER"], reasons: ["EFFECT"] },
    to: ["DECK"],
    count: "EACH",
  });
  assert.deepEqual(sendReplace.requires, [
    { chainLink: { card: { archetypes: [0x71], types: ["MONSTER"] } } },
  ]);
  assert.equal(sendReplace.does![0].optional, true);
  assert.deepEqual(sendReplace.does![0].moves, [
    { move: "TO_HAND", reasons: ["EFFECT", "REPLACE"], cards: { who: "REPLACED_CARDS" } },
  ]);
});

test("Neos Fusion (14088859): composite DESTROY_REPLACE + SEND_REPLACE into Extra Deck by its own effect", () => {
  const sentence = read<Sentence>(
    "sentence",
    'If a Fusion Monster(s) you control that mentions "Elemental HERO Neos" as material would be destroyed by battle or card effect, or shuffled into the Extra Deck by its own effect, you can banish this card from your GY instead.',
    14088859,
  );
  assert.ok(sentence?.effects && sentence.effects.length === 2);
  const ctx = {
    kind: "SPELL" as const,
    subType: "NORMAL",
    pendulum: false,
  };
  const [destroyRep, sendRep] = readingWith(library.rulings, () =>
    sentence.effects!.map((draft) => untagged(finishEffect(draft, ctx))),
  );

  // Twin 1: DESTROY_REPLACE from GY (matches c14088859.lua e2)
  assert.equal(destroyRep.kind, "AUTO");
  assert.equal(destroyRep.event, "DESTROY_REPLACE");
  assert.equal(destroyRep.eventOf, "ANY");
  assert.deepEqual(destroyRep.from, ["GRAVE"]);
  assert.deepEqual(destroyRep.replaces, {
    card: {
      controller: "OWN",
      places: ["MZONE"],
      states: ["FACEUP"],
      types: ["FUSION"],
      listsAsMaterial: [89943723],
      reasons: ["BATTLE", "EFFECT"],
    },
    count: "ALL",
  });
  assert.equal(destroyRep.does![0].optional, true);
  assert.deepEqual(destroyRep.does![0].moves, [
    { move: "BANISH", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" },
  ]);

  // Twin 2: SEND_REPLACE into Extra Deck by its own effect from GY (matches c14088859.lua e3)
  assert.equal(sendRep.kind, "AUTO");
  assert.equal(sendRep.event, "SEND_REPLACE");
  assert.equal(sendRep.eventOf, "ANY");
  assert.deepEqual(sendRep.from, ["GRAVE"]);
  assert.deepEqual(sendRep.replaces, {
    card: {
      controller: "OWN",
      places: ["MZONE"],
      states: ["FACEUP"],
      types: ["FUSION"],
      listsAsMaterial: [89943723],
      reasons: ["EFFECT"],
    },
    to: ["EXTRA"],
    count: "ALL",
  });
  assert.deepEqual(sendRep.requires, [
    { same: [{ who: "CHAIN_LINK_CARD" }, { who: "REPLACED_CARDS" }] },
  ]);
  assert.equal(sendRep.does![0].optional, true);
  assert.deepEqual(sendRep.does![0].moves, [
    { move: "BANISH", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" },
  ]);
});

test("Black-Winged Dragon (9012916): DAMAGE_REPLACE placing a Black Feather Counter", () => {
  const draft = read<Draft>(
    "effect",
    "If you would take damage from a card effect, place 1 Black Feather Counter on this card instead.",
    9012916,
  );
  assert.ok(draft);
  const finished = readingWith(library.rulings, () =>
    untagged(
      finishEffect(draft, {
        kind: "MONSTER",
        pendulum: false,
      }),
    ),
  );
  assert.equal(finished.kind, "AUTO");
  assert.equal(finished.event, "DAMAGE_REPLACE");
  assert.equal(finished.eventOf, "ANY");
  assert.deepEqual(finished.from, ["MZONE"]);
  assert.deepEqual(finished.replaces, {
    damage: { player: "OWN", reasons: ["EFFECT"] },
  });
  assert.equal(finished.does![0].optional, false);
  assert.deepEqual(finished.does![0].moves, [
    {
      move: "ADD_COUNTER",
      cards: { who: "THIS_CARD" },
      pick: "THIS_CARD",
      counter: "0x10",
      amount: 1,
    },
  ]);
});

test("Muscle Medic (4848423): REVERSE_DAMAGE continuous rule for both players in its battle", () => {
  const [rule] = effects(4848423);
  assert.equal(rule.kind, "CONTINUOUS");
  assert.deepEqual(rule.from, ["MZONE"]);
  assert.deepEqual(rule.applies, [
    {
      effect: "REVERSE_DAMAGE",
      to: { players: "BOTH" },
      requires: [
        { reasons: ["BATTLE"] },
        {
          any: [
            { same: [{ who: "ATTACKER" }, { who: "THIS_CARD" }] },
            { same: [{ who: "ATTACK_TARGET" }, { who: "THIS_CARD" }] },
          ],
        },
      ],
    },
  ]);
});

test("Rainbow Life (34002992): Trap activation applying lingering REVERSE_DAMAGE until end of turn", () => {
  const [act] = effects(34002992);
  assert.equal(act.kind, "ACTIVATE");
  assert.equal(act.cost?.length, 1);
  assert.equal(act.cost![0].move, "DISCARD");
  const move = act.does![0].moves![0];
  assert.equal(move.move, "PLAYER_EFFECT");
  assert.deepEqual(move.until, ["END_PHASE"]);
  assert.deepEqual(move.effect?.applies, [
    {
      effect: "REVERSE_DAMAGE",
      to: { players: "OWN" },
      requires: [{ reasons: ["BATTLE", "EFFECT"] }],
    },
  ]);
});

test("Gearbreed (27979109): PREDRAW TRIGGER replacing normal draw", () => {
  const [, predraw] = effects(27979109);
  assert.equal(predraw.kind, "TRIGGER");
  assert.equal(predraw.event, "PREDRAW");
  assert.equal(predraw.eventOf, "ANY");
  assert.equal(predraw.mandatory, false);
  assert.equal(predraw.speed, 1);
  assert.deepEqual(predraw.from, ["SZONE"]);
  assert.deepEqual(predraw.replaces, { normalDraw: true });
  assert.deepEqual(predraw.requires, [{ turn: "OWN" }]);
});

test("PREDRAW normal draw replacements on Freed (49681811) and Rank-Up-Magic Astral Force (45950291)", () => {
  const freed = read<Draft>(
    "effect",
    "During your Draw Phase, instead of conducting your normal draw: You can add 1 Level 4 or lower Warrior monster from your Deck to your hand.",
    49681811,
  );
  assert.ok(freed);
  assert.deepEqual(freed.events, ["PREDRAW"]);
  assert.deepEqual(freed.replaces, { normalDraw: true });

  const astral = read<Draft>(
    "effect",
    "During your Draw Phase, if this card is in your GY, instead of conducting your normal draw: You can add this card from your GY to your hand.",
    45950291,
  );
  assert.ok(astral);
  assert.deepEqual(astral.events, ["PREDRAW"]);
  assert.deepEqual(astral.replaces, { normalDraw: true });
  assert.deepEqual(astral.where, ["GRAVE"]);
});
