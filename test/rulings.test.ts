import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  konamiReader,
  type TextWarning,
} from "../src/builders/EnglishReader/konamiReader.js";
import { TextStop } from "../src/builders/EnglishReader/parts.js";
import { effectCategories } from "../src/builders/scriptWriters/library/categories.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import { DEFAULT_PATHS, openLibrary } from "../src/lib/library.js";
import { textAlone, valueAt } from "../src/lib/ruled.js";
import type { RawRuling, Ruling } from "../src/lib/rulingSchema.js";
import {
  FIELDS,
  GIVE_FIELDS,
  LIKE_WORDS,
  loadRulings,
  normalizeRuling,
  problemsOf,
  RULINGS_DIR,
  Rulings,
  rulingsFor,
  SOURCE_FIELDS,
} from "../src/lib/rulings.js";

const library = await openLibrary();
const all = loadRulings();
const tcg = library.rulings;
/** A value as it is written to a file: without what is undefined. */
const written = (value: unknown) => JSON.parse(JSON.stringify(value));
/**
 * A value as JSON with every object's keys sorted: an object's keys have no order in RML, and a key a ruling unsets
 * comes back last when its tag is undone (Shattered Axe's speed).
 */
const canonical = (value: unknown): string =>
  JSON.stringify(written(value), (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
/** A card as read, or undefined when its text doesn't read yet. */
function read(
  code: number,
  rulings: Rulings = tcg,
  warnings: TextWarning[] = [],
): CardSchema | undefined {
  try {
    return konamiReader(library, code, "test", warnings, rulings);
  } catch (error) {
    if (error instanceof TextStop) return undefined;
    throw error;
  }
}

// ---- the database ----

const BY_CHEESESTRAT = {
  from: "PLAYER",
  by: "Cheesestrat",
  date: "2026-11-16",
} as const;
const ruling = (id: string, rest: Partial<Ruling> = {}): Ruling => ({
  id,
  statement: "A rule.",
  kind: "MEANING",
  region: "OCG",
  status: "APPLIED",
  sources: [BY_CHEESESTRAT],
  ...rest,
});

test("every ruling in the database is in the format, which loading it checks", () => {
  assert.ok(all.length > 0);
  assert.deepEqual(problemsOf(ruling("a-rule"), "a-rule.json"), []);
});

test("what isn't in the format is said, while omitted id/region/status/sources default cleanly", () => {
  const problems = (written: RawRuling, file = `${written.id ?? "a-rule"}.json`) =>
    problemsOf(written, file).join("\n");
  // Minimal ruling: id, region, status and sources can all be omitted
  assert.equal(
    problems({ statement: "A rule.", kind: "MEANING" }, "general/a-rule.json"),
    "",
  );
  assert.deepEqual(
    normalizeRuling({ statement: "A rule.", kind: "MEANING" }, "tcg/my-tcg-rule.json"),
    {
      id: "my-tcg-rule",
      statement: "A rule.",
      kind: "MEANING",
      region: "TCG",
      status: "APPLIED",
      sources: [],
    },
  );
  assert.equal(
    problems(ruling("a-rule", { status: "WAITING", sources: [] })),
    "",
  );
  assert.match(
    problems({ ...ruling("a-rule"), note: "x" } as Ruling),
    /"note" isn't a field/,
  );
  assert.match(
    problems(ruling("a-rule"), "another.json"),
    /isn't its file's name/,
  );
  assert.match(
    problems(ruling("A_Rule")),
    /lower-case words joined by hyphens/,
  );
  assert.match(
    problems(ruling("a-rule", { priority: "high" as unknown as number })),
    /priority isn't a number/,
  );
  assert.match(problems(ruling("a-rule", { kind: "CARD" })), /names its cards/);
  assert.match(
    problems(ruling("a-rule", { kind: "CARD", cards: [4334811] })),
    /says what it gives its cards/,
  );
  assert.match(
    problems(ruling("a-rule", { kind: "ADDITION", cards: [4334811] })),
    /names its cards/,
  );
  assert.match(
    problems(ruling("a-rule", { gives: [{ sets: { rules: true } }] })),
    /a MEANING ruling gives nothing/,
  );
  const giving = (give: object) =>
    problems(ruling("a-rule", { kind: "ADDITION", gives: [give] }));
  assert.equal(
    giving({
      each: "effects/*",
      where: { kind: { $in: ["TRIGGER", "FLIP"] } },
      sets: { speed: 2 },
    }),
    "",
  );
  assert.equal(
    giving({
      card: { printed: { level: { $gte: 5, $lte: 6 } } },
      unsets: ["effects/0/limit"],
    }),
    "",
  );
  assert.match(
    giving({ each: "effects/*" }),
    /sets nothing, adds nothing and isn't unsaid/,
  );
  assert.match(
    giving({
      where: { kind: { $oneOf: ["TRIGGER"] } },
      sets: { speed: 2 },
    }),
    /\$oneOf isn't a word/,
  );
  assert.match(
    giving({
      where: { level: { $lte: "4" } },
      sets: { speed: 2 },
    }),
    /\$lte takes a number/,
  );
  assert.match(
    giving({ only: { kind: "TRIGGER" }, sets: { speed: 2 } }),
    /"only" isn't a field of gives/,
  );
  assert.match(
    giving({ adds: [{ path: "flags" }] }),
    /an add without its path or its entry/,
  );
  assert.match(
    problems(ruling("a-rule", { replaces: ["another"] })),
    /only a TCG ruling replaces/,
  );
  assert.match(
    problems(
      ruling("a-rule", {
        sources: [{ from: "QA", id: 9667, date: "24 March 2017", says: "x" }],
      }),
    ),
    /date isn't a day/,
  );
  assert.match(
    problems(
      ruling("a-rule", {
        sources: [{ from: "QA", id: 9667, date: "2017-03-24" } as never],
      }),
    ),
    /without its says/,
  );
  assert.throws(
    () => new Rulings([ruling("a-rule"), ruling("a-rule")], "TCG"),
    /same id/,
  );
  assert.throws(
    () =>
      new Rulings(
        [ruling("a-rule", { region: "TCG", replaces: ["missing"] })],
        "TCG",
      ),
    /isn't an OCG ruling/,
  );
});

test("rulings.schema.json stays in sync with rulings.ts validation rules", () => {
  const schema = JSON.parse(
    readFileSync(join(RULINGS_DIR, "rulings.schema.json"), "utf8"),
  );
  assert.deepEqual(
    new Set(Object.keys(schema.properties)),
    FIELDS,
  );
  assert.deepEqual(
    new Set(Object.keys(schema.$defs.give.properties)),
    GIVE_FIELDS,
  );
  const likeObj = schema.$defs.like.oneOf.find(
    (branch: { type?: string }) => branch.type === "object",
  );
  assert.deepEqual(new Set(Object.keys(likeObj.properties)), LIKE_WORDS);
  const sourceKinds = new Set(
    schema.$defs.source.oneOf.map(
      (branch: { properties: { from: { const: string } } }) =>
        branch.properties.from.const,
    ),
  );
  assert.deepEqual(sourceKinds, new Set(Object.keys(SOURCE_FIELDS)));
});

test("openLibrary loads rulings on startup from nested folders and respects region", async () => {
  assert.equal(library.rulings.region, "TCG");
  const ocgLib = await openLibrary({ ...DEFAULT_PATHS, region: "OCG" });
  assert.equal(ocgLib.rulings.region, "OCG");

  // Editing/adding JSON files in a custom rulings directory is picked up automatically on startup
  const dir = mkdtempSync(join(tmpdir(), "rml-rulings-"));
  try {
    mkdirSync(join(dir, "general"), { recursive: true });
    mkdirSync(join(dir, "tcg"), { recursive: true });
    writeFileSync(
      join(dir, "general", "base-rule.json"),
      JSON.stringify({ statement: "Base OCG rule.", kind: "MEANING" }),
    );
    writeFileSync(
      join(dir, "tcg", "tcg-override.json"),
      JSON.stringify({
        statement: "TCG override.",
        kind: "MEANING",
        replaces: ["base-rule"],
      }),
    );
    const loaded = loadRulings(dir);
    assert.deepEqual(
      loaded.map((r) => [r.id, r.region, r.status]),
      [
        ["base-rule", "OCG", "APPLIED"],
        ["tcg-override", "TCG", "APPLIED"],
      ],
    );
    assert.equal(new Rulings(loaded, "TCG").holds("base-rule"), false);
    assert.equal(new Rulings(loaded, "TCG").holds("tcg-override"), true);
    assert.equal(new Rulings(loaded, "OCG").holds("base-rule"), true);
    assert.equal(new Rulings(loaded, "OCG").holds("tcg-override"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the TCG plays by the OCG's rulings, but for those a TCG ruling that holds replaces; the OCG by its own", () => {
  const rulings = [
    ruling("base"),
    ruling("kept"),
    ruling("tcg-own", { region: "TCG", replaces: ["base"] }),
    ruling("tcg-waiting", {
      region: "TCG",
      replaces: ["kept"],
      status: "WAITING",
      question: "?",
      meanwhile: "The OCG's.",
    }),
  ];
  const holding = (region: "OCG" | "TCG") =>
    rulings
      .map(({ id }) => id)
      .filter((id) => new Rulings(rulings, region).holds(id));
  assert.deepEqual(holding("TCG"), ["kept", "tcg-own"]);
  assert.deepEqual(holding("OCG"), ["base", "kept"]);
  assert.throws(
    () => new Rulings(rulings, "TCG").holds("no-such-ruling"),
    /no ruling no-such-ruling/,
  );
  // The database's own: a Tribute Set isn't a Normal Summon in the TCG either, until the TCG's ruling on it is decided
  assert.equal(
    tcg.get("tcg-a-tribute-set-is-a-normal-summon").status,
    "WAITING",
  );
  assert.ok(tcg.holds("a-tribute-set-is-not-a-normal-summon"));
});

// ---- the reader ----

test("the reader references every ruling it follows itself (via holds() or ruling: comment), and no unknown ruling id", () => {
  const folder = new URL("../src/builders/EnglishReader/", import.meta.url)
    .pathname;
  const source = [folder, join(folder, "grammar")]
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith(".ts"))
        .map((file) => readFileSync(join(dir, file), "utf8")),
    )
    .join("\n")
    // A comment's lines, joined: an id can end one line and... not be split, but "ruling:" and its id can
    .replace(/\n\s*(\*|\/\/)\s*/g, " ");
  const unnamed = all
    .filter(
      ({ gives, status, id }) =>
        !gives && status === "APPLIED" && !source.includes(id),
    )
    .map(({ id }) => id);
  assert.deepEqual(unnamed, []);
  const named = [
    ...[...source.matchAll(/\bruling: ([a-z0-9]+(?:-[a-z0-9]+)+)/g)].map(
      (match) => match[1],
    ),
    ...[...source.matchAll(/\bholds\(\s*"([a-z0-9]+(?:-[a-z0-9]+)+)"\s*\)/g)].map(
      (match) => match[1],
    ),
  ];
  assert.ok(named.length > 0);
  assert.deepEqual(
    named.filter((id) => !all.some((ruling) => ruling.id === id)),
    [],
  );
});

test("no ruling that gives a card something is APPLIED without a card that shows it", () => {
  assert.deepEqual(
    all
      .filter(
        ({ kind, status, examples }) =>
          kind !== "MEANING" && status === "APPLIED" && !examples?.length,
      )
      .map(({ id }) => id),
    [],
  );
});

for (const { id, kind, status, examples } of all)
  for (const example of examples ?? [])
    test(`${id}: ${example.name} shows it at ${example.path}`, () => {
      assert.equal(status, "APPLIED");
      assert.equal(library.cardName(example.card), example.name);
      const card = read(example.card);
      assert.ok(card, "the card doesn't read");
      const value = valueAt(card, example.path);
      assert.notEqual(value, undefined, "nothing is there");
      if ("value" in example) assert.deepEqual(value, example.value);
      const tag = card.ruled?.find((tag) => tag.path === example.path);
      // What a ruling gives is tagged with it; what words mean is the text's own
      if (kind === "MEANING") assert.equal(tag, undefined);
      else
        assert.ok(tag?.rulings.includes(id), "no tag there names the ruling");
    });

test("a card's tags undone give the card as its text alone reads: read with no ruling that gives anything, on every card that reads", () => {
  const meanings = tcg.where(({ kind }) => kind === "MEANING");
  const different: string[] = [];
  let cards = 0;
  let tagged = 0;
  for (const code of library.cards()) {
    const card = read(code);
    if (!card) continue;
    cards++;
    if (card.ruled) tagged++;
    for (const tag of card.ruled ?? []) {
      assert.ok(
        valueAt(card, tag.path) !== undefined || tag.without !== undefined,
        `${card.name}: a tag at ${tag.path}, where nothing is`,
      );
      for (const id of tag.rulings)
        assert.ok(
          tcg.holds(id) && tcg.get(id).kind !== "MEANING",
          `${card.name}: tagged with ${id}`,
        );
    }
    const alone = read(code, meanings);
    assert.ok(alone, `${card.name} doesn't read without the rulings`);
    assert.equal(alone.ruled, undefined);
    if (canonical(textAlone(card)) !== canonical(alone))
      different.push(`${code} ${card.name}`);
  }
  assert.deepEqual(different, []);
  // The cards that read when this was written (2026-11-17): fewer would mean the check checks less
  assert.ok(
    cards >= 1329 && tagged >= 1187,
    `${cards} cards read, ${tagged} of them tagged`,
  );
});

test("a ruling that doesn't hold gives nothing: in the OCG a TCG ruling's, and anywhere a ruling taken out", () => {
  const NEW_FACE = 6547248;
  assert.equal(read(NEW_FACE)!.effects![1].speed, 2);
  const without = read(
    NEW_FACE,
    tcg.where(({ id }) => id !== "a-traps-trigger-effects-are-spell-speed-2"),
  )!;
  assert.equal(without.effects![1].speed, 1);
  assert.ok(
    !without.ruled!.some((tag) =>
      tag.rulings.includes("a-traps-trigger-effects-are-spell-speed-2"),
    ),
  );
  // A Ritual Monster without its ruling is Normal Summoned as its Level says: one ruling's gift isn't another's
  const flair = read(
    42759961,
    tcg.where(({ id }) => id !== "ritual-monsters-are-ritual-summoned"),
  )!;
  assert.deepEqual(
    [
      flair.rules.cannotNormalSummon,
      flair.summons?.map(({ method }) => method),
    ],
    [false, ["NORMAL"]],
  );
});

// ---- what a ruling's file gives ----

const SCRAP_RECYCLER = 4334811;
/** The database's rulings and one more, as a region has them. */
const withRuling = (extra: Ruling, region: "OCG" | "TCG" = "TCG") =>
  new Rulings([...all, extra], region);
const giving = (gives: Ruling["gives"], rest: Partial<Ruling> = {}) =>
  ruling("a-test-ruling", { kind: "ADDITION", gives, ...rest });
const tagsOf = (card: CardSchema, id = "a-test-ruling") =>
  card.ruled!.filter((tag) => tag.rulings.includes(id));

test("a ruling gives what its file says: to the cards like its card, at each value like its where, what it sets and adds, tagged", () => {
  // Scrap Recycler's third effect is an Ignition Effect with a limit for this copy, whose draw targets its player
  // (which-effects-target-a-player); its first two are its triggers
  const machines = {
    printed: { kind: "MONSTER", race: { $any: ["MACHINE", "ROCK"] } },
  };
  const once = giving([
    {
      card: machines,
      each: "effects/*",
      where: {
        kind: "IGNITION",
        limit: { shared: "COPY" },
        flags: ["PLAYER_TARGET"],
        cost: { $has: { move: "TO_DECK" } },
        $not: { mandatory: true },
      },
      sets: [
        { path: "speed", value: 3 },
        { path: "limit/count", value: 2 },
      ],
      adds: [
        { path: "flags", entry: "CANNOT_DISABLE" },
        { path: "requires", entry: { turn: "OWN" } },
      ],
    },
    // A name goes before one name or after another, where the list has that one
    {
      card: machines,
      each: "effects/0",
      adds: [
        { path: "flags", entry: "CARD_TARGET", before: "DAMAGE_STEP" },
        { path: "flags", entry: "UNCOPYABLE", after: "DAMAGE_STEP" },
      ],
    },
  ]);
  const plain = read(SCRAP_RECYCLER)!;
  const card = read(SCRAP_RECYCLER, withRuling(once))!;
  const [first, , third] = card.effects!;
  assert.deepEqual(
    [third.speed, third.limit!.count, third.flags, third.requires],
    [3, 2, ["PLAYER_TARGET", "CANNOT_DISABLE"], [{ turn: "OWN" }]],
  );
  assert.deepEqual(first.flags, ["CARD_TARGET", "DAMAGE_STEP", "UNCOPYABLE"]);
  assert.deepEqual(tagsOf(card), [
    { path: "effects/2/speed", rulings: ["a-test-ruling"], without: 1 },
    { path: "effects/2/limit/count", rulings: ["a-test-ruling"], without: 1 },
    { path: "effects/2/flags/CANNOT_DISABLE", rulings: ["a-test-ruling"] },
    { path: "effects/2/requires/0", rulings: ["a-test-ruling"] },
    { path: "effects/0/flags/CARD_TARGET", rulings: ["a-test-ruling"] },
    { path: "effects/0/flags/UNCOPYABLE", rulings: ["a-test-ruling"] },
  ]);
  // Its text alone reads as it did, and a card that isn't like the ruling's is as it was
  assert.deepEqual(written(textAlone(card)), written(textAlone(plain)));
  assert.deepEqual(read(42759961, withRuling(once)), read(42759961));
});

test("a where can ask what a move's cards are, wherever its effect says it ($pick)", () => {
  // Adamancipator Risen - Dragite: "excavate the top 5 cards of your Deck ... place the rest on the bottom": the last move names the first's pick
  const DRAGITE = 9464441;
  const bottom = giving([
    {
      each: "**",
      where: {
        move: "TO_DECK",
        from: null,
        $pick: { move: "REVEAL", from: { own: ["DECK"] } },
      },
      sets: [{ path: "times", value: 2 }],
    },
  ]);
  assert.deepEqual(tagsOf(read(DRAGITE, withRuling(bottom))!), [
    { path: "effects/0/does/2/moves/0/times", rulings: ["a-test-ruling"] },
  ]);
});

test("a ruling that gives what RML can't say stops the reading, as words it can't read do", () => {
  const unsaid = giving([
    {
      each: "effects/*",
      where: { kind: "IGNITION" },
      unsaid: "an Ignition Effect, for this test",
    },
  ]);
  assert.throws(
    () => konamiReader(library, SCRAP_RECYCLER, "test", [], withRuling(unsaid)),
    (error) =>
      error instanceof TextStop &&
      error.reason ===
        "ruling a-test-ruling: an Ignition Effect, for this test",
  );
  // Clown Crew New Face has no Ignition Effect
  assert.ok(read(6547248, withRuling(unsaid)));
});

// ---- rulings on named cards ----

const onCard = (
  sets: { path: string; value?: unknown }[],
  rest: Partial<Ruling> = {},
) =>
  ruling("scrap-recycler-ruled", {
    kind: "CARD",
    cards: [SCRAP_RECYCLER],
    gives: [{ sets }],
    ...rest,
  });

test("a CARD ruling gives its cards values in place of what their text reads as, tagged with that", () => {
  const plain = read(SCRAP_RECYCLER)!;
  assert.equal(plain.effects![2].targets, false);
  const card = read(
    SCRAP_RECYCLER,
    withRuling(
      onCard([
        { path: "effects/2/targets", value: true },
        { path: "effects/2/limit" },
      ]),
    ),
  )!;
  assert.equal(card.effects![2].targets, true);
  assert.equal(card.effects![2].limit, undefined);
  assert.deepEqual(tagsOf(card, "scrap-recycler-ruled"), [
    {
      path: "effects/2/targets",
      rulings: ["scrap-recycler-ruled"],
      without: false,
    },
    {
      path: "effects/2/limit",
      rulings: ["scrap-recycler-ruled"],
      without: plain.effects![2].limit,
    },
  ]);
  // Its text alone reads as it did
  assert.deepEqual(written(textAlone(card)), written(textAlone(plain)));
  // No other card is changed, nor this one where the ruling doesn't hold
  assert.deepEqual(
    read(
      42759961,
      withRuling(onCard([{ path: "effects/2/targets", value: true }])),
    ),
    read(42759961),
  );
  assert.deepEqual(
    read(
      SCRAP_RECYCLER,
      withRuling(
        onCard([{ path: "effects/2/targets", value: true }], { region: "TCG" }),
        "OCG",
      ),
    ),
    read(SCRAP_RECYCLER, rulingsFor("OCG")),
  );
});

test("a CARD ruling that gives what the text already reads as is warned of: the text has caught up, and the ruling can go", () => {
  const warnings: TextWarning[] = [];
  const card = read(
    SCRAP_RECYCLER,
    withRuling(onCard([{ path: "effects/2/targets", value: false }])),
    warnings,
  )!;
  assert.deepEqual(card, read(SCRAP_RECYCLER));
  assert.match(
    warnings[0].reason,
    /scrap-recycler-ruled sets effects\/2\/targets to what its text already reads as/,
  );
});

test("a CARD ruling that no longer fits its card as it reads is an error, not a stop: the ruling needs another look", () => {
  assert.throws(
    () =>
      konamiReader(
        library,
        SCRAP_RECYCLER,
        "test",
        [],
        withRuling(onCard([{ path: "effects/9/targets", value: true }])),
      ),
    (error) =>
      !(error instanceof TextStop) &&
      /scrap-recycler-ruled doesn't fit Scrap Recycler/.test(
        (error as Error).message,
      ),
  );
});

// ---- JSON-driven ADDITION & live-toggleable MEANING/WAITING rulings ----

const withStatus = (id: string, status: "APPLIED" | "WAITING", region: "OCG" | "TCG" = "TCG") =>
  new Rulings(
    all.map((r) => (r.id === id ? { ...r, status } : r)),
    region,
  );

test("core ADDITION rulings (Extra Deck, Ritual, Pendulum, Normal/Tribute Summon, Continuous/Field) are driven by JSON gives", () => {
  for (const id of [
    "extra-deck-monsters-are-summoned-properly-first",
    "ritual-monsters-are-ritual-summoned",
    "pendulum-monsters-are-pendulum-summoned",
    "monsters-are-normal-summoned-by-level",
    "continuous-and-field-cards-are-activated-first",
  ]) {
    assert.ok(tcg.get(id).gives?.length, `${id} should define gives in JSON`);
  }
  // Patissciel Couverture (Fusion Pendulum) still gets PENDULUM from EXTRA even with extra-deck ruling active
  const PATISSCIEL = 26435595;
  assert.deepEqual(
    read(PATISSCIEL)!.summons?.map(({ method, from }) => ({ method, from })),
    [
      { method: "FUSION", from: ["EXTRA"] },
      { method: "PENDULUM", from: ["EXTRA"] },
    ],
  );
  // Disabling pendulum-monsters-are-pendulum-summoned immediately drops PENDULUM
  assert.deepEqual(
    read(PATISSCIEL, withStatus("pendulum-monsters-are-pendulum-summoned", "WAITING"))!
      .summons?.map(({ method }) => method),
    ["FUSION"],
  );
  // Disabling continuous-and-field-cards-are-activated-first drops the activation from Clown Crew New Face
  const NEW_FACE = 6547248;
  const withoutAct = read(
    NEW_FACE,
    withStatus("continuous-and-field-cards-are-activated-first", "WAITING"),
  )!;
  assert.equal(withoutAct.effects![0].kind, "TRIGGER");
  // The Great Gallant Bandit keeps its text-only extraMaterials when monsters-are-normal-summoned-by-level is disabled
  const BANDIT = 24203749;
  const banditFull = read(BANDIT)!;
  const banditWithoutNormal = read(
    BANDIT,
    withStatus("monsters-are-normal-summoned-by-level", "WAITING"),
  )!;
  assert.equal(banditFull.summons![0].method, "TRIBUTE");
  assert.equal(banditWithoutNormal.summons![0].method, undefined);
  assert.ok(banditWithoutNormal.summons![0].extraMaterials?.length);
  assert.deepEqual(written(textAlone(banditFull)), written(textAlone(banditWithoutNormal)));
});

test("toggling MEANING and WAITING rulings in JSON immediately updates reader behavior", () => {
  // 1. Disabling a-tribute-set-is-a-tribute-summon drops the MSET twin from Clown Crew New Face
  const NEW_FACE = 6547248;
  assert.equal(
    read(NEW_FACE)!.effects!.some((e) => e.event === "MSET"),
    true,
  );
  assert.equal(
    read(NEW_FACE, withStatus("a-tribute-set-is-a-tribute-summon", "WAITING"))!
      .effects!.some((e) => e.event === "MSET"),
    false,
  );
  // 2. Categories are neither a ruling's nor RML's: the writers declare DECKDES for Concours de Cuisine's Special Summon
  // from the Deck from its move (scriptWriters/library/categories.ts)
  const CONCOURS = 14283055;
  const concours = read(CONCOURS)!;
  assert.ok(!("categories" in concours.effects![0]));
  assert.ok(effectCategories(concours, concours.effects![0]).includes("DECKDES"));
  // 3. Taking what-an-equip-by-effect-gives-the-monster out stops Sari of the Silverwing Axe at "It gains 100 ATK/DEF."
  const SARI = 99801464;
  assert.ok(read(SARI));
  assert.equal(read(SARI, withStatus("what-an-equip-by-effect-gives-the-monster", "WAITING")), undefined);
  // 4. Disabling if-triggers-do-not-miss-timing removes DELAY
  const JUNOLDO = 10266279;
  assert.ok(read(JUNOLDO)!.effects![0].flags?.includes("DELAY"));
  assert.ok(
    !read(JUNOLDO, withStatus("if-triggers-do-not-miss-timing", "WAITING"))!
      .effects![0].flags?.includes("DELAY"),
  );
  // 5. Disabling activate-limits-are-oaths-use-limits-are-not and once-per-chain-activation-limits-are-by-name-and-oaths
  const SUCCESSION = 99674361;
  assert.equal(read(SUCCESSION)!.effects![0].limit?.oath, true);
  assert.equal(
    read(SUCCESSION, withStatus("activate-limits-are-oaths-use-limits-are-not", "WAITING"))!
      .effects![0].limit?.oath,
    false,
  );
  const FUTSU = 55397172;
  assert.equal(read(FUTSU)!.effects![0].limit?.oath, true);
  assert.equal(
    read(FUTSU, withStatus("once-per-chain-activation-limits-are-by-name-and-oaths", "WAITING"))!
      .effects![0].limit?.oath,
    false,
  );
  // 6. Disabling and-if-makes-what-follows-depend changes Number 90's link from AND_IF_YOU_DO to AND
  const NUMBER_90 = 8165596;
  assert.equal(read(NUMBER_90)!.effects![1].does![1].link, "AND_IF_YOU_DO");
  assert.equal(
    read(NUMBER_90, withStatus("and-if-makes-what-follows-depend", "WAITING"))!
      .effects![1].does![1].link,
    "AND",
  );
  // 7. Flipping tcg-a-tribute-set-is-a-normal-summon to APPLIED replaces the OCG rule in TCG only
  const appliedTcg = withStatus("tcg-a-tribute-set-is-a-normal-summon", "APPLIED", "TCG");
  const appliedOcg = withStatus("tcg-a-tribute-set-is-a-normal-summon", "APPLIED", "OCG");
  assert.equal(appliedTcg.holds("tcg-a-tribute-set-is-a-normal-summon"), true);
  assert.equal(appliedTcg.holds("a-tribute-set-is-not-a-normal-summon"), false);
  assert.equal(appliedOcg.holds("tcg-a-tribute-set-is-a-normal-summon"), false);
  assert.equal(appliedOcg.holds("a-tribute-set-is-not-a-normal-summon"), true);
});

test("simplified gives syntax supports object sets, unsets, $in/$lte/$gte/$exists and position: start with tag shifting", () => {
  const simplified = giving([
    {
      card: { printed: { level: { $gte: 1, $lte: 4 } } },
      each: "effects/*",
      where: { kind: { $in: ["IGNITION"] }, limit: { $exists: true } },
      sets: { speed: 3 },
      unsets: ["limit"],
    },
    {
      adds: [
        {
          path: "summons",
          position: "start",
          entry: { method: "SPECIAL", from: ["HAND"] },
        },
      ],
    },
  ]);
  const plain = read(SCRAP_RECYCLER)!;
  const card = read(SCRAP_RECYCLER, withRuling(simplified))!;
  assert.equal(card.effects![2].speed, 3);
  assert.equal(card.effects![2].limit, undefined);
  assert.equal(card.summons![0].method, "SPECIAL");
  assert.equal(card.summons![1].method, "NORMAL");
  // Existing tag on NORMAL shifted from summons/0 to summons/1 cleanly, so textAlone still matches plain
  assert.deepEqual(written(textAlone(card)), written(textAlone(plain)));
});

// ---- task 031: the rulings settled on 2026-12-09 ----

const flagsOf = (code: number, at: number) => read(code)!.effects![at].flags ?? [];

test("which-effects-target-a-player: a draw, damage or LP gain for one player, as the resolution's first move, targets that player", () => {
  // Given: a draw for its player, damage to the opponent, an LP gain for its player, and each mode that does one
  assert.ok(flagsOf(55144522, 0).includes("PLAYER_TARGET"), "Pot of Greed's draw");
  assert.ok(flagsOf(46130346, 0).includes("PLAYER_TARGET"), "Hinotama's damage");
  assert.ok(flagsOf(98299011, 0).includes("PLAYER_TARGET"), "Gift of The Mystical Elf's LP gain");
  assert.ok(flagsOf(8842266, 0).includes("PLAYER_TARGET"), "Poison of the Old Man's modes");
  assert.ok(flagsOf(55991637, 0).includes("PLAYER_TARGET"), "Dragon's Gunfire's damage mode");
  // Not given: a draw after "then" (Moray of Greed), both players drawing (Jormungandr), and both players affected across parts (Upstart Goblin)
  assert.ok(!flagsOf(22123627, 0).includes("PLAYER_TARGET"), "Moray of Greed draws after then");
  assert.ok(!flagsOf(2665273, 1).includes("PLAYER_TARGET"), "Jormungandr makes both players draw");
  assert.ok(!flagsOf(70368879, 0).includes("PLAYER_TARGET"), "Upstart Goblin also gives the opponent LP");
  // Tagged with the ruling, and gone without it
  const pot = read(55144522)!;
  assert.ok(pot.ruled?.some((tag) => tag.path === "effects/0/flags/PLAYER_TARGET" && tag.rulings.includes("which-effects-target-a-player")));
  assert.ok(!read(55144522, withStatus("which-effects-target-a-player", "WAITING"))!.effects![0].flags?.includes("PLAYER_TARGET"));
});

test("a-halved-atk-is-set-or-final: halving, doubling and \"change its ATK to\" overwrite the ATK; a Token's given ATK doesn't", () => {
  const codes = (code: number) =>
    [...JSON.stringify(read(code)).matchAll(/"effect":"(SET_(?:ATTACK|DEFENSE)(?:_FINAL)?)"/g)].map((match) => match[1]);
  assert.deepEqual(codes(4063756), ["SET_ATTACK_FINAL"], "Medicurius halves");
  assert.deepEqual(codes(41999284), ["SET_ATTACK_FINAL"], "Linkuriboh changes the ATK to 0");
  assert.deepEqual(codes(78552773), ["SET_ATTACK_FINAL"], "Supay doubles");
  assert.deepEqual(codes(27204311), ["SET_ATTACK", "SET_DEFENSE"], "Nibiru gives its Token its ATK/DEF");
});

test("a-monster-that-only-cannot-be-normal-summoned stays WAITING: Rare Metal Dragon's pre-PSCT wording isn't read", () => {
  assert.equal(tcg.holds("a-monster-that-only-cannot-be-normal-summoned"), false);
  assert.equal(read(25236056), undefined);
});

test("a-summon-treated-as-with-a-card-is-with-it: a Masked HERO's condition names only \"Mask Change\"", () => {
  const vapor = read(10920352)!;
  assert.deepEqual(vapor.effects![0].applies![0].requires, [{ effect: { card: { names: [21143940] } } }]);
});

/** A card read with this text in place of its own (its frame and stats stay the database's). */
function readAs(code: number, text: string): CardSchema {
  const exec = library.db.exec.bind(library.db);
  const db = {
    ...library.db,
    exec: (sql: string) => {
      const rows = exec(sql);
      if (sql.includes(`FROM texts WHERE id = ${code}`)) rows[0].values[0][2] = text;
      return rows;
    },
  };
  return konamiReader({ ...library, db } as typeof library, code, "test");
}

test("a-summon-treated-as-with-a-card-is-with-it: a move treated as done by another card's effect is its asIfBy, in each wording", () => {
  const MASK_CHANGE = { card: { names: [21143940] } };
  const lastMove = (card: CardSchema) => card.effects!.at(-1)!.does!.at(-1)!.moves!.at(-1)!;
  const masked = 'Special Summon 1 "Masked HERO" monster from your Extra Deck.';
  const cases: [string, number, string, Record<string, unknown>][] = [
    ["Mask Change II", 93600443, `${masked} (This is treated as a Special Summon with "Mask Change".)`, { asIfBy: MASK_CHANGE }],
    ["Form Change", 84536654, `${masked} (This Special Summon is treated as a Special Summon with "Mask Change".)`, { asIfBy: MASK_CHANGE }],
    [
      "Monster Rebirth",
      54564198,
      'Special Summon 1 monster from your GY. (This is treated as a Special Summon by the effect of "Monster Reborn".)',
      { asIfBy: { card: { names: [83764718] } } },
    ],
    [
      "Bonding - D2O",
      79402185,
      'Special Summon 1 "Water Dragon" from your GY. (This is treated as a Special Summon with the effect of "Bonding - H2O".)',
      { asIfBy: { card: { names: [45898858] } } },
    ],
    [
      "Dark Calling",
      12071500,
      'Special Summon 1 Fusion Monster from your Extra Deck. (This is treated as a Fusion Summon with "Dark Fusion".)',
      { asIfBy: { card: { names: [94820406] } }, summonType: ["FUSION"] },
    ],
    [
      "Evo-Force",
      5338223,
      'Special Summon 1 "Evolsaur" monster from your Deck. (This is treated as a Special Summon by the effect of an "Evoltile" monster.)',
      { asIfBy: { card: { archetypes: [0x304e], types: ["MONSTER"] } } },
    ],
    [
      "Evo-Force",
      5338223,
      'Special Summon 1 "Gladiator Beast" monster from your Deck. (This is treated as a Special Summon by a "Gladiator Beast" monster\'s effect.)',
      { asIfBy: { card: { archetypes: [0x1019], types: ["MONSTER"] } } },
    ],
    [
      "Sentence of Doom",
      40771118,
      'Place 1 "Destiny Board" from your Deck face-up in your Spell & Trap Zone. (This is treated as being placed by the effect of "Destiny Board".)',
      { move: "PLACE", asIfBy: { card: { names: [94212438] } } },
    ],
  ];
  for (const [name, code, text, expected] of cases) {
    assert.equal(library.cardName(code), name);
    const move = lastMove(readAs(code, text)) as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries({ move: "SPECIAL_SUMMON", ...expected }))
      assert.deepEqual(move[key], value, `${name}: ${key} of "${text}"`);
  }
  // Only after an effect that makes that move
  assert.throws(
    () => readAs(93600443, 'Draw 1 card. (This is treated as a Special Summon with "Mask Change".)'),
    (error) => error instanceof TextStop && /treated as done by another card, after an effect that doesn't make it/.test(String(error.message)),
  );
});

// ---- task 049: the general DECLARE ruling (Cheesestrat, 2026-12-10) ----

test("a-type-or-attribute-declared-to-change-one-monster-isnt-its-own: one monster changed can't be declared what it is; field-wide and GY-wide changers declare anything", () => {
  const ID = "a-type-or-attribute-declared-to-change-one-monster-isnt-its-own";
  const not = (cards: object, filter: object) => [{ not: { is: { cards, filter } } }];
  const declaring = (code: number, at: number, rulings: Rulings = tcg) => read(code, rulings)!.effects![at].onActivation![0];
  const cases: [string, number, number, unknown][] = [
    // This card: an Attribute alone (FAQ 11579's rule, which Crowley has no FAQ line of its own for)
    ["Crowley, the Magistus of Grimoires", 9505425, 1, not({ who: "THIS_CARD" }, { attributes: ["DECLARED"] })],
    // This card, a Type and an Attribute: at least one differs (FAQ 22526)
    ["Spiritual Art Familiars", 45538320, 2, not({ who: "THIS_CARD" }, { races: ["DECLARED"], attributes: ["DECLARED"] })],
    // The target, a Type and an Attribute (FAQ 21466)
    ["Theorealize", 48739627, 1, not({ ref: "TARGET" }, { races: ["DECLARED"], attributes: ["DECLARED"] })],
    // The monster the Equip Spell targets and becomes equipped to (FAQ 11579)
    ["Nephe Shaddoll Fusion", 60226558, 0, not({ ref: "TARGET" }, { attributes: ["DECLARED"] })],
    // The target, and this card, of one card (MyCard's Mixousia: ATTRIBUTE_ALL&~...:GetAttribute() both times)
    ["Mixousia the Confounder", 80843006, 0, not({ ref: "TARGET" }, { attributes: ["DECLARED"] })],
    ["Mixousia the Confounder", 80843006, 2, not({ who: "THIS_CARD" }, { attributes: ["DECLARED"] })],
  ];
  for (const [name, code, at, requires] of cases) {
    assert.equal(library.cardName(code), name);
    const declare = declaring(code, at);
    assert.deepEqual(declare.requires, requires, name);
    assert.ok(
      read(code)!.ruled!.some((tag) => tag.path === `effects/${at}/onActivation/0/requires` && tag.rulings.includes(ID)),
      `${name}: tagged with the ruling`,
    );
    // Gone without it: the text alone says nothing of which can be declared
    assert.equal(declaring(code, at, withStatus(ID, "WAITING")).requires, undefined, `${name} without the ruling`);
  }
  // Not given: DNA Surgery (every face-up monster, FAQ 4951), Rebirth Judgment (every monster in the GYs, FAQ 16408),
  // Maple Maiden (every face-up monster) and Hyperinvoked Aeon (every other monster)
  for (const [name, code, at] of [
    ["DNA Surgery", 74701381, 0],
    ["Rebirth Judgment", 45064756, 1],
    ["Maple Maiden", 73104892, 0],
    ["Hyperinvoked Aeon", 33166263, 1],
  ] as const) {
    assert.equal(library.cardName(code), name);
    const declare = declaring(code, at);
    assert.equal(declare.move, "DECLARE", name);
    assert.equal(declare.requires, undefined, name);
    assert.ok(!read(code)!.ruled?.some((tag) => tag.rulings.includes(ID)), `${name} isn't given it`);
  }
  // Nephe's own card ruling is gone: the general one covers it
  assert.ok(!all.some((ruling) => ruling.id === "nephe-shaddoll-fusion-declares-another-attribute"));
});

// ---- task 030: a Fusion Summon with no materials (Cheesestrat, 2026-12-10) ----

const ID_NO_MATERIALS = "a-fusion-summon-can-use-no-materials";
const fusionOf = (code: number, rulings: Rulings = tcg) => read(code, rulings)!.summons!.find((s) => s.method === "FUSION")!;
const taggedNoMaterials = (code: number) =>
  read(code)!.ruled?.some((tag) => tag.path.endsWith("/withoutMaterials") && tag.rulings.includes(ID_NO_MATERIALS)) ?? false;

test("a-fusion-summon-can-use-no-materials: a Fusion Monster whose text doesn't restrict its materials can be Fusion Summoned with none (Q&A 18666, 15340)", () => {
  // Named materials (Fusionist), materials by kind (Allvain) and "Must first be Fusion Summoned" alone (El Shaddoll Apkallone, Q&A 18666 Ⓐ)
  for (const [name, code] of [
    ["Fusionist", 1641882],
    ["Allvain the Essence of Vanity", 3544583],
    ["El Shaddoll Apkallone", 50907446],
  ] as const) {
    assert.equal(library.cardName(code), name);
    assert.equal(fusionOf(code).withoutMaterials, true, name);
    assert.ok(taggedNoMaterials(code), `${name}: tagged with the ruling`);
    // Gone without it: the text alone says nothing of a Fusion Summon with no materials
    assert.equal(fusionOf(code, withStatus(ID_NO_MATERIALS, "WAITING")).withoutMaterials, undefined, `${name} without the ruling`);
  }
  // A Special Summon by the card's own procedure isn't a Fusion Summon: Gladiator Beast Essedarii is given nothing
  assert.ok(!read(73285669)!.summons!.some((s) => s.withoutMaterials !== undefined));
});

test('"A Fusion Summon of this card can only be done with the above Fusion Materials": no Fusion Summon with no materials, read from the text (FAQ 6397, 6901)', () => {
  for (const [name, code] of [
    ["Cyber End Dragon", 1546123],
    ["Cyber Twin Dragon", 74157028],
  ] as const) {
    assert.equal(library.cardName(code), name);
    const fusion = fusionOf(code);
    assert.equal(fusion.withoutMaterials, false, name);
    assert.equal(fusion.substitutes, false, name);
    assert.ok(!taggedNoMaterials(code), `${name}: the text's, not the ruling's`);
    assert.equal(fusionOf(code, withStatus(ID_NO_MATERIALS, "WAITING")).withoutMaterials, false, `${name} without the ruling`);
  }
});

test('"Must (first) be Fusion Summoned with the above Fusion Materials": no Fusion Summon with no materials, read from the text (Q&A 18666)', () => {
  for (const [name, code] of [
    ["Gem-Knight Topaz", 49597193],
    ["Gem-Knight Lady Lapis Lazuli", 47611119],
    ["Invoked Elysium", 11270236],
  ] as const) {
    assert.equal(library.cardName(code), name);
    const fusion = fusionOf(code);
    assert.equal(fusion.withoutMaterials, false, name);
    assert.equal(fusion.substitutes, false, name);
    assert.ok(!taggedNoMaterials(code), `${name}: the text's, not the ruling's`);
  }
});

// ---- task 046: $effect scoping and non-Continuous Spell/Trap activation self-exclusion ----

test("a where can inspect the nearest enclosing effect ($effect), without leaking into other effects or GIVE_EFFECT", () => {
  // Clown Crew Malabarisme (83232904): Quick-Play Spell with ACTIVATE (effects/0) and GY IGNITION (effects/1)
  const MALABARISM = 83232904;
  const onlyActivate = giving([
    {
      each: "effects/*/**",
      where: { $effect: { kind: "ACTIVATE" }, move: { $exists: true } },
      sets: { times: 2 },
    },
  ]);
  const card = read(MALABARISM, withRuling(onlyActivate))!;
  const tags = tagsOf(card);
  assert.ok(tags.length > 0);
  assert.ok(tags.every((t) => t.path.startsWith("effects/0/") && !t.path.includes("/effect/")));
});

test("a-non-continuous-spell-or-trap-activation-excludes-itself: non-Continuous/Field/Equip activations get NOT_SELF on own-field moves; GY effects and Continuous cards do not", () => {
  const ID = "a-non-continuous-spell-or-trap-activation-excludes-itself";
  // Mystical Space Typhoon (5318639): Quick-Play Spell targeting on field
  const mst = read(5318639)!;
  assert.ok(mst.effects![0].does![0].moves![0].card?.states?.includes("NOT_SELF"));
  assert.ok(mst.ruled?.some((t) => t.path === "effects/0/does/0/moves/0/card/states/NOT_SELF" && t.rulings.includes(ID)));
  assert.ok(!read(5318639, withStatus(ID, "WAITING"))!.effects![0].does![0].moves![0].card?.states?.includes("NOT_SELF"));
  // Magic Planter (1073952): Normal Spell sending own field card as cost
  const planter = read(1073952)!;
  assert.ok(planter.effects![0].cost![0].card?.states?.includes("NOT_SELF"));
  assert.ok(planter.ruled?.some((t) => t.path === "effects/0/cost/0/card/states/NOT_SELF" && t.rulings.includes(ID)));
  // Forbidden Droplet (24299458): text already says "other", so NOT_SELF is the text's, not tagged by the ruling
  const droplet = read(24299458)!;
  assert.ok(droplet.effects![0].cost![0].card?.states?.includes("NOT_SELF"));
  assert.ok(!droplet.ruled?.some((t) => t.rulings.includes(ID)));
  // Clown Crew Malabarisme (83232904): GY IGNITION effect targeting on field is NOT tagged
  const malabarism = read(83232904)!;
  assert.ok(!malabarism.effects![1].does![0].moves![0].card?.states?.includes("NOT_SELF"));
  assert.ok(!malabarism.ruled?.some((t) => t.rulings.includes(ID)));
  // Unending Nightmare (69452756): Continuous Trap is NOT excluded (FAQ cid 12993)
  const nightmare = read(69452756)!;
  assert.ok(!nightmare.effects![1].does![0].moves![0].card?.states?.includes("NOT_SELF"));
  assert.ok(!nightmare.ruled?.some((t) => t.rulings.includes(ID)));
});
