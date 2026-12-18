import type { CardSchema } from "../../../lib/cardSchema.js";
import { writeCard, type DetailedWritten, type WriterContext } from "../library/writer.js";
import { OMEGA_DIALECT } from "./dialect.js";

/** Writes a card's YGO Omega script from its RML using the shared script-writing library with `OMEGA_DIALECT`. */
export function writeOmega(card: CardSchema, context?: WriterContext): DetailedWritten {
  return writeCard(card, OMEGA_DIALECT, context);
}
