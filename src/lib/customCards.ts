/**
 * Custom & unreleased cards (custom/**\/*.json, custom/custom-cards.schema.json):
 * declaratively defines cards, Tokens, archetypes, counters, and card-name overrides
 * not yet in official/ygopro-database/locales/en-US/cards.cdb.
 *
 * Loaded automatically on RML startup inside openLibrary(), validated strictly, and
 * merged into the in-memory sql.js database so EnglishReader, scriptWriters,
 * checkScript, and ocgcore see them uniformly alongside official cards.cdb rows.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type {
  CardKind,
  CardSourceOrigin,
  LinkMarker,
  MonsterAbility,
  MonsterFrame,
  SpellType,
  TrapType,
} from "./cardSchema.js";
import type { Constants } from "./constants.js";

export const CUSTOM_CARDS_DIR = "custom";

export type CustomCardOrigin = Exclude<CardSourceOrigin, "database">;

export type StatValue = number | "?" | null;

export interface CustomCardBase {
  $schema?: string;
  /** Passcode (positive integer). */
  code: number;
  /** Printed card name. */
  name: string;
  /** Printed card text (PSCT). For Pendulum Monsters, either full MyCard layout or the Monster Effect text when pendulumText/scales are given. */
  text: string;
  kind: CardKind;
  /** Up to 4 archetype setcodes (16-bit integer or hex string like "0x1e2"). */
  setcodes?: (number | string)[];
  /** Card passcode this card is treated as (0 when none; alt arts or "always treated as" cards). */
  alias?: number;
  /** Card OT bitmask (1=OCG, 2=TCG, 3=OCG+TCG, 4=Custom; default 3 so ocgcore accepts it in all formats). */
  ot?: number;
  /** Optional cards.cdb category bitmask (default 0). */
  category?: number;
  /** Optional str1..str16 strings (at most 16). */
  strings?: string[];
  /** Explicit opt-in to replace an existing cards.cdb row with the same code (default false: collision throws). */
  override?: boolean;
  /** Provenance: "unreleased" (default under custom/unreleased/) or "custom" (default elsewhere). */
  origin?: CustomCardOrigin;
  /** Optional release/set tag (e.g. "DOOD-JP012", "ANGELECHY"). */
  set?: string;
  /** Optional human note (e.g. reveal source or pre-release errata note). */
  note?: string;
}

export interface RawCustomMonster extends CustomCardBase {
  kind: "MONSTER";
  frame: MonsterFrame;
  /** Whether TYPE_EFFECT is set. Defaults to false for NORMAL/TOKEN, true for all other frames. */
  effect?: boolean;
  abilities?: MonsterAbility[];
  /** Constant name without ATTRIBUTE_ prefix (e.g. "DARK", "LIGHT"). */
  attribute: string;
  /** Constant name without RACE_ prefix (e.g. "SPELLCASTER", "WINDBEAST", "ILLUSION"). */
  race: string;
  level?: number;
  rank?: number;
  link?: number;
  atk: StatValue;
  def?: StatValue;
  linkMarkers?: LinkMarker[];
  /** Pendulum Scale (single number when left === right, or { left, right }). */
  scales?: number | { left: number; right: number };
  /** Pendulum Effect text (auto-formatted into MyCard's Pendulum layout with scales and monster text). */
  pendulumText?: string;
}

export interface RawCustomSpell extends CustomCardBase {
  kind: "SPELL";
  subType?: SpellType;
}

export interface RawCustomTrap extends CustomCardBase {
  kind: "TRAP";
  subType?: TrapType;
  /** Sets TYPE_TRAPMONSTER when true. */
  trapMonster?: boolean;
  /** Optional Trap Monster printed Attribute (constant name without ATTRIBUTE_ prefix). */
  attribute?: string;
  /** Optional Trap Monster printed Type/Race (constant name without RACE_ prefix). */
  race?: string;
  /** Optional Trap Monster printed Level (0..13). */
  level?: number;
  /** Optional Trap Monster printed ATK. */
  atk?: StatValue;
  /** Optional Trap Monster printed DEF. */
  def?: StatValue;
}

export type RawCustomCard = RawCustomMonster | RawCustomSpell | RawCustomTrap;

export interface RawCustomCounter {
  /** Counter code (integer or hex string like "0x1f00"). */
  code: number | string;
  /** Singular counter name as card text prints it (e.g. "Arcane Counter"). */
  name: string;
  /** Optional card passcodes this counter name is scoped to. */
  cards?: number[];
  /** Optional archetype setcodes (integer or hex string) this counter name is scoped to. */
  archetypes?: (number | string)[];
}

export interface RawCustomPack {
  $schema?: string;
  /** Default origin for cards in this pack. */
  origin?: CustomCardOrigin;
  /** Default set tag for cards in this pack. */
  set?: string;
  /** Optional human note for this pack. */
  note?: string;
  /** Additional or overridden archetype names, keyed by hex/integer setcode (e.g. { "0x1f0": "My Archetype" }). */
  archetypes?: Record<string, string | string[]>;
  /** Additional or scoped counter names (same semantics as counters.conf). */
  counters?: RawCustomCounter[];
  /** Additional card-name overrides, keyed by passcode string (same semantics as cardnames.conf). */
  cardNames?: Record<string, string>;
  /** Cards defined in this pack. */
  cards?: RawCustomCard[];
}

/** Exact SQLite row values for cards.cdb's datas and texts tables. */
export interface EncodedCardRow {
  datas: {
    id: number;
    ot: number;
    alias: number;
    /** 64-bit signed integer packing up to four 16-bit setcodes. */
    setcode: bigint;
    type: number;
    atk: number;
    def: number;
    level: number;
    race: number;
    attribute: number;
    category: number;
  };
  texts: {
    id: number;
    name: string;
    desc: string;
    strings: string[];
  };
}

export interface CustomCounterEntry {
  code: number;
  name: string;
  cards: number[];
  archetypes: number[];
}

export interface LoadedCustomCard {
  code: number;
  name: string;
  origin: CustomCardOrigin;
  /** Relative path under the custom cards directory (POSIX slashes). */
  file: string;
  /** Deterministic sha256 (hex) of this card's normalized definition. */
  hash: string;
  override: boolean;
  set?: string;
  note?: string;
  raw: RawCustomCard;
  encoded: EncodedCardRow;
}

export interface LoadedCustomOverlay {
  cards: LoadedCustomCard[];
  archetypes: Map<number, string[]>;
  counters: CustomCounterEntry[];
  cardNames: Map<number, string>;
}

/** JSON-serializable overlay manifest written into release zips (custom/overlay.json). */
export interface CustomOverlayManifest {
  archetypes: Record<string, string[]>;
  counters: { code: string; name: string; cards?: number[]; archetypes?: string[] }[];
  cardNames: Record<string, string>;
  cards: {
    code: number;
    name: string;
    origin: CustomCardOrigin;
    file: string;
    hash: string;
    override: boolean;
    set?: string;
    note?: string;
    datas: Omit<EncodedCardRow["datas"], "setcode"> & { setcode: string; setcodes: string[] };
    texts: EncodedCardRow["texts"];
  }[];
}

// ---- constants & validation sets ----

export const MONSTER_FRAMES = new Set<MonsterFrame>([
  "NORMAL",
  "EFFECT",
  "RITUAL",
  "FUSION",
  "SYNCHRO",
  "XYZ",
  "LINK",
  "TOKEN",
]);

export const MONSTER_ABILITIES = new Set<MonsterAbility>([
  "TUNER",
  "PENDULUM",
  "FLIP",
  "GEMINI",
  "UNION",
  "SPIRIT",
  "TOON",
  "SPECIAL_SUMMON_ONLY",
]);

export const SPELL_SUBTYPES = new Set<SpellType>([
  "NORMAL",
  "QUICKPLAY",
  "CONTINUOUS",
  "EQUIP",
  "FIELD",
  "RITUAL",
]);

export const TRAP_SUBTYPES = new Set<TrapType>(["NORMAL", "CONTINUOUS", "COUNTER"]);

export const LINK_MARKERS = new Set<LinkMarker>([
  "BOTTOM_LEFT",
  "BOTTOM",
  "BOTTOM_RIGHT",
  "LEFT",
  "RIGHT",
  "TOP_LEFT",
  "TOP",
  "TOP_RIGHT",
]);

const ABILITY_TYPE_NAMES: Partial<Record<MonsterAbility, string>> = {
  GEMINI: "DUAL",
  SPECIAL_SUMMON_ONLY: "SPSUMMON",
};

const EFFECT_ONLY_ABILITIES = new Set<MonsterAbility>([
  "FLIP",
  "GEMINI",
  "UNION",
  "SPIRIT",
  "TOON",
  "SPECIAL_SUMMON_ONLY",
]);

const MAX_INT32 = 0x7fffffff;
const MAX_UINT32 = 0xffffffff;

const BASE_CARD_FIELDS = new Set([
  "$schema",
  "code",
  "name",
  "text",
  "kind",
  "setcodes",
  "alias",
  "ot",
  "category",
  "strings",
  "override",
  "origin",
  "set",
  "note",
]);

const MONSTER_FIELDS = new Set([
  ...BASE_CARD_FIELDS,
  "frame",
  "effect",
  "abilities",
  "attribute",
  "race",
  "level",
  "rank",
  "link",
  "atk",
  "def",
  "linkMarkers",
  "scales",
  "pendulumText",
]);

const SPELL_FIELDS = new Set([...BASE_CARD_FIELDS, "subType"]);
const TRAP_FIELDS = new Set([
  ...BASE_CARD_FIELDS,
  "subType",
  "trapMonster",
  "attribute",
  "race",
  "level",
  "atk",
  "def",
]);
const PACK_FIELDS = new Set([
  "$schema",
  "origin",
  "set",
  "note",
  "archetypes",
  "counters",
  "cardNames",
  "cards",
]);
const COUNTER_FIELDS = new Set(["code", "name", "cards", "archetypes"]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const isPositiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const isInt32Positive = (value: unknown): value is number =>
  isPositiveInt(value) && value <= MAX_INT32;

const isInt32NonNegative = (value: unknown): value is number =>
  isNonNegativeInt(value) && value <= MAX_INT32;

const isUint32NonNegative = (value: unknown): value is number =>
  isNonNegativeInt(value) && value <= MAX_UINT32;

/** Parses a 16-bit hex string ("0x1e2") or integer (1..0xffff). Returns null when invalid. */
function parseHexOrInt16(value: unknown, allowZero = false): number | null {
  let n: number;
  if (typeof value === "number") {
    if (!Number.isInteger(value)) return null;
    n = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^0x[0-9a-fA-F]+$/.test(trimmed)) n = parseInt(trimmed, 16);
    else if (/^\d+$/.test(trimmed)) n = Number(trimmed);
    else return null;
  } else {
    return null;
  }
  const min = allowZero ? 0 : 1;
  return n >= min && n <= 0xffff ? n : null;
}

/** Packs up to four 16-bit setcodes into a signed 64-bit SQLite integer without JS float precision loss. */
export function packSetcodes(codes: readonly number[]): bigint {
  let packed = 0n;
  for (let i = 0; i < codes.length; i++) {
    packed |= BigInt(codes[i] & 0xffff) << BigInt(i * 16);
  }
  return BigInt.asIntN(64, packed);
}

/** Unpacks a 64-bit setcode integer back into its non-zero 16-bit setcode slots. */
export function unpackSetcodes(setcode: bigint): number[] {
  const unsigned = BigInt.asUintN(64, setcode);
  const out: number[] = [];
  for (let i = 0; i < 4; i++) {
    const part = Number((unsigned >> BigInt(i * 16)) & 0xffffn);
    if (part !== 0) out.push(part);
  }
  return out;
}

function encodeStat(value: StatValue | undefined): number {
  if (value === undefined) return 0;
  if (value === null || value === "?") return -2;
  return value;
}

function isValidStat(value: unknown): value is StatValue {
  if (value === null || value === "?") return true;
  return isInt32NonNegative(value);
}

function defaultOriginFor(relPath: string): CustomCardOrigin {
  const posix = relPath.replace(/\\/g, "/");
  return /(^|\/)unreleased(\/|$)/.test(posix) ? "unreleased" : "custom";
}

function toCrlf(text: string): string {
  return text.replace(/\r?\n/g, "\r\n");
}

/**
 * Formats a Pendulum Monster's desc column in MyCard's layout so konamiReader parses both
 * Pendulum Scale, Pendulum Effect, and Monster Effect cleanly with zero scale warnings.
 */
function formatPendulumDesc(
  text: string,
  scales: { left: number; right: number },
  pendulumText?: string,
): string {
  if (pendulumText === undefined && /^Pendulum Scale = \d+(?:\/\d+)?\r?\n/.test(text)) {
    return toCrlf(text);
  }
  const monster = toCrlf(text);
  const divider = "-".repeat(40);
  const scaleHeader =
    scales.left === scales.right
      ? `Pendulum Scale = ${scales.left}`
      : `Pendulum Scale = ${scales.left}/${scales.right}`;
  if (pendulumText !== undefined && pendulumText.trim().length > 0) {
    return `${scaleHeader}\r\n[ Pendulum Effect ]\r\n${toCrlf(pendulumText)}\r\n${divider}\r\n[ Monster Effect ]\r\n${monster}`;
  }
  return `${scaleHeader}\r\n${divider}\r\n[ Monster Effect ]\r\n${monster}`;
}

function normalizeScales(
  raw: unknown,
): { left: number; right: number } | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0 || raw > 13) return undefined;
    return { left: raw, right: raw };
  }
  if (isPlainObject(raw)) {
    const left = raw.left;
    const right = raw.right;
    if (
      typeof left === "number" &&
      Number.isInteger(left) &&
      left >= 0 &&
      left <= 13 &&
      typeof right === "number" &&
      Number.isInteger(right) &&
      right >= 0 &&
      right <= 13
    ) {
      return { left, right };
    }
  }
  return undefined;
}

/** Validates a raw custom card object and returns all schema problems (empty when valid). */
export function problemsOfCustomCard(
  raw: unknown,
  constants: Constants,
  where: string,
): string[] {
  const problems: string[] = [];
  const wrong = (msg: string) => problems.push(`${where}: ${msg}`);

  if (!isPlainObject(raw)) return [`${where}: card definition must be an object`];

  const kind = raw.kind;
  if (kind !== "MONSTER" && kind !== "SPELL" && kind !== "TRAP") {
    wrong(`kind must be "MONSTER", "SPELL", or "TRAP" (got ${JSON.stringify(kind)})`);
    return problems;
  }

  const allowed =
    kind === "MONSTER" ? MONSTER_FIELDS : kind === "SPELL" ? SPELL_FIELDS : TRAP_FIELDS;
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) wrong(`unknown field "${key}" for ${kind}`);
  }

  if (!isInt32Positive(raw.code)) wrong(`code must be a positive 32-bit integer (1..${MAX_INT32})`);
  if (!isNonEmptyString(raw.name)) wrong("name must be a non-empty string");
  if (typeof raw.text !== "string") wrong("text must be a string");

  if (raw.origin !== undefined && raw.origin !== "unreleased" && raw.origin !== "custom") {
    wrong(`origin must be "unreleased" or "custom"`);
  }
  if (raw.override !== undefined && typeof raw.override !== "boolean") {
    wrong("override must be a boolean");
  }
  if (raw.alias !== undefined) {
    if (!isInt32NonNegative(raw.alias)) {
      wrong(`alias must be a non-negative 32-bit integer (0..${MAX_INT32})`);
    } else if (isInt32Positive(raw.code) && raw.alias === raw.code) {
      wrong("alias cannot equal code");
    }
  }
  if (raw.ot !== undefined && !isInt32NonNegative(raw.ot)) {
    wrong(`ot must be a non-negative 32-bit integer (0..${MAX_INT32})`);
  }
  if (raw.category !== undefined && !isUint32NonNegative(raw.category)) {
    wrong(`category must be a non-negative 32-bit unsigned integer (0..${MAX_UINT32})`);
  }
  if (raw.set !== undefined && !isNonEmptyString(raw.set)) {
    wrong("set must be a non-empty string");
  }
  if (raw.note !== undefined && typeof raw.note !== "string") {
    wrong("note must be a string");
  }
  if (raw.strings !== undefined) {
    if (!Array.isArray(raw.strings)) {
      wrong("strings must be an array of strings");
    } else {
      if (raw.strings.length > 16) wrong("strings can have at most 16 entries");
      if (raw.strings.some((s) => typeof s !== "string")) {
        wrong("every entry in strings must be a string");
      }
    }
  }
  if (raw.setcodes !== undefined) {
    if (!Array.isArray(raw.setcodes)) {
      wrong("setcodes must be an array");
    } else {
      if (raw.setcodes.length > 4) wrong("setcodes can have at most 4 entries");
      for (const sc of raw.setcodes) {
        if (parseHexOrInt16(sc) === null) {
          wrong(`invalid setcode ${JSON.stringify(sc)} (expected 1..0xffff integer or hex string)`);
        }
      }
    }
  }

  if (kind === "SPELL") {
    if (raw.subType !== undefined && !SPELL_SUBTYPES.has(raw.subType as SpellType)) {
      wrong(`invalid Spell subType ${JSON.stringify(raw.subType)}`);
    }
    return problems;
  }

  if (kind === "TRAP") {
    if (raw.subType !== undefined && !TRAP_SUBTYPES.has(raw.subType as TrapType)) {
      wrong(`invalid Trap subType ${JSON.stringify(raw.subType)}`);
    }
    if (raw.trapMonster !== undefined && typeof raw.trapMonster !== "boolean") {
      wrong("trapMonster must be a boolean");
    }
    if (raw.attribute !== undefined) {
      if (!isNonEmptyString(raw.attribute)) {
        wrong("attribute must be a non-empty string");
      } else if (raw.attribute === "ALL" || !constants.has(`ATTRIBUTE_${raw.attribute}`)) {
        wrong(`unknown attribute "${raw.attribute}" (expected constant.lua ATTRIBUTE_* name without prefix)`);
      }
    }
    if (raw.race !== undefined) {
      if (!isNonEmptyString(raw.race)) {
        wrong("race must be a non-empty string");
      } else if (raw.race === "ALL" || !constants.has(`RACE_${raw.race}`)) {
        wrong(`unknown race "${raw.race}" (expected constant.lua RACE_* name without prefix)`);
      }
    }
    if (raw.level !== undefined && (!isNonNegativeInt(raw.level) || raw.level > 13)) {
      wrong("Trap Monster level must be an integer 0..13");
    }
    if (raw.atk !== undefined && !isValidStat(raw.atk)) {
      wrong(`atk must be a non-negative 32-bit integer, "?", or null`);
    }
    if (raw.def !== undefined && !isValidStat(raw.def)) {
      wrong(`def must be a non-negative 32-bit integer, "?", or null`);
    }
    return problems;
  }

  // MONSTER validation
  const frame = raw.frame as MonsterFrame;
  if (!MONSTER_FRAMES.has(frame)) {
    wrong(`invalid monster frame ${JSON.stringify(raw.frame)}`);
  }
  if (raw.effect !== undefined && typeof raw.effect !== "boolean") {
    wrong("effect must be a boolean");
  }
  if (frame === "NORMAL" && raw.effect === true) {
    wrong("NORMAL monster cannot have effect: true");
  }
  if (frame === "TOKEN" && raw.effect === true) {
    wrong("TOKEN monster cannot have effect: true");
  }
  if (frame === "EFFECT" && raw.effect === false) {
    wrong("EFFECT monster cannot have effect: false");
  }

  if (!isNonEmptyString(raw.attribute)) {
    wrong("attribute must be a non-empty string");
  } else if (raw.attribute === "ALL" || !constants.has(`ATTRIBUTE_${raw.attribute}`)) {
    wrong(`unknown attribute "${raw.attribute}" (expected constant.lua ATTRIBUTE_* name without prefix)`);
  }

  if (!isNonEmptyString(raw.race)) {
    wrong("race must be a non-empty string");
  } else if (raw.race === "ALL" || !constants.has(`RACE_${raw.race}`)) {
    wrong(`unknown race "${raw.race}" (expected constant.lua RACE_* name without prefix)`);
  }

  const abilities = raw.abilities;
  let isPendulum = raw.scales !== undefined || raw.pendulumText !== undefined;
  const seenAbilities = new Set<string>();
  if (abilities !== undefined) {
    if (!Array.isArray(abilities)) {
      wrong("abilities must be an array");
    } else {
      for (const ab of abilities) {
        if (!MONSTER_ABILITIES.has(ab as MonsterAbility)) {
          wrong(`unknown monster ability ${JSON.stringify(ab)}`);
        } else {
          if (seenAbilities.has(ab)) {
            wrong(`duplicate monster ability "${ab}"`);
          }
          seenAbilities.add(ab);
          if (ab === "PENDULUM") isPendulum = true;
          if (frame === "TOKEN" && ab !== "TUNER") {
            wrong(`Token Monster cannot have ability "${ab}" (only TUNER is valid on a Token)`);
          } else if (frame === "NORMAL" && EFFECT_ONLY_ABILITIES.has(ab as MonsterAbility)) {
            wrong(`NORMAL monster cannot have effect-only ability "${ab}"`);
          }
        }
      }
    }
  }

  if (frame === "LINK" && isPendulum) {
    wrong("Link Monster cannot be a Pendulum Monster (cannot have PENDULUM ability, scales, or pendulumText)");
  }
  if (frame === "TOKEN" && (raw.scales !== undefined || raw.pendulumText !== undefined)) {
    wrong("Token Monster cannot have scales or pendulumText");
  }

  if (raw.scales !== undefined) {
    if (!normalizeScales(raw.scales)) {
      wrong("scales must be an integer 0..13 or { left: 0..13, right: 0..13 }");
    }
  } else if (isPendulum && frame !== "LINK" && frame !== "TOKEN") {
    wrong("Pendulum monster must specify scales");
  }

  if (raw.pendulumText !== undefined && typeof raw.pendulumText !== "string") {
    wrong("pendulumText must be a string");
  }

  if (!isValidStat(raw.atk)) {
    wrong(`atk must be a non-negative 32-bit integer, "?", or null`);
  }

  if (frame === "LINK") {
    if (!isPositiveInt(raw.link) || raw.link > 8) {
      wrong("Link Monster requires link (integer 1..8)");
    }
    if (raw.level !== undefined) wrong("Link Monster cannot have level");
    if (raw.rank !== undefined) wrong("Link Monster cannot have rank");
    if (raw.def !== undefined) wrong("Link Monster cannot have def (use linkMarkers)");
    if (!Array.isArray(raw.linkMarkers) || raw.linkMarkers.length === 0) {
      wrong("Link Monster requires linkMarkers");
    } else {
      const seen = new Set<string>();
      for (const m of raw.linkMarkers) {
        if (!LINK_MARKERS.has(m as LinkMarker)) {
          wrong(`unknown linkMarker ${JSON.stringify(m)}`);
        } else if (seen.has(m)) {
          wrong(`duplicate linkMarker "${m}"`);
        } else {
          seen.add(m);
        }
      }
      if (isPositiveInt(raw.link) && seen.size === raw.linkMarkers.length && raw.linkMarkers.length !== raw.link) {
        wrong(`linkMarkers count (${raw.linkMarkers.length}) must match link rating (${raw.link})`);
      }
    }
  } else if (frame === "XYZ") {
    if (!isNonNegativeInt(raw.rank) || raw.rank > 13) {
      wrong("Xyz Monster requires rank (integer 0..13)");
    }
    if (raw.level !== undefined) wrong("Xyz Monster cannot have level");
    if (raw.link !== undefined) wrong("Xyz Monster cannot have link");
    if (raw.linkMarkers !== undefined) wrong("Xyz Monster cannot have linkMarkers");
    if (!isValidStat(raw.def)) wrong(`def must be a non-negative integer, "?", or null`);
  } else if (MONSTER_FRAMES.has(frame)) {
    if (!isNonNegativeInt(raw.level) || raw.level > 13) {
      wrong(`${frame} Monster requires level (integer 0..13)`);
    }
    if (raw.rank !== undefined) wrong(`${frame} Monster cannot have rank`);
    if (raw.link !== undefined) wrong(`${frame} Monster cannot have link`);
    if (raw.linkMarkers !== undefined) wrong(`${frame} Monster cannot have linkMarkers`);
    if (!isValidStat(raw.def)) wrong(`def must be a non-negative integer, "?", or null`);
  }

  return problems;
}

/** Encodes a validated RawCustomCard into exact cards.cdb datas and texts row values. */
export function encodeCustomCard(raw: RawCustomCard, constants: Constants): EncodedCardRow {
  const typeOf = (name: string) => constants.value(`TYPE_${name}`);
  const setcodes = (raw.setcodes ?? []).map((sc) => parseHexOrInt16(sc)!);
  const setcode = packSetcodes(setcodes);
  const strings = Array.from({ length: 16 }, (_, i) => raw.strings?.[i] ?? "");

  let type = 0;
  let atk = 0;
  let def = 0;
  let level = 0;
  let race = 0;
  let attribute = 0;
  let desc = raw.text;

  if (raw.kind === "SPELL") {
    type = typeOf("SPELL");
    const subType = raw.subType ?? "NORMAL";
    if (subType !== "NORMAL") type |= typeOf(subType);
  } else if (raw.kind === "TRAP") {
    type = typeOf("TRAP");
    const subType = raw.subType ?? "NORMAL";
    if (subType !== "NORMAL") type |= typeOf(subType);
    if (raw.trapMonster) type |= typeOf("TRAPMONSTER");
    if (raw.attribute !== undefined) attribute = constants.value(`ATTRIBUTE_${raw.attribute}`);
    if (raw.race !== undefined) race = constants.value(`RACE_${raw.race}`);
    if (raw.level !== undefined) level = raw.level & 0xff;
    atk = encodeStat(raw.atk);
    def = encodeStat(raw.def);
  } else {
    type = typeOf("MONSTER");
    if (raw.frame === "TOKEN") {
      type |= typeOf("TOKEN") | typeOf("NORMAL");
    } else if (raw.frame === "NORMAL") {
      type |= typeOf("NORMAL");
    } else if (raw.frame === "EFFECT") {
      type |= typeOf("EFFECT");
    } else {
      type |= typeOf(raw.frame);
      if (raw.effect !== false) type |= typeOf("EFFECT");
    }

    const abilities = new Set<MonsterAbility>(raw.abilities ?? []);
    const scales = normalizeScales(raw.scales);
    if (scales) abilities.add("PENDULUM");
    for (const ab of abilities) {
      type |= typeOf(ABILITY_TYPE_NAMES[ab] ?? ab);
    }

    attribute = constants.value(`ATTRIBUTE_${raw.attribute}`);
    race = constants.value(`RACE_${raw.race}`);
    atk = encodeStat(raw.atk);

    if (raw.frame === "LINK") {
      level = raw.link!;
      def = (raw.linkMarkers ?? []).reduce(
        (mask, marker) => mask | constants.value(`LINK_MARKER_${marker}`),
        0,
      );
    } else {
      const base = raw.frame === "XYZ" ? raw.rank! : raw.level!;
      level = scales
        ? ((scales.left & 0xff) << 24) | ((scales.right & 0xff) << 16) | (base & 0xff)
        : base & 0xff;
      def = encodeStat(raw.def);
    }

    if (scales) {
      desc = formatPendulumDesc(raw.text, scales, raw.pendulumText);
    }
  }

  return {
    datas: {
      id: raw.code,
      ot: raw.ot ?? 3,
      alias: raw.alias ?? 0,
      setcode,
      type,
      atk,
      def,
      level,
      race,
      attribute,
      category: raw.category ?? 0,
    },
    texts: {
      id: raw.code,
      name: raw.name,
      desc,
      strings,
    },
  };
}

function hashEncodedCard(encoded: EncodedCardRow, origin: CustomCardOrigin): string {
  const canonical = JSON.stringify({
    origin,
    datas: { ...encoded.datas, setcode: encoded.datas.setcode.toString() },
    texts: encoded.texts,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function collectJsonFiles(dir: string, root = dir): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...collectJsonFiles(full, root));
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".json") &&
      !entry.name.endsWith(".schema.json")
    ) {
      found.push(relative(root, full).replace(/\\/g, "/"));
    }
  }
  return found;
}

export function emptyCustomOverlay(): LoadedCustomOverlay {
  return {
    cards: [],
    archetypes: new Map(),
    counters: [],
    cardNames: new Map(),
  };
}

/**
 * Recursively loads and validates every custom/unreleased card and pack JSON under dir
 * (skipping *.schema.json). Throws a descriptive error listing every problem when invalid.
 */
export function loadCustomCards(
  dir: string,
  constants: Constants,
  options: { allowMissingDir?: boolean } = {},
): LoadedCustomOverlay {
  if (!existsSync(dir)) {
    if (options.allowMissingDir) return emptyCustomOverlay();
    throw new Error(`custom cards directory not found: ${dir}`);
  }

  const problems: string[] = [];
  const cards: LoadedCustomCard[] = [];
  const archetypes = new Map<number, string[]>();
  const counters: CustomCounterEntry[] = [];
  const seenCounters: { entry: CustomCounterEntry; where: string }[] = [];
  const cardNames = new Map<number, string>();
  const seenCardNames = new Map<number, { name: string; file: string }>();
  const seenCodes = new Map<number, string>();

  const counterScopesOverlap = (a: CustomCounterEntry, b: CustomCounterEntry): boolean => {
    const aUnscoped = a.cards.length === 0 && a.archetypes.length === 0;
    const bUnscoped = b.cards.length === 0 && b.archetypes.length === 0;
    if (aUnscoped && bUnscoped) return true;
    if (aUnscoped || bUnscoped) return false;
    return (
      a.cards.some((c) => b.cards.includes(c)) ||
      a.archetypes.some((arch) => b.archetypes.includes(arch))
    );
  };

  const counterScopeKey = (entry: CustomCounterEntry): string =>
    JSON.stringify([
      [...entry.cards].sort((a, b) => a - b),
      [...entry.archetypes].sort((a, b) => a - b),
    ]);

  const registerCard = (
    raw: unknown,
    relPath: string,
    where: string,
    defaults: { origin: CustomCardOrigin; set?: string; note?: string },
  ) => {
    const cardProblems = problemsOfCustomCard(raw, constants, where);
    if (cardProblems.length) {
      problems.push(...cardProblems);
      return;
    }
    const valid = raw as RawCustomCard;
    const prev = seenCodes.get(valid.code);
    if (prev !== undefined) {
      problems.push(`${where}: duplicate custom card code ${valid.code} (already defined in ${prev})`);
      return;
    }
    seenCodes.set(valid.code, relPath);
    const origin = valid.origin ?? defaults.origin;
    const encoded = encodeCustomCard(valid, constants);
    cards.push({
      code: valid.code,
      name: valid.name,
      origin,
      file: relPath,
      hash: hashEncodedCard(encoded, origin),
      override: valid.override ?? false,
      set: valid.set ?? defaults.set,
      note: valid.note ?? defaults.note,
      raw: valid,
      encoded,
    });
  };

  for (const relPath of collectJsonFiles(dir)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, relPath), "utf8"));
    } catch (error) {
      problems.push(`${relPath}: ${error instanceof Error ? error.message : error}`);
      continue;
    }
    if (!isPlainObject(parsed)) {
      problems.push(`${relPath}: top-level value must be a JSON object`);
      continue;
    }

    const fileDefaultOrigin = defaultOriginFor(relPath);
    const isSingleCard = "code" in parsed || "kind" in parsed;

    if (isSingleCard) {
      registerCard(parsed, relPath, relPath, { origin: fileDefaultOrigin });
      continue;
    }

    // Pack file
    for (const key of Object.keys(parsed)) {
      if (!PACK_FIELDS.has(key)) {
        problems.push(`${relPath}: unknown pack field "${key}"`);
      }
    }
    const pack = parsed as RawCustomPack;
    if (pack.origin !== undefined && pack.origin !== "unreleased" && pack.origin !== "custom") {
      problems.push(`${relPath}: origin must be "unreleased" or "custom"`);
    }
    if (pack.set !== undefined && !isNonEmptyString(pack.set)) {
      problems.push(`${relPath}: set must be a non-empty string`);
    }
    if (pack.note !== undefined && typeof pack.note !== "string") {
      problems.push(`${relPath}: note must be a string`);
    }

    if (pack.archetypes !== undefined) {
      if (!isPlainObject(pack.archetypes)) {
        problems.push(`${relPath}: archetypes must be an object mapping setcode to name(s)`);
      } else {
        for (const [key, value] of Object.entries(pack.archetypes)) {
          const code = parseHexOrInt16(key);
          if (code === null) {
            problems.push(`${relPath}: archetypes key "${key}" must be a 16-bit hex or integer setcode`);
            continue;
          }
          const list = typeof value === "string" ? [value] : Array.isArray(value) ? value : null;
          if (!list || list.length === 0 || list.some((name) => !isNonEmptyString(name))) {
            problems.push(`${relPath}: archetypes["${key}"] must be a non-empty string or array of non-empty strings`);
            continue;
          }
          const existing = archetypes.get(code) ?? [];
          for (const rawName of list) {
            const trimmed = rawName.trim();
            if (!existing.some((e) => e.toLowerCase() === trimmed.toLowerCase())) {
              existing.push(trimmed);
            }
          }
          archetypes.set(code, existing);
        }
      }
    }

    if (pack.counters !== undefined) {
      if (!Array.isArray(pack.counters)) {
        problems.push(`${relPath}: counters must be an array`);
      } else {
        for (let i = 0; i < pack.counters.length; i++) {
          const entry = pack.counters[i];
          const where = `${relPath} counters[${i}]`;
          if (!isPlainObject(entry)) {
            problems.push(`${where}: must be an object`);
            continue;
          }
          for (const key of Object.keys(entry)) {
            if (!COUNTER_FIELDS.has(key)) problems.push(`${where}: unknown field "${key}"`);
          }
          const code = parseHexOrInt16(entry.code);
          if (code === null) problems.push(`${where}: invalid counter code ${JSON.stringify(entry.code)}`);
          if (!isNonEmptyString(entry.name)) problems.push(`${where}: name must be a non-empty string`);
          const scopedCards: number[] = [];
          if (entry.cards !== undefined) {
            if (!Array.isArray(entry.cards) || entry.cards.some((c) => !isInt32Positive(c))) {
              problems.push(`${where}: cards must be an array of positive 32-bit integer passcodes`);
            } else {
              scopedCards.push(...entry.cards);
            }
          }
          const scopedArchetypes: number[] = [];
          if (entry.archetypes !== undefined) {
            if (!Array.isArray(entry.archetypes)) {
              problems.push(`${where}: archetypes must be an array of setcodes`);
            } else {
              for (const a of entry.archetypes) {
                const parsedArch = parseHexOrInt16(a);
                if (parsedArch === null) {
                  problems.push(`${where}: invalid archetype setcode ${JSON.stringify(a)}`);
                } else {
                  scopedArchetypes.push(parsedArch);
                }
              }
            }
          }
          if (code !== null && isNonEmptyString(entry.name)) {
            const candidate: CustomCounterEntry = {
              code,
              name: entry.name.trim().replace(/ Counters$/, " Counter"),
              cards: scopedCards,
              archetypes: scopedArchetypes,
            };
            let conflict = false;
            for (const prev of seenCounters) {
              const sameCode = prev.entry.code === candidate.code;
              const sameName = prev.entry.name.toLowerCase() === candidate.name.toLowerCase();
              if (sameCode && sameName && counterScopeKey(prev.entry) === counterScopeKey(candidate)) {
                problems.push(
                  `${where}: duplicate counter entry for 0x${candidate.code.toString(16)} ("${candidate.name}", already defined in ${prev.where})`,
                );
                conflict = true;
                break;
              }
              if (counterScopesOverlap(prev.entry, candidate)) {
                if (sameCode && !sameName) {
                  problems.push(
                    `${where}: conflicting counter name "${candidate.name}" for 0x${candidate.code.toString(16)} (conflicts with "${prev.entry.name}" in ${prev.where})`,
                  );
                  conflict = true;
                  break;
                }
                if (sameName && !sameCode) {
                  problems.push(
                    `${where}: conflicting counter code 0x${candidate.code.toString(16)} for "${candidate.name}" (conflicts with 0x${prev.entry.code.toString(16)} in ${prev.where})`,
                  );
                  conflict = true;
                  break;
                }
              }
            }
            if (!conflict) {
              counters.push(candidate);
              seenCounters.push({ entry: candidate, where });
            }
          }
        }
      }
    }

    if (pack.cardNames !== undefined) {
      if (!isPlainObject(pack.cardNames)) {
        problems.push(`${relPath}: cardNames must be an object mapping passcode to card name`);
      } else {
        for (const [key, value] of Object.entries(pack.cardNames)) {
          const parsedCode = /^\d+$/.test(key) ? Number(key) : NaN;
          if (!isInt32Positive(parsedCode)) {
            problems.push(`${relPath}: cardNames key "${key}" must be a positive 32-bit integer passcode`);
            continue;
          }
          if (!isNonEmptyString(value)) {
            problems.push(`${relPath}: cardNames["${key}"] must be a non-empty string`);
            continue;
          }
          const trimmed = value.trim();
          const prev = seenCardNames.get(parsedCode);
          if (prev && prev.name !== trimmed) {
            problems.push(
              `${relPath}: conflicting cardNames entry for ${parsedCode} ("${trimmed}" conflicts with "${prev.name}" in ${prev.file})`,
            );
            continue;
          }
          seenCardNames.set(parsedCode, { name: trimmed, file: relPath });
          cardNames.set(parsedCode, trimmed);
        }
      }
    }

    if (pack.cards !== undefined) {
      if (!Array.isArray(pack.cards)) {
        problems.push(`${relPath}: cards must be an array`);
      } else {
        const packOrigin =
          pack.origin === "unreleased" || pack.origin === "custom" ? pack.origin : fileDefaultOrigin;
        for (let i = 0; i < pack.cards.length; i++) {
          registerCard(pack.cards[i], relPath, `${relPath} cards[${i}]`, {
            origin: packOrigin,
            set: pack.set,
            note: pack.note,
          });
        }
      }
    }
  }

  if (problems.length) {
    throw new Error(`custom cards validation failed:\n${problems.join("\n")}`);
  }

  cards.sort((a, b) => a.code - b.code);
  return { cards, archetypes, counters, cardNames };
}

function insertEncodedCard(db: Database, encoded: EncodedCardRow, replace: boolean): void {
  const verb = replace ? "INSERT OR REPLACE" : "INSERT";
  const d = encoded.datas;
  // Interpolate validated 64-bit BigInt setcode directly so SQLite stores all 64 bits without JS float truncation.
  db.run(
    `${verb} INTO datas (id, ot, alias, setcode, type, atk, def, level, race, attribute, category) VALUES (?, ?, ?, ${d.setcode.toString()}, ?, ?, ?, ?, ?, ?, ?)`,
    [d.id, d.ot, d.alias, d.type, d.atk, d.def, d.level, d.race, d.attribute, d.category],
  );
  const t = encoded.texts;
  db.run(
    `${verb} INTO texts (id, name, desc, str1, str2, str3, str4, str5, str6, str7, str8, str9, str10, str11, str12, str13, str14, str15, str16) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.id, t.name, t.desc, ...t.strings],
  );
}

/**
 * Merges loaded custom/unreleased cards into an open sql.js cards.cdb database.
 * - Collisions with existing cards.cdb codes throw unless the card explicitly sets override: true.
 * - override: true throws when the passcode does not exist in cards.cdb.
 * - Guards ocgcore's alias proximity quirk (|code - alias| < 20 loads c<alias>.lua instead of c<code>.lua).
 */
export function applyCustomCards(db: Database, overlay: LoadedCustomOverlay): void {
  if (!overlay.cards.length) return;
  const problems: string[] = [];
  const overlayByCode = new Map(overlay.cards.map((card) => [card.code, card]));

  for (const card of overlay.cards) {
    const existing =
      (db.exec("SELECT 1 FROM datas WHERE id = ?", [card.code])[0]?.values.length ?? 0) > 0 ||
      (db.exec("SELECT 1 FROM texts WHERE id = ?", [card.code])[0]?.values.length ?? 0) > 0;
    if (existing && !card.override) {
      if (card.origin === "unreleased") {
        problems.push(
          `unreleased card ${card.code} ("${card.name}" in ${card.file}) collides with cards.cdb (graduated to official database); remove it or set "override": true`,
        );
      } else {
        problems.push(
          `custom card ${card.code} ("${card.name}" in ${card.file}) collides with cards.cdb; change its passcode or set "override": true`,
        );
      }
    } else if (!existing && card.override) {
      problems.push(
        `custom card ${card.code} ("${card.name}" in ${card.file}) sets "override": true, but passcode ${card.code} does not exist in cards.cdb`,
      );
    }

    const alias = card.encoded.datas.alias;
    if (alias !== 0 && Math.abs(card.code - alias) < 20) {
      const targetName =
        overlay.cardNames.get(alias) ??
        overlayByCode.get(alias)?.name ??
        (db.exec("SELECT name FROM texts WHERE id = ?", [alias])[0]?.values[0]?.[0] as string | undefined);
      const ownName = overlay.cardNames.get(card.code) ?? card.name;
      if (targetName !== ownName) {
        problems.push(
          `custom card ${card.code} ("${ownName}" in ${card.file}) has alias ${alias} with |code - alias| = ${Math.abs(card.code - alias)} < 20; ocgcore loads c${alias}.lua instead of c${card.code}.lua when |code - alias| < 20 — choose a code at least 20 away from ${alias}`,
        );
      }
    }
  }
  if (problems.length) {
    throw new Error(`custom card validation against cards.cdb failed:\n${problems.join("\n")}`);
  }
  for (const card of overlay.cards) {
    insertEncodedCard(db, card.encoded, card.override);
  }
}

const CDB_SCHEMA_SQL = [
  "CREATE TABLE texts(id integer primary key,name text,desc text,str1 text,str2 text,str3 text,str4 text,str5 text,str6 text,str7 text,str8 text,str9 text,str10 text,str11 text,str12 text,str13 text,str14 text,str15 text,str16 text);",
  "CREATE TABLE datas(id integer primary key,ot integer,alias integer,setcode integer,type integer,atk integer,def integer,level integer,race integer,attribute integer,category integer);",
].join("\n");

/**
 * Generates a standalone YGOPro-compatible .cdb SQLite overlay containing only the custom/unreleased
 * cards in overlay. Downstream ocgcore consumers (e.g. Sangan via SqljsCardReader) can mount this
 * alongside official cards.cdb.
 */
export async function exportCustomCdb(
  overlay: LoadedCustomOverlay,
  sqljs?: SqlJsStatic,
): Promise<Uint8Array> {
  const SQL = sqljs ?? (await initSqlJs());
  const db = new SQL.Database();
  try {
    db.run(CDB_SCHEMA_SQL);
    for (const card of overlay.cards) {
      insertEncodedCard(db, card.encoded, true);
    }
    return db.export();
  } finally {
    db.close();
  }
}

/** Builds a clean JSON-serializable overlay manifest (custom/overlay.json) and its sha256 hash. */
export function buildCustomOverlayManifest(overlay: LoadedCustomOverlay): {
  manifest: CustomOverlayManifest;
  json: string;
  hash: string;
} {
  const archetypes: Record<string, string[]> = {};
  for (const [code, names] of [...overlay.archetypes].sort(([a], [b]) => a - b)) {
    archetypes[`0x${code.toString(16)}`] = [...names];
  }
  const counters = overlay.counters.map((c) => ({
    code: `0x${c.code.toString(16)}`,
    name: c.name,
    ...(c.cards.length ? { cards: [...c.cards] } : {}),
    ...(c.archetypes.length
      ? { archetypes: c.archetypes.map((a) => `0x${a.toString(16)}`) }
      : {}),
  }));
  const cardNames: Record<string, string> = {};
  for (const [code, name] of [...overlay.cardNames].sort(([a], [b]) => a - b)) {
    cardNames[String(code)] = name;
  }
  const cards = overlay.cards.map((card) => ({
    code: card.code,
    name: card.name,
    origin: card.origin,
    file: card.file,
    hash: card.hash,
    override: card.override,
    ...(card.set !== undefined ? { set: card.set } : {}),
    ...(card.note !== undefined ? { note: card.note } : {}),
    datas: {
      ...card.encoded.datas,
      setcode: card.encoded.datas.setcode.toString(),
      setcodes: unpackSetcodes(card.encoded.datas.setcode).map((s) => `0x${s.toString(16)}`),
    },
    texts: card.encoded.texts,
  }));
  const manifest: CustomOverlayManifest = { archetypes, counters, cardNames, cards };
  const json = JSON.stringify(manifest, null, 1) + "\n";
  const hash = createHash("sha256").update(json).digest("hex");
  return { manifest, json, hash };
}
