/**
 * Offline reader & search store over the three db-ygoresources-com git submodules:
 * - official/yugioh-card-history (EN + JA card data & Konami cids)
 * - official/yugioh-faq-history  (Konami FAQ & pendulumFAQ per cid)
 * - official/yugioh-qa-history   (Konami Q&As & Japanese tags per fid)
 *
 * Builds and caches a lightweight derived index (.cache/ygoresources/submodule-index.json)
 * fingerprinted by the submodules' git HEAD commits so name/tag lookups stay fast (~25ms).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { normalizeName, type CidNameMap, type CidResolution } from "./ygoresources.js";

export const DEFAULT_FAQ_HISTORY_DIR = "official/yugioh-faq-history";
export const DEFAULT_QA_HISTORY_DIR = "official/yugioh-qa-history";
export const DEFAULT_CARD_HISTORY_DIR = "official/yugioh-card-history";
export const DEFAULT_SUBMODULE_INDEX_PATH = ".cache/ygoresources/submodule-index.json";

export interface LocalFaqFile {
  cid: number;
  databaseDate?: string;
  FAQ?: Record<string, string[]>;
  pendulumFAQ?: Record<string, string[]>;
  listedQAs?: number[];
}

export interface LocalQaFile {
  fid: number;
  databaseDate?: string;
  title?: string;
  question?: string;
  answer?: string;
  tags?: string[];
  mentionedCards?: number[];
}

export interface LocalCardHistoryFile {
  id: number;
  type?: string;
  name?: string;
  nameRuby?: string;
  englishAttribute?: string;
  localizedAttribute?: string;
  englishProperty?: string;
  localizedProperty?: string;
  effectText?: string;
  pendEffect?: string;
  pendScale?: number;
  level?: number;
  atk?: number;
  def?: number;
  linkRating?: number;
  linkArrows?: string[];
  properties?: string[];
}

export interface LocalFaqSection {
  section: string;
  lines: string[];
}

export interface ExtractedLocalFaq {
  cid: number;
  databaseDate?: string;
  faqSections: LocalFaqSection[];
  pendulumFaqSections: LocalFaqSection[];
  listedQAs: number[];
}

export interface SubmoduleIndex {
  cardHead: string;
  qaHead: string;
  enNameToCids: Record<string, number[]>;
  jaNameToCids: Record<string, number[]>;
  cidNames: Record<string, { en?: string; ja?: string }>;
  jaTagsToQas: Record<string, number[]>;
}

export interface LocalYgoResourcesOptions {
  faqHistoryDir?: string;
  qaHistoryDir?: string;
  cardHistoryDir?: string;
  indexCachePath?: string;
}

export interface FaqSearchHit {
  kind: "FAQ" | "pendulumFAQ";
  section: string;
  line: string;
}

export interface FaqSearchMatch {
  cid: number;
  enName?: string;
  jaName?: string;
  databaseDate?: string;
  hits: FaqSearchHit[];
}

export interface FaqSearchResult {
  totalMatches: number;
  matches: FaqSearchMatch[];
}

export interface QaSearchResult {
  totalMatches: number;
  matches: LocalQaFile[];
}

function numericSections(entries: Record<string, string[]> | undefined): LocalFaqSection[] {
  if (!entries) return [];
  return Object.entries(entries)
    .filter(([, lines]) => Array.isArray(lines) && lines.length > 0)
    .sort(([a], [b]) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a.localeCompare(b);
    })
    .map(([section, lines]) => ({ section, lines }));
}

function dirFingerprint(dir: string): string {
  if (!existsSync(dir)) return "missing";
  try {
    const out = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out) return out;
  } catch {
    // Non-git temp dir (e.g. unit tests): fall back to count + mtime
  }
  try {
    const st = statSync(dir);
    const entries = readdirSync(dir);
    return `dir:${entries.length}:${Math.trunc(st.mtimeMs)}`;
  } catch {
    return "unknown";
  }
}

function gitHeadOrUndefined(dir: string): string | undefined {
  if (!existsSync(dir)) return undefined;
  try {
    const out = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

function listNumericJsonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d+\.json$/.test(f))
    .sort((a, b) => Number(a.slice(0, -5)) - Number(b.slice(0, -5)));
}

export class LocalYgoResourcesStore {
  readonly faqHistoryDir: string;
  readonly qaHistoryDir: string;
  readonly cardHistoryDir: string;
  readonly indexCachePath: string;
  private cachedIndex: SubmoduleIndex | undefined;

  constructor(options: LocalYgoResourcesOptions = {}) {
    this.faqHistoryDir = options.faqHistoryDir ?? DEFAULT_FAQ_HISTORY_DIR;
    this.qaHistoryDir = options.qaHistoryDir ?? DEFAULT_QA_HISTORY_DIR;
    this.cardHistoryDir = options.cardHistoryDir ?? DEFAULT_CARD_HISTORY_DIR;
    this.indexCachePath = options.indexCachePath ?? DEFAULT_SUBMODULE_INDEX_PATH;
  }

  availability(): { cardHistory: boolean; faqHistory: boolean; qaHistory: boolean } {
    return {
      cardHistory:
        existsSync(join(this.cardHistoryDir, "en")) || existsSync(join(this.cardHistoryDir, "ja")),
      faqHistory: existsSync(this.faqHistoryDir),
      qaHistory: existsSync(this.qaHistoryDir),
    };
  }

  submoduleHeads(): { cardHistory?: string; faqHistory?: string; qaHistory?: string } {
    return {
      cardHistory: gitHeadOrUndefined(this.cardHistoryDir),
      faqHistory: gitHeadOrUndefined(this.faqHistoryDir),
      qaHistory: gitHeadOrUndefined(this.qaHistoryDir),
    };
  }

  loadIndex(forceRebuild = false): SubmoduleIndex {
    if (this.cachedIndex && !forceRebuild) return this.cachedIndex;

    const cardHead = dirFingerprint(this.cardHistoryDir);
    const qaHead = dirFingerprint(this.qaHistoryDir);

    if (!forceRebuild && existsSync(this.indexCachePath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.indexCachePath, "utf8")) as Partial<SubmoduleIndex>;
        if (
          parsed.cardHead === cardHead &&
          parsed.qaHead === qaHead &&
          parsed.enNameToCids &&
          parsed.jaNameToCids &&
          parsed.cidNames &&
          parsed.jaTagsToQas
        ) {
          this.cachedIndex = parsed as SubmoduleIndex;
          return this.cachedIndex;
        }
      } catch {
        // Corrupt cache; rebuild below
      }
    }

    const enNameToCids: Record<string, number[]> = {};
    const jaNameToCids: Record<string, number[]> = {};
    const cidNames: Record<string, { en?: string; ja?: string }> = {};
    const jaTagsToQas: Record<string, number[]> = {};

    const addName = (map: Record<string, number[]>, name: string | undefined, cid: number) => {
      if (!name) return;
      const list = map[name];
      if (list) {
        if (!list.includes(cid)) list.push(cid);
      } else {
        map[name] = [cid];
      }
    };

    const enDir = join(this.cardHistoryDir, "en");
    for (const file of listNumericJsonFiles(enDir)) {
      try {
        const raw = JSON.parse(readFileSync(join(enDir, file), "utf8")) as LocalCardHistoryFile;
        const cid = raw.id ?? Number(file.slice(0, -5));
        addName(enNameToCids, raw.name, cid);
        if (raw.name) {
          const key = String(cid);
          cidNames[key] = { ...cidNames[key], en: raw.name };
        }
      } catch {
        // Skip malformed file
      }
    }

    const jaDir = join(this.cardHistoryDir, "ja");
    for (const file of listNumericJsonFiles(jaDir)) {
      try {
        const raw = JSON.parse(readFileSync(join(jaDir, file), "utf8")) as LocalCardHistoryFile;
        const cid = raw.id ?? Number(file.slice(0, -5));
        addName(jaNameToCids, raw.name, cid);
        if (raw.name) {
          const key = String(cid);
          cidNames[key] = { ...cidNames[key], ja: raw.name };
        }
      } catch {
        // Skip malformed file
      }
    }

    for (const file of listNumericJsonFiles(this.qaHistoryDir)) {
      try {
        const raw = JSON.parse(readFileSync(join(this.qaHistoryDir, file), "utf8")) as LocalQaFile;
        const fid = raw.fid ?? Number(file.slice(0, -5));
        for (const tag of raw.tags ?? []) {
          const list = jaTagsToQas[tag];
          if (list) list.push(fid);
          else jaTagsToQas[tag] = [fid];
        }
      } catch {
        // Skip malformed file
      }
    }

    const index: SubmoduleIndex = {
      cardHead,
      qaHead,
      enNameToCids,
      jaNameToCids,
      cidNames,
      jaTagsToQas,
    };

    try {
      mkdirSync(dirname(this.indexCachePath), { recursive: true });
      writeFileSync(this.indexCachePath, JSON.stringify(index) + "\n", "utf8");
    } catch {
      // Cache write failure is non-fatal (e.g. read-only workspace)
    }

    this.cachedIndex = index;
    return index;
  }

  buildCidNameMap(): CidNameMap {
    const idx = this.loadIndex();
    const map: CidNameMap = new Map();
    for (const [rawCid, names] of Object.entries(idx.cidNames)) {
      map.set(Number(rawCid), names);
    }
    return map;
  }

  resolveKonamiCardIds(query: { enName?: string; jaName?: string }): CidResolution {
    const idx = this.loadIndex();
    if (query.enName) {
      if (Object.prototype.hasOwnProperty.call(idx.enNameToCids, query.enName)) {
        return { cids: idx.enNameToCids[query.enName], matchedBy: "en-exact" };
      }
      const target = normalizeName(query.enName, "en");
      for (const [name, cids] of Object.entries(idx.enNameToCids)) {
        if (normalizeName(name, "en") === target) {
          return { cids, matchedBy: "en-normalized" };
        }
      }
    }
    if (query.jaName) {
      if (Object.prototype.hasOwnProperty.call(idx.jaNameToCids, query.jaName)) {
        return { cids: idx.jaNameToCids[query.jaName], matchedBy: "ja-exact" };
      }
      const target = normalizeName(query.jaName, "ja");
      for (const [name, cids] of Object.entries(idx.jaNameToCids)) {
        if (normalizeName(name, "ja") === target) {
          return { cids, matchedBy: "ja-normalized" };
        }
      }
    }
    return { cids: [], matchedBy: "none" };
  }

  findCardHistoryByName(query: string): Array<{ cid: number; enName?: string; jaName?: string }> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const exact = this.resolveKonamiCardIds({ enName: trimmed, jaName: trimmed });
    const idx = this.loadIndex();
    if (exact.cids.length) {
      return exact.cids.map((cid) => {
        const names = idx.cidNames[String(cid)];
        return { cid, enName: names?.en, jaName: names?.ja };
      });
    }
    const lower = trimmed.toLowerCase();
    const hits: Array<{ cid: number; enName?: string; jaName?: string }> = [];
    for (const [rawCid, names] of Object.entries(idx.cidNames)) {
      if (
        (names.en && names.en.toLowerCase().includes(lower)) ||
        (names.ja && names.ja.includes(trimmed))
      ) {
        hits.push({ cid: Number(rawCid), enName: names.en, jaName: names.ja });
      }
    }
    return hits.sort((a, b) => a.cid - b.cid);
  }

  getCardHistory(cid: number): { en?: LocalCardHistoryFile; ja?: LocalCardHistoryFile } | undefined {
    const enPath = join(this.cardHistoryDir, "en", `${cid}.json`);
    const jaPath = join(this.cardHistoryDir, "ja", `${cid}.json`);
    const en = existsSync(enPath) ? (JSON.parse(readFileSync(enPath, "utf8")) as LocalCardHistoryFile) : undefined;
    const ja = existsSync(jaPath) ? (JSON.parse(readFileSync(jaPath, "utf8")) as LocalCardHistoryFile) : undefined;
    if (!en && !ja) return undefined;
    return { en, ja };
  }

  getFaq(cid: number): ExtractedLocalFaq | undefined {
    const filePath = join(this.faqHistoryDir, `${cid}.json`);
    if (!existsSync(filePath)) return undefined;
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as LocalFaqFile;
    return {
      cid: raw.cid ?? cid,
      databaseDate: raw.databaseDate,
      faqSections: numericSections(raw.FAQ),
      pendulumFaqSections: numericSections(raw.pendulumFAQ),
      listedQAs: raw.listedQAs ?? [],
    };
  }

  getQa(fid: number): LocalQaFile | undefined {
    const filePath = join(this.qaHistoryDir, `${fid}.json`);
    if (!existsSync(filePath)) return undefined;
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as LocalQaFile;
    return { ...raw, fid: raw.fid ?? fid };
  }

  getJaTagsIndex(): Record<string, number[]> {
    return this.loadIndex().jaTagsToQas;
  }

  searchFaqs(
    query: string | string[],
    options: { regex?: boolean; limit?: number; cids?: number[] } = {},
  ): FaqSearchResult {
    const limit = options.limit ?? 20;
    const rawTerms = Array.isArray(query) ? query : [query];
    const terms = rawTerms.map((t) => t.trim()).filter(Boolean);
    const termMatchers = terms.map((term) => {
      if (options.regex) {
        const re = new RegExp(term, "is");
        return (text: string) => re.test(text);
      }
      const lower = term.toLowerCase();
      return (text: string) => text.toLowerCase().includes(lower);
    });

    const idx = this.loadIndex();
    const files = options.cids
      ? options.cids.map((c) => `${c}.json`).filter((f) => existsSync(join(this.faqHistoryDir, f)))
      : listNumericJsonFiles(this.faqHistoryDir);

    const matches: FaqSearchMatch[] = [];
    for (const file of files) {
      const cid = Number(file.slice(0, -5));
      let raw: LocalFaqFile;
      try {
        raw = JSON.parse(readFileSync(join(this.faqHistoryDir, file), "utf8")) as LocalFaqFile;
      } catch {
        continue;
      }
      const allEntries: FaqSearchHit[] = [];
      for (const sec of numericSections(raw.FAQ)) {
        for (const line of sec.lines) {
          allEntries.push({ kind: "FAQ", section: sec.section, line });
        }
      }
      for (const sec of numericSections(raw.pendulumFAQ)) {
        for (const line of sec.lines) {
          allEntries.push({ kind: "pendulumFAQ", section: sec.section, line });
        }
      }
      if (!allEntries.length) continue;

      if (termMatchers.length) {
        const combined = allEntries.map((e) => e.line).join("\n");
        if (!termMatchers.every((match) => match(combined))) continue;
      }

      const hits = termMatchers.length
        ? allEntries.filter((e) => termMatchers.some((match) => match(e.line)))
        : allEntries;
      if (!hits.length) continue;
      const names = idx.cidNames[String(cid)];
      matches.push({
        cid: raw.cid ?? cid,
        enName: names?.en,
        jaName: names?.ja,
        databaseDate: raw.databaseDate,
        hits,
      });
    }

    return {
      totalMatches: matches.length,
      matches: limit > 0 ? matches.slice(0, limit) : matches,
    };
  }

  searchQas(
    query: string | string[],
    options: { regex?: boolean; tag?: string; cid?: number; limit?: number } = {},
  ): QaSearchResult {
    const limit = options.limit ?? 15;
    const rawTerms = Array.isArray(query) ? query : [query];
    const terms = rawTerms.map((t) => t.trim()).filter(Boolean);
    const termMatchers = terms.map((term) => {
      if (options.regex) {
        const re = new RegExp(term, "is");
        return (text: string) => re.test(text);
      }
      const lower = term.toLowerCase();
      return (text: string) => text.toLowerCase().includes(lower);
    });
    const lowerTag = options.tag?.toLowerCase();

    const files = listNumericJsonFiles(this.qaHistoryDir);
    const matches: LocalQaFile[] = [];
    for (const file of files) {
      let raw: LocalQaFile;
      try {
        raw = JSON.parse(readFileSync(join(this.qaHistoryDir, file), "utf8")) as LocalQaFile;
      } catch {
        continue;
      }
      if (options.cid !== undefined && !(raw.mentionedCards ?? []).includes(options.cid)) {
        continue;
      }
      if (
        lowerTag &&
        !(raw.tags ?? []).some((t) => t === options.tag || t.toLowerCase().includes(lowerTag))
      ) {
        continue;
      }
      if (termMatchers.length) {
        const blob = [raw.title, raw.question, raw.answer].filter(Boolean).join("\n");
        if (!termMatchers.every((match) => match(blob))) continue;
      }
      matches.push({ ...raw, fid: raw.fid ?? Number(file.slice(0, -5)) });
    }

    return {
      totalMatches: matches.length,
      matches: limit > 0 ? matches.slice(0, limit) : matches,
    };
  }
}
