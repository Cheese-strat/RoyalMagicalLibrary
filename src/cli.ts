import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_PATHS, openLibrary, type Library } from "./lib/library.js";
import type { Region } from "./lib/rulingSchema.js";
import { BRIDGE_DECISIONS, type BridgeId } from "./builders/scriptWriters/YGOPRO/bridgeDecisions.js";
import { explainCard, explained, lineOf, standing, type Difference } from "./check.js";
import { buildCard, complete, type CardBuild } from "./pipeline.js";

const RML_DIR = "cards";
const YGOPRO_DIR = "RML_scripts/ygopro";

/** Terminal colours, left out when NO_COLOR is set (no-color.org). */
const paint = (code: string) => (text: string) => (process.env.NO_COLOR || !text ? text : `\x1b[${code}m${text}\x1b[0m`);
const green = paint("32");
const red = paint("31");
const yellow = paint("33");
/** The words a stage stopped at: bold, underlined red. */
const cause = paint("1;4;31");
/** Card text has Windows line endings; a terminal shows \r as going back to the line's start. */
const lines = (text: string) => text.replace(/\r\n/g, "\n");

const USAGE = `Usage:
  npm run build   -- [<card>...] [--archetype NAME] [--only-custom]
      Reads each card's text into RML and writes a YGOPro script from it: ${RML_DIR}/<code>.json
      for each card described completely, ${YGOPRO_DIR}/c<code>.lua for each that needs a script.
      A file is only ever complete: a card with anything not handled gets none.
  npm run report  -- [<card>...] [--archetype NAME] [--only-custom]
      How many cards get through each stage, and what stops the most of them; with cards
      or an archetype given, a line for each card too, saying where its reading stopped.
      Of the scripts written: how many match MyCard's, how many differ only where a ruling
      or a bridge decision (the writer's named encoding for ocgcore) explains it, and what
      differs on the most cards that nothing explains.
  npm run inspect -- <card>
      One card at every stage: its text, green as far as the reader got and red from where it
      stopped, the stage and reason it stopped, what it warns of, its RML, our script and
      MyCard's, what each registers in the engine, and for each difference what explains it.

A card is given by its code, its name, or part of its name; with none, every card
(alternate artworks and Tokens left out). --archetype keeps those of an archetype, by its
name in strings.conf or its code in hex (0x115). --only-custom keeps only cards loaded
from custom/unreleased definitions.

Data:
  --scripts DIR      MyCard's card scripts    (default ${DEFAULT_PATHS.scripts})
  --database FILE    cards.cdb                (default ${DEFAULT_PATHS.database})
  --strings FILE     strings.conf             (default ${DEFAULT_PATHS.strings})
  --archetypes FILE  corrections to its archetype names (default ${DEFAULT_PATHS.archetypes})
  --rulings DIR      ruling JSON folder       (default ${DEFAULT_PATHS.rulings})
  --custom DIR       custom/unreleased cards  (default ${DEFAULT_PATHS.customCards})
  --region REGION    rulings region: TCG|OCG  (default ${DEFAULT_PATHS.region})`;

const COMMANDS = ["build", "report", "inspect"];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    archetype: { type: "string" },
    "only-custom": { type: "boolean", default: false },
    scripts: { type: "string", default: DEFAULT_PATHS.scripts },
    database: { type: "string", default: DEFAULT_PATHS.database },
    strings: { type: "string", default: DEFAULT_PATHS.strings },
    archetypes: { type: "string", default: DEFAULT_PATHS.archetypes },
    rulings: { type: "string", default: DEFAULT_PATHS.rulings },
    custom: { type: "string" },
    region: { type: "string", default: DEFAULT_PATHS.region },
    help: { type: "boolean", short: "h" },
  },
});
const [command, ...names] = positionals;
if (values.help || !COMMANDS.includes(command ?? "") || (command === "inspect" && names.length !== 1)) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}

const region = values.region!.toUpperCase();
if (region !== "TCG" && region !== "OCG") fail(`Unknown region "${values.region}": use TCG or OCG`);

const library = await openLibrary({
  scripts: values.scripts!,
  database: values.database!,
  strings: values.strings!,
  archetypes: values.archetypes!,
  rulings: values.rulings!,
  ...(values.custom !== undefined ? { customCards: values.custom } : {}),
  region: region as Region,
});
const unfiltered = !names.length && !values.archetype && !values["only-custom"];
const codes = select(library, names, values.archetype, Boolean(values["only-custom"]), command === "inspect");
if (command === "build") build(codes, unfiltered);
else if (command === "report") report(codes, !unfiltered);
else inspect(codes);

// ---- choosing cards ----

/** The cards named (by code, name or part of a name; every card when none is), kept to an archetype's when one is given. */
function select(
  library: Library,
  names: string[],
  archetype: string | undefined,
  onlyCustom: boolean,
  includeTokens = false,
): number[] {
  const all = includeTokens
    ? (
        library.db.exec(
          "SELECT datas.id FROM datas JOIN texts ON texts.id = datas.id WHERE (datas.alias = 0 OR (ABS(datas.id - datas.alias) >= 20 AND NOT EXISTS (SELECT 1 FROM texts AS original WHERE original.id = datas.alias AND original.name = texts.name))) ORDER BY datas.id",
        )[0]?.values ?? []
      ).map(([id]) => Number(id))
    : library.cards();
  let codes = names.length ? [...new Set(names.flatMap((name) => named(library, all, name)))] : all;
  if (onlyCustom) codes = codes.filter((code) => library.isCustom(code));
  if (archetype !== undefined) {
    const set = library.archetypeCode(archetype);
    if (set === null) fail(`No archetype named "${archetype}" in strings.conf, archetypes.conf, or custom/`);
    // Four archetypes of 16 bits each, split by SQLite: a JavaScript number can't hold all 64 bits
    const rows = library.db.exec(
      "SELECT id, setcode & 65535, (setcode >> 16) & 65535, (setcode >> 32) & 65535, (setcode >> 48) & 65535 FROM datas",
    )[0]?.values;
    const setcodes = new Map((rows ?? []).map(([id, ...four]) => [Number(id), four.map(Number)]));
    codes = codes.filter((code) => (setcodes.get(code) ?? []).some((setcode) => isSetCard(setcode, set)));
  }
  if (!codes.length) {
    if (onlyCustom) {
      const customDir = values.custom ?? DEFAULT_PATHS.customCards!;
      if (library.customCards().length === 0) {
        fail(`No custom/unreleased cards found in ${customDir}`);
      }
      if (!names.length && archetype === undefined) {
        fail(
          `No buildable custom/unreleased cards found in ${customDir} (only Tokens are defined; use inspect <token> to view Tokens)`,
        );
      }
      fail("No custom/unreleased cards matched the given filter");
    }
    fail("No cards chosen");
  }
  return codes;
}

/** A card by its code, by its whole name (any case), or every card whose name contains the text. */
function named(library: Library, all: number[], name: string): number[] {
  if (/^\d+$/.test(name)) return [Number(name)];
  const cards = all.map((code) => ({ code, name: library.cardName(code).toLowerCase() }));
  const wanted = name.toLowerCase();
  const exact = cards.filter((card) => card.name === wanted);
  const found = exact.length ? exact : cards.filter((card) => card.name.includes(wanted));
  if (!found.length) fail(`No card named like "${name}"`);
  return found.map((card) => card.code);
}

/** ocgcore's IsSetCard, for one of a card's archetypes: set's, or a sub-archetype of it ("Sky Striker Ace" 0x1115 is "Sky Striker" 0x115). */
function isSetCard(setcode: number, set: number) {
  return setcode !== 0 && (setcode & 0xfff) === (set & 0xfff) && (setcode & set & 0xf000) === (set & 0xf000);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// ---- build ----

/**
 * Writes each card's RML and script. Only a complete card gets a file; one
 * that no longer reads loses the file an earlier build gave it. The release
 * read from scripts (files with a scriptHash) is kept until its cards are read
 * from text, which replaces them one by one.
 */
function build(codes: number[], unfiltered: boolean) {
  mkdirSync(RML_DIR, { recursive: true });
  mkdirSync(YGOPRO_DIR, { recursive: true });
  let described = 0;
  let scripts = 0;
  let noScript = 0;
  for (const code of codes) {
    const card = buildCard(library, code, { check: false });
    const rmlFile = join(RML_DIR, `${code}.json`);
    const scriptFile = join(YGOPRO_DIR, `c${code}.lua`);
    if (!complete(card)) {
      if (existsSync(rmlFile) && JSON.parse(readFileSync(rmlFile, "utf8")).source?.scriptHash === "") rmSync(rmlFile);
    } else {
      writeFileSync(rmlFile, JSON.stringify(card.rml, null, 1) + "\n");
      described++;
    }
    if (typeof card.ygopro === "string") {
      writeFileSync(scriptFile, card.ygopro);
      scripts++;
    } else rmSync(scriptFile, { force: true });
    if (card.ygopro === null) noScript++;
  }
  let pruned = 0;
  if (unfiltered) {
    const loadedCodes = new Set(codes);
    for (const file of readdirSync(RML_DIR)) {
      const match = /^(\d+)\.json$/.exec(file);
      if (!match) continue;
      const code = Number(match[1]);
      if (loadedCodes.has(code)) continue;
      const rmlFile = join(RML_DIR, file);
      try {
        const parsed = JSON.parse(readFileSync(rmlFile, "utf8")) as { source?: { origin?: string } };
        if (parsed.source?.origin === "custom" || parsed.source?.origin === "unreleased") {
          rmSync(rmlFile, { force: true });
          rmSync(join(YGOPRO_DIR, `c${code}.lua`), { force: true });
          pruned++;
        }
      } catch {
        // Ignore unreadable/non-JSON files
      }
    }
  }
  console.log(
    `${codes.length} cards: ${described} read completely (${RML_DIR}/), ${scripts} scripts written (${YGOPRO_DIR}/), ` +
      `${noScript} need no script${pruned ? `, ${pruned} stale custom artifacts pruned` : ""}. npm run report says what stops the rest.`,
  );
}

// ---- showing how far a card got ----

/** Where reading stopped, in words: "names, in the monster effect: no card or archetype is named "Hyenas"". */
function stopped(card: CardBuild): string | undefined {
  if (card.error) return `the reader threw: ${card.error}`;
  if (card.stop) return card.stop.message;
}

/** A card's progress in a word or two for each stage it reached: "STOPPED at names", "READ NO_SCRIPT MATCHES". */
function status(card: CardBuild): string {
  if (!complete(card)) return red(`STOPPED at ${card.stop?.stage ?? "the reader"}`);
  const words = [green("READ")];
  if (card.ygopro !== undefined) words.push(card.ygopro === null ? "NO_SCRIPT" : "WRITTEN");
  else words.push(red("UNWRITTEN"));
  if (card.check) {
    const { status } = card.check;
    words.push(
      status === "MATCHES"
        ? green(status)
        : status === "EXPLAINED" || status === "NO_REFERENCE_SCRIPT"
          ? yellow(status)
          : red(status),
    );
  }
  return words.join(" ");
}

/**
 * Each part of the text, green as far as the reader got and red from where it stopped, with the words it
 * stopped at underlined. A part is shown as the stage that stopped was given it: with its names replaced
 * by codes once the names stage has read it.
 */
function showReading(card: CardBuild): string {
  const stop = card.stop;
  if (!stop) return (complete(card) ? green : red)(lines(library.cardText(card.code)));
  return stop.parts
    .map((part, i) => {
      const text = part.replaced ?? part.text;
      const label = `[${part.label}]`;
      if (i < stop.part || part.flavor) return `${label}\n${green(lines(text))}`;
      if (i > stop.part) return `${label} (not reached)\n${red(lines(text))}`;
      const end = stop.at + stop.length;
      return `${label}\n${green(lines(text.slice(0, stop.at)))}${cause(lines(text.slice(stop.at, end)))}${red(lines(text.slice(end)))}`;
    })
    .join("\n\n");
}

// ---- checking ----

/**
 * A card through every stage, its script checked against MyCard's, and the differences the rulings explain (check.ts's
 * explain): each ruling that gave the card a value is tried by building the card again without it.
 */
function checked(code: number): CardBuild {
  const card = buildCard(library, code, { check: true });
  if (card.check)
    explainCard(library, card.check, card.rml?.ruled, (rulings) => buildCard(library, code, { check: true, rulings }).check);
  return card;
}

/** A ruling's name, with a warning when only Cheesestrat's word stands behind it. */
function rulingName(id: string): string {
  return standing(library.rulings.get(id)) === "PLAYER" ? `${id} (only Cheesestrat's word)` : id;
}

/** A bridge decision as the check cites it: bridge:<id>. */
function bridgeName(id: BridgeId): string {
  return `bridge:${id}`;
}

/** What explains a difference: its rulings (with the warning), then its bridge decisions. */
function explainers(atom: Difference): string[] {
  return [...atom.rulings.map(rulingName), ...atom.bridges.map(bridgeName)];
}

// ---- report ----

function report(codes: number[], listEach: boolean) {
  const cards = codes.map(checked);
  if (listEach)
    for (const card of cards) console.log([card.code, card.name, status(card), stopped(card)].filter(Boolean).join("\t"));
  const count = (keep: (card: CardBuild) => boolean) => cards.filter(keep).length;
  const line = (n: number, what: string) =>
    `  ${String(n).padStart(6)}  ${((100 * n) / cards.length).toFixed(1).padStart(5)}%  ${what}`;
  console.log(`\n${cards.length} cards`);
  console.log(line(count(complete), "text → RML: read completely"));
  console.log(
    line(count((card) => card.ygopro !== undefined), `RML → YGOPro: written (${count((card) => card.ygopro === null)} need no script)`),
  );
  console.log(line(count((card) => card.check?.status === "MATCHES"), "register what MyCard's script registers"));
  const explainedCards = cards.filter((card) => card.check?.status === "EXPLAINED");
  // An explanation rests on Cheesestrat's word alone when one of its differences is explained by no ruling with a
  // source and no bridge decision
  const onWord = explainedCards.filter((card) =>
    card.check!.atoms.some(
      (atom) => !atom.bridges.length && atom.rulings.every((id) => standing(library.rulings.get(id)) === "PLAYER"),
    ),
  ).length;
  const byBridge = explainedCards.filter((card) => card.check!.atoms.some((atom) => atom.bridges.length)).length;
  const onlyBridge = explainedCards.filter((card) => card.check!.atoms.every((atom) => !atom.rulings.length)).length;
  const notes = [
    ...(onWord ? [`${onWord} only on Cheesestrat's word`] : []),
    ...(byBridge ? [`${byBridge} by a bridge decision, ${onlyBridge} by bridge decisions alone`] : []),
  ];
  console.log(
    line(
      explainedCards.length,
      `differ only where a ruling or a bridge decision explains it${notes.length ? ` (${notes.join("; ")})` : ""}`,
    ),
  );
  const noRef = count((card) => card.check?.status === "NO_REFERENCE_SCRIPT");
  if (noRef) console.log(line(noRef, "have no MyCard reference script (loaded cleanly in ocgcore)"));
  const differ = count((card) => card.check?.status === "DIFFERS");
  const errors = count((card) => card.check?.status === "ENGINE_ERROR");
  if (differ || errors) console.log(`          (${differ} register differently, ${errors} gave an engine error: npm run inspect)`);
  // The writer's bridge tags are cited only when its effects line up with what ours registers
  const unaligned = cards.filter((card) => card.check?.bridge && !card.check.bridge.aligned);
  if (unaligned.length)
    console.log(
      `          (${unaligned.length} whose bridge tags don't line up with what ours registers, so cite none: ${unaligned
        .slice(0, 5)
        .map((card) => card.code)
        .join(", ")}${unaligned.length > 5 ? ", ..." : ""})`,
    );
  // What stops the most cards: the stage and its reason, with the part left out, so a reason counts across parts
  const counts = new Map<string, number>();
  for (const card of cards) {
    const stop = card.stop;
    const what = card.error ? `the reader threw: ${card.error}` : stop && `${stop.stage}: ${stop.reason}`;
    if (what) counts.set(what, (counts.get(what) ?? 0) + 1);
  }
  top("What stops the most cards reading:", counts);
  // What stops the most cards that read completely being written: each reason once for each card it stops
  const writing = new Map<string, number>();
  for (const card of cards) for (const what of card.unwritten ?? []) writing.set(what, (writing.get(what) ?? 0) + 1);
  top("What stops the most cards writing:", writing);
  // What differs on the most cards, where nothing explains it, and what each ruling explains: each once for each card
  const differs = new Map<string, number>();
  const rulings = new Map<string, number>();
  const bridges = new Map<string, number>();
  for (const card of cards) {
    const atoms = card.check?.atoms ?? [];
    for (const atom of new Set(atoms.filter((each) => !explained(each)).map((each) => each.atom)))
      differs.set(atom, (differs.get(atom) ?? 0) + 1);
    for (const id of new Set(atoms.flatMap((each) => each.rulings))) rulings.set(rulingName(id), (rulings.get(rulingName(id)) ?? 0) + 1);
    for (const id of new Set(atoms.flatMap((each) => each.bridges))) bridges.set(bridgeName(id), (bridges.get(bridgeName(id)) ?? 0) + 1);
  }
  top("What differs on the most cards (nothing explains it):", differs);
  top("What the rulings explain (cards):", rulings);
  top("What the bridge decisions explain (cards):", bridges);
}

/** The 20 reasons that stop the most cards, under a title; nothing when none do. */
function top(title: string, counts: Map<string, number>) {
  if (!counts.size) return;
  console.log(`\n${title}`);
  for (const [what, n] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${String(n).padStart(6)}  ${what}`);
}

// ---- inspect ----

/**
 * Where reading stopped on one line, and why below it. Several things expected there are a list, one a line, in the
 * order of the alphabet, so those that start with the same words are together.
 */
function whyStopped(stop: NonNullable<CardBuild["stop"]>): string {
  const where = `${stop.stage}, in the ${stop.parts[stop.part].label}:`;
  if (stop.expected.length < 2) return `${where}\n${stop.reason}`;
  // Without its quotes, so a word is before the longer wordings that start with it
  const bare = (each: string) => each.replace(/"/g, "");
  const sorted = [...stop.expected].sort((a, b) => bare(a).localeCompare(bare(b), "en", { sensitivity: "base" }));
  return `${where}\nexpected one of these ${sorted.length}:\n${sorted.map((each) => `  ${each}`).join("\n")}`;
}

function inspect(codes: number[]) {
  if (codes.length > 1) {
    console.log(codes.map((code) => `${code}\t${library.cardName(code)}`).join("\n"));
    fail(`${codes.length} cards are named like that: give one, by its code or its whole name`);
  }
  const [code] = codes;
  const card = checked(code);
  const section = (title: string, body: string) => console.log(`\n--- ${title}\n${body.trimEnd()}`);
  console.log(`=== ${card.name} (${code}): ${status(card)}`);
  const custom = library.customCard(code);
  if (custom) {
    const meta = [custom.file, ...(custom.override ? ["override"] : []), ...(custom.set ? [`set ${custom.set}`] : [])];
    console.log(`Source: ${custom.origin} (${meta.join(", ")})`);
  }
  section(`Text (${green("green")}: read, ${red("red")}: not)`, showReading(card));
  const stop = stopped(card);
  if (stop) section("Stopped at", card.stop ? whyStopped(card.stop) : stop);
  if (card.warnings.length)
    section("Warnings", card.warnings.map((warning) => (warning.part ? `in the ${warning.part}: ` : "") + warning.reason).join("\n"));
  if (card.rml?.ruled?.length)
    section(
      `Rulings applied (${library.rulings.region})`,
      card.rml.ruled.map((tag) => `${tag.path} ← ${tag.rulings.join(", ")}`).join("\n"),
    );
  if (card.rml) section("RML", JSON.stringify(card.rml, null, 1));
  if (card.unwritten) section("Not written, because", card.unwritten.join("\n"));
  if (card.ygopro !== undefined) section("Our YGOPro script", card.ygopro ?? "(none: the card needs no script)");
  const theirs = library.script(`c${code}.lua`);
  section(`MyCard's script (${values.scripts}/c${code}.lua)`, theirs || "(none)");
  if (card.check) {
    section("What MyCard's registers", card.check.official.join("\n") || "(nothing)");
    section("What ours registers", card.check.ours.join("\n") || "(nothing)");
    section(
      `Check: ${card.check.status}`,
      card.check.status === "NO_REFERENCE_SCRIPT"
        ? "(no MyCard reference script; ours loaded cleanly in ocgcore)"
        : card.check.atoms
            .map((atom) => `${lineOf(atom)}\n    ${explained(atom) ? `← ${explainers(atom).join(", ")}` : "nothing explains it"}`)
            .join("\n"),
    );
    // The bridge decisions cited, and those the script's functions follow, with why
    const bridge = card.check.bridge;
    const cited = [...new Set(card.check.atoms.flatMap((atom) => atom.bridges))];
    const decisions = [...new Set([...cited, ...(bridge?.functions ?? [])])];
    if (bridge && (decisions.length || !bridge.aligned))
      section(
        "Bridge decisions (the writer's encodings for ocgcore: YGOPRO/bridgeDecisions.ts)",
        [
          ...(bridge.aligned ? [] : ["(our effects don't line up with the writer's tags, so none is cited)"]),
          ...decisions.map(
            (id) =>
              `${bridgeName(id)}${cited.includes(id) ? "" : " (in its functions, which the check doesn't compare)"}\n    ${BRIDGE_DECISIONS[id].reason}\n    source: ${BRIDGE_DECISIONS[id].source}`,
          ),
        ].join("\n"),
      );
  }
}
