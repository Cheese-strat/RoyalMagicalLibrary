import type { CardSchema } from "../../../lib/cardSchema.js";
import { writeCard, type Bridge, type DetailedWritten, type WriterContext, type Written } from "../library/writer.js";
import { YGOPRO_DIALECT } from "./dialect.js";

export type { Written, DetailedWritten, WriterContext, Bridge };

/**
 * Writes a card's YGOPro script (MyCard's ygopro-scripts, which koishipro-core.js runs) from its RML using the
 * shared script-writing library with `YGOPRO_DIALECT`. A card is written completely or not at all: whatever the writer
 * can't write exactly is a reason it isn't, and every reason is collected, so the report can say what stops the most
 * cards. Beside a written script it returns its `bridge` side-table: the bridge decisions (bridgeDecisions.ts) its
 * encodings follow, for src/check.ts to cite, which is in neither the RML nor the script.
 */
export function writeYgopro(card: CardSchema, context?: WriterContext): DetailedWritten {
  return writeCard(card, YGOPRO_DIALECT, context);
}
