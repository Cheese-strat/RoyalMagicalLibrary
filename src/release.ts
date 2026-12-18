import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import type { CardSchema } from "./lib/cardSchema.js";
import { Constants } from "./lib/constants.js";
import {
  applyCustomCards,
  buildCustomOverlayManifest,
  exportCustomCdb,
  loadCustomCards,
} from "./lib/customCards.js";
import { DEFAULT_PATHS } from "./lib/library.js";

/**
 * A release of RML's cards for the engines that read them (Sangan): one zip, release/rml-<commit>.zip, of
 *   cards/<code>.json       every card described completely (with source.origin for custom/unreleased cards),
 *   cardSchema.ts           the format they are in,
 *   release.json            what built them (Release),
 *   custom/overlay.json     (when custom/unreleased cards are present) overlay metadata, archetypes, counters, Tokens,
 *   custom/custom-cards.cdb (when custom/unreleased cards are present) SQLite .cdb overlay for ocgcore / SqljsCardReader,
 *   custom/scripts/*.lua    (when custom/unreleased cards have generated scripts) generated YGOPro Lua scripts.
 * An engine pins a release by the zip's sha256, so it changes only when the engine asks for a new one, and git there
 * sees one line change, not every card.
 *
 * A release names one reader: every card has to have been built by the same committed RML (source.readerVersion with
 * no "+changes"), and the schema has to be that commit's, so the cards and their format always match. Run
 * `npm run build` from a clean commit first.
 *
 * Uploading is by hand: attach the zip to a GitHub release, then give the engine its URL and sha256.
 */

const CARDS = "cards";
const YGOPRO_SCRIPTS = "RML_scripts/ygopro";
const SCHEMA = "src/lib/cardSchema.ts";
const OUT = "release";

export interface ReleaseCustomSummary {
  /** Number of built RML cards in cards/ whose source.origin is "unreleased" or "custom". */
  cards: number;
  /** Number of built RML cards with source.origin === "unreleased". */
  unreleased: number;
  /** Number of built RML cards with source.origin === "custom". */
  custom: number;
  /** Total custom/unreleased card entries (including Tokens) packaged in custom/overlay.json and custom/custom-cards.cdb. */
  overlayCards: number;
  /** Number of generated custom/unreleased YGOPro scripts packaged under custom/scripts/. */
  scripts: number;
  /** sha256 (hex) of custom/overlay.json. */
  hash: string;
  /** True when custom/custom-cards.cdb is included in the release zip. */
  cdb: boolean;
}

/** release.json: what a release's cards were built by and from. */
export interface Release {
  /** The RML commit that read every card. */
  rml: string;
  cards: number;
  /** The card data commits the cards were read from: a card's scriptHash is of a script in that scripts commit. */
  scripts: string;
  database: string;
  built: string;
  /** Present when custom or unreleased cards are included in the release. */
  custom?: ReleaseCustomSummary;
}

export interface PackageReleaseOptions {
  cardsDir?: string;
  ygoproDir?: string;
  schemaPath?: string;
  outDir?: string;
  customDir?: string;
  scriptsDir?: string;
  databasePath?: string;
  /** For tests: skip git clean-commit/schema checks and supply synthetic commits. */
  skipGitChecks?: { scripts: string; database: string };
}

export interface PackageReleaseResult {
  zip: string;
  sha256: string;
  sizeBytes: number;
  release: Release;
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

export async function packageRelease(
  options: PackageReleaseOptions = {},
): Promise<PackageReleaseResult> {
  const cardsDir = options.cardsDir ?? CARDS;
  const ygoproDir = options.ygoproDir ?? YGOPRO_SCRIPTS;
  const schemaPath = options.schemaPath ?? SCHEMA;
  const outDir = options.outDir ?? OUT;
  const customDir = options.customDir ?? DEFAULT_PATHS.customCards!;
  const scriptsDir = options.scriptsDir ?? DEFAULT_PATHS.scripts;
  const databasePath = options.databasePath ?? DEFAULT_PATHS.database;

  const files = readdirSync(cardsDir)
    .filter((file) => file.endsWith(".json"))
    .sort();
  if (!files.length) throw new Error(`No cards in ${cardsDir}/: run npm run build first.`);

  const byReader = new Map<string, string[]>();
  const parsedCards: { file: string; card: CardSchema }[] = [];
  for (const file of files) {
    const card = JSON.parse(readFileSync(join(cardsDir, file), "utf8")) as CardSchema;
    parsedCards.push({ file, card });
    const reader = card.source.readerVersion;
    byReader.set(reader, [...(byReader.get(reader) ?? []), file]);
  }
  const readers = [...byReader.keys()];
  if (readers.length > 1) {
    throw new Error(
      `The cards were built by ${readers.length} readers (${readers.map((r) => `${r}: ${byReader.get(r)!.length}`).join(", ")}): a release is one reader's. Rebuild every card.`,
    );
  }
  const rml = readers[0];
  if (!options.skipGitChecks) {
    if (rml.endsWith("+changes")) {
      throw new Error(`The cards were built by RML ${rml}, with code not committed: commit, then rebuild every card.`);
    }
    if (git("status", "--porcelain", "--", schemaPath) || git("diff", "--name-only", rml, "--", schemaPath)) {
      throw new Error(`${schemaPath} isn't the one RML ${rml} wrote the cards in: rebuild every card.`);
    }
  }

  const customBuilt = parsedCards.filter(
    ({ card }) => card.source.origin === "unreleased" || card.source.origin === "custom",
  );
  const constants = new Constants(readFileSync(join(scriptsDir, "constant.lua"), "utf8"));
  const customOverlay = loadCustomCards(customDir, constants, {
    allowMissingDir: options.customDir === undefined,
  });

  // Verify every custom/unreleased card built in cards/ still matches customOverlay (catching edits & deletions).
  const overlayByCode = new Map(customOverlay.cards.map((c) => [c.code, c]));
  const staleErrors: string[] = [];
  for (const { file, card } of customBuilt) {
    const current = overlayByCode.get(card.code);
    if (!current) {
      staleErrors.push(
        `${file}: built as ${card.source.origin} card ${card.code} ("${card.name}"), but no longer exists in ${customDir}`,
      );
    } else if (card.source.customHash !== current.hash) {
      staleErrors.push(
        `${file}: stale build for ${card.code} ("${card.name}") — customHash ${card.source.customHash ?? "(missing)"} does not match current ${current.hash} (${current.file})`,
      );
    }
  }
  if (staleErrors.length) {
    throw new Error(
      `Stale custom/unreleased card builds in ${cardsDir}/ (rebuild with npm run build):\n${staleErrors.join("\n")}`,
    );
  }

  let sqljs: SqlJsStatic | undefined;
  if (customOverlay.cards.length > 0) {
    sqljs = await initSqlJs();
    const officialDb = new sqljs.Database(new Uint8Array(readFileSync(databasePath)));
    try {
      applyCustomCards(officialDb, customOverlay);
    } finally {
      officialDb.close();
    }
  }

  const hasCustomOverlayData =
    customOverlay.cards.length > 0 ||
    customOverlay.archetypes.size > 0 ||
    customOverlay.counters.length > 0 ||
    customOverlay.cardNames.size > 0;
  const hasCustom = customBuilt.length > 0 || hasCustomOverlayData;

  const release: Release = {
    rml,
    cards: files.length,
    scripts: options.skipGitChecks?.scripts ?? git("-C", scriptsDir, "rev-parse", "HEAD"),
    database:
      options.skipGitChecks?.database ??
      git("-C", resolve(databasePath, "../../.."), "rev-parse", "HEAD"),
    built: new Date().toISOString(),
  };

  const stage = mkdtempSync(join(tmpdir(), "rml-release-"));
  try {
    mkdirSync(join(stage, "cards"));
    for (const file of files) copyFileSync(join(cardsDir, file), join(stage, "cards", file));
    copyFileSync(schemaPath, join(stage, "cardSchema.ts"));

    const zipEntries = ["cards", "cardSchema.ts", "release.json"];
    if (hasCustom) {
      const customStage = join(stage, "custom");
      mkdirSync(customStage, { recursive: true });
      const { json: overlayJson, hash: overlayHash } = buildCustomOverlayManifest(customOverlay);
      writeFileSync(join(customStage, "overlay.json"), overlayJson);
      const cdbBytes = await exportCustomCdb(customOverlay, sqljs);
      writeFileSync(join(customStage, "custom-cards.cdb"), cdbBytes);

      let customScripts = 0;
      for (const { card } of customBuilt) {
        const scriptFile = join(ygoproDir, `c${card.code}.lua`);
        if (existsSync(scriptFile)) {
          if (customScripts === 0) mkdirSync(join(customStage, "scripts"), { recursive: true });
          copyFileSync(scriptFile, join(customStage, "scripts", `c${card.code}.lua`));
          customScripts++;
        }
      }

      release.custom = {
        cards: customBuilt.length,
        unreleased: customBuilt.filter(({ card }) => card.source.origin === "unreleased").length,
        custom: customBuilt.filter(({ card }) => card.source.origin === "custom").length,
        overlayCards: customOverlay.cards.length,
        scripts: customScripts,
        hash: overlayHash,
        cdb: true,
      };
      zipEntries.push("custom");
    }

    writeFileSync(join(stage, "release.json"), JSON.stringify(release, null, 1) + "\n");
    mkdirSync(outDir, { recursive: true });
    const zip = resolve(outDir, `rml-${rml}.zip`);
    rmSync(zip, { force: true });
    execFileSync("zip", ["-q", "-r", "-X", zip, ...zipEntries], { cwd: stage });
    const bytes = readFileSync(zip);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return { zip, sha256, sizeBytes: statSync(zip).size, release };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const { values } = parseArgs({
    options: {
      custom: { type: "string" },
    },
  });
  try {
    const result = await packageRelease({
      ...(values.custom !== undefined ? { customDir: values.custom } : {}),
    });
    console.log(`${result.zip}: ${result.release.cards} cards, ${(result.sizeBytes / 1e6).toFixed(1)} MB`);
    if (result.release.custom) {
      const c = result.release.custom;
      console.log(
        `custom overlay: ${c.cards} built (${c.unreleased} unreleased, ${c.custom} custom), ${c.overlayCards} in custom-cards.cdb, ${c.scripts} scripts`,
      );
    }
    console.log(`sha256 ${result.sha256}`);
    console.log(`Attach it to a GitHub release, then put its URL and sha256 in Sangan's data/rml.json.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
