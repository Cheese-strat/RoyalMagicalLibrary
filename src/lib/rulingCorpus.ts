/**
 * Lightweight local corpus lookup over YGOPro SQLite databases (en-US and ja-JP),
 * local RML rulings (rulings/**\/*.json), and volunteer scripts (MyCard / EDOPro).
 *
 * Intentionally avoids initializing koishipro-core.js WASM so lookups complete quickly.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs, { type Database } from "sql.js";
import { standing, type Standing } from "../check.js";
import { Constants } from "./constants.js";
import { applyCustomCards, CUSTOM_CARDS_DIR, loadCustomCards } from "./customCards.js";
import { DEFAULT_PATHS } from "./library.js";
import { loadRulings, RULINGS_DIR, Rulings } from "./rulings.js";
import type { Region, Ruling, RulingKind } from "./rulingSchema.js";

const TYPE_MONSTER = 0x1;
const TYPE_SPELL = 0x2;
const TYPE_TRAP = 0x4;
const TYPE_NORMAL = 0x10;
const TYPE_EFFECT = 0x20;
const TYPE_FUSION = 0x40;
const TYPE_RITUAL = 0x80;
const TYPE_SPIRIT = 0x200;
const TYPE_UNION = 0x400;
const TYPE_DUAL = 0x800;
const TYPE_TUNER = 0x1000;
const TYPE_SYNCHRO = 0x2000;
const TYPE_TOKEN = 0x4000;
const TYPE_QUICKPLAY = 0x10000;
const TYPE_CONTINUOUS = 0x20000;
const TYPE_EQUIP = 0x40000;
const TYPE_FIELD = 0x80000;
const TYPE_COUNTER = 0x100000;
const TYPE_FLIP = 0x200000;
const TYPE_TOON = 0x400000;
const TYPE_XYZ = 0x800000;
const TYPE_PENDULUM = 0x1000000;
const TYPE_LINK = 0x4000000;

const TYPE_FLAGS: Record<string, number> = {
  monster: TYPE_MONSTER,
  spell: TYPE_SPELL,
  trap: TYPE_TRAP,
  normal: TYPE_NORMAL,
  effect: TYPE_EFFECT,
  fusion: TYPE_FUSION,
  ritual: TYPE_RITUAL,
  spirit: TYPE_SPIRIT,
  union: TYPE_UNION,
  gemini: TYPE_DUAL,
  dual: TYPE_DUAL,
  tuner: TYPE_TUNER,
  synchro: TYPE_SYNCHRO,
  quickplay: TYPE_QUICKPLAY,
  "quick-play": TYPE_QUICKPLAY,
  continuous: TYPE_CONTINUOUS,
  equip: TYPE_EQUIP,
  field: TYPE_FIELD,
  counter: TYPE_COUNTER,
  flip: TYPE_FLIP,
  toon: TYPE_TOON,
  xyz: TYPE_XYZ,
  pendulum: TYPE_PENDULUM,
  link: TYPE_LINK,
};

const NOT_ALTERNATE_ARTWORK =
  "(datas.alias = 0 OR (ABS(datas.id - datas.alias) >= 20 AND NOT EXISTS (SELECT 1 FROM texts AS original WHERE original.id = datas.alias AND original.name = texts.name)))";

const PRE_PSCT_RE = /\b(?:Graveyard|Magic Card|Life Points|removed from play)\b|-Type\b/;

export const DEFAULT_JA_DATABASE = "official/ygopro-database/locales/ja-JP/cards.cdb";
export const DEFAULT_EDOPRO_SCRIPTS = "official/edopro-scripts";

export interface CorpusPaths {
  database?: string;
  jaDatabase?: string;
  strings?: string;
  archetypes?: string;
  cardNames?: string;
  rulings?: string;
  scripts?: string;
  edoproScripts?: string;
  customCards?: string;
}

export interface LocalCard {
  code: number;
  enName: string;
  jaName?: string;
  enText: string;
  jaText?: string;
  typeMask: number;
  typeLabel: string;
  setcode: bigint;
}

export interface CardTextMatch {
  card: LocalCard;
  matchedSentences: string[];
}

export interface CardTextSearchOptions {
  regex?: boolean;
  ja?: boolean;
  psctOnly?: boolean;
  type?: string;
  archetype?: string;
  limit?: number;
}

export interface CardTextSearchResult {
  totalMatches: number;
  matches: CardTextMatch[];
}

export interface LocalRulingMatch {
  ruling: Ruling;
  standing: Standing;
  holdsInTcg: boolean;
  holdsInOcg: boolean;
  matchedIn: string[];
}

export interface LocalRulingSearchOptions {
  query?: string;
  regex?: boolean;
  code?: number;
  cid?: number;
  status?: "APPLIED" | "WAITING";
  region?: Region;
  kind?: RulingKind;
  standing?: Standing;
  exampleCodes?: number[];
}

export interface VolunteerScriptEntry {
  path: string;
  content: string;
}

export interface VolunteerScripts {
  mycard?: VolunteerScriptEntry;
  edopro?: VolunteerScriptEntry;
}

export function isPrePsct(text: string): boolean {
  return PRE_PSCT_RE.test(text);
}

export function typeLabel(typeMask: number): string {
  if (typeMask & TYPE_SPELL) {
    if (typeMask & TYPE_QUICKPLAY) return "Quick-Play Spell";
    if (typeMask & TYPE_CONTINUOUS) return "Continuous Spell";
    if (typeMask & TYPE_EQUIP) return "Equip Spell";
    if (typeMask & TYPE_FIELD) return "Field Spell";
    if (typeMask & TYPE_RITUAL) return "Ritual Spell";
    return "Normal Spell";
  }
  if (typeMask & TYPE_TRAP) {
    if (typeMask & TYPE_CONTINUOUS) return "Continuous Trap";
    if (typeMask & TYPE_COUNTER) return "Counter Trap";
    return "Normal Trap";
  }
  if (typeMask & TYPE_MONSTER) {
    const parts: string[] = [];
    if (typeMask & TYPE_FUSION) parts.push("Fusion");
    else if (typeMask & TYPE_RITUAL) parts.push("Ritual");
    else if (typeMask & TYPE_SYNCHRO) parts.push("Synchro");
    else if (typeMask & TYPE_XYZ) parts.push("Xyz");
    else if (typeMask & TYPE_LINK) parts.push("Link");
    if (typeMask & TYPE_PENDULUM) parts.push("Pendulum");
    if (typeMask & TYPE_FLIP) parts.push("Flip");
    if (typeMask & TYPE_TOON) parts.push("Toon");
    if (typeMask & TYPE_SPIRIT) parts.push("Spirit");
    if (typeMask & TYPE_UNION) parts.push("Union");
    if (typeMask & TYPE_DUAL) parts.push("Gemini");
    if (typeMask & TYPE_TUNER) parts.push("Tuner");
    if (typeMask & TYPE_EFFECT) parts.push("Effect");
    else if (typeMask & TYPE_NORMAL) parts.push("Normal");
    parts.push("Monster");
    return parts.join(" ");
  }
  return "Card";
}

function setnames(conf: string): Map<number, string[]> {
  const names = new Map<number, string[]>();
  for (const [, hex, name] of conf.matchAll(/^!setname 0x([0-9a-fA-F]+) (.+)$/gm)) {
    const setcode = parseInt(hex, 16);
    names.set(setcode, [...(names.get(setcode) ?? []), name.trim()]);
  }
  return names;
}

function cardNameLines(conf: string): Map<number, string> {
  const names = new Map<number, string>();
  for (const [, code, name] of conf.matchAll(/^!name (\d+) (.+)$/gm)) {
    names.set(Number(code), name.trim());
  }
  return names;
}

function isSetCard(setcode: bigint, archetype: number): boolean {
  for (let part = setcode; part > 0n; part >>= 16n) {
    const each = Number(part & 0xffffn);
    if ((each & 0xfff) === (archetype & 0xfff) && (each & archetype) === archetype) return true;
  }
  return false;
}

function extractSentences(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n+|(?<=[.!?。])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function rulingTextParts(ruling: Ruling): Array<{ field: string; text: string }> {
  const parts: Array<{ field: string; text: string }> = [
    { field: "id", text: ruling.id },
    { field: "statement", text: ruling.statement },
  ];
  if (ruling.question) parts.push({ field: "question", text: ruling.question });
  if (ruling.meanwhile) parts.push({ field: "meanwhile", text: ruling.meanwhile });
  if (ruling.scripts) parts.push({ field: "scripts", text: ruling.scripts });
  for (const src of ruling.sources) {
    if ("says" in src && src.says) parts.push({ field: `source(${src.from})`, text: src.says });
    if ("name" in src && src.name) parts.push({ field: `source(${src.from}).name`, text: src.name });
  }
  for (const ex of ruling.examples ?? []) {
    parts.push({ field: "example", text: ex.name });
  }
  return parts;
}

export class RulingCorpus {
  readonly rulings: Ruling[];
  readonly tcgRulings: Rulings;
  readonly ocgRulings: Rulings;
  private readonly allCards: LocalCard[];
  private readonly byCode: Map<number, LocalCard>;
  private readonly archetypeNames: Map<number, string[]>;
  private readonly scriptsDir: string;
  private readonly edoproDir: string;
  private readonly enDb: Database;
  private readonly jaDb?: Database;

  constructor(opts: {
    enDb: Database;
    jaDb?: Database;
    allCards: LocalCard[];
    rulings: Ruling[];
    archetypeNames: Map<number, string[]>;
    scriptsDir: string;
    edoproDir: string;
  }) {
    this.enDb = opts.enDb;
    this.jaDb = opts.jaDb;
    this.allCards = opts.allCards;
    this.byCode = new Map(opts.allCards.map((c) => [c.code, c]));
    this.rulings = opts.rulings;
    this.tcgRulings = new Rulings(opts.rulings, "TCG");
    this.ocgRulings = new Rulings(opts.rulings, "OCG");
    this.archetypeNames = opts.archetypeNames;
    this.scriptsDir = opts.scriptsDir;
    this.edoproDir = opts.edoproDir;
  }

  close(): void {
    this.enDb.close();
    this.jaDb?.close();
  }

  cardCount(): number {
    return this.allCards.length;
  }

  cardByCode(code: number): LocalCard | undefined {
    return this.byCode.get(code);
  }

  archetypeCode(name: string): number | null {
    const wanted = name.toLowerCase();
    for (const [setcode, names] of this.archetypeNames) {
      if (names.some((n) => n.toLowerCase() === wanted)) return setcode;
    }
    return /^0x[0-9a-fA-F]+$/.test(name) ? parseInt(name, 16) : null;
  }

  /**
   * Resolves a passcode, exact EN/JA name, or substring EN/JA name to matching LocalCard entries.
   */
  findCards(query: string): LocalCard[] {
    const trimmed = query.trim();
    if (/^\d+$/.test(trimmed)) {
      const hit = this.byCode.get(Number(trimmed));
      return hit ? [hit] : [];
    }
    const lower = trimmed.toLowerCase();
    const exactEn = this.allCards.filter((c) => c.enName.toLowerCase() === lower);
    if (exactEn.length) return exactEn;
    const exactJa = this.allCards.filter((c) => c.jaName === trimmed);
    if (exactJa.length) return exactJa;
    return this.allCards.filter(
      (c) => c.enName.toLowerCase().includes(lower) || (c.jaName?.includes(trimmed) ?? false),
    );
  }

  searchCardText(phrase: string, options: CardTextSearchOptions = {}): CardTextSearchResult {
    const useJa = Boolean(options.ja);
    const limit = options.limit ?? 20;
    let matcher: (text: string) => boolean;
    let sentenceMatcher: (s: string) => boolean;

    if (options.regex) {
      const re = new RegExp(phrase, "i");
      matcher = (t) => re.test(t);
      sentenceMatcher = (s) => re.test(s);
    } else if (useJa) {
      matcher = (t) => t.includes(phrase);
      sentenceMatcher = (s) => s.includes(phrase);
    } else {
      const needle = phrase.toLowerCase();
      matcher = (t) => t.toLowerCase().includes(needle);
      sentenceMatcher = (s) => s.toLowerCase().includes(needle);
    }

    let requiredTypeMask = 0;
    if (options.type) {
      const flag = TYPE_FLAGS[options.type.trim().toLowerCase()];
      if (!flag) {
        throw new Error(
          `Unknown card type "${options.type}". Supported: ${Object.keys(TYPE_FLAGS).join(", ")}`,
        );
      }
      requiredTypeMask = flag;
    }

    let requiredArchetype: number | null = null;
    if (options.archetype) {
      requiredArchetype = this.archetypeCode(options.archetype);
      if (requiredArchetype === null) {
        throw new Error(`No archetype named "${options.archetype}" in strings.conf / archetypes.conf / custom/`);
      }
    }

    const allMatches: CardTextMatch[] = [];
    for (const card of this.allCards) {
      if (requiredTypeMask && (card.typeMask & requiredTypeMask) !== requiredTypeMask) continue;
      if (requiredArchetype !== null && !isSetCard(card.setcode, requiredArchetype)) continue;
      const body = useJa ? (card.jaText ?? "") : card.enText;
      if (!body) continue;
      if (options.psctOnly && !useJa && isPrePsct(card.enText)) continue;
      if (!matcher(body)) continue;

      const sentences = extractSentences(body).filter(sentenceMatcher);
      allMatches.push({
        card,
        matchedSentences: sentences.length ? sentences : [body.replace(/\r\n/g, " ")],
      });
    }

    return {
      totalMatches: allMatches.length,
      matches: limit > 0 ? allMatches.slice(0, limit) : allMatches,
    };
  }

  searchLocalRulings(options: LocalRulingSearchOptions = {}): LocalRulingMatch[] {
    const query = options.query?.trim();
    let re: RegExp | undefined;
    if (query && options.regex) {
      re = new RegExp(query, "i");
    }
    const lowerQuery = query?.toLowerCase();
    const exampleSet = options.exampleCodes ? new Set(options.exampleCodes) : undefined;

    const results: LocalRulingMatch[] = [];
    for (const ruling of this.rulings) {
      if (options.status && ruling.status !== options.status) continue;
      if (options.region && ruling.region !== options.region) continue;
      if (options.kind && ruling.kind !== options.kind) continue;
      const ruleStanding = standing(ruling);
      if (options.standing && ruleStanding !== options.standing) continue;

      const matchedIn: string[] = [];

      if (options.code !== undefined) {
        const hitCard = ruling.cards?.includes(options.code);
        const hitExample = ruling.examples?.some((e) => e.card === options.code);
        const hitTcgSrc = ruling.sources.some((s) => s.from === "TCG_TEXT" && s.card === options.code);
        if (hitCard) matchedIn.push("cards");
        if (hitExample) matchedIn.push("examples");
        if (hitTcgSrc) matchedIn.push("sources(TCG_TEXT)");
        if (!hitCard && !hitExample && !hitTcgSrc && options.cid === undefined) continue;
      }

      if (options.cid !== undefined) {
        const hitFaq = ruling.sources.some((s) => s.from === "FAQ" && s.card === options.cid);
        if (hitFaq) matchedIn.push("sources(FAQ)");
        else if (matchedIn.length === 0) continue;
      }

      if (query) {
        for (const part of rulingTextParts(ruling)) {
          const hit = re ? re.test(part.text) : part.text.toLowerCase().includes(lowerQuery!);
          if (hit) matchedIn.push(part.field);
        }
        if (exampleSet && ruling.examples?.some((e) => exampleSet.has(e.card))) {
          matchedIn.push("examples(card overlap)");
        }
        if (!matchedIn.length) continue;
      } else if (exampleSet) {
        if (ruling.examples?.some((e) => exampleSet.has(e.card))) {
          matchedIn.push("examples(card overlap)");
        } else if (options.code === undefined && options.cid === undefined) {
          continue;
        }
      }

      results.push({
        ruling,
        standing: ruleStanding,
        holdsInTcg: this.tcgRulings.holds(ruling.id),
        holdsInOcg: this.ocgRulings.holds(ruling.id),
        matchedIn: [...new Set(matchedIn)],
      });
    }

    return results;
  }

  volunteerScripts(code: number): VolunteerScripts {
    const out: VolunteerScripts = {};
    const mycardPath = join(this.scriptsDir, `c${code}.lua`);
    if (existsSync(mycardPath)) {
      out.mycard = { path: mycardPath, content: readFileSync(mycardPath, "utf8") };
    }
    for (const sub of ["official", "pre-release", "unofficial"]) {
      const p = join(this.edoproDir, sub, `c${code}.lua`);
      if (existsSync(p)) {
        out.edopro = { path: p, content: readFileSync(p, "utf8") };
        break;
      }
    }
    return out;
  }
}

export async function openCorpus(paths: CorpusPaths = {}): Promise<RulingCorpus> {
  const dbPath = paths.database ?? DEFAULT_PATHS.database;
  const jaDbPath = paths.jaDatabase ?? DEFAULT_JA_DATABASE;
  const stringsPath = paths.strings ?? DEFAULT_PATHS.strings;
  const archetypesPath = paths.archetypes ?? DEFAULT_PATHS.archetypes;
  const cardNamesPath = paths.cardNames ?? DEFAULT_PATHS.cardNames!;
  const rulingsDir = paths.rulings ?? RULINGS_DIR;
  const scriptsDir = paths.scripts ?? DEFAULT_PATHS.scripts;
  const edoproDir = paths.edoproScripts ?? DEFAULT_EDOPRO_SCRIPTS;
  const customDir = paths.customCards ?? DEFAULT_PATHS.customCards ?? CUSTOM_CARDS_DIR;

  const SQL = await initSqlJs();
  const enDb = new SQL.Database(new Uint8Array(readFileSync(dbPath)));
  const jaDb = existsSync(jaDbPath) ? new SQL.Database(new Uint8Array(readFileSync(jaDbPath))) : undefined;

  const strings = readFileSync(stringsPath, "utf8");
  const archetypeNames = setnames(strings);
  if (existsSync(archetypesPath)) {
    for (const [setcode, names] of setnames(readFileSync(archetypesPath, "utf8"))) {
      archetypeNames.set(setcode, names);
    }
  }
  const cardNameOverrides = existsSync(cardNamesPath)
    ? cardNameLines(readFileSync(cardNamesPath, "utf8"))
    : new Map<number, string>();

  const constantsPath = join(scriptsDir, "constant.lua");
  if (existsSync(constantsPath)) {
    const constants = new Constants(readFileSync(constantsPath, "utf8"));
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
    for (const [code, name] of customOverlay.cardNames) {
      cardNameOverrides.set(code, name);
    }
    applyCustomCards(enDb, customOverlay);
  }

  const jaRows = new Map<number, { name: string; desc: string }>();
  if (jaDb) {
    const res = jaDb.exec("SELECT id, name, desc FROM texts")[0]?.values ?? [];
    for (const [id, name, desc] of res) {
      jaRows.set(Number(id), { name: String(name ?? ""), desc: String(desc ?? "") });
    }
  }

  const enRows =
    enDb.exec(
      `SELECT datas.id, texts.name, texts.desc, datas.type, CAST(datas.setcode AS TEXT)
       FROM datas JOIN texts ON datas.id = texts.id
       WHERE ${NOT_ALTERNATE_ARTWORK} AND (datas.type & ${TYPE_TOKEN}) = 0
       ORDER BY datas.id`,
    )[0]?.values ?? [];

  const allCards: LocalCard[] = enRows.map(([rawId, rawName, rawDesc, rawType, rawSetcode]) => {
    const code = Number(rawId);
    const typeMask = Number(rawType);
    const ja = jaRows.get(code);
    return {
      code,
      enName: cardNameOverrides.get(code) ?? String(rawName ?? ""),
      jaName: ja?.name,
      enText: String(rawDesc ?? ""),
      jaText: ja?.desc,
      typeMask,
      typeLabel: typeLabel(typeMask),
      setcode: BigInt(String(rawSetcode ?? "0")),
    };
  });

  const rulings = loadRulings(rulingsDir);

  return new RulingCorpus({
    enDb,
    jaDb,
    allCards,
    rulings,
    archetypeNames,
    scriptsDir,
    edoproDir,
  });
}
