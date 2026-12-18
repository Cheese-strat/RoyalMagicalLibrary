import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import initSqlJs, { type Database } from "sql.js";
import {
  createOcgcoreWrapper,
  DirScriptReader,
  SqljsCardReader,
  type OcgcoreWrapper,
  type ScriptReaderFn,
} from "koishipro-core.js";
import { Constants } from "./constants.js";
import {
  applyCustomCards,
  CUSTOM_CARDS_DIR,
  loadCustomCards,
  type LoadedCustomCard,
  type LoadedCustomOverlay,
} from "./customCards.js";
import type { Region } from "./rulingSchema.js";
import { loadRulings, Rulings } from "./rulings.js";

/**
 * Where the card data is. Use MyCard's scripts and database together
 * (Fluorohydride/ygopro-scripts and mycard/ygopro-database): ProjectIgnis
 * scripts crash this engine, and other databases number archetypes differently.
 */
export interface DataPaths {
  /** The folder of card scripts (c<code>.lua), with constant.lua and utility.lua. */
  scripts: string;
  /** The card database (cards.cdb): each card's printed data and its text. */
  database: string;
  /** strings.conf, for archetype and counter names. */
  strings: string;
  /** RML's corrections to strings.conf's archetype names (archetypes.conf). */
  archetypes: string;
  /**
   * RML's corrections to strings.conf's counter names, and names for counters it doesn't name (counters.conf),
   * counters.conf when not given.
   */
  counters?: string;
  /** RML's corrections to the database's card names (cardnames.conf), cardnames.conf when not given. */
  cardNames?: string;
  /** Folder of ruling JSON files, loaded and validated on startup. */
  rulings?: string;
  /** Region whose rulings hold: TCG (default, OCG + TCG overrides) or OCG. */
  region?: Region;
  /** Folder of custom/unreleased card & pack JSON files, merged into cards.cdb on startup (default "custom"). */
  customCards?: string;
}

export const DEFAULT_PATHS: DataPaths = {
  scripts: "official/ygopro-scripts",
  database: "official/ygopro-database/locales/en-US/cards.cdb",
  strings: "official/ygopro-database/locales/en-US/strings.conf",
  archetypes: "archetypes.conf",
  counters: "counters.conf",
  cardNames: "cardnames.conf",
  rulings: "rulings",
  region: "TCG",
  customCards: CUSTOM_CARDS_DIR,
};

/** A counters.conf line: a name card text prints for a counter, and where; and strings.conf's name for that counter. */
export interface CounterCorrection {
  code: number;
  name: string;
  /** Only in these cards' texts, and in those of cards of these archetypes; neither: in every card's. */
  cards: number[];
  archetypes: number[];
  /** strings.conf's name for the code, null when strings.conf has none. */
  strings: string | null;
}

/** The card data, ocgcore with it loaded, rulings loaded on startup, and lookups into it. */
export interface Library {
  wrapper: OcgcoreWrapper;
  db: Database;
  constants: Constants;
  /** The rulings loaded and validated on startup for the chosen region. */
  rulings: Rulings;
  /** A script's text from the scripts folder (MyCard's), "" when there is none. */
  script(name: string): string;
  /** A card's name (the database's, corrected by cardnames.conf), or the code as text when the database doesn't have it. */
  cardName(code: number): string;
  /** A card's text as the database has it: what the text reader reads. */
  cardText(code: number): string;
  /**
   * What has exactly this name: cards (every card but alternate artworks, Tokens included, as texts summon them; a card
   * "always treated as" another is one under its own name) and archetypes.
   */
  named(name: string): { cards: number[]; archetypes: number[] };
  /** An archetype's name (strings.conf, corrected by archetypes.conf), or its code in hex. */
  archetypeName(setcode: number): string;
  /** The other way: an archetype's code from its name (any case), or from its code in hex. */
  archetypeCode(name: string): number | null;
  /**
   * Every counter strings.conf names, by code: its name as printed, singular ("Spell Counter", "Counter(Ursarctic
   * Radiation)"); and a counter only counters.conf names, by its first name there.
   */
  counters(): ReadonlyMap<number, string>;
  /**
   * Every name a card's text can call a counter by: strings.conf's, and counters.conf's for every card and for this one
   * (card 0: those for every card).
   */
  counterNames(card?: number): string[];
  /**
   * A counter's code from its name as card text prints it, singular or plural ("Spell Counters"), in a card's text (card
   * 0: in any), or null when no counter has the name or two do (D Counter is 0x8 and 0x1c: which one a text means isn't
   * in its words). counters.conf's lines for this card come first, then strings.conf's names with counters.conf's other
   * lines.
   */
  counterCode(name: string, card?: number): number | null;
  /**
   * counters.conf's lines, for a person to check: each name card text prints, its code, the cards and archetypes it is
   * limited to (none: every card), and strings.conf's name for the code (null when it has none), which the name differs from.
   */
  counterCorrections(): readonly CounterCorrection[];
  /**
   * Every card RML describes, by code: everything in the database but alternate
   * artworks (a reader of the data places them as their original) and Tokens
   * (what a Token does is registered by the card that makes it). A card "always
   * treated as" another (its alias) is one of them, with its own text.
   */
  cards(): number[];
  /** Runs fn with a card's script replaced by this text, for the engine: a script RML wrote is loaded as the card's own. */
  withScript<T>(code: number, script: string, fn: () => T): T;
  /** Every custom or unreleased card loaded from customCards (Tokens included), sorted by code. */
  customCards(): readonly LoadedCustomCard[];
  /** Metadata for a custom/unreleased card by passcode, or undefined when the card comes purely from cards.cdb. */
  customCard(code: number): LoadedCustomCard | undefined;
  /** Whether a card passcode was loaded from custom/unreleased definitions. */
  isCustom(code: number): boolean;
  /** The full loaded custom overlay (cards, archetypes, counters, cardNames). */
  customOverlay(): LoadedCustomOverlay;
}

/**
 * ocgcore's WebAssembly build, taken from koishipro-core.js for now (it is to
 * be replaced by building ocgcore directly). Its loader expects require and
 * __dirname to exist, which they don't in an ES module.
 */
function loadOcgcoreWasm() {
  const require = createRequire(import.meta.url);
  const wasmDir = join(dirname(require.resolve("koishipro-core.js")), "vendor/wasm_esm");
  const globals = globalThis as unknown as {
    require?: NodeJS.Require;
    module?: { require: NodeJS.Require };
    __dirname?: string;
  };
  globals.require ??= require;
  globals.module ??= { require };
  globals.__dirname ??= wasmDir;
  return new Uint8Array(readFileSync(join(wasmDir, "libocgcore.wasm")));
}

const TYPE_TOKEN = 0x4000;
/**
 * A row (datas joined with texts) that isn't an alternate artwork. YGOPro's alias is a card's code for its name: an
 * alternate artwork's is its original's, with the same name, but a card "always treated as" another card has its own
 * name (Fallen of the White Dragon's alias is Fallen of Albaz), and is a card of its own.
 */
const NOT_ALTERNATE_ARTWORK =
  "(datas.alias = 0 OR (ABS(datas.id - datas.alias) >= 20 AND NOT EXISTS (SELECT 1 FROM texts AS original WHERE original.id = datas.alias AND original.name = texts.name)))";

/** The archetype names in a file of strings.conf's format: each !setname line's name, under its code, in order. */
function setnames(conf: string): Map<number, string[]> {
  const names = new Map<number, string[]>();
  for (const [, hex, name] of conf.matchAll(/^!setname 0x([0-9a-fA-F]+) (.+)$/gm)) {
    const setcode = parseInt(hex, 16);
    names.set(setcode, [...(names.get(setcode) ?? []), name.trim()]);
  }
  return names;
}

/** The card names in a file of cardnames.conf's format: each !name line's name, under its code. */
function cardNameLines(conf: string): Map<number, string> {
  const names = new Map<number, string>();
  for (const [, code, name] of conf.matchAll(/^!name (\d+) (.+)$/gm)) names.set(Number(code), name.trim());
  return names;
}

/**
 * The counter names in strings.conf: each !counter line's name under its code, singular (a line that prints its name
 * plural, "Otoshidamashii Counters", is the counter its texts call "Otoshidamashii Counter(s)").
 */
function counterNames(conf: string): Map<number, string> {
  const names = new Map<number, string>();
  for (const [, hex, name] of conf.matchAll(/^!counter 0x([0-9a-fA-F]+) (.+)$/gm))
    names.set(parseInt(hex, 16), name.trim().replace(/ Counters$/, " Counter"));
  return names;
}

/**
 * The lines of a file of counters.conf's format: "!counter 0x1065 Bunny Ear Counter", or with the cards and archetypes it
 * is limited to after " @ " ("!counter 0x6f C Counter @ 28531163, a#0x26"). Its names singular, as counterNames' are.
 */
function counterLines(conf: string, strings: Map<number, string>): CounterCorrection[] {
  const lines: CounterCorrection[] = [];
  for (const [line, hex, rest] of conf.matchAll(/^!counter 0x([0-9a-fA-F]+) (.+)$/gm)) {
    const [name, scope] = rest.split(" @ ");
    const scopes = scope?.split(",").map((each) => each.trim()) ?? [];
    const bad = scopes.find((each) => !/^(\d+|a#0x[0-9a-fA-F]+)$/.test(each));
    if (bad !== undefined || !name.trim()) throw new Error(`counters.conf: "${line}": a scope is a card code or a#<archetype code>`);
    const code = parseInt(hex, 16);
    lines.push({
      code,
      name: name.trim().replace(/ Counters$/, " Counter"),
      cards: scopes.filter((each) => /^\d+$/.test(each)).map(Number),
      archetypes: scopes.filter((each) => each.startsWith("a#")).map((each) => parseInt(each.slice(2), 16)),
      strings: strings.get(code) ?? null,
    });
  }
  return lines;
}

/** Whether any of a card's four 16-bit setcodes matches an archetype, as ocgcore's IsSetCard matches it. */
function isSetCard(setcodes: readonly number[], archetype: number): boolean {
  for (const each of setcodes) {
    if (each !== 0 && (each & 0xfff) === (archetype & 0xfff) && (each & archetype) === archetype) return true;
  }
  return false;
}

export async function openLibrary(paths: DataPaths = DEFAULT_PATHS): Promise<Library> {
  const rulingsDir = paths.rulings ?? DEFAULT_PATHS.rulings!;
  const region = paths.region ?? DEFAULT_PATHS.region ?? "TCG";
  const rulings = new Rulings(loadRulings(rulingsDir), region);
  const SQL = await initSqlJs();
  const db = new SQL.Database(new Uint8Array(readFileSync(paths.database)));
  // Each code's archetype names: a code archetypes.conf has takes its names from there
  const strings = readFileSync(paths.strings, "utf8");
  const archetypeNames = setnames(strings);
  const counters = counterNames(strings);
  const corrections = counterLines(readFileSync(paths.counters ?? DEFAULT_PATHS.counters!, "utf8"), counters);
  const defined = new Map(counters);
  for (const { code, name } of corrections) if (!defined.has(code)) defined.set(code, name);
  for (const [setcode, names] of setnames(readFileSync(paths.archetypes, "utf8"))) archetypeNames.set(setcode, names);
  const cardNames = cardNameLines(readFileSync(paths.cardNames ?? DEFAULT_PATHS.cardNames!, "utf8"));
  const wrapper = await createOcgcoreWrapper({ wasmBinary: loadOcgcoreWasm() });
  // ocgcore asks each script reader in turn: a script given in place of a card's own first,
  // then optional custom reference scripts (<customDir>/scripts), then MyCard's official scripts.
  // The folder readers are made once ocgcore is loaded, which gives them the require they look for.
  const customDir = paths.customCards ?? DEFAULT_PATHS.customCards!;
  const customScriptsDir = join(customDir, "scripts");
  const hasCustomScripts = existsSync(customScriptsDir);
  const replaced = new Map<string, string>();
  let customDirReader: ScriptReaderFn | undefined;
  let dir: ScriptReaderFn | undefined;
  wrapper.setScriptReader((path: string) => replaced.get(path.split("/").at(-1)!) ?? null, true);
  if (hasCustomScripts) {
    wrapper.setScriptReader((path) => (customDirReader ??= DirScriptReader(customScriptsDir))(path));
  }
  wrapper.setScriptReader((path) => (dir ??= DirScriptReader(paths.scripts))(path));
  const script = (name: string) => new TextDecoder().decode(wrapper.readScript(name) ?? new Uint8Array());
  const constants = new Constants(script("constant.lua"));

  // Load and merge custom/unreleased cards, archetypes, counters, and card names before binding SqljsCardReader.
  const customOverlay = loadCustomCards(customDir, constants, {
    allowMissingDir: paths.customCards === undefined,
  });
  for (const [setcode, names] of customOverlay.archetypes) {
    const existing = archetypeNames.get(setcode) ?? [];
    const merged = [...existing];
    for (const name of names) {
      if (!merged.some((e) => e.toLowerCase() === name.toLowerCase())) {
        merged.push(name);
      }
    }
    archetypeNames.set(setcode, merged);
  }
  for (const entry of customOverlay.counters) {
    corrections.push({ ...entry, strings: counters.get(entry.code) ?? null });
    if (!defined.has(entry.code)) defined.set(entry.code, entry.name);
  }
  for (const [code, name] of customOverlay.cardNames) cardNames.set(code, name);
  applyCustomCards(db, customOverlay);
  const customByCode = new Map(customOverlay.cards.map((card) => [card.code, card]));

  wrapper.setCardReader(SqljsCardReader(db), true);

  // counters.conf's lines for a card: those limited to it (or its archetypes), and those for every card
  const setcodesOf = (code: number): number[] => {
    const found = row(
      "SELECT setcode & 65535, (setcode >> 16) & 65535, (setcode >> 32) & 65535, (setcode >> 48) & 65535 FROM datas WHERE id = ?",
      code,
    );
    return found ? found.map(Number).filter((each) => each !== 0) : [];
  };
  const correctionsFor = (card: number): [CounterCorrection[], CounterCorrection[]] => {
    const scoped = corrections.filter((line) => line.cards.length + line.archetypes.length > 0);
    const archetypes = scoped.some((line) => line.archetypes.length) && card ? setcodesOf(card) : [];
    return [
      scoped.filter((line) => line.cards.includes(card) || line.archetypes.some((a) => isSetCard(archetypes, a))),
      corrections.filter((line) => line.cards.length + line.archetypes.length === 0),
    ];
  };
  const row = (sql: string, code: number) => (Number.isInteger(code) ? db.exec(sql, [code])[0]?.values[0] : undefined);
  // Built on first use: replacing the names in one card's text needs every name
  let named: Map<string, { cards: number[]; archetypes: number[] }> | undefined;
  const nameMap = () => {
    if (named) return named;
    named = new Map();
    const entry = (name: string) => named!.get(name) ?? named!.set(name, { cards: [], archetypes: [] }).get(name)!;
    const cards =
      db.exec(`SELECT texts.id, texts.name FROM texts JOIN datas ON datas.id = texts.id WHERE ${NOT_ALTERNATE_ARTWORK}`)[0]?.values ?? [];
    for (const [id, name] of cards) entry(cardNames.get(Number(id)) ?? String(name)).cards.push(Number(id));
    for (const [setcode, names] of archetypeNames) for (const name of names) entry(name).archetypes.push(setcode);
    return named;
  };

  return {
    wrapper,
    db,
    constants,
    rulings,
    script,
    cardName: (code) => cardNames.get(code) ?? String(row("SELECT name FROM texts WHERE id = ?", code)?.[0] ?? code),
    cardText: (code) => String(row("SELECT desc FROM texts WHERE id = ?", code)?.[0] ?? ""),
    named: (name) => nameMap().get(name) ?? { cards: [], archetypes: [] },
    archetypeName: (setcode) => archetypeNames.get(setcode)?.[0] ?? `0x${setcode.toString(16)}`,
    archetypeCode: (name) => {
      const wanted = name.toLowerCase();
      for (const [setcode, names] of archetypeNames) if (names.some((n) => n.toLowerCase() === wanted)) return setcode;
      return /^0x[0-9a-fA-F]+$/.test(name) ? parseInt(name, 16) : null;
    },
    counters: () => defined,
    counterNames: (card = 0) =>
      [...new Set([...counters.values(), ...correctionsFor(card).flatMap((lines) => lines.map(({ name }) => name))])],
    counterCode: (name, card = 0) => {
      const singular = name.replace(/ Counters$/, " Counter");
      const [own, everywhere] = correctionsFor(card);
      const codes = (named: [number, string][]) => [...new Set(named.filter(([, n]) => n === singular).map(([code]) => code))];
      const mine = codes(own.map(({ code, name }) => [code, name]));
      if (mine.length) return mine.length === 1 ? mine[0] : null;
      const any = codes([...counters, ...everywhere.map(({ code, name }): [number, string] => [code, name])]);
      return any.length === 1 ? any[0] : null;
    },
    counterCorrections: () => corrections,
    cards: () =>
      (
        db.exec(
          `SELECT datas.id FROM datas JOIN texts ON texts.id = datas.id WHERE ${NOT_ALTERNATE_ARTWORK} AND (datas.type & ${TYPE_TOKEN}) = 0 ORDER BY datas.id`,
        )[0]?.values ?? []
      ).map(([id]) => Number(id)),
    withScript: (code, text, fn) => {
      replaced.set(`c${code}.lua`, text);
      try {
        return fn();
      } finally {
        replaced.delete(`c${code}.lua`);
      }
    },
    customCards: () => customOverlay.cards,
    customCard: (code) => customByCode.get(code),
    isCustom: (code) => customByCode.has(code),
    customOverlay: () => customOverlay,
  };
}
