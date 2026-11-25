import type { CardSchema } from "../../../lib/cardSchema.js";
import type { Constants } from "../../../lib/constants.js";
import type { ScriptDialect } from "./dialect.js";
import { writeEffect } from "./effects.js";
import { Script, Unwritten } from "./emit.js";
import { writeRules } from "./setup.js";
import { writeSummons } from "./summons.js";

/**
 * Engine-agnostic script compilation entry: drives `writeRules`, `writeSummons`, and `writeEffect` using a target
 * `ScriptDialect`, collects all `Unwritten` reasons, returns `null` when a card needs no script, applies any
 * dialect post-processing, and validates every emitted constant against the dialect's `constant.lua`.
 */

/** The script: its text, null when the card needs none, undefined when it isn't written. */
export type Written = string | null | undefined;

/** The script, when written (null: the card needs none), and every reason it isn't. */
export interface DetailedWritten {
  script?: string | null;
  unwritten: string[];
}

/** What the writer looks up besides the card. */
export interface WriterContext {
  /** constant.lua's names: every constant the script uses must be one. */
  constants: Constants;
}

/** The constants a script uses (TYPE_NORMAL, ATTRIBUTE_EARTH), its comments left out. */
export function constantsIn(text: string): Set<string> {
  const code = text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  return new Set(code.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []);
}

export function writeCard(card: CardSchema, dialect: ScriptDialect, context?: WriterContext): DetailedWritten {
  const script = new Script(card.code, card.name, dialect);
  const reasons = new Set<string>();
  const attempt = (write: () => void) => {
    try {
      write();
    } catch (error) {
      if (!(error instanceof Unwritten)) throw error;
      reasons.add(error.message);
    }
  };
  attempt(() => writeRules(script, card));
  attempt(() => writeSummons(script, card));
  for (const effect of card.effects ?? []) attempt(() => writeEffect(script, card, effect));
  if (reasons.size) return { unwritten: [...reasons] };
  // A card whose s.initial_effect and metadata would do nothing has no script, as Normal Monsters have none
  if (script.isEmpty()) return { script: null, unwritten: [] };
  const rendered = script.render();
  const text = dialect.postProcess ? dialect.postProcess(rendered) : rendered;
  if (context)
    for (const name of constantsIn(text)) if (!context.constants.has(name)) reasons.add(`constant.lua has no ${name}`);
  return reasons.size ? { unwritten: [...reasons] } : { script: text, unwritten: [] };
}
