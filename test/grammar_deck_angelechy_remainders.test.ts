// Task 073: Angelechy STOPPED Remainders (5 cards).
// Covers column-distance post-modifiers & per-Chain activation caps (Castellan),
// scaled card-count granted effects, OPPO_SELECT_SPSUMMON_ZONE & OPT Set-turn Trap activation (Endgame Problem),
// plural different-names-than-SZONE picks, CHOOSE + opponent MZONE Special Summon + Continuous Spell PLACE,
// and post-Deck shuffle places (Opposition),
// mandatory "Activate this effect;" with each-player negated Extra Deck Special Summon, material locks,
// Extra Deck leave-field redirect, and "targets this card for an attack" trigger (Seneschal),
// and range-threshold "Apply this effect based on the number of ..." (Verdict).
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

const TARGET_CODES = [
  50284408, // Angelechy Castellan
  12845564, // Angelechy Endgame Problem
  86457955, // Angelechy Opposition
  86673403, // Angelechy Seneschal
  48340269, // Angelechy Verdict
];

test("all 5 Angelechy remainder cards read completely with 0 ambiguities", () => {
  for (const code of TARGET_CODES) {
    assert.doesNotThrow(() => card(code), `${code} ${library.cardName(code)}`);
  }
});

test("50284408 Angelechy Castellan: column-distance target filter, Continuous Spell placement trigger, and 1-per-Chain activation cap", () => {
  const effs = effects(50284408);
  assert.equal(effs.length, 3);

  // e1: Ignition banish targeting adjacent-column monster or 2-columns-away S&T
  assert.equal(effs[0].kind, "IGNITION");
  assert.equal(effs[0].targets, true);
  const banish = moves(effs[0])[0];
  assert.equal(banish.move, "BANISH");
  assert.deepEqual(banish.card?.anyOf, [
    { states: ["ADJACENT_COLUMN"], places: ["MZONE"] },
    { states: ["COLUMN_DISTANCE_2"], places: ["SZONE"] },
  ]);

  // e2: MOVE trigger when placed in S&T Zone as Continuous Spell
  assert.equal(effs[1].kind, "TRIGGER");
  assert.equal(effs[1].event, "MOVE");
  assert.equal(moves(effs[1])[0].move, "TO_GRAVE");

  // e3: Continuous per-Chain activation cap while treated as Continuous Spell
  assert.equal(effs[2].kind, "CONTINUOUS");
  assert.deepEqual(effs[2].from, ["SZONE"]);
  assert.equal(effs[2].applies?.length, 2);
  assert.equal(effs[2].applies?.[0].effect, "CANNOT_ACTIVATE");
  assert.deepEqual(effs[2].applies?.[0].to, { players: "OWN" });
  assert.deepEqual(effs[2].applies?.[0].requires, [
    { compare: { value: { activations: { player: "OWN", inChain: true } }, is: "AT_LEAST", to: 1 } },
  ]);
  assert.deepEqual(effs[2].applies?.[1].to, { players: "OPPONENT" });
  assert.deepEqual(effs[2].applies?.[1].requires, [
    { compare: { value: { activations: { player: "OPPONENT", inChain: true } }, is: "AT_LEAST", to: 1 } },
  ]);
});

test("12845564 Angelechy Endgame Problem: 5 scaled effects gated by Angelechy Monster Cards in S&T Zone", () => {
  const effs = effects(12845564);
  // ACTIVATE + 5 gained effects (1+, 2+, 3+, 4+, 5)
  assert.equal(effs.length, 6);
  assert.equal(effs[0].kind, "ACTIVATE");

  // 1+: Opponent Standby Phase draw 1
  assert.equal(effs[1].kind, "TRIGGER");
  assert.equal(effs[1].event, "PHASE_STANDBY");
  assert.equal(moves(effs[1])[0].move, "DRAW");
  assert.deepEqual(effs[1].requires?.[0], {
    atLeast: 1,
    of: {
      matching: {
        count: 1,
        from: { own: ["SZONE"] },
        card: { archetypes: [0x1e2], originalTypes: ["MONSTER"], states: ["FACEUP"] },
        targetable: false,
      },
    },
  });

  // 2+: Opponent Special Summon zone selection
  assert.equal(effs[2].kind, "CONTINUOUS");
  assert.deepEqual(effs[2].applies, [{ effect: "OPPO_SELECT_SPSUMMON_ZONE", to: { players: "OPPONENT" } }]);

  // 3+: OPT activate 1 Angelechy Trap Card the turn it was Set
  assert.equal(effs[3].kind, "CONTINUOUS");
  assert.equal(effs[3].limit?.count, 1);
  assert.equal(effs[3].applies?.[0].effect, "TRAP_ACT_IN_SET_TURN");
  assert.deepEqual(effs[3].applies?.[0].cards, { archetypes: [0x1e2], types: ["TRAP"] });
  assert.ok(effs[3].flags?.includes("SET_AVAILABLE"));

  // 4+: Opponent Special Summon trigger -> banish
  assert.equal(effs[4].kind, "TRIGGER");
  assert.equal(effs[4].event, "SPSUMMON_SUCCESS");
  assert.equal(moves(effs[4])[0].move, "BANISH");

  // 5: Ignition Special Summon 1 Angelechy monster from Extra Deck
  assert.equal(effs[5].kind, "IGNITION");
  assert.equal(moves(effs[5])[0].move, "SPECIAL_SUMMON");
  assert.deepEqual(moves(effs[5])[0].from, { own: ["EXTRA"] });
});

test("86457955 Angelechy Opposition: CHOOSE 2 with different names than S&T Zone, opponent MZONE summon + Continuous Spell placement, and GY shuffle", () => {
  const effs = effects(86457955);
  assert.equal(effs.length, 2);

  // e1: Activate -> CHOOSE 2, SPECIAL_SUMMON 1 to opponent MZONE, PLACE the other as Continuous Spell
  assert.equal(effs[0].kind, "ACTIVATE");
  const e1Moves = moves(effs[0]);
  assert.equal(e1Moves[0].move, "CHOOSE");
  assert.deepEqual(e1Moves[0].count, { min: 2, max: 2 });
  assert.deepEqual(e1Moves[0].card?.relations, [
    { property: "NAME", differsFrom: { all: { from: { own: ["SZONE"] }, card: {} } } },
  ]);
  assert.equal(e1Moves[1].move, "SPECIAL_SUMMON");
  assert.equal(e1Moves[1].player, "OPPONENT");
  assert.deepEqual(e1Moves[1].zones, ["MZONE"]);
  assert.equal(e1Moves[2].move, "PLACE");
  assert.deepEqual(e1Moves[2].zones, ["SZONE"]);
  assert.equal(e1Moves[3].move, "GIVE_EFFECT");
  assert.deepEqual(e1Moves[3].cards, { ref: "ALL1" });
  assert.equal(e1Moves[3].effect?.applies?.[0].effect, "CHANGE_TYPE");

  // e2: GY Ignition -> banish self; shuffle up to 5 Angelechy cards from GY/banishment except self
  assert.equal(effs[1].kind, "IGNITION");
  assert.deepEqual(effs[1].from, ["GRAVE"]);
  const shuffle = moves(effs[1])[0];
  assert.equal(shuffle.move, "TO_DECK");
  assert.deepEqual(shuffle.count, { min: 1, max: 5 });
  assert.deepEqual(shuffle.from, { own: ["GRAVE", "REMOVED"] });
  assert.deepEqual(shuffle.card?.none, [{ names: [86457955] }]);
});

test("86673403 Angelechy Seneschal: mandatory Activate-this-effect trigger, each-player negated summon + material lock + Extra Deck redirect, and attack target trigger", () => {
  const effs = effects(86673403);
  assert.equal(effs.length, 2);

  // e1: Mandatory SPSUMMON_SUCCESS trigger
  assert.equal(effs[0].kind, "TRIGGER");
  assert.equal(effs[0].mandatory, true);
  assert.equal(effs[0].event, "SPSUMMON_SUCCESS");
  assert.equal(effs[0].eventOf, "SELF");
  assert.equal(effs[0].does?.length, 3);
  assert.equal(effs[0].does?.[0].optional, true);
  assert.equal(effs[0].does?.[0].moves?.[0].move, "SPECIAL_SUMMON");
  assert.equal(effs[0].does?.[0].moves?.[1].move, "GIVE_EFFECT");
  assert.equal(effs[0].does?.[1].decides, "OPPONENT");
  assert.equal(effs[0].does?.[1].moves?.[0].move, "SPECIAL_SUMMON");
  assert.equal(effs[0].does?.[1].moves?.[0].player, "OPPONENT");
  const restrictionMoves = effs[0].does?.[2].moves ?? [];
  assert.ok(
    restrictionMoves.some((m) =>
      m.effect?.applies?.some((a) => a.effect === "CANNOT_BE_XYZ_MATERIAL"),
    ),
  );
  assert.ok(
    restrictionMoves.some((m) =>
      m.effect?.applies?.some((a) => a.effect === "CANNOT_BE_LINK_MATERIAL"),
    ),
  );
  assert.ok(
    restrictionMoves.some((m) =>
      m.effect?.applies?.some((a) => a.effect === "LEAVE_FIELD_REDIRECT" && a.value === "LOCATION_DECK"),
    ),
  );

  // e2: Mandatory attack-target trigger -> negate attack & give control
  assert.equal(effs[1].kind, "TRIGGER");
  assert.equal(effs[1].mandatory, true);
  assert.equal(effs[1].event, "ATTACK_ANNOUNCE");
  const e2Moves = moves(effs[1]);
  assert.equal(e2Moves[0].move, "NEGATE_ATTACK");
  assert.equal(e2Moves[1].move, "TAKE_CONTROL");
  assert.equal(e2Moves[1].player, "OPPONENT");
});

test("48340269 Angelechy Verdict: range-threshold Activate effect (1 to 4 / 5+) and GY send + Continuous Spell placement", () => {
  const effs = effects(48340269);
  assert.equal(effs.length, 2);

  // e1: ACTIVATE with 1..4 negate and 5+ banish-all branches
  assert.equal(effs[0].kind, "ACTIVATE");
  assert.equal(effs[0].does?.length, 2);
  const branch1Reqs = effs[0].does?.[0].requires ?? [];
  assert.equal(branch1Reqs.length, 2);
  assert.equal((branch1Reqs[0] as { compare: { is: string; to: number } }).compare.is, "AT_LEAST");
  assert.equal((branch1Reqs[0] as { compare: { is: string; to: number } }).compare.to, 1);
  assert.equal((branch1Reqs[1] as { compare: { is: string; to: number } }).compare.is, "AT_MOST");
  assert.equal((branch1Reqs[1] as { compare: { is: string; to: number } }).compare.to, 4);
  assert.equal(effs[0].does?.[0].moves?.[0].move, "GIVE_EFFECT");

  const branch2Reqs = effs[0].does?.[1].requires ?? [];
  assert.equal(branch2Reqs.length, 1);
  assert.equal((branch2Reqs[0] as { compare: { is: string; to: number } }).compare.is, "AT_LEAST");
  assert.equal((branch2Reqs[0] as { compare: { is: string; to: number } }).compare.to, 5);
  assert.equal(effs[0].does?.[1].moves?.[0].move, "BANISH");

  // e2: GY Quick Effect -> banish self; send 1 Angelechy card, then optionally place 1 with different name from Extra Deck
  assert.equal(effs[1].kind, "QUICK");
  assert.deepEqual(effs[1].from, ["GRAVE"]);
  const e2Moves = moves(effs[1]);
  assert.equal(e2Moves[0].move, "TO_GRAVE");
  assert.equal(e2Moves[1].move, "PLACE");
  assert.deepEqual(e2Moves[1].card?.relations, [
    { property: "NAME", differsFrom: { all: { from: { own: ["SZONE"] }, card: {} } } },
  ]);
});
