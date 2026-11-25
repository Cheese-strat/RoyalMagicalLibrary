import type { CardSchema } from "../../../lib/cardSchema.js";
import { writeCard, type DetailedWritten, type WriterContext, type Written } from "../library/writer.js";
import { YGOPRO_DIALECT } from "./dialect.js";

/**
 * Writes a card's YGOPro script (MyCard's ygopro-scripts, which koishipro-core.js runs) from its RML using the
 * shared script-writing library with `YGOPRO_DIALECT`. A card is written completely or not at all: whatever the writer
 * can't write exactly is a reason it isn't, and every reason is collected, so the report can say what stops the most
 * cards.
 */
export type { Written, DetailedWritten, WriterContext };

export function writeYgopro(card: CardSchema, context?: WriterContext): DetailedWritten {
  return writeCard(card, YGOPRO_DIALECT, context);
}

/** The card's script: its text, null when it needs none, undefined when anything in it can't be written. */
export function ygoproWriter(input: CardSchema, _cardID: number, context?: WriterContext): Written {
  const written = writeYgopro(input, context);
  return written.unwritten.length ? undefined : written.script;
}

//returns a status code of sucess
//reads the RML format
export function ygoproWriterToFile(input: CardSchema): number {
  //get ID
  const result = ygoproWriter(input, input.code);
  //write result to file
  return result === undefined ? 1 : 0;
}
