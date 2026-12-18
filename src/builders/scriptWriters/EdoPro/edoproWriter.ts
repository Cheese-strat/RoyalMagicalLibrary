import type { CardSchema } from "../../../lib/cardSchema.js";
import { writeCard, type DetailedWritten, type WriterContext } from "../library/writer.js";
import { EDOPRO_DIALECT } from "./dialect.js";

/** Writes a card's EDOPro script (ProjectIgnis CardScripts) from its RML using the shared script-writing library with `EDOPRO_DIALECT`. */
export function writeEdopro(card: CardSchema, context?: WriterContext): DetailedWritten {
  return writeCard(card, EDOPRO_DIALECT, context);
}
