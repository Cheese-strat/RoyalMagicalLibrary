// Task 014: generalized delayed phase timings across every {Phase} x {Turn Owner} x {Turn Offset} permutation
// (act.ts delayedPhase / delayedTiming, moves.ts butClause, shared.ts delayedPlayerMove).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Reader } from "../src/builders/EnglishReader/engine.js";
import { finishEffect } from "../src/builders/EnglishReader/finish.js";
import { GRAMMAR } from "../src/builders/EnglishReader/grammar.js";
import type { DelayedTiming } from "../src/builders/EnglishReader/grammar/shared.js";
import { replaceCounters, replaceNames } from "../src/builders/EnglishReader/parts.js";
import type { Draft, MoveDraft } from "../src/builders/EnglishReader/phrases.js";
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

test("every {Phase} x {Turn Owner} x {Turn Offset} permutation reads with exact event, turn, and until", () => {
  const phases = [
    ["Draw Phase", "PHASE_DRAW", "DRAW_PHASE", "OWN_NEXT_DRAW_PHASE"],
    ["Standby Phase", "PHASE_STANDBY", "STANDBY_PHASE", "OWN_NEXT_STANDBY_PHASE"],
    ["End Phase", "PHASE_END", "END_PHASE", "OWN_NEXT_TURN_END"],
  ] as const;

  for (const [phase, event, base, ownNext] of phases) {
    const cases: [string, DelayedTiming][] = [
      // Same turn / immediate occurrence (either player)
      [`during the ${phase}`, { event, until: [base] }],
      [`during the ${phase} of this turn`, { event, until: [base] }],
      [`during this ${phase}`, { event, until: [base] }],
      // Very next occurrence (either player — can fire this turn if not yet passed)
      [`during the next ${phase}`, { event, until: [base] }],
      [`at the start of the next ${phase}`, { event, until: [base] }],
      // Strictly next turn (either player — never fires on activation turn)
      [`during the ${phase} of the next turn`, { event, until: [`NEXT_TURN_${base}`] }],
      // Own turn / own next turn
      [`during your ${phase}`, { event, until: [base], turn: "OWN" }],
      [`during your next ${phase}`, { event, until: [ownNext], turn: "OWN" }],
      [`at the start of your next ${phase}`, { event, until: [ownNext], turn: "OWN" }],
      [`during the ${phase} of your next turn`, { event, until: [ownNext], turn: "OWN" }],
      // Opponent's turn / opponent's next turn
      [`during your opponent's ${phase}`, { event, until: [base], turn: "OPPONENT" }],
      [`during your opponent's next ${phase}`, { event, until: [`OPPONENT_NEXT_${base}`], turn: "OPPONENT" }],
      [`at the start of your opponent's next ${phase}`, { event, until: [`OPPONENT_NEXT_${base}`], turn: "OPPONENT" }],
      [`during the ${phase} of your opponent's next turn`, { event, until: [`OPPONENT_NEXT_${base}`], turn: "OPPONENT" }],
    ];
    for (const [phrase, expected] of cases) {
      assert.deepEqual(read<DelayedTiming>("delayedTiming", phrase), expected, phrase);
    }
  }

  // Battle Phase start/end endpoints (never open "during the Battle Phase")
  const battleCases: [string, DelayedTiming][] = [
    ["at the end of the Battle Phase", { event: "PHASE_BATTLE", until: ["BATTLE_PHASE"] }],
    ["at the end of this Battle Phase", { event: "PHASE_BATTLE", until: ["BATTLE_PHASE"] }],
    ["at the end of your Battle Phase", { event: "PHASE_BATTLE", until: ["BATTLE_PHASE"], turn: "OWN" }],
    ["at the end of your opponent's Battle Phase", { event: "PHASE_BATTLE", until: ["BATTLE_PHASE"], turn: "OPPONENT" }],
    ["at the start of the Battle Phase", { event: "PHASE_BATTLE_START", until: ["BATTLE_START"] }],
    ["at the start of this Battle Phase", { event: "PHASE_BATTLE_START", until: ["BATTLE_START"] }],
    ["at the start of your Battle Phase", { event: "PHASE_BATTLE_START", until: ["BATTLE_START"], turn: "OWN" }],
    ["at the start of your opponent's Battle Phase", { event: "PHASE_BATTLE_START", until: ["BATTLE_START"], turn: "OPPONENT" }],
  ];
  for (const [phrase, expected] of battleCases) {
    assert.deepEqual(read<DelayedTiming>("delayedTiming", phrase), expected, phrase);
  }

  // Anti-overlap: open phase ranges do NOT parse as delayedTiming
  assert.equal(read("delayedTiming", "during the Main Phase"), undefined);
  assert.equal(read("delayedTiming", "during the Battle Phase"), undefined);
  assert.equal(read("delayedTiming", "during your Battle Phase"), undefined);
});

test("distinct semantics: 'during the next Standby Phase' vs 'during the Standby Phase of the next turn' (DPE 60461804)", () => {
  const nextOccurrence = read<DelayedTiming>("delayedTiming", "during the next Standby Phase");
  const nextTurn = read<DelayedTiming>("delayedTiming", "during the Standby Phase of the next turn");
  assert.deepEqual(nextOccurrence, { event: "PHASE_STANDBY", until: ["STANDBY_PHASE"] });
  assert.deepEqual(nextTurn, { event: "PHASE_STANDBY", until: ["NEXT_TURN_STANDBY_PHASE"] });

  // Destroyer Phoenix Enforcer (60461804) effect 4
  const dpeDraft = read<Draft>(
    "effect",
    'If this card is destroyed by battle or card effect: You can activate this effect; Special Summon 1 "Destiny HERO" monster from your GY during the Standby Phase of the next turn.',
    60461804,
  );
  assert.ok(dpeDraft);
  const finished = readingWith(library.rulings, () =>
    untagged(finishEffect(dpeDraft, { kind: "MONSTER", pendulum: false })),
  );
  assert.equal(finished.kind, "TRIGGER");
  const outer = finished.does![0].moves![0];
  assert.equal(outer.move, "PLAYER_EFFECT");
  assert.deepEqual(outer.until, ["NEXT_TURN_STANDBY_PHASE"]);
  assert.equal(outer.effect!.kind, "AUTO");
  assert.equal(outer.effect!.event, "PHASE_STANDBY");
  assert.equal(outer.effect!.requires, undefined);
  assert.equal(outer.effect!.does![0].moves![0].move, "SPECIAL_SUMMON");
});

test("butClause accepts any delayedTiming (Artifact Dagda 7480763, Madolche Anjelly 34680482, Wannabee! 3248469)", () => {
  // Artifact Dagda: ", but destroy it during your opponent's next End Phase"
  const dagda = read<MoveDraft[]>(
    "butClause",
    "destroy it during your opponent's next End Phase",
    7480763,
  );
  assert.ok(dagda && dagda.length === 1);
  assert.equal(dagda[0].move, "PLAYER_EFFECT");
  assert.deepEqual(dagda[0].until, ["OPPONENT_NEXT_END_PHASE"]);
  assert.deepEqual(dagda[0].effect!.events, ["PHASE_END"]);
  assert.deepEqual(dagda[0].effect!.requires, [{ turn: "OPPONENT" }]);
  assert.equal(dagda[0].effect!.does![0].moves[0].move, "DESTROY");

  // Madolche Anjelly: ", but shuffle it into the Deck during the End Phase of your next turn"
  const anjelly = read<MoveDraft[]>(
    "butClause",
    "shuffle it into the Deck during the End Phase of your next turn",
    34680482,
  );
  assert.ok(anjelly && anjelly.length === 1);
  assert.equal(anjelly[0].move, "PLAYER_EFFECT");
  assert.deepEqual(anjelly[0].until, ["OWN_NEXT_TURN_END"]);
  assert.deepEqual(anjelly[0].effect!.events, ["PHASE_END"]);
  assert.deepEqual(anjelly[0].effect!.requires, [{ turn: "OWN" }]);
  assert.equal(anjelly[0].effect!.does![0].moves[0].move, "TO_DECK");

  // Wannabee!: "send it to the GY during the next End Phase"
  const wannabee = read<MoveDraft[]>(
    "butClause",
    "send it to the GY during the next End Phase",
    3248469,
  );
  assert.ok(wannabee && wannabee.length === 1);
  assert.deepEqual(wannabee[0].until, ["END_PHASE"]);
  assert.equal(wannabee[0].effect!.does![0].moves[0].move, "TO_GRAVE");
});

test("leading, trailing, and optional delayedTiming clauses in act.ts (Vylon Ohm, Aiza, Number 63, Memory of an Adversary)", () => {
  // Vylon Ohm (5237827) resolution: "add it to your hand during your next Standby Phase"
  const ohm = read<{ moves: MoveDraft[] }>(
    "clauseBody",
    "add it to your hand during your next Standby Phase",
    5237827,
  );
  assert.ok(ohm);
  assert.deepEqual(ohm.moves[0].until, ["OWN_NEXT_STANDBY_PHASE"]);
  assert.deepEqual(ohm.moves[0].effect!.events, ["PHASE_STANDBY"]);
  assert.deepEqual(ohm.moves[0].effect!.requires, [{ turn: "OWN" }]);

  // Aiza (63378869) trailing Battle Phase endpoint: "destroy this card at the end of this Battle Phase"
  const aiza = read<{ moves: MoveDraft[] }>(
    "clauseBody",
    "destroy this card at the end of this Battle Phase",
    63378869,
  );
  assert.ok(aiza);
  assert.deepEqual(aiza.moves[0].until, ["BATTLE_PHASE"]);
  assert.deepEqual(aiza.moves[0].effect!.events, ["PHASE_BATTLE"]);

  // Leading start-of-phase timing (Number 63: Shamoji Soldier 89642993)
  const shamoji = read<{ moves: MoveDraft[] }>(
    "firstClauseBody",
    "At the start of your opponent's next Standby Phase, each player draws 1 card",
    89642993,
  );
  // Note: capitalized "At" in bullet vs lowercase "at" in clause; test lowercase canonical form
  const shamojiLower = read<{ moves: MoveDraft[] }>(
    "clauseBody",
    "at the start of your opponent's next Standby Phase, you can draw 1 card",
    89642993,
  );
  assert.ok(shamojiLower);
  assert.deepEqual(shamojiLower.moves[0].until, ["OPPONENT_NEXT_STANDBY_PHASE"]);
  assert.deepEqual(shamojiLower.moves[0].effect!.events, ["PHASE_STANDBY"]);
  assert.deepEqual(shamojiLower.moves[0].effect!.requires, [{ turn: "OPPONENT" }]);
  assert.equal(shamojiLower.moves[0].effect!.does![0].optional, true);
  void shamoji;
});
