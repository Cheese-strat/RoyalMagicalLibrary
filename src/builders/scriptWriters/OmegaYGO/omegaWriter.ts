import type { CardSchema } from "../../../lib/cardSchema.js";
import { writeCard, type DetailedWritten, type WriterContext, type Written } from "../library/writer.js";
import { OMEGA_DIALECT } from "./dialect.js";

/** Writes a card's YGO Omega script from its RML using the shared script-writing library with `OMEGA_DIALECT`. */
export type { Written, DetailedWritten, WriterContext };

export function writeOmega(card: CardSchema, context?: WriterContext): DetailedWritten {
  return writeCard(card, OMEGA_DIALECT, context);
}

/** The card's script: its text, null when it needs none, undefined when anything in it can't be written. */
export function omegaWriter(input: CardSchema, _cardID: number, context?: WriterContext): Written {
  const written = writeOmega(input, context);
  return written.unwritten.length ? undefined : written.script;
}

export function omegaWriterToFile(input: CardSchema): number {
  const result = omegaWriter(input, input.code);
  return result === undefined ? 1 : 0;
}
