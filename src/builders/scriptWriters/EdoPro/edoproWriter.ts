import type { CardSchema } from "../../../lib/cardSchema.js";
import { writeCard, type DetailedWritten, type WriterContext, type Written } from "../library/writer.js";
import { EDOPRO_DIALECT } from "./dialect.js";

/** Writes a card's EDOPro script (ProjectIgnis CardScripts) from its RML using the shared script-writing library with `EDOPRO_DIALECT`. */
export type { Written, DetailedWritten, WriterContext };

export function writeEdopro(card: CardSchema, context?: WriterContext): DetailedWritten {
  return writeCard(card, EDOPRO_DIALECT, context);
}

/** The card's script: its text, null when it needs none, undefined when anything in it can't be written. */
export function edoproWriter(input: CardSchema, _cardID: number, context?: WriterContext): Written {
  const written = writeEdopro(input, context);
  return written.unwritten.length ? undefined : written.script;
}

export function edoproWriterToFile(input: CardSchema): number {
  const result = edoproWriter(input, input.code);
  return result === undefined ? 1 : 0;
}
