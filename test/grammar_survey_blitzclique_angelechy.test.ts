// Task 026: Blitzclique & Angelechy survey deck slice (18 cards).
// Covers Angelechy column/adjacent-zone targeting & control shifts, Continuous Spell placement/state triggers,
// player-scoped activation caps, Turn-1 opponent Standby hand-Trap activation, owner-filtered returns & summons;
// Blitzclique Monster-Zone triggers, archetype card-effect destruction triggers/turn-history, modal per-mode cost+target,
// different-name search, Spell Card/effect negation, up-to-that-many destruction, and non-hand monster effect negation;
// Virakam's previous-link Fusion response negation; and Zenna's hand Extra Link Material, controlled-materials check,
// and next-Standby GY recovery.
import assert from "node:assert/strict";
import { test } from "node:test";
import { konamiReader } from "../src/builders/EnglishReader/konamiReader.js";
import type { CardSchema, EffectSchema, Move } from "../src/lib/cardSchema.js";
import { openLibrary } from "../src/lib/library.js";

const library = await openLibrary();

const untagged = <T>(value: T): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value, (key, v) => (key === "$ruled" ? undefined : v)));
const card = (code: number): CardSchema => untagged(konamiReader(library, code, "test"));
const effects = (code: number): EffectSchema[] => card(code).effects ?? [];
const moves = (effect: EffectSchema): Move[] => (effect.does ?? []).flatMap((part) => part.moves ?? []);

const SLICE_CODES = [
  28904860, // Angelechy Bastion
  55393975, // Angelechy Destrier
  54171327, // Angelechy Disturbance
  81797573, // Angelechy Enlisted
  80565021, // Angelechy Opening to e4
  17782288, // Angelechy Problem
  42410161, // Angelechy Shatranga
  64049762, // Blitzclique - Breakaway
  433377, // Blitzclique - Steppleader
  59921227, // Blitzclique Alternator
  23526128, // Blitzclique Return Stroke
  58916810, // Crackle Blitzclique
  11895663, // Emi Blitzclique
  84401954, // Grain Blitzclique
  22912101, // Surge Blitzclique
  10673071, // Virakam, the Divine Spirit of Artifice
  85523502, // Whisker Blitzclique
  7594154, // Zenna's Deceiving Doll Maidens
];

test("all 18 Blitzclique & Angelechy survey cards read cleanly without error or ambiguity", () => {
  for (const code of SLICE_CODES) {
    assert.doesNotThrow(() => card(code), `${code} ${library.cardName(code)}`);
  }
});

test("Angelechy Synchros: column/adjacent targeting, MOVE-as-Continuous-Spell trigger, Continuous Spell rules, and control-change owner summon", () => {
  const bastion = effects(28904860);
  assert.equal(bastion.length, 3);
  assert.equal(bastion[1].event, "MOVE");
  assert.equal(bastion[2].kind, "CONTINUOUS");
  assert.deepEqual(bastion[2].from, ["SZONE"]);

  const destrier = effects(55393975);
  assert.equal(destrier.length, 3);
  assert.deepEqual(moves(destrier[0])[0].card?.none, [{ states: ["SAME_COLUMN"] }]);
  assert.equal(destrier[2].kind, "AUTO");
  assert.equal(destrier[2].event, "CHAIN_SOLVED");
  assert.deepEqual(destrier[2].from, ["SZONE"]);
  assert.equal(moves(destrier[2])[0].move, "DAMAGE");
  assert.equal(moves(destrier[2])[0].amount, 500);

  const shatranga = effects(42410161);
  assert.equal(shatranga.length, 3);
  assert.equal(shatranga[2].kind, "CONTINUOUS");
  assert.equal(shatranga[2].applies?.[0].effect, "CANNOT_ACTIVATE");
  assert.deepEqual(shatranga[2].applies?.[0].to, { players: "OPPONENT" });

  const enlistedCard = card(81797573);
  assert.equal(enlistedCard.summons?.[0].method, "SYNCHRO");
  const enlisted = enlistedCard.effects ?? [];
  assert.equal(enlisted.length, 2);
  assert.deepEqual(moves(enlisted[0])[0].card?.states, ["ADJACENT_COLUMN"]);
  assert.equal(moves(enlisted[0])[1].move, "TAKE_CONTROL");
  assert.equal(moves(enlisted[0])[1].player, "OPPONENT");
  assert.deepEqual(moves(enlisted[0])[1].zones, ["ADJACENT_COLUMNS"]);
  assert.equal(enlisted[1].event, "CONTROL_CHANGED");
  assert.equal(moves(enlisted[1])[1].move, "SPECIAL_SUMMON");
  assert.equal(moves(enlisted[1])[1].ofOwner, true);
});

test("Angelechy Spell/Traps: Disturbance adjacent-zone negation, Opening to e4 Turn-1 hand activation + EMZONE + Synchro lock, Problem owner filter", () => {
  const disturbance = effects(54171327);
  assert.equal(disturbance.length, 2);
  assert.equal(moves(disturbance[0])[0].move, "TAKE_CONTROL");
  assert.equal(moves(disturbance[0])[0].player, "OPPONENT");
  assert.deepEqual(moves(disturbance[0])[0].until, ["END_PHASE"]);
  assert.equal(moves(disturbance[0])[1].move, "GIVE_EFFECT");
  assert.ok(moves(disturbance[0])[1].card?.adjacentTo);

  const opening = effects(80565021);
  assert.equal(opening.length, 2);
  assert.equal(opening[0].kind, "CONDITION");
  assert.equal(opening[0].applies?.[0].effect, "TRAP_ACT_IN_HAND");
  assert.equal(opening[1].kind, "ACTIVATE");
  const openingMoves = moves(opening[1]);
  const spsummon = openingMoves.find((m) => m.move === "SPECIAL_SUMMON");
  assert.deepEqual(spsummon?.card?.numbers?.LEVEL?.is, [2, 7]);
  assert.deepEqual(spsummon?.zones, ["EMZONE"]);
  const lock = openingMoves.find((m) => m.move === "PLAYER_EFFECT");
  assert.deepEqual(lock?.until, ["OWN_NEXT_TURN_END"]);

  const problem = effects(17782288);
  const gyReturn = moves(problem[problem.length - 1])[0];
  assert.equal(gyReturn.move, "TO_DECK");
  assert.equal(gyReturn.card?.owner, "OWN");
});

test("Blitzclique suite: Monster Zone triggers, reveal cost, per-mode cost+target, different-name search, Spell activation negate, Whisker turn-history & up-to-that-many", () => {
  for (const code of [58916810, 11895663, 84401954, 22912101]) {
    const effs = effects(code);
    assert.equal(effs.length, 2, `${code}`);
    assert.deepEqual(effs[1].from, ["MZONE"], `${code} Monster Zone trigger`);
  }
  const emi = effects(11895663);
  assert.equal(emi[0].cost?.[0].move, "REVEAL");

  const breakaway = effects(64049762);
  assert.equal(breakaway.length, 2);
  assert.equal(breakaway[0].modes?.length, 2);
  assert.equal(breakaway[0].modes?.[1].cost?.[0].move, "TO_HAND");
  assert.equal(breakaway[0].targets, true);
  assert.equal(breakaway[1].event, "DESTROYED");

  const steppleader = effects(433377);
  assert.equal(steppleader[1].event, "DESTROYED");

  const alternator = effects(59921227);
  const searchMove = moves(alternator[2])[0];
  assert.equal(searchMove.card?.relations?.[0].property, "NAME");

  const returnStroke = effects(23526128);
  assert.equal(returnStroke[2].event, "CHAINING");

  const whisker = effects(85523502);
  assert.equal(whisker.length, 2);
  assert.equal(whisker[0].kind, "QUICK");
  assert.equal(moves(whisker[0])[1].move, "DESTROY");
  assert.equal(whisker[1].event, "CHAINING");
});

test("Virakam & Zenna's Deceiving Doll Maidens: previous-link Fusion response, hand Extra Link Material, controlled-materials check, next-Standby recovery", () => {
  const virakam = effects(10673071);
  assert.equal(virakam.length, 3);
  assert.equal(virakam[2].kind, "QUICK");
  assert.equal(virakam[2].event, "CHAINING");
  const negateMove = moves(virakam[2]).find((m) => m.move === "NEGATE_EFFECT");
  assert.ok(negateMove);

  const zenna = effects(7594154);
  assert.equal(zenna.length, 3);
  assert.equal(zenna[0].kind, "CONDITION");
  assert.equal(zenna[0].applies?.[0].effect, "EXTRA_LINK_MATERIAL");
  assert.deepEqual(zenna[0].from, ["EXTRA"]);
  assert.equal(zenna[1].event, "SPSUMMON_SUCCESS");
  assert.equal(zenna[1].modes?.length, 2);
  assert.deepEqual(moves(zenna[1])[1].from, { own: ["EXTRA"] });
  assert.equal(zenna[2].event, "PHASE_STANDBY");
  assert.deepEqual(zenna[2].from, ["GRAVE"]);
});
