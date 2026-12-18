import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  CombinedAdvancor,
  NoEffectAdvancor,
  OcgcoreMessageType,
  SqljsCardReader,
  SummonPlaceAdvancor,
  type Advancor,
} from "koishipro-core.js";
import initSqlJs from "sql.js";
import { konamiReader, type TextWarning } from "../src/builders/EnglishReader/konamiReader.js";
import { createTokenStatsLookup } from "../src/builders/scriptWriters/library/tokenStats.js";
import { checkScript } from "../src/check.js";
import type { CardSchema } from "../src/lib/cardSchema.js";
import {
  buildCustomOverlayManifest,
  exportCustomCdb,
  LINK_MARKERS,
  loadCustomCards,
  MONSTER_ABILITIES,
  MONSTER_FRAMES,
  packSetcodes,
  SPELL_SUBTYPES,
  TRAP_SUBTYPES,
  unpackSetcodes,
} from "../src/lib/customCards.js";
import { DEFAULT_PATHS, openLibrary } from "../src/lib/library.js";
import { openCorpus } from "../src/lib/rulingCorpus.js";
import { buildCard } from "../src/pipeline.js";
import { packageRelease } from "../src/release.js";

const REPO_ROOT = process.cwd();
const BLUE_EYES = 89631139;
const POT_OF_GREED = 55144522;
const FLASH_KNIGHT = 17390179;

/** Helper to run a test with a temporary directory cleaned up afterward. */
async function withTempDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "rml-custom-test-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeJson(filePath: string, value: unknown): void {
  mkdirSync(resolve(filePath, ".."), { recursive: true });
  writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n");
}

function runCli(args: string[], cwd = REPO_ROOT): string {
  return execFileSync(resolve(REPO_ROOT, "node_modules/.bin/tsx"), [resolve(REPO_ROOT, "src/cli.ts"), ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
}

function runRulingCli(args: string[], cwd = REPO_ROOT): string {
  return execFileSync(
    resolve(REPO_ROOT, "node_modules/.bin/tsx"),
    [resolve(REPO_ROOT, "src/rulingLookup.ts"), ...args],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
    },
  );
}

function runCliExpectFail(args: string[], cwd = REPO_ROOT): string {
  try {
    execFileSync(resolve(REPO_ROOT, "node_modules/.bin/tsx"), [resolve(REPO_ROOT, "src/cli.ts"), ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NO_COLOR: "1" },
    });
    assert.fail(`Expected CLI to fail for args: ${args.join(" ")}`);
  } catch (error) {
    const err = error as { stderr?: string; message?: string };
    return err.stderr ?? err.message ?? String(error);
  }
}

const CUSTOM_ARCHETYPE = 0x1f8;
const CUSTOM_COUNTER = 0x0f01;

const CODE_SPELL = 99000001; // Unreleased Normal Spell: draws 2 cards
const CODE_MONSTER = 99000002; // Unreleased Effect Monster in custom archetype, places custom counter & summons custom Token
const CODE_TOKEN = 99000003; // Custom Token summoned by CODE_MONSTER
const CODE_LINK = 99000004; // Custom Link-2 Monster
const CODE_PENDULUM = 99000005; // Custom Pendulum Monster with pendulumText auto-layout
const CODE_NORMAL = 99000006; // Custom Normal Monster (needs no script)
const CODE_ALIAS = 99000007; // Custom card with alias ("always treated as" another card, distinct name)
const CODE_XYZ = 99000008; // Custom Xyz Monster with 4 setcodes (including bit 63)

function writeSampleCustomFixture(customDir: string): void {
  // Single-card file under unreleased/ -> defaults to origin: "unreleased"
  writeJson(join(customDir, "unreleased", `${CODE_SPELL}.json`), {
    code: CODE_SPELL,
    name: "Astral Decree",
    kind: "SPELL",
    subType: "NORMAL",
    set: "TEST-JP001",
    note: "Pre-release test reveal",
    text: "Draw 2 cards.",
  });

  // Multi-card pack file with custom archetype, custom counter, Token, Link, Pendulum, Normal, Alias, and 4-setcode Xyz
  writeJson(join(customDir, "cards", "astral-pack.json"), {
    origin: "custom",
    set: "CUSTOM-001",
    archetypes: {
      "0x1f8": ["Astralforge"],
    },
    counters: [
      {
        code: "0x0f01",
        name: "Astral Counter",
        archetypes: ["0x1f8"],
      },
    ],
    cardNames: {
      [String(CODE_TOKEN)]: "Astralforge Token",
    },
    cards: [
      {
        code: CODE_MONSTER,
        name: "Astralforge Acolyte",
        kind: "MONSTER",
        frame: "EFFECT",
        attribute: "LIGHT",
        race: "SPELLCASTER",
        level: 4,
        atk: 1600,
        def: 1200,
        setcodes: ["0x1f8"],
        text: 'If this card is Normal Summoned: Place 1 Astral Counter on this card. Once per turn: You can Special Summon 1 "Astralforge Token" (Spellcaster/LIGHT/Level 1/ATK 0/DEF 0).',
      },
      {
        code: CODE_TOKEN,
        name: "Astralforge Token (Raw DB Name)",
        kind: "MONSTER",
        frame: "TOKEN",
        attribute: "LIGHT",
        race: "SPELLCASTER",
        level: 1,
        atk: 0,
        def: 0,
        setcodes: ["0x1f8"],
        text: 'Special Summoned with the effect of "Astralforge Acolyte".',
      },
      {
        code: CODE_LINK,
        name: "Astralforge Linker",
        kind: "MONSTER",
        frame: "LINK",
        attribute: "LIGHT",
        race: "SPELLCASTER",
        link: 2,
        atk: 1800,
        linkMarkers: ["BOTTOM_LEFT", "BOTTOM_RIGHT"],
        setcodes: ["0x1f8"],
        text: '2 "Astralforge" monsters\nIf this card is Link Summoned: Draw 1 card.',
      },
      {
        code: CODE_PENDULUM,
        name: "Astralforge Seer",
        kind: "MONSTER",
        frame: "EFFECT",
        attribute: "DARK",
        race: "SPELLCASTER",
        level: 4,
        atk: 1500,
        def: 1500,
        scales: 3,
        setcodes: ["0x1f8"],
        pendulumText: "Once per turn: You can draw 1 card.",
        text: "If this card is Normal Summoned: Draw 1 card.",
      },
      {
        code: CODE_NORMAL,
        name: "Astralforge Sentinel",
        kind: "MONSTER",
        frame: "NORMAL",
        attribute: "EARTH",
        race: "WARRIOR",
        level: 4,
        atk: 2000,
        def: 0,
        setcodes: ["0x1f8"],
        text: "A silent guardian forged from starlight.",
      },
      {
        code: CODE_ALIAS,
        name: "Astralforge Echo",
        kind: "MONSTER",
        frame: "EFFECT",
        attribute: "LIGHT",
        race: "SPELLCASTER",
        level: 3,
        atk: "?",
        def: null,
        alias: BLUE_EYES,
        setcodes: ["0x1f8"],
        text: 'If this card is Normal Summoned: Add 1 "Astralforge" monster from your Deck to your hand.',
      },
      {
        code: CODE_XYZ,
        name: "Astralforge Sovereign",
        kind: "MONSTER",
        frame: "XYZ",
        effect: false,
        attribute: "LIGHT",
        race: "DRAGON",
        rank: 4,
        atk: 2600,
        def: 2000,
        setcodes: ["0x1f8", "0x1234", "0x5678", "0xabcd"],
        text: "2 Level 4 monsters",
      },
    ],
  });
}

// ---- 1. Setcode packing & schema validation ----

test("packSetcodes / unpackSetcodes preserve all 4 16-bit slots including bit 63", () => {
  const input = [0x1f8, 0x1234, 0x5678, 0xabcd];
  const packed = packSetcodes(input);
  assert.ok(packed < 0n, "bit 63 makes signed 64-bit SQLite integer negative");
  assert.deepEqual(unpackSetcodes(packed), input);
});

test("custom card loader validates schema errors clearly and skips *.schema.json", async () => {
  const baseLibrary = await openLibrary();
  await withTempDir((dir) => {
    // Should skip schema file cleanly
    writeJson(join(dir, "custom-cards.schema.json"), { title: "schema" });
    const empty = loadCustomCards(dir, baseLibrary.constants);
    assert.equal(empty.cards.length, 0);

    // Invalid card definitions should report clear problems
    writeJson(join(dir, "bad.json"), {
      code: 99000999,
      name: "Broken Link",
      kind: "MONSTER",
      frame: "LINK",
      attribute: "NOT_AN_ATTR",
      race: "SPELLCASTER",
      link: 2,
      atk: 1000,
      def: 1000,
      linkMarkers: ["BOTTOM"],
      bogusField: 123,
      text: "Draw 1 card.",
    });
    assert.throws(
      () => loadCustomCards(dir, baseLibrary.constants),
      (error: unknown) => {
        const msg = error instanceof Error ? error.message : String(error);
        assert.match(msg, /unknown field "bogusField"/);
        assert.match(msg, /unknown attribute "NOT_AN_ATTR"/);
        assert.match(msg, /Link Monster cannot have def/);
        assert.match(msg, /linkMarkers count \(1\) must match link rating \(2\)/);
        return true;
      },
    );
  });
});

test("duplicate custom card codes across files fail validation", async () => {
  const baseLibrary = await openLibrary();
  await withTempDir((dir) => {
    const card = { code: 99000111, name: "Dup", kind: "SPELL", text: "Draw 1 card." };
    writeJson(join(dir, "a.json"), card);
    writeJson(join(dir, "b.json"), card);
    assert.throws(() => loadCustomCards(dir, baseLibrary.constants), /duplicate custom card code 99000111/);
  });
});

// ---- 2. Collision policy with cards.cdb ----

test("colliding with an existing cards.cdb passcode throws unless override: true is set", async () => {
  await withTempDir(async (dir) => {
    writeJson(join(dir, "unreleased", "pot-collision.json"), {
      code: POT_OF_GREED,
      name: "Pot of Greed",
      kind: "SPELL",
      subType: "NORMAL",
      text: "Draw 2 cards.",
    });
    await assert.rejects(
      () => openLibrary({ ...DEFAULT_PATHS, customCards: dir }),
      /unreleased card 55144522 .*collides with cards\.cdb \(graduated to official database\); remove it or set "override": true/,
    );

    // Explicit override succeeds and replaces cards.cdb row while preserving MyCard reference script check
    writeJson(join(dir, "unreleased", "pot-collision.json"), {
      code: POT_OF_GREED,
      name: "Pot of Greed (Errata)",
      kind: "SPELL",
      subType: "NORMAL",
      override: true,
      text: "Draw 2 cards.",
    });
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    assert.equal(lib.isCustom(POT_OF_GREED), true);
    assert.equal(lib.customCard(POT_OF_GREED)?.override, true);
    assert.equal(lib.customCard(POT_OF_GREED)?.origin, "unreleased");
    assert.equal(lib.cardName(POT_OF_GREED), "Pot of Greed (Errata)");
    const built = buildCard(lib, POT_OF_GREED, { check: true });
    assert.ok(built.rml);
    assert.equal(built.rml.source.origin, "unreleased");
    // Pot of Greed HAS a MyCard reference script, so checkScript compares against it normally
    assert.equal(built.check?.status, "MATCHES");
  });
});

// ---- 3. Full Library, EnglishReader, scriptWriters, checkScript & ocgcore integration ----

test("openLibrary merges custom/unreleased cards, archetypes, counters, cardNames, and Tokens uniformly", async () => {
  await withTempDir(async (dir) => {
    writeSampleCustomFixture(dir);
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });

    // Custom cards metadata
    assert.equal(lib.customCards().length, 8);
    assert.equal(lib.isCustom(CODE_SPELL), true);
    assert.equal(lib.isCustom(BLUE_EYES), false);
    assert.equal(lib.customCard(CODE_SPELL)?.origin, "unreleased");
    assert.equal(lib.customCard(CODE_MONSTER)?.origin, "custom");

    // cardName / cardText / named / cards()
    assert.equal(lib.cardName(CODE_SPELL), "Astral Decree");
    assert.equal(lib.cardText(CODE_SPELL), "Draw 2 cards.");
    assert.equal(lib.cardName(CODE_TOKEN), "Astralforge Token"); // cardNames override applied
    assert.deepEqual(lib.named("Astralforge Token").cards, [CODE_TOKEN]);
    assert.deepEqual(lib.named("Astralforge").archetypes, [CUSTOM_ARCHETYPE]);
    assert.equal(lib.archetypeName(CUSTOM_ARCHETYPE), "Astralforge");
    assert.equal(lib.archetypeCode("astralforge"), CUSTOM_ARCHETYPE);

    // Scoped counter only matches Astralforge cards
    assert.equal(lib.counters().get(CUSTOM_COUNTER), "Astral Counter");
    assert.equal(lib.counterCode("Astral Counter", CODE_MONSTER), CUSTOM_COUNTER);
    assert.equal(lib.counterCode("Astral Counter", BLUE_EYES), null);

    // cards() includes non-Token custom cards (including distinct-name alias), excludes custom Token
    const allCodes = new Set(lib.cards());
    for (const code of [CODE_SPELL, CODE_MONSTER, CODE_LINK, CODE_PENDULUM, CODE_NORMAL, CODE_ALIAS, CODE_XYZ]) {
      assert.ok(allCodes.has(code), `cards() should include ${code}`);
    }
    assert.ok(!allCodes.has(CODE_TOKEN), "cards() should exclude Token");

    // 4-setcode 64-bit precision in SQLite datas table + tokenStats
    const tokenStats = createTokenStatsLookup(lib.db);
    assert.deepEqual(tokenStats(CODE_XYZ)?.setcodes, [0x1f8, 0x1234, 0x5678, 0xabcd]);
    assert.equal(tokenStats(CODE_TOKEN)?.race, lib.constants.value("RACE_SPELLCASTER"));
    assert.equal(tokenStats(CODE_TOKEN)?.attribute, lib.constants.value("ATTRIBUTE_LIGHT"));
    assert.equal(tokenStats(CODE_TOKEN)?.level, 1);

    // "?" and null ATK/DEF encoded as -2 in datas and decoded back to undefined by konamiReader
    const aliasRml = konamiReader(lib, CODE_ALIAS, "test");
    assert.equal(aliasRml.printed.kind, "MONSTER");
    assert.equal(aliasRml.printed.atk, undefined);
    assert.equal(aliasRml.printed.def, undefined);
  });
});

test("EnglishReader, writeYgopro, and checkScript handle custom/unreleased cards end-to-end without MyCard scripts", async () => {
  await withTempDir(async (dir) => {
    writeSampleCustomFixture(dir);
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });

    // 1. Unreleased Normal Spell ("Draw 2 cards.")
    const spell = buildCard(lib, CODE_SPELL, { check: true });
    assert.ok(spell.rml, `expected spell to read: ${spell.stop?.message ?? spell.error}`);
    assert.equal(spell.rml.source.origin, "unreleased");
    assert.equal(spell.rml.source.customFile, `unreleased/${CODE_SPELL}.json`);
    assert.match(spell.rml.source.customHash ?? "", /^[0-9a-f]{64}$/);
    assert.equal(typeof spell.ygopro, "string");
    assert.match(spell.ygopro!, /Duel\.Draw\(.*2,REASON_EFFECT\)/);
    assert.equal(spell.check?.status, "NO_REFERENCE_SCRIPT");
    assert.deepEqual(spell.check?.differences, []);
    assert.ok((spell.check?.ours.length ?? 0) > 0, "ours registrations should be recorded");

    // 2. Custom Monster placing custom counter & summoning custom Token
    const monster = buildCard(lib, CODE_MONSTER, { check: true });
    assert.ok(monster.rml, `expected monster to read: ${monster.stop?.message ?? monster.error}`);
    assert.deepEqual(monster.warnings, []);
    assert.deepEqual(monster.rml.printed.archetypes, [CUSTOM_ARCHETYPE]);
    assert.deepEqual(monster.rml.rules.counters, [CUSTOM_COUNTER]);
    assert.equal(typeof monster.ygopro, "string");
    assert.match(monster.ygopro!, /EnableCounterPermit\(0xf01\)/);
    assert.match(monster.ygopro!, new RegExp(`CreateToken\\(tp,${CODE_TOKEN}\\)`));
    assert.equal(monster.check?.status, "NO_REFERENCE_SCRIPT");

    // 3. Custom Link-2 Monster with custom archetype materials
    const link = buildCard(lib, CODE_LINK, { check: true });
    assert.ok(link.rml, `expected link to read: ${link.stop?.message ?? link.error}`);
    assert.equal(link.rml.printed.kind, "MONSTER");
    assert.equal(link.rml.printed.link, 2);
    assert.deepEqual(link.rml.printed.linkMarkers, ["BOTTOM_LEFT", "BOTTOM_RIGHT"]);
    assert.equal(typeof link.ygopro, "string");
    assert.match(link.ygopro!, /aux\.AddLinkProcedure/);
    assert.equal(link.check?.status, "NO_REFERENCE_SCRIPT");

    // 4. Custom Pendulum Monster (pendulumText auto-formatted with zero scale warnings)
    const pendWarnings: TextWarning[] = [];
    const pendRml = konamiReader(lib, CODE_PENDULUM, "test", pendWarnings);
    assert.deepEqual(pendWarnings, []);
    assert.equal(pendRml.printed.kind, "MONSTER");
    assert.deepEqual(pendRml.printed.scales, { left: 3, right: 3 });
    assert.equal(pendRml.effects?.length, 2);
    const pendBuild = buildCard(lib, CODE_PENDULUM, { check: true });
    assert.equal(typeof pendBuild.ygopro, "string");
    assert.match(pendBuild.ygopro!, /aux\.EnablePendulumAttribute\(c\)/);
    assert.equal(pendBuild.check?.status, "NO_REFERENCE_SCRIPT");

    // 5. Custom Normal Monster (needs no script)
    const normal = buildCard(lib, CODE_NORMAL, { check: true });
    assert.ok(normal.rml);
    assert.equal(normal.ygopro, null);
    assert.equal(normal.check?.status, "NO_REFERENCE_SCRIPT");

    // 6. Custom Effectless Xyz Monster (effect: false)
    const xyz = buildCard(lib, CODE_XYZ, { check: true });
    assert.ok(xyz.rml);
    assert.equal(xyz.rml.printed.kind, "MONSTER");
    assert.equal(xyz.rml.printed.rank, 4);
    assert.equal(typeof xyz.ygopro, "string");
    assert.match(xyz.ygopro!, /aux\.AddXyzProcedure/);
    assert.equal(xyz.check?.status, "NO_REFERENCE_SCRIPT");

    // 7. Broken Lua script for a custom card with no MyCard reference script still reports ENGINE_ERROR
    const broken = checkScript(
      lib,
      CODE_SPELL,
      `function c${CODE_SPELL}.initial_effect(c)\n\tc:NoSuchMethod()\nend\n`,
    );
    assert.equal(broken.status, "ENGINE_ERROR");

    // 8. Official Normal Monster with no script still returns MATCHES (zero regression)
    assert.equal(checkScript(lib, BLUE_EYES, null).status, "MATCHES");
    // Official card with MyCard script has no custom provenance fields on source
    const officialBuild = buildCard(lib, FLASH_KNIGHT, { check: true });
    assert.equal(officialBuild.rml?.source.origin, undefined);
    assert.equal(officialBuild.rml?.source.customFile, undefined);
    assert.equal(officialBuild.rml?.source.customHash, undefined);
    assert.equal(officialBuild.check?.status, "MATCHES");
  });
});

// ---- 4. Real ocgcore duel execution using generated script + exported custom-cards.cdb ----

test("exported custom-cards.cdb + generated Lua script run in a real ocgcore duel", async () => {
  await withTempDir(async (dir) => {
    writeSampleCustomFixture(dir);
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    const built = buildCard(lib, CODE_SPELL, { check: true });
    assert.equal(typeof built.ygopro, "string");

    // Export standalone .cdb overlay and mount it alongside official cards.cdb in a fresh ocgcore duel
    const cdbBytes = await exportCustomCdb(lib.customOverlay());
    const SQL = await initSqlJs();
    const customDb = new SQL.Database(cdbBytes);
    try {
      const count = customDb.exec("SELECT count(*) FROM datas")[0]?.values[0][0];
      assert.equal(count, 8, "custom-cards.cdb should contain all 8 custom entries including Token");

      // Run a real duel activating our custom unreleased Normal Spell "Astral Decree" ("Draw 2 cards.")
      const DECK = 0x01;
      const HAND = 0x02;
      const POS_FACEDOWN_DEFENSE = 0x8;
      const IDLE_ACTIVATE = 5;
      const errors: string[] = [];
      lib.wrapper.setMessageHandler((_duel, message, type) => {
        if (type === OcgcoreMessageType.ScriptError) errors.push(message);
      });
      const duel = lib.wrapper.createDuel(1);
      try {
        duel.setPlayerInfo({ player: 0, lp: 8000, startHand: 0, drawCount: 0 });
        duel.setPlayerInfo({ player: 1, lp: 8000, startHand: 0, drawCount: 0 });
        lib.withScript(CODE_SPELL, built.ygopro!, () => {
          duel.newCard({ code: CODE_SPELL, owner: 0, player: 0, location: HAND, sequence: 0, position: POS_FACEDOWN_DEFENSE });
          for (let i = 0; i < 3; i++) {
            duel.newCard({ code: BLUE_EYES, owner: 0, player: 0, location: DECK, sequence: i, position: POS_FACEDOWN_DEFENSE });
          }
          duel.startDuel({ rule: 5 });
          let activated = false;
          const idleAdv: Advancor = (msg) => {
            if (!("activatableCards" in msg)) return undefined;
            if (activated) return undefined;
            const idle = msg as unknown as {
              activatableCards: { code: number }[];
              prepareResponse(type: number, option?: { code: number }): Uint8Array;
            };
            const card = idle.activatableCards.find((c) => c.code === CODE_SPELL);
            assert.ok(card, "custom Spell should be activatable in hand");
            activated = true;
            return idle.prepareResponse(IDLE_ACTIVATE, card);
          };
          const advancor = CombinedAdvancor(idleAdv, SummonPlaceAdvancor(), NoEffectAdvancor());
          for (const _ of duel.advance(advancor));
          assert.ok(activated, "custom Spell was activated");
          assert.deepEqual(errors, [], "custom Spell duel should have zero ocgcore script errors");
          const hand = (duel.queryFieldCard({ player: 0, location: HAND, queryFlag: 0xffffff }).cards ?? []).filter((c) => c?.code);
          assert.equal(hand.length, 2, "Astral Decree should have drawn 2 cards");
        });
      } finally {
        duel.endDuel();
      }

      // Also verify SqljsCardReader can mount official + customDb together
      const officialDb = new SQL.Database(new Uint8Array(readFileSync(DEFAULT_PATHS.database)));
      const reader = SqljsCardReader(officialDb, customDb);
      const loaded = reader(CODE_MONSTER);
      assert.ok(loaded, "SqljsCardReader(officialDb, customDb) should resolve custom card");
      assert.equal(loaded.attack, 1600);
      assert.equal(loaded.defense, 1200);
      assert.equal(loaded.level, 4);
      officialDb.close();
    } finally {
      customDb.close();
    }
  });
});

// ---- 5. CLI (build, report, inspect) & release packaging ----

test("CLI report, inspect, and build work seamlessly with --custom and --only-custom, and packageRelease includes custom overlay", async () => {
  await withTempDir(async (dir) => {
    const customDir = join(dir, "custom");
    writeSampleCustomFixture(customDir);

    // report --custom ... --only-custom
    const reportOut = runCli(["report", "--custom", customDir, "--only-custom"]);
    assert.match(reportOut, /Astral Decree\tREAD WRITTEN NO_REFERENCE_SCRIPT/);
    assert.match(reportOut, /Astralforge Acolyte\tREAD WRITTEN NO_REFERENCE_SCRIPT/);
    assert.match(reportOut, /Astralforge Sentinel\tREAD NO_SCRIPT NO_REFERENCE_SCRIPT/);
    assert.match(reportOut, /have no MyCard reference script \(loaded cleanly in ocgcore\)/);

    // report --custom ... --archetype Astralforge
    const archReportOut = runCli(["report", "--custom", customDir, "--archetype", "Astralforge"]);
    assert.match(archReportOut, /Astralforge Acolyte/);
    assert.match(archReportOut, /Astralforge Linker/);
    assert.doesNotMatch(archReportOut, /Astral Decree/);

    // inspect --custom ... <code or name>
    const inspectOut = runCli(["inspect", "--custom", customDir, "Astral Decree"]);
    assert.match(inspectOut, new RegExp(`=== Astral Decree \\(${CODE_SPELL}\\): READ WRITTEN NO_REFERENCE_SCRIPT`));
    assert.match(inspectOut, new RegExp(`Source: unreleased \\(unreleased/${CODE_SPELL}\\.json, set TEST-JP001\\)`));
    assert.match(inspectOut, /--- Check: NO_REFERENCE_SCRIPT\n\(no MyCard reference script; ours loaded cleanly in ocgcore\)/);

    // build inside an isolated working directory so repo cards/ and RML_scripts/ are untouched
    const workDir = join(dir, "work");
    mkdirSync(workDir, { recursive: true });
    symlinkSync(resolve(REPO_ROOT, "counters.conf"), join(workDir, "counters.conf"));
    symlinkSync(resolve(REPO_ROOT, "cardnames.conf"), join(workDir, "cardnames.conf"));
    const buildOut = runCli(
      [
        "build",
        "--scripts",
        resolve(REPO_ROOT, DEFAULT_PATHS.scripts),
        "--database",
        resolve(REPO_ROOT, DEFAULT_PATHS.database),
        "--strings",
        resolve(REPO_ROOT, DEFAULT_PATHS.strings),
        "--archetypes",
        resolve(REPO_ROOT, DEFAULT_PATHS.archetypes),
        "--rulings",
        resolve(REPO_ROOT, DEFAULT_PATHS.rulings!),
        "--custom",
        customDir,
        String(BLUE_EYES),
        String(CODE_SPELL),
        String(CODE_MONSTER),
        String(CODE_NORMAL),
      ],
      workDir,
    );
    assert.match(buildOut, /4 cards: 4 read completely/);
    assert.ok(existsSync(join(workDir, "cards", `${CODE_SPELL}.json`)));
    assert.ok(existsSync(join(workDir, "RML_scripts/ygopro", `c${CODE_SPELL}.lua`)));
    assert.ok(!existsSync(join(workDir, "RML_scripts/ygopro", `c${CODE_NORMAL}.lua`)));

    const builtSpellJson = JSON.parse(readFileSync(join(workDir, "cards", `${CODE_SPELL}.json`), "utf8")) as CardSchema;
    assert.equal(builtSpellJson.source.origin, "unreleased");
    const builtOfficialJson = JSON.parse(readFileSync(join(workDir, "cards", `${BLUE_EYES}.json`), "utf8")) as CardSchema;
    assert.equal(builtOfficialJson.source.origin, undefined);

    // Package release zip with official + custom/unreleased cards
    const releaseOutDir = join(dir, "release");
    const pkg = await packageRelease({
      cardsDir: join(workDir, "cards"),
      ygoproDir: join(workDir, "RML_scripts/ygopro"),
      schemaPath: resolve(REPO_ROOT, "src/lib/cardSchema.ts"),
      outDir: releaseOutDir,
      customDir,
      scriptsDir: resolve(REPO_ROOT, DEFAULT_PATHS.scripts),
      databasePath: resolve(REPO_ROOT, DEFAULT_PATHS.database),
      skipGitChecks: { scripts: "deadbeef", database: "cafebabe" },
    });

    assert.equal(pkg.release.cards, 4);
    assert.ok(pkg.release.custom, "release.json should include custom summary");
    assert.equal(pkg.release.custom.cards, 3);
    assert.equal(pkg.release.custom.unreleased, 1);
    assert.equal(pkg.release.custom.custom, 2);
    assert.equal(pkg.release.custom.overlayCards, 8);
    assert.equal(pkg.release.custom.scripts, 2);
    assert.equal(pkg.release.custom.cdb, true);

    // Inspect zip entries to verify packaging layout
    const zipList = execFileSync("unzip", ["-Z1", pkg.zip], { encoding: "utf8" }).trim().split("\n");
    assert.ok(zipList.includes("release.json"));
    assert.ok(zipList.includes("cardSchema.ts"));
    assert.ok(zipList.includes(`cards/${CODE_SPELL}.json`));
    assert.ok(zipList.includes(`cards/${BLUE_EYES}.json`));
    assert.ok(zipList.includes("custom/overlay.json"));
    assert.ok(zipList.includes("custom/custom-cards.cdb"));
    assert.ok(zipList.includes(`custom/scripts/c${CODE_SPELL}.lua`));
    assert.ok(zipList.includes(`custom/scripts/c${CODE_MONSTER}.lua`));

    // Verify overlay manifest hash matches release.json
    const unzipDir = join(dir, "unzipped");
    execFileSync("unzip", ["-q", pkg.zip, "-d", unzipDir]);
    const manifestJson = JSON.parse(readFileSync(join(unzipDir, "custom/overlay.json"), "utf8"));
    assert.equal(manifestJson.archetypes["0x1f8"][0], "Astralforge");
    assert.equal(manifestJson.cardNames[String(CODE_TOKEN)], "Astralforge Token");
    assert.equal(manifestJson.cards.length, 8);
    const SQL = await initSqlJs();
    const releasedCdb = new SQL.Database(new Uint8Array(readFileSync(join(unzipDir, "custom/custom-cards.cdb"))));
    assert.equal(releasedCdb.exec("SELECT name FROM texts WHERE id = ?", [CODE_SPELL])[0]?.values[0][0], "Astral Decree");
    releasedCdb.close();
  });
});

test("buildCustomOverlayManifest produces deterministic hash independent of call order", async () => {
  await withTempDir(async (dir) => {
    writeSampleCustomFixture(dir);
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    const a = buildCustomOverlayManifest(lib.customOverlay());
    const b = buildCustomOverlayManifest(lib.customOverlay());
    assert.equal(a.hash, b.hash);
    assert.equal(a.json, b.json);
  });
});

test("packageRelease omits custom overlay when no custom cards are present", async () => {
  await withTempDir(async (dir) => {
    const cardsDir = join(dir, "cards");
    const emptyCustomDir = join(dir, "custom");
    mkdirSync(cardsDir, { recursive: true });
    mkdirSync(emptyCustomDir, { recursive: true });
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: emptyCustomDir });
    const blueEyes = buildCard(lib, BLUE_EYES, { check: false });
    writeJson(join(cardsDir, `${BLUE_EYES}.json`), blueEyes.rml);

    const pkg = await packageRelease({
      cardsDir,
      ygoproDir: join(dir, "RML_scripts/ygopro"),
      schemaPath: resolve(REPO_ROOT, "src/lib/cardSchema.ts"),
      outDir: join(dir, "release"),
      customDir: emptyCustomDir,
      scriptsDir: resolve(REPO_ROOT, DEFAULT_PATHS.scripts),
      databasePath: resolve(REPO_ROOT, DEFAULT_PATHS.database),
      skipGitChecks: { scripts: "deadbeef", database: "cafebabe" },
    });
    assert.equal(pkg.release.cards, 1);
    assert.equal(pkg.release.custom, undefined);
    const zipList = execFileSync("unzip", ["-Z1", pkg.zip], { encoding: "utf8" }).trim().split("\n");
    assert.ok(!zipList.some((entry) => entry.startsWith("custom/")));
  });
});

test("custom/custom-cards.schema.json stays in sync with customCards.ts enum sets", () => {
  const schema = JSON.parse(readFileSync(resolve(REPO_ROOT, "custom/custom-cards.schema.json"), "utf8"));
  assert.deepEqual(new Set(schema.$defs.monsterFrame.enum), MONSTER_FRAMES);
  assert.deepEqual(new Set(schema.$defs.monsterAbility.enum), MONSTER_ABILITIES);
  assert.deepEqual(new Set(schema.$defs.spellSubType.enum), SPELL_SUBTYPES);
  assert.deepEqual(new Set(schema.$defs.trapSubType.enum), TRAP_SUBTYPES);
  assert.deepEqual(new Set(schema.$defs.linkMarker.enum), LINK_MARKERS);
  // Trap card schema mirrors Trap Monster printed stat properties
  for (const field of ["attribute", "race", "level", "atk", "def"]) {
    assert.ok(field in schema.$defs.trapCard.properties, `trapCard schema should include ${field}`);
  }
  // hexOrInt16 string pattern rejects 0x0 and > 65535 while accepting 0x1..0xffff and 1..65535
  const hexPattern = new RegExp(schema.$defs.hexOrInt16.oneOf[1].pattern);
  assert.equal(hexPattern.test("0x1"), true);
  assert.equal(hexPattern.test("0xffff"), true);
  assert.equal(hexPattern.test("65535"), true);
  assert.equal(hexPattern.test("0x0"), false);
  assert.equal(hexPattern.test("0x0000"), false);
  assert.equal(hexPattern.test("65536"), false);
  assert.equal(hexPattern.test("0x10000"), false);
});

// ---- 6. Task 063 regression tests: Trap Monsters, Monster constraints, Pendulum, multi-pack, alias/override, scripts, rulingCorpus, CLI & release ----

test("Trap Monsters validate, encode printed stats into datas, and emit IsPlayerCanSpecialSummonMonster", async () => {
  const CODE_TRAP_MONSTER = 99000101;
  const CODE_PALEO_STYLE = 99000102;
  await withTempDir(async (dir) => {
    writeJson(join(dir, "traps.json"), {
      cards: [
        {
          code: CODE_TRAP_MONSTER,
          name: "Astral Monolith Statue",
          kind: "TRAP",
          subType: "CONTINUOUS",
          trapMonster: true,
          attribute: "DARK",
          race: "AQUA",
          level: 10,
          atk: 3000,
          def: 0,
          text: "Special Summon this card as an Effect Monster (Aqua/DARK/Level 10/ATK 3000/DEF 0). (This card is also still a Trap.)",
        },
        {
          code: CODE_PALEO_STYLE,
          name: "Astral Fossil",
          kind: "TRAP",
          subType: "NORMAL",
          attribute: "WATER",
          race: "AQUA",
          level: 2,
          atk: 1200,
          def: 0,
          text: "Draw 1 card.",
        },
      ],
    });
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    const tokenStats = createTokenStatsLookup(lib.db);

    const tmStats = tokenStats(CODE_TRAP_MONSTER);
    assert.ok(tmStats);
    assert.equal(tmStats.atk, 3000);
    assert.equal(tmStats.def, 0);
    assert.equal(tmStats.level, 10);
    assert.equal(tmStats.race, lib.constants.value("RACE_AQUA"));
    assert.equal(tmStats.attribute, lib.constants.value("ATTRIBUTE_DARK"));
    assert.ok((tmStats.type & lib.constants.value("TYPE_TRAPMONSTER")) !== 0);

    const paleoStats = tokenStats(CODE_PALEO_STYLE);
    assert.ok(paleoStats);
    assert.equal(paleoStats.atk, 1200);
    assert.equal(paleoStats.level, 2);
    assert.equal(paleoStats.race, lib.constants.value("RACE_AQUA"));
    assert.equal(paleoStats.attribute, lib.constants.value("ATTRIBUTE_WATER"));
    assert.equal(paleoStats.type & lib.constants.value("TYPE_TRAPMONSTER"), 0);

    const built = buildCard(lib, CODE_TRAP_MONSTER, { check: true });
    assert.ok(built.rml, `expected Trap Monster to read: ${built.stop?.message ?? built.error}`);
    assert.deepEqual(built.warnings, []);
    assert.equal(typeof built.ygopro, "string");
    assert.match(built.ygopro!, /IsPlayerCanSpecialSummonMonster/);
    assert.match(built.ygopro!, /3000,0,10,RACE_AQUA,ATTRIBUTE_DARK/);
    assert.equal(built.check?.status, "NO_REFERENCE_SCRIPT");

    // Invalid Trap Monster stats should be rejected
    writeJson(join(dir, "bad-trap.json"), {
      code: 99000103,
      name: "Bad Trap Monster",
      kind: "TRAP",
      trapMonster: true,
      attribute: "NOPE",
      race: "NOPE",
      level: 14,
      atk: -5,
      def: 0x80000000,
      text: "Draw 1 card.",
    });
    assert.throws(
      () => loadCustomCards(dir, lib.constants),
      (error: unknown) => {
        const msg = error instanceof Error ? error.message : String(error);
        assert.match(msg, /unknown attribute "NOPE"/);
        assert.match(msg, /unknown race "NOPE"/);
        assert.match(msg, /Trap Monster level must be an integer 0\.\.13/);
        assert.match(msg, /atk must be a non-negative 32-bit integer/);
        assert.match(msg, /def must be a non-negative 32-bit integer/);
        return true;
      },
    );
  });
});

test("invalid Monster frame/ability/scale combinations and integer upper bounds are rejected", async () => {
  const baseLibrary = await openLibrary();
  await withTempDir((dir) => {
    writeJson(join(dir, "invalid-combos.json"), {
      cards: [
        {
          code: 99000201,
          name: "Link Pendulum",
          kind: "MONSTER",
          frame: "LINK",
          attribute: "DARK",
          race: "CYBERSE",
          link: 1,
          atk: 1000,
          linkMarkers: ["BOTTOM"],
          abilities: ["PENDULUM"],
          scales: 4,
          pendulumText: "Draw 1 card.",
          text: "1 monster",
        },
        {
          code: 99000202,
          name: "Bad Token",
          kind: "MONSTER",
          frame: "TOKEN",
          attribute: "LIGHT",
          race: "FAIRY",
          level: 1,
          atk: 0,
          def: 0,
          abilities: ["FLIP", "PENDULUM"],
          scales: 2,
          text: "Token.",
        },
        {
          code: 99000203,
          name: "Normal Flip",
          kind: "MONSTER",
          frame: "NORMAL",
          attribute: "EARTH",
          race: "WARRIOR",
          level: 4,
          atk: 1500,
          def: 1500,
          abilities: ["FLIP", "GEMINI"],
          text: "Flavor text.",
        },
        {
          code: 0x80000000,
          name: "Overflow Code",
          kind: "SPELL",
          ot: 0x80000000,
          category: 0x100000000,
          alias: 0x80000000,
          text: "Draw 1 card.",
        },
      ],
    });
    assert.throws(
      () => loadCustomCards(dir, baseLibrary.constants),
      (error: unknown) => {
        const msg = error instanceof Error ? error.message : String(error);
        assert.match(msg, /Link Monster cannot be a Pendulum Monster/);
        assert.match(msg, /Token Monster cannot have ability "FLIP"/);
        assert.match(msg, /Token Monster cannot have scales or pendulumText/);
        assert.match(msg, /NORMAL monster cannot have effect-only ability "FLIP"/);
        assert.match(msg, /NORMAL monster cannot have effect-only ability "GEMINI"/);
        assert.match(msg, /code must be a positive 32-bit integer/);
        assert.match(msg, /ot must be a non-negative 32-bit integer/);
        assert.match(msg, /category must be a non-negative 32-bit unsigned integer/);
        assert.match(msg, /alias must be a non-negative 32-bit integer/);
        return true;
      },
    );
  });

  // Valid edge cases: Token + TUNER, Normal + TUNER + PENDULUM, and 32-bit unsigned category (0x80000000)
  await withTempDir((dir) => {
    writeJson(join(dir, "valid-combos.json"), {
      cards: [
        {
          code: 99000210,
          name: "Tuner Token",
          kind: "MONSTER",
          frame: "TOKEN",
          attribute: "LIGHT",
          race: "FAIRY",
          level: 1,
          atk: 0,
          def: 0,
          abilities: ["TUNER"],
          text: "Token.",
        },
        {
          code: 99000211,
          name: "Normal Pendulum Tuner",
          kind: "MONSTER",
          frame: "NORMAL",
          attribute: "FIRE",
          race: "FIEND",
          level: 4,
          atk: 1800,
          def: 200,
          abilities: ["TUNER", "PENDULUM"],
          scales: { left: 2, right: 8 },
          pendulumText: "",
          text: "A fiery normal pendulum tuner.",
          category: 0x80000000,
        },
      ],
    });
    const loaded = loadCustomCards(dir, baseLibrary.constants);
    assert.equal(loaded.cards.length, 2);
  });
});

test("asymmetric Pendulum scales, empty pendulumText, pre-formatted text, and Normal Pendulum flavor text work without warnings", async () => {
  await withTempDir(async (dir) => {
    writeJson(join(dir, "pendulums.json"), {
      cards: [
        {
          code: 99000221,
          name: "Asymmetric Seer",
          kind: "MONSTER",
          frame: "EFFECT",
          attribute: "DARK",
          race: "SPELLCASTER",
          level: 4,
          atk: 1500,
          def: 1500,
          scales: { left: 2, right: 8 },
          pendulumText: "Once per turn: You can draw 1 card.",
          text: "If this card is Normal Summoned: Draw 1 card.",
        },
        {
          code: 99000222,
          name: "Asymmetric Knight",
          kind: "MONSTER",
          frame: "NORMAL",
          attribute: "LIGHT",
          race: "WARRIOR",
          level: 4,
          atk: 1800,
          def: 600,
          scales: { left: 1, right: 7 },
          pendulumText: "",
          text: "Flavor text for a normal pendulum monster.",
        },
        {
          code: 99000223,
          name: "Preformatted Scale Dragon",
          kind: "MONSTER",
          frame: "EFFECT",
          attribute: "WIND",
          race: "DRAGON",
          level: 4,
          atk: 1600,
          def: 1200,
          scales: { left: 3, right: 5 },
          text: "Pendulum Scale = 3/5\n[ Pendulum Effect ]\nOnce per turn: You can draw 1 card.\n----------------------------------------\n[ Monster Effect ]\nIf this card is Normal Summoned: Draw 1 card.",
        },
      ],
    });
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });

    const w1: TextWarning[] = [];
    const rml1 = konamiReader(lib, 99000221, "test", w1);
    assert.deepEqual(w1, []);
    assert.equal(rml1.printed.kind, "MONSTER");
    assert.deepEqual(rml1.printed.scales, { left: 2, right: 8 });
    assert.equal(rml1.effects?.length, 2);

    const w2: TextWarning[] = [];
    const rml2 = konamiReader(lib, 99000222, "test", w2);
    assert.deepEqual(w2, []);
    assert.equal(rml2.printed.kind, "MONSTER");
    assert.deepEqual(rml2.printed.scales, { left: 1, right: 7 });
    assert.equal(rml2.printed.flavor, "Flavor text for a normal pendulum monster.");

    const w3: TextWarning[] = [];
    const rml3 = konamiReader(lib, 99000223, "test", w3);
    assert.deepEqual(w3, []);
    assert.equal(rml3.printed.kind, "MONSTER");
    assert.deepEqual(rml3.printed.scales, { left: 3, right: 5 });
    assert.equal(rml3.effects?.length, 2);
  });
});

test("multi-pack archetypes merge without clobbering official names; conflicting cardNames and counters fail", async () => {
  await withTempDir(async (dir) => {
    // Two packs contributing to custom setcode 0x1f8 AND adding an alias to official Sky Striker (0x115)
    writeJson(join(dir, "pack-a.json"), {
      archetypes: {
        "0x1f8": ["Astralforge"],
        "0x115": ["Sky Striker Custom Alias"],
      },
      cardNames: { "99000301": "Shared Name" },
      counters: [{ code: "0x0f02", name: "Star Counter", cards: [99000301] }],
    });
    writeJson(join(dir, "pack-b.json"), {
      archetypes: {
        "0x1f8": ["Astralforge", "Starforge"],
      },
      cardNames: { "99000301": "Shared Name" },
      counters: [{ code: "0x0f02", name: "Star Counter", cards: [99000302] }],
    });
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    // Official Sky Striker name is preserved first, custom alias appended
    assert.equal(lib.archetypeName(0x115), "Sky Striker");
    assert.equal(lib.archetypeCode("Sky Striker"), 0x115);
    assert.equal(lib.archetypeCode("Sky Striker Custom Alias"), 0x115);
    // Multi-pack custom archetype names merged cleanly
    assert.equal(lib.archetypeCode("Astralforge"), 0x1f8);
    assert.equal(lib.archetypeCode("Starforge"), 0x1f8);

    // Conflicting cardNames across packs fails
    writeJson(join(dir, "pack-conflict-name.json"), {
      cardNames: { "99000301": "Different Name" },
    });
    assert.throws(() => loadCustomCards(dir, lib.constants), /conflicting cardNames entry for 99000301/);
    rmSync(join(dir, "pack-conflict-name.json"));

    // Duplicate counter entry fails
    writeJson(join(dir, "pack-dup-counter.json"), {
      counters: [{ code: "0x0f02", name: "Star Counter", cards: [99000301] }],
    });
    assert.throws(() => loadCustomCards(dir, lib.constants), /duplicate counter entry for 0xf02/);
    rmSync(join(dir, "pack-dup-counter.json"));

    // Conflicting counter name for same code + overlapping scope fails
    writeJson(join(dir, "pack-conflict-counter.json"), {
      counters: [{ code: "0x0f02", name: "Moon Counter", cards: [99000301] }],
    });
    assert.throws(() => loadCustomCards(dir, lib.constants), /conflicting counter name "Moon Counter" for 0xf02/);
  });
});

test("override: true requires existing cards.cdb code, alias proximity < 20 is guarded, and NOT_ALTERNATE_ARTWORK stays accurate", async () => {
  await withTempDir(async (dir) => {
    // 1. override: true on non-existent passcode fails
    writeJson(join(dir, "stale-override.json"), {
      code: 99000401,
      name: "Nonexistent Override",
      kind: "SPELL",
      override: true,
      text: "Draw 1 card.",
    });
    await assert.rejects(
      () => openLibrary({ ...DEFAULT_PATHS, customCards: dir }),
      /sets "override": true, but passcode 99000401 does not exist in cards\.cdb/,
    );
    rmSync(join(dir, "stale-override.json"));

    // 2. origin: "custom" collision has distinct message from unreleased graduation
    writeJson(join(dir, "custom-collision.json"), {
      code: POT_OF_GREED,
      name: "My Pot",
      kind: "SPELL",
      text: "Draw 2 cards.",
    });
    await assert.rejects(
      () => openLibrary({ ...DEFAULT_PATHS, customCards: dir }),
      /custom card 55144522 .*collides with cards\.cdb; change its passcode or set "override": true/,
    );
    rmSync(join(dir, "custom-collision.json"));

    // 3. |code - alias| < 20 with different name fails with actionable ocgcore error
    writeJson(join(dir, "bad-alias.json"), {
      code: BLUE_EYES + 5,
      name: "Distinct Name Near Alias",
      kind: "MONSTER",
      frame: "EFFECT",
      attribute: "LIGHT",
      race: "DRAGON",
      level: 8,
      atk: 3000,
      def: 2500,
      alias: BLUE_EYES,
      text: "If this card is Normal Summoned: Draw 1 card.",
    });
    await assert.rejects(
      () => openLibrary({ ...DEFAULT_PATHS, customCards: dir }),
      /ocgcore loads c89631139\.lua instead of c89631144\.lua when \|code - alias\| < 20/,
    );
    rmSync(join(dir, "bad-alias.json"));

    // 4. override: true renaming Blue-Eyes does NOT cause alt-art 89631140 to leak into cards() or named()
    writeJson(join(dir, "override-blue-eyes.json"), {
      code: BLUE_EYES,
      name: "Blue-Eyes White Dragon (Errata)",
      kind: "MONSTER",
      frame: "NORMAL",
      attribute: "LIGHT",
      race: "DRAGON",
      level: 8,
      atk: 3000,
      def: 2500,
      override: true,
      text: "This legendary dragon is a powerful engine of destruction.",
    });
    const lib = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    const allCodes = new Set(lib.cards());
    assert.ok(allCodes.has(BLUE_EYES));
    assert.ok(!allCodes.has(BLUE_EYES + 1), "alternate artwork 89631140 must not leak into cards()");
    assert.deepEqual(lib.named("Blue-Eyes White Dragon").cards, []);
    assert.deepEqual(lib.named("Blue-Eyes White Dragon (Errata)").cards, [BLUE_EYES]);
  });
});

test("konamiReader populates custom provenance directly and <customDir>/scripts reference scripts are checked", async () => {
  await withTempDir(async (dir) => {
    writeSampleCustomFixture(dir);
    // Add a custom reference script for CODE_SPELL that matches our generated script
    const libBefore = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    const directRml = konamiReader(libBefore, CODE_SPELL, "direct-test");
    assert.equal(directRml.source.origin, "unreleased");
    assert.equal(directRml.source.customFile, `unreleased/${CODE_SPELL}.json`);
    assert.match(directRml.source.customHash ?? "", /^[0-9a-f]{64}$/);

    const generated = buildCard(libBefore, CODE_SPELL, { check: true });
    assert.equal(generated.check?.status, "NO_REFERENCE_SCRIPT");
    assert.equal(typeof generated.ygopro, "string");

    // Mount matching reference script under <customDir>/scripts/c<CODE_SPELL>.lua
    mkdirSync(join(dir, "scripts"), { recursive: true });
    writeFileSync(join(dir, "scripts", `c${CODE_SPELL}.lua`), generated.ygopro!);
    const libWithScripts = await openLibrary({ ...DEFAULT_PATHS, customCards: dir });
    const checkedMatch = buildCard(libWithScripts, CODE_SPELL, { check: true });
    assert.equal(checkedMatch.check?.status, "MATCHES");
    // Cards without a custom reference script still report NO_REFERENCE_SCRIPT
    const checkedNoRef = buildCard(libWithScripts, CODE_MONSTER, { check: true });
    assert.equal(checkedNoRef.check?.status, "NO_REFERENCE_SCRIPT");
  });
});

test("openCorpus and npm run ruling support --custom overlay", async () => {
  await withTempDir(async (dir) => {
    writeSampleCustomFixture(dir);
    const corpus = await openCorpus({ customCards: dir });
    try {
      const card = corpus.cardByCode(CODE_SPELL);
      assert.ok(card);
      assert.equal(card.enName, "Astral Decree");
      assert.equal(corpus.archetypeCode("Astralforge"), CUSTOM_ARCHETYPE);
      const search = corpus.searchCardText("Astral Counter", { archetype: "Astralforge" });
      assert.equal(search.totalMatches, 1);
      assert.equal(search.matches[0].card.code, CODE_MONSTER);
    } finally {
      corpus.close();
    }

    const cardJson = JSON.parse(
      runRulingCli(["card", String(CODE_SPELL), "--custom", dir, "--qa-limit", "0", "--json"]),
    );
    assert.equal(cardJson.localCard.code, CODE_SPELL);
    assert.equal(cardJson.localCard.enName, "Astral Decree");

    const textJson = JSON.parse(
      runRulingCli(["text", "Astral Counter", "--custom", dir, "--fetch-faqs", "0", "--json"]),
    );
    assert.equal(textJson.totalCardMatches, 1);
    assert.equal(textJson.cards[0].code, CODE_MONSTER);
  });
});

test("CLI inspect finds Tokens by name, --only-custom empty errors are clear, and unfiltered build prunes stale custom artifacts", async () => {
  await withTempDir(async (dir) => {
    const customDir = join(dir, "custom");
    writeSampleCustomFixture(customDir);

    // 1. inspect finds custom Token by name
    const tokenInspect = runCli(["inspect", "--custom", customDir, "Astralforge Token"]);
    assert.match(tokenInspect, new RegExp(`=== Astralforge Token \\(${CODE_TOKEN}\\):`));

    // 2. --only-custom on empty dir and Token-only dir give clear messages
    const emptyDir = join(dir, "empty-custom");
    mkdirSync(emptyDir, { recursive: true });
    const emptyErr = runCliExpectFail(["report", "--custom", emptyDir, "--only-custom"]);
    assert.match(emptyErr, /No custom\/unreleased cards found/);

    const tokenOnlyDir = join(dir, "token-only-custom");
    writeJson(join(tokenOnlyDir, "tok.json"), {
      code: 99000501,
      name: "Lonely Token",
      kind: "MONSTER",
      frame: "TOKEN",
      attribute: "LIGHT",
      race: "FAIRY",
      level: 1,
      atk: 0,
      def: 0,
      text: "A token.",
    });
    const tokenOnlyErr = runCliExpectFail(["report", "--custom", tokenOnlyDir, "--only-custom"]);
    assert.match(tokenOnlyErr, /No buildable custom\/unreleased cards found/);

    // 3. Archetype-not-found error mentions strings.conf, archetypes.conf, and custom/
    const archErr = runCliExpectFail(["report", "--custom", emptyDir, "--archetype", "DefinitelyNotAnArchetype"]);
    assert.match(archErr, /strings\.conf, archetypes\.conf, or custom\//);

    // 4. Unfiltered build prunes stale custom cards/<code>.json and RML_scripts/ygopro/c<code>.lua (using tiny synthetic DB)
    const SQL = await initSqlJs();
    const miniDb = new SQL.Database();
    miniDb.run(
      "CREATE TABLE texts(id integer primary key,name text,desc text,str1 text,str2 text,str3 text,str4 text,str5 text,str6 text,str7 text,str8 text,str9 text,str10 text,str11 text,str12 text,str13 text,str14 text,str15 text,str16 text);",
    );
    miniDb.run(
      "CREATE TABLE datas(id integer primary key,ot integer,alias integer,setcode integer,type integer,atk integer,def integer,level integer,race integer,attribute integer,category integer);",
    );
    miniDb.run(
      "INSERT INTO datas VALUES (89631139, 3, 0, 0, 17, 3000, 2500, 8, 8192, 16, 0)",
    );
    miniDb.run(
      "INSERT INTO texts VALUES (89631139, 'Blue-Eyes White Dragon', 'This legendary dragon is a powerful engine of destruction.', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '')",
    );
    const miniDbPath = join(dir, "mini.cdb");
    writeFileSync(miniDbPath, miniDb.export());
    miniDb.close();

    const workDir = join(dir, "prune-work");
    mkdirSync(join(workDir, "cards"), { recursive: true });
    mkdirSync(join(workDir, "RML_scripts/ygopro"), { recursive: true });
    symlinkSync(resolve(REPO_ROOT, "counters.conf"), join(workDir, "counters.conf"));
    symlinkSync(resolve(REPO_ROOT, "cardnames.conf"), join(workDir, "cardnames.conf"));

    // Plant stale custom artifacts for a deleted custom card
    writeJson(join(workDir, "cards", "99000999.json"), {
      code: 99000999,
      name: "Deleted Custom",
      source: { readerVersion: "test", scriptHash: "", origin: "custom", customFile: "old.json", customHash: "0".repeat(64) },
    });
    writeFileSync(join(workDir, "RML_scripts/ygopro", "c99000999.lua"), "-- stale\n");

    const buildOut = runCli(
      [
        "build",
        "--scripts",
        resolve(REPO_ROOT, DEFAULT_PATHS.scripts),
        "--database",
        miniDbPath,
        "--strings",
        resolve(REPO_ROOT, DEFAULT_PATHS.strings),
        "--archetypes",
        resolve(REPO_ROOT, DEFAULT_PATHS.archetypes),
        "--rulings",
        resolve(REPO_ROOT, DEFAULT_PATHS.rulings!),
        "--custom",
        emptyDir,
      ],
      workDir,
    );
    assert.match(buildOut, /1 stale custom artifacts pruned/);
    assert.ok(!existsSync(join(workDir, "cards", "99000999.json")));
    assert.ok(!existsSync(join(workDir, "RML_scripts/ygopro", "c99000999.lua")));
  });
});

test("packageRelease includes overlay-only custom packs and rejects stale customHash or cards.cdb collisions", async () => {
  await withTempDir(async (dir) => {
    const cardsDir = join(dir, "cards");
    const ygoproDir = join(dir, "RML_scripts/ygopro");
    mkdirSync(cardsDir, { recursive: true });
    mkdirSync(ygoproDir, { recursive: true });

    // 1. Overlay-only pack (no cards, only archetypes/counters) still produces custom/overlay.json
    const overlayOnlyDir = join(dir, "overlay-only");
    writeJson(join(overlayOnlyDir, "meta.json"), {
      archetypes: { "0x1f9": ["MetaOnly"] },
      counters: [{ code: "0x0f09", name: "Meta Counter" }],
    });
    const baseLib = await openLibrary({ ...DEFAULT_PATHS, customCards: overlayOnlyDir });
    const blueEyes = buildCard(baseLib, BLUE_EYES, { check: false });
    writeJson(join(cardsDir, `${BLUE_EYES}.json`), blueEyes.rml);

    const pkg = await packageRelease({
      cardsDir,
      ygoproDir,
      schemaPath: resolve(REPO_ROOT, "src/lib/cardSchema.ts"),
      outDir: join(dir, "release"),
      customDir: overlayOnlyDir,
      scriptsDir: resolve(REPO_ROOT, DEFAULT_PATHS.scripts),
      databasePath: resolve(REPO_ROOT, DEFAULT_PATHS.database),
      skipGitChecks: { scripts: "deadbeef", database: "cafebabe" },
    });
    assert.ok(pkg.release.custom, "overlay-only custom pack should produce release.custom");
    assert.equal(pkg.release.custom.overlayCards, 0);
    const zipList = execFileSync("unzip", ["-Z1", pkg.zip], { encoding: "utf8" }).trim().split("\n");
    assert.ok(zipList.includes("custom/overlay.json"));

    // 2. Stale customHash in cards/<code>.json is rejected
    const customDir = join(dir, "custom");
    writeJson(join(customDir, `${CODE_SPELL}.json`), {
      code: CODE_SPELL,
      name: "Astral Decree",
      kind: "SPELL",
      text: "Draw 2 cards.",
    });
    const customLib = await openLibrary({ ...DEFAULT_PATHS, customCards: customDir });
    const builtSpell = buildCard(customLib, CODE_SPELL, { check: false });
    writeJson(join(cardsDir, `${CODE_SPELL}.json`), builtSpell.rml);

    // Edit custom card without rebuilding cards/
    writeJson(join(customDir, `${CODE_SPELL}.json`), {
      code: CODE_SPELL,
      name: "Astral Decree",
      kind: "SPELL",
      text: "Draw 1 card.",
    });
    await assert.rejects(
      () =>
        packageRelease({
          cardsDir,
          ygoproDir,
          schemaPath: resolve(REPO_ROOT, "src/lib/cardSchema.ts"),
          outDir: join(dir, "release"),
          customDir,
          scriptsDir: resolve(REPO_ROOT, DEFAULT_PATHS.scripts),
          databasePath: resolve(REPO_ROOT, DEFAULT_PATHS.database),
          skipGitChecks: { scripts: "deadbeef", database: "cafebabe" },
        }),
      /Stale custom\/unreleased card builds/,
    );

    // 3. Collision with cards.cdb is rejected by packageRelease
    const collidingDir = join(dir, "colliding");
    writeJson(join(collidingDir, "pot.json"), {
      code: POT_OF_GREED,
      name: "Pot of Greed",
      kind: "SPELL",
      text: "Draw 2 cards.",
    });
    rmSync(join(cardsDir, `${CODE_SPELL}.json`));
    await assert.rejects(
      () =>
        packageRelease({
          cardsDir,
          ygoproDir,
          schemaPath: resolve(REPO_ROOT, "src/lib/cardSchema.ts"),
          outDir: join(dir, "release"),
          customDir: collidingDir,
          scriptsDir: resolve(REPO_ROOT, DEFAULT_PATHS.scripts),
          databasePath: resolve(REPO_ROOT, DEFAULT_PATHS.database),
          skipGitChecks: { scripts: "deadbeef", database: "cafebabe" },
        }),
      /collides with cards\.cdb/,
    );
  });
});
