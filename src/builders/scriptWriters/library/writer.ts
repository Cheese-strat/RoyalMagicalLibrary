import type { CardSchema } from "../../../lib/cardSchema.js";
import type { Constants } from "../../../lib/constants.js";
import type { ScriptDialect } from "./dialect.js";
import { writeEffects } from "./effects.js";
import { Script, Unwritten, type Bridge } from "./emit.js";
import { writeRules } from "./setup.js";
import { writeSummons } from "./summons.js";
import type { TokenStatsLookup } from "./tokenStats.js";

/**
 * Engine-agnostic script compilation entry: drives `writeRules`, `writeSummons`, and `writeEffect` using a target
 * `ScriptDialect`, collects all `Unwritten` reasons, returns `null` when a card needs no script, applies any
 * dialect post-processing, and validates every emitted constant against the dialect's `constant.lua`.
 */

/** The script: its text, null when the card needs none, undefined when it isn't written. */
export type Written = string | null | undefined;

/**
 * The script, when written (null: the card needs none), and every reason it isn't; with a written script, the bridge
 * decisions its encodings follow (emit.ts's Bridge), for src/check.ts. The bridge is never in RML or the script.
 */
export interface DetailedWritten {
  script?: string | null;
  unwritten: string[];
  bridge?: Bridge;
}

export type { Bridge };

/** What the writer looks up besides the card. */
export interface WriterContext {
  /** constant.lua's names: every constant the script uses must be one. */
  constants: Constants;
  /** Optional `cards.cdb` token/trap-monster stat lookup (required for `{ token }` and Trap Monster moves). */
  tokenStats?: TokenStatsLookup;
}

/** The constants a script uses (TYPE_NORMAL, ATTRIBUTE_EARTH), its comments left out. */
export function constantsIn(text: string): Set<string> {
  const code = text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  return new Set(code.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g) ?? []);
}

/**
 * The flag offsets (k in id+o*k) the card itself names anywhere: every limit's counter (an effect's, a mode's, a Summon
 * procedure's, a second limit's) and every THIS_CARD+k flag it remembers or reads. They are kept before anything is
 * written, so no flag the writer gives out (a global check's, a chain limit's) is one of them.
 */
export function cardFlagOffsets(card: CardSchema): number[] {
  const offsets = new Set<number>();
  const walk = (node: unknown, key?: string): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, key);
      return;
    }
    if (typeof node === "string") {
      if (key !== "flag") return;
      if (node === "THIS_CARD") offsets.add(0);
      const plus = /^THIS_CARD\+(\d+)$/.exec(node);
      if (plus) offsets.add(Number(plus[1]));
      return;
    }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if ((key === "limit" || key === "alsoLimit" || key === "summonLimit") && typeof record.counter === "number")
      offsets.add(record.counter);
    for (const [k, v] of Object.entries(record)) walk(v, k);
  };
  walk(card);
  return [...offsets];
}

export function writeCard(card: CardSchema, dialect: ScriptDialect, context?: WriterContext): DetailedWritten {
  const script = new Script(card.code, card.name, dialect);
  script.reserveFlags(...cardFlagOffsets(card));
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
  writeEffects(script, card, card.effects ?? [], context, attempt);
  if (card.rules.listed) attempt(() => script.dialect.writeListed(script, card.rules.listed!));
  if (reasons.size) return { unwritten: [...reasons] };
  // A card whose s.initial_effect and metadata would do nothing has no script, as Normal Monsters have none
  if (script.isEmpty()) return { script: null, unwritten: [] };
  const bridge = script.bridgeTable();
  const rendered = script.render();
  const text = dialect.postProcess ? dialect.postProcess(rendered) : rendered;
  if (context)
    for (const name of constantsIn(text)) if (!context.constants.has(name)) reasons.add(`constant.lua has no ${name}`);
  return reasons.size ? { unwritten: [...reasons] } : { script: text, unwritten: [], bridge };
}
