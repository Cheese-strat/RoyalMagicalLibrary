// Task 003 schema extensions: ACTIVATED_THIS_TURN, COST_REPLACE (MoveName[] + itself: true), CardFilter.equipped,
// and Runick SKIP_BP (until: ["NEXT_OWN_BATTLE_PHASE"]) + EMZONE.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { type Context, finishEffect, prune } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import { replaceNames } from "../src/builders/EnglishReader/parts.js";
import { type Draft, SOFT } from "../src/builders/EnglishReader/phrases.js";
import type { CardFilter, CardSchema, EffectSchema } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";
import { readingWith, textAlone } from "../src/lib/ruled.js";

const library = await openLibrary();
const reader = new Reader(GRAMMAR);

const PENDULUM: Context = { kind: "MONSTER", extraDeck: false, pendulum: true };
const CONT_SPELL: Context = { kind: "SPELL", subType: "CONTINUOUS", extraDeck: false, pendulum: false };
const TRAP: Context = { kind: "TRAP", subType: "NORMAL", extraDeck: false, pendulum: false };

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));

const read = <T>(kind: string, text: string): T | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<T>(kind, text);
    return "value" in r ? untagged(r.value) : undefined;
  });

const effect = (text: string, context: Context = PENDULUM): EffectSchema | undefined =>
  readingWith(library.rulings, () => {
    const r = reader.read<Draft>("effect", text);
    return "value" in r ? untagged(prune(finishEffect(r.value, context))) : undefined;
  });

const card = (code: number): CardSchema => konamiReader(library, code, "test");

const resolveSentence = (text: string): string => {
  const replaced = replaceNames(library, text);
  assert.ok("text" in replaced);
  return replaced.text;
};

// ---- 1. CardFilter.states: "ACTIVATED_THIS_TURN" ----

test('CardFilter.states "ACTIVATED_THIS_TURN" unblocks Foucault\'s Cannon (43785278) and Predaplant Spider Orchid (30537973)', () => {
  const expectedReq = [{ is: { cards: { who: "THIS_CARD" }, filter: { states: ["ACTIVATED_THIS_TURN"] } } }];

  const foucault = card(43785278);
  assert.equal(foucault.effects?.length, 1);
  assert.deepEqual([foucault.effects![0].kind, foucault.effects![0].from], ["TRIGGER", ["PZONE"]]);
  assert.deepEqual(foucault.effects![0].requires, expectedReq);
  assert.doesNotThrow(() => textAlone(foucault));

  const orchid = card(30537973);
  assert.equal(orchid.effects?.length, 2);
  assert.deepEqual([orchid.effects![0].kind, orchid.effects![0].from], ["IGNITION", ["PZONE"]]);
  assert.deepEqual(orchid.effects![0].requires, expectedReq);
  assert.doesNotThrow(() => textAlone(orchid));
});

test('"if this card was activated this turn" reads sentence effects on Monkeyboard, Masquerade, Giant Ballgame, and Stand Up Centur-Ion!', () => {
  const expectedReq = [{ is: { cards: { who: "THIS_CARD" }, filter: { states: ["ACTIVATED_THIS_TURN"] } } }];

  const monkeyboard = effect(
    resolveSentence('During your Main Phase, if this card was activated this turn: You can add 1 Level 4 or lower "Performapal" monster from your Deck to your hand.'),
    PENDULUM,
  )!;
  assert.deepEqual([monkeyboard.kind, monkeyboard.requires], ["IGNITION", expectedReq]);

  const masquerade = effect(
    resolveSentence('During your Main Phase, if this card was activated this turn: You can send 1 "Lunalight" monster from your Deck to the GY.'),
    CONT_SPELL,
  )!;
  assert.deepEqual([masquerade.kind, masquerade.requires], ["IGNITION", expectedReq]);

  const ballgame = effect(
    resolveSentence('During your Main Phase, if this card was activated this turn: You can Special Summon 1 Level 6 or lower Insect monster from your GY.'),
    CONT_SPELL,
  )!;
  assert.deepEqual([ballgame.kind, ballgame.requires], ["IGNITION", expectedReq]);

  const centurion = effect(
    resolveSentence('During your Main Phase, if this card was activated this turn: You can send 1 card from your hand to the GY; place 1 "Centur-Ion" monster from your Deck in your Spell & Trap Zone as a face-up Continuous Trap.'),
    { kind: "SPELL", subType: "FIELD", extraDeck: false, pendulum: false },
  )!;
  assert.deepEqual([centurion.kind, centurion.requires], ["IGNITION", expectedReq]);
});

// ---- 2. Replacement COST_REPLACE: cost union & itself: true ----

test('Revealer of the Ice Barrier (18319762) reads full card: Tribute Summon lock + WATER lock + multi-cost COST_REPLACE', () => {
  const revealer = card(18319762);
  assert.equal(revealer.effects?.length, 3);

  // Sentence 1: While you control another "Ice Barrier" monster, your opponent cannot Tribute Summon.
  const [lock, summon, replace] = revealer.effects!;
  assert.equal(lock.kind, "CONTINUOUS");
  assert.deepEqual(lock.applies, [
    { effect: "CANNOT_SUMMON", to: { players: "OPPONENT" }, requires: [{ summonType: ["ADVANCE"] }] },
    { effect: "CANNOT_MSET", to: { players: "OPPONENT" }, requires: [{ summonType: ["ADVANCE"] }] },
  ]);

  // Sentence 3: discard 1 -> Special Summon 1 Ice Barrier Tuner, WATER lock
  assert.equal(summon.kind, "IGNITION");
  assert.deepEqual(summon.categories, ["SPECIAL_SUMMON"]);

  // Sentence 4: COST_REPLACE with cost: ["DISCARD", "TO_GRAVE"], no card-ID script flags
  assert.deepEqual([replace.kind, replace.event, replace.from], ["UNCLASSIFIED", "COST_REPLACE", ["GRAVE"]]);
  assert.deepEqual(replace.replaces, {
    cost: ["DISCARD", "TO_GRAVE"],
    card: { places: ["HAND"] },
    forEffect: { player: "OWN", card: { archetypes: [0x2f], types: ["MONSTER"] } },
    count: { min: 1, max: 1 },
  });
  assert.deepEqual(replace.limit, { count: 1, per: "TURN", shared: "NAME", oath: false, counter: 1 });
  assert.deepEqual(replace.does?.[0]?.moves, [{ move: "BANISH", cards: { who: "THIS_CARD" }, pick: "THIS_CARD" }]);
  assert.doesNotThrow(() => textAlone(revealer));
});

test('"would Tribute itself to activate its effect" emits itself: true (Cosmic Flare 84012625)', () => {
  const flare = effect(
    resolveSentence(
      'If a "Stardust" Synchro Monster you control would Tribute itself to activate its effect, you can banish this card from your GY instead.',
    ),
    TRAP,
  )!;
  assert.deepEqual(flare.replaces, {
    cost: "TRIBUTE",
    itself: true,
    forEffect: {
      player: "OWN",
      card: { archetypes: [0xa3], types: ["SYNCHRO"], controller: "OWN", states: ["FACEUP"], places: ["MZONE"] },
    },
    count: "ALL",
  });
  assert.deepEqual(flare.from, ["GRAVE"]);
});

// ---- 3. CardFilter.equipped ----

test('CardFilter.equipped: Fateful Adventure (39568067) S1, Plunder Patrollship Lys (18832779), and Disarmament (20727787)', () => {
  const adv = effect(
    "Once per turn, the first time a monster you control equipped with an Equip Spell would be destroyed by battle, it is not destroyed.",
    CONT_SPELL,
  )!;
  assert.equal(adv.kind, "CONTINUOUS");
  assert.deepEqual(adv.limit, SOFT);
  assert.deepEqual(adv.applies, [
    {
      effect: "INDESTRUCTABLE_COUNT",
      to: { places: { own: ["MZONE"] } },
      cards: { equipped: { types: ["EQUIP"], allTypes: ["SPELL"] } },
      value: 1,
      requires: [{ reasons: ["BATTLE"] }],
    },
  ]);

  // Plunder Patrollship Lys reads full card; Part 3 optional Deck search checks equipped with a "Plunder Patroll" card
  const lys = card(18832779);
  assert.equal(lys.effects?.length, 2);
  const part3 = lys.effects![1].does![2];
  assert.deepEqual([part3.link, part3.optional], ["THEN", true]);
  assert.deepEqual(part3.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { equipped: { archetypes: [0x13f] } } } },
  ]);
  assert.doesNotThrow(() => textAlone(lys));

  // Disarmament reads full card with Equip Card noun
  const disarmament = card(20727787);
  assert.deepEqual(disarmament.effects![0].does![0].moves![0].card, { types: ["EQUIP"], states: ["FACEUP"] });
  assert.deepEqual(textAlone(disarmament).effects![0].does![0].moves![0].card, { types: ["EQUIP"] });
});

test('equippedFilter and conditionClause forms parse Equip Card, Equip Spell, named cards, and negated checks cleanly', () => {
  assert.deepEqual(read<CardFilter>("cardPostMod", "equipped with an Equip Card"), { equipped: {} });
  assert.deepEqual(read<CardFilter>("cardPostMod", "equipped with an Equip Spell"), {
    equipped: { types: ["EQUIP"], allTypes: ["SPELL"] },
  });
  assert.deepEqual(read<CardFilter>("cardPostMod", resolveSentence('equipped with a "Fiendsmith" Equip Spell')), {
    equipped: { archetypes: [0x1b0], types: ["EQUIP"], allTypes: ["SPELL"] },
  });
  assert.deepEqual(read<CardFilter>("cardPostMod", resolveSentence('equipped with "Evil Eye of Selene"')), {
    equipped: { names: [44133040] },
  });
  assert.deepEqual(read<CardFilter>("cardPostMod", "equipped with a Fusion Monster"), {
    equipped: { types: ["FUSION"] },
  });

  // Condition forms (Hu-Li S1, Fiendsmith's Rextremende)
  const equippedRule = effect("If this card is equipped with an Equip Card, this card cannot be destroyed by battle.")!;
  assert.deepEqual(equippedRule.requires, [
    { is: { cards: { who: "THIS_CARD" }, filter: { equipped: {} } } },
  ]);
  const notEquippedRule = effect(
    "If this card is not equipped with an Equip Card, you take no damage from battles involving this card.",
  )!;
  assert.deepEqual(notEquippedRule.requires, [
    { not: { is: { cards: { who: "THIS_CARD" }, filter: { equipped: {} } } } },
  ]);
  const bareWhile = effect(
    resolveSentence('Unaffected by card effects, while equipped with a "Fiendsmith" Equip Spell.'),
  )!;
  assert.deepEqual(bareWhile.requires, [
    {
      is: {
        cards: { who: "THIS_CARD" },
        filter: { equipped: { archetypes: [0x1b0], types: ["EQUIP"], allTypes: ["SPELL"] } },
      },
    },
  ]);
});

// ---- 4. Runick SKIP_BP (NEXT_OWN_BATTLE_PHASE) & EMZONE ----

test('Runick Quick-Play Spells read full cards with SKIP_BP in resolution (ANDTail, NEXT_OWN_BATTLE_PHASE) and EMZONE', () => {
  const skipMove = {
    move: "PLAYER_EFFECT",
    player: "OWN",
    until: ["NEXT_OWN_BATTLE_PHASE"],
    effect: {
      kind: "CONTINUOUS",
      fromProcedure: false,
      inSummons: false,
      mandatory: false,
      targets: false,
      offered: { own: [], opponent: [] },
      applies: [{ effect: "SKIP_BP", to: { players: "OWN" } }],
    },
  };

  for (const code of [31562086, 20618850, 30430448, 94445733, 68957034, 93229151]) {
    const runick = card(code);
    assert.equal(runick.effects?.length, 1);
    const [eff] = runick.effects!;
    assert.equal(eff.onActivation, undefined, `${code}: SKIP_BP must not be in onActivation`);
    const lastPart = eff.does!.at(-1)!;
    assert.deepEqual([lastPart.link, lastPart.mode, lastPart.optional], ["AND", undefined, false]);
    assert.deepEqual(lastPart.moves, [skipMove]);

    // Mode 2 is Special Summon 1 "Runick" monster from Extra Deck to Extra Monster Zone (EMZONE)
    const mode2 = eff.does!.find((p) => p.mode === 2)!;
    assert.deepEqual(mode2.moves![0].zones, ["EMZONE"]);
    assert.deepEqual(mode2.moves![0].from, { own: ["EXTRA"] });
    assert.doesNotThrow(() => textAlone(runick));
  }

  // Runick Freezing Curses (30430448): Mode 1 targets Effect Monster + END_PHASE negate + banish top 3
  const curses = card(30430448).effects![0];
  assert.deepEqual([curses.targets, curses.flags], [true, ["CARD_TARGET"]]);
  assert.equal(curses.does![0].moves![0].pick, "TARGETED");
  assert.deepEqual(curses.does![0].moves![0].card, { types: ["EFFECT"], states: ["FACEUP"] });
  assert.equal(curses.does![1].link, "THEN");
  assert.deepEqual(curses.does![1].moves![0].count, { min: 3, max: 3 });

  // Runick Flashing Fire (68957034): Mode 1 targets Special Summoned monster
  const fire = card(68957034).effects![0];
  assert.deepEqual(fire.does![0].moves![0].card, { summonedBy: ["SPECIAL"] });

  // Runick Golden Droplet (20618850): opponent draws 1, then you banish top 4 of their Deck
  const droplet = card(20618850).effects![0];
  assert.deepEqual(droplet.does![0].moves, [{ move: "DRAW", amount: 1, player: "OPPONENT" }]);
  assert.deepEqual(droplet.does![1].moves![0].count, { min: 4, max: 4 });

  // Runick Smiting Storm (93229151): variable top-of-opponent-Deck banish up to opponent's field count
  const storm = card(93229151).effects![0];
  assert.deepEqual(storm.does![0].moves![0].count, {
    min: 1,
    max: { countOf: { matching: { count: 1, from: { opponent: ["ONFIELD"] }, card: {}, targetable: false } } },
  });
});
