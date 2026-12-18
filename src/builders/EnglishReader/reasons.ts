import type { CardSchema, Move, MoveName } from "../../lib/cardSchema.js";

/**
 * Every move's reasons (Move.reasons), from where it is: why the cards it moves are moved, as the cards keep it for what
 * checks them afterwards. A move is read where its words are, before the reader knows whether it is paid, done on
 * resolution or done instead of something, so they are given once the card is read, here, by one rule:
 * - COST: what an effect's activation (or a mode's) pays, and what a Summon's procedure does to cards besides its
 *   materials (ruling: what-a-summon-procedure-moves-is-a-cost).
 * - EFFECT: what an effect does, on resolution, on activation without being paid, or as its condition is checked; and
 *   the move a "player can" condition asks about, made as an effect would make it.
 * - REPLACE with them, for what a replacement does instead: what a cost replacement does pays the cost (COST), what the
 *   others do is the effect's (EFFECT).
 * - And the kind of move it is: DISCARD for a discard, RELEASE for a Tribute, DESTROY for a destruction, TEMPORARY for a
 *   banish until a later phase.
 */
export function withReasons(card: CardSchema): CardSchema {
  return given(card, undefined) as CardSchema;
}

/** The kind of move it is, as a reason: what a Tribute moves is RELEASEd, what a banish until a phase is TEMPORARY. */
const OWN_REASON: Partial<Record<MoveName, string>> = { DISCARD: "DISCARD", TRIBUTE: "RELEASE", DESTROY: "DESTROY" };

const ownReasons = (move: Move): string[] => [
  ...(OWN_REASON[move.move] ? [OWN_REASON[move.move]!] : []),
  ...(move.move === "BANISH" && move.until?.length ? ["TEMPORARY"] : []),
];

/** Why the moves under key of this object are made, or undefined when the key doesn't say (they are as the object's). */
function whyUnder(object: Record<string, unknown>, key: string): string[] | undefined {
  switch (key) {
    case "cost":
      return ["COST"];
    case "does": {
      const event = object.event;
      if (typeof event === "string" && event.endsWith("_REPLACE")) return [event === "COST_REPLACE" ? "COST" : "EFFECT", "REPLACE"];
      return ["EFFECT"];
    }
    case "onActivation":
    case "whenChecked":
    case "playerCan":
      return ["EFFECT"];
  }
  return undefined;
}

/** A copy of value with every move's reasons given (the reader's objects can be shared between cards: none is changed). */
function given(value: unknown, why: string[] | undefined): unknown {
  if (Array.isArray(value)) return value.map((item) => given(item, why));
  if (!value || typeof value !== "object") return value;
  const object = value as Record<string, unknown>;
  // An effect's moves are made for the reasons its own keys say, whatever holds it (an effect a move gives)
  const inherited = typeof object.kind === "string" ? undefined : why;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) copy[key] = given(item, whyUnder(object, key) ?? inherited);
  // A Move is the one object with a move name (a condition names one as moved or result)
  if (typeof object.move === "string") {
    const move = object as unknown as Move;
    if (!inherited) throw new Error(`a ${move.move} move where RML says nothing of why it is made`);
    copy.reasons = [...inherited, ...ownReasons(move)];
  }
  return copy;
}
