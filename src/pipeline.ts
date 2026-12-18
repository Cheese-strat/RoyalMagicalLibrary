import { execSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  konamiReader,
  type TextWarning,
} from "./builders/EnglishReader/konamiReader.js";
import { TextStop } from "./builders/EnglishReader/parts.js";
import {
  createTokenStatsLookup,
  type TokenStatsLookup,
} from "./builders/scriptWriters/library/tokenStats.js";
import {
  writeYgopro,
  type Bridge,
  type Written,
} from "./builders/scriptWriters/YGOPRO/ygoproWriter.js";
import { checkScript, type Check } from "./check.js";
import type { CardSchema } from "./lib/cardSchema.js";
import type { Library } from "./lib/library.js";
import type { Rulings } from "./lib/rulings.js";

/**
 * One card through every stage, each run only when the one before it is
 * complete: Konami's text → RML → a YGOPro script → that script against
 * MyCard's. build, report and inspect all take a card through here, so they
 * can't disagree about one.
 */
export interface CardBuild {
  code: number;
  name: string;
  /** The description read from the text, when all of it was read. */
  rml?: CardSchema;
  /** Where reading the text stopped, when it did. */
  stop?: TextStop;
  /** What reading found for a person to decide, which doesn't stop it. */
  warnings: TextWarning[];
  /** Anything else the reader threw, for a card whose data it can't take at all (a code the database doesn't have). */
  error?: string;
  /** The script written from rml, when its text is read completely: null when the card needs none. */
  ygopro?: Written;
  /** Why the script isn't written, when the text is read completely but something in it can't be written yet. */
  unwritten?: string[];
  /** The bridge decisions the written script's encodings follow (writeYgopro's side-table): in neither RML nor the script. */
  bridge?: Bridge;
  /** Our script against MyCard's, when it is written and the check is asked for (it runs the engine). */
  check?: Check;
}

/** Whether the card's text was read completely, so it is built into a file. */
export const complete = (card: CardBuild) => card.rml !== undefined;

const tokenStatsCache = new WeakMap<Library, TokenStatsLookup>();

function getTokenStats(library: Library): TokenStatsLookup {
  let lookup = tokenStatsCache.get(library);
  if (!lookup) {
    lookup = createTokenStatsLookup(library.db);
    tokenStatsCache.set(library, lookup);
  }
  return lookup;
}

export function buildCard(
  library: Library,
  code: number,
  options: { check: boolean; rulings?: Rulings },
): CardBuild {
  const build: CardBuild = {
    code,
    name: library.cardName(code),
    warnings: [],
  };
  try {
    build.rml = konamiReader(
      library,
      code,
      readerVersion(),
      build.warnings,
      options.rulings ?? library.rulings,
    );
  } catch (error) {
    if (error instanceof TextStop) build.stop = error;
    else build.error = error instanceof Error ? error.message : String(error);
    return build;
  }
  const written = writeYgopro(build.rml!, {
    constants: library.constants,
    tokenStats: getTokenStats(library),
  });
  if (written.unwritten.length) build.unwritten = written.unwritten;
  else {
    build.ygopro = written.script;
    build.bridge = written.bridge;
  }
  if (options.check && build.ygopro !== undefined)
    build.check = checkScript(library, code, build.ygopro, build.bridge);
  return build;
}

let version: string | undefined;

/** RML's commit, with "+changes" when its code has changes not committed: which reader built a card. */
export function readerVersion(): string {
  if (version) return version;
  const git = (args: string) =>
    execSync(`git ${args}`, {
      cwd: dirname(fileURLToPath(import.meta.url)),
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  try {
    return (version = `${git("rev-parse --short HEAD")}${git("status --porcelain -- .") ? "+changes" : ""}`);
  } catch {
    return (version = "worktree+changes");
  }
}
